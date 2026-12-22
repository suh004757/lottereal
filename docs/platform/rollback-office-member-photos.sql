begin;

do $$
begin
  if exists (
    select 1 from storage.objects where bucket_id = 'jamsilsari-member-photos'
  ) then
    raise exception 'rollback-office-member-photos stopped: private bucket still contains objects';
  end if;
end $$;

drop policy js_member_photos_insert on storage.objects;
drop function public.member_photo_upload_allowed(text);
-- Supabase's storage guard permits direct deletion only when explicitly scoped.
-- The object-empty assertion above prevents orphaning bytes.
set local storage.allow_delete_query = 'true';
delete from storage.buckets where id = 'jamsilsari-member-photos';

do $$
begin
  if exists (select 1 from storage.buckets where id = 'jamsilsari-member-photos') then
    raise exception 'rollback-office-member-photos failed to remove bucket';
  end if;
end $$;

commit;
