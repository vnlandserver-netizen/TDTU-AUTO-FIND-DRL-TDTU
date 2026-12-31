-- v1.6.3: invalidate AI analysis and editorial approval when a Facebook post is materially edited.
-- The next analysis cycle will create a fresh pending result for the changed content.
begin;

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
for each row
execute function public.tdtu_invalidate_activity_intelligence_on_news_update();

commit;
