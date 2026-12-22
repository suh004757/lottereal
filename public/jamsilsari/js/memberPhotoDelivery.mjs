const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ID = new RegExp(`^${UUID}$`);
const PATH = new RegExp(`^member/(${UUID})/(${UUID})\\.jpg$`);

export function memberPhotoUrls(row, supabaseUrl, enabled = false) {
  if (enabled !== true || !row || !ID.test(row.id) || !Array.isArray(row.photo_paths) || row.photo_paths.length > 8 || typeof supabaseUrl !== 'string') return [];
  let base;
  try {
    base = new URL(supabaseUrl);
  } catch {
    return [];
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) return [];
  const seen = new Set(), ids = [];
  for (const path of row.photo_paths) {
    const match = typeof path === 'string' ? PATH.exec(path) : null;
    if (!match || seen.has(path)) return [];
    seen.add(path);
    ids.push(match[2]);
  }
  const root = base.href.replace(/\/$/, '');
  return ids.map(photoId => `${root}/functions/v1/member-photo/${row.id}/${photoId}`);
}
