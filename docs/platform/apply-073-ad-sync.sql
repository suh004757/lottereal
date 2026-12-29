-- 073: service-only advertisement sync. Apply after 071 and 072.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regclass('public.pf_listing_numbers_072') is null
    or to_regclass('public.pf_imported_ad_field_provenance') is null
    or to_regprocedure('public.pf_h1_fields_display_valid(jsonb,text)') is null then
    raise exception '073 requires 071 and 072';
  end if;
end $$;

-- All three tables survive rollback. A review or a retry never deletes history.
create table if not exists public.pf_ad_sync_runs (
  plan_id uuid primary key,
  source text not null,
  observed_at timestamptz not null,
  applied_at timestamptz not null default clock_timestamp(),
  actor text not null default 'ad_sync' check (actor='ad_sync'),
  selected text[] not null,
  declared_total integer not null,
  unique_refs integer not null,
  counts jsonb not null,
  result jsonb not null
);
create index if not exists pf_ad_sync_runs_source_observed_idx on public.pf_ad_sync_runs(source,observed_at desc);
create table if not exists public.pf_ad_sync_drafts (
  imported_id uuid primary key,
  building_dong text,
  checked_at timestamptz not null
);
create table if not exists public.pf_ad_sync_old_refs (
  source text not null,
  source_ref text not null,
  imported_id uuid not null,
  primary key(source,source_ref,imported_id)
);
alter table public.pf_ad_sync_runs enable row level security;
alter table public.pf_ad_sync_runs force row level security;
alter table public.pf_ad_sync_drafts enable row level security;
alter table public.pf_ad_sync_drafts force row level security;
alter table public.pf_ad_sync_old_refs enable row level security;
alter table public.pf_ad_sync_old_refs force row level security;
revoke all on public.pf_ad_sync_runs,public.pf_ad_sync_drafts,public.pf_ad_sync_old_refs from public,anon,authenticated,service_role;

-- Include references issued by 071 as well as 073, without impersonating a staff actor in the 071 audit.
create or replace view public.pf_ad_sync_refs as
  select i.source,i.id as imported_id,i.source_ref from public.pf_imported_listings i
  union all select i.source,i.id,a.current_ad_ref from public.pf_imported_listings i
    join public.pf_imported_ad_publications a on a.imported_listing_id=i.id where a.current_ad_ref is not null
  union all select i.source,i.id,k.ref from public.pf_imported_ad_renewals r
    join public.pf_imported_listings i on i.id=r.imported_listing_id
    cross join lateral (values (r.source_ref),(r.old_values->>'source_ref')) k(ref) where k.ref is not null
  union all select source,imported_id,source_ref from public.pf_ad_sync_old_refs;
revoke all on public.pf_ad_sync_refs from public,anon,authenticated,service_role;

-- MVCC row identities make unrelated fields on these inventory tables count as writes too.
-- Only the digest crosses the RPC, not the physical row positions or private data.
create or replace function public.pf_ad_sync_version() returns text
language sql stable set search_path=pg_catalog as $$
  select encode(sha256(convert_to(coalesce(string_agg(t||':'||x||':'||c,',' order by t,c),''),'UTF8')),'hex')
  from (
    select 1 as t,xmin::text x,ctid c from public.property_listings
    union all select 2,xmin::text,ctid from public.pf_imported_ad_publications
    union all select 3,xmin::text,ctid from public.pf_listing_verifications
    union all select 4,xmin::text,ctid from public.pf_imported_listings
    union all select 5,xmin::text,ctid from public.pf_imported_ad_field_provenance
    union all select 6,xmin::text,ctid from public.pf_imported_ad_renewals
    union all select 7,xmin::text,ctid from public.pf_ad_sync_drafts
    union all select 8,xmin::text,ctid from public.pf_ad_sync_old_refs
  ) revisions;
$$;

