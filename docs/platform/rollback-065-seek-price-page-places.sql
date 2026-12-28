begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- Keep names already used by saved requests so later edits still pass validation.
delete from public.pf_seek_places p
 where p.name in (
  'e편한세상송파파크센트럴', '가락금호', '가락쌍용1차',
  '거여1단지', '거여4단지', '거여5단지', '거여동', '동아한가람1차',
  '래미안파크팰리스', '문정래미안', '문정시영', '송파더센트레',
  '송파시그니처롯데캐슬', '송파해링턴타워', '씨티극동1차', '오금동',
  '오금상아2차', '올림픽선수기자촌1단지', '올림픽선수기자촌2단지',
  '올림픽훼밀리타운', '위례24단지 꿈에그린', '장지동', '테라펠리체송파',
  '파크하비오', '풍납동', '한강극동', '헬리오시티', '현대리버빌1지구'
 ) and not exists (select from public.pf_seek_requests r where p.name = any(r.places));
commit;
