-- Synthetic data; this script is only run in a disposable cluster.
set role anon;
do $$ declare v text; begin
  foreach v in array array['123123123123','00000-2000-00000','가0000-0000','0000-00'] loop
    assert public.pf_submit_office_join('합성',v,'합성','대표','010'||lpad(right(abs(hashtext(v)::bigint)::text,8),8,'0'),null,'office-join-078-v2');
  end loop;
  foreach v in array array['1234','abcd-1234','가나다라마','0000--0000','-00000','00000-','00000 0000',repeat('0',31),'<b>0000</b>',null] loop
    begin perform public.pf_submit_office_join('합성',v,'합성','대표','01099999999',null,'office-join-078-v2');
      raise exception 'bad number accepted: %',v using errcode='XX000';
    exception when invalid_parameter_value then null; end;
  end loop;
end $$;
reset role;
do $$ begin assert (select count(*) from public.pf_office_join_requests)=4; end $$;
\echo ok - any certificate format accepted, junk rejected
create temp table snapshot as select * from public.pf_office_join_requests;
\ir ../docs/platform/rollback-082-office-join-number.sql
set role anon;
do $$ begin
  begin perform public.pf_submit_office_join('합성','123123123123','합성','대표','01088888888',null,'office-join-078-v2');
    raise exception 'rollback ineffective' using errcode='XX000'; exception when invalid_parameter_value then null; end;
end $$;
reset role;
\ir ../docs/platform/apply-082-office-join-number.sql
\ir ../docs/platform/verify-082-office-join-number.sql
do $$ begin assert not exists(select * from snapshot except select * from public.pf_office_join_requests); end $$;
\echo ok - rollback and reapply preserve requests
