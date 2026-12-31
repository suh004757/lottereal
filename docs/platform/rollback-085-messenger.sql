-- Removes the messenger connection. Inquiry status and its audit rows are not touched.
begin;
drop function if exists public.pf_admin_messenger(text), public.messenger_link(text,text,text), public.messenger_act(text,text,text,uuid);
drop table if exists public.pf_messenger_codes, public.pf_messenger_links;
do $$ begin
  if to_regclass('public.pf_messenger_log') is not null and not exists (select 1 from public.pf_messenger_log) then drop table public.pf_messenger_log; end if;
end $$;
notify pgrst,'reload schema';
commit;
