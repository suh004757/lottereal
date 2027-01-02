-- Stop report writes and restore 080. Keep report totals and the expanded
-- event constraint so no previously collected totals need to be removed.
begin;
drop function public.pf_count_event(text,text,text);
alter function public.pf_count_event_080(text,text,text) rename to pf_count_event;
grant execute on function public.pf_count_event(text,text,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
