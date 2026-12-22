import { describe, expect, it } from 'vitest';

import type {
  SharePointDriveItem,
  SharePointPermission,
} from '../sharepoint-connector';
import { DEFAULT_AUDIENCE_POLICY } from '../sharepoint-permissions';
import {
  type NewDocumentRow,
  type SharePointSyncDeps,
  type StoredSharePointDocument,
  groupByItem,
  isUpToDate,
  syncSharePoint,
} from '../sharepoint-sync';

const everyone: SharePointPermission[] = [
  {
    id: 'e',
    roles: ['read'],
    grantedToV2: { group: { displayName: 'Everyone' } },
  },
];
const twoPeople: SharePointPermission[] = [
  {
    id: 'a',
    roles: ['read'],
    grantedToV2: { user: { displayName: 'A. Moreau' } },
  },
  {
    id: 'b',
    roles: ['read'],
    grantedToV2: { user: { displayName: 'K. Brandt' } },
  },
];

const item = (
  id: string,
  name: string,
  modified = '2027-01-10T00:00:00Z',
): SharePointDriveItem => ({
  id,
  name,
  webUrl: '',
  size: 1,
  lastModifiedDateTime: modified,
  createdDateTime: modified,
  file: { mimeType: 'application/pdf' },
});
const stored = (
  id: string,
  filePath: string,
  over: Partial<StoredSharePointDocument> = {},
): StoredSharePointDocument => ({
  id,
  file_path: filePath,
  criticality: 'low',
  ingestion_status: 'indexed',
  indexed_at: '2027-01-15T00:00:00Z',
  updated_at: '2027-01-01T00:00:00Z',
  ...over,
});

/** In-memory library and store that record every call. */
function harness(options: {
  items: SharePointDriveItem[];
  docs?: StoredSharePointDocument[];
  permissions?: Record<string, SharePointPermission[] | Error>;
  text?: Record<string, string>;
  failIndex?: Set<string>;
  failInsert?: boolean;
  failList?: boolean;
  failStoreFile?: boolean;
}) {
  const docs = new Map((options.docs ?? []).map((d) => [d.id, { ...d }]));
  const calls: string[] = [];
  const indexed: string[] = [];
  const files = new Map<string, number>();
  let nextId = 1;
  const deps: SharePointSyncDeps = {
    policy: DEFAULT_AUDIENCE_POLICY,
    detectLanguage: () => 'en',
    extract: async (content, name) => ({
      text: options.text?.[name] ?? content.toString(),
    }),
    source: {
      list: async () => {
        if (options.failList) throw new Error('Graph listing failed (503)');
        return options.items;
      },
      download: async (id) => {
        calls.push(`download ${id}`);
        return Buffer.from(`content of ${id}`);
      },
      permissions: async (id) => {
        const p = options.permissions?.[id] ?? everyone;
        if (p instanceof Error) throw p;
        return p;
      },
    },
    store: {
      listDocuments: async () => [...docs.values()],
      insertDocument: async (row: NewDocumentRow) => {
        if (options.failInsert) throw new Error('insert refused');
        const id = `new-${nextId++}`;
        docs.set(id, {
          id,
          file_path: row.file_path,
          criticality: row.criticality,
          ingestion_status: 'pending',
          indexed_at: null,
          updated_at: '2027-02-01T00:00:00Z',
        });
        calls.push(`insert ${id} ${row.criticality}`);
        return id;
      },
      updateDocument: async (id, patch) => {
        Object.assign(docs.get(id)!, patch);
        calls.push(`update ${id} ${JSON.stringify(patch)}`);
      },
      deleteDocuments: async (ids) => {
        for (const id of ids) docs.delete(id);
        calls.push(`delete ${ids.join(',')}`);
      },
      index: async (id) => {
        if (options.failIndex?.has(id)) {
          docs.get(id)!.ingestion_status = 'failed';
          throw new Error('embedding service unavailable');
        }
        Object.assign(docs.get(id)!, {
          ingestion_status: 'indexed',
          indexed_at: '2027-02-01T00:00:00Z',
        });
        indexed.push(id);
      },
      storeFile: async (path, content) => {
        if (options.failStoreFile) throw new Error('storage full');
        files.set(path, content.length);
      },
      removeFiles: async (paths) => {
        for (const p of paths) files.delete(p);
        calls.push(`remove-files ${paths.join(',')}`);
      },
    },
  };
  return { deps, docs, calls, indexed, files };
}

