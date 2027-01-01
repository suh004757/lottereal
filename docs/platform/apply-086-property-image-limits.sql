-- 086: property-images accepts only the photo types the editor sends, up to 8MB each. Existing photos are not touched.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$
begin
  if exists (select 1 from storage.objects where bucket_id='property-images'
      and (metadata->>'mimetype' not in ('image/jpeg','image/png','image/webp') or (metadata->>'size')::bigint > 8388608)) then
    raise exception 'existing photos fall outside the limits';
  end if;
  update storage.buckets set file_size_limit=8388608, allowed_mime_types=array['image/jpeg','image/png','image/webp']
    where id='property-images' and file_size_limit is null and allowed_mime_types is null;
  if not found then raise exception 'property-images limits changed since review'; end if;
end $$;
commit;
