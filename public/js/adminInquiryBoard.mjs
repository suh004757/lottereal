import {boardDetailTable,boardTrade,saveResultUnknown} from './adminBoard.mjs';
import {mountInquiryThread} from './adminInquiryThread.mjs';
import {listInquiriesAdmin,updateInquiryStatus,listInquiryCommentsAdmin,createInquiryCommentAdmin} from './services/backendAdapter.js';

const statuses = {unread:'새 문의',read:'확인함'};
const date = (value, full = false) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('ko-KR',{
  timeZone:'Asia/Seoul',dateStyle:full ? 'long' : 'short',...(full ? {timeStyle:'short'} : {}),
}) : '';
const title = row => row.listing_title?.trim() || row.related_listing?.title || row.message?.trim().split(/\r?\n/,1)[0];
const trade = row => row.metadata?.transaction_type || row.metadata?.transactionType || row.transaction_type || row.related_listing?.property_type;
const listingId = row => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.listing_id || '') ? row.listing_id : null;

// What the customer list needs to show and change an inquiry.
export function inquiryRows({client,accountId,onChanged,beforeWrite} = {}) {
  async function attachListings(rows) {
    const ids = [...new Set(rows.map(listingId).filter(Boolean))];
    if (!ids.length || !client) return rows;
    try {
      const {data,error} = await client.from('property_listings').select('id,title,property_type').in('id',ids);
      if (error || !Array.isArray(data)) return rows;
      const listings = new Map(data.map(row => [row.id,row]));
      return rows.map(row => ({...row,related_listing:listings.get(listingId(row))}));
    } catch { return rows; }
  }
  // Answering marks the inquiry read, so the open page must say so without a reload.
  const statusCells = new WeakMap();
  const flip = row => row.status === 'unread' ? '확인함으로 바꾸기' : '새 문의로 바꾸기';
  function statusCell(row) {
    const cell = Object.assign(document.createElement('span'),{textContent:statuses[row.status]});
    statusCells.set(row,cell);
    return cell;
  }
  return {
    statuses,title,date:row => date(row.created_at),
    async loadPage(offset) {
      const result = await listInquiriesAdmin({page:offset/50+1,pageSize:50});
      if (!result.ok) throw new Error('Inquiry list unavailable');
      return attachListings(result.data);
    },
    async loadOne(id) {
      const {data,error} = await client.from('inquiries').select('*').eq('id',id).maybeSingle();
      if (error) throw error;
      return data ? (await attachListings([data]))[0] : null;
    },
    trade,searchFields:[row => row.name,row => row.phone,row => row.message,title,row => row.email],
    detailTitle:title,phone:row => row.phone,
    detailFields:row => [['이름',row.name],['전화번호',row.phone],['이메일',row.email],['거래',boardTrade(trade(row))],
      ['관련 매물',row.listing_title || row.related_listing?.title],['받은 날',date(row.created_at,true)],['상태',statusCell(row)],['내용',row.message]],
    bulk:{
      statuses:[['read','확인함으로 바꾸기'],['unread','새 문의로 바꾸기']],
      async apply(rows,next,unknown) {
        try { await beforeWrite?.(); } catch { return rows; }
        const waiting = [...rows], failed = [];
        await Promise.all(Array.from({length:5},async () => {
          for (let row; (row = waiting.shift());) {
            try { if (!await updateInquiryStatus(row.id,next)) failed.push(row); }
            catch (error) { (saveResultUnknown(error) ? unknown : failed).push(row); }
          }
        }));
        if (failed.length < rows.length) onChanged?.();
        return failed;
      },
    },
    renderActions(row,bar,ctx) {
      const {button,message,refresh,isCurrent} = ctx;
      const change = button(flip(row),async () => {
        const next = row.status === 'unread' ? 'read' : 'unread';
        try {
          await beforeWrite?.();
          if (!await updateInquiryStatus(row.id,next)) throw new Error('No updated inquiry');
        } catch (error) {
          message(saveResultUnknown(error) ? '상태가 바뀌었는지 확인하지 못했습니다. 목록에서 이 문의를 다시 열어 확인해 주세요.'
            : '상태를 저장하지 못했습니다. 다시 눌러 주세요.',true);
          return;
        }
        onChanged?.();
        if (!isCurrent()) return;
        message('상태를 바꿨습니다.');
        await refresh();
      });
      ctx.answered = () => {
        row.status = 'read';
        change.textContent = flip(row);
        statusCells.get(row)?.replaceChildren(statuses.read);
      };
      bar.append(change);
      bar.append(button('문의 내용 복사',async () => {
        const text = [['관련 매물',row.listing_title],['이름',row.name],['전화번호',row.phone],['이메일',row.email],['내용',row.message],['받은 날',date(row.created_at,true)]]
          .map(([label,value]) => `${label}: ${value || '안 적음'}`).join('\n');
        try { await navigator.clipboard.writeText(text); message('문의 내용을 복사했습니다.'); }
        catch { message('문의 내용을 복사하지 못했습니다. 상세 표에서 필요한 내용을 선택해 주세요.',true); }
      }));
    },
    renderExtra(row,container,ctx) {
      mountInquiryThread(row,container,{...ctx,accountId,onAnswered() { ctx.answered?.(); onChanged?.(); },async call(name,args) {
        await beforeWrite?.();
        const {data,error} = await client.rpc(name,args);
        if (error) throw error;
        return data;
      }});
      mountNotes(row,container,ctx);
      container.append(removeButton(row,ctx));
    },
  };

  // Kept at the very end, away from the buttons used every day.
  function removeButton(row,{button,message,removed}) {
    const control = button('문의 지우기',async () => {
      const who = [row.name,row.phone].map(value => value?.trim()).filter(Boolean).join(' ') || '이름과 번호를 안 적은 손님';
      if (!window.confirm(`${who}의 문의를 지울까요?\n\n문의 내용과 주고받은 글, 메모가 모두 지워지고 되돌릴 수 없습니다.`)) return;
      let erased;
      try {
        await beforeWrite?.();
        const {data,error} = await client.rpc('pf_admin_inquiry_delete',{p_id:row.id});
        if (error || typeof data !== 'boolean') throw error || new Error('Unexpected answer');
        erased = data;
      } catch (error) {
        if (saveResultUnknown(error)) {
          onChanged?.();
          await removed('문의가 지워졌는지 확인하지 못했습니다. 목록에서 먼저 확인해 주세요.');
        } else message('문의를 지우지 못했습니다. 다시 눌러 주세요.',true);
        return;
      }
      onChanged?.();
      await removed(erased ? '문의를 지웠습니다.' : '이미 지워진 문의입니다.');
    });
    control.classList.add('board-remove');
    return control;
  }
}

