-- TDTU HUB v1.6.0 migration from v1.5.0.
-- Run this file once in Supabase SQL Editor. It is safe to re-run.
create table if not exists public.tdtu_activity_intelligence (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null unique references public.tdtu_news(id) on delete cascade,
  content_hash text not null,
  classification text not null default 'uncertain' check (classification in ('activity', 'not_activity', 'uncertain')),
  activity_type text not null default 'other' check (activity_type in ('volunteer', 'academic', 'competition', 'sports', 'culture', 'blood_donation', 'club', 'event', 'recruitment', 'other')),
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
create index if not exists tdtu_activity_intelligence_review_idx on public.tdtu_activity_intelligence (review_status, analyzed_at desc);
create index if not exists tdtu_activity_intelligence_event_date_idx on public.tdtu_activity_intelligence (event_date asc nulls last);
create index if not exists tdtu_activity_intelligence_classification_idx on public.tdtu_activity_intelligence (classification, confidence desc);
alter table public.tdtu_activity_intelligence enable row level security;
revoke all on public.tdtu_activity_intelligence from public, anon, authenticated;
grant select, insert, update, delete on public.tdtu_activity_intelligence to service_role;
