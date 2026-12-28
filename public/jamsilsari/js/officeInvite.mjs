const PATH = '/jamsilsari/office-invite.html';
// Change the version, here and in the database function, whenever the wording changes.
export const DECLARATION_VERSION = '2026-12-28';
export const DECLARATION = '이 사무소에 실제로 소속되어 있고, 등록한 이름과 자격, 직위는 사실입니다. 이 계정을 다른 사람과 함께 쓰거나 빌려주지 않고, 소속이나 자격이 바뀌면 바로 알리겠습니다.';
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

export async function claimOfficeInvite(rpc, token, signedIn, declared) {
  if (!signedIn) return 'login';
  if (declared !== true) return 'undeclared';
  if (typeof token !== 'string' || token.length !== 48 || !TOKEN.test(token)) return 'invalid';
  try {
    const {data,error} = await rpc('claim_office_invite', {token,declaration:DECLARATION_VERSION});
    if (error?.code === '22023') return 'invalid';
    if (['PGRST202','42883','42501'].includes(error?.code)) return 'unavailable';
    if (error || typeof data !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data)) return 'unknown';
    return 'accepted';
  } catch {
    // A lost response can have committed. Do not retry the mutation.
    return 'unknown';
  }
}
