-- 051: private seek-to-listing introduction decisions and watcher projections.
-- Apply after 049. The read-only preflight makes a second or partial apply fail closed.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.pf_seek_requests') is null
     or to_regclass('public.pf_listing_requests') is null
     or to_regclass('public.property_listings') is null
     or to_regprocedure('public.pf_require_admin()') is null then
    raise exception '051 prerequisite missing: apply 049 and the listing schemas first';
  end if;
  if not exists (
    select from pg_catalog.pg_attribute
     where attrelid = 'public.pf_seek_requests'::regclass
       and attname in ('id','status','transaction_type','places','budget_manwon','monthly_rent_manwon')
       and not attisdropped having count(*) = 6
  ) or not exists (
    select from pg_catalog.pg_attribute
     where attrelid = 'public.pf_listing_requests'::regclass
       and attname in ('id','status','published_listing_id','transaction_type','property_type','address_text','district','price_manwon','deposit_manwon','monthly_rent_manwon','available_from')
       and not attisdropped having count(*) = 11
  ) then
    raise exception '051 prerequisite shape differs';
  end if;
  if to_regclass('public.pf_match_intro_states') is not null
     or to_regprocedure('public.pf_admin_match_intro_page(text,integer)') is not null
     or to_regprocedure('public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text)') is not null
     or to_regprocedure('public.pf_match_intro_watch_page(text,integer)') is not null
     or to_regprocedure('public.pf_match_intro_delete_target()') is not null then
    raise exception '051 already or partially applied';
  end if;
end $$;
commit;

begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_match_intro_states (
  seek_id uuid not null references public.pf_seek_requests(id) on delete cascade,
  source text not null check (source in ('listing','request')),
  target_id uuid not null,
  price_key text not null check (char_length(price_key) between 1 and 200 and btrim(price_key) <> ''),
  decision text not null check (decision in ('introduce','skip','later')),
  decided_at timestamptz not null,
  decided_by uuid not null,
  revision integer not null check (revision > 0),
  owner_confirmed_at timestamptz,
  outcome text check (outcome in ('introduced','viewed','contract','mismatch')),
  reason text check (reason in ('price','location','condition','timing','other_contract','other')),
  actor_id uuid not null,
  changed_at timestamptz not null,
  primary key (seek_id, source, target_id),
  constraint pf_match_intro_state_shape check (
    (decision = 'introduce' and (outcome is null or source = 'listing' or owner_confirmed_at is not null or outcome = 'mismatch'))
    or (decision in ('skip','later') and owner_confirmed_at is null and outcome is null)
  ),
  constraint pf_match_intro_reason_shape check (
    (outcome is not distinct from 'mismatch') = (reason is not null)
  )
);
create index pf_match_intro_states_target on public.pf_match_intro_states(source,target_id);

alter table public.pf_match_intro_states enable row level security;
alter table public.pf_match_intro_states force row level security;
revoke all on table public.pf_match_intro_states from public, anon, authenticated, service_role;

create function public.pf_match_intro_delete_target() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  delete from public.pf_match_intro_states
   where source = tg_argv[0] and target_id = old.id;
  return old;
end;
$$;
revoke all on function public.pf_match_intro_delete_target() from public, anon, authenticated, service_role;
create trigger pf_match_intro_listing_delete after delete on public.property_listings
  for each row execute function public.pf_match_intro_delete_target('listing');
create trigger pf_match_intro_listing_soft_delete after update of admin_deleted_at on public.property_listings
  for each row when (old.admin_deleted_at is null and new.admin_deleted_at is not null)
  execute function public.pf_match_intro_delete_target('listing');
create trigger pf_match_intro_request_delete after delete on public.pf_listing_requests
  for each row execute function public.pf_match_intro_delete_target('request');

create function public.pf_admin_match_intro_page(p_kind text, p_offset int)
returns setof jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  if p_kind = 'requests' then
    return query
    select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'id',r.id,'transaction_type',r.transaction_type,'property_type',r.property_type,
      'address_text',r.address_text,'district',r.district,'price_manwon',r.price_manwon,
      'deposit_manwon',r.deposit_manwon,'monthly_rent_manwon',r.monthly_rent_manwon,
      'available_from',r.available_from
    ))
    from public.pf_listing_requests r
    where r.status in ('new','reviewing') and r.published_listing_id is null
    order by r.id limit 50 offset greatest(coalesce(p_offset,0),0);
  elsif p_kind = 'states' then
    return query
    select pg_catalog.jsonb_build_object(
      'seek_id',s.seek_id,'source',s.source,'target_id',s.target_id,'price_key',s.price_key,
      'decision',s.decision,'decided_at',s.decided_at,'revision',s.revision,
      'owner_confirmed_at',s.owner_confirmed_at,'outcome',s.outcome,'reason',s.reason
    )
    from public.pf_match_intro_states s
    order by s.seek_id,s.source,s.target_id limit 50 offset greatest(coalesce(p_offset,0),0);
  else
    raise exception 'invalid match-intro page kind' using errcode = '22023';
  end if;
