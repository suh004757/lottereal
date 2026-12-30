import {ownLegalFacts, tenantLabel} from './legalListing.mjs';

export const JAMSILSARI_PUBLIC_VERIFICATION_SOURCE = 'pf_public_listing_verifications_h1';
export const JAMSILSARI_LEGACY_VERIFICATION_PROJECTION =
  'listing_id,tier,listing_scope,verified_at,transaction_type,legal_display,tenant_method';
export const JAMSILSARI_OFFICIAL_EVIDENCE_PROJECTION = `${JAMSILSARI_LEGACY_VERIFICATION_PROJECTION},official_field_evidence`;
export const JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION = `${JAMSILSARI_OFFICIAL_EVIDENCE_PROJECTION},publication_stage,imported_field_provenance`;

export function isJamsilsariPublicVerification(verification) {
  return verification?.tier !== 'withdrawn'
    && ownLegalFacts(verification?.legal_display, verification?.transaction_type) !== null
    && (verification.transaction_type !== '단기임대' ||
      (verification.tier === 'ad_unconfirmed' && verification.publication_stage == null))
    && (verification.tier !== 'tenant_listed'
      || (['전세', '월세'].includes(verification.transaction_type) && tenantLabel(verification.tenant_method)));
}
