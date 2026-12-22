/**
 * Evaluation fixture shared by the retrieval and answer evaluations: ingest
 * the demo corpus into an empty local database through the production
 * pipeline and create one user per clearance level. Everything created here
 * is removed when the callback finishes, even on failure.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { type Chunk } from '@kit/ingestion/chunking';
import {
  type EmbeddingModelRow,
  type EmbeddingProvider,
  createEmbeddingProviderForModel,
} from '@kit/ingestion/embeddings';
import { getActiveEmbeddingModel } from '@kit/ingestion/hybrid-search';
import { ingestDocumentText } from '@kit/ingestion/pipeline';

import {
  CRITICALITY_ORDER,
  type CorpusDocument,
  type Criticality,
} from './corpus';
import {
  type Connection,
  assertEmptyDocuments,
  createEvalUser,
  serviceClient,
} from './supabase';

export interface FixtureOptions {
  /** Chunker applied to each document's text, given the document title. */
  chunker: (text: string, title: string) => Chunk[];
  ollamaUrl: string;
  log?: (message: string) => void;
}

export interface EvalFixture {
  admin: SupabaseClient;
  model: EmbeddingModelRow;
  provider: EmbeddingProvider;
  /** Corpus document of each created `documents` row id. */
  docByRowId: Map<string, CorpusDocument>;
  /** Every stored chunk, to tell unreachable evidence from retrieval misses. */
  storedChunks: Array<{ docId: string; content: string }>;
  /** A signed-in client per clearance level. */
  users: Record<Criticality, SupabaseClient>;
  chunkTotal: number;
  ingestSeconds: number;
}

export async function withEvalFixture<T>(
  conn: Connection,
  corpus: CorpusDocument[],
  options: FixtureOptions,
  run: (fixture: EvalFixture) => Promise<T>,
): Promise<T> {
  const log = options.log ?? (() => undefined);
  const admin = serviceClient(conn);
  await assertEmptyDocuments(admin);

  const model = await getActiveEmbeddingModel(admin);
  if (!model) throw new Error('No active embedding model is registered.');
  // EMBEDDING_DEVICE as in the app, so a run measures the configuration it reports (run-context.ts).
  const provider = createEmbeddingProviderForModel(model, {
    OLLAMA_BASE_URL: options.ollamaUrl,
    EMBEDDING_DEVICE: process.env.EMBEDDING_DEVICE,
  });

  const runId = `${Date.now()}`;
  const createdDocs: string[] = [];
  const createdUsers: string[] = [];
  try {
    const docByRowId = new Map<string, CorpusDocument>();
    const ingestStart = performance.now();
    let chunkTotal = 0;
    for (const doc of corpus) {
      const { data, error } = await admin
        .from('documents')
        .insert({
          title: `${doc.id} ${doc.title}`,
          file_path: `eval/${runId}/${doc.fileName}`,
          criticality: doc.criticality,
          doc_type: doc.doc_type,
          language: 'en',
          site: doc.site,
          version: doc.version,
          owner: doc.owner,
          source: 'manual',
        })
        .select('id')
        .single();
      if (error)
        throw new Error(
          `Could not create document ${doc.id}: ${error.message}`,
        );
      const rowId = data.id as string;
      createdDocs.push(rowId);
      docByRowId.set(rowId, doc);
      const result = await ingestDocumentText(
        admin,
        rowId,
        `${doc.title}\n\n${doc.body}`,
        {
          chunker: (text) => options.chunker(text, `${doc.id} ${doc.title}`),
          providerFactory: () => provider,
        },
      );
      chunkTotal += result.chunkCount;
    }
    const ingestSeconds = (performance.now() - ingestStart) / 1000;
    log(
      `Ingested ${corpus.length} documents, ${chunkTotal} chunks in ${ingestSeconds.toFixed(1)} s`,
    );

    const { data: stored, error: storedError } = await admin
      .from('document_chunks')
      .select('document_id, content')
      .in('document_id', createdDocs);
    if (storedError)
      throw new Error(`Could not read stored chunks: ${storedError.message}`);
    const storedChunks = (
      (stored ?? []) as Array<{ document_id: string; content: string }>
    ).map((c) => ({
      docId: docByRowId.get(c.document_id)!.id,
      content: c.content,
    }));

    const users = {} as Record<Criticality, SupabaseClient>;
    for (const level of CRITICALITY_ORDER) {
      const user = await createEvalUser(
        conn,
        admin,
        `eval-${level}-${runId}@example.test`,
        level,
      );
      createdUsers.push(user.id);
      users[level] = user.client;
    }

    return await run({
      admin,
      model,
      provider,
      docByRowId,
      storedChunks,
      users,
      chunkTotal,
      ingestSeconds,
    });
  } finally {
    if (createdDocs.length) {
      const { error } = await admin
        .from('documents')
        .delete()
        .in('id', createdDocs);
      if (error) log(`Cleanup failed for documents: ${error.message}`);
    }
    for (const id of createdUsers) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) log(`Cleanup failed for user ${id}: ${error.message}`);
    }
  }
}

/**
 * Run `body` with another registered embedding model active in the evaluation
 * database, then restore the model that was active before, even on failure.
 * Used to measure the baseline embedder without changing the database for good.
 */
export async function withActiveEmbeddingModel<T>(
  conn: Connection,
  modelId: string,
  body: () => Promise<T>,
): Promise<T> {
  const admin = serviceClient(conn);
  const activate = async (id: string) => {
    const off = await admin
      .from('embedding_models')
      .update({ is_active: false })
      .eq('is_active', true);
    if (off.error)
      throw new Error(
        `Could not deactivate the embedding model: ${off.error.message}`,
      );
    const on = await admin
      .from('embedding_models')
      .update({ is_active: true })
      .eq('id', id)
      .select('id');
    if (on.error)
      throw new Error(`Could not activate ${id}: ${on.error.message}`);
    if (!on.data?.length)
      throw new Error(`Embedding model ${id} is not registered.`);
  };
  const previous = await getActiveEmbeddingModel(admin);
  if (previous?.id === modelId) return body();
  await activate(modelId);
  try {
    return await body();
  } finally {
    if (previous) await activate(previous.id);
  }
}
