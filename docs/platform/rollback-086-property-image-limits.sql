-- Returns property-images to no limits. No photo is changed.
begin;
update storage.buckets set file_size_limit=null, allowed_mime_types=null where id='property-images';
commit;
