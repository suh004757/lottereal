-- 071: publish sanitized external-ad facts before owner reconfirmation. Apply after 068.
-- Frontend contract: p_facts is memberLegalFacts with the existing snake_case keys,
-- plus transaction_type and optional private building_dong. No caller provenance.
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

-- Legacy rows without an observed end date start hidden, not extended by guesswork.
alter table public.pf_imported_ad_publications
  add column if not exists ad_ends_on date not null default '-infinity',
  add column if not exists ad_checked_at timestamptz,
  add column if not exists current_ad_ref text;
alter table public.pf_imported_ad_publications alter column ad_ends_on drop default;
create index if not exists pf_imported_listings_link_idx on public.pf_imported_listings(listing_id) where listing_id is not null;

create table if not exists public.pf_imported_ad_renewals (
  id bigint generated always as identity primary key,
  imported_listing_id uuid not null references public.pf_imported_ad_publications(imported_listing_id),
  old_values jsonb not null,
  new_values jsonb not null,
  source_ref text not null unique,
  actor_id uuid not null,
  checked_at timestamptz not null
);
alter table public.pf_imported_ad_renewals enable row level security;
alter table public.pf_imported_ad_renewals force row level security;
revoke all on public.pf_imported_ad_renewals from public,anon,authenticated,service_role;

create or replace function public.pf_ad_iso_day(p_value text) returns date
language plpgsql immutable strict set search_path=pg_catalog as $$
begin
  if p_value !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' then return null; end if;
  return p_value::date;
exception when invalid_datetime_format or datetime_field_overflow then return null;
end $$;

create or replace function public.pf_ad_seoul_day(p_clock timestamptz) returns date
language sql immutable strict set search_path=pg_catalog as $$
  select (p_clock at time zone 'Asia/Seoul')::date;
$$;

-- Shared by the base-table RLS, public verification RLS, and the public view.
-- Non-imports keep their previous rules. The latest actual verification wins.
create or replace function public.pf_imported_ad_public_visible(p_id uuid) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare pub public.pf_imported_ad_publications; latest_tier text;
begin
  select * into pub from public.pf_imported_ad_publications where listing_id=p_id;
  if not found and not exists(select 1 from public.pf_imported_listings i where i.listing_id=p_id
      or (i.id=p_id and i.listing_id is null)) then return true; end if;
  if not exists(select 1 from public.property_listings l where l.id=p_id and l.closed_at is null and l.admin_deleted_at is null) then
    return false;
  end if;
  select tier into latest_tier from public.pf_listing_verifications where listing_id=p_id
    order by verified_at desc,id desc limit 1;
  -- Moving a staff-confirmed home from Jamsilsari to the main site withdraws only
  -- the Jamsilsari record. A never-confirmed advertisement stays hidden.
  if latest_tier='withdrawn' then
    select tier into latest_tier from public.pf_listing_verifications where listing_id=p_id and tier<>'withdrawn'
      order by verified_at desc,id desc limit 1;
    return coalesce(latest_tier in ('owner_listed','site_visit','tenant_listed'),false);
  end if;
  return coalesce(latest_tier in ('owner_listed','site_visit','tenant_listed') or
    (latest_tier='ad_unconfirmed' and pub.stage='ad_unconfirmed'
      and pub.ad_ends_on>=public.pf_ad_seoul_day(statement_timestamp())),false);
end $$;
revoke all on function public.pf_imported_ad_public_visible(uuid) from public,anon,authenticated,service_role;
grant execute on function public.pf_imported_ad_public_visible(uuid) to anon,authenticated;

-- Restrictive: even a second permissive policy cannot expose expired rows.
alter table public.property_listings enable row level security;
drop policy if exists property_listings_imported_ad_071 on public.property_listings;
create policy property_listings_imported_ad_071 on public.property_listings as restrictive for select to anon,authenticated
  using ((current_user='authenticated' and auth.uid() is not null and auth.jwt()->'app_metadata'->>'role'='admin')
    or public.pf_imported_ad_public_visible(id));
drop policy if exists pf_verifications_imported_ad_071 on public.pf_listing_verifications;
create policy pf_verifications_imported_ad_071 on public.pf_listing_verifications as restrictive for select to anon,authenticated
  using (public.pf_imported_ad_public_visible(listing_id));

