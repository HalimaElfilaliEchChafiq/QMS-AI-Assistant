/**
 * SharePoint library -> QMS documents, with the Graph API and the database
 * injected so the rules can be tested without either.
 *
 * Rules:
 *   - Criticality is re-derived from permissions for every listed file on
 *     every sync, including unchanged files, and applied before anything
 *     else. If permissions cannot be read, an existing document is raised to
 *     high and the file is not imported.
 *   - A changed file is updated in place: the document row is kept and its
 *     chunks are replaced atomically by the indexing step, so a failure
 *     leaves the previous version searchable. A document whose last indexing
 *     failed is indexed again on the next sync.
 *   - Duplicate rows for one SharePoint item (left by older syncs) are
 *     removed, keeping the most recently indexed one.
 *   - Documents whose item is no longer in the library are removed, but only
 *     after a complete listing.
 *   - Stored files are keyed by item id, so a rename leaves no orphan.
 */
import {
  type SharePointDriveItem,
  type SharePointPermission,
  sharePointItemId,
  sharePointStoragePath,
} from './sharepoint-connector';
import {
  type AudiencePolicy,
  type CriticalityLevel,
  mapPermissionsToCriticality,
} from './sharepoint-permissions';

export const SUPPORTED_SHAREPOINT_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.txt',
  '.md',
]);

export interface StoredSharePointDocument {
  id: string;
  file_path: string | null;
  criticality: CriticalityLevel;
  ingestion_status: string | null;
  indexed_at: string | null;
  updated_at: string;
}

export interface NewDocumentRow {
  title: string;
  file_path: string;
  criticality: CriticalityLevel;
  language: string;
}

export interface SharePointSyncStore {
  listDocuments(): Promise<StoredSharePointDocument[]>;
  insertDocument(row: NewDocumentRow): Promise<string>;
  updateDocument(id: string, patch: Partial<NewDocumentRow>): Promise<void>;
  deleteDocuments(ids: string[]): Promise<void>;
  /** Chunks, embeds and replaces the chunks of a document atomically; throws on failure. */
  index(id: string, text: string): Promise<void>;
  storeFile(path: string, content: Buffer, contentType: string): Promise<void>;
  removeFiles(paths: string[]): Promise<void>;
}

export interface SharePointSource {
  list(): Promise<SharePointDriveItem[]>;
  download(itemId: string): Promise<Buffer>;
  permissions(itemId: string): Promise<SharePointPermission[]>;
}

export interface SharePointSyncDeps {
  source: SharePointSource;
  store: SharePointSyncStore;
  extract: (content: Buffer, fileName: string) => Promise<{ text: string }>;
  detectLanguage: (text: string) => string;
  policy: AudiencePolicy;
}

export type SyncAction =
  | 'imported'
  | 'updated'
  | 'criticality-changed'
  | 'removed'
  | 'duplicate-removed';

export interface SyncChange {
  action: SyncAction;
  documentId: string;
  fileName: string;
  criticality?: CriticalityLevel;
}

export interface SharePointSyncResult {
  totalFiles: number;
  newFiles: number;
  updatedFiles: number;
  skippedFiles: number;
  criticalityChanges: number;
  removedFiles: number;
  duplicatesRemoved: number;
  errors: Array<{ fileName: string; error: string }>;
  changes: SyncChange[];
}

