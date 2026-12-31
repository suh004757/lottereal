-- Removes the screens' functions. The request table goes only while it is empty, so no record is lost.
begin;
set local lock_timeout='2s';
drop function if exists public.member_request_listing(jsonb,uuid), public.member_list_listing_requests(),
  public.member_decide_listing_request(uuid,boolean,text), public.member_withdraw_listing_request(uuid),
  public.member_list_office_people(), public.member_remove_colleague(uuid);
do $$ begin
  if to_regclass('public.pf_member_listing_drafts') is not null then
    if exists (select 1 from public.pf_member_listing_drafts) then
      raise notice 'pf_member_listing_drafts kept: it holds requests';
    else
      drop table public.pf_member_listing_drafts;
    end if;
  end if;
end $$;
notify pgrst,'reload schema';
commit;
