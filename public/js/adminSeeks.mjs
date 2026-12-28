import {formatManwon} from '../jamsilsari/js/seekModel.mjs';
import {mountAdminBoard} from './adminBoard.mjs';
import {canManageRequestStatus,requestStatusMenu} from './adminRequestStatus.mjs';
import {SEEK_STATUSES as STATUSES, showSeekListingMatches} from './adminSeekMatchView.mjs';

const MISSING = '안 적음';
const DAY = 86400000;

function valueOrMissing(value) {
  if (Array.isArray(value)) return value.length ? value.join(', ') : MISSING;
  return value === null || value === undefined || value === '' ? MISSING : String(value);
}

function receivedAt(value, full = false) {
  if (!value) return MISSING;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? MISSING : date.toLocaleString('ko-KR',{
    timeZone:'Asia/Seoul',dateStyle:full ? 'long' : 'short',...(full ? {timeStyle:'short'} : {}),
  });
}

function budget(row) {
  const cap = formatManwon(row.budget_manwon);
  const rent = row.transaction_type === '월세' && formatManwon(row.monthly_rent_manwon);
  return [cap,rent && `월 ${rent}`].filter(Boolean).join(', ') || MISSING;
}

function publicationState(row) {
  const willing = Boolean(row.publication_consent_version);
  const approved = row.approved_at && Date.parse(row.approved_at);
  const visible = approved && !row.removed_at && row.status !== 'done' && Date.now()-approved <= 30*DAY;
  if (!willing) return '공개 원하지 않음';
  if (row.removed_at) return '내림';
  if (visible) return '사이트에 보이는 중';
  if (row.approved_at) return '30일 지나 사라짐';
  return '공개 원함, 아직 안 올림';
}

export function mountAdminSeeks(root,api,{loadListings,loadFacts,onChanged} = {}) {
  let mayManageStatusLinks = false;
  let listings;
  const statusLinksReady = canManageRequestStatus(api).then(value => {
    mayManageStatusLinks = value;
  });

  async function loadPage(offset) {
    listings = undefined;
    await statusLinksReady;
    return api.rpc('pf_admin_list_seeks',{p_status:null,p_offset:offset,p_id:null});
  }

  async function loadOne(id) {
    listings = undefined;
    await statusLinksReady;
    const rows = await api.rpc('pf_admin_list_seeks',{p_status:null,p_offset:0,p_id:id});
    return rows[0] ?? null;
  }

  async function mutate(row,action,{refresh,message}) {
    try {
      await api.rpc('pf_admin_update_seek',{p_id:row.id,p_action:action});
      onChanged?.();
      await refresh();
      return true;
    } catch {
      message('변경하지 못했습니다. 다시 시도해 주세요.',true);
      return false;
    }
  }

  return mountAdminBoard(root,{
    title:'집 구하는 손님',
    route:'seek-request',
    statuses:STATUSES,
    newStatus:'new',
    columns:[
      ['trade','거래',row => valueOrMissing(row.transaction_type)],
      ['title','찾는 곳',row => valueOrMissing(row.places)],
      ['budget','예산',budget],
      ['rooms','방',row => valueOrMissing(row.rooms)],
      ['move','입주',row => valueOrMissing(row.move_in)],
      ['name','이름',row => valueOrMissing(row.name)],
      ['date','날짜',row => receivedAt(row.created_at)],
      ['status','상태',row => STATUSES[row.status] || '상태 미확인'],
    ],
    loadPage,
    loadOne,
    trade:row => row.transaction_type,
    searchFields:[
      row => row.transaction_type,
      row => Array.isArray(row.places) ? row.places.join(', ') : row.places,
      row => row.name,
      row => row.phone,
      row => row.budget_manwon,
      row => row.monthly_rent_manwon,
      row => row.rooms,
      row => row.move_in,
      row => Array.isArray(row.needs) ? row.needs.join(', ') : row.needs,
      budget,
    ],
    detailTitle:row => valueOrMissing(row.places),
    detailFields:row => {
      return [
        ['이름',valueOrMissing(row.name)],
        ['전화번호',valueOrMissing(row.phone)],
        ['거래',valueOrMissing(row.transaction_type)],
        ['찾는 곳',valueOrMissing(row.places)],
        ['예산',budget(row)],
        ['방 수',valueOrMissing(row.rooms)],
        ['입주 시기',valueOrMissing(row.move_in)],
        ['꼭 필요한 것',valueOrMissing(row.needs)],
        ['공개',publicationState(row)],
        ['받은 날',receivedAt(row.created_at,true)],
        ['본인 종료',row.ended_by_self ? '본인이 종료함' : '아님'],
      ];
    },
    phone:row => row.phone,
    renderActions(row,bar,ctx) {
      const {refresh,message,button,select} = ctx;
      const willing = Boolean(row.publication_consent_version);
      const status = select(STATUSES,row.status,'진행 상태');
      status.addEventListener('change',async () => {
        if (status.value === 'done' && willing && !row.removed_at &&
            !window.confirm('끝남으로 바꾸면 사이트에서 내려가고 다시 올릴 수 없습니다. 바꿀까요?')) {
          status.value = row.status;
          return;
        }
        status.disabled = true;
        if (!await mutate(row,status.value,{refresh,message})) {
          status.value = row.status;
          status.disabled = false;
        }
      });
      bar.append(status);

      if (willing && !row.removed_at && row.status !== 'done') {
        if (!row.approved_at) {
          bar.append(button('사이트에 올리기',() => mutate(row,'publish',{refresh,message}),true));
        }
        const label = row.approved_at ? '내리기' : '올리지 않기';
        bar.append(button(label,() => {
          if (window.confirm('이 조건은 다시 올릴 수 없게 됩니다. 계속할까요?')) {
            return mutate(row,'remove',{refresh,message});
          }
        }));
      }
      if (mayManageStatusLinks) bar.append(requestStatusMenu(api,'seek',row.id));
    },
    renderExtra(row,container,{isCurrent} = {}) {
      if (!loadListings) return;
      const matches = document.createElement('div');
      const current = () => matches.isConnected &&
        (typeof isCurrent === 'function' ? isCurrent() : isCurrent !== false);
      matches.className = 'admin-seek-match';
      container.append(matches);
      if (row.status === 'done') {
        const empty = document.createElement('p');
        empty.textContent = '맞는 매물 없음';
        matches.append(empty);
        return;
      }
      matches.textContent = '매물 확인 중…';
      listings ??= Promise.resolve().then(() => loadListings());
      listings.then(items => {
        if (current()) showSeekListingMatches(matches,row,items,loadFacts);
      }).catch(() => {
        if (current()) matches.textContent = '맞는 매물을 확인하지 못했습니다.';
      });
    },
  });
}
