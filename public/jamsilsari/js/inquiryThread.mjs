import {PRIVATE_TOKEN} from './privateLink.mjs';

// This phone remembers its own inquiries, so nobody has to keep a link or sign in.
const KEY = 'jamsilsari-my-inquiries';
const KEEP = 20;

export function myInquiries(storage = globalThis.localStorage) {
  try {
    const rows = JSON.parse(storage.getItem(KEY) || '[]');
    return Array.isArray(rows) ? rows.filter(row => PRIVATE_TOKEN.test(row?.token || '')) : [];
  } catch { return []; }
}
function save(rows,storage) {
  try { storage.setItem(KEY,JSON.stringify(rows.slice(0,KEEP))); } catch { /* Private browsing: the link on screen still works. */ }
}
export function rememberInquiry({token,listing,title},storage = globalThis.localStorage) {
  if (!PRIVATE_TOKEN.test(token || '')) return;
  save([{token,listing,title,on:new Date().toISOString().slice(0,10)},...myInquiries(storage).filter(row => row.token !== token)],storage);
}
export function forgetInquiry(token,storage = globalThis.localStorage) {
  save(myInquiries(storage).filter(row => row.token !== token),storage);
}
export const inquiryLink = token => PRIVATE_TOKEN.test(token || '') ? `inquiry.html#${token}` : null;

// The stored question carries form labels for the office; the visitor wrote only the last part.
export function askedText(message) {
  const text = String(message || '');
  const at = text.lastIndexOf('문의 내용: ');
  return (at < 0 ? text : text.slice(at+7)).trim();
}
