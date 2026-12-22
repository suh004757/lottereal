const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PATH = /^member\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jpg$/;

export function resolveMemberPhotoPath(listingId, photoId, rows) {
  if (!UUID.test(listingId) || !UUID.test(photoId) || !Array.isArray(rows) || rows.length !== 1 || rows[0]?.id !== listingId || !Array.isArray(rows[0].photo_paths)) return null;
  const paths = rows[0].photo_paths;
  if (paths.length > 8 || new Set(paths).size !== paths.length) return null;
  const matches = paths.filter(path => typeof path === 'string' && PATH.exec(path)?.[2] === photoId);
  return matches.length === 1 ? matches[0] : null;
}
