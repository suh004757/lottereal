-- 071: publish sanitized external-ad facts before owner reconfirmation. Apply after 068.
-- Frontend contract: p_facts is memberLegalFacts with the existing snake_case keys,
-- plus transaction_type and optional field_provenance. No raw source metadata.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regclass('public.pf_imported_listings') is null
     or to_regclass('public.property_listings') is null
     or to_regclass('public.pf_listing_verifications') is null
     or to_regclass('public.pf_owner_confirmations') is null
     or to_regprocedure('public.pf_require_admin()') is null
     or to_regprocedure('public.pf_h1_fields_display_valid(jsonb,text)') is null
     or to_regprocedure('public.pf_verification_is_visible(uuid,uuid)') is null
     or to_regclass('public.pf_public_listing_verifications_h1') is null then
    raise exception '071 prerequisite missing';
  end if;
  if not exists(select from pg_catalog.pg_attribute
    where attrelid='public.property_listings'::regclass and not attisdropped
      and attname in ('id','title','description','price','deposit','monthly_rent','currency','property_type',
        'address','city','district','images','closed_at','admin_deleted_at') having count(*)=14) then
    raise exception '071 property_listings shape unsupported';
  end if;
end $$;

-- Adding the stage takes a short ACCESS EXCLUSIVE lock. No table rewrite occurs.
alter table public.pf_listing_verifications
  drop constraint if exists pf_listing_verifications_tier_check;
alter table public.pf_listing_verifications
  add constraint pf_listing_verifications_tier_check
  check (tier in ('site_visit','owner_listed','tenant_listed','withdrawn','ad_unconfirmed'));
-- Replace the legacy channel check by expression, not by its generated name.
do $$ declare legacy name; begin
  select conname into legacy from pg_constraint
    where conrelid='public.pf_listing_verifications'::regclass and contype='c'
      and pg_get_constraintdef(oid) like '%(tier = %withdrawn% = (intake_channel IS NULL)%';
  if legacy is not null then
    execute format('alter table public.pf_listing_verifications drop constraint %I',legacy);
  end if;
  if not exists(select 1 from pg_constraint where conrelid='public.pf_listing_verifications'::regclass
      and conname='pf_listing_verifications_intake_071') then
    alter table public.pf_listing_verifications add constraint pf_listing_verifications_intake_071
      check (case when tier in ('withdrawn','ad_unconfirmed') or
          (tier='owner_listed' and verification_evidence->'owner_confirmation'->>'channel'='owner_check'
           and verification_evidence->>'source'='external_ad')
        then intake_channel is null else intake_channel is not null end);
  end if;
end $$;

-- Kept private on rollback: this is the immutable publication audit and exact retry key.
create table if not exists public.pf_imported_ad_publications (
  imported_listing_id uuid primary key references public.pf_imported_listings(id),
  listing_id uuid not null unique references public.property_listings(id) on delete restrict,
  verification_id uuid not null unique references public.pf_listing_verifications(id) on delete restrict,
  published_facts jsonb not null,
  stage text not null default 'ad_unconfirmed'
    check (stage in ('ad_unconfirmed','owner_confirmed','withdrawn')),
  reason text not null default '외부 광고를 옮김, 집주인 재확인 전'
    check (reason = '외부 광고를 옮김, 집주인 재확인 전'),
  actor_id uuid not null,
  published_at timestamptz not null,
  owner_confirmed_at timestamptz,
  check ((stage='owner_confirmed')=(owner_confirmed_at is not null)
    or (stage='withdrawn'))
);
alter table public.pf_imported_ad_publications enable row level security;
alter table public.pf_imported_ad_publications force row level security;
revoke all on public.pf_imported_ad_publications from public,anon,authenticated,service_role;

create table if not exists public.pf_imported_ad_field_provenance (
  imported_listing_id uuid not null references public.pf_imported_ad_publications(imported_listing_id) on delete restrict,
  field text not null,
  observed_at timestamptz not null,
  source text not null check (source in ('register','review')),
  primary key(imported_listing_id,field),
  check (field in ('location','use','price','deposit','rent','area','floor','floor_band','total_floors',
    'move_in','rooms','baths','approved_on','parking','parking_basis','fee','fee_basis','fee_items',
    'fee_unitemized','direction','direction_basis'))
);
alter table public.pf_imported_ad_field_provenance enable row level security;
alter table public.pf_imported_ad_field_provenance force row level security;
revoke all on public.pf_imported_ad_field_provenance from public,anon,authenticated,service_role;

