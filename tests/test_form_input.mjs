import assert from 'node:assert/strict';
import test from 'node:test';
import {MONEY_MAX,readManwon} from '../public/js/utils/manwonInput.mjs';
import {koreanPhone,readDecimal} from '../public/js/utils/formInput.mjs';
import {seekPayload,validateSeek} from '../public/jamsilsari/js/seekModel.mjs';
import {readFilters} from '../public/jamsilsari/js/browseFilters.mjs';
import {listingDraftFromForm,validMemberTitle,validMemberDescription,memberVisitPayload} from '../public/jamsilsari/js/memberListingForm.mjs';
import {formatManwon,validateRequest} from '../public/jamsilsari/js/listingRequestForm.mjs';

test('manwon grammar parses supported formats without guessing or rounding', () => {
  for (const raw of ['35000','35,000',' ３５，０００　','35000만원','3.5억','3억 5천','3억 5천만원','3억5000','350000000원','3억 5천만','3억5천만 원','3억 5000만']) {
    assert.deepEqual(readManwon(raw),{value:35000n,text:'3억 5,000만원'},raw);
  }
  assert.equal(readManwon('3억').value,30000n);
  for (const [raw,value] of [['5천만',5000n],['5천만원',5000n],['2천5백만원',2500n],['1억 2천5백만',12500n],['1억 5백만원',10500n],['5백만',500n],['50만',50n],['3억원',30000n]]) assert.equal(readManwon(raw).value,value,raw);
  for (const raw of ['5천','5백','1천500만','3.5억 5천만','1,5천만','만원']) assert.equal(readManwon(raw).error,'syntax',raw);
  assert.equal(readManwon('1억 2,000만원').value,12000n);
  for (const raw of ['1.5','1.5만원','삼억','3억 5','12-3','350000001원','35,00','3.00001억','3.5억 5천','3억 10000만원']) assert.equal(readManwon(raw).error,'syntax',raw);
  for (const max of Object.values(MONEY_MAX)) {
    assert.equal(readManwon(max,{max}).value,max);
    assert.equal(readManwon(max+1n,{max}).error,'max');
  }
});

test('seek and request display and send the same amount; search URLs normalize too', () => {
  const seek = {transaction_type:'월세',places:['합성동'],rooms:'1개',move_in:'빨리',phone:'+82 (0)10-0000-0000',privacy_consent:true,budget_manwon:'3.5억',monthly_rent_manwon:'1.5'};
  assert.ok(validateSeek(seek).errors.monthly);
  assert.ok(validateSeek({...seek,budget_manwon:'1,000,000,000'}).errors.budget);
  const {value,errors} = validateSeek({...seek,monthly_rent_manwon:'100만원',name:'🙂'.repeat(30)});
  assert.deepEqual(errors,{});
  assert.equal(seekPayload(value).p_budget_manwon,35000);
  assert.equal(seekPayload(value).p_monthly_rent_manwon,100);
  assert.equal(seekPayload(value).p_phone,'01000000000');
  assert.ok(validateSeek({...seek,name:'🙂'.repeat(31)}).errors.name);
  const request = {transaction_type:'매매',property_type:'빌라',owner_role:'소유자',owner_name:'🙂'.repeat(30),owner_phone:'(02) 0000-0000',address_text:'시험시 합성동 0',district:'합성동',price_manwon:'3.5억',area_m2:' ８４．５㎡ ',privacy_consent:true,brokerage_consent:true};
  const out = validateRequest(request);
  assert.deepEqual(out.errors,{});
  assert.equal(out.payload.price_manwon,'35000');
  assert.equal(out.payload.area_m2,84.5);
  assert.equal(formatManwon(request.price_manwon),formatManwon(out.payload.price_manwon));
  assert.equal(formatManwon('3억 5'),'');
  assert.match(validateRequest({...request,address_text:'합성동'}).errors.address_text,/건물번호/);
  assert.match(validateRequest({...request,owner_name:' '}).errors.owner_name,/연락받을 분/);
  assert.ok(validateRequest({...request,description:'🙂'.repeat(1001)}).errors.description);
  const opts = readFilters(new URLSearchParams({type:'월세',maxPrice:'３．５억',minRent:'1.5'}),[]);
  assert.deepEqual(opts,{type:'월세',maxPrice:'35000'});
});

test('domestic numbers only; decimal physical measures and code point limits', () => {
  for (const [raw,expected] of [['  ＋８２ (０)１０‑００００−００００  ','01000000000'],['(02) 000-0000','020000000'],['+82 010-0000-0000','01000000000'],['82 2 000 0000','020000000'],['031 000 0000','0310000000'],['070 0000 0000','07000000000'],['0507 0000 0000','050700000000']]) assert.equal(koreanPhone(raw),expected);
  for (const raw of ['123456789','+1 000 000 0000','0100000000','070000000','010-0000-0000 ext 1']) assert.equal(koreanPhone(raw),null,raw);
  assert.equal(koreanPhone('0507 0000 0000',{maxLength:11}),null);
  assert.equal(readDecimal('.5'),0.5);
  assert.equal(readDecimal(' ８４㎡ ',{area:true}),84);
  assert.equal(readDecimal('84.1234567',{area:true}),null);
  const form = new FormData();
  for (const [key,value] of Object.entries({transaction_type:'월세',deposit:'3억5000',rent:'１００',fee:'0만원',parking:'.5',area:'８４．５㎡'})) form.set(key,value);
  const {legal_display:d} = listingDraftFromForm(form);
  assert.deepEqual([d.deposit,d.rent,d.fee,d.parking,d.area],[35000,100,0,.5,84.5]);
  assert.equal(validMemberTitle('합성'),false);
  assert.equal(validMemberTitle('🙂'.repeat(60)),true);
  assert.equal(validMemberTitle('🙂'.repeat(61)),false);
  assert.equal(validMemberDescription('🙂'.repeat(1000)),true);
  assert.equal(validMemberDescription('🙂'.repeat(1001)),false);
  assert.ok(memberVisitPayload({visited_on:'2026-12-29',visitor:'🙂'.repeat(30),scope:'🙂'.repeat(300)},'2026-12-30'));
});
