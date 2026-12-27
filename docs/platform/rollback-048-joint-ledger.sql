-- Roll back 048 before first use. Refuse to drop live records or publication links.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.pf_joint_ledger') is null
     or to_regclass('public.pf_joint_listing_tasks') is null
     or to_regprocedure('public.pf_admin_joint_list()') is null
     or to_regprocedure('public.pf_admin_joint_save(uuid,jsonb)') is null
     or to_regprocedure('public.pf_admin_joint_set_hidden(uuid,boolean)') is null
     or to_regprocedure('public.pf_admin_joint_create_listing(uuid,jsonb)') is null
     or to_regprocedure('public.pf_joint_guard_listing_publication()') is null
     or to_regprocedure('public.pf_joint_queue_publication_review()') is null
     or not exists (select from pg_catalog.pg_trigger
                     where tgrelid = 'public.property_listings'::regclass
                       and tgname = 'property_listings_joint_publication_guard' and not tgisinternal)
     or not exists (select from pg_catalog.pg_trigger
                     where tgrelid = 'public.pf_joint_ledger'::regclass
                       and tgname = 'pf_joint_ledger_publication_review' and not tgisinternal) then
    raise exception 'rollback-048 stopped: joint-ledger objects are incomplete';
  end if;
end $$;

lock table public.property_listings, public.pf_joint_ledger,
  public.pf_joint_listing_tasks in share row exclusive mode;

do $$ begin
  if exists (select from public.pf_joint_ledger) or exists (select from public.pf_joint_listing_tasks) then
    raise exception 'rollback-048 stopped: ledger data or publication links exist';
  end if;
end $$;

drop trigger property_listings_joint_publication_guard on public.property_listings;
drop trigger pf_verifications_joint_publication_guard on public.pf_listing_verifications;
drop trigger pf_joint_ledger_publication_review on public.pf_joint_ledger;
drop function public.pf_admin_joint_create_listing(uuid,jsonb);
drop function public.pf_admin_joint_set_hidden(uuid,boolean);
drop function public.pf_admin_joint_save(uuid,jsonb);
drop function public.pf_admin_joint_list();
drop function public.pf_joint_queue_publication_review();
drop function public.pf_joint_guard_listing_publication();
drop function public.pf_joint_guard_platform_publication();
drop function public.pf_joint_listing_publishable(public.pf_joint_ledger,text[]);
drop table public.pf_joint_listing_tasks;
drop table public.pf_joint_ledger;

commit;