create or replace function public.pf_promote_imported_ad_from_owner_check() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare publication public.pf_imported_ad_publications;
begin
  select p.* into publication from public.pf_imported_ad_publications p
    where p.listing_id=new.listing_id for update;
  if not found or publication.stage<>'ad_unconfirmed'
     or exists(select from public.property_listings x where x.id=new.listing_id and x.closed_at is not null) then
    return new;
  end if;
  update public.pf_listing_verifications v
    set tier='owner_listed', verified_at=new.confirmed_at, verification_evidence=coalesce(v.verification_evidence,'{}'::jsonb)
      || jsonb_build_object('owner_confirmation',jsonb_build_object(
        'channel','owner_check','confirmed_at',new.confirmed_at))
    where v.id=publication.verification_id and v.tier='ad_unconfirmed';
  if found then
    update public.pf_imported_ad_publications
      set stage='owner_confirmed',owner_confirmed_at=new.confirmed_at
      where imported_listing_id=publication.imported_listing_id;
  end if;
  return new;
end $$;
revoke all on function public.pf_promote_imported_ad_from_owner_check() from public,anon,authenticated,service_role;
drop trigger if exists pf_imported_ad_owner_promote on public.pf_owner_confirmations;
create trigger pf_imported_ad_owner_promote after insert on public.pf_owner_confirmations
  for each row execute function public.pf_promote_imported_ad_from_owner_check();

create or replace function public.pf_withdraw_imported_ad_on_close() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.closed_at is not null and old.closed_at is null then
    update public.pf_imported_ad_publications set stage='withdrawn'
      where listing_id=new.id and stage<>'withdrawn';
  end if;
  return new;
end $$;
revoke all on function public.pf_withdraw_imported_ad_on_close() from public,anon,authenticated,service_role;
drop trigger if exists pf_imported_ad_close_withdraw on public.property_listings;
create trigger pf_imported_ad_close_withdraw after update of closed_at on public.property_listings
  for each row execute function public.pf_withdraw_imported_ad_on_close();

create or replace function public.pf_admin_publish_imported_ad(
  p_id uuid,p_facts jsonb,p_expected_updated_at timestamptz) returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid := public.pf_require_admin(); imported public.pf_imported_listings;
  prior public.pf_imported_ad_publications; tx text; legal jsonb; listing uuid; verification uuid;
  stamp timestamptz; title_value text; description_value text;
  provenance jsonb; required text[]; missing text[];
