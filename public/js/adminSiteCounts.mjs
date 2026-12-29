const events = {visit:'방문',listing:'매물 봄',price:'시세 봄',seek_open:'집 구하기 엶',owner_open:'집 내놓기 엶',phone:'전화 누름'};
const sources = {google:'구글',naver:'네이버',zigbang:'직방',kakao:'카카오',price:'우리 시세',site:'우리 사이트',other:'기타',direct:'직접 방문'};
const requests = {seek:'집 구하기',owner:'집 내놓기',viewing:'집 보기'};
const seekSources = {zigbang:'직방',villa:'빌라 시세',apt:'아파트 시세'};
const number = n => Number(n || 0).toLocaleString('ko-KR');
const pair = (counts,...names) => ['current','previous'].map(key => names.reduce((n,name) => n + Number(counts?.[name]?.[key] || 0),0));
const labeled = (labels,counts) => Object.entries(labels).map(([key,label]) => [label,...pair(counts,key)]);

export function siteCountsPanel(api,el,button) {
  const panel = el('section','',{class:'pf-site-counts','aria-label':'손님이 어디까지 왔나'});
  const controls = el('div','',{class:'pf-site-counts-period',role:'group','aria-label':'집계 기간'});
  const status = el('p','',{role:'status'});
  const content = el('div');
  function table(title, headers, rows) {
    const node = el('table'), head = el('thead'), labels = el('tr'), body = el('tbody');
    labels.append(...[...headers,'이번 기간','앞 기간'].map(text => el('th',text,{scope:'col'})));
    head.append(labels);
    for (const [label,...values] of rows) {
      const row = el('tr');
      row.append(el('th',label,{scope:'row'}),...values.map(value => el('td',typeof value === 'number' ? number(value) : value)));
      body.append(row);
    }
    node.append(el('caption',title),head,body);
    return node;
  }
  function render(data) {
    if (!data?.events || !data.requests || !data.sources || !Array.isArray(data.listings) || !data.seek_sources || !data.goal) throw Error('Invalid counts');
    const sourceRows = Object.entries(sources).flatMap(([key,label]) => labeled(events,data.sources[key])
      .filter(([,now,before]) => now || before).map(row => [label,...row]));
    const seekRows = labeled(seekSources,data.seek_sources);
    const stages = [['방문',...pair(data.events,'visit')],['매물 봄',...pair(data.events,'listing')],
      ['신청 화면 엶',...pair(data.events,'seek_open','owner_open')],['전화 누름',...pair(data.events,'phone')],
      ['신청함',...pair(data.requests,...Object.keys(requests))]];
    const {listings,goal} = data;
    status.textContent = !sourceRows.length && ![...stages,...seekRows].some(([,a,b]) => a || b)
      ? '아직 이 기간에 집계된 숫자가 없습니다.' : '';
    content.append(table('손님이 한 일',['단계'],stages),
      table('신청 종류',['종류'],labeled(requests,data.requests)),
      sourceRows.length ? table('들어온 길',['들어온 길','한 일'],sourceRows) : el('p','아직 들어온 길 기록이 없습니다.'),
      listings.length ? table('많이 본 매물 (최대 10개)',['매물 번호'],listings.map(row => [row.listing_number || `${row.listing_id.slice(0,8)}…`,Number(row.current),Number(row.previous)])) : el('p','이번 기간에 본 매물이 없습니다.'),
      table('들어온 길이 확인된 집 구하기 신청',['들어온 길'],seekRows),
      el('h3','90일 목표 (2027-03-28까지)'),
      el('p',`유효 신청 ${number(goal.applications)} / 10건, 공개 매물 ${number(goal.listings)} / 3건, 집 보기 ${number(goal.viewings)} / 2건`),
      el('p','공개 매물은 새로 의뢰받아 올린 매물만 셉니다. 직방에서 옮겨 온 매물은 빠집니다.'));
  }
  let version = 0;
  const periods = [7,28];
  const buttons = periods.map(days => button(`최근 ${days}일`,() => void load(days)));
  async function load(days) {
    const current = ++version;
    buttons.forEach((node,i) => node.setAttribute('aria-pressed',String(days === periods[i])));
    status.textContent = '숫자를 불러오는 중입니다.';
    content.replaceChildren();
    try {
      const data = await api.rpc('pf_admin_site_counts',{p_days:days});
      if (current === version) render(data);
    } catch {
      if (current === version) status.textContent = '숫자를 불러오지 못했습니다. 기간 버튼을 눌러 다시 시도하세요.';
    }
  }
  // Usually empty: the first visit of a new day replaces yesterday's values.
  const marks = el('div');
  async function checkMarks(clear = false) {
    try {
      const left = await api.rpc('pf_admin_site_marks',clear ? {p_clear:true} : {});
      marks.replaceChildren(...(left === 1 ? [
        el('p','중복 방문을 확인하려고 어제 쓴 값이 남아 있습니다. 더는 필요 없으니 지워 주세요. 방문 숫자는 그대로 남습니다.'),
        button('어제 구분값 지우기',() => void checkMarks(true)),
      ] : clear ? [el('p','어제 구분값을 지웠습니다.',{role:'status'})] : []));
    } catch (error) {
      if (clear || !['PGRST202','42883'].includes(error?.code)) marks.replaceChildren(
        el('p',clear ? '지우지 못했습니다.' : '어제 구분값이 남았는지 확인하지 못했습니다.',{role:'status'}),button('다시 시도',() => void checkMarks(clear)));
    }
  }
  controls.append(...buttons);
  panel.append(el('h2','손님이 어디까지 왔나'),controls,
    el('p','하루에 같은 사람은 같은 행동을 한 번만 세며, 며칠에 걸쳐 온 사람은 날마다 한 번씩 더해집니다.'),
    el('p','“필수 기능만”을 누른 손님은 세지 않으므로 실제 방문은 이보다 많을 수 있습니다. 신청 수는 모든 신청을 셉니다.'),
    el('p','오늘을 포함한 서울 날짜 기준입니다.'),status,marks,content);
  void load(7);
  void checkMarks();
  return panel;
}
