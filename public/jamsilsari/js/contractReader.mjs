// Pure ES module. Coordinates must increase downwards, in the same units on each page.
import {clean, compact, formatWon, parseAmount as amount, parseDate as date} from './contractCheck.mjs';
import {sectionRows, sentenceFields} from './contractSentences.mjs';
const aliases = {
  total:['총액','보증금','임대차보증금','전세금','전세보증금','매매대금','매매금액','거래대금','임대보증금'],
  down:['계약금','계약금액'], middle:['중도금','중도금액','중간지급금'], balance:['잔금','잔금액','최종지급금'],
  rent:['월세','월임대료','월차임','차임'], signed:['계약일','계약일자','작성일','작성일자','체결일','계약체결일'],
  downDate:['계약금지급일','계약금지급일자'], middleDate:['중도금지급일','중도금지급일자'], balanceDate:['잔금일','잔금지급일','잔금지급일자'],
  start:['시작일','임대시작일','임대개시일','입주일','임대차개시일','임대차시작일'],
  end:['종료일','만료일','임대종료일','임대만료일','임대차종료일','임대차만료일'],
  period:['계약기간','임대기간','임대차기간'],
  owner:['임대인','매도인','임대인성명','매도인성명','임대인이름','매도인이름'],
  client:['임차인','매수인','임차인성명','매수인성명','임차인이름','매수인이름'],
  address:['소재지','물건주소','부동산소재지','목적물주소','부동산주소','임대목적물주소'],
  ownerAddress:['임대인주소','매도인주소'], clientAddress:['임차인주소','매수인주소']
};
const plans = {
  '한방형':{order:['address','total','down','middle','balance','signed','owner','client'],below:[]},
  '전자계약형':{order:['signed','owner','client','address','total','down','middle','balance'],below:['signed','owner','client','address','total','down','middle','balance']},
  '표준계약서형':{order:['address','owner','client','total','down','middle','balance','signed'],below:['address']},
  '모름':{order:[],below:[]}
};
const normalize = s => clean(s).trim();
const boxOf = ({page,x,y,w,h}) => ({page,x,y,w,h});
function union(a,b) {
  const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
  return {page:a.page,x,y,w:Math.max(a.x+a.w,b.x+b.w)-x,h:Math.max(a.y+a.h,b.y+b.h)-y};
}
function runsOf(input) {
  const pieces=input.filter(p=>p && ['page','x','y','w','h'].every(k=>Number.isFinite(p[k])) && p.w>0 && p.h>0 && typeof p.text==='string' && normalize(p.text)).sort((a,b)=>a.page-b.page || a.y+a.h/2-b.y-b.h/2 || a.x-b.x);
  const lines=[];
  for (const p of pieces) {
    const cy=p.y+p.h/2;
    let line, best=Infinity;
    for(let i=lines.length-1;i>=0;i--) {
      const q=lines[i]; if(q.page!==p.page || cy-q.maxCy>p.h*1.5+q.h) break;
      const d=Math.abs(cy-q.cy);
      if(d<=Math.min(p.h,q.h)*0.47 && d<best) {line=q;best=d;}
    }
    if(!line) {line={page:p.page,cy,maxCy:cy,h:p.h,parts:[]};lines.push(line);}
    line.cy=(line.cy*line.parts.length+cy)/(line.parts.length+1); line.maxCy=cy; line.parts.push(p);
  }
  const runs=[];
  lines.sort((a,b)=>a.page-b.page || a.cy-b.cy).forEach((line,row)=>{
    let run;
    for(const p of line.parts.sort((a,b)=>a.x-b.x)) {
      const gap=run ? p.x-run.box.x-run.box.w : Infinity;
      if(!run || gap>line.h*1.05) {run={row,box:boxOf(p),raw:'',text:'',glyph:[],source:[]};runs.push(run);}
      else {run.box=union(run.box,p);if(gap>line.h*0.22) {run.raw+=' ';run.text+=' ';run.glyph.push(null);}}
      const offset=run.raw.length, start=run.text.length;
      run.raw+=p.text;
      const n=clean(p.text); run.text+=n;
      for(let i=0;i<n.length;i++) run.source[start+i]=offset+Math.floor(i*p.text.length/n.length);
      for(let i=0;i<n.length;i++) run.glyph.push({...boxOf(p),x:p.x+p.w*i/n.length,w:p.w/n.length});
    }
  });
  return joinSpacedLabels(runs);
}
// Forms often spread a label over its cell ("보   증   금"), which arrives as single syllables.
function joinSpacedLabels(runs) {
  const out=[];
  for(let i=0;i<runs.length;i++) {
    let word='', end=0;
    for(let j=i;j<runs.length&&j<i+8&&runs[j].row===runs[i].row&&/^[가-힣]$/u.test(compact(runs[j].text));j++) {
      word+=compact(runs[j].text);
      if(j>i&&(mentions.has(word)||word==='특약사항')) end=j;
    }
    if(!end) {out.push(runs[i]);continue;}
    const parts=runs.slice(i,end+1), text=parts.map(r=>compact(r.text)).join('');
    out.push({row:runs[i].row,box:parts.map(r=>r.box).reduce(union),raw:text,text,glyph:parts.map(r=>r.box),source:[...text].map((_,k)=>k)});
    i=end;
  }
  return out;
}
function subBox(run,start,end) {
  return run.glyph.slice(start,end).filter(Boolean).reduce((a,b)=>a?union(a,b):b,null) ?? run.box;
}
// NFD separates Hangul into initial, medial and final jamo.
const jamo = s => [...s.normalize('NFD')];
function edit(a,b) {
  if(Math.abs(a.length-b.length)>1) return 2;
  let i=0;while(i<a.length && a[i]===b[i]) i++;
  if(i===a.length || i===b.length) return Math.abs(a.length-b.length);
  const da=a.length>=b.length?1:0,db=b.length>=a.length?1:0;
  for(let x=i+da,y=i+db;x<a.length&&y<b.length;x++,y++) if(a[x]!==b[y]) return 2;
  return 1;
}
const lex=Object.entries(aliases).flatMap(([key,names])=>names.map(name=>({key,name,j:jamo(name)}))).sort((a,b)=>b.name.length-a.name.length);
const mentions=new Map(lex.map(a=>[a.name,a]));
const fuzzyLex=lex.filter(a=>a.name.length>=3);
function labelAt(run) {
  const positions=[]; for(let i=0;i<run.text.length;i++) if(!/\s/u.test(run.text[i])) positions.push(i);
  const flat=positions.map(i=>run.text[i]).join('');
  if(!/^[가-힣]/u.test(flat)) return null;
  const accept=(a,n,fuzzy)=>{const end=positions[n-1]+1;return {...a,fuzzy,row:run.row,box:subBox(run,0,end),run,end};};
  // A prefix needs a visible separator (or an inline number), not another Hangul syllable.
  const boundary=n=> n===positions.length || /\s/u.test(run.text[positions[n-1]+1]??'') || /[:=0-9₩(]/u.test(flat[n]??'');
  for(let n=Math.min(flat.length,12);n>=2;n--) {
    const a=mentions.get(flat.slice(0,n));if(a&&boundary(n)) return accept(a,n,false);
  }
  const word=flat.split(/[:=0-9₩(]/u,1)[0];
  if(word.length<3||word.length>12) return null;
  const j=jamo(word); const matches=fuzzyLex.filter(a=>Math.abs(a.name.length-word.length)<=1 && edit(j,a.j)===1);
  if(!matches.length || new Set(matches.map(a=>a.key)).size!==1) return null;
  return accept(matches[0],word.length,true);
}
function money(s) {
  const parts=s.split(/[(/=\[（]/u).map(p=>p.replace(/[)\]）]\s*$/u,'').trim());
  if(parts.length>2) return null;
  const a=amount(parts[0]); if(a===null) return null;
  const b=parts.length===2?amount(parts[1]):null;
  if(parts.length===2&&b===null) return null;
  return {value:a, alternate:b};
}
const moneyKeys=new Set(['total','down','middle','balance','rent']);
const dateKeys=new Set(['signed','downDate','middleDate','balanceDate','start','end']);
const addressKeys=new Set(['address','ownerAddress','clientAddress']);
const blank=s=>/^(?:[-—–]+|없음|해당없음|미기재|□|　)?$/u.test(compact(s));
function parse(key,s) {
  if(blank(s)) return {value:null,quality:2};
  if(moneyKeys.has(key)) {const p=money(s);return p&&{...p,quality:4};}
  if(dateKeys.has(key)) {const p=date(s);return p&&{...p,quality:4};}
  if(key==='period') {
    const p=compact(s).split(/~|∼|부터|[–—]/u).map(x=>x.replace(/까지$/u,''));
    if(p.length===2) {const a=date(p[0]),b=date(p[1]);if(a&&b) return {value:[a.value,b.value],invalid:a.invalid||b.invalid,quality:4};}
    const m=compact(s).match(/^(?:(\d+)년)?(?:(\d+)개?월)?$/u);if(m&&(m[1]||m[2])) {const months=Number(m[1]??0)*12+Number(m[2]??0);if(Number.isSafeInteger(months)) return {value:months,quality:4};}
    return null;
  }
  if(addressKeys.has(key)) return /(?:시|도|군|구|동|로|길|읍|면)/u.test(s)&&/\d/u.test(s)&&!/[=:;!?]|\d\s*(?:만\s*)?원|\d{4}\s*년|(?:합의|지급|정한)다\.?$/u.test(s)?{value:s.replace(/\s+/gu,' ').trim(),quality:3.6}:null;
  if (/^(?:성명|이름)(?:\s|[:=])/u.test(s)) s=s.replace(/^(?:성명|이름)[\s:=]+/u,'').replace(/\s*\((?:인|서명|날인)\)\s*$/u,'');
  return /^[가-힣]{2,5}(?:\s*[가-힣]{1,4})?$/u.test(s)&&compact(s).length<=6&&![...mentions.keys(),'특약','특약사항','서명','날인'].includes(compact(s))?{value:compact(s),quality:3.5}:null;
}
function infer(runs,labels) {
  const top=runs.slice(0,8).map(r=>compact(r.text)).join(' ');
  const scores=Object.entries(plans).filter(([f])=>f!=='모름').map(([f,{order}])=>{
    let s= ((f==='한방형'&&/한방/u.test(top))||(f==='전자계약형'&&/전자계약/u.test(top))||(f==='표준계약서형'&&/표준.{0,12}계약서|표준계약서/u.test(top)))?5:0;
    const indices=order.map(k=>labels.findIndex(l=>l.key===k)).filter(i=>i>=0);
    if(indices.length>=5) for(let i=1;i<indices.length;i++) s+=indices[i]>indices[i-1]?0.44:-0.62;
    return [f,s];
  }).sort((a,b)=>b[1]-a[1]);
  return scores[0][1]>=2 && scores[0][1]-scores[1][1]>=0.7?scores[0][0]:'모름';
}
function candidatesOf(runs,labels) {
  const byRun=new Map(labels.map(l=>[l.run,l]));
  return runs.flatMap(r=>{

    const l=byRun.get(r);let start=l?.end??0;
    if(l) {const sep=r.text.slice(start).match(/^[\s:=]+/u);start+=sep?.[0].length??0;}
    const text=r.text.slice(start).trim(); if(!text||/계약서$|^제\s*\d+\s*조/u.test(text)) return [];
    return [{row:r.row,box:subBox(r,start,r.text.length),text,raw:l?r.raw.slice(r.source[start]??0).trim():r.raw,inline:l}];
  });
}
const MARGIN=1.3, MIN_SCORE=5.2, BAD=-1e5;
function edge(l,c,p) {
  if(l.box.page!==c.box.page || (c.inline&&c.inline!==l)) return null;
  const a=l.box,b=c.box,h=Math.max(1,a.h,b.h), dx=(b.x-a.x-a.w)/h,dy=(b.y-a.y)/h;
  const right=l.row===c.row && dx>=-0.35 && dx<=39;
  const below=c.row>l.row&&dy>=0.55&&dy<=5.5&&Math.abs(b.x-a.x)/h<=8;
  if(!c.inline&&!right&&!below) return null;
  const v=parse(l.key,c.text); if(!v) return null;
  const leans=p.below.includes(l.key);
  const score=v.quality+(c.inline?7:right?5.4-Math.max(dx,0)*0.15:5.6-dy*0.70-Math.abs(b.x-a.x)/h*0.30)+(leans?(below?0.8:-0.25):below?-0.1:0.35)-(l.fuzzy?0.9:0);
  return score>=MIN_SCORE?{...v,score}:null;
}
// Rectangular Hungarian assignment: each candidate can be used only once; dummy columns
// represent no assignment. Re-solving with an edge forbidden gives the best competing
// whole-document score for that label, without treating unrelated ties as ambiguity.
function assign(matrix,cols,forbidRow=-1,forbidCol=-1) {
  const n=matrix.length,m=cols+n;
  const u=new Float64Array(n+1),v=new Float64Array(m+1),p=new Int32Array(m+1),way=new Int32Array(m+1);
  for(let i=1;i<=n;i++) {
    p[0]=i;let j0=0;
    const min=new Float64Array(m+1).fill(Infinity),used=new Uint8Array(m+1);
    do {
      used[j0]=1;const i0=p[j0];let d=Infinity,j1=0;
      for(let j=1;j<=m;j++) if(!used[j]) {
        const w=j>cols?0:i0-1===forbidRow&&j-1===forbidCol?BAD:(matrix[i0-1][j-1]?.score??BAD);
        const cur=-w-u[i0]-v[j];if(cur<min[j]){min[j]=cur;way[j]=j0;}
        if(min[j]<d){d=min[j];j1=j;}
      }
      for(let j=0;j<=m;j++) if(used[j]){u[p[j]]+=d;v[j]-=d;}else min[j]-=d;
      j0=j1;
    }while(p[j0]);
    do{const j1=way[j0];p[j0]=p[j1];j0=j1;}while(j0);
  }
  const picked=new Int32Array(n).fill(-1);let score=0;
  for(let j=1;j<=cols;j++) if(p[j]){picked[p[j]-1]=j-1;score+=matrix[p[j]-1][j-1].score;}
  return {picked,score};
}
const certain=f=>f?.value!=null&&f.confidence>=0.82&&!f.invalid&&!f.conflict&&(f.alternate==null||f.alternate===f.value);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function disagree(key,a,b){return {key,value:null,confidence:0,status:'unsure',conflict:true,box:a.box,evidence:[a.box,b.box].filter(Boolean)};}
function merge(a,b){
  if(!a) return b;
  if(a.conflict||b.status==='unsure'||a.status==='blank'||a.value!=null&&(!eq(a.value,b.value)||a.alternate!=null&&b.alternate!=null&&a.alternate!==b.alternate)) return disagree(a.key,a,b);
  if(a.value!=null){
    const {alternate}=b;
    return {...a,...(a.alternate==null&&alternate!=null?{alternate}:{}),source:'both'};
  }
  return b;
}
const resources={compact,labelAt,parse,lex,date,union};
export function readContract(input) {
  if(!Array.isArray(input)) throw new TypeError('글자 조각 배열을 넣어 주세요.');
  const runs=runsOf(input), rows=sectionRows(runs,resources);
  const allowed=rows.filter(r=>r.allowed);
  const active=allowed.flatMap(r=>r.labels);
  const form=infer(runs,active), candidates=candidatesOf(allowed.flatMap(r=>r.runs),active);
  const matrix=active.map(l=>candidates.map(c=>edge(l,c,plans[form]))), best=assign(matrix,candidates.length);
  const fields=active.map((l,i)=>{
    const j=best.picked[i], e=matrix[i][j], c=candidates[j];
    if(!e) {
      const nearby=candidates.filter((_,k)=>matrix[i][k]);
      const inline=candidates.find(c=>c.inline===l);
      return {key:l.key,value:null,raw:inline?.raw??null,confidence:0,box:l.box,status:'unsure',evidence:[l.box,...nearby.slice(0,3).map(c=>c.box),inline?.box].filter(Boolean)};
    }
    const gap=best.score-assign(matrix,candidates.length,i,j).score;
    if(gap<MARGIN) return {key:l.key,value:null,raw:null,confidence:0,box:l.box,status:'unsure',evidence:[l.box,c.box,...candidates.filter((_,k)=>k!==j&&matrix[i][k]).slice(0,2).map(c=>c.box)]};
    const confidence=Math.round(Math.min(l.fuzzy?0.80:0.99,0.46+(e.score-5)*0.09+Math.min(gap,4)*0.045)*100)/100;
    const notApplicable=/^(?:없음|해당없음)$/u.test(compact(c.text));
    return {...e,key:l.key,raw:c.raw,box:c.box,confidence,status:e.value===null?'blank':'read',notApplicable,source:'position'};
  });
  const {recognized,installments}=sentenceFields(rows,resources);
  const groups=new Map(active.map((l,i)=>[l,i]));
  for(const {anchor,...f} of recognized){
    let i=groups.get(anchor);
    if(i===undefined) i=fields.findIndex(x=>x.key===f.key&&x.source==='sentence'&&x.box.page===f.box.page&&x.box.y===f.box.y);
    if(i>=0) fields[i]=merge(fields[i],f);else fields.push(f);
  }
  const title=rows.slice(0,4).map(r=>r.flat).join(' ');
  const sale=/매매.{0,10}계약서/u.test(title)||active.some(l=>/매매대금|매도인|매수인/u.test(l.name));
  const monthly=/월세.{0,15}계약서/u.test(title)||fields.some(f=>f.key==='rent');
  const lease=/임대차|전세/u.test(title)||active.some(l=>/임대인|임차인|전세금/u.test(l.name));
  const kind=sale?'매매':monthly?'월세':/전세/u.test(title)?'전세':lease?'임대차':'모름';
  const sign=fields.find(f=>f.key==='signed'&&certain(f));
  if(installments.has('onSigning')&&sign&&!fields.some(f=>f.key==='downDate')) fields.push({...sign,key:'downDate',source:'signing',confidence:.90});
  const byKey=new Map();
  for(const f of fields) {if(!byKey.has(f.key)) byKey.set(f.key,[]);byKey.get(f.key).push(f);}
  for(const [key,items] of byKey){
    // Keep repeated party/address records as evidence for NAME/ADDRESS_MISMATCH.
    if(key==='owner'||key==='client'||addressKeys.has(key)) continue;
    if(items.some(f=>f.conflict)||items.some(f=>f.value!=null&&items.some(g=>g.value!=null&&!eq(f.value,g.value)))) {
      const boxes=items.map(f=>f.box);
      for(const f of items) Object.assign(f,{value:null,alternate:null,status:'unsure',confidence:0,conflict:true,evidence:boxes});
    }
  }
  const values=Object.fromEntries([...byKey].map(([k,items])=>{
    const item=items.find(certain)??items.find(f=>f.value!=null);
    return [k,item&&items.every(f=>f.value==null||eq(f.value,item.value))?item.value:null];
  }));
  const termFindings=[];
  for(const l of active) if(l.fuzzy) termFindings.push({word:l.name,wrong:compact(l.run.text.slice(l.start??0,l.end)).slice(0,20)});
  const typos={'특악사항':'특약사항','임대차게약':'임대차계약','계약해재':'계약해제','원상회복됀':'원상회복된','손해배상굼':'손해배상금','목적물인됴':'목적물인도'};
  for(const r of rows) for(const [wrong,right] of Object.entries(typos)) if(r.flat.includes(wrong)) termFindings.push({word:right,wrong});
  return {kind,fields,values,termFindings,rows,runs};
}

const amountToken=/(?:\d[\d,]*|[영공일이삼사오육칠팔구십백천만억조]+)(?=원)|₩\d[\d,]*/gu;
const wholeDate=/^(?:\d{4}년\d{1,2}월\d{1,2}일|\d{4}([./-])\d{1,2}\1\d{1,2}\.?)$/u;

// The notes as numbered lines, for the staff screen only. They can hold names and account numbers.
export function readNotes(pieces) {
  const lines = [];
  let open = false;
  for (const row of readContract(pieces).rows) {
    if (row.noteHead) open = true;
    if (!row.note && !row.noteHead) continue;
    const line = row.runs.map(run => normalize(run.text)).join(' ').replace(/^[특약사항]\s+(?=\d)/u,'')
      .replace(/^[^가-힣\d]*특\s*약\s*(?:사\s*항)?[^가-힣\d]*/u,'');
    if (/^\d{1,2}\s*[.)]\s*(?!\d)/u.test(line)) open = true;
    if (/^(?:본계약을증명|제\d+조|별지참조|(?:임대인|임차인|매도인|매수인)(?:주소|성명))/u.test(compact(line)) || wholeDate.test(compact(line))) open = false;
    if (open && line) lines.push(line);
  }
  return lines.join('\n');
}

// Turns what was read into the strings of the entry form. Names and addresses are never returned.
export function readEntry(pieces) {
  const {kind,fields,values,termFindings,rows,runs} = readContract(pieces);
  const entry = {}, found = [];
  const add = (code,where,written,suggest,level='check') => found.push({level,code,where,written,suggest,fields:[]});
  for (const key of ['total','down','middle','balance','rent']) {
    const value = values[key];
    if (value===0 || value>=10000) entry[key] = value.toLocaleString('ko-KR');
  }
  for (const row of rows) {
    if (!row.allowed) continue;
    const key = row.labels.find(l => moneyKeys.has(l.key))?.key;
    if (!key || row.labels.filter(l => moneyKeys.has(l.key)).length>1) continue;
    const tokens = [...new Set(row.flat.match(amountToken) ?? [])].map(t => [/\d/u.test(t),amount(t)]).filter(([,v]) => v>=10000);
    const digits = tokens.filter(t => t[0]), words = tokens.filter(t => !t[0]);
    if (digits.length!==1 || words.length!==1) continue;
    entry[key] = digits[0][1].toLocaleString('ko-KR');
    if (key==='total') entry.totalWords = words[0][1].toLocaleString('ko-KR');
    else if (digits[0][1]!==words[0][1]) add('AMOUNT_WORD_DIGIT',{down:'계약금',middle:'중도금',balance:'잔금',rent:'월세'}[key],
      `숫자는 ${formatWon(digits[0][1])}, 한글은 ${formatWon(words[0][1])}`,'둘 중 맞는 금액으로 같게 적으세요.','fix');
  }
  for (const key of dateKeys) {
    const value = values[key] ?? fields.find(f => f.key===key && f.invalid && !f.conflict)?.value;
    if (typeof value==='string') entry[key] = value;
  }
  if (Array.isArray(values.period)) [entry.start,entry.end] = [entry.start ?? values.period[0],entry.end ?? values.period[1]];
  if (!entry.signed) {
    // A date alone on its own line is the signing date only when every such line agrees.
    const alone = new Set(rows.filter(r => wholeDate.test(r.flat)).map(r => date(r.flat)?.value));
    if (alone.size===1) entry.signed = [...alone][0];
  }
  const notes = rows.filter(r => r.note);
  const noteRent = notes.map(r => r.flat).join('').match(/월(?:차임|세)(?:은|는|을|를|금)*(₩?[\d,영공일이삼사오육칠팔구십백천만억]+)원/u);
  const rentNote = noteRent && amount(noteRent[1]);
  const type = kind==='매매' ? 'sale' : entry.rent && entry.rent!=='0' || /[☑☒✓✔■]월세/u.test(runs.map(r => compact(r.text)).join('')) ? 'rent' : 'lease';
  if (type!=='rent') delete entry.rent;
  if (type==='lease' && rentNote) add('NOTE_RENT','차임 칸과 특약',`차임 칸은 비어 있고, 특약에는 월세 ${formatWon(rentNote)}`,'월세를 내기로 했다면 차임 칸에도 적어 달라고 하세요.');
  let last = 0;
  for (const row of notes) {
    const number = Number(row.flat.match(/^[특약사항]?(\d{1,2})[.)](?!\d)/u)?.[1] ?? 0);
    if (number===last+2 && last) add('NOTE_NUMBER','특약 번호',`${last}번 다음이 ${number}번`,`${last+1}번이 빠졌는지, 번호만 잘못 적었는지 보세요.`);
    if (number>last && number<=last+2) last = number;
  }
  for (const item of termFindings) if (item.word) add('TERM_TYPO','낱말',item.wrong,`보통 ‘${item.word}’라고 써요.`);
  const readable = entry.total!==undefined && (entry.down!==undefined || entry.balance!==undefined);
  return readable ? {readable,type,entry,found} : {readable,type:null,entry:{},found:[]};
}
