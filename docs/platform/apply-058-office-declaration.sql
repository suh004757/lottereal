-- 058: staff check a person's name and role before inviting; the person confirms them once when joining.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

alter table public.pf_office_members add column if not exists declaration_version text, add column if not exists declared_at timestamptz;

-- The earlier function keeps the invite rules; only this wrapper stays callable.
create function public.claim_office_invite(token text, declaration text) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare office uuid;
begin
  -- Keep in step with DECLARATION_VERSION in officeInvite.mjs; the wording lives there.
  if declaration is distinct from '2026-12-28' then raise exception 'declaration_required' using errcode = '22023'; end if;
  office := public.claim_office_invite(token);
  update public.pf_office_members m set declaration_version = declaration, declared_at = clock_timestamp()
    where m.user_id = auth.uid() and m.removed_at is null;
  return office;
end;
$$;

-- Only how and when it was checked is kept, never a copy of a certificate.
alter table public.pf_office_invites add column if not exists role_checked_by_source text, add column if not exists role_checked_at timestamptz;
create function public.admin_issue_office_invite(office_id uuid, role text, display_name text, checked_source text) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare issued text;
begin
  perform public.pf_require_admin();
  if checked_source is null or checked_source not in ('land_seoul','registrar','certificate') then
    raise exception 'role check required' using errcode = '22023';
  end if;
  issued := public.admin_issue_office_invite($1, $2, $3);
  update public.pf_office_invites i set role_checked_by_source = $4, role_checked_at = clock_timestamp()
    where i.token_hash = encode(sha256(convert_to(issued, 'UTF8')), 'hex');
  return issued;
end;
$$;

revoke all on function public.claim_office_invite(text), public.claim_office_invite(text, text),
  public.admin_issue_office_invite(uuid, text, text), public.admin_issue_office_invite(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_office_invite(text, text), public.admin_issue_office_invite(uuid, text, text, text) to authenticated;
commit;
