begin read only;
do $$ begin
  assert (select relrowsecurity from pg_class where oid = 'public.pf_seek_places_added_065'::regclass);
  assert not has_table_privilege('anon','public.pf_seek_places_added_065','select');
  assert not has_table_privilege('authenticated','public.pf_seek_places_added_065','select');
  assert public.pf_seek_choices(array['잠실엘스','잠실동']);
  assert public.pf_seek_choices(array['거여1단지','거여동']);
  assert public.pf_seek_choices(array['현대리버빌1지구','풍납동']);
  assert not public.pf_seek_choices(array['목록에 없는 단지','잠실동']);
end $$;
rollback;
