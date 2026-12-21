/*
 * Embedding model registry (finding A.1.3).
 *
 * Before: one vector(768) column filled by whichever model was configured
 * (nomic-embed-text locally, text-embedding-3-small in cloud mode), with no
 * record of which model produced a vector. Querying with the other model
 * compared vectors from unrelated spaces.
 *
 * After: every chunk records embedding_model_id; vectors must match the
 * registered model's dimension; every dense search requires the query's
 * model id and only compares vectors from that same model. Exactly one model
 * is active at a time; activating another one marks every chunk for
 * re-embedding (reindex queue). See docs/adr/0003-embedding-registry.md.
 */

create table if not exists public.embedding_models (
    id          text primary key,                 -- e.g. 'ollama/nomic-embed-text'
    provider    text not null,
    model       text not null,
    dimension   integer not null check (dimension between 1 and 16000),
    is_active   boolean not null default false,
    created_at  timestamptz not null default now()
);

create unique index if not exists embedding_models_one_active
    on public.embedding_models (is_active) where is_active;

alter table public.embedding_models enable row level security;
revoke all on table public.embedding_models from anon, authenticated;
grant select on table public.embedding_models to authenticated;
grant all on table public.embedding_models to service_role;
create policy embedding_models_read on public.embedding_models for select to authenticated using (true);

-- Legacy vectors (unknown producer) are registered as such so they are never
-- mixed with a new model.
insert into public.embedding_models (id, provider, model, dimension, is_active)
values ('legacy/unknown-768', 'legacy', 'unknown', 768, true)
on conflict (id) do nothing;

alter table public.document_chunks
    add column if not exists embedding_model_id text references public.embedding_models(id);

update public.document_chunks
   set embedding_model_id = 'legacy/unknown-768'
 where embedding is not null and embedding_model_id is null;

alter table public.document_chunks
    drop constraint if exists document_chunks_embedding_has_model;
alter table public.document_chunks
    add constraint document_chunks_embedding_has_model
        check (embedding is null or embedding_model_id is not null);

create index if not exists idx_document_chunks_embedding_model
    on public.document_chunks (embedding_model_id);

-- Dimension guard ------------------------------------------------------------
create or replace function kit.check_chunk_embedding_dimension() returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    expected integer;
begin
    if new.embedding is null then
        return new;
    end if;
    select m.dimension into expected from public.embedding_models m where m.id = new.embedding_model_id;
    if expected is null then
        raise exception 'unknown embedding model %', new.embedding_model_id using errcode = '23503';
    end if;
    if extensions.vector_dims(new.embedding) <> expected then
        raise exception 'embedding has % dimensions but model % produces %',
            extensions.vector_dims(new.embedding), new.embedding_model_id, expected
            using errcode = '22000';
    end if;
    return new;
end;
$$;

drop trigger if exists check_chunk_embedding_dimension on public.document_chunks;
create trigger check_chunk_embedding_dimension
    before insert or update of embedding, embedding_model_id on public.document_chunks
    for each row execute function kit.check_chunk_embedding_dimension();

-- Re-index queue ---------------------------------------------------------------
create table if not exists public.reindex_jobs (
    id               bigint generated always as identity primary key,
    target_model_id  text not null references public.embedding_models(id),
    status           text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
    total_chunks     integer not null default 0,
    done_chunks      integer not null default 0,
    error            text,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);

alter table public.reindex_jobs enable row level security;
revoke all on table public.reindex_jobs from anon, authenticated;
grant select on table public.reindex_jobs to authenticated;
grant all on table public.reindex_jobs to service_role;
create policy reindex_jobs_admin_read on public.reindex_jobs
    for select to authenticated using (public.current_user_role() = 'admin');