create or replace function public.pf_ad_sync_snapshot(p_source text,p_units jsonb default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare snapshot jsonb;
begin
  -- The original input is read again by the CLI. No key, sealed payload or RPC-side unit staging.
  if p_source is distinct from '직방' or coalesce(p_units,'null'::jsonb)<>'null' then
    raise exception 'AD_SYNC_INPUT_INVALID' using errcode='22023';
  end if;
  with refs as (
    select imported_id,jsonb_agg(distinct source_ref order by source_ref) as refs
    from public.pf_ad_sync_refs where source=p_source group by imported_id
  ), registered as (
    select imported_listing_id,jsonb_agg(field order by field) as fields
    from public.pf_imported_ad_field_provenance where source='register' group by imported_listing_id
  ), inventory as (
    select i.id,i.unit_note as unit,coalesce(l.address,i.facts->>'address') as address,
      coalesce(nullif(btrim(a.published_facts->>'building_dong'),''),nullif(btrim(d.building_dong),'')) as building_dong,
      coalesce(v.transaction_type,i.facts->>'transaction_type') as transaction_type,
      coalesce(a.current_ad_ref,i.source_ref) as current_ref,r.refs,
      coalesce(i.status in ('waiting','later','posted') and l.closed_at is null and l.admin_deleted_at is null,false) as active,
      coalesce(case when l.id is null and i.listing_id is null then i.status='waiting'
        else i.status='posted' and a.stage='ad_unconfirmed' and v.id=a.verification_id and v.tier='ad_unconfirmed'
          and l.closed_at is null and l.admin_deleted_at is null end,false) as eligible,
      public.pf_ad_iso_day(i.facts->>'source_registered_on') as registered_on,
      case when a.imported_listing_id is null then public.pf_ad_iso_day(i.facts->>'source_expires_on')
        when isfinite(a.ad_ends_on) then a.ad_ends_on end as expires_on,
      coalesce(f.fields,'[]') as register,
      coalesce(v.legal_display,i.facts) as site,
      v.id is not null as public_terms
    from public.pf_imported_listings i join refs r on r.imported_id=i.id
    left join public.pf_imported_ad_publications a on a.imported_listing_id=i.id
    left join public.pf_ad_sync_drafts d on d.imported_id=i.id
    left join public.property_listings l on l.id=coalesce(a.listing_id,i.listing_id,i.id)
    left join lateral (select id,transaction_type,tier,legal_display from public.pf_listing_verifications
      where listing_id=l.id order by verified_at desc,id desc limit 1) v on true
    left join registered f on f.imported_listing_id=i.id
    where i.source=p_source
  ), rows as (
    select (to_jsonb(n)-array['site','public_terms']) || jsonb_build_object('site',(
      select jsonb_object_agg(k,case when k='fee' and n.public_terms and jsonb_typeof(n.site->k)='number'
        then to_jsonb((n.site->>k)::numeric*10000) else n.site->k end)
      from unnest(array['price','deposit','rent','fee','move_in','area','floor','floor_band','total_floors','approved_on','parking']) k
    )) as value from inventory n
    union all
    select jsonb_build_object('id',l.id,'address',l.address,'active',true,'eligible',false,'refs','[]'::jsonb)
    from public.property_listings l where l.closed_at is null and l.admin_deleted_at is null
      and not exists(select from public.pf_imported_listings i where i.source=p_source and coalesce(i.listing_id,i.id)=l.id)
      and not exists(select from public.pf_imported_ad_publications a join public.pf_imported_listings i on i.id=a.imported_listing_id
        where a.listing_id=l.id and i.source=p_source)
  )
  select jsonb_build_object('version',public.pf_ad_sync_version(),
    'rows',coalesce(jsonb_agg(value order by value->>'id'),'[]')) into snapshot from rows;
  return snapshot;
end $$;

create or replace function public.pf_ad_sync_ref_valid(ref text) returns boolean
language sql immutable set search_path=pg_catalog as $$
  select coalesce(ref ~ '^[0-9]{1,64}$' and ref !~ '^(0(1[016789]|2|[3-6][1-5]|70)|8210)[0-9]{7,8}$',false);
$$;

-- H1 and the staff editor use '즉시', while the plan displays '즉시입주'.
create or replace function public.pf_ad_sync_h1_move_in(raw text) returns text
language sql immutable strict set search_path=pg_catalog as $$
  select case when value ~ '^즉시([[:space:]]*입주([[:space:]]*가능)?)?$' then '즉시'
    when parts is not null then public.pf_ad_iso_day(format('%s-%s-%s',parts[1],lpad(parts[2],2,'0'),lpad(parts[3],2,'0')))::text
    else raw end
  from (select value,regexp_match(value,
    '^([1-9][0-9]{3})년[[:space:]]*([0-9]{1,2})월[[:space:]]*([0-9]{1,2})일([[:space:]]*이후)?$') parts
    from (select btrim(normalize(raw,NFKC)) as value) normalized) parsed;
$$;

-- Exact managed 071 copy. 071 has no price line: prices go in the three listing columns.
-- Do not guess how to rewrite staff-customized prose or regenerate it from source fields.
create or replace function public.pf_ad_sync_071_description(legal jsonb) returns text
language sql immutable set search_path=pg_catalog as $$
  select concat_ws(E'\n',
    format('용도 %s, 전용 %s㎡',legal->>'use',legal->>'area'),
    format('층 %s/%s층',coalesce(legal->>'floor',legal->>'floor_band'),legal->>'total_floors'),
    format('방 %s, 욕실 %s, 입주 %s',legal->>'rooms',legal->>'baths',legal->>'move_in'),
    format('방향 %s (%s)',legal->>'direction',legal->>'direction_basis'),
    format('주차 %s (%s)',legal->>'parking',legal->>'parking_basis'),
    format('관리비 %s만원 (%s)%s',legal->>'fee',legal->>'fee_basis',
      case when legal->'fee_unitemized'='true'::jsonb then ', 비목별 금액을 확인할 수 없음' else '' end));
$$;

-- Runs inside one subtransaction per selected write item. Never logs unit, raw input or raw errors.
create or replace function public.pf_ad_sync_one(p_source text,p_item jsonb,p_unit text,p_seen timestamptz,p_commit boolean)
returns jsonb language plpgsql set search_path=pg_catalog as $$
<<sync_item>>
declare
  i public.pf_imported_listings; a public.pf_imported_ad_publications; l public.property_listings;
  v public.pf_listing_verifications; d public.pf_ad_sync_drafts;
  target uuid := (p_item->>'id')::uuid;
  ref text := p_item->>'ref'; tx text := p_item->>'transaction_type'; old_ref text;
  kinds jsonb := p_item->'kinds'; changes jsonb := p_item->'changes'; audit_changes jsonb := '{}';
  is_new boolean := kinds ? 'new'; renew boolean := kinds ? 'renewed'; changed boolean := kinds ? 'changed';
  learn jsonb := coalesce(p_item->'learn','[]');
  learn_unit boolean := learn ? 'unit'; learn_building boolean := learn ? 'building_dong';
  building text := case when learn_building then p_item->>'learned_building' else p_item->>'building_dong' end;
  addr text := p_item->>'address'; address_parts text[];
  facts jsonb; legal jsonb; before_value jsonb; after_value jsonb; display_value jsonb;
  k text; term_keys text[]; prior_checked timestamptz; old_registered date; old_end date;
  registered date; ends date; fee numeric; site jsonb; publication_facts jsonb;
  old_period jsonb; new_period jsonb; price_value numeric; deposit_value numeric; rent_value numeric; new_created timestamptz;
  observation_day date := public.pf_ad_seoul_day(p_seen);
begin
  if not public.pf_ad_sync_ref_valid(ref) or addr is null or
      addr !~ '^[가-힣]+[0-9]{0,2}동 (산)?[0-9]{1,4}(-[0-9]{1,4})?$' or
      (building is not null and building !~ '^[0-9A-Za-z가-힣-]{1,18}동$') or
      tx is null or tx not in ('매매','전세','월세') then
    raise exception using errcode='P7301';
  end if;
  term_keys := array['fee','move_in'] || case tx when '매매' then array['price'] when '전세' then array['deposit'] else array['deposit','rent'] end;
  if learn <> '[]' and (is_new or renew or learn not in ('["unit"]','["building_dong"]','["unit","building_dong"]')
      or (learn_unit and (p_item->>'unit' is distinct from '***' or p_unit is null or p_unit !~ '^[A-Z]?[0-9]{1,6}$'))
      or (learn_building and (p_item->>'building_dong' is distinct from '***' or building is null))) then
    raise exception using errcode='P7301';
  end if;
  if not is_new then
    -- Same row lock order as 071 (listing -> publication -> latest verification).
    -- Apply pre-acquires the table writer locks in the same order; preview takes no row locks.
    select * into i from public.pf_imported_listings where id=target and source=p_source;
    if not found then raise exception using errcode='P7301'; end if;
    if p_commit then
      perform from public.property_listings x where x.id=coalesce((select listing_id from public.pf_imported_ad_publications
        where imported_listing_id=target),i.listing_id,target) for update;
      perform from public.pf_imported_ad_publications where imported_listing_id=target for update;
    end if;
    select * into a from public.pf_imported_ad_publications where imported_listing_id=target;
    select * into l from public.property_listings where id=coalesce(a.listing_id,i.listing_id,target);
    if p_commit then
      perform from public.pf_listing_verifications where listing_id=l.id order by verified_at desc,id desc limit 1 for update;
      perform from public.pf_imported_listings where id=target for update;
    end if;
    select * into v from public.pf_listing_verifications where listing_id=l.id order by verified_at desc,id desc limit 1;
    select * into d from public.pf_ad_sync_drafts where imported_id=target;
    if l.id is not null or a.imported_listing_id is not null or i.listing_id is not null then
      if l.id is null or i.status<>'posted' or a.stage is distinct from 'ad_unconfirmed' or v.id is null
         or v.id is distinct from a.verification_id or v.tier<>'ad_unconfirmed' or l.closed_at is not null or l.admin_deleted_at is not null then
        raise exception using errcode='P7301';
      end if;
    elsif i.status<>'waiting' then raise exception using errcode='P7301';
    end if;
    old_ref := coalesce(a.current_ad_ref,i.source_ref);
    prior_checked := coalesce(a.ad_checked_at,d.checked_at);
    if (prior_checked > p_seen) then raise exception using errcode='P7302'; end if;
    if tx is distinct from coalesce(v.transaction_type,i.facts->>'transaction_type') or (not renew and ref<>old_ref) then
      raise exception using errcode='P7301';
    end if;
    if learn_unit or learn_building then
      address_parts := regexp_match(normalize(btrim(coalesce(l.address,i.facts->>'address')),NFKC),
        '^(?:(?:서울특별시|서울)[[:space:]]+)?(?:송파구[[:space:]]+)?([가-힣]+동)[[:space:]]+(산[[:space:]]*)?([0-9]{1,4})(?:[[:space:]]*-[[:space:]]*([0-9]{1,4}))?(?:[[:space:]]*번지)?(?:[[:space:]]+([0-9A-Za-z가-힣-]{1,18}동))?$');
      if address_parts is null or addr <> (address_parts[1]||' '||
          case when address_parts[2] is null then '' else '산' end||address_parts[3]::integer::text||
          coalesce('-'||address_parts[4]::integer::text,''))
        or (learn_unit and nullif(regexp_replace(i.unit_note,'[[:space:]]','','g'),'') is not null)
        or (learn_building and coalesce(nullif(btrim(a.published_facts->>'building_dong'),''),
           nullif(btrim(d.building_dong),''),address_parts[5]) is not null) then
        raise exception using errcode='P7301';
      end if;
    end if;
    facts := i.facts;
    legal := v.legal_display;
    site := coalesce(legal,facts);
    old_registered := public.pf_ad_iso_day(facts->>'source_registered_on');
    old_end := case when a.imported_listing_id is null then public.pf_ad_iso_day(facts->>'source_expires_on')
      when isfinite(a.ad_ends_on) then a.ad_ends_on end;
  end if;

  if is_new or renew then
    if exists(select from public.pf_ad_sync_refs r where r.source=p_source and r.source_ref=ref) then
      raise exception using errcode='P7301';
    end if;
    if is_new then
      facts := p_item->'facts';
      if jsonb_typeof(facts) is distinct from 'object' or facts->>'address' is distinct from addr
         or facts->>'transaction_type' is distinct from tx or
         (facts-array['address','transaction_type','source_registered_on','source_expires_on','price','deposit','rent','fee','move_in',
           'area','floor','total_floors','approved_on','parking','households','rooms','baths','direction','direction_basis','elevator'])<>'{}'
         or not coalesce(public.pf_import_facts_valid(facts),false)
         or ((p_unit is not null) is distinct from coalesce(p_item->>'unit'='***',false))
         or (p_unit is not null and p_unit !~ '^[A-Z]?[0-9]{1,6}$') then
        raise exception using errcode='P7301';
      end if;
      registered := public.pf_ad_iso_day(facts->>'source_registered_on');
      ends := public.pf_ad_iso_day(facts->>'source_expires_on');
    else
      registered := public.pf_ad_iso_day(p_item->'renewal'->'after'->>'registered_on');
      ends := public.pf_ad_iso_day(p_item->'renewal'->'after'->>'expires_on');
      old_period := jsonb_build_object('ref',old_ref,'registered_on',old_registered,'expires_on',old_end);
      new_period := jsonb_build_object('ref',ref,'registered_on',registered,'expires_on',ends);
      if registered is null or ends is null or registered<old_registered or ends<observation_day
         or (a.listing_id is not null and ends<public.pf_ad_seoul_day(statement_timestamp()))
         or old_period is distinct from p_item->'renewal'->'before'
         or new_period is distinct from p_item->'renewal'->'after' then
        raise exception using errcode='P7301';
      end if;
      facts := facts || jsonb_build_object('source_registered_on',registered,'source_expires_on',ends);
    end if;
    if registered>observation_day or ends<registered then raise exception using errcode='P7301'; end if;
  end if;

  if not is_new then
    if jsonb_typeof(changes) is distinct from 'object' or (changes-term_keys)<>'{}' or changed<>(changes<>'{}') then
      raise exception using errcode='P7301';
    end if;
    for k in select jsonb_object_keys(changes) loop
      after_value := changes->k->'after';
      before_value := coalesce(site->k,'null');
      if k='fee' and legal is not null then before_value := to_jsonb((legal->>'fee')::numeric*10000); end if;
      if before_value is distinct from changes->k->'before' or after_value is not distinct from before_value
         or (case when k='move_in' then jsonb_typeof(after_value) is distinct from 'string'
            or not coalesce(after_value#>>'{}' in ('즉시','즉시입주','즉시 입주','협의','입주 협의','협의 가능')
              or public.pf_ad_iso_day(after_value#>>'{}') is not null,false)
          else jsonb_typeof(after_value) is distinct from 'number' or (after_value#>>'{}')::numeric not between 0 and 1000000000
            or (k='fee' and mod((after_value#>>'{}')::numeric,1)<>0) end) then
        raise exception using errcode='P7301';
      end if;
      audit_changes := audit_changes || jsonb_build_object(k,jsonb_build_object('before',before_value,'after',after_value));
      facts := jsonb_set(facts,array[k],after_value);
      if legal is not null then
        display_value := case when k='move_in' then to_jsonb(public.pf_ad_sync_h1_move_in(after_value#>>'{}')) else after_value end;
        if k='fee' then
          fee := trim_scale((after_value#>>'{}')::numeric/10000);
          display_value := to_jsonb(fee);
          legal := legal-array['fee_items','fee_unitemized'];
          if fee=0 then
            legal := (legal-'fee_includes') || '{"fee_basis":"관리비 없음"}';
          elsif legal->>'fee_basis'='관리비 없음' then
            raise exception using errcode='P7301'; -- no fee basis was supplied for the new positive amount
          elsif fee>=10 and legal->>'fee_basis'='정액 관리비' then
            legal := legal || '{"fee_unitemized":true}';
          end if;
        end if;
        legal := jsonb_set(legal,array[k],display_value);
      end if;
    end loop;
    if (renew or changed) and not coalesce(public.pf_import_facts_valid(facts),false) then
      raise exception using errcode='P7301';
    end if;
    if legal is not null and (renew or changed) then
      -- Same location shim as 071; do not change location, floor, or any other register field.
      if not coalesce(public.pf_h1_fields_display_valid((legal-'fee_includes')||jsonb_build_object('location','잠실동 1',
        'move_in',public.pf_ad_sync_h1_move_in(legal->>'move_in')),tx),false) then
        raise exception using errcode='P7301';
      end if;
      if changed and l.description is distinct from public.pf_ad_sync_071_description(v.legal_display) then
        raise exception using errcode='P7303';
      end if;
      price_value := (legal->>case tx when '매매' then 'price' when '전세' then 'deposit' else 'rent' end)::numeric;
      deposit_value := case when tx='월세' then (legal->>'deposit')::numeric end;
      rent_value := case when tx='월세' then (legal->>'rent')::numeric end;
      new_created := case when renew then registered::timestamp at time zone 'Asia/Seoul' else l.created_at end;
      publication_facts := legal || (a.published_facts-ARRAY(select jsonb_object_keys(v.legal_display))) ||
        jsonb_build_object('transaction_type',tx,'ad_ends_on',case when renew then ends else a.ad_ends_on end);
    end if;
  end if;

  if (is_new or changes ? 'move_in') and facts->>'move_in'='즉시입주' then
    facts := jsonb_set(facts,'{move_in}','"즉시"');
  end if;

  if p_commit then
    if is_new then
      insert into public.pf_imported_listings(source,source_ref,facts,unit_note,status)
        values(p_source,ref,facts,p_unit,'waiting') returning id into target;
      insert into public.pf_ad_sync_drafts(imported_id,building_dong,checked_at) values(target,building,p_seen);
    else
      if renew then
        insert into public.pf_ad_sync_old_refs(source,source_ref,imported_id)
          select p_source,aliases.old_number,target from (values (old_ref),(i.source_ref)) as aliases(old_number)
          on conflict do nothing;
      end if;
      if renew or changed or learn_unit then
        -- Keep source_ref aligned for the immutable 072 view's registered_on guard.
        update public.pf_imported_listings set facts=sync_item.facts,
          source_ref=case when renew then ref else source_ref end,
          unit_note=case when learn_unit then p_unit else unit_note end,updated_at=clock_timestamp() where id=target;
      end if;
      if a.listing_id is not null then
        if renew or changed then
          update public.property_listings set price=price_value,deposit=deposit_value,monthly_rent=rent_value,
            description=case when changed then public.pf_ad_sync_071_description(legal) else description end,
            created_at=new_created where id=l.id;
          if changed then update public.pf_listing_verifications set legal_display=legal where id=v.id; end if;
          update public.pf_imported_ad_publications set published_facts=publication_facts,
            current_ad_ref=case when renew then ref else current_ad_ref end,
            ad_ends_on=case when renew then ends else ad_ends_on end,ad_checked_at=p_seen where imported_listing_id=target;
        else
          update public.pf_imported_ad_publications set ad_checked_at=p_seen where imported_listing_id=target;
        end if;
      end if;
      if a.listing_id is null or learn_building then
        insert into public.pf_ad_sync_drafts(imported_id,building_dong,checked_at)
          values(target,case when learn_building then building end,p_seen)
          on conflict(imported_id) do update set checked_at=excluded.checked_at,
            building_dong=case when learn_building then excluded.building_dong else pf_ad_sync_drafts.building_dong end;
      end if;
    end if;
  end if;

  return jsonb_build_object('id',target,'checked_at',jsonb_build_object('before',prior_checked,'after',p_seen))
    || case when learn <> '[]' then jsonb_build_object('learn',learn) else '{}' end
    || case when is_new then jsonb_build_object('draft',jsonb_build_object('before',null,'after',facts || jsonb_build_object('status','waiting'))) else '{}' end
    || case when changed then jsonb_build_object('changes',audit_changes) else '{}' end
    || case when renew then jsonb_build_object('renewal',jsonb_build_object('before',old_period,'after',new_period),
      'created_at',jsonb_build_object('before',l.created_at,'after',new_created)) else '{}' end;
end $$;

create or replace function public.pf_ad_sync_apply(p_plan jsonb,p_only text[],p_commit boolean default false) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  all_kinds constant text[] := array['same','changed','renewed','new','missing','conflict'];
  item jsonb; kinds jsonb; receipt jsonb; detail jsonb; response jsonb; results jsonb; counts jsonb;
  plan_id_value uuid; source_value text := p_plan->>'source'; seen timestamptz;
  declared integer; unique_count integer; slot integer := 0;
  item_status text; item_reason text; value text;
begin
  if jsonb_typeof(p_plan) is distinct from 'object' or not coalesce(p_plan->'version' in ('1'::jsonb,'2'::jsonb),false)
     or source_value is distinct from '직방' or p_commit is null or p_only is null or cardinality(p_only)=0
     or array_position(p_only,null) is not null or not (p_only<@all_kinds)
     or jsonb_typeof(p_plan->'items') is distinct from 'array' or p_plan->>'plan_id' is null
     or coalesce(p_plan->>'snapshot','') !~ '^[0-9a-f]{64}$' or coalesce(p_plan->>'input_sha256','') !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(coalesce(p_plan->'private_units','{}'))<>'object'
     or jsonb_typeof(coalesce(p_plan->'private_buildings','{}'))<>'object' then
    raise exception 'AD_SYNC_PLAN_INVALID' using errcode='22023';
  end if;
  if jsonb_array_length(p_plan->'items')>10000 or pg_column_size(p_plan)>10000000 then
    raise exception 'AD_SYNC_PLAN_TOO_LARGE' using errcode='22023';
  end if;
  plan_id_value := (p_plan->>'plan_id')::uuid;
  select result into receipt from public.pf_ad_sync_runs where plan_id=plan_id_value;
  if found then return receipt; end if;

  -- The complete inventory (including new candidates) is a precondition, so row locks alone
  -- cannot protect against phantoms. NOWAIT avoids waiting on another workflow's lock order.
  -- The preview takes shared table locks; no tuple, audit, or sequence is written.
  if p_commit then
    lock table public.pf_ad_sync_runs in share row exclusive mode nowait;
    select result into receipt from public.pf_ad_sync_runs where plan_id=plan_id_value;
    if found then return receipt; end if;
    lock table public.property_listings,public.pf_imported_ad_publications,public.pf_listing_verifications,
      public.pf_imported_listings,public.pf_imported_ad_field_provenance,public.pf_imported_ad_renewals,
      public.pf_ad_sync_drafts,public.pf_ad_sync_old_refs in share row exclusive mode nowait;
  else
    lock table public.pf_ad_sync_runs,public.property_listings,public.pf_imported_ad_publications,public.pf_listing_verifications,
      public.pf_imported_listings,public.pf_imported_ad_field_provenance,public.pf_imported_ad_renewals,
      public.pf_ad_sync_drafts,public.pf_ad_sync_old_refs in share mode nowait;
    select result into receipt from public.pf_ad_sync_runs where plan_id=plan_id_value;
    if found then return receipt; end if;
  end if;

  seen := (p_plan->>'observed_at')::timestamptz;
  declared := (p_plan->>'declared_total')::integer;
  unique_count := (p_plan->>'unique_refs')::integer;
  if seen is null or not isfinite(seen) or seen>statement_timestamp() or declared is null or declared<0
     or unique_count is null or unique_count<0 then raise exception 'AD_SYNC_OBSERVATION_INVALID' using errcode='22023'; end if;
  if exists(select from public.pf_ad_sync_runs where source=source_value and observed_at>seen) then
    raise exception 'AD_SYNC_OBSERVATION_OLD' using errcode='P7302';
  end if;
  if p_plan->>'snapshot'<>public.pf_ad_sync_version() then
    raise exception 'AD_SYNC_PLAN_STALE' using errcode='P7304';
  end if;
  if exists(select from jsonb_array_elements(p_plan->'items') as e(j) where jsonb_typeof(j) is distinct from 'object'
    or j->'kinds' is null or not (j->'kinds'=any(array['["same"]','["changed"]','["renewed"]','["renewed","changed"]','["new"]','["missing"]','["conflict"]']::jsonb[]))) then
    raise exception 'AD_SYNC_PLAN_INVALID' using errcode='22023';
  end if;
  if exists(select from jsonb_array_elements(p_plan->'items') e(j) where j->'kinds' ?| p_only and (
       (j->'learn' ? 'unit' and (p_plan->'private_units')->>(j->>'ref') is null) or
       (j->'learn' ? 'building_dong' and (p_plan->'private_buildings')->>(j->>'ref') is null))) then
    raise exception 'AD_SYNC_ORIGINAL_INPUT_REQUIRED' using errcode='22023';
  end if;
  -- A selected target is consumed at most once. Keep preview and commit validation consistent.
  if exists(select from jsonb_array_elements(p_plan->'items') e(j)
    where j->'kinds' ?| array['same','changed','renewed','new'] group by j->>'ref' having count(*)>1)
    or exists(select from jsonb_array_elements(p_plan->'items') e(j)
    where j->'kinds' ?| array['same','changed','renewed'] group by (j->>'id')::uuid having count(*)>1) then
    raise exception 'AD_SYNC_PLAN_DUPLICATE' using errcode='22023';
  end if;

  -- Use a jsonb[] accumulator; JSON conversion happens once at the end.
  declare collected jsonb[] := '{}'; begin
    for item in select j from jsonb_array_elements(p_plan->'items') e(j) loop
      slot := slot+1; kinds := item->'kinds'; detail := '{}'; item_reason := null;
      item_status := 'not_selected';
      value := case when public.pf_ad_sync_ref_valid(item->>'ref') then item->>'ref' end;
      if kinds ?| p_only then
        if kinds ?| array['missing','conflict'] then
          item_status := 'review';
        else
          begin
            detail := public.pf_ad_sync_one(source_value,item||jsonb_build_object('learned_building',(p_plan->'private_buildings')->>value),
              (p_plan->'private_units')->>value,seen,p_commit);
            item_status := case when p_commit then 'applied' else 'would_apply' end;
          exception
            when sqlstate 'P7301' then item_status := 'failed'; item_reason := '광고 조건 또는 현재 매물 상태를 확인해 주세요.';
            when sqlstate 'P7302' then item_status := 'failed'; item_reason := '이미 더 최근에 확인한 광고입니다.';
            when sqlstate 'P7303' then item_status := 'failed'; item_reason := '기존 공개 설명에서 071 문구를 확인할 수 없습니다.';
            when others then item_status := 'failed'; item_reason := '반영할 수 없습니다. 매물 상태를 확인해 주세요.';
          end;
        end if;
      end if;
      collected := array_append(collected,jsonb_strip_nulls(jsonb_build_object(
        'item',slot,'ref',value,'kinds',kinds,'status',item_status,'reason',item_reason)) || detail);
    end loop;
    results := to_jsonb(collected);
  end;
  select coalesce(jsonb_object_agg(kind,n),'{}') into counts from (
    select kind,count(*) n from jsonb_array_elements(p_plan->'items') e(j)
      cross join lateral jsonb_array_elements_text(j->'kinds') t(kind) group by kind
  ) totals;
  response := jsonb_build_object('plan_id',plan_id_value,'source',source_value,'observed_at',seen,'actor','ad_sync',
    'committed',p_commit,'only',to_jsonb(p_only),'counts',counts,'items',results);
  if p_commit then
    insert into public.pf_ad_sync_runs(plan_id,source,observed_at,selected,declared_total,unique_refs,counts,result)
      values(plan_id_value,source_value,seen,p_only,declared,unique_count,counts,response);
  end if;
  return response;
end $$;

revoke all on function public.pf_ad_sync_version(),public.pf_ad_sync_ref_valid(text),public.pf_ad_sync_h1_move_in(text),public.pf_ad_sync_071_description(jsonb),
  public.pf_ad_sync_one(text,jsonb,text,timestamptz,boolean),public.pf_ad_sync_snapshot(text,jsonb),
  public.pf_ad_sync_apply(jsonb,text[],boolean) from public,anon,authenticated,service_role;
grant execute on function public.pf_ad_sync_snapshot(text,jsonb),public.pf_ad_sync_apply(jsonb,text[],boolean) to service_role;
notify pgrst,'reload schema';
commit;
