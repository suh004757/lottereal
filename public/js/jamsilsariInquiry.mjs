import {loadComplexes,typeKey} from '../jamsilsari/js/complexData.mjs';

const sizes = {small:'60㎡ 미만',medium:'60~85㎡ 미만',large:'85㎡ 이상'};
const safeAmount = value => /^\d{1,9}(\.\d{1,4})?$/.test(value ?? '') ? Number(value) : null;
export function conditionsText(params, complexes) {
  if (params.get('from') !== 'jamsilsari') return '';
  const c = complexes.find(x => x.slug === params.get('complex'));
  const type = params.get('type'), area = params.get('area');
  const kind = Object.hasOwn(typeKey,type) ? type : '';
  const size = Object.hasOwn(sizes,area) ? sizes[area] : c?.areas.some(a => String(a.area) === area) ? `${area}㎡` : '';
  const lines = ['잠실살이에서 찾는 조건'];
  if (c) lines.push(`단지: ${c.name}`);
  if (kind) lines.push(`거래 유형: ${kind}`);
  if (size) lines.push(`전용면적: ${size}`);
  function range(label,a,b) {
    const min = safeAmount(params.get(a)), max = safeAmount(params.get(b));
    if (min != null && max != null && min > max) return;
    if (min != null || max != null) lines.push(`${label}: ${[min != null && `최소 ${min.toLocaleString('ko-KR')}만원`,max != null && `최대 ${max.toLocaleString('ko-KR')}만원`].filter(Boolean).join(' ~ ')}`);
  }
  if (kind) range(kind === '매매' ? '예산' : '보증금','minPrice','maxPrice');
  if (kind === '월세') range('월세','minRent','maxRent');
  return lines.join('\n');
}
export async function prefillJamsilsari(form,params) {
  const field = form.elements.message;
  const catalog = params.has('complex') ? await loadComplexes().catch(() => null) : null;
  if (field.value || document.activeElement === field) return;
  const text = conditionsText(params,catalog?.complexes ?? []);
  const lines = text.split('\n').slice(1);
  if (!lines.length) return;
  field.value = text;
  const summary = document.createElement('section');
  summary.className = 'lr-jamsilsari-prefill';
  summary.setAttribute('aria-labelledby','jamsilsari-prefill-title');
  const title = document.createElement('h3');
  title.id = 'jamsilsari-prefill-title';
  title.textContent = '잠실살이에서 고른 조건을 적어 두었습니다';
  const list = document.createElement('ul');
  for (const line of lines) {
    const item = document.createElement('li');
    item.textContent = line;
    list.append(item);
  }
  summary.append(title,list);
  form.before(summary);
  if (location.hash === '#inquiry-options' && !form.contains(document.activeElement)) summary.scrollIntoView({block:'start'});
}
