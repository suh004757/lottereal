-- One joint listing, one joined office: shown only after both sides confirm that listing.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.pf_joint_shares (
  id uuid primary key default gen_random_uuid(),
  joint_id uuid not null references public.pf_joint_ledger(id) on delete cascade,
  office_id uuid not null references public.pf_offices(id) on delete cascade,
  shared_by uuid not null,
  shared_at timestamptz not null default clock_timestamp(),
  answer text check (answer in ('ours','not_ours')),
  answered_by uuid,
  answered_at timestamptz,
  ended_at timestamptz,
  ended_by uuid,
  check ((answer is null) = (answered_at is null))
);
create unique index pf_joint_shares_open on public.pf_joint_shares(joint_id, office_id) where ended_at is null;
create index pf_joint_shares_office on public.pf_joint_shares(office_id) where ended_at is null;

create table public.pf_joint_share_views (
  share_id uuid not null references public.pf_joint_shares(id) on delete cascade,
  member_id uuid not null,
  seen_on date not null,
  primary key (share_id, member_id, seen_on)
);

alter table public.pf_joint_shares enable row level security;
alter table public.pf_joint_share_views enable row level security;
revoke all on public.pf_joint_shares, public.pf_joint_share_views from public, anon, authenticated, service_role;

create function public.pf_admin_joint_offices() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return jsonb_build_object(
    'offices',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.office_name) order by o.office_name),'[]'::jsonb)
      from public.pf_offices o where not o.is_operator and public.pf_office_open(o)),
    'shares',(select coalesce(jsonb_agg(jsonb_build_object('joint_id',s.joint_id,'office_id',s.office_id,'office_name',o.office_name,
        'answer',s.answer,'shared_at',s.shared_at,'last_seen',(select max(v.seen_on) from public.pf_joint_share_views v where v.share_id = s.id))
        order by s.shared_at),'[]'::jsonb)
      from public.pf_joint_shares s join public.pf_offices o on o.id = s.office_id where s.ended_at is null));
end $$;

create function public.pf_admin_joint_share(p_id uuid, p_office uuid, p_on boolean) returns void
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin(); office public.pf_offices;
begin
  if p_on is null then raise exception 'share state required' using errcode = '22023'; end if;
  perform from public.pf_joint_ledger where id = p_id and (hidden_at is null or not p_on) for update;
  if not found then raise no_data_found using message = 'joint record not found'; end if;
  if not p_on then
    update public.pf_joint_shares set ended_at = clock_timestamp(), ended_by = actor
      where joint_id = p_id and office_id = p_office and ended_at is null;
    return;
  end if;
  select * into office from public.pf_offices where id = p_office;
  if not found or office.is_operator or not public.pf_office_open(office) then
    raise exception 'office cannot receive listings' using errcode = '55000';
  end if;
  insert into public.pf_joint_shares(joint_id, office_id, shared_by) values (p_id, p_office, actor)
    on conflict (joint_id, office_id) where ended_at is null do nothing;
end $$;

-- Never returned: building name, notes, phone, how the owner agreed, customers, negotiations.
create function public.member_list_joint_shares() returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(false); result jsonb;
begin
  if not exists (select from public.pf_offices o where o.id = m.office_id and public.pf_office_open(o)) then return '[]'::jsonb; end if;
  insert into public.pf_joint_share_views(share_id, member_id, seen_on)
    select s.id, m.user_id, (now() at time zone 'Asia/Seoul')::date from public.pf_joint_shares s
      join public.pf_joint_ledger j on j.id = s.joint_id
     where s.office_id = m.office_id and s.ended_at is null and s.answer = 'ours' and j.hidden_at is null
    on conflict do nothing;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'answer',s.answer,'transaction_type',j.transaction_type,'neighborhood',j.neighborhood,
      'sale_price',j.sale_price,'deposit',j.deposit,'monthly_rent',j.monthly_rent,'received_on',j.received_on)
      || case when s.answer = 'ours' then jsonb_build_object('status',j.status,'area',j.area,'listing_id',
        (select p.id from public.property_listings p where p.id = j.listing_id and p.closed_at is null and p.admin_deleted_at is null)) else '{}'::jsonb end
      order by s.answer is not null, j.received_on desc, s.id),'[]'::jsonb) into result
    from public.pf_joint_shares s join public.pf_joint_ledger j on j.id = s.joint_id
   where s.office_id = m.office_id and s.ended_at is null and s.answer is distinct from 'not_ours' and j.hidden_at is null;
  return result;
end $$;

create function public.member_answer_joint_share(p_id uuid, p_ours boolean) returns void
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(true);
begin
  if p_ours is null then raise exception 'answer required' using errcode = '22023'; end if;
  update public.pf_joint_shares s set answer = case when p_ours then 'ours' else 'not_ours' end, answered_by = m.user_id, answered_at = clock_timestamp()
    from public.pf_offices o, public.pf_joint_ledger j
   where s.id = p_id and s.office_id = m.office_id and s.ended_at is null and s.answer is null
     and o.id = s.office_id and public.pf_office_open(o) and j.id = s.joint_id and j.hidden_at is null;
  if not found then raise no_data_found using message = 'shared listing not found'; end if;
end $$;

revoke all on function public.pf_admin_joint_offices(), public.pf_admin_joint_share(uuid,uuid,boolean),
  public.member_list_joint_shares(), public.member_answer_joint_share(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_joint_offices(), public.pf_admin_joint_share(uuid,uuid,boolean),
  public.member_list_joint_shares(), public.member_answer_joint_share(uuid,boolean) to authenticated;
commit;
