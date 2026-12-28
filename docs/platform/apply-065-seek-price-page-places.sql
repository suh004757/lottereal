begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- Add public apartment and neighborhood names used by the price-page forms.
create table if not exists public.pf_seek_places_added_065 (
  name text primary key references public.pf_seek_places(name) on delete cascade
);
alter table public.pf_seek_places_added_065 enable row level security;
revoke all on public.pf_seek_places_added_065 from public, anon, authenticated, service_role;

with added as (
insert into public.pf_seek_places(name) values
  ('e편한세상송파파크센트럴'), ('가락금호'), ('가락쌍용1차'),
  ('거여1단지'), ('거여4단지'), ('거여5단지'), ('거여동'), ('동아한가람1차'),
  ('래미안파크팰리스'), ('문정래미안'), ('문정시영'), ('송파더센트레'),
  ('송파시그니처롯데캐슬'), ('송파해링턴타워'), ('씨티극동1차'), ('오금동'),
  ('오금상아2차'), ('올림픽선수기자촌1단지'), ('올림픽선수기자촌2단지'),
  ('올림픽훼밀리타운'), ('위례24단지 꿈에그린'), ('장지동'), ('테라펠리체송파'),
  ('파크하비오'), ('풍납동'), ('한강극동'), ('헬리오시티'), ('현대리버빌1지구')
on conflict (name) do nothing returning name
)
insert into public.pf_seek_places_added_065(name) select name from added;
commit;
