begin;

-- Private upload bucket for office-member photos. Public delivery is handled by
-- the member-photo Edge Function, which rechecks the public listing per request.
do $$
begin
  if to_regclass('public.pf_office_members') is null
     or to_regclass('public.pf_member_listings') is null
     or to_regclass('public.pf_public_member_listings') is null then
    raise exception 'office member photo prerequisite missing: apply P2-M1 first';
  end if;
  if to_regprocedure('public.pf_my_membership(boolean)') is null
     or to_regprocedure('public.pf_require_posting_office(uuid)') is null then
    raise exception 'office member photo prerequisite functions missing';
  end if;
  if exists (select 1 from storage.buckets where id = 'jamsilsari-member-photos')
     or to_regprocedure('public.member_photo_upload_allowed(text)') is not null
     or exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'js_member_photos_insert') then
    raise exception 'office member photo storage already or partially installed';
  end if;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('jamsilsari-member-photos', 'jamsilsari-member-photos', false, 8388608, array['image/jpeg']);

create function public.member_photo_upload_allowed(object_name text) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare
  membership public.pf_office_members;
begin
  if auth.uid() is null or object_name is null then return false; end if;
  membership := public.pf_my_membership(true);
  if object_name !~ ('^member/' || membership.office_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$') then
    return false;
  end if;
  perform public.pf_require_posting_office(membership.office_id);
  return true;
exception
  when insufficient_privilege or invalid_parameter_value then return false;
end;
$$;
revoke all on function public.member_photo_upload_allowed(text) from public, anon, authenticated, service_role;
grant execute on function public.member_photo_upload_allowed(text) to authenticated;

-- Intentionally INSERT-only. The browser cannot list, read, overwrite, or delete
-- bucket objects. Public bytes are proxied after a fresh listing-status check.
create policy js_member_photos_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'jamsilsari-member-photos'
  and public.member_photo_upload_allowed(name)
);

commit;
