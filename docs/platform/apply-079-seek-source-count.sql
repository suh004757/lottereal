-- 079: 집 구하기 신청이 어느 길로 왔는지 날짜별 개수만 셉니다. 신청 내용이나 손님과 연결하지 않습니다. 078과 무관합니다.
begin;
create table if not exists public.pf_seek_source_daily (
  day date not null,
  source text not null check (source in ('zigbang','villa','apt')),
  requests integer not null default 0 check (requests >= 0),
  primary key(day,source)
);
alter table public.pf_seek_source_daily enable row level security;
alter table public.pf_seek_source_daily force row level security;
revoke all on public.pf_seek_source_daily from public,anon,authenticated,service_role;
grant select on public.pf_seek_source_daily to service_role;
-- 방금(10분 안) 접수된 신청의 링크를 가진 사람만 하나를 더할 수 있습니다.
create or replace function public.pf_count_seek_source(p_token text,p_source text) returns void
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
begin
  if p_source is null or p_source not in ('zigbang','villa','apt') or p_token is null or p_token !~ '^[0-9a-f]{64}$' then return; end if;
  if not exists(select from public.pf_request_status_links l join public.pf_seek_requests r on r.id=l.seek_id
    where l.token_hash=sha256(convert_to(p_token,'UTF8')) and l.kind='seek' and r.created_at>clock_timestamp()-interval '10 minutes') then return; end if;
  insert into public.pf_seek_source_daily as d(day,source,requests)
    values((clock_timestamp() at time zone 'Asia/Seoul')::date,p_source,1)
    on conflict(day,source) do update set requests=d.requests+1;
end;
$$;
revoke all on function public.pf_count_seek_source(text,text) from public,anon,authenticated,service_role;
grant execute on function public.pf_count_seek_source(text,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
