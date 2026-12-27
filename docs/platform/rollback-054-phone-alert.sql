-- Removes phone registrations and outstanding links; Kakao data is untouched.
begin;
set local statement_timeout = '30s';
drop trigger pf_phone_on_stop on public.pf_alert_recipients;
drop function public.pf_phone_on_stop(), public.pf_phone_admin_status(), public.pf_phone_admin_link(text),
  public.pf_phone_admin_disable(text), public.pf_phone_register(text,text,text,text), public.pf_phone_device(text,text),
  public.pf_phone_claim(jsonb), public.pf_phone_ready(uuid), public.pf_phone_result(uuid,int), public.pf_phone_disable_label(text), public.pf_phone_random(int);
drop table public.pf_phone_intro_seen, public.pf_phone_devices, public.pf_phone_links, public.pf_phone_config;
drop function public.pf_phone_endpoint_ok(text);
commit;
