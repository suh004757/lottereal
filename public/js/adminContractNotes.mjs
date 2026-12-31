// Points a broker should ask about in the notes of a housing contract. Phrase matching only:
// a match means "read this again", not that the clause is invalid, and no match is not an approval.
const rules = [
  {code:'MOVE_IN',kinds:['lease','rent'],hit:/(?:전입신고|전입|확정일자)[^.]*?(?:하지않|않는다|않기로|안하|보류|미루|늦추|금지|불가|승인을받|허락)|(?:일시적으로|잠시|잠깐)[^.]*전출/u,
    where:'전입신고와 확정일자',ask:'입주하는 날 전입신고를 하고 확정일자를 받아도 되는지 확인하세요. 늦어지면 보증금을 지키는 힘이 늦게 생깁니다.',law:'주택임대차보호법 제3조, 제3조의2'},
  {code:'RENEWAL',kinds:['lease','rent'],hit:/갱신[^.]*?(?:포기|행사하지|요구하지|불가|않는다|않기로|않으며|안하|없는조건|없다|배제)/u,
    where:'계약 갱신',ask:'갱신 요구를 미리 막는 뜻인지 확인하세요. 임차인에게 불리한 약정은 효력이 없을 수 있습니다.',law:'주택임대차보호법 제6조의3, 제10조'},
  {code:'NEXT_TENANT',kinds:['lease','rent'],hit:/(?:(?:다음|새로운|신규|후속|새)(?:임차인|세입자)|공실)[^.]*(?:보증금|전세금|반환)|(?:보증금|전세금)[^.]*(?:다음|새로운|신규|후속|새)(?:임차인|세입자)/u,not:/관계없이|상관없이|중도|만기전/u,
    where:'보증금 돌려주는 때',ask:'계약이 끝나고 집을 넘겨줄 때 새 세입자가 없어도 보증금을 돌려주는지 확인하고, 돌려주는 날짜를 적으세요.',law:'주택임대차보호법 제4조, 민법 제536조'},
  {code:'REPAIR',kinds:['lease','rent'],hit:/(?:모든|일체의?|전부|어떠한)[^.]*(?:수리|수선|하자|보수)[^.]*임차인|임차인[^.]*(?:모든|일체의?|전부|어떠한)[^.]*(?:수리|수선|하자|보수)|(?:노후|보일러|누수|배관)[^.]*임차인(?:이|의)?(?:비용|부담|책임|수리|수선)|(?:수리|수선)(?:또한|도|는|를)?(?:안해|하지않|해주지않)/u,not:/(?:보일러|누수|배관|노후)[^.]*임대인(?:이|의)?(?:비용|부담|책임|수리|수선)/u,
    where:'고장과 수리비',ask:'어떤 물건의 어떤 고장까지 임차인이 내는지 적으세요. 보일러, 누수처럼 큰 수리는 보통 임대인이 맡습니다.',law:'민법 제623조'},
  {code:'RAISE',kinds:['lease','rent'],hit:/(?:매년|자동|시세에따라|언제든지|임대인이정하는)[^.]*(?:인상|증액|올린|올릴)/u,
    where:'보증금과 월세 올리기',ask:'올리는 때와 비율을 확인하세요. 계약 중 임대인이 인상을 요구하거나 임차인이 갱신요구권을 쓸 때는 법으로 인상 폭이 정해져 있습니다.',law:'주택임대차보호법 제7조, 제6조의3'},
  {code:'ARREARS',kinds:['rent'],hit:/(?:한번|한번이라도|1회|1기|하루|한달|1개월)[^.]*(?:연체|밀리|늦|넘기)[^.]*(?:해지|종료|퇴거|명도|비운|비워)/u,
    where:'월세가 밀렸을 때',ask:'해지할 수 있는 기준을 확인하세요. 주택은 밀린 월세가 두 달 치가 되어야 해지할 수 있습니다.',law:'민법 제640조, 제652조'},
  {code:'PENALTY',kinds:['lease','rent','sale'],hit:/(?:전액|전부)(?:을|를)?(?:몰수|위약금)|(?:위약금|배상)[^.]*(?:2배|두배|3배|세배|중복)|지급금전액[^.]*(?:몰수|반환하지)/u,not:/배액(?:을)?상환/u,
    where:'위약금',ask:'어떤 일을 어겼을 때 얼마를 내는지 나누어 적으세요. 손해배상액을 미리 정한 위약금이 지나치게 많으면 법원이 줄일 수 있습니다.',law:'민법 제398조'},
  {code:'ACCOUNT',kinds:['lease','rent','sale'],hit:/(?:\d{2,6}-){2,}\d+|(?:가족|배우자|자녀|대리인|제삼자|제3자|관리인)[^.]*(?:계좌|송금|입금|수령)/u,
    where:'돈 받는 계좌',ask:'예금주가 등기부의 소유자와 같은지 보세요. 다르면 돈을 받을 권한이 적힌 서류를 확인하세요.',law:'민법 제114조, 제472조'},
  {code:'LOAN',kinds:['lease','rent','sale'],hit:/대출/u,not:/(?:불가|거절|안되|안될|승인되지|부결|부족)[^.]*(?:반환|돌려|해제|무효)/u,
    where:'대출이 안 될 때',ask:'대출이 거절되거나 덜 나오면 계약금을 돌려받는지, 언제까지 알려야 하는지 적으세요.',law:'민법 제105조'},
  {code:'GUARANTEE',kinds:['lease','rent'],hit:/보증보험|반환보증/u,not:/(?:불가|거절|안되|안될|승인되지|부결)[^.]*(?:반환|돌려|해제|무효)/u,
    where:'반환보증에 가입하지 못할 때',ask:'협조한다는 말만으로는 부족할 수 있습니다. 가입이 거절되면 계약을 어떻게 할지 적으세요.',law:'민법 제105조'},
  {code:'DEFECT',kinds:['sale'],hit:/(?:모든|일체의?|일절|어떠한)[^.]*하자[^.]*(?:면책|책임지지|책임이없|묻지|제기하지)|하자[^.]*(?:일절|일체)[^.]*(?:않|없)/u,
    where:'집의 흠',ask:'매도인이 이미 아는 흠이 있는지 묻고, 있으면 적으세요. 알면서 말하지 않은 흠은 책임을 피하기 어렵습니다.',law:'민법 제584조'},
];

const flat = text => text.normalize('NFKC').replace(/\s/gu,'');

export function splitNotes(text) {
  const items = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = line.match(/^\s*(\d{1,2})\s*[.)]\s*(?!\d)(.*)$/u);
    if (match) items.push({number:Number(match[1]),text:match[2].trim()});
    else if (line.trim()) {
      if (items.length) items.at(-1).text += ` ${line.trim()}`;
      else items.push({number:null,text:line.trim()});
    }
  }
  return items;
}

export function checkNotes(kind, text) {
  const found = [];
  for (const item of splitNotes(text)) {
    const body = flat(item.text);
    for (const rule of rules) {
      if (!rule.kinds.includes(kind) || !rule.hit.test(body) || rule.not?.test(body)) continue;
      found.push({level:'check',code:rule.code,where:item.number ? `특약 ${item.number}번, ${rule.where}` : rule.where,
        written:item.text.length>160 ? `${item.text.slice(0,160)}…` : item.text,ask:rule.ask,law:rule.law});
    }
  }
  return found;
}
