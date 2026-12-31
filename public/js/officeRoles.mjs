// What each person in a member office may do. The database enforces the same rules; this only explains them.
export const OFFICE_ROLES = ['대표','소속공인중개사','중개보조원'];
export const ROLE_SUMMARY = {
  대표:'매물을 올리고, 직원이 보낸 요청을 승인하고, 직원을 내보낼 수 있어요.',
  소속공인중개사:'매물을 올리고, 중개보조원이 보낸 요청을 승인할 수 있어요.',
  중개보조원:'매물 내용을 적어서 승인을 요청할 수 있어요. 대표나 소속공인중개사가 승인하면 손님에게 보여요.',
};
// [일, 대표, 소속공인중개사, 중개보조원]
export const ROLE_TASKS = [
  ['우리 사무소 매물 보기','됨','됨','됨'],
  ['매물 올리기, 내용과 가격 고치기','바로','바로','승인 요청'],
  ['직원 요청 승인하거나 돌려보내기','됨','됨','안 됨'],
  ['아직 거래할 수 있는지 재확인','됨','됨','안 됨'],
  ['거래 완료, 내리기','됨','됨','됨'],
  ['직원 내보내기','됨','안 됨','안 됨'],
];
export function roleTable() {
  const make = (tag,text,attrs = {}) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    return node;
  };
  const wrap = make('div','',{class:'office-roles',tabindex:'0',role:'region','aria-label':'역할마다 할 수 있는 일'});
  const table = make('table'), head = make('tr'), body = make('tbody'), thead = make('thead');
  for (const label of ['할 일',...OFFICE_ROLES]) head.append(make('th',label,{scope:'col'}));
  for (const [task,...rights] of ROLE_TASKS) {
    const row = make('tr');
    row.append(make('th',task,{scope:'row'}),...rights.map(right => make('td',right)));
    body.append(row);
  }
  thead.append(head); table.append(thead,body); wrap.append(table);
  return wrap;
}
