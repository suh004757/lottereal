import {takeTokenFromFragment} from './privateLink.mjs';
import {readAbout} from './inquiryStart.mjs';
import {mountInquiry} from './inquiryChat.mjs';

const token = takeTokenFromFragment();
// True when the visitor came from a 롯데부동산 page rather than from 잠실살이.
const fromMain = document.referrer.startsWith(`${location.origin}/`) && !document.referrer.startsWith(`${location.origin}/jamsilsari/`);
const chat = mountInquiry(document,{about:readAbout(new URLSearchParams(location.search),sessionStorage),fromMain});
chat.open(token);
addEventListener('hashchange',() => { const next = takeTokenFromFragment(); if (next) chat.open(next); });
