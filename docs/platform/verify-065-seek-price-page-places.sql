begin read only;
do $$ begin
  assert public.pf_seek_choices(array['잠실엘스','잠실동']);
  assert public.pf_seek_choices(array['거여1단지','거여동']);
  assert public.pf_seek_choices(array['현대리버빌1지구','풍납동']);
  assert not public.pf_seek_choices(array['목록에 없는 단지','잠실동']);
end $$;
rollback;
