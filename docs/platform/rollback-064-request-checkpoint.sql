begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
update public.pf_request_status_config set checkpoint_enabled=false where singleton;
commit;
