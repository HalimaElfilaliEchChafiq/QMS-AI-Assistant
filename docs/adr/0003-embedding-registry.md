# 0003. Embedding model registry

Date: 2026-12-21. Status: accepted.

## Context
All vectors lived in one `vector(768)` column without a record of the producing model. Local mode used `nomic-embed-text`; cloud mode used `text-embedding-3-small` truncated to 768 dimensions. A query embedded with one model against vectors of the other returns meaningless neighbours.

## Options considered
1. One column per model. Simple queries, but a migration per model and wasted space.
2. A registry table plus `embedding_model_id` per chunk, filtered in every search. Chosen.
3. Separate tables per model. More isolation, more code paths.

## Decision
`embedding_models` (id, provider, model, dimension, is_active; at most one active). Each chunk stores `embedding_model_id`; a trigger rejects vectors whose dimension differs from the model's. `search_chunks_vector` and `search_chunks_hybrid` require `query_model_id` and only compare vectors of that model. The application checks the active model before searching and raises `EmbeddingModelMismatchError` otherwise. `activate_embedding_model` switches the active model and queues a `reindex_jobs` row. Existing vectors are registered as `legacy/unknown-768`.

## Consequences
A wrong-model query returns nothing at the database level and an explicit error at the application level, never wrong neighbours. The column keeps a fixed type, so a model with a different dimension needs a column-type migration; this will be done once after the embedding bake-off.