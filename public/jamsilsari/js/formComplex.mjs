const safeSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function formComplex(params, fetchImpl = fetch) {
  const [slug, ...rest] = params.getAll('complex');
  if (!slug || rest.length || !safeSlug.test(slug)) return null;
  try {
    const response = await fetchImpl(new URL('../data/form-complexes.json', import.meta.url));
    if (!response.ok) return null;
    const catalog = await response.json();
    return catalog.find(item => item.slug === slug && item.name && item.dong) ?? null;
  } catch {return null;}
}
