import {ENABLE_SIGN_IN,MEMBER_PHOTOS_ENABLED} from './config.mjs';
import {el,rememberOffice,paintViewSwitch,isStaff,adminLink,changeAccount} from './shared.mjs';
import {OFFICE_JOIN_INTRO} from './officeJoinPage.mjs';
import {parseListingText} from '../../js/listingTextParser.mjs';
import {officeDraft, todayInSeoul} from './officeDraft.mjs';
import {lookupBuildingRegister} from '../../js/buildingRegister.mjs';
import {buildingListingValues,takeBuildingTransfer} from '../../js/buildingTransfer.mjs';
import {canPublish, editDraftFromRow, listingCommand, officeContext, reviewDue} from './memberOfficeActions.mjs';
import {officeJointShares} from './officeJointShares.mjs';
import {LISTING_LABELS, officePeople, officeRequests, roleLine} from './officeRequests.mjs';

import {MEMBER_PHOTO_LIMIT, prepareMemberPhotos, uploadMemberPhotos} from './memberPhotos.mjs';

const message = document.querySelector('#office-message');
const list = document.querySelector('#office-list');
const status = {active:'게시 중', paused:'임시 중단', unlisted:'내림', completed:'거래완료'};
let active = true;
function joinOffice() {
  const actions = el('div',null,{class:'actions'}), urgent = el('p','급하시면 ');
  urgent.append(el('a','0507-1402-5055',{href:'tel:050714025055'}));
  actions.append(el('a','이용 신청하기',{href:'office-join.html',class:'button primary'}),
    el('a','공동중개업소 이용 안내 (PDF)',{href:'../downloads/jamsilsari-office-guide.pdf',class:'button'}));
  list.append(el('p',OFFICE_JOIN_INTRO),actions,urgent);
}
// Our own homes live in one place, the admin screen, so staff never write a second copy here.
function staffOffice(client) {
  document.querySelector('.intro p').textContent = '롯데공인중개사사무소 화면이에요. 필요한 일 하나만 골라 누르세요.';
  const actions = el('div',null,{class:'actions office-staff'});
  actions.append(adminLink('매물 올리기','#new-listing','button primary'),adminLink('우리 매물 보기','#listings','button'),
    adminLink('들어온 문의 보기','#site-inquiries','button'));
  list.append(actions);
  // The number is a help only; the button works without it.
  client.from('inquiries').select('id',{count:'exact',head:true}).eq('status','unread').then(({count}) => {
    if (active && count > 0) actions.lastElementChild.textContent = `들어온 문의 보기 (새 문의 ${count}건)`;
  },() => {});
}
function clear() { active = false; list.replaceChildren(); message.textContent = ''; }
window.addEventListener('pagehide', clear, {once:true});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

function pastePreview(fillBlanks) {
  const section = el('section',null,{class:'panel','aria-labelledby':'paste-heading'});
  const input = el('textarea',null,{id:'office-paste',rows:'7',maxlength:'16000'});
  const control = el('button','입력 후보 확인',{type:'button',class:'button'});
  const fill = el('button','빈 입력칸에 채우기',{type:'button',class:'button'});
  const output = el('div',null,{id:'office-paste-output','aria-live':'polite'});
  control.addEventListener('click',() => {
    const {tx,fields} = parseListingText(input.value);
    const facts = el('dl');
    if (tx) facts.append(el('dt','거래형태'),el('dd',tx));
    for (const [key,value] of Object.entries(fields)) {
      if (Object.hasOwn(LISTING_LABELS,key)) facts.append(el('dt',LISTING_LABELS[key]),el('dd',String(value)));
    }
    output.replaceChildren(facts.childElementCount ? facts : el('p','자동으로 채울 수 있는 항목이 없습니다.'));
  });
  fill.addEventListener('click',() => {
    fillBlanks(parseListingText(input.value));
    output.textContent = '비어 있는 칸에만 인식 값을 옮겼습니다. 입력값을 확인해 주세요.';
  });
  const label = el('label','매물 글 (직방·다방 글이나 메모)'), actions = el('div',null,{class:'actions'});
  label.append(input); actions.append(control,fill);
  section.append(el('h2','글 붙여넣어 칸 채우기',{id:'paste-heading'}),el('p','붙여넣은 글은 이 화면에서만 읽고 저장하지 않습니다. 확실한 값만 채우니 나머지는 직접 입력해 주세요.'),label,actions,output);
  return section;
}

