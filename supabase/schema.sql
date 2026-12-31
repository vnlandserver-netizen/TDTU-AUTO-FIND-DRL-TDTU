-- TDTU HUB v1.5.0: crawler TDTU + nguồn Facebook Page, activity candidates và quản trị nguồn social.
-- Chạy toàn bộ script trong Supabase SQL Editor của project bạn sở hữu.

create extension if not exists pgcrypto;

create table if not exists public.tdtu_news (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  url text not null unique,
  source text not null default 'Đại học Tôn Đức Thắng',
  category text not null default 'news' check (category in ('news', 'notice', 'activity')),
  -- NULL có nghĩa nguồn không cung cấp ngày đăng đáng tin cậy.
  date date,
  published_at timestamptz,
  image_url text,
  source_url text,
  source_lastmod text,
  field_provenance jsonb not null default '{}'::jsonb,
  content_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migration an toàn cho project đã chạy schema v1.1.x.
alter table public.tdtu_news alter column date drop not null;
alter table public.tdtu_news alter column date drop default;
alter table public.tdtu_news add column if not exists source_lastmod text;
alter table public.tdtu_news add column if not exists field_provenance jsonb not null default '{}'::jsonb;
alter table public.tdtu_news add column if not exists content_hash text;

create index if not exists tdtu_news_published_at_idx
  on public.tdtu_news (published_at desc nulls last);

create index if not exists tdtu_news_category_idx
  on public.tdtu_news (category);

create index if not exists tdtu_news_updated_at_idx
  on public.tdtu_news (updated_at desc);

alter table public.tdtu_news enable row level security;

-- Checkpoint giúp crawler chia sitemap lớn thành nhiều lượt, tránh chỉ nhập 20 bài đầu.
create table if not exists public.tdtu_news_crawler_state (
  id smallint primary key check (id = 1),
  cursor_url text, -- Legacy single cursor retained for migration compatibility.
  sitemap_cursor_url text,
  article_cursors jsonb not null default '{}'::jsonb,
  candidate_cursors jsonb not null default '{}'::jsonb,
  last_success_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.tdtu_news_crawler_state add column if not exists sitemap_cursor_url text;
alter table public.tdtu_news_crawler_state add column if not exists article_cursors jsonb not null default '{}'::jsonb;
alter table public.tdtu_news_crawler_state add column if not exists candidate_cursors jsonb not null default '{}'::jsonb;

alter table public.tdtu_news_crawler_state enable row level security;

-- Không tạo policy cho anon/authenticated.
-- API Vercel dùng SUPABASE_SERVICE_ROLE_KEY ở phía máy chủ; tuyệt đối không đưa khóa
-- service_role vào app.js, data.js, HTML, GitHub public hoặc biến NEXT_PUBLIC_ / VITE_.

-- v1.3.0: candidate windows, distributed lease, retry queue and atomic crawler batch commit.
alter table public.tdtu_news_crawler_state
  add column if not exists group_cursor_url text,
  add column if not exists listing_cursor_url text,
  add column if not exists lock_token uuid,
  add column if not exists lock_expires_at timestamptz;

-- Insert or update news without replacing useful metadata with missing values.
-- Longer descriptions are retained unless a later source_lastmod provides a newer revision.
create or replace function public.tdtu_news_field_score(p_provenance jsonb, p_field text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_provenance -> p_field ->> 'score', '') ~ '^[0-9]{1,4}$'
      then (p_provenance -> p_field ->> 'score')::integer
    else 0
  end;
$$;

-- Merge metadata by field provenance. A richer article page can replace an
-- earlier RSS snapshot; missing/low-confidence values never erase good data.
create or replace function public.tdtu_news_upsert(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_count integer := 0;
  v_incoming_revision boolean;
begin
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array';
  end if;

  for v_row in
    select *
    from jsonb_to_recordset(p_rows) as x(
      title text,
      description text,
      url text,
      source text,
      category text,
      date date,
      published_at timestamptz,
      image_url text,
      source_url text,
      source_lastmod text,
      field_provenance jsonb
    )
  loop
    if nullif(btrim(v_row.title), '') is null or nullif(btrim(v_row.url), '') is null then
      continue;
    end if;

    insert into public.tdtu_news (
      title, description, url, source, category, date, published_at,
      image_url, source_url, source_lastmod, field_provenance, updated_at
    ) values (
      v_row.title,
      coalesce(v_row.description, ''),
      v_row.url,
      coalesce(nullif(v_row.source, ''), 'Đại học Tôn Đức Thắng'),
      case when v_row.category in ('news', 'notice', 'activity') then v_row.category else 'news' end,
      v_row.date,
      v_row.published_at,
      v_row.image_url,
      nullif(v_row.source_url, ''),
      nullif(v_row.source_lastmod, ''),
      coalesce(v_row.field_provenance, '{}'::jsonb),
      now()
    )
    on conflict (url) do update set
      title = case
        when nullif(btrim(excluded.title), '') is null then tdtu_news.title
        when excluded.source_lastmod is not null
          and (tdtu_news.source_lastmod is null or excluded.source_lastmod > tdtu_news.source_lastmod)
          then excluded.title
        when public.tdtu_news_field_score(excluded.field_provenance, 'title') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'title')
          then excluded.title
        else tdtu_news.title
      end,
      description = case
        when nullif(btrim(excluded.description), '') is null then tdtu_news.description
        when excluded.source_lastmod is not null
          and (tdtu_news.source_lastmod is null or excluded.source_lastmod > tdtu_news.source_lastmod)
          then excluded.description
        when public.tdtu_news_field_score(excluded.field_provenance, 'description') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'description')
          then excluded.description
        else tdtu_news.description
      end,
      source = coalesce(nullif(excluded.source, ''), tdtu_news.source),
      category = case
        when excluded.category in ('notice', 'activity') then excluded.category
        else tdtu_news.category
      end,
      date = case
        when excluded.date is null then tdtu_news.date
        when excluded.source_lastmod is not null
          and (tdtu_news.source_lastmod is null or excluded.source_lastmod > tdtu_news.source_lastmod)
          then excluded.date
        when public.tdtu_news_field_score(excluded.field_provenance, 'date') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'date')
          then excluded.date
        else tdtu_news.date
      end,
      published_at = case
        when excluded.published_at is null then tdtu_news.published_at
        when excluded.source_lastmod is not null
          and (tdtu_news.source_lastmod is null or excluded.source_lastmod > tdtu_news.source_lastmod)
          then excluded.published_at
        when public.tdtu_news_field_score(excluded.field_provenance, 'published_at') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'published_at')
          then excluded.published_at
        else tdtu_news.published_at
      end,
      image_url = case
        when nullif(excluded.image_url, '') is null then tdtu_news.image_url
        when excluded.source_lastmod is not null
          and (tdtu_news.source_lastmod is null or excluded.source_lastmod > tdtu_news.source_lastmod)
          then excluded.image_url
        when public.tdtu_news_field_score(excluded.field_provenance, 'image_url') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'image_url')
          then excluded.image_url
        else tdtu_news.image_url
      end,
      source_url = coalesce(nullif(excluded.source_url, ''), tdtu_news.source_url),
      source_lastmod = case
        when excluded.source_lastmod is null then tdtu_news.source_lastmod
        when tdtu_news.source_lastmod is null or excluded.source_lastmod >= tdtu_news.source_lastmod then excluded.source_lastmod
        else tdtu_news.source_lastmod
      end,
      field_provenance = tdtu_news.field_provenance || jsonb_strip_nulls(jsonb_build_object(
        'title', case
          when nullif(btrim(excluded.title), '') is not null and
            (excluded.source_lastmod > coalesce(tdtu_news.source_lastmod, '') or public.tdtu_news_field_score(excluded.field_provenance, 'title') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'title'))
          then excluded.field_provenance -> 'title' else null end,
        'description', case
          when nullif(btrim(excluded.description), '') is not null and
            (excluded.source_lastmod > coalesce(tdtu_news.source_lastmod, '') or public.tdtu_news_field_score(excluded.field_provenance, 'description') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'description'))
          then excluded.field_provenance -> 'description' else null end,
        'image_url', case
          when nullif(excluded.image_url, '') is not null and
            (excluded.source_lastmod > coalesce(tdtu_news.source_lastmod, '') or public.tdtu_news_field_score(excluded.field_provenance, 'image_url') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'image_url'))
          then excluded.field_provenance -> 'image_url' else null end,
        'date', case
          when excluded.date is not null and
            (excluded.source_lastmod > coalesce(tdtu_news.source_lastmod, '') or public.tdtu_news_field_score(excluded.field_provenance, 'date') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'date'))
          then excluded.field_provenance -> 'date' else null end,
        'published_at', case
          when excluded.published_at is not null and
            (excluded.source_lastmod > coalesce(tdtu_news.source_lastmod, '') or public.tdtu_news_field_score(excluded.field_provenance, 'published_at') >= public.tdtu_news_field_score(tdtu_news.field_provenance, 'published_at'))
          then excluded.field_provenance -> 'published_at' else null end
      )),
      updated_at = now();

    -- A stable display-content fingerprint is computed from the final merged
    -- database row, not the incoming payload, so lower-confidence metadata
    -- rejected by the merge can never produce a mismatched hash. MD5 is used
    -- only as a compact change detector, never as an authentication primitive.
    update public.tdtu_news as saved
    set content_hash = md5(jsonb_build_object(
      'title', saved.title,
      'description', saved.description,
      'url', saved.url,
      'source', saved.source,
      'category', saved.category,
      'date', saved.date,
      'published_at', saved.published_at,
      'image_url', saved.image_url
    )::text)
    where saved.url = v_row.url
      and saved.content_hash is distinct from md5(jsonb_build_object(
        'title', saved.title,
        'description', saved.description,
        'url', saved.url,
        'source', saved.source,
        'category', saved.category,
        'date', saved.date,
        'published_at', saved.published_at,
        'image_url', saved.image_url
      )::text);

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- A short lease makes Vercel Cron and GitHub Actions mutually exclusive.
create or replace function public.tdtu_news_acquire_lock(
  p_lock_token uuid,
  p_lease_seconds integer default 120
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if p_lock_token is null then
    return false;
  end if;

  insert into public.tdtu_news_crawler_state (id, updated_at)
  values (1, now())
  on conflict (id) do nothing;

  update public.tdtu_news_crawler_state
  set lock_token = p_lock_token,
      lock_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 120), 30), 180)),
      updated_at = now()
  where id = 1
    and (
      lock_token is null
      or lock_expires_at is null
      or lock_expires_at <= now()
      or lock_token = p_lock_token
    );

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

