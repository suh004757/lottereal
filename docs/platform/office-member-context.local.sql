-- T3 additive RPC candidate for the synthetic environment only; not a migration runner input.
-- Returns only the signed-in caller's current office and role. No target argument.
-- Use a transaction; production review and application are owner-gated.
create function public.member_my_office_context() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(false);
begin
  return pg_catalog.jsonb_build_object('office_id', m.office_id, 'role', m.role);
end;
$$;
revoke all on function public.member_my_office_context() from public, anon, authenticated, service_role;
grant execute on function public.member_my_office_context() to authenticated;
-- Rollback, in the same reviewed patch order: drop function public.member_my_office_context();