begin
  if p_id is null or p_expected_updated_at is null or jsonb_typeof(p_facts) is distinct from 'object' then
    raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
  end if;
  if exists(select from jsonb_object_keys(p_facts) k where k in
       ('title','description','unit','unit_note','unit_id','source','source_ref','original_description')) then
    raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
  end if;
  select p.* into imported from public.pf_imported_listings p where p.id=p_id for update;
  if not found then raise exception 'IMPORT_NOT_FOUND' using errcode='P0002'; end if;
  tx:=p_facts->>'transaction_type'; legal:=p_facts-array['transaction_type','field_provenance'];
  required:=array['transaction_type','location','use','area','total_floors','move_in','rooms','baths','approved_on',
    'parking','parking_basis','fee','fee_basis','direction','direction_basis']
    || case when legal ? 'floor_band' then array['floor_band'] else array['floor'] end
    || case tx when '매매' then array['price'] when '전세' then array['deposit'] when '월세' then array['deposit','rent'] else array[]::text[] end;
  select array_agg(k) into missing from unnest(required) k where nullif(btrim(p_facts->>k),'') is null;
  if missing is not null then
    raise exception 'IMPORT_AD_FACTS_MISSING' using errcode='22023',detail=array_to_json(missing)::text;
  end if;
  if legal->>'fee_basis'='정액 관리비' and jsonb_typeof(legal->'fee')='number' and (legal->>'fee')::numeric>=10
      and not (legal ?| array['fee_items','fee_unitemized']) then
    legal:=legal||'{"fee_unitemized":true}'::jsonb;
  end if;
  provenance:=coalesce(p_facts->'field_provenance','{}'::jsonb);
  if jsonb_typeof(provenance) is distinct from 'object' then
    raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
  end if;
  if exists(select from jsonb_each_text(provenance) x where not (legal ? x.key)
      or x.value is null or x.value not in ('register','review')
      or (x.value='register' and x.key not in ('use','total_floors','approved_on','parking','floor','area')))
     or not public.pf_h1_fields_display_valid((legal-'fee_includes')||jsonb_build_object('location','잠실동 0'),tx)
     or jsonb_typeof(legal->'location') is distinct from 'string'
     or legal->>'location'<>btrim(legal->>'location') or char_length(legal->>'location')>160
     or legal->>'location' !~ '(^|[^가-힣])[가-힣]+[0-9]{0,2}동[[:space:]]+(산[[:space:]]*)?[0-9]+(-[0-9]+)?($|[^0-9-])'
     or legal->>'location' ~ '동[[:space:]]+[0-9]+[[:space:]]*동'
     or exists(select from jsonb_each(legal) x where jsonb_typeof(x.value)='string'
       and (public.pf_import_value_has_private(x.value) or normalize(x.value #>> '{}',NFKC) ~ '[0-9][[:space:]]*호($|실|[^가-힣])'))
     or (imported.unit_note ~ '^[0-9]{2,}([[:space:]]*호(실)?)?$' and (' '||(legal->>'location')||' ') ~
       ('[[:space:],(]'||substring(imported.unit_note from '^[0-9]+')||'[[:space:],)]')) then
    raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
  end if;
  if legal ? 'fee_includes' then
    if legal->>'fee_basis'<>'사용량에 따라 부과' or jsonb_typeof(legal->'fee_includes')<>'array' then
      raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
    end if;
    if jsonb_array_length(legal->'fee_includes')=0 or exists(select from jsonb_array_elements_text(legal->'fee_includes') k
        where k is null or k not in ('공용','전기','수도','가스','난방','인터넷','TV','기타'))
        or (select count(distinct k) from jsonb_array_elements_text(legal->'fee_includes') k)<>jsonb_array_length(legal->'fee_includes') then
      raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
    end if;
  end if;
  p_facts:=legal||jsonb_build_object('transaction_type',tx,'field_provenance',provenance);
  select p.* into prior from public.pf_imported_ad_publications p where p.imported_listing_id=p_id;
  if found then
    if prior.published_facts=p_facts then return prior.listing_id; end if;
    raise exception 'IMPORT_ALREADY_POSTED' using errcode='LR071';
  end if;
  if imported.status<>'waiting' then raise exception 'IMPORT_NOT_WAITING' using errcode='55000'; end if;
  if imported.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_STALE' using errcode='LR711';
  end if;
  stamp:=clock_timestamp();

  title_value:=format('%s %s %s',legal->>'location',legal->>'use',tx);
  description_value:=concat_ws(E'\n',
    format('용도 %s · 전용 %s㎡',legal->>'use',legal->>'area'),
    format('층 %s/%s층',coalesce(legal->>'floor',legal->>'floor_band'),legal->>'total_floors'),
    format('방 %s · 욕실 %s · 입주 %s',legal->>'rooms',legal->>'baths',legal->>'move_in'),
    format('방향 %s (%s)',legal->>'direction',legal->>'direction_basis'),
    format('주차 %s (%s)',legal->>'parking',legal->>'parking_basis'),
    format('관리비 %s만원 (%s)%s',legal->>'fee',legal->>'fee_basis',
      case when legal->'fee_unitemized'='true'::jsonb then ' · 비목별 금액을 확인할 수 없음' else '' end));

  insert into public.property_listings(title,description,price,deposit,monthly_rent,currency,property_type,
    address,city,district,images)
  values(title_value,description_value,
    case tx when '매매' then (legal->>'price')::numeric when '전세' then (legal->>'deposit')::numeric else (legal->>'rent')::numeric end,
    case when tx='월세' then (legal->>'deposit')::numeric end,
    case when tx='월세' then (legal->>'rent')::numeric end,
    'KRW',tx,legal->>'location','서울','송파구',array[]::text[])
  returning id into listing;

  insert into public.pf_listing_verifications(listing_id,tier,intake_channel,landlord_consent_confirmed,
    listing_scope,note,transaction_type,legal_display,verification_evidence,tenant_method,verified_by,verified_at)
  values(listing,'ad_unconfirmed',null,false,'unknown','외부 광고를 옮김, 집주인 재확인 전',tx,legal,
    '{"source":"external_ad","owner_confirmation":"not_confirmed"}'::jsonb,null,actor,stamp)
  returning id into verification;

  insert into public.pf_imported_ad_publications(imported_listing_id,listing_id,verification_id,published_facts,
    reason,actor_id,published_at)
  values(p_id,listing,verification,p_facts,'외부 광고를 옮김, 집주인 재확인 전',actor,stamp);
  insert into public.pf_imported_ad_field_provenance(imported_listing_id,field,observed_at,source)
    select p_id,key,stamp,value from jsonb_each_text(provenance);
  update public.pf_imported_listings set status='posted',listing_id=listing,updated_at=stamp,handled_by=actor
    where id=p_id;
  return listing;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
end $$;
revoke all on function public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz) to authenticated;

-- The queue is evaluated on read; no scheduled jobs or owner messages.
create or replace function public.admin_list_imported_listings(p_status text default null,p_limit int default 50,p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result_rows jsonb; result_total bigint;
begin
  perform public.pf_require_admin();
  if (p_status is not null and p_status not in ('waiting','posted','ended','later'))
     or p_limit is null or p_limit not between 0 and 100 or p_offset is null or p_offset<0 then
    raise exception 'IMPORT_INVALID' using errcode='22023';
  end if;
  select count(*) into result_total from public.pf_imported_listings p where p_status is null or p.status=p_status;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.imported_at desc,q.id desc),'[]'::jsonb) into result_rows
  from (select p.id,p.source,p.source_ref,p.facts,p.unit_note,p.checks,p.status,p.listing_id,
      p.imported_at,p.updated_at,p.handled_by,
      case when a.listing_id is null then null
        when x.closed_at is not null or x.admin_deleted_at is not null or v.tier='withdrawn' then 'withdrawn'
        when v.tier<>'ad_unconfirmed' then 'owner_confirmed' else a.stage end as open_ad_stage,
      coalesce(v.tier='ad_unconfirmed' and a.stage='ad_unconfirmed' and x.closed_at is null
        and x.admin_deleted_at is null and a.published_at<=statement_timestamp()-interval '168 hours',false) as open_ad_due
    from public.pf_imported_listings p
    left join public.pf_imported_ad_publications a on a.imported_listing_id=p.id
    left join public.property_listings x on x.id=a.listing_id
    left join lateral (select tier from public.pf_listing_verifications
      where listing_id=a.listing_id order by verified_at desc,id desc limit 1) v on true
    where p_status is null or p.status=p_status
    order by p.imported_at desc,p.id desc limit p_limit offset p_offset) q;
  return jsonb_build_object('rows',result_rows,'total',result_total);
end $$;
revoke all on function public.admin_list_imported_listings(text,int,int) from public,anon,authenticated,service_role;
grant execute on function public.admin_list_imported_listings(text,int,int) to authenticated;

-- Existing 068 evidence stays intact. Imported provenance exposes no source_ref, unit, or staff identity.
create or replace view public.pf_public_listing_verifications_h1 with (security_barrier=true) as
  select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method,
    coalesce((select jsonb_object_agg(e.field,jsonb_build_object(
      'source','국토교통부 건축물대장','checked_on',(e.checked_at at time zone 'Asia/Seoul')::date))
      from public.pf_listing_official_field_evidence e
      where e.verification_id=v.id and e.verified_location=v.legal_display->>'location'
        and e.listing_address is not distinct from (select p.address from public.property_listings p where p.id=v.listing_id)
        and e.official_value=v.legal_display->e.field
        and (e.field<>'parking' or v.legal_display->>'parking_basis'='건축물대장상 총')),'{}'::jsonb) as official_field_evidence,
    case when v.tier in ('owner_listed','site_visit') and pub.stage='ad_unconfirmed' then 'owner_confirmed' else pub.stage end as publication_stage,
    coalesce((select jsonb_object_agg(fp.field,jsonb_strip_nulls(jsonb_build_object(
      'source',case fp.source when 'register' then '국토교통부 건축물대장' else '외부 광고' end,
      'observed_on',(fp.observed_at at time zone 'Asia/Seoul')::date,
      'owner_confirmed_on',(pub.owner_confirmed_at at time zone 'Asia/Seoul')::date)) order by fp.field)
      from public.pf_imported_ad_field_provenance fp
      where fp.imported_listing_id=pub.imported_listing_id and pub.verification_id=v.id),'{}'::jsonb) as imported_field_provenance
  from public.pf_listing_verifications v
  left join public.pf_imported_ad_publications pub on pub.listing_id=v.listing_id
  where public.pf_verification_is_visible(v.id,v.listing_id)
    and coalesce(pub.stage,'')<>'withdrawn'
    and (pub.listing_id is null or exists(select from public.property_listings p where p.id=v.listing_id and p.admin_deleted_at is null))
    and coalesce(v.legal_display->>'location','') !~ '[0-9][[:space:]]*호($|실|[^가-힣])';
revoke all on public.pf_public_listing_verifications_h1 from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_verifications_h1 to anon,authenticated;
commit;
