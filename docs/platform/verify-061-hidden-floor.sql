-- 061 checks. Read only.
do $$
declare m jsonb := '{"client_role":"소유자","requested_on":"2026-01-02","scope":"잠실살이에만"}';
begin
  assert public.pf_valid_mandate(m), 'unchanged records pass';
  assert public.pf_valid_mandate(m || '{"floor_actual":3}'), 'a hidden floor passes';
  assert public.pf_valid_mandate(m || '{"floor_actual":-1}'), 'a basement passes';
  assert not public.pf_valid_mandate(m || '{"floor_actual":0}'), 'zero is refused';
  assert not public.pf_valid_mandate(m || '{"floor_actual":"3"}'), 'text is refused';
  assert not public.pf_valid_mandate(m || '{"floor_actual":2.5}'), 'a fraction is refused';
  assert not public.pf_valid_mandate(m || '{"other":1}'), 'unknown keys are refused';
end $$;
