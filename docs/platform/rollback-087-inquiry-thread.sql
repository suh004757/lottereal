-- Refuses to run once a conversation exists, so nothing a person wrote is lost.
begin;
do $$ begin
  if exists (select from public.pf_inquiry_messages) then raise exception 'conversations exist: keep the tables' using errcode = '55000'; end if;
end $$;
drop function public.pf_admin_inquiry_link(uuid), public.pf_admin_inquiry_answer(uuid,text,text), public.pf_admin_inquiry_thread(uuid),
  public.pf_inquiry_write(text,text), public.pf_inquiry_read(text), public.pf_submit_inquiry_with_link(uuid,text,text,text,jsonb),
  public.pf_inquiry_by_token(text), public.pf_inquiry_messages_json(uuid), public.pf_inquiry_issue_link(uuid,uuid);
drop table public.pf_inquiry_messages, public.pf_inquiry_links;
commit;