-- 060 accepts the date only as an additional, strictly validated import fact.
do $$ begin
  if to_regprocedure('public.pf_import_facts_valid_060(jsonb)') is null then
    alter function public.pf_import_facts_valid(jsonb) rename to pf_import_facts_valid_060;
  end if;
end $$;
create or replace function public.pf_import_facts_valid(value jsonb) returns boolean
language sql immutable set search_path=pg_catalog,public as $$
  select public.pf_import_facts_valid_060(value-'source_expires_on') and
    (value->>'source_expires_on' is null or (jsonb_typeof(value->'source_expires_on')='string'
      and public.pf_ad_iso_day(value->>'source_expires_on') is not null));
$$;
revoke all on function public.pf_import_facts_valid(jsonb) from public,anon,authenticated,service_role;
-- Rebind the constraint to the wrapper instead of the renamed function OID.
alter table public.pf_imported_listings drop constraint if exists pf_imported_listings_facts_check;
alter table public.pf_imported_listings add constraint pf_imported_listings_facts_check check (public.pf_import_facts_valid(facts));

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

-- Register provenance has a separate server-only write contract. Imported review
-- checks are structured as {field,reason}; neither shape is accepted from the
-- publication caller.
create table if not exists public.pf_imported_ad_trusted_fields (
  imported_listing_id uuid not null references public.pf_imported_listings(id) on delete restrict,
  field text not null check (field in ('use','approved_on','total_floors','parking','area','floor')),
  source text not null check (source='register'),
  observed_at timestamptz not null,
  selected_value jsonb not null,
  imported_updated_at timestamptz not null,
  primary key(imported_listing_id,field)
);
alter table public.pf_imported_ad_trusted_fields enable row level security;
alter table public.pf_imported_ad_trusted_fields force row level security;
revoke all on public.pf_imported_ad_trusted_fields from public,anon,authenticated,service_role;

create or replace function public.pf_record_imported_ad_trusted_field(
  p_imported_listing_id uuid,p_field text,p_observed_at timestamptz,p_value jsonb,p_expected_updated_at timestamptz) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if p_imported_listing_id is null or p_field not in ('use','approved_on','total_floors','parking','area','floor')
     or p_observed_at is null or p_observed_at>clock_timestamp() or p_expected_updated_at is null
     or coalesce(jsonb_typeof(p_value),'null') not in ('number','string') then
    raise exception 'IMPORT_AD_TRUSTED_FIELD_INVALID' using errcode='22023';
  end if;
  insert into public.pf_imported_ad_trusted_fields(imported_listing_id,field,source,observed_at,selected_value,imported_updated_at)
    values(p_imported_listing_id,p_field,'register',p_observed_at,p_value,p_expected_updated_at)
    on conflict(imported_listing_id,field) do update set observed_at=excluded.observed_at,
      selected_value=excluded.selected_value,imported_updated_at=excluded.imported_updated_at;
