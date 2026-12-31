-- v1.6.2: allow Groq as a persisted AI provider for activity intelligence.
-- Safe to run on databases upgraded from v1.6.0 or v1.6.1.
begin;

alter table public.tdtu_activity_intelligence
  drop constraint if exists tdtu_activity_intelligence_provider_check;

alter table public.tdtu_activity_intelligence
  add constraint tdtu_activity_intelligence_provider_check
  check (provider in ('gemini', 'groq', 'rules'));

commit;
