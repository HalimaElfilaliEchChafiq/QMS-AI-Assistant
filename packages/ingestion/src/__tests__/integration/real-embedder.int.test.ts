/**
 * Same pipeline as pipeline.int.test.ts, but with the real Ollama embedder of
 * the active registry model. Skipped when Ollama or the model is not available
 * (for example in CI), so a skip here is not a pass.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type EmbeddingModelRow,
  createEmbeddingProviderForModel,
} from '../../embeddings';
import { HybridSearch, getActiveEmbeddingModel } from '../../hybrid-search';
import { ingestDocumentText } from '../../pipeline';
import {
  assertDisposableDatabase,
  createUserClient,
  localSupabase,
  serviceClient,
} from './local-supabase';

const OLLAMA_URL = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
const conn = localSupabase();

async function ollamaHas(model: string): Promise<boolean> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    return (data.models ?? []).some(
      (m) => m.name === model || m.name === `${model}:latest`,
    );
  } catch {
    return false;
  }
}

const available = conn !== null && (await ollamaHas('bge-m3'));
const run = `${Date.now()}`;

describe.skipIf(!available)(
  'real embedder: upload to searchable with Ollama bge-m3 (the default model)',
  () => {
    const admin = serviceClient(conn!);
    const created: { docs: string[]; users: string[] } = {
      docs: [],
      users: [],
    };
    let model: EmbeddingModelRow;

    beforeAll(async () => {
      await assertDisposableDatabase(admin);
      const active = await getActiveEmbeddingModel(admin);
      if (!active) throw new Error('no active embedding model');
      model = active;
    });

    afterAll(async () => {
      if (created.docs.length)
        await admin.from('documents').delete().in('id', created.docs);
      for (const id of created.users) await admin.auth.admin.deleteUser(id);
    });

    it('finds a document by a paraphrased question through the dense branch', async () => {
      const { data: doc, error } = await admin
        .from('documents')
        .insert({
          title: `MSA procedure ${run}`,
          file_path: `test/${run}/msa.txt`,
          criticality: 'low',
          language: 'en',
        })
        .select('id')
        .single();
      if (error) throw error;
      created.docs.push(doc.id as string);

      const provider = createEmbeddingProviderForModel(model, {
        OLLAMA_BASE_URL: OLLAMA_URL,
      });
      await ingestDocumentText(
        admin,
        doc.id as string,
        'Measurement system analysis. Before a gauge is released for production use, a gauge repeatability and ' +
          'reproducibility study is performed with three appraisers, ten parts and three trials. A total GRR below ' +
          'ten percent of tolerance is acceptable; between ten and thirty percent requires approval by the quality manager.',
        { providerFactory: () => provider },
      );

      const user = await createUserClient(
        conn!,
        admin,
        `reader-${run}@example.test`,
        { role: 'user', criticality: 'low' },
      );
      created.users.push(user.id);
      const search = new HybridSearch(user.client, provider);
      const hits = await search.search(
        'How many operators and parts do we need for a gage R&R?',
        undefined,
        { limit: 5 },
      );

      expect(search.lastMode).toBe('hybrid');
      const hit = hits.find((h) => h.documentId === doc.id);
      expect(hit).toBeDefined();
      expect(hit!.similarity).toBeGreaterThan(0.3);
    });
  },
);
