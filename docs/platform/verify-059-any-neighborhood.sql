-- 059 checks. Read only.
do $$
declare d jsonb := '{"location":"서울 송파구 삼전동 59-2","area":37,"use":"다가구주택","total_floors":4,"floor":2,"move_in":"즉시","rooms":2,"baths":1,"approved_on":"2010-01-01","parking":6,"parking_basis":"건축물대장상 총","direction":"동향","direction_basis":"거실","fee":5,"fee_basis":"정액 관리비","deposit":2000,"rent":110}'; f text; ok boolean;
begin
  foreach f in array array['pf_h1_fields_display_valid','pf_member_display_valid'] loop
    execute format('select public.%I($1,$2)',f) into ok using d,'월세';
    assert ok, f || ' accepts another neighbourhood';
    execute format('select public.%I($1,$2)',f) into ok using jsonb_set(d,'{location}','"서울 송파구 잠실동 40"'),'월세';
    assert ok, f || ' still accepts the first ones';
    execute format('select public.%I($1,$2)',f) into ok using jsonb_set(d,'{location}','"서울 송파구 삼전동"'),'월세';
    assert not coalesce(ok,false), f || ' needs a lot number';
    execute format('select public.%I($1,$2)',f) into ok using jsonb_set(d,'{location}','"서울 송파구 삼전동 59-2 202호"'),'월세';
    assert not coalesce(ok,false), f || ' refuses a unit number';
  end loop;
end $$;
