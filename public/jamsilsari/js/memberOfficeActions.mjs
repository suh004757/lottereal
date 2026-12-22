import {memberListingPayload, memberVisitPayload} from './memberListingForm.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const postingRoles = new Set(['대표','소속공인중개사']);
const isId = value => typeof value === 'string' && uuid.test(value);

export function reviewDue(row, now = Date.now()) {
  if (row?.status !== 'active' || typeof row.last_confirmed_at !== 'string' || !Number.isFinite(now)) return false;
  const last = Date.parse(row.last_confirmed_at);
  return Number.isFinite(last) && now - last >= 25 * 86400000;
}

export function officeContext(data) {
  if (!isId(data?.office_id) || (!postingRoles.has(data.role) && data.role !== '중개보조원')) return null;
  return {officeId:data.office_id,role:data.role};
}

export function editDraftFromRow(context, row) {
  if (!isId(context?.officeId) || !postingRoles.has(context.role) || !isId(row?.id) ||
      row.office_id !== context.officeId || !['active','paused'].includes(row.status) ||
      !Array.isArray(row.photo_paths) || !row.legal_display ||
      (row.description != null && typeof row.description !== 'string')) return null;
  return {title:row.title,transaction_type:row.transaction_type,legal_display:{...row.legal_display},
    mandate_basis:{...row.mandate_basis},price_basis:{...row.price_basis},co_brokerage:row.co_brokerage === true,
    photo_paths:[...row.photo_paths],description:row.description};
}

export function listingCommand(context, row, action, input, today) {
  if (!isId(context?.officeId) || !postingRoles.has(context.role)) return null;
  if (action === 'post') {
    if (row != null) return null;
    const payload = memberListingPayload(input,{officeId:context.officeId,today});
    return payload ? ['member_post_listing',{payload}] : null;
  }
  if (!isId(row?.id) || row.office_id !== context.officeId || !['active','paused'].includes(row.status)) return null;
  const listing_id = row.id;
  switch(action) {
    case 'edit': {
      const payload = memberListingPayload(input,{officeId:context.officeId,today});
      return payload ? ['member_update_listing',{listing_id,payload}] : null;
    }
    case 'confirm': return row.status === 'active' ? ['member_confirm_listing',{listing_id}] : null;
    case 'complete': return ['member_close_listing',{listing_id,new_status:'completed',source:'deal_completed'}];
    case 'withdraw': return ['member_close_listing',{listing_id,new_status:'unlisted',source:'mandate_withdrawn'}];
    case 'unlist': return ['member_close_listing',{listing_id,new_status:'unlisted',source:'member'}];
    case 'visit': {
      const visit = memberVisitPayload(input,today);
      return visit ? ['member_record_visit',{listing_id,visit}] : null;
    }
    default: return null;
  }
}
