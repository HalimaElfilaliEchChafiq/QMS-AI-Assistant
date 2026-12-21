-- Fixes from the second independent review (docs/AUDIT.md, "Independent reviews").
-- Earlier migrations on this branch are left unchanged from here on; every
-- change ships as a new migration.

-- ---------------------------------------------------------------------------
-- 1. admin_set_user_access: NULL means "unchanged", resolved under the lock,
--    so the API needs no pre-read (which row-level security hides) and two
--    concurrent edits cannot overwrite each other's field.
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_user_access(
    target_user_id uuid,
    new_role public.app_role default null,
    new_criticality public.criticality_level default null
) returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    caller uuid := auth.uid();
    final_role public.app_role;
    final_criticality public.criticality_level;
begin
    -- Cheap check first, so a non-admin never takes the locks below.
    if caller is null or (select a.role from public.accounts a where a.id = caller) is distinct from 'admin' then
        raise exception 'only administrators can change user access' using errcode = '42501';
    end if;

    -- Serialise access changes, then re-check the caller under the lock: when
    -- two administrators demote each other at the same time, the second call
    -- finds that its caller is no longer an administrator.
    perform 1 from public.accounts where role = 'admin' for update;
    if (select a.role from public.accounts a where a.id = caller) is distinct from 'admin' then
        raise exception 'only administrators can change user access' using errcode = '42501';
    end if;

    select coalesce(new_role, a.role), coalesce(new_criticality, a.criticality_level)
      into final_role, final_criticality
      from public.accounts a
     where a.id = target_user_id
       for update;
    if not found then
        raise exception 'user % not found', target_user_id using errcode = 'P0002';
    end if;

    if target_user_id = caller and final_role <> 'admin' then
        raise exception 'administrators cannot remove their own admin role' using errcode = '22023';
    end if;

    update public.accounts
       set role = final_role,
           criticality_level = final_criticality
     where id = target_user_id;

    insert into public.audit_trail (user_id, action, query)
    values (caller, 'role_change',
            format('target=%s role=%s criticality=%s', target_user_id, final_role, final_criticality));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. PFMEA reports are written only by the server after validation, so a
--    user cannot store rows with an Action Priority the code did not compute.
-- ---------------------------------------------------------------------------
drop policy if exists pfmea_reports_insert on public.pfmea_reports;
revoke insert, update on public.pfmea_reports from authenticated;

-- ---------------------------------------------------------------------------
-- 3. Atomic chunk replacement: delete and insert in one transaction, so a
--    failed ingestion never leaves a partial document and a re-ingestion has
--    no window without chunks. Worker only (service role).
--    p_chunks: [{ "content", "chunk_index", "metadata", "embedding" }]
-- ---------------------------------------------------------------------------
create or replace function public.replace_document_chunks(
    p_document_id uuid,
    p_model_id text,
    p_chunks jsonb
) returns integer
    language plpgsql
    security invoker
    set search_path = ''
as $$
declare
    inserted integer;
begin
    if jsonb_typeof(p_chunks) <> 'array' or jsonb_array_length(p_chunks) = 0 then
        raise exception 'p_chunks must be a non-empty array' using errcode = '22023';
    end if;

    delete from public.document_chunks where document_id = p_document_id;

    insert into public.document_chunks (document_id, content, chunk_index, metadata, embedding, embedding_model_id)
    select p_document_id,
           c->>'content',
           (c->>'chunk_index')::integer,
           coalesce(c->'metadata', '{}'::jsonb),
           (c->>'embedding')::extensions.vector,
           p_model_id
      from jsonb_array_elements(p_chunks) c;
    get diagnostics inserted = row_count;
    return inserted;
end;
$$;

revoke all on function public.replace_document_chunks(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.replace_document_chunks(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 4. complete_reindex_job: lock the chunks before counting, so no chunk from
--    another model can be written between the count and the activation.
-- ---------------------------------------------------------------------------
create or replace function public.complete_reindex_job(job_id bigint) returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    target text;
    remaining bigint;
begin
    -- Access control is the EXECUTE grant: service_role only.
    select j.target_model_id into target from public.reindex_jobs j where j.id = job_id for update;
    if target is null then
        raise exception 're-index job % not found', job_id using errcode = 'P0002';
    end if;
    lock table public.document_chunks in share row exclusive mode;
    lock table public.embedding_models in exclusive mode;
    select count(*) into remaining from public.document_chunks c
     where c.embedding is not null and c.embedding_model_id is distinct from target;
    if remaining > 0 then
        raise exception '% chunks still use another model', remaining using errcode = '55000';
    end if;
    update public.embedding_models set is_active = false where is_active and id <> target;
    update public.embedding_models set is_active = true where id = target;
    update public.reindex_jobs set status = 'done', updated_at = now() where id = job_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Vector search: iterative HNSW scans may return rows slightly out of
--    order (relaxed_order); re-sort in an outer query.
-- ---------------------------------------------------------------------------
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
set hnsw.iterative_scan = 'relaxed_order'
as $$
    select r.* from (
        select dc.id, dc.document_id, dc.content, dc.chunk_index, dc.metadata,
               1 - (dc.embedding operator(extensions.<=>) query_embedding) as similarity
          from public.document_chunks dc
         where dc.embedding_model_id = query_model_id
           and 1 - (dc.embedding operator(extensions.<=>) query_embedding) > similarity_threshold
         order by dc.embedding operator(extensions.<=>) query_embedding
         limit match_count
    ) r
    order by r.similarity desc;
$$;

-- ---------------------------------------------------------------------------
-- 6. Default local model aligned with .env.example (pending the bake-off).
-- ---------------------------------------------------------------------------
alter table public.llm_config alter column local_model set default 'qwen3.5:9b';
update public.llm_config set local_model = 'qwen3.5:9b' where local_model = 'llama3:latest';