end;
$$;

create function public.pf_admin_match_intro_action(
  p_seek_id uuid, p_source text, p_target_id uuid, p_price_key text,
  p_revision integer, p_action text, p_reason text
) returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  stamp timestamptz := pg_catalog.clock_timestamp();
  prior public.pf_match_intro_states;
  result public.pf_match_intro_states;
  target_json jsonb;
begin
  if p_seek_id is null or p_target_id is null or p_source is null or p_source not in ('listing','request')
     or p_price_key is null or char_length(p_price_key) not between 1 and 200 or btrim(p_price_key) = ''
     or p_revision is null or p_revision < 0
     or p_action is null or p_action not in ('introduce','skip','later','confirm_owner','introduced','viewed','contract','mismatch')
     or (p_action = 'mismatch' and (p_reason is null or p_reason not in ('price','location','condition','timing','other_contract','other')))
     or (p_action <> 'mismatch' and p_reason is not null) then
    raise exception 'invalid match-intro action' using errcode = '22023';
  end if;

  -- One lock per pair closes the no-row race; the revision check closes stale updates.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(p_seek_id::text || ':' || p_source),
    pg_catalog.hashtext(p_target_id::text)
  );
  perform 1 from public.pf_seek_requests r
   where r.id = p_seek_id and r.status <> 'done' for share;
  if not found then raise exception 'active seek not found' using errcode = '22023'; end if;

  if p_source = 'request' then
    select pg_catalog.to_jsonb(r) into target_json from public.pf_listing_requests r
     where r.id = p_target_id and r.status in ('new','reviewing')
       and r.published_listing_id is null for share;
  else
    select pg_catalog.to_jsonb(p) into target_json from public.property_listings p
     where p.id = p_target_id for share;
    if target_json is not null and (
      target_json->>'closed_at' is not null or target_json->>'admin_deleted_at' is not null
      or target_json->>'deleted_at' is not null or target_json->>'hidden_at' is not null
      or coalesce((target_json->>'is_public')::boolean,true) is not true
    ) then target_json := null; end if;
  end if;
  if target_json is null then raise exception 'active match target not found' using errcode = '22023'; end if;

  select s.* into prior from public.pf_match_intro_states s
   where s.seek_id = p_seek_id and s.source = p_source and s.target_id = p_target_id for update;
  if found and prior.revision <> p_revision then
    raise exception 'stale match-intro revision' using errcode = '40001';
  elsif not found and p_revision <> 0 then
    raise exception 'stale match-intro revision' using errcode = '40001';
  end if;

  if p_action in ('introduce','skip','later') then
    if prior.seek_id is not null and not (
      ((prior.decision = 'skip' or prior.outcome is not distinct from 'mismatch') and prior.price_key <> p_price_key)
      or (prior.decision = 'later' and prior.decided_at <= stamp - interval '168 hours')
    ) then
      raise exception 'match-intro decision is suppressed' using errcode = '23514';
    end if;
    insert into public.pf_match_intro_states(
      seek_id,source,target_id,price_key,decision,decided_at,decided_by,revision,
      owner_confirmed_at,outcome,reason,actor_id,changed_at
    ) values (
      p_seek_id,p_source,p_target_id,p_price_key,p_action,stamp,actor,1,
      null,null,null,actor,stamp
    )
    on conflict (seek_id,source,target_id) do update set
      price_key=excluded.price_key,decision=excluded.decision,decided_at=excluded.decided_at,
      decided_by=excluded.decided_by,
      revision=public.pf_match_intro_states.revision+1,owner_confirmed_at=null,
      outcome=excluded.outcome,reason=excluded.reason,actor_id=excluded.actor_id,changed_at=excluded.changed_at
    returning * into result;
  else
    if prior.seek_id is null or prior.decision <> 'introduce' then
      raise exception 'introduced match required' using errcode = '23514';
    end if;
    if p_action = 'confirm_owner' then
      if p_source <> 'request' or prior.owner_confirmed_at is not null or prior.outcome is not null then
        raise exception 'owner confirmation requires an unconfirmed introduced request' using errcode = '23514';
      end if;
      update public.pf_match_intro_states set owner_confirmed_at=stamp,revision=revision+1,
        actor_id=actor,changed_at=stamp where seek_id=p_seek_id and source=p_source and target_id=p_target_id
        returning * into result;
    else
      if not (case p_action
        when 'introduced' then prior.outcome is null and (p_source = 'listing' or prior.owner_confirmed_at is not null)
        when 'viewed' then prior.outcome is not distinct from 'introduced'
        when 'contract' then coalesce(prior.outcome in ('introduced','viewed'),false)
        when 'mismatch' then prior.outcome is null or prior.outcome in ('introduced','viewed')
        else false end) then
        raise exception 'match-intro outcome is suppressed' using errcode = '23514';
      end if;
      update public.pf_match_intro_states set outcome=p_action,
        reason=case when p_action='mismatch' then p_reason end,revision=revision+1,
        actor_id=actor,changed_at=stamp where seek_id=p_seek_id and source=p_source and target_id=p_target_id
        returning * into result;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'seek_id',result.seek_id,'source',result.source,'target_id',result.target_id,
    'price_key',result.price_key,'decision',result.decision,'decided_at',result.decided_at,
    'revision',result.revision,'owner_confirmed_at',result.owner_confirmed_at,
    'outcome',result.outcome,'reason',result.reason
  );
