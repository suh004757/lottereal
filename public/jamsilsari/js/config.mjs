// Release switches require the SDD human gates; never read these from the URL.
export const ENABLE_SIGN_IN = false;
// H1, D0-8, H3/H4 and M4 acceptance: do not enable for real contracts before review.
export const ENABLE_CONTRACTS = false;
export const ENABLE_REQUESTS = false;
export const MEMBER_LISTINGS_ENABLED = false; // Owner-gated public member inventory.
export const MEMBER_INQUIRY_ROUTING_ENABLED = false; // P2-H4: owner-gated, no contact sharing.
export const MEMBER_PHOTOS_ENABLED = false; // Needs the private bucket in office-member-photos.local.sql and a public delivery path.
export const KAKAO_MAP_JS_KEY = ''; // H8: domain-restricted JavaScript key only.
export const MAP_CSP_APPROVED = false;
