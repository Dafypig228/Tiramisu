// Shared state, settings, IndexedDB persistence, tiny event bus, and error log.

export const PEOPLE_COLORS = ['#3D6BE0', '#F08A24', '#8E5BE8', '#E2559B', '#1C9AA0', '#7A4B32', '#5A8F2E'];
export const FONT_FAMILY = 'Fredoka, system-ui, sans-serif';
export const BUILD_VERSION = 'v30';

export const DEFAULT_SETTINGS = {
  smartPass: true,
  panButton: 2,
  wheelMode: 'ctrlZoom',
  zoomSpeed: 22,
  stylusOnly: false,
  defaultTool: 'pen',
  defaultGrid: 'grid-dot',
  snapDelay: 400,
  laserFade: 1300,
  textSize: 19,
  colors: ['#2A1D16', '#D93A3A', '#1C9AA0', '#5A8F2E'],
  myColor: null,
  myColorPicked: false,
  holdReact: true,
  tapUndo: true,
  scribbleErase: true,
  cursorStyle: 'arrow',
  timerSound: true,
  quick: ['🤯', '🔥', '👏', '😂', '🤔', '😭', '💀', '❤️'],
  stickers: [],
  stickerPacks: [],
  desmosAngles: 'deg',
  zenProj: true,
  pasteTarget: 'desmos',
  sbUrl: '',
  sbKey: '',
  keybinds: {
    cursor: 'Digit1',
    select: 'KeyV',
    pen: 'KeyP',
    highlighter: 'KeyH',
    laser: 'KeyL',
    eraser: 'KeyE',
    text: 'KeyT',
    zen: 'KeyZ',
    formulas: 'KeyF',
    desmos: 'KeyG',
    photos: 'KeyD',
    timer: 'KeyK',
    react: 'Tab'
  }
};

export const $ = (id) => document.getElementById(id);

export const escHtml = (t) => String(t || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const initial = (n) => (String(n || '?').trim()[0] || '?').toUpperCase();
export function newId(prefix = 'o_') { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

/* ---- Error log (replaces silent catches) ---- */
const errorLog = [];
export function logError(where, err) {
  const msg = err && err.message ? err.message : String(err || 'Unknown error');
  errorLog.push({ ts: new Date().toISOString(), where, msg });
  if (errorLog.length > 60) errorLog.shift();
  console.warn(`[${where}]`, err);
  const el = $('errorCountLabel');
  if (el) el.textContent = String(errorLog.length);
}
export function getErrors() { return errorLog.slice(); }

/* ---- Tiny pub/sub so rooms.js can stay lazy-loaded without circular imports ---- */
const listeners = new Map();
export function on(ev, fn) {
  let set = listeners.get(ev);
  if (!set) listeners.set(ev, (set = new Set()));
  set.add(fn);
  return () => set.delete(fn);
}
export function emit(ev, data) {
  const set = listeners.get(ev);
  if (!set) return;
  for (const fn of set) {
    try { fn(data); } catch (e) { logError('emit:' + ev, e); }
  }
}

export function toast(msg) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._id);
  t._id = setTimeout(() => t.classList.remove('show'), 2200);
}

export function toastAction(msg, label, fn, ms = 6000) {
  const t = $('toast');
  if (!t) return;
  t.innerHTML = `${escHtml(msg)}<button class="tbtn bordered">${escHtml(label)}</button>`;
  t.querySelector('button').onclick = () => { t.classList.remove('show'); fn(); };
  t.classList.add('show');
  clearTimeout(t._id);
  t._id = setTimeout(() => t.classList.remove('show'), ms);
}

const mathWaiting = new Set();
export function renderMath(el) {
  if (!el) return;
  if (!window.renderMathInElement) {
    mathWaiting.add(el);
    if (window.__libsReady && !renderMath._hooked) {
      renderMath._hooked = true;
      window.__libsReady.then(() => {
        const els = [...mathWaiting];
        mathWaiting.clear();
        els.forEach(e => { if (e.isConnected && window.renderMathInElement) renderMath(e); });
      });
    }
    return;
  }
  window.renderMathInElement(el, {
    delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }],
    throwOnError: false
  });
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem('sat_wb_settings_v1');
    if (!raw) return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    const p = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...p, keybinds: { ...DEFAULT_SETTINGS.keybinds, ...(p.keybinds || {}) } };
  } catch (e) {
    logError('loadSettings', e);
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }
}

