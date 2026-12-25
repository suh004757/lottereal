const grouped = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:4});

export function wonFromManwon(value) {
  const eok = Math.floor(value / 10000);
  const rest = Number((value % 10000).toFixed(4));
  if (!eok) return `${grouped.format(rest)}만원`;
  return rest ? `${grouped.format(eok)}억 ${grouped.format(rest)}만원` : `${grouped.format(eok)}억원`;
}
