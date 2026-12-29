-- Hosting baseline additions not needed by the 054 rehearsal.
alter table public.property_listings add column created_at timestamptz default clock_timestamp();
create table public.report_revisions(id uuid primary key);
create table public.external_feeds(id uuid primary key);
create function public.increment_report_view_count(text) returns void language sql as $$ select $$;