function mountNotes(row,root,{button,isCurrent}) {
  const heading = document.createElement('h3');
  heading.textContent = '우리끼리 메모';
  const privacy = document.createElement('p');
  privacy.textContent = '손님에게는 보이지 않습니다.';
  const records = document.createElement('div');
  const feedback = document.createElement('p');
  feedback.setAttribute('role','status');
  const form = document.createElement('form');
  const label = document.createElement('label');
  label.textContent = '새 메모';
  const input = document.createElement('textarea');
  input.rows = 3;
  input.maxLength = 1000;
  input.required = true;
  label.append(input);
  const save = document.createElement('button');
  save.className = 'board-control board-primary';
  save.textContent = '메모 남기기';
  save.type = 'submit';
  form.append(label,save,feedback);
  root.append(heading,privacy,records,form);
  let revision = 0, shown = [], unsure = null;
  const copies = (notes,text) => notes.filter(note => note.body?.trim() === text).length;
  async function load() {
    const current = ++revision;
    records.textContent = '메모를 불러오는 중입니다.';
    try {
      const response = await listInquiryCommentsAdmin(row.id);
      if (!response.ok) throw new Error('Notes unavailable');
      if (!isCurrent() || current !== revision) return;
      shown = response.data;
      if (shown.length) records.replaceChildren(boardDetailTable(shown.map(note => [date(note.created_at,true),note.body]),'저장한 메모'));
      else records.textContent = '아직 메모가 없습니다.';
      return shown;
    } catch {
      if (!isCurrent() || current !== revision) return;
      records.replaceChildren('메모를 불러오지 못했습니다. ',button('메모 다시 불러오기',load));
    }
  }
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (save.disabled) return;
    const draft = input.value;
    if (!draft.trim()) { feedback.textContent = '메모 내용을 적어 주세요.'; input.focus(); return; }
    save.disabled = true;
    feedback.textContent = '메모를 저장하는 중입니다.';
    const text = draft.trim();
    const finish = () => {
      unsure = null;
      if (input.value === draft) input.value = '';
      feedback.textContent = '메모를 저장했습니다.';
    };
    const unknown = '메모가 저장됐는지 확인하지 못했습니다. 잠시 후 다시 눌러 주세요.';
    let before = copies(shown,text);
    try {
      // The last try may have been saved without an answer: look first, and send again only if it is not there.
      if (unsure?.text === text) {
        before = unsure.before;
        const notes = await load();
        if (!notes) { if (isCurrent()) feedback.textContent = unknown; return; }
        if (copies(notes,text) > before) { finish(); return; }
      }
      unsure = null;
      await createInquiryCommentAdmin(row.id,draft);
      if (!isCurrent()) return;
      finish();
      await load();
    } catch (error) {
      if (!isCurrent()) return;
      const notes = saveResultUnknown(error) ? await load() : shown;
      if (!isCurrent()) return;
      if (!notes) { unsure = {text,before}; feedback.textContent = unknown; }
      else if (saveResultUnknown(error) && copies(notes,text) > before) finish();
      else feedback.textContent = '메모를 저장하지 못했습니다. 다시 눌러 주세요.';
    } finally { save.disabled = false; }
  });
  void load();
}
