-- Refuses to run once a draft was sent. Photos in the private bucket are never removed here.
begin;
do $$ begin
  if exists (select from public.pf_messenger_drafts) then raise exception 'drafts exist: keep the tables' using errcode = '55000'; end if;
end $$;
drop policy messenger_draft_photos_select on storage.objects;
drop function public.pf_admin_messenger_drafts(), public.pf_admin_messenger_draft_done(uuid,uuid), public.messenger_draft_finish(text,text,int,boolean),
  public.messenger_draft_stored(uuid,text), public.messenger_draft_add(text,text,text,text,text,text,boolean), public.pf_messenger_draft_counts(uuid);
drop table public.pf_messenger_draft_items, public.pf_messenger_drafts;
notify pgrst,'reload schema';
commit;
