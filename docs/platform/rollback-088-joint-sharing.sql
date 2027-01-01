-- Refuses to run once a listing was shared, so the record of who saw what is kept.
begin;
do $$ begin
  if exists (select from public.pf_joint_shares) then raise exception 'shares exist: keep the tables' using errcode = '55000'; end if;
end $$;
drop function public.member_answer_joint_share(uuid,boolean), public.member_list_joint_shares(), public.pf_admin_joint_share(uuid,uuid,boolean), public.pf_admin_joint_offices();
drop table public.pf_joint_share_views, public.pf_joint_shares;
commit;
