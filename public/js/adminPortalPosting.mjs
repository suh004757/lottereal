import {adTexts, OFFICE, publicText} from './adminAdText.mjs';
import {loadPortalPhotos, photoZip} from './adminPortalPhotos.mjs';
import {saveResultUnknown} from './adminBoard.mjs';

export const PORTALS = Object.freeze({
  zigbang: {name:'직방', site:'https://ceo.zigbang.com/intro'},
  dabang: {name:'다방', site:'https://pro.dabangapp.com/'},
  naver: {name:'네이버부동산', site:'https://landad.naver.com/'},
});
const states = {posted:'올렸어요',update:'고쳐야 해요',remove:'내려야 해요',removed:'내렸어요'};
const referenceHosts = {
  zigbang:['ceo.zigbang.com','www.zigbang.com'],
  dabang:['pro.dabangapp.com','www.dabangapp.com'],
  naver:['landad.naver.com','m.land.naver.com','new.land.naver.com'],
};
const types = {sale:'매매',jeonse:'전세',monthly:'월세','매매':'매매','전세':'전세','월세':'월세'};
const present = v => typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
const number = (v, unit, allowNegative = false) => {
  const text = present(v);
  return (allowNegative ? /^-?\d+(?:\.\d+)?$/ : /^\d+(?:\.\d+)?$/).test(text) ? `${text}${unit}` : '';
};
export function hiddenLineCount(item, joint = null) {
  const lines = value => present(value).normalize('NFKC').split(/\r?\n/).filter(line => line.trim()).length;
  return [item.title,item.description].reduce((sum,value) => sum + lines(value) - lines(publicText(value,item,joint)),0);
}

export function portalCopyFields(item, terms = {}, joint = null) {
  const safe = value => publicText(value,item,joint);
  const type = types[item.property_type] || '';
  const money = v => number(v,'만원');
  const floor = number(terms.floor,'층',true);
  const total = number(terms.total_floors,'층');
  const move = present(terms.move_in ?? joint?.move_in);
  const basis = ['정액 관리비','사용량에 따라 부과','관리비 없음'].includes(terms.fee_basis) ? terms.fee_basis : '';
  return [
    ['제목',safe(item.title)],['거래 종류',type],
    ...(type === '매매' ? [['매매가',money(item.price)]] : type === '전세' ? [['전세금',money(item.deposit ?? item.price)]] : type === '월세' ? [['보증금',money(item.deposit)],['월세',money(item.monthly_rent ?? item.price)]] : [['금액','']]),
    ['전용면적',number(terms.area ?? joint?.area,'㎡')],['해당 층',floor],['총층수',total],
    ['방 수',number(terms.rooms,'개')],['입주 가능일',/^(?:즉시(?:\s*입주)?|\d{4}-\d{2}-\d{2}|협의)$/.test(move) ? move : ''],
    ['관리비',[money(terms.fee),basis].filter(Boolean).join(', ')],['설명',safe(item.description)],...OFFICE,
  ];
}

