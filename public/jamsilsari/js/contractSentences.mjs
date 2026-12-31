// The semantic reader shares token parsers with the coordinate reader, not its assignments.
const heading=/^[※*■□◆●▶]*(?:제\d+조[.:]?|\d+[.)])?[\[【(]?(?:특약(?:사항)?|특악사항|별도약정|추가약정|별지)(?=[:(\[【\]】)]|$)/u;
const clause=/^제\d+조[.:]?/u;
const management=/^(?:(?:제\d+조|\d+[.)])[:.]?)?[\[(【]?(?:공용)?관리비/u;
const signature=/^(?:계약당사자|당사자(?:확인|서명)|서명(?:및날인)?|기명날인)(?:[:：\]]|$)/u;
const role=/^(?:임대인|임차인|매도인|매수인)/u;
const sign=/^(?:계약일자?|작성일자?|체결일|계약체결일)[:=]?(?=\d)/u;
const periodCue=/존속기간|임대차기간|임대기간|임대차의기간|임대차는|임대기간의/u;
const monthCue=/매월(?:의)?(?:제)?(\d{1,2})일/u;
const payCue=/지불|지급|납부|입금|송금|수령|영수|치른|낸다|건넨|납입|지불하기로|받았다|받는다/u;
const signingCue=/계약시(?:에)?|체결(?:과동시|시|당일)|계약(?:을맺는날|당일|과동시)/u;
const safeName=/^(?:성명|이름)[:=]?([가-힣]{2,6})(?=$|\(?서명|\(?날인|\(?인\)?$|주소|주민등록|연락처)/u;
const moneyBody=String.raw`(?:\d[\d,.]*|[영공일이삼사오육칠팔구십백천만억조])+(?:원정|원)`;
const cash=String.raw`(?:금?₩?${moneyBody}|금?₩\d[\d,]*(?![\d,.]))`;
const dates=/\d{4}년\d{1,2}월\d{1,2}일|\d{4}([.\/-])\d{1,2}\1\d{1,2}(?!\d)\.?|(?<!\d)\d{8}(?![\d,원])/gu;
const installment=new Set(['down','middle','balance']);
const party=new Set(['owner','client']);

export function sectionRows(runs,{compact,labelAt,parse,union}) {
  const rows=[];
  for(const run of runs){
    if(rows.at(-1)?.row!==run.row) rows.push({row:run.row,page:run.box.page,runs:[]});
    rows.at(-1).runs.push(run);
  }
  let zone='main', tableRow=null, page=null, attachment=false;
  // The broker's explanation sheet travels in the same file but is not part of the contract.
  const topOf=number=>rows.filter(r=>r.page===number).slice(0,6).map(r=>r.runs.map(x=>compact(x.text)).join('')).join(' ');
  for(const r of rows){
    r.box=r.runs.map(x=>x.box).reduce(union);
    r.flat=r.runs.map(x=>compact(x.text)).join('');
    r.labels=r.runs.map(labelAt).filter(Boolean);
    if(r.page!==page){
      page=r.page;
      const top=topOf(page);
      if(/중개대상물확인.?설명서/u.test(top)) attachment=true;
      else if(/계약서|특약사항/u.test(top)) attachment=false;
    }
    if(attachment){r.allowed=false;continue;}
    // Notes may continue onto the next page. Reopen only on a genuine footer/section,
    // never on a payment label or a numbered list item inside a note.
    const footer=sign.test(r.flat)&&r.labels[0]?.key==='signed'&&r.runs.length<=2&&parse('signed',r.flat.replace(sign,''));
    const partyCell=role.test(r.flat)&&r.labels.some(l=>party.has(l.key))&&
      (role.test(r.flat)&&safeName.test(r.flat.replace(role,''))||signature.test(rows.at(rows.indexOf(r)-1)?.flat??''));
    let marker=heading.test(r.flat);
    // Heading text sometimes occupies its own cell or uses bracket decoration.
    marker ||= heading.test(compact(r.runs[0].text));
    r.noteHead=marker;
    // The notes heading may be written downwards, one syllable a line. Once the payment table is
    // over, the fourth and later clauses are standard wording, and what follows them is notes until the signatures.
    if(zone==='main'&&r.labels.some(l=>l.key==='balance'&&!l.fuzzy)) tableRow=r;
    marker ||= Boolean(tableRow)&&/^제(?:[4-9]|\d{2,})조\((?:계약의|채무|중개|손해)/u.test(r.flat);
    if(marker){zone='notes';r.allowed=false;continue;}
    if(zone==='notes'){
      if(footer||partyCell||signature.test(r.flat)) zone='footer';
      else {r.allowed=false;r.note=true;continue;}
    }
    if(zone==='footer'){
      r.allowed=Boolean(footer||partyCell||signature.test(r.flat)||r.labels.length&&r.labels.every(l=>party.has(l.key)||['signed','ownerAddress','clientAddress'].includes(l.key)));
      continue;
    }
    if(management.test(r.flat)){
      zone=r.labels.length===0&&clause.test(r.flat)||/관리비(?:항목|내역|정산)?[\]】:：]?$/.test(r.flat)?'fees':'main';
      r.allowed=false;continue;
    }
    if(zone==='fees'&&(clause.test(r.flat)||r.labels.some(l=>['total','down','middle','balance','rent','period','signed','owner','client','address'].includes(l.key)))) zone='main';
    r.allowed=zone==='main';
  }
  return rows;
}

export function sentenceFields(rows,{compact,parse,lex,date,union}){
  const recognized=[];
  const installments=new Set();
  const contexts=new Set(['total','down','middle','balance','rent','signed','downDate','middleDate','balanceDate','start','end','period','owner','client']);
  const names=lex.map(l=>l.name).join('|');
  const labelPattern=new RegExp(`(${names})(?=[:=()\u005b]|(?:으로|은|는|을|를|의|에|부터|로)|성명|이름|금[₩0-9영공일이삼사오육칠팔구십백천만억조]|[₩0-9]|$)`,'gu');
  const keyOf=new Map(lex.map(l=>[l.name,l.key]));
  const add=(key,p,raw,box,anchor)=>{
    if(!p||p.value==null) return;
    recognized.push({...p,key,raw,box,anchor,confidence:.94,status:'read',source:'sentence'});
  };
  const moneyHits=s=>[...s.matchAll(new RegExp(`${cash}(?:[(/=\\[]${cash}[^가-힣0-9]?)?`,'gu'))].map(m=>({raw:m[0].replace(/[^\d원정)\]영공일이삼사오육칠팔구십백천만억조]+$/u,''),at:m.index}));
  const dateHits=s=>[...s.matchAll(dates)].map(m=>({raw:m[0],at:m.index,tail:s.slice(m.index+m[0].length)}));
  function examine(r, continuation){
    const box=continuation.reduce((b,n)=>union(b,n.box),r.box);
    const next=continuation.map(x=>x.flat).join('');
    // Explicit cell labels keep their own right-hand span, never another column's value.
    const cells=r.runs.map(run=>({run,l:r.labels.find(l=>l.run===run)}));
    const anchors=new Map();
    let offset=0;
    for(const {run,l} of cells){if(l&&!l.fuzzy) anchors.set(offset,l);offset+=compact(run.text).length;}
    const s=r.flat+next, text=s.replace(/(?:[,;]|그리고|다만)(?:공용)?관리비.*$/u,'');
    const marks=[...text.matchAll(labelPattern)].map(m=>({at:m.index,name:m[0],key:keyOf.get(m[0]),anchor:anchors.get(m.index)}));
    for(const [at,l] of anchors) if(!marks.some(m=>m.at===at)) marks.push({at,name:l.name,key:l.key,anchor:l});
    // A clause heading can contain a label that belongs to the following sentence.
    marks.sort((a,b)=>a.at-b.at);
    for(let i=0;i<marks.length;i++){
      const m=marks[i], {key,anchor}=m;
      if(m.at>=r.flat.length||!contexts.has(key)) continue;
      // Reject incidental references in boilerplate (e.g. '임대인은 ...').
      if(!anchor&&m.at>0&&/대출|반환|공제|연체|차감|포함|비율|위약|충당/.test(text.slice(Math.max(0,m.at-9),m.at))) continue;
      const end=marks[i+1]?.at??text.length;
      const tail=text.slice(m.at+m.name.length,party.has(key)?Math.min(r.flat.length,end):end).replace(/^[\]=:】)]+/u,'');
      if(party.has(key)){
        const n=(/(?:성명|이름)$/u.test(m.name)?'성명'+tail:tail).match(safeName);
        if(n&&(anchor||m.at===0)) add(key,parse(key,n[1]),n[0],box,anchor);
        continue;
      }
      if(['signed','downDate','middleDate','balanceDate','start','end'].includes(key)){
        const d=tail.match(/^(?:은|는|을|를|에|로)?(\d{4}년\d{1,2}월\d{1,2}일|\d{4}[.\/-]\d{1,2}[.\/-]\d{1,2}(?!\d)|\d{8}(?!\d))/u);
        // Simple cells are already handled by scoring. A prose suffix justifies a second reading.
        if(d&&((key==='signed'&&r.labels.length<=1&&(!anchor||r.runs.length===1))||/^(?:까지|부터|로|에|이다|이며)/u.test(tail.slice(d[0].length)))) add(key,date(d[1]),d[1],box,anchor);
        continue;
      }
      if(!['total','down','middle','balance','rent'].includes(key)) continue;
      if(/^(?:없음|해당없음|없다|미정|미기재)/u.test(tail)) continue;
      const guarded=tail.split(/(?:[,;]|그리고|다만)?(?:공용)?관리비/u,1)[0];
      if(/반환|감액|위약|청구|차감|정산예시|일부|별도로|제외|인상|예정액/u.test(guarded)) continue;
      const ds=dateHits(guarded), ms=moneyHits(guarded);
      if(!ms.length) continue;
      const payment=payCue.test(guarded), recurrence=monthCue.test(guarded)||/선불|후불/u.test(guarded);
      const semantic=payment||recurrence||/^(?:[은는을를]|으로)|으로(?:정|합의)|으로한다|으로약정|이다|으로기재/u.test(guarded);
      if(!semantic) continue;
      if(ms.length>1){recognized.push({key,value:null,raw:guarded,box,anchor,confidence:0,status:'unsure',source:'sentence'});continue;}
      const hit=ms[0];
      const p=parse(key,hit.raw);
      if(!p) continue;
      add(key,p,hit.raw,box,anchor);
      if(installment.has(key)&&payment){
        installments.add(key);
        if(ds.length===1&&!/이후|이전|다음날|영업일/u.test(ds[0].tail)) add(key+'Date',date(ds[0].raw),ds[0].raw,box);
        if(ds.length===0&&key==='down'&&signingCue.test(guarded)) installments.add('onSigning');
      }
      if(key==='rent'){
        const day=guarded.match(monthCue)?.[1], timing=guarded.match(/선불|후불/gu);
        if(day&&Number(day)>=1&&Number(day)<=31) add('rentDay',{value:Number(day)},day,box);
        if(timing?.length===1) add('rentTiming',{value:timing[0]},timing[0],box);
      }
    }
    if(periodCue.test(text)&&!r.labels.some(l=>l.key==='period'&&parse('period',l.run.text.slice(l.end).replace(/^\s*[:=]\s*/u,'')))){
      const ds=dateHits(text);
      const base=ds.filter(d=>/^(?:부터|을시작으로|에개시|개시|까지(?:(?![.;]).){0,20}인도|에(?:(?![.;]).){0,16}인도)/u.test(d.tail));
      const ends=ds.filter(d=>!base.includes(d)&&/^(?:까지|로만료|에종료|에끝)/u.test(d.tail));
      const relative=/인도일(?:로)?부터|인도받은날부터|인도시점부터|인도한날부터/u.test(text);
      // A delivery date is a start date only if the lease links the two, or expressly starts on that date.
      const starts=base.filter(d=>/^(?:부터|을시작으로|에개시|개시)/u.test(d.tail)||relative);
      if(starts.length===1) add('start',date(starts[0].raw),starts[0].raw,box);
      if(ends.length===1) add('end',date(ends[0].raw),ends[0].raw,box);
    }
  }
  for(let i=0;i<rows.length;i++){
    const r=rows[i];if(!r.allowed) continue;
    const continuation=[];
    let prev=r;
    for(let j=i+1;j<=i+3&&j<rows.length;j++){
      const n=rows[j], h=Math.max(prev.box.h,n.box.h);
      if(!n.allowed||r.page!==n.page||n.labels.length||clause.test(n.flat)||/^[\d]+[.)](?!\d)/u.test(n.flat)||n.box.y-prev.box.y>h*1.75||Math.abs(n.box.x-r.box.x)>h*12) break;
      if(/(?:다|함|음)[.!]$/u.test(prev.flat)) break;
      continuation.push(n);prev=n;
    }
    examine(r,continuation);
  }
  return {recognized,installments};
}
