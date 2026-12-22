-- =============================================
-- Embeddings of any registered dimension, and BGE-M3 as the default model.
--
-- The embedding bake-off (reports/embeddings.md, ADR 0013) selected BGE-M3
-- (1,024 dimensions). The column was typed vector(768), so a 1,024-d model
-- could not be stored at all. The column becomes dimension-free; the
-- registry trigger kit.check_chunk_embedding_dimension already rejects any
-- vector whose dimension differs from its model's.
--
-- HNSW needs a fixed dimension, so there is one partial expression index per
-- dimension in use. search_chunks_vector builds its query with the dimension
-- as a literal, which lets the planner match the partial index.
-- =============================================

drop index if exists public.idx_document_chunks_embedding;

-- The dimension trigger fires on 'update of embedding', which pins the column
-- type; it is recreated unchanged right after.
drop trigger if exists check_chunk_embedding_dimension on public.document_chunks;
alter table public.document_chunks
    alter column embedding type extensions.vector using embedding::extensions.vector;
create trigger check_chunk_embedding_dimension
    before insert or update of embedding, embedding_model_id on public.document_chunks
    for each row execute function kit.check_chunk_embedding_dimension();

create index if not exists idx_document_chunks_embedding_768
    on public.document_chunks
    using hnsw ((embedding::extensions.vector(768)) extensions.vector_cosine_ops)
    with (m = 16, ef_construction = 64)
    where extensions.vector_dims(embedding) = 768;

create index if not exists idx_document_chunks_embedding_1024
    on public.document_chunks
    using hnsw ((embedding::extensions.vector(1024)) extensions.vector_cosine_ops)
    with (m = 16, ef_construction = 64)
    where extensions.vector_dims(embedding) = 1024;

-- Same signature, result and access model as before (security invoker, so
-- the RLS policies on document_chunks and documents still apply). New: a
-- query vector whose dimension differs from the model's is an error instead
-- of an empty result, so a caller can never compare vectors of two models.
create or replace function public.search_chunks_vector(
    query_embedding extensions.vector,
    query_model_id text,
    match_count integer default 10,
    similarity_threshold float default 0.3
)
returns table (chunk_id uuid, document_id uuid, content text, chunk_index integer, metadata jsonb, similarity float)
language plpgsql
stable
security invoker
set search_path = ''
set hnsw.iterative_scan = 'relaxed_order'
as $$
declare
    dims integer;
    expected integer;
begin
    select m.dimension into expected from public.embedding_models m where m.id = query_model_id;
    if expected is null then
        return;
    end if;
    dims := extensions.vector_dims(query_embedding);
    if dims <> expected then
        raise exception 'query embedding has % dimensions but model % produces %', dims, query_model_id, expected
            using errcode = '22000';
    end if;

    -- dims is an integer read from the registry check above, never user text.
    return query execute format(
        $q$
        select r.* from (
            select dc.id, dc.document_id, dc.content, dc.chunk_index, dc.metadata,
                   (1 - (dc.embedding::extensions.vector(%1$s) operator(extensions.<=>) $1::extensions.vector(%1$s)))::float as similarity
              from public.document_chunks dc
             where extensions.vector_dims(dc.embedding) = %1$s
               and dc.embedding_model_id = $2
               and 1 - (dc.embedding::extensions.vector(%1$s) operator(extensions.<=>) $1::extensions.vector(%1$s)) > $4
             order by dc.embedding::extensions.vector(%1$s) operator(extensions.<=>) $1::extensions.vector(%1$s)
             limit $3
        ) r
        order by r.similarity desc
        $q$, dims)
        using query_embedding, query_model_id, match_count, similarity_threshold;
end;
$$;

revoke all on function public.search_chunks_vector(extensions.vector, text, integer, float) from public, anon;
grant execute on function public.search_chunks_vector(extensions.vector, text, integer, float) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- BGE-M3 (BAAI/bge-m3, MIT), served by Ollama as 'bge-m3'. Its model card
-- uses no instruction prefix for dense retrieval (read 2026-12-22).
-- ---------------------------------------------------------------------------
insert into public.embedding_models (id, provider, model, dimension, is_active, query_prefix, document_prefix)
values ('ollama/bge-m3', 'ollama', 'bge-m3', 1024, false, '', '')
on conflict (id) do nothing;

-- Same activation rule as the prefix migration: direct when no vector is
-- stored, otherwise through a re-index job unless one is already open.
do $$
begin
    if not exists (select 1 from public.document_chunks where embedding is not null) then
        update public.embedding_models set is_active = false where is_active;
        update public.embedding_models set is_active = true where id = 'ollama/bge-m3';
    elsif not exists (select 1 from public.reindex_jobs where status in ('queued', 'running')) then
        insert into public.reindex_jobs (target_model_id, total_chunks)
        select 'ollama/bge-m3', count(*) from public.document_chunks;
    end if;
end;
$$;