export function validPortalUrl(key, value) {
  if (!value) return true;
  return Object.hasOwn(referenceHosts,key) && value.length <= 2048 &&
    /^https:\/\/[^/?#\\]+(?:\/[^\s#?\\]*)?(?:\?[^\s#\\]*)?$/.test(value) &&
    referenceHosts[key].includes(value.match(/^https:\/\/([^/?#]+)/)?.[1]);
}

export function mountAdminPortalPosting({rpc, loadDetails, findListing, onChanged}) {
  const el = (tag, text = '', css = '') => Object.assign(document.createElement(tag),{textContent:text,className:css});
  const button = (text, action) => {
    const node = el('button',text,'admin-btn admin-btn--ghost'); node.type = 'button';
    node.addEventListener('click',action); return node;
  };
  const link = (text, url) => Object.assign(el('a',text,'admin-btn admin-btn--ghost'),{
    href:url,target:'_blank',rel:'noopener noreferrer',referrerPolicy:'no-referrer',
  });
  const dialog = el('dialog','','admin-portal');
  dialog.setAttribute('aria-labelledby','admin-portal-title');
  const header = el('header','','admin-portal-bar');
  const heading = el('h2'); heading.id = 'admin-portal-title'; heading.tabIndex = -1;
  const content = el('div');
  const status = el('p','','admin-portal-status'); status.setAttribute('role','status');
  const close = button('닫기',() => dialog.close());
  header.append(heading,close); dialog.append(header,status,content); document.body.append(dialog);
  let version = 0;
  dialog.addEventListener('close',() => {version++; content.replaceChildren(); status.textContent = '';});
  const list = id => rpc('admin_list_portal_postings',{p_listing_id:id ?? null}).then(rows => {
    if (!Array.isArray(rows)) throw new Error('Unknown portal status');
    return rows;
  });
  const say = text => { status.textContent = text; };
  function begin(title, render) {
    const token = ++version;
    heading.textContent = title; content.replaceChildren(); say('불러오는 중…');
    if (!dialog.open) dialog.showModal();
    heading.focus();
    const current = () => token === version && dialog.open;
    void render(current).catch(() => {
      if (!current()) return;
      say('정보를 불러오지 못했습니다. 다시 확인해 주세요.');
      content.append(button('다시 시도',() => begin(title,render)));
    });
  }
  async function copy(text, current) {
    try {
      await navigator.clipboard.writeText(text);
      if (current()) say('복사했어요. 올릴 곳에 붙여 넣으세요.');
    } catch {
      if (!current()) return;
      const field = el('textarea'); field.value = text; field.readOnly = true;
      field.setAttribute('aria-label','직접 복사할 내용');
      status.replaceChildren('자동으로 복사하지 못했습니다. 아래 글을 직접 복사하세요.',field);
      field.focus(); field.select();
    }
  }
  function help() {
    const guide = el('details'); guide.append(el('summary','도움말'));
    guide.append(el('p','1. 입력 필요 항목은 우리 매물에서 확인하고 채우세요. 제목과 설명에 손님 정보나 상세 동·호수가 없는지 보세요.'),
      el('p','2. 내용을 복사하고 사진을 받아 각 중개사 사이트에서 직접 광고를 등록하세요. 네이버는 이용 중인 매물 전송 대행사를 확인하세요.'),
      el('p','3. 등록했으면 올렸어요를 누르세요. 매물번호나 링크는 안 적어도 됩니다.'),
      el('p','4. 오늘 할 일에 나오면 해당 사이트에서 먼저 고치거나 내린 뒤 처리 결과를 기록하세요.'),
      el('p','이 화면은 로그인하거나 대신 광고를 올리지 않습니다. 공동중개는 다른 사이트에 올려도 되는지 먼저 확인하세요.'));
    return guide;
  }
  function photoSection(images, current) {
    const section = el('details'); section.append(el('summary',`매물 사진 (${images.length}장)`));
    if (!images.length) {section.append(el('p','저장된 사진이 없습니다.')); return section;}
    const actions = el('div','','admin-portal-bar');
    async function download(btn, urls, index) {
      btn.disabled = true;
      try {
        const files = await loadPortalPhotos(urls);
        const blob = index === null ? photoZip(await Promise.all(files.map(async f => ({name:f.name,bytes:new Uint8Array(await f.blob.arrayBuffer())})))) : files[0].blob;
        if (!current()) return;
        const objectUrl = URL.createObjectURL(blob);
        const anchor = Object.assign(el('a'),{href:objectUrl,download:index === null ? 'listing-photos.zip' : files[0].name.replace('photo-1',`photo-${index+1}`)});
        dialog.append(anchor); anchor.click(); anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl),30000);
        say('사진을 내려받았어요.');
      } catch { if (current()) say('사진을 내려받지 못했습니다. 사진을 하나씩 다시 받아 보세요.'); }
      finally { btn.disabled = false; }
    }
    actions.append(button('사진 모두 받기 (ZIP)',e => download(e.currentTarget,images,null)));
    images.forEach((url,i) => actions.append(button(`사진 ${i+1} 받기`,e => download(e.currentTarget,[url],i))));
    section.append(el('p','사진에 상세 동·호수나 개인정보가 보이지 않는지 확인하세요.'),actions);
    return section;
  }
  const writing = new Set();
  const unconfirmed = new Map();
  async function recorded({row, action, args}) {
    const latest = (await list(row.listing_id)).find(entry => entry.portal === row.portal);
    if (action === 'removed') return latest?.state === 'removed';
    if (action === 'updated') return latest?.state === 'posted';
    return Boolean(latest?.posted_at && latest.posted_at !== row.posted_at &&
      (!args.p_listing_number || latest.listing_number === args.p_listing_number) &&
      (!args.p_listing_url || latest.listing_url === args.p_listing_url));
  }
  function saveButton(label, row, action, current, reload, permission, form) {
    const key = `${row.listing_id}:${row.portal}`;
    let busy = false;
    const save = button(label, async e => {
      const btn = e.currentTarget;
      if (!current() || busy || (permission && !permission.checked)) return;
      if (writing.has(key)) {say('기록을 확인하는 중입니다. 잠시 후 다시 눌러 주세요.'); return;}
      const values = form ? new FormData(form) : null;
      const listingUrl = String(values?.get('listing_url') || '').trim();
      if (!validPortalUrl(row.portal,listingUrl)) {say('해당 회사의 HTTPS 주소만 적을 수 있습니다.'); return;}
      const args = {p_listing_id:row.listing_id,p_portal:row.portal,p_action:action,
        p_listing_number:String(values?.get('listing_number') || '').trim() || null,p_listing_url:listingUrl || null,
        p_joint_confirmed:Boolean(permission?.checked)};
      const controls = [...btn.closest('section').querySelectorAll('button, input')].filter(node => !node.disabled);
      const unknown = '기록됐는지 확인하지 못했습니다. 다시 누르면 목록부터 확인합니다.';
      const failed = '기록하지 못했습니다. 다시 눌러 주세요.';
      const complete = () => {
        onChanged?.();
        if (current()) reload();
      };
      writing.add(key);
      busy = true;
      controls.forEach(node => {node.disabled = true;});
      say('기록하는 중입니다.');
      try {
        const pending = unconfirmed.get(key);
        if (pending) {
          let saved;
          try {saved = await recorded(pending);}
          catch {if (current()) say(unknown); return;}
          if (saved) {unconfirmed.delete(key); complete(); return;}
          if (!current() || (permission && !permission.checked)) return;
        }
        try {
          await rpc('admin_save_portal_posting',args);
        } catch (error) {
          if (!saveResultUnknown(error)) {if (current()) say(failed); return;}
          const entry = {row,action,args};
          unconfirmed.set(key,entry);
          let saved;
          try {saved = await recorded(entry);}
          catch {if (current()) say(unknown); return;}
          if (!saved) {if (current()) say(failed); return;}
        }
        unconfirmed.delete(key);
        complete();
      } finally {
        writing.delete(key);
        busy = false;
        controls.forEach(node => {node.disabled = false;});
        if (permission) save.disabled = !permission.checked;
      }
    });
    if (permission) {
      save.disabled = !permission.checked;
      permission.addEventListener('change',() => {save.disabled = busy || !permission.checked;});
    }
    return save;
  }
  function rowView(row, {current,reload,permission,canPost,copyFields,reminder,openDetails}) {
    const portal = PORTALS[row.portal];
    const section = el('section','','admin-portal-row');
    const top = el('div','','admin-portal-bar');
    top.append(el('h3',portal.name),el('strong',states[row.state] || '아직 안 올렸어요'));
    section.append(top);
    if (row.posted_at) section.append(el('p',`올린 날 ${new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium'}).format(new Date(row.posted_at))}`));
    if (reminder) section.append(el('p',reminder));
    if (row.listing_number) section.append(el('p',`매물번호 ${row.listing_number}`));
    const actions = el('div','','admin-portal-bar');
    if (copyFields) actions.append(button('광고 글 복사',() => copyFields(row.portal === 'naver' ? 'naver' : 'portal')));
    actions.append(link('중개사 사이트 열기',portal.site));
    if (row.listing_url && validPortalUrl(row.portal,row.listing_url)) actions.append(link('기록한 링크 열기',row.listing_url));
    if (openDetails) actions.append(button('매물 내용 보기',openDetails));
    section.append(actions);
    if (['posted','update','remove'].includes(row.state)) {
      actions.append(saveButton(row.state === 'remove' ? '내렸어요' : '내렸어요',row,'removed',current,reload));
    }
    if (canPost && (!row.state || row.state === 'removed' || row.state === 'update')) {
      const form = el('form','','admin-portal-form');
      form.addEventListener('submit',e => e.preventDefault());
      if (row.state !== 'update') {
        for (const [name,label,length] of [['listing_number','매물번호 (선택)',100],['listing_url','매물 링크 (선택)',2048]]) {
          const wrapper = el('label',label);
          const input = Object.assign(el('input'),{name,maxLength:length,autocomplete:'off',type:name === 'listing_url' ? 'url' : 'text'});
          wrapper.append(input); form.append(wrapper);
        }
      }
      const update = row.state === 'update';
      const save = saveButton(update ? '고쳤어요' : '올렸어요',row,update ? 'updated' : 'posted',current,reload,permission,form);
      form.append(save); section.append(form);
    }
    return section;
  }
  // One text per place. Staff may change it here; only the copied text changes, never the listing.
  function adSection(item, terms, joint, {reviewLabel,checked,current}) {
    const shown = item.visibility === '잠실살이' && !item.closed_at && !item.admin_deleted_at;
    const {texts,missing} = adTexts(item,terms,joint,{link:shown ? `https://lottes.co.kr/jamsilsari/listing.html?id=${encodeURIComponent(item.id)}` : ''});
    const section = el('section','','admin-portal-ad');
    const tabs = el('div','','admin-portal-bar');
    tabs.setAttribute('role','group'); tabs.setAttribute('aria-label','광고 글 종류');
    const field = el('textarea'); field.rows = 12; field.setAttribute('aria-label','광고 글');
    let kind = 'portal';
    const choices = [['portal','직방·다방'],['naver','네이버'],['kakao','손님 카톡']].map(([key,label]) => {
      const node = button(label,() => show(key)); node.dataset.kind = key; return node;
    });
    function show(key) {
      kind = key; field.value = texts[key];
      choices.forEach(node => node.setAttribute('aria-pressed',String(node.dataset.kind === key)));
    }
    field.addEventListener('input',() => {texts[kind] = field.value;});
    tabs.append(...choices); section.append(el('h3','광고 글'),tabs);
    if (missing.length) section.append(el('p',`입력 필요: ${missing.join(', ')}. 매물을 수정해 채우면 글에도 들어갑니다.`));
    const hidden = hiddenLineCount(item,joint);
    if (hidden) section.append(el('p',`손님 정보나 상세 주소로 보이는 ${hidden}줄은 뺐어요. 필요한 내용이면 직접 적어 주세요.`));
    const copyAd = button('글 복사',() => {if (checked()) void copy(field.value,current);});
    copyAd.className = 'admin-primary';
    section.append(field,reviewLabel,copyAd);
    show('portal');
    return {section,copyFor(key) {show(key); if (checked()) void copy(texts[key],current);}};
  }
  function open(item) {
    begin('다른 곳에도 올리기',async current => {
      const [rows,details] = await Promise.all([list(item.id),loadDetails(item.id)]);
      if (!current()) return;
      say('');
      const {terms,joint} = details;
      const fields = portalCopyFields(item,terms,joint);
      const review = Object.assign(el('input'),{type:'checkbox'});
      const reviewLabel = el('label','','admin-portal-check');
      reviewLabel.append(review,el('span','글에 상세 동·호수, 손님 정보, 준 부동산 이름이 없는지 확인했어요.'));
      const checked = () => {
        if (review.checked) return true;
        review.focus(); say('복사하기 전에 글을 읽어 보고 확인 칸을 눌러 주세요.'); return false;
      };
      const ad = adSection(item,terms,joint,{reviewLabel,checked,current});
      const copyBox = el('details'); copyBox.append(el('summary','칸마다 따로 복사하기'));
      const fieldList = el('dl','','admin-portal-fields');
      for (const [name,value] of fields) {
        if (!value) continue;
        const data = el('dd');
        data.append(el('span',value),button(`${name} 복사`,() => {
          if (['제목','설명'].includes(name) && !checked()) return;
          void copy(value,current);
        }));
        fieldList.append(el('dt',name),data);
      }
      copyBox.append(fieldList);
      const permission = Object.assign(el('input'),{type:'checkbox'});
      const permissionLabel = el('label','','admin-portal-check');
      if (joint) permissionLabel.append(permission,el('span','다른 곳에 올려도 되는지 집주인과 준 부동산에 확인하세요. 확인했어요.'));
      else permissionLabel.append(permission,el('span','다른 곳에 광고해도 되는 매물인지 확인했어요.'));
      const canPost = !item.admin_deleted_at && !item.closed_at;
      const images = ((!joint || joint.photo_allowed) && Array.isArray(item.images) ? item.images : []).filter(url => {
        try {const parsed = new URL(url,location.href); return (parsed.protocol === 'https:' || parsed.origin === location.origin) && !parsed.username && !parsed.password;}
        catch {return false;}
      });
      content.append(el('p','광고 등록·수정·내리기는 해당 사이트에서 직접 해 주세요.'),ad.section);
      if (canPost) content.append(permissionLabel);
      for (const portal of Object.keys(PORTALS)) {
        const row = rows.find(entry => entry.portal === portal) || {portal,listing_id:item.id};
        content.append(rowView(row,{current,reload:() => open(item),permission,canPost,copyFields:ad.copyFor}));
      }
      content.append(photoSection(images,current),copyBox,help());
    });
  }
  function openReminders(state) {
    begin(states[state],async current => {
      const rows = (await list()).filter(row => row.state === state && Object.hasOwn(PORTALS,row.portal));
      if (!current()) return;
      say(rows.length ? `${rows.length}건` : '남은 일이 없어요.');
      for (const row of rows) {
        const item = findListing?.(row.listing_id);
        content.append(rowView(row,{current,reload:() => openReminders(state),permission:null,canPost:false,
          reminder:item?.title || `매물 기록 ${String(row.listing_id).slice(0,8)}`,
          openDetails:item && state === 'update' ? () => open(item) : null}));
      }
    });
  }
  return {open,openReminders,list};
}
