# 0003. Embedding model registry

Date: 2026-12-21. Status: accepted.

## Context
All vectors lived in one `vector(768)` column without a record of the producing model. Local mode used `nomic-embed-text`; cloud mode used `text-embedding-3-small` truncated to 768 dimensions. A query embedded with one model against vectors of the other returns meaningless neighbours.

## Options considered
1. One column per model. Simple queries, but a migration per model and wasted space.
2. A registry table plus `embedding_model_id` per chunk, filtered in every search. Chosen.
3. Separate tables per model. More isolation, more code paths.

## Decision
- `embedding_models` (id, provider, model, dimension, is_active; at most one active). Each chunk stores `embedding_model_id`; a check constraint requires it whenever a vector is present, and a trigger rejects vectors whose dimension differs from the model's.
- `search_chunks_vector` and `search_chunks_hybrid` require `query_model_id` and only compare vectors of that model. They set `hnsw.iterative_scan = relaxed_order` (pgvector 0.8) so the model filter cannot starve the HNSW candidate list.
- The query embedder is always built from the active registry row, never from the chat LLM mode. If the injected embedder's model is not the active one, or the embedder is unreachable, `HybridSearch` falls back to lexical search and reports `lastMode = 'lexical'`; it never sends a vector from another model.
- Changing the model: an administrator calls `request_embedding_model_switch(target)`, which queues a `reindex_jobs` row (one open job at most). The worker `runReindexJob` claims the job atomically, re-embeds every chunk that is not on the target model, reports progress, then calls `complete_reindex_job` (service role only), which locks the chunks and activates the target only when no chunk uses another model; if uploads arrived meanwhile it scans again. Administrators run it with `POST /api/admin/embeddings/reindex`. Queries keep the old model until activation. Chunks of one document are replaced atomically by `replace_document_chunks`.
- Vectors that existed before the registry are labelled `legacy/unknown-768` and a re-index job to the default model is queued automatically.

## Consequences
A wrong-model query returns nothing at the database level and degrades visibly to lexical search at the application level, never to wrong neighbours. The column keeps a fixed `vector(768)` type, so a model with another dimension needs a column-type migration; this will be done once, after the embedding bake-off. Integration tests (`packages/ingestion/src/__tests__/integration/`) cover ingestion, the re-index round trip and the model filter against the local database.
