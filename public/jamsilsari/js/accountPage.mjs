import {$,el,link,readIds,saveIds,setMessage,requireResult,rememberOffice,paintViewSwitch,isStaff,adminLink,changeAccount,signOutHere} from './shared.mjs';
import {OFFICE_JOIN_INTRO} from './officeJoinPage.mjs';
import {CONSENT_VERSION,ENABLE_CONTRACTS,ENABLE_EMAIL_SIGN_IN,ENABLE_KAKAO_SIGN_IN,ENABLE_SIGN_IN} from './config.mjs';
import {inviteContinuation} from './tenancyContract.mjs';
import {safeReturn,syncFavorites,startGoogle,startKakao,sendMagicLink,rememberConsent,takeConsent,oauthIssue} from './platformAuth.mjs';
import {isListingId,listingPrice,monthlyCosts,costManwon,costNote,transactionType} from './platformListings.mjs';
import {browseCard,browseRows} from './browsePage.mjs';
import {listingFacts} from './complexData.mjs';
import {showMyRequests} from './memberRequests.mjs';
import {clearBuildingTransfers} from '../../js/buildingTransfer.mjs';
import {listingNumberLabel} from '../../js/utils/listingNumber.mjs';

async function currentMember(client) {
  const session = (await requireResult(client.auth.getSession()))?.session;
  if (!session?.user?.id) return null;
  const id = session.user.id;
  const member = await requireResult(client.from('pf_members').select('user_id,deletion_requested_at').eq('user_id',id).maybeSingle());
  return {id,member};
}
export async function accountState(client,repo) {
  if (!ENABLE_SIGN_IN) return null;
  const state = await currentMember(client);
  if (!state?.member) return null;
  const {id,member} = state;
  const table = () => client.from('pf_favorites');
  const read = async () => (await requireResult(table().select('listing_id').eq('user_id',id))).map(row => row.listing_id).filter(isListingId);
  const add = async listingId => {
    const {error} = await table().upsert({user_id:id,listing_id:listingId},{onConflict:'user_id,listing_id',ignoreDuplicates:true});
    return !error;
  };
  const original = readIds('favorites');
  let result;
  if (member.deletion_requested_at || !original.length) result = {saved:await read(),pending:original};
  else {
    // Avoid repeatedly trying stale, withdrawn, or closed favorites.
    const visible = new Set((await repo.all()).verifications.map(row => row.listing_id));
    result = await syncFavorites(original,read,listingId => visible.has(listingId) && add(listingId));
    // Preserve favorites changed in another tab while the writes were pending.
    const synced = new Set(original.filter(value => !result.pending.includes(value)));
    saveIds('favorites',readIds('favorites').filter(value => !synced.has(value)));
  }
  const ids = new Set(result.saved);
  return {member,ids,pending:result.pending.length,async toggle(listingId) {
    if (ids.has(listingId)) {await requireResult(table().delete().eq('user_id',id).eq('listing_id',listingId));ids.delete(listingId);}
    else if (!member.deletion_requested_at && await add(listingId)) ids.add(listingId);
    else throw new Error('Favorite unavailable');
  }};
}
function inputLabel(label,attrs) {const wrap = el('label',label), input = el('input',null,attrs);wrap.append(input);return [wrap,input];}
function actionForm(form,button,action,alternatives = []) {
  let pending = false;
  const label = button.textContent, controls = [button,...alternatives];
  form.method = 'post';
  for (const control of controls) control.disabled = true;
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (pending) return;
    const submitter = event.submitter || button;
    const original = submitter === button ? label : submitter.textContent;
    pending = true;submitter.textContent = '처리 중…';
    for (const control of controls) control.setAttribute('aria-disabled','true');
    try {await action(submitter);}
    catch {setMessage('처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');}
    finally {
      pending = false;submitter.textContent = original;
      for (const control of controls) control.removeAttribute('aria-disabled');
    }
  });
  for (const control of controls) control.disabled = false;
}
function consentForm(action) {
  const form = el('form',null,{class:'form-stack'});
  const check = (text,page) => {
    const [label,box] = inputLabel(`${text} (필수)`,{type:'checkbox',required:''});
    label.className = 'check';label.prepend(box);
    const row = el('div',null,{class:'consent-row'});
    row.append(label);
    if (page) {const more = link('내용 보기',page);more.target = '_blank';more.rel = 'noopener';row.append(more);}
    form.append(row);return box;
  };
  const boxes = [check('만 14세 이상입니다.'),check('이용약관에 동의합니다.','terms.html'),check('개인정보 수집·이용에 동의합니다.','../privacy.html#jamsilsari')];
  const accountItems = ENABLE_KAKAO_SIGN_IN ? '선택한 로그인 수단(카카오 또는 구글)의 회원 식별값과 이메일' : '구글 계정 식별값과 이메일';
  form.append(el('p',`롯데공인중개사사무소는 회원 확인과 찜 동기화를 위해 ${accountItems}, 찜한 매물 목록을 수집·이용합니다. 계정 정보는 탈퇴할 때까지, 찜 정보는 찜을 해제하거나 탈퇴할 때까지 보관합니다. 동의를 거부할 수 있으며, 거부하면 회원가입과 기기 간 찜 동기화는 이용할 수 없습니다.`,{class:'fine'}),
    el('p','만 14세 미만은 아직 가입할 수 없습니다. 로그인하지 않아도 매물을 보고 이 기기에 찜할 수 있습니다.',{class:'fine'}),
    el('button',action,{class:'primary'}));
  return {form,boxes};
}
export async function showLogin(client) {
  if (!ENABLE_SIGN_IN) return;
  clearBuildingTransfers();
  const url = new URL(location.href);
  const returnTo = safeReturn(url.searchParams.get('return'));
  const choose = url.searchParams.get('switch') === '1';
  const issue = ENABLE_KAKAO_SIGN_IN ? oauthIssue(url) : null;
  const inviteLogin = ENABLE_CONTRACTS && returnTo === '/jamsilsari/invite.html';
  const officeLogin = returnTo === '/jamsilsari/office.html';
  const target = $('#login-controls');
  if (choose) for (const tab of document.querySelectorAll('[data-login-kind]')) {
    const next = new URL(tab.href);next.searchParams.set('switch','1');tab.href = next.href;
  }
  if (officeLogin) {
    $('.page-intro h1').textContent = '중개사무소 로그인';
    $('.page-intro p').textContent = '우리 사무소 매물을 올리고 관리하는 곳이에요. 초대받은 계정으로 로그인해 주세요.';
    for (const tab of document.querySelectorAll('[data-login-kind]')) {
      if (tab.dataset.loginKind === 'office') tab.setAttribute('aria-current','page');
      else tab.removeAttribute('aria-current');
    }
  }
  const identity = await currentMember(client);
  // Supabase processes PKCE before getSession resolves. Keep only the safe return.
  history.replaceState(null,'',`login.html?return=${encodeURIComponent(returnTo)}${choose ? '&switch=1' : ''}`);
  if (identity?.member) {location.replace(returnTo);return;}
  if (issue || (ENABLE_KAKAO_SIGN_IN && !identity)) takeConsent(sessionStorage);
  const join = async () => {
    await requireResult(client.from('pf_members').insert({user_id:identity.id,consent_version:CONSENT_VERSION}));
    location.replace(returnTo);
  };
  if (identity) {
    if (takeConsent(sessionStorage)) {
      try {await join();return;}
      catch {setMessage('가입을 마치지 못했습니다. 아래에서 다시 시도해 주세요.');}
    }
    const {form,boxes} = consentForm('가입 완료');
    form.prepend(el('h2','가입을 마치려면 동의가 필요합니다'));
    actionForm(form,form.querySelector('button'),async () => {if (boxes.every(box => box.checked)) await join();});
    const cancel = el('button','가입 취소',{type:'button'});
    cancel.addEventListener('click',async () => {
      try {
        await signOutHere(client);
        if (inviteLogin) {
          inviteContinuation(window.sessionStorage).clear();
          location.replace('/jamsilsari/me.html');
        } else location.replace(returnTo);
      }
      catch {setMessage('로그아웃하지 못했습니다. 다시 시도해 주세요.');}
    });
    target.append(form,cancel,el('p',ENABLE_KAKAO_SIGN_IN ? '가입을 취소하면 로그인 제공자로부터 받은 계정 정보는 담당자가 확인해 지웁니다.' : '가입을 취소하면 구글에서 받은 계정 정보는 담당자가 확인해 지웁니다.',{class:'fine'}));
  } else {
    const {form,boxes} = consentForm('구글로 계속하기');
    form.prepend(el('p','가입하면 찜한 매물을 다른 기기에서도 볼 수 있습니다. 로그인하면 이 기기에 저장한 찜도 계정으로 옮겨집니다.'));
    const google = form.querySelector('button');
    const kakao = ENABLE_KAKAO_SIGN_IN ? el('button','카카오로 계속하기',{class:'kakao-sign-in',type:'submit'}) : null;
    if (kakao) google.before(kakao);
    actionForm(form,kakao || google,async submitter => {
      if (!boxes.every(box => box.checked)) return;
      rememberConsent(sessionStorage);
      try {await requireResult((submitter === kakao ? startKakao : startGoogle)(client,returnTo,choose));}
      catch (error) {if (ENABLE_KAKAO_SIGN_IN) takeConsent(sessionStorage);throw error;}
    },kakao ? [google] : []);
    // Members only pick a provider. A new account that lands here is asked for consent when it comes back.
    const signIn = el('form',null,{class:'form-stack','aria-label':'로그인'});
    const googleIn = el('button','구글로 로그인',{class:kakao ? '' : 'primary',type:'submit'});
    const kakaoIn = kakao ? el('button','카카오로 로그인',{class:'kakao-sign-in',type:'submit'}) : null;
    signIn.append(...[kakaoIn,googleIn].filter(Boolean));
    actionForm(signIn,kakaoIn || googleIn,submitter => {
      if (ENABLE_KAKAO_SIGN_IN) takeConsent(sessionStorage);
      return requireResult((submitter === kakaoIn ? startKakao : startGoogle)(client,returnTo,choose));
    },kakaoIn ? [googleIn] : []);
    const signUp = el('details',null,{class:'login-join'});
    signUp.append(el('summary','처음이세요? 가입하기'),form);
    target.append(signIn,signUp);
    if (officeLogin) {
      const urgent = el('p','급하시면 ');
      urgent.append(link('0507-1402-5055','tel:050714025055'));
      target.append(el('p',OFFICE_JOIN_INTRO),link('이용 신청하기','office-join.html','button primary'),link('공동중개업소 이용 안내 (PDF)','../downloads/jamsilsari-office-guide.pdf'),urgent);
    }
    if (kakao && /KAKAOTALK/i.test(navigator.userAgent)) {
      target.append(el('p','카카오톡에서 로그인이 계속되지 않으면 메뉴에서 외부 브라우저로 연 뒤, 그 브라우저에서 다시 로그인해 주세요.',{class:'fine'}));
    }
    if (kakao) target.append(el('p','이미 가입했다면 처음 사용한 로그인 방법으로 계속해 주세요.',{class:'fine'}));
    if (issue) setMessage(issue === 'cancelled' ? '로그인을 취소했습니다. 원하시면 다시 시도해 주세요.' : '로그인을 마치지 못했습니다. 다시 시도하거나 이전에 가입한 로그인 방법을 이용해 주세요.');
    if (ENABLE_EMAIL_SIGN_IN) {
      const mail = el('form',null,{class:'form-stack'});
      const [email,input] = inputLabel('이메일',{type:'email',required:'',autocomplete:'email'});
      const submit = el('button','이메일로 로그인 링크 받기');
      mail.append(email,submit);
      actionForm(mail,submit,async () => {
        if (!form.reportValidity()) return;
        await requireResult(sendMagicLink(client,input.value.trim(),returnTo));
        setMessage(inviteLogin ? '같은 브라우저에서 이메일 링크로 로그인하세요. 새 탭이 열리면 이 탭으로 돌아와 아래 버튼을 눌러 주세요.' : '이메일을 확인해 주세요. 로그인 링크는 같은 브라우저에서 열어 주세요.');
      });
      target.append(mail);
    }
    if (inviteLogin) target.append(link('로그인 후 초대로 돌아가기',returnTo,'button'));
  }
  target.hidden = false;
  $('#login-closed').hidden = true;
}
async function showOfficeEntry(target,token) {
  if (!token) return;
  if (isStaff()) {
    const actions = el('div',null,{class:'actions'});
    actions.append(adminLink('관리자 화면으로 가기','','button primary'),link('사무소 화면으로 가기','office.html','button'));
    target.append(el('p','롯데부동산 관리자 계정이에요.'),actions);
    return;
  }
  try {
    const {officeInviteClient} = await import('./client.mjs');
    const {data,error} = await officeInviteClient(token).rpc('member_list_my_listings');
    if (error && error.code !== '42501') return;
    rememberOffice(!error);paintViewSwitch();
    const posted = Array.isArray(data) ? data.filter(row => row.status === 'active').length : 0;
    if (!error) target.append(el('p',`우리 사무소에서 올린 매물이 ${posted}건 있어요. 다시 로그인하지 않고 중개사무소 화면으로 갈 수 있어요.`),
      link('중개사무소 화면으로 가기','office.html','button primary'));
  } catch { /* The account itself still works without the shortcut. */ }
}
export async function showMe(repo,account,memberClient) {
  const fav = $('#favorites'), recent = $('#recent');
  const lists = {favorites:fav,recent};
  const empty = {favorites:'찜한 매물이 없습니다.',recent:'최근 본 매물이 없습니다.'};
  const sections = Object.values(lists).map(target => target.closest('section'));
  const emptyState = el('section',null,{class:'blank',hidden:''});
  const emptyText = el('div'), emptyActions = el('div',null,{class:'actions'});
  emptyActions.append(link('매물 보러 가기','index.html','button primary'),link('단지 시세 보기','index.html#towns','button'));
  emptyText.append(el('h2','아직 찜한 매물이 없어요'),el('p','마음에 드는 매물에서 찜하기를 누르면 여기에 모입니다.'),emptyActions);
  emptyState.append(emptyText);sections[0].before(emptyState);
  const showEmpty = (show = true) => {emptyState.hidden = !show;for (const section of sections) section.hidden = show;};
  const currentIds = kind => kind === 'favorites' && account ? [...new Set([...account.ids,...readIds(kind)])] : readIds(kind);
  if (account) {
    const section = $('#account');
    section.hidden = false;
    $('.page-intro h1').textContent = '내 계정';
    $('.page-intro p').textContent = '맡긴 집, 찾는 집, 찜한 매물을 한곳에서 볼 수 있어요.';
    section.append(el('h2','로그인 정보'));
    const {session} = await requireResult(memberClient.auth.getSession());
    const provider = {kakao:'카카오',google:'구글'}[session?.user?.app_metadata?.provider];
    if (provider) section.append(el('p',`${provider}로 로그인했어요.${session.user.email ? ` ${session.user.email}` : ''}`,{class:'account-id'}));
    const office = el('div');section.append(office);
    void showOfficeEntry(office,session?.access_token);
    if (account.pending) section.append(el('p','일부 찜은 계정으로 옮기지 못해 이 기기에 남아 있습니다.'));
    const logout = el('button','로그아웃',{type:'button'});
    logout.addEventListener('click',async () => {
      try {await signOutHere(memberClient);location.replace('me.html');}
      catch {setMessage('로그아웃하지 못했습니다. 다시 시도해 주세요.');}
    });
    const change = el('button','다른 계정으로 로그인',{type:'button'});
    change.addEventListener('click',async () => {
      try {await changeAccount(memberClient,'/jamsilsari/me.html');}
      catch {setMessage('계정을 바꾸지 못했습니다. 다시 시도해 주세요.');}
    });
    const accountActions = el('div',null,{class:'actions'});
    accountActions.append(change,logout);section.append(accountActions);
    if (account.member.deletion_requested_at) section.append(el('p','회원 탈퇴 요청을 받았습니다.'));
    else {
      const actions = el('form',null,{class:'actions'});
      const [label,confirm] = inputLabel('탈퇴를 요청합니다.',{type:'checkbox',required:''});
      label.className = 'check'; label.prepend(confirm);
      const submit = el('button','회원 탈퇴 요청');
      actions.append(label,submit);
      const leave = el('details');leave.append(el('summary','회원 탈퇴'));section.append(leave);
      leave.append(el('p','탈퇴하면 회원 정보와 찜 목록을 삭제하며, 삭제한 찜은 되돌릴 수 없습니다. 구글 계정 자체는 삭제되지 않습니다. 열람·정정·삭제와 동의 철회는 0507-1402-5055로도 요청할 수 있습니다.',{class:'fine'}));
      if (ENABLE_KAKAO_SIGN_IN) leave.append(el('p','카카오 계정 자체는 삭제되지 않습니다. 카카오에서 연결을 해제하는 것과 잠실살이에서 탈퇴를 요청하는 것은 별개입니다.',{class:'fine'}));
      actionForm(actions,submit,async () => {
        await requireResult(memberClient.rpc('request_account_deletion'));
        actions.replaceWith(el('p','회원 탈퇴 요청을 받았습니다. 담당자가 확인한 뒤 회원 정보와 찜 목록을 지체 없이 삭제합니다.'));
      });
      leave.append(actions);
    }
    const mine = $('#my-requests');
    if (!account.member.deletion_requested_at) {mine.hidden = false;void showMyRequests(mine,memberClient);}
    if (ENABLE_CONTRACTS && !account.member.deletion_requested_at) section.append(link('내 계약','dashboard.html','button'));
  }
  if (!currentIds('favorites').length && !currentIds('recent').length) {showEmpty();return;}
  const rows = new Map((await browseRows(repo)).active.map(row => [row.id,row]));
  const picked = new Set();
  const compare = el('section',null,{class:'complex-section',id:'compare',tabindex:'-1'}), grid = el('div');
  const count = el('p',null,{role:'status'});
  compare.append(el('h2','매물 비교'),el('p','아래에서 매물 2~3개를 골라 보세요.'),count,grid);
  fav.closest('section').before(compare);
  const checked = new Intl.DateTimeFormat('ko-KR',{year:'numeric',month:'numeric',day:'numeric',timeZone:'Asia/Seoul'});
  function paintCompare() {
    const selection = [...picked].map(id => rows.get(id));
    count.textContent = `${selection.length}개 선택`;
    for (const button of document.querySelectorAll('[data-compare]')) {
      const has = picked.has(button.dataset.compare);
      button.setAttribute('aria-pressed',String(has));button.textContent = has ? '비교에서 빼기' : '비교에 담기';
      button.disabled = !has && selection.length >= 3;
    }
    grid.replaceChildren();
    if (selection.length < 2) return;
    const box = el('div',null,{class:'ledger-scroll comparison',tabindex:'0',role:'region','aria-label':'고른 매물 비교 표'});
    const table = el('table',null,{class:'price-ledger'}), head = el('thead'), tr = el('tr'), body = el('tbody');
    tr.append(el('th','항목',{scope:'col'}),...selection.map(row => el('th',row.title,{scope:'col'})));head.append(tr);
    const rental = row => ['월세','단기임대'].includes(transactionType(row));
    for (const label of ['가격',...(selection.some(row => listingNumberLabel(row)) ? ['매물번호'] : []),'전용면적','층','방·욕실','관리비',...(selection.some(rental) ? ['임대 실부담 비용'] : []),'입주일','상태','날짜']) {
      const line = el('tr');line.append(el('th',label,{scope:'row'}));
      for (const row of selection) {
        if (label === '임대 실부담 비용' && rental(row)) {
          const costs = monthlyCosts(row), period = transactionType(row) === '월세' ? '월' : '4주';
          const cell = el('td',`${period} ${costs.monthly !== null ? '합계 ' : costs.known !== null ? '확인된 금액 ' : ''}${costManwon(costs.known)}`);
          if (costs.missing.length) cell.append(el('p',costNote(costs.missing),{class:'fine'}));
          line.append(cell);
          continue;
        }
        const text = label === '매물번호' ? listingNumberLabel(row).replace(/^매물번호 /,'') :
          label === '가격' ? `${transactionType(row)} ${row.legal ? row.legal.find(([k]) => k === '거래예정가격')[1] : listingPrice(row)}` :
          label === '상태' ? row.legal ? '광고주 확인' : row.status.tierLabel :
          label === '날짜' ? `${row.status?.tier === 'ad_unconfirmed' ? '올린 날' : '확인일'} ${checked.format(new Date(row.last_confirmed_at ?? row.status.verifiedAt))}` : listingFacts(row)[label];
        line.append(el('td',text || '—'));
      }
      body.append(line);
    }
    table.append(head,body);box.append(table);grid.append(box);
  }
  async function remove(key,id) {
    try {
      if (key === 'favorites' && account?.ids.has(id)) await account.toggle(id);
      if (readIds(key).includes(id) && !saveIds(key,readIds(key).filter(x => x !== id))) throw new Error();
      render();setMessage('목록에서 지웠습니다.');
      (lists[key].querySelector('button') ?? compare.querySelector('h2')).focus();
    } catch {setMessage('이 브라우저에서 목록을 바꾸지 못했습니다.');}
  }
  const render = () => {
    const visibleIds = new Set([...currentIds('favorites'),...currentIds('recent')]);
    showEmpty(!visibleIds.size);compare.hidden = !visibleIds.size;
    for (const id of picked) if (!visibleIds.has(id)) picked.delete(id);
    for (const [key,target] of Object.entries(lists)) {
      const ids = currentIds(key);
      if (!ids.length) {target.textContent = empty[key];continue;}
      target.replaceChildren(...ids.map(id => {
        const row = rows.get(id), section = el('div',null,{class:'saved-entry'}), tools = el('div',null,{class:'actions'});
        if (row) {
          const label = el('button',null,{type:'button','data-compare':id,'aria-label':`${row.title} 비교 선택`});
          label.addEventListener('click',() => {if (picked.has(id)) picked.delete(id);else if (picked.size < 3) picked.add(id);paintCompare();});
          tools.append(label);
          section.append(browseCard(row,account && (account.ids.has(id) || !readIds('favorites').includes(id)) ? account : null,'h3'));
        } else section.append(el('p','지금은 볼 수 없음'));
        const clear = el('button','목록에서 지우기',{type:'button'});clear.addEventListener('click',() => remove(key,id));
        if (!row || key === 'recent' || row.legal) tools.append(clear);
        section.append(tools);return section;
      }));
    }
    paintCompare();
  };
  render();
  if (location.hash === '#compare') {compare.scrollIntoView();compare.focus({preventScroll:true});}
  $('#main').addEventListener('favorite-change',() => {
    render();
    const next = emptyState.hidden ? fav.querySelector('button') || recent.querySelector('button') || $('h1') : emptyActions.firstElementChild;
    if (next.tagName === 'H1') next.tabIndex = -1;
    next.focus();
  });
}
