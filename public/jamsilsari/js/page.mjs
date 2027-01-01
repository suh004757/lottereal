import {ENABLE_SIGN_IN,MEMBER_LISTINGS_ENABLED,MEMBER_PHOTOS_ENABLED} from './config.mjs';
import {APP_CONFIG} from '../../js/config/appConfig.js';
import {fetchPublicMemberListing,fetchPublicMemberListings} from './publicMemberListings.mjs';
import {$,el,link,shell,setMessage,paintAuthLink,hasSession,guardAccountScreen,guardIntakeAccount} from './shared.mjs';
import {browseRepository} from './platformListings.mjs';
import {showDetail,showIndex} from './browsePage.mjs';
import {openAsk} from './askListing.mjs';
import {showComplex} from './complexPage.mjs';
import {showRequest} from './requestPage.mjs';
import {showSeek} from './seekPage.mjs';
import {showPublicSeeks} from './publicSeeks.mjs';
import {showPastAds} from './pastAds.mjs';
import {showLogin,showMe,accountState} from './accountPage.mjs';
import {callPublicRpc} from './privateLink.mjs';

shell();
const page = document.body.dataset.page;
const getClient = () => import('./client.mjs').then(module => module.getClient);
async function init() {
  if (page === 'terms') return;
  if (page === 'me') guardAccountScreen();
  if (page === 'login') {if (ENABLE_SIGN_IN) await showLogin((await getClient())(true));return;}
  if (page === 'request' || page === 'seek') {
    const account = guardIntakeAccount(async () => (await getClient())(true));
    await (page === 'request' ? showRequest : showSeek)(asyncAnonymous(),account);
    return;
  }
  if (page === 'index') {
    void showPublicSeeks(asyncAnonymous());
    void showPastAds(asyncAnonymous());
  }
  const browse = ['index','listing','complex'].includes(page);
  if (browse || page === 'me') setMessage(page === 'complex' ? '단지 시세를 불러오는 중입니다.' : '매물을 불러오는 중입니다.');
  // Defer the database client until a route actually needs it.
  const repo = Object.fromEntries(['all','fetchVerification','fetchListing'].map(name => [name,async (...args) => {
    const create = await getClient();
    return browseRepository(create())[name](...args);
  }]));
  if ((browse || page === 'me') && MEMBER_LISTINGS_ENABLED) {
    const memberOptions = {photosEnabled:MEMBER_PHOTOS_ENABLED,photoBaseUrl:APP_CONFIG.SUPABASE_URL};
    repo.allMembers = async () => fetchPublicMemberListings((await getClient())(),memberOptions);
    repo.fetchMember = async id => fetchPublicMemberListing((await getClient())(),id,memberOptions);
    repo.reportMember = async (id,kind) => {
      const {error} = await (await getClient())(ENABLE_SIGN_IN && hasSession()).rpc('report_member_listing',{listing_id:id,kind});
      if (error) throw error;
    };
  }
  let memberClient, account, accountUnavailable = false;
  if (ENABLE_SIGN_IN) {
    try {memberClient = (await getClient())(true);account = await accountState(memberClient,repo);paintAuthLink(Boolean(account));}
    catch {accountUnavailable = true;}
  }
  if (page === 'index') await showIndex(repo,account);
  if (page === 'listing') await showDetail(repo,account,() => callPublicRpc('pf_visit_enabled',{}).catch(() => false),
    id => callPublicRpc('pf_listing_sun_read',{p_id:id}).catch(() => null),
    id => callPublicRpc('pf_listing_sun_scene',{p_id:id}),asyncAnonymous());
  if (page === 'listing') openAsk();
  if (page === 'complex') await showComplex(repo,account);
  if (page === 'me') await showMe(repo,account,memberClient);
  setMessage(accountUnavailable ? '계정 정보를 불러오지 못했습니다. 이 기기에서 매물 탐색과 찜을 계속할 수 있습니다.' : '');
}
function asyncAnonymous() {return async () => (await getClient())();}
init().catch(() => {
  if (!$('#message')) return; // The visitor already left this page.
  setMessage(page === 'login' ? '로그인을 시작할 수 없습니다.' : page === 'complex' ? '단지 시세를 불러오지 못했습니다.' : '매물을 불러오지 못했습니다.');
  const retry = el('button','다시 불러오기',{type:'button'});
  retry.addEventListener('click',() => location.reload());
  if (page === 'index') {
    $('#filters').hidden = true;
    $('#message').after(retry, ' ', link('단지 시세 보기','#towns','button'));
  } else $('#message').after(retry, ' ', link('매물 목록으로','index.html','button'));
});
