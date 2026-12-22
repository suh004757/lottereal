-- Synthetic Supabase only; not an automatic migration or production rollout.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('jamsilsari-member-photos','jamsilsari-member-photos',false,8388608,array['image/jpeg']);

create function public.member_photo_upload_allowed(object_name text) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare membership public.pf_office_members;
begin
  if auth.uid() is null or object_name is null then return false; end if;
  membership := public.pf_my_membership(true);
  if object_name !~ ('^member/' || membership.office_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$') then return false; end if;
  perform public.pf_require_posting_office(membership.office_id);
  return true;
exception when insufficient_privilege then return false;
end;
$$;
revoke all on function public.member_photo_upload_allowed(text) from public, anon, authenticated, service_role;
grant execute on function public.member_photo_upload_allowed(text) to authenticated;

-- Upload only; no anonymous read, client download, overwrite or deletion grant.
create policy js_member_photos_insert on storage.objects for insert to authenticated
with check (bucket_id = 'jamsilsari-member-photos' and public.member_photo_upload_allowed(name));
