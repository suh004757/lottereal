-- 세는 일만 멈춥니다. 지금까지의 개수는 남깁니다. 화면은 이 함수가 없어도 신청을 받습니다.
begin;
drop function if exists public.pf_count_seek_source(text,text);
notify pgrst,'reload schema';
commit;
