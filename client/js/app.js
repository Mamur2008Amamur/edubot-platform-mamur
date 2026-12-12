const API = '/api';
window.API = API;
let currentUser = null, token = null, chatHistory = [];
let pendingForgotEmail = '';

function getAuthToken() {
  return sessionStorage.getItem('edubot_token') || '';
}

function setAuthToken(value) {
  token = value || null;
  if (value) sessionStorage.setItem('edubot_token', value);
  else sessionStorage.removeItem('edubot_token');
  localStorage.removeItem('edubot_token');
}
window.getAuthToken = getAuthToken;

// ===== BARCHA FOYDALANUVCHILAR VA EMAILLAR UCHUN 0 XP TOZALASH (BOSHQATDAN YECHISH TIZIMI) =====
const APP_ZERO_RESET_KEY = 'edubot_clean_slate_2026_v12_brand_new_zero';
if (localStorage.getItem('edubot_reset_version') !== APP_ZERO_RESET_KEY) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (
        k.startsWith('ep_') || 
        k.startsWith('math_progress_') || 
        k.startsWith('edubot_badges_') || 
        k.startsWith('edubot_math_progress') ||
        k === 'edubot_deutsch_prog' ||
        k === 'edubot_chart_cache' ||
        k === 'edubot_recent_xp_awards' ||
        k === 'german1v1Questions'
      )) {
        localStorage.removeItem(k);
      }
    }
    const rawU = localStorage.getItem('edubot_user');
    if (rawU) {
      const u = JSON.parse(rawU);
      u.xp = 0;
      u.xpHistory = [];
      u.streak = 0;
      u.coursesCompleted = 0;
      u.testsCompleted = 0;
      localStorage.setItem('edubot_user', JSON.stringify(u));
    }
  } catch (e) {}
  localStorage.setItem('edubot_reset_version', APP_ZERO_RESET_KEY);
}

// ===== HELPER FUNCTIONS (MOVED TO TOP) =====
const getP = () => { try { return JSON.parse(localStorage.getItem('ep_' + (currentUser?._id || currentUser?.id || '')) || '{}'); } catch (e) { return {}; } };
const saveP = (p) => { localStorage.setItem('ep_' + (currentUser?._id || currentUser?.id || ''), JSON.stringify(p)); };
const getCP = (cid) => { return getP()[cid] || { done: [], level: 0, xp: 0, passed: false, testPassed: false }; };

function sanitizeUser(u) {
  if (!u) return u;
  if (Array.isArray(u.xpHistory)) {
    u.xpHistory = u.xpHistory.filter(h => {
      if (!h || !h.amount) return false;
      const amt = Number(h.amount) || 0;
      if (amt <= 0) return false;
      if (h.source === 'seed') return false;
      if (h.label && (h.label.includes("Boshlang'ich") || h.label.includes('Admin XP') || h.label.includes('seed'))) return false;
      if (amt === 1500 || amt === 1605 || amt === 9999 || amt === 200 || amt === 100) {
        if (h.source !== 'course' && h.source !== 'math' && h.source !== 'quest') return false;
      }
      return true;
    });
  } else {
    u.xpHistory = [];
  }
  let histTotal = u.xpHistory.reduce((sum, h) => sum + (Number(h.amount) || 0), 0);
  const localXP = Object.values(getP()).reduce((s, c) => s + (c.xp || 0), 0);
  let realXP = (histTotal > 0 || localXP > 0) ? Math.max(histTotal, localXP) : 0;
  u.xp = realXP;
  if (realXP === 0) u.streak = 0;
  return u;
}

const totalXP = () => {
  if (currentUser) {
    sanitizeUser(currentUser);
    return currentUser.xp || 0;
  }
  return Object.values(getP()).reduce((s, c) => s + (c.xp || 0), 0);
};
const calcLevel = (xp) => { return Math.floor(xp / 500) + 1; };
const doneCourses = () => { return Object.values(getP()).filter(c => c.passed).length; };
const doneTests = () => { return Object.values(getP()).filter(c => c.testPassed).length; };

function makeSvgPlaceholder(label = 'EduBot', bgA = '#7c6aff', bgB = '#00c4e8') {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop stop-color="${bgA}" offset="0%"/>
          <stop stop-color="${bgB}" offset="100%"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#g)"/>
      <circle cx="120" cy="120" r="90" fill="rgba(255,255,255,0.12)"/>
      <circle cx="670" cy="370" r="140" fill="rgba(255,255,255,0.08)"/>
      <rect x="80" y="170" width="640" height="160" rx="24" fill="rgba(8,12,24,0.25)" stroke="rgba(255,255,255,0.25)"/>
      <text x="400" y="260" text-anchor="middle" font-size="54" font-family="Arial, sans-serif" fill="white" font-weight="700">${label}</text>
    </svg>
  `;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function attachImageFallbacks() {
  document.querySelectorAll('img').forEach((img) => {
    if (!img.src || !img.src.startsWith('http')) return;
    const fallback = makeSvgPlaceholder((img.alt || img.title || 'EduBot').slice(0, 14), '#7c6aff', '#00c4e8');
    img.onerror = () => {
      img.onerror = null;
      img.src = fallback;
      img.style.objectFit = 'cover';
    };
  });
}

document.addEventListener('DOMContentLoaded', attachImageFallbacks);

const SVG_ICON_SET = {
  bolt: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M13 2L4 13h5l-1 9 9-11h-5l1-9z" fill="currentColor"/></svg>',
  level: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2l2.8 5.7L21 8.5l-4.5 4.4 1.1 6.1L12 0l-5.6 3.1 1.1-6.1L3 8.5l6.2-.8L12 2zm0 8.5l-1.1 2.3-2.5.4 1.8 1.8-.4 2.5L12 0l2.2 1.1-.4-2.5 1.8-1.8-2.5-.4L12 10.5z" fill="currentColor" opacity="0.9"/><path d="M7 16.5h10v1.5H7z" fill="currentColor" opacity="0.8"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v17H7.5A2.5 2.5 0 0 0 5 21.5V4.5zm0 0V20a2.5 2.5 0 0 1 2.5-2.5H19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 6h7M9 10h7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  brain: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 4.5A3.5 3.5 0 0 0 5.5 8v1.1A2.9 2.9 0 0 0 4 12v2.5A3.5 3.5 0 0 0 7.5 18H9v1.5a1.5 1.5 0 0 0 3 0V18h3.5A3.5 3.5 0 0 0 19 14.5V12a2.9 2.9 0 0 0-1.5-2.6V8A3.5 3.5 0 0 0 15 4.5a3.3 3.3 0 0 0-1.1.2 3.7 3.7 0 0 0-1.9-1.1A3.5 3.5 0 0 0 9 4.5zM10 8.5h4M10 11.5h4M12 8v7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 18.5V16H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H10l-4 3.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 9h8M8 12h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8L12 2zm6 11l.9 2.1L21 16l-2.1.9L18 19l-.9-2.1L15 16l2.1-.9L18 13zm-12 0l.9 2.1L9 16l-2.1.9L6 19l-.9-2.1L3 16l2.1-.9L6 13z" fill="currentColor"/></svg>',
  video: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="6" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15 10l6-4v12l-6-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  medal: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 3h8l1.5 5.5L12 11l-5.5-2.5L8 3zm-1 9.5L3 18l4.5 1.5L9 22l1.5-5.5L8 12.5zm10 0L16 12.5l-1.5 4L15 22l4.5-2.5L21 18l-4-5.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chart: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 18V8M10 18V4M16 18v-7M22 18V10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M2 20h20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  computer: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2.5" y="4.5" width="19" height="12" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 19.5h8M12 16.5v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  shield: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2l7 3v6c0 4.2-2.8 8.3-7 10-4.2-1.7-7-5.8-7-10V5l7-3zm0 5v6m-3-3h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  target: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a8 8 0 1 0 9.5 9.5z" fill="currentColor"/></svg>',
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  rocket: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 4a7 7 0 0 1 5 5l-6 6-5-5 6-6zm-7 7l-4 4 4 4 4-4-4-4zm10 4l-4 4 4 4 4-4-4-4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="14" cy="10" r="1.5" fill="currentColor"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.2 4.2L19 2.8" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 16h12l-1.5-9.5A4.5 4.5 0 0 0 12 3a4.5 4.5 0 0 0-4.5 3.5L6 16zm3 4h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 8.5A3.5 3.5 0 1 1 12 15.5A3.5 3.5 0 0 1 12 8.5zm8.5 3.5l-1.5-.7a7.1 7.1 0 0 0-.7-1.8l.9-1.5-1.9-1.9-1.5.9a7.1 7.1 0 0 0-1.8-.7L12 2.5l-1.9 1.4a7.1 7.1 0 0 0-1.8.7L6.8 4.7 4.9 6.6l.9 1.5a7.1 7.1 0 0 0-.7 1.8L3.5 11l1.4 1.9a7.1 7.1 0 0 0 .7 1.8l-.9 1.5 1.9 1.9 1.5-.9c.6.3 1.2.5 1.8.7l.7 1.5L12 21.5l1.9-1.4a7.1 7.1 0 0 0 1.8-.7l1.5.9 1.9-1.9-.9-1.5c.3-.6.5-1.2.7-1.8l1.5-.7z" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 4h8v3a4 4 0 0 1-8 0V4zm-1 0H5a2 2 0 0 0 2 2m12-2h3a2 2 0 0 1-2 2M7 18h10v2H7zm2-8h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 12v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 7l8 6 8-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5" y="10" width="14" height="10" rx="2.25" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M8 10V7.5A4 4 0 0 1 16 7.5V10" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  user: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8" r="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 18.2c1.4-2.7 4.1-4.2 7-4.2s5.6 1.5 7 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  key: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="8.5" cy="15.5" r="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M11.6 15.5H21v4h-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.5 15.5V13m2.5-3.5h2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.8l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 0l-5.6 3 1.1-6.2L3 9.4l6.2-.9L12 2.8z" fill="currentColor"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3M7 7l1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  xmark: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 1 0 2 5.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  checkmark: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.2 4.2L19 2.8" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  volume: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 10v4h4l5 4V6l-5 4H4zM17 9a5 5 0 0 1 0 6m2.5-8.5a8.5 8.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mic: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="3" width="6" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-4 0h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  palette: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 1.4-3.4 1.8 1.8 0 0 1 1.3-3.1H18a3 3 0 0 0 3-3c0-4.7-4-8.5-9-8.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="7.5" cy="11" r="1" fill="currentColor"/><circle cx="10" cy="7.5" r="1" fill="currentColor"/><circle cx="15" cy="8" r="1" fill="currentColor"/></svg>',
  users: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="9" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0m1-8a3 3 0 1 0 0-6m1 8a5 5 0 0 1 4 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="5" width="17" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17M8 13h2m4 0h2m-8 4h2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  home: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2v-9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.8" cy="10.8" r="6.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  award: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m8.5 13-1 8 4.5-2.5 4.5 2.5-1-8M9.5 8.5l1.7 1.7 3.3-3.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m4 16.5-.8 4.3 4.3-.8L19.8 7.7a2.1 2.1 0 0 0-3-3L4 16.5zM14.8 6.7l3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5h3v14H8zm5 0h3v14h-3z" fill="currentColor"/></svg>',
  hash: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 3 7 21m10-18-2 18M4 9h17M3 15h17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
};
const ICON_MAP = {
  '⚡':'bolt', '🏅':'medal', '📊':'chart', '💻':'computer', '🤖':'chat', '✨':'spark', '🎬':'video', '⚔️':'shield', '❌':'target', '📈':'chart', '🚀':'rocket', '🎯':'target', '✅':'check', '🔔':'bell', '⚙️':'gear', '📚':'book', '📖':'book', '🧠':'brain', '🌙':'moon', '☀️':'sun', '💎':'spark', '🏆':'trophy', '🎓':'book', '📌':'target', '💬':'chat', '☰':'menu', '🎉':'spark', '📧':'mail', '📩':'mail', '🔒':'lock', '👤':'user', '🔑':'key', '⭐':'star', '✦':'spark', '🔊':'volume', '🎙️':'mic', '🎤':'mic', '🐢':'clock', '⏱️':'clock', '⏰':'clock', '🎨':'palette', '👥':'users', '📅':'calendar', '🏠':'home', '🔍':'search', '❓':'chat', '🛡️':'shield', '🔄':'refresh', '💡':'spark', '📝':'book', '📐':'target', '🗣️':'chat', '👨‍🏫':'user', '👩‍🏫':'user', '👍':'check', '💪':'bolt', '🎊':'spark', '📹':'video', '🔥':'bolt', '👩':'user', '😊':'star', '😐':'clock', '😔':'user', '👆':'target', '💳':'lock', '🔐':'lock', '⚠️':'bell', '🛠️':'gear', '✏️':'edit', '✍️':'edit', '🧑‍🏫':'user', '⏸':'pause', '🔢':'hash'
};

function escapeHtml(value = '') {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function getUiIcon(name, color = 'currentColor', size = 18) {
  const iconDef = SVG_ICON_SET[name] || SVG_ICON_SET.bolt;
  return `<span class="ui-icon" style="display:inline-flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;color:${color};flex-shrink:0;vertical-align:middle;line-height:1">${iconDef}</span>`;
}

function replaceLeadingEmojiIcon(el) {
  if (el.querySelector('svg')) return;
  for (const node of el.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE) continue;
    const text = node.nodeValue || '';
    const match = text.match(/^(\s*)(\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*)/u);
    if (!match) continue;
    const iconName = ICON_MAP[match[2]] || ICON_MAP[match[2].replace(/\uFE0F/g, '')];
    if (!iconName) return;
    const fragment = document.createDocumentFragment();
    if (match[1]) fragment.appendChild(document.createTextNode(match[1]));
    const icon = document.createElement('span');
    icon.className = 'ui-icon ui-icon-inline';
    icon.innerHTML = SVG_ICON_SET[iconName] || SVG_ICON_SET.spark;
    fragment.appendChild(icon);
    if (text.slice(match[0].length)) fragment.appendChild(document.createTextNode(text.slice(match[0].length)));
    node.replaceWith(fragment);
    return;
  }
}

function applySvgIcons(root = document) {
  const query = (selector) => {
    const elements = Array.from(root.querySelectorAll(selector));
    if (root instanceof Element && root.matches(selector)) elements.unshift(root);
    return elements;
  };
  query('.nav-icon, .sidebar-brand-icon').forEach((el) => {
    if (el.children.length > 0) return;
    const text = (el.textContent || '').trim();
    const name = ICON_MAP[text] || ICON_MAP[text.replace(/\uFE0F/g, '')];
    if (name) el.innerHTML = getUiIcon(name, 'currentColor', 18);
  });

  query('.badge-mini').forEach((el) => {
    const text = (el.getAttribute('title') || '').trim();
    const match = [...text].find(ch => ICON_MAP[ch] || ICON_MAP[ch.replace(/\uFE0F/g, '')]);
    if (match) {
      const name = ICON_MAP[match] || ICON_MAP[match.replace(/\uFE0F/g, '')];
      el.innerHTML = getUiIcon(name, '#fff', 16);
    }
  });

  query('button, h1, h2, h3, .page-title, .arena-topic-sec, .arena-player-avatar, .big-emoji, .stat-icon, .auth-field-label, .topbar-btn, .mob-nav-icon, .msg-avatar').forEach(replaceLeadingEmojiIcon);
}

function initSvgIcons() {
  applySvgIcons();
  const normalizePointsLabels = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (!parent || /^(SCRIPT|STYLE|TEXTAREA|INPUT)$/i.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
        return /\bXP\b/i.test(node.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => { node.nodeValue = node.nodeValue.replace(/\bXP\b/gi, 'Ball'); });
  };
  normalizePointsLabels(document.body);
  const iconObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
          normalizePointsLabels(node);
          applySvgIcons(node);
        } else if (node.nodeType === Node.TEXT_NODE && node.parentElement) {
          if (/\bXP\b/i.test(node.nodeValue || '') && !/^(SCRIPT|STYLE|TEXTAREA|INPUT)$/i.test(node.parentElement.tagName)) {
            node.nodeValue = node.nodeValue.replace(/\bXP\b/gi, 'Ball');
          }
          applySvgIcons(node.parentElement);
        }
      });
    });
  });
  if (document.body) iconObserver.observe(document.body, { childList: true, subtree: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSvgIcons, { once: true });
} else {
  initSvgIcons();
}

function getMyVocabularyStorageKey() {
  const userId = currentUser?._id || currentUser?.id || 'guest';
  return `edubot_my_vocabulary_${userId}`;
}

function getMyVocabulary() {
  try {
    const items = JSON.parse(localStorage.getItem(getMyVocabularyStorageKey()) || '[]');
    return Array.isArray(items) ? items : [];
  } catch (error) {
    console.warn('Lug‘atni o‘qib bo‘lmadi:', error.message);
    return [];
  }
}

function saveLessonVocabulary(language, words, lessonTitle) {
  const existing = getMyVocabulary();
  const seen = new Set(existing.map((item) => `${item.language}:${String(item.word || '').toLocaleLowerCase()}`));
  (Array.isArray(words) ? words : []).forEach((item) => {
    if (!item || !item.word) return;
    const key = `${language}:${String(item.word).toLocaleLowerCase()}`;
    if (seen.has(key)) return;
    existing.push({
      language,
      word: String(item.word),
      meaning: String(item.uz || item.meaning || ''),
      article: String(item.article || ''),
      lesson: String(lessonTitle || ''),
      pronunciationAwarded: false
    });
    seen.add(key);
  });
  try {
    localStorage.setItem(getMyVocabularyStorageKey(), JSON.stringify(existing));
  } catch (error) {
    console.warn('Lug‘atni saqlab bo‘lmadi:', error.message);
  }
}

function openMyVocabulary() {
  let modal = document.getElementById('myVocabularyModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'myVocabularyModal';
    modal.className = 'lesson-quiz-overlay';
    modal.innerHTML = '<section class="lesson-quiz-dialog" role="dialog" aria-modal="true" aria-labelledby="myVocabularyTitle"><button type="button" class="lesson-quiz-close" onclick="closeMyVocabulary()" aria-label="Yopish">×</button><h2 id="myVocabularyTitle">Mening lug‘atim</h2><p class="lesson-quiz-subtitle">O‘tilgan mavzulardagi yangi so‘zlar shu yerda saqlanadi.</p><div id="myVocabularyList"></div></section>';
    modal.addEventListener('click', (event) => {
      if (event.target === modal) closeMyVocabulary();
    });
    document.body.appendChild(modal);
  }
  const list = modal.querySelector('#myVocabularyList');
  const words = getMyVocabulary();
  list.replaceChildren();
  if (!words.length) {
    const empty = document.createElement('p');
    empty.className = 'lesson-quiz-subtitle';
    empty.textContent = 'Hozircha lug‘atga so‘z qo‘shilmagan.';
    list.appendChild(empty);
  } else {
    words.forEach((item, index) => {
      const row = document.createElement('article');
      row.className = 'my-vocab-row';
      const details = document.createElement('div');
      const word = document.createElement('strong');
      word.textContent = `${item.article ? `${item.article} ` : ''}${item.word}`;
      const meaning = document.createElement('div');
      meaning.textContent = item.meaning || item.lesson || '';
      details.append(word, meaning);
      const actions = document.createElement('div');
      actions.className = 'my-vocab-actions';
      const listen = document.createElement('button');
      listen.type = 'button';
      listen.textContent = 'Tinglash';
      listen.onclick = () => item.language === 'de'
        ? window.speakGermanWord?.(`${item.article ? `${item.article} ` : ''}${item.word}`)
        : window.speakEnglishWord?.(item.word, false);
      const pronounce = document.createElement('button');
      pronounce.type = 'button';
      pronounce.textContent = 'Talaffuzni tekshirish';
      pronounce.onclick = () => checkMyVocabularyPronunciation(index);
      actions.append(listen, pronounce);
      row.append(details, actions);
      list.appendChild(row);
    });
  }
  modal.classList.add('open');
}

function closeMyVocabulary() {
  document.getElementById('myVocabularyModal')?.classList.remove('open');
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const modal = document.querySelector('.lesson-quiz-overlay.open');
  if (!modal) return;
  if (modal.id === 'myVocabularyModal') closeMyVocabulary();
  else closeLessonQuizModal(modal.id);
});

function openLessonQuizModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.classList.add('open');
  document.body.classList.add('lesson-quiz-open');
  modal.querySelector('.lesson-quiz-close')?.focus();
}

function closeLessonQuizModal(modalId) {
  document.getElementById(modalId)?.classList.remove('open');
  if (!document.querySelector('.lesson-quiz-overlay.open')) {
    document.body.classList.remove('lesson-quiz-open');
  }
}

function checkLessonWordPronunciation(language, word, article = '') {
  const expectedWord = String(word || '').trim();
  if (!expectedWord) return;
  saveLessonVocabulary(language, [{ word: expectedWord, article }], '');
  const target = `${article ? `${article} ` : ''}${expectedWord}`.toLocaleLowerCase();
  const index = getMyVocabulary().findIndex((item) =>
    item.language === language && `${item.article ? `${item.article} ` : ''}${item.word}`.toLocaleLowerCase() === target
  );
  if (index >= 0) checkMyVocabularyPronunciation(index);
}

function checkMyVocabularyPronunciation(index) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const words = getMyVocabulary();
  const item = words[index];
  if (!item) return;
  if (!Recognition) {
    alert('Bu brauzer nutqni aniqlashni qo‘llab-quvvatlamaydi. Chrome yoki Edge brauzerini sinab ko‘ring.');
    return;
  }

  const recognition = new Recognition();
  recognition.lang = item.language === 'de' ? 'de-DE' : 'en-US';
  recognition.interimResults = false;
  recognition.maxAlternatives = 3;
  const target = `${item.article ? `${item.article} ` : ''}${item.word}`;
  const normalize = (value) => value.toLocaleLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

  recognition.onresult = (event) => {
    const heard = Array.from(event.results[0] || []).map((result) => normalize(result.transcript));
    const expected = normalize(target);
    const passed = heard.some((transcript) => transcript === expected || transcript.includes(expected));
    if (passed) {
      const alreadyAwarded = item.pronunciationAwarded;
      if (!alreadyAwarded) {
        item.pronunciationAwarded = true;
        words[index] = item;
        localStorage.setItem(getMyVocabularyStorageKey(), JSON.stringify(words));
        recordServerXP(1, 'pronunciation', `Talaffuz: ${item.word}`);
      }
      alert(alreadyAwarded
        ? 'Barakalla! So‘zni to‘g‘ri aytdingiz. Bu so‘z uchun Ball avval berilgan.'
        : 'Barakalla! So‘zni to‘g‘ri aytdingiz. +1 Ball');
    } else {
      alert(`Hozircha mos kelmadi. To‘g‘ri talaffuz: ${target}. Yana urinib ko‘ring.`);
      if (item.language === 'de') window.speakGermanWord?.(target);
      else window.speakEnglishWord?.(item.word, false);
    }
  };
  recognition.onerror = (event) => {
    alert(event.error === 'not-allowed'
      ? 'Mikrofonga ruxsat berilmadi. Brauzer sozlamalaridan mikrofonni yoqing.'
      : 'Ovozni aniqlashda xatolik yuz berdi. Qayta urinib ko‘ring.');
  };
  recognition.start();
}

// ===== NAVIGATION HELPERS =====


const courseCard = (c) => {
  const cp = getCP(c.id);
  let doneCnt = (cp && Array.isArray(cp.done)) ? cp.done.length : 0;
  let totalCnt = (c.lessons && c.lessons.length) || 1;
  if (c.id === 7 && typeof DEUTSCH_LEVELS !== 'undefined' && typeof getDeutschProgress === 'function') {
    const dp = getDeutschProgress();
    const dTotals = ['A1', 'A2', 'B1', 'B2', 'C1'].reduce((acc, lv) => acc + ((DEUTSCH_LEVELS[lv]?.topics || []).length), 0);
    if (dTotals > 0) {
      totalCnt = dTotals;
      doneCnt = Object.values(dp).filter(x => x && x.passed).length;
    }
  } else if (c.id === 8 && typeof ENGLISH_LEVELS !== 'undefined' && typeof getEnglishProgress === 'function') {
    const ep = getEnglishProgress();
    const eTotals = ['A1', 'A2', 'B1', 'B2'].reduce((acc, lv) => acc + ((ENGLISH_LEVELS[lv]?.topics || []).length), 0);
    if (eTotals > 0) {
      totalCnt = eTotals;
      doneCnt = Object.values(ep).filter(x => x && x.passed).length;
    }
  }
  const progPercent = Math.min(100, Math.round((doneCnt / Math.max(1, totalCnt)) * 100));
  const catLabel = c.catKey ? t(c.catKey) : c.cat;
  const titleLabel = c.titleKey ? t(c.titleKey) : c.title;
  const descLabel = c.descKey ? t(c.descKey) : (c.desc || '');
  const teacherLabel = c.teacherKey ? t(c.teacherKey) : c.teacher;
  const g1 = c.accent || '#6366f1';
  const g2 = c.accent2 || '#0284c7';
  const isEnCourse = c.langKey === 'en' || c.id === 8;
  const vectorEmblem = isEnCourse
    ? `<svg viewBox="0 0 64 64" width="56" height="56" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="24" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.34)" stroke-width="1.6"/><path d="M16 25c0-4.2 3.3-7.5 7.5-7.5h17c4.2 0 7.5 3.3 7.5 7.5v10c0 4.2-3.3 7.5-7.5 7.5h-9.5l-7.5 6v-6h-0.5c-3.9 0-7-3.3-7-7.5V25z" fill="rgba(255,255,255,0.2)" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/><path d="M24 27.5v5M29 24.5v11M34 26v8M39 27.5v5" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round"/></svg>`
    : `<svg viewBox="0 0 64 64" width="56" height="56" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="24" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.34)" stroke-width="1.6"/><path d="M32 13l15 6.5v11c0 9.6-6.2 17.5-15 21-8.8-3.5-15-11.4-15-21v-11L32 13z" fill="rgba(255,255,255,0.22)" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/><path d="M25.5 31.5l4.2 4.2 8.8-9" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `
    <div class="course-card glass-neon" onclick="openCourse(${c.id})" style="position:relative;animation:fadeIn .4s ease">
      <div style="position:relative;height:132px;overflow:hidden;background:linear-gradient(135deg,${g1},${g2});display:flex;align-items:center;justify-content:space-between;padding:18px 20px;">
        <div style="position:relative;z-index:2;">
          <div style="display:inline-flex;align-items:center;gap:6px;background:rgba(15,23,42,0.45);padding:5px 11px;border-radius:999px;font-size:.72rem;font-weight:800;color:#fff;backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,.24);margin-bottom:10px;">${catLabel}</div>
          <div style="font-size:.78rem;font-weight:800;color:rgba(255,255,255,0.9);letter-spacing:0.4px;">${isEnCourse ? 'CEFR A1–B2 • IELTS' : 'S. Saidov • telc A1–C1'}</div>
        </div>
        <div style="position:relative;z-index:2;filter:drop-shadow(0 8px 18px rgba(0,0,0,0.28));">${vectorEmblem}</div>
      </div>
      <div style="padding:20px">
        <h3 style="font-size:1.25rem;font-weight:900;margin-bottom:6px">${titleLabel}</h3>
        <p style="font-size:0.82rem;color:var(--text3);margin:0 0 12px;line-height:1.45">${descLabel}</p>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;color:var(--text3);font-size:.84rem">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="2.1"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          <span>${teacherLabel}</span>
          <span style="color:var(--yellow);font-weight:900;margin-left:auto;display:inline-flex;align-items:center;gap:4px;"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 0 12 0V4H6v5z"/><path d="M12 15v5M8 21h8"/></svg>${c.xpReward} Ball</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:.75rem;margin-bottom:8px;color:var(--text3);font-weight:700">
          <span>${doneCnt}/${totalCnt} ${t('lessonsUnit')}</span>
          <span>${progPercent}%</span>
        </div>
        <div style="height:6px;background:rgba(255,255,255,0.08);border-radius:10px;overflow:hidden">
          <div style="width:${progPercent}%;height:100%;background:linear-gradient(90deg, ${g1}, ${g2});box-shadow:0 0 10px ${g1}"></div>
        </div>
      </div>
    </div>`;
};

/* Legacy COURSES removed - now using courses_data.js
const COURSES_LEGACY = [
  // ===== 1. MATEMATIKA =====
  {
    id: 1, cat: '⚡ MATEMATIKA', title: 'Algebra Master', teacher: 'Prof. Axmedov', img: 'https://images.unsplash.com/photo-1635070041078-e363dbe005cb?w=500', xpReward: 500,
    lessons: [
      {
        id: 1, title: 'Tenglamalar asoslari', desc: 'Chiziqli tenglamalar • 10 savol', xp: 40, video: 'NybHckSEQBI', lessonQuiz: [
          { type: 'mcq', q: '3x - 9 = 0 → x = ?', opts: ['2', '3', '4', '5'], ans: 1 },
          { type: 'mcq', q: '7x = 56 → x = ?', opts: ['6', '7', '8', '9'], ans: 2 },
          { type: 'mcq', q: 'x/4 + 1 = 3 → x = ?', opts: ['6', '7', '8', '9'], ans: 2 },
          { type: 'mcq', q: '2(x + 3) = 14 → x = ?', opts: ['3', '4', '5', '6'], ans: 2 },
          { type: 'mcq', q: '9 - x = 4 → x = ?', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: '4x + 8 = 24 → x = ?', opts: ['2', '3', '4', '5'], ans: 2 },
          { type: 'mcq', q: 'x/2 = 11 → x = ?', opts: ['20', '21', '22', '23'], ans: 2 },
          { type: 'mcq', q: '5x - 3 = 22 → x = ?', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: '3x + 3 = 18 → x = ?', opts: ['3', '4', '5', '6'], ans: 2 },
          { type: 'mcq', q: '8x - 16 = 0 → x = ?', opts: ['1', '2', '3', '4'], ans: 1 }
        ]
      },
      {
        id: 2, title: 'Kvadrat tenglamalar', desc: 'ax²+bx+c=0 • 15 savol', xp: 55, video: 'i7idZfS8t8w', lessonQuiz: [
          { type: 'mcq', q: 'x² = 49 → x musbat = ?', opts: ['6', '7', '8', '9'], ans: 1 },
          { type: 'mcq', q: 'x² - 7x = 0 → x (noldan farqli) = ?', opts: ['5', '6', '7', '8'], ans: 2 },
          { type: 'mcq', q: 'x² + x - 6 = 0 → kichik yechim = ?', opts: ['-3', '-2', '-1', '0'], ans: 0 },
          { type: 'mcq', q: 'x² - 8x + 16 = 0 → x = ?', opts: ['2', '4', '6', '8'], ans: 1 },
          { type: 'mcq', q: 'D = b² - 4ac. a=1,b=4,c=4 → D = ?', opts: ['0', '1', '-1', '4'], ans: 0 },
          { type: 'mcq', q: 'x² - 6x + 9 = ? shaklda yozing', opts: ['(x-3)²', '(x+3)²', '(x-9)²', '(x-6)²'], ans: 0 },
          { type: 'mcq', q: '3x² = 75 → x musbat = ?', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: '(x+4)(x-1) = 0 → x qiymatlari:', opts: ['x=4, x=-1', 'x=-4, x=1', 'x=4, x=1', 'x=-4, x=-1'], ans: 1 },
          { type: 'mcq', q: 'x² - 12x + 36 = ? shakl', opts: ['(x-6)²', '(x+6)²', '(x-12)²', '(x-4)²'], ans: 0 },
          { type: 'mcq', q: 'D > 0 bo\'lsa tenglamaning yechimi:', opts: ['Yechimsiz', '1 ta', '2 ta', 'Cheksiz'], ans: 2 },
          { type: 'mcq', q: 'x² - x - 12 = 0 → katta yechim = ?', opts: ['2', '3', '4', '5'], ans: 2 },
          { type: 'mcq', q: '2x² - 50 = 0 → x musbat = ?', opts: ['3', '4', '5', '6'], ans: 2 },
          { type: 'mcq', q: 'Vieta teoremasida x₁·x₂ = ?', opts: ['a/c', 'b/a', 'c/a', '-b/a'], ans: 2 },
          { type: 'mcq', q: 'x² + 5x + 6 = 0 → yechimlar:', opts: ['x=-2, x=-3', 'x=2, x=3', 'x=-2, x=3', 'x=2, x=-3'], ans: 0 },
          { type: 'mcq', q: 'D = 0 bo\'lsa yechimlar soni:', opts: ['0', '1', '2', '3'], ans: 1 }
        ]
      },
      {
        id: 3, title: 'Tengsizliklar', desc: 'Tengsizliklar sistemasi • 20 savol', xp: 65, lessonQuiz: [
          { type: 'mcq', q: '3x - 6 > 0 → x > ?', opts: ['1', '2', '3', '4'], ans: 1 },
          { type: 'mcq', q: 'x + 8 ≤ 12 → x ≤ ?', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: '-4x < 20 → x > ?', opts: ['-7', '-6', '-5', '-4'], ans: 2 },
          { type: 'mcq', q: '2x + 5 > 11 → x > ?', opts: ['2', '3', '4', '5'], ans: 1 },
          { type: 'mcq', q: 'x/3 ≥ 4 → x ≥ ?', opts: ['10', '11', '12', '13'], ans: 2 },
          { type: 'mcq', q: '|x| ≤ 7 → oraliq:', opts: ['-7≤x≤7', '-7<x<7', 'x≥-7', 'x≤7'], ans: 0 },
          { type: 'mcq', q: '4 - x > 1 → x < ?', opts: ['2', '3', '4', '5'], ans: 1 },
          { type: 'mcq', q: '5x ≤ 25 → x ≤ ?', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: 'x - 9 < -3 → x < ?', opts: ['5', '6', '7', '8'], ans: 1 },
          { type: 'mcq', q: 'Tengsizlikni -1 ga ko\'paytirganда belgi:', opts: ['O\'zgarmaydi', 'Teskari bo\'ladi', '0 bo\'ladi', 'Yo\'qoladi'], ans: 1 },
          { type: 'mcq', q: '7x ≥ 42 → x ≥ ?', opts: ['5', '6', '7', '8'], ans: 1 },
          { type: 'mcq', q: '3x - 4 < 2x + 1 → x < ?', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: '|x - 3| < 4 → -1 < x < ?', opts: ['6', '7', '8', '9'], ans: 1 },
          { type: 'mcq', q: 'x² ≥ 0 qachon to\'g\'ri?', opts: ['Hech qachon', 'Faqat x=0', 'x≠0 da', 'Har doim'], ans: 3 },
          { type: 'mcq', q: '2x + 3 ≤ 5x - 6 → x ≥ ?', opts: ['2', '3', '4', '5'], ans: 1 },
          { type: 'mcq', q: 'x > 5 VA x ≤ 10 → natija:', opts: ['5<x≤10', 'x≥5', 'x≤10', '5≤x<10'], ans: 0 },
          { type: 'mcq', q: '|2x| > 8 → x qaysi oraliqda?', opts: ['x>4 yoki x<-4', 'x<4', 'x>-4', 'x=4'], ans: 0 },
          { type: 'mcq', q: 'x + 2 > 0 va x - 3 < 0 yechimi:', opts: ['-2<x<3', 'x<-2', 'x>3', 'x=0'], ans: 0 },
          { type: 'mcq', q: 'x/(-2) ≤ 3 → x ≥ ?', opts: ['-8', '-7', '-6', '-5'], ans: 2 },
          { type: 'mcq', q: 'x > 4 YOKI x < -1 → bu qanday to\'plam?', opts: ['Bo\'sh', 'Cheksiz', 'Oraliq', 'Segment'], ans: 1 }
        ]
      },
      {
        id: 4, title: "Ko'paytirish formulalari", desc: "Algebraik o'zgartirishlar • 25 savol", xp: 80, lessonQuiz: [
          { type: 'mcq', q: '(a+b)² kengaytirilsa:', opts: ['a²+b²', 'a²+ab+b²', 'a²+2ab+b²', '2a+2b'], ans: 2 },
          { type: 'mcq', q: '(3+x)² = 9 + ? + x²', opts: ['3x', '6x', '9x', 'x'], ans: 1 },
          { type: 'mcq', q: '(a-b)(a+b) = ?', opts: ['a²-b²', 'a²+b²', '2ab', 'a-b'], ans: 0 },
          { type: 'mcq', q: '(x-4)² kengaytirmasi:', opts: ['x²-8x+16', 'x²+8x+16', 'x²-4x+16', 'x²-16'], ans: 0 },
          { type: 'mcq', q: 'a²-b² = ? (ajratish)', opts: ['(a-b)(a+b)', '(a+b)²', '(a-b)²', 'a(a-b)'], ans: 0 },
          { type: 'mcq', q: 'x(2x - 5) = ?', opts: ['2x²-5x', '2x²-5', '2x-5x', 'x²-5x'], ans: 0 },
          { type: 'mcq', q: '(2x+3)² = 4x² + ? + 9', opts: ['6x', '12x', '8x', '3x'], ans: 1 },
          { type: 'mcq', q: 'x²-10x+25 = (x-?)²', opts: ['5', '4', '6', '3'], ans: 0 },
          { type: 'mcq', q: '(a+b)³ = a³ + 3a²b + ? + b³', opts: ['3ab²', '3a²b', '2ab²', 'ab²'], ans: 0 },
          { type: 'mcq', q: 'x² + 8x + 16 = ?', opts: ['(x+4)²', '(x-4)²', '(x+8)²', '(x+2)²'], ans: 0 },
          { type: 'mcq', q: '4x² - 4x + 1 = ?', opts: ['(2x-1)²', '(2x+1)²', '(4x-1)²', '(x-2)²'], ans: 0 },
          { type: 'mcq', q: 'ab² + a²b = ?', opts: ['ab(b+a)', 'a(b+a)', 'ab(a-b)', 'a²b²'], ans: 0 },
          { type: 'mcq', q: 'a³ + b³ = (a+b)(?)', opts: ['a²-ab+b²', 'a²+ab+b²', 'a²+b²', 'a-b'], ans: 0 },
          { type: 'mcq', q: 'x²-9 ni ko\'paytuvchilarga ajrating:', opts: ['(x-3)(x+3)', '(x-9)(x+1)', '(x-3)²', '(x+9)(x-1)'], ans: 0 },
          { type: 'mcq', q: 'a=3, b=2: (a+b)² = ?', opts: ['24', '25', '26', '27'], ans: 1 },
          { type: 'mcq', q: '(x+1)(x-5) = x² - ? - 5', opts: ['3x', '4x', '5x', '6x'], ans: 1 },
          { type: 'mcq', q: 'a³ - b³ = (a-b)(?)', opts: ['a²+ab+b²', 'a²-ab+b²', 'a²+b²', 'a+b'], ans: 0 },
          { type: 'mcq', q: '9x²-25 = ?', opts: ['(3x-5)(3x+5)', '(9x-5)(x+5)', '(3x-5)²', '(3x+5)²'], ans: 0 },
          { type: 'mcq', q: '2(3x + 4) = ?', opts: ['6x+4', '6x+8', '3x+8', '5x+8'], ans: 1 },
          { type: 'mcq', q: '(x+6)² - (x-6)² = ?', opts: ['24x', '12x', '48x', '36x'], ans: 0 },
          { type: 'mcq', q: 'x²+12x+36 = (x+?)²', opts: ['4', '5', '6', '7'], ans: 2 },
          { type: 'mcq', q: '(a-b)³ = a³ - 3a²b + ? - b³', opts: ['3ab²', 'ab²', '2ab²', '3a²b'], ans: 0 },
          { type: 'mcq', q: 'x⁴ - 16 = (x²-4)(?)', opts: ['x²+4', 'x²-4', 'x+4', 'x-4'], ans: 0 },
          { type: 'mcq', q: '3x² - 27 = ?', opts: ['3(x-3)(x+3)', '3(x-3)²', '(3x-9)(x+3)', '3(x²-9)'], ans: 0 },
          { type: 'mcq', q: '(2a+b)² = 4a² + ? + b²', opts: ['2ab', '4ab', '6ab', '8ab'], ans: 1 }
        ]
      },
      { id: 5, title: 'YAKUNIY TEST', desc: 'Barcha mavzular • 31 savol', xp: 150, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: '6x - 18 = 0 → x = ?', opts: ['1', '2', '3', '4'], ans: 2 },
      { type: 'mcq', q: 'x² = 81 → x musbat = ?', opts: ['8', '9', '10', '11'], ans: 1 },
      { type: 'mcq', q: '(x+5)² = x² + 10x + ?', opts: ['20', '25', '30', '35'], ans: 1 },
      { type: 'mcq', q: '4x - 3 = 13 → x = ?', opts: ['3', '4', '5', '6'], ans: 1 },
      { type: 'mcq', q: 'x² - 2x - 15 = 0 → katta yechim = ?', opts: ['3', '4', '5', '6'], ans: 2 },
      { type: 'mcq', q: '3x + 2 > 11 → x > ?', opts: ['2', '3', '4', '5'], ans: 1 },
      { type: 'mcq', q: 'Diskriminant D=0 bo\'lsa nechta yechim?', opts: ['0 ta', '1 ta', '2 ta', '3 ta'], ans: 1 },
      { type: 'mcq', q: '(x+7)(x-7) = x² - ?', opts: ['42', '47', '49', '51'], ans: 2 },
      { type: 'mcq', q: '|x| ≤ 6 → nechta butun son?', opts: ['11', '12', '13', '14'], ans: 2 },
      { type: 'mcq', q: '9x/3 = 15 → x = ?', opts: ['4', '5', '6', '7'], ans: 1 },
      { type: 'mcq', q: 'a³-b³ = (a-b)(a²+?+b²)', opts: ['ab', '2ab', '-ab', 'a+b'], ans: 0 },
      { type: 'mcq', q: 'x² - 9x = 0 → x (noldan farqli) = ?', opts: ['7', '8', '9', '10'], ans: 2 },
      { type: 'mcq', q: '(3x-2)² = 9x² - 12x + ?', opts: ['2', '3', '4', '5'], ans: 2 },
      { type: 'mcq', q: '8x ≤ 40 → x ≤ ?', opts: ['3', '4', '5', '6'], ans: 2 },
      { type: 'mcq', q: 'x² + 6x + 9 = (x+?)²', opts: ['2', '3', '4', '5'], ans: 1 },
      { type: 'mcq', q: '11x = 77 → x = ?', opts: ['6', '7', '8', '9'], ans: 1 },
      { type: 'mcq', q: '-5x > 25 → x < ?', opts: ['-7', '-6', '-5', '-4'], ans: 2 },
      { type: 'mcq', q: '(x-3)² = x² - 6x + ?', opts: ['7', '8', '9', '10'], ans: 2 },
      { type: 'mcq', q: 'x²-36 = (x+6)(x-?)', opts: ['4', '5', '6', '7'], ans: 2 },
      { type: 'mcq', q: '3x - 7 = x + 5 → x = ?', opts: ['4', '5', '6', '7'], ans: 2 },
      { type: 'mcq', q: 'Chiziqli tenglama yechimlari soni:', opts: ['0', '1', '2', 'Ko\'p'], ans: 1 },
      { type: 'mcq', q: 'x/7 = 3 → x = ?', opts: ['19', '20', '21', '22'], ans: 2 },
      { type: 'mcq', q: '(a-b)³ bu yerda o\'rta hadlar soni:', opts: ['1', '2', '3', '4'], ans: 1 },
      { type: 'mcq', q: '16x² = 64 → x musbat = ?', opts: ['1', '2', '3', '4'], ans: 1 },
      { type: 'mcq', q: 'x ≥ 3 VA x < 8 → kesma uzunligi:', opts: ['4', '5', '6', '7'], ans: 1 },
      { type: 'mcq', q: '4(x - 1) = 20 → x = ?', opts: ['5', '6', '7', '8'], ans: 1 },
      { type: 'mcq', q: 'x² - 25 = 0 → x qiymatlari:', opts: ['x=5', 'x=±5', 'x=25', 'x=±25'], ans: 1 },
      { type: 'mcq', q: '5x - 4 = 2x + 8 → x = ?', opts: ['3', '4', '5', '6'], ans: 1 },
      { type: 'mcq', q: 'a²c + ac² = ac(?)', opts: ['a+c', 'a-c', 'ac', 'a²+c'], ans: 0 },
      { type: 'mcq', q: '|3x| = 12 → x musbat = ?', opts: ['3', '4', '5', '6'], ans: 1 },
      { type: 'mcq', q: '(a+b)² - (a-b)² = ? a=4,b=2', opts: ['28', '30', '32', '34'], ans: 2 }
    ]
  },

  // ===== 2. INGLIZ TILI =====
  {
    id: 2, cat: '🇬🇧 INGLIZ TILI', title: 'Fluency Pro', teacher: 'Dr. Johnson', img: 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?w=500', xpReward: 450,
    lessons: [
      {
        id: 1, title: 'Present Tenses', desc: 'Simple va Continuous • 10 savol', xp: 40, video: 'MJeOZ3UfBf8', lessonQuiz: [
          { type: 'mcq', q: 'He ___ football every Saturday.', opts: ['play', 'plays', 'playing', 'played'], ans: 1 },
          { type: 'mcq', q: 'They ___ dinner right now.', opts: ['cook', 'cooks', 'are cooking', 'cooked'], ans: 2 },
          { type: 'mcq', q: 'She ___ to music at the moment.', opts: ['listen', 'listens', 'is listening', 'listened'], ans: 2 },
          { type: 'mcq', q: 'We ___ English at school.', opts: ['study', 'studies', 'studying', 'studied'], ans: 0 },
          { type: 'mcq', q: 'Present Continuous uchun signal so\'z:', opts: ['always', 'usually', 'now', 'often'], ans: 2 },
          { type: 'mcq', q: '"U yozadi" (3rd person):', opts: ['write', 'writes', 'writing', 'written'], ans: 1 },
          { type: 'mcq', q: 'I ___ my homework every evening.', opts: ['do', 'does', 'doing', 'done'], ans: 0 },
          { type: 'mcq', q: 'Look! The cat ___ on the sofa.', opts: ['sit', 'sits', 'is sitting', 'sat'], ans: 2 },
          { type: 'mcq', q: 'Present Simple savol: ___ she like tea?', opts: ['Do', 'Does', 'Is', 'Are'], ans: 1 },
          { type: 'mcq', q: 'He is ___ his bike.', opts: ['ride', 'rides', 'riding', 'ridden'], ans: 2 }
        ]
      },
      {
        id: 2, title: 'Past Tenses', desc: 'Simple va Perfect • 15 savol', xp: 55, lessonQuiz: [
          { type: 'mcq', q: '"speak" Past Simple = ?', opts: ['spoken', 'speak', 'spoke', 'speaks'], ans: 2 },
          { type: 'mcq', q: 'I ___ the news already.', opts: ['hear', 'heard', 'have heard', 'hearing'], ans: 2 },
          { type: 'mcq', q: '"buy" Past Simple = ?', opts: ['buyed', 'buys', 'bought', 'buy'], ans: 2 },
          { type: 'mcq', q: 'She ___ in Paris last year.', opts: ['live', 'lives', 'living', 'lived'], ans: 3 },
          { type: 'mcq', q: 'Present Perfect bilan ishlatiladigan so\'z:', opts: ['yesterday', 'last week', 'just', 'three days ago'], ans: 2 },
          { type: 'mcq', q: '"find" Past Simple = ?', opts: ['finded', 'found', 'find', 'finds'], ans: 1 },
          { type: 'mcq', q: 'Have you ever ___ sushi?', opts: ['eat', 'ate', 'eaten', 'eating'], ans: 2 },
          { type: 'mcq', q: '"swim" Past Simple = ?', opts: ['swam', 'swum', 'swim', 'swimed'], ans: 0 },
          { type: 'mcq', q: 'Past Simple signal so\'z:', opts: ['already', 'just', 'ever', 'ago'], ans: 3 },
          { type: 'mcq', q: 'She ___ the book three times.', opts: ['read', 'has read', 'reads', 'reading'], ans: 1 },
          { type: 'mcq', q: '"begin" Past Simple = ?', opts: ['began', 'begun', 'begin', 'begins'], ans: 0 },
          { type: 'mcq', q: 'We ___ (not finish) our project yet.', opts: ['haven\'t finished', 'didn\'t finish', 'don\'t finish', 'not finish'], ans: 0 },
          { type: 'mcq', q: '"break" Past Simple = ?', opts: ['broken', 'break', 'brok', 'broke'], ans: 3 },
          { type: 'mcq', q: 'Past Perfect: She ___ left before he arrived.', opts: ['has', 'had', 'was', 'did'], ans: 1 },
          { type: 'mcq', q: '"lose" Past Simple = ?', opts: ['losed', 'losted', 'lose', 'lost'], ans: 3 }
        ]
      },
      {
        id: 3, title: 'Future Tenses', desc: 'Will va Going to • 20 savol', xp: 65, lessonQuiz: [
          { type: 'mcq', q: 'Telefon jiringlayapti. I ___ answer it.', opts: ['am going to', 'will', 'shall', 'would'], ans: 1 },
          { type: 'mcq', q: '"Will" manfiy shakli qisqartmasi:', opts: ['willn\'t', 'wonnot', 'won\'t', 'wont'], ans: 2 },
          { type: 'mcq', q: 'She has bought a ticket. She ___ fly to London.', opts: ['will', 'is going to', 'shall', 'would'], ans: 1 },
          { type: 'mcq', q: 'Future Simple signal so\'z:', opts: ['already', 'yesterday', 'next year', 'just'], ans: 2 },
          { type: 'mcq', q: '"Will" savol shakli: ___ you help me?', opts: ['Shall', 'Will', 'Are', 'Do'], ans: 1 },
          { type: 'mcq', q: 'We ___ meet at 6 pm tomorrow. (reja)', opts: ['will', 'are going to', 'shall', 'have'], ans: 1 },
          { type: 'mcq', q: 'Future Continuous: She ___ working at midnight.', opts: ['will', 'will be', 'is', 'was'], ans: 1 },
          { type: 'mcq', q: 'I ___ probably pass the exam.', opts: ['am going to', 'will', 'shall', 'have'], ans: 1 },
          { type: 'mcq', q: '"Shall" qaysi shaxs bilan?', opts: ['3rd person', 'He/She', 'I and We', 'They'], ans: 2 },
          { type: 'mcq', q: 'By next Monday, I ___ finished the report.', opts: ['will', 'will have', 'am going to', 'shall'], ans: 1 },
          { type: 'mcq', q: 'Look at the sky! It ___ snow.', opts: ['will', 'is going to', 'shall', 'would'], ans: 1 },
          { type: 'mcq', q: '"I\'ll" bu nima?', opts: ['I will', 'I shall', 'I would', 'I am'], ans: 0 },
          { type: 'mcq', q: 'She ___ not going to quit her job.', opts: ['am', 'is', 'are', 'be'], ans: 1 },
          { type: 'mcq', q: 'Future Perfect: By 2030, they ___ built the bridge.', opts: ['will be', 'will have', 'are going to', 'shall'], ans: 1 },
          { type: 'mcq', q: '"Unless" = ?', opts: ['if', 'although', 'if not', 'because'], ans: 2 },
          { type: 'mcq', q: 'Spontan qaror uchun:', opts: ['Going to', 'Will', 'Shall we', 'Have'], ans: 1 },
          { type: 'mcq', q: 'They ___ going to start a new project.', opts: ['am', 'is', 'are', 'be'], ans: 2 },
          { type: 'mcq', q: 'Future Continuous: I ___ sleeping at 10 pm.', opts: ['will', 'will be', 'shall', 'am going to'], ans: 1 },
          { type: 'mcq', q: '"Would" o\'tgan odatni bildiradi, masalan:', opts: ['She will sing', 'She would sing', 'She sings', 'She sang'], ans: 1 },
          { type: 'mcq', q: 'As soon as + Present Simple = ?', opts: ['O\'tgan', 'Kelajak', 'Hozir', 'Ehtimol'], ans: 1 }
        ]
      },
      {
        id: 4, title: 'Modal Verbs', desc: 'Can, must, should • 25 savol', xp: 80, lessonQuiz: [
          { type: 'mcq', q: '"Siz dam olishingiz kerak": You ___ rest.', opts: ['can', 'must', 'might', 'would'], ans: 1 },
          { type: 'mcq', q: 'Modal verb + qaysi forma:', opts: ['V+s', 'V+ing', 'V1 (bare infinitive)', 'V+ed'], ans: 2 },
          { type: 'mcq', q: '"U suzolmaydi": He ___ swim.', opts: ['mustn\'t', 'shouldn\'t', 'can\'t', 'wouldn\'t'], ans: 2 },
          { type: 'mcq', q: '"Ruxsat so\'rash" uchun:', opts: ['must', 'may I', 'should', 'will'], ans: 1 },
          { type: 'mcq', q: '"Maslahat berish" uchun:', opts: ['must', 'can', 'should', 'might'], ans: 2 },
          { type: 'mcq', q: 'You ___ be tired after the marathon. (mantiq)', opts: ['might', 'must', 'should', 'can'], ans: 1 },
          { type: 'mcq', q: '"Could" = ?', opts: ['Can ning o\'tgan zamoni', 'Must ning o\'tgani', 'Will ning o\'tgani', 'Should ning o\'tgani'], ans: 0 },
          { type: 'mcq', q: 'She ___ be at home now — I\'m not sure.', opts: ['must', 'should', 'might', 'will'], ans: 2 },
          { type: 'mcq', q: '"Needn\'t" = ?', opts: ['Kerak', 'Kerak emas', 'Mumkin emas', 'Mumkin'], ans: 1 },
          { type: 'mcq', q: '"Used to" nimani bildiradi?', opts: ['Hozirgi odat', 'O\'tgan odat', 'Kelajak', 'Ehtimol'], ans: 1 },
          { type: 'mcq', q: 'You ___ eat junk food every day. (maslahat)', opts: ['mustn\'t', 'can\'t', 'shouldn\'t', 'mightn\'t'], ans: 2 },
          { type: 'mcq', q: '"Dare" modal verb:', opts: ['Majburiyat', 'Botinmoq/jur\'at etmoq', 'Taqiq', 'Ruxsat'], ans: 1 },
          { type: 'mcq', q: 'Must va have to farqi:', opts: ['Farq yo\'q', 'Must=ichki majburiyat, have to=tashqi', 'Must=kelajak', 'Have to=o\'tgan'], ans: 1 },
          { type: 'mcq', q: '"Would you like...?" — bu:', opts: ['Taqiq', 'So\'rov/taklif', 'Majburiyat', 'Qobiliyat'], ans: 1 },
          { type: 'mcq', q: 'She ___ speak when she was 1 year old. (imkon yo\'q)', opts: ['couldn\'t', 'mustn\'t', 'shouldn\'t', 'mightn\'t'], ans: 0 },
          { type: 'mcq', q: '"Must have done" — bu:', opts: ['Kelajak', 'O\'tgan haqida xulosa', 'Hozir', 'Maslahat'], ans: 1 },
          { type: 'mcq', q: 'Modal verblar -s qo\'shimchasini oladi?', opts: ['Ha, doim', 'Faqat 3rd person', 'Yo\'q, olmaydi', 'Faqat Past'], ans: 2 },
          { type: 'mcq', q: '"He should have called" = ?', opts: ['U chaqirdi', 'U chaqirishi kerak edi (lekin chaqirmadi)', 'U chaqiradi', 'U chaqirishi mumkin'], ans: 1 },
          { type: 'mcq', q: '"Can" ning rasmiy alternativasi:', opts: ['may', 'could', 'might', 'shall'], ans: 0 },
          { type: 'mcq', q: 'You ___ bring your passport. (zarur)', opts: ['might', 'should', 'must', 'can'], ans: 2 },
          { type: 'mcq', q: '"Ought to" = ?', opts: ['should kabi maslahat', 'must kabi qat\'iy', 'can kabi qobiliyat', 'would kabi so\'rov'], ans: 0 },
          { type: 'mcq', q: 'Shall I open the door? — bu qanday gap:', opts: ['Buyruq', 'Taklif/so\'rov', 'Taqiq', 'Ehtimol'], ans: 1 },
          { type: 'mcq', q: '"You can\'t park here" = ?', opts: ['Maslahat', 'Taqiq', 'Qobiliyat', 'Ruxsat'], ans: 1 },
          { type: 'mcq', q: '"Might have been" — bu qaysi zamon:', opts: ['Hozir', 'Kelajak', 'O\'tgan ehtimol', 'Present Perfect'], ans: 2 },
          { type: 'mcq', q: 'Modal verblar infinitiv bilan ishlatiladi. Infinitiv = ?', opts: ['to + V', 'V+ing', 'V+ed', 'V+s'], ans: 0 }
        ]
      },
      { id: 5, title: 'YAKUNIY TEST', desc: 'Barcha mavzular • 31 savol', xp: 180, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'He ___ his teeth twice a day.', opts: ['brush', 'brushes', 'brushing', 'brushed'], ans: 1 },
      { type: 'mcq', q: '"think" Past Simple = ?', opts: ['thinked', 'thought', 'think', 'thinks'], ans: 1 },
      { type: 'mcq', q: 'It\'s cloudy. It ___ rain soon.', opts: ['will', 'is going to', 'has', 'shall'], ans: 1 },
      { type: 'mcq', q: 'You ___ speed here. (taqiq)', opts: ['should', 'can\'t', 'mustn\'t', 'mightn\'t'], ans: 2 },
      { type: 'mcq', q: 'We ___ finished the project. (natija)', opts: ['will', 'have', 'are going to', 'had'], ans: 1 },
      { type: 'mcq', q: '"fly" Past Simple = ?', opts: ['flied', 'flew', 'flown', 'fly'], ans: 1 },
      { type: 'mcq', q: 'She ___ going to visit her parents.', opts: ['am', 'is', 'are', 'be'], ans: 1 },
      { type: 'mcq', q: '"Should" = ?', opts: ['Qat\'iy majburiyat', 'Maslahat', 'Taqiq', 'Qobiliyat'], ans: 1 },
      { type: 'mcq', q: 'I ___ never been to Japan.', opts: ['have', 'had', 'has', 'was'], ans: 0 },
      { type: 'mcq', q: '"bring" Past Simple = ?', opts: ['bringed', 'brought', 'bring', 'brings'], ans: 1 },
      { type: 'mcq', q: 'I ___ (just) finish — Will manfiy?', opts: ['willn\'t', 'won\'t', 'wont', 'will no'], ans: 1 },
      { type: 'mcq', q: 'She has never ___ that film.', opts: ['see', 'saw', 'seen', 'seeing'], ans: 2 },
      { type: 'mcq', q: '"keep" Past Simple = ?', opts: ['keeped', 'kept', 'keep', 'keeps'], ans: 1 },
      { type: 'mcq', q: 'Modal verb dan keyin:', opts: ['to+V', 'V+ing', 'V1', 'V+ed'], ans: 2 },
      { type: 'mcq', q: 'He ___ be at work now. (ehtimol)', opts: ['must', 'should', 'might', 'will'], ans: 2 },
      { type: 'mcq', q: '"stand" Past Simple = ?', opts: ['stood', 'standed', 'stand', 'stands'], ans: 0 },
      { type: 'mcq', q: 'By 2025, she ___ graduated.', opts: ['will be', 'will have', 'is going to', 'shall'], ans: 1 },
      { type: 'mcq', q: 'You ___ exercise more. (maslahat)', opts: ['mustn\'t', 'can\'t', 'should', 'won\'t'], ans: 2 },
      { type: 'mcq', q: '"fall" Past Simple = ?', opts: ['felled', 'felt', 'fell', 'fall'], ans: 2 },
      { type: 'mcq', q: 'They ___ not going to move house.', opts: ['am', 'is', 'are', 'be'], ans: 2 },
      { type: 'mcq', q: 'Past Perfect: had + ?', opts: ['V1', 'V2', 'V3 (past participle)', 'Ving'], ans: 2 },
      { type: 'mcq', q: '"send" Past Simple = ?', opts: ['sended', 'sent', 'send', 'sends'], ans: 1 },
      { type: 'mcq', q: 'Going to = ?', opts: ['Spontan qaror', 'Rejalashtirilgan niyat', 'O\'tgan', 'Hozir'], ans: 1 },
      { type: 'mcq', q: '"Used to" = ?', opts: ['Hozirgi odat', 'O\'tgan davrdagi odat', 'Kelajak', 'Ehtimol'], ans: 1 },
      { type: 'mcq', q: '"cut" Past Simple = ?', opts: ['cutted', 'cuted', 'cut', 'cuts'], ans: 2 },
      { type: 'mcq', q: 'Does he ___ coffee? (Present Simple)', opts: ['drinks', 'drink', 'drinking', 'drank'], ans: 1 },
      { type: 'mcq', q: '"You needn\'t wait" nimani anglatadi?', opts: ['Siz kutishingiz kerak', 'Siz kutmasangiz ham bo\'ladi', 'Siz kuta olmaysiz', 'Siz kutishingiz mumkin'], ans: 1 },
      { type: 'mcq', q: '"hold" Past Simple = ?', opts: ['holded', 'helled', 'held', 'hold'], ans: 2 },
      { type: 'mcq', q: 'Could = Can ning ?', opts: ['Kelajagi', 'O\'tgan zamoni', 'Present Perfect', 'Hoziri'], ans: 1 },
      { type: 'mcq', q: '"hurt" Past Simple = ?', opts: ['hurted', 'herted', 'hurt', 'hurts'], ans: 2 },
      { type: 'mcq', q: 'Must vs have to: asosiy farq:', opts: ['Farq yo\'q', 'Must=ichki, have to=tashqi bosim', 'Must=kelajak', 'Have to=o\'tgan'], ans: 1 }
    ]
  },

  // ===== 3. FIZIKA =====
  {
    id: 3, cat: '⚛️ FIZIKA', title: 'Mexanika va Elektr', teacher: 'Prof. Karimov', img: 'https://images.unsplash.com/photo-1636466497217-26a8cbeaf0aa?w=500', xpReward: 550,
    lessons: [
      {
        id: 1, title: 'Mexanika asoslari', desc: 'Kuch va harakat • 10 savol', xp: 50, lessonQuiz: [
          { type: 'mcq', q: 'F=ma. m=6kg, a=3m/s² → F=?(N)', opts: ['15', '16', '17', '18'], ans: 3 },
          { type: 'mcq', q: 'v=s/t. s=120m, t=4s → v=?(m/s)', opts: ['28', '29', '30', '31'], ans: 2 },
          { type: 'mcq', q: 'm=20kg, F=100N → a=?(m/s²)', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: 'Harakat miqdori formulasi:', opts: ['p=mv', 'p=m/v', 'p=ma', 'p=F/m'], ans: 0 },
          { type: 'mcq', q: 's=v×t. v=15m/s, t=6s → s=?(m)', opts: ['88', '89', '90', '91'], ans: 2 },
          { type: 'mcq', q: 'Nyuton 3-qonuni:', opts: ['F=ma', 'Harakat miqdori', 'Ta\'sir va reaktsiya', 'Inersiya'], ans: 2 },
          { type: 'mcq', q: 'm=8kg, g=10m/s² → G=?(N)', opts: ['78', '79', '80', '81'], ans: 2 },
          { type: 'mcq', q: 'a=F/m. F=90N, m=9kg → a=?(m/s²)', opts: ['8', '9', '10', '11'], ans: 2 },
          { type: 'mcq', q: 'Tezlik birligi:', opts: ['m/s²', 'N', 'kg', 'm/s'], ans: 3 },
          { type: 'mcq', q: 's=120m, v=40m/s → t=?(s)', opts: ['2', '3', '4', '5'], ans: 1 }
        ]
      },
      {
        id: 2, title: 'Termodinamika', desc: 'Issiqlik va harorat • 15 savol', xp: 60, lessonQuiz: [
          { type: 'mcq', q: 'Q=mcΔT. m=3kg, c=400, ΔT=5 → Q=?(J)', opts: ['5999', '6000', '6001', '6002'], ans: 1 },
          { type: 'mcq', q: '200°C = ? Kelvin', opts: ['472', '473', '474', '475'], ans: 1 },
          { type: 'mcq', q: 'T=350K = ?°C', opts: ['76', '77', '78', '79'], ans: 1 },
          { type: 'mcq', q: 'Absolyut nol (0 Kelvin) Selsiy shkalasida:', opts: ['-100°C', '-173°C', '-273°C', '-373°C'], ans: 2 },
          { type: 'mcq', q: 'Q=12000J, m=3kg, c=200 → ΔT=?', opts: ['18', '19', '20', '21'], ans: 2 },
          { type: 'mcq', q: 'Issiqlik almashinuvi usuli (suyuqlik/gaz):', opts: ['O\'tkazuvchanlik', 'Konveksiya', 'Nurlanish', 'Diffuziya'], ans: 1 },
          { type: 'mcq', q: 'Suv solishtirma issiqlik sig\'imi J/(kg°C):', opts: ['420', '2100', '4200', '8400'], ans: 2 },
          { type: 'mcq', q: 'Qattiq jism isitishda harorat:', opts: ['O\'zgarmaydi', 'Kamayadi', 'Oshadi', 'Sifirga boradi'], ans: 2 },
          { type: 'mcq', q: 'Boyl-Mariott qonuni: PV = ?', opts: ['const', 'P/V', 'P+V', '0'], ans: 0 },
          { type: 'mcq', q: 'Q=mcΔT. Q=8000J, m=2kg, ΔT=20 → c=?', opts: ['198', '199', '200', '201'], ans: 2 },
          { type: 'mcq', q: 'Nur (nurlanish) orqali issiqlik:', opts: ['Faqat suyuqlikda', 'Faqat gazda', 'Hamma muhitda', 'Vakuumda ham'], ans: 3 },
          { type: 'mcq', q: '27°C = ? Kelvin', opts: ['299', '300', '301', '302'], ans: 1 },
          { type: 'mcq', q: 'Bug\'lanish — bu:', opts: ['Sovish', 'Suyuqlikdan gazga o\'tish', 'Qattiqdan suyuqqa', 'Qattiqdan gazga'], ans: 1 },
          { type: 'mcq', q: 'Termometr qaysi tamoyilga asoslangan?', opts: ['Nyuton qonuni', 'Issiqlik kengayishi', 'Faradey qonuni', 'Om qonuni'], ans: 1 },
          { type: 'mcq', q: 'ΔT=Q/(mc). Q=15000J, m=5kg, c=300 → ΔT=?', opts: ['8', '9', '10', '11'], ans: 2 }
        ]
      },
      {
        id: 3, title: 'Elektr asoslari', desc: 'Tok va kuchlanish • 20 savol', xp: 70, lessonQuiz: [
          { type: 'mcq', q: 'I=U/R. U=36V, R=9Ω → I=?(A)', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: 'U=IR. I=4A, R=6Ω → U=?(V)', opts: ['22', '23', '24', '25'], ans: 2 },
          { type: 'mcq', q: 'R=U/I. U=30V, I=6A → R=?(Ω)', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: 'P=UI. U=110V, I=4A → P=?(W)', opts: ['438', '439', '440', '441'], ans: 2 },
          { type: 'mcq', q: 'R1=8Ω, R2=12Ω ketma-ket → R=?(Ω)', opts: ['18', '19', '20', '21'], ans: 2 },
          { type: 'mcq', q: 'Parallelda ulanganda kuchlanish:', opts: ['Qo\'shiladi', 'Teng', 'Kamayadi', '0'], ans: 1 },
          { type: 'mcq', q: 'W=Pt. P=500W, t=4s → W=?(J)', opts: ['1998', '1999', '2000', '2001'], ans: 2 },
          { type: 'mcq', q: 'R1=4Ω, R2=4Ω parallel → R=?(Ω)', opts: ['1', '2', '3', '4'], ans: 1 },
          { type: 'mcq', q: 'Ohm qonuni:', opts: ['I=U+R', 'I=U-R', 'I=U/R', 'I=U×R'], ans: 2 },
          { type: 'mcq', q: 'I=5A, t=8s → q=?(Kl)', opts: ['38', '39', '40', '41'], ans: 2 },
          { type: 'mcq', q: 'P=400W, U=200V → I=?(A)', opts: ['1', '2', '3', '4'], ans: 1 },
          { type: 'mcq', q: 'U=100V, R=25Ω → I=?(A)', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: 'Elektr energiya birligi SI da:', opts: ['Vatt', 'Amper', 'Joule', 'Volt'], ans: 2 },
          { type: 'mcq', q: '1 kVt·soat = ? Joule', opts: ['360000', '3600000', '36000', '36'], ans: 1 },
          { type: 'mcq', q: 'Ketma-ket ulashda tok:', opts: ['Teng', 'Qo\'shiladi', 'Kamayadi', '0'], ans: 0 },
          { type: 'mcq', q: 'P=I²R. I=3A, R=10Ω → P=?(W)', opts: ['88', '89', '90', '91'], ans: 2 },
          { type: 'mcq', q: 'Supero\'tkazuvchanlik nima?', opts: ['Katta qarshilik', 'Nol qarshilik', 'Cheksiz qarshilik', 'O\'zgaruvchan'], ans: 1 },
          { type: 'mcq', q: 'U=IR. I=6A, R=7Ω → U=?(V)', opts: ['40', '41', '42', '43'], ans: 2 },
          { type: 'mcq', q: 'Sigorta vazifasi:', opts: ['Tok kuchaytirish', 'Kuchlanish oshirish', 'Haddan oshiq tokdan himoya', 'Qarshilik kamaytirish'], ans: 2 },
          { type: 'mcq', q: 'R=U/I. U=48V, I=8A → R=?(Ω)', opts: ['4', '5', '6', '7'], ans: 2 }
        ]
      },
      {
        id: 4, title: 'Optika', desc: "Yorug'lik qonunlari • 25 savol", xp: 85, lessonQuiz: [
          { type: 'mcq', q: "Yorug'lik vakuumda tezligi (m/s):", opts: ['3×10⁶', '3×10⁷', '3×10⁸', '3×10⁹'], ans: 2 },
          { type: 'mcq', q: "Tushish burchagi = qaytish burchagi — bu qaysi qonun?", opts: ['Sinish', 'Qaytish', 'Difraksiya', 'Interferensiya'], ans: 1 },
          { type: 'mcq', q: 'D=1/F. F=0.4m → D=?(dioptri)', opts: ['2', '2.5', '3', '3.5'], ans: 1 },
          { type: 'mcq', q: "Ko'rinma spektr to'lqin uzunligi:", opts: ['100-300nm', '400-700nm', '700-1000nm', '1000-3000nm'], ans: 1 },
          { type: 'mcq', q: "n=c/v. c=3×10⁸, n=2 → v=?(×10⁸ m/s)", opts: ['1', '1.5', '2', '2.5'], ans: 1 },
          { type: 'mcq', q: "Prizmadan eng kam siniladigan nur:", opts: ['Binafsha', 'Ko\'k', 'Yashil', 'Qizil'], ans: 3 },
          { type: 'mcq', q: "To'plash linzasi nimani bildiradi?", opts: ["Nurlarni tarqatadi", "Nurlarni yig'adi", "Nurni yo'qotadi", "Nurni qaytaradi"], ans: 1 },
          { type: 'mcq', q: 'n=c/v. c=3×10⁸, v=1×10⁸ → n=?', opts: ['2', '3', '4', '5'], ans: 1 },
          { type: 'mcq', q: "Foton energiyasi formulasi:", opts: ['E=mc²', 'E=hν', 'E=qU', 'E=mv²/2'], ans: 1 },
          { type: 'mcq', q: 'M = v/u. u=5cm, v=15cm → M=?', opts: ['1', '2', '3', '4'], ans: 2 },
          { type: 'mcq', q: "Interferensiya deb nimaga aytiladi?", opts: ["Bir nur sinishi", "Ikki kogerent to'lqin ustma-ust tushishi", "Nur qaytishi", "Difraksiya"], ans: 1 },
          { type: 'mcq', q: 'T=1/f. f=25Hz → T=?(s)', opts: ['0.02', '0.04', '0.06', '0.08'], ans: 1 },
          { type: 'mcq', q: "Ultrabinafsha nurlar ko'zga:", opts: ["Ko'rinadi", "Ko'rinmaydi", "Infraqizil", "Rentgen"], ans: 1 },
          { type: 'mcq', q: "Lazer nuri xususiyati:", opts: ['Tarqoq', 'Kogerent va monoxromatik', 'Ko\'p rangli', 'Sust'], ans: 1 },
          { type: 'mcq', q: "Miop (qisqa ko'rlik) uchun linza:", opts: ["Yig'uvchi", "Tarqatuvchi", "Plano-konveks", "Prizmatik"], ans: 1 },
          { type: 'mcq', q: "Rentgenni kim kashf etgan?", opts: ['Nyuton', 'Faraday', 'Röntgen', 'Planck'], ans: 2 },
          { type: 'mcq', q: 'T=1/f. f=200Hz → T=?(s)', opts: ['0.005', '0.01', '0.02', '0.04'], ans: 0 },
          { type: 'mcq', q: "Qizil + Yashil = ?", opts: ['Sariq', 'Zangori', 'Binafsha', 'To\'q qizil'], ans: 0 },
          { type: 'mcq', q: "1 yorug'lik yili ≈ ? km", opts: ['9.46×10¹²', '9.46×10¹³', '9.46×10¹⁴', '9.46×10¹⁵'], ans: 0 },
          { type: 'mcq', q: "To'liq ichki qaytish qachon?", opts: ['Har doim', 'Kritik burchakdan katta burchakda', 'Har qanday burchakda', 'Hech qachon'], ans: 1 },
          { type: 'mcq', q: "Gipermeyrop (uzoq ko'rlik) uchun:", opts: ["Tarqatuvchi linza", "Yig'uvchi linza", "Prizma", "Ko'zgu"], ans: 1 },
          { type: 'mcq', q: 'n=c/v. n=1.6, c=3×10⁸ → v=?(×10⁸)', opts: ['1.5', '1.75', '1.875', '2'], ans: 2 },
          { type: 'mcq', q: "Difraksiya — bu:", opts: ["Nur qaytishi", "To'lqinning to'siq chetidan egilishi", "Sinish", "Interferensiya"], ans: 1 },
          { type: 'mcq', q: "Plank konstantasi taxminiy qiymati:", opts: ['6.63×10⁻³⁴', '9.1×10⁻³¹', '1.6×10⁻¹⁹', '6.02×10²³'], ans: 0 },
          { type: 'mcq', q: "Fotoeffekt kashf etgan:", opts: ['Nyuton', 'Faraday', 'Gerts', 'Eynshteyn'], ans: 3 }
        ]
      },
      { id: 5, title: 'YAKUNIY TEST', desc: 'Barcha mavzular • 31 savol', xp: 200, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'F=ma. m=5kg, a=6m/s² → F=?(N)', opts: ['28', '29', '30', '31'], ans: 2 },
      { type: 'mcq', q: 'I=U/R. U=30V, R=5Ω → I=?(A)', opts: ['4', '5', '6', '7'], ans: 2 },
      { type: 'mcq', q: "Yorug'lik vakuumda tezligi:", opts: ['3×10⁶', '3×10⁸', '3×10¹⁰', '3×10⁴'], ans: 1 },
      { type: 'mcq', q: 'Q=mcΔT. m=2kg, c=500, ΔT=8 → Q=?(J)', opts: ['7998', '7999', '8000', '8001'], ans: 2 },
      { type: 'mcq', q: 'Ohm qonunida I, U, R orasidagi munosabat:', opts: ['I=U+R', 'I=U-R', 'I=U/R', 'I=U×R'], ans: 2 },
      { type: 'mcq', q: 'v=s/t. s=300m, t=15s → v=?(m/s)', opts: ['18', '19', '20', '21'], ans: 2 },
      { type: 'mcq', q: 'P=UI. U=220V, I=3A → P=?', opts: ['440W', '660W', '880W', '550W'], ans: 1 },
      { type: 'mcq', q: 'G=mg. m=7kg, g=10m/s² → G=?(N)', opts: ['68', '69', '70', '71'], ans: 2 },
      { type: 'mcq', q: '50°C = ? Kelvin', opts: ['322', '323', '324', '325'], ans: 1 },
      { type: 'mcq', q: 'R1=6Ω, R2=4Ω ketma-ket → R=?(Ω)', opts: ['8', '9', '10', '11'], ans: 2 },
      { type: 'mcq', q: "Yig'uvchi linza xususiyati:", opts: ["Nurlarni tarqatadi", "Nurlarni markazga to'playdi", "Nurni yo'qotadi", "Nur kamaytiradi"], ans: 1 },
      { type: 'mcq', q: 'U=IR. I=5A, R=9Ω → U=?(V)', opts: ['43', '44', '45', '46'], ans: 2 },
      { type: 'mcq', q: 'Nyuton 2-qonuni:', opts: ['F=ma', 'F=m/a', 'a=F+m', 'm=F+a'], ans: 0 },
      { type: 'mcq', q: 'P=W/t. W=900J, t=3s → P=?(W)', opts: ['298', '299', '300', '301'], ans: 2 },
      { type: 'mcq', q: "Dispersion — bu:", opts: ["Nur qaytishi", "Nur sinishi", "Ranglarning ajralishi", "Interferensiya"], ans: 2 },
      { type: 'mcq', q: 'n=c/v. c=3×10⁸, v=2×10⁸ → n=?', opts: ['1', '1.5', '2', '2.5'], ans: 1 },
      { type: 'mcq', q: 'Absolyut nol temperatura:', opts: ['0°C', '-100°C', '-273°C', '100K'], ans: 2 },
      { type: 'mcq', q: 'q=It. I=7A, t=5s → q=?(Kl)', opts: ['33', '34', '35', '36'], ans: 2 },
      { type: 'mcq', q: "To'liq ichki qaytish shartи:", opts: ['Har doim', 'Kritik burchak oshganda', 'Normal tushganda', 'Hech qachon'], ans: 1 },
      { type: 'mcq', q: 'a=F/m. F=60N, m=12kg → a=?(m/s²)', opts: ['3', '4', '5', '6'], ans: 2 },
      { type: 'mcq', q: 'Konveksiya:', opts: ['Qattiq jismda', 'Suyuqlik va gazda', 'Nurlanish orqali', 'Faqat metalda'], ans: 1 },
      { type: 'mcq', q: 'D=1/F. F=0.2m → D=?(dioptri)', opts: ['3', '4', '5', '6'], ans: 2 },
      { type: 'mcq', q: "Rentgenni kim kashf etdi?", opts: ['Nyuton', 'Röntgen', 'Faraday', 'Planck'], ans: 1 },
      { type: 'mcq', q: 'T=1/f. f=50Hz → T=?(s)', opts: ['0.01', '0.02', '0.03', '0.04'], ans: 1 },
      { type: 'mcq', q: "Og'irlik kuchi formulasi:", opts: ['G=m/g', 'G=mg', 'G=m+g', 'G=m-g'], ans: 1 },
      { type: 'mcq', q: 'W=Pt. P=300W, t=6s → W=?(J)', opts: ['1798', '1799', '1800', '1801'], ans: 2 },
      { type: 'mcq', q: 'Parallel ulanishda kuchlanish:', opts: ['Qo\'shiladi', 'Teng bo\'ladi', 'Kamayadi', '0 bo\'ladi'], ans: 1 },
      { type: 'mcq', q: 'ΔT=Q/(mc). Q=12000J, m=4kg, c=150 → ΔT=?', opts: ['18', '19', '20', '21'], ans: 2 },
      { type: 'mcq', q: 'Plank konstantasi:', opts: ['6.63×10⁻³⁴', '9.1×10⁻³¹', '1.6×10⁻¹⁹', '3×10⁸'], ans: 0 },
      { type: 'mcq', q: 'R=U/I. U=60V, I=12A → R=?(Ω)', opts: ['3', '4', '5', '6'], ans: 2 },
      { type: 'mcq', q: "Miop (qisqa ko'rlik):", opts: ["Uzoqni ko'rmaslik", "Yaqinni ko'rmaslik", "Rangsizlik", "Astigmatizm"], ans: 0 }
    ]
  },

  // ===== 4. KIMYO =====
  {
    id: 4, cat: '🧪 KIMYO', title: 'Organik Kimyo', teacher: 'Dr. Nazarova', img: 'https://images.unsplash.com/photo-1518152006812-edab29b069ac?w=500', xpReward: 480,
    lessons: [
      {
        id: 1, title: 'Organik birikma asoslari', desc: 'Uglevodorodlar • 10 savol', xp: 45, lessonQuiz: [
          { type: 'mcq', q: 'Uglerod elektronlari soni:', opts: ['4', '5', '6', '7'], ans: 2 },
          { type: 'mcq', q: 'Organik birikmalarda majburiy element:', opts: ['O', 'N', 'C', 'H'], ans: 2 },
          { type: 'mcq', q: 'CH₄ nomi:', opts: ['Etan', 'Propan', 'Metan', 'Butan'], ans: 2 },
          { type: 'mcq', q: 'C₂H₆ nomi:', opts: ['Metan', 'Etan', 'Propan', 'Butan'], ans: 1 },
          { type: 'mcq', q: 'Uglevodorod — bu:', opts: ['Faqat C', 'Faqat H', 'C va H birga', 'C, H va O'], ans: 2 },
          { type: 'mcq', q: 'Organik kimyo asoschisi:', opts: ['Berzelius', 'Vöhler', 'Mendeleev', 'Lavuaze'], ans: 1 },
          { type: 'mcq', q: 'C₃H₈ nomi:', opts: ['Propan', 'Butan', 'Pentan', 'Getan'], ans: 0 },
          { type: 'mcq', q: 'Uglerod-uglerod bog\' turi:', opts: ['Ionli', 'Kovalent', 'Metall', 'Van-der-Vaals'], ans: 1 },
          { type: 'mcq', q: 'C₄H₁₀ nomi:', opts: ['Metan', 'Propan', 'Butan', 'Pentan'], ans: 2 },
          { type: 'mcq', q: 'Organik birikma belgisi:', opts: ['Faqat ionli bog\'', 'C atomi majburiy', 'Metalllar', 'Tuzlar'], ans: 1 }
        ]
      },
      {
        id: 2, title: 'Alkanlar', desc: 'Metandan oktangacha • 15 savol', xp: 55, lessonQuiz: [
          { type: 'mcq', q: 'Alkan umumiy formulasi:', opts: ['CₙH₂ₙ', 'CₙH₂ₙ₊₂', 'CₙH₂ₙ₋₂', 'CₙHₙ'], ans: 1 },
          { type: 'mcq', q: 'Heptan C₇H₁₆ — bu qaysi guruh?', opts: ['Alken', 'Alkin', 'Alkan', 'Aromatik'], ans: 2 },
          { type: 'mcq', q: 'CH₄ + 2O₂ → CO₂ + 2H₂O — bu:', opts: ['Qo\'shilish', 'Yonish', 'O\'rinbosish', 'Parchalanish'], ans: 1 },
          { type: 'mcq', q: 'n=4 (butan) uchun H soni:', opts: ['8', '9', '10', '11'], ans: 2 },
          { type: 'mcq', q: 'Alkan nomidagi qo\'shimcha:', opts: ['-en', '-in', '-an', '-ol'], ans: 2 },
          { type: 'mcq', q: 'Tabiiy gaz tarkibida asosiy alkan:', opts: ['Etan', 'Propan', 'Butan', 'Metan'], ans: 3 },
          { type: 'mcq', q: 'n=6 (geksan) — H soni:', opts: ['12', '13', '14', '15'], ans: 2 },
          { type: 'mcq', q: 'Alkanlar suvda:', opts: ['Yaxshi eriydi', 'Sekin eriydi', 'Erimaydi', 'Portlaydi'], ans: 2 },
          { type: 'mcq', q: 'Alkan galogenlanishi — bu qaysi reaksiya?', opts: ['Qo\'shilish', 'O\'rinbosish', 'Parchalanish', 'Birikish'], ans: 1 },
          { type: 'mcq', q: 'Oktan C₈H₁₈ — benzindagi oktan soni nimani ko\'rsatadi?', opts: ['Zichlik', 'Kaloriylik', 'Portlash qarshiligi', 'Rangi'], ans: 2 },
          { type: 'mcq', q: 'n=5 (pentan) — H soni:', opts: ['10', '11', '12', '13'], ans: 2 },
          { type: 'mcq', q: 'Alkanlar fizik holati: metan, etan — ...', opts: ['Qattiq', 'Suyuq', 'Gaz', 'Plazma'], ans: 2 },
          { type: 'mcq', q: 'Izomeria nimani bildiradi?', opts: ['Turli formulalar', 'Bir formula, turli tuzilish', 'Bir tuzilish', 'Turli massalar'], ans: 1 },
          { type: 'mcq', q: 'Propan C₃H₈ → H soni:', opts: ['6', '7', '8', '9'], ans: 2 },
          { type: 'mcq', q: 'Alkan kimyoviy faolligi:', opts: ['Juda yuqori', 'O\'rtacha', 'Past (nisbatan barqaror)', 'Portlovchi'], ans: 2 }
        ]
      },
      {
        id: 3, title: 'Alkenlar va Alkinlar', desc: "Qo'sh va uch bog'lar • 20 savol", xp: 65, lessonQuiz: [
          { type: 'mcq', q: 'Alken umumiy formulasi:', opts: ['CₙH₂ₙ₊₂', 'CₙH₂ₙ', 'CₙH₂ₙ₋₂', 'CₙHₙ'], ans: 1 },
          { type: 'mcq', q: 'Etilen (eten) formulasi:', opts: ['C₂H₆', 'C₂H₄', 'C₂H₂', 'C₃H₆'], ans: 1 },
          { type: 'mcq', q: 'Alkin nomi qo\'shimchasi:', opts: ['-an', '-en', '-in', '-ol'], ans: 2 },
          { type: 'mcq', q: 'Atsetilen C₂H₂ — bog\' turi:', opts: ['Oddiy', 'Qo\'sh', 'Uch', 'Koordinatsion'], ans: 2 },
          { type: 'mcq', q: 'Alken qo\'shilish reaksiyasi: C₂H₄ + Br₂ → ?', opts: ['C₂H₄Br₂', 'C₂H₄+Br', 'C₂H₅Br', 'C₂HBr'], ans: 0 },
          { type: 'mcq', q: 'Propen (alken) formulasi:', opts: ['C₃H₈', 'C₃H₆', 'C₃H₄', 'C₃H₂'], ans: 1 },
          { type: 'mcq', q: 'Alken nomi qo\'shimchasi:', opts: ['-an', '-en', '-in', '-ol'], ans: 1 },
          { type: 'mcq', q: 'Polietilen qayerdan olinadi?', opts: ['Metandan', 'Etilenden (etenden)', 'Propandan', 'Butandan'], ans: 1 },
          { type: 'mcq', q: 'Alkin formulasi CₙH(2n-2). n=3 → H soni:', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: 'Gidrogenlanish (gidroliz emas) nimani bildiradi?', opts: ['H₂ ajralishi', 'H₂ qo\'shilishi', 'O₂ qo\'shilishi', 'Cl₂ qo\'shilishi'], ans: 1 },
          { type: 'mcq', q: 'Atsetilen + brom suvi reaksiyasi:', opts: ['Rangsizlanadi', 'Ko\'k bo\'ladi', 'Qizil bo\'ladi', 'O\'zgarmaydi'], ans: 0 },
          { type: 'mcq', q: 'Buten (alken) formulasi:', opts: ['C₄H₁₀', 'C₄H₈', 'C₄H₆', 'C₄H₄'], ans: 1 },
          { type: 'mcq', q: 'Markovnikov qoidasi qaysi reaksiyaga?', opts: ['Yonish', 'Qo\'shilish', 'O\'rinbosish', 'Parchalanish'], ans: 1 },
          { type: 'mcq', q: 'Polimerizatsiya — bu:', opts: ['Polimer ajralishi', 'Monomerdan polimer hosil bo\'lishi', 'Gidroliz', 'Oksidlanish'], ans: 1 },
          { type: 'mcq', q: 'Penten (alken) formulasi:', opts: ['C₅H₁₂', 'C₅H₁₀', 'C₅H₈', 'C₅H₆'], ans: 1 },
          { type: 'mcq', q: 'Etilen sanoatda nimadan olinadi?', opts: ['Neftni parchalashdan', 'Havadan', 'Suvdan', 'Tuzdan'], ans: 0 },
          { type: 'mcq', q: 'Alken va alkin farqi:', opts: ['Formulada farq yo\'q', 'Alken=qo\'sh bog\', alkin=uch bog\'', 'Bir xil', 'Alkan=qo\'sh, alken=uch'], ans: 1 },
          { type: 'mcq', q: 'Atsetilen sanoatiy ahamiyati:', opts: ['Gaz pechka', 'Payvandlash', 'Ichimlik', 'Oziq-ovqat'], ans: 1 },
          { type: 'mcq', q: 'Geksin (alkin) n=6 → H soni:', opts: ['9', '10', '11', '12'], ans: 1 },
          { type: 'mcq', q: 'PVC (polivinilxlorid) qayerdan?', opts: ['Vinilxloriddan', 'Etilenden', 'Propanden', 'Metandan'], ans: 0 }
        ]
      },
      {
        id: 4, title: 'Benzol va aromatiklar', desc: 'Halqali birikmalar • 25 savol', xp: 80, lessonQuiz: [
          { type: 'mcq', q: 'Benzol molekulyar formulasi:', opts: ['C₆H₁₂', 'C₆H₁₀', 'C₆H₆', 'C₆H₁₄'], ans: 2 },
          { type: 'mcq', q: 'Benzol tuzilishini kim taklif qildi?', opts: ['Berzelius', 'Kekule', 'Faraday', 'Lavuaze'], ans: 1 },
          { type: 'mcq', q: 'Benzol mol massasi (C=12, H=1):', opts: ['76', '77', '78', '79'], ans: 2 },
          { type: 'mcq', q: 'Toluol = benzol + qaysi guruh?', opts: ['C₂H₅', 'CH₃', 'C₃H₇', 'H'], ans: 1 },
          { type: 'mcq', q: 'Benzol nitrolash mahsuloti:', opts: ['Fenol', 'Anilin', 'Nitrobenzol', 'Xlorbenzol'], ans: 2 },
          { type: 'mcq', q: 'Fenol formulasi:', opts: ['C₆H₅NH₂', 'C₆H₅Cl', 'C₆H₅OH', 'C₆H₆'], ans: 2 },
          { type: 'mcq', q: 'Aromatik xalqadagi C atomlari soni:', opts: ['4', '5', '6', '7'], ans: 2 },
          { type: 'mcq', q: 'Toluol mol massasi (C=12, H=1):', opts: ['90', '91', '92', '93'], ans: 2 },
          { type: 'mcq', q: 'Naftalen formulasi:', opts: ['C₁₀H₈', 'C₈H₁₀', 'C₁₂H₁₀', 'C₁₀H₁₀'], ans: 0 },
          { type: 'mcq', q: 'Benzol suvda:', opts: ['Yaxshi eriydi', 'Oz eriydi', 'Erimaydi', 'Portlaydi'], ans: 2 },
          { type: 'mcq', q: 'Anilin formulasi:', opts: ['C₆H₅OH', 'C₆H₅Cl', 'C₆H₅CH₃', 'C₆H₅NH₂'], ans: 3 },
          { type: 'mcq', q: 'Ksilol = dimetilbenzol — necha xil izomeri bor?', opts: ['1', '2', '3', '4'], ans: 2 },
          { type: 'mcq', q: 'Benzol qayerdan sanoatda olinadi?', opts: ['Faqat neftdan', 'Ko\'mir va neftdan', 'Havadan', 'Suvdan'], ans: 1 },
          { type: 'mcq', q: 'Aromatik birikma — bu:', opts: ['Xushbo\'y hid chiqaradigan', 'Benzol xalkasiga ega', 'Faqat gaz holida', 'Metall'], ans: 1 },
          { type: 'mcq', q: 'Benzol yonish reaksiyasi mahsulotlari:', opts: ['CO+H₂O', 'CO₂+H₂O', 'CH₄+O₂', 'C+H₂'], ans: 1 },
          { type: 'mcq', q: 'Etilbenzol C₈H₁₀ → H soni:', opts: ['8', '9', '10', '11'], ans: 2 },
          { type: 'mcq', q: 'Benzol halqasiga xos reaksiya:', opts: ['Faqat qo\'shilish', 'Ko\'proq o\'rinbosish', 'Faqat parchalanish', 'Birikish'], ans: 1 },
          { type: 'mcq', q: 'DDT — bu:', opts: ['Dori', 'Oziq-ovqat qo\'shimchasi', 'Zaharli insektitsid', 'Parfyum'], ans: 2 },
          { type: 'mcq', q: 'Benzoldan stirol olish:', opts: ['Stirol=C₆H₅CH=CH₂', 'Stirol=C₆H₆', 'Stirol=C₆H₅Cl', 'Stirol=C₆H₅NH₂'], ans: 0 },
          { type: 'mcq', q: 'Naftalen C₁₀H₈ — bu nechta xalqa?', opts: ['1', '2', '3', '4'], ans: 1 },
          { type: 'mcq', q: 'Benzolning Kekule formulasida:', opts: ['3 ta oddiy bog\'', '3 ta qo\'sh bog\'', 'Almashinib turadigan bog\'lar', 'Uch bog\'lar'], ans: 2 },
          { type: 'mcq', q: 'Fenol suvga nisbatan:', opts: ['Kislota xossasi bor', 'Asos xossasi bor', 'Neytral', 'Metallga o\'xshash'], ans: 0 },
          { type: 'mcq', q: 'Benzol xlori — xlorbenzol. Formulasi:', opts: ['C₆H₅Cl', 'C₆H₄Cl₂', 'C₆H₅OH', 'C₆H₅NH₂'], ans: 0 },
          { type: 'mcq', q: 'Polistirol qayerdan olinadi?', opts: ['Benzoldan', 'Stiroldan', 'Toluoldan', 'Metandan'], ans: 1 },
          { type: 'mcq', q: 'Aromatik birikmalardagi C-H bog\' soni (benzolda):', opts: ['4', '5', '6', '7'], ans: 2 }
        ]
      },
      { id: 5, title: 'YAKUNIY TEST', desc: 'Barcha mavzular • 31 savol', xp: 170, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'Metan C₁H₄ — H soni:', opts: ['3', '4', '5', '6'], ans: 1 },
      { type: 'mcq', q: 'Alkan formulasi:', opts: ['CₙH₂ₙ', 'CₙH₂ₙ₊₂', 'CₙH₂ₙ₋₂', 'CₙHₙ'], ans: 1 },
      { type: 'mcq', q: 'Etilen C₂H₄ — bu qaysi guruh?', opts: ['Alkan', 'Alken', 'Alkin', 'Aromatik'], ans: 1 },
      { type: 'mcq', q: 'Benzol C₆H₆ — mol massasi:', opts: ['76', '77', '78', '79'], ans: 2 },
      { type: 'mcq', q: 'Organik kimyo nimani o\'rganadi?', opts: ['Metallar', 'C birikmalari', 'Suvlar', 'Gazlar'], ans: 1 },
      { type: 'mcq', q: 'Propan C₃H₈ — H soni:', opts: ['6', '7', '8', '9'], ans: 2 },
      { type: 'mcq', q: 'Alkin formulasi:', opts: ['CₙH₂ₙ₊₂', 'CₙH₂ₙ', 'CₙH₂ₙ₋₂', 'CₙHₙ'], ans: 2 },
      { type: 'mcq', q: 'Pentan C₅H₁₂ — H soni:', opts: ['10', '11', '12', '13'], ans: 2 },
      { type: 'mcq', q: 'Atsetilen bog\' turi:', opts: ['Oddiy', 'Qo\'sh', 'Uch', 'Koordinatsion'], ans: 2 },
      { type: 'mcq', q: 'Toluol — bu:', opts: ['Monometilbenzol', 'Dimetilbenzol', 'Trimetilbenzol', 'Xlorobenzol'], ans: 0 },
      { type: 'mcq', q: 'Polimerizatsiya:', opts: ['Polimer ajralishi', 'Monomerdan polimer', 'Oksidlanish', 'Gidroliz'], ans: 1 },
      { type: 'mcq', q: 'Oktan C₈H₁₈ — H soni:', opts: ['16', '17', '18', '19'], ans: 2 },
      { type: 'mcq', q: 'Benzol tuzilishini kim tushuntirdi?', opts: ['Berzelius', 'Faraday', 'Kekule', 'Nyuton'], ans: 2 },
      { type: 'mcq', q: 'Buten C₄H₈ — bu qaysi guruh?', opts: ['Alkan', 'Alken', 'Alkin', 'Aromatik'], ans: 1 },
      { type: 'mcq', q: 'Fenol qanday modda?', opts: ['Asosli', 'Kislotali', 'Neytral', 'Tuz'], ans: 1 },
      { type: 'mcq', q: 'Heptan C₇H₁₆ — H soni:', opts: ['14', '15', '16', '17'], ans: 2 },
      { type: 'mcq', q: 'Metan yonish reaksiyasi:', opts: ['CH₄+O₂→CO+H₂O', 'CH₄+2O₂→CO₂+2H₂O', 'CH₄+H₂O→CO+H₂', 'CH₄+Cl₂'], ans: 1 },
      { type: 'mcq', q: 'Atsetilen C₂H₂ — H soni:', opts: ['1', '2', '3', '4'], ans: 1 },
      { type: 'mcq', q: 'Tabiiy gaz asosan:', opts: ['Etan', 'Propan', 'Metan', 'Butan'], ans: 2 },
      { type: 'mcq', q: 'Naftalen nechi xalqali aromatik birikma?', opts: ['1', '2', '3', '4'], ans: 1 },
      { type: 'mcq', q: 'Alkan kimyoviy xossasi:', opts: ['Juda faol', 'Nisbatan barqaror', 'Portlovchi', 'Kislotali'], ans: 1 },
      { type: 'mcq', q: 'Geksin C₆H₁₀ — bu qaysi guruh?', opts: ['Alkan', 'Alken', 'Alkin', 'Aromatik'], ans: 2 },
      { type: 'mcq', q: 'Anilin bo\'yoq sanoatida ishlatiladi — bu qanday modda?', opts: ['Spirt', 'Fenol', 'Aromatik amin', 'Kislota'], ans: 2 },
      { type: 'mcq', q: 'Uglerod valentligi:', opts: ['2', '3', '4', '5'], ans: 2 },
      { type: 'mcq', q: 'Izomeria — bu:', opts: ['Bir formula, turli tuzilish', 'Bir tuzilish, bir formula', 'Turli formulalar', 'Turli massalar'], ans: 0 },
      { type: 'mcq', q: 'Geksan C₆H₁₄ — bu qaysi guruh?', opts: ['Alken', 'Alkin', 'Alkan', 'Aromatik'], ans: 2 },
      { type: 'mcq', q: 'Markovnikov qoidasi — qaysi reaksiya?', opts: ['Parchalanish', 'Qo\'shilish', 'O\'rinbosish', 'Oksidlanish'], ans: 1 },
      { type: 'mcq', q: 'Propen C₃H₆ — bu qaysi guruh?', opts: ['Alkan', 'Alken', 'Alkin', 'Aromatik'], ans: 1 },
      { type: 'mcq', q: 'Benzolda o\'rinbosish ustun, qo\'shilish kam — sabab:', opts: ['Aromatik barqarorlik', 'Kichik molekula', 'Ko\'p H', 'Hidi'], ans: 0 },
      { type: 'mcq', q: 'Naftalen C₁₀H₈ — H soni:', opts: ['6', '7', '8', '9'], ans: 2 },
      { type: 'mcq', q: 'Benzoldan kimyo sanoatida:', opts: ['Faqat boya', 'Dorilar, boyalar, plastmassa', 'Faqat yoqilg\'i', 'Oziq-ovqat'], ans: 1 }
    ]
  },

  // ===== 5. TARIX =====
  {
    id: 5, cat: '📜 TARIX', title: "O'zbekiston Tarixi", teacher: 'Prof. Toshmatov', img: 'https://images.unsplash.com/photo-1461360370896-922624d12aa1?w=500', xpReward: 400,
    lessons: [
      {
        id: 1, title: 'Qadimgi davr', desc: "O'rta Osiyo tarixi • 10 savol", xp: 40, video: 'xuCn8ux2gbs', lessonQuiz: [
          { type: 'mcq', q: 'Qadimgi Xorazm davlati joylashgan:', opts: ['Nil daryosi', 'Amudaryo havzasi', 'Eufrat daryosi', 'Indus daryosi'], ans: 1 },
          { type: 'mcq', q: 'Ahmoniylar imperiyasiga O\'rta Osiyo qachon kiritildi?', opts: ['VI asr mil.avv', 'V asr mil.avv', 'IV asr mil.avv', 'III asr mil.avv'], ans: 0 },
          { type: 'mcq', q: 'Zardushtiylik muqaddas kitobi:', opts: ['Bibliya', 'Qur\'on', 'Avesto', 'Veda'], ans: 2 },
          { type: 'mcq', q: 'Baqtriya qayerda joylashgan?', opts: ['Shimoliy Afrika', 'Janubiy O\'rta Osiyo', 'Yaqin Sharq', 'Xitoy'], ans: 1 },
          { type: 'mcq', q: 'Kushon podsholigi davrida O\'rta Osiyo nechi asrda gulladi?', opts: ['I-III asr milodiy', 'V-VI asr', 'VII-VIII asr', 'IX-X asr'], ans: 0 },
          { type: 'mcq', q: 'Aleksandr Makedonskiy O\'rta Osiyoga yurishi:', opts: ['III asr mil.', 'IV asr mil.avv', 'V asr mil.avv', 'VI asr mil.avv'], ans: 1 },
          { type: 'mcq', q: 'Qadimgi Marvning hozirgi nomi:', opts: ['Samarqand', 'Buxoro', 'Mary (Turkmaniston)', 'Toshkent'], ans: 2 },
          { type: 'mcq', q: "Ipak yo'lining ahamiyati:", opts: ['Faqat savdo', 'Madaniyat almashinuvi ham', 'Faqat harbiy', 'Hech nima'], ans: 1 },
          { type: 'mcq', q: "O'zbekistonda arxeologik topilmalar qaysi shahardan?", opts: ['Termiz', 'Andijon', 'Namangan', 'Sirdaryo'], ans: 0 },
          { type: 'mcq', q: "O'rta Osiyoda dastlabki davlatlar paydo bo'ldi:", opts: ['III ming yillik mil.avv', 'II ming yillik mil.avv', 'I ming yillik mil.avv', 'Milodiy I asr'], ans: 0 }
        ]
      },
      {
        id: 2, title: 'Somoniylar davri', desc: 'IX-X asrlar • 15 savol', xp: 50, lessonQuiz: [
          { type: 'mcq', q: 'Somoniylar saltanatini kim asos soldi?', opts: ['Amir Temur', 'Ismoil Somoniy', 'Nasr ibn Ahmad', 'Bobur'], ans: 1 },
          { type: 'mcq', q: 'Somoniylar davlati necha yil davom etdi (taxminan)?', opts: ['50 yil', '80 yil', '100 yil', '150 yil'], ans: 2 },
          { type: 'mcq', q: 'Ismoil Somoniy vafot yili:', opts: ['907', '908', '909', '910'], ans: 2 },
          { type: 'mcq', q: 'Muhammad al-Xorazmiy asosiy ilmiy sohasi:', opts: ['Astronomiya', 'Matematika va algebra', 'Tibbiyot', 'Falsafa'], ans: 1 },
          { type: 'mcq', q: 'Ibn Sino "Tib qonunlari" asarida nechta kitob?', opts: ['3', '4', '5', '6'], ans: 2 },
          { type: 'mcq', q: 'Al-Farobiy laqabi:', opts: ['Ikkinchi muallim', 'Birinchi faylasuf', 'Sharq Aristoteli', 'Algebra otasi'], ans: 0 },
          { type: 'mcq', q: 'Somoniylar davlati qaysi dinga mansub edi?', opts: ['Zardushtiylik', 'Buddizm', 'Islom', 'Xristianlik'], ans: 2 },
          { type: 'mcq', q: 'Rudakiy qaysi tilda yozdi?', opts: ['Arab', 'Fors', 'O\'zbek', 'Turk'], ans: 1 },
          { type: 'mcq', q: 'Ismoil Somoniy maqbarasi hozir qayerda?', opts: ['Samarqand', 'Buxoro', 'Toshkent', 'Xiva'], ans: 1 },
          { type: 'mcq', q: 'Beruniy o\'rgangan fanlar:', opts: ['Faqat astronomiya', 'Faqat matematika', 'Ko\'p fanlar (universal olim)', 'Faqat tarix'], ans: 2 },
          { type: 'mcq', q: 'Somoniylar davrida rasmiy til:', opts: ['Turkiy', 'Forsiy', 'Arabiy', 'Xitoycha'], ans: 1 },
          { type: 'mcq', q: 'Ibn Sino tavallud yili:', opts: ['970', '980', '990', '1000'], ans: 1 },
          { type: 'mcq', q: 'Somoniylar davlatining tugatilishi sababi:', opts: ['Zilzila', 'Qaraхoniylар va G\'aznaviylar bosqini', 'Ichki nizolar', 'Epidemiya'], ans: 1 },
          { type: 'mcq', q: 'Al-Xorazmiy algebra asarining nomi:', opts: ['Kitob al-jabr', 'Tib qonunlari', 'Astronomiya', 'Geografiya'], ans: 0 },
          { type: 'mcq', q: 'Somoniylar davri qaysi asrlarga to\'g\'ri keladi?', opts: ['VII-VIII', 'VIII-IX', 'IX-X', 'X-XI'], ans: 2 }
        ]
      },
      {
        id: 3, title: 'Temuriylar davri', desc: 'XIV-XV asrlar • 20 savol', xp: 60, lessonQuiz: [
          { type: 'mcq', q: 'Amir Temur tavallud topgan joy:', opts: ['Samarqand', 'Shahrisabz', 'Buxoro', 'Toshkent'], ans: 1 },
          { type: 'mcq', q: 'Amir Temur poytaxti:', opts: ['Samarqand', 'Buxoro', 'Herat', 'Tabriz'], ans: 0 },
          { type: 'mcq', q: 'Amir Temur taxtga chiqqan yil:', opts: ['1360', '1370', '1380', '1390'], ans: 1 },
          { type: 'mcq', q: 'Amir Temur vafot etgan yil:', opts: ['1404', '1405', '1406', '1407'], ans: 1 },
          { type: 'mcq', q: 'Ulug\'bek — Amir Temurning:', opts: ['O\'g\'li', 'Navarasi', 'Akasi', 'Ukasi'], ans: 1 },
          { type: 'mcq', q: 'Ulug\'bek rasadxonasi qayerda qurilgan?', opts: ['Buxoro', 'Toshkent', 'Samarqand', 'Xiva'], ans: 2 },
          { type: 'mcq', q: 'Ulug\'bek rasadxonasida kuzatilgan yulduzlar soni:', opts: ['500', '818', '1000', '2000'], ans: 1 },
          { type: 'mcq', q: 'Alisher Navoiy "Xamsa" dostonlar to\'plami:', opts: ['3 ta doston', '4 ta doston', '5 ta doston', '6 ta doston'], ans: 2 },
          { type: 'mcq', q: 'Navoiy "Xamsa"ni yozish uchun kim asaridan ilhom oldi?', opts: ['Rudakiy', 'Nizomiy', 'Ibn Sino', 'Beruniy'], ans: 1 },
          { type: 'mcq', q: 'Bibixonim masjidi qayerda?', opts: ['Buxoro', 'Samarqand', 'Toshkent', 'Herat'], ans: 1 },
          { type: 'mcq', q: 'Amir Temur dafn etilgan joy:', opts: ['Gur-Emir maqbarasi, Samarqand', 'Registon, Samarqand', 'Buxoro', 'Shahrisabz'], ans: 0 },
          { type: 'mcq', q: 'Temuriylar davrida rivojlangan soha:', opts: ['Dengizchilik', 'Me\'morchilik va ilm-fan', 'Ko\'chmanchilik', 'Baliqchilik'], ans: 1 },
          { type: 'mcq', q: 'Bobur Hindistonda qaysi sulola asosini qo\'ydi?', opts: ['Somoniylar', 'Boburiylar (Mug\'allar)', 'Safaviylar', 'G\'aznaviylar'], ans: 1 },
          { type: 'mcq', q: 'Navoiyning to\'liq ismi:', opts: ['Zahiriddin Muhammad Bobur', 'Nizomiddin Mir Alisher Navoiy', 'Mirzo Ulug\'bek', 'Amir Temur'], ans: 1 },
          { type: 'mcq', q: 'Shoh-i Zinda yodgorligi:', opts: ['Madrasa', 'Rasadxona', 'Maqbaralar majmuasi', 'Saroy'], ans: 2 },
          { type: 'mcq', q: 'Ulug\'bek vafot yili:', opts: ['1447', '1448', '1449', '1450'], ans: 2 },
          { type: 'mcq', q: '"Temur tuzuklari" nima?', opts: ['Geografik atlas', 'Davlat boshqarish qoidalari', 'She\'rlar to\'plami', 'Ilmiy asar'], ans: 1 },
          { type: 'mcq', q: 'Amir Temurning laqabi:', opts: ['Sohibqiron', 'Ulug\'', 'Olijanob', 'Buyuk xon'], ans: 0 },
          { type: 'mcq', q: 'Temur kimga podsholik vasiyat qildi?', opts: ['Ulug\'bekka', 'Shahruxga', 'Boburgа', 'Miron Shahga'], ans: 1 },
          { type: 'mcq', q: 'Navoiy asosan qaysi tilda yozdi?', opts: ['Arabcha', 'Forscha', 'Eski o\'zbek (chig\'atoy) tilida', 'Ruscha'], ans: 2 }
        ]
      },
      {
        id: 4, title: 'Mustaqillik davri', desc: "1991-hozir • 25 savol", xp: 75, lessonQuiz: [
          { type: 'mcq', q: "O'zbekiston mustaqilligini e'lon qilgan sana:", opts: ['31-avgust 1991', '1-sentabr 1991', '31-avgust 1992', '1-yanvar 1992'], ans: 0 },
          { type: 'mcq', q: "O'zbekistonning birinchi Prezidenti:", opts: ['Sh.Mirziyoev', 'A.Aripov', 'I.Karimov', 'N.Nazarov'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston Konstitutsiyasi qabul qilingan yil:", opts: ['1991', '1992', '1993', '1994'], ans: 1 },
          { type: 'mcq', q: "O'zbekistonning hozirgi Prezidenti:", opts: ['I.Karimov', 'A.Aripov', 'Sh.Mirziyoev', 'B.Toshmatov'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston milliy valyutasi:", opts: ['Rubl', 'So\'m', 'Tanga', 'Dollar'], ans: 1 },
          { type: 'mcq', q: "O'zbekiston BMTga a'zo bo'lgan yil:", opts: ['1990', '1991', '1992', '1993'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston davlat bayrog'idagi ranglar:", opts: ['Ko\'k-oq-yashil', 'Ko\'k-oq-qizil', 'Yashil-oq-qizil', 'Qizil-oq-ko\'k'], ans: 0 },
          { type: 'mcq', q: "Mustaqillik kuni qachon nishonlanadi?", opts: ['1-yanvar', '8-mart', '1-sentabr', '31-avgust'], ans: 2 },
          { type: 'mcq', q: "SSSR parchalangan yil:", opts: ['1989', '1990', '1991', '1992'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston iqtisodiyotida asosiy mahsulotlar:", opts: ['Dengiz mahsulotlari', 'Paxta, tabiiy gaz, oltin', 'Ko\'mir', 'Baliq'], ans: 1 },
          { type: 'mcq', q: "Sh.Mirziyoev Prezident bo'lgan yil:", opts: ['2015', '2016', '2017', '2018'], ans: 1 },
          { type: 'mcq', q: "'Yangi O'zbekiston' strategiyasi qachon boshlandi?", opts: ['2017', '2019', '2021', '2022'], ans: 2 },
          { type: 'mcq', q: "SCO sammiti Samarqandda qachon bo'ldi?", opts: ['2020', '2021', '2022', '2023'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston aholisi taxminan (million):", opts: ['30', '35', '37', '40'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston mintaqasi:", opts: ['Yaqin Sharq', 'Janubiy Osiyo', 'Markaziy Osiyo', 'Sharqiy Osiyo'], ans: 2 },
          { type: 'mcq', q: "So'm muomalaga kiritilgan yil:", opts: ['1992', '1993', '1994', '1995'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston davlat tili:", opts: ['Rus', 'O\'zbek', 'Tojik', 'Arab'], ans: 1 },
          { type: 'mcq', q: "Toshkent metrosining birinchi liniyasi ochildi:", opts: ['1975', '1977', '1979', '1981'], ans: 1 },
          { type: 'mcq', q: "O'zbekistondagi viloyatlar soni:", opts: ['11', '12', '13', '14'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston maydoni (km² taxminan):", opts: ['350000', '400000', '448000', '500000'], ans: 2 },
          { type: 'mcq', q: "O'zbekiston-2030 strategiyasi maqsadi:", opts: ['Harbiy kuch', 'Barqaror iqtisodiy rivojlanish', 'Diplomatiya', 'Sport'], ans: 1 },
          { type: 'mcq', q: "O'zbekistonda birinchi olimpiya oltin medali:", opts: ['1992', '1996', '2000', '2004'], ans: 1 },
          { type: 'mcq', q: "O'zbekiston dengizga chiqishi:", opts: ['Bor, Kaspiy orqali', 'Bor, Aral orqali', 'Yo\'q, ikki qatlam quruqlik', 'Bor, Qora dengiz orqali'], ans: 2 },
          { type: 'mcq', q: "GDPda asosiy hissani qaysi soha egallaydi?", opts: ['Turizm', 'Xizmatlar va sanoat', 'Dengizchilik', 'Baliqchilik'], ans: 1 },
          { type: 'mcq', q: "SCO — bu:", opts: ['Sport tashkiloti', 'Shanxay Hamkorlik Tashkiloti', 'Savdo kooperatsiyasi', 'Ilmiy markaz'], ans: 1 }
        ]
      },
      { id: 5, title: 'YAKUNIY TEST', desc: 'Barcha mavzular • 31 savol', xp: 150, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: "O'zbekiston mustaqilligi:", opts: ['1990', '1991', '1992', '1993'], ans: 1 },
      { type: 'mcq', q: 'Ismoil Somoniy qachon taxtga chiqqan?', opts: ['874', '875', '876', '877'], ans: 0 },
      { type: 'mcq', q: 'Amir Temur laqabi:', opts: ['Olijanob', 'Sohibqiron', 'Ulug\'', 'Buyuk'], ans: 1 },
      { type: 'mcq', q: "O'zbekiston poytaxti:", opts: ['Samarqand', 'Buxoro', 'Toshkent', 'Namangan'], ans: 2 },
      { type: 'mcq', q: 'Ibn Sino soha:', opts: ['Matematika', 'Tibbiyot', 'Fizika', 'Kimyo'], ans: 1 },
      { type: 'mcq', q: 'Amir Temur taxtga chiqdi:', opts: ['1360', '1370', '1380', '1390'], ans: 1 },
      { type: 'mcq', q: "Hozirgi Prezident:", opts: ['I.Karimov', 'Sh.Mirziyoev', 'A.Aripov', 'N.Nazarov'], ans: 1 },
      { type: 'mcq', q: 'Ulug\'bek vafot yili:', opts: ['1447', '1448', '1449', '1450'], ans: 2 },
      { type: 'mcq', q: 'Al-Xorazmiy sohasi:', opts: ['Fizika', 'Algebra', 'Kimyo', 'Biologiya'], ans: 1 },
      { type: 'mcq', q: 'Navoiy tili:', opts: ['Forscha', 'Arabcha', 'Eski o\'zbek', 'Ruscha'], ans: 2 },
      { type: 'mcq', q: 'Bibixonim masjidi:', opts: ['Buxoro', 'Samarqand', 'Toshkent', 'Xiva'], ans: 1 },
      { type: 'mcq', q: 'Somoniylar davri:', opts: ['VII-VIII', 'VIII-IX', 'IX-X', 'X-XI'], ans: 2 },
      { type: 'mcq', q: 'Bobur Hindistonda qaysi sulola?', opts: ['Somoniylar', 'Boburiylar', 'Safaviylar', 'G\'aznaviylar'], ans: 1 },
      { type: 'mcq', q: 'Konstitutsiya yili:', opts: ['1991', '1992', '1993', '1994'], ans: 1 },
      { type: 'mcq', q: 'Kushon podsholigi:', opts: ['I-III milodiy', 'V-VII', 'IX-X', 'XII-XIII'], ans: 0 },
      { type: 'mcq', q: 'Ismoil Somoniy maqbarasi:', opts: ['Buxoro', 'Samarqand', 'Toshkent', 'Xiva'], ans: 0 },
      { type: 'mcq', q: 'Navoiy "Xamsa" dostonlar soni:', opts: ['3', '4', '5', '6'], ans: 2 },
      { type: 'mcq', q: 'Mustaqillik kuni:', opts: ['1-yanvar', '8-mart', '1-sentabr', '31-dekabr'], ans: 2 },
      { type: 'mcq', q: 'Amir Temur vafot yili:', opts: ['1403', '1404', '1405', '1406'], ans: 2 },
      { type: 'mcq', q: 'Rudakiy tili:', opts: ['Arabcha', 'Forscha', 'O\'zbekcha', 'Turkcha'], ans: 1 },
      { type: 'mcq', q: "Ipak yo'li:", opts: ['Savdo va madaniyat yo\'li', 'Faqat harbiy yo\'l', 'Daryo yo\'li', 'Havo yo\'li'], ans: 0 },
      { type: 'mcq', q: "Milliy valyuta:", opts: ['Rubl', 'Dollar', 'So\'m', 'Tanga'], ans: 2 },
      { type: 'mcq', q: 'Ulug\'bek rasadxonasi:', opts: ['Buxoro', 'Samarqand', 'Toshkent', 'Xiva'], ans: 1 },
      { type: 'mcq', q: 'Ibn Sino asari:', opts: ['Kitob al-jabr', 'Tib qonunlari', 'Astronomiya', 'Avesto'], ans: 1 },
      { type: 'mcq', q: 'Shoh-i Zinda:', opts: ['Madrasa', 'Saroy', 'Maqbaralar majmuasi', 'Rasadxona'], ans: 2 },
      { type: 'mcq', q: "Viloyatlar soni:", opts: ['10', '11', '12', '13'], ans: 3 },
      { type: 'mcq', q: 'Qadimgi Samarqand nomi:', opts: ['Marakanda', 'Buxoro', 'Termiz', 'Urganch'], ans: 0 },
      { type: 'mcq', q: "O'zbekiston davlat tili:", opts: ['Ruscha', 'O\'zbekcha', 'Tojikcha', 'Arabcha'], ans: 1 },
      { type: 'mcq', q: 'Temuriylar poytaxti:', opts: ['Buxoro', 'Samarqand', 'Toshkent', 'Xiva'], ans: 1 },
      { type: 'mcq', q: 'Sh.Mirziyoev hokimiyatga:', opts: ['2015', '2016', '2017', '2018'], ans: 1 },
      { type: 'mcq', q: "O'zbekiston mintaqasi:", opts: ['Yaqin Sharq', 'Markaziy Osiyo', 'Sharqiy Osiyo', 'Janubiy Osiyo'], ans: 1 }
    ]
  },

  // ===== 6. DASTURLASH =====
  {
    id: 6, cat: '💻 DASTURLASH', title: 'Python Pro', teacher: 'Alisher Dev', img: 'https://images.unsplash.com/photo-1516116216624-53e697fedbea?w=500', xpReward: 600,
    lessons: [
      {
        id: 1, title: "O'zgaruvchilar", desc: 'int, str, float, bool • 10 savol', xp: 50, video: 'rfscVS0vtbw', lessonQuiz: [
          { type: 'mcq', q: 'y = 3.14 → type(y) = ?', opts: ['int', 'float', 'str', 'bool'], ans: 1 },
          { type: 'mcq', q: 'name = "Ali" → type(name) = ?', opts: ['int', 'float', 'str', 'bool'], ans: 2 },
          { type: 'mcq', q: 'Python izoh belgisi:', opts: ['//', '/*', '#', '--'], ans: 2 },
          { type: 'mcq', q: 'a = 10; a += 5 → a = ?', opts: ['14', '15', '16', '17'], ans: 1 },
          { type: 'mcq', q: 'bool("salom") = ?', opts: ['False', 'True', 'None', 'Xato'], ans: 1 },
          { type: 'mcq', q: 'x = 7 // 2 → x = ?', opts: ['2', '3', '3.5', '4'], ans: 1 },
          { type: 'mcq', q: 'O\'zgaruvchi nomi boshlana olmaydi:', opts: ['Harf', '_ (pastki chiziq)', 'Raqam', 'Kichik harf'], ans: 2 },
          { type: 'mcq', q: 'print(2 ** 4) → natija:', opts: ['6', '8', '16', '12'], ans: 2 },
          { type: 'mcq', q: 'int("42") → ?', opts: ['Xato', '42', '\"42\"', '42.0'], ans: 1 },
          { type: 'mcq', q: 'x = None → type(x) = ?', opts: ['int', 'str', 'NoneType', 'bool'], ans: 2 }
        ]
      },
      {
        id: 2, title: 'Shartlar', desc: 'if, elif, else • 15 savol', xp: 60, lessonQuiz: [
          { type: 'mcq', q: '10 > 5 → natija:', opts: ['False', 'True', 'None', '0'], ans: 1 },
          { type: 'mcq', q: '"Teng" operatori Python da:', opts: ['=', '==', '===', '!='], ans: 1 },
          { type: 'mcq', q: 'True or False = ?', opts: ['False', 'True', 'None', '0'], ans: 1 },
          { type: 'mcq', q: 'x = 3; x >= 3 → ?', opts: ['False', 'True', 'None', 'Xato'], ans: 1 },
          { type: 'mcq', q: '15 % 4 = ?', opts: ['2', '3', '1', '4'], ans: 1 },
          { type: 'mcq', q: 'not (5 > 3) = ?', opts: ['True', 'False', 'None', 'Xato'], ans: 1 },
          { type: 'mcq', q: 'elif nima uchun?', opts: ['Birinchi shart', 'Qo\'shimcha shartlar', 'Oxirgi shart', 'Tsikl'], ans: 1 },
          { type: 'mcq', q: 'False and True = ?', opts: ['True', 'False', 'None', '0'], ans: 1 },
          { type: 'mcq', q: 'bool([]) = ?', opts: ['True', 'False', 'None', 'Xato'], ans: 1 },
          { type: 'mcq', q: '7 != 7 → ?', opts: ['True', 'False', 'None', '1'], ans: 1 },
          { type: 'mcq', q: 'x=12; if x%2==0: → shart bajariladi?', opts: ['Yo\'q', 'Ha', 'Xato', 'None'], ans: 1 },
          { type: 'mcq', q: '"pass" kalit so\'zi:', opts: ['Tsikldan chiqish', 'Hech narsa', 'Qaytarish', 'Davom'], ans: 1 },
          { type: 'mcq', q: 'x = 0; if x: → shart:', opts: ['True', 'False', 'Xato', 'None'], ans: 1 },
          { type: 'mcq', q: '4 <= 4 → ?', opts: ['False', 'True', 'None', 'Xato'], ans: 1 },
          { type: 'mcq', q: 'True and True = ?', opts: ['False', 'True', 'None', '0'], ans: 1 }
        ]
      },
      {
        id: 3, title: 'Tsikllar', desc: 'for, while • 20 savol', xp: 70, lessonQuiz: [
          { type: 'mcq', q: 'range(1, 8) nechanchi elementdan iborat?', opts: ['6', '7', '8', '9'], ans: 1 },
          { type: 'mcq', q: 'for i in range(4): — necha marta ijro?', opts: ['3', '4', '5', '2'], ans: 1 },
          { type: 'mcq', q: 'range(0, 10, 3) da qancha element?', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: 'while 1 < 0: — tsikl necha marta?', opts: ['1', '0', 'Cheksiz', 'Xato'], ans: 1 },
          { type: 'mcq', q: 'break nima?', opts: ['Davom', 'Tsikldan chiqish', 'Funksiyadan chiqish', 'Import'], ans: 1 },
          { type: 'mcq', q: 'continue nima?', opts: ['Tsiklni to\'xtatadi', 'Keyingi iteratsiyaga o\'tadi', 'Qaytaradi', 'Xato'], ans: 1 },
          { type: 'mcq', q: 'for i in range(5): i ning oxirgi qiymati:', opts: ['4', '5', '6', '3'], ans: 0 },
          { type: 'mcq', q: 'sum([2, 4, 6, 8]) = ?', opts: ['18', '19', '20', '21'], ans: 2 },
          { type: 'mcq', q: 'len("python") = ?', opts: ['5', '6', '7', '8'], ans: 1 },
          { type: 'mcq', q: 'enumerate() da har element qanday qaytadi?', opts: ['Tuple sifatida', 'List sifatida', 'Int sifatida', 'String sifatida'], ans: 0 },
          { type: 'mcq', q: 'list(range(5)) = ?', opts: ['[0,1,2,3,4]', '[1,2,3,4,5]', '[0,1,2,3,4,5]', '[1,2,3,4]'], ans: 0 },
          { type: 'mcq', q: 'x=0; for i in range(3): x+=i → x=?', opts: ['2', '3', '4', '5'], ans: 1 },
          { type: 'mcq', q: 'max([4, 2, 9, 1, 7]) = ?', opts: ['7', '8', '9', '10'], ans: 2 },
          { type: 'mcq', q: 'zip([1,2],[\'a\',\'b\']) → natija:', opts: ['[(1,\'a\'),(2,\'b\')]', '[1,\'a\',2,\'b\']', '[[1,2],[\'a\',\'b\']]', 'Xato'], ans: 0 },
          { type: 'mcq', q: 'for x in [3,6,9]: sum(x) → 3+6+9=?', opts: ['15', '16', '17', '18'], ans: 3 },
          { type: 'mcq', q: 'min([5,3,8,2,7]) = ?', opts: ['1', '2', '3', '4'], ans: 1 },
          { type: 'mcq', q: 'range(2, 11, 2) → elementlar:', opts: ['2,4,6,8,10', '2,4,6,8,10,12', '1,3,5,7,9', '2,4,6,8'], ans: 0 },
          { type: 'mcq', q: 'while i < 5: i += 1; i=1 → necha marta?', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: 'for _ in range(n): — _ nima?', opts: ['Indeks', 'Ishlatilmaydigan o\'zgaruvchi', 'Qiymat', 'Maxsus kalit'], ans: 1 },
          { type: 'mcq', q: 'sorted([5,1,4,2,3]) = ?', opts: ['[1,2,3,4,5]', '[5,4,3,2,1]', '[1,3,5,2,4]', '[2,4,1,3,5]'], ans: 0 }
        ]
      },
      {
        id: 4, title: 'Funksiyalar', desc: 'def va return • 25 savol', xp: 85, lessonQuiz: [
          { type: 'mcq', q: 'def salom(): — bu nima yaratadi?', opts: ['O\'zgaruvchi', 'Tsikl', 'Funksiya', 'Shart'], ans: 2 },
          { type: 'mcq', q: 'def f(x): return x * 3 — f(6) = ?', opts: ['16', '17', '18', '19'], ans: 2 },
          { type: 'mcq', q: 'return kalit so\'zi:', opts: ['Chop etadi', 'Qaytaradi', 'To\'xtatadi', 'Import'], ans: 1 },
          { type: 'mcq', q: 'def add(a, b): return a + b — add(8, 7) = ?', opts: ['13', '14', '15', '16'], ans: 2 },
          { type: 'mcq', q: 'Default parametr yozish:', opts: ['def f(x)', 'def f(x=10)', 'def f(): x=10', 'def(10)'], ans: 1 },
          { type: 'mcq', q: 'def sq(x): return x**2 — sq(7) = ?', opts: ['47', '48', '49', '50'], ans: 2 },
          { type: 'mcq', q: '*args nimani bildiradi?', opts: ['Bitta argument', 'Ko\'p nomlansiz argumentlar', 'Kalit-qiymat', 'Hech narsa'], ans: 1 },
          { type: 'mcq', q: 'def f(*args): return sum(args) — f(1,2,3,4) = ?', opts: ['9', '10', '11', '12'], ans: 1 },
          { type: 'mcq', q: 'Lambda funksiya xususiyati:', opts: ['Ko\'p qatorli', 'def bilan', 'Bir qatorli anonim', 'Rekursiv'], ans: 2 },
          { type: 'mcq', q: 'g = lambda x: x * x — g(8) = ?', opts: ['62', '63', '64', '65'], ans: 2 },
          { type: 'mcq', q: 'Rekursiya — bu:', opts: ['Tsikl', 'Funksiya o\'zini chaqiradi', 'Shart', 'Import'], ans: 1 },
          { type: 'mcq', q: 'def f(n): return 1 if n<=1 else n*f(n-1) — f(4) = ?', opts: ['22', '23', '24', '25'], ans: 2 },
          { type: 'mcq', q: '**kwargs nimani bildiradi?', opts: ['Ko\'p argumentlar', 'Kalit=qiymat argumentlar', 'Default', 'Lambda'], ans: 1 },
          { type: 'mcq', q: 'map(lambda x: x+2, [1,2,3]) → list:', opts: ['[2,3,4]', '[3,4,5]', '[1,2,3]', '[4,5,6]'], ans: 1 },
          { type: 'mcq', q: 'filter(lambda x: x>2, [1,2,3,4]) → list:', opts: ['[1,2]', '[3,4]', '[2,3,4]', '[1,2,3]'], ans: 1 },
          { type: 'mcq', q: 'global kalit so\'zi nimaga?', opts: ['Lokal o\'zgaruvchi', 'Global o\'zgaruvchini ishlatish', 'Funksiya', 'Import'], ans: 1 },
          { type: 'mcq', q: 'def f(): return 10, 20 — f() = ?', opts: ['10', '20', '(10, 20)', '[10, 20]'], ans: 2 },
          { type: 'mcq', q: 'sorted([\'b\',\'a\',\'c\']) = ?', opts: ['[\'a\',\'b\',\'c\']', '[\'c\',\'b\',\'a\']', '[\'b\',\'a\',\'c\']', 'Xato'], ans: 0 },
          { type: 'mcq', q: 'abs(-25) = ?', opts: ['24', '25', '26', '27'], ans: 1 },
          { type: 'mcq', q: 'round(3.7) = ?', opts: ['3', '4', '3.7', 'Xato'], ans: 1 },
          { type: 'mcq', q: 'help() funksiyasi:', opts: ['O\'chirish', 'Hujjat ko\'rish', 'Import', 'Chiqish'], ans: 1 },
          { type: 'mcq', q: 'len([\'x\',\'y\',\'z\',\'w\']) = ?', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: 'return yo\'q funksiya qaytaradi:', opts: ['0', 'False', 'None', 'Xato'], ans: 2 },
          { type: 'mcq', q: 'divmod(17, 5) = ?', opts: ['(2,7)', '(3,2)', '(4,1)', '(3,1)'], ans: 1 },
          { type: 'mcq', q: 'type(lambda x: x) = ?', opts: ['function', 'lambda', 'builtin_function', '<class \'function\'>'], ans: 3 }
        ]
      },
      { id: 5, title: 'YAKUNIY TEST', desc: 'Barcha mavzular • 31 savol', xp: 200, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'print("hello") chiqaradi:', opts: ['hello', 'Hello', 'HELLO', 'Xato'], ans: 0 },
      { type: 'mcq', q: 'type(3.0) = ?', opts: ['int', 'float', 'str', 'bool'], ans: 1 },
      { type: 'mcq', q: 'range(6) nechta element?', opts: ['5', '6', '7', '8'], ans: 1 },
      { type: 'mcq', q: 'def funksiyasining vazifasi:', opts: ['Tsikl yaratish', 'Funksiya yaratish', 'Import', 'Shart'], ans: 1 },
      { type: 'mcq', q: 'len([10, 20, 30]) = ?', opts: ['2', '3', '4', '5'], ans: 1 },
      { type: 'mcq', q: 'while False: — necha marta ijro?', opts: ['Bir', 'Nol', 'Ikki', 'Cheksiz'], ans: 1 },
      { type: 'mcq', q: 'not True = ?', opts: ['True', 'False', 'None', '1'], ans: 1 },
      { type: 'mcq', q: 'return nimani bajaradi?', opts: ['Chop etadi', 'Qaytaradi', 'To\'xtatadi', 'O\'chiradi'], ans: 1 },
      { type: 'mcq', q: 'def f(x): return x**3 — f(3) = ?', opts: ['25', '26', '27', '28'], ans: 2 },
      { type: 'mcq', q: '13 % 5 = ?', opts: ['2', '3', '1', '4'], ans: 1 },
      { type: 'mcq', q: 'False or False = ?', opts: ['True', 'False', 'None', '0'], ans: 1 },
      { type: 'mcq', q: 'break kalit so\'zi:', opts: ['Davom etadi', 'Tsikldan chiqadi', 'Funksiya yaratadi', 'Import'], ans: 1 },
      { type: 'mcq', q: 'max([2, 8, 4, 6]) = ?', opts: ['6', '7', '8', '9'], ans: 2 },
      { type: 'mcq', q: 'lambda x: x-3 — bu nima?', opts: ['Tsikl', 'Anonim funksiya', 'Shart', 'Sinf'], ans: 1 },
      { type: 'mcq', q: 'sum([10, 20, 30]) = ?', opts: ['50', '60', '70', '80'], ans: 1 },
      { type: 'mcq', q: '*args:', opts: ['Bitta argument', 'Ko\'p nomlansiz argument', 'Kalit-qiymat', 'Default'], ans: 1 },
      { type: 'mcq', q: 'sorted([9, 3, 6, 1]) = ?', opts: ['[1,3,6,9]', '[9,6,3,1]', '[3,6,9,1]', '[1,9,3,6]'], ans: 0 },
      { type: 'mcq', q: 'continue kalit so\'zi:', opts: ['To\'xtatadi', 'Keyingi iteratsiyaga', 'Chiqadi', 'Import'], ans: 1 },
      { type: 'mcq', q: 'abs(-100) = ?', opts: ['99', '100', '101', '102'], ans: 1 },
      { type: 'mcq', q: 'enumerate() qaytaradi:', opts: ['Faqat qiymat', 'Indeks va qiymat', 'Faqat indeks', 'Uzunlik'], ans: 1 },
      { type: 'mcq', q: 'f = lambda a, b: a * b — f(4, 5) = ?', opts: ['18', '19', '20', '21'], ans: 2 },
      { type: 'mcq', q: 'bool(0) = ?', opts: ['True', 'False', 'None', '0'], ans: 1 },
      { type: 'mcq', q: 'list(range(1, 5)) = ?', opts: ['[1,2,3,4]', '[0,1,2,3,4]', '[1,2,3,4,5]', '[2,3,4,5]'], ans: 0 },
      { type: 'mcq', q: 'map() funksiyasi:', opts: ['Filtrlash', 'Har elementga funksiya qo\'llash', 'Tartiblash', 'Qidirish'], ans: 1 },
      { type: 'mcq', q: 'range(0, 12, 3): 0, 3, 6, 9, ?', opts: ['10', '11', '12', 'Tsikl tugadi'], ans: 3 },
      { type: 'mcq', q: 'Rekursiya nima?', opts: ['Tsikl turi', 'Funksiya o\'zini chaqirishi', 'Shart turi', 'Import'], ans: 1 },
      { type: 'mcq', q: '"python"[1] = ?', opts: ['p', 'y', 't', 'h'], ans: 1 },
      { type: 'mcq', q: 'filter():', opts: ['Funksiya qo\'llash', 'Shart bo\'yicha filtrlash', 'Tartiblash', 'Birlashtirish'], ans: 1 },
      { type: 'mcq', q: '5! (faktorial) = ?', opts: ['60', '100', '120', '150'], ans: 2 },
      { type: 'mcq', q: 'global o\'zgaruvchi nima?', opts: ['Faqat funksiya ichida', 'Dastur bo\'ylab mavjud', 'Vaqtinchalik', 'Import'], ans: 1 },
      { type: 'mcq', q: 'len("dasturlash") = ?', opts: ['8', '9', '10', '11'], ans: 2 }
    ]
  },

  // ===== 7. NEMIS TILI =====
  {
    id: 7, cat: '🇩🇪 NEMIS TILI', title: 'Deutsch AI Lehrer', teacher: 'Frau Schmidt (AI Lehrer)', img: 'https://images.unsplash.com/photo-1527866959252-deab85ef7d1b?w=500', xpReward: 4250,
    lessons: [
      {
        id: 1, title: 'Salomlashish va asosiy iboralar', desc: 'Kundalik iboralar • 25 savol', xp: 55, lessonQuiz: [
          { type: 'mcq', q: '"Hallo" nima degan?', opts: ['Xayr', 'Salom', 'Rahmat', 'Kechirasiz'], ans: 1 },
          { type: 'mcq', q: '"Guten Morgen" nima degan?', opts: ['Xayrli kech', 'Xayrli kun', 'Xayrli tong', 'Yaxshi uxla'], ans: 2 },
          { type: 'mcq', q: '"Guten Tag" nima degan?', opts: ['Xayrli tong', 'Xayrli kech', 'Xayrli kun', 'Xayr'], ans: 2 },
          { type: 'mcq', q: '"Guten Abend" nima degan?', opts: ['Xayrli tong', 'Xayrli kech', 'Xayrli kun', 'Yaxshi uxla'], ans: 1 },
          { type: 'mcq', q: '"Gute Nacht" nima degan?', opts: ['Xayrli tong', 'Xayrli kech', 'Yaxshi uxla', 'Xayrli kun'], ans: 2 },
          { type: 'mcq', q: '"Danke" nima?', opts: ['Iltimos', 'Salom', 'Rahmat', 'Xayr'], ans: 2 },
          { type: 'mcq', q: '"Bitte" nima degan?', opts: ['Rahmat', 'Iltimos/Marhamat', 'Xayr', 'Ha'], ans: 1 },
          { type: 'mcq', q: '"Ja" nima degan?', opts: ["Yo'q", 'Balki', 'Ha', 'Bilmayman'], ans: 2 },
          { type: 'mcq', q: '"Nein" nima degan?', opts: ['Ha', "Yo'q", 'Albatta', 'Yana'], ans: 1 },
          { type: 'mcq', q: '"Tschüss" nima degan?', opts: ['Salom', 'Rahmat', 'Xayr', 'Iltimos'], ans: 2 },
          { type: 'mcq', q: '"Auf Wiedersehen" nima degan?', opts: ['Salom', "Ko'rishguncha", 'Rahmat', 'Iltimos'], ans: 1 },
          { type: 'mcq', q: '"Entschuldigung" nima degan?', opts: ['Rahmat', 'Salom', 'Kechirasiz', 'Iltimos'], ans: 2 },
          { type: 'mcq', q: '"Wie geht es Ihnen?" nima degan?', opts: ['Ismingiz nima?', 'Yoshingiz nechada?', 'Ahvolingiz qanday?', 'Qayerdan kelgansiz?'], ans: 2 },
          { type: 'mcq', q: '"Es geht mir gut" nima degan?', opts: ['Yaxshi emas', 'Menga yaxshi', 'Bilmayman', 'Hech narsa'], ans: 1 },
          { type: 'mcq', q: '"Wie heißen Sie?" nima degan?', opts: ['Qayerdan kelgansiz?', 'Yoshingiz nechada?', 'Ismingiz nima?', 'Kasbingiz nima?'], ans: 2 },
          { type: 'mcq', q: '"Wasser" nima degan?', opts: ['Non', 'Suv', 'Choy', 'Ovqat'], ans: 1 },
          { type: 'mcq', q: '"Brot" nima degan?', opts: ['Non', 'Suv', 'Tuz', 'Shakar'], ans: 0 },
          { type: 'mcq', q: '"Milch" nima degan?', opts: ['Suv', 'Sharbat', 'Sut', 'Choy'], ans: 2 },
          { type: 'mcq', q: '"Kaffee" nima degan?', opts: ['Choy', 'Qahva', 'Sharbat', 'Sut'], ans: 1 },
          { type: 'mcq', q: '"Tee" nima degan?', opts: ['Qahva', 'Suv', 'Choy', 'Sut'], ans: 2 },
          { type: 'mcq', q: '"Haus" nima degan?', opts: ["Ko'cha", 'Uy', 'Maktab', "Do'kon"], ans: 1 },
          { type: 'mcq', q: '"Freund" nima degan?', opts: ['Dushman', "O'qituvchi", "Do'st", 'Qarindosh'], ans: 2 },
          { type: 'mcq', q: '"Familie" nima degan?', opts: ["Do'stlar", 'Oila', 'Sinf', 'Jamoa'], ans: 1 },
          { type: 'mcq', q: '"Arbeit" nima degan?', opts: ['Dam olish', 'Ish/Mehnat', "O'yin", 'Dars'], ans: 1 },
          { type: 'mcq', q: '"Schule" nima degan?', opts: ['Kasalxona', 'Maktab', 'Bozor', 'Kutubxona'], ans: 1 }
        ]
      },
      {
        id: 2, title: 'Sonlar va vaqt', desc: 'Nemischa sonlar va vaqt • 25 savol', xp: 55, lessonQuiz: [
          { type: 'mcq', q: '"Null" necha?', opts: ['1', '0', '-1', '2'], ans: 1 },
          { type: 'mcq', q: '"Eins" necha?', opts: ['2', '1', '3', '0'], ans: 1 },
          { type: 'mcq', q: '"Zwei" necha?', opts: ['1', '2', '3', '4'], ans: 1 },
          { type: 'mcq', q: '"Drei" necha?', opts: ['2', '3', '4', '5'], ans: 1 },
          { type: 'mcq', q: '"Vier" necha?', opts: ['3', '4', '5', '6'], ans: 1 },
          { type: 'mcq', q: '"Fünf" necha?', opts: ['4', '5', '6', '7'], ans: 1 },
          { type: 'mcq', q: '"Sechs" necha?', opts: ['5', '6', '7', '8'], ans: 1 },
          { type: 'mcq', q: '"Sieben" necha?', opts: ['6', '7', '8', '9'], ans: 1 },
          { type: 'mcq', q: '"Acht" necha?', opts: ['6', '7', '8', '9'], ans: 2 },
          { type: 'mcq', q: '"Neun" necha?', opts: ['7', '8', '9', '10'], ans: 2 },
          { type: 'mcq', q: '"Zehn" necha?', opts: ['8', '9', '10', '11'], ans: 2 },
          { type: 'mcq', q: '"Elf" necha?', opts: ['10', '11', '12', '13'], ans: 1 },
          { type: 'mcq', q: '"Zwölf" necha?', opts: ['10', '11', '12', '13'], ans: 2 },
          { type: 'mcq', q: '"Fünfzehn" necha?', opts: ['13', '14', '15', '16'], ans: 2 },
          { type: 'mcq', q: '"Zwanzig" necha?', opts: ['15', '18', '20', '25'], ans: 2 },
          { type: 'mcq', q: '"Dreißig" necha?', opts: ['20', '25', '30', '35'], ans: 2 },
          { type: 'mcq', q: '"Hundert" necha?', opts: ['10', '50', '100', '1000'], ans: 2 },
          { type: 'mcq', q: '"Tausend" necha?', opts: ['100', '500', '1000', '10000'], ans: 2 },
          { type: 'mcq', q: '7 raqami nemischa:', opts: ['Sechs', 'Sieben', 'Acht', 'Neun'], ans: 1 },
          { type: 'mcq', q: '13 raqami nemischa:', opts: ['Dreizehn', 'Vierzehn', 'Fünfzehn', 'Sechzehn'], ans: 0 },
          { type: 'mcq', q: '"Montag" nima?', opts: ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba'], ans: 1 },
          { type: 'mcq', q: '"Freitag" nima?', opts: ['Payshanba', 'Juma', 'Shanba', 'Yakshanba'], ans: 1 },
          { type: 'mcq', q: '"Samstag" nima?', opts: ['Juma', 'Shanba', 'Yakshanba', 'Dushanba'], ans: 1 },
          { type: 'mcq', q: '"Januar" nima?', opts: ['Fevral', 'Yanvar', 'Mart', 'Aprel'], ans: 1 },
          { type: 'mcq', q: '"Dezember" nima?', opts: ['Noyabr', 'Oktyabr', 'Dekabr', 'Sentyabr'], ans: 2 }
        ]
      },
      {
        id: 3, title: 'Ranglar, hayvonlar va tabiat', desc: "Rang va tabiat so'zlari • 25 savol", xp: 60, lessonQuiz: [
          { type: 'mcq', q: '"Rot" nima degan rang?', opts: ["Ko'k", 'Yashil', 'Qizil', 'Sariq'], ans: 2 },
          { type: 'mcq', q: '"Blau" nima degan rang?', opts: ['Qizil', "Ko'k", 'Yashil', 'Oq'], ans: 1 },
          { type: 'mcq', q: '"Grün" nima degan rang?', opts: ['Sariq', "Ko'k", 'Yashil', 'Qora'], ans: 2 },
          { type: 'mcq', q: '"Gelb" nima degan rang?', opts: ['Qizil', 'Sariq', "Ko'k", 'Yashil'], ans: 1 },
          { type: 'mcq', q: '"Weiß" nima degan rang?', opts: ['Qora', 'Kulrang', 'Oq', 'Jigarrang'], ans: 2 },
          { type: 'mcq', q: '"Schwarz" nima degan rang?', opts: ['Oq', 'Kulrang', 'Qora', 'Jigarrang'], ans: 2 },
          { type: 'mcq', q: '"Orange" nima degan rang?', opts: ['Qizil', "To'q sariq", "Ko'k", 'Binafsha'], ans: 1 },
          { type: 'mcq', q: '"Lila" nima degan rang?', opts: ['Yashil', "Ko'k", 'Binafsha', 'Qizil'], ans: 2 },
          { type: 'mcq', q: '"Braun" nima degan rang?', opts: ['Kulrang', 'Jigarrang', 'Sariq', 'Yashil'], ans: 1 },
          { type: 'mcq', q: '"Grau" nima degan rang?', opts: ["Ko'k", 'Kulrang', 'Yashil', 'Sariq'], ans: 1 },
          { type: 'mcq', q: '"Hund" nima degan hayvon?', opts: ['Mushuk', 'It', 'Ot', "Qo'y"], ans: 1 },
          { type: 'mcq', q: '"Katze" nima degan hayvon?', opts: ['It', 'Ot', 'Mushuk', 'Tovuq'], ans: 2 },
          { type: 'mcq', q: '"Pferd" nima degan hayvon?', opts: ['Eshak', "Qo'y", 'Ot', 'Sigir'], ans: 2 },
          { type: 'mcq', q: '"Kuh" nima degan hayvon?', opts: ["Qo'y", 'Echki', 'Sigir', 'Ot'], ans: 2 },
          { type: 'mcq', q: '"Schaf" nima degan hayvon?', opts: ['Echki', "Qo'y", 'Sigir', "Cho'chqa"], ans: 1 },
          { type: 'mcq', q: '"Vogel" nima?', opts: ['Baliq', 'Qush', 'Ilon', 'Kapalak'], ans: 1 },
          { type: 'mcq', q: '"Fisch" nima?', opts: ['Qush', 'It', 'Baliq', 'Mushuk'], ans: 2 },
          { type: 'mcq', q: '"Maus" nima?', opts: ['Quyon', 'Sichqon', 'Kaltakesak', 'Kapalak'], ans: 1 },
          { type: 'mcq', q: '"Baum" nima?', opts: ['Gul', 'Daraxt', "O't", 'Buta'], ans: 1 },
          { type: 'mcq', q: '"Blume" nima?', opts: ['Daraxt', 'Gul', "O't", 'Barg'], ans: 1 },
          { type: 'mcq', q: '"Sonne" nima?', opts: ['Oy', 'Quyosh', 'Yulduz', 'Bulut'], ans: 1 },
          { type: 'mcq', q: '"Mond" nima?', opts: ['Quyosh', 'Oy', 'Yulduz', 'Osmon'], ans: 1 },
          { type: 'mcq', q: '"Berg" nima?', opts: ['Daryo', 'Dengiz', "Tog'", "Cho'l"], ans: 2 },
          { type: 'mcq', q: '"Meer" nima?', opts: ["Ko'l", 'Daryo', 'Dengiz', "Tog'"], ans: 2 },
          { type: 'mcq', q: '"Regen" nima?', opts: ['Qor', "Yomg'ir", 'Shamol', 'Quyosh'], ans: 1 }
        ]
      },
      {
        id: 4, title: "Grammatika va fe'llar", desc: "Artikl, fe'llar, gaplar • 25 savol", xp: 70, lessonQuiz: [
          { type: 'mcq', q: 'Erkak jinsdagi artikl (Nominativ):', opts: ['Die', 'Das', 'Der', 'Den'], ans: 2 },
          { type: 'mcq', q: 'Ayol jinsdagi artikl (Nominativ):', opts: ['Der', 'Die', 'Das', 'Des'], ans: 1 },
          { type: 'mcq', q: 'Neytral jinsdagi artikl (Nominativ):', opts: ['Die', 'Der', 'Des', 'Das'], ans: 3 },
          { type: 'mcq', q: '"Ich" nima?', opts: ['U', 'Siz', 'Men', 'Biz'], ans: 2 },
          { type: 'mcq', q: '"Du" nima?', opts: ['Men', 'Sen (yaqin)', 'U', 'Ular'], ans: 1 },
          { type: 'mcq', q: '"Er" nima?', opts: ['U (erkak)', 'U (ayol)', 'Biz', 'Ular'], ans: 0 },
          { type: 'mcq', q: '"Sie" (kichik, ayol) nima?', opts: ['U (erkak)', 'U (ayol)', 'Biz', 'Men'], ans: 1 },
          { type: 'mcq', q: '"Wir" nima?', opts: ['Men', 'Sen', 'U', 'Biz'], ans: 3 },
          { type: 'mcq', q: '"Ihr" nima?', opts: ['Ular', 'Siz (rasmiy)', 'Sizlar (kop)', 'Biz'], ans: 2 },
          { type: 'mcq', q: '"sein" — "ich" bilan:', opts: ['bin', 'bist', 'ist', 'sind'], ans: 0 },
          { type: 'mcq', q: '"sein" — "du" bilan:', opts: ['bin', 'bist', 'ist', 'sind'], ans: 1 },
          { type: 'mcq', q: '"sein" — "er/sie/es" bilan:', opts: ['bin', 'bist', 'ist', 'sind'], ans: 2 },
          { type: 'mcq', q: '"sein" — "wir" bilan:', opts: ['bin', 'bist', 'ist', 'sind'], ans: 3 },
          { type: 'mcq', q: '"haben" — "ich" bilan:', opts: ['hat', 'habe', 'haben', 'habt'], ans: 1 },
          { type: 'mcq', q: '"haben" — "du" bilan:', opts: ['habe', 'hast', 'hat', 'haben'], ans: 1 },
          { type: 'mcq', q: '"haben" — "er" bilan:', opts: ['habe', 'hast', 'hat', 'haben'], ans: 2 },
          { type: 'mcq', q: "Nemis tilida fe'l odatda nechta o'rinda turadi?", opts: ["1-o'rinda", "2-o'rinda", "3-o'rinda", 'Oxirida'], ans: 1 },
          { type: 'mcq', q: '"Woher kommen Sie?" nima degan?', opts: ['Qayerga bormoqchisiz?', 'Qayerdan kelgansiz?', 'Ismingiz nima?', 'Yoshingiz nechada?'], ans: 1 },
          { type: 'mcq', q: '"Wo wohnen Sie?" nima degan?', opts: ['Qayerdan kelgansiz?', 'Qayerda yashaysiz?', 'Yoshingiz nechada?', 'Kasbingiz nima?'], ans: 1 },
          { type: 'mcq', q: '"Wie alt sind Sie?" nima degan?', opts: ['Ismingiz nima?', 'Yoshingiz nechada?', 'Qayerda yashaysiz?', 'Kasbingiz nima?'], ans: 1 },
          { type: 'mcq', q: '"Sprechen Sie Deutsch?" nima degan?', opts: ['Nemischa organmoqchimisiz?', 'Nemischa gaplasha olasizmi?', 'Nemischa yoza olasizmi?', 'Nemischa bilasizmi?'], ans: 1 },
          { type: 'mcq', q: '"Ich verstehe nicht" nima degan?', opts: ['Men tushunaman', 'Men tushunmayapman', 'Men gapira olmayman', 'Men bilmayman'], ans: 1 },
          { type: 'mcq', q: '"Können Sie das wiederholen?" nima degan?', opts: ['Tezroq gapiring', 'Iltimos qaytaring', 'Yozib bering', 'Tarjima qiling'], ans: 1 },
          { type: 'mcq', q: 'Nemis tilida inkor "nicht" qayerga qoyiladi?', opts: ["Fe'ldan oldin", "Fe'ldan keyin (odatda)", 'Gapning boshida', 'Gapning oxirida (har doim)'], ans: 1 },
          { type: 'mcq', q: 'Nemis tilida savol gapda fel qayerda turadi?', opts: ['Gapning oxirida', 'Gapning ortasida', 'Gapning boshida', 'Istalgan joyda'], ans: 2 }
        ]
      },
      { id: 5, title: 'YAKUNIY TEST', desc: "Gap xatolarini toping • 31 savol", xp: 200, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: "Qaysi gap grammatik jihatdan TO'G'RI?", opts: ['Ich bin gut.', 'Ich bist gut.', 'Ich sind gut.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Du bist müde.', 'Du bin müde.', 'Du sind müde.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Er sind ein Lehrer.', 'Er ist ein Lehrer.', 'Er bist ein Lehrer.'], ans: 1 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Wir ist glücklich.', 'Wir bist glücklich.', 'Wir sind glücklich.'], ans: 2 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Ich habe ein Buch.', 'Ich hat ein Buch.', 'Ich haben ein Buch.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Er habe ein Auto.', 'Er hat ein Auto.', 'Er haben ein Auto.'], ans: 1 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Wir haben Zeit.', 'Wir hat Zeit.', 'Wir habe Zeit.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Ich lerne Deutsch.', 'Ich lernt Deutsch.', 'Ich lernst Deutsch.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Du lerne Deutsch.', 'Du lernt Deutsch.', 'Du lernst Deutsch.'], ans: 2 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Sie spricht gut Deutsch.', 'Sie spreche gut Deutsch.', 'Sie sprichst gut Deutsch.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Der Mann ist alt.', 'Der Mann sind alt.', 'Der Mann bist alt.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Die Frau hat ein Kind.', 'Die Frau habe ein Kind.', 'Die Frau haben ein Kind.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Das Kind spiele im Garten.', 'Das Kind spielen im Garten.', 'Das Kind spielt im Garten.'], ans: 2 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Ich gehen nach Hause.', 'Ich gehe nach Hause.', 'Ich gehst nach Hause.'], ans: 1 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Wir geht in die Schule.', 'Wir gehe in die Schule.', 'Wir gehen in die Schule.'], ans: 2 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Er esse einen Apfel.', 'Er isst einen Apfel.', 'Er essen einen Apfel.'], ans: 1 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Ich trinke Wasser.', 'Ich trinkt Wasser.', 'Ich trinkst Wasser.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Sie schläft gut.', 'Sie schlafe gut.', 'Sie schlafst gut.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (artikl)?", opts: ['Das Buch ist interessant.', 'Der Buch ist interessant.', 'Die Buch ist interessant.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (artikl)?", opts: ['Der Haus ist groß.', 'Die Haus ist groß.', 'Das Haus ist groß.'], ans: 2 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (artikl)?", opts: ['Die Schule ist neu.', 'Der Schule ist neu.', 'Das Schule ist neu.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Ich verstehe das nicht.', 'Ich das verstehe nicht.', 'Ich nicht verstehe das.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI?", opts: ['Sie kommen aus Deutschland.', 'Sie kommt aus Deutschland.', 'Sie komme aus Deutschland.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (savol tartibi)?", opts: ['Wo du wohnst?', 'Wo wohnst du?', 'Du wohnst wo?'], ans: 1 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (savol tartibi)?", opts: ['Wie alt bist du?', 'Wie alt du bist?', 'Du bist wie alt?'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (inkor)?", opts: ['Ich bin nicht müde.', 'Ich bin müde nicht.', 'Nicht ich bin müde.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (inkor)?", opts: ['Er hat kein Geld nicht.', 'Er hat kein Geld.', 'Er kein Geld hat.'], ans: 1 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (so'z tartibi)?", opts: ['Heute ich gehe ins Kino.', 'Heute gehe ich ins Kino.', 'Ich heute gehe ins Kino.'], ans: 1 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (so'z tartibi)?", opts: ['Morgen kommt er nach Hause.', 'Morgen er kommt nach Hause.', 'Er morgen nach Hause kommt.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (modal fe'l)?", opts: ['Ich kann Deutsch sprechen.', 'Ich kann Deutsch spricht.', 'Ich kann Deutsch sprechst.'], ans: 0 },
      { type: 'mcq', q: "Qaysi gap TO'G'RI (modal fe'l)?", opts: ['Sie müssen jetzt gehen.', 'Sie müssen jetzt geht.', 'Sie müssen jetzt gehst.'], ans: 0 }
    ]
  },
  // ===== 8. GEOMETRIYA =====
  {
    id: 8, cat: '⚡ MATEMATIKA', title: 'Geometriya Asoslari', teacher: 'Prof. Axmedov', img: 'https://images.unsplash.com/photo-1509228468518-180dd4864904?w=500', xpReward: 520,
    lessons: [
      { id: 1, title: 'Nuqta, Nur va Chiziq', desc: 'Geometrik elementlar • 10 savol', xp: 40, lessonQuiz: [
          { type: 'mcq', q: 'Ikki nuqta orqali nechta to\'g\'ri chiziq o\'tadi?', opts: ['1 ta', '2 ta', 'Cheksiz', '0 ta'], ans: 0 },
          { type: 'mcq', q: 'Boshi bor, lekin oxiri yo\'q chiziq:', opts: ['Kesma', 'Nur', 'To\'g\'ri chiziq', 'Egri chiziq'], ans: 1 }
      ]},
      { id: 2, title: 'Uchburchaklar', desc: 'Turlari va xossalari • 15 savol', xp: 60, lessonQuiz: [
          { type: 'mcq', q: 'Uchburchak ichki burchaklar yig\'indisi:', opts: ['90°', '180°', '270°', '360°'], ans: 1 },
          { type: 'mcq', q: 'Gipotenuza qaysi uchburchakda bo\'ladi?', opts: ['Teng tomonli', 'To\'g\'ri burchakli', 'O\'tmas burchakli', 'O\'tkir burchakli'], ans: 1 }
      ]},
      { id: 3, title: 'YAKUNIY TEST', desc: 'Geometriya imtihoni', xp: 150, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'Pifagor teoremasi: a² + b² = ?', opts: ['x²', 'y²', 'c²', 'd²'], ans: 2 },
      { type: 'mcq', q: 'Kvadrat yuzasi formulasi:', opts: ['a*b', 'a²', '2a', '4a'], ans: 1 }
    ]
  },
  // ===== 9. TRIGONOMETRIYA =====
  {
    id: 9, cat: '⚡ MATEMATIKA', title: 'Trigonometriya', teacher: 'Prof. Axmedov', img: 'https://images.unsplash.com/photo-1509228627152-72ae9ae6848d?w=500', xpReward: 600,
    lessons: [
      { id: 1, title: 'Sinus va Kosinus', desc: 'Asosiy funksiyalar • 15 savol', xp: 70, lessonQuiz: [
          { type: 'mcq', q: 'sin²α + cos²α = ?', opts: ['0', '1', '2', '-1'], ans: 1 },
          { type: 'mcq', q: 'sin(90°) = ?', opts: ['0', '1', '0.5', '-1'], ans: 1 }
      ]},
      { id: 2, title: 'YAKUNIY TEST', desc: 'Trigonometriya imtihoni', xp: 200, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'tan(α) = ?', opts: ['sin/cos', 'cos/sin', '1/sin', '1/cos'], ans: 0 },
      { type: 'mcq', q: 'cos(0°) = ?', opts: ['0', '1', '-1', '0.5'], ans: 1 }
    ]
  },
  // ===== 10. EHTIMOLLAR NAZARIYASI =====
  {
    id: 10, cat: '⚡ MATEMATIKA', title: 'Ehtimollar Nazariyasi', teacher: 'Prof. Axmedov', img: 'https://images.unsplash.com/photo-1540575861501-7cf05a4b125a?w=500', xpReward: 580,
    lessons: [
      { id: 1, title: 'Ehtimollik nima?', desc: 'Asosiy tushunchalar • 10 savol', xp: 50, lessonQuiz: [
          { type: 'mcq', q: 'Tanga tashlanganda "gerb" tushish ehtimoli:', opts: ['0', '1', '0.5', '0.2'], ans: 2 },
          { type: 'mcq', q: 'Ehtimollikning eng katta qiymati:', opts: ['10', '100', '1', 'Cheksiz'], ans: 2 }
      ]},
      { id: 2, title: 'YAKUNIY TEST', desc: 'Imtihon', xp: 180, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'P(A) + P(not A) = ?', opts: ['0', '1', '2', '0.5'], ans: 1 }
    ]
  },
  // ===== 11. STATISTIKA =====
  {
    id: 11, cat: '⚡ MATEMATIKA', title: 'Statistika', teacher: 'Prof. Axmedov', img: 'https://images.unsplash.com/photo-1551288049-bbbda546697a?w=500', xpReward: 540,
    lessons: [
      { id: 1, title: 'Ma\'lumotlar tahlili', desc: 'Mediana va Moda • 15 savol', xp: 60, lessonQuiz: [
          { type: 'mcq', q: 'O\'rtacha qiymat qanday hisoblanadi?', opts: ['Yig\'indi/Soni', 'Ko\'paytma', 'Eng kattasi', 'Eng kichigi'], ans: 0 }
      ]},
      { id: 2, title: 'YAKUNIY TEST', desc: 'Statistika imtihoni', xp: 160, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: 'Eng ko\'p takrorlanadigan qiymat:', opts: ['Mediana', 'Moda', 'Dispersiya', 'Osalma'], ans: 1 }
    ]
  },
  // ===== 12. KOMBINATORIKA =====
  {
    id: 12, cat: '⚡ MATEMATIKA', title: 'Kombinatorika', teacher: 'Prof. Axmedov', img: 'https://images.unsplash.com/photo-1509228627152-72ae9ae6848d?w=500', xpReward: 620,
    lessons: [
      { id: 1, title: 'O\'rinlashtirishlar', desc: 'Faktorial va guruhlash • 20 savol', xp: 80, lessonQuiz: [
          { type: 'mcq', q: 'n! — bu nima?', opts: ['Qo\'shish', 'Ko\'paytirish', 'O\'rinlashtirish', 'Faktorial'], ans: 3 }
      ]},
      { id: 2, title: 'YAKUNIY TEST', desc: 'Kombinatorika imtihoni', xp: 220, isTest: true }
    ],
    quiz: [
      { type: 'mcq', q: '3! = ?', opts: ['3', '6', '9', '1'], ans: 1 }
    ]
  }
];
*/

// Particle canvas removed cleanly for matte minimalism

function setAuthShellState(isAuthenticated) {
  const authS = document.getElementById('authScreen');
  const mainA = document.getElementById('mainApp');
  const mobNav = document.getElementById('mobileBottomNav');
  if (document.body && document.body.classList) {
    document.body.classList.toggle('auth-authenticated', Boolean(isAuthenticated));
  }
  if (isAuthenticated) {
    if (authS) authS.style.display = 'none';
    if (mainA) mainA.style.display = 'block';
    if (mobNav) mobNav.style.display = '';
  } else {
    if (authS) authS.style.display = 'flex';
    if (mainA) mainA.style.display = 'none';
    if (mobNav) mobNav.style.display = 'none';
  }
}

function toggleAuthPassword(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  if (btn) {
    btn.setAttribute('aria-pressed', show ? 'true' : 'false');
    btn.title = show ? 'Parolni yashirish' : "Parolni ko'rsatish";
    btn.classList.toggle('is-visible', show);
  }
}

async function checkAuth() {
  const savedToken = getAuthToken();
  localStorage.removeItem('edubot_token');
  if (!savedToken) {
    setAuthShellState(false);
    return;
  }
  token = savedToken;
  try {
    const savedUser = localStorage.getItem('edubot_user');
    if (savedUser) {
      try {
        currentUser = sanitizeUser(JSON.parse(savedUser));
        try { localStorage.setItem('edubot_user', JSON.stringify(currentUser)); } catch (e) {}
      } catch (e) {}
    }
    const r = await fetch(`${API}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (r.ok) {
      const d = await r.json().catch(() => ({}));
      if (d && d.user) {
        loginSuccess(sanitizeUser(d.user));
      } else if (!currentUser) {
        setAuthShellState(false);
      }
    } else if (r.status === 401 || r.status === 403) {
      const removedGuest = currentUser && currentUser.guest;
      setAuthToken(null);
      currentUser = null;
      localStorage.removeItem('edubot_user');
      setAuthShellState(false);
      if (removedGuest) showErr('Mehmon hisobi olib tashlangan. Doimiy hisobga kiring yoki ro‘yxatdan o‘ting.');
    } else {
      setAuthToken(null);
      currentUser = null;
      localStorage.removeItem('edubot_user');
      setAuthShellState(false);
      showErr('Kirish sessiyasini tekshirib bo‘lmadi. Qaytadan kiring.');
    }
  } catch (e) {
    console.warn('Auth tekshirishda xato:', e);
    setAuthToken(null);
    currentUser = null;
    localStorage.removeItem('edubot_user');
    setAuthShellState(false);
    showErr('Server bilan bog‘lanib bo‘lmadi. Qaytadan kiring.');
  }
}
document.addEventListener('DOMContentLoaded', checkAuth);

async function forgotPassword() {
  const email = document.getElementById('forgotEmail').value.trim();
  if (!email) { showErr('Email kiriting'); return; }
  try {
    const r = await fetch(`${API}/auth/forgot-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    const d = await r.json();
    if (!r.ok) { showErr(d.message || 'Xato'); return; }
    pendingForgotEmail = email;
    showSuccess('Tiklash kodi emailingizga yuborildi! 📧');
    setTimeout(() => switchTab('reset'), 800);
  } catch (e) { showErr('Server xatosi'); }
}

async function resetPassword() {
  const code = document.getElementById('resetCode').value.trim();
  const newPw = document.getElementById('resetNewPw').value;
  if (!code || !newPw) { showErr('Barcha maydonlarni to\'ldiring'); return; }
  try {
    const r = await fetch(`${API}/auth/reset-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: pendingForgotEmail, code, newPassword: newPw }) });
    const d = await r.json();
    if (!r.ok) { showErr(d.message || 'Xato'); return; }
    showSuccess('Parol yangilandi! ✅');
    setTimeout(() => switchTab('login'), 1200);
  } catch (e) { showErr('Server xatosi'); }
}

function switchTab(t) {
  ['loginForm', 'registerForm', 'forgotForm', 'resetForm'].forEach(id => {
    const el = document.getElementById(id); if (el) el.style.display = 'none';
  });
  const show = document.getElementById(t === 'login' ? 'loginForm' : t === 'register' ? 'registerForm' : t === 'forgot' ? 'forgotForm' : 'resetForm');
  if (show) show.style.display = show.classList.contains('auth-form') ? 'flex' : 'block';
  // Tab styling
  const tabsRow = document.getElementById('authTabsRow');
  if (tabsRow) tabsRow.style.display = (t === 'login' || t === 'register') ? 'flex' : 'none';
  const tl = document.getElementById('tabLogin'), tr = document.getElementById('tabRegister');
  if (tl) tl.setAttribute('aria-selected', t === 'login' ? 'true' : 'false');
  if (tr) tr.setAttribute('aria-selected', t === 'register' ? 'true' : 'false');
  const heading = document.getElementById('authHeading');
  const description = document.querySelector('.auth-intro p');
  const authCopy = {
    login: ["Xush kelibsiz", "Hisobingizga kiring yoki yangi hisob yarating."],
    register: ["O'rganishni boshlang", "Email va parol bilan hisob yarating."],
    forgot: ['Parolni tiklash', 'Email manzilingizga tasdiqlash kodi yuboramiz.'],
    reset: ['Yangi parol yarating', 'Tasdiqlash kodini va yangi parolingizni kiriting.']
  }[t];
  if (heading && authCopy) heading.textContent = authCopy[0];
  if (description && authCopy) description.textContent = authCopy[1];
  if (tl && tr) {
    if (t === 'login') { tl.style.background = 'linear-gradient(135deg,#6366f1,#8b5cf6)'; tl.style.color = '#fff'; tl.style.boxShadow = '0 4px 14px rgba(99,102,241,.35)'; tr.style.background = 'transparent'; tr.style.color = '#94a3b8'; tr.style.boxShadow = 'none'; }
    else if (t === 'register') { tr.style.background = 'linear-gradient(135deg,#6366f1,#8b5cf6)'; tr.style.color = '#fff'; tr.style.boxShadow = '0 4px 14px rgba(99,102,241,.35)'; tl.style.background = 'transparent'; tl.style.color = '#94a3b8'; tl.style.boxShadow = 'none'; }
  }
  showErr(''); showSuccess('');
}
function showErr(m) {
  const e = document.getElementById('authError');
  if (!e) return;
  e.textContent = m;
  e.style.display = m ? 'block' : 'none';
  if (m && typeof e.scrollIntoView === 'function') {
    try { e.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (err) {}
  }
}
function showSuccess(m) { const e = document.getElementById('authSuccess'); if (!e) return; e.textContent = m; e.style.display = m ? 'block' : 'none'; }

function resolveAuthBtn(evt, formId, fallbackSelector) {
  const targetBtn = evt && (evt.currentTarget || (evt.target && evt.target.closest ? evt.target.closest('button') : evt.target));
  if (targetBtn && targetBtn.tagName === 'BUTTON') return targetBtn;
  if (formId) {
    const f = document.getElementById(formId);
    if (f) {
      const b = f.querySelector('.auth-primary-btn, button[onclick]');
      if (b) return b;
    }
  }
  return fallbackSelector ? document.querySelector(fallbackSelector) : null;
}

function setAuthBtnBusy(btn, busy, busyLabel) {
  if (!btn) return;
  if (busy) {
    if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = busyLabel || '⏳ Kirilmoqda...';
  } else {
    btn.disabled = false;
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
    }
  }
}

async function login(evt) {
  if (evt && typeof evt.preventDefault === 'function') evt.preventDefault();
  showErr('');
  const emailEl = document.getElementById('loginEmail'), pwEl = document.getElementById('loginPassword');
  if (!emailEl || !pwEl) return;

  const email = emailEl.value.trim(), pw = pwEl.value;
  if (!email || !pw) { showErr('Email va parolni kiriting'); return; }

  const btn = resolveAuthBtn(evt, 'loginForm', 'button[onclick*="login"]');
  setAuthBtnBusy(btn, true, '⏳ Kirilmoqda...');

  try {
    const r = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: pw })
    });
    const d = await r.json().catch(() => ({}));

    if (!r.ok) {
      showErr(d.message || 'Email yoki parol noto\'g\'ri');
      return;
    }

    if (!d || !d.token || !d.user) {
      showErr('Server javobi noto\'g\'ri. Qaytadan urinib ko\'ring.');
      return;
    }
    setAuthToken(d.token);
    loginSuccess(d.user);
  }
  catch (e) {
    console.error('Login error:', e);
    showErr('Server bilan bog‘lanib bo‘lmadi. Internetni tekshirib qayta urinib ko‘ring.');
  }
  finally { setAuthBtnBusy(btn, false); }
}

async function register(evt) {
  if (evt && typeof evt.preventDefault === 'function') evt.preventDefault();
  showErr('');
  const nameEl = document.getElementById('regName'), emailEl = document.getElementById('regEmail'), pwEl = document.getElementById('regPassword');
  if (!nameEl || !emailEl || !pwEl) return;

  const name = nameEl.value.trim(), email = emailEl.value.trim(), pw = pwEl.value;
  if (!name || !email || !pw) { showErr('Barcha maydonlarni to\'ldiring'); return; }
  if (name.length < 2) { showErr('Ism kamida 2 ta harf bo\'lishi kerak'); return; }
  if (pw.length < 6) { showErr('Parol kamida 6 ta belgi bo\'lishi kerak'); return; }

  const btn = resolveAuthBtn(evt, 'registerForm', 'button[onclick*="register"]');
  setAuthBtnBusy(btn, true, '⏳ Yaratilmoqda...');

  try {
    const r = await fetch(`${API}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password: pw })
    });
    const d = await r.json().catch(() => ({}));

    if (!r.ok) {
      showErr(d.message || 'Ro\'yxatdan o\'tishda xato');
      return;
    }

    if (!d || !d.token || !d.user) {
      showErr('Server javobi noto‘g‘ri. Qaytadan urinib ko‘ring.');
      return;
    }
    setAuthToken(d.token);
    loginSuccess(d.user);
  }
  catch (e) {
    console.error('Register error:', e);
    showErr('Server bilan bog‘lanib bo‘lmadi. Internetni tekshirib qayta urinib ko‘ring.');
  }
  finally { setAuthBtnBusy(btn, false); }
}

// ===== UI HELPERS =====
const safeSet = (id, val, attr = 'textContent') => {
  const el = document.getElementById(id);
  if (el) el[attr] = val;
};

function loginSuccess(user) {
  currentUser = sanitizeUser(user);
  try { localStorage.setItem('edubot_user', JSON.stringify(currentUser)); } catch (e) {}

  setAuthShellState(true);
  try { updateUI(); } catch (e) { console.error("UI update error", e); }
  try { renderDash(); } catch (e) { console.error("Dash render error", e); }
  try { renderAll(); } catch (e) { console.error("All courses render error", e); }
  try { updateSubscriptionUI(); } catch (e) {}
  try { loadLB(); } catch (e) { console.error("LB render error", e); }

  showPage('dashboard', document.querySelectorAll('.nav-item')[0]);

  setTimeout(() => { if (typeof checkNewBadges === 'function') checkNewBadges(); }, 1500);
  setTimeout(() => { if (typeof applyLang === 'function') applyLang(); }, 300);
}

function updateUI() {
  const xp = totalXP(), lv = calcLevel(xp), dc = doneCourses(), dt = doneTests();
  const ini = (currentUser?.name || 'U')[0].toUpperCase();
  
  safeSet('sidebarAvatar', ini);
  safeSet('sidebarName', currentUser?.name || '...');
  safeSet('sidebarXP', `${xp} Ball | Level ${lv}`);
  safeSet('topbarAvatar', ini);
  safeSet('statXP', xp.toLocaleString());
  safeSet('statLevel', lv);
  safeSet('statCourses', `${dc}/${COURSES.length}`);
  safeSet('statTests', dt);
  
  safeSet('profAvatar', ini);
  safeSet('profName', currentUser?.name || '...');
  safeSet('profEmail', currentUser?.email || '...');
  safeSet('profUsernameTag', currentUser?.username ? `@${currentUser.username}` : '@foydalanuvchi');
  safeSet('profRole', (currentUser?.role || 'STUDENT').toUpperCase());
  safeSet('profXP', xp.toLocaleString());
  safeSet('profLevel', lv);
  safeSet('profLevelBig', lv);
  safeSet('profCourses', dc);
  safeSet('profTests', dt);
  previewAvatarUrl(currentUser?.avatar || '');
  updateProfileLanguageProgress();
  
  // Level progress bar
  const xpInLevel = xp % 500, pct = Math.round(xpInLevel / 500 * 100);
  const bar = document.getElementById('profLevelBar');
  if (bar) bar.style.width = pct + '%';
  safeSet('profNextLevel', `${500 - xpInLevel} Ball kerak`);
  
  // Achievements
  const a1 = document.getElementById('ach1s');
  if (a1) { a1.textContent = dc > 0 ? '✓' : '—'; if (dc > 0) a1.style.color = '#00ff88'; }
  const a2 = document.getElementById('ach2s');
  if (a2) { a2.textContent = xp >= 500 ? '✓' : '—'; if (xp >= 500) a2.style.color = '#00ff88'; }
  
  const adminNav = document.getElementById('adminNavItem');
  if (adminNav) adminNav.style.display = 'none';
  if (typeof checkNewBadges === 'function') setTimeout(checkNewBadges, 200);
}

function updateProfileLanguageProgress() {
  const tracks = [
    { lang: 'de', levels: typeof DEUTSCH_LEVELS !== 'undefined' ? DEUTSCH_LEVELS : null, getProgress: typeof getDeutschProgress === 'function' ? getDeutschProgress : null },
    { lang: 'en', levels: typeof ENGLISH_LEVELS !== 'undefined' ? ENGLISH_LEVELS : null, getProgress: typeof getEnglishProgress === 'function' ? getEnglishProgress : null }
  ];
  let totalDone = 0;
  let nextLanguage = null;

  tracks.forEach(({ lang, levels, getProgress }) => {
    if (!levels || !getProgress) return;
    const progress = getProgress();
    let total = 0;
    let done = 0;
    ['A1', 'A2', 'B1', 'B2', 'C1'].forEach(level => {
      const topics = levels[level]?.topics || [];
      total += topics.length;
      done += topics.filter(topic => progress[`${level}_${topic.id}`]?.passed).length;
    });
    totalDone += done;
    if (!nextLanguage && done < total) nextLanguage = lang;
    const percent = total ? Math.round((done / total) * 100) : 0;
    const prefix = lang === 'de' ? 'profileGerman' : 'profileEnglish';
    safeSet(`${prefix}Percent`, `${percent}%`);
    safeSet(`${prefix}Lessons`, `${done} / ${total} mavzu`);
    const bar = document.getElementById(`${prefix}Progress`);
    if (bar) bar.style.width = `${percent}%`;
  });

  safeSet('profileAchievement', totalDone
    ? `${totalDone} ta til mavzusi yakunlandi`
    : 'Birinchi til mavzusini yakunlang');
  safeSet('profileNextStep', nextLanguage === 'de'
    ? 'Nemis tilidagi keyingi mavzuni o‘rganing'
    : nextLanguage === 'en'
      ? 'Ingliz tilidagi keyingi mavzuni o‘rganing'
      : 'O‘rgangan mavzularingizni takrorlang');
}

function syncChatStudyOptions() {
  const language = document.getElementById('chatLanguage')?.value === 'en' ? 'en' : 'de';
  const exam = document.getElementById('chatExam');
  if (!exam) return;
  exam.innerHTML = language === 'en'
    ? '<option value="ielts">IELTS</option>'
    : '<option value="telc">telc Deutsch</option>';
}

function getBentoDashLabels() {
  const l = (typeof currentLang !== 'undefined' && currentLang) ? currentLang : 'uz';
  const dict = {
    uz: {
      overview: 'Umumiy holat',
      coursesBox: 'Kurslar holati',
      pointsBox: 'To‘plangan ballar',
      rankBox: 'Reytingdagi o‘rningiz',
      sections: 'Bo‘limlar',
      allBtn: 'Batafsil',
      metrics: 'Foiz ko‘rsatkichlar',
      darsUnit: 'dars',
      grammar: 'Grammatika',
      listening: 'Eshitish',
      speaking: 'Gapirish',
      tests: 'Testlar',
      levelSub: 'Daraja'
    },
    en: {
      overview: 'Overview',
      coursesBox: 'Course Progress',
      pointsBox: 'Total Points',
      rankBox: 'Leaderboard Rank',
      sections: 'Quick Access',
      allBtn: 'Explore',
      metrics: 'Progress Metrics',
      darsUnit: 'lessons',
      grammar: 'Grammar',
      listening: 'Listening',
      speaking: 'Speaking',
      tests: 'Quizzes',
      levelSub: 'Level'
    },
    de: {
      overview: 'Übersicht',
      coursesBox: 'Kursfortschritt',
      pointsBox: 'Gesamtpunkte',
      rankBox: 'Dein Rang',
      sections: 'Bereiche',
      allBtn: 'Mehr',
      metrics: 'Fortschritt',
      darsUnit: 'Lektionen',
      grammar: 'Grammatik',
      listening: 'Hören',
      speaking: 'Sprechen',
      tests: 'Tests',
      levelSub: 'Stufe'
    }
  };
  return dict[l] || dict.uz;
}

function renderDash() {
  const dashEl = document.getElementById('dashboard');
  if (!dashEl) return;
  const xp = totalXP(), lv = calcLevel(xp);
  const fullName = esc((currentUser && currentUser.name) || 'Akmaljon');
  const nameWords = String((currentUser && currentUser.name) || 'AM').trim().split(/\s+/);
  const initials = esc((nameWords.length >= 2 ? nameWords[0][0] + nameWords[1][0] : nameWords[0].slice(0, 2)).toUpperCase());
  const ui = getBentoDashLabels();

  // Compute real DE & EN course progress
  let deDone = 0, deTotal = 0, enDone = 0, enTotal = 0;
  if (typeof DEUTSCH_LEVELS !== 'undefined' && typeof getDeutschProgress === 'function') {
    const dp = getDeutschProgress();
    ['A1', 'A2', 'B1', 'B2', 'C1'].forEach((k) => {
      const list = (DEUTSCH_LEVELS[k] && DEUTSCH_LEVELS[k].topics) || [];
      deTotal += list.length;
      list.forEach((tp) => {
        if (dp[`${k}_${tp.id}`] && dp[`${k}_${tp.id}`].passed) deDone++;
      });
    });
  }
  if (typeof ENGLISH_LEVELS !== 'undefined' && typeof getEnglishProgress === 'function') {
    const ep = getEnglishProgress();
    ['A1', 'A2', 'B1', 'B2', 'C1'].forEach((k) => {
      const list = (ENGLISH_LEVELS[k] && ENGLISH_LEVELS[k].topics) || [];
      enTotal += list.length;
      list.forEach((tp) => {
        if (ep[`${k}_${tp.id}`] && ep[`${k}_${tp.id}`].passed) enDone++;
      });
    });
  }
  const doneAll = deDone + enDone;
  const totalAll = Math.max(1, deTotal + enTotal);
  const dePct = deTotal ? Math.round((deDone / deTotal) * 100) : 0;
  const enPct = enTotal ? Math.round((enDone / enTotal) * 100) : 0;

  // Skill ring percentages derived strictly from real progress & activity
  const grammarPct = Math.min(100, Math.round((doneAll / totalAll) * 100));
  const listeningPct = Math.min(100, Math.round(((deDone + enDone) / totalAll) * 90 + (xp > 0 ? Math.min(15, Math.floor(xp / 200)) : 0)));
  const speakingTurns = Number(localStorage.getItem('edubot_speaking_turns') || 0);
  const speakingPct = Math.min(100, speakingTurns > 0 ? Math.min(100, speakingTurns * 5) : Math.min(100, Math.round(xp > 0 ? Math.min(100, xp / 35) : 0)));
  const testsDoneCount = typeof doneTests === 'function' ? doneTests() : 0;
  const testPct = Math.min(100, Math.max(Math.round((doneAll / totalAll) * 100), Math.min(100, testsDoneCount * 12)));

  const ringCirc = 213.63;
  const makeRing = (pct, color, label) => {
    const safePct = Math.max(0, Math.min(100, Math.round(pct || 0)));
    const dashOff = (ringCirc * (1 - safePct / 100)).toFixed(2);
    return `
      <div class="bento-ring-item" onclick="showPage('analytics')">
        <div class="bento-ring-svg-wrap">
          <svg viewBox="0 0 84 84" class="bento-ring-svg" aria-hidden="true">
            <circle cx="42" cy="42" r="34" class="bento-ring-track" stroke-width="8" fill="none" />
            ${safePct > 0 ? `<circle cx="42" cy="42" r="34" stroke="${color}" stroke-width="8" stroke-linecap="round" fill="none" stroke-dasharray="${ringCirc}" stroke-dashoffset="${dashOff}" transform="rotate(-90 42 42)" />` : ''}
          </svg>
          <span class="bento-ring-pct">${safePct}%</span>
        </div>
        <div class="bento-ring-lbl">${label}</div>
      </div>
    `;
  };

  const badgeCount = Math.max(0, (currentUser?.badges?.length || 0) + (currentUser?.streak || 0));
  const rankDisplay = window._edubotMyRank ? `#${window._edubotMyRank}` : `Lv.${lv}`;

  const sections = [
    { id: 'dashboard', key: 'dashboard', bg: 'linear-gradient(135deg, #2563eb, #1d4ed8)', svg: '<path d="M3 10.5L12 3l9 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20v-9.5z" fill="currentColor" fill-opacity="0.26"/><path d="M9.5 21.5V15a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6.5"/>' },
    { id: 'courses', key: 'courses', bg: 'linear-gradient(135deg, #0284c7, #2563eb)', svg: '<path d="M4 5a2 2 0 0 1 2-2h14v17H6a2 2 0 0 0-2 2V5z" fill="currentColor" fill-opacity="0.26"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M9 7.5h7M9 11.5h5"/>' },
    { id: 'mistakes', key: 'mistakes', bg: 'linear-gradient(135deg, #e11d48, #f43f5e)', svg: '<circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.22"/><circle cx="12" cy="12" r="4.2" fill="currentColor" fill-opacity="0.45"/><path d="M12 1v3.5M12 19.5V23M1 12h3.5M19.5 12H23"/>' },
    { id: 'battle', key: 'arena', bg: 'linear-gradient(135deg, #6366f1, #4f46e5)', svg: '<path d="M12 3l8 3.5v5.5c0 4.8-3.2 9-8 10.5-4.8-1.5-8-5.7-8-10.5V6.5L12 3z" fill="currentColor" fill-opacity="0.26"/><path d="M9 9l6 6M15 9l-6 6"/>' },
    { id: 'chat', key: 'chat', bg: 'linear-gradient(135deg, #10b981, #059669)', svg: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" fill="currentColor" fill-opacity="0.26"/><circle cx="9.5" cy="12" r="1" fill="currentColor"/><circle cx="12.5" cy="12" r="1" fill="currentColor"/><circle cx="15.5" cy="12" r="1" fill="currentColor"/>' },
    { id: 'aiquiz', key: 'quiz', bg: 'linear-gradient(135deg, #f59e0b, #d97706)', svg: '<path d="M12 3l2.1 5.2L19.5 10l-5.4 1.8L12 17l-2.1-5.2L4.5 10l5.4-1.8L12 3z" fill="currentColor" fill-opacity="0.3"/><circle cx="12" cy="10.2" r="2" fill="currentColor"/><path d="M19 16l.8 2 .8.8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z"/>' },
    { id: 'badges', key: 'badges', bg: 'linear-gradient(135deg, #f97316, #ea580c)', svg: '<path d="M6 9a6 6 0 0 0 12 0V4H6v5z" fill="currentColor" fill-opacity="0.28"/><path d="M6 5H3a2 2 0 0 0 0 4h3M18 5h3a2 2 0 0 1 0 4h-3M12 15v5M8 21h8"/>' },
    { id: 'analytics', key: 'analytics', bg: 'linear-gradient(135deg, #06b6d4, #0284c7)', svg: '<rect x="4" y="13" width="3.5" height="7" rx="1" fill="currentColor" fill-opacity="0.32"/><rect x="10.2" y="8" width="3.5" height="12" rx="1" fill="currentColor" fill-opacity="0.32"/><rect x="16.5" y="4" width="3.5" height="16" rx="1" fill="currentColor" fill-opacity="0.32"/><path d="M3 20h18"/>' }
  ];

  dashEl.innerHTML = `
    <div class="bento-home" id="bentoHome">
      <div class="bento-hero-banner">
        <div class="bento-hero-left" onclick="openProfilePage()">
          <div class="bento-hero-avatar">${initials}</div>
          <div class="bento-hero-user">
            <div class="bento-hero-name">${fullName}</div>
            <div class="bento-hero-lvl">${ui.levelSub} ${lv} • DE &amp; EN</div>
          </div>
        </div>
        <button type="button" class="bento-bell-btn" onclick="showPage('badges')" aria-label="Medallar">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          ${badgeCount > 0 ? `<span class="bento-bell-badge">${badgeCount}</span>` : ''}
        </button>
      </div>

      <div class="bento-sec-head">
        <span class="bento-sec-title">${ui.overview}</span>
      </div>

      <div class="bento-overview-grid">
        <div class="bento-card-tall" onclick="showPage('courses')">
          <div class="bento-card-label">${ui.coursesBox}</div>
          <div class="bento-tall-rows">
            <div class="bento-tall-row">
              <span class="bento-tall-name"><span class="bento-dot red"></span> Deutsch</span>
              <span class="bento-tall-val">${dePct}%</span>
            </div>
            <div class="bento-tall-row">
              <span class="bento-tall-name"><span class="bento-dot cyan"></span> English</span>
              <span class="bento-tall-val">${enPct}%</span>
            </div>
          </div>
          <div class="bento-tall-foot">
            <span class="bento-check-badge">✓</span>
            <span>${doneAll}/${totalAll} ${ui.darsUnit}</span>
          </div>
        </div>

        <div class="bento-card-small" onclick="showPage('analytics')">
          <div class="bento-small-top">
            <span class="bento-card-label">${ui.pointsBox}</span>
            <span class="bento-arrow-pill">↗</span>
          </div>
          <div class="bento-small-num">${xp.toLocaleString()}</div>
        </div>

        <div class="bento-card-small" onclick="showPage('leaderboard')">
          <div class="bento-small-top">
            <span class="bento-card-label">${ui.rankBox}</span>
            <span class="bento-arrow-pill">↗</span>
          </div>
          <div class="bento-small-num" id="dashRankVal">${rankDisplay}</div>
        </div>
      </div>

      <div class="bento-sec-head">
        <span class="bento-sec-title">${ui.sections}</span>
        <button type="button" class="bento-sec-link" onclick="showPage('courses')">${ui.allBtn}</button>
      </div>

      <div class="bento-services-grid" id="bentoServicesGrid">
        ${sections.map((s) => `
          <button type="button" class="bento-svc-tile" data-svc="${s.id}" style="background:${s.bg}" onclick="showPage('${s.id}')">
            <span class="bento-svc-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${s.svg}</svg>
            </span>
            <span class="bento-svc-name" data-i18n="${s.key}">${esc(t(s.key))}</span>
          </button>
        `).join('')}
      </div>

      <div class="bento-sec-head">
        <span class="bento-sec-title">${ui.metrics}</span>
      </div>

      <div class="bento-rings-grid" id="bentoRingsGrid">
        ${makeRing(grammarPct, '#7da2ff', ui.grammar)}
        ${makeRing(listeningPct, '#f59e0b', ui.listening)}
        ${makeRing(speakingPct, '#f472b6', ui.speaking)}
        ${makeRing(testPct, '#34d399', ui.tests)}
      </div>
    </div>
  `;
}

let currentChartMode = 'daily';

function switchChartMode() {
  renderDash();
}

async function loadDashboardQuests() {
  const root = document.getElementById('dashboardQuestSummary');
  if (!root) return;
  try {
    const response = await fetch(`${API}/quests`, { headers: { Authorization: `Bearer ${token || getAuthToken()}` } });
    const quests = await response.json();
    if (!response.ok) throw new Error(quests.message || 'Missiyalar yuklanmadi');
    const questIcons = { q1: '📚', q2: '📐', q3: '🧠', q4: '⚔️' };
    root.innerHTML = quests.slice(0, 3).map(quest => {
      const icon = quest.icon || questIcons[quest._id] || '⚡';
      return `
        <div style="padding:14px 16px;background:rgba(255,255,255,.03);border-radius:16px;border:1px solid ${quest.isCompleted ? 'rgba(0,255,136,.3)' : 'rgba(255,255,255,.07)'};display:flex;align-items:center;gap:14px;transition:all .2s ease">
          <div style="width:38px;height:38px;border-radius:12px;background:${quest.isCompleted ? 'rgba(0,255,136,.15)' : 'rgba(99,102,241,.15)'};display:flex;align-items:center;justify-content:center;font-size:1.2rem;flex-shrink:0">
            ${quest.isCompleted ? '✅' : icon}
          </div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:800;font-size:.88rem;color:${quest.isCompleted ? '#00ff88' : '#fff'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${quest.title}</div>
            <div style="font-size:.74rem;color:#94a3b8;margin-top:2px">${quest.description}</div>
          </div>
          <div style="text-align:right;flex-shrink:0">
            <div style="color:#ffc800;font-weight:900;font-size:.82rem">+${quest.rewardXP} Ball</div>
            <div style="font-size:.7rem;font-weight:700;color:${quest.isCompleted ? '#00ff88' : '#64748b'};margin-top:2px">${quest.isCompleted ? 'Bajarildi' : 'Faol'}</div>
          </div>
        </div>
      `;
    }).join('');
  } catch (error) { root.innerHTML = `<div style="color:#94a3b8;font-size:.82rem">Missiyalar yuklanmadi.</div>`; }
}

function renderAll() {
  const g = document.getElementById('allCourses');
  if (!g) return;
  g.innerHTML = COURSES.map(c => courseCard(c)).join('');
}

// renderAll moved to top

function drawFallbackDailyDiagram(canvas, labels, shortLabels, dailyEarned, todayIdx) {
  if (!canvas) return;
  const box = canvas.parentElement;
  const w = Math.max(280, (box && box.clientWidth ? box.clientWidth - 16 : 0) || canvas.clientWidth || 320);
  const h = Math.max(220, (box && box.clientHeight ? box.clientHeight - 16 : 0) || canvas.clientHeight || 280);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const isLight = typeof document !== 'undefined' && document.body && document.body.classList.contains('light-mode');
  const padL = 44, padR = 14, padT = 36, padB = 30;
  const plotW = Math.max(120, w - padL - padR);
  const plotH = Math.max(100, h - padT - padB);
  const maxVal = Math.max(70, ...dailyEarned, 50);
  const stepY = maxVal <= 70 ? 10 : Math.ceil(maxVal / 7 / 10) * 10;
  const yMax = Math.ceil(maxVal / stepY) * stepY;

  ctx.font = '600 10px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  for (let v = 0; v <= yMax; v += stepY) {
    const y = padT + plotH - (v / yMax) * plotH;
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = isLight ? '#475569' : '#64748b';
    ctx.textAlign = 'right';
    ctx.fillText(v + ' Ball', padL - 6, y);
  }

  const slotW = plotW / 7;
  const barW = Math.min(44, Math.max(18, slotW * 0.56));
  for (let i = 0; i < 7; i++) {
    const cx = padL + slotW * (i + 0.5);
    const val = dailyEarned[i] || 0;
    const isToday = i === todayIdx;
    const barVal = val > 0 ? val : 50;
    const bh = Math.max(10, (barVal / yMax) * plotH);
    const bx = cx - barW / 2;
    const by = padT + plotH - bh;

    ctx.save();
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(bx, by, barW, bh, 11);
    else ctx.rect(bx, by, barW, bh);

    if (val > 0) {
      const grad = ctx.createLinearGradient(0, by, 0, padT + plotH);
      grad.addColorStop(0, '#00f59b');
      grad.addColorStop(0.5, '#00d2ff');
      grad.addColorStop(1, 'rgba(99, 102, 241, 0.65)');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#00f59b';
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = isToday ? 'rgba(0, 210, 255, 0.16)' : (isLight ? 'rgba(15, 23, 42, 0.04)' : 'rgba(255, 255, 255, 0.025)');
      ctx.strokeStyle = isToday ? '#00d2ff' : 'rgba(0, 210, 255, 0.25)';
      ctx.lineWidth = isToday ? 1.8 : 1.1;
      if (!isToday && ctx.setLineDash) ctx.setLineDash([4, 4]);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = isToday ? '#00d2ff' : (isLight ? '#334155' : '#94a3b8');
    ctx.font = (isToday ? '800 ' : '600 ') + (w < 440 ? '10px' : '11px') + ' system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(w < 500 ? shortLabels[i] : labels[i], cx, padT + plotH + 16);

    if (isToday && val === 0) {
      const pillTxt = w < 390 ? '⚡ 50 Ball' : "⚡ Bugun start: 50 Ball to'plang";
      ctx.font = 'bold 10.5px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(pillTxt).width;
      const pw = tw + 20, ph = 24;
      const py = Math.max(6, padT + plotH - 36);
      const px = Math.max(6, Math.min(w - pw - 6, cx - pw / 2));
      ctx.fillStyle = 'rgba(6, 18, 38, 0.96)';
      ctx.strokeStyle = '#00d2ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(px, py, pw, ph, 12);
      else ctx.rect(px, py, pw, ph);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(pillTxt, px + pw / 2, py + ph / 2);
    }
  }
}

let xpChartInstance = null;
let xpChartResizeBound = false;
async function initDashboardCharts(retryCount = 0) {
  const canvas = document.getElementById('dashDailyChart');
  if (!canvas) return;
  if (!xpChartResizeBound && typeof window !== 'undefined' && window.addEventListener) {
    xpChartResizeBound = true;
    let rTimer = null;
    window.addEventListener('resize', () => {
      const d = document.getElementById('dashboard');
      if (!d || !d.classList.contains('active') || !document.getElementById('dashDailyChart')) return;
      clearTimeout(rTimer);
      rTimer = setTimeout(() => initDashboardCharts(0), 180);
    });
  }

  if ((canvas.clientWidth || 0) === 0 && retryCount < 4) {
    setTimeout(() => initDashboardCharts(retryCount + 1), 130);
    return;
  }

  if (typeof Chart !== 'undefined' && Chart.getChart) {
    const existing = Chart.getChart(canvas);
    if (existing) {
      try { existing.destroy(); } catch (e) {}
    }
  }
  if (xpChartInstance) {
    try { xpChartInstance.destroy(); } catch (e) {}
    xpChartInstance = null;
  }
  const ctx = canvas.getContext('2d');

  // 1. Foydalanuvchining real to'plangan XP si
  let history = currentUser?.xpHistory || [];

  if (token) {
    try {
      const res = await fetch(`${API}/users/progress`, {
        headers: { Authorization: `Bearer ${token || getAuthToken()}` }
      });
      if (res.ok) {
        const prog = await res.json();
        if (prog && Array.isArray(prog.history) && prog.history.length > 0) {
          history = prog.history;
        }
      }
    } catch (e) {
      console.warn('Progress tarixi olinmadi:', e);
    }
  }

  history = (history || []).filter(item => item && item.source !== 'seed' && item.label !== "Boshlang'ich XP" && item.label !== "Admin XP" && Number(item.amount) > 0);
  if (currentUser) {
    currentUser.xpHistory = history;
    const realTotal = history.reduce((s, h) => s + (Number(h.amount) || 0), 0);
    currentUser.xp = realTotal;
    try { localStorage.setItem('edubot_user', JSON.stringify(currentUser)); } catch (e) {}
    updateUI();
  }

  // 2. Real hafta kunlari (Dushanbadan Yakshanbagacha)
  const now = new Date();
  const todayIdx = (now.getDay() + 6) % 7;
  const monday = new Date(now);
  monday.setDate(now.getDate() - todayIdx);
  monday.setHours(0, 0, 0, 0);

  const dayMap = {
    uz: [
      { short: 'Dush', full: 'Dushanba' }, { short: 'Sesh', full: 'Seshanba' },
      { short: 'Chor', full: 'Chorshanba' }, { short: 'Pay', full: 'Payshanba' },
      { short: 'Jum', full: 'Juma' }, { short: 'Shan', full: 'Shanba' }, { short: 'Yak', full: 'Yakshanba' }
    ],
    en: [
      { short: 'Mon', full: 'Monday' }, { short: 'Tue', full: 'Tuesday' },
      { short: 'Wed', full: 'Wednesday' }, { short: 'Thu', full: 'Thursday' },
      { short: 'Fri', full: 'Friday' }, { short: 'Sat', full: 'Saturday' }, { short: 'Sun', full: 'Sunday' }
    ],
    de: [
      { short: 'Mo', full: 'Montag' }, { short: 'Di', full: 'Dienstag' },
      { short: 'Mi', full: 'Mittwoch' }, { short: 'Do', full: 'Donnerstag' },
      { short: 'Fr', full: 'Freitag' }, { short: 'Sa', full: 'Samstag' }, { short: 'So', full: 'Sonntag' }
    ]
  };
  const weekDayNames = dayMap[currentLang] || dayMap.uz;

  const labels = [];
  const shortLabels = [];
  const dateKeys = [];
  const dayDisplayDates = [];
  const dailyEarned = [0, 0, 0, 0, 0, 0, 0];

  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const dNum = d.getDate();
    const mNum = d.getMonth() + 1;
    const formatted = `${dNum < 10 ? '0' + dNum : dNum}.${mNum < 10 ? '0' + mNum : mNum}`;
    const dateKey = `${d.getFullYear()}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;

    dateKeys.push(dateKey);
    dayDisplayDates.push(formatted);
    shortLabels.push(weekDayNames[i].short);
    labels.push(`${weekDayNames[i].short} (${formatted})`);
  }

  history.forEach(item => {
    if (!item.createdAt || !item.amount) return;
    const itemDate = new Date(item.createdAt);
    const itemKey = `${itemDate.getFullYear()}-${String(itemDate.getMonth() + 1).padStart(2, '0')}-${String(itemDate.getDate()).padStart(2, '0')}`;
    const idx = dateKeys.indexOf(itemKey);
    if (idx !== -1) {
      dailyEarned[idx] += Number(item.amount) || 0;
    }
  });

  if (typeof Chart === 'undefined') {
    drawFallbackDailyDiagram(canvas, labels, shortLabels, dailyEarned, todayIdx);
    return;
  }

  const chartData = [...dailyEarned];
  const chartHeight = canvas.clientHeight || 320;
  const isNarrow = (canvas.clientWidth || window.innerWidth || 800) < 520;
  const isLight = typeof document !== 'undefined' && document.body && document.body.classList.contains('light-mode');
  const suggestedYMax = Math.max(70, ...dailyEarned) + 10;
  const chartLabels = isNarrow ? shortLabels : labels;

  const barGrad = ctx.createLinearGradient(0, 0, 0, chartHeight);
  barGrad.addColorStop(0, '#00f59b');
  barGrad.addColorStop(0.4, '#00d2ff');
  barGrad.addColorStop(1, 'rgba(99, 102, 241, 0.55)');

  const todayBarGrad = ctx.createLinearGradient(0, 0, 0, chartHeight);
  todayBarGrad.addColorStop(0, 'rgba(0, 210, 255, 0.28)');
  todayBarGrad.addColorStop(1, 'rgba(0, 210, 255, 0.05)');

  const activeBarData = chartData.map((val) => val);
  const targetDockData = chartData.map((val) => (val > 0 ? 0 : 50));

  const datasets = [
    {
      label: 'To\'plangan Ball',
      data: activeBarData,
      backgroundColor: activeBarData.map(val => val > 0 ? barGrad : 'transparent'),
      borderColor: activeBarData.map(val => val > 0 ? '#00f59b' : 'transparent'),
      borderWidth: 1.5,
      borderRadius: isNarrow ? 9 : 14,
      borderSkipped: false,
      maxBarThickness: isNarrow ? 30 : 48,
      order: 1
    },
    {
      label: 'Kunlik Marra Sloti (50 Ball)',
      data: targetDockData,
      backgroundColor: targetDockData.map((val, idx) => (idx === todayIdx ? todayBarGrad : (isLight ? 'rgba(15, 23, 42, 0.035)' : 'rgba(255, 255, 255, 0.025)'))),
      borderColor: targetDockData.map((val, idx) => (idx === todayIdx ? '#00d2ff' : 'rgba(0, 210, 255, 0.24)')),
      borderWidth: targetDockData.map((val, idx) => (idx === todayIdx ? 2 : 1.2)),
      borderDash: targetDockData.map((val, idx) => (idx === todayIdx ? [] : [4, 4])),
      borderRadius: isNarrow ? 9 : 14,
      borderSkipped: false,
      maxBarThickness: isNarrow ? 30 : 48,
      order: 2
    }
  ];

  const floatingBadgePlugin = {
    id: 'floatingBadgePlugin',
    afterDatasetsDraw(chart) {
      const pctx = chart.ctx;
      const meta = chart.getDatasetMeta(0);
      if (!meta || !meta.data) return;
      const cw = chart.width || 320;

      meta.data.forEach((element, index) => {
        const val = chartData[index];
        if (val > 0) {
          const pos = element.tooltipPosition();
          pctx.save();
          const badgeText = cw < 420 ? `+${val} Ball` : `+${val} Ball • Rekord ⚡`;
          pctx.font = cw < 420
            ? 'bold 10px system-ui, -apple-system, BlinkMacSystemFont, sans-serif'
            : 'bold 11px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
          const textWidth = pctx.measureText(badgeText).width;
          const bWidth = textWidth + (cw < 420 ? 18 : 26);
          const bHeight = cw < 420 ? 22 : 26;
          const bX = Math.max(6, Math.min(cw - bWidth - 6, Math.round(pos.x - bWidth / 2)));
          const bY = Math.max(6, Math.round(pos.y - 34));
          const tipX = Math.max(bX + 8, Math.min(bX + bWidth - 8, pos.x));

          pctx.shadowColor = 'rgba(0, 245, 155, 0.85)';
          pctx.shadowBlur = 14;
          pctx.fillStyle = 'rgba(9, 14, 28, 0.96)';
          pctx.strokeStyle = '#00f59b';
          pctx.lineWidth = 1.6;
          pctx.beginPath();
          if (typeof pctx.roundRect === 'function') pctx.roundRect(bX, bY, bWidth, bHeight, 12);
          else pctx.rect(bX, bY, bWidth, bHeight);
          pctx.fill();
          pctx.stroke();

          pctx.beginPath();
          pctx.moveTo(tipX - 4, bY + bHeight);
          pctx.lineTo(tipX, bY + bHeight + 4);
          pctx.lineTo(tipX + 4, bY + bHeight);
          pctx.fillStyle = '#00f59b';
          pctx.fill();

          pctx.shadowBlur = 0;
          pctx.fillStyle = '#ffffff';
          pctx.textAlign = 'center';
          pctx.textBaseline = 'middle';
          pctx.fillText(badgeText, bX + bWidth / 2, bY + bHeight / 2);
          pctx.restore();
        } else if (index === todayIdx && meta.data[todayIdx]) {
          const pos = meta.data[todayIdx].tooltipPosition();
          pctx.save();
          pctx.shadowColor = '#00d2ff';
          pctx.shadowBlur = 12;
          pctx.strokeStyle = '#00d2ff';
          pctx.lineWidth = 2;
          pctx.beginPath();
          pctx.arc(pos.x, pos.y, cw < 420 ? 6 : 8, 0, Math.PI * 2);
          pctx.stroke();

          const todayText = cw < 410
            ? (currentLang === 'en' ? '⚡ Start: 50 Points' : currentLang === 'de' ? '⚡ Start: 50 Punkte' : '⚡ Bugun: 50 Ball')
            : (currentLang === 'en' ? '⚡ Start today: earn 50 points' : currentLang === 'de' ? '⚡ Heute Start: 50 Punkte sammeln' : '⚡ Bugun start: 50 Ball to\'plang');
          pctx.font = cw < 420
            ? 'bold 10px system-ui, -apple-system, BlinkMacSystemFont, sans-serif'
            : 'bold 11px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
          const tWidth = pctx.measureText(todayText).width;
          const tbWidth = tWidth + (cw < 420 ? 18 : 24);
          const tbHeight = cw < 420 ? 22 : 25;
          const tbX = Math.max(6, Math.min(cw - tbWidth - 6, Math.round(pos.x - tbWidth / 2)));
          const tbY = Math.max(8, Math.round(pos.y - 36));
          const tipX = Math.max(tbX + 8, Math.min(tbX + tbWidth - 8, pos.x));

          pctx.fillStyle = 'rgba(6, 18, 38, 0.96)';
          pctx.strokeStyle = '#00d2ff';
          pctx.lineWidth = 1.5;
          pctx.beginPath();
          if (typeof pctx.roundRect === 'function') pctx.roundRect(tbX, tbY, tbWidth, tbHeight, 12);
          else pctx.rect(tbX, tbY, tbWidth, tbHeight);
          pctx.fill();
          pctx.stroke();

          pctx.beginPath();
          pctx.moveTo(tipX - 4, tbY + tbHeight);
          pctx.lineTo(tipX, tbY + tbHeight + 4);
          pctx.lineTo(tipX + 4, tbY + tbHeight);
          pctx.fillStyle = '#00d2ff';
          pctx.fill();

          pctx.shadowBlur = 0;
          pctx.fillStyle = '#00d2ff';
          pctx.beginPath();
          pctx.arc(tbX + 9, tbY + tbHeight / 2, 2.8, 0, Math.PI * 2);
          pctx.fill();

          pctx.fillStyle = '#ffffff';
          pctx.textAlign = 'left';
          pctx.textBaseline = 'middle';
          pctx.fillText(todayText, tbX + 16, tbY + tbHeight / 2);
          pctx.restore();
        }
      });
    }
  };

  try {
    xpChartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: chartLabels,
        datasets: datasets
      },
      plugins: [floatingBadgePlugin],
      options: {
        indexAxis: 'x',
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 600, easing: 'easeOutQuart' },
        layout: {
          padding: { top: 24, right: isNarrow ? 6 : 12, left: 2, bottom: 2 }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(9, 14, 28, 0.96)',
            titleColor: '#ffffff',
            titleFont: { size: 13, weight: 'bold' },
            bodyColor: '#00f59b',
            bodyFont: { size: 13, weight: 'bold' },
            borderColor: 'rgba(0, 245, 155, 0.45)',
            borderWidth: 1.5,
            padding: 12,
            boxPadding: 6,
            cornerRadius: 12,
            displayColors: false,
            callbacks: {
              title: (items) => {
                const idx = items[0].dataIndex;
                const d = weekDayNames[idx];
                const date = dayDisplayDates[idx];
                return `${d.full} (${date})${idx === todayIdx ? ' • BUGUN' : ''}`;
              },
              label: (item) => {
                if (item.datasetIndex === 1) {
                  return ' 🎯 Kunlik marra sloti: 50 Ball';
                }
                const val = item.raw || 0;
                return ` ⚡ To'plangan natija: +${val} Ball`;
              }
            }
          }
        },
        scales: {
          x: {
            stacked: true,
            grid: {
              color: isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.04)',
              borderDash: [5, 5],
              drawBorder: false
            },
            ticks: {
              autoSkip: false,
              maxRotation: 0,
              minRotation: 0,
              color: (context) => (context.index === todayIdx ? '#00d2ff' : (isLight ? '#334155' : '#94a3b8')),
              font: (context) => ({
                size: isNarrow ? 10 : 11,
                weight: context.index === todayIdx ? '800' : '600'
              }),
              callback: (val) => chartLabels[val] || ''
            }
          },
          y: {
            stacked: true,
            beginAtZero: true,
            suggestedMin: 0,
            suggestedMax: suggestedYMax,
            grid: {
              color: isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.04)',
              borderDash: [5, 5],
              drawBorder: false
            },
            ticks: {
              color: isLight ? '#475569' : '#64748b',
              font: { size: isNarrow ? 9.5 : 10.5, weight: '600' },
              callback: (val) => val + ' Ball'
            }
          }
        }
      }
    });
  } catch (err) {
    console.error('XpChart yaratishda xato:', err);
    drawFallbackDailyDiagram(canvas, labels, shortLabels, dailyEarned, todayIdx);
  }
}

async function recordServerXP(amount, source, label) {
  if (!amount) return;
  amount = Math.max(0, parseInt(amount, 10) || 0);
  if (amount <= 0) return;

  // 1. Darhol mahalliy ob'ektda XP ni oshirish (Hech qanday kechikishsiz real vaqtda!)
  const oldXP = totalXP();
  if (currentUser) {
    if (!currentUser.xpHistory) currentUser.xpHistory = [];
    currentUser.xpHistory.push({ amount, source: source || 'other', label: label || '', createdAt: new Date() });
    currentUser = sanitizeUser(currentUser);
    try { localStorage.setItem('edubot_user', JSON.stringify(currentUser)); } catch (e) {}
  } else {
    const p = getP();
    const cp = p[1] || { done: [], level: 0, xp: 0, passed: false, testPassed: false };
    cp.xp = (cp.xp || 0) + amount;
    p[1] = cp;
    saveP(p);
  }

  // 2. Darhol Bosh sahifa, daraja, ball va diagrammani yangilash
  const newXP = totalXP();
  const ol = calcLevel(oldXP), nl = calcLevel(newXP);
  if (nl > ol) showLvlUp(nl, amount);

  updateUI();
  if (document.getElementById('dashDailyChart')) {
    initDashboardCharts();
  }

  // 3. Serverga (MongoDB yoki Fallback Store) yuborish
  if (token) {
    try {
      const response = await fetch(`${API}/users/xp`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ xp: amount, source, label })
      });
      if (response.ok) {
        const data = await response.json();
        if (data && data.user) {
          currentUser = sanitizeUser({ ...currentUser, ...data.user });
          try { localStorage.setItem('edubot_user', JSON.stringify(currentUser)); } catch (e) {}
          updateUI();
          if (document.getElementById('dashDailyChart')) {
            initDashboardCharts();
          }
        }
      }
    } catch (error) {
      console.warn('XP serverga yozilmadi:', error.message);
    }
  }
}

function openCourse(cid) {
  playCourseSound();
  showCourseNotif(cid);
  showPage('courses', document.querySelectorAll('.nav-item')[1]);

  const clickedC = COURSES.find(x => x.id === cid);

  // === DEUTSCH AI LEHRER — Nemis tili (A1 - B2, S. Saidov, telc Voice AI) ===
  if ((cid === 7 || (clickedC && (clickedC.langKey === 'de' || clickedC.title.includes('Deutsch')))) && typeof DEUTSCH_LEVELS !== 'undefined') {
    document.getElementById('coursesList').style.display = 'none';
    document.getElementById('quizWrap').style.display = 'none';
    const det = document.getElementById('courseDetail');
    det.style.display = 'block';
    if (typeof renderDeutschHub === 'function') {
      renderDeutschHub(det);
    }
    return;
  }

  // === ENGLISH AI TEACHER — Ingliz tili (A1 - B2, IELTS Speaking Voice AI) ===
  if ((cid === 8 || (clickedC && (clickedC.langKey === 'en' || clickedC.title.includes('English')))) && typeof ENGLISH_LEVELS !== 'undefined') {
    document.getElementById('coursesList').style.display = 'none';
    document.getElementById('quizWrap').style.display = 'none';
    const det = document.getElementById('courseDetail');
    det.style.display = 'block';
    if (typeof renderEnglishHub === 'function') {
      renderEnglishHub(det);
    }
    return;
  }

  const c = clickedC, cp = getCP(cid);
  document.getElementById('coursesList').style.display = 'none';
  document.getElementById('quizWrap').style.display = 'none';
  const det = document.getElementById('courseDetail');
  det.style.display = 'block';
  const lessons = c.lessons.map((l, i) => {
    const done = cp.done.includes(l.id);
    const locked = false; // Barcha darslar to'liq ochiq
    const icon = done ? '✅' : '▶️';
    const cls = done ? 'completed' : '';
    const click = `onclick="startLesson(${cid},${l.id},${l.isTest || false})"`;
    const videoBtn = l.video ? `<a href="https://www.youtube.com/watch?v=${l.video}" target="_blank" class="video-search-btn" style="font-size:.75rem;padding:6px 12px;margin-top:6px;display:inline-flex">▶ Video</a>` : '';
    return `<div class="lesson-item ${cls}" ${click}>
      <div class="lesson-num">${i + 1}</div>
      <div class="lesson-info"><div class="lesson-title">${l.title}</div><div class="lesson-meta">${l.desc} • +${l.xp} Ball</div>${videoBtn}</div>
      <div class="lesson-status">${icon}</div>
    </div>`;
  }).join('');
  det.innerHTML = `
    <button class="back-btn" onclick="backToCourses()">← Orqaga</button>
    <div style="display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap;margin-bottom:30px">
      <img src="${c.img}" style="width:200px;height:130px;border-radius:15px;object-fit:cover">
      <div>
        <div style="color:#00ff88;font-size:.85rem;font-weight:700;margin-bottom:8px">${c.cat}</div>
        <h1 style="font-size:2rem;margin-bottom:8px">${c.title}</h1>
        <p style="color:#888">👨‍🏫 ${c.teacher} • 🏆 ${c.xpReward} Ball • <span style="color:#ff00ff">Level ${cp.level}</span></p>
        ${cp.passed ? '<div style="margin-top:12px;color:#00ff88;font-size:1.1rem;font-weight:700">✅ Kurs muvaffaqiyatli tugatildi!</div>' : ''}
      </div>
    </div>
    <div class="lesson-list">${lessons}</div>`;
}

function backToCourses() {
  if (typeof stopDeutschSpeech === 'function') { try { stopDeutschSpeech(); } catch (e) {} }
  if (typeof stopEnglishSpeech === 'function') { try { stopEnglishSpeech(); } catch (e) {} }
  if (typeof stopTelcAudio === 'function') { try { stopTelcAudio(); } catch (e) {} }
  if (typeof stopTelcMic === 'function') { try { stopTelcMic(true, true); } catch (e) {} }
  const cl = document.getElementById('coursesList');
  const cd = document.getElementById('courseDetail');
  const qw = document.getElementById('quizWrap');
  if (cl) cl.style.display = 'block';
  if (cd) {
    cd.style.display = 'none';
    cd.classList.remove('voice-studio-flat');
  }
  if (qw) qw.style.display = 'none';
  renderAll();
  renderDash();
  updateUI();
}

function startLesson(cid, lid, isTest) {
  if (isTest) { startQuiz(cid); return; }
  const c = COURSES.find(x => x.id === cid), l = c.lessons.find(x => x.id === lid);
  if (l.lessonQuiz && l.lessonQuiz.length > 0) {
    startLessonQuiz(cid, lid);
  } else {
    const cp = getCP(cid), p = getP();
    if (!cp.done.includes(lid)) {
      const oldXP = totalXP();
      cp.done.push(lid); cp.xp = (cp.xp || 0) + l.xp;
      p[cid] = cp; saveP(p);
      recordServerXP(l.xp, 'course', `${c.title}: ${l.title}`);
      const newXP = totalXP(), ol = calcLevel(oldXP), nl = calcLevel(newXP);
      if (nl > ol) showLvlUp(nl, l.xp);
    }
    openCourse(cid);
  }
}

// ===== DARS QUIZ — takrorlanmas savollar tizimi =====
let LQ = { cid: null, lid: null, allQs: [], round: 0, roundQs: [], cur: 0, roundScore: 0, totalScore: 0 };

function startLessonQuiz(cid, lid) {
  const c = COURSES.find(x => x.id === cid), l = c.lessons.find(x => x.id === lid);
  const base = shuffleMathArray(l.lessonQuiz || []);
  // Takrorlanmas savollarni olish
  LQ = { cid, lid, allQs: base, round: 0, roundQs: [], cur: 0, roundScore: 0, totalScore: 0 };
  document.getElementById('courseDetail').style.display = 'none';
  document.getElementById('quizWrap').style.display = 'block';
  showRoundIntro();
}

function showRoundIntro() {
  const r = LQ.round;
  const cols = ['#00ff88', '#ff00ff', '#00ccff', '#ffc800', '#ff6688'];
  const emojis = ['🚀', '⚡', '🔥', '💎', '🏆'];
  const col = cols[r]; const emo = emojis[r];
  const c = COURSES.find(x => x.id === LQ.cid), l = c.lessons.find(x => x.id === LQ.lid);
  LQ.roundQs = LQ.allQs.slice(r * 5, r * 5 + 5);
  LQ.cur = 0; LQ.roundScore = 0;

  const dots = Array.from({ length: 5 }, (_, i) => `
    <div style="width:38px;height:38px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-weight:900;font-size:.9rem;margin:4px;
    background:${i < r ? '#00ff88' : i === r ? col : 'rgba(255,255,255,.08)'};
    color:${i <= r ? '#000' : '#555'};
    border:2px solid ${i === r ? col : 'transparent'};
    box-shadow:${i === r ? '0 0 12px ' + col : 'none'}">${i < r ? '✓' : i + 1}</div>`).join('');

  document.getElementById('quizWrap').innerHTML = `
    <button class="back-btn" onclick="backFromLQ()">← Bekor qilish</button>
    <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
      <div style="font-size:3.5rem;margin-bottom:12px">${emo}</div>
      <div style="color:${col};font-size:.8rem;font-weight:700;margin-bottom:6px;letter-spacing:2px">📚 ${l.title}</div>
      <h2 style="color:${col};font-size:2.2rem;margin-bottom:6px;font-weight:900">${r + 1}-RAUND</h2>
      <div style="color:#777;font-size:.85rem;margin-bottom:20px">5 ta savoldan kamida 3 tasini to'g'ri javoblang</div>
      <div style="margin-bottom:25px">${dots}</div>
      <div style="background:rgba(255,255,255,.04);border-radius:12px;padding:12px;margin-bottom:25px;color:#888;font-size:.85rem">
        Jami progress: <span style="color:${col};font-weight:700">${LQ.totalScore}/${r * 5} ball</span>
      </div>
      <button class="daxshat-btn" style="max-width:200px" onclick="renderRoundQ()">▶ BOSHLASH</button>
    </div></div>`;
}

function renderRoundQ() {
  const q = LQ.roundQs[LQ.cur];
  const pct = (LQ.cur / 5) * 100;
  const cols = ['#00ff88', '#ff00ff', '#00ccff', '#ffc800', '#ff6688'];
  const col = cols[LQ.round];
  const c = COURSES.find(x => x.id === LQ.cid), l = c.lessons.find(x => x.id === LQ.lid);
  const labels = ['A', 'B', 'C', 'D'];
  document.getElementById('quizWrap').innerHTML = `
    <button class="back-btn" onclick="backFromLQ()">← Bekor qilish</button>
    <div class="quiz-wrap"><div class="quiz-box">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <span style="color:${col};font-size:.8rem;font-weight:700">${LQ.round + 1}-raund • ${l.title}</span>
        <span style="color:#888;font-size:.8rem">⭐ ${LQ.roundScore}/5</span>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:8px;color:#666;font-size:.8rem">
        <span>Savol ${LQ.cur + 1}/5</span>
        <span>Jami: ${LQ.totalScore} ball</span>
      </div>
      <div class="quiz-prog-bar"><div class="quiz-prog-fill" style="width:${pct}%;background:${col}"></div></div>
      <div class="quiz-q" style="margin:20px 0">${q.q}</div>
      <div class="quiz-opts">
        ${q.opts.map((o, i) => `
          <button class="quiz-opt" onclick="checkRoundMCQ(${i})" style="text-align:left;display:flex;align-items:center;gap:10px">
            <span style="min-width:26px;height:26px;border-radius:50%;background:rgba(255,255,255,.1);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:.85rem">${labels[i]}</span>
            <span>${o}</span>
          </button>`).join('')}
      </div>
    </div></div>`;
}

function checkRoundMCQ(sel) {
  const q = LQ.roundQs[LQ.cur];
  document.querySelectorAll('.quiz-opt').forEach(b => b.disabled = true);
  document.querySelectorAll('.quiz-opt')[q.ans].classList.add('correct');
  if (sel !== q.ans) {
    document.querySelectorAll('.quiz-opt')[sel].classList.add('wrong');
    // Xatoni backendga saqlash
    const c = COURSES.find(x => x.id === LQ.cid);
    const l = c ? c.lessons.find(x => x.id === LQ.lid) : null;
    if (token && c && l) {
      fetch(`${API}/mistakes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          courseId: LQ.cid, courseName: c.title,
          lessonId: LQ.lid, lessonName: l.title,
          question: q.q, options: q.opts,
          correctAns: q.ans, userAns: sel,
          explanation: q.explanation || ''
        })
      }).catch(() => { });
    }
  } else { LQ.roundScore++; LQ.totalScore++; }
  setTimeout(() => { LQ.cur++; if (LQ.cur < 5) renderRoundQ(); else showRoundResult(); }, 900);
}

function showRoundResult() {
  const sc = LQ.roundScore, pass = sc >= 3;
  const isLast = (LQ.round >= 4);
  const cols = ['#00ff88', '#ff00ff', '#00ccff', '#ffc800', '#ff6688'];
  const col = cols[LQ.round];

  if (!pass) {
    document.getElementById('quizWrap').innerHTML = `
      <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
        <div style="font-size:3rem">😔</div>
        <h2 style="color:#ff4444;font-size:1.8rem;margin:15px 0">${LQ.round + 1}-RAUND OTMADI</h2>
        <div class="score-num" style="color:#ff4444">${sc}/5</div>
        <div class="xp-box" style="margin:15px 0">Kamida 3 ta to'g'ri javob kerak edi!<br>Qaytadan urining 💪</div>
        <button class="daxshat-btn" style="max-width:200px" onclick="retryRound()">🔄 Qaytadan</button>
      </div></div>`;
    return;
  }

  if (isLast) { showFinalResult(); return; }

  document.getElementById('quizWrap').innerHTML = `
    <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
      <div style="font-size:3rem">🎉</div>
      <h2 style="color:${col};font-size:1.8rem;margin:15px 0">${LQ.round + 1}-RAUND OTDI!</h2>
      <div class="score-num" style="color:${col}">${sc}/5</div>
      <div class="xp-box" style="margin:15px 0">Jami: <strong>${LQ.totalScore}/${(LQ.round + 1) * 5}</strong> ball ✅</div>
      <div style="margin:15px 0">
        ${Array.from({ length: 5 }, (_, i) => `<span style="display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;margin:3px;font-weight:700;font-size:.8rem;background:${i <= LQ.round ? '#00ff88' : 'rgba(255,255,255,.08)'};color:${i <= LQ.round ? '#000' : '#555'}">${i <= LQ.round ? '✓' : i + 1}</span>`).join('')}
      </div>
      <button class="daxshat-btn" style="max-width:220px" onclick="nextRound()">${LQ.round + 2}-RAUND ▶</button>
    </div></div>`;
}

function retryRound() {
  const base = [...COURSES.find(x => x.id === LQ.cid).lessons.find(x => x.id === LQ.lid).lessonQuiz].sort(() => Math.random() - 0.5);
  LQ.roundQs = base.slice(0, 5);
  LQ.cur = 0; LQ.roundScore = 0;
  renderRoundQ();
}

function nextRound() { LQ.round++; showRoundIntro(); }

function showFinalResult() {
  const c = COURSES.find(x => x.id === LQ.cid), l = c.lessons.find(x => x.id === LQ.lid);
  let xp = 0;
  const cp = getCP(LQ.cid), p = getP();
  if (!cp.done.includes(LQ.lid)) {
    const oldXP = totalXP();
    xp = l.xp; cp.done.push(LQ.lid); cp.xp = (cp.xp || 0) + xp;
    p[LQ.cid] = cp; saveP(p);
    recordServerXP(xp, 'course', `${c.title}: ${l.title}`);
    const newXP = totalXP(), ol = calcLevel(oldXP), nl = calcLevel(newXP);
    setTimeout(() => { if (nl > ol) showLvlUp(nl, xp); }, 600);
  }
  updateUI();
  document.getElementById('quizWrap').innerHTML = `
    <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
      <div style="font-size:3.5rem">🏆</div>
      <h2 class="neon-text" style="font-size:2rem;margin:15px 0">DARS YAKUNLANDI!</h2>
      <div class="score-num" style="color:#00ff88">${LQ.totalScore}/25</div>
      <div class="xp-box" style="margin:15px 0">🏆 <strong>+${xp > 0 ? xp : '(oldindan olindi)'} Ball</strong> qo'shildi!</div>
      <div style="margin:15px 0">
        ${Array.from({ length: 5 }, (_, i) => `<span style="display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;margin:3px;font-weight:700;font-size:.8rem;background:#00ff88;color:#000">✓</span>`).join('')}
        <div style="color:#00ff88;font-size:.85rem;margin-top:8px">Barcha 5 raund muvaffaqiyatli! 🎊</div>
      </div>
      <button class="daxshat-btn" style="max-width:220px" onclick="openCourse(${LQ.cid})">📚 Kursga qaytish</button>
    </div></div>`;
}

function backFromLQ() { openCourse(LQ.cid); }

// ===== QUIZ =====
let Q = { cid: null, qs: [], cur: 0, score: 0 };

function startQuiz(cid) { const c = COURSES.find(x => x.id === cid); Q = { cid, qs: c.quiz, cur: 0, score: 0 }; document.getElementById('courseDetail').style.display = 'none'; document.getElementById('quizWrap').style.display = 'block'; renderQ(); }

function renderQ() {
  const q = Q.qs[Q.cur], tot = Q.qs.length, pct = (Q.cur / tot) * 100;
  const wrap = document.getElementById('quizWrap');
  if (q.type === 'input') {
    wrap.innerHTML = `
      <button class="back-btn" onclick="backFromQuiz()">← Bekor qilish</button>
      <div class="quiz-wrap"><div class="quiz-box">
        <div style="display:flex;justify-content:space-between;margin-bottom:10px;color:#888"><span>Savol ${Q.cur + 1}/${tot}</span><span>⭐ ${Q.score}/${tot}</span></div>
        <div class="quiz-prog-bar"><div class="quiz-prog-fill" style="width:${pct}%"></div></div>
        <div class="quiz-q">${q.q}</div>
        <div class="quiz-hint">💡 Maslahat: ${q.hint}</div>
        <div class="quiz-input-wrap">
          <input class="quiz-input" id="qInput" placeholder="Javobingizni kiriting..." onkeydown="if(event.key==='Enter')checkInput()">
          <button class="quiz-submit" onclick="checkInput()">✓ TEKSHIR</button>
        </div>
        <div class="quiz-feedback" id="qFeedback"></div>
        <button class="quiz-next" id="qNext" onclick="nextQ()">Keyingi savol →</button>
      </div></div>`;
    setTimeout(() => document.getElementById('qInput')?.focus(), 100);
  } else {
    wrap.innerHTML = `
      <button class="back-btn" onclick="backFromQuiz()">← Bekor qilish</button>
      <div class="quiz-wrap"><div class="quiz-box">
        <div style="display:flex;justify-content:space-between;margin-bottom:10px;color:#888"><span>Savol ${Q.cur + 1}/${tot}</span><span>⭐ ${Q.score}/${tot}</span></div>
        <div class="quiz-prog-bar"><div class="quiz-prog-fill" style="width:${pct}%"></div></div>
        <div class="quiz-q">${q.q}</div>
        <div class="quiz-opts">
          ${q.opts.map((o, i) => `<button class="quiz-opt" onclick="checkMCQ(${i})">${o}</button>`).join('')}
        </div>
      </div></div>`;
  }
}

function checkInput() {
  const inp = document.getElementById('qInput'), val = inp.value.trim(), q = Q.qs[Q.cur];
  if (!val) return;
  inp.disabled = true;
  document.querySelector('.quiz-submit').disabled = true;
  const correct = q.accept.some(a => String(a).toLowerCase() === val.toLowerCase());
  const fb = document.getElementById('qFeedback');
  if (correct) { Q.score++; fb.className = 'quiz-feedback ok'; fb.textContent = `✅ To'g'ri! Javob: ${q.ans}`; }
  else { fb.className = 'quiz-feedback fail'; fb.textContent = `❌ Noto'g'ri! To'g'ri javob: ${q.ans}`; }
  fb.style.display = 'block';
  document.getElementById('qNext').style.display = 'block';
}

function checkMCQ(sel) {
  const q = Q.qs[Q.cur];
  document.querySelectorAll('.quiz-opt').forEach(b => b.disabled = true);
  document.querySelectorAll('.quiz-opt')[q.ans].classList.add('correct');
  if (sel !== q.ans) document.querySelectorAll('.quiz-opt')[sel].classList.add('wrong');
  else Q.score++;
  setTimeout(nextQ, 900);
}

function nextQ() { Q.cur++; if (Q.cur < Q.qs.length) renderQ(); else showResult(); }

function showResult() {
  const tot = Q.qs.length, sc = Q.score, pass = sc >= Math.ceil(tot * 0.6);
  const c = COURSES.find(x => x.id === Q.cid), cp = getCP(Q.cid), p = getP();
  const testLesson = c.lessons[c.lessons.length - 1];

  if (pass) {
    const oldXP = totalXP();
    cp.testPassed = true; cp.passed = true;
    cp.xp = (cp.xp || 0) + testLesson.xp;
    cp.level = (cp.level || 0) + 1;
    if (!cp.done.includes(testLesson.id)) cp.done.push(testLesson.id);
    p[Q.cid] = cp; saveP(p);
    recordServerXP(testLesson.xp, 'course', `${c.title}: yakuniy test`);
    const newXP = totalXP(), ol = calcLevel(oldXP), nl = calcLevel(newXP);
    setTimeout(() => { if (nl > ol) showLvlUp(nl, testLesson.xp); }, 500);
  } else {
    // Faqat YAKUNIY TEST darsi 0 ga qaytadi, boshqa darslar saqlanadi
    cp.done = cp.done.filter(id => id !== testLesson.id);
    cp.testPassed = false; cp.passed = false;
    p[Q.cid] = cp; saveP(p);
  }
  updateUI();

  document.getElementById('quizWrap').innerHTML = `
    <div class="quiz-wrap"><div class="quiz-box">
      <div class="quiz-result">
        <div class="big-emoji">${pass ? '🎉' : '😔'}</div>
        <h2 class="neon-text" style="font-size:2rem">${pass ? 'MUVAFFAQIYAT!' : 'MUVAFFAQIYATSIZ'}</h2>
        <div class="score-num" style="color:${pass ? '#00ff88' : '#ff4444'}">${sc}/${tot}</div>
        <div class="xp-box">
          ${pass
      ? `🏆 <strong>+${testLesson.xp} Ball</strong> olindi! Level ${cp.level} ga o'tdingiz!`
      : `❌ O'tish uchun kamida ${Math.ceil(tot * 0.6)} ta to'g'ri javob kerak edi.<br><br>⚠️ Faqat yakuniy test 0 ga qaytdi — boshqa darslaringiz saqlanib qoldi!`}
        </div>
        <div style="display:flex;gap:15px;justify-content:center;flex-wrap:wrap;margin-top:20px">
          ${pass
      ? `<button class="daxshat-btn" style="max-width:220px" onclick="backToCourses()">🏠 Kurslarga qaytish</button>`
      : `<button class="daxshat-btn" style="max-width:220px" onclick="startQuiz(${Q.cid})">🔄 Qaytadan urinish</button>
               <button class="daxshat-btn" style="max-width:220px;background:rgba(0,255,136,.2);color:#00ff88" onclick="openCourse(${Q.cid})">📚 Darslarni ko'rish</button>`}
        </div>
      </div>
    </div></div>`;
}

function backFromQuiz() { openCourse(Q.cid); }

// ===== LEVEL UP =====
function showLvlUp(lv, xp) {
  document.getElementById('lvlText').textContent = `Tabriklaymiz! Siz ${lv}-level ga o'tdingiz!`;
  document.getElementById('lvlXP').textContent = `+${xp} Ball qo'shildi 🎊`;
  document.getElementById('lvlOverlay').style.display = 'block';
  document.getElementById('lvlPopup').style.display = 'block';
  if (typeof playLevelUpSound === 'function') playLevelUpSound();
}
function closeLvl() { document.getElementById('lvlOverlay').style.display = 'none'; document.getElementById('lvlPopup').style.display = 'none'; }

function logout() {
  if (typeof closeMobileSidebar === 'function') closeMobileSidebar();
  setAuthToken(null);
  currentUser = null;
  localStorage.removeItem('edubot_user');
  setAuthShellState(false);
}

function showPage(id, btn) {
  if (id === 'admin') { showPage('dashboard'); return; }
  const adminPage = document.getElementById('admin');
  if (adminPage && id !== 'admin') adminPage.style.display = 'none';
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  if (document.getElementById(id)) document.getElementById(id).classList.add('active');
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  if (!btn || !btn.classList) {
    btn = document.querySelector(`.nav-item[onclick*="'${id}'"]`);
  }
  if (btn) btn.classList.add('active');
  let activeMobBtn = null;
  document.querySelectorAll('.mob-nav-item').forEach(n => {
    const isAct = n.getAttribute('data-page') === id;
    n.classList.toggle('active', isAct);
    if (isAct) activeMobBtn = n;
  });
  if (activeMobBtn && activeMobBtn.scrollIntoView) {
    try { activeMobBtn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' }); } catch (e) {}
  }
  if (id === 'dashboard') { renderDash(); updateUI(); }
  if (id === 'courses') backToCourses();
  if (id === 'admin') loadAdmin();
  if (id === 'leaderboard') loadLB();
  if (id === 'analytics') renderAnalyticsPage();
  if (id === 'mistakes') loadMistakes();
  if (id === 'courses') renderAll();
  if (id === 'battle') loadBattlePage();
  else if (typeof stopArenaTimers === 'function') stopArenaTimers();
  if (id === 'badges') loadBadges();
  if (id === 'quests') fetchQuests();
  if (id === 'payment') updateSubscriptionUI();
  if (id === 'profile') populateProfileForm();
  if (id === 'chat') {
    document.body.classList.add('chat-page-active');
    if (window.restoreWhiteboardHome) {
      try { window.restoreWhiteboardHome(); } catch (e) {}
    }
    setTimeout(() => { window.dispatchEvent(new Event('resize')); }, 80);
    setTimeout(() => { window.dispatchEvent(new Event('resize')); }, 300);
  } else {
    document.body.classList.remove('chat-page-active');
    if (window.stopWhiteboardSpeech) {
      try { window.stopWhiteboardSpeech(); } catch (e) {}
    }
  }
  closeMobileSidebar();
}

let userInterests = [];

function renderInterests() {
  const container = document.getElementById('profileInterests');
  if (!container) return;
  if (!userInterests || userInterests.length === 0) {
    container.innerHTML = `<span class="pro-no-tags-hint">Hozircha qiziqishlar qo'shilmagan. Yuqoridagi maydonga yozib "+ Qo'shish" tugmasini bosing yoki quyidagi tezkor tavsiyalardan tanlang.</span>`;
    return;
  }
  container.innerHTML = userInterests.map((interest, idx) => `
    <span class="pro-tag-chip">
      <span class="pro-tag-name">${esc(interest)}</span>
      <button type="button" class="pro-tag-del-btn" onclick="removeInterest(${idx})" title="Olib tashlash">✕</button>
    </span>
  `).join('');
}

function addCustomInterest() {
  const input = document.getElementById('newInterestInput');
  if (!input) return;
  const val = input.value.trim();
  if (!val) return;
  if (userInterests.some(item => item.toLowerCase() === val.toLowerCase())) {
    input.value = '';
    return;
  }
  if (userInterests.length >= 15) {
    alert("Maksimal 15 ta qiziqish qo'shish mumkin.");
    return;
  }
  userInterests.push(val);
  input.value = '';
  renderInterests();
}

function handleInterestKeyDown(event) {
  if (event.key === 'Enter') {
    event.preventDefault();
    addCustomInterest();
  }
}

function quickAddInterest(interest) {
  if (!interest) return;
  if (userInterests.some(item => item.toLowerCase() === interest.toLowerCase())) return;
  if (userInterests.length >= 15) return;
  userInterests.push(interest);
  renderInterests();
}

function removeInterest(index) {
  if (index >= 0 && index < userInterests.length) {
    userInterests.splice(index, 1);
    renderInterests();
  }
}

function toggleInterest(interest, button) {
  if (!interest) return;
  if (userInterests.includes(interest)) {
    userInterests = userInterests.filter(i => i !== interest);
  } else {
    userInterests.push(interest);
  }
  renderInterests();
}

function populateProfileForm() {
  if (!currentUser) return;
  const fields = {
    profileName: currentUser.name || '',
    profileUsername: currentUser.username || '',
    profileEducation: currentUser.educationInstitution || '',
    profileBio: currentUser.bio || '',
    profileAvatarUrl: currentUser.avatar?.startsWith('data:') ? '' : (currentUser.avatar || ''),
    profileEmailInput: currentUser.email || ''
  };
  Object.entries(fields).forEach(([id, value]) => safeSet(id, value, 'value'));
  safeSet('profileDateOfBirth', currentUser.dateOfBirth ? currentUser.dateOfBirth.slice(0, 10) : '', 'value');
  
  userInterests = Array.isArray(currentUser.interests) ? [...currentUser.interests] : [];
  renderInterests();

  if (currentUser.avatar) previewAvatarUrl(currentUser.avatar);
  updateProfileAge();
}

function updateProfileAge() {
  const value = document.getElementById('profileDateOfBirth')?.value;
  const target = document.getElementById('profileAgeValue');
  if (!target) return;
  if (!value) {
    target.textContent = "Yosh ko'rsatilmagan";
    target.className = 'pro-age-chip';
    return;
  }
  const birth = new Date(value);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  if (today < new Date(today.getFullYear(), birth.getMonth(), birth.getDate())) age--;
  if (age >= 0 && age < 120) {
    target.textContent = `${age} yoshda`;
    target.className = 'pro-age-chip active';
  } else {
    target.textContent = "Sana noto'g'ri";
    target.className = 'pro-age-chip error';
  }
}

function previewAvatarUrl(url) {
  const ini = (currentUser?.name || 'U')[0].toUpperCase();
  const elements = [
    document.getElementById('accountAvatarPreview'),
    document.getElementById('accountAvatarPreviewSecondary'),
    document.getElementById('profAvatar')
  ];
  elements.forEach(el => {
    if (!el) return;
    if (!url) {
      el.innerHTML = ini;
    } else {
      el.innerHTML = `<img src="${esc(url)}" alt="Profil rasmi" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
    }
  });

  const topAv = document.getElementById('topbarAvatar');
  if (topAv) {
    if (!url) topAv.innerHTML = ini;
    else topAv.innerHTML = `<img src="${esc(url)}" alt="Avatar" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
  }
  const sideAv = document.getElementById('sidebarAvatar');
  if (sideAv) {
    if (!url) sideAv.innerHTML = ini;
    else sideAv.innerHTML = `<img src="${esc(url)}" alt="Avatar" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
  }
}

function removeCustomAvatar() {
  safeSet('profileAvatarUrl', '', 'value');
  const fileInput = document.getElementById('profileAvatarInput');
  if (fileInput) fileInput.value = '';
  if (currentUser) currentUser.avatar = '';
  previewAvatarUrl('');
}

function handleAvatarUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    alert('Rasm hajmi 2 MB dan oshmasin.');
    event.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    previewAvatarUrl(reader.result);
    safeSet('profileAvatarUrl', '', 'value');
  };
  reader.readAsDataURL(file);
}

async function saveProfile(event) {
  event.preventDefault();
  const status = document.getElementById('profileSaveStatus');
  const button = document.getElementById('profileSaveButton');
  const interests = [...userInterests];
  const body = {
    name: document.getElementById('profileName')?.value.trim() || '',
    username: document.getElementById('profileUsername')?.value.trim() || '',
    dateOfBirth: document.getElementById('profileDateOfBirth')?.value || null,
    educationInstitution: document.getElementById('profileEducation')?.value.trim() || '',
    bio: document.getElementById('profileBio')?.value.trim() || '',
    avatar: document.getElementById('profileAvatarUrl')?.value.trim() || '',
    interests
  };
  const uploadedAvatar = document.querySelector('#accountAvatarPreview img')?.src || document.querySelector('#accountAvatarPreviewSecondary img')?.src;
  if (uploadedAvatar?.startsWith('data:')) body.avatar = uploadedAvatar;
  if (!body.name) {
    if (status) {
      status.textContent = "Iltimos, ismingizni kiriting";
      status.style.color = '#fca5a5';
    }
    return;
  }
  if (button) button.disabled = true;
  if (status) {
    status.textContent = 'Saqlanmoqda...';
    status.style.color = '#00ccff';
  }
  try {
    const response = await fetch(`${API}/users/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token || getAuthToken()}`
      },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Saqlashda xato yuz berdi');
    currentUser = { ...currentUser, ...data.user };
    updateUI();
    if (status) {
      status.textContent = '✓ Profil muvaffaqiyatli saqlandi!';
      status.style.color = '#00ff88';
      setTimeout(() => { if (status) status.textContent = ''; }, 4000);
    }
  } catch (error) {
    if (status) {
      status.textContent = error.message;
      status.style.color = '#fca5a5';
    }
  } finally {
    if (button) button.disabled = false;
  }
}

function openAccountSettings() {
  const profileButton = Array.from(document.querySelectorAll('.nav-item')).find(item => item.getAttribute('onclick')?.includes("showPage('profile'"));
  showPage('profile', profileButton);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openProfilePage() {
  const profileButton = Array.from(document.querySelectorAll('.nav-item')).find(item => item.getAttribute('onclick')?.includes("showPage('profile'"));
  showPage('profile', profileButton);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderAnalyticsPage() {
  const root = document.getElementById('react-analytics-root');
  if (!root) return;

  const xp = totalXP();
  const lv = calcLevel(xp);
  const nextLvXP = lv * 500;
  const completedCourses = doneCourses();
  const completedTests = doneTests();

  const coursesList = (typeof COURSES !== 'undefined' ? COURSES : []);
  let totalLessonsDone = 0;
  let totalLessonsAll = 0;

  const subjects = coursesList.map((course, idx) => {
    const cp = getCP(course.id);
    let doneCount = cp?.done?.length || 0;
    let total = course.lessons?.length || 1;

    // Deutsch AI Lehrer maxsus hisobi
    if (course.id === 7 || (course.title && course.title.includes('Deutsch'))) {
      if (typeof DEUTSCH_LEVELS !== 'undefined' && typeof getDeutschProgress === 'function') {
        const dp = getDeutschProgress();
        let dDone = 0;
        let dTotal = 0;
        ['A1', 'A2', 'B1', 'B2', 'C1'].forEach(lvl => {
          const topList = DEUTSCH_LEVELS[lvl]?.topics || [];
          dTotal += topList.length;
          topList.forEach(t => {
            if (dp[`${lvl}_${t.id}`] && dp[`${lvl}_${t.id}`].passed) dDone++;
          });
        });
        if (dTotal > 0) {
          total = dTotal;
          doneCount = dDone;
        }
      }
    } else if (course.id === 8 || (course.title && course.title.includes('English'))) {
      if (typeof ENGLISH_LEVELS !== 'undefined' && typeof getEnglishProgress === 'function') {
        const ep = getEnglishProgress();
        let eDone = 0;
        let eTotal = 0;
        ['A1', 'A2', 'B1', 'B2', 'C1'].forEach(lvl => {
          const topList = ENGLISH_LEVELS[lvl]?.topics || [];
          eTotal += topList.length;
          topList.forEach(t => {
            if (ep[`${lvl}_${t.id}`] && ep[`${lvl}_${t.id}`].passed) eDone++;
          });
        });
        if (eTotal > 0) {
          total = eTotal;
          doneCount = eDone;
        }
      }
    }

    totalLessonsDone += doneCount;
    totalLessonsAll += total;
    const pct = Math.min(100, Math.round((doneCount / total) * 100));

    const colors = [
      { border: 'rgba(99, 102, 241, 0.35)', bg: 'rgba(99, 102, 241, 0.12)', grad: 'linear-gradient(90deg, #6366f1, #0284c7)', text: '#818cf8', color: '#6366f1' },
      { border: 'rgba(0, 245, 155, 0.35)', bg: 'rgba(0, 245, 155, 0.12)', grad: 'linear-gradient(90deg, #059669, #10b981)', text: '#00f59b', color: '#10b981' }
    ];
    const theme = colors[idx % colors.length];

    let svgIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="' + theme.color + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
    if (course.langKey === 'en' || course.title.includes('English')) {
      svgIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="' + theme.color + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    }

    return {
      id: course.id,
      title: course.title,
      svgIcon,
      doneCount,
      total,
      pct,
      theme
    };
  });

  const overallMastery = totalLessonsAll > 0 ? Math.round((totalLessonsDone / totalLessonsAll) * 100) : 0;
  const levelProgressPct = Math.min(100, Math.round(((xp % 500) / 500) * 100));

  root.innerHTML = `
    <div class="ai-analytics-wrap">
      <!-- 1. CLEAN MODERN HEADER -->
      <div class="ai-analytics-header">
        <div class="ai-analytics-header-left">
          <div class="ai-header-icon-box" style="background:linear-gradient(135deg,rgba(0,210,255,0.2) 0%,rgba(99,102,241,0.25) 100%);border:1.5px solid rgba(0,210,255,0.4)">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#00d2ff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 20V10M12 20V4M6 20v-6"/>
            </svg>
          </div>
          <div>
            <h1 class="ai-analytics-title" style="font-size:1.75rem;font-weight:950;color:#f8fafc;margin:0;letter-spacing:-0.3px">
              Tahlil & Natijalar Markazi
            </h1>
            <p class="ai-analytics-sub" style="font-size:0.86rem;color:#94a3b8;margin:4px 0 0">
              O'quv ko'rsatkichlari, fanlar o'zlashtirilishi va test natijalari monitoringi
            </p>
          </div>
        </div>

        <div class="ai-status-pill" style="display:inline-flex;align-items:center;gap:8px;padding:6px 14px;background:rgba(0,245,155,0.12);border:1px solid rgba(0,245,155,0.3);border-radius:20px;font-size:0.75rem;font-weight:800;color:#00f59b">
          <span class="ai-pulse-dot" style="width:7px;height:7px;border-radius:50%;background:#00f59b;box-shadow:0 0 8px #00f59b"></span>
          Jonli Sinxronizatsiya
        </div>
      </div>

      <!-- 2. TOP 4 CLEAN REAL METRIC STAT CARDS -->
      <div class="ai-stats-grid">
        
        <!-- CARD 1: UMUMIY BALL -->
        <div class="ai-stat-card card-emerald">
          <div class="ai-stat-top">
            <div class="ai-stat-icon-wrapper" style="box-shadow:0 0 20px rgba(0,245,155,0.3);border:1.5px solid rgba(0,245,155,0.45);background:linear-gradient(135deg,rgba(0,245,155,0.2) 0%,rgba(13,19,35,0.9) 100%)">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#00f59b" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" fill="rgba(0,245,155,0.2)"/>
              </svg>
            </div>
            <span class="ai-stat-badge">Umumiy Ball</span>
          </div>
          <div>
            <div class="ai-stat-val" style="background:linear-gradient(135deg,#ffffff 20%,#00f59b 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent">
              ${xp.toLocaleString()} <span style="font-size:1rem;color:#00f59b;font-weight:800">Ball</span>
            </div>
            <div class="ai-stat-sub">Darslar va testlardan to'plangan</div>
          </div>
        </div>

        <!-- CARD 2: DARAJA -->
        <div class="ai-stat-card card-violet">
          <div class="ai-stat-top">
            <div class="ai-stat-icon-wrapper" style="box-shadow:0 0 20px rgba(192,132,252,0.3);border:1.5px solid rgba(192,132,252,0.45);background:linear-gradient(135deg,rgba(192,132,252,0.2) 0%,rgba(13,19,35,0.9) 100%)">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#c084fc" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
                <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
                <path d="M4 22h16"/>
                <path d="M10 14.66V17c0 .55-.45 1-1 1H7v4h10v-4h-2c-.55 0-1-.45-1-1v-2.34"/>
                <path d="M6 4h12v5a6 6 0 0 1-12 0V4z" fill="rgba(192,132,252,0.2)"/>
              </svg>
            </div>
            <span class="ai-stat-badge">O'quvchi Darajasi</span>
          </div>
          <div>
            <div class="ai-stat-val" style="background:linear-gradient(135deg,#ffffff 20%,#c084fc 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent">
              Level ${lv}
            </div>
            <div class="ai-stat-sub">Keyingisiga: ${Math.max(0, nextLvXP - xp)} Ball qoldi</div>
          </div>
        </div>

        <!-- CARD 3: BAJARILGAN DARSLAR -->
        <div class="ai-stat-card card-cyan">
          <div class="ai-stat-top">
            <div class="ai-stat-icon-wrapper" style="box-shadow:0 0 20px rgba(0,210,255,0.3);border:1.5px solid rgba(0,210,255,0.45);background:linear-gradient(135deg,rgba(0,210,255,0.2) 0%,rgba(13,19,35,0.9) 100%)">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#00d2ff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" fill="rgba(0,210,255,0.15)"/>
                <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" fill="rgba(0,210,255,0.15)"/>
              </svg>
            </div>
            <span class="ai-stat-badge">Darslar</span>
          </div>
          <div>
            <div class="ai-stat-val" style="background:linear-gradient(135deg,#ffffff 20%,#00d2ff 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent">
              ${totalLessonsDone} / ${totalLessonsAll}
            </div>
            <div class="ai-stat-sub">${completedCourses} ta kurs to'liq yakunlandi</div>
          </div>
        </div>

        <!-- CARD 4: TOPSHIRILGAN TESTLAR -->
        <div class="ai-stat-card card-amber">
          <div class="ai-stat-top">
            <div class="ai-stat-icon-wrapper" style="box-shadow:0 0 20px rgba(245,158,11,0.3);border:1.5px solid rgba(245,158,11,0.45);background:linear-gradient(135deg,rgba(245,158,11,0.2) 0%,rgba(13,19,35,0.9) 100%)">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#fbbf24" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10" fill="rgba(251,191,36,0.15)"/>
                <path d="m9 12 2 2 4-4"/>
              </svg>
            </div>
            <span class="ai-stat-badge">Testlar</span>
          </div>
          <div>
            <div class="ai-stat-val" style="background:linear-gradient(135deg,#ffffff 20%,#fbbf24 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent">
              ${completedTests} ta
            </div>
            <div class="ai-stat-sub">Muvaffaqiyatli topshirilgan mashqlar</div>
          </div>
        </div>

      </div>

      <!-- 3. TWO COLUMN PRO DASHBOARD -->
      <div class="ai-main-grid">
        
        <!-- LEFT COLUMN: FANLAR O'ZLASHTIRILISHI -->
        <div class="ai-glass-panel">
          <div class="ai-panel-head">
            <div>
              <h3 class="ai-panel-title">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#00f59b" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
                </svg>
                <span>Fanlar O'zlashtirilishi</span>
              </h3>
              <p class="ai-panel-sub">Har bir kurs bo'yicha yakunlangan darslar foizi</p>
            </div>
            <span style="font-size:0.8rem;font-weight:900;color:#00f59b;background:rgba(0,245,155,0.12);padding:5px 12px;border-radius:12px;border:1px solid rgba(0,245,155,0.3)">
              Umumiy: ${overallMastery}%
            </span>
          </div>

          <div style="display:flex;flex-direction:column;gap:12px">
            ${subjects.map(s => `
              <div class="ai-subject-item" style="border-left: 3px solid ${s.theme.color}">
                <div class="ai-subject-top">
                  <div class="ai-subject-info">
                    <div class="ai-subject-icon" style="background:${s.theme.bg};border:1px solid ${s.theme.border}">
                      ${s.svgIcon}
                    </div>
                    <div>
                      <div class="ai-subject-name">${s.title}</div>
                      <div class="ai-subject-meta">${s.doneCount} / ${s.total} dars o'zlashtirildi</div>
                    </div>
                  </div>
                  <div style="text-align:right">
                    <span class="ai-subject-pct" style="color:${s.theme.text}">${s.pct}%</span>
                  </div>
                </div>
                <div class="ai-prog-track">
                  <div class="ai-prog-fill" style="width:${s.pct}%;background:${s.theme.grad};box-shadow:0 0 10px ${s.theme.color}"></div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <!-- RIGHT COLUMN: O'QUV FAOLLIGI VA KEYINGI MAQSAD (ZERO FAKE TEXT) -->
        <div style="display:flex;flex-direction:column;gap:20px">
          
          <!-- PANEL 1: O'QUV FAOLLIGI VA NATIJADORLIK -->
          <div class="ai-glass-panel">
            <div class="ai-panel-head">
              <div>
                <h3 class="ai-panel-title">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#c084fc" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
                  </svg>
                  <span>O'quv Faolligi va Natijadorlik</span>
                </h3>
                <p class="ai-panel-sub">Real o'quv ko'rsatkichlari dinamikasi</p>
              </div>
              <span style="font-size:0.72rem;font-weight:900;color:#c084fc;background:rgba(192,132,252,0.12);padding:4px 10px;border-radius:10px;border:1px solid rgba(192,132,252,0.3)">
                Real Dinamika
              </span>
            </div>

            <!-- ROW 1: FANLAR PROGRESSI -->
            <div class="ai-skill-row">
              <div class="ai-skill-meta">
                <span class="ai-skill-name" style="display:flex;align-items:center;gap:8px;font-weight:750;color:#f8fafc">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#00f59b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
                  Fanlarni O'zlashtirish
                </span>
                <span class="ai-skill-pct" style="color:#00f59b;font-weight:800">${overallMastery}% <small style="color:#64748b;font-weight:600">(${totalLessonsDone}/${totalLessonsAll} dars)</small></span>
              </div>
              <div class="ai-skill-bar-wrap">
                <div class="ai-skill-bar-fill" style="width:${Math.max(4, overallMastery)}%;background:linear-gradient(90deg,#00d2ff,#00f59b);box-shadow:0 0 10px rgba(0,245,155,0.4)"></div>
              </div>
            </div>

            <!-- ROW 2: LEVEL PROGRESSI -->
            <div class="ai-skill-row">
              <div class="ai-skill-meta">
                <span class="ai-skill-name" style="display:flex;align-items:center;gap:8px;font-weight:750;color:#f8fafc">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  Level ${lv} Maqsadi
                </span>
                <span class="ai-skill-pct" style="color:#38bdf8;font-weight:800">${levelProgressPct}% <small style="color:#64748b;font-weight:600">(${xp % 500}/500 Ball)</small></span>
              </div>
              <div class="ai-skill-bar-wrap">
                <div class="ai-skill-bar-fill" style="width:${Math.max(4, levelProgressPct)}%;background:linear-gradient(90deg,#6366f1,#38bdf8);box-shadow:0 0 10px rgba(56,189,248,0.4)"></div>
              </div>
            </div>

            <!-- ROW 3: TESTLAR PROGRESSI -->
            <div class="ai-skill-row">
              <div class="ai-skill-meta">
                <span class="ai-skill-name" style="display:flex;align-items:center;gap:8px;font-weight:750;color:#f8fafc">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fbbf24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>
                  Topshirilgan Testlar
                </span>
                <span class="ai-skill-pct" style="color:#fbbf24;font-weight:800">${completedTests} ta <small style="color:#64748b;font-weight:600">test</small></span>
              </div>
              <div class="ai-skill-bar-wrap">
                <div class="ai-skill-bar-fill" style="width:${Math.min(100, Math.max(4, completedTests * 15))}%;background:linear-gradient(90deg,#f59e0b,#fbbf24);box-shadow:0 0 10px rgba(251,191,36,0.4)"></div>
              </div>
            </div>

          </div>

          <!-- PANEL 2: SMART ACTION / KEYINGI QADAM -->
          <div style="background:linear-gradient(135deg,rgba(15,23,42,0.85) 0%,rgba(30,27,75,0.7) 100%);border:1px solid rgba(99,102,241,0.3);border-radius:24px;padding:24px;box-shadow:0 12px 35px rgba(0,0,0,0.4)">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
              <div style="width:36px;height:36px;border-radius:10px;background:rgba(99,102,241,0.2);display:flex;align-items:center;justify-content:center;color:#818cf8;border:1px solid rgba(99,102,241,0.35)">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
              </div>
              <div>
                <h4 style="font-size:1rem;font-weight:900;color:#f8fafc;margin:0">${t('dashNextStepTitle')}</h4>
                <div style="font-size:0.75rem;color:#94a3b8">${t('dashNextStepSub')}</div>
              </div>
            </div>

            <p style="font-size:0.86rem;color:#cbd5e1;line-height:1.55;margin:0 0 18px 0">
              ${totalLessonsDone === 0 
                ? t('dashEmptyStartMsg')
                : t('dashKeepGoingMsg')}
            </p>

            <button class="daxshat-btn" onclick="showPage('courses')" style="padding:11px 24px;font-size:0.88rem;display:inline-flex;align-items:center;gap:8px;border-radius:12px;cursor:pointer">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              <span>${t('dashGoCoursesBtn')}</span>
            </button>
          </div>

        </div>

      </div>
    </div>
  `;
}

async function loadLB() {
  try {
    const r = await fetch(`${API}/users/leaderboard`, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error('server');
    const d = await r.json();
    const allUsers = (d.users || []).sort((a, b) => b.xp - a.xp);
    const medals = ['🥇', '🥈', '🥉'], rc = ['r1', 'r2', 'r3'];
    const me = currentUser?.email;
    const myRank = allUsers.findIndex(u => u.email === me);
    if (myRank >= 0) {
      window._edubotMyRank = myRank + 1;
      const dr = document.getElementById('dashRankVal');
      if (dr) dr.textContent = '#' + window._edubotMyRank;
    }
    if (document.getElementById('profRank') && myRank >= 0) document.getElementById('profRank').textContent = (myRank + 1) + '-o\'rin (' + allUsers.length + ' ichida)';
    if (!allUsers.length) { document.getElementById('lbList').innerHTML = '<div style="padding:40px;text-align:center;color:#555">Hali foydalanuvchi yoq</div>'; return; }
    document.getElementById('lbList').innerHTML = allUsers.map((u, i) => {
      const isMe = u.email === me;
      const bgColors = ['linear-gradient(135deg,#ffaa00,#ff6600)', 'linear-gradient(135deg,#aaa,#666)', 'linear-gradient(135deg,#cd7f32,#8b4513)'];
      const avatarBg = isMe ? 'linear-gradient(135deg,#00ff88,#00ccff)' : i < 3 ? bgColors[i] : 'linear-gradient(135deg,#555,#333)';
      const roleColor = u.role === 'admin' ? '#ff4444' : u.role === 'teacher' ? '#ffc800' : '#00ccff';
      return `<div class="lb-item" style="padding:18px 25px;${isMe ? 'background:linear-gradient(90deg,rgba(0,255,136,.12),transparent);border-left:4px solid #00ff88;' : ''}">
        <div class="lb-rank ${rc[i] || ''}" style="width:45px;font-size:${i < 3 ? '2rem' : '1.3rem'};font-weight:900">${medals[i] || i + 1}</div>
        <div style="width:50px;height:50px;border-radius:50%;background:${avatarBg};display:flex;align-items:center;justify-content:center;font-weight:900;color:#000;font-size:1.3rem;flex-shrink:0;${isMe ? 'box-shadow:0 0 20px rgba(0,255,136,.5);border:2px solid #00ff88' : ''};">${u.name[0]}</div>
        <div class="lb-name" style="flex:1">
          <div style="font-weight:800;font-size:1rem${isMe ? ';color:#00ff88' : ''}">
            ${isMe ? '<span style="background:rgba(0,255,136,.15);border:1px solid #00ff88;border-radius:8px;padding:2px 8px;font-size:.75rem;margin-right:6px">SEN</span>' : ''}
            ${u.name}${i === 0 ? ' 👑' : ''}
            <span style="font-size:.7rem;font-weight:600;color:${roleColor};margin-left:6px;opacity:.8">${u.role.toUpperCase()}</span>
          </div>
          <div style="color:#555;font-size:.8rem;margin-top:3px">Level ${calcLevel(u.xp)} • ${i + 1}-orin</div>
        </div>
        <div style="text-align:right">
          <div style="font-weight:900;font-size:1.1rem;color:${isMe ? '#00ff88' : i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? '#cd7f32' : '#aaa'}">${u.xp.toLocaleString()}</div>
          <div style="font-size:.75rem;color:#555">Ball</div>
        </div>
      </div>`;
    }).join('');
  } catch (e) { document.getElementById('lbList').innerHTML = '<div style="padding:40px;text-align:center;color:#ff4444">⚠️ Yuklab bolmadi. Serverni tekshiring.</div>'; }
}

// ===== ADMIN SYSTEM (REACT MIGRATION) =====

function adminLogout() {
  localStorage.removeItem('edubot_admin_auth');
  window.location.reload();
}

async function loadAdmin() {
  // Hide main app elements fully
  const authScreen = document.getElementById('authScreen');
  if (authScreen) authScreen.style.display = 'none';

  // Ensure the admin page container is visible
  const adminPage = document.getElementById('admin');
  if (adminPage) adminPage.style.display = 'block';

  // Make sure React root renders
  if (typeof window.renderReactAdminRoot === 'function') {
    window.renderReactAdminRoot();
  } else {
    renderAdminFallback();
  }
}

function renderAdminFallback(message = '') {
  const root = document.getElementById('react-admin-root');
  if (!root) return;
  localStorage.removeItem('edubot_admin_auth');
  const role = (currentUser && currentUser.role) || '';
  if (role !== 'admin') {
    root.innerHTML = `<div style="min-height:70vh;display:flex;align-items:center;justify-content:center;padding:30px"><div class="glass-neon" style="padding:40px;width:100%;max-width:420px;text-align:center"><div style="font-size:4rem;margin-bottom:20px">🛡️</div><h2 class="neon-text" style="font-size:1.6rem;margin-bottom:16px">ADMIN PANEL</h2><p style="color:#888;line-height:1.5">Faqat serverdagi admin hisobi bilan kirish mumkin.</p><div style="color:#ff6666;margin-top:15px">${message || ''}</div></div></div>`;
    return;
  }
  const subjects = ['Nemis tili', 'Ingliz tili'];
  root.innerHTML = `<div style="padding:30px;max-width:1400px;margin:0 auto">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:25px;flex-wrap:wrap"><div><h1 class="neon-text" style="font-size:2.2rem;margin-bottom:8px">ADMIN COMMAND CENTER</h1><p style="color:#888">Platforma boshqaruvi va foydalanuvchilar nazorati</p></div><button class="daxshat-btn" onclick="adminFallbackLogout()">BOSH SAHIFA</button></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px;margin-bottom:25px"><div class="glass-neon" style="padding:22px"><div style="color:#888;font-size:.75rem">FOYDALANUVCHILAR</div><strong id="fallbackAdminUsers" style="font-size:2rem;color:#00ff88">...</strong></div><div class="glass-neon" style="padding:22px"><div style="color:#888;font-size:.75rem">JAMI BALL</div><strong id="fallbackAdminXP" style="font-size:2rem;color:#00ccff">...</strong></div><div class="glass-neon" style="padding:22px"><div style="color:#888;font-size:.75rem">SERVER</div><strong id="fallbackAdminHealth" style="font-size:1.4rem;color:#ffc800">Tekshirilmoqda</strong></div></div>
    <div style="display:grid;grid-template-columns:minmax(260px,1fr) 2fr;gap:20px"><div class="glass-neon" style="padding:22px"><h2 style="font-size:1.1rem;margin-bottom:18px">👥 FOYDALANUVCHILAR</h2><input id="fallbackAdminSearch" oninput="filterFallbackAdminUsers()" placeholder="Ism yoki email qidirish..." style="width:100%;padding:12px;background:rgba(0,0,0,.3);border:1px solid #333;border-radius:10px;color:#fff;margin-bottom:15px"><div id="fallbackAdminUserList" style="max-height:470px;overflow:auto;color:#888">Yuklanmoqda...</div></div><div><div class="glass-neon" style="padding:22px;margin-bottom:20px"><h2 style="font-size:1.1rem;margin-bottom:18px">📚 FANLAR VA SAVOLLAR</h2><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px">${subjects.map(subject => `<button class="glass-neon" style="padding:18px;color:#fff;border:1px solid rgba(255,255,255,.08);cursor:pointer" onclick="alert('${subject} uchun savol qo\'shish oynasi')">📘 ${subject}</button>`).join('')}</div></div><div class="glass-neon" style="padding:22px"><h2 style="font-size:1.1rem;margin-bottom:10px">⚙️ ADMIN HOLATI</h2><p style="color:#888;line-height:1.6">Admin huquqlari faol. Foydalanuvchilar statistikasi serverdan yangilanadi.</p></div></div></div></div>`;
  loadFallbackAdminData();
}

let fallbackAdminUsers = [];

async function loadFallbackAdminData() {
  const headers = { Authorization: `Bearer ${token || getAuthToken()}` };
  try {
    const [statsResponse, healthResponse, usersResponse] = await Promise.all([
      fetch(`${API}/admin/stats`, { headers }),
      fetch(`${API}/admin/health`, { headers }),
      fetch(`${API}/admin/users`, { headers })
    ]);
    const stats = await statsResponse.json();
    const health = await healthResponse.json();
    const usersData = await usersResponse.json();
    fallbackAdminUsers = usersData.users || [];
    document.getElementById('fallbackAdminUsers').textContent = stats.totalUsers ?? fallbackAdminUsers.length;
    document.getElementById('fallbackAdminXP').textContent = (stats.totalXP ?? fallbackAdminUsers.reduce((sum, user) => sum + (user.xp || 0), 0)).toLocaleString();
    document.getElementById('fallbackAdminHealth').textContent = health.mongodb || (healthResponse.ok ? 'Faol' : 'Xato');
    filterFallbackAdminUsers();
  } catch (error) {
    document.getElementById('fallbackAdminHealth').textContent = 'Ulanmadi';
    document.getElementById('fallbackAdminUserList').textContent = 'Server maʼlumotlari yuklanmadi.';
  }
}

function filterFallbackAdminUsers() {
  const query = (document.getElementById('fallbackAdminSearch')?.value || '').toLowerCase();
  const users = fallbackAdminUsers.filter(user => `${user.name} ${user.email}`.toLowerCase().includes(query));
  const list = document.getElementById('fallbackAdminUserList');
  if (!list) return;
  list.innerHTML = users.length ? users.map(user => `<div style="padding:12px 0;border-bottom:1px solid rgba(255,255,255,.06)"><strong style="color:#fff">${esc(user.name || '')}</strong><div style="font-size:.75rem;color:#666">${esc(user.email || '')} · ${Number(user.xp) || 0} Ball</div></div>`).join('') : 'Foydalanuvchi topilmadi.';
}

function adminFallbackLogin(event) {
  event.preventDefault();
  renderAdminFallback('Maxfiy kodlar olib tashlangan. Admin hisobi kerak.');
}

function adminFallbackLogout() {
  localStorage.removeItem('edubot_admin_auth');
  exitAdminPanel();
}

function exitAdminPanel() {
  const adminPage = document.getElementById('admin');
  if (adminPage) adminPage.style.display = 'none';
  showPage('dashboard', document.querySelector('.nav-item'));
}

function showToast(msg) {
  const t = document.createElement('div');
  t.style.cssText = 'position:fixed;bottom:85px;left:50%;transform:translateX(-50%);background:rgba(10,10,25,.97);border:2px solid rgba(0,255,136,.4);border-radius:14px;padding:12px 22px;color:#00ff88;font-weight:700;font-size:.9rem;z-index:9999;animation:fadeIn .3s ease;white-space:nowrap';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; setTimeout(() => t.remove(), 400); }, 2500);
}

async function sendMsg() {
  const inp = document.getElementById('chatInput'), txt = inp.value.trim(); if (!txt) return; inp.value = '';
  const targetLang = document.getElementById('chatLanguage')?.value === 'en' ? 'en' : 'de';
  const level = ['A1', 'A2', 'B1', 'B2', 'C1'].includes(document.getElementById('chatLevel')?.value)
    ? document.getElementById('chatLevel').value
    : 'B2';
  const exam = document.getElementById('chatExam')?.value || (targetLang === 'en' ? 'ielts' : 'telc');
  const msgs = document.getElementById('chatMessages');
  msgs.innerHTML += `<div class="msg user"><div class="msg-avatar user">${(currentUser?.name || 'U')[0]}</div><div class="msg-bubble">${esc(txt)}</div></div>`;
  const tid = 't' + Date.now();
  msgs.innerHTML += `<div class="msg ai" id="${tid}"><div class="msg-avatar ai">🤖</div><div class="msg-bubble"><div class="typing"><span></span><span></span><span></span></div></div></div>`;
  msgs.scrollTop = msgs.scrollHeight;
  chatHistory.push({ role: 'user', content: txt });
  try {
    const r = await fetch(`${API}/ai/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || getAuthToken()}` }, body: JSON.stringify({ message: txt, history: chatHistory.slice(-11, -1), targetLang, level, exam }) });
    const d = await r.json(); document.getElementById(tid)?.remove();
    if (!r.ok) { msgs.innerHTML += `<div class="msg ai"><div class="msg-avatar ai">🤖</div><div class="msg-bubble" style="color:#ff6666">❌ ${esc(d.message || 'Xato')}</div></div>`; }
    else {
      chatHistory.push({ role: 'assistant', content: d.reply });
      const safeTopic = esc(txt).replace(/'/g, '&#39;');
      msgs.innerHTML += `<div class="msg ai"><div class="msg-avatar ai">🤖</div><div class="msg-bubble">${cleanAIText(d.reply)}<div style="margin-top:10px"><button class="ai-draw-board-btn" onclick="openWhiteboardWithTopic('${safeTopic}')"><span>🎨 Ushbu mavzuni doskada ko'rish</span></button></div></div></div>`;
    }
  } catch (e) { document.getElementById(tid)?.remove(); msgs.innerHTML += `<div class="msg ai"><div class="msg-avatar ai">🤖</div><div class="msg-bubble" style="color:#ff6666">❌ Server bilan ulanib bolmadi</div></div>`; }
  msgs.scrollTop = msgs.scrollHeight;
}

function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'); }

function cleanAIText(text) {
  if (!text) return '';
  // Avval HTML escape, keyin faqat xavfsiz matn formatlash
  const cleaned = String(text)
    .replace(/```[\s\S]*?```/g, match => match.replace(/```(?:text|markdown)?/gi, '').replace(/```/g, '').trim())
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*/g, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '');
  return esc(cleaned);
}

// ===== CANVAS PARTICLES (Managed by js/particles.js) =====

// ===== MOBILE SIDEBAR =====
function toggleSidebar() {
  const sb = document.querySelector('.sidebar');
  const ov = document.getElementById('sidebarOverlay');
  const isOpen = sb ? sb.classList.toggle('mobile-open') : false;
  if (ov) ov.classList.toggle('open', isOpen);
}

function closeMobileSidebar() {
  document.querySelector('.sidebar')?.classList.remove('mobile-open');
  document.getElementById('sidebarOverlay')?.classList.remove('open');
}

// ===== AI QUIZ GENERATOR =====
let aiqQuestions = [], aiqCurrent = 0, aiqScore = 0, aiqAnswered = false;

async function generateAIQuiz() {
  const topic = document.getElementById('aiqTopic').value.trim();
  const diff = document.getElementById('aiqDiff').value;
  const count = parseInt(document.getElementById('aiqCount').value);
  const targetLang = document.getElementById('aiqLanguage')?.value === 'en' ? 'en' : 'de';
  const level = ['A1', 'A2', 'B1', 'B2', 'C1'].includes(document.getElementById('aiqLevel')?.value)
    ? document.getElementById('aiqLevel').value
    : 'B2';
  if (!topic) { document.getElementById('aiqTopic').focus(); return; }

  const btn = document.getElementById('aiqGenBtn');
  btn.disabled = true; btn.textContent = '🤖 Yaratilmoqda...';
  document.getElementById('aiqResult').innerHTML = `<div style="text-align:center;padding:40px;color:#00ff88"><div style="font-size:2.5rem;margin-bottom:10px">🤖</div><div>AI "${esc(topic)}" uchun test yaratmoqda...</div></div>`;

  try {
    const r = await fetch(`${API}/ai/generate-quiz`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || getAuthToken()}` }, body: JSON.stringify({ topic, difficulty: diff, count, targetLang, level }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message);
    aiqQuestions = d.questions; aiqCurrent = 0; aiqScore = 0;
    renderAIQuiz();
  } catch (e) {
    document.getElementById('aiqResult').innerHTML = `<div style="padding:20px;color:#ff6666;background:rgba(255,0,0,.1);border-radius:15px">❌ ${esc(e.message || 'Xato')}</div>`;
  } finally { btn.disabled = false; btn.textContent = '🚀 Quiz Yaratish'; }
}

function renderAIQuiz() {
  if (aiqCurrent >= aiqQuestions.length) { showAIQuizResult(); return; }
  const q = aiqQuestions[aiqCurrent];
  const pct = Math.round(aiqCurrent / aiqQuestions.length * 100);
  const labels = ['A', 'B', 'C', 'D'];
  document.getElementById('aiqResult').innerHTML = `
    <div class="aiq-card" style="border-color:rgba(0,255,136,.3)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:15px">
        <span style="color:#888;font-size:.85rem">Savol ${aiqCurrent + 1} / ${aiqQuestions.length}</span>
        <span style="color:#00ff88;font-weight:700">⭐ ${aiqScore} ball</span>
      </div>
      <div style="background:rgba(255,255,255,.06);border-radius:100px;height:6px;margin-bottom:20px">
        <div style="height:6px;border-radius:100px;background:linear-gradient(90deg,#00ff88,#ff00ff);width:${pct}%;transition:.4s"></div>
      </div>
      <div style="font-size:1.2rem;font-weight:700;margin-bottom:20px;line-height:1.5">${q.q}</div>
      <div id="aiqOpts">
        ${q.opts.map((o, i) => `
          <button class="aiq-opt" onclick="checkAIQ(${i})" style="display:flex;align-items:center;gap:10px">
            <span style="min-width:28px;height:28px;border-radius:50%;background:rgba(255,255,255,.08);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:.85rem">${labels[i]}</span>
            <span>${o}</span>
          </button>`).join('')}
      </div>
      <div id="aiqFb" style="display:none"></div>
    </div>`;
}

function checkAIQ(sel) {
  const q = aiqQuestions[aiqCurrent];
  document.querySelectorAll('.aiq-opt').forEach(b => b.disabled = true);
  document.querySelectorAll('.aiq-opt')[q.ans].classList.add('correct');
  if (sel !== q.ans) document.querySelectorAll('.aiq-opt')[sel].classList.add('wrong');
  else aiqScore++;
  const fb = document.getElementById('aiqFb');
  fb.style.display = 'block';
  fb.style.cssText = `display:block;padding:14px 18px;border-radius:12px;margin-top:15px;font-size:.9rem;line-height:1.6;background:${sel === q.ans ? 'rgba(0,255,136,.1)' : 'rgba(255,50,50,.08)'};border:1px solid ${sel === q.ans ? 'rgba(0,255,136,.3)' : 'rgba(255,50,50,.2)'};color:${sel === q.ans ? '#00ff88' : '#ff8888'}`;
  fb.innerHTML = `${sel === q.ans ? '✅ To\'g\'ri!' : '❌ Noto\'g\'ri!'} ${cleanAIText(q.explanation || '')}
    <button onclick="aiqCurrent++;renderAIQuiz()" style="display:block;margin-top:12px;padding:10px 24px;background:rgba(0,255,136,.15);border:1px solid rgba(0,255,136,.3);border-radius:10px;color:#00ff88;cursor:pointer;font-weight:700">Keyingi →</button>`;
}

function showAIQuizResult() {
  const tot = aiqQuestions.length, pct = Math.round(aiqScore / tot * 100);
  const emoji = pct >= 80 ? '🏆' : pct >= 60 ? '😊' : '😔';
  const col = pct >= 80 ? '#00ff88' : pct >= 60 ? '#ffc800' : '#ff6666';
  const xpEarned = aiqScore * 10;
  if (xpEarned > 0) {
    recordServerXP(xpEarned, 'ai_quiz', 'AI Quiz');
  }
  document.getElementById('aiqResult').innerHTML = `
    <div class="aiq-card" style="text-align:center;padding:40px;border-color:${col}40">
      <div style="font-size:4rem;margin-bottom:10px">${emoji}</div>
      <h2 style="font-size:2.2rem;font-weight:900;color:${col};margin-bottom:8px">${aiqScore}/${tot}</h2>
      <div style="color:#888;margin-bottom:15px">Natija: ${pct}%</div>
      ${xpEarned > 0 ? `<div style="background:rgba(0,255,136,.12);border:1px solid #00ff88;border-radius:12px;padding:8px 18px;display:inline-block;color:#00ff88;font-weight:800;margin-bottom:20px">⚡ +${xpEarned} Ball olindi!</div>` : ''}
      <div style="background:rgba(255,255,255,.06);border-radius:100px;height:12px;max-width:300px;margin:0 auto 25px">
        <div style="height:12px;border-radius:100px;background:${col};width:${pct}%;transition:1s"></div>
      </div>
      <p style="color:#888;margin-bottom:20px">${pct >= 80 ? '🎉 Ajoyib natija! Siz bu mavzuni yaxshi bilasiz!' : pct >= 60 ? '👍 Yaxshi! Bir oz mashq qiling.' : '💪 Davom eting, o\'rganish jarayonida xato normal!'}</p>
      <button class="aiq-btn" onclick="aiqCurrent=0;aiqScore=0;renderAIQuiz()">🔄 Qaytadan</button>
      <button class="aiq-btn" style="margin-left:10px;background:rgba(0,200,255,.15);color:#00ccff;border:2px solid rgba(0,200,255,.3)" onclick="generateAIQuiz()">✨ Yangi Quiz</button>
    </div>`;
}

async function explainTopic() {
  const topic = document.getElementById('aiqTopic').value.trim();
  const targetLang = document.getElementById('aiqLanguage')?.value === 'en' ? 'en' : 'de';
  const level = ['A1', 'A2', 'B1', 'B2', 'C1'].includes(document.getElementById('aiqLevel')?.value)
    ? document.getElementById('aiqLevel').value
    : 'B2';
  if (!topic) { document.getElementById('aiqTopic').focus(); return; }
  const panel = document.getElementById('explainPanel');
  panel.style.display = 'block';
  panel.innerHTML = `<div style="color:#00ff88;text-align:center">🤖 "${topic}" tushuntirilmoqda...</div>`;
  try {
    const r = await fetch(`${API}/ai/explain`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || getAuthToken()}` }, body: JSON.stringify({ topic, targetLang, level }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message);
    panel.innerHTML = cleanAIText(d.reply || d.explanation || 'AI javob qaytarmadi.');
  } catch (e) { panel.innerHTML = `<span style="color:#ff6666">❌ ${esc(e.message || 'Xato')}</span>`; }
}

// ===== GOALS =====
let goalsList = [];

async function loadGoals() {
  try {
    const r = await fetch(`${API}/goals`, { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json(); goalsList = d.goals || [];
    renderGoals();
  } catch (e) { document.getElementById('goalsList').innerHTML = `<div style="color:#ff6666;padding:20px">❌ Yuklab bo'lmadi</div>`; }
}

function renderGoals() {
  if (!goalsList.length) {
    document.getElementById('goalsList').innerHTML = `<div style="text-align:center;padding:50px;color:#555">
      <div style="font-size:3rem;margin-bottom:10px">🎯</div>
      <div>Hali maqsad qo'shilmagan. Birinchi maqsadingizni qo'shing!</div>
    </div>`; return;
  }
  const active = goalsList.filter(g => !g.completed);
  const done = goalsList.filter(g => g.completed);
  let html = '';
  if (active.length) {
    html += `<h3 style="color:#ff00ff;margin-bottom:15px">⚡ Faol maqsadlar (${active.length})</h3>`;
    html += active.map(g => goalCard(g)).join('');
  }
  if (done.length) {
    html += `<h3 style="color:#555;margin:20px 0 15px">✅ Bajarilgan (${done.length})</h3>`;
    html += done.map(g => goalCard(g)).join('');
  }
  document.getElementById('goalsList').innerHTML = html;
}

function goalCard(g) {
  const deadlineStr = g.deadline ? new Date(g.deadline).toLocaleDateString('uz-UZ') : 'Muddat belgilanmagan';
  const isOverdue = g.deadline && new Date(g.deadline) < new Date() && !g.completed;
  return `<div class="goal-card ${g.completed ? 'done' : ''}">
    <div style="display:flex;align-items:center;gap:15px">
      <div style="font-size:2.5rem;flex-shrink:0">${g.emoji}</div>
      <div style="flex:1">
        <div style="font-size:1.05rem;font-weight:700;margin-bottom:4px">${g.title}</div>
        <div style="display:flex;gap:12px;flex-wrap:wrap">
          <span style="color:#ff00ff;font-size:.8rem;font-weight:700">${g.subject}</span>
          <span style="color:${isOverdue ? '#ff4444' : '#555'};font-size:.8rem">📅 ${deadlineStr}${isOverdue ? ' (O\'tdi!)' : ''}</span>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-shrink:0">
        ${!g.completed ? `<button onclick="toggleGoal('${g._id}',true)" style="padding:8px 16px;background:rgba(0,255,136,.15);border:1px solid rgba(0,255,136,.3);border-radius:10px;color:#00ff88;cursor:pointer;font-size:.85rem;font-weight:700">✓ Bajardim</button>` : ''}
        <button onclick="deleteGoal('${g._id}')" style="padding:8px 14px;background:rgba(255,0,0,.1);border:1px solid rgba(255,0,0,.2);border-radius:10px;color:#ff6666;cursor:pointer;font-size:.85rem;display:inline-flex;align-items:center;justify-content:center">${getUiIcon('trash', '#ff6666', 14)}</button>
      </div>
    </div>
  </div>`;
}

async function addGoal() {
  const title = document.getElementById('goalTitle').value.trim();
  if (!title) return;
  const body = {
    title, emoji: document.getElementById('goalEmoji').value,
    subject: document.getElementById('goalSubject').value,
    deadline: document.getElementById('goalDeadline').value || null
  };
  try {
    const r = await fetch(`${API}/goals`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message);
    goalsList.unshift(d.goal);
    document.getElementById('goalTitle').value = '';
    document.getElementById('goalDeadline').value = '';
    renderGoals();
  } catch (e) { alert('Xato: ' + e.message); }
}

async function toggleGoal(id, completed) {
  try {
    const r = await fetch(`${API}/goals/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ completed }) });
    const d = await r.json();
    const idx = goalsList.findIndex(g => g._id === id);
    if (idx >= 0) goalsList[idx] = d.goal;
    renderGoals();
  } catch (e) { }
}

async function deleteGoal(id) {
  if (!confirm("Maqsadni o'chirish?")) return;
  try {
    await fetch(`${API}/goals/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    goalsList = goalsList.filter(g => g._id !== id);
    renderGoals();
  } catch (e) { }
}

// ===== NOTES =====
let notesList = [];

async function loadNotes() {
  try {
    const r = await fetch(`${API}/notes`, { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json(); notesList = d.notes || [];
    renderNotes();
  } catch (e) { document.getElementById('notesList').innerHTML = `<div style="color:#ff6666;padding:20px">❌ Yuklab bo'lmadi</div>`; }
}

function renderNotes() {
  if (!notesList.length) {
    document.getElementById('notesList').innerHTML = `<div style="text-align:center;padding:50px;color:#555">
      <div style="font-size:3rem;margin-bottom:10px">📓</div>
      <div>Hali eslatma yo'q. Birinchi eslatmangizni yozing!</div>
    </div>`; return;
  }
  document.getElementById('notesList').innerHTML = notesList.map(n => `
    <div class="note-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px">
        <div>
          <div style="font-size:1rem;font-weight:700;color:#fff;margin-bottom:4px">${n.title}</div>
          <span class="note-tag">${n.subject}</span>
          ${n.aiEnhanced ? '<span class="note-tag" style="background:rgba(255,0,255,.1);border-color:rgba(255,0,255,.3);color:#ff00ff">✨ AI</span>' : ''}
        </div>
        <div style="display:flex;gap:8px;flex-shrink:0">
          <button onclick="aiEnhanceNote('${n._id}')" class="note-ai-btn" style="font-size:.78rem;padding:6px 12px">✨ AI</button>
          <button onclick="deleteNote('${n._id}')" style="padding:6px 12px;background:rgba(255,0,0,.1);border:1px solid rgba(255,0,0,.2);border-radius:8px;color:#ff6666;cursor:pointer;font-size:.8rem;display:inline-flex;align-items:center;justify-content:center">${getUiIcon('trash', '#ff6666', 13)}</button>
        </div>
      </div>
      <div style="color:#aaa;font-size:.9rem;line-height:1.7;white-space:pre-wrap">${n.content.slice(0, 300)}${n.content.length > 300 ? '...' : ''}</div>
      <div style="color:#444;font-size:.75rem;margin-top:10px">${new Date(n.updatedAt || n.createdAt).toLocaleDateString('uz-UZ')}</div>
    </div>`).join('');
}

async function addNote() {
  const title = document.getElementById('noteTitle').value.trim();
  const content = document.getElementById('noteContent').value.trim();
  if (!title || !content) return;
  const body = { title, content, subject: document.getElementById('noteSubject').value };
  try {
    const r = await fetch(`${API}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message);
    notesList.unshift(d.note);
    document.getElementById('noteTitle').value = '';
    document.getElementById('noteContent').value = '';
    renderNotes();
  } catch (e) { alert('Xato: ' + e.message); }
}

async function enhanceCurrentNote() {
  const title = document.getElementById('noteTitle').value.trim();
  const content = document.getElementById('noteContent').value.trim();
  if (!content) { alert("Avval matn yozing!"); return; }
  const btn = event.target; btn.textContent = '⏳ Yaxshilanmoqda...'; btn.disabled = true;
  try {
    const r = await fetch(`${API}/ai/enhance-note`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ title, content }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message);
    document.getElementById('noteContent').value = d.enhanced;
  } catch (e) { alert('AI xato: ' + e.message); }
  finally { btn.textContent = '✨ AI bilan yaxshilash'; btn.disabled = false; }
}

async function aiEnhanceNote(id) {
  const note = notesList.find(n => n._id === id);
  if (!note) return;
  if (!confirm(`"${note.title}" eslatmasini AI bilan yaxshilash?`)) return;
  try {
    const r = await fetch(`${API}/ai/enhance-note`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ title: note.title, content: note.content }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message);
    const r2 = await fetch(`${API}/notes/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...note, content: d.enhanced, aiEnhanced: true }) });
    const d2 = await r2.json();
    const idx = notesList.findIndex(n => n._id === id);
    if (idx >= 0) notesList[idx] = d2.note;
    renderNotes();
  } catch (e) { alert('AI xato: ' + e.message); }
}

async function deleteNote(id) {
  if (!confirm("Eslatmani o'chirish?")) return;
  try {
    await fetch(`${API}/notes/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    notesList = notesList.filter(n => n._id !== id);
    renderNotes();
  } catch (e) { }
}

// ===== ANALYTICS =====
let xpChartInst, subjectChartInst, resultsChartInst;

function loadAnalytics() {
  const p = getP();
  const xp = totalXP();
  const dc = doneCourses();
  const dt = doneTests();

  // Destroy old charts
  if (xpChartInst) xpChartInst.destroy();
  if (subjectChartInst) subjectChartInst.destroy();
  if (resultsChartInst) resultsChartInst.destroy();

  const chartDefaults = {
    color: '#fff',
    plugins: { legend: { labels: { color: '#888', font: { size: 12 } } } },
    scales: { x: { ticks: { color: '#888' }, grid: { color: 'rgba(255,255,255,.05)' } }, y: { ticks: { color: '#888' }, grid: { color: 'rgba(255,255,255,.05)' } } }
  };

  const xpCanvas = document.getElementById('xpChart');
  const subCanvas = document.getElementById('subjectChart');
  if (!xpCanvas || !subCanvas) return;

  // XP by course
  const courseLabels = COURSES.map(c => c.cat.split(' ').slice(1).join(' '));
  const courseXPs = COURSES.map(c => (getCP(c.id).xp || 0));
  xpChartInst = new Chart(xpCanvas, {
    type: 'bar',
    data: {
      labels: courseLabels,
      datasets: [{ label: 'Ball', data: courseXPs, backgroundColor: ['rgba(0,255,136,.6)', 'rgba(255,0,255,.6)', 'rgba(0,200,255,.6)', 'rgba(255,200,0,.6)', 'rgba(255,100,100,.6)', 'rgba(150,100,255,.6)'], borderRadius: 8 }]
    },
    options: { ...chartDefaults, plugins: { ...chartDefaults.plugins, title: { display: false } } }
  });

  // Subject progress doughnut
  const doneArr = COURSES.map(c => getCP(c.id).done?.length || 0);
  const totalArr = COURSES.map(c => c.lessons.length);
  const progressPct = doneArr.map((d, i) => Math.round(d / totalArr[i] * 100));
  subjectChartInst = new Chart(document.getElementById('subjectChart'), {
    type: 'radar',
    data: {
      labels: courseLabels,
      datasets: [{
        label: 'Progress (%)', data: progressPct,
        backgroundColor: 'rgba(0,255,136,.15)', borderColor: '#00ff88',
        pointBackgroundColor: '#ff00ff', pointBorderColor: '#fff', pointRadius: 5
      }]
    },
    options: {
      color: '#fff',
      scales: { r: { ticks: { color: '#666', backdropColor: 'transparent' }, grid: { color: 'rgba(255,255,255,.08)' }, angleLines: { color: 'rgba(255,255,255,.08)' }, pointLabels: { color: '#888', font: { size: 11 } } } },
      plugins: { legend: { labels: { color: '#888' } } }
    }
  });

  // Results pie
  resultsChartInst = new Chart(document.getElementById('resultsChart'), {
    type: 'doughnut',
    data: {
      labels: ['Tugatilgan kurslar', 'Qolgan kurslar', "O'tilgan testlar"],
      datasets: [{ data: [dc, 6 - dc, dt], backgroundColor: ['rgba(0,255,136,.7)', 'rgba(255,255,255,.1)', 'rgba(255,0,255,.7)'], borderColor: ['#00ff88', '#222', '#ff00ff'], borderWidth: 2 }]
    },
    options: { plugins: { legend: { labels: { color: '#888' } } }, cutout: '65%' }
  });

  loadAIFeedback();
}

async function loadAIFeedback() {
  const el = document.getElementById('aiFeedback');
  if (!el) return;
  el.textContent = '🤖 AI maslahat tayyorlanmoqda...';
  try {
    const r = await fetch(`${API}/ai/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ xp: totalXP(), level: calcLevel(totalXP()), coursesCompleted: doneCourses(), testsCompleted: doneTests() }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.message);
    el.textContent = d.feedback;
  } catch (e) { el.textContent = '❌ ' + e.message; }
}

// ===== VOICE CHAT (WORKS ON ALL BROWSERS & HEADPHONES VIA WHISPER + FALLBACK) =====
let recognition = null, isRecording = false, chatMediaRec = null, chatMediaStream = null, chatAudioChunks = [];

async function toggleVoice() {
  if (isRecording) { stopVoice(); return; }
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== 'undefined') {
    try {
      const wantRaw = localStorage.getItem('edubot_headphone_mode') === '1';
      const micId = localStorage.getItem('edubot_mic_id') || '';
      const audioCfg = wantRaw
        ? { echoCancellation: false, noiseSuppression: false, autoGainControl: true }
        : { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      if (micId) audioCfg.deviceId = { ideal: micId };
      chatMediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioCfg }).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const mime = candidates.find(m => MediaRecorder.isTypeSupported(m)) || '';
      chatAudioChunks = [];
      chatMediaRec = mime ? new MediaRecorder(chatMediaStream, { mimeType: mime }) : new MediaRecorder(chatMediaStream);
      isRecording = true;
      document.getElementById('voiceBtn')?.classList.add('recording');
      const stEl = document.getElementById('voiceStatus');
      if (stEl) stEl.textContent = '🔴 Gapiring... (to‘xtatish uchun yana bosing)';
      chatMediaRec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chatAudioChunks.push(e.data); };
      chatMediaRec.onstop = async () => {
        const blob = new Blob(chatAudioChunks, { type: (chatMediaRec && chatMediaRec.mimeType) || 'audio/webm' });
        chatAudioChunks = [];
        try { chatMediaStream && chatMediaStream.getTracks().forEach(t => t.stop()); } catch (e) {}
        chatMediaStream = null;
        if (blob.size < 1400) { if (stEl) stEl.textContent = ''; return; }
        if (stEl) stEl.textContent = '✨ Matnga o‘girilmoqda...';
        try {
          const langParam = currentLang === 'en' ? 'en' : currentLang === 'de' ? 'de' : 'auto';
          const res = await fetch(`/api/ai/deutsch-transcribe?lang=${langParam}`, {
            method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob
          });
          const data = await res.json();
          if (data && data.text) {
            const inp = document.getElementById('chatInput');
            if (inp) inp.value = data.text;
            if (stEl) stEl.textContent = '';
            setTimeout(() => sendMsg(), 120);
          } else {
            if (stEl) stEl.textContent = '⚠️ Ovoz eshitilmadi';
          }
        } catch (err) {
          if (stEl) stEl.textContent = '❌ Xato: ' + err.message;
        }
      };
      chatMediaRec.start(250);
      setTimeout(() => { if (isRecording && chatMediaRec && chatMediaRec.state === 'recording') stopVoice(); }, 15000);
      return;
    } catch (_) {}
  }
  if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
    alert("Mikrofonga ruxsat berilmadi yoki brauzer qo'llab-quvvatlamaydi!");
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SpeechRec();
  recognition.lang = currentLang === 'en' ? 'en-US' : currentLang === 'de' ? 'de-DE' : 'uz-UZ';
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.onstart = () => {
    isRecording = true;
    document.getElementById('voiceBtn')?.classList.add('recording');
    const st = document.getElementById('voiceStatus');
    if (st) st.textContent = '🔴 Tinglayapman... (gapiring)';
  };
  recognition.onresult = (e) => {
    const transcript = Array.from(e.results).map(r => r[0].transcript).join('');
    document.getElementById('chatInput').value = transcript;
    if (e.results[e.results.length - 1].isFinal) {
      stopVoice();
      setTimeout(() => sendMsg(), 300);
    }
  };
  recognition.onerror = (e) => { stopVoice(); const st = document.getElementById('voiceStatus'); if (st) st.textContent = '❌ Xato: ' + e.error; };
  recognition.onend = () => stopVoice();
  recognition.start();
}

function stopVoice() {
  isRecording = false;
  document.getElementById('voiceBtn')?.classList.remove('recording');
  const st = document.getElementById('voiceStatus');
  if (chatMediaRec && chatMediaRec.state !== 'inactive') {
    try { chatMediaRec.stop(); } catch (e) {}
    return;
  }
  if (st) st.textContent = '';
  try { recognition?.stop(); } catch (e) { }
}

// AI javobni ovoz bilan o'qish (Haqiqiy O'zbekcha Neural Ovoz)
let chatAudioEl = null;
let chatAudioBlobUrl = null;
function speakText(text) {
  if (chatAudioEl) {
    try { chatAudioEl.pause(); chatAudioEl.currentTime = 0; } catch (e) {}
    chatAudioEl = null;
  }
  if (chatAudioBlobUrl) {
    try { URL.revokeObjectURL(chatAudioBlobUrl); } catch (e) {}
    chatAudioBlobUrl = null;
  }
  let clean = String(text || '')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9]*(?:\s+[^<>]*)?\/?>/g, ' ')
    .replace(/([A-Za-z])`([A-Za-z])/g, "$1'$2")
    .replace(/[*_#`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return;

  if (clean.length > 1200) {
    const cut = clean.slice(0, 1200);
    const lastEnd = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'));
    clean = (lastEnd > 300 ? cut.slice(0, lastEnd + 1) : cut).trim();
  }

  const voice = 'uz-UZ-MadinaNeural';
  try {
    if (encodeURIComponent(clean).length <= 900) {
      const audio = new Audio(`/api/ai/tts?text=${encodeURIComponent(clean)}&voice=${voice}&v=4`);
      chatAudioEl = audio;
      audio.play().catch(e => {
        console.warn('Chat audio playback notice:', e.message);
      });
    } else {
      fetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, voice })
      })
        .then(r => {
          if (!r.ok) throw new Error('TTS HTTP ' + r.status);
          return r.blob();
        })
        .then(blob => {
          chatAudioBlobUrl = URL.createObjectURL(blob);
          const audio = new Audio(chatAudioBlobUrl);
          chatAudioEl = audio;
          audio.onended = () => {
            if (chatAudioBlobUrl) {
              URL.revokeObjectURL(chatAudioBlobUrl);
              chatAudioBlobUrl = null;
            }
          };
          return audio.play();
        })
        .catch(e => console.warn('Chat audio playback notice:', e.message));
    }
  } catch (e) {
    console.warn('Chat audio error:', e.message);
  }
}

// Patch sendMsg to also speak reply
const _origSendMsg = sendMsg;

// ===== VIDEO DARSLAR PAGE =====
// Har bir kursdan 5 mavzu x 5 video = 25 ta video
const VIDEO_LIBRARY = {
  1: { // MATEMATIKA
    name: '⚡ Matematika', color: '#00ff88',
    topics: [
      {
        title: 'Tenglamalar', videos: [
          { id: 'NybHckSEQBI', title: 'Chiziqli tenglamalar asoslari', dur: '12:30' },
          { id: 'i7idZfS8t8w', title: 'Kvadrat tenglamalar', dur: '15:20' },
          { id: 'vl9o33r57dA', title: 'Tengsizliklar', dur: '11:45' },
          { id: 'Qyd_v3HGgEc', title: 'Absolyut qiymat', dur: '09:50' },
          { id: 'MKV_mMmvf2E', title: 'Parametrli tenglamalar', dur: '18:00' }
        ]
      },
      {
        title: 'Algebra', videos: [
          { id: '4Qd3BFaQ_g4', title: "Ko'paytirish formulalari", dur: '14:10' },
          { id: '5QjgoBkFPug', title: "Algebraik kasrlar", dur: '13:25' },
          { id: 'yTgNqL2Dnas', title: "Ko'phadlar", dur: '10:40' },
          { id: 'WsQQvHm4lSw', title: 'Ildiz va darajalar', dur: '16:55' },
          { id: 'rmtahGsHqwg', title: 'Logarifm asoslari', dur: '20:15' }
        ]
      },
      {
        title: 'Geometriya', videos: [
          { id: '9RdyDkXlm-E', title: 'Uchburchaklar teoremasi', dur: '11:30' },
          { id: 'RCXAqLR4Kh8', title: 'Pifagor teoremasi', dur: '08:45' },
          { id: 'kW1M0m5YWUE', title: 'Aylana va sfera', dur: '13:20' },
          { id: '3E3JcxwYbTs', title: 'Trapetsiya va parallelogramm', dur: '12:00' },
          { id: 'GwSkfVXEwOs', title: 'Koordinatalar sistemasi', dur: '15:10' }
        ]
      },
      {
        title: 'Trigonometriya', videos: [
          { id: 'pMtNrfMEqj4', title: 'Sinus va kosinus', dur: '17:30' },
          { id: 'g3O2kHcjAzg', title: 'Trigonometrik identikliklar', dur: '14:50' },
          { id: 'Dsf6ADwJ66E', title: 'Tangens va kotangens', dur: '11:20' },
          { id: 'mHiepAHbWKg', title: 'Trigonometrik tenglamalar', dur: '19:40' },
          { id: 'OmJ-4B-mS-Y', title: "Qo'shish formulalari", dur: '16:15' }
        ]
      },
      {
        title: 'Statistika', videos: [
          { id: 'SzZ6GpcfoQY', title: "O'rtacha qiymat va mediana", dur: '10:20' },
          { id: 'uhxtUt_-GyM', title: 'Ehtimollik asoslari', dur: '13:45' },
          { id: 'GHefus9f56s', title: 'Kombinatorika', dur: '12:30' },
          { id: 'kyjlB5jpFCM', title: 'Grafik va diagrammalar', dur: '09:55' },
          { id: 'fAwgHXnWwDc', title: 'Matematik induksiya', dur: '18:20' }
        ]
      }
    ]
  },
  2: { // INGLIZ TILI
    name: '🇬🇧 Ingliz tili', color: '#00ccff',
    topics: [
      {
        title: 'Grammar', videos: [
          { id: 'MJeOZ3UfBf8', title: 'Present Tenses to\'liq', dur: '16:00' },
          { id: 'oqb-pSGE49I', title: 'Past Tenses', dur: '14:30' },
          { id: 'OmqLLpVZEZM', title: 'Future Tenses', dur: '12:45' },
          { id: 'FSJkXECmH3A', title: 'Modal verbs', dur: '11:20' },
          { id: '_eEPHGqKTiA', title: 'Passive Voice', dur: '15:10' }
        ]
      },
      {
        title: 'Vocabulary', videos: [
          { id: 'V5kKRF1-4KE', title: '500 ta muhim so\'z', dur: '22:00' },
          { id: 'hDEWfFWG7I8', title: 'Business ingliz tili', dur: '18:30' },
          { id: 'XR3tOfKelBA', title: 'Academic so\'z boyligi', dur: '19:50' },
          { id: 'q-R0D6B7PtI', title: 'Idiomalar va frazeologizmlar', dur: '14:20' },
          { id: 'fT8Gd9g-wGc', title: 'Kundalik suhbat so\'zlari', dur: '11:40' }
        ]
      },
      {
        title: 'Speaking', videos: [
          { id: 'HsI98TGPKKE', title: 'Talaffuz asoslari', dur: '13:15' },
          { id: 'kLmVputq88c', title: 'Inglizcha gapirish texnikasi', dur: '20:00' },
          { id: 'yHXve4_yX3A', title: 'IELTS Speaking tayyorlov', dur: '25:30' },
          { id: 'RzFBaonEM-o', title: 'Debate va munozara', dur: '17:40' },
          { id: 'Fxm4dBKTiMQ', title: 'Prezentatsiya inglizcha', dur: '16:00' }
        ]
      },
      {
        title: 'Writing', videos: [
          { id: 'v-MXGurtBvY', title: 'Essay yozish', dur: '18:20' },
          { id: '6M4YktByTxQ', title: 'Email yozish', dur: '12:10' },
          { id: 'ZROnNbBM1U8', title: 'Report yozish', dur: '14:55' },
          { id: 'L0BY_GOX4U8', title: 'Story yozish', dur: '13:30' },
          { id: 'gIM1ykGNF4Q', title: 'CV va cover letter', dur: '16:45' }
        ]
      },
      {
        title: 'IELTS/CEFR', videos: [
          { id: 'vU1jXRLrGfY', title: 'IELTS Reading strategiyasi', dur: '21:00' },
          { id: 'c5WxNHtT-jU', title: 'IELTS Listening mashqlari', dur: '19:30' },
          { id: 'zI5l-sJbYgs', title: 'B2 darajasiga tayyorlov', dur: '23:15' },
          { id: '5sOq9VKMRJQ', title: 'C1 Advanced grammatika', dur: '20:40' },
          { id: 'KG5gGGVdQEQ', title: 'IELTS band 7+ strategiya', dur: '28:00' }
        ]
      }
    ]
  },
  3: { // FIZIKA
    name: '⚛️ Fizika', color: '#ff00ff',
    topics: [
      {
        title: 'Mexanika', videos: [
          { id: 'ZM8ECpBuQYE', title: "Newton qonunlari", dur: '14:20' },
          { id: 'gqhvGHraMlo', title: "Harakat kinematikasi", dur: '12:50' },
          { id: '3E3JcxwYbTs', title: "Energiya va ish", dur: '11:30' },
          { id: 'kpxx2m1xwbI', title: "Tortishish kuchi", dur: '13:45' },
          { id: 'dRpbJDLnV3o', title: "Mayatnik va tebranish", dur: '15:20' }
        ]
      },
      {
        title: 'Termodinamika', videos: [
          { id: 'wTGVHLyV9sU', title: "Gaz qonunlari", dur: '16:10' },
          { id: 'AMBtQfHi3wk', title: "Issiqlik sig'imi", dur: '13:25' },
          { id: 'fAmxB_MZmHs', title: "Termodinamika qonunlari", dur: '18:00' },
          { id: 'l6mVKtBnMXE', title: "Ideal gaz modeli", dur: '12:40' },
          { id: 'FVZL7cHKf1k', title: "Issiqlik o'tkazuvchanlik", dur: '14:55' }
        ]
      },
      {
        title: 'Elektr', videos: [
          { id: 'mc979OhitAg', title: "Elektr zaryadi", dur: '11:30' },
          { id: 'hhJXuFQ7K1c', title: "Ohm qonuni", dur: '13:15' },
          { id: 'x1-SibwIPM4', title: "Kondensatorlar", dur: '15:40' },
          { id: 'F52spB0RKDE', title: "Elektr sxemalar", dur: '17:20' },
          { id: 'E8Bv-5zAopw', title: "Magnit maydon", dur: '14:00' }
        ]
      },
      {
        title: 'Optika', videos: [
          { id: 'DKlFGImBM2I', title: "Yorug'lik qaytishi", dur: '12:45' },
          { id: 'uXzLhMYfkPM', title: "Sinish qonuni", dur: '11:20' },
          { id: 'vIFbCpSkqJs', title: "Linzalar va ko'zgu", dur: '16:10' },
          { id: 'eXMiHkS0Hio', title: "Difraksiya va interferensiya", dur: '18:30' },
          { id: 'VBSt_6YWKRY', title: "Spektr va rangli yorug'lik", dur: '13:50' }
        ]
      },
      {
        title: 'Kvant fizika', videos: [
          { id: 'p7bzE1E5PMY', title: "Fotoeffekt", dur: '14:20' },
          { id: 'GulXY7wYXhY', title: "Atom tuzilishi", dur: '16:45' },
          { id: 'O0DQVeAkWqU', title: "Radioaktivlik", dur: '15:30' },
          { id: 'skbQBn3cBmI', title: "Yadro reaksiyalari", dur: '19:00' },
          { id: 'zNVQfWC_evg', title: "Nisbiylik nazariyasi", dur: '22:15' }
        ]
      }
    ]
  },
  4: { // KIMYO
    name: '🧪 Kimyo', color: '#ffc800',
    topics: [
      {
        title: 'Organik kimyo', videos: [
          { id: 'M3GXlk8WM34', title: "Uglevodorodlar asoslari", dur: '14:30' },
          { id: 'VFaFUxHB2GM', title: "Alkanlar va alkenlar", dur: '13:20' },
          { id: 'nGO_XEwZCFU', title: "Spirtlar va kislotalar", dur: '15:45' },
          { id: 'KBkBxhDxSmE', title: "Esterifikatsiya", dur: '12:10' },
          { id: 'gm-JXp6DGKQ', title: "Polimer moddalar", dur: '16:55' }
        ]
      },
      {
        title: 'Anorganik kimyo', videos: [
          { id: 'bTN-6VPe8cA', title: "Davriy sistema", dur: '17:20' },
          { id: 'JQbgmkuRBg4', title: "Oksid va gidroksidlar", dur: '13:40' },
          { id: 'XpuIcYMUFjM', title: "Tuz va kislotalar", dur: '14:55' },
          { id: 'LT_5kGGa8A4', title: "Metall va metallmaslar", dur: '11:30' },
          { id: 'WpZf_VnGPP4', title: "Asos va kislota-asos", dur: '15:10' }
        ]
      },
      {
        title: 'Kimyoviy reaksiyalar', videos: [
          { id: 'SjQmDpYSxj4', title: "Reaksiya turlari", dur: '12:25' },
          { id: 'vl9o33r57dA', title: "Oksidlanish-qaytarilish", dur: '16:40' },
          { id: 'Hm1jVprMHqM', title: "Reaksiya tezligi", dur: '14:15' },
          { id: 'nrEBoPfr07U', title: "Kimyoviy muvozanat", dur: '18:30' },
          { id: 'qBYTW1NKDLU', title: "Elektroliz", dur: '13:50' }
        ]
      },
      {
        title: 'Atom tuzilishi', videos: [
          { id: 'GulXY7wYXhY', title: "Atom va elektron", dur: '15:20' },
          { id: 'VMFqnMVJBww', title: "Kimyoviy bog'lanish", dur: '17:00' },
          { id: 'Bj3dSMnmEmQ', title: "Orbital va valentlik", dur: '13:45' },
          { id: '7rECM0VXgIM', title: "Mol va massa hisoblash", dur: '12:30' },
          { id: 'GX_ValmtZv8', title: "Kimyoviy formula", dur: '11:15' }
        ]
      },
      {
        title: 'Amaliy kimyo', videos: [
          { id: 'dC1GpxVYNPY', title: "Laboratoriya xavfsizligi", dur: '10:40' },
          { id: 'XWSN6ODXYQA', title: "Titrlash usuli", dur: '14:20' },
          { id: 'GhG6FnkDhpg', title: "Kimyoviy tahlil", dur: '16:10' },
          { id: 'K3C3MJRSVKQ', title: "Molyar massa hisoblash", dur: '13:30' },
          { id: 'BNqHFUE4sJk', title: "Eritmalar tayyorlash", dur: '11:55' }
        ]
      }
    ]
  },
  5: { // TARIX
    name: '📜 Tarix', color: '#ff6688',
    topics: [
      {
        title: "O'rta Osiyo qadim tarixi", videos: [
          { id: 'xuCn8ux2gbs', title: "Qadimgi O'rta Osiyo davlatlari", dur: '16:30' },
          { id: 'nRLMiHLDhsE', title: "Ahamoniylar imperiyasi", dur: '14:20' },
          { id: 'Xh7X5XADWPA', title: "Buyuk Ipak yo'li", dur: '18:45' },
          { id: 'VsDMaQ3f4Lk', title: "Kushon podsholigi", dur: '13:10' },
          { id: 'FifZxqnPTxY', title: "Eftaliylar va Turk xoqonligi", dur: '15:55' }
        ]
      },
      {
        title: 'Somoniylar va Qoraxoniylar', videos: [
          { id: 'GsPDpuNwVUM', title: "Somoniylar sulolasi", dur: '17:20' },
          { id: 'YQkl-MiiV9s', title: "Al-Farg'oniy va ilm", dur: '12:40' },
          { id: 'cqpKNpTHGEE', title: "Ibn Sino hayoti", dur: '14:30' },
          { id: 'tKDGBMJRJ1M', title: "Beruniy va astronomiya", dur: '16:00' },
          { id: 'jHzIo-B2-Vs', title: "Qoraxoniylar davlati", dur: '13:45' }
        ]
      },
      {
        title: "Mo'g'ul bosqini va Temuriylar", videos: [
          { id: '93RR8K3EVYM', title: "Chingizxon va bosqin", dur: '19:30' },
          { id: 'yCVkIPMgEWk', title: "Amir Temur tarixi", dur: '22:00' },
          { id: 'Q5MBhxVAqrU', title: "Samarqand — oltin davr", dur: '15:20' },
          { id: '0oc3R7vxWTM', title: "Ulug'bek astronomiyasi", dur: '14:10' },
          { id: 'wBbXnGPAXpY', title: "Bobur va Boburiylar", dur: '17:40' }
        ]
      },
      {
        title: 'Xonliklar davri (XVI-XIX asr)', videos: [
          { id: 'gy-Ljm2MqUY', title: "Buxoro amirligining shakllanishi", dur: '13:50' },
          { id: 'eXJtjV7ZoiQ', title: "Xiva xonligi", dur: '12:30' },
          { id: 'TLaVfqIDgCU', title: "Qo'qon xonligi", dur: '14:20' },
          { id: 'nZg5N56JBHI', title: "Rossiya bosib olishi", dur: '16:45' },
          { id: 'tYhp-Wt6mdc', title: "Jadidchilik harakati", dur: '18:10' }
        ]
      },
      {
        title: "O'zbekiston mustaqilligi", videos: [
          { id: 'sEn3UZG3IAI', title: "Sovet davri O'zbekistoni", dur: '17:00' },
          { id: 'txr-gU97A-g', title: "1991 — Mustaqillik", dur: '14:30' },
          { id: 'kFJl-lPumz0', title: "Birinchi Prezident — I. Karimov", dur: '15:20' },
          { id: '27MnbR3GNRY', title: "Yangi O'zbekiston islohatlari", dur: '13:40' },
          { id: 'mMz5Y3vdEL0', title: "2030 — Rivojlanish strategiyasi", dur: '16:55' }
        ]
      }
    ]
  },
  6: { // DASTURLASH
    name: '💻 Dasturlash (Python)', color: '#818cf8',
    topics: [
      {
        title: "Python asoslari", videos: [
          { id: 'rfscVS0vtbw', title: "O'zgaruvchilar va ma'lumot turlari", dur: '14:20' },
          { id: 'ZdEMg_M2Bkk', title: "Shart operatorlari if/else", dur: '12:30' },
          { id: 'D0Da3cV6oYo', title: "Tsikllar for va while", dur: '15:45' },
          { id: 'bQPt25gtrR4', title: "Funksiyalar", dur: '13:10' },
          { id: 'Ef1O-9OJjVk', title: "Modullar va kutubxonalar", dur: '11:50' }
        ]
      },
      {
        title: "Ma'lumot tuzilmalari", videos: [
          { id: 'W8KRzm-HUcc', title: "Ro'yxatlar (lists)", dur: '13:40' },
          { id: 'daefaLgNkw0', title: "Lug'atlar (dictionaries)", dur: '14:55' },
          { id: 'W3Lnbfq6tKk', title: "To'plamlar (sets)", dur: '12:20' },
          { id: 'MZZSMaEAC2g', title: "Kortejlar (tuples)", dur: '11:15' },
          { id: 'MugtyyueDi0', title: "Stack va Queue", dur: '16:30' }
        ]
      },
      {
        title: "OOP (Obyektga yo'naltirilgan)", videos: [
          { id: 'ZDa-Z5JzLYM', title: "Klaslar va obyektlar", dur: '17:20' },
          { id: 'Ej_02ICOIgs', title: "Meros olish (Inheritance)", dur: '15:40' },
          { id: 'q2SGW2VgwAM', title: "Polimorfizm", dur: '14:10' },
          { id: 'pTB0EiLXUC8', title: "Kapsulatsiya", dur: '13:25' },
          { id: 'rJJKE8U1W3c', title: "Magic metodlar", dur: '16:00' }
        ]
      },
      {
        title: "Fayl va Ma'lumotlar bazasi", videos: [
          { id: 'aequTxGQ4do', title: "Fayl bilan ishlash", dur: '12:45' },
          { id: '6c8fQuOHVnA', title: "JSON va CSV", dur: '13:30' },
          { id: 'byHcYRpMgI4', title: "SQLite bilan ishlash", dur: '18:20' },
          { id: 'pd-0G0MigUA', title: "API so'rovlari (requests)", dur: '15:50' },
          { id: '6cpqR2_DQMA', title: "Fayllarni tozalash (pandas)", dur: '20:10' }
        ]
      },
      {
        title: "Web va loyihalar", videos: [
          { id: 'dam0GPOAvVI', title: "Flask bilan web dastur", dur: '22:30' },
          { id: 'Z1RJmh_OqeA', title: "Django kirish", dur: '25:00' },
          { id: 'zt51fHN1GCc', title: "Web scraping (BeautifulSoup)", dur: '17:40' },
          { id: 'ZGUdKhGbgzw', title: "Git va GitHub", dur: '14:20' },
          { id: 'kqtD5dpn9C8', title: "Yakuniy loyiha — bot yaratish", dur: '28:15' }
        ]
      }
    ]
  }
};

let activeVideoCourse = null;
let activeVideoTopic = 0;

function loadVideos() {
  const content = document.getElementById('videoPageContent');
  const courseIds = Object.keys(VIDEO_LIBRARY);
  activeVideoCourse = activeVideoCourse || courseIds[0];

  const courseTabsHtml = courseIds.map(id => {
    const vl = VIDEO_LIBRARY[id];
    const isActive = id === activeVideoCourse;
    return `<button onclick="switchVideoCourse('${id}')" style="padding:10px 18px;border-radius:30px;border:1.5px solid ${isActive ? vl.color : 'rgba(255,255,255,.1)'};background:${isActive ? vl.color + '22' : 'transparent'};color:${isActive ? vl.color : '#888'};font-weight:${isActive ? '700' : '400'};font-size:.85rem;cursor:pointer;transition:.2s">${vl.name}</button>`;
  }).join('');

  const vl = VIDEO_LIBRARY[activeVideoCourse];
  const topicTabsHtml = vl.topics.map((t, i) => {
    const isActive = i === activeVideoTopic;
    return `<button onclick="switchVideoTopic(${i})" style="padding:8px 16px;border-radius:20px;border:1px solid ${isActive ? vl.color : 'rgba(255,255,255,.08)'};background:${isActive ? vl.color + '18' : 'transparent'};color:${isActive ? vl.color : '#666'};font-size:.82rem;cursor:pointer;transition:.2s">${t.title}</button>`;
  }).join('');

  const topic = vl.topics[activeVideoTopic];
  const videosHtml = topic.videos.map((v, idx) => `
        <div style="background:rgba(15,15,25,.95);border:1.5px solid ${vl.color}22;border-radius:16px;overflow:hidden;transition:.25s;cursor:pointer" onmouseover="this.style.borderColor='${vl.color}55'" onmouseout="this.style.borderColor='${vl.color}22'">
          <div class="video-wrap">
            <iframe src="https://www.youtube.com/embed/${v.id}?rel=0&modestbranding=1" allowfullscreen loading="lazy"></iframe>
          </div>
          <div style="padding:14px 16px">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
              <span style="background:${vl.color}22;color:${vl.color};font-size:.7rem;font-weight:700;padding:3px 8px;border-radius:20px">${idx + 1}/${topic.videos.length}</span>
              <span style="color:#555;font-size:.75rem">⏱ ${v.dur}</span>
            </div>
            <div style="font-weight:600;font-size:.9rem;color:#e2e8f0;line-height:1.4">${v.title}</div>
            <div style="color:#555;font-size:.78rem;margin-top:4px">${topic.title}</div>
          </div>
        </div>`).join('');

  const totalVideos = vl.topics.reduce((s, t) => s + t.videos.length, 0);

  content.innerHTML = `
        <div style="margin-bottom:20px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
            <span style="color:#888;font-size:.85rem">📚 Kursni tanlang:</span>
            <span style="color:${vl.color};font-size:.82rem;font-weight:600">Jami: ${totalVideos} ta video</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:10px">${courseTabsHtml}</div>
        </div>

        <div style="background:rgba(15,15,25,.9);border:1.5px solid ${vl.color}33;border-radius:20px;padding:20px;margin-bottom:24px">
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
            <div style="font-size:1.8rem">${vl.name.split(' ')[0]}</div>
            <div>
              <div style="font-weight:700;color:${vl.color};font-size:1.1rem">${vl.name.substring(2)}</div>
              <div style="color:#666;font-size:.8rem">${vl.topics.length} ta mavzu • ${totalVideos} ta video dars</div>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px">${topicTabsHtml}</div>
        </div>

        <div style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between">
          <h3 style="color:#e2e8f0;font-size:1rem;font-weight:700">📹 ${topic.title} — ${topic.videos.length} ta video</h3>
          <span style="color:#555;font-size:.8rem">Mavzu ${activeVideoTopic + 1}/${vl.topics.length}</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:18px">
          ${videosHtml}
        </div>`;
}

function switchVideoCourse(id) {
  activeVideoCourse = id;
  activeVideoTopic = 0;
  loadVideos();
}

function switchVideoTopic(idx) {
  activeVideoTopic = idx;
  loadVideos();
}

// ===== MENING XATOLARIM: DYNAMIC AI WHITEBOARD & OBSIDIAN STUDIO =====

function generateMistakeLesson(m) {
  if (!m) return null;
  const q = (m.question || '').trim();
  const options = m.options || [];
  const correctOpt = options[m.correctAns] !== undefined ? String(options[m.correctAns]).trim() : '';
  const userOpt = options[m.userAns] !== undefined ? String(options[m.userAns]).trim() : '';
  const explanation = (m.explanation || '').trim();
  const lesson = (m.lessonName || 'Mavzu tahlili').trim();
  const course = (m.courseName || 'Bilimlar tahlili').trim();

  // 1. Distance between coordinates on number line: A(3) va B(7) orasidagi masofa
  const distMatch = q.match(/([A-Za-zА-Яа-я])\s*\(\s*(-?\d+(?:[.,]\d+)?)\s*\).*?([A-Za-zА-Яа-я])\s*\(\s*(-?\d+(?:[.,]\d+)?)\s*\).*?masofa/i) ||
                    q.match(/masofa.*?([A-Za-zА-Яа-я])\s*\(\s*(-?\d+(?:[.,]\d+)?)\s*\).*?([A-Za-zА-Яа-я])\s*\(\s*(-?\d+(?:[.,]\d+)?)\s*\)/i);
  if (distMatch) {
    const p1Name = distMatch[1].toUpperCase();
    const p1Val = parseFloat(distMatch[2].replace(',', '.'));
    const p2Name = distMatch[3].toUpperCase();
    const p2Val = parseFloat(distMatch[4].replace(',', '.'));
    const distCalc = Math.abs(p2Val - p1Val);
    const bigVal = Math.max(p1Val, p2Val);
    const smallVal = Math.min(p1Val, p2Val);

    return {
      topic: q,
      title: `${lesson}: Koordinatalar orasidagi masofa`,
      subject: course,
      boardType: 'equation',
      steps: [
        {
          step: 1,
          totalSteps: 3,
          stepTitle: "1-qadam: Masala sharti va modellashtirish",
          speech: `Diqqat bilan tahlil qilamiz. Masala shartiga ko'ra sonlar nurida ikkita nuqta berilgan: ${p1Name} nuqtaning koordinatasi ${p1Val} ga, ${p2Name} nuqtaning koordinatasi ${p2Val} ga teng. Bizdan ushbu ikki nuqta orasidagi masofani topish talab qilinmoqda. Masofani topish uchun har doim katta koordinatadan kichik koordinatani ayirish kerak.`,
          subtitle: `Shart: ${p1Name}(${p1Val}) va ${p2Name}(${p2Val}) orasidagi masofani aniqlash.`,
          boardType: 'equation',
          lines: [
            { label: 'Masala sharti:', text: q, highlight: true },
            { label: 'Nuqtalar o\'rni:', text: `${p1Name} nuqta = ${p1Val},  ${p2Name} nuqta = ${p2Val}` },
            { label: 'Masofa formulasi:', text: `d = |${p2Name} - ${p1Name}| = ${bigVal} - ${smallVal}`, highlight: true }
          ]
        },
        {
          step: 2,
          totalSteps: 3,
          stepTitle: "2-qadam: Aniq hisoblash va geometrik isbot",
          speech: `Formulaga sonlarni qo'yib hisoblaymiz: ${bigVal} dan ${smallVal} ni ayirsak, ${distCalc} birlik hosil bo'ladi. Sonlar nurida ${smallVal} dan ${bigVal} gacha aynan ${distCalc} ta birlik kesma masofa bor. Demak, masofa ${distCalc} ga teng bo'ladi.`,
          subtitle: `Hisoblash: d = ${bigVal} - ${smallVal} = ${distCalc} birlik.`,
          boardType: 'equation',
          lines: [
            { label: 'Hisoblash formulasi:', text: `d = ${bigVal} - ${smallVal}`, highlight: true },
            { label: 'Matematik yechim:', text: `d = ${bigVal} - ${smallVal} = ${distCalc} birlik kesma` },
            { label: 'Geometrik isbot:', text: `Sonlar nurida ${smallVal} dan ${bigVal} gacha aynan ${distCalc} ta birlik qadam mavjud` },
            { label: "To'g'ri natija:", text: `${correctOpt || distCalc} ✅`, type: 'result' }
          ]
        },
        {
          step: 3,
          totalSteps: 3,
          stepTitle: "3-qadam: Xato tahlili va to'g'ri xulosa",
          speech: `Endi yo'l qo'yilgan xatoni ko'rib chiqamiz. Siz ${userOpt} variantini tanlagansiz. ${userOpt} soni bu nuqtaning koordinatasi, masofa emas! Masofa esa koordinatalar farqi, ya'ni ${bigVal} ayirilgan ${smallVal} teng ${distCalc} bo'ladi. Shuning uchun to'g'ri javob ${correctOpt || distCalc}.`,
          subtitle: `Xulosa: Siz ${userOpt} tanladingiz. To'g'ri masofa: ${distCalc} ✅`,
          boardType: 'equation',
          lines: [
            { label: 'Sizning javobingiz:', text: `❌ ${userOpt} (Noto'g'ri tanlov)`, type: 'wrong' },
            { label: 'Xato sababi:', text: `${userOpt} — bu nuqtaning koordinatasi, masofa emas! Masofa farq orqali topiladi: ${bigVal} - ${smallVal} = ${distCalc}` },
            { label: "To'g'ri yechim:", text: `✅ To'g'ri javob: ${correctOpt || distCalc} (Nuqtalar orasidagi masofa)`, type: 'result' }
          ],
          resultBox: `Masofa: d = ${bigVal} - ${smallVal} = ${distCalc} birlik ✅`
        }
      ]
    };
  }

  // 2. Place values: 5060 sonidagi mingliklar raqami / 7004 sonidagi yuzliklar raqami:
  const placeMatch = q.match(/(\d+)\s*(?:soni(?:da|dagi|ning)?|da|dagi|ning)\s*(birliklar|birlik|o['`’ʻʼ]nliklar|o['`’ʻʼ]nlik|onliklar|yuzliklar|yuzlik|mingliklar|minglik|o['`’ʻʼ]n\s*mingliklar|yuz\s*mingliklar|millionlar)\s*(?:xonasi\s*)?(?:raqami|soni)?/i);
  if (placeMatch) {
    const numStr = placeMatch[1];
    const placeWord = placeMatch[2].replace(/[’`ʻʼ]/g, "'").toLowerCase();
    const placeMap = {
      'birliklar': 0, 'birlik': 0,
      "o'nliklar": 1, "o'nlik": 1, "onliklar": 1,
      'yuzliklar': 2, 'yuzlik': 2,
      'mingliklar': 3, 'minglik': 3,
      "o'n mingliklar": 4, "on mingliklar": 4,
      'yuz mingliklar': 5,
      'millionlar': 6
    };
    const placeNames = ['Birlik (1)', "O'nlik (10)", 'Yuzlik (100)', 'Minglik (1000)', "O'n minglik (10 000)", 'Yuz minglik (100 000)', 'Millionlik (1 000 000)'];
    const ordWords = ['birinchi', 'ikkinchi', 'uchinchi', "to'rtinchi", 'beshinchi', 'oltinchi', 'yettinchi'];
    const idx = placeMap[placeWord] !== undefined ? placeMap[placeWord] : 0;
    const revDigits = numStr.split('').reverse();
    const placeDigit = revDigits[idx] !== undefined ? revDigits[idx] : '0';
    const expandedStr = revDigits.map((d, i) => `${d}·${Math.pow(10, i)}`).reverse().join(' + ');
    const rtlOrderStr = revDigits.map((d, i) => `${d} (${placeNames[i] || `${i + 1}-o'rin`})`).join(' ← ');
    const exLen = Math.max(numStr.length, idx + 1);
    const makeUniqueSample = (targetDigit, pool) => {
      const targetLeftIdx = exLen - 1 - idx;
      const filtered = pool.filter(d => d !== targetDigit);
      let pi = 0;
      return Array.from({ length: exLen }, (_, pos) => {
        if (pos === targetLeftIdx) return String(targetDigit);
        let d = filtered[pi++ % filtered.length];
        if (pos === 0 && d === 0) d = 9;
        return String(d);
      }).join('');
    };
    const ex1D = placeDigit !== '7' ? 7 : 8;
    const ex2D = placeDigit !== '4' ? 4 : 6;
    const ex1 = makeUniqueSample(ex1D, [3, 2, 1, 5, 9, 6, 8]);
    const ex2 = makeUniqueSample(ex2D, [9, 8, 5, 2, 1, 3, 0]);
    const posOrd = `${idx + 1}-o'rinda (${ordWords[idx] || `${idx + 1}-o'rinda`})`;

    return {
      topic: q,
      title: `${lesson}: Xona birliklari (${numStr})`,
      subject: course,
      boardType: 'equation',
      steps: [
        {
          step: 1,
          totalSteps: 3,
          stepTitle: "1-qadam: Oltin qoida va xonalar tartibi",
          speech: `Assalomu alaykum! Keling, «${numStr}» sonidagi ${placeWord} xonasi raqamini juda oson va aniq qilib topamiz. Yodda tuting: butun sonlarda xonalar har doim o'ngdan chapga qarab sanaladi — 1-birlik, 2-o'nlik, 3-yuzlik, 4-minglik! Demak, ${placeWord} xonasi o'ngdan ${posOrd} turadi.`,
          subtitle: `O'ngdan sanaymiz: 1-birlik, 2-o'nlik, 3-yuzlik, 4-minglik.`,
          boardType: 'equation',
          lines: [
            { label: 'Savol:', text: q, highlight: true },
            { label: 'Oltin qoida:', text: `Xonalar o'ngdan sanaladi: ${placeWord} = o'ngdan ${idx + 1}-o'rin`, highlight: true },
            { label: 'Berilgan son:', text: `${numStr} (${numStr.length} xonali natural son)` }
          ]
        },
        {
          step: 2,
          totalSteps: 3,
          stepTitle: "2-qadam: Aniq yechish va o'xshash misollar",
          speech: `Endi «${numStr}» sonini o'ngdan chapga sanaymiz: ${revDigits.map((d, i) => `o'ngdan ${ordWords[i] || `${i + 1}-o'rinda`} ${d} — ${placeNames[i] || 'xona'}`).join(', ')}. Yozma yoyilmasi: ${numStr} = ${expandedStr}. Demak, ${placeWord} xonasi raqami aniq ${placeDigit}! O'xshash misollar: ${ex1} sonida o'ngdan ${idx + 1}-o'rinda ${ex1D} turibdi, javobi ${ex1D}; ${ex2} sonida esa o'ngdan ${idx + 1}-o'rinda ${ex2D} turibdi, javobi ${ex2D}.`,
          subtitle: `${numStr} = ${expandedStr} → ${placeWord} = ${placeDigit}`,
          boardType: 'equation',
          lines: [
            { label: "O'ngdan sanash:", text: rtlOrderStr, highlight: true },
            { label: 'Xona yoyilmasi:', text: `${numStr} = ${expandedStr} → ${placeWord} = ${placeDigit}` },
            { label: "1-o'xshash misol:", text: `${ex1} → o'ngdan ${idx + 1}-o'rin = ${ex1D}` },
            { label: "2-o'xshash misol:", text: `${ex2} → o'ngdan ${idx + 1}-o'rin = ${ex2D}` }
          ]
        },
        {
          step: 3,
          totalSteps: 3,
          stepTitle: "3-qadam: Xato tahlili, tekshirish va belgilash",
          speech: `Endi xatoingizni tekshiramiz: siz «${userOpt}» variantini belgilagansiz. Bu boshqa xonaning raqami. ${numStr} sonida o'ngdan ${idx + 1}-o'rinda (${placeWord}da) aynan ${placeDigit} turibdi. Shuning uchun to'g'ri javob — ${correctOpt || placeDigit}!`,
          subtitle: `Belgilash kerak: ✅ ${correctOpt || placeDigit}`,
          boardType: 'equation',
          lines: [
            { label: 'Siz belgilagan (xato):', text: `❌ ${userOpt} (Boshqa xonaning raqami)`, type: 'wrong' },
            { label: 'Tekshirish:', text: `${numStr} = ${expandedStr} → ${idx + 1}-o'rin = ${placeDigit} ✅` },
            { label: 'Belgilash kerak:', text: `✅ ${correctOpt || placeDigit}`, type: 'result' }
          ],
          resultBox: `🎯 Shuni belgilang: ${correctOpt || placeDigit} ✅`
        }
      ]
    };
  }

  // 3. Scale / Unit / Division problems (e.g. 25 kg bo'lsa, 4 ta bo'linma necha kg)
  const scaleMatch = q.match(/(?:bo['`’]linma\s*qiymati|1\s*ta\s*bo['`’]linma|har\s*bir\s*bo['`’]linma)\s*(?:bo['`’]lsa,?\s*)?(\d+(?:[.,]\d+)?)\s*([a-zA-Zа-яА-Я%ўқғҳЎҚҒҲ']+)?/i);
  const countMatch = q.match(/(\d+)\s*ta\s*bo['`’]linma/i);

  if (scaleMatch && countMatch) {
    const unitVal = parseFloat(scaleMatch[1].replace(',', '.'));
    const unitMeasure = (scaleMatch[2] || 'birlik').trim();
    const countVal = parseInt(countMatch[1], 10);
    const totalCalc = unitVal * countVal;
    const userValMatch = userOpt.match(/(\d+(?:[.,]\d+)?)/);
    const userVal = userValMatch ? parseFloat(userValMatch[1].replace(',', '.')) : 0;
    const impliedUserCount = unitVal > 0 ? Math.round(userVal / unitVal) : 0;

    return {
      topic: q,
      title: `${lesson}: Shkala va o'lchov tahlili`,
      subject: course,
      boardType: 'equation',
      steps: [
        {
          step: 1,
          totalSteps: 3,
          stepTitle: "1-qadam: Masala sharti va modellashtirish",
          speech: `Diqqat bilan tahlil qilamiz. Masala shartiga ko'ra, shkalaning bitta bo'linma qiymati ${unitVal} ${unitMeasure} ga teng. Bizdan ${countVal} ta bo'linmaning umumiy kattaligini topish talab qilinmoqda.`,
          subtitle: `Shart: 1 bo'linma = ${unitVal} ${unitMeasure}. Topish kerak: ${countVal} ta bo'linma umumiy qiymati.`,
          boardType: 'equation',
          lines: [
            { label: 'Masala sharti:', text: q, highlight: true },
            { label: 'Berilgan parametr:', text: `1 ta bo'linma = ${unitVal} ${unitMeasure}` },
            { label: 'Talab etiladi:', text: `${countVal} ta bo'linmaning umumiy qiymati = ?` },
            { label: 'Asosiy qoida:', text: "Umumiy qiymat = Bo'linma qiymati × Bo'linmalar soni", highlight: true }
          ]
        },
        {
          step: 2,
          totalSteps: 3,
          stepTitle: "2-qadam: Matematik yechim va hisoblash",
          speech: `Umumiy qiymatni hisoblash uchun bitta bo'linma o'lchovini bo'linmalar soniga ko'paytiramiz: ${unitVal} ko'paytirilgan ${countVal} barobar ${totalCalc} ${unitMeasure}. Demak, to'g'ri natija ${totalCalc} ${unitMeasure}.`,
          subtitle: `Hisoblash: ${unitVal} × ${countVal} = ${totalCalc} ${unitMeasure}.`,
          boardType: 'equation',
          lines: [
            { label: 'Formula:', text: `M = q × n  (bu yerda q = ${unitVal}, n = ${countVal})`, highlight: true },
            { label: 'Hisoblash:', text: `${unitVal} ${unitMeasure} × ${countVal} = ${totalCalc} ${unitMeasure}` },
            { label: "To'g'ri natija:", text: `${correctOpt || `${totalCalc} ${unitMeasure}`}`, type: 'result' }
          ]
        },
        {
          step: 3,
          totalSteps: 3,
          stepTitle: "3-qadam: Xato tahlili va to'g'ri xulosa",
          speech: `Endi yo'l qo'yilgan xatoga e'tibor qarating. Siz ${userOpt} variantini belgilagansiz. ${userVal ? `${userVal} ${unitMeasure} bu faqat ${impliedUserCount} ta bo'linma hisobi, ya'ni ${unitVal} ko'paytirilgan ${impliedUserCount}. Masalada esa aynan ${countVal} ta bo'linma so'ralgan edi!` : 'Bu noto\'g\'ri hisob.'} Shuning uchun to'g'ri javob aynan ${correctOpt || `${totalCalc} ${unitMeasure}`}.`,
          subtitle: `Xato tahlili: Siz ${userOpt} tanladingiz. To'g'ri javob: ${correctOpt || `${totalCalc} ${unitMeasure}`}.`,
          boardType: 'equation',
          lines: [
            { label: 'Sizning tanlovingiz:', text: `❌ ${userOpt} (Noto'g'ri hisoblangan)`, type: 'wrong' },
            { label: 'Xato sababi:', text: impliedUserCount ? `${userVal} ${unitMeasure} bu ${impliedUserCount} ta bo'linma qiymati (masalada ${countVal} ta so'ralgan)` : "Hisoblashda yoki shartni o'qishda adashilgan" },
            { label: "To'g'ri xulosa:", text: `✅ To'g'ri javob: ${correctOpt || `${totalCalc} ${unitMeasure}`}`, type: 'result' }
          ],
          resultBox: `To'g'ri yechim: ${correctOpt || `${totalCalc} ${unitMeasure}`} ✅`
        }
      ]
    };
  }

  // 4. Temperature / Value increase or decrease (e.g. Termometr 36°C... Harorat 2° oshsa)
  const tempMatch = q.match(/(\d+(?:[.,]\d+)?)\s*(?:°C|°|gradus)?.*?(oshsa|ortsa|pasaysa|kamaysa)\s*(\d+(?:[.,]\d+)?)/i) ||
                    q.match(/(\d+(?:[.,]\d+)?)\s*(?:°C|°|gradus)?.*?(\d+(?:[.,]\d+)?)\s*(?:°|gradus)?\s*(oshsa|ortsa|pasaysa|kamaysa)/i);
  if (tempMatch) {
    const val1 = parseFloat(tempMatch[1].replace(',', '.'));
    const isInc = /oshsa|ortsa/i.test(tempMatch[2] || tempMatch[3]);
    const val2 = parseFloat((tempMatch[3] || tempMatch[2]).replace(',', '.'));
    const resVal = isInc ? (val1 + val2) : (val1 - val2);
    const opSign = isInc ? '+' : '-';
    const opWord = isInc ? "qo'shamiz" : "ayiramiz";

    return {
      topic: q,
      title: `${lesson}: O'lchov o'zgarishi tahlili`,
      subject: course,
      boardType: 'equation',
      steps: [
        {
          step: 1,
          totalSteps: 3,
          stepTitle: "1-qadam: Shart va o'zgarish yo'nalishi",
          speech: `Masala shartiga ko'ra dastlabki qiymat ${val1} ga teng. Qiymat ${val2} ga ${isInc ? 'oshmoqda' : 'kamaymoqda'}. Shuning uchun ${isInc ? "qo'shish" : "ayirish"} amalini qo'llaymiz.`,
          subtitle: `Dastlabki: ${val1}. O'zgarish: ${isInc ? '+' : '-'}${val2}.`,
          boardType: 'equation',
          lines: [
            { label: 'Masala sharti:', text: q, highlight: true },
            { label: 'Dastlabki qiymat:', text: `${val1}` },
            { label: 'Amal qoidasi:', text: `${isInc ? 'Oshganda qo\'shiladi' : 'Kamayganda ayiriladi'}: T = ${val1} ${opSign} ${val2}`, highlight: true }
          ]
        },
        {
          step: 2,
          totalSteps: 3,
          stepTitle: "2-qadam: Matematik hisoblash",
          speech: `Dastlabki qiymatga o'zgarishni ${opWord}: ${val1} ${opSign} ${val2} barobar ${resVal}. Demak, to'g'ri natija ${resVal}.`,
          subtitle: `Hisoblash: ${val1} ${opSign} ${val2} = ${resVal}.`,
          boardType: 'equation',
          lines: [
            { label: 'Hisoblash formulasi:', text: `${val1} ${opSign} ${val2}`, highlight: true },
            { label: 'Natija:', text: `${val1} ${opSign} ${val2} = ${resVal}` },
            { label: "To'g'ri yechim:", text: `${correctOpt || resVal} ✅`, type: 'result' }
          ]
        },
        {
          step: 3,
          totalSteps: 3,
          stepTitle: "3-qadam: Xato tahlili va to'g'ri xulosa",
          speech: `Siz ${userOpt} variantini tanlagansiz. To'g'ri hisob-kitob bo'yicha ${val1} ${opSign} ${val2} = ${resVal} bo'ladi. To'g'ri javob ${correctOpt || resVal}.`,
          subtitle: `Xulosa: ❌ ${userOpt}  ➜  ✅ ${correctOpt || resVal}`,
          boardType: 'equation',
          lines: [
            { label: 'Sizning javobingiz:', text: `❌ ${userOpt} (Noto'g'ri hisob)`, type: 'wrong' },
            { label: 'Xato sababi:', text: `Hisoblash amali noto'g'ri bajarilgan` },
            { label: "To'g'ri xulosa:", text: `✅ To'g'ri javob: ${correctOpt || resVal}`, type: 'result' }
          ],
          resultBox: `Natija: ${correctOpt || resVal} ✅`
        }
      ]
    };
  }

  // 5. Universal Numbers Relation Discoverer:
  // Extracts numbers from question and sees if any standard arithmetic produces the correct answer!
  const qNums = (q.match(/\d+(?:[.,]\d+)?/g) || []).map(s => parseFloat(s.replace(',', '.')));
  const ansNumMatch = correctOpt.match(/\d+(?:[.,]\d+)?/);
  const ansNum = ansNumMatch ? parseFloat(ansNumMatch[0].replace(',', '.')) : null;

  if (qNums.length >= 2 && ansNum !== null) {
    const n1 = qNums[0];
    const n2 = qNums[1];
    let matchedOp = null;
    let mathFormula = '';
    let mathExplain = '';

    if (Math.abs((Math.max(n1, n2) - Math.min(n1, n2)) - ansNum) < 0.001) {
      const big = Math.max(n1, n2);
      const small = Math.min(n1, n2);
      matchedOp = 'sub';
      mathFormula = `${big} - ${small} = ${ansNum}`;
      mathExplain = `Katta sondan kichik sonni ayiramiz: ${big} - ${small} = ${ansNum}`;
    } else if (Math.abs((n1 + n2) - ansNum) < 0.001) {
      matchedOp = 'add';
      mathFormula = `${n1} + ${n2} = ${ansNum}`;
      mathExplain = `Ikkala sonni qo'shamiz: ${n1} + ${n2} = ${ansNum}`;
    } else if (Math.abs((n1 * n2) - ansNum) < 0.001) {
      matchedOp = 'mul';
      mathFormula = `${n1} × ${n2} = ${ansNum}`;
      mathExplain = `Ko'paytirish amalini bajaramiz: ${n1} × ${n2} = ${ansNum}`;
    } else if (n2 !== 0 && Math.abs((n1 / n2) - ansNum) < 0.001) {
      matchedOp = 'div';
      mathFormula = `${n1} ÷ ${n2} = ${ansNum}`;
      mathExplain = `Bo'lish amalini bajaramiz: ${n1} ÷ ${n2} = ${ansNum}`;
    } else if (n1 !== 0 && Math.abs((n2 / n1) - ansNum) < 0.001) {
      matchedOp = 'div';
      mathFormula = `${n2} ÷ ${n1} = ${ansNum}`;
      mathExplain = `Bo'lish amalini bajaramiz: ${n2} ÷ ${n1} = ${ansNum}`;
    }

    if (matchedOp) {
      return {
        topic: q,
        title: `${lesson}: Aniq matematik hisob va isbot`,
        subject: course,
        boardType: 'equation',
        steps: [
          {
            step: 1,
            totalSteps: 3,
            stepTitle: "1-qadam: Masala sharti va kattaliklar",
            speech: `Masala shartini tahlil qilamiz. Berilgan sonlar: ${n1} va ${n2}. Savol shartiga ko'ra ushbu qiymatlar ustida matematik amal bajarish talab qilinadi.`,
            subtitle: `Berilgan sonlar: ${n1} va ${n2}.`,
            boardType: 'equation',
            lines: [
              { label: 'Masala sharti:', text: q, highlight: true },
              { label: 'Berilgan sonlar:', text: `${n1} va ${n2}` },
              { label: 'Amal turi:', text: mathExplain, highlight: true }
            ]
          },
          {
            step: 2,
            totalSteps: 3,
            stepTitle: "2-qadam: Aniq hisoblash va yechim",
            speech: `Matematik qoidaga muvofiq hisoblaymiz: ${mathExplain}. Demak, to'g'ri natija ${ansNum}.`,
            subtitle: `Hisoblash: ${mathFormula}.`,
            boardType: 'equation',
            lines: [
              { label: 'Hisoblash formulasi:', text: mathFormula, highlight: true },
              { label: 'Hisob jarayoni:', text: mathExplain },
              { label: "To'g'ri natija:", text: `${correctOpt || ansNum} ✅`, type: 'result' }
            ]
          },
          {
            step: 3,
            totalSteps: 3,
            stepTitle: "3-qadam: Xato tahlili va to'g'ri xulosa",
            speech: `Siz ${userOpt} variantini tanlagansiz. To'g'ri yechim ${mathFormula} orqali topiladi. Shuning uchun to'g'ri javob ${correctOpt || ansNum}.`,
            subtitle: `Xulosa: ❌ ${userOpt}  ➜  ✅ ${correctOpt || ansNum}`,
            boardType: 'equation',
            lines: [
              { label: 'Sizning javobingiz:', text: `❌ ${userOpt} (Noto'g'ri)`, type: 'wrong' },
              { label: 'Xato sababi:', text: `Hisoblash amali to'g'ri bajarilmagan. To'g'ri amal: ${mathFormula}` },
              { label: "To'g'ri yechim:", text: `✅ To'g'ri javob: ${correctOpt || ansNum}`, type: 'result' }
            ],
            resultBox: `Natija: ${mathFormula} ✅`
          }
        ]
      };
    }
  }

  // 6. Direct equations (e.g. 2x+5=15, 12 * 8 = ?, sqrt, etc.)
  const hasFormulaLook = /[=+\-*/^√]/.test(q) && (/\d/.test(q) || /[xyz]/i.test(q));
  if (hasFormulaLook) {
    const cleanExp = (explanation || '').replace(/[*#_]/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      topic: q,
      title: `${lesson}: Aniq matematik tahlil`,
      subject: course,
      boardType: 'equation',
      steps: [
        {
          step: 1,
          totalSteps: 3,
          stepTitle: "1-qadam: Masala sharti va tahlil",
          speech: `Ushbu matematik ifodani diqqat bilan tahlil qilamiz. Masala shartiga ko'ra berilgan qiymatlar va undagi asosiy qonuniyatni belgilab olamiz.`,
          subtitle: `Shart: ${q}`,
          boardType: 'equation',
          lines: [
            { label: 'Masala:', text: q, highlight: true },
            { label: 'Mavzu:', text: `${course} • ${lesson}` },
            { label: 'Asosiy maqsad:', text: "Noma'lum qiymat yoki to'g'ri amallar ketma-ketligini aniqlash" }
          ]
        },
        {
          step: 2,
          totalSteps: 3,
          stepTitle: "2-qadam: Bosqichma-bosqich yechish",
          speech: `Qoidaga muvofiq amallarni bajaramiz. ${cleanExp ? cleanExp.slice(0, 160) : `Hisoblash natijasida to'g'ri natija ${correctOpt} ekani aniqlanadi.`}`,
          subtitle: `Yechim: ${cleanExp ? cleanExp.slice(0, 100) : `To'g'ri natija: ${correctOpt}`}`,
          boardType: 'equation',
          lines: [
            { label: 'Yechish qoidasi:', text: cleanExp ? (cleanExp.length > 70 ? cleanExp.slice(0, 68) + '...' : cleanExp) : "Matematik qoidaga muvofiq amallar tartibi", highlight: true },
            { label: "To'g'ri natija:", text: `${correctOpt}`, type: 'result' }
          ]
        },
        {
          step: 3,
          totalSteps: 3,
          stepTitle: "3-qadam: Xato tahlili va yakuniy xulosa",
          speech: `Xatolik tahlili: Siz ${userOpt} variantini tanlagansiz. Bu hisoblash yoki amallar tartibida noaniqlik tufayli yuzaga kelgan. To'g'ri javob esa aynan ${correctOpt} hisoblanadi.`,
          subtitle: `Xulosa: Noto'g'ri javob ${userOpt} ➜ To'g'ri javob: ${correctOpt} ✅`,
          boardType: 'equation',
          lines: [
            { label: 'Siz belgilagan (xato):', text: `❌ ${userOpt}`, type: 'wrong' },
            { label: 'Xato sababi:', text: "Hisoblash yoki amallar tartibida adashilgan" },
            { label: 'Belgilash kerak:', text: `✅ ${correctOpt}`, type: 'result' }
          ],
          resultBox: `🎯 Shuni belgilang: ${correctOpt} ✅`
        }
      ]
    };
  }

  // 7. Conceptual / Definitions (e.g. Termometrdagi shkala nima o'lchaydi?)
  const cleanExp = (explanation || '').replace(/[*#_]/g, ' ').replace(/\s+/g, ' ').trim();
  const ruleExplanation = cleanExp || `${lesson}: to'g'ri javob — ${correctOpt}.`;

  return {
    topic: q,
    title: `${lesson}: Sodda va aniq tushuntirish`,
    subject: course,
    boardType: 'equation',
    steps: [
      {
        step: 1,
        totalSteps: 3,
        stepTitle: "1-qadam: Savol nimani so'rayapti?",
        speech: `Keling, bu savolni juda oddiy qilib tushunib olamiz. Savolda: ${q.slice(0, 120)} deb so'ralgan.`,
        subtitle: `Savol: ${q}`,
        boardType: 'equation',
        lines: [
          { label: 'Savol:', text: q, highlight: true },
          { label: "Mavzu:", text: `${course} • ${lesson}` },
          { label: 'Oddiy qoida:', text: `${correctOpt} — savol shartiga mos javob` }
        ]
      },
      {
        step: 2,
        totalSteps: 3,
        stepTitle: "2-qadam: Aniq tushuntirish va yechim",
        speech: `Oddiy qoida shuki: ${ruleExplanation.slice(0, 160)}. Shuning uchun aynan ${correctOpt} javobi to'g'ri keladi.`,
        subtitle: `To'g'ri javob — ${correctOpt}`,
        boardType: 'equation',
        lines: [
          { label: 'Asosiy tushuncha:', text: ruleExplanation, highlight: true },
          { label: 'Belgilash kerak:', text: `${correctOpt} ✅`, type: 'result' }
        ]
      },
      {
        step: 3,
        totalSteps: 3,
        stepTitle: "3-qadam: Qaysi javobni belgilash kerak?",
        speech: `Taqqoslaymiz: siz ${userOpt} ni belgilagansiz, lekin u noto'g'ri. Bunday savollarda har doim ${correctOpt} ni belgilash kerak!`,
        subtitle: `Belgilash kerak: ✅ ${correctOpt}`,
        boardType: 'equation',
        lines: [
          { label: 'Siz belgilagan (xato):', text: `❌ ${userOpt}`, type: 'wrong' },
          { label: 'Sababi:', text: `${userOpt} bu savol shartiga to'g'ri kelmaydi` },
          { label: 'Belgilash kerak:', text: `✅ ${correctOpt}`, type: 'result' }
        ],
        resultBox: `🎯 Shuni belgilang: ${correctOpt} ✅`
      }
    ]
  };
}

window.explainMistakeOnWhiteboard = function(mistakeId) {
  const mistakes = window.currentLoadedMistakes || [];
  const m = mistakes.find(x => String(x._id) === String(mistakeId));
  if (!m) {
    alert("Xato ma'lumotlari topilmadi!");
    return;
  }

  const localLesson = generateMistakeLesson(m);
  if (!localLesson) return;

  window.whiteboardOriginPage = 'mistakes';

  if (typeof showPage === 'function') {
    showPage('chat');
  }
  if (typeof window.setChatMode === 'function') {
    window.setChatMode('whiteboard', true);
  }

  const backBtnText = document.getElementById('whiteboardBackBtnText');
  if (backBtnText) {
    backBtnText.innerText = "← Xatolarga Qaytish";
  }

  // Show loading screen and wait cleanly for Python-verified AI (fallback to localLesson if > 11s)
  if (typeof window.showWhiteboardLoading === 'function') {
    window.showWhiteboardLoading(m.question || m.lessonName, `${m.lessonName || 'Xato tahlili'}: Tayyorlanmoqda...`);
  }

  let settled = false;
  const fallbackTimer = setTimeout(() => {
    if (!settled) {
      settled = true;
      if (typeof window.loadWhiteboardLessonDirectly === 'function') {
        window.loadWhiteboardLessonDirectly(localLesson);
      }
    }
  }, 11000);

  const userAnsText = m.options && m.options[m.userAns] !== undefined ? String(m.options[m.userAns]) : '';
  const correctAnsText = m.options && m.options[m.correctAns] !== undefined ? String(m.options[m.correctAns]) : '';

  fetch('/api/ai/solve-mistake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: m.question,
      userAns: userAnsText,
      correctAns: correctAnsText,
      options: m.options || [],
      explanation: m.explanation || '',
      courseName: m.courseName || '',
      lessonName: m.lessonName || ''
    })
  })
  .then(res => res.json())
  .then(data => {
    if (data && data.success && data.plan && data.plan.steps && data.plan.steps.length) {
      if (!settled) {
        clearTimeout(fallbackTimer);
        settled = true;
        if (typeof window.loadWhiteboardLessonDirectly === 'function') {
          window.loadWhiteboardLessonDirectly(data.plan);
        }
      } else if (typeof window.upgradeWhiteboardLesson === 'function') {
        window.upgradeWhiteboardLesson(data.plan);
      }
    } else if (!settled) {
      clearTimeout(fallbackTimer);
      settled = true;
      if (typeof window.loadWhiteboardLessonDirectly === 'function') {
        window.loadWhiteboardLessonDirectly(localLesson);
      }
    }
  })
  .catch(err => {
    console.log('AI mistake solver fallback:', err);
    if (!settled) {
      clearTimeout(fallbackTimer);
      settled = true;
      if (typeof window.loadWhiteboardLessonDirectly === 'function') {
        window.loadWhiteboardLessonDirectly(localLesson);
      }
    }
  });
};

window.toggleQuickExplanation = function(mistakeId) {
  const el = document.getElementById(`quickExp_${mistakeId}`);
  if (el) {
    el.style.display = el.style.display === 'none' ? 'block' : 'none';
  }
};

async function loadMistakes() {
  const el = document.getElementById('mistakes');
  if (!el) return;
  let container = document.getElementById('mistakesContent');
  if (!container) {
    const oldStatic = el.querySelector('div:not(.page-header)');
    if (oldStatic) oldStatic.remove();
    container = document.createElement('div');
    container.id = 'mistakesContent';
    el.appendChild(container);
  }
  container.innerHTML = `
    <div style="text-align:center;padding:80px 20px;color:var(--text3)">
      <div class="spinner" style="width:48px;height:48px;border-top-color:#f43f5e;margin:0 auto 20px"></div>
      <div style="font-weight:800;letter-spacing:1.5px;color:#cbd5e1">XATOLAR TAHLIL QILINMOQDA...</div>
    </div>`;

  if (!token) {
    container.innerHTML = `
      <div class="glass" style="padding:60px 20px;text-align:center;border:2px dashed rgba(244,63,94,0.3);max-width:600px;margin:40px auto;border-radius:24px">
        <div style="font-size:3.5rem;margin-bottom:20px">🔐</div>
        <div style="font-weight:900;font-size:1.4rem;margin-bottom:10px;color:#fff">TIZIMGA KIRISH TALAB ETILADI</div>
        <p style="color:var(--text3);line-height:1.6">Xatolaringiz ustida ishlash va AI doskadan foydalanish uchun tizimga kiring.</p>
      </div>`;
    return;
  }

  try {
    const r = await fetch(`${API}/mistakes`, { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json();
    const mistakes = (d.mistakes || []).filter(mistake => {
      const courseId = Number(mistake.courseId || mistake.course);
      const courseLabel = `${mistake.courseName || ''} ${mistake.lessonName || ''}`.toLowerCase();
      return [7, 8].includes(courseId) || /deutsch|german|nemis|english|ingliz/.test(courseLabel);
    });
    window.currentLoadedMistakes = mistakes;

    if (!mistakes.length) {
      container.innerHTML = `
        <div class="mistakes-container" style="max-width:540px;margin:40px auto 20px">
          <div style="background:linear-gradient(145deg,rgba(255,255,255,0.03) 0%,rgba(255,255,255,0.01) 100%);border:1px solid rgba(255,255,255,0.08);border-radius:24px;padding:36px 28px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:14px;box-shadow:0 16px 40px -10px rgba(0,0,0,0.6);backdrop-filter:blur(16px)">
            <div style="width:58px;height:58px;border-radius:18px;background:radial-gradient(circle at 30% 30%,rgba(16,185,129,0.25) 0%,rgba(13,19,35,0.85) 100%);border:1px solid rgba(16,185,129,0.4);display:flex;align-items:center;justify-content:center;box-shadow:inset 0 1px 1px rgba(255,255,255,0.35),0 10px 24px -4px rgba(16,185,129,0.35)">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                <polyline points="22 4 12 14.01 9 11.01"/>
              </svg>
            </div>
            <div>
              <div style="font-size:1.35rem;font-weight:950;color:#f8fafc;letter-spacing:-0.5px;margin-bottom:6px">Xatolar Yo'q</div>
              <p style="font-size:0.86rem;color:#94a3b8;font-weight:600;margin:0">Barcha savollar to'g'ri ishlangan.</p>
            </div>
            <button class="dash-mode-pill active" style="margin-top:6px;padding:9px 22px;cursor:pointer;font-weight:800;font-size:0.82rem;display:inline-flex;align-items:center;gap:8px" onclick="showPage('courses')">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
              <span>Kurslarga o'tish</span>
            </button>
          </div>
        </div>`;
      return;
    }

    const grouped = {};
    mistakes.forEach(m => {
      if (!grouped[m.courseName]) grouped[m.courseName] = [];
      grouped[m.courseName].push(m);
    });

    const totalCount = mistakes.length;
    const courseCount = Object.keys(grouped).length;

    let html = `
      <div class="mistakes-container">
        <!-- ULTRA-PRO OBSIDIAN HERO -->
        <div class="mistakes-pro-hero">
          <div class="mistakes-hero-content">
            <div class="mistakes-badge">
              <span class="pulse-dot-red"></span>
              <span>AI ANALITIKA & XATOLAR AUDITI</span>
            </div>
            <h1 class="mistakes-title">Mening Xatolarim & AI Tahlil Markazi</h1>
            <p class="mistakes-desc">O'quv testlarida yuzaga kelgan noaniqliklarni Sun'iy Intellekt doskasida bosqichma-bosqich, professional darajada tahlil qiling va bilimlaringizdagi bo'shliqlarni 100% yoping.</p>
          </div>
          <div class="mistakes-hero-action">
            <button onclick="clearAllMistakes()" class="mistakes-clear-all-btn">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
              <span>Hammasini Tozalash</span>
            </button>
          </div>
        </div>

        <!-- 3 LUXURY OBSIDIAN METRIC CARDS -->
        <div class="mistakes-metric-grid">
          <div class="mistakes-metric-card">
            <div class="mistakes-metric-icon" style="background:rgba(244,63,94,0.12);border:1px solid rgba(244,63,94,0.3);color:#fb7185">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><line x1="22" y1="12" x2="18" y2="12"></line><line x1="6" y1="12" x2="2" y2="12"></line><line x1="12" y1="6" x2="12" y2="2"></line><line x1="12" y1="22" x2="12" y2="18"></line></svg>
            </div>
            <div>
              <div class="mistakes-metric-lbl">Tahlilga Tayyor Xatolar</div>
              <div class="mistakes-metric-val" style="color:#fb7185">${totalCount} ta</div>
              <div class="mistakes-metric-sub">Doskada chuqur o'rganish tavsiya etiladi</div>
            </div>
          </div>

          <div class="mistakes-metric-card">
            <div class="mistakes-metric-icon" style="background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.3);color:#fbbf24">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg>
            </div>
            <div>
              <div class="mistakes-metric-lbl">Qamrab Olingan Kurslar</div>
              <div class="mistakes-metric-val" style="color:#fbbf24">${courseCount} ta fan</div>
              <div class="mistakes-metric-sub">Mavzular bo'yicha saralangan</div>
            </div>
          </div>

          <div class="mistakes-metric-card">
            <div class="mistakes-metric-icon" style="background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.3);color:#818cf8">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"></path></svg>
            </div>
            <div>
              <div class="mistakes-metric-lbl">AI Ustoz Tizimi</div>
              <div class="mistakes-metric-val" style="font-size:1.4rem;color:#a5b4fc">Interaktiv Doska</div>
              <div class="mistakes-metric-sub">Ovozli & qadamma-qadam tushuntirish</div>
            </div>
          </div>
        </div>`;

    Object.entries(grouped).forEach(([courseName, ms]) => {
      html += `
        <div class="mistakes-group-header">
          <div class="mistakes-group-title">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f43f5e" stroke-width="2.5"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
            <span>${courseName}</span>
          </div>
          <div class="mistakes-group-badge">${ms.length} TA MASALA</div>
          <div class="mistakes-group-line"></div>
        </div>

        <div class="mistakes-cards-list">
          ${ms.map((m) => {
            const date = new Date(m.createdAt);
            const dateStr = `${date.getDate().toString().padStart(2, '0')}.${(date.getMonth() + 1).toString().padStart(2, '0')} | ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;

            return `
              <div class="pro-mistake-card" id="card_${m._id}">
                <!-- CARD TOPBAR -->
                <div class="pro-mistake-topbar">
                  <div class="pro-mistake-meta">
                    <span class="pro-mistake-tag">${m.lessonName || 'Mavzu'}</span>
                    <span class="pro-mistake-time">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                      ${dateStr}
                    </span>
                    <span style="background:rgba(239,68,68,0.12);color:#fca5a5;font-size:0.72rem;font-weight:800;padding:4px 10px;border-radius:6px;border:1px solid rgba(239,68,68,0.25)">⚠️ TAHLIL KUTILMOQDA</span>
                  </div>
                  <button onclick="deleteMistake('${m._id}', this)" class="pro-mistake-del-btn" title="Xatoni ro'yxatdan o'chirish">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                  </button>
                </div>

                <!-- QUESTION ROW -->
                <div class="pro-mistake-question">
                  <div class="pro-mistake-q-badge">?</div>
                  <div class="pro-mistake-q-text">${m.question}</div>
                </div>

                <!-- OPTIONS GRID -->
                <div class="pro-mistake-options">
                  ${(m.options || []).map((opt, oi) => {
                    const isCorrect = oi === m.correctAns;
                    const isWrong = oi === m.userAns && oi !== m.correctAns;
                    const cls = isCorrect ? 'correct' : isWrong ? 'wrong' : 'neutral';

                    return `
                      <div class="pro-mistake-opt ${cls}">
                        <div class="pro-opt-indicator" style="${isCorrect ? 'background:rgba(16,185,129,0.2);color:#10b981;border:1.5px solid #10b981' : isWrong ? 'background:rgba(239,68,68,0.2);color:#ef4444;border:1.5px solid #ef4444' : 'background:rgba(255,255,255,0.05);color:#64748b;border:1px solid rgba(255,255,255,0.1)'}">
                          ${isCorrect ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>` : isWrong ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>` : `<span style="font-size:0.75rem;font-weight:700">${String.fromCharCode(65 + oi)}</span>`}
                        </div>
                        <div style="flex:1">
                          <div style="font-size:0.7rem;font-weight:800;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:2px;${isCorrect ? 'color:#34d399' : isWrong ? 'color:#f87171' : 'color:#64748b'}">
                            ${isCorrect ? "To'g'ri javob" : isWrong ? "Sizning tanlovingiz" : "Variant"}
                          </div>
                          <div style="font-size:0.95rem;font-weight:700;color:${isCorrect || isWrong ? '#ffffff' : '#cbd5e1'}">${opt}</div>
                        </div>
                      </div>`;
                  }).join('')}
                </div>

                <!-- CARD ACTIONS -->
                <div class="pro-mistake-actions">
                  <button class="wb-explain-hero-btn" onclick="explainMistakeOnWhiteboard('${m._id}')">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="9" y1="21" x2="9" y2="9"></line></svg>
                    <span>🎨 AI Doskada Qadamma-qadam Tushuntirib Ber</span>
                  </button>
                  <button class="wb-text-toggle-btn" onclick="toggleQuickExplanation('${m._id}')">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
                    <span>Qisqa Matnli Izoh</span>
                  </button>
                </div>

                <!-- QUICK EXPLANATION EXPANDABLE BOX -->
                <div id="quickExp_${m._id}" class="pro-quick-explanation-box" style="display:none">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                    <div style="display:flex;align-items:center;gap:8px;color:#818cf8;font-weight:800;font-size:0.88rem">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                      <span>AI XULOSASI & TEZKOR QOIDA</span>
                    </div>
                    <button onclick="toggleQuickExplanation('${m._id}')" style="background:transparent;border:none;color:#64748b;cursor:pointer;padding:4px">✕</button>
                  </div>
                  <div style="color:#cbd5e1;font-size:0.92rem;line-height:1.65">${m.explanation || "Ushbu masala bo'yicha to'liq bosqichma-bosqich yechimni ko'rish uchun yuqoridagi «🎨 AI Doskada Qadamma-qadam Tushuntirib Ber» tugmasini bosing."}</div>
                </div>
              </div>`;
          }).join('')}
        </div>`;
    });

    html += `</div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="glass" style="padding:40px;text-align:center;color:#f87171;border-color:rgba(239,68,68,0.4)">Xatolarni yuklashda muammo yuz berdi: ${err.message}</div>`;
  }
}
async function deleteMistake(id, btn) {
  if (!token) return;
  try {
    await fetch(`${API}/mistakes/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    const card = btn.closest('.pro-mistake-card') || btn.closest('.glass-neon');
    if (card) card.remove();
    loadMistakes();
  } catch (e) { }
}

async function clearAllMistakes() {
  if (!token) return;
  if (!confirm("Barcha xatolarni o'chirishni tasdiqlaysizmi?")) return;
  try {
    await fetch(`${API}/mistakes`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    loadMistakes();
  } catch (e) { }
}

// ===== 1v1 ARENA PRO (DEUTSCH + ENGLISH TOPICS -> js/arena_module.js) =====
function loadBattlePage() {
  const el = document.getElementById('battle');
  if (!el) return;
  let container = document.getElementById('battleContent') || document.getElementById('battlePageContent');
  if (!container) {
    container = document.createElement('div');
    container.id = 'battleContent';
    el.appendChild(container);
  }
  renderBattleLobby(container);
}

function renderBattleLobby(container) {
  const target = container || document.getElementById('battleContent') || document.getElementById('battlePageContent');
  if (!target) return;
  if (typeof renderArenaHub === 'function') {
    renderArenaHub(target);
  }
}

// ===== BADGES SYSTEM =====
// Badges and CourseCard moved to top

async function fetchQuests() {
  const list = document.getElementById('questsList');
  if (!list) return;
  list.innerHTML = '<div style="text-align:center;padding:40px;color:#888;font-size:1.1rem">⏳ Missiyalar yuklanmoqda...</div>';
  try {
    const r = await fetch(`${API}/quests`, { headers: { Authorization: `Bearer ${token}` } });
    const quests = await r.json();
    if (!quests.length) {
      list.innerHTML = '<div style="text-align:center;padding:40px;color:#555">Bugunlik missiyalar topilmadi.</div>';
      return;
    }

    const doneCnt = quests.filter(q => q.isCompleted).length;
    const totalCnt = quests.length;
    const overallPct = Math.round((doneCnt / totalCnt) * 100);

    const counterEl = document.getElementById('questStatusCounter');
    if (counterEl) counterEl.textContent = `${doneCnt} / ${totalCnt} Bajarildi`;
    const barEl = document.getElementById('questOverallBar');
    if (barEl) barEl.style.width = overallPct + '%';

    const questStyles = {
      q1: { icon: '📚', color: '#6366f1', page: 'courses', btnText: "Darsga o'tish" },
      q2: { icon: '🗣️', color: '#00ff88', page: 'aiquiz', btnText: "Til testini boshlash" },
      q3: { icon: '🧠', color: '#00ccff', page: 'chat', btnText: "AI til ustozidan so'rash" },
      q4: { icon: '⚔️', color: '#ff00ff', page: 'battle', btnText: "Jangga kirish" }
    };

    list.innerHTML = quests.map((q, i) => {
      const questKey = String(q._id || q.id || '');
      const qMeta = questStyles[questKey] || (/til/i.test(q.category || q.title || '') && /test/i.test(q.title || '')
        ? questStyles.q2
        : { icon: q.icon || '⚡', color: '#00ccff', page: q.actionPage || 'courses', btnText: 'Bajarish' });
      const isDone = q.isCompleted;
      const pct = isDone ? 100 : 0;

      return `
        <div class="quest-card ${isDone ? 'completed' : ''}" style="border-left:5px solid ${isDone ? '#00ff88' : qMeta.color}">
          <div style="display:flex;align-items:center;gap:20px;flex:1;min-width:0">
            <div style="width:64px;height:64px;border-radius:20px;background:${isDone ? 'rgba(0,255,136,.15)' : qMeta.color + '20'};border:1.5px solid ${isDone ? '#00ff88' : qMeta.color + '50'};display:flex;align-items:center;justify-content:center;font-size:2rem;flex-shrink:0;box-shadow:0 0 20px ${isDone ? 'rgba(0,255,136,.2)' : qMeta.color + '30'}">
              ${isDone ? '✅' : qMeta.icon}
            </div>
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;flex-wrap:wrap">
                <span style="font-size:.75rem;font-weight:900;padding:2px 8px;border-radius:6px;background:${qMeta.color + '20'};color:${qMeta.color};border:1px solid ${qMeta.color + '40'};text-transform:uppercase;letter-spacing:.5px">${q.category || 'Missiya'}</span>
                <span style="color:#ffc800;font-weight:900;font-size:.85rem;display:inline-flex;align-items:center;gap:3px">🏆 +${q.rewardXP} Ball</span>
              </div>
              <h3 style="color:${isDone ? '#00ff88' : '#fff'};margin-bottom:5px;font-size:1.15rem;font-weight:900">${q.title}</h3>
              <p style="color:#94a3b8;font-size:.85rem;line-height:1.4">${q.description}</p>
              
              <div style="display:flex;align-items:center;gap:12px;margin-top:10px">
                <div style="flex:1;max-width:240px;height:7px;background:rgba(255,255,255,.08);border-radius:10px;overflow:hidden">
                  <div style="width:${pct}%;height:100%;background:${isDone ? '#00ff88' : qMeta.color};border-radius:10px;transition:.4s"></div>
                </div>
                <span style="font-size:.78rem;font-weight:800;color:${isDone ? '#00ff88' : '#64748b'}">${isDone ? '1/1 (100%)' : '0/1 (0%)'}</span>
              </div>
            </div>
          </div>

          <div style="flex-shrink:0">
            ${isDone ? `
              <div style="padding:10px 22px;border-radius:14px;background:rgba(0,255,136,.12);border:1.5px solid rgba(0,255,136,.4);color:#00ff88;font-weight:900;font-size:.85rem;display:inline-flex;align-items:center;gap:6px">
                ✓ BAJARILDI
              </div>
            ` : `
              <button class="action-btn-glow" style="min-width:140px" onclick="executeQuest('${q._id}', '${qMeta.page}')">
                <span>${qMeta.btnText}</span>
                <span>➔</span>
              </button>
            `}
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    list.innerHTML = '<div style="color:#ff4444;text-align:center;padding:20px">⚠️ Missiyalarni yuklab bo\'lmadi. Qaytadan urinib ko\'ring.</div>';
  }
}

function executeQuest(id, targetPage) {
  completeQuest(id);
  if (targetPage) {
    setTimeout(() => {
      showPage(targetPage);
    }, 400);
  }
}

async function completeQuest(id) {
  try {
    const r = await fetch(`${API}/quests/complete/${id}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json();
    if (!r.ok) { return; }
    showSuccess(d.message);
    fetchQuests();
    if (d.currentXP !== undefined) {
      if (currentUser) currentUser.xp = d.currentXP;
      updateUI();
    }
  } catch (e) {}
}

async function loadBadges() {
  renderBadges(); // Main page
  const sidebarContainer = document.getElementById('profBadges');
  if (sidebarContainer) {
    const earned = ALL_BADGES.filter(b => b.check());
    sidebarContainer.innerHTML = earned.map(b => `<div class="badge-mini" title="${b.name}">${b.icon}</div>`).join('');
  }
}

function renderBadges() {
  const c = document.getElementById('badgesContent');
  if (!c) return;
  c.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(300px,1fr));gap:20px;margin-top:20px">
      ${ALL_BADGES.map(b => {
    const ok = b.check();
    const rar = b.rarity || 'common';
    const color = rar === 'legendary' ? '#ff00ff' : rar === 'epic' ? '#00ccff' : rar === 'rare' ? '#ffc800' : '#00ff88';
    return `
          <div class="glass" style="padding:24px;opacity:${ok ? 1 : 0.4};filter:${ok ? 'none' : 'grayscale(1)'};border:1.5px solid ${ok ? color : 'rgba(255,255,255,0.05)'};transition:.3s;position:relative;overflow:hidden">
            ${ok ? `<div style="position:absolute;top:-10px;right:-10px;width:40px;height:40px;background:${color};transform:rotate(45deg);opacity:.2"></div>` : ''}
            <div style="display:flex;gap:20px;align-items:center">
              <div style="width:64px;height:64px;border-radius:18px;background:rgba(255,255,255,0.03);display:flex;align-items:center;justify-content:center;font-size:2.2rem;box-shadow:${ok ? '0 0 20px ' + color + '44' : 'none'}">${b.icon}</div>
              <div style="flex:1">
                <div style="font-size:.7rem;font-weight:900;text-transform:uppercase;letter-spacing:1px;color:${color};margin-bottom:4px">${rar}</div>
                <div style="font-size:1.15rem;font-weight:900;color:${ok ? '#fff' : '#666'}">${b.name}</div>
                <div style="font-size:.82rem;color:#888;margin-top:4px">${b.desc}</div>
              </div>
            </div>
            <div style="margin-top:15px;padding:8px;background:${ok ? color + '15' : 'rgba(255,255,255,.03)'};color:${ok ? color : '#444'};border-radius:10px;font-size:.75rem;font-weight:800;text-align:center;border:1px solid ${ok ? color + '33' : 'transparent'}">
              ${ok ? 'QO\'LGA KIRITILDI ✅' : 'HALI QULFDAGI 🔒'}
            </div>
          </div>`;
  }).join('')}
    </div>`;
}

// Check & notify new badges
function checkNewBadges() {
  const saved = JSON.parse(localStorage.getItem('edubot_badges_' + (currentUser?.id || '')) || '[]');
  ALL_BADGES.forEach(b => {
    if (b.check() && !saved.includes(b.id)) {
      saved.push(b.id);
      setTimeout(() => showBadgeToast(b), 500);
    }
  });
  localStorage.setItem('edubot_badges_' + (currentUser?.id || ''), JSON.stringify(saved));
}

function showBadgeToast(badge) {
  const t = document.createElement('div');
  t.style.cssText = 'position:fixed;bottom:30px;right:30px;background:rgba(15,15,25,.98);border:2px solid #ffc800;border-radius:20px;padding:18px 24px;display:flex;align-items:center;gap:15px;z-index:999;animation:fadeIn .4s ease;box-shadow:0 10px 40px rgba(255,200,0,.3)';
  t.innerHTML = `<span style="font-size:2.5rem">${badge.icon}</span><div><div style="color:#ffc800;font-weight:900;font-size:1rem">🏅 Yangi medal!</div><div style="color:#fff;font-size:.9rem">${badge.name}</div><div style="color:#888;font-size:.78rem">${badge.desc}</div></div>`;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4000);
}

// ===== PAYMENT SYSTEM =====
let selectedPayMethod = null;

function openPayment(plan, amount) {
  const activePlan = currentUser?.subscription?.expiresAt && new Date(currentUser.subscription.expiresAt) > new Date() ? currentUser.subscription.plan : 'FREE';
  if (activePlan === plan) { alert(`${plan} rejasi allaqachon faol.`); return; }
  document.getElementById('payPlan').textContent = plan;
  document.getElementById('payAmount').textContent = amount + " so'm / oy";
  document.getElementById('payCardFields').style.display = 'none';
  document.getElementById('payConfirmBtn').disabled = true;
  document.getElementById('payConfirmBtn').style.opacity = '.5';
  document.getElementById('payConfirmBtn').textContent = "To'lov usulini tanlang";
  document.querySelectorAll('.pay-method').forEach(m => m.style.background = 'transparent');
  selectedPayMethod = null;
  document.getElementById('paymentModal').classList.add('open');
}

function closePayment() {
  document.getElementById('paymentModal').classList.remove('open');
}

function selectPayMethod(el, method) {
  selectedPayMethod = method;
  document.querySelectorAll('.pay-method').forEach(m => m.style.background = 'transparent');
  const colors = { payme: 'rgba(0,150,255,.25)', click: 'rgba(255,150,0,.25)', uzum: 'rgba(0,200,100,.25)' };
  el.style.background = colors[method];
  document.getElementById('payCardFields').style.display = 'block';
  document.getElementById('payConfirmBtn').disabled = false;
  document.getElementById('payConfirmBtn').style.opacity = '1';
  document.getElementById('payConfirmBtn').style.cursor = 'pointer';
  document.getElementById('payConfirmBtn').textContent = `💳 ${method.toUpperCase()} orqali to'lash`;
}

function formatCard(inp) {
  let v = inp.value.replace(/\D/g, '').slice(0, 16);
  inp.value = v.replace(/(.{4})/g, '$1 ').trim();
}

function formatExpiry(inp) {
  let v = inp.value.replace(/\D/g, '').slice(0, 4);
  if (v.length >= 2) v = v.slice(0, 2) + '/' + v.slice(2);
  inp.value = v;
}

async function confirmPayment() {
  const card = document.getElementById('cardNumber').value.replace(/\s/g, '');
  const expiry = document.getElementById('cardExpiry').value;
  if (card.length < 16) { alert("To'liq karta raqamini kiriting!"); return; }
  if (expiry.length < 5) { alert("Karta muddatini kiriting!"); return; }

  const btn = document.getElementById('payConfirmBtn');
  btn.disabled = true; btn.textContent = '⏳ To\'lov amalga oshirilmoqda...';
  await new Promise(r => setTimeout(r, 2000));

  const plan = document.getElementById('payPlan').textContent;
  try {
    const response = await fetch(`${API}/users/subscription`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token || getAuthToken()}` }, body: JSON.stringify({ plan }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Reja faollashmadi');
    currentUser = { ...currentUser, ...data.user };
    updateSubscriptionUI();
    updateUI();
  } catch (error) {
    btn.disabled = false;
    btn.textContent = `💳 ${selectedPayMethod?.toUpperCase() || ''} orqali to'lash`;
    alert(error.message);
    return;
  }

  closePayment();
  // Show success
  const t = document.createElement('div');
  t.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:999;display:flex;align-items:center;justify-content:center';
  t.innerHTML = `<div style="background:rgba(10,10,20,.99);border:2px solid #00ff88;border-radius:30px;padding:50px;text-align:center;animation:fadeIn .4s ease;max-width:400px">
    <div style="font-size:4rem;margin-bottom:15px">🎉</div>
    <h2 class="neon-text" style="font-size:2rem;margin-bottom:10px">TO'LOV MUVAFFAQIYATLI!</h2>
    <p style="color:#888;margin-bottom:5px">${plan} rejasi faollashtirildi</p>
    <p style="color:#00ff88;font-weight:700;margin-bottom:25px">Tabriklaymiz! 🚀</p>
    <button class="daxshat-btn" onclick="this.parentElement.parentElement.remove()">✅ Davom etish</button>
  </div>`;
  document.body.appendChild(t);
}

function updateSubscriptionUI() {
  const active = currentUser?.subscription?.expiresAt && new Date(currentUser.subscription.expiresAt) > new Date() ? currentUser.subscription.plan : 'FREE';
  document.querySelectorAll('.plan-card').forEach(card => {
    const title = card.querySelector('h2')?.textContent?.trim().toUpperCase();
    const button = card.querySelector('.pay-btn');
    if (!button || !title) return;
    if (title === active) {
      button.textContent = '✅ Faol reja';
      button.disabled = true;
      button.style.cursor = 'default';
      button.style.opacity = '.75';
    }
  });
}

// Check badges after login
// loginSuccess already patched above

// ===== TIL TANLASH — TO'LIQ TARJIMA =====
const TRANSLATIONS = {
  uz: {
    // Auth
    welcome: "Xush kelibsiz! 👋", welcomeSub: "Hisobingizga kiring yoki ro'yxatdan o'ting",
    login: "KIRISH", register: "RO'YXAT", loginBtn: "🚀 KIRISH", registerBtn: "✨ RO'YXATDAN O'TISH",
    email: "EMAIL", password: "PAROL", name: "ISM",
    feat1: "Bepul boshlash imkoniyati", feat2: "AI bilan 24/7 o'qish", feat3: "Sertifikat va medallar",
    // Nav & Topbar
    mainMenu: "Asosiy Menyu", settings: "Sozlamalar",
    dashboard: "Bosh sahifa", courses: "Kurslar", mistakes: "Mening Xatolarim", arena: "1v1 Arena",
    chat: "AI Chat", quiz: "AI Quiz", videos: "Video Darslar", badges: "Medallar",
    goals: "Maqsadlar", notes: "Eslatmalar", analytics: "Tahlil", premium: "Premium",
    leaderboard: "Reyting", profile: "Profil", server: "Server", logout: "Chiqish",
    // Courses (Deutsch + English only)
    courseCatDe: "DE • NEMIS TILI",
    courseTitleDe: "Deutsch AI Lehrer",
    courseDescDe: "A1 dan B2 gacha to'liq nemis tili: S. Saidov darsligi, AI Doska, jadvallar va jonli telc ovozli AI!",
    courseTeacherDe: "Frau Katja & S. Saidov",
    courseCatEn: "EN • INGLIZ TILI",
    courseTitleEn: "English AI Teacher",
    courseDescEn: "A1 dan B2 va IELTS Speaking gacha: jonli ovozli AI suhbat, grammatika jadvallari, lug'at va testlar!",
    courseTeacherEn: "Emma & Brian (IELTS AI)",
    lessonsUnit: "dars",
    // Dashboard
    myCourses: "🔥 KURSLARIM", allCourses: "BARCHA KURSLAR",
    statXPLabel: "To'plangan Ballar", statLevelLabel: "Hozirgi Bosqich",
    statCoursesLabel: "Tugatilgan Kurslar", statTestsLabel: "O'tilgan Testlar",
    dashStatXpBadge: "Umumiy Ball", dashStatLevelBadge: "Daraja", dashStatTestsBadge: "Testlar",
    dashDailyGoalFoot: "+50 XP bugungi maqsad", dashNextLevelFoot: "Keyingisiga",
    dashTwoLangFoot: "2 ta interaktiv til kursi (DE & EN)", dashReadyFoot: "Sinovga tayyor",
    dashTabCourses: "🎯 Tillar Progressi",     dashTabDaily: "📈 Kunlik Faollik (Ball)", dashTabTotal: "🏆 Jami O'sish & Reyting",
    dashStatusDone: "✅ Tugallangan", dashStatusInProg: "⚡ Jarayonda", dashStatusReady: "🚀 Boshlashga tayyor",
    dashContinue: "Davom etish", dashStart: "Boshlash",
    dashNextStepTitle: "Keyingi Qadam va Tavsiya", dashNextStepSub: "Tillarni o'zlashtirish samaradorligi",
    dashEmptyStartMsg: "Hali birorta dars boshlanmadi. Nemis tili (telc) yoki Ingliz tili (IELTS) kursidan boshlab, darslarni o'zlashtiring!",
    dashKeepGoingMsg: "Ajoyib boshlanish! Yangi til mavzularini o'rganishda va AI bilan jonli gaplashishda davom eting.",
    dashGoCoursesBtn: "Kurslar Ro'yxatiga O'tish",
    // Chat
    chatTitle: "🤖 AI O'QITUVCHI", chatOnline: "24/7 online | Groq + Gemini Live AI",
    chatPlaceholder: "Savolingizni yozing yoki 🎤 bosing...",
    chatWelcome: "Assalomu alaykum! Men sizning shaxsiy AI o'qituvchingizman 🎓 Nemis tili (telc) va Ingliz tili (IELTS) bo'yicha istalgan savol bering!",
    // Pages
    aiquizTitle: "✨ AI QUIZ GENERATOR",
    aiquizSub: "🤖 Nemis va Ingliz tillaridan AI test yarating",
    topicLabel: "MAVZU", diffLabel: "QIYINLIK", countLabel: "SONI",
    genBtn: "🚀 Quiz Yaratish", explainBtn: "💡 Mavzuni Tushuntir",
    easy: "😊 Oson", medium: "😐 O'rtacha", hard: "🔥 Qiyin",
    videosTitle: "🎬 VIDEO DARSLAR",
    badgesTitle: "🏅 MEDALLAR & YUTUQLAR",
    badgesProgress: "to'plangan",
    goalsTitle: "🎯 MAQSADLARIM",
    addGoalTitle: "➕ Yangi maqsad qo'shish",
    goalName: "MAQSAD NOMI", goalSubject: "TIL / FAN", goalDeadline: "MUDDAT",
    goalEmoji: "EMOJI",
    addGoalBtn: "🎯 Maqsad qo'shish",
    activeGoals: "⚡ Faol maqsadlar", doneGoals: "✅ Bajarilgan",
    noGoals: "Hali maqsad yo'q. Birinchi maqsadingizni qo'shing!",
    doneBtn: "✓ Bajardim",
    notesTitle: "📓 ESLATMALARIM",
    addNoteTitle: "➕ Yangi eslatma",
    noteTitlePh: "Sarlavha...", noteContentPh: "Eslatma matnini yozing...",
    saveBtn: "💾 Saqlash", enhanceBtn: "✨ AI bilan yaxshilash",
    noNotes: "Hali eslatma yo'q!",
    analyticsTitle: "📊 O'QUV TAHLIL",
    xpChart: "📈 Ball rivojlanishi", subjectChart: "📚 Tillar bo'yicha progress",
    resultsChart: "🏆 Natijalar taqsimoti", aiFeedbackTitle: "🤖 AI Shaxsiy Maslahat",
    refreshBtn: "🔄 Yangilash",
    paymentTitle: "💳 PREMIUM REJALAR",
    paymentSafe: "🔒 Xavfsiz to'lov tizimlari",
    freePlan: "BEPUL", monthly: "/ oyiga", buyBtn: "💳 Sotib olish", currentPlan: "Hozirgi reja",
    leaderboardTitle: "🏆 REYTING",
    profileTitle: "PROFIL",
    serverTitle: "🖥️ ADMIN PANEL",
    searchPh: "Kurs, mavzu qidiring...", searchResults: "Qidiruv natijalari", noResults: "Hech narsa topilmadi",
    back: "← Orqaga", completed: "✅ TUGATILDI", locked: "🔒 Qulflangan",
    loading: "Yuklanmoqda...", error: "Xato", send: "➤",
    profProgress: "PROGRESS", profActivity: "FAOLIYAT", profBadges: "YUTUQLAR",
    profDevice: "QURILMA", profAccount: "HISOB",
    admStats: "📊 Statistika", admUsers: "👥 Foydalanuvchilar", admServer: "🖥️ Server",
    admTotalUsers: "Jami foydalanuvchi",     admTotalXP: "Umumiy Ball",
    admActiveToday: "Bugun faol", admNewWeek: "Bu hafta yangi",
    admRoleChart: "👤 Role taqsimoti", admTop5: "🏆 Top 5 o'quvchi",
    admSearchPh: "🔍 Ism yoki email...", admAllRoles: "Barcha rollar",
    admUpdate: "🔄 Yangilash", admDelete: "🗑 O'chirish",
    admServerStatus: "⚙️ Server holati", admMemory: "💾 Xotira",
    admCheckBtn: "💓 Server tekshirish",
    payMethod: "TO'LOV USULI", cardNum: "KARTA RAQAMI",
    expiry: "MUDDATI", smsCode: "SMS KOD",
    payConfirm: "💳 To'lash", paySuccess: "TO'LOV MUVAFFAQIYATLI!"
  },
  de: {
    welcome: "Willkommen! 👋", welcomeSub: "Melde dich an oder erstelle ein Konto",
    login: "ANMELDEN", register: "REGISTRIEREN", loginBtn: "🚀 ANMELDEN", registerBtn: "✨ REGISTRIEREN",
    email: "E-MAIL", password: "PASSWORT", name: "NAME",
    feat1: "Kostenlos starten", feat2: "24/7 mit KI lernen", feat3: "Zertifikate & Abzeichen",
    mainMenu: "Hauptmenü", settings: "Einstellungen",
    dashboard: "Startseite", courses: "Kurse", mistakes: "Meine Fehler", arena: "1v1 Arena",
    chat: "KI-Chat", quiz: "KI-Quiz", videos: "Videolektionen", badges: "Abzeichen",
    goals: "Ziele", notes: "Notizen", analytics: "Analyse", premium: "Premium",
    leaderboard: "Rangliste", profile: "Profil", server: "Server", logout: "Abmelden",
    courseCatDe: "DE • DEUTSCHKURS",
    courseTitleDe: "Deutsch AI Lehrer",
    courseDescDe: "Komplettkurs A1–C1: S. Saidov Lehrbuch, KI-Tafel, Tabellen & echtes telc Sprechen per Stimme!",
    courseTeacherDe: "Frau Katja & S. Saidov",
    courseCatEn: "EN • ENGLISCHKURS",
    courseTitleEn: "English AI Teacher",
    courseDescEn: "A1 bis B2 & IELTS Speaking: Live-Sprach-KI, Grammatiktabellen, Lernkarten & Quiz!",
    courseTeacherEn: "Emma & Brian (IELTS AI)",
    lessonsUnit: "Lektionen",
    myCourses: "🔥 MEINE KURSE", allCourses: "ALLE KURSE",
    statXPLabel: "Gesammelte Punkte", statLevelLabel: "Aktuelle Stufe",
    statCoursesLabel: "Abgeschlossen", statTestsLabel: "Bestandene Tests",
    dashStatXpBadge: "Gesamtpunkte", dashStatLevelBadge: "Stufe", dashStatTestsBadge: "Tests",
    dashDailyGoalFoot: "+50 XP Tagesziel", dashNextLevelFoot: "Nächste Stufe",
    dashTwoLangFoot: "2 interaktive Sprachkurse (DE & EN)", dashReadyFoot: "Bereit zum Üben",
    dashTabCourses: "🎯 Sprach-Fortschritt",     dashTabDaily: "📈 Tagesaktivität (Punkte)", dashTabTotal: "🏆 Gesamtwachstum",
    dashStatusDone: "✅ Fertig", dashStatusInProg: "⚡ In Arbeit", dashStatusReady: "🚀 Bereit",
    dashContinue: "Weiter", dashStart: "Starten",
    dashNextStepTitle: "Nächster Schritt & Tipp", dashNextStepSub: "Lernfortschritt optimieren",
    dashEmptyStartMsg: "Noch keine Lektion gestartet. Beginne jetzt mit Deutsch (telc) oder Englisch (IELTS)!",
    dashKeepGoingMsg: "Toller Start! Lerne neue Themen und sprich täglich live mit deiner KI.",
    dashGoCoursesBtn: "Zu den Sprachkursen",
    chatTitle: "🤖 KI-SPRACHLEHRER", chatOnline: "24/7 online | Groq + Gemini Live",
    chatPlaceholder: "Frage schreiben oder 🎤 drücken...",
    chatWelcome: "Hallo! Ich bin dein persönlicher KI-Lehrer 🎓 Frag mich alles zu Deutsch (telc) und Englisch (IELTS)!",
    aiquizTitle: "✨ KI-QUIZ-GENERATOR",
    aiquizSub: "🤖 Erstelle KI-Tests für Deutsch & Englisch",
    topicLabel: "THEMA", diffLabel: "SCHWIERIGKEIT", countLabel: "ANZAHL",
    genBtn: "🚀 Quiz erstellen", explainBtn: "💡 Thema erklären",
    easy: "😊 Leicht", medium: "😐 Mittel", hard: "🔥 Schwer",
    videosTitle: "🎬 VIDEOLEKTIONEN",
    badgesTitle: "🏅 ABZEICHEN & ERFOLGE",
    badgesProgress: "gesammelt",
    goalsTitle: "🎯 MEINE ZIELE",
    addGoalTitle: "➕ Neues Ziel",
    goalName: "ZIELNAME", goalSubject: "SPRACHE", goalDeadline: "FRIST",
    goalEmoji: "EMOJI",
    addGoalBtn: "🎯 Ziel hinzufügen",
    activeGoals: "⚡ Aktive Ziele", doneGoals: "✅ Erledigt",
    noGoals: "Noch keine Ziele. Füge dein erstes Lernziel hinzu!",
    doneBtn: "✓ Erledigt",
    notesTitle: "📓 MEINE NOTIZEN",
    addNoteTitle: "➕ Neue Notiz",
    noteTitlePh: "Titel...", noteContentPh: "Notiz hier schreiben...",
    saveBtn: "💾 Speichern", enhanceBtn: "✨ Mit KI verbessern",
    noNotes: "Noch keine Notizen!",
    analyticsTitle: "📊 LERNANALYSE",
    xpChart: "📈 Punkteentwicklung", subjectChart: "📚 Nach Sprachen",
    resultsChart: "🏆 Ergebnisse", aiFeedbackTitle: "🤖 KI-Empfehlung",
    refreshBtn: "🔄 Aktualisieren",
    paymentTitle: "💳 PREMIUM-PLÄNE",
    paymentSafe: "🔒 Sichere Zahlung",
    freePlan: "KOSTENLOS", monthly: "/ Monat", buyBtn: "💳 Kaufen", currentPlan: "Aktiver Plan",
    leaderboardTitle: "🏆 RANGLISTE",
    profileTitle: "PROFIL",
    serverTitle: "🖥️ ADMIN-BEREICH",
    searchPh: "Kurse, Themen suchen...", searchResults: "Suchergebnisse", noResults: "Nichts gefunden",
    back: "← Zurück", completed: "✅ FERTIG", locked: "🔒 Gesperrt",
    loading: "Wird geladen...", error: "Fehler", send: "➤",
    profProgress: "FORTSCHRITT", profActivity: "AKTIVITÄT", profBadges: "ERFOLGE",
    profDevice: "GERÄT", profAccount: "KONTO",
    admStats: "📊 Statistik", admUsers: "👥 Nutzer", admServer: "🖥️ Server",
    admTotalUsers: "Nutzer gesamt",     admTotalXP: "Gesamtpunkte",
    admActiveToday: "Heute aktiv", admNewWeek: "Neu diese Woche",
    admRoleChart: "👤 Rollenverteilung", admTop5: "🏆 Top 5 Lernende",
    admSearchPh: "🔍 Name oder E-Mail...", admAllRoles: "Alle Rollen",
    admUpdate: "🔄 Aktualisieren", admDelete: "🗑 Löschen",
    admServerStatus: "⚙️ Serverstatus", admMemory: "💾 Speicher",
    admCheckBtn: "💓 Server prüfen",
    payMethod: "ZAHLUNGSART", cardNum: "KARTENNUMMER",
    expiry: "GÜLTIG BIS", smsCode: "SMS-CODE",
    payConfirm: "💳 Bezahlen", paySuccess: "ZAHLUNG ERFOLGREICH!"
  },
  en: {
    welcome: "Welcome! 👋", welcomeSub: "Sign in or create an account",
    login: "LOGIN", register: "REGISTER", loginBtn: "🚀 LOGIN", registerBtn: "✨ REGISTER",
    email: "EMAIL", password: "PASSWORD", name: "NAME",
    feat1: "Start for free", feat2: "Learn with AI 24/7", feat3: "Certificates & badges",
    mainMenu: "Main Menu", settings: "Settings",
    dashboard: "Dashboard", courses: "Courses", mistakes: "My Mistakes", arena: "1v1 Arena",
    chat: "AI Chat", quiz: "AI Quiz", videos: "Video Lessons", badges: "Badges",
    goals: "Goals", notes: "Notes", analytics: "Analytics", premium: "Premium",
    leaderboard: "Leaderboard", profile: "Profile", server: "Server", logout: "Logout",
    courseCatDe: "DE • GERMAN",
    courseTitleDe: "Deutsch AI Lehrer",
    courseDescDe: "Complete German A1–C1: S. Saidov textbook, AI Board, grammar tables & live telc Voice AI!",
    courseTeacherDe: "Frau Katja & S. Saidov",
    courseCatEn: "EN • ENGLISH",
    courseTitleEn: "English AI Teacher",
    courseDescEn: "A1 to B2 & IELTS Speaking: real-time Voice AI conversation, grammar tables, flashcards & quizzes!",
    courseTeacherEn: "Emma & Brian (IELTS AI)",
    lessonsUnit: "lessons",
    myCourses: "🔥 MY COURSES", allCourses: "ALL COURSES",
    statXPLabel: "Total Points", statLevelLabel: "Current Level",
    statCoursesLabel: "Completed Courses", statTestsLabel: "Tests Passed",
    dashStatXpBadge: "Total Points", dashStatLevelBadge: "Level", dashStatTestsBadge: "Tests",
    dashDailyGoalFoot: "+50 XP daily goal", dashNextLevelFoot: "Next level",
    dashTwoLangFoot: "2 interactive language courses (DE & EN)", dashReadyFoot: "Ready to test",
    dashTabCourses: "🎯 Language Progress",     dashTabDaily: "📈 Daily Activity (Points)", dashTabTotal: "🏆 Growth & Rank",
    dashStatusDone: "✅ Completed", dashStatusInProg: "⚡ In Progress", dashStatusReady: "🚀 Ready to start",
    dashContinue: "Continue", dashStart: "Start",
    dashNextStepTitle: "Next Step & Advice", dashNextStepSub: "Optimize your language mastery",
    dashEmptyStartMsg: "No lessons started yet. Start with German (telc) or English (IELTS) and earn your first XP!",
    dashKeepGoingMsg: "Awesome start! Keep mastering lessons and talking live with your AI partner.",
    dashGoCoursesBtn: "Go to Courses",
    chatTitle: "🤖 AI LANGUAGE TEACHER", chatOnline: "24/7 online | Groq + Gemini Live AI",
    chatPlaceholder: "Type your question or press 🎤...",
    chatWelcome: "Hello! I'm your personal AI teacher 🎓 Ask me anything about German (telc) or English (IELTS)!",
    aiquizTitle: "✨ AI QUIZ GENERATOR",
    aiquizSub: "🤖 Generate German or English quizzes with AI",
    topicLabel: "TOPIC", diffLabel: "DIFFICULTY", countLabel: "COUNT",
    genBtn: "🚀 Generate Quiz", explainBtn: "💡 Explain Topic",
    easy: "😊 Easy", medium: "😐 Medium", hard: "🔥 Hard",
    videosTitle: "🎬 VIDEO LESSONS",
    badgesTitle: "🏅 BADGES & ACHIEVEMENTS",
    badgesProgress: "collected",
    goalsTitle: "🎯 MY GOALS",
    addGoalTitle: "➕ Add new goal",
    goalName: "GOAL NAME", goalSubject: "LANGUAGE", goalDeadline: "DEADLINE",
    goalEmoji: "EMOJI",
    addGoalBtn: "🎯 Add goal",
    activeGoals: "⚡ Active goals", doneGoals: "✅ Completed",
    noGoals: "No goals yet. Add your first goal!",
    doneBtn: "✓ Done",
    notesTitle: "📓 MY NOTES",
    addNoteTitle: "➕ New note",
    noteTitlePh: "Title...", noteContentPh: "Write your note here...",
    saveBtn: "💾 Save", enhanceBtn: "✨ Enhance with AI",
    noNotes: "No notes yet!",
    analyticsTitle: "📊 LEARNING ANALYTICS",
    xpChart: "📈 Points Progress", subjectChart: "📚 By languages",
    resultsChart: "🏆 Results distribution", aiFeedbackTitle: "🤖 AI Personal Advice",
    refreshBtn: "🔄 Refresh",
    paymentTitle: "💳 PREMIUM PLANS",
    paymentSafe: "🔒 Secure payment",
    freePlan: "FREE", monthly: "/ month", buyBtn: "💳 Buy now", currentPlan: "Current plan",
    leaderboardTitle: "🏆 LEADERBOARD",
    profileTitle: "PROFILE",
    serverTitle: "🖥️ ADMIN PANEL",
    searchPh: "Search courses, topics...", searchResults: "Search results", noResults: "Nothing found",
    back: "← Back", completed: "✅ COMPLETED", locked: "🔒 Locked",
    loading: "Loading...", error: "Error", send: "➤",
    profProgress: "PROGRESS", profActivity: "ACTIVITY", profBadges: "ACHIEVEMENTS",
    profDevice: "DEVICE", profAccount: "ACCOUNT",
    admStats: "📊 Statistics", admUsers: "👥 Users", admServer: "🖥️ Server",
    admTotalUsers: "Total users",     admTotalXP: "Total Points",
    admActiveToday: "Active today", admNewWeek: "New this week",
    admRoleChart: "👤 Role distribution", admTop5: "🏆 Top 5 students",
    admSearchPh: "🔍 Name or email...", admAllRoles: "All roles",
    admUpdate: "🔄 Refresh", admDelete: "🗑 Delete",
    admServerStatus: "⚙️ Server status", admMemory: "💾 Memory",
    admCheckBtn: "💓 Check server",
    payMethod: "PAYMENT METHOD", cardNum: "CARD NUMBER",
    expiry: "EXPIRY", smsCode: "SMS CODE",
    payConfirm: "💳 Pay now", paySuccess: "PAYMENT SUCCESSFUL!"
  }
};

let currentLang = localStorage.getItem('edubot_lang') || 'uz';
if (!TRANSLATIONS[currentLang]) currentLang = 'uz';

function t(key) { return (TRANSLATIONS[currentLang] || TRANSLATIONS.uz)[key] || key; }

function setLang(lang) {
  currentLang = TRANSLATIONS[lang] ? lang : 'uz';
  localStorage.setItem('edubot_lang', currentLang);
  applyLang();
  renderAll();
  const activePage = document.querySelector('.page.active');
  if (activePage) {
    const id = activePage.id;
    if (id === 'dashboard' && typeof renderDash === 'function') renderDash();
    if (id === 'courses') {
      if (document.querySelector('[data-voice-studio="1"]') && typeof renderTelcStudioShell === 'function') {
        renderTelcStudioShell();
      } else if (document.querySelector('[data-hub="deutsch"]') && typeof renderDeutschHub === 'function') {
        renderDeutschHub(document.getElementById('courseDetail'));
      } else if (document.querySelector('[data-hub="english"]') && typeof renderEnglishHub === 'function') {
        renderEnglishHub(document.getElementById('courseDetail'));
      }
    }
    if (id === 'battle' && typeof arenaState !== 'undefined' && !arenaState.active && typeof loadBattlePage === 'function') loadBattlePage();
    if (id === 'goals') loadGoals();
    if (id === 'notes') loadNotes();
    if (id === 'analytics') loadAnalytics();
    if (id === 'leaderboard') loadLB();
    if (id === 'admin') loadAdmin();
    if (id === 'badges') loadBadges();
  }
}

function applyLang() {
  const tr = TRANSLATIONS[currentLang] || TRANSLATIONS.uz;

  // 1. data-i18n
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const k = el.getAttribute('data-i18n');
    if (tr[k] !== undefined) el.textContent = tr[k];
  });

  // 2. Placeholders
  function ph(id, key) { const e = document.getElementById(id); if (e) e.placeholder = tr[key] || ''; }
  ph('globalSearch', 'searchPh'); ph('chatInput', 'chatPlaceholder');
  ph('admSearch', 'admSearchPh'); ph('noteTitle', 'noteTitlePh'); ph('noteContent', 'noteContentPh');
  ph('aiqTopic', 'topicLabel');

  // 3. Lang button highlight (UZ / EN / DE)
  ['uz', 'en', 'de'].forEach(l => {
    ['ll' + l, 'tl' + l].forEach(id => {
      const b = document.getElementById(id);
      if (b) { b.classList.toggle('active-lang', l === currentLang); b.classList.toggle('active', l === currentLang); }
    });
  });

  // 4. All page titles (h1, h2, h3)
  const h1map = new Map([
    ['BOSH SAHIFA', tr.dashboard], ['Startseite', tr.dashboard], ['Dashboard', tr.dashboard],
    ['BARCHA KURSLAR', tr.allCourses], ['ALLE KURSE', tr.allCourses], ['ALL COURSES', tr.allCourses],
    ['🖥️ ADMIN PANEL', tr.serverTitle], ['🖥️ ADMIN-BEREICH', tr.serverTitle],
    ['🏆 REYTING', tr.leaderboardTitle], ['🏆 RANGLISTE', tr.leaderboardTitle], ['🏆 LEADERBOARD', tr.leaderboardTitle],
    ['🤖 AI O\'QITUVCHI', tr.chatTitle], ['🤖 DAXSHAT AI O\'QITUVCHI', tr.chatTitle], ['🤖 KI-SPRACHLEHRER', tr.chatTitle], ['🤖 AI LANGUAGE TEACHER', tr.chatTitle],
    ['✨ AI QUIZ GENERATOR', tr.aiquizTitle], ['✨ KI-QUIZ-GENERATOR', tr.aiquizTitle],
    ['🎬 VIDEO DARSLAR', tr.videosTitle], ['🎬 VIDEOLEKTIONEN', tr.videosTitle], ['🎬 VIDEO LESSONS', tr.videosTitle],
    ['🏅 MEDALLAR & YUTUQLAR', tr.badgesTitle], ['🏅 ABZEICHEN & ERFOLGE', tr.badgesTitle], ['🏅 BADGES & ACHIEVEMENTS', tr.badgesTitle],
    ['🎯 MAQSADLARIM', tr.goalsTitle], ['🎯 MEINE ZIELE', tr.goalsTitle], ['🎯 MY GOALS', tr.goalsTitle],
    ['📓 ESLATMALARIM', tr.notesTitle], ['📓 MEINE NOTIZEN', tr.notesTitle], ['📓 MY NOTES', tr.notesTitle],
    ['📊 O\'QUV TAHLIL', tr.analyticsTitle], ['📊 O\'QUVIN TAHLIL', tr.analyticsTitle], ['📊 LERNANALYSE', tr.analyticsTitle], ['📊 LEARNING ANALYTICS', tr.analyticsTitle],
    ['💳 PREMIUM REJALAR', tr.paymentTitle], ['💳 PREMIUM-PLÄNE', tr.paymentTitle], ['💳 PREMIUM PLANS', tr.paymentTitle]
  ]);
  document.querySelectorAll('h1,h2,h3').forEach(el => {
    const txt = el.textContent.trim();
    if (h1map.has(txt)) el.textContent = h1map.get(txt);
  });

  // 5. Chat header
  const chp = document.querySelector('.chat-header-info p');
  if (chp) chp.textContent = tr.chatOnline;

  // 6. Buttons by onclick
  function setBtn(sel, key) { const e = document.querySelector(sel); if (e && tr[key]) e.textContent = tr[key]; }
  setBtn('[onclick="addGoal()"]', 'addGoalBtn');
  setBtn('[onclick="addNote()"]', 'saveBtn');
  setBtn('[onclick="enhanceCurrentNote()"]', 'enhanceBtn');
  setBtn('[onclick="loadAIFeedback()"]', 'refreshBtn');
  setBtn('[onclick="admCheckHealth()"]', 'admCheckBtn');
  setBtn('[onclick="loadAdmin()"]', 'admUpdate');
  setBtn('[onclick="loadAdminUsers()"]', 'admUpdate');
  const gBtn = document.getElementById('aiqGenBtn');
  if (gBtn && !gBtn.disabled) gBtn.textContent = tr.genBtn;
  const exBtn = document.querySelector('[onclick="explainTopic()"]');
  if (exBtn) exBtn.textContent = tr.explainBtn;


  // 9. Difficulty options
  const diff = document.getElementById('aiqDiff');
  if (diff && diff.options.length >= 3) {
    diff.options[0].text = tr.easy; diff.options[1].text = tr.medium; diff.options[2].text = tr.hard;
  }

  // 10. Form labels
  document.querySelectorAll('label').forEach(el => {
    const txt = el.textContent.trim();
    const labelMap = {
      'MAVZU': tr.topicLabel, 'ТЕМА': tr.topicLabel, 'TOPIC': tr.topicLabel, 'THEMA': tr.topicLabel,
      'QIYINLIK': tr.diffLabel, 'СЛОЖНОСТЬ': tr.diffLabel, 'DIFFICULTY': tr.diffLabel, 'SCHWIERIGKEIT': tr.diffLabel,
      'SONI': tr.countLabel, 'КОЛ-ВО': tr.countLabel, 'COUNT': tr.countLabel, 'ANZAHL': tr.countLabel,
      'MAQSAD NOMI': tr.goalName, 'НАЗВАНИЕ ЦЕЛИ': tr.goalName, 'GOAL NAME': tr.goalName, 'ZIELNAME': tr.goalName,
      'FAN': tr.goalSubject, 'TIL / FAN': tr.goalSubject, 'SUBJECT': tr.goalSubject, 'SPRACHE': tr.goalSubject,
      'MUDDAT': tr.goalDeadline, 'СРОК': tr.goalDeadline, 'DEADLINE': tr.goalDeadline, 'FRIST': tr.goalDeadline,
      'EMOJI': tr.goalEmoji
    };
    if (labelMap[txt]) el.textContent = labelMap[txt];
  });

  // 11. Back buttons
  document.querySelectorAll('.back-btn').forEach(el => {
    if (el.textContent.includes('Orqaga') || el.textContent.includes('Zurück') || el.textContent.includes('Back'))
      el.textContent = tr.back;
  });

  // 12. Stat sub-labels
  [
    { id: 'statXPLabel', key: 'statXPLabel' }, { id: 'statLevelLabel', key: 'statLevelLabel' },
    { id: 'statCoursesLabel', key: 'statCoursesLabel' }, { id: 'statTestsLabel', key: 'statTestsLabel' }
  ].forEach(item => {
    const e = document.getElementById(item.id); if (e && tr[item.key]) e.textContent = tr[item.key];
  });

  // 13. Goals section titles
  document.querySelectorAll('#goalsList h3').forEach(el => {
    const txt = el.textContent.trim();
    if (txt.includes('Faol') || txt.includes('Aktiv') || txt.includes('Active')) el.textContent = tr.activeGoals;
    if (txt.includes('Bajarilgan') || txt.includes('Erledigt') || txt.includes('Completed')) el.textContent = tr.doneGoals;
  });

  // 14. Admin tabs
  const tabStatBtn = document.getElementById('tabStats');
  const tabUserBtn = document.getElementById('tabUsers');
  const tabSrvBtn = document.getElementById('tabServer');
  if (tabStatBtn) tabStatBtn.textContent = tr.admStats;
  if (tabUserBtn) tabUserBtn.textContent = tr.admUsers;
  if (tabSrvBtn) tabSrvBtn.textContent = tr.admServer;

  // 15. Admin stat titles
  [
    { id: 'stTotalUsers', label: '.adm-stat-label-users', key: 'admTotalUsers' }
  ].forEach(item => {
    const e = document.querySelector('[data-adm-label="' + item.key + '"]');
    if (e) e.textContent = tr[item.key];
  });

  // 16. noGoals / noNotes dynamic messages
  const noGoalEl = document.querySelector('#goalsList [data-empty]');
  if (noGoalEl) noGoalEl.textContent = tr.noGoals;
  const noNoteEl = document.querySelector('#notesList [data-empty]');
  if (noNoteEl) noNoteEl.textContent = tr.noNotes;

  // 17. Chat welcome message
  const chatWelcome = document.querySelector('#chatMessages .msg-bubble');
  if (chatWelcome && (chatWelcome.textContent.includes('Assalomu') || chatWelcome.textContent.includes('Hallo') || chatWelcome.textContent.includes('Hello'))) {
    const greetingHeader = '<strong>' + (currentLang === 'en' ? 'Hello!' : currentLang === 'de' ? 'Hallo!' : 'Assalomu alaykum!') + '</strong> ' + tr.chatWelcome.replace(/^(Assalomu alaykum!|Hallo!|Hello!)\s*/i, '');
    chatWelcome.innerHTML = greetingHeader;
  }
}

function updateDynamicText() { applyLang(); }

// Apply on load
document.addEventListener('DOMContentLoaded', () => { applyLang(); });

setTimeout(applyLang, 200);

// ===== GLOBAL SEARCH =====
let searchOverlay = null;

function globalSearchFn(val) {
  val = val.trim().toLowerCase();
  if (!val) { removeSearchOverlay(); return; }

  const results = [];
  // Search in courses
  COURSES.forEach(c => {
    if (c.title.toLowerCase().includes(val) || c.cat.toLowerCase().includes(val) ||
      c.teacher.toLowerCase().includes(val)) {
      results.push({ type: 'course', icon: '📚', title: c.title, sub: c.cat + ' • ' + c.teacher, action: () => { removeSearchOverlay(); openCourse(c.id); } });
    }
    // Search in lessons
    c.lessons.forEach(l => {
      if (l.title.toLowerCase().includes(val) || l.desc.toLowerCase().includes(val)) {
        results.push({ type: 'lesson', icon: '📖', title: l.title, sub: c.title + ' — ' + l.desc, action: () => { removeSearchOverlay(); openCourse(c.id); } });
      }
    });
    // Search in quiz questions
    c.quiz.forEach(q => {
      if (q.q && q.q.toLowerCase().includes(val)) {
        results.push({ type: 'quiz', icon: '❓', title: q.q.slice(0, 60) + '...', sub: 'Quiz — ' + c.title, action: () => { removeSearchOverlay(); openCourse(c.id); } });
      }
    });
  });

  // Search pages
  const pages = [
    { name: 'AI Chat', page: 'chat', icon: '🤖', nav: 4 },
    { name: 'AI Quiz Generator', page: 'aiquiz', icon: '✨', nav: 5 },
    { name: 'Medallar', page: 'badges', icon: '🏅', nav: 6 },
    { name: '1v1 Battle', page: 'battle', icon: '⚔️', nav: 4 },
    { name: 'Mening Xatolarim Mistakes', page: 'mistakes', icon: '❌', nav: 3 },
    { name: 'Tahlil Analytics', page: 'analytics', icon: '📊', nav: 9 },
    { name: 'Reyting Leaderboard', page: 'leaderboard', icon: '🏆', nav: 99 },
  ];
  pages.forEach(p => {
    if (p.name.toLowerCase().includes(val)) {
      results.push({ type: 'page', icon: p.icon, title: p.name.split(' ')[0], sub: 'Sahifaga o\'tish', action: () => { removeSearchOverlay(); showPage(p.page, document.querySelectorAll('.nav-item')[p.nav]); } });
    }
  });

  showSearchOverlay(results, val);
}

function showSearchOverlay(results, val) {
  removeSearchOverlay();
  const tr = TRANSLATIONS[currentLang] || TRANSLATIONS.uz;
  const box = document.createElement('div');
  box.id = 'searchOverlay';
  box.style.cssText = 'position:fixed;top:65px;left:280px;right:20px;background:rgba(8,8,20,.98);border:2px solid rgba(0,255,136,.25);border-radius:20px;z-index:500;max-height:400px;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.6);animation:fadeIn .2s ease';

  if (!results.length) {
    box.innerHTML = `<div style="padding:25px;text-align:center;color:#555"><div style="font-size:2rem;margin-bottom:8px">🔍</div>${tr.noResults}: "<b style="color:#888">${val}</b>"</div>`;
  } else {
    const typeColors = { course: '#00ff88', lesson: '#00ccff', quiz: '#ffc800', page: '#ff00ff' };
    box.innerHTML = `
      <div style="padding:14px 20px;border-bottom:1px solid rgba(255,255,255,.06);display:flex;justify-content:space-between;align-items:center">
        <span style="color:#888;font-size:.82rem">${tr.searchResults}: <b style="color:#00ff88">${results.length}</b> ta</span>
        <button onclick="removeSearchOverlay()" style="background:none;border:none;color:#555;cursor:pointer;font-size:1.1rem;display:inline-flex;align-items:center;justify-content:center">${getUiIcon('xmark', '#555', 14)}</button>
      </div>
      ${results.slice(0, 12).map(r => `
        <div onclick="r_action_${Math.random()}" style="display:flex;align-items:center;gap:14px;padding:13px 20px;border-bottom:1px solid rgba(255,255,255,.04);cursor:pointer;transition:.2s" 
          onmouseover="this.style.background='rgba(0,255,136,.06)'" onmouseout="this.style.background='transparent'"
          onclick="(${r.action.toString()})()">
          <div style="width:38px;height:38px;border-radius:10px;background:rgba(0,255,136,.08);display:flex;align-items:center;justify-content:center;font-size:1.2rem;flex-shrink:0">${r.icon}</div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;font-size:.9rem;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${r.title}</div>
            <div style="font-size:.76rem;color:#555;margin-top:2px">${r.sub}</div>
          </div>
          <div style="font-size:.72rem;font-weight:700;color:${typeColors[r.type] || '#888'};background:rgba(0,255,136,.08);padding:3px 8px;border-radius:6px;flex-shrink:0">${r.type.toUpperCase()}</div>
        </div>`).join('')}`;
  }
  document.body.appendChild(box);
  searchOverlay = box;
  // Close on outside click
  setTimeout(() => { document.addEventListener('click', outsideSearchClose); }, 100);
}

function outsideSearchClose(e) {
  if (searchOverlay && !searchOverlay.contains(e.target) && e.target.id !== 'globalSearch') {
    removeSearchOverlay();
  }
}

function removeSearchOverlay() {
  if (searchOverlay) { searchOverlay.remove(); searchOverlay = null; }
  document.removeEventListener('click', outsideSearchClose);
}


// ===== FIXED DARK/LIGHT TOGGLE =====
function toggleTheme() {
  const isLight = document.body.classList.toggle('light-mode');
  localStorage.setItem('edubot_theme', isLight ? 'light' : 'dark');
  localStorage.setItem('edubot_theme_version', '2');
  const btn = document.getElementById('themeTopBtn');
  if (btn) btn.textContent = isLight ? '☀️' : '🌙';
  // sidebar toggle switch
  const sw = document.getElementById('themeSwitch');
  if (sw) sw.classList.toggle('on', isLight);
}

// Apply saved theme immediately
(function () {
  const themeVersion = localStorage.getItem('edubot_theme_version');
  if (themeVersion !== '2') {
    localStorage.setItem('edubot_theme', 'light');
    localStorage.setItem('edubot_theme_version', '2');
  }
  const savedTheme = localStorage.getItem('edubot_theme');
  if (savedTheme !== 'dark') {
    document.body.classList.add('light-mode');
    const btn = document.getElementById('themeTopBtn');
    if (btn) btn.textContent = '☀️';
    // themeSwitch removed from sidebar
  }
})();

// ===== COURSE SOUND + NOTIFICATION =====
function playCourseSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const notes = [523, 659, 784, 1047]; // C, E, G, C
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0, ctx.currentTime + i * 0.12);
      gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + i * 0.12 + 0.05);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + i * 0.12 + 0.2);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.25);
    });
  } catch (e) { }
}

function showCourseNotif(cid) {
  const c = COURSES.find(x => x.id === cid);
  if (!c) return;
  const g1 = c.accent || '#6366f1';
  const g2 = c.accent2 || '#0284c7';
  const codeBadge = (c.langKey === 'de' || c.id === 7) ? 'DE' : ((c.langKey === 'en' || c.id === 8) ? 'EN' : 'AI');
  const titleLabel = c.titleKey ? t(c.titleKey) : c.title;
  const tEl = document.createElement('div');
  tEl.className = 'course-opened-toast';
  tEl.style.cssText = 'position:fixed;top:74px;right:18px;background:rgba(15,23,42,.95);backdrop-filter:blur(16px);border:1.5px solid rgba(16,185,129,.42);border-radius:16px;padding:11px 16px;display:flex;align-items:center;gap:12px;z-index:999;animation:fadeIn .25s ease;box-shadow:0 12px 32px rgba(2,6,23,.48);max-width:300px';
  tEl.innerHTML = `<div style="width:40px;height:40px;border-radius:11px;background:linear-gradient(135deg,${g1},${g2});display:flex;align-items:center;justify-content:center;color:#fff;font-weight:900;font-size:.86rem;letter-spacing:.04em;flex-shrink:0;box-shadow:0 4px 12px rgba(2,132,199,.3);">${codeBadge}</div>
    <div style="min-width:0;">
      <div style="color:#34d399;font-weight:800;font-size:.82rem;display:flex;align-items:center;gap:5px;">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        <span>Kurs ochildi</span>
      </div>
      <div style="color:#f8fafc;font-size:.84rem;font-weight:700;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(titleLabel)}</div>
    </div>`;
  document.body.appendChild(tEl);
  setTimeout(() => { tEl.style.opacity = '0'; tEl.style.transition = 'opacity .4s'; setTimeout(() => tEl.remove(), 420); }, 2400);
}

// Level up sound
function playLevelUpSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const melody = [523, 659, 784, 880, 1047, 1318];
    melody.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq;
      osc.type = i < 4 ? 'sine' : 'triangle';
      gain.gain.setValueAtTime(0, ctx.currentTime + i * 0.1);
      gain.gain.linearRampToValueAtTime(0.2, ctx.currentTime + i * 0.1 + 0.06);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + i * 0.1 + 0.22);
      osc.start(ctx.currentTime + i * 0.1);
      osc.stop(ctx.currentTime + i * 0.1 + 0.3);
    });
  } catch (e) { }
}

// Patch showLvlUp to play sound
// showLvlUp already patched

// ===== MATEMATIKA SINF VA MAVZU TIZIMI =====

// Math progress helper
function getMathProgress() {
  try { return JSON.parse(localStorage.getItem('math_progress_' + (currentUser?._id || currentUser?.id || '')) || '{}'); } catch(e) { return {}; }
}
function saveMathProgress(p) {
  localStorage.setItem('math_progress_' + (currentUser?._id || currentUser?.id || ''), JSON.stringify(p));
}
function getMathTopicProgress(grade, topicId) {
  const p = getMathProgress();
  return p[grade + '_' + topicId] || { passed: false, score: 0, xpEarned: false };
}
function setMathTopicProgress(grade, topicId, data) {
  const p = getMathProgress();
  p[grade + '_' + topicId] = data;
  saveMathProgress(p);
}

// ===== SINF TANLASH SAHIFASI =====
function renderMathGrades(container) {
  const grades = [5, 6, 7, 8, 9, 10, 11];
  const gradeColors = ['#00ff88', '#ff00ff', '#00ccff', '#ffc800', '#ff6688', '#a855f7', '#6366f1'];
  const gradeEmojis = ['📐', '📏', '📊', '🔢', '📐', '🧮', '🏆'];

  // Count completed topics per grade
  const mp = getMathProgress();
  const gradeCounts = {};
  grades.forEach(g => {
    const gData = MATH_GRADES[g];
    if (!gData || !gData.topics.length) { gradeCounts[g] = { done: 0, total: 0 }; return; }
    let done = 0;
    gData.topics.forEach(t => {
      const tp = mp[g + '_' + t.id];
      if (tp && tp.passed) done++;
    });
    gradeCounts[g] = { done, total: gData.topics.length };
  });

  container.innerHTML = `
    <button class="back-btn" onclick="backToCourses()">← Orqaga</button>
    <div style="text-align:center;margin-bottom:35px">
      <div style="font-size:3.5rem;margin-bottom:10px">📐</div>
      <h1 class="neon-text" style="font-size:2.6rem;font-weight:900;margin-bottom:8px">MATEMATIKA</h1>
      <p style="color:#888;font-size:1rem">Sinfingizni tanlang va testlarni yechishni boshlang</p>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:20px;max-width:900px;margin:0 auto">
      ${grades.map((g, i) => {
        const gData = MATH_GRADES[g];
        const hasTopics = gData && gData.topics && gData.topics.length > 0;
        const gc = gradeCounts[g];
        const pct = gc.total > 0 ? Math.round(gc.done / gc.total * 100) : 0;
        return `
        <div onclick="${hasTopics ? `renderMathTopics(${g})` : ''}" 
             style="background:rgba(15,15,28,.95);border:1.5px solid ${hasTopics ? gradeColors[i] + '40' : 'rgba(255,255,255,.06)'};
             border-radius:20px;padding:28px;cursor:${hasTopics ? 'pointer' : 'default'};
             transition:all .3s;position:relative;overflow:hidden;
             ${!hasTopics ? 'opacity:.4;' : ''}"
             ${hasTopics ? `onmouseenter="this.style.borderColor='${gradeColors[i]}';this.style.boxShadow='0 0 30px ${gradeColors[i]}25'"
             onmouseleave="this.style.borderColor='${gradeColors[i]}40';this.style.boxShadow='none'"` : ''}>
          <div style="display:flex;align-items:center;gap:16px;margin-bottom:14px">
            <div style="width:56px;height:56px;border-radius:16px;background:${gradeColors[i]}15;
                 display:flex;align-items:center;justify-content:center;font-size:1.8rem;
                 border:2px solid ${gradeColors[i]}30">${gradeEmojis[i]}</div>
            <div>
              <div style="font-size:1.5rem;font-weight:900;color:${gradeColors[i]}">${g}-SINF</div>
              <div style="color:#666;font-size:.8rem">${hasTopics ? gc.total + ' ta mavzu' : 'Tez kunda...'}</div>
            </div>
          </div>
          ${hasTopics ? `
            <div style="display:flex;align-items:center;gap:10px;margin-top:8px">
              <div style="flex:1;height:6px;background:rgba(255,255,255,.06);border-radius:10px;overflow:hidden">
                <div style="width:${pct}%;height:100%;background:${gradeColors[i]};border-radius:10px;transition:.6s"></div>
              </div>
              <span style="color:${gradeColors[i]};font-weight:800;font-size:.8rem">${pct}%</span>
            </div>
            <div style="color:#555;font-size:.75rem;margin-top:6px">${gc.done}/${gc.total} mavzu yakunlangan</div>
          ` : `
            <div style="color:#333;font-size:.8rem;margin-top:8px">🔒 Mavzular tayyorlanmoqda</div>
          `}
        </div>`;
      }).join('')}
    </div>
  `;
}

// ===== MAVZULAR RO'YXATI =====
function renderMathTopics(grade) {
  const gData = MATH_GRADES[grade];
  if (!gData) return;

  const det = document.getElementById('courseDetail');
  det.style.display = 'block';
  const mp = getMathProgress();

  const topicsHTML = gData.topics.map((t, i) => {
    const tp = mp[grade + '_' + t.id] || { passed: false, score: 0, xpEarned: false };
    const hasQuestions = t.questions && t.questions.length >= 25;

    // Barcha mavzular ochiq - foydalanuvchi xohlagan mavzuni tanlashi mumkin
    const isLocked = false;

    const icon = tp.passed ? '✅' : !hasQuestions ? '🔒' : '▶️';
    const statusText = tp.passed ? `${tp.score}/25 ball` : !hasQuestions ? 'Tez kunda' : '25 ta savol (5 raund)';
    const borderCol = tp.passed ? '#00ff8840' : !hasQuestions ? 'rgba(255,255,255,.04)' : 'rgba(255,255,255,.08)';
    const canClick = hasQuestions;
    const click = canClick ? `onclick="startMathTopicQuiz(${grade},${t.id})"` : '';

    return `
    <div ${click} style="display:flex;align-items:center;gap:16px;padding:18px 20px;
         background:rgba(15,15,28,.9);border:1px solid ${borderCol};border-radius:16px;
         cursor:${canClick ? 'pointer' : 'default'};transition:all .25s;
         ${(isLocked || !hasQuestions) ? 'opacity:.4;' : ''}
         ${tp.passed ? 'border-left:4px solid #00ff88;' : ''}"
         ${canClick ? `onmouseenter="this.style.background='rgba(25,25,45,.95)';this.style.borderColor='${gData.color}60'"
         onmouseleave="this.style.background='rgba(15,15,28,.9)';this.style.borderColor='${borderCol}'"` : ''}>
      <div style="width:42px;height:42px;border-radius:12px;
           background:${tp.passed ? 'rgba(0,255,136,.12)' : isLocked ? 'rgba(255,255,255,.02)' : 'rgba(255,255,255,.04)'};
           display:flex;align-items:center;justify-content:center;font-size:1.3rem;flex-shrink:0">
        ${t.icon}
      </div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:700;font-size:.95rem;margin-bottom:3px;
             color:${tp.passed ? '#00ff88' : (isLocked || !hasQuestions) ? '#444' : '#e2e8f0'}">
          ${(t.title.includes('§') || t.title.includes('bob') || t.title.startsWith('7-sinf') || t.title.startsWith('8-sinf') || t.title.startsWith('9-sinf') || t.title.startsWith('5-sinf') || t.title.startsWith('6-sinf') || t.title.startsWith('IX') || t.title.match(/^\d+[–-]/) || t.title.match(/^\d+\./)) ? t.title : `${i + 1}. ${t.title}`}
        </div>
        <div style="color:#555;font-size:.78rem">${t.desc} • +${t.xp} Ball</div>
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0">
        <span style="font-size:1.2rem">${icon}</span>
        <span style="font-size:.7rem;color:${tp.passed ? '#00ff88' : isLocked ? '#ff4444' : '#555'};font-weight:600">${statusText}</span>
      </div>
    </div>`;
  }).join('');

  // Count progress
  const doneCnt = gData.topics.filter(t => {
    const tp = mp[grade + '_' + t.id];
    return tp && tp.passed;
  }).length;
  const totalCnt = gData.topics.length;
  const pct = totalCnt > 0 ? Math.round(doneCnt / totalCnt * 100) : 0;

  det.innerHTML = `
    <button class="back-btn" onclick="renderMathGrades(document.getElementById('courseDetail'))">← Sinflar</button>
    <div style="display:flex;gap:24px;align-items:center;flex-wrap:wrap;margin-bottom:30px">
      <div style="width:80px;height:80px;border-radius:20px;background:${gData.color}15;
           display:flex;align-items:center;justify-content:center;font-size:2.8rem;
           border:2px solid ${gData.color}30">${gData.icon}</div>
      <div style="flex:1;min-width:200px">
        <h1 style="font-size:2.2rem;font-weight:900;margin-bottom:6px;color:${gData.color}">${gData.title}</h1>
        <p style="color:#888;font-size:.9rem">${totalCnt} ta mavzu • ${doneCnt} ta yakunlangan</p>
        <div style="display:flex;align-items:center;gap:12px;margin-top:10px">
          <div style="flex:1;max-width:300px;height:8px;background:rgba(255,255,255,.06);border-radius:10px;overflow:hidden">
            <div style="width:${pct}%;height:100%;background:${gData.color};border-radius:10px;transition:.6s;
                 box-shadow:0 0 10px ${gData.color}50"></div>
          </div>
          <span style="color:${gData.color};font-weight:900;font-size:.9rem">${pct}%</span>
        </div>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;gap:10px">${topicsHTML}</div>
  `;
}

// ===== MATH TOPIC QUIZ RUNNER =====
let MQ = { grade: null, topicId: null, topic: null, allQs: [], round: 0, roundQs: [], cur: 0, roundScore: 0, totalScore: 0 };

// Fisher-Yates algoritmi (matematika savollarini tasodifiy va takrorlanmas aralashtirish)
function shuffleMathArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = a[i];
    a[i] = a[j];
    a[j] = temp;
  }
  return a;
}

function startMathTopicQuiz(grade, topicId) {
  const gData = MATH_GRADES[grade];
  const topic = gData.topics.find(t => t.id === topicId);
  if (!topic || !topic.questions || topic.questions.length < 25) return;

  // 1. To'liq takrorlanmas 25 ta savolni kafolatlash
  const uniqueQuestions = [];
  const seenQ = new Set();
  for (const q of topic.questions) {
    const norm = (q.q || '').trim().toLowerCase();
    if (!seenQ.has(norm)) {
      seenQ.add(norm);
      uniqueQuestions.push(q);
    }
  }

  // 2. Fisher-Yates orqali aralashtirish (25 ta savol)
  const shuffled = shuffleMathArray(uniqueQuestions).slice(0, 25);

  // 3. 5 ta alohida bosqich (raund) — har birida mutlaqo takrorlanmas 5 tadan savol
  // 1-bosqich: 0..4, 2-bosqich: 5..9, 3-bosqich: 10..14, 4-bosqich: 15..19, 5-bosqich: 20..24
  MQ = { grade, topicId, topic, allQs: shuffled, round: 0, roundQs: [], cur: 0, roundScore: 0, totalScore: 0 };

  document.getElementById('courseDetail').style.display = 'none';
  document.getElementById('quizWrap').style.display = 'block';
  showMathRoundIntro();
}

function showMathRoundIntro() {
  const r = MQ.round;
  const cols = ['#00ff88', '#00ccff', '#ff00ff', '#ffc800', '#7c6aff'];
  const emojis = ['🚀', '⚡', '🔥', '💎', '👑'];
  const col = cols[r]; const emo = emojis[r];
  // Shu raund uchun ajratilgan 5 ta mutlaqo takrorlanmas savol:
  MQ.roundQs = MQ.allQs.slice(r * 5, r * 5 + 5);
  MQ.cur = 0; MQ.roundScore = 0;

  const dots = Array.from({ length: 5 }, (_, i) => `
    <div style="width:42px;height:42px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;
    font-weight:900;font-size:.95rem;margin:4px;
    background:${i < r ? '#00ff88' : i === r ? col : 'rgba(255,255,255,.08)'};
    color:${i <= r ? '#000' : '#555'};
    border:2px solid ${i === r ? col : 'transparent'};
    box-shadow:${i === r ? '0 0 15px ' + col : 'none'}">${i < r ? '✓' : i + 1}</div>`).join('');

  document.getElementById('quizWrap').innerHTML = `
    <button class="back-btn" onclick="backFromMathQuiz()">← Bekor qilish</button>
    <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
      <div style="font-size:3.5rem;margin-bottom:12px">${emo}</div>
      <div style="color:${col};font-size:.8rem;font-weight:700;margin-bottom:6px;letter-spacing:2px">
        📐 ${MQ.topic.title}
      </div>
      <h2 style="color:${col};font-size:2.2rem;margin-bottom:6px;font-weight:900">${r + 1}-RAUND</h2>
      <div style="color:#777;font-size:.85rem;margin-bottom:20px">5 ta savoldan kamida 3 tasini to'g'ri javoblang</div>
      <div style="margin-bottom:25px">${dots}</div>
      <div style="background:rgba(255,255,255,.04);border-radius:12px;padding:12px;margin-bottom:25px;color:#888;font-size:.85rem">
        Jami progress: <span style="color:${col};font-weight:700">${MQ.totalScore}/${r * 5} ball</span>
      </div>
      <button class="daxshat-btn" style="max-width:200px" onclick="renderMathRoundQ()">▶ BOSHLASH</button>
    </div></div>`;
}

function renderMathRoundQ() {
  const q = MQ.roundQs[MQ.cur];
  const pct = (MQ.cur / 5) * 100;
  const cols = ['#00ff88', '#00ccff', '#ff00ff', '#ffc800', '#7c6aff'];
  const col = cols[MQ.round];
  const labels = ['A', 'B', 'C', 'D'];

  document.getElementById('quizWrap').innerHTML = `
    <button class="back-btn" onclick="backFromMathQuiz()">← Bekor qilish</button>
    <div class="quiz-wrap"><div class="quiz-box">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <span style="color:${col};font-size:.8rem;font-weight:700">${MQ.round + 1}-raund • ${MQ.topic.title}</span>
        <span style="color:#888;font-size:.8rem">⭐ ${MQ.roundScore}/5</span>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:8px;color:#666;font-size:.8rem">
        <span>Savol ${MQ.cur + 1}/5</span>
        <span>Jami: ${MQ.totalScore} ball</span>
      </div>
      <div class="quiz-prog-bar"><div class="quiz-prog-fill" style="width:${pct}%;background:${col}"></div></div>
      <div class="quiz-q" style="margin:20px 0">${q.q}</div>
      <div class="quiz-opts">
        ${q.opts.map((o, i) => `
          <button class="quiz-opt" onclick="checkMathRoundMCQ(${i})" style="text-align:left;display:flex;align-items:center;gap:10px">
            <span style="min-width:26px;height:26px;border-radius:50%;background:rgba(255,255,255,.1);display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:.85rem">${labels[i]}</span>
            <span>${o}</span>
          </button>`).join('')}
      </div>
    </div></div>`;
}

function checkMathRoundMCQ(sel) {
  const q = MQ.roundQs[MQ.cur];
  document.querySelectorAll('.quiz-opt').forEach(b => b.disabled = true);
  document.querySelectorAll('.quiz-opt')[q.ans].classList.add('correct');
  if (sel !== q.ans) {
    document.querySelectorAll('.quiz-opt')[sel].classList.add('wrong');
    // Xatoni backendga saqlash
    if (token && MQ.topic) {
      fetch(`${API}/mistakes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          courseId: 1, courseName: 'Matematika ' + MQ.grade + '-sinf',
          lessonId: MQ.topicId, lessonName: MQ.topic.title,
          question: q.q, options: q.opts,
          correctAns: q.ans, userAns: sel
        })
      }).catch(() => {});
    }
  } else { MQ.roundScore++; MQ.totalScore++; }
  setTimeout(() => { MQ.cur++; if (MQ.cur < 5) renderMathRoundQ(); else showMathRoundResult(); }, 900);
}

function showMathRoundResult() {
  const sc = MQ.roundScore, pass = sc >= 3;
  const isLast = (MQ.round >= 4); // 5 raund (0-4)
  const cols = ['#00ff88', '#00ccff', '#ff00ff', '#ffc800', '#7c6aff'];
  const col = cols[MQ.round];

  if (!pass) {
    document.getElementById('quizWrap').innerHTML = `
      <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
        <div style="font-size:3rem">😔</div>
        <h2 style="color:#ff4444;font-size:1.8rem;margin:15px 0">${MQ.round + 1}-RAUND O'TMADI</h2>
        <div class="score-num" style="color:#ff4444">${sc}/5</div>
        <div class="xp-box" style="margin:15px 0">Kamida 3 ta to'g'ri javob kerak edi!<br>Qaytadan urining 💪</div>
        <button class="daxshat-btn" style="max-width:200px" onclick="retryMathRound()">🔄 Qaytadan</button>
      </div></div>`;
    return;
  }

  if (isLast) { showMathFinalResult(); return; }

  document.getElementById('quizWrap').innerHTML = `
    <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
      <div style="font-size:3rem">🎉</div>
      <h2 style="color:${col};font-size:1.8rem;margin:15px 0">${MQ.round + 1}-RAUND O'TDI!</h2>
      <div class="score-num" style="color:${col}">${sc}/5</div>
      <div class="xp-box" style="margin:15px 0">Jami: <strong>${MQ.totalScore}/${(MQ.round + 1) * 5}</strong> ball ✅</div>
      <div style="margin:15px 0">
        ${Array.from({ length: 5 }, (_, i) => `<span style="display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;margin:3px;font-weight:700;font-size:.85rem;background:${i <= MQ.round ? '#00ff88' : 'rgba(255,255,255,.08)'};color:${i <= MQ.round ? '#000' : '#555'}">${i <= MQ.round ? '✓' : i + 1}</span>`).join('')}
      </div>
      <button class="daxshat-btn" style="max-width:220px" onclick="nextMathRound()">${MQ.round + 2}-RAUND ▶</button>
    </div></div>`;
}

function retryMathRound() {
  // Qaytadan urinishda faqat shu raundga tegishli 5 ta savol qaytadan beriladi,
  // boshqa raundlar savollari bilan umuman aralashmaydi va takrorlanmaydi!
  MQ.totalScore -= MQ.roundScore;
  MQ.roundScore = 0;
  MQ.cur = 0;
  const startIdx = MQ.round * 5;
  MQ.roundQs = shuffleMathArray(MQ.allQs.slice(startIdx, startIdx + 5));
  renderMathRoundQ();
}

function nextMathRound() { MQ.round++; showMathRoundIntro(); }

function showMathFinalResult() {
  const topic = MQ.topic;
  const tp = getMathTopicProgress(MQ.grade, MQ.topicId);
  let xpGained = 0;

  if (!tp.xpEarned) {
    xpGained = topic.xp;
    recordServerXP(xpGained, 'math', `Matematika: ${topic.title}`);
  }

  // Save math topic progress
  setMathTopicProgress(MQ.grade, MQ.topicId, {
    passed: true,
    score: MQ.totalScore,
    xpEarned: true
  });

  updateUI();

  document.getElementById('quizWrap').innerHTML = `
    <div class="quiz-wrap"><div class="quiz-box" style="text-align:center;padding:40px 30px">
      <div style="font-size:3.5rem">🏆</div>
      <h2 class="neon-text" style="font-size:2rem;margin:15px 0">MAVZU YAKUNLANDI!</h2>
      <div style="color:#888;font-size:.9rem;margin-bottom:8px">${topic.title}</div>
      <div class="score-num" style="color:#00ff88">${MQ.totalScore}/25</div>
      <div class="xp-box" style="margin:15px 0">
        🏆 <strong>+${xpGained > 0 ? xpGained : '(oldindan olindi)'} Ball</strong> qo'shildi!
      </div>
      <div style="margin:15px 0">
        ${Array.from({ length: 5 }, () => `<span style="display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;margin:3px;font-weight:700;font-size:.85rem;background:#00ff88;color:#000">✓</span>`).join('')}
        <div style="color:#00ff88;font-size:.85rem;margin-top:8px">Barcha 5 raund muvaffaqiyatli! 🎊</div>
      </div>
      <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:20px">
        <button class="daxshat-btn" style="max-width:220px" onclick="backToMathTopics()">📚 Mavzularga qaytish</button>
      </div>
    </div></div>`;
}

function backFromMathQuiz() {
  document.getElementById('quizWrap').style.display = 'none';
  document.getElementById('courseDetail').style.display = 'block';
  renderMathTopics(MQ.grade);
}

function backToMathTopics() {
  document.getElementById('quizWrap').style.display = 'none';
  document.getElementById('courseDetail').style.display = 'block';
  renderMathTopics(MQ.grade);
}

// Initialize auth tab on page load
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => switchTab('login'));
} else {
  switchTab('login');
}
