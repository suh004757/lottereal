import {mountAdminBoard} from './adminBoard.mjs';

const SIZE = 50;
const KINDS = {inquiry:'문의',seek:'집 구함'};
const waiting = row => ['unread','new'].includes(row.status);

async function readAll(load) {
  const rows = [];
  for (let offset = 0;; offset += SIZE) {
    const batch = await load(offset);
    if (!Array.isArray(batch)) throw new Error('Unexpected customer page');
    rows.push(...batch);
    if (batch.length < SIZE) return rows;
  }
}

// Everyone who wrote to us is one list, newest first. Each row keeps its own buttons and details.
export function mountAdminCustomers(root,sources) {
  const of = row => sources[row.customer_kind];
  const tag = (kind,row) => ({...row,customer_kind:kind});
  let all = [], missing = false;

  async function loadPage(offset) {
    if (!offset) {
      const [inquiries,seeks] = await Promise.allSettled([readAll(sources.inquiry.loadPage),readAll(sources.seek.loadPage)]);
      if (inquiries.status === 'rejected') throw inquiries.reason;
      missing = seeks.status === 'rejected';
      all = [...inquiries.value.map(row => tag('inquiry',row)),...(seeks.value ?? []).map(row => tag('seek',row))]
        .sort((a,b) => (Date.parse(b.created_at) || 0)-(Date.parse(a.created_at) || 0));
    }
    return all.slice(offset,offset+SIZE);
  }

  async function loadOne(id) {
    // A row already on the list says where it came from; a link from an alert does not.
    const known = all.find(row => String(row.id).toLowerCase() === id)?.customer_kind;
    const places = known ? [[known,sources[known]]] : Object.entries(sources);
    const results = await Promise.allSettled(places.map(async ([kind,source]) => {
      const row = await source.loadOne(id);
      return row ? tag(kind,row) : null;
    }));
    const found = results.find(result => result.value)?.value;
    if (found) return found;
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    return null;
  }

  const call = name => row => of(row)[name](row);
  return mountAdminBoard(root,{
    title:'손님',route:'site-inquiry',routeOf:row => row.customer_kind === 'seek' ? 'seek-request' : 'site-inquiry',
    statuses:{...sources.inquiry.statuses,...sources.seek.statuses},
    newLabel:'새로 온 것',isNew:waiting,
    statusFilters:{unread:'새로 온 것',inquiry:'문의만',seek:'집 구하는 손님만'},
    statusMatches:(row,value) => value === 'unread' ? waiting(row) : row.customer_kind === value,
    warning:() => missing ? '. 집 구하는 손님은 불러오지 못했습니다. 다시 불러오기를 눌러 주세요.' : '',
    columns:[['index','번호'],['kind','구분',row => KINDS[row.customer_kind]],['trade','거래'],['title','내용',call('title')],
      ['name','이름',row => row.name],['phone','전화번호',row => row.phone],['date','날짜',call('date')],['status','상태']],
    loadPage,loadOne,trade:call('trade'),
    searchFields:[row => of(row).searchFields.map(get => get(row) ?? '').join('\n')],
    detailTitle:call('title'),detailFields:call('detailFields'),phone:row => row.phone,
    bulk:{...sources.inquiry.bulk,can:row => row.customer_kind === 'inquiry'},
    renderActions:(row,...rest) => of(row).renderActions(row,...rest),
    renderExtra:(row,...rest) => of(row).renderExtra(row,...rest),
  });
}
