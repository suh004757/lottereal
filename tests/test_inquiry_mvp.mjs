import assert from 'node:assert/strict';
import {
  buildInquiryPayload,
  buildInquiryAnalyticsEvent,
  inquiryValuesFromFormData,
  normalizeInquiryIntent,
  normalizePhone
} from '../public/js/inquiryMvp.js';

const formValues = {
  inquiryType: 'listing',
  sourceChannel: 'zigbang',
  externalListingRef: '12345678',
  name: '홍길동',
  phone: '010-1234-5678',
  callbackTime: 'weekday-evening',
  message: '입주일이 궁금합니다.',
  privacyConsent: true
};

assert.equal(normalizePhone(formValues.phone), '01012345678');
assert.throws(() => normalizePhone('02-123'), /국내 전화번호/);
assert.throws(() => normalizePhone('0507-0000-0000'), /12자리/);
assert.equal(normalizePhone('＋８２ (０)２—００００—００００'), '0200000000');
assert.throws(() => normalizePhone('123456789'), /국내 전화번호/);
for (const [field,n] of [['name',80],['externalListingRef',80],['message',1000]]) {
  assert.doesNotThrow(() => buildInquiryPayload({...formValues,[field]:'🙂'.repeat(n)}));
  assert.throws(() => buildInquiryPayload({...formValues,[field]:'🙂'.repeat(n+1)}), {field});
}
assert.equal(normalizePhone('+82 10 1234 5678', { international: true }), '01012345678');
assert.equal(normalizePhone('+82 2 123 4567', { international: true }), '021234567');
assert.throws(() => normalizePhone('+33 6 12 10 39 89', { international: true }), /Korean phone number/i);
assert.throws(() => normalizePhone('33 6 12 10 39 89', { international: true }), /Korean phone number/i);
assert.throws(() => normalizePhone('00 33 1 23 45 67', { international: true }), /Korean phone number/i);
assert.throws(() => normalizePhone('+1 23', { international: true }), /phone number/i);
assert.throws(() => normalizePhone('+1234567890123456', { international: true }), /phone number/i);
assert.equal(normalizeInquiryIntent('consultation'), 'consultation');
assert.equal(normalizeInquiryIntent('listing'), 'listing');
assert.equal(normalizeInquiryIntent('callback'), 'callback');
assert.equal(normalizeInquiryIntent('consultation<script>'), '');
assert.equal(normalizeInquiryIntent('../listing'), '');
assert.equal(normalizeInquiryIntent(''), '');

const payload = buildInquiryPayload(formValues);
assert.equal(payload.listingId, null);
assert.equal(payload.listingTitle, '직방 매물 12345678');
assert.equal(payload.phone, '01012345678');
assert.equal(payload.metadata.inquiry_type, 'listing');
assert.equal(payload.metadata.source_channel, 'zigbang');
assert.equal(payload.metadata.external_listing_ref, '12345678');
assert.equal(payload.metadata.callback_time, 'weekday-evening');
assert.equal(payload.metadata.privacy_consent, true);

const contactData = new FormData();
for (const [key, value] of Object.entries(formValues)) contactData.set(key, String(value));
contactData.set('privacyConsent', 'on');
assert.equal(inquiryValuesFromFormData(contactData).privacyConsent, true);
contactData.delete('privacyConsent');
assert.equal(inquiryValuesFromFormData(contactData).privacyConsent, false);
assert.match(payload.message, /입주일이 궁금합니다/);

const analytics = buildInquiryAnalyticsEvent(payload);
assert.equal(analytics.name, 'listing_inquiry_complete');
assert.deepEqual(analytics.params, {
  inquiry_type: 'listing',
  source_channel: 'zigbang',
  callback_time: 'weekday-evening'
});
const serializedAnalytics = JSON.stringify(analytics);
assert.equal(serializedAnalytics.includes('01012345678'), false);
assert.equal(serializedAnalytics.includes('12345678'), false);
assert.equal(serializedAnalytics.includes('홍길동'), false);
assert.equal(serializedAnalytics.includes('입주일'), false);

const callbackPayload = buildInquiryPayload({
  inquiryType: 'callback',
  sourceChannel: 'website',
  externalListingRef: '',
  name: '',
  phone: '010 2222 3333',
  callbackTime: 'today-afternoon',
  message: ''
});
assert.equal(callbackPayload.listingTitle, '전화 요청');
assert.equal(buildInquiryAnalyticsEvent(callbackPayload).name, 'callback_request_complete');

const consultationPayload = buildInquiryPayload({
  inquiryType: 'consultation',
  sourceChannel: 'other',
  externalListingRef: '',
  name: '김고객',
  phone: '01099998888',
  callbackTime: 'anytime',
  message: '전세 상담'
});
assert.equal(consultationPayload.listingTitle, '일반 상담');
assert.equal(buildInquiryAnalyticsEvent(consultationPayload).name, 'general_inquiry_complete');

const internationalPayload = buildInquiryPayload({
  inquiryType: 'consultation',
  sourceChannel: 'website',
  externalListingRef: '',
  name: 'Example User',
  phone: '+82 10 5555 0142',
  callbackTime: 'anytime',
  message: 'Cat-friendly furnished rental',
  privacyConsent: true
}, { locale: 'en' });
assert.equal(internationalPayload.phone, '01055550142');
assert.equal(internationalPayload.listingTitle, 'General inquiry');
assert.equal(internationalPayload.metadata.locale, 'en');
assert.equal(internationalPayload.metadata.entry_surface, 'international-rental-widget');
assert.match(internationalPayload.message, /Inquiry type: General inquiry/);
assert.equal(JSON.stringify(buildInquiryAnalyticsEvent(internationalPayload)).includes('Example User'), false);

console.log('inquiry MVP payload tests passed');
