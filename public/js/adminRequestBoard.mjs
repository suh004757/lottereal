import {formatManwonAmount} from './utils/propertyPrice.mjs';
import {mountAdminBoard} from './adminBoard.mjs';
import {mountRequestCheckpoint} from './adminRequestCheckpoint.mjs';
import {canManageRequestStatus,requestStatusMenu} from './adminRequestStatus.mjs';

const statuses = {
  new: '새 요청',
  reviewing: '검토 중',
  published: '게시됨',
  rejected: '닫힘',
};
const missing = '안 적음';
const pageSize = 50;

function shown(value) {
  if (value === null || value === undefined || String(value).trim() === '') return missing;
  return String(value);
}

function money(value) {
  return value === null || value === undefined || value === ''
    ? missing
    : formatManwonAmount(value) || '0원';
}

function receivedAt(value, full = false) {
  if (!value) return missing;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('ko-KR', {timeZone:'Asia/Seoul',dateStyle:full ? 'long' : 'short',...(full ? {timeStyle:'short'} : {})})
    : missing;
}

export function mountAdminListingRequestsBoard(root, {api, openRequest, requestDraft, count, includeIntake = false, onSaved} = {}) {
  let statusLinks = false;
  const statusLinksReady = canManageRequestStatus(api).then(value => { statusLinks = value; });

  async function loadPage(offset) {
    await statusLinksReady;
    if (offset === 0 && !await api.readiness()) throw new Error('Requests unavailable');
    return api.list(db => db.rpc('admin_list_listing_requests', {status_filter:null})
      .order('created_at', {ascending:false}).order('id').range(offset, offset + pageSize - 1));
  }

  async function loadOne(id) {
    await statusLinksReady;
    if (!await api.readiness()) throw new Error('Requests unavailable');
    const record = await api.list(db => db.rpc('admin_list_listing_requests', {status_filter:null})
      .eq('id', id).maybeSingle());
    return record?.id === id ? record : null;
  }

  async function updateCount() {
    if (!count || !includeIntake) return;
    count.hidden = false;
    const [newCountResult, intakeCount] = await Promise.all([
      api.list(async db => {
        const {count: total, error} = await db.rpc('admin_list_listing_requests', {status_filter:'new'}, {count:'exact', head:true});
        return {data:{total},error};
      }).catch(() => null),
      includeIntake
        ? api.rpc('admin_count_new_intake_items').catch(() => null)
        : Promise.resolve(null),
    ]);
    const newCount = newCountResult?.total;
    const requestText = Number.isInteger(newCount) ? `${newCount}건` : '미확인';
    const intakeText = includeIntake && Number.isSafeInteger(intakeCount) && intakeCount >= 0
      ? `${intakeCount}건`
      : '불러오지 못함';
    count.textContent = includeIntake ? `새 요청 ${requestText}, 전화 및 방문 접수 ${intakeText}` : '';
    count.hidden = !includeIntake;
  }

  const board = mountAdminBoard(root, {
    title:'집 내놓기 요청',
    route:'listing-request',
    statuses,
    newStatus:'new',
    columns:[
      ['trade','거래',row => shown(row.transaction_type)],
      ['title','주소',row => shown(row.address_text || row.district)],
      ['price','가격',row => [row.price_manwon != null && money(row.price_manwon),row.deposit_manwon != null && `보증금 ${money(row.deposit_manwon)}`,row.monthly_rent_manwon != null && `월 ${money(row.monthly_rent_manwon)}`].filter(Boolean).join(', ')],
      ['info','집 정보',row => row.property_type],
      ['name','이름',row => shown(row.owner_name)],
      ['date','날짜',row => receivedAt(row.created_at)],
      ['status','상태',row => statuses[row.status] || '상태 미확인'],
    ],
    loadPage,
    loadOne,
    trade:row => row.transaction_type,
    searchFields:[
      row => row.address_text,
      row => row.district,
      row => row.complex_name,
      row => row.owner_name,
      row => row.owner_phone,
      row => row.description,
    ],
    detailTitle:row => shown(row.address_text || row.district),
    detailFields:row => [
      ['주소',shown(row.address_text || row.district)],
      ['선택한 단지',shown(row.complex_name)],
      ['집 종류',shown(row.property_type)],
      ['신청인 구분',shown(row.owner_role)],
      ['이름',shown(row.owner_name)],
      ['전화번호',shown(row.owner_phone)],
      ['거래',shown(row.transaction_type)],
      ['가격',money(row.price_manwon)],
      ['보증금',money(row.deposit_manwon)],
      ['월 임대료',money(row.monthly_rent_manwon)],
      ['받은 날',receivedAt(row.created_at,true)],
      ['상태',statuses[row.status]],
      ['전할 내용',shown(row.description)],
      ['닫은 이유',shown(row.reject_reason)],
    ],
    phone:row => row.owner_phone || '',
    renderActions(row, bar, {refresh,message,button}) {
      const act = async (task, success) => {
        try {
          await task();
          message(success);
          await Promise.all([refresh(), updateCount()]);
        } catch {
          message('저장됐는지 확인하지 못했습니다. 다시 누르기 전에 목록을 먼저 확인하세요.', true);
        }
      };
      if (row.status === 'new') bar.append(button('확인 시작', () => act(
        () => api.rpc('admin_set_listing_request_status', {request_id:row.id,new_status:'reviewing',reason:null}),
        '확인을 시작했습니다.'
      ), true));
      if (['new','reviewing'].includes(row.status)) {
        bar.append(button('매물로 만들기', () => openRequest({id:row.id,ownerRole:row.owner_role,draft:requestDraft(row)})));
        const reason = document.createElement('input');
        reason.type = 'text';
        reason.className = 'board-control';
        reason.maxLength = 300;
        reason.placeholder = '닫는 이유';
        reason.setAttribute('aria-label','닫는 이유');
        bar.append(reason, button('요청 닫기', () => {
          const value = reason.value.trim();
          if (!value) { message('닫는 이유를 입력해 주세요.', true); reason.focus(); return; }
          return act(() => api.rpc('admin_set_listing_request_status', {request_id:row.id,new_status:'rejected',reason:value}), '요청을 닫았습니다.');
        }));
      }
      if (statusLinks && row.source === 'platform-request') bar.append(requestStatusMenu(api,'owner',row.id));
    },
    renderExtra(row, container) {
      if (row.source === 'platform-request' && ['new','reviewing'].includes(row.status)) mountRequestCheckpoint(container, api, 'owner', row.id, {onSaved});
    },
  });

  return {
    async activate(id = '', status = undefined) {
      await Promise.all([board.activate(id, status), updateCount()]);
    },
    async refresh() {
      await Promise.all([board.refresh(), updateCount()]);
    },
  };
}
