-- Takes the button's function away. Refuses to drop the record once something was erased.
begin;
do $$ begin
  if exists (select from public.pf_inquiry_deletions) then raise exception 'deletions recorded: keep the table' using errcode = '55000'; end if;
end $$;
drop function public.pf_admin_inquiry_delete(uuid);
drop table public.pf_inquiry_deletions;
notify pgrst,'reload schema';
commit;
