const PATH = '/jamsilsari/office-invite.html';
const TOKEN = /^[0-9a-f]{48}$/;

export function parseOfficeInvite(fragment) {
  if (typeof fragment !== 'string' || fragment.length !== 49 || fragment[0] !== '#') return null;
  const token = fragment.slice(1);
  return TOKEN.test(token) ? token : null;
}

export function readAndClearInvite(location, history) {
  const fragment = location.hash;
  if (fragment || location.search) history.replaceState(null, '', PATH);
  return parseOfficeInvite(fragment);
}

export async function claimOfficeInvite(rpc, token, signedIn) {
  if (!signedIn) return 'login';
  if (typeof token !== 'string' || token.length !== 48 || !TOKEN.test(token)) return 'invalid';
  try {
    const {data,error} = await rpc('claim_office_invite', {token});
    if (error?.code === '22023') return 'invalid';
    if (['PGRST202','42883','42501'].includes(error?.code)) return 'unavailable';
    if (error || typeof data !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data)) return 'unknown';
    return 'accepted';
  } catch {
    // A lost response can have committed. Do not retry the mutation.
    return 'unknown';
  }
}
