-- 060: stage sanitized listing facts imported from a supported portal for admin review. Apply after 059.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$ begin
  if to_regprocedure('public.pf_require_admin()') is null
     or to_regclass('public.property_listings') is null then
    raise exception '060 prerequisite missing';
  end if;
  if to_regclass('public.pf_imported_listings') is not null
     or to_regprocedure('public.admin_import_listings(jsonb)') is not null then
    raise exception '060 already or partially applied';
  end if;
end $$;

-- Detect private keys and phone-like scalar values recursively. The function never
-- includes rejected input in an error, so callers cannot turn validation into a log leak.
create function public.pf_import_value_has_private(value jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare k text; v jsonb; scalar text;
begin
  if value is null then return false; end if;
  if jsonb_typeof(value) = 'object' then
    for k, v in select key, val from jsonb_each(value) as e(key,val) loop
      if lower(regexp_replace(k, '[^a-zA-Z가-힣]', '', 'g')) in
           ('name','clientname','customername','contactname','tenantname','ownername',
            'phone','phonenumber','clientphone','customerphone','contactphone','mobile','tel',
            '이름','성명','고객명','연락처','전화','전화번호','휴대폰')
         or public.pf_import_value_has_private(v) then
        return true;
      end if;
    end loop;
  elsif jsonb_typeof(value) = 'array' then
    for v in select x from jsonb_array_elements(value) as a(x) loop
      if public.pf_import_value_has_private(v) then return true; end if;
    end loop;
  elsif jsonb_typeof(value) in ('string','number') then
    scalar := normalize(value #>> '{}', NFKC);
    if scalar ~ '(^|[^0-9])[0-9]([[:space:]().-]*[0-9]){8,12}([^0-9]|$)' then return true; end if;
  end if;
  return false;
end $$;

create function public.pf_import_facts_valid(value jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare k text; v jsonb;
begin
  if jsonb_typeof(value) is distinct from 'object' or value = '{}'::jsonb
     or octet_length(value::text) > 65536 then return false; end if;
  if exists(select from jsonb_object_keys(value) as x(key) where key not in
      ('address','use','transaction_type','price','deposit','rent','area','land_area',
       'approved_on','move_in','floor','total_floors','rooms','baths','parking','households',
       'elevator','direction','direction_basis','fee','options','title','description',
       'source_registered_on')) then return false; end if;
  if jsonb_typeof(value->'address') is distinct from 'string'
     or char_length(btrim(value->>'address')) not between 1 and 300
     or normalize(value->>'address', NFKC) ~ '[0-9]+\s*호' then return false; end if;

  for k, v in select key, val from jsonb_each(value) as e(key,val) loop
    if jsonb_typeof(v) = 'null' then continue; end if;
    if k in ('price','deposit','rent') then
      if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric < 0
         or (v #>> '{}')::numeric > 100000000 then return false; end if;
    elsif k in ('area','land_area') then
      if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric < 0
         or (v #>> '{}')::numeric > 1000000000 then return false; end if;
    elsif k in ('baths','households') then
      if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric < 0
         or (v #>> '{}')::numeric > 1000000 then return false; end if;
    elsif k in ('floor','parking','total_floors','rooms') then
      if jsonb_typeof(v) = 'number' then
        if abs((v #>> '{}')::numeric) > 1000000 then return false; end if;
      elsif jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') not between 1 and 100 then return false;
      end if;
    elsif k = 'elevator' then
      if jsonb_typeof(v) <> 'boolean' then return false; end if;
    elsif k = 'fee' then
      if jsonb_typeof(v) = 'number' then
        if (v #>> '{}')::numeric < 0 or (v #>> '{}')::numeric > 100000000 then return false; end if;
      elsif jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') not between 1 and 200 then return false;
      end if;
    elsif k = 'options' then
      if jsonb_typeof(v) = 'string' then
        if char_length(v #>> '{}') not between 1 and 1000 then return false; end if;
      elsif jsonb_typeof(v) = 'array' then
        if jsonb_array_length(v) > 100 or exists(select from jsonb_array_elements(v) as o(x)
          where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') not between 1 and 200) then return false; end if;
      else return false;
      end if;
    else
      if jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') < 1
         or char_length(v #>> '{}') > (case when k='description' then 5000 when k='title' then 300 else 500 end) then return false; end if;
    end if;
  end loop;
  return not public.pf_import_value_has_private(value);
exception when others then
  return false;
end $$;

create function public.pf_import_checks_valid(value jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare item jsonb;
begin
  if jsonb_typeof(value) is distinct from 'array' or jsonb_array_length(value) > 50
     or octet_length(value::text) > 32768 then return false; end if;
  for item in select x from jsonb_array_elements(value) as a(x) loop
    if jsonb_typeof(item) <> 'object'
       or exists(select from jsonb_object_keys(item) as x(key) where key not in ('field','reason'))
       or not (item ?& array['field','reason'])
       or jsonb_typeof(item->'field') <> 'string' or jsonb_typeof(item->'reason') <> 'string'
       or item->>'field' not in ('address','use','transaction_type','price','deposit','rent','area','land_area',
          'approved_on','move_in','floor','total_floors','rooms','baths','parking','households','elevator',
          'direction','direction_basis','fee','options','title','description','source_registered_on')
       or char_length(item->>'reason') not between 1 and 500 then return false; end if;
  end loop;
  return not public.pf_import_value_has_private(value);
exception when others then
  return false;
end $$;

create table public.pf_imported_listings (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source = '직방'),
  source_ref text not null check (source_ref ~ '^[0-9]{1,64}$'),
  facts jsonb not null check (public.pf_import_facts_valid(facts)),
  unit_note text check (unit_note is null or (char_length(unit_note) between 1 and 500
    and not public.pf_import_value_has_private(to_jsonb(unit_note)))),
  checks jsonb not null default '[]'::jsonb check (public.pf_import_checks_valid(checks)),
  status text not null default 'waiting' check (status in ('waiting','posted','skipped')),
  listing_id uuid references public.property_listings(id),
  imported_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  handled_by uuid,
  unique (source,source_ref),
  check ((status = 'posted' and listing_id is not null) or (status <> 'posted' and listing_id is null))
);
create index pf_imported_listings_status_recent_idx
  on public.pf_imported_listings(status,imported_at desc,id desc);
alter table public.pf_imported_listings enable row level security;
alter table public.pf_imported_listings force row level security;
revoke all on table public.pf_imported_listings from public,anon,authenticated,service_role;

create function public.admin_import_listings(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare actor uuid := public.pf_require_admin(); row_value jsonb; existing public.pf_imported_listings;
  inserted_count integer := 0; updated_count integer := 0; skipped_count integer := 0;
  row_source text; row_ref text; row_facts jsonb; row_note text; row_checks jsonb; stamp timestamptz;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 100
     or octet_length(p_rows::text) > 1048576 then
    raise exception 'IMPORT_INVALID' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(60060,1);
  for row_value in select x from jsonb_array_elements(p_rows) as a(x) loop
    if jsonb_typeof(row_value) <> 'object'
       or exists(select from jsonb_object_keys(row_value) as x(key)
         where key not in ('source','source_ref','facts','unit_note','checks'))
       or not (row_value ?& array['source','source_ref','facts'])
       or jsonb_typeof(row_value->'source') <> 'string' or row_value->>'source' <> '직방'
       or jsonb_typeof(row_value->'source_ref') <> 'string' or row_value->>'source_ref' !~ '^[0-9]{1,64}$'
       or row_value->>'source_ref' ~ '^(0(1[016789]|2|[3-6][1-5]|70)|8210)[0-9]{7,8}$'
       or not public.pf_import_facts_valid(row_value->'facts')
       or (row_value ? 'unit_note' and jsonb_typeof(row_value->'unit_note') <> 'null'
         and (jsonb_typeof(row_value->'unit_note') <> 'string'
           or char_length(row_value->>'unit_note') not between 1 and 500
           or public.pf_import_value_has_private(row_value->'unit_note')))
       or (row_value ? 'checks' and not public.pf_import_checks_valid(row_value->'checks')) then
      raise exception 'IMPORT_INVALID' using errcode='22023';
    end if;
    row_source := row_value->>'source'; row_ref := row_value->>'source_ref'; row_facts := row_value->'facts';
    row_note := case when jsonb_typeof(row_value->'unit_note')='string' then row_value->>'unit_note' end;
    row_checks := coalesce(row_value->'checks','[]'::jsonb); stamp := clock_timestamp();
    select p.* into existing from public.pf_imported_listings p
      where p.source=row_source and p.source_ref=row_ref for update;
    if not found then
      insert into public.pf_imported_listings(source,source_ref,facts,unit_note,checks,imported_at,updated_at,handled_by)
        values(row_source,row_ref,row_facts,row_note,row_checks,stamp,stamp,actor);
      inserted_count := inserted_count + 1;
    elsif existing.status = 'waiting' then
      update public.pf_imported_listings p set facts=row_facts,unit_note=row_note,checks=row_checks,
        updated_at=stamp,handled_by=actor where p.id=existing.id;
      updated_count := updated_count + 1;
    else
      skipped_count := skipped_count + 1;
    end if;
  end loop;
  return jsonb_build_object('inserted',inserted_count,'updated',updated_count,'skipped',skipped_count);
end $$;

create function public.admin_list_imported_listings(p_status text default null,p_limit int default 50,p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog as $$
declare result_rows jsonb; result_total bigint;
begin
  perform public.pf_require_admin();
  if (p_status is not null and p_status not in ('waiting','posted','skipped'))
     or p_limit is null or p_limit not between 0 and 100 or p_offset is null or p_offset < 0 then
    raise exception 'IMPORT_INVALID' using errcode='22023';
  end if;
  select count(*) into result_total from public.pf_imported_listings p
    where p_status is null or p.status=p_status;
  select coalesce(jsonb_agg(to_jsonb(q) order by q.imported_at desc,q.id desc),'[]'::jsonb) into result_rows
    from (select p.id,p.source,p.source_ref,p.facts,p.unit_note,p.checks,p.status,p.listing_id,
                 p.imported_at,p.updated_at,p.handled_by
          from public.pf_imported_listings p where p_status is null or p.status=p_status
          order by p.imported_at desc,p.id desc limit p_limit offset p_offset) q;
  return jsonb_build_object('rows',result_rows,'total',result_total);
end $$;

create function public.admin_set_imported_listing(p_id uuid,p_status text,p_listing_id uuid default null) returns void
language plpgsql security definer set search_path = pg_catalog as $$
declare actor uuid := public.pf_require_admin(); changed integer;
begin
  if p_id is null or p_status is null or p_status not in ('waiting','posted','skipped')
     or (p_status='posted') <> (p_listing_id is not null) then
    raise exception 'IMPORT_INVALID' using errcode='22023';
  end if;
  update public.pf_imported_listings p set status=p_status,listing_id=p_listing_id,
    updated_at=clock_timestamp(),handled_by=actor where p.id=p_id;
  get diagnostics changed = row_count;
  if changed=0 then raise exception 'IMPORT_NOT_FOUND' using errcode='P0002'; end if;
end $$;

revoke all on function public.pf_import_value_has_private(jsonb),public.pf_import_facts_valid(jsonb),
  public.pf_import_checks_valid(jsonb),public.admin_import_listings(jsonb),
  public.admin_list_imported_listings(text,int,int),public.admin_set_imported_listing(uuid,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_import_listings(jsonb),public.admin_list_imported_listings(text,int,int),
  public.admin_set_imported_listing(uuid,text,uuid) to authenticated;
commit;
