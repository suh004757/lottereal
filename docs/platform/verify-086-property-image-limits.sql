-- Read only. One row, every column true.
select b.public as still_public,
  b.file_size_limit=8388608 as size_limited,
  b.allowed_mime_types=array['image/jpeg','image/png','image/webp'] as types_limited,
  not exists (select 1 from storage.objects o where o.bucket_id=b.id and (o.metadata->>'size')::bigint > b.file_size_limit) as photos_within_limit
from storage.buckets b where b.id='property-images';
