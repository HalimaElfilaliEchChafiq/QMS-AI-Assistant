-- =============================================
-- Task prefixes for embedding models.
--
-- nomic-embed-text v1.5 requires a task instruction prefix: questions are
-- embedded as 'search_query: <text>' and passages as 'search_document: <text>'
-- (model card, huggingface.co/nomic-ai/nomic-embed-text-v1.5, read
-- 2026-12-21). The pipeline sent neither. Prefixes change the vectors, so they
-- are part of a registry model's identity: the prefixed variant is a new
-- registry row and existing vectors move to it through the re-index job.
-- =============================================

alter table public.embedding_models
    add column if not exists query_prefix text not null default '',
    add column if not exists document_prefix text not null default '';

comment on column public.embedding_models.query_prefix is 'Prepended to every search query before embedding.';
comment on column public.embedding_models.document_prefix is 'Prepended to every chunk before embedding.';

-- Everything that determines a model's vectors is immutable once registered:
-- changing it would silently invalidate every stored vector of that model.
create or replace function public.embedding_models_guard_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if (new.id, new.provider, new.model, new.dimension, new.query_prefix, new.document_prefix)
       is distinct from (old.id, old.provider, old.model, old.dimension, old.query_prefix, old.document_prefix) then
        raise exception 'embedding model % is immutable except for is_active; register a new model instead', old.id
            using errcode = '42501';
    end if;
    return new;
end;
$$;

drop trigger if exists embedding_models_guard_identity on public.embedding_models;
create trigger embedding_models_guard_identity
    before update on public.embedding_models
    for each row execute function public.embedding_models_guard_identity();

insert into public.embedding_models (id, provider, model, dimension, is_active, query_prefix, document_prefix)
values ('ollama/nomic-embed-text-v1.5-prefixed', 'ollama', 'nomic-embed-text', 768, false, 'search_query: ', 'search_document: ')
on conflict (id) do nothing;

-- Make the prefixed model the default. With no stored vectors it is activated
-- directly; otherwise a re-index job moves the vectors first (unless a job is
-- already open, in which case an administrator queues the switch later).
do $$
begin
    if not exists (select 1 from public.document_chunks where embedding is not null) then
        update public.embedding_models set is_active = false where is_active;
        update public.embedding_models set is_active = true where id = 'ollama/nomic-embed-text-v1.5-prefixed';
    elsif not exists (select 1 from public.reindex_jobs where status in ('queued', 'running')) then
        insert into public.reindex_jobs (target_model_id, total_chunks)
        select 'ollama/nomic-embed-text-v1.5-prefixed', count(*) from public.document_chunks;
    end if;
end;
$$;