/** Admin-only: make a model active and queue a full re-index. */
create or replace function public.activate_embedding_model(target_model_id text) returns bigint
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    job_id bigint;
begin
    if auth.role() <> 'service_role' and public.current_user_role() is distinct from 'admin' then
        raise exception 'only administrators can change the embedding model' using errcode = '42501';
    end if;
    if not exists (select 1 from public.embedding_models where id = target_model_id) then
        raise exception 'unknown embedding model %', target_model_id using errcode = 'P0002';
    end if;
    update public.embedding_models set is_active = false where is_active and id <> target_model_id;
    update public.embedding_models set is_active = true where id = target_model_id;
    insert into public.reindex_jobs (target_model_id, total_chunks)
    values (target_model_id, (select count(*) from public.document_chunks))
    returning id into job_id;
    return job_id;
end;
$$;

revoke all on function public.activate_embedding_model(text) from public, anon;
grant execute on function public.activate_embedding_model(text) to authenticated, service_role;

-- Search functions now require the query's model ---------------------------
drop function if exists public.search_chunks_hybrid(extensions.vector, text, integer, double precision, double precision, double precision);
drop function if exists public.search_chunks_vector(extensions.vector, integer, double precision);

create or replace function public.search_chunks_vector(
    query_embedding extensions.vector,
    query_model_id text,
    match_count integer default 10,
    similarity_threshold float default 0.3
)
returns table (chunk_id uuid, document_id uuid, content text, chunk_index integer, metadata jsonb, similarity float)
language sql
stable
security invoker
set search_path = ''
as $$
    select dc.id, dc.document_id, dc.content, dc.chunk_index, dc.metadata,
           1 - (dc.embedding operator(extensions.<=>) query_embedding) as similarity
      from public.document_chunks dc
     where dc.embedding_model_id = query_model_id
       and 1 - (dc.embedding operator(extensions.<=>) query_embedding) > similarity_threshold
     order by dc.embedding operator(extensions.<=>) query_embedding
     limit match_count;
$$;

grant execute on function public.search_chunks_vector(extensions.vector, text, integer, float) to authenticated, service_role;

create or replace function public.search_chunks_hybrid(
    query_embedding extensions.vector,
    query_model_id text,
    search_query text,
    match_count integer default 10,
    similarity_threshold float default 0.3,
    vector_weight float default 0.6,
    fulltext_weight float default 0.4
)
returns table (
    chunk_id uuid, document_id uuid, content text, chunk_index integer, metadata jsonb,
    similarity float, fulltext_rank float, combined_score float,
    doc_title text, doc_criticality public.criticality_level, doc_type text,
    doc_language text, doc_site text, doc_version text
)
language sql
stable
security invoker
set search_path = ''
as $$
    with vector_results as (
        select v.*, row_number() over (order by v.similarity desc) as rrf_rank
          from public.search_chunks_vector(query_embedding, query_model_id, match_count * 2, similarity_threshold) v
    ),
    fulltext_results as (
        select f.*, row_number() over (order by f.rank desc) as rrf_rank
          from public.search_chunks_fulltext(search_query, match_count * 2) f
    ),
    merged as (
        select coalesce(v.chunk_id, f.chunk_id) as chunk_id,
               coalesce(v.document_id, f.document_id) as document_id,
               coalesce(v.content, f.content) as content,
               coalesce(v.chunk_index, f.chunk_index) as chunk_index,
               coalesce(v.metadata, f.metadata) as metadata,
               coalesce(v.similarity, 0) as similarity,
               coalesce(f.rank, 0) as fulltext_rank,
               vector_weight * coalesce(1.0 / (60 + v.rrf_rank), 0)
             + fulltext_weight * coalesce(1.0 / (60 + f.rrf_rank), 0) as combined_score
          from vector_results v
          full outer join fulltext_results f on v.chunk_id = f.chunk_id
    )
    select m.chunk_id, m.document_id, m.content, m.chunk_index, m.metadata,
           m.similarity, m.fulltext_rank, m.combined_score,
           d.title, d.criticality, d.doc_type, d.language, d.site, d.version
      from merged m
      join public.documents d on d.id = m.document_id
     order by m.combined_score desc
     limit match_count;
$$;

grant execute on function public.search_chunks_hybrid(extensions.vector, text, text, integer, float, float, float)
    to authenticated, service_role;

-- Finding A.1b.11: the corpus is English; make the default explicit.
alter table public.documents alter column language set default 'en';