end;
$$;

create function public.pf_match_intro_watch_page(p_kind text, p_offset int)
returns setof jsonb language plpgsql stable security definer
set search_path = pg_catalog, public as $$
begin
  if p_kind = 'requests' then
    return query select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'id',r.id,'transaction_type',r.transaction_type,'property_type',r.property_type,
      'address_text',r.address_text,'district',r.district,'price_manwon',r.price_manwon,
      'deposit_manwon',r.deposit_manwon,'monthly_rent_manwon',r.monthly_rent_manwon,
      'available_from',r.available_from
    )) from public.pf_listing_requests r
    where r.status in ('new','reviewing') and r.published_listing_id is null
    order by r.id limit 50 offset greatest(coalesce(p_offset,0),0);
  elsif p_kind = 'states' then
    return query select pg_catalog.jsonb_build_object(
      'seek_id',s.seek_id,'source',s.source,'target_id',s.target_id,'price_key',s.price_key,
      'decision',s.decision,'decided_at',s.decided_at,'revision',s.revision,
      'owner_confirmed_at',s.owner_confirmed_at,'outcome',s.outcome,'reason',s.reason
    ) from public.pf_match_intro_states s
    order by s.seek_id,s.source,s.target_id limit 50 offset greatest(coalesce(p_offset,0),0);
  elsif p_kind = 'seeks' then
    return query select pg_catalog.jsonb_build_object(
      'id',r.id,'status',r.status,'transaction_type',r.transaction_type,'places',r.places,
      'budget_manwon',r.budget_manwon,'monthly_rent_manwon',r.monthly_rent_manwon
    ) from public.pf_seek_requests r where r.status <> 'done'
    order by r.id limit 50 offset greatest(coalesce(p_offset,0),0);
  elsif p_kind = 'listings' then
    return query
    with source_rows as (
      select p.id,pg_catalog.to_jsonb(p) j from public.property_listings p
    ), eligible as (
      select s.* from source_rows s where s.j->>'closed_at' is null
        and s.j->>'admin_deleted_at' is null and s.j->>'deleted_at' is null
        and s.j->>'hidden_at' is null and coalesce((s.j->>'is_public')::boolean,true)
    )
    select pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'id',e.id,'property_type',e.j->'property_type','price',e.j->'price',
      'deposit',e.j->'deposit','monthly_rent',e.j->'monthly_rent',
      'metadata',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'deposit',e.j->'metadata'->'deposit','monthly_rent',e.j->'metadata'->'monthly_rent',
        'monthlyRent',e.j->'metadata'->'monthlyRent')),
      'description',e.j->'description','address',e.j->'address','district',e.j->'district',
      'title',e.j->'title','location',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'address',e.j->'location'->'address','district',e.j->'location'->'district')),
      'closed_at',e.j->'closed_at','admin_deleted_at',e.j->'admin_deleted_at',
      'deleted_at',e.j->'deleted_at','hidden_at',e.j->'hidden_at',
      'is_public',coalesce(e.j->'is_public','true'::jsonb),
      'visibility',case when exists (
        select from public.pf_public_listing_verifications_h1 v where v.listing_id=e.id
      ) then '잠실살이' else '롯데부동산' end
    )) from eligible e order by e.id limit 50 offset greatest(coalesce(p_offset,0),0);
  else
    raise exception 'invalid match-intro watch kind' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.pf_admin_match_intro_page(text,integer),
  public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text),
  public.pf_match_intro_watch_page(text,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_match_intro_page(text,integer),
  public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text) to authenticated;
grant execute on function public.pf_match_intro_watch_page(text,integer) to service_role;
commit;
