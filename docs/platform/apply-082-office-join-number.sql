-- Apply after 078. Accept registration numbers in any certificate format;
-- an administrator still checks each number against the public record.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
alter table public.pf_office_join_requests drop constraint if exists pf_office_join_requests_registration_no_check;
alter table public.pf_office_join_requests add constraint pf_office_join_requests_registration_no_check
  check (char_length(registration_no) between 5 and 30 and registration_no ~ '^[0-9가-힣]+(-[0-9가-힣]+)*$'
    and char_length(regexp_replace(registration_no,'[^0-9]','','g'))>=4);

create or replace function public.pf_submit_office_join(p_office_name text,p_registration_no text,
  p_applicant_name text,p_role text,p_phone text,p_message text,p_privacy_version text) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'office application unavailable' using errcode='55000'; end if;
  if p_privacy_version is distinct from 'office-join-078-v2' or
     not coalesce(char_length(p_office_name) between 1 and 80 and char_length(p_registration_no) between 5 and 30 and
       char_length(p_applicant_name) between 1 and 30 and
       p_role in ('대표','소속공인중개사','중개보조원') and char_length(p_phone) between 1 and 20,false) or
     char_length(p_message)>300 then
    raise exception 'invalid office application' using errcode='22023'; end if;
  p_office_name := btrim(p_office_name,E' \t\r\n');

  p_applicant_name := btrim(p_applicant_name,E' \t\r\n');
  p_phone := translate(btrim(p_phone,E' \t\r\n'),' ()-','');
  p_message := nullif(btrim(p_message,E' \t\r\n'),'');
  if p_office_name='' or p_applicant_name='' or
     (p_office_name||p_applicant_name) collate "C" ~ '[[:cntrl:]]' or
     translate(p_message,E'\t\r\n','') collate "C" ~ '[[:cntrl:]]' or
     p_registration_no !~ '^[0-9가-힣]+(-[0-9가-힣]+)*$' or
     char_length(regexp_replace(p_registration_no,'[^0-9]','','g'))<4 or p_phone !~ '^0[0-9]{8,10}$' then
    raise exception 'invalid office application' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(33034,78);
  stamp := clock_timestamp();
  if exists(select from public.pf_office_join_requests where registration_no=p_registration_no and phone=p_phone
    and status in ('new','checking')) then return true; end if;
  if (select count(*) from public.pf_office_join_requests where phone=p_phone and created_at>=stamp-interval '24 hours')>=3 or
     (select count(*) from public.pf_office_join_requests where created_at>=stamp-interval '1 hour')>=30 then
    raise exception 'office application limit' using errcode='P0001'; end if;
  insert into public.pf_office_join_requests(created_at,office_name,registration_no,applicant_name,role,phone,message,privacy_version)
  values(stamp,p_office_name,p_registration_no,p_applicant_name,p_role,p_phone,p_message,p_privacy_version);
  return true;
end $$;
notify pgrst,'reload schema';
commit;