end $$;
revoke all on function public.pf_record_imported_ad_trusted_field(uuid,text,timestamptz,jsonb,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_record_imported_ad_trusted_field(uuid,text,timestamptz,jsonb,timestamptz) to service_role;

-- Compare the current imported snapshot with the private title-register cache.
-- No match is preferable to crediting a different parcel, building, or value.
create or replace function public.pf_imported_ad_register_matches(
  p_source jsonb,p_checks jsonb,p_legal jsonb,p_building text)
returns table(field text,observed_at timestamptz)
language sql stable set search_path=pg_catalog,public as $$
  with parcel as (
    select regexp_match(p_source->>'address', '^([가-힣]+동) (산 ?)?([0-9]{1,4})(?:-([0-9]{1,4}))?$') as a
    where p_source->>'address'=p_legal->>'location'
  ), candidates as (
    select b.value,c.fetched_at from parcel p join public.building_register_cache c on
      c.bjdong_cd=case p.a[1] when '잠실동' then '10100' when '신천동' then '10200' when '풍납동' then '10300'
        when '송파동' then '10400' when '석촌동' then '10500' when '삼전동' then '10600' when '가락동' then '10700'
        when '문정동' then '10800' when '장지동' then '10900' when '방이동' then '11100' when '오금동' then '11200'
        when '거여동' then '11300' when '마천동' then '11400' end
      and c.plat_gb_cd=case when p.a[2] is null then '0' else '1' end
      and c.bun=lpad(p.a[3],4,'0') and c.ji=lpad(coalesce(p.a[4],''),4,'0')
    cross join lateral jsonb_array_elements(c.buildings) b(value)
    where c.fetched_at between statement_timestamp()-interval '30 days' and statement_timestamp()
      and (p_building is null or b.value->>'dong'=p_building)
  )
  select f.key,c.fetched_at from candidates c cross join lateral (values
    ('use',c.value->'mainUse'),('approved_on',c.value->'approvalDate'),
    ('total_floors',c.value->'aboveFloors'),('parking',c.value->'parking')) f(key,value)
  where (select count(*) from candidates)=1 and f.value=p_legal->f.key
    and (f.key<>'parking' or p_legal->>'parking_basis'='건축물대장상 총')
    and (exists(select from jsonb_array_elements(p_checks) ck where ck->>'field'=f.key)
      or (f.key in ('use','approved_on') and p_source->f.key is distinct from f.value)
      or (f.key='total_floors' and regexp_replace(coalesce(p_source->>f.key,''),'[[:space:]층]','','g') is distinct from f.value#>>'{}')
      or (f.key='parking' and p_source->f.key is distinct from f.value));
$$;
revoke all on function public.pf_imported_ad_register_matches(jsonb,jsonb,jsonb,text) from public,anon,authenticated,service_role;

-- An availability answer remains owner-check evidence, but it must not rewrite
-- the advertising stage. The existing staff listing save is the only promotion.
drop trigger if exists pf_imported_ad_owner_promote on public.pf_owner_confirmations;
drop function if exists public.pf_promote_imported_ad_from_owner_check();

-- Both publishing paths reserve the imported row UUID as the property UUID.
-- Also protect rows linked to a different UUID by an earlier release.
create or replace function public.pf_guard_imported_listing_insert() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare state text;
begin
  select status into state from public.pf_imported_listings where id=new.id for update;
  if state='posted' then raise exception 'IMPORT_ALREADY_POSTED' using errcode='23505'; end if;
  return new;
end $$;
revoke all on function public.pf_guard_imported_listing_insert() from public,anon,authenticated,service_role;
drop trigger if exists pf_imported_listing_insert_guard on public.property_listings;
create trigger pf_imported_listing_insert_guard before insert on public.property_listings
  for each row execute function public.pf_guard_imported_listing_insert();

create or replace function public.pf_withdraw_imported_ad_on_close() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.closed_at is not null and old.closed_at is null then
    update public.pf_imported_ad_publications set stage='withdrawn'
      where listing_id=new.id and stage<>'withdrawn';
  elsif new.closed_at is null and old.closed_at is not null then
    update public.pf_imported_ad_publications a
      set stage='ad_unconfirmed',owner_confirmed_at=null
      from lateral (select tier from public.pf_listing_verifications where listing_id=new.id
        order by verified_at desc,id desc limit 1) v
      where a.listing_id=new.id and a.stage='withdrawn'
        and (v.tier in ('owner_listed','site_visit','tenant_listed') or
          (v.tier='ad_unconfirmed' and a.ad_ends_on>=public.pf_ad_seoul_day(statement_timestamp())));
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
  building_dong text; required text[]; missing text[]; ends_on date; registered_on date;
begin
  if p_id is null or p_expected_updated_at is null or jsonb_typeof(p_facts) is distinct from 'object' then
    raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
  end if;
  if exists(select from jsonb_object_keys(p_facts) k where k in
       ('title','description','unit','unit_note','unit_id','source','source_ref','original_description','field_provenance')) then
    raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
  end if;
  select p.* into imported from public.pf_imported_listings p where p.id=p_id for update;
  if not found then raise exception 'IMPORT_NOT_FOUND' using errcode='P0002'; end if;
  tx:=p_facts->>'transaction_type'; building_dong:=p_facts->>'building_dong';
  legal:=p_facts-array['transaction_type','building_dong','ad_ends_on'];
  registered_on:=coalesce(public.pf_ad_iso_day(imported.facts->>'source_registered_on'),public.pf_ad_seoul_day(imported.imported_at));
  ends_on:=public.pf_ad_iso_day(coalesce(imported.facts->>'source_expires_on',p_facts->>'ad_ends_on'));
  if ends_on is null then raise exception 'IMPORT_AD_END_REQUIRED' using errcode='22023'; end if;
  if ends_on<registered_on or (imported.facts->>'source_expires_on' is null and ends_on>registered_on+30) then
    raise exception 'IMPORT_AD_END_INVALID' using errcode='22023';
  end if;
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
  if not public.pf_h1_fields_display_valid((legal-'fee_includes')||jsonb_build_object('location','잠실동 1'),tx)
     or jsonb_typeof(legal->'location') is distinct from 'string'
     or legal->>'location'<>btrim(legal->>'location') or char_length(legal->>'location')>160
     or normalize(legal->>'location',NFKC) !~ '^[가-힣]+[0-9]{0,2}동 (산 ?)?[0-9]+(-[0-9]+)?$'
     or legal->>'location'<>normalize(legal->>'location',NFKC)
     or (legal->>'use' ~ '(아파트|공동주택)' and
       (building_dong is null or building_dong<>normalize(building_dong,NFKC)
        or building_dong !~ '^[0-9A-Za-z가-힣-]{1,18}동$'))
     or (p_facts ? 'building_dong' and (jsonb_typeof(p_facts->'building_dong')<>'string'
        or building_dong<>normalize(building_dong,NFKC) or building_dong !~ '^[0-9A-Za-z가-힣-]{1,18}동$'))
     or exists(select from jsonb_each(legal) x where jsonb_typeof(x.value)='string'
       and (public.pf_import_value_has_private(x.value) or normalize(x.value #>> '{}',NFKC) ~ '[0-9][[:space:]]*호($|실|[^가-힣])'
         or (x.key in ('use','direction','direction_basis') and strpos(normalize(x.value #>> '{}',NFKC),nullif(btrim(normalize(imported.unit_note,NFKC)),''))>0))) then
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
  p_facts:=legal||jsonb_build_object('transaction_type',tx,'ad_ends_on',ends_on)
    ||case when building_dong is null then '{}'::jsonb else jsonb_build_object('building_dong',building_dong) end;
  select p.* into prior from public.pf_imported_ad_publications p where p.imported_listing_id=p_id;
  if found then
    if prior.published_facts=p_facts then return prior.listing_id; end if;
    raise exception 'IMPORT_ALREADY_POSTED' using errcode='LR071';
  end if;
  if imported.status='posted' then raise exception 'IMPORT_ALREADY_POSTED' using errcode='LR067'; end if;
  if imported.status<>'waiting' then raise exception 'IMPORT_NOT_WAITING' using errcode='55000'; end if;
  if imported.updated_at is distinct from p_expected_updated_at then
    raise exception 'IMPORT_STALE' using errcode='LR711';
  end if;
  if exists(select from public.property_listings where id=p_id) then
    raise exception 'IMPORT_LISTING_ID_CONFLICT' using errcode='23505';
  end if;
  stamp:=clock_timestamp();
  if ends_on<public.pf_ad_seoul_day(stamp) then raise exception 'IMPORT_AD_END_INVALID' using errcode='22023'; end if;

  title_value:=format('%s %s %s',split_part(legal->>'location',' ',1),case
    when legal->>'use' ~ '상가\s*주택' then '상가주택' when legal->>'use' ~ '다세대|연립|빌라' then '빌라'
    when legal->>'use' ~ '다가구|단독' then '단독주택' when legal->>'use' ~ '아파트' then '아파트'
    when legal->>'use' ~ '오피스텔' then '오피스텔' else legal->>'use' end,tx);
  description_value:=concat_ws(E'\n',
    format('용도 %s, 전용 %s㎡',legal->>'use',legal->>'area'),
    format('층 %s/%s층',coalesce(legal->>'floor',legal->>'floor_band'),legal->>'total_floors'),
    format('방 %s, 욕실 %s, 입주 %s',legal->>'rooms',legal->>'baths',legal->>'move_in'),
    format('방향 %s (%s)',legal->>'direction',legal->>'direction_basis'),
    format('주차 %s (%s)',legal->>'parking',legal->>'parking_basis'),
    format('관리비 %s만원 (%s)%s',legal->>'fee',legal->>'fee_basis',
      case when legal->'fee_unitemized'='true'::jsonb then ', 비목별 금액을 확인할 수 없음' else '' end));

  listing:=p_id;
  insert into public.property_listings(id,title,description,price,deposit,monthly_rent,currency,property_type,
    address,city,district,images)
  values(listing,title_value,description_value,
    case tx when '매매' then (legal->>'price')::numeric when '전세' then (legal->>'deposit')::numeric else (legal->>'rent')::numeric end,
    case when tx='월세' then (legal->>'deposit')::numeric end,
    case when tx='월세' then (legal->>'rent')::numeric end,
    'KRW',tx,legal->>'location','서울','송파구',array[]::text[]);

  insert into public.pf_listing_verifications(listing_id,tier,intake_channel,landlord_consent_confirmed,
    listing_scope,note,transaction_type,legal_display,verification_evidence,tenant_method,verified_by,verified_at)
  values(listing,'ad_unconfirmed',null,false,'unknown','외부 광고를 옮김, 집주인 재확인 전',tx,legal,
    '{"source":"external_ad","owner_confirmation":"not_confirmed"}'::jsonb,null,actor,stamp)
  returning id into verification;

  insert into public.pf_imported_ad_publications(imported_listing_id,listing_id,verification_id,published_facts,
    reason,actor_id,published_at,ad_ends_on,ad_checked_at,current_ad_ref)
  values(p_id,listing,verification,p_facts,'외부 광고를 옮김, 집주인 재확인 전',actor,stamp,ends_on,stamp,imported.source_ref);
  insert into public.pf_imported_ad_field_provenance(imported_listing_id,field,observed_at,source)
    select p_id,field,observed_at,source from (
      select distinct on(field) field,observed_at,source from (
        select case c->>'field' when 'address' then 'location'
                 when 'floor' then case when legal ? 'floor_band' then 'floor_band' else 'floor' end
                 else c->>'field' end as field,
               imported.updated_at as observed_at,'review'::text as source,2 as priority
          from jsonb_array_elements(imported.checks) c
          where jsonb_typeof(c)='object' and jsonb_typeof(c->'field')='string'
        union all
        select t.field,t.observed_at,t.source,1 from public.pf_imported_ad_trusted_fields t
          where t.imported_listing_id=p_id and t.imported_updated_at=imported.updated_at and t.selected_value=legal->t.field
            and (t.field<>'parking' or legal->>'parking_basis'='건축물대장상 총')
        union all
        select m.field,m.observed_at,'register',1
          from public.pf_imported_ad_register_matches(imported.facts,imported.checks,legal,building_dong) m
      ) candidates where legal ? field
        and field in ('location','use','price','deposit','rent','area','floor','floor_band','total_floors',
          'move_in','rooms','baths','approved_on','parking','parking_basis','fee','fee_basis','fee_items',
          'fee_unitemized','direction','direction_basis')
      order by field,priority,observed_at desc
    ) chosen;
  update public.pf_imported_listings set status='posted',listing_id=listing,updated_at=stamp,handled_by=actor
    where id=p_id;
  return listing;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'IMPORT_AD_FACTS_INVALID' using errcode='22023';
end $$;
revoke all on function public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz) to authenticated;

-- Lock order matches closure: property row, then publication row, then verification.
-- p_terms contains the full new price tuple for the existing transaction type and move_in.
create or replace function public.pf_admin_renew_imported_ad(p_id uuid,p_source_ref text,p_ad_ends_on date,
  p_terms jsonb,p_expected_checked_at timestamptz) returns timestamptz
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid := public.pf_require_admin(); a public.pf_imported_ad_publications;
  l public.property_listings; v public.pf_listing_verifications; legal jsonb; stamp timestamptz; tx text;
  old_ref text; term_keys text[]; old_values jsonb;
begin
  if p_id is null or p_source_ref is null or p_source_ref !~ '^[0-9]{1,64}$'
     or p_ad_ends_on is null or not isfinite(p_ad_ends_on) or jsonb_typeof(p_terms) is distinct from 'object' then
    raise exception 'IMPORT_AD_RENEWAL_INVALID' using errcode='22023';
  end if;
  select x.* into l from public.property_listings x join public.pf_imported_ad_publications p on p.listing_id=x.id
    where p.imported_listing_id=p_id for update of x;
  if not found then raise exception 'IMPORT_NOT_FOUND' using errcode='P0002'; end if;
  select * into a from public.pf_imported_ad_publications where imported_listing_id=p_id for update;
  if a.ad_checked_at is distinct from p_expected_checked_at then raise exception 'IMPORT_AD_CHECK_STALE' using errcode='LR711'; end if;
  select * into v from public.pf_listing_verifications where listing_id=l.id order by verified_at desc,id desc limit 1 for update;
  if v.tier is distinct from 'ad_unconfirmed' or v.id is distinct from a.verification_id
      or l.closed_at is not null or l.admin_deleted_at is not null then
    raise exception 'IMPORT_AD_NOT_RENEWABLE' using errcode='55000';
  end if;
  stamp:=clock_timestamp();
  if p_ad_ends_on<public.pf_ad_seoul_day(stamp) then
    raise exception 'IMPORT_AD_END_INVALID' using errcode='22023';
  end if;
  select coalesce(a.current_ad_ref,i.source_ref) into old_ref from public.pf_imported_listings i where i.id=p_id;
  if p_source_ref=old_ref or exists(select 1 from public.pf_imported_listings i where i.source_ref=p_source_ref) then
    raise exception 'IMPORT_AD_REF_ALREADY_USED' using errcode='23505';
  end if;
  tx:=v.transaction_type;
  term_keys:=array['move_in'] || case tx when '매매' then array['price'] when '전세' then array['deposit']
    when '월세' then array['deposit','rent'] else array[]::text[] end;
  if not (p_terms ?& term_keys) or p_terms-term_keys <> '{}'::jsonb then
    raise exception 'IMPORT_AD_RENEWAL_INVALID' using errcode='22023';
  end if;
  legal:=v.legal_display||p_terms;
  if not coalesce(public.pf_h1_fields_display_valid((legal-'fee_includes')||jsonb_build_object('location','잠실동 1'),tx),false) then
    raise exception 'IMPORT_AD_RENEWAL_INVALID' using errcode='22023';
  end if;
  select jsonb_object_agg(k,v.legal_display->k) into old_values from unnest(term_keys) k;
  insert into public.pf_imported_ad_renewals(imported_listing_id,old_values,new_values,source_ref,actor_id,checked_at)
    values(p_id,jsonb_build_object('source_ref',old_ref,'ends_on',a.ad_ends_on,'terms',old_values,'checked_at',a.ad_checked_at,
      'property_amounts',jsonb_build_object('price',l.price,'deposit',l.deposit,'monthly_rent',l.monthly_rent)),
      jsonb_build_object('source_ref',p_source_ref,'ends_on',p_ad_ends_on,'terms',p_terms),p_source_ref,actor,stamp);
  update public.property_listings set
    price=coalesce(legal->>'price',legal->>'rent',legal->>'deposit')::numeric,
    deposit=case when tx='월세' then (legal->>'deposit')::numeric end,
    monthly_rent=case when tx='월세' then (legal->>'rent')::numeric end,
    description=regexp_replace(l.description,'(, 입주 )[^\n]*',E'\\1'||(legal->>'move_in'))
    where id=l.id;
  update public.pf_listing_verifications set legal_display=legal where id=v.id;
  delete from public.pf_imported_ad_field_provenance fp where fp.imported_listing_id=p_id and fp.field=any(term_keys)
    and v.legal_display->fp.field is distinct from legal->fp.field;
  update public.pf_imported_ad_publications set stage='ad_unconfirmed',owner_confirmed_at=null,
    current_ad_ref=p_source_ref,ad_ends_on=p_ad_ends_on,ad_checked_at=stamp where imported_listing_id=p_id;
  return stamp;
end $$;
revoke all on function public.pf_admin_renew_imported_ad(uuid,text,date,jsonb,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.pf_admin_renew_imported_ad(uuid,text,date,jsonb,timestamptz) to authenticated;

-- The queue is evaluated on read; no scheduled jobs or owner messages.
create or replace function public.admin_list_imported_listings(p_status text default null,p_limit int default 50,p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result_rows jsonb; result_total bigint;
begin
  perform public.pf_require_admin();
  if (p_status is not null and p_status not in ('waiting','posted','ended','later','open_ad_due'))
     or p_limit is null or p_limit not between 0 and 100 or p_offset is null or p_offset<0 then
    raise exception 'IMPORT_INVALID' using errcode='22023';
  end if;
  with imported_rows as (
    select p.id,p.source,p.source_ref,p.facts,p.unit_note,p.checks,p.status,p.listing_id,
      p.imported_at,p.updated_at,p.handled_by,
      case when a.listing_id is null then null
        when x.closed_at is not null or x.admin_deleted_at is not null or v.tier='withdrawn' then 'withdrawn'
        when v.tier<>'ad_unconfirmed' then 'owner_confirmed' else a.stage end as open_ad_stage,
      case when isfinite(a.ad_ends_on) then a.ad_ends_on end as ad_ends_on,a.ad_checked_at,
      coalesce(v.tier='ad_unconfirmed' and x.closed_at is null and x.admin_deleted_at is null and
        (a.ad_ends_on<=public.pf_ad_seoul_day(statement_timestamp())+2
         or coalesce(a.ad_checked_at,a.published_at)<=statement_timestamp()-interval '168 hours'),false) as open_ad_due
    from public.pf_imported_listings p
    left join public.pf_imported_ad_publications a on a.imported_listing_id=p.id
    left join public.property_listings x on x.id=a.listing_id
    left join lateral (select tier from public.pf_listing_verifications
      where listing_id=a.listing_id order by verified_at desc,id desc limit 1) v on true
  ), matching as (
    select * from imported_rows where p_status is null or status=p_status or (p_status='open_ad_due' and open_ad_due)
  )
  select (select count(*) from matching),coalesce(jsonb_agg(to_jsonb(q) order by q.imported_at desc,q.id desc),'[]'::jsonb)
    into result_total,result_rows from (select * from matching order by imported_at desc,id desc limit p_limit offset p_offset) q;
  return jsonb_build_object('rows',result_rows,'total',result_total);
end $$;
revoke all on function public.admin_list_imported_listings(text,int,int) from public,anon,authenticated,service_role;
grant execute on function public.admin_list_imported_listings(text,int,int) to authenticated;

-- Existing 068 evidence stays intact. Imported provenance exposes no source_ref, unit, or staff identity.
create or replace view public.pf_public_listing_verifications_h1 with (security_barrier=true) as
  select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method,
    case when v.tier='ad_unconfirmed' then '{}'::jsonb else coalesce((select jsonb_object_agg(e.field,jsonb_build_object(
      'source','국토교통부 건축물대장','checked_on',(e.checked_at at time zone 'Asia/Seoul')::date))
      from public.pf_listing_official_field_evidence e
      where e.verification_id=v.id and e.verified_location=v.legal_display->>'location'
        and e.listing_address is not distinct from (select p.address from public.property_listings p where p.id=v.listing_id)
        and e.official_value=v.legal_display->e.field
        and (e.field<>'parking' or v.legal_display->>'parking_basis'='건축물대장상 총')),'{}'::jsonb) end as official_field_evidence,
    case when v.tier in ('owner_listed','site_visit','tenant_listed') and pub.listing_id is not null then 'owner_confirmed' else pub.stage end as publication_stage,
    coalesce((select jsonb_object_agg(fp.field,jsonb_strip_nulls(jsonb_build_object(
      'source',case fp.source when 'register' then '국토교통부 건축물대장' else '외부 광고' end,
      'observed_on',(fp.observed_at at time zone 'Asia/Seoul')::date,
      'owner_confirmed_on',(case when v.tier in ('owner_listed','site_visit')
        then v.verified_at else pub.owner_confirmed_at end at time zone 'Asia/Seoul')::date)) order by fp.field)
      from public.pf_imported_ad_field_provenance fp
      where fp.imported_listing_id=pub.imported_listing_id and pub.verification_id=v.id),'{}'::jsonb) as imported_field_provenance
  from public.pf_listing_verifications v
  left join public.pf_imported_ad_publications pub on pub.listing_id=v.listing_id
  where public.pf_verification_is_visible(v.id,v.listing_id)
    -- Admins can still open an expired home, so its recheck label must come with it.
    and (public.pf_imported_ad_public_visible(v.listing_id) or (v.tier='ad_unconfirmed'
      and current_setting('role',true)='authenticated' and auth.uid() is not null and coalesce(auth.jwt()->'app_metadata'->>'role'='admin',false)))
    and (pub.listing_id is null or exists(select from public.property_listings p where p.id=v.listing_id and p.admin_deleted_at is null))
    and coalesce(v.legal_display->>'location','') !~ '[0-9][[:space:]]*호($|실|[^가-힣])';
revoke all on public.pf_public_listing_verifications_h1 from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_verifications_h1 to anon,authenticated;
commit;
