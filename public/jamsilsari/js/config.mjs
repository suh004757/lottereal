// Release switches require the SDD human gates; never read these from the URL.
export const ENABLE_SIGN_IN = true; // Owner approved 2026-12-25; needs 039, 040 and 042 on the database.
// Off until a mail service is connected: the built-in sender allows 2 messages an hour.
export const ENABLE_EMAIL_SIGN_IN = false;
// Needs apply-046 and the Kakao provider. To stop, turn the provider off first, then this.
export const ENABLE_KAKAO_SIGN_IN = true;
// Both versions must match the database check (040/046).
export const GOOGLE_CONSENT_VERSION = '2026-12-25';
export const KAKAO_CONSENT_VERSION = '2026-12-25-kakao';
export const CONSENT_VERSION = ENABLE_KAKAO_SIGN_IN ? KAKAO_CONSENT_VERSION : GOOGLE_CONSENT_VERSION;
// H1, D0-8, H3/H4 and M4 acceptance: do not enable for real contracts before review.
export const ENABLE_CONTRACTS = false;
export const ENABLE_REQUESTS = true; // Owner approved 2026-12-25; needs 041 on the database.
export const MEMBER_LISTINGS_ENABLED = true; // Owner approved 2026-12-25; needs P2-M1 on the database. No office is invited yet.
export const MEMBER_INQUIRY_ROUTING_ENABLED = false; // P2-H4: owner-gated, no contact sharing.
export const MEMBER_PHOTOS_ENABLED = false; // Owner-gated: requires private SQL + member-photo Edge verification first.
// Public JavaScript key for the map and sharing: Kakao accepts it only from https://lottes.co.kr.
export const KAKAO_JS_KEY = '9174cdd18ed7d19310f149f060474d4c';
export const MAP_CSP_APPROVED = true; // index.html and listing.html allow the two Kakao script hosts.