async function init() {
  if (!ENABLE_SIGN_IN) return;
  message.textContent = '소속 사무소 매물을 확인하는 중입니다.';
  const {getClient,officeInviteClient} = await import('./client.mjs');
  if (!active) return;
  const client = getClient(true);
  let actor = null;
  client.auth.onAuthStateChange((event, session) => {
    if (!active || !actor || event === 'INITIAL_SESSION' || session?.user?.id === actor) return;
    clear();
    message.textContent = '로그인 계정이 바뀌었습니다. 다시 불러와 주세요.';
  });
  const {data,error} = await client.auth.getSession();
  if (!active) return;
  if (error) throw error;
  const session = data?.session;
  if (!session?.user?.id || !session.access_token) {
    message.textContent = '초대받은 중개사무소 계정으로 로그인해 주세요.';
    list.append(el('a','로그인',{href:`login.html?return=${encodeURIComponent('/jamsilsari/office.html')}`,class:'button'}));
    joinOffice();
    return;
  }
  actor = session.user.id;
  if (isStaff()) paintViewSwitch('office');
  const {data:rows,error:failed} = await officeInviteClient(session.access_token).rpc('member_list_my_listings');
  if (!active) return;
  if (failed?.code === '42501' && isStaff()) {message.textContent = '';staffOffice(officeInviteClient(session.access_token));return;}
  if (failed?.code === '42501') {
    rememberOffice(false);
    message.textContent = '이 계정은 아직 사무소와 연결되지 않았어요. 초대 링크를 받으셨다면 그 링크를 열어 주세요.';
    joinOffice();
    const change = el('button','다른 계정으로 로그인',{type:'button',class:'button'});
    change.addEventListener('click',() => changeAccount(client,'/jamsilsari/office.html').catch(() => {message.textContent = '계정을 바꾸지 못했습니다. 다시 시도해 주세요.';}));
    list.append(' ',change);
    return;
  }
  if (failed || !Array.isArray(rows)) throw Error('Office list unavailable');
  rememberOffice(true);
  let contextResult = null;
  try {
    contextResult = await officeInviteClient(session.access_token).rpc('member_my_office_context');
  } catch { /* Role lookup failure leaves the ledger read-only. */ }
  if (!active) return;
  const context = contextResult && !contextResult.error ? officeContext(contextResult.data) : null;
  message.textContent = '';
  // Requests and colleagues are extra. If either fails, the listings below still work.
  const extra = async name => {
    try {
      const {data:found,error:broken} = await officeInviteClient(session.access_token).rpc(name);
      return !broken && Array.isArray(found) ? found : null;
    } catch { return null; }
  };
  const [requests,people,shares] = context ? await Promise.all([extra('member_list_listing_requests'),extra('member_list_office_people'),extra('member_list_joint_shares')]) : [null,null,null];
  if (!active) return;
  if (context) list.append(roleLine(context.role,people?.find(person => person.me)?.display_name));
  if (!context) list.append(el('p','사무소 권한을 확인할 수 없어 조회만 가능합니다.'));
  let running = false;
  let unknown = false;
  const controls = [];
  const writingControls = new Set();
  let draftSaved = false;
  function lockWriting() {
    draftSaved = true;
    for (const control of writingControls) control.disabled = true;
  }
  async function run(command, result, onSuccess, prepareCommand) {
    if (!active || running || unknown) return;
    running = true;
    for (const control of controls) control.disabled = true;
    result.textContent = '처리 중입니다.';
    try {
      async function getScopedClient() {
        const {data:current,error} = await client.auth.getSession();
        if (!active) throw Error('Page inactive');
        if (error || current?.session?.user?.id !== actor || !current.session.access_token) {
          clear(); message.textContent = '로그인 계정을 다시 확인해 주세요.'; throw Error('Session changed');
        }
        return officeInviteClient(current.session.access_token);
      }
      const request = prepareCommand ? await prepareCommand(getScopedClient) : command;
      if (!request) return;
      const scoped = await getScopedClient();
      if (!active) return;
      const response = await scoped.rpc(...request);
      if (!active) return;
      if (!response.error) onSuccess();
      else if (response.error.code === '55000') result.textContent = '그사이 매물이 바뀌었어요. 화면을 새로 불러와 주세요. 변경되지 않았어요.';
      else if (response.error.code === 'P0001') result.textContent = '기다리는 요청이 30건이에요. 먼저 보낸 요청이 처리된 뒤에 보내 주세요.';
      else if (['42501','22023'].includes(response.error.code)) result.textContent = '권한 또는 매물 상태를 확인해 주세요. 변경되지 않았습니다.';
      else throw Error('Uncertain result');
    } catch {
      if (!active) return;
      unknown = true;
      result.textContent = '처리 결과를 확인하지 못했습니다. 다시 요청하기 전에 매물 상태를 확인해 주세요.';
    } finally {
      running = false;
      if (active && !unknown) for (const control of controls) control.disabled = draftSaved && writingControls.has(control);
    }
  }
  let editTarget = null;
  const canPost = canPublish(context);
  const draft = officeDraft({asks:!canPost,allowPhotos:MEMBER_PHOTOS_ENABLED && canPost,lookupRegister:canPost ? async payload => {
    const {data,error} = await client.auth.getSession();
    if (!active || error || data?.session?.user?.id !== actor || !data.session.access_token) {
      return {error:'다시 로그인한 뒤 조회해 주세요.'};
    }
    return lookupBuildingRegister(officeInviteClient(data.session.access_token),payload);
  } : undefined,save:context ? (input,today,result,files) => {
    if (draftSaved || running || unknown || !active) return;
    const command = listingCommand(context,editTarget,editTarget ? 'edit' : 'post',input,today);
    if (!command) { result.textContent = '빠졌거나 잘못 적은 칸이 있는지 다시 봐 주세요.'; return; }
    if (files.length && input.photo_paths.length + files.length > MEMBER_PHOTO_LIMIT) { result.textContent = '기존 사진을 포함하여 최대 8장까지 가능합니다.'; return; }
    if (!window.confirm(!canPost ? '이 내용으로 승인을 요청할까요?' : editTarget ? '이 매물의 수정 내용을 저장할까요?' : '확인한 내용으로 매물을 게시할까요?')) return;
    run(command,result,() => {
      lockWriting();
      const reload = el('a','매물 목록 새로 불러오기',{href:'office.html'});
      result.replaceChildren(!canPost ? '승인을 요청했어요. 대표나 소속공인중개사가 승인하면 손님에게 보여요. ' : editTarget ? '수정 내용을 저장했어요. ' : '매물을 올렸어요. ',reload);
      reload.focus();
    }, files.length ? async (getScopedClient) => {
      let prepared;
      try { prepared = await prepareMemberPhotos(files); }
      catch { result.textContent = '사진을 변환할 수 없습니다. 파일의 형식과 크기를 확인해 주세요.'; return null; }
      if (!active) return null;
      const paths = await uploadMemberPhotos(prepared,context.officeId,getScopedClient);
      return listingCommand(context,editTarget,editTarget ? 'edit' : 'post',{...input,photo_paths:[...input.photo_paths,...paths]},today);
    } : undefined);
  } : undefined});
  if (context) {controls.push(draft.submit); writingControls.add(draft.submit);}
  // The long form stays closed until someone wants to write a listing.
  const writing = el('section',null,{class:'office-writing',hidden:''});
  const paste = pastePreview(draft.fillBlanks);
  const pasteText = paste.querySelector('textarea');
  writing.append(paste,draft.form);
  const draftValues = () => JSON.stringify([...draft.form.querySelectorAll('input,select,textarea')].map(input => {
    if (input.type === 'file') return input.files.length;
    if (input.type === 'checkbox' || input.type === 'radio') return input.checked;
    return input.value.trim();
  }));
  let loadedValues = draftValues();
  function loadDraft(values) {
    draft.load(values);
    loadedValues = draftValues();
  }
  const add = el('button',canPost ? '매물 올리기' : '매물 적어서 승인 요청하기',{type:'button',class:'button primary','aria-expanded':'false'});
  function openWriting() {writing.hidden = false; add.setAttribute('aria-expanded','true');}
  function openForEdit(target,values,question) {
    if (!active || running || unknown || draftSaved) return;
    if ((pasteText.value.trim() || draftValues() !== loadedValues) && !window.confirm(question)) return;
    pasteText.value = '';
    paste.querySelector('#office-paste-output').replaceChildren();
    editTarget = target;
    openWriting();
    loadDraft(values);
  }
  add.addEventListener('click',() => {openWriting(); writing.querySelector('h2').scrollIntoView({block:'start'}); writing.querySelector('textarea').focus({preventScroll:true});});
  if (context) {
    writingControls.add(add);
    const start = el('div',null,{class:'actions'}); start.append(add); list.append(start,writing);
    list.append(requests ? officeRequests({rows:requests,canApprove:canPost,controls,writingControls,
      decide:(row,approve,note,result,done) => run(['member_decide_listing_request',{request_id:row.id,approve,note}],result,done),
      withdraw:(row,result,done) => run(['member_withdraw_listing_request',{request_id:row.id}],result,done),
      resend:row => {
        const target = row.listing_id ? rows.find(item => item.id === row.listing_id && ['active','paused'].includes(item.status)) : null;
        if (row.listing_id && !target) {window.alert('이 매물은 이미 내려가서 고칠 수 없어요.'); return;}
        openForEdit(target,{...row.payload,co_brokerage:row.payload.co_brokerage === true,photo_paths:row.payload.photo_paths ?? []},
          '지금 적고 있는 내용이 없어져요. 돌려받은 요청을 고칠까요?');
      }}) : el('p','승인 요청 목록을 불러오지 못했어요. 화면을 새로 불러와 주세요.'));
    const joint = officeJointShares({rows:shares,canAnswer:canPost,controls,
      answer:(row,ours,result,done) => run(['member_answer_joint_share',{p_id:row.id,p_ours:ours}],result,done)});
    if (joint) list.append(joint);
    list.append(el('h2','올라가 있는 매물'));
  }
  const ledger = el('ul',null,{class:'office-ledger'});
  for (const row of rows) {
    const item = el('li');
    const badge = el('span',Object.hasOwn(status,row.status) ? status[row.status] : '상태 확인 필요');
    badge.className = 'badge';
    const heading = el('p',null,{class:'office-title'});
    heading.append(el('strong',typeof row.title === 'string' ? row.title : '제목 없음'),badge);
    item.append(heading);
    const reminder = reviewDue(row) ? el('p','재확인 필요: 아직 거래할 수 있는 매물인가요?',{class:'office-due'}) : null;
    if (reminder) item.append(reminder);
    const buttons = el('div',null,{class:'actions'});
    const result = el('p',null,{role:'status',tabindex:'-1'});
    const existing = editDraftFromRow(context,row);
    if (existing) {
      const edit = el('button',canPost ? '수정' : '고쳐서 승인 요청',{type:'button',class:'button'});
      edit.addEventListener('click',() => openForEdit(row,existing,'지금 적고 있는 내용이 없어져요. 이 매물을 수정할까요?'));
      controls.push(edit); writingControls.add(edit); buttons.append(edit);
    }
    const actionButtons = new Map();
    for (const [action,label] of [['confirm','재확인'],['unlist','내리기'],['complete','거래완료']]) {
      const command = listingCommand(context,row,action);
      if (!command) continue;
      const button = el('button',label,{type:'button',class:'button'});
      actionButtons.set(action,button);
      const save = () => run(command,result,() => {
        reminder?.remove();
        if (action === 'confirm') result.textContent = '재확인했어요.';
        else {
          badge.textContent = action === 'complete' ? '거래완료' : '내림';
          buttons.replaceChildren(); item.dispatchEvent(new Event('office-closed'));
          if (editTarget?.id === row.id) lockWriting();
          result.textContent = `${label} 처리했어요.`; result.focus();
        }
      });
      if (action === 'confirm') {
        const question = '이 집, 지금도 거래할 수 있나요?';
        const dialog = el('dialog',null,{class:'share-dialog','aria-label':question});
        const answers = el('div',null,{class:'actions'});
        const yes = el('button','네, 가능해요',{type:'button',class:'primary'});
        const no = el('button','아니요, 끝났어요',{type:'button'});
        const cancel = el('button','취소',{type:'button',autofocus:''});
        answers.append(yes,no,cancel); dialog.append(el('h2',question),answers); item.append(dialog);
        controls.push(yes,no,cancel);
        yes.addEventListener('click',() => {dialog.close();void save();});
        no.addEventListener('click',() => {dialog.close();actionButtons.get('complete')?.click();});
        cancel.addEventListener('click',() => dialog.close());
        button.addEventListener('click',() => {if (active && !running && !unknown) dialog.showModal();});
      } else {
        button.addEventListener('click',() => {
          if (running || unknown || !active) return;
          if (window.confirm(`${label} 처리할까요? 공개 매물에서 내려가요.`)) void save();
        });
      }
      controls.push(button); buttons.append(button);
    }
    if (buttons.childElementCount) item.append(buttons,result);
    if (existing && canPost) {
      const section = el('details');
      section.append(el('summary','사무소 방문 기록'));
      const visit = el('form',null,{class:'panel form-stack'});
      for (const [name,label,type,limit] of [['visited_on','방문일','date'],['visitor','확인자','text',30],['scope','확인 범위 (손님에게 공개, 이름·호수 제외)','text',300]]) {
        const input = el('input',null,{name,type,required:''});
        if (type === 'date') input.max = todayInSeoul();
        const wrapper = el('label',limit ? `${label} · ${limit}자까지` : label); wrapper.append(input); visit.append(wrapper);
      }
      const submit = el('button','방문 기록 저장',{type:'submit',class:'button'});
      const feedback = el('p',null,{role:'status'});
      controls.push(submit); visit.append(submit,feedback); section.append(visit); item.append(section);
      visit.addEventListener('submit',event => {
        event.preventDefault();
        if (running || unknown || !active || !section.isConnected) return;
        const input = Object.fromEntries([...new FormData(visit)].map(([k,v]) => [k,String(v).trim()]));
        const command = listingCommand(context,row,'visit',input,todayInSeoul());
        if (!command) {feedback.textContent = '방문일은 오늘까지, 확인자는 30자, 확인 범위는 300자 이내로 적어 주세요.';return;}
        run(command,feedback,() => {feedback.textContent = '사무소 방문 기록을 저장했습니다.';});
      });
      item.addEventListener('office-closed',() => section.remove(),{once:true});
    }
    ledger.append(item);
  }
  if (rows.length) list.append(ledger);
  else list.append(el('p','아직 올린 매물이 없어요.'));
  if (people) list.append(officePeople({rows:people,role:context.role,controls,
    remove:(person,result,done) => run(['member_remove_colleague',{member_id:person.id}],result,done)}));
  if (canPost) {
    const transfer = takeBuildingTransfer('office',actor);
    if (transfer) {
      openWriting();
      draft.fillBlanks({fields:buildingListingValues(transfer,'location')},{fromRegister:true});
      draft.form.querySelector('h2').focus();
    }
  }
}
init().catch(() => {if (active) message.textContent = '매물 목록을 불러오지 못했습니다. 다시 불러와 주세요.';});