export function saveSettings() {
  try {
    localStorage.setItem('sat_wb_settings_v1', JSON.stringify(store.settings));
  } catch (e) {
    logError('saveSettings', e);
  }
  emit('settings:saved');
}

/* ---- IndexedDB ---- */
let dbP = null;
export function openDB() {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    try {
      const q = indexedDB.open('sat_wb_full_db', 1);
      q.onupgradeneeded = (e) => e.target.result.createObjectStore('assets');
      q.onsuccess = () => res(q.result);
      q.onerror = () => { logError('openDB', q.error); res(null); };
    } catch (e) {
      logError('openDB', e);
      res(null);
    }
  });
  return dbP;
}

export async function idbSet(k, v) {
  const db = await openDB();
  if (!db) {
    try { localStorage.setItem('wbf_' + k, JSON.stringify(v)); } catch (e) { logError('idbSet:ls', e); }
    return;
  }
  return new Promise((res) => {
    const tx = db.transaction('assets', 'readwrite');
    tx.objectStore('assets').put(v, k);
    tx.oncomplete = () => res();
    tx.onerror = () => { logError('idbSet', tx.error); res(); };
  });
}

export async function idbGet(k) {
  const db = await openDB();
  if (!db) {
    try { return JSON.parse(localStorage.getItem('wbf_' + k)); } catch (e) { logError('idbGet:ls', e); return null; }
  }
  return new Promise((res) => {
    const tx = db.transaction('assets', 'readonly');
    const r = tx.objectStore('assets').get(k);
    r.onsuccess = () => res(r.result ?? null);
    r.onerror = () => { logError('idbGet', r.error); res(null); };
  });
}

/* ---- Question + Card Preparation ---- */
function initCatalog() {
  const QUESTIONS = window.SAT_QUESTIONS || [];
  const ALL_CARDS = window.SAT_FORMULAS || [];
  const CARD_MAP_OLD = window.CARD_MAP_OLD || {};
  const TOPIC_ORDER = ['linear', 'advanced', 'ratios', 'data', 'geometry', 'trig', 'circles', 'desmos', 'strategy'];
  const NEW_CARDS = ALL_CARDS.filter(f => f && f.v === 2);
  const FORMULAS = (NEW_CARDS.length ? NEW_CARDS : ALL_CARDS)
    .map((f, i) => ({ f, i }))
    .sort((a, b) => {
      const ta = TOPIC_ORDER.indexOf(a.f.topic), tb = TOPIC_ORDER.indexOf(b.f.topic);
      if (ta !== tb) return (ta < 0 ? 99 : ta) - (tb < 0 ? 99 : tb);
      const ba = a.f.badge === 'bonus' ? 1 : 0, bb = b.f.badge === 'bonus' ? 1 : 0;
      return ba - bb || a.i - b.i;
    })
    .map(x => x.f);
  const CARD_BY_ID = {};
  FORMULAS.forEach(f => { CARD_BY_ID[f.id] = f; });
  const resolveCardIds = (id) => CARD_BY_ID[id] ? [id] : (CARD_MAP_OLD[id] || []).filter(n => CARD_BY_ID[n]);
  const cardById = (id) => CARD_BY_ID[id] || CARD_BY_ID[resolveCardIds(id)[0]] || null;

  if (window.FORMULA_OVERRIDES) {
    QUESTIONS.forEach(q => { if (window.FORMULA_OVERRIDES[q.id]) q.formulas = window.FORMULA_OVERRIDES[q.id]; });
  }
  QUESTIONS.forEach(q => {
    let ids = [];
    (q.formulas || []).forEach(id => resolveCardIds(id).forEach(n => { if (!ids.includes(n)) ids.push(n); }));
    if (window.CARD_LINK_FIX) ids = window.CARD_LINK_FIX(q, ids).filter(n => CARD_BY_ID[n]);
    q.formulas = ids;
  });
  return { QUESTIONS, FORMULAS, CARD_BY_ID, cardById, CK: window.CardKit };
}