describe('helpers', () => {
  it('treats a document as up to date only when indexed after the last change', () => {
    expect(
      isUpToDate(stored('d', 'sharepoint/A.pdf'), item('A', 'a.pdf')),
    ).toBe(true);
    expect(
      isUpToDate(
        stored('d', 'sharepoint/A.pdf'),
        item('A', 'a.pdf', '2027-01-20T00:00:00Z'),
      ),
    ).toBe(false);
    expect(
      isUpToDate(
        stored('d', 'sharepoint/A.pdf', { ingestion_status: 'failed' }),
        item('A', 'a.pdf'),
      ),
    ).toBe(false);
    expect(
      isUpToDate(
        stored('d', 'sharepoint/A.pdf', { indexed_at: null }),
        item('A', 'a.pdf'),
      ),
    ).toBe(false);
  });

  it('groups rows by item id with the most recently indexed first', () => {
    const groups = groupByItem([
      stored('old', 'sharepoint/A_a.pdf', {
        indexed_at: '2027-01-01T00:00:00Z',
      }),
      stored('failed', 'sharepoint/A_a.pdf', {
        ingestion_status: 'failed',
        updated_at: '2027-03-01T00:00:00Z',
      }),
      stored('new', 'sharepoint/A.pdf', { indexed_at: '2027-02-01T00:00:00Z' }),
      stored('manual', 'uploads/x.pdf'),
    ]);
    expect([...groups.keys()]).toEqual(['A']);
    expect(groups.get('A')!.map((d) => d.id)).toEqual(['new', 'old', 'failed']);
  });
});

