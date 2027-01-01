-- Refuses to run once a note was written.
begin;
do $$ begin
  if exists (select from public.pf_listing_notes) then raise exception 'notes exist: keep the table' using errcode = '55000'; end if;
end $$;
drop function public.pf_admin_listing_notes(), public.pf_admin_listing_note_add(uuid,text), public.pf_admin_listing_note_hide(uuid);
drop table public.pf_listing_notes;
notify pgrst,'reload schema';
commit;