function extension(fileName: string): string {
  const index = fileName.lastIndexOf('.');
  return index >= 0 ? fileName.slice(index).toLowerCase() : '';
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Unknown error';

/** True when the stored version was indexed after the file's last change. */
export function isUpToDate(
  doc: StoredSharePointDocument,
  item: Pick<SharePointDriveItem, 'lastModifiedDateTime'>,
): boolean {
  if (doc.ingestion_status !== 'indexed' || !doc.indexed_at) return false;
  return (
    new Date(item.lastModifiedDateTime).getTime() <=
    new Date(doc.indexed_at).getTime()
  );
}

/** Groups stored documents by item id; the first of each group is the one to keep. */
export function groupByItem(
  docs: StoredSharePointDocument[],
): Map<string, StoredSharePointDocument[]> {
  const groups = new Map<string, StoredSharePointDocument[]>();
  for (const doc of docs) {
    const itemId = sharePointItemId(doc.file_path);
    if (itemId) groups.set(itemId, [...(groups.get(itemId) ?? []), doc]);
  }
  const rank = (d: StoredSharePointDocument) =>
    d.ingestion_status === 'indexed' && d.indexed_at
      ? d.indexed_at
      : `0${d.updated_at}`;
  for (const group of groups.values())
    group.sort(
      (a, b) => rank(b).localeCompare(rank(a)) || a.id.localeCompare(b.id),
    );
  return groups;
}

export async function syncSharePoint(
  deps: SharePointSyncDeps,
): Promise<SharePointSyncResult> {
  const { source, store } = deps;
  // A failed listing throws before anything changes, so nothing is removed on a partial view.
  const items = await source.list();
  const groups = groupByItem(await store.listDocuments());
  const result: SharePointSyncResult = {
    totalFiles: items.length,
    newFiles: 0,
    updatedFiles: 0,
    skippedFiles: 0,
    criticalityChanges: 0,
    removedFiles: 0,
    duplicatesRemoved: 0,
    errors: [],
    changes: [],
  };

  const existing = new Map<string, StoredSharePointDocument>();
  for (const [itemId, [keep, ...duplicates]] of groups) {
    existing.set(itemId, keep!);
    if (duplicates.length === 0) continue;
    try {
      await store.deleteDocuments(duplicates.map((d) => d.id));
      result.duplicatesRemoved += duplicates.length;
      for (const d of duplicates)
        result.changes.push({
          action: 'duplicate-removed',
          documentId: d.id,
          fileName: d.file_path ?? itemId,
        });
    } catch (error) {
      result.errors.push({
        fileName: keep!.file_path ?? itemId,
        error: `Could not remove duplicate rows: ${message(error)}`,
      });
    }
  }

  for (const item of items) {
    const doc = existing.get(item.id);
    try {
      if (!SUPPORTED_SHAREPOINT_EXTENSIONS.has(extension(item.name))) {
        result.skippedFiles++;
        continue;
      }

      let criticality: CriticalityLevel;
      try {
        criticality = mapPermissionsToCriticality(
          await source.permissions(item.id),
          deps.policy,
        );
      } catch (error) {
        if (doc && doc.criticality !== 'high') {
          await store.updateDocument(doc.id, { criticality: 'high' });
          result.criticalityChanges++;
          result.changes.push({
            action: 'criticality-changed',
            documentId: doc.id,
            fileName: item.name,
            criticality: 'high',
          });
        }
        throw error;
      }

      if (doc && doc.criticality !== criticality) {
        await store.updateDocument(doc.id, { criticality });
        result.criticalityChanges++;
        result.changes.push({
          action: 'criticality-changed',
          documentId: doc.id,
          fileName: item.name,
          criticality,
        });
      }
      if (doc && isUpToDate(doc, item)) {
        result.skippedFiles++;
        continue;
      }

      const content = await source.download(item.id);
      const { text } = await deps.extract(content, item.name);
      if (!text.trim()) throw new Error('No text could be extracted.');
      const row: NewDocumentRow = {
        title: item.name.replace(/\.[^/.]+$/, ''),
        file_path: sharePointStoragePath(item),
        criticality,
        language: deps.detectLanguage(text),
      };

      const previousPath = doc?.file_path ?? null;
      let documentId: string;
      if (doc) {
        await store.updateDocument(doc.id, row);
        documentId = doc.id;
      } else {
        documentId = await store.insertDocument(row);
        // Known from now on, so a later step's failure is retried as an update, not a new row.
        existing.set(item.id, {
          id: documentId,
          file_path: row.file_path,
          criticality,
          ingestion_status: 'pending',
          indexed_at: null,
          updated_at: new Date().toISOString(),
        });
      }

      try {
        await store.index(documentId, text);
      } catch (error) {
        throw new Error(
          `Indexing failed; ${doc ? 'the previous version stays searchable' : 'the document is not searchable yet'} and the next sync retries: ${message(error)}`,
        );
      }
      if (doc) result.updatedFiles++;
      else result.newFiles++;
      result.changes.push({
        action: doc ? 'updated' : 'imported',
        documentId,
        fileName: item.name,
        criticality,
      });

      try {
        await store.storeFile(
          row.file_path,
          content,
          item.file?.mimeType ?? 'application/octet-stream',
        );
        if (previousPath && previousPath !== row.file_path)
          await store.removeFiles([previousPath]);
      } catch (error) {
        result.errors.push({
          fileName: item.name,
          error: `Indexed, but the original file could not be stored: ${message(error)}`,
        });
      }
    } catch (error) {
      result.errors.push({ fileName: item.name, error: message(error) });
    }
  }

  const listed = new Set(items.map((i) => i.id));
  const gone = [...existing.entries()]
    .filter(([itemId]) => !listed.has(itemId))
    .map(([, d]) => d);
  if (gone.length > 0) {
    try {
      await store.deleteDocuments(gone.map((d) => d.id));
      result.removedFiles = gone.length;
      for (const d of gone)
        result.changes.push({
          action: 'removed',
          documentId: d.id,
          fileName: d.file_path ?? d.id,
        });
    } catch (error) {
      result.errors.push({
        fileName: 'library',
        error: `Could not remove documents deleted from SharePoint: ${message(error)}`,
      });
      return result;
    }
    try {
      await store.removeFiles(
        gone.flatMap((d) => (d.file_path ? [d.file_path] : [])),
      );
    } catch (error) {
      result.errors.push({
        fileName: 'library',
        error: `Documents removed, but their stored files could not be deleted: ${message(error)}`,
      });
    }
  }
  return result;
}
