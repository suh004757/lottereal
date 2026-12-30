-- Read-only assertions; no real listing data.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$
declare base jsonb := '{"location":"가상동 1","use":"다세대주택","area":42,"floor":2,"total_floors":4,"move_in":"2030-02-28","rooms":2,"baths":1,"approved_on":"2005-01-02","parking":1,"direction":"남향","direction_basis":"거실"}';
  short jsonb; other jsonb; tx text;
begin
  short:=base||'{"weekly_rent":47.0001,"weekly_fee":8,"deposit":21,"cleaning_fee":12,"minimum_weeks":2,"parking_basis":null,"weekly_fee_items":{"인터넷·TV":3,"공용부 청소":5}}';
  assert public.pf_h1_fields_display_valid(short,'단기임대');
  assert public.pf_h1_display_valid(short,'단기임대');
  assert not public.pf_h1_display_valid(short-'parking_basis','단기임대');
  assert not public.pf_h1_display_valid(short||'{"rent":47}','단기임대');
  assert not public.pf_h1_display_valid(short||'{"weekly_rent":47.00001}','단기임대');
  assert not public.pf_h1_display_valid(short||'{"weekly_fee_items":{"인터넷·TV":6}}','단기임대');
  assert not public.pf_h1_display_valid(short||'{"location":"가상동 1 201호"}','단기임대');
  assert not public.pf_h1_display_valid(short||'{"move_in":"2030-02-29"}','단기임대');
  assert not public.pf_h1_display_valid(short||'{"minimum_weeks":0}','단기임대');
  foreach tx in array array['매매','전세','월세'] loop
    other:=base||'{"fee":0,"fee_basis":"관리비 없음"}'||case tx when '매매' then '{"price":41000}'::jsonb when '전세' then '{"deposit":12000}'::jsonb else '{"deposit":1000,"rent":51}'::jsonb end;
    assert public.pf_h1_display_valid(other,tx);
    assert public.pf_h1_fields_display_valid(other||'{"parking_basis":"세대당"}',tx);
    assert not public.pf_h1_display_valid(other||'{"weekly_rent":47}',tx);
    assert not public.pf_h1_display_valid(short,tx);
  end loop;
  assert has_table_privilege('anon','public.pf_public_listing_verifications_h1','select');
  assert has_table_privilege('authenticated','public.pf_public_listing_verifications_h1','select');
  assert not has_table_privilege('anon','public.pf_public_listing_verifications_h1','insert');
  assert not has_function_privilege('anon','public.pf_h1_display_valid(jsonb,text)','execute');
  assert not has_function_privilege('anon','public.pf_visit_offer(uuid)','execute');
  assert not has_function_privilege('service_role','public.pf_h1_short_stay_display_valid(jsonb)','execute');
end $$;
rollback;
