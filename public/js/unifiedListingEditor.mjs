const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const PUBLIC_TYPES = new Set(['매매', '전세', '월세']);
const ACTIVE_TIERS = new Set(['owner_listed', 'site_visit', 'tenant_listed']);
const PUBLIC_DONG = /(?:^|\s|구\s)(잠실동|신천동|송파동)(?=\s|\d|$)/;
const UNIT_NUMBER = /(?:^|[\s,])(?:제?\s*)?\d+\s*호(?:\s|$)/;

function numberOrNull(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function canonicalListingValues(values = {}) {
  return {
    ...values,
    transactionType: String(values.transactionType || '').trim(),
    price: numberOrNull(values.price),
    deposit: numberOrNull(values.deposit),
    monthlyRent: numberOrNull(values.monthlyRent)
  };
}

export function publicationPriceValues(values = {}) {
  const canonical = canonicalListingValues(values);
  if (canonical.transactionType === '매매') return {price: canonical.price};
  if (canonical.transactionType === '전세') return {deposit: canonical.price};
  if (canonical.transactionType === '월세') return {deposit: canonical.deposit, rent: canonical.monthlyRent};
  return {};
}

export function channelEligibility(channel, values = {}) {
  if (channel === 'lotte') return {eligible:true, reason:''};
  if (channel !== 'jamsilsari') return {eligible:false, reason:'게시할 곳을 선택해 주세요.'};
  if (!PUBLIC_TYPES.has(values.transactionType)) return {eligible:false, reason:'잠실살이는 매매·전세·월세만 올릴 수 있습니다.'};
  const address = String(values.address || '').trim();
  if (UNIT_NUMBER.test(address)) return {eligible:false, reason:'잠실살이 소재지에는 호수를 적을 수 없습니다.'};
  if (!PUBLIC_DONG.test(address)) return {eligible:false, reason:'잠실살이는 잠실동·신천동·송파동 매물만 올릴 수 있습니다.'};
  return {eligible:true, reason:''};
}

export function latestPublicationRecord(rows, listingId) {
  if (!UUID.test(String(listingId || '')) || !Array.isArray(rows)) return null;
  const exact = rows.filter(row => row?.listing_id === listingId)
    .sort((a,b) => String(b.verified_at || '').localeCompare(String(a.verified_at || '')));
  return exact[0] || null;
}

export function latestPublication(rows, listingId) {
  const latest = latestPublicationRecord(rows, listingId);
  return latest && ACTIVE_TIERS.has(latest.tier) ? latest : null;
}

export function unlistReadbackStatus(rows, listingId) {
  const latest = latestPublicationRecord(rows, listingId);
  if (latest?.tier === 'withdrawn') return 'applied';
  if (latest && ACTIVE_TIERS.has(latest.tier)) return 'not_applied';
  return 'unknown';
}

export function canRetryPublication(result) {
  return result?.status === 'publication_failed' && UUID.test(String(result.listingId || ''));
}

export function runTwoPhaseListingSave({validate, saveListing, publish, readPublication}) {
  let pending = null;
  let retryState = null;

  async function verifyPublication(listingId, publication, error, before = null) {
    try {
      const rows = await readPublication(listingId);
      const latest = latestPublication(Array.isArray(rows) ? rows : rows ? [rows] : [], listingId);
      if (latest && (!before || latest.verified_at !== before.verified_at)) {
        retryState = null;
        return {status:'published', listingId, publication, recovered:true};
      }
      retryState = {listingId, publication, before};
      return {status:'publication_failed', listingId, publication, error};
    } catch (readError) {
      retryState = null;
      return {status:'publication_unknown', listingId, publication, error:readError};
    }
  }

  async function execute() {
    const checked = await validate();
    if (!checked?.ok) return {status:'invalid', ...checked};
    let saved;
    try {
      saved = await saveListing(checked.listing);
    } catch (error) {
      return {status:'listing_unknown', error};
    }
    const listingId = Array.isArray(saved) ? saved[0]?.id : saved?.id;
    if (!UUID.test(String(listingId || ''))) return {status:'listing_unknown'};
    if (!checked.publication) return {status:'saved', listingId};
    const publication = {...checked.publication, listing_id:listingId};
    try {
      await publish(listingId, publication);
      retryState = null;
      return {status:'published', listingId, publication};
    } catch (error) {
      return verifyPublication(listingId, publication, error, checked.beforePublication);
    }
  }

  return {
    submit() {
      pending ??= execute().finally(() => { pending = null; });
      return pending;
    },
    async retryPublication() {
      if (!retryState) throw new Error('게시되지 않았음이 확인되지 않아 다시 올릴 수 없습니다.');
      if (pending) return pending;
      const {listingId, publication, before} = retryState;
      pending = (async () => {
        try {
          await publish(listingId, publication);
          retryState = null;
          return {status:'published', listingId, publication};
        } catch (error) {
          return verifyPublication(listingId, publication, error, before);
        }
      })().finally(() => { pending = null; });
      return pending;
    }
  };
}
