import {el} from './shared.mjs';
const SEASONS = [['winter','겨울'],['spring','봄·가을'],['summer','여름']];
const DIRECTION = /^(?:동|서|남|북|남동|남서|북동|북서)향$/;
const half = value => Math.round(value * 2) / 2;
const hours = value => Number.isInteger(value) ? `${value}시간` : value < 1 ? '30분' : `${Math.floor(value)}시간 30분`;

// Two bounds, rounded to half an hour: the estimate is not finer than that.
export function sunText(pair) {
  const [low,high] = pair.map(half);
  if (high === 0) return '거의 안 들어요';
  if (low === high) return `약 ${hours(low)}`;
  return low === 0 ? `${hours(high)} 이하` : `약 ${hours(low)}~${hours(high)}`;
}

export function sunRow(value) {
  if (!value || !DIRECTION.test(value.direction) || !/^(?:거실|안방) 기준$/.test(value.direction_basis)) return null;
  const valid = SEASONS.every(([key]) => Array.isArray(value[key]) && value[key].length === 2 &&
    value[key].every(n => Number.isFinite(n) && n >= 0 && n <= 15) && value[key][0] <= value[key][1]);
  return valid ? value : null;
}

export function sunPanel(value) {
  const sun = sunRow(value);
  if (!sun) return null;
  const panel = el('section',null,{class:'legal-info sun-hours'}), list = el('dl');
  for (const [key,label] of SEASONS) {
    const line = el('div');
    line.append(el('dt',label),el('dd',sunText(sun[key])));
    list.append(line);
  }
  const more = el('details'), points = el('ul');
  for (const text of [
    '건물 모양과 층수는 행정안전부 도로명주소 전자지도에서, 건물 높이는 건축물대장에서 가져왔어요. 대장에 높이가 없는 건물은 층수로 어림했어요.',
    '이 자료로 우리 컴퓨터에서 하루 동안 해가 움직이는 길을 10분 간격으로 따라가며, 주변 건물이 해를 가리는지 계산했어요.',
    '겨울은 12월 22일, 봄·가을은 3월 21일, 여름은 6월 21일이 기준이에요.',
    '시간을 범위로 적은 것은 주변 건물 높이가 10%쯤 다를 때까지 함께 계산해서예요. 광고에 층이 저층이나 중층으로만 적힌 집은 그 안의 여러 층을 함께 계산해서 범위가 더 넓어요.',
    '창문 크기, 발코니, 나무, 땅의 높낮이, 날씨는 넣지 않았어요. 아직 현장에서 재어 맞춰 본 값도 아니에요.',
    '지도 자료의 보안과 이용 조건 때문에 건물 사이의 거리나 위치 같은 자세한 값은 적지 않아요.',
  ]) points.append(el('li',text));
  more.append(el('summary','어떻게 계산했나요?'),points,
    el('p','출처: 행정안전부 주소기반산업지원서비스 도로명주소 전자지도, 국토교통부 건축물대장. 저작권: 해당 주소정보 관리기관. 일조시간: 자체 분석.',{class:'fine'}));
  panel.append(el('h2','햇빛 예상 시간'),
    el('p',`맑은 날 하루, ${sun.direction_basis.split(' ')[0]} 쪽 바깥벽(${sun.direction})에 해가 드는 시간을 계산한 예상이에요. 실제와 다를 수 있으니 보러 가실 때 확인해 주세요.`,{class:'stamp-note'}),list,more);
  return panel;
}
