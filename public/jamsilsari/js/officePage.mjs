import {ENABLE_SIGN_IN,MEMBER_PHOTOS_ENABLED} from './config.mjs';
import {el,rememberOffice,changeAccount} from './shared.mjs';
import {OFFICE_JOIN_INTRO} from './officeJoinPage.mjs';
import {parseListingText} from '../../js/listingTextParser.mjs';
import {officeDraft, todayInSeoul} from './officeDraft.mjs';
import {lookupBuildingRegister} from '../../js/buildingRegister.mjs';
import {buildingListingValues,takeBuildingTransfer} from '../../js/buildingTransfer.mjs';
import {editDraftFromRow, listingCommand, officeContext, reviewDue} from './memberOfficeActions.mjs';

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
function clear() { active = false; list.replaceChildren(); message.textContent = ''; }
window.addEventListener('pagehide', clear, {once:true});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

const labels = {location:'소재지', area:'전용면적(㎡)', use:'용도', floor:'해당 층', total_floors:'총층수', rooms:'방 수', baths:'욕실 수', direction:'방향', direction_basis:'방향 기준', approved_on:'사용승인일', move_in:'입주가능일', parking:'주차대수', fee:'관리비(만원)', fee_basis:'관리비 기준', price:'매매가(만원)', deposit:'보증금(만원)', rent:'월 차임(만원)'};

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
      if (Object.hasOwn(labels,key)) facts.append(el('dt',labels[key]),el('dd',String(value)));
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
  const {data:rows,error:failed} = await officeInviteClient(session.access_token).rpc('member_list_my_listings');
  if (!active) return;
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
  message.textContent = rows.length ? '최근 상태 변경 순입니다.' : '아직 게시한 매물이 없습니다.';
  if (context?.role === '중개보조원') list.append(el('p','중개보조원 계정은 매물을 조회할 수 있습니다.'));
  if (!context) list.append(el('p','사무소 권한을 확인할 수 없어 조회만 가능합니다.'));
  let running = false;
  let unknown = false;
  const controls = [];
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
      else if (['42501','22023'].includes(response.error.code)) result.textContent = '권한 또는 매물 상태를 확인해 주세요. 변경되지 않았습니다.';
      else throw Error('Uncertain result');
    } catch {
      if (!active) return;
      unknown = true;
      result.textContent = '처리 결과를 확인하지 못했습니다. 다시 요청하기 전에 매물 상태를 확인해 주세요.';
    } finally {
      running = false;
      if (active && !unknown) for (const control of controls) control.disabled = false;
    }
  }
  let editTarget = null;
  let draftSaved = false;
  const canPost = context && ['대표','소속공인중개사'].includes(context.role);
  const draft = officeDraft({allowPhotos:MEMBER_PHOTOS_ENABLED,lookupRegister:canPost ? async payload => {
    const {data,error} = await client.auth.getSession();
    if (!active || error || data?.session?.user?.id !== actor || !data.session.access_token) {
      return {error:'다시 로그인한 뒤 조회해 주세요.'};
    }
    return lookupBuildingRegister(officeInviteClient(data.session.access_token),payload);
  } : undefined,save:canPost ? (input,today,result,files) => {
    if (draftSaved || running || unknown || !active) return;
    const command = listingCommand(context,editTarget,editTarget ? 'edit' : 'post',input,today);
    if (!command) { result.textContent = '빠졌거나 잘못 적은 칸이 있는지 다시 봐 주세요.'; return; }
    if (files.length && input.photo_paths.length + files.length > MEMBER_PHOTO_LIMIT) { result.textContent = '기존 사진을 포함하여 최대 8장까지 가능합니다.'; return; }
    if (!window.confirm(editTarget ? '이 매물의 수정 내용을 저장할까요?' : '확인한 내용으로 매물을 게시할까요?')) return;
    run(command,result,() => {
      draftSaved = true;
      result.replaceChildren(editTarget ? '수정 내용을 저장했습니다. ' : '매물을 게시했습니다. ',el('a','매물 목록 새로 불러오기',{href:'office.html'}));
    }, files.length ? async (getScopedClient) => {
      let prepared;
      try { prepared = await prepareMemberPhotos(files); }
      catch { result.textContent = '사진을 변환할 수 없습니다. 파일의 형식과 크기를 확인해 주세요.'; return null; }
      if (!active) return null;
      const paths = await uploadMemberPhotos(prepared,context.officeId,getScopedClient);
      return listingCommand(context,editTarget,editTarget ? 'edit' : 'post',{...input,photo_paths:[...input.photo_paths,...paths]},today);
    } : undefined);
  } : undefined});
  if (canPost) controls.push(draft.submit);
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
      const edit = el('button','수정',{type:'button',class:'button'});
      edit.addEventListener('click',() => {
        if (!active || running || unknown || draftSaved) return;
        if (!window.confirm('현재 입력 중인 내용이 있으면 없어집니다. 이 매물을 수정할까요?')) return;
        editTarget = row;
        draft.load(existing);
      });
      controls.push(edit); buttons.append(edit);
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
          if (editTarget?.id === row.id) draftSaved = true;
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
    if (existing) {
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
  list.append(pastePreview(draft.fillBlanks),draft.form);
  if (canPost) {
    const transfer = takeBuildingTransfer('office',actor);
    if (transfer) {
      draft.fillBlanks({fields:buildingListingValues(transfer,'location')},{fromRegister:true});
      draft.form.querySelector('h2').focus();
    }
  }
}
init().catch(() => {if (active) message.textContent = '매물 목록을 불러오지 못했습니다. 다시 불러와 주세요.';});
