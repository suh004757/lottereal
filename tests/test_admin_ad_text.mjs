import test from 'node:test';
import assert from 'node:assert/strict';
import {adTexts} from '../public/js/adminAdText.mjs';

const now = new Date('2027-01-01T03:00:00Z');
const item = {title:'예시동 빌라 월세',property_type:'월세',price:'80',deposit:'1000',monthly_rent:'80',
  description:'용도 다세대주택, 전용 38.85㎡\n층 2/6층\n방 3, 욕실 1, 입주 즉시\n## 이런 집입니다\n- **채광**이 좋습니다.\n101동 403호'};
const terms = {location:'서울 송파구 예시동 1-2 403호',use:'다세대주택',area:38.85,floor:2,total_floors:6,rooms:3,baths:1,direction:'남향',direction_basis:'거실 기준',
  parking:8,parking_basis:'건축물대장상 총',fee:5,fee_basis:'정액 관리비',approved_on:'2022-10-14',move_in:'2027-02-20'};

test('the long ad lists every required fact once and the office',() => {
  const {texts,missing} = adTexts(item,terms,null,{now});
  assert.deepEqual(missing,[]);
  for (const line of ['소재지: 서울 송파구 예시동 1-2','종류: 다세대주택','거래: 월세','보증금: 1,000만원','월세: 80만원','관리비: 5만원','전용면적: 38.85㎡ (약 11.8평)','층: 2층 / 총 6층',
    '방·욕실: 방 3개, 욕실 1개','방향: 남향 (거실 기준)','주차: 8대 (건축물대장상 총)','사용승인일: 2022-10-14','입주 가능일: 2027년 2월 20일','개업공인중개사: 서봉현','- 채광이 좋습니다.','이런 집입니다'])
    assert.equal(texts.portal.split('\n').filter(row => row === line).length,1,line);
  for (const text of Object.values(texts)) assert.doesNotMatch(text,/403|\*\*|##|undefined|null|NaN/);
});
test('missing and outdated values are reported, never written',() => {
  const {texts,missing} = adTexts(item,{move_in:'2026-03-05',floor:3},null,{now});
  assert.ok(missing.includes('입주 가능일 (적힌 날짜가 지났습니다)') && missing.includes('층') && missing.includes('관리비'));
  assert.doesNotMatch(texts.portal,/입주 가능일|관리비|^층/m);
});
test('a customer message carries the link only when customers can open it',() => {
  assert.match(adTexts(item,terms,null,{now,link:'https://lottes.co.kr/x'}).texts.kakao,/https:\/\/lottes\.co\.kr\/x/);
  assert.doesNotMatch(adTexts(item,terms,null,{now}).texts.kakao,/https:|자세한 내용/);
});
test('sale, jeonse, hidden floor and free parking read naturally',() => {
  const sale = adTexts({title:'가',property_type:'매매',price:85000},{...terms,parking:0,floor:undefined,floor_band:'저층'},null,{now}).texts;
  assert.match(sale.portal,/매매가: 8억 5,000만원/); assert.match(sale.portal,/주차: 없음/); assert.match(sale.portal,/층: 저층 \/ 총 6층/);
  assert.match(adTexts({title:'가',property_type:'전세',price:30000},terms,null,{now}).texts.naver,/전세금 3억/);
});