drop function if exists public.tdtu_news_commit_checkpoint(uuid, jsonb, text, text);

create or replace function public.tdtu_news_commit_checkpoint(
  p_lock_token uuid,
  p_article_cursors jsonb,
  p_candidate_cursors jsonb,
  p_sitemap_cursor_url text,
  p_group_cursor_url text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  update public.tdtu_news_crawler_state
  set article_cursors = case when jsonb_typeof(p_article_cursors) = 'object' then p_article_cursors else '{}'::jsonb end,
      candidate_cursors = case when jsonb_typeof(p_candidate_cursors) = 'object' then p_candidate_cursors else '{}'::jsonb end,
      sitemap_cursor_url = nullif(p_sitemap_cursor_url, ''),
      group_cursor_url = nullif(p_group_cursor_url, ''),
      last_success_at = now(),
      updated_at = now()
  where id = 1
    and lock_token = p_lock_token
    and lock_expires_at > now();

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

create or replace function public.tdtu_news_release_lock(p_lock_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  update public.tdtu_news_crawler_state
  set lock_token = null,
      lock_expires_at = null,
      updated_at = now()
  where id = 1 and lock_token = p_lock_token;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

-- Failed article fetches are decoupled from sitemap progress. Repeated failures
-- move to status='dead' and remain inspectable instead of blocking an entire source.
create table if not exists public.tdtu_news_retry_queue (
  url text primary key,
  source_group text not null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 7 check (max_attempts between 1 and 12),
  status text not null default 'pending' check (status in ('pending', 'dead')),
  next_attempt_at timestamptz not null default now(),
  last_error text not null default '',
  first_failed_at timestamptz not null default now(),
  last_attempt_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tdtu_news_retry_due_idx
  on public.tdtu_news_retry_queue (next_attempt_at asc) where status = 'pending';
alter table public.tdtu_news_retry_queue enable row level security;

create or replace function public.tdtu_news_retry_enqueue(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_count integer := 0;
  v_status text;
  v_delay integer;
begin
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array';
  end if;
  for v_row in
    select * from jsonb_to_recordset(p_rows) as x(
      url text, source_group text, error text, retryable boolean,
      max_attempts integer, base_delay_seconds integer, max_delay_seconds integer
    )
  loop
    if coalesce(v_row.url, '') !~ '^https://([a-zA-Z0-9-]+\.)*tdtu\.edu\.vn/' or
       coalesce(v_row.source_group, '') !~ '^https://([a-zA-Z0-9-]+\.)*tdtu\.edu\.vn/' then
      continue;
    end if;
    v_status := case when coalesce(v_row.retryable, false) and greatest(1, least(coalesce(v_row.max_attempts, 7), 12)) > 1 then 'pending' else 'dead' end;
    v_delay := greatest(15, least(coalesce(v_row.base_delay_seconds, 60), 3600));
    insert into public.tdtu_news_retry_queue (
      url, source_group, attempt_count, max_attempts, status, next_attempt_at,
      last_error, first_failed_at, last_attempt_at, updated_at
    ) values (
      v_row.url, v_row.source_group, 1,
      greatest(1, least(coalesce(v_row.max_attempts, 7), 12)),
      v_status,
      case when v_status = 'pending' then now() + make_interval(secs => v_delay) else now() end,
      left(coalesce(v_row.error, 'Unknown crawl failure'), 500), now(), now(), now()
    )
    on conflict (url) do update set
      source_group = excluded.source_group,
      attempt_count = public.tdtu_news_retry_queue.attempt_count + 1,
      max_attempts = excluded.max_attempts,
      status = case
        when public.tdtu_news_retry_queue.status = 'dead' or not coalesce(v_row.retryable, false) or
          public.tdtu_news_retry_queue.attempt_count + 1 >= excluded.max_attempts then 'dead'
        else 'pending'
      end,
      next_attempt_at = case
        when public.tdtu_news_retry_queue.status = 'dead' or not coalesce(v_row.retryable, false) or
          public.tdtu_news_retry_queue.attempt_count + 1 >= excluded.max_attempts then now()
        else now() + make_interval(secs => least(
          greatest(15, least(coalesce(v_row.max_delay_seconds, 21600), 86400)),
          greatest(15, least(coalesce(v_row.base_delay_seconds, 60), 3600)) * power(2, least(public.tdtu_news_retry_queue.attempt_count, 10))::integer
        ))
      end,
      last_error = left(coalesce(v_row.error, 'Unknown crawl failure'), 500),
      last_attempt_at = now(),
      updated_at = now();
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.tdtu_news_retry_complete(p_urls text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.tdtu_news_retry_queue
  where url = any(coalesce(p_urls, array[]::text[]));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Atomic batch commit: news upsert, retry/dead-letter updates and checkpoints
-- are one PostgreSQL transaction. A failure or expired lease rolls everything back.
drop function if exists public.tdtu_news_commit_crawl_batch(uuid, jsonb, jsonb, text[], jsonb, jsonb, text, text);

create or replace function public.tdtu_news_commit_crawl_batch(
  p_lock_token uuid,
  p_news_rows jsonb,
  p_failed_rows jsonb,
  p_successful_urls text[],
  p_article_cursors jsonb,
  p_candidate_cursors jsonb,
  p_sitemap_cursor_url text,
  p_listing_cursor_url text,
  p_group_cursor_url text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_saved integer := 0;
  v_retry_enqueued integer := 0;
  v_retry_completed integer := 0;
  v_rows integer := 0;
begin
  if p_lock_token is null then
    raise exception 'crawler lock token is required';
  end if;
  if p_sitemap_cursor_url is not null and p_sitemap_cursor_url !~ '^https://([a-zA-Z0-9-]+\.)*tdtu\.edu\.vn/' then
    raise exception 'invalid sitemap cursor domain';
  end if;
  if p_listing_cursor_url is not null and p_listing_cursor_url !~ '^https://([a-zA-Z0-9-]+\.)*tdtu\.edu\.vn/' then
    raise exception 'invalid listing cursor domain';
  end if;
  if p_group_cursor_url is not null and p_group_cursor_url !~ '^https://([a-zA-Z0-9-]+\.)*tdtu\.edu\.vn/' then
    raise exception 'invalid group cursor domain';
  end if;

  v_saved := public.tdtu_news_upsert(coalesce(p_news_rows, '[]'::jsonb));
  v_retry_enqueued := public.tdtu_news_retry_enqueue(coalesce(p_failed_rows, '[]'::jsonb));
  v_retry_completed := public.tdtu_news_retry_complete(coalesce(p_successful_urls, array[]::text[]));

  update public.tdtu_news_crawler_state
  set article_cursors = case when jsonb_typeof(p_article_cursors) = 'object' then p_article_cursors else '{}'::jsonb end,
      candidate_cursors = case when jsonb_typeof(p_candidate_cursors) = 'object' then p_candidate_cursors else '{}'::jsonb end,
      sitemap_cursor_url = nullif(p_sitemap_cursor_url, ''),
      listing_cursor_url = nullif(p_listing_cursor_url, ''),
      group_cursor_url = nullif(p_group_cursor_url, ''),
      last_success_at = clock_timestamp(),
      updated_at = clock_timestamp()
  where id = 1
    and lock_token = p_lock_token
    and lock_expires_at > clock_timestamp();
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'crawler lease expired or no longer owned; transaction rolled back';
  end if;

  return jsonb_build_object(
    'committed', true,
    'saved', v_saved,
    'retry_enqueued', v_retry_enqueued,
    'retry_completed', v_retry_completed
  );
end;
$$;

create table if not exists public.tdtu_news_crawl_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  completed_at timestamptz not null default now(),
  status text not null check (status in ('success', 'partial', 'failed', 'skipped')),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  source text not null default '',
  sitemap_files_read integer not null default 0,
  source_failure_count integer not null default 0,
  listing_pages_read integer not null default 0,
  feeds_read integer not null default 0,
  candidate_count integer not null default 0,
  attempted_count integer not null default 0,
  successful_count integer not null default 0,
  failed_count integer not null default 0,
  retry_count integer not null default 0,
  inserted_or_updated integer not null default 0,
  budget_exhausted boolean not null default false,
  error_summary text not null default ''
);
alter table public.tdtu_news_crawl_runs add column if not exists source_failure_count integer not null default 0;
create index if not exists tdtu_news_crawl_runs_started_idx
  on public.tdtu_news_crawl_runs (started_at desc);
alter table public.tdtu_news_crawl_runs enable row level security;

-- RPCs are callable only by the server-side service role key.
revoke all on function public.tdtu_news_upsert(jsonb) from public, anon, authenticated;
revoke all on function public.tdtu_news_acquire_lock(uuid, integer) from public, anon, authenticated;
revoke all on function public.tdtu_news_field_score(jsonb, text) from public, anon, authenticated;
revoke all on function public.tdtu_news_commit_checkpoint(uuid, jsonb, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.tdtu_news_retry_enqueue(jsonb) from public, anon, authenticated;
revoke all on function public.tdtu_news_retry_complete(text[]) from public, anon, authenticated;
revoke all on function public.tdtu_news_commit_crawl_batch(uuid, jsonb, jsonb, text[], jsonb, jsonb, text, text, text) from public, anon, authenticated;
revoke all on function public.tdtu_news_release_lock(uuid) from public, anon, authenticated;
grant execute on function public.tdtu_news_upsert(jsonb) to service_role;
grant execute on function public.tdtu_news_acquire_lock(uuid, integer) to service_role;
grant execute on function public.tdtu_news_field_score(jsonb, text) to service_role;
grant execute on function public.tdtu_news_commit_checkpoint(uuid, jsonb, jsonb, text, text) to service_role;
grant execute on function public.tdtu_news_retry_enqueue(jsonb) to service_role;
grant execute on function public.tdtu_news_retry_complete(text[]) to service_role;
grant execute on function public.tdtu_news_commit_crawl_batch(uuid, jsonb, jsonb, text[], jsonb, jsonb, text, text, text) to service_role;
grant execute on function public.tdtu_news_release_lock(uuid) to service_role;

-- Explicit server-role table privileges. RLS remains enabled and no browser role
grant usage on schema public to service_role;
-- receives policies; service_role is used only from Vercel server functions.
grant select, insert, update, delete on public.tdtu_news to service_role;
grant select, insert, update, delete on public.tdtu_news_crawler_state to service_role;
grant select, insert, update, delete on public.tdtu_news_retry_queue to service_role;
grant select, insert, update, delete on public.tdtu_news_crawl_runs to service_role;
grant usage, select on sequence public.tdtu_news_crawl_runs_id_seq to service_role;


-- v1.5.0: Nguồn social. Page có thể thu thập qua Meta Graph API khi token có quyền phù hợp.
-- Group được lưu như nguồn theo dõi thủ công; schema không cấp quyền đọc/scrape Group.
alter table public.tdtu_news
  add column if not exists source_kind text not null default 'tdtu_website';

alter table public.tdtu_news
  drop constraint if exists tdtu_news_source_kind_check;
alter table public.tdtu_news
  add constraint tdtu_news_source_kind_check
  check (source_kind in ('tdtu_website', 'facebook_page', 'manual'));

create table if not exists public.tdtu_social_sources (
  id uuid primary key default gen_random_uuid(),
  platform text not null default 'facebook' check (platform = 'facebook'),
  source_type text not null check (source_type in ('page', 'group')),
  name text not null check (char_length(name) between 1 and 120),
  url text not null unique,
  external_id text,
  collect_mode text not null default 'manual' check (collect_mode in ('meta_graph', 'manual')),
  active boolean not null default true,
  last_fetched_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tdtu_social_group_manual_check check (source_type <> 'group' or collect_mode = 'manual'),
  constraint tdtu_social_page_id_check check (source_type <> 'page' or collect_mode <> 'meta_graph' or external_id is not null)
);

create index if not exists tdtu_social_sources_active_idx
  on public.tdtu_social_sources (active, collect_mode, last_fetched_at asc nulls first);

alter table public.tdtu_social_sources enable row level security;

-- Không tạo policy cho anon/authenticated; chỉ server Vercel dùng service key truy cập.
revoke all on public.tdtu_social_sources from public, anon, authenticated;
grant select, insert, update, delete on public.tdtu_social_sources to service_role;

create index if not exists tdtu_news_source_kind_idx
  on public.tdtu_news (source_kind, published_at desc nulls last);

-- v1.6.0: structured activity intelligence (AI/rule extraction + human editorial review).
create table if not exists public.tdtu_activity_intelligence (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null unique references public.tdtu_news(id) on delete cascade,
  content_hash text not null,
  classification text not null default 'uncertain'
    check (classification in ('activity', 'not_activity', 'uncertain')),
  activity_type text not null default 'other'
    check (activity_type in ('volunteer', 'academic', 'competition', 'sports', 'culture', 'blood_donation', 'club', 'event', 'recruitment', 'other')),
  event_date date,
  registration_deadline date,
  location text,
  organizer text,
  eligibility text,
  registration_url text,
  suggested_criterion text check (suggested_criterion is null or suggested_criterion in ('I', 'II', 'III', 'IV', 'V')),
  confidence numeric(4,3) not null default 0.350 check (confidence >= 0 and confidence <= 1),
  summary text not null default '',
  evidence jsonb not null default '[]'::jsonb,
  provider text not null default 'rules' check (provider in ('gemini', 'groq', 'rules')),
  model text not null default 'rules-v1',
  analysis_version text not null default 'activity-intel-v1',
  review_status text not null default 'pending' check (review_status in ('pending', 'relevant', 'irrelevant')),
  review_note text,
  analyzed_at timestamptz not null default now(),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tdtu_activity_intelligence_review_idx
  on public.tdtu_activity_intelligence (review_status, analyzed_at desc);
create index if not exists tdtu_activity_intelligence_event_date_idx
  on public.tdtu_activity_intelligence (event_date asc nulls last);
create index if not exists tdtu_activity_intelligence_classification_idx
  on public.tdtu_activity_intelligence (classification, confidence desc);

alter table public.tdtu_activity_intelligence enable row level security;
revoke all on public.tdtu_activity_intelligence from public, anon, authenticated;
grant select, insert, update, delete on public.tdtu_activity_intelligence to service_role;

-- v1.6.3: a materially edited Facebook post must be analyzed and reviewed again.
create or replace function public.tdtu_invalidate_activity_intelligence_on_news_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.source_kind = 'facebook_page' and (
    new.source_kind is distinct from old.source_kind
    or new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.category is distinct from old.category
    or new.source is distinct from old.source
    or new.source_url is distinct from old.source_url
    or new.url is distinct from old.url
  ) then
    delete from public.tdtu_activity_intelligence where news_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function public.tdtu_invalidate_activity_intelligence_on_news_update() from public, anon, authenticated;
drop trigger if exists tdtu_news_invalidate_activity_intelligence on public.tdtu_news;
create trigger tdtu_news_invalidate_activity_intelligence
after update of source_kind, title, description, category, source, source_url, url
on public.tdtu_news
for each row execute function public.tdtu_invalidate_activity_intelligence_on_news_update();
