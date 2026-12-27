-- Caseleaf AI — Fresh Supabase PostgreSQL + pgvector Setup Script
-- Run this entire file once in the Supabase SQL Editor on a new project.
-- Idempotent where safe so re-running does not break an existing project.

create extension if not exists pgcrypto;
create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- 1. Core Profiles & User Settings
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'researcher' check (role in ('lawyer', 'student', 'researcher', 'admin')),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'hinglish')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  selected_model text not null default 'gemini-helium',
  retrieval_mode text not null default 'hybrid' check (retrieval_mode in ('hybrid', 'gemini_only', 'local_search')),
  default_jurisdiction text not null default 'India',
  response_language text not null default 'auto' check (response_language in ('auto', 'en', 'hi', 'hinglish')),
  last_model_check_at timestamptz,
  last_model_status text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Cases (Matters) & Strict Membership
-- ---------------------------------------------------------------------------

create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  matter_number text not null default '',
  jurisdiction text not null default 'India',
  court_or_forum text not null default '',
  description text not null default '',
  status text not null default 'active' check (status in ('active', 'archived', 'sample')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.case_members (
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  member_role text not null default 'owner' check (member_role in ('owner', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

-- Helper: verify current authenticated user is a member of a case
create or replace function public.is_case_member(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
  );
$$;

create or replace function public.is_case_editor(target_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.case_members cm
    where cm.case_id = target_case_id
      and cm.user_id = auth.uid()
      and cm.member_role in ('owner', 'editor')
  );
$$;

-- Automatically add case owner to case_members
create or replace function public.handle_new_case_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.case_members (case_id, user_id, member_role)
  values (new.id, new.owner_id, 'owner')
  on conflict (case_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_new_case_owner on public.cases;
create trigger trg_new_case_owner
  after insert on public.cases
  for each row execute function public.handle_new_case_owner();

-- Automatically create profile & settings on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;

  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 3. Knowledge Base: Collections, Documents, Versions, Pages, Chunks & Media
-- ---------------------------------------------------------------------------

create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  created_by uuid not null references auth.users (id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  collection_id uuid references public.collections (id) on delete set null,
  uploaded_by uuid not null references auth.users (id) on delete cascade,
  title text not null,
  doc_type text not null default 'case_record' check (
    doc_type in ('agreement', 'legislation', 'judgment', 'case_record', 'spreadsheet', 'web_snapshot', 'media_transcript', 'note', 'scan')
  ),
  source_kind text not null default 'upload' check (source_kind in ('upload', 'paste', 'web', 'media', 'sample')),
  original_filename text,
  mime_type text not null default 'text/plain',
  file_size_bytes bigint not null default 0,
  sha256_hash text,
  storage_path text,
  jurisdiction text not null default 'India',
  document_date date,
  effective_date date,
  tags text[] not null default '{}',
  current_version int not null default 1,
  status text not null default 'queued' check (
    status in ('queued', 'processing', 'ready', 'needs_review', 'error', 'disabled', 'deleted')
  ),
  status_message text not null default '',
  is_approved boolean not null default true,
  is_signed_verified boolean,
  has_uncertain_fields boolean not null default false,
  uncertain_flags jsonb not null default '[]'::jsonb,
  page_count int not null default 0,
  duplicate_of uuid references public.documents (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number int not null,
  storage_path text,
  sha256_hash text,
  raw_text_snapshot text not null default '',
  cleaned_text_snapshot text not null default '',
  change_summary text not null default 'Initial upload',
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (document_id, version_number)
);

create table if not exists public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number int not null default 1,
  page_number int not null,
  extraction_method text not null default 'native' check (
    extraction_method in ('native', 'gemini_vision', 'hybrid', 'spreadsheet', 'web', 'transcript', 'manual_correction')
  ),
  quality_score numeric(4,3) not null default 1.000,
  raw_text text not null default '',
  cleaned_text text not null default '',
  noise_suppressed jsonb not null default '[]'::jsonb,
  uncertain_spans jsonb not null default '[]'::jsonb,
  bounding_boxes jsonb not null default '[]'::jsonb,
  char_offsets jsonb not null default '{}'::jsonb,
  start_timestamp_sec numeric(10,2),
  end_timestamp_sec numeric(10,2),
  needs_review boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.evidence_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  version_number int not null default 1,
  page_number int not null default 1,
  clause_label text not null default '',
  doc_type text not null default 'case_record',
  jurisdiction text not null default 'India',
  document_date date,
  content text not null,
  raw_excerpt text not null default '',
  start_offset int not null default 0,
  end_offset int not null default 0,
  bbox jsonb,
  start_timestamp_sec numeric(10,2),
  end_timestamp_sec numeric(10,2),
  is_proviso_or_exception boolean not null default false,
  has_negation boolean not null default false,
  has_uncertain_values boolean not null default false,
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('english', coalesce(clause_label, '') || ' ' || coalesce(content, ''))) stored,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4. Persistent Resumable Ingestion Jobs
-- ---------------------------------------------------------------------------

create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  created_by uuid not null references auth.users (id) on delete cascade,
  job_type text not null check (job_type in ('ingest', 'reprocess', 'ocr_vision', 'embed', 'transcribe', 'web_refresh', 'purge')),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  progress_pct int not null default 0 check (progress_pct between 0 and 100),
  current_step text not null default 'Queued',
  batch_cursor int not null default 0,
  batch_size int not null default 10,
  attempts int not null default 0,
  max_attempts int not null default 3,
  last_error text,
  locked_at timestamptz,
  run_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 5. Authorised Website Sources & Snapshots
-- ---------------------------------------------------------------------------

create table if not exists public.website_sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  document_id uuid references public.documents (id) on delete set null,
  created_by uuid not null references auth.users (id) on delete cascade,
  url text not null,
  source_mode text not null default 'page' check (source_mode in ('page', 'sitemap')),
  refresh_interval_hours int not null default 168,
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  latest_content_hash text,
  latest_snapshot text not null default '',
  previous_snapshot text not null default '',
  status_message text not null default '',
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 6. Research Chats, Messages, Citations, Saved Answers, Templates & Reports
-- ---------------------------------------------------------------------------

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New Research',
  selected_document_ids uuid[] not null default '{}',
  research_mode text not null default 'general',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  language text not null default 'en',
  provider text not null default 'gemini' check (provider in ('gemini', 'local_search', 'system')),
  model_used text,
  verification_summary jsonb not null default '{}'::jsonb,
  claims jsonb not null default '[]'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  contrary_notes jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  edited_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  title text not null,
  question text not null default '',
  answer_markdown text not null,
  citations jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.research_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  category text not null default 'agreement_review',
  prompt_template text not null,
  description text not null default '',
  is_shared boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  report_type text not null default 'research_memo',
  content_markdown text not null,
  citations jsonb not null default '[]'::jsonb,
  export_format text not null default 'pdf' check (export_format in ('pdf', 'docx', 'markdown')),
  storage_path text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 7. Indexes for Fast Permission-Scoped Hybrid Retrieval
-- ---------------------------------------------------------------------------

create index if not exists idx_case_members_user on public.case_members (user_id);
create index if not exists idx_documents_case_status on public.documents (case_id, status) where deleted_at is null;
create index if not exists idx_documents_hash on public.documents (case_id, sha256_hash) where sha256_hash is not null;
create index if not exists idx_document_pages_doc_ver on public.document_pages (document_id, version_number, page_number);
create index if not exists idx_chunks_case_doc on public.evidence_chunks (case_id, document_id, version_number);
create index if not exists idx_chunks_fts on public.evidence_chunks using gin (fts);
create index if not exists idx_chunks_embedding on public.evidence_chunks using ivfflat (embedding vector_cosine_ops) with (lists = 50);
create index if not exists idx_jobs_pending on public.ingestion_jobs (status, run_after) where status in ('queued', 'running');
create index if not exists idx_conversations_case_user on public.conversations (case_id, user_id, updated_at desc);
create index if not exists idx_messages_conversation on public.messages (conversation_id, created_at asc);

-- ---------------------------------------------------------------------------
-- 8. Row Level Security (RLS) Policies — Strict Cross-User Isolation
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.cases enable row level security;
alter table public.case_members enable row level security;
alter table public.collections enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.document_pages enable row level security;
alter table public.evidence_chunks enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.website_sources enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.saved_answers enable row level security;
alter table public.research_templates enable row level security;
alter table public.reports enable row level security;

-- Profiles & settings
drop policy if exists "profiles_self" on public.profiles;
create policy "profiles_self" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "settings_self" on public.user_settings;
create policy "settings_self" on public.user_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Cases & membership
drop policy if exists "cases_member_read" on public.cases;
create policy "cases_member_read" on public.cases
  for select using (public.is_case_member(id));

drop policy if exists "cases_owner_insert" on public.cases;
create policy "cases_owner_insert" on public.cases
  for insert with check (auth.uid() = owner_id);

drop policy if exists "cases_editor_update" on public.cases;
create policy "cases_editor_update" on public.cases
  for update using (public.is_case_editor(id)) with check (public.is_case_editor(id));

drop policy if exists "cases_owner_delete" on public.cases;
create policy "cases_owner_delete" on public.cases
  for delete using (auth.uid() = owner_id);

drop policy if exists "case_members_read" on public.case_members;
create policy "case_members_read" on public.case_members
  for select using (user_id = auth.uid() or public.is_case_member(case_id));

drop policy if exists "case_members_owner_manage" on public.case_members;
create policy "case_members_owner_manage" on public.case_members
  for all using (
    exists (select 1 from public.cases c where c.id = case_id and c.owner_id = auth.uid())
  ) with check (
    exists (select 1 from public.cases c where c.id = case_id and c.owner_id = auth.uid())
  );

-- Knowledge base tables (scoped strictly by case membership)
drop policy if exists "collections_member" on public.collections;
create policy "collections_member" on public.collections
  for all using (public.is_case_member(case_id)) with check (public.is_case_editor(case_id));

drop policy if exists "documents_member_read" on public.documents;
create policy "documents_member_read" on public.documents
  for select using (public.is_case_member(case_id) and deleted_at is null);

drop policy if exists "documents_editor_write" on public.documents;
create policy "documents_editor_write" on public.documents
  for insert with check (public.is_case_editor(case_id) and uploaded_by = auth.uid());

drop policy if exists "documents_editor_update" on public.documents;
create policy "documents_editor_update" on public.documents
  for update using (public.is_case_editor(case_id)) with check (public.is_case_editor(case_id));

drop policy if exists "documents_editor_delete" on public.documents;
create policy "documents_editor_delete" on public.documents
  for delete using (public.is_case_editor(case_id));

drop policy if exists "doc_versions_member" on public.document_versions;
create policy "doc_versions_member" on public.document_versions
  for select using (public.is_case_member(case_id));

drop policy if exists "doc_pages_member" on public.document_pages;
create policy "doc_pages_member" on public.document_pages
  for select using (public.is_case_member(case_id));

drop policy if exists "chunks_member" on public.evidence_chunks;
create policy "chunks_member" on public.evidence_chunks
  for select using (public.is_case_member(case_id));

drop policy if exists "jobs_member" on public.ingestion_jobs;
create policy "jobs_member" on public.ingestion_jobs
  for select using (public.is_case_member(case_id));

drop policy if exists "websites_member" on public.website_sources;
create policy "websites_member" on public.website_sources
  for all using (public.is_case_member(case_id)) with check (public.is_case_editor(case_id));

-- Private chat history, saved answers, templates & reports
drop policy if exists "conversations_self_member" on public.conversations;
create policy "conversations_self_member" on public.conversations
  for all using (user_id = auth.uid() and public.is_case_member(case_id))
  with check (user_id = auth.uid() and public.is_case_member(case_id));

drop policy if exists "messages_self_member" on public.messages;
create policy "messages_self_member" on public.messages
  for all using (user_id = auth.uid() and public.is_case_member(case_id))
  with check (user_id = auth.uid() and public.is_case_member(case_id));

drop policy if exists "saved_answers_self_member" on public.saved_answers;
create policy "saved_answers_self_member" on public.saved_answers
  for all using (user_id = auth.uid() and public.is_case_member(case_id))
  with check (user_id = auth.uid() and public.is_case_member(case_id));

drop policy if exists "templates_self_or_shared" on public.research_templates;
create policy "templates_self_or_shared" on public.research_templates
  for select using (user_id = auth.uid() or is_shared = true);

drop policy if exists "templates_self_write" on public.research_templates;
create policy "templates_self_write" on public.research_templates
  for insert with check (user_id = auth.uid());

drop policy if exists "templates_self_update" on public.research_templates;
create policy "templates_self_update" on public.research_templates
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "templates_self_delete" on public.research_templates;
create policy "templates_self_delete" on public.research_templates
  for delete using (user_id = auth.uid());

drop policy if exists "reports_self_member" on public.reports;
create policy "reports_self_member" on public.reports
  for all using (user_id = auth.uid() and public.is_case_member(case_id))
  with check (user_id = auth.uid() and public.is_case_member(case_id));

-- ---------------------------------------------------------------------------
-- 9. Permission-Scoped Hybrid Retrieval RPC (Semantic + Full-Text)
-- ---------------------------------------------------------------------------

create or replace function public.match_evidence_chunks(
  p_case_id uuid,
  p_query_text text,
  p_query_embedding vector(768) default null,
  p_document_ids uuid[] default null,
  p_jurisdiction text default null,
  p_date_from date default null,
  p_date_to date default null,
  p_match_count int default 18
)
returns table (
  id uuid,
  document_id uuid,
  version_number int,
  page_number int,
  clause_label text,
  doc_type text,
  jurisdiction text,
  document_date date,
  content text,
  raw_excerpt text,
  start_offset int,
  end_offset int,
  bbox jsonb,
  start_timestamp_sec numeric,
  end_timestamp_sec numeric,
  is_proviso_or_exception boolean,
  has_negation boolean,
  has_uncertain_values boolean,
  semantic_score double precision,
  keyword_score double precision,
  combined_score double precision
)
language sql
stable
security invoker
set search_path = public
as $$
  with allowed_docs as (
    select d.id, d.current_version
    from public.documents d
    where d.case_id = p_case_id
      and d.deleted_at is null
      and d.is_approved = true
      and d.status in ('ready', 'needs_review')
      and public.is_case_member(d.case_id)
      and (p_document_ids is null or array_length(p_document_ids, 1) is null or d.id = any(p_document_ids))
      and (p_jurisdiction is null or p_jurisdiction = '' or d.jurisdiction ilike p_jurisdiction)
      and (p_date_from is null or d.document_date is null or d.document_date >= p_date_from)
      and (p_date_to is null or d.document_date is null or d.document_date <= p_date_to)
  ),
  scored as (
    select
      c.id,
      c.document_id,
      c.version_number,
      c.page_number,
      c.clause_label,
      c.doc_type,
      c.jurisdiction,
      c.document_date,
      c.content,
      c.raw_excerpt,
      c.start_offset,
      c.end_offset,
      c.bbox,
      c.start_timestamp_sec,
      c.end_timestamp_sec,
      c.is_proviso_or_exception,
      c.has_negation,
      c.has_uncertain_values,
      case
        when p_query_embedding is not null and c.embedding is not null
          then 1 - (c.embedding <=> p_query_embedding)
        else 0
      end as semantic_score,
      case
        when coalesce(trim(p_query_text), '') <> ''
          then ts_rank_cd(c.fts, plainto_tsquery('english', p_query_text))
        else 0
      end as keyword_score
    from public.evidence_chunks c
    inner join allowed_docs ad
      on ad.id = c.document_id and ad.current_version = c.version_number
  )
  select
    s.*,
    (coalesce(s.semantic_score, 0) * 0.65 + least(coalesce(s.keyword_score, 0), 1.0) * 0.35) as combined_score
  from scored s
  order by combined_score desc, s.page_number asc
  limit greatest(1, least(p_match_count, 50));
$$;

-- ---------------------------------------------------------------------------
-- 10. Atomic Background Job Claim Helper (Server Secret Key Only)
-- ---------------------------------------------------------------------------

create or replace function public.claim_next_ingestion_job()
returns setof public.ingestion_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job_id uuid;
begin
  select id into v_job_id
  from public.ingestion_jobs
  where status = 'queued'
    and run_after <= now()
    and attempts < max_attempts
  order by created_at asc
  for update skip locked
  limit 1;

  if v_job_id is null then
    return;
  end if;

  return query
  update public.ingestion_jobs
  set status = 'running',
      attempts = attempts + 1,
      locked_at = now(),
      updated_at = now()
  where id = v_job_id
  returning *;
end;
$$;

revoke execute on function public.claim_next_ingestion_job() from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 11. Private Storage Buckets & Strict Path Isolation
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'caseleaf-originals',
    'caseleaf-originals',
    false,
    52428800,
    array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'image/png',
      'image/jpeg',
      'image/webp',
      'audio/mpeg',
      'audio/wav',
      'audio/webm',
      'audio/mp4',
      'video/mp4',
      'video/webm'
    ]
  ),
  (
    'caseleaf-exports',
    'caseleaf-exports',
    false,
    26214400,
    array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/markdown'
    ]
  )
on conflict (id) do update set public = false;

-- Storage paths must follow: {case_id}/{document_id}/{filename}
drop policy if exists "originals_member_select" on storage.objects;
create policy "originals_member_select" on storage.objects
  for select using (
    bucket_id = 'caseleaf-originals'
    and public.is_case_member(nullif(split_part(name, '/', 1), '')::uuid)
  );

drop policy if exists "originals_editor_insert" on storage.objects;
create policy "originals_editor_insert" on storage.objects
  for insert with check (
    bucket_id = 'caseleaf-originals'
    and public.is_case_editor(nullif(split_part(name, '/', 1), '')::uuid)
  );

drop policy if exists "originals_editor_delete" on storage.objects;
create policy "originals_editor_delete" on storage.objects
  for delete using (
    bucket_id = 'caseleaf-originals'
    and public.is_case_editor(nullif(split_part(name, '/', 1), '')::uuid)
  );

drop policy if exists "exports_owner_select" on storage.objects;
create policy "exports_owner_select" on storage.objects
  for select using (
    bucket_id = 'caseleaf-exports'
    and split_part(name, '/', 1) = auth.uid()::text
  );

drop policy if exists "exports_owner_insert" on storage.objects;
create policy "exports_owner_insert" on storage.objects
  for insert with check (
    bucket_id = 'caseleaf-exports'
    and split_part(name, '/', 1) = auth.uid()::text
  );

drop policy if exists "exports_owner_delete" on storage.objects;
create policy "exports_owner_delete" on storage.objects
  for delete using (
    bucket_id = 'caseleaf-exports'
    and split_part(name, '/', 1) = auth.uid()::text
  );