function getOrCreateClientId() {
  let cid = localStorage.getItem('sat_wb_cid');
  if (!cid) {
    cid = 'u_' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem('sat_wb_cid', cid);
  }
  return cid;
}

const catalog = initCatalog();
const settingsInit = loadSettings();
const touchUI = window.matchMedia('(pointer: coarse)').matches || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const store = {
  ...catalog,
  settings: settingsInit,
  clientId: getOrCreateClientId(),
  peerId: 'p_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36),
  touchUI,

  currentIndex: 0,
  cam: { x: window.innerWidth * 0.48, y: window.innerHeight * 0.48, z: 1 },
  objects: [],
  boardWidgets: [],
  desmosPhotos: [],
  desmosCalc: null,
  savedDesmosState: null,
  customDiagramImg: null,

  activeRoom: (localStorage.getItem('sat_wb_active_room') || 'LOCAL').toUpperCase(),
  savedRooms: (() => {
    try {
      const arr = JSON.parse(localStorage.getItem('sat_wb_saved_rooms') || '["LOCAL"]');
      return Array.isArray(arr) && arr.length ? arr : ['LOCAL'];
    } catch { return ['LOCAL']; }
  })(),
  hasLoadedCurrentQ: false,

  progress: (() => {
    try { return JSON.parse(localStorage.getItem('sat_wb_progress') || '{}'); }
    catch { return {}; }
  })(),
  soloMode: false,
  soloRevealed: false,
  zenOn: false,

  tool: settingsInit.defaultTool || 'pen',
  shapeType: null,
  inkColor: settingsInit.myColor || settingsInit.colors[0] || '#2A1D16',
  inkWidth: 3.5,
  snapOn: true,
  spaceHeld: false,

  undoByQ: {},
  redoByQ: {},
  undoOpen: null,
  selectedId: null,
  multiSel: [],
  pState: null,
  editingObj: null,

  answerState: null,
  picked: null,
  missedThisVisit: false,
  streak: 0,

  filterTopic: 'ALL',
  filterDiff: 'all',
  filterStatus: 'any',
  formulaTopic: 'task',

  laserTrail: [],
  laserActive: false,
  peerLasers: {},
  peerTexts: {},
  peers: {},
  people: {},

  sb: null,
  roomChannel: null,
  roomCode: null,
  isHost: false,
  tutorLocked: false,
  following: null,
  followers: new Set(),
  shakeUntil: 0,
  lastCurWire: null,

  replay: null,
  replaySpeed: 1,
  activeWin: null,

  // Room hooks populated if rooms.js loads
  roomsModule: null
};

export const currentQ = () => store.QUESTIONS[store.currentIndex] || {
  id: 'empty', topic: 'Empty', num: '', difficulty: '', prompt: 'No questions loaded.',
  diagramHtml: '', type: 'mcq', choices: {}, answer: '', formulas: []
};

export const isMine = (o) => !o.own || o.own === store.clientId;
export const myName = () => ($('roomNameInput') && $('roomNameInput').value) || 'Friend';
export const myColor = () => store.settings.myColor || PEOPLE_COLORS[0];
export const workspaceKey = (qId) => `room_${store.activeRoom || 'LOCAL'}_q_${qId}`;

export function homeCam() {
  return { x: window.innerWidth * 0.48, y: window.innerHeight * 0.48, z: 1 };
}

export function clearBoardMemory() {
  store.hasLoadedCurrentQ = false;
  store.undoOpen = null;
  store.objects = [];
  store.boardWidgets = [];
  store.desmosPhotos = [];
  store.savedDesmosState = null;
  store.selectedId = null;
  store.multiSel = [];
  document.querySelectorAll('.board-widget').forEach(w => w.remove());
  store.desmosCalc = null;
}