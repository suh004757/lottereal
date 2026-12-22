-- Read-only verification: bucket public is false and only exact uploads are allowed.
do $$
declare
  bucket record;
  verbs text[];
begin
  select public, file_size_limit, allowed_mime_types into bucket
    from storage.buckets where id = 'jamsilsari-member-photos';
  if not found then raise exception 'member photo bucket missing'; end if;
  if bucket.public is distinct from false then raise exception 'bucket public is not false'; end if;
  if bucket.file_size_limit is distinct from 8388608 then raise exception 'unexpected member photo size limit'; end if;
  if bucket.allowed_mime_types is distinct from array['image/jpeg']::text[] then raise exception 'unexpected member photo mime types'; end if;

  if to_regprocedure('public.member_photo_upload_allowed(text)') is null then
    raise exception 'member_photo_upload_allowed missing';
  end if;
  if has_function_privilege('anon', 'public.member_photo_upload_allowed(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.member_photo_upload_allowed(text)', 'execute') then
    raise exception 'unexpected member photo function ACL';
  end if;

  select coalesce(array_agg(cmd order by cmd), '{}') into verbs
    from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'js_member_photos_insert';
  if verbs is distinct from array['INSERT']::text[] then
    raise exception 'js_member_photos_insert policy missing or wrong';
  end if;
  if exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname like 'js_member_photos_%' and cmd in ('SELECT', 'UPDATE', 'DELETE')
  ) then
    raise exception 'member photo policy unexpectedly allows for select, for update, or for delete';
  end if;
end $$;

select 'office-member-photos verify: ok' as result;
