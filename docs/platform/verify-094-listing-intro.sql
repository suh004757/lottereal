begin read only;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated'] loop
    assert has_column_privilege(r,'public.property_listings','intro','select'), r;
    assert not has_column_privilege(r,'public.property_listings','intro','update'), r;
    assert not has_column_privilege(r,'public.property_listings','contact_phone','select'), r;
  end loop;
end $$;
rollback;