describe('syncSharePoint', () => {
  it('imports new files with the criticality of their audience', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf'), item('B', 'Pricing.docx')],
      permissions: { B: twoPeople },
    });
    const result = await syncSharePoint(h.deps);
    expect(result).toMatchObject({ newFiles: 2, updatedFiles: 0, errors: [] });
    expect(
      [...h.docs.values()].map((d) => [d.file_path, d.criticality]),
    ).toEqual([
      ['sharepoint/A.pdf', 'low'],
      ['sharepoint/B.docx', 'high'],
    ]);
    expect([...h.files.keys()]).toEqual([
      'sharepoint/A.pdf',
      'sharepoint/B.docx',
    ]);
  });

  it('re-derives criticality for unchanged files without downloading them', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf')],
      docs: [stored('d1', 'sharepoint/A.pdf')],
      permissions: { A: twoPeople },
    });
    const result = await syncSharePoint(h.deps);
    expect(result).toMatchObject({ skippedFiles: 1, criticalityChanges: 1 });
    expect(h.docs.get('d1')!.criticality).toBe('high');
    expect(h.calls.some((c) => c.startsWith('download'))).toBe(false);
  });

  it('raises an existing document to high when its permissions cannot be read', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf')],
      docs: [stored('d1', 'sharepoint/A.pdf')],
      permissions: { A: new Error('permissions 403') },
    });
    const result = await syncSharePoint(h.deps);
    expect(h.docs.get('d1')!.criticality).toBe('high');
    expect(result.errors).toEqual([
      { fileName: 'QP-07.pdf', error: 'permissions 403' },
    ]);
    expect(result.changes).toEqual([
      {
        action: 'criticality-changed',
        documentId: 'd1',
        fileName: 'QP-07.pdf',
        criticality: 'high',
      },
    ]);
  });

  it('does not import a new file whose permissions cannot be read', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf')],
      permissions: { A: new Error('permissions 403') },
    });
    const result = await syncSharePoint(h.deps);
    expect(h.docs.size).toBe(0);
    expect(result.newFiles).toBe(0);
  });

  it('updates a changed file in place and keeps the row', async () => {
    const h = harness({
      items: [item('A', 'QP-07 rev B.pdf', '2027-01-20T00:00:00Z')],
      docs: [stored('d1', 'sharepoint/A_QP-07.pdf')],
    });
    const result = await syncSharePoint(h.deps);
    expect(result).toMatchObject({ updatedFiles: 1, newFiles: 0 });
    expect(h.indexed).toEqual(['d1']);
    expect(h.docs.get('d1')).toMatchObject({ file_path: 'sharepoint/A.pdf' });
    expect(h.calls).not.toContain('delete d1');
    // The file stored under the old name is removed after the new one is written.
    expect(h.calls).toContain('remove-files sharepoint/A_QP-07.pdf');
  });

  it('keeps the previous version when indexing fails, and retries on the next sync', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf', '2027-01-20T00:00:00Z')],
      docs: [stored('d1', 'sharepoint/A.pdf')],
      failIndex: new Set(['d1']),
    });
    const first = await syncSharePoint(h.deps);
    expect(first.updatedFiles).toBe(0);
    expect(first.errors[0]!.error).toMatch(/previous version stays searchable/);
    expect(h.docs.has('d1')).toBe(true);

    const retry = harness({
      items: [item('A', 'QP-07.pdf', '2027-01-01T00:00:00Z')],
      docs: [...h.docs.values()],
    });
    const second = await syncSharePoint(retry.deps);
    expect(second.updatedFiles).toBe(1);
    expect(retry.indexed).toEqual(['d1']);
  });

  it('reports a new document that could not be indexed', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf')],
      failIndex: new Set(['new-1']),
    });
    const result = await syncSharePoint(h.deps);
    expect(result.errors[0]!.error).toMatch(
      /not searchable yet and the next sync retries/,
    );
    expect(h.docs.get('new-1')!.ingestion_status).toBe('failed');
  });

  it('removes duplicate rows of one item, keeping the most recently indexed', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf')],
      docs: [
        stored('old', 'sharepoint/A_QP-07.pdf', {
          indexed_at: '2027-01-02T00:00:00Z',
        }),
        stored('keep', 'sharepoint/A_QP-07.pdf'),
      ],
    });
    const result = await syncSharePoint(h.deps);
    expect(result.duplicatesRemoved).toBe(1);
    expect([...h.docs.keys()]).toEqual(['keep']);
  });

  it('removes documents deleted from the library, with their files', async () => {
    const h = harness({
      items: [item('A', 'QP-07.pdf')],
      docs: [
        stored('d1', 'sharepoint/A.pdf'),
        stored('gone', 'sharepoint/Z.pdf'),
        stored('upload', 'uploads/manual.pdf'),
      ],
    });
    const result = await syncSharePoint(h.deps);
    expect(result.removedFiles).toBe(1);
    expect([...h.docs.keys()].sort()).toEqual(['d1', 'upload']);
    expect(h.calls).toContain('remove-files sharepoint/Z.pdf');
  });

  it('changes nothing when the listing fails', async () => {
    const h = harness({
      items: [],
      docs: [stored('d1', 'sharepoint/A.pdf')],
      failList: true,
    });
    await expect(syncSharePoint(h.deps)).rejects.toThrow(/listing failed/);
    expect(h.docs.size).toBe(1);
    expect(h.calls).toEqual([]);
  });

  it('skips unsupported files and reports empty extractions and insert failures', async () => {
    const h = harness({
      items: [item('A', 'drawing.dwg'), item('B', 'scan.pdf')],
      text: { 'scan.pdf': '  ' },
    });
    const result = await syncSharePoint(h.deps);
    expect(result.skippedFiles).toBe(1);
    expect(result.errors).toEqual([
      { fileName: 'scan.pdf', error: 'No text could be extracted.' },
    ]);

    const refused = harness({
      items: [item('A', 'QP-07.pdf')],
      failInsert: true,
    });
    expect((await syncSharePoint(refused.deps)).errors).toEqual([
      { fileName: 'QP-07.pdf', error: 'insert refused' },
    ]);
  });

  it('counts a document as indexed even when the original file cannot be stored', async () => {
    const h = harness({ items: [item('A', 'QP-07.pdf')], failStoreFile: true });
    const result = await syncSharePoint(h.deps);
    expect(result.newFiles).toBe(1);
    expect(result.errors[0]!.error).toMatch(
      /could not be stored: storage full/,
    );
  });
});
