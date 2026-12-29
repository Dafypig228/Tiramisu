import { $, clientId, escHtml, initial, initIdentity, peerId, renderMath, setClientId, toast, toastAction } from './src/core/helpers.js';
import { DEFAULT_SETTINGS, initSettings, onSettingsSaved, resetSettings, saveSettings, settings } from './src/core/settings.js';
import {
  bindExtras, bindUndo, bindUndoExtra, closeUndo, holdUndo, readBoardOf, dropUndo, keepObjects, loadWorkspace, noteRemote, objects,
  open as openBoard, pushUndo, redo, saveWorkspace, setObjects, storageKeys, undo,
} from './src/desk/board.js';
import { getBounds, hitTest } from './src/desk/canvas.js';
import {
  cam, onCameraChange, panBy, panTo, resetCamera, screenToWorld, setCamera, worldToScreen,
  zoomAnchored, zoomAt,
} from './src/desk/camera.js';
import { drawGrid, drawGridPoint, gridAt, snapToGrid } from './src/desk/grid.js';
import { trySnap } from './src/desk/snap.js';
import { drawMark, drawPoly, drawStamp } from './src/desk/strokes.js';
import { paintStroke, scribbleBox, scratchHits, sweepBox, sweepHits } from './src/desk/ink.js';
import { drawTextBlock, textBlock } from './src/desk/text.js';
import { buildCatalog } from './src/world/catalog.js';
import { createPause } from './src/desk/pause.js';
import { createToolWheel } from './src/desk/tool-wheel.js';
import { fitBars } from './src/ui/fit-bars.js';
import { createSolveMath } from './src/desk/solve-math.js';
import { createDrills } from './src/features/drills/drills.js';
import { createSetRun } from './src/desk/set-run.js';
import { examIndexes, examLabel, examOf, examQuestions, inExam, readExam, topicShort, writeExam } from './src/world/exam.js';
import { loadNuetQuestions, nuetAll, nuetDel, nuetGet, nuetPut, nuetToQ } from './src/world/nuet.js';
// accounts + sync (new behaviour lives in core/; app.js only wires it)
import * as changes from './src/core/changes.js';
import { idbGet, idbKeys, idbSet } from './src/core/db.js';
import { createMe } from './src/you/me.js';
import { createRecorder } from './src/you/record.js';
import { loadWorldQuestions } from './src/world/ingest/store.js';
import { ingestPdfs } from './src/features/ingest/pdf-upload.js';
import { groupByPaper, nuetMatch, paperChips, paperKeyOf, parseSearch, qnOf } from './src/world/ingest/picker.js';
import { createAccount, parseAuthReturn } from './src/core/account.js';
import { createSync, settingsAreDefault } from './src/core/sync.js';
import { deskState } from './src/desk/pdf/state.js';
import { createPdfFiles, opfsStore } from './src/desk/pdf/files.js';

(function () {
  initIdentity();   // who he is, before anything reads it
  initSettings();   // what he has chosen, before anything reads it
  // saveSettings() used to call these two directly; a leaf module does not
  // reach back up into app.js, so it announces instead and they listen.
  onSettingsSaved(() => {
    if (typeof paintKeyHints === 'function') paintKeyHints();
    syncProfileToSupabase();
  });
  // The banks are handed to the catalog rather than read inside it, so world/
  // can be imported and checked in Node exactly as the browser runs it.
  const catalog = buildCatalog({
    questions: window.SAT_QUESTIONS || [],
    cards: window.SAT_FORMULAS || [],
    cardMapOld: window.CARD_MAP_OLD || {},
    formulaOverrides: window.FORMULA_OVERRIDES || null,
    cardLinkFix: window.CARD_LINK_FIX || null,
  });
  const QUESTIONS = catalog.questions;
  const FORMULAS = catalog.cards;
  const cardById = catalog.card;
  const CK = window.CardKit;
  const cardApi = () => ({ renderMath, putInDesmos });

  /* ==================== STATE ==================== */
  let currentIndex = 0;
  resetCamera();   // the camera is desk/camera.js; this is where it starts
  let diagramScale = 1;
  let boardWidgets = [];
  let desmosPhotos = [];
  let desmosCalc = null;
  let savedDesmosState = null;
  let customDiagramImg = null;
  let picked = null;

  let activeRoom = (localStorage.getItem('sat_wb_active_room') || 'LOCAL').toUpperCase();
  let savedRooms = (() => {
    try {
      const arr = JSON.parse(localStorage.getItem('sat_wb_saved_rooms') || '["LOCAL"]');
      return Array.isArray(arr) && arr.length ? arr : ['LOCAL'];
    } catch { return ['LOCAL']; }
  })();
  let hasLoadedCurrentQ = false;

  let progress = JSON.parse(localStorage.getItem('sat_wb_progress') || '{}');
  let soloMode = false;
  let soloRevealed = false;
  let zenOn = false;

  let tool = settings.defaultTool || 'pen';
  let shapeType = null;
  let inkColor = settings.colors[0] || '#111111';
  let inkWidth = 3.5;
  let snapOn = true;
  let spaceHeld = false;

  let selectedId = null;

  let laserTrail = [];
  let laserActive = false;
  const peerLasers = {};
  const imgCache = new Map();

  /* ---- pasted images live in the private desmos-images bucket ----
     Boards store the object PATH. Anything that shows one asks for a signed URL
     first; the URLs are cached until shortly before they expire. Boards saved
     when the bucket was public hold a full URL instead: map it back to a path. */
  const SIGNED_TTL = 3600;
  const signedUrls = new Map();   // path -> { url, exp }
  function assetPath(src) {
    if (typeof src !== 'string' || !src) return null;
    if (src.startsWith('data:') || src.startsWith('blob:')) return null;
    const m = src.match(/\/desmos-images\/([^?#]+)/);
    if (m) return decodeURIComponent(m[1]);
    return src.includes('://') ? null : src;
  }
  function forgetSignedUrl(src) {
    const path = assetPath(src);
    if (path) signedUrls.delete(path);
  }
  async function resolveAsset(src) {
    const path = assetPath(src);
    if (!path || !sb) return src;
    const hit = signedUrls.get(path);
    if (hit && hit.exp > Date.now() + 60000) return hit.url;
    try {
      const { data, error } = await sb.storage.from('desmos-images').createSignedUrl(path, SIGNED_TTL);
      if (error || !data || !data.signedUrl) return src;
      signedUrls.set(path, { url: data.signedUrl, exp: Date.now() + SIGNED_TTL * 1000 });
      return data.signedUrl;
    } catch { return src; }
  }
  // Sets el.src from a stored path. On a dead signed URL, re-signs once.
  function showAsset(el, src) {
    resolveAsset(src).then(u => {
      el.onerror = () => {
        el.onerror = null;
        forgetSignedUrl(src);
        resolveAsset(src).then(u2 => { el.src = u2; });
      };
      el.src = u;
    });
  }

  /* ==================== SUPABASE CLIENT & LIVE MULTIPLAYER ==================== */
  let sb = null;
  let roomChannel = null;
  let roomCode = null;
  let isHost = false;
  let tutorLocked = false;
  let peers = {};
  let lastCursorSend = 0;

  async function initSupabase(silent = false) {
    const url = (settings.sbUrl || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_URL) || '').trim();
    const key = (settings.sbKey || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_ANON_KEY) || '').trim();
    if (!url || !key || typeof window.supabase === 'undefined') {
      sb = null;
      document.getElementById('sbStatusText').textContent = 'Local mode (IndexedDB)';
      return false;
    }
    try {
      sb = window.supabase.createClient(url, key);
      const oldCid = clientId;
      const { data: sess } = await sb.auth.getSession();
      if (sess && sess.session && sess.session.user) {
        setClientId(sess.session.user.id);
      } else {
        const { data: anonData, error: anonErr } = await sb.auth.signInAnonymously().catch((e) => ({ data: null, error: e }));
        if (anonData && anonData.user) setClientId(anonData.user.id);
        else {
          console.warn('Anonymous sign-in failed:', anonErr && anonErr.message);
          document.getElementById('sbStatusText').textContent = 'Live sync only — rooms won\'t be saved (enable Anonymous sign-ins in Supabase Auth)';
          if (!silent) toast('Supabase: anonymous sign-in is off');
          return true;
        }
      }
      if (clientId !== oldCid) {
        localStorage.setItem('sat_wb_cid', clientId);
        delete people[oldCid];
        delete peers[oldCid];
      }
      document.getElementById('sbStatusText').textContent = 'Connected (Auto-Login Ready)';
      if (!silent) toast('Supabase connected');
      return true;
    } catch {
      sb = null;
      document.getElementById('sbStatusText').textContent = 'Invalid Supabase URL/Key';
      return false;
    }
  }

  async function syncProfileToSupabase(skipWait) {
    if (!sb) return;
    if (!skipWait) await accountPulled;   // accounts: never upload a new device's empty progress over the account's
    try {
      // Settings go up only when sync says they are newer than the account's (stamped with _t).
      const up = await sync.settingsToUpload();
      const row = { client_id: clientId, display_name: document.getElementById('roomNameInput').value || 'Friend', progress, updated_at: new Date().toISOString() };
      if (up) row.settings = up.value;
      const { error } = await sb.from('user_profiles').upsert(row);
      if (up && !error) up.done();
    } catch {}
  }

  /* ==================== ACCOUNTS + SYNC (core/account.js, core/sync.js, core/changes.js) ==================== */
  let accountPulled = Promise.resolve();   // resolves once the boot-time pull is done (syncProfileToSupabase waits on it)
  // Read before the Supabase client starts: a failed sign-in leaves its reason in the address.
  const authReturn = parseAuthReturn(location.search, location.hash);

  async function currentSession() {
    if (!sb) return null;
    try {
      const { data } = await sb.auth.getSession();
      const u = data && data.session && data.session.user;
      return u ? { client: sb, uid: u.id, anonymous: !!u.is_anonymous && !(u.identities || []).some(i => i && i.provider === 'google') } : null;
    } catch { return null; }
  }

  const account = createAccount({
    getClient: () => sb, toast, location, history,
    reinit: async () => { await initSupabase(true); await startSync(); },
  });

  const sync = createSync({
    getSession: currentSession,
    changes,
    kv: { get: idbGet, set: idbSet, keys: idbKeys },
    nuet: { get: nuetGet, put: nuetPut, del: nuetDel, all: nuetAll },
    store: localStorage,
    profile: {
      read: () => ({
        progress,
        hasName: !!localStorage.getItem('sat_wb_name'),
        settings,
        settingsDefault: settingsAreDefault(settings, DEFAULT_SETTINGS),
      }),
      upload: () => syncProfileToSupabase(true),
      apply: (p) => {
        try {
          if (p.progress) { progress = p.progress; localStorage.setItem('sat_wb_progress', JSON.stringify(progress)); }
          if (p.name) {
            localStorage.setItem('sat_wb_name', p.name);
            document.getElementById('roomNameInput').value = p.name;
            const n = document.getElementById('setNameInput'); if (n) n.value = p.name;
          }
          if (p.settings) { Object.assign(settings, p.settings); saveSettings(); renderPickerQuick(); renderPickerStickers(); renderColorPalette(); populateSettingsUI(); }
          updateStarUI(); renderQuestionBrowser(); updateNavText();
          syncProfileToSupabase(true);
        } catch (e) { console.warn('[sync] profile apply', e); }
      },
    },
    // Called with what the pull wrote, so the screen can catch up.
    onApplied: async (info) => {
      try {
        if (deskState.onSynced) { const ks = info.kv.filter(k => k.startsWith('pdfink:') || k.startsWith('pdfsplit:')); if (ks.length) deskState.onSynced(ks); } // ink on a paper that is open on the Desk
        if (info.kv.some(k => k.startsWith('log:'))) recorder.pulled(info.kv); // answers from another device
        if (info.kv.some(k => k.startsWith('world:'))) { // an ingested paper arrived from another device
          if (await loadWorldQuestions(QUESTIONS, { get: idbGet, keys: idbKeys })) {
            try { QUESTIONS.forEach(q => { if (!TOPICS.includes(q.topic)) TOPICS.push(q.topic); }); } catch (e) {}
            initTopicDropdown(); renderQuestionBrowser(); updateNavText();
          }
        }
        if (info.nuet.length) {
          const curId = QUESTIONS.length ? currentQ().id : null;
          const have = new Set((await nuetAll()).map(r => r.id));
          info.nuet.forEach(id => { const i = QUESTIONS.findIndex(q => q.id === id); if (i > -1) QUESTIONS.splice(i, 1); });
          await loadNuetQuestions(QUESTIONS);
          try { QUESTIONS.forEach(q => { if (!TOPICS.includes(q.topic)) TOPICS.push(q.topic); }); } catch (e) {}
          initTopicDropdown(); renderQuestionBrowser();
          const ni = QUESTIONS.findIndex(q => q.id === curId);
          if (ni > -1) currentIndex = ni;
          else if (curId && !have.has(curId)) { hasLoadedCurrentQ = false; await switchQuestion(firstOfExam(), true, true); }
          updateNavText();
        }
        // The board that is open was replaced by a newer copy from another device: show it.
        if (info.kv.length && hasLoadedCurrentQ && storageKeys().some(k => info.kv.includes(k))) {
          document.querySelectorAll('.board-widget').forEach(w => w.remove());
          if (desmosCalc) desmosCalc = null;
          closeUndo(); setObjects([]); boardWidgets = []; desmosPhotos = []; savedDesmosState = null; diagramScale = 1; clearSel();
          await loadWorkspace();
          applyDiagramScaleUI(); renderPhotos(); renderBoard();
        }
      } catch (e) { console.warn('[sync] refresh', e); }
    },
  });
  sync.attach(window, document);

  async function startSync() { if (sb) { try { await sync.onSession(); } catch (e) { console.warn('[sync]', e); } } }

  async function renderAccount() {
    const sub = document.getElementById('accountSub'), btn = document.getElementById('accountBtn');
    if (!sub || !btn) return;
    const s = await account.state();
    if (!s.connected) { sub.textContent = 'Needs a sync server (Sync server, advanced, below)'; btn.textContent = 'Sign in with Google'; }
    else if (s.anonymous) { sub.textContent = 'Sign in to keep your progress on any device'; btn.textContent = 'Sign in with Google'; }
    else { sub.textContent = 'Signed in as ' + s.email; btn.textContent = 'Sign out'; }
    btn.dataset.signedIn = s.connected && !s.anonymous ? '1' : '';
  }
  document.getElementById('accountBtn').onclick = async () => {
    if (document.getElementById('accountBtn').dataset.signedIn) await account.signOut(); else await account.signIn();
    renderAccount();
  };

  // Boot, after initSupabase: say what a sign-in redirect did, then send and fetch.
  async function bootAccount() {
    await account.finishReturn(authReturn);
    renderAccount();
    await Promise.race([startSync(), new Promise(r => setTimeout(r, 15000))]);
  }
  /* ==================== END ACCOUNTS + SYNC ==================== */

  function rememberRoom(code) {
    code = (code || 'LOCAL').trim().toUpperCase() || 'LOCAL';
    activeRoom = code;
    if (!savedRooms.includes(code)) savedRooms.push(code);
    localStorage.setItem('sat_wb_active_room', code);
    localStorage.setItem('sat_wb_saved_rooms', JSON.stringify(savedRooms));
    const url = new URL(location.href);
    if (code === 'LOCAL') url.searchParams.delete('room');
    else url.searchParams.set('room', code);
    history.replaceState({}, '', url.pathname + url.search + url.hash);
    document.getElementById('roomBadgeText').textContent = code === 'LOCAL' ? 'Invite to room' : `Room ${code}`;
    renderSavedRooms();
  }

  function renderSavedRooms() {
    const mount = document.getElementById('savedRoomsList');
    if (!mount) return;
    mount.innerHTML = '';
    savedRooms.forEach(code => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:inline-flex;align-items:center;gap:2px;';
      const btn = document.createElement('button');
      btn.className = 'chip-btn' + (code === activeRoom ? ' active' : '');
      btn.textContent = code === 'LOCAL' ? 'Just me' : code;
      btn.onclick = () => swapRoom(code);
      wrap.appendChild(btn);
      if (code !== 'LOCAL') {
        const del = document.createElement('button');
        del.className = 'chip-btn';
        del.textContent = '×';
        del.title = 'Remove room from list';
        del.onclick = (e) => {
          e.stopPropagation();
          savedRooms = savedRooms.filter(r => r !== code);
          localStorage.setItem('sat_wb_saved_rooms', JSON.stringify(savedRooms));
          if (activeRoom === code) swapRoom('LOCAL');
          else renderSavedRooms();
        };
        wrap.appendChild(del);
      }
      mount.appendChild(wrap);
    });
  }

  async function swapRoom(code) {
    code = (code || 'LOCAL').trim().toUpperCase() || 'LOCAL';
    if (hasLoadedCurrentQ) await saveWorkspace();
    if (code === 'LOCAL') {
      await leaveRoom(true);
      return;
    }
    await joinRoom(code, localStorage.getItem('sat_wb_host_' + code) === clientId);
  }

  let lastLiveStrokeSend = 0;

  function setRoomStatus(msg, bg = '#f8f9fa', color = '#111') {
    const el = document.getElementById('roomSyncStatus');
    const tone = { '#fef3c7': ['#FBE2D4', '#B23F1B'], '#dcfce7': ['#DCEFCB', '#2F6B1F'], '#fee2e2': ['#FADBD1', '#A3321A'] }[bg] || ['#FFF9F0', '#4A2E1E'];
    if (el) { el.textContent = String(msg).replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF\u2B50\u23F3\uFE0F]+\s*/u, ''); el.style.background = tone[0]; el.style.color = tone[1]; }
  }

  function clearBoardMemory() {
    hasLoadedCurrentQ = false;
    closeUndo();
    setObjects([]);
    boardWidgets = [];
    desmosPhotos = [];
    savedDesmosState = null;
    diagramScale = 1;
    selectedId = null;
    document.querySelectorAll('.board-widget').forEach(w => w.remove());
    if (desmosCalc) desmosCalc = null;
  }

  const peerTexts = {}; // sender -> text they are typing right now
  window.__dbgObjects = () => objects; window.__dbgPeerTexts = () => peerTexts; window.__dbgDesmos = () => desmosCalc; // for tests / console
  function mergeRemoteObject(obj) {
    if (!obj || !obj.id) return;
    const idx = objects.findIndex(o => o.id === obj.id);
    noteRemote(obj.id);
    if (idx !== -1) objects[idx] = obj;
    else objects.push(obj);
    syncedObjs.set(obj.id, JSON.stringify(obj));
  }

  // What the room last agreed on (id -> JSON). Local changes are sent as a diff against it,
  // so two people drawing at once never overwrite each other's strokes.
  let syncedObjs = new Map(), syncedWidgets = new Map();
  function snapshotSynced() {
    syncedObjs = new Map(objects.filter(o => o && o.id).map(o => [o.id, JSON.stringify(o)]));
    syncedWidgets = new Map(boardWidgets.filter(w => w && w.id).map(w => [w.id, JSON.stringify(w)]));
  }
  function diffAgainst(list, synced) {
    const up = [], seen = new Set();
    list.forEach(o => {
      if (!o || !o.id) return;
      seen.add(o.id);
      const j = JSON.stringify(o);
      if (synced.get(o.id) !== j) { up.push(o); synced.set(o.id, j); }
    });
    const del = [];
    synced.forEach((_, id) => { if (!seen.has(id)) del.push(id); });
    del.forEach(id => synced.delete(id));
    return { up, del };
  }
  function applyBoardOps(p) {
    (p.objDel || []).forEach(id => { noteRemote(id); keepObjects(o => o.id !== id); syncedObjs.delete(id); if (selectedId === id) selectedId = null; });
    (p.objUp || []).forEach(o => mergeRemoteObject(o));
    if ((p.wUp && p.wUp.length) || (p.wDel && p.wDel.length)) {
      let list = boardWidgets.filter(w => !(p.wDel || []).includes(w.id)).map(w => ({ ...w }));
      (p.wUp || []).forEach(w => { const i = list.findIndex(x => x.id === w.id); if (i >= 0) list[i] = w; else list.push(w); });
      applyRemoteWidgets(list);
      (p.wDel || []).forEach(id => syncedWidgets.delete(id));
      (p.wUp || []).forEach(w => syncedWidgets.set(w.id, JSON.stringify(w)));
    }
  }

  function broadcastObject(obj) {
    if (!roomChannel || !obj) return;
    if (tutorLocked && !isHost) return;
    syncedObjs.set(obj.id, JSON.stringify(obj)); // peers now have this version
    roomChannel.send({
      type: 'broadcast',
      event: 'obj_upsert',
      payload: { sender: peerId, questionId: currentQ().id, obj }
    });
  }

  function boardPayload() {
    return {
      sender: peerId, questionId: currentQ().id, objects, diagramScale, tutorLocked,
      answer: answerState,
      boardWidgets, desmosState: shareableDesmos(desmosCalc ? desmosCalc.getState() : savedDesmosState),
      desmosLines: dSnapshot()
    };
  }

  /* ---- Desmos live sync ---- */
  let desmosSendTimer = null;

  // Desmos state without the camera (pan/zoom) — each person keeps their own view.
  // What's shared about a Desmos graph: everything except each person's own view.
  // Desmos also keeps internal "__…" fields (e.g. __v12ViewportLatexStash, a copy of the viewport) that differ
  // per screen. If those were shared, two devices kept "correcting" each other forever and typing broke.
  function shareableDesmos(st) {
    if (!st) return st;
    const copy = { ...st, graph: { ...(st.graph || {}) } };
    Object.keys(copy.graph).forEach(k => { if (k === 'viewport' || k.startsWith('__')) delete copy.graph[k]; });
    return copy;
  }
  // JSON with sorted keys, so the same graph always gives the same text no matter how Desmos orders fields
  function canon(x) {
    if (Array.isArray(x)) return '[' + x.map(canon).join(',') + ']';
    if (x && typeof x === 'object') return '{' + Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}';
    return JSON.stringify(x);
  }

  // Remote Desmos edits are merged line by line.
  // - Every line has a room-wide key: "<person>:<their Desmos id>". Desmos numbers new lines 1, 2, 3… on each screen,
  //   so two people starting a new line at the same moment both get "6". With keys they stay two different lines;
  //   each screen may store a line under its own Desmos id.
  // - Every line carries a version (a Lamport clock + who wrote it). Only a NEWER version replaces a line, so an old
  //   copy bouncing back can never delete or undo what someone just typed.
  // - The line you're typing in is never touched; its update waits until you leave it.
  // - Empty lines are Desmos's own (it adds/removes them by itself) and are never synced.
  const desmosList = (st) => (st && st.expressions && st.expressions.list) || [];
  const dBlank = (e) => !e || (e.type === 'expression' && !String(e.latex || '').trim());
  const dLive = (st) => desmosList(st).filter(e => !dBlank(e));
  const dJ = (e) => e ? canon({ ...e, id: undefined }) : null; // content, whatever id this screen gave it
  let dClock = 0, dQid = null;
  const dMeta = new Map();     // key -> { v, by, j, lid }  j = content both sides agree on (null = deleted), lid = my Desmos id
  const dKeyOf = new Map();    // my Desmos id -> key
  const dPending = new Map();  // key -> remote entry that arrived while I was typing in that line
  const dNewer = (a, b) => !b || a.v > b.v || (a.v === b.v && String(a.by) > String(b.by));
  function dEnsureQ() { const q = currentQ().id; if (dQid !== q) { dQid = q; dMeta.clear(); dKeyOf.clear(); dPending.clear(); } }
  // a graph we got without versions (saved on this device, or the room's database copy): version 0, key = its id
  function dSeed(state) {
    dEnsureQ();
    dLive(state).forEach(e => { if (!dKeyOf.has(e.id)) { const k = dMeta.has(e.id) ? 'seed:' + e.id : e.id; dKeyOf.set(e.id, k); dMeta.set(k, { v: 0, by: '', j: dJ(e), lid: e.id }); } });
    if (!dMeta.has('__graph')) dMeta.set('__graph', { v: 0, by: '', j: canon(shareableDesmos(state).graph || {}) });
  }
  function rememberDesmosIds(st) { dSeed(st); }
  // my edits since we last agreed, stamped with fresh versions
  function dCollect() {
    dEnsureQ();
    const st = desmosCalc.getState(), list = dLive(st), out = [], seen = new Set();
    list.forEach(e => {
      let k = dKeyOf.get(e.id);
      if (!k) { k = peerId + ':' + e.id; dKeyOf.set(e.id, k); }   // a line I just started
      seen.add(k);
      const m = dMeta.get(k), j = dJ(e);
      if (!m || m.j !== j) { const v = ++dClock; dMeta.set(k, { v, by: peerId, j, lid: e.id }); out.push({ k, v, by: peerId, e }); }
    });
    dMeta.forEach((m, k) => {
      if (k === '__graph' || seen.has(k) || m.j === null || dPending.has(k)) return;
      const v = ++dClock; dMeta.set(k, { ...m, v, by: peerId, j: null }); out.push({ k, v, by: peerId, e: null });
    });
    const g = shareableDesmos(st).graph || {}, gj = canon(g), gm = dMeta.get('__graph');
    if (!gm || gm.j !== gj) { const v = ++dClock; dMeta.set('__graph', { v, by: peerId, j: gj }); out.push({ k: '__graph', v, by: peerId, e: g }); }
    return out;
  }
  // everything I know, for someone who just joined
  function dSnapshot() {
    if (!desmosCalc) return null;
    dCollect();
    const st = desmosCalc.getState(), byId = new Map(dLive(st).map(e => [e.id, e])), out = [];
    dMeta.forEach((m, k) => out.push({ k, v: m.v, by: m.by, e: k === '__graph' ? (shareableDesmos(st).graph || {}) : (m.j === null ? null : byId.get(m.lid) || null) }));
    return out;
  }
  function dWrite(r, lid, l) {
    if (r.k === '__graph') {
      const st = desmosCalc.getState(), vp = st.graph && st.graph.viewport;
      const merged = { ...st, graph: { ...(r.e || {}) } }; if (vp) merged.graph.viewport = vp;
      desmosCalc.setState(merged, { allowUndo: false });
      dMeta.set('__graph', { v: r.v, by: r.by, j: canon(shareableDesmos(desmosCalc.getState()).graph || {}) });
      return;
    }
    if (r.e === null) { if (l) desmosCalc.removeExpression({ id: lid }); dMeta.set(r.k, { v: r.v, by: r.by, j: null, lid }); return; }
    const e = { ...r.e, id: lid };
    if (e.type === 'expression' || e.type === 'table') {
      if (l && l.type !== e.type) desmosCalc.removeExpression({ id: lid });
      desmosCalc.setExpression(e);
    } else { // folders, notes, images: the API can only place these through a whole-state update
      const st = desmosCalc.getState(), list = desmosList(st).slice(), i = list.findIndex(x => x.id === lid);
      if (i >= 0) list[i] = e; else list.push(e);
      desmosCalc.setState({ ...st, expressions: { ...(st.expressions || {}), list } }, { allowUndo: false });
    }
    dKeyOf.set(lid, r.k);
    // remember the line the way MY Desmos stores it, so its own formatting never counts as a new edit
    const now = desmosList(desmosCalc.getState()).find(x => x.id === lid);
    dMeta.set(r.k, { v: r.v, by: r.by, j: now ? dJ(now) : dJ(e), lid });
  }
  // which of my Desmos ids holds this key (or a free one for a line I don't have yet)
  function dLidFor(k, r, usedIds) {
    const m = dMeta.get(k); if (m && m.lid) return m.lid;
    const want = r.e && r.e.id;
    if (want && !usedIds.has(want) && !dKeyOf.has(want)) return want;
    let id; do { id = 'r' + Math.random().toString(36).slice(2, 8); } while (usedIds.has(id) || dKeyOf.has(id));
    return id;
  }
  // full = a whole-room snapshot (join / question switch): my never-edited lines that the room doesn't have go away
  function dApply(entries, full = false) {
    if (!desmosCalc || !Array.isArray(entries)) return;
    dEnsureQ();
    const all = desmosList(desmosCalc.getState()), used = new Set(all.map(e => e.id));
    const byId = new Map(all.filter(e => !dBlank(e)).map(e => [e.id, e]));
    const busy = desmosCalc.selectedExpressionId;
    let graph = null;
    entries.forEach(r0 => {
      if (!r0 || !Number.isFinite(r0.v)) return;
      const k = r0.k || r0.id; if (!k) return;
      const r = { ...r0, k, e: k !== '__graph' && dBlank(r0.e) ? null : r0.e };
      dClock = Math.max(dClock, r.v);
      const m = dMeta.get(k);
      if (!dNewer(r, m)) return;                                   // old news: an echo or a stale copy
      if (k === '__graph') { graph = r; return; }
      const lid = dLidFor(k, r, used); used.add(lid);
      const l = byId.get(lid);
      if (l && m && dJ(l) !== m.j && dJ(l) !== dJ(r.e)) return;   // I changed it and haven't sent it yet: mine goes out next
      if (lid === busy) { dPending.set(k, r); return; }           // I'm typing in it right now
      if (r.e === null && !l) { dMeta.set(k, { v: r.v, by: r.by, j: null, lid }); return; }
      dWrite(r, lid, l);
    });
    if (graph) { if (busy) dPending.set('__graph', graph); else dWrite(graph); }
    if (full) {
      const keys = new Set(entries.map(r => r && (r.k || r.id)));
      [...byId.values()].forEach(e => { const k = dKeyOf.get(e.id), m = k && dMeta.get(k); if (k && !keys.has(k) && m && m.v === 0 && m.j === dJ(e) && e.id !== busy) { desmosCalc.removeExpression({ id: e.id }); dMeta.delete(k); dKeyOf.delete(e.id); } });
    }
  }
  // the whole-state entry point (room database copy, Desmos opening later): only fills an unversioned graph
  function applyDesmosState(state) {
    if (!desmosCalc || !state) return;
    dEnsureQ();
    if ([...dMeta.values()].some(m => m.v > 0)) return; // live versions beat a saved copy
    const merged = { ...shareableDesmos(state) }, vp = desmosCalc.getState().graph;
    if (vp && vp.viewport) merged.graph = { ...merged.graph, viewport: vp.viewport };
    if (canon(shareableDesmos(desmosCalc.getState())) !== canon(shareableDesmos(state))) desmosCalc.setState(merged, { allowUndo: false });
    dMeta.clear(); dKeyOf.clear(); dSeed(desmosCalc.getState());
  }
  // When you leave a line that changed remotely while you were in it, take the remote version
  // unless you edited it yourself in the meantime (then yours is sent and wins).
  function onDesmosSelectionChange() {
    if (!desmosCalc || !dPending.size) return;
    const busy = desmosCalc.selectedExpressionId;
    const all = desmosList(desmosCalc.getState()), byId = new Map(all.filter(e => !dBlank(e)).map(e => [e.id, e])), used = new Set(all.map(e => e.id));
    [...dPending.entries()].forEach(([k, r]) => {
      const m = dMeta.get(k), lid = k === '__graph' ? null : dLidFor(k, r, used);
      if ((lid && lid === busy) || (k === '__graph' && busy)) return;
      dPending.delete(k);
      if (!dNewer(r, m)) return;
      const l = lid ? byId.get(lid) : null;
      if (k !== '__graph' && l && m && dJ(l) !== m.j) return; // I edited it: mine goes out
      dWrite(r, lid, l);
    });
  }
  // keep the saved copy current while Desmos isn't open on my screen
  function dMergeIntoSaved(entries) {
    const st = savedDesmosState ? JSON.parse(JSON.stringify(savedDesmosState)) : { expressions: { list: [] }, graph: {} };
    const list = desmosList(st);
    entries.forEach(r => {
      const k = r && (r.k || r.id); if (!k) return;
      if (k === '__graph') { st.graph = { ...(r.e || {}), ...(st.graph && st.graph.viewport ? { viewport: st.graph.viewport } : {}) }; return; }
      const id = (r.e && r.e.id) || String(k).split(':').pop();
      const i = list.findIndex(x => x.id === id);
      if (r.e === null || dBlank(r.e)) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = r.e; else list.push(r.e);
    });
    st.expressions = { ...(st.expressions || {}), list };
    savedDesmosState = st;
  }

  // Called by Desmos on every local edit; debounced, then sent to the room.
  function onLocalDesmosChange() {
    clearTimeout(desmosSendTimer);
    desmosSendTimer = setTimeout(() => {
      if (!desmosCalc) return;
      const st = desmosCalc.getState();
      savedDesmosState = st;
      saveWorkspace();
      const lines = dCollect();
      if (!lines.length) return; // only pan/zoom changed, or nothing new
      if (!roomCode || (tutorLocked && !isHost)) return;
      if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'desmos_lines', payload: { sender: peerId, questionId: currentQ().id, lines } });
      if (sb) sb.from('rooms').update({ desmos_state: st, board_widgets: boardWidgets, updated_at: new Date().toISOString() })
        .eq('room_code', roomCode).then(({ error }) => { if (error) console.warn('Room DB update:', error.message); });
    }, 350);
  }

  // Replace on-board widgets with the room's version. A live Desmos is kept (only moved/updated) so it doesn't flicker.
  function applyRemoteWidgets(widgets, desmosState, desmosLines) {
    widgets = Array.isArray(widgets) ? widgets.map(w => ({ ...w })) : [];
    if (desmosState !== undefined && !(Array.isArray(desmosLines) && desmosCalc)) savedDesmosState = desmosState || null; // undefined = leave Desmos alone
    const remoteDesmos = widgets.find(w => w.kind === 'desmos');
    const desmosEl = document.getElementById('desmosBoardWidget');
    const keep = {};
    document.querySelectorAll('.board-widget').forEach(el => {
      if (el === desmosEl) return;
      const w = el._wd, r = w && widgets.find(x => x.id === w.id);
      if (r && el._sync && el._qid === currentQ().id && r.kind === w.kind && (w.kind !== 'formula' || r.formulaId === w.formulaId)) keep[w.id] = el;
      else el.remove();
    });
    const keepDesmos = !!(desmosEl && remoteDesmos && desmosEl._wd); // keep it even while its iframe is still loading
    if (desmosEl && !keepDesmos) { desmosEl.remove(); desmosCalc = null; }
    boardWidgets = widgets;
    widgets.forEach((wd, i) => {
      if (wd.kind === 'desmos' && keepDesmos) {
        const local = Object.assign(desmosEl._wd, wd);
        boardWidgets[i] = local;
        desmosEl.style.left = local.x + 'px'; desmosEl.style.top = local.y + 'px';
        desmosEl.style.width = local.w + 'px'; desmosEl.style.height = local.h + 'px';
        if (desmosCalc) desmosCalc.resize();
        if (Array.isArray(desmosLines) && desmosCalc) dApply(desmosLines, true);
        else if (desmosState !== undefined) applyDesmosState(savedDesmosState);
      } else if (keep[wd.id]) {
        keep[wd.id]._sync(wd);
        boardWidgets[i] = keep[wd.id]._wd;
      } else {
        renderBoardWidget(wd);
      }
    });
  }

  async function joinRoom(code, hostFlag = false) {
    code = (code || '').trim().toUpperCase();
    if (!code) return;

    // 1. Save OLD room first, then wipe in-memory canvas BEFORE switching activeRoom!
    if (hasLoadedCurrentQ && activeRoom !== code) await saveWorkspace();
    clearBoardMemory();

    if (roomChannel && sb) { await sb.removeChannel(roomChannel); roomChannel = null; }

    if (hostFlag) localStorage.setItem('sat_wb_host_' + code, clientId);
    isHost = hostFlag || (localStorage.getItem('sat_wb_host_' + code) === clientId);
    roomCode = code;
    rememberRoom(code);

    const hasSb = sb || await initSupabase(true);
    if (!hasSb) {
      document.getElementById('roomLiveControls').style.display = 'none';
      document.getElementById('leaveRoomBtn').style.display = 'inline-flex';
      setRoomStatus(`⚠️ Local only (${code}) — add Supabase URL & Key in Settings to sync devices`, '#fef3c7', '#92400e');
      await switchQuestion(currentIndex, false, true);
      toast(`Room ${code} (local only — no Supabase key)`);
      return;
    }

    document.getElementById('roomLiveControls').style.display = 'flex';
    document.getElementById('leaveRoomBtn').style.display = 'inline-flex';
    setRoomStatus(`⏳ Connecting to live room ${code}...`, '#f8f9fa', '#111');

    const { data: existing, error: fetchErr } = await sb.from('rooms').select('*').eq('room_code', code).maybeSingle();
    if (fetchErr) {
      console.warn('Room fetch:', fetchErr.message);
      setRoomStatus(`⚠️ DB warning: ${fetchErr.message} (live broadcast still connecting)`, '#fef3c7', '#92400e');
    }

    if (existing) {
      if (existing.host_id === clientId) {
        isHost = true;
        localStorage.setItem('sat_wb_host_' + code, clientId);
      }
      await applyRoomSnapshot(existing);
    } else {
      isHost = true;
      localStorage.setItem('sat_wb_host_' + code, clientId);
      await switchQuestion(currentIndex, false, true);
      const { error: upErr } = await sb.from('rooms').upsert({
        room_code: code, host_id: clientId, tutor_locked: tutorLocked,
        current_question_id: currentQ().id, diagram_scale: diagramScale,
        board_objects: objects, board_widgets: boardWidgets,
        desmos_state: desmosCalc ? desmosCalc.getState() : savedDesmosState,
        updated_at: new Date().toISOString()
      }, { onConflict: 'room_code' });
      if (upErr) console.warn('Room create:', upErr.message);
    }
    document.getElementById('tutorLockToggle').disabled = !isHost;

    const myName = document.getElementById('roomNameInput').value || 'Friend';
    roomChannel = sb.channel(`room:${code}`, { config: { presence: { key: peerId } } });
    wireTiramisuRoom(roomChannel);

    roomChannel
      .on('presence', { event: 'sync' }, () => {
        const st = roomChannel.presenceState();
        const names = Object.values(st).flat().map(u => u.name || 'Friend');
        document.getElementById('roomPeersList').textContent = `Online (${names.length}): ${names.join(', ')}`;
        document.getElementById('roomBadgeText').textContent = `Room ${code} · ${names.length}`;
        setRoomStatus(`🟢 Live in ${code} · ${names.length} online (${names.join(', ')})`, '#dcfce7', '#166534');
        onPresenceSync(st);
      })
      .on('presence', { event: 'join' }, ({ key }) => {
        if (key === peerId) return;
        if (isHost || objects.length || boardWidgets.length) {
          roomChannel.send({ type: 'broadcast', event: 'board_sync', payload: { ...boardPayload(), to: key } });
        }
      })
      .on('broadcast', { event: 'request_sync' }, ({ payload }) => {
        if (payload.sender === peerId) return;
        if (isHost || objects.length || boardWidgets.length) {
          roomChannel.send({ type: 'broadcast', event: 'board_sync', payload: { ...boardPayload(), to: payload.sender } });
        }
      })
      .on('broadcast', { event: 'board_ops' }, ({ payload }) => {
        if (payload.sender === peerId) return;
        if (payload.questionId !== currentQ().id) {
          // we're on another question: ask for the full board (that also switches us)
          roomChannel.send({ type: 'broadcast', event: 'request_sync', payload: { sender: peerId } });
          return;
        }
        applyBoardOps(payload);
        if (payload.diagramScale && payload.diagramScale !== diagramScale) { diagramScale = payload.diagramScale; applyDiagramScaleUI(); }
        if (typeof payload.tutorLocked === 'boolean') { tutorLocked = payload.tutorLocked; document.getElementById('tutorLockToggle').checked = tutorLocked; }
        renderBoard();
        saveWorkspace();
      })
      .on('broadcast', { event: 'react' }, ({ payload }) => {
        if (payload.sender === peerId || payload.questionId !== currentQ().id) return;
        if (payload.sticker) { floatSticker(payload.wx, payload.wy, payload.sticker, payload.name); return; }
        floatEmoji(payload.wx, payload.wy, payload.emoji, payload.name);
        if (payload.emoji === '❓') toast(`❓ ${payload.name} is lost here`);
      })
      .on('broadcast', { event: 'replay_start' }, ({ payload }) => {
        if (payload.sender === peerId || payload.questionId !== currentQ().id) return;
        toast(`▶ ${payload.name} is replaying the explanation`);
        startReplay(false, payload.speed);
      })
      .on('broadcast', { event: 'text_live' }, ({ payload }) => {
        if (payload.sender === peerId) return;
        if (payload.done || payload.questionId !== currentQ().id) delete peerTexts[payload.sender];
        else peerTexts[payload.sender] = { ...payload, t: Date.now() };
        renderBoard();
      })
      .on('broadcast', { event: 'obj_upsert' }, ({ payload }) => {
        if (payload.sender === peerId) return;
        if (payload.questionId !== currentQ().id) return;
        mergeRemoteObject(payload.obj);
        renderBoard();
        saveWorkspace();
      })
      .on('broadcast', { event: 'board_sync' }, async ({ payload }) => {
        if (payload.sender === peerId) return;
        if (payload.to && payload.to !== peerId) return; // a reply meant for someone who just joined
        if (payload.questionId && payload.questionId !== currentQ().id) {
          const idx = QUESTIONS.findIndex(q => q.id === payload.questionId);
          if (idx !== -1) await switchQuestion(idx, true);
        }
        closeUndo();
        setObjects(payload.objects || []);
        // keep what I'm drawing right now
        if (pState && pState.obj && pState.obj.id && !objects.some(o => o.id === pState.obj.id)) objects.push(pState.obj);
        diagramScale = payload.diagramScale || 1;
        tutorLocked = !!payload.tutorLocked;
        if (Array.isArray(payload.boardWidgets)) applyRemoteWidgets(payload.boardWidgets, payload.desmosState, payload.desmosLines);
        if (payload.answer && payload.answer.qid === currentQ().id) { answerState = payload.answer; paintAnswer(); }
        snapshotSynced();
        document.getElementById('tutorLockToggle').checked = tutorLocked;
        applyDiagramScaleUI();
        renderBoard();
        await saveWorkspace();
      })
      .on('broadcast', { event: 'answer_state' }, ({ payload }) => {
        if (payload.sender === peerId || !payload.state || payload.state.qid !== currentQ().id) return;
        answerState = payload.state; paintAnswer();
      })
      .on('broadcast', { event: 'answer_check' }, ({ payload }) => {
        if (payload.sender === peerId) return;
        const sameQ = payload.questionId === currentQ().id;
        if (payload.correct && payload.kind && sameQ) celebrate(payload.kind, payload.name, payload.streak);
        else toast(`${payload.name} answered ${payload.shown}${sameQ ? '' : ' (other question)'} — ${payload.correct ? 'correct ✓' : 'not yet'}`);
      })
      .on('broadcast', { event: 'desmos_lines' }, ({ payload }) => {
        if (payload.sender === peerId || payload.questionId !== currentQ().id) return;
        if (desmosCalc) { dApply(payload.lines); savedDesmosState = desmosCalc.getState(); }
        else dMergeIntoSaved(payload.lines || []);
        saveWorkspace();
      })
      .on('broadcast', { event: 'cursor' }, ({ payload }) => {
        if (payload.sender === peerId || payload.pid === peerId) return;
        if (payload.cid === clientId && !Object.values(people).some(p => p.pid === payload.pid && p.presence)) return;
        const pKey = payload.pid || payload.sender;
        peers[pKey] = { ...payload, t: Date.now() }; // our clock: phones and laptops disagree on time
        seePerson({ cid: payload.cid || payload.sender, pid: payload.pid, name: payload.name, color: payload.color });
        if (payload.tool === 'laser') {
          if (!peerLasers[pKey]) peerLasers[pKey] = { points: [] };
          if (payload.laserActive) {
            peerLasers[pKey].points.push({ x: payload.wx, y: payload.wy, t: Date.now() });
          }
          peerLasers[pKey].wx = payload.wx;
          peerLasers[pKey].wy = payload.wy;
          peerLasers[pKey].t = Date.now();
          renderBoard();
        }
        renderPeerCursors();
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await roomChannel.track({ id: peerId, cid: clientId, name: myName, color: settings.myColor });
          onRoomJoined();
          await roomChannel.send({ type: 'broadcast', event: 'request_sync', payload: { sender: peerId } });
          toast(`Connected live to room ${code}`);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRoomStatus(`🔴 Realtime connection error (${status})`, '#fee2e2', '#991b1b');
        }
      });
  }

  async function leaveRoom(reloadBoard = true) {
    if (hasLoadedCurrentQ) await saveWorkspace();
    clearBoardMemory();
    if (roomChannel && sb) await sb.removeChannel(roomChannel);
    roomChannel = null; roomCode = null; isHost = false; peers = {};
    onRoomLeft();
    Object.keys(peerLasers).forEach(k => delete peerLasers[k]);
    document.getElementById('cursorsLayer').innerHTML = '';
    document.getElementById('roomLiveControls').style.display = 'none';
    document.getElementById('leaveRoomBtn').style.display = 'none';
    setRoomStatus('Just you: this board is only on this device', '#f8f9fa', '#111');
    rememberRoom('LOCAL');
    if (reloadBoard) {
      await switchQuestion(currentIndex, false, true);
      toast('Back to your own board');
    }
  }

  async function applyRoomSnapshot(r) {
    if (r.current_question_id) {
      const idx = QUESTIONS.findIndex(q => q.id === r.current_question_id);
      if (idx !== -1) await switchQuestion(idx, true);
    }
    const remoteObjs = r.board_objects || [];
    const remoteWidgets = Array.isArray(r.board_widgets) ? r.board_widgets : [];
    if (remoteObjs.length || remoteWidgets.length || r.desmos_state) {
      closeUndo();
      setObjects(remoteObjs);
      diagramScale = Number(r.diagram_scale) || 1;
      applyRemoteWidgets(remoteWidgets, r.desmos_state || null);
      await saveWorkspace();
    } else {
      await loadWorkspace();
    }
    tutorLocked = !!r.tutor_locked;
    document.getElementById('tutorLockToggle').checked = tutorLocked;
    snapshotSynced();
    applyDiagramScaleUI();
    renderBoard();
  }

  // full = whole board (question switch). Otherwise only what changed since the last send.
  let dbWriteTimer = null, lastMeta = '';
  function broadcastBoard(full = false, forceDb = false) {
    if (!roomCode) return;
    if (tutorLocked && !isHost) return;
    if (full) {
      snapshotSynced();
      if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'board_sync', payload: boardPayload() });
    } else {
      const o = diffAgainst(objects, syncedObjs), w = diffAgainst(boardWidgets, syncedWidgets);
      const meta = JSON.stringify([diagramScale, tutorLocked]);
      const changed = o.up.length || o.del.length || w.up.length || w.del.length || meta !== lastMeta;
      lastMeta = meta;
      if (changed && roomChannel) roomChannel.send({ type: 'broadcast', event: 'board_ops', payload: {
        sender: peerId, questionId: currentQ().id, objUp: o.up, objDel: o.del, wUp: w.up, wDel: w.del, diagramScale, tutorLocked } });
      if (!changed && !forceDb) return;
    }
    // the room's saved copy (for people who join later) — at most about once a second
    clearTimeout(dbWriteTimer);
    dbWriteTimer = setTimeout(writeRoomDb, full ? 0 : 900);
  }
  function writeRoomDb() {
    if (!roomCode) return;
    if (sb && (!tutorLocked || isHost)) {
      sb.from('rooms').update({
        tutor_locked: tutorLocked,
        current_question_id: currentQ().id,
        diagram_scale: diagramScale,
        board_objects: objects,
        board_widgets: boardWidgets,
        desmos_state: desmosCalc ? desmosCalc.getState() : savedDesmosState,
        updated_at: new Date().toISOString()
      }).eq('room_code', roomCode).then(({ error }) => {
        if (error) console.warn('Room DB update:', error.message);
      });
    }
  }

  function renderPeerCursors() { renderPeerCursorsNew(); }

  /* ==================== QUESTION LOADING & SWITCHING ==================== */
  function currentQ() { return QUESTIONS[currentIndex] || { id: 'empty', topic: 'Empty', num: '', difficulty: '', prompt: 'No questions loaded.', diagramHtml: '', type: 'mcq', choices: {}, answer: '', formulas: [] }; }

  async function switchQuestion(idx, fromRemote = false, forceReload = false) {
    if (pState) {
      clearTimeout(pState.timer);
      if (pState.mode === 'stroke' && tool === 'pen' && !pState.snapped && window.__tiramisuFeel) {
        tryScribbleErase(pState.obj);
      }
      pState = null;
    }
    if (dbWriteTimer) { clearTimeout(dbWriteTimer); dbWriteTimer = null; writeRoomDb(); }
    commitText();
    if (hasLoadedCurrentQ && QUESTIONS.length && currentQ().id !== 'empty') {
      await saveWorkspace();
    }
    if (idx !== currentIndex) logLeft();
    hasLoadedCurrentQ = false;
    currentIndex = QUESTIONS.length ? (idx + QUESTIONS.length) % QUESTIONS.length : 0;
    const q = currentQ();
    /* ==================== NUET: exam follows the open question ==================== */
    if (q.id !== 'empty' && !inExam(q, currentExam)) setExam(examOf(q));
    /* END NUET */
    picked = null;
    if (typeof stopReplay === 'function' && replay) stopReplay();
    customDiagramImg = null;
    soloRevealed = false;

    document.getElementById('qMetaLabel').innerHTML = `<span class="topic">${escHtml(q.topic)}</span>${escHtml(setRun.numLabel(q))}`;
    /* ==================== NUET: nav pill ==================== */
    document.getElementById('qNavTopic').textContent = q.photo ? `${topicShort(q)} · ${String(q.num).replace('#', 'Q')}` : q.topic;
    /* END NUET */
    if (window.__tiramisuFeel) animateCard();
    missedThisVisit = false;
    recorder.opened();
    updateNavText();
    document.getElementById('qPrompt').innerHTML = q.prompt;

    const diagWrap = document.getElementById('qDiagramWrap');
    const diagBox = document.getElementById('diagramBox');
    if (q.diagramHtml) {
      diagWrap.style.display = 'flex';
      diagBox.innerHTML = q.diagramHtml;
    } else {
      diagWrap.style.display = 'none';
      diagBox.innerHTML = '';
    }

    document.getElementById('questionCard').classList.toggle('nuet', !!q.photo);
    const choicesEl = document.getElementById('qChoices');
    const gridEl = document.getElementById('qGridIn');
    if (q.type === 'mcq') {
      choicesEl.style.display = 'grid';
      gridEl.style.display = 'none';
      choicesEl.innerHTML = Object.entries(q.choices).map(([k, v]) => `
        <div class="choice-chip" data-choice="${k}">
          <span class="choice-letter-hit" data-pick="${k}">${k}</span>
          <span>${v}</span>
        </div>
      `).join('');
      choicesEl.querySelectorAll('.choice-letter-hit').forEach(btn => {
        btn.onclick = (e) => { e.stopPropagation(); setAnswer({ pick: btn.dataset.pick, result: null }); };
      });
      const hint = document.getElementById('qHint'); if (hint) hint.textContent = 'Tap a letter to pick it. Writing over the options is fine.';
    } else {
      choicesEl.style.display = 'none';
      gridEl.style.display = 'flex';
      const hint = document.getElementById('qHint'); if (hint) hint.textContent = 'Type the answer, then check. 3/4 and 0.75 both work.';
      document.getElementById('gridInField').value = '';
    }

    updateStarUI();
    renderMath(document.getElementById('questionCard'));
    renderFormulas();
    renderQuestionBrowser();

    document.querySelectorAll('.board-widget').forEach(w => w.remove());
    if (desmosCalc) desmosCalc = null;
    closeUndo();
    setObjects([]); boardWidgets = []; desmosPhotos = []; savedDesmosState = null; diagramScale = 1;
    clearSel();

    if (!fromRemote || forceReload) await loadWorkspace();
    hasLoadedCurrentQ = true;
    applyDiagramScaleUI();
    renderPhotos();
    renderBoard();
    /* ==================== NUET: S1 solving page ==================== */
    if (q.id !== 'empty') { solve.show(q, setRun.showOpts(q)); if (answerState && answerState.qid === q.id) paintAnswer(); } else solve.hide(); // SAT and NUET share the one card
    /* END NUET */
    if (!fromRemote && !forceReload) broadcastBoard(true);
    else snapshotSynced();
  }

  function updateStarUI() {
    const st = progress[currentQ().id] || {};
    const sb = document.getElementById('starQuestionBtn');
    sb.classList.toggle('on', !!st.starred);
    const lb = sb.querySelector('span'); if (lb) lb.textContent = st.starred ? 'Starred' : 'Star';
  }
  document.getElementById('starQuestionBtn').onclick = () => {
    const id = currentQ().id;
    progress[id] = { ...(progress[id] || {}), starred: !(progress[id] && progress[id].starred) };
    localStorage.setItem('sat_wb_progress', JSON.stringify(progress));
    updateStarUI(); renderQuestionBrowser(); updateNavText(); syncProfileToSupabase();
  };

  // Shared answer: a picked letter (gray), and after Check green/red, show on everyone's question card.
  let answerState = null; // { qid, pick, val, result: 'correct' | 'wrong' | null, by, byPeer }
  function paintAnswer() {
    const q = currentQ();
    const st = answerState && answerState.qid === q.id ? answerState : null;
    // The S1 card shows a friend's pick or typed answer as a badge; same answer_state message as before.
    if (solve.active()) solve.shared(st, st && { mine: st.byPeer === peerId, name: st.by || 'Friend', color: st.color, letter: initial(st.by) });
    document.querySelectorAll('#qChoices .choice-chip').forEach(c => { c.classList.remove('selected', 'correct', 'wrong'); const t = c.querySelector('.pick-by'); if (t) t.remove(); });
    const field = document.getElementById('gridInField');
    field.classList.remove('correct', 'wrong');
    if (!st) { if (window.__tiramisuFeel) animateAnswer(); return; }
    const who = st.byPeer !== peerId && st.by ? `<span class="pick-by" title="${escHtml(st.by)}" style="background:${escHtml(st.color || '#6E5A4C')}">${escHtml(initial(st.by))}</span>` : '';
    if (q.type === 'mcq') {
      picked = st.pick || null;
      const chip = st.pick && document.querySelector(`#qChoices .choice-chip[data-choice="${st.pick}"]`);
      if (chip) { chip.classList.add(st.result || 'selected'); if (who) chip.insertAdjacentHTML('beforeend', who); }
    } else {
      if (st.byPeer !== peerId || document.activeElement !== field) field.value = st.val || '';
      if (st.result) field.classList.add(st.result);
    }
    if (window.__tiramisuFeel) animateAnswer();
  }
  function setAnswer(patch) {
    answerState = { qid: currentQ().id, byPeer: peerId, by: document.getElementById('roomNameInput').value || 'Friend', color: settings.myColor, ...patch };
    paintAnswer();
    if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'answer_state', payload: { sender: peerId, state: answerState } });
  }
  let gridSendTimer = null;
  document.getElementById('gridInField').addEventListener('input', (e) => {
    clearTimeout(gridSendTimer);
    const val = e.target.value;
    gridSendTimer = setTimeout(() => setAnswer({ val, result: null }), 300);
  });

  // Wrong list: a wrong answer puts the question on it. It comes off only when the question
  // is answered correctly on the FIRST try of a later visit (so A-B-C-D guessing doesn't clear it).
  let missedThisVisit = false;
  /* ---- the log: every answer with its time, how long it took and whether it was the first try (src/you/record.js) ---- */
  const recorder = createRecorder({ kv: { get: idbGet, set: idbSet, keys: idbKeys }, storage: localStorage });
  let answeredThisVisit = false;
  const withMe = () => (roomChannel ? Object.values(people).filter(p => p.cid !== clientId && (p.presence || Date.now() - p.t < 30000)).map(p => p.name).filter(Boolean) : []);
  function logAnswer(q, ok, shown, info) {
    try {
      const { set, ms, ...extra } = info || {};
      const s = solve.getState();
      recorder.answered(q, { ok, shown: String(shown ?? ''), again: missedThisVisit, before: progress[q.id], exam: examOf(q), people: withMe(),
        ms: info ? ms : s && s.id === q.id ? s.ms : null, set,
        extra: info ? extra : { ink: objects.some(o => o.type === 'stroke' && !o.optMark) ? 1 : 0, ...(filterTopic !== 'ALL' ? { own: 1 } : {}) } });
      answeredThisVisit = true;
    } catch (e) { console.warn('[log]', e); } // the history must never stop an answer
  }
  /** Called when the open question is about to change, or the page is closing. */
  function logLeft() {
    try {
      const s = hasLoadedCurrentQ && !answeredThisVisit && solve.getState();
      if (s && !s.run && s.id === currentQ().id) recorder.left(currentQ(), s.ms, examOf(currentQ()), withMe());
      answeredThisVisit = false;
    } catch (e) { console.warn('[log]', e); }
  }
  for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, () => recorder.idle.touch(Date.now()), { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { recorder.idle.away(Date.now()); recorder.absorb(); } else recorder.idle.back(Date.now());
  });
  window.addEventListener('pagehide', logLeft);
  function recordAnswer(q, correct, shown, quiet, info) {
    logAnswer(q, correct, shown, info); // the history (src/you/record.js); must run before progress changes
    const st = { ...(progress[q.id] || {}) };
    let kind = null;
    if (correct) {
      st.solved = true;
      if (!missedThisVisit) {
        streak++;
        kind = st.wrong ? 'comeback' : streak >= 3 ? 'streak' : 'correct';
        if (st.wrong) st.wrong = false; // first try on a later visit: off the Wrong list
      } else { streak = 0; kind = 'gotthere'; }
    } else {
      streak = 0;
      if (!missedThisVisit) st.wrongCount = (st.wrongCount || 0) + 1;
      st.wrong = true; missedThisVisit = true;
      if (!quiet) toast('Not yet. Added to the Wrong list.');
    }
    if (kind && !quiet) celebrate(kind, null, streak); // S1 runs quiet: no banner, no confetti
    progress[q.id] = st;
    localStorage.setItem('sat_wb_progress', JSON.stringify(progress));
    renderQuestionBrowser(); updateNavText(); syncProfileToSupabase();
    if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'answer_check', payload: {
      sender: peerId, name: document.getElementById('roomNameInput').value || 'Friend', questionId: q.id, shown, correct, kind, streak } });
  }
  document.getElementById('checkStatusChip').onclick = () => {
    if (solve.active()) { solve.check(); return; } // NUET: Enter checks on the S1 card
    const q = currentQ();
    if (q.type === 'mcq') {
      if (!picked) { toast('Pick an answer first: tap its letter'); return; }
      if (!q.answer) { toast('No answer key saved for this one'); return; }
      const ok = picked === q.answer;
      setAnswer({ pick: picked, result: ok ? 'correct' : 'wrong' });
      recordAnswer(q, ok, picked);
    } else {
      const val = document.getElementById('gridInField').value.trim();
      if (!val) return;
      const evalNum = (s) => s.includes('/') ? (Number(s.split('/')[0]) / Number(s.split('/')[1])) : Number(s);
      const ok = Math.abs(evalNum(val) - evalNum(String(q.answer))) < 0.001;
      clearTimeout(gridSendTimer);
      setAnswer({ val, result: ok ? 'correct' : 'wrong' });
      recordAnswer(q, ok, val);
    }
  };

  document.getElementById('prevQBtn').onclick = () => stepCollection(-1);
  document.getElementById('nextQBtn').onclick = () => stepCollection(1);

  /* ==================== CAMERA, PAN & SMART CLICK-THROUGH ==================== */
  const boardStage = document.getElementById('boardStage');
  const worldLayer = document.getElementById('worldLayer');
  const boardCanvas = document.getElementById('boardCanvas');
  const ctx = boardCanvas.getContext('2d');

  // Everything that happens on screen when the view moves. The camera knows
  // none of it: it changes three numbers and says so, and this listens.
  onCameraChange(applyCamera);
  function applyCamera() {
    worldLayer.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
    document.getElementById('boardZoomReset').textContent = Math.round(cam.z * 100) + '%';
    boardStage.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
    renderBoard();
    renderPeerCursors();
    if (window.__satTextLayout) window.__satTextLayout();
    if (window.__tiramisu) onCameraMoved();
    const cw = document.getElementById('cardsBoardWidget'); if (cw && cw._localZoom) cw._localZoom();
  }
  window.__w2s = worldToScreen;

  const PASSTHROUGH_SEL = '.bw-head, .bw-resize, .desmos-embed, #diagCopyBtn, .choice-letter-hit, #checkStatusChip, #starQuestionBtn, .gridin-row, .s1-hit, .k-interactive, .board-widget button, .board-widget input, .cw-top, .cw-view';
  function updateSmartPassThrough(clientX, clientY) {
    if (touchUI || pState || rightPan || spaceHeld) return;
    if (tool === 'cursor') { boardCanvas.classList.add('pass-through'); return; }
    if (!settings.smartPass) { boardCanvas.classList.remove('pass-through'); return; }
    const els = document.elementsFromPoint(clientX, clientY);
    const sel = drawsOverWindows() ? '.board-widget, #diagCopyBtn, .choice-letter-hit, #checkStatusChip, #starQuestionBtn, .gridin-row, .s1-hit' : PASSTHROUGH_SEL;
    const overInteractive = els.some(el => el.matches && el.matches(sel));
    boardCanvas.classList.toggle('pass-through', overInteractive);
  }

  boardStage.addEventListener('pointermove', (e) => {
    updateSmartPassThrough(e.clientX, e.clientY);
    if (roomChannel && Date.now() - lastCursorSend > 28) {
      lastCursorSend = Date.now();
      const w = screenToWorld(e.clientX, e.clientY);
      roomChannel.send({
        type: 'broadcast', event: 'cursor',
        payload: curPayload({ wx: w.x, wy: w.y, tool, laserActive })
      });
    }
  }, true);

  boardStage.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ==================== TOOL WHEEL (C6) ==================== */
  // The wheel is src/desk/tool-wheel.js. Its right-button listener goes first, before the pan's own.
  const toolWheel = createToolWheel({
    tool: () => tool,
    ink: () => inkColor,
    keyOf: (t) => keyName(settings.keybinds[t]),
    // never mid-stroke, and never under another screen
    canOpen: () => !pState && !rightPan && !deskState.open && !drills.isOpen() && !pause.isOpen()
      && !document.querySelector('.modal-backdrop.show, .nuet-back.show, #keysHelp.show'),
    moved: (p) => { lastBoardPtr = p; },
    pick: (t, at) => { hideTip(); if (t === 'shape') openShapesAt(at); else if (t !== tool) { setTool(t); maybeTip(t); } },
  });
  toolWheel.setKey((e) => e.code === settings.keybinds.wheel);
  toolWheel.onRightTap(boardStage, { on: () => settings.wheelRight !== false, pans: () => Number(settings.panButton) === 2 });
  toolWheel.onChipHold(document.querySelector('#barTL .logo'), () => settings.wheelChip !== false);

  let rightPan = null;
  boardStage.addEventListener('pointerdown', (e) => {
    if (e.button === Number(settings.panButton)) {
      e.preventDefault(); e.stopPropagation();
      rightPan = { sx: e.clientX - cam.x, sy: e.clientY - cam.y };
      boardStage.style.cursor = 'grabbing';
    }
  }, true);
  // Windows (Desmos, formula cards) with a drawing tool: DRAG across a window = draw on top of it,
  // TAP a window = open it for use (blue outline). Tap the board outside it (or Esc) to close it again.
  // Cursor and Select always use windows directly.
  const drawsOverWindows = () => tool !== 'cursor' && tool !== 'select' && !spaceHeld;
  let activeWin = null, winPending = null, winTipShown = false;
  function refreshShields() {
    if (activeWin && !activeWin.isConnected) activeWin = null;
    const on = drawsOverWindows();
    document.querySelectorAll('#worldLayer > .board-widget').forEach(w => {
      let sh = w.querySelector(':scope > .bw-shield');
      if (!sh) { sh = document.createElement('div'); sh.className = 'bw-shield'; w.appendChild(sh); }
      const head = w.querySelector(':scope > .bw-head');
      sh.style.top = (head ? head.offsetHeight : 0) + 'px';
      w.classList.toggle('bw-shielded', on && w !== activeWin);
    });
  }
  new MutationObserver(() => refreshShields()).observe(worldLayer, { childList: true });
  function setActiveWin(el) {
    el = el || null;
    if (activeWin === el) return;
    if (activeWin) activeWin.classList.remove('bw-active');
    activeWin = el;
    if (activeWin) activeWin.classList.add('bw-active');
    else if (document.activeElement && document.activeElement.tagName === 'IFRAME') document.activeElement.blur();
    refreshShields();
  }
  function openWindowByTap(el, x, y) {
    setActiveWin(el);
    if (!winTipShown) { winTipShown = true; toast('Window open — tap the board outside it to draw again'); }
    if (el.id === 'desmosBoardWidget') { const f = el.querySelector('iframe'); if (f) try { f.focus(); } catch {} return; }
    // pass the tap on to what's under it (a button, a chip, a unit-circle point…)
    requestAnimationFrame(() => {
      const t = document.elementFromPoint(x, y);
      if (!t || !el.contains(t)) return;
      const hit = (t.closest && t.closest('button, input, select, a, .cw-item, .chip-btn, [data-d]')) || t;
      if (hit.tagName === 'INPUT' || hit.tagName === 'SELECT') hit.focus();
      else hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window }));
    });
  }
  function startPendingWin() {
    const p = winPending; if (!p || p.started) return;
    p.started = true;
    if (touchUI) stageDown(p.ev); else onBoardDown(p.ev);
  }
  boardStage.addEventListener('pointerdown', (e) => {
    const t = e.target, win = t.closest ? t.closest('.board-widget') : null;
    if (activeWin && win !== activeWin) { // tapping anywhere else closes the open window (and only does that)
      setActiveWin(null);
      if (!win && !(t.closest && t.closest(UI_TARGETS))) { e.preventDefault(); e.stopPropagation(); return; }
    }
    if (!win || win === activeWin || !drawsOverWindows() || t.closest('.bw-head, .bw-resize')) return;
    if (e.button === Number(settings.panButton) || e.button === 1) return;
    e.preventDefault(); e.stopPropagation();
    try { boardStage.setPointerCapture(e.pointerId); } catch {}
    if (winPending && winPending.id !== e.pointerId) { startPendingWin(); if (touchUI) stageDown(e); return; } // 2nd finger: pinch
    winPending = { el: win, id: e.pointerId, x: e.clientX, y: e.clientY, ev: e, started: false };
  }, true);
  boardStage.addEventListener('pointermove', (e) => {
    const p = winPending; if (!p || e.pointerId !== p.id) return;
    if (!p.started) { if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) return; startPendingWin(); }
    if (!touchUI) onBoardMove(e); // on touch screens the stage handler takes it from here
  }, true);
  const endPendingWin = (e) => {
    const p = winPending; if (!p || e.pointerId !== p.id) return;
    winPending = null;
    if (!p.started) { if (e.type === 'pointerup') openWindowByTap(p.el, p.x, p.y); return; }
    if (!touchUI) onBoardUp(e);
  };
  boardStage.addEventListener('pointerup', endPendingWin, true);
  boardStage.addEventListener('pointercancel', endPendingWin, true);
  window.addEventListener('pointermove', (e) => {
    if (!rightPan) return;
    panTo(e.clientX - rightPan.sx, e.clientY - rightPan.sy);
  });
  window.addEventListener('pointerup', () => {
    if (rightPan) { rightPan = null; boardStage.style.cursor = ''; setTool(tool, shapeType); }
  });

  boardStage.addEventListener('wheel', (e) => {
    if (e.target.closest('.side-drawer') || e.target.closest('.desmos-embed') || e.target.closest('.modal') || e.target.closest('.board-widget .bw-body')) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (settings.wheelMode === 'alwaysZoom' || e.ctrlKey || e.metaKey) {
      const clamped = Math.max(-45, Math.min(45, dy));
      const speed = (Number(settings.zoomSpeed) || 22) / 10000;
      zoomAt(e.clientX, e.clientY, Math.exp(-clamped * speed));
    } else {
      panBy(-e.deltaX, -e.deltaY);
    }
  }, { passive: false });

  // Pinch / Ctrl+scroll anywhere (over Desmos, a toolbar, a window…) zooms the BOARD, never the whole web page,
  // so the buttons can't get pushed off the screen.
  function ctrlWheelZoom(e, x, y) {
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    const speed = (Number(settings.zoomSpeed) || 22) / 10000;
    zoomAt(x, y, Math.exp(-Math.max(-45, Math.min(45, dy)) * speed));
  }
  window.addEventListener('wheel', (e) => {
    if (deskState.open) return;   // the PDF Desk has its own wheel
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.target.closest && e.target.closest('.side-drawer, .modal')) return;
    ctrlWheelZoom(e, e.clientX, e.clientY);
  }, { passive: false, capture: true });
  window.addEventListener('keydown', (e) => {
    if (deskState.open) return;   // the PDF Desk handles its own keys
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code)) {
      e.preventDefault();
      if (e.code === 'Digit0' || e.code === 'Numpad0') resetCamera();
      else zoomAt(window.innerWidth / 2, window.innerHeight / 2, /Minus|Subtract/.test(e.code) ? 0.86 : 1.16);
    }
  }, true);

  document.getElementById('boardZoomOut').onclick = () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 0.86);
  document.getElementById('boardZoomIn').onclick = () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1.16);
  document.getElementById('boardZoomReset').onclick = () => resetCamera();

  /* ==================== DIAGRAM SCALE + LINKED INK ==================== */
  function getDiagramWorldRect() {
    const r = document.getElementById('diagramBox').getBoundingClientRect();
    return { x: (r.left - cam.x) / cam.z, y: (r.top - cam.y) / cam.z, w: r.width / cam.z, h: r.height / cam.z, cx: (r.left + r.width / 2 - cam.x) / cam.z, cy: (r.top - cam.y) / cam.z };
  }
  function applyDiagramScaleUI() {
    const box = document.getElementById('diagramBox');
    box.style.transform = `scale(${diagramScale})`;
    const baseH = box.scrollHeight || 220;
    box.style.marginBottom = `${Math.max(0, (diagramScale - 1) * baseH)}px`;
  }

  /* ==================== DRAWING ENGINE ==================== */
  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    boardCanvas.width = Math.floor(window.innerWidth * dpr);
    boardCanvas.height = Math.floor(window.innerHeight * dpr);
    applyCamera();
  }
  window.addEventListener('resize', resizeCanvas);

  // Undo, the undo stacks and what they are keyed by are desk/board.js now.
  // What stays here is what the screen does once one has been applied, which
  // is handed to bindUndo() down in SAVE / LOAD / PACK.
  document.getElementById('undoBtn').onclick = undo;
  document.getElementById('redoBtn').onclick = redo;

  function setTool(nextTool, nextShape = null) {
    if (nextTool !== 'text') commitText();
    tool = nextTool; shapeType = nextShape;
    document.querySelectorAll('.toolbar-top .tbtn[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === nextTool));
    document.getElementById('shapesBtn').classList.toggle('active', nextTool === 'shape');
    boardCanvas.classList.toggle('pass-through', nextTool === 'cursor' && !spaceHeld);
    if (typeof refreshShields === 'function') refreshShields();
    const st = typeof myCursorStyle === 'function' ? myCursorStyle() : 'arrow';
    const sz = (st === 'pusheen' || st === 'korilakkuma') ? 52 : 28;
    const hs = Math.round(sz * 2 / 24);
    const myCur = `url("data:image/svg+xml,${encodeURIComponent(cursorSvg(st, typeof myColor === 'function' ? myColor() : inkColor, sz))}") ${hs} ${hs}, auto`;
    boardStage.style.cursor = spaceHeld ? 'grab' : myCur;
    boardCanvas.style.cursor = spaceHeld ? 'grab' : nextTool === 'text' ? 'text' : myCur;
    if (nextTool !== 'select') { clearSel(); renderBoard(); }
    updateTray();
  }
  document.querySelectorAll('.toolbar-top .tbtn[data-tool]').forEach(b => { b.onclick = () => { setTool(b.dataset.tool); maybeTip(b.dataset.tool); }; });
  boardCanvas.addEventListener('pointerdown', () => { if (tipShown) setTimeout(hideTip, 1200); });

  function renderColorPalette() { renderColorPaletteNew(); }
  document.querySelectorAll('#inkStyleBar .tbtn[data-width]').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('#inkStyleBar .tbtn[data-width]').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); inkWidth = parseFloat(b.dataset.width);
    };
  });
  document.getElementById('snapBtn').onclick = () => { snapOn = !snapOn; document.getElementById('snapBtn').classList.toggle('active', snapOn); };

  const grids = ['grid-dot', 'grid-square', 'grid-none'];
  function applyGrid(g) { grids.forEach(x => boardStage.classList.remove(x)); if (g !== 'grid-none') boardStage.classList.add(g); }
  document.getElementById('gridBtn').onclick = () => {
    const cur = grids.findIndex(g => boardStage.classList.contains(g));
    const nxt = grids[(cur + 1) % grids.length];
    applyGrid(nxt); settings.defaultGrid = nxt; saveSettings();
  };

  const shapesBtn = document.getElementById('shapesBtn');
  const shapesMenu = document.getElementById('shapesMenu');
  const shapesHome = shapesMenu.parentElement;
  shapesBtn.onclick = (e) => {
    e.stopPropagation();
    if (shapesMenu.parentElement !== shapesHome) { shapesMenu.classList.remove('show', 'at-pen'); shapesMenu.style.left = shapesMenu.style.top = ''; shapesHome.appendChild(shapesMenu); }
    shapesMenu.classList.toggle('show');
  };
  // From the tool wheel: the same menu, but beside the pen instead of down at the toolbar.
  function openShapesAt(p) {
    document.body.appendChild(shapesMenu);
    shapesMenu.classList.add('show', 'at-pen');
    const w = shapesMenu.offsetWidth, h = shapesMenu.offsetHeight;
    shapesMenu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, p.x + 10)) + 'px';
    shapesMenu.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, p.y - 30)) + 'px';
  }
  window.addEventListener('click', () => shapesMenu.classList.remove('show'));
  shapesMenu.querySelectorAll('button[data-shape]').forEach(b => { b.onclick = () => { setTool('shape', b.dataset.shape); shapesMenu.classList.remove('show'); }; });
  shapesMenu.querySelectorAll('button[data-stamp]').forEach(b => {
    b.onclick = () => {
      shapesMenu.classList.remove('show'); pushUndo();
      const id = 'o_' + Date.now();
      const c = screenToWorld(window.innerWidth * 0.65, window.innerHeight * 0.5);
      objects.push({ id, own: clientId, type: 'stamp', kind: b.dataset.stamp, x: c.x - 85, y: c.y - 70, w: 170, h: 140, color: inkColor });
      selectedId = id; setTool('select'); renderBoard(); saveWorkspace(); broadcastBoard();
    };
  });

  // getBounds and hitTest are desk/canvas.js.

  function isInsideDiagram(pt) {
    if (!currentQ().diagramHtml && !customDiagramImg) return false;
    const r = getDiagramWorldRect();
    return pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h;
  }

  /* ==================== SMART SNAP ==================== */
  // The geometry of it is desk/snap.js, which reads no globals: this is the
  // board state it is handed. drawPoly stays here, with the renderer.
  const snapWorld = () => ({ objects, zoom: cam.z, snapToGrid, getBounds });
  // drawPoly is desk/strokes.js now, with the other painters.

  function renderBoard(targetCtx = ctx, skipCam = false) {
    if (targetCtx === ctx && window.__tiramisuFeel) watchInk();
    if (!skipCam) {
      const dpr = window.devicePixelRatio || 1;
      targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      targetCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      targetCtx.save();
      targetCtx.translate(cam.x, cam.y);
      targetCtx.scale(cam.z, cam.z);
    }

    const liveTexts = Object.values(peerTexts).filter(t => Date.now() - t.t < 20000);
    const liveIds = new Set(liveTexts.map(t => t.id).filter(Boolean));
    const drawList = (window.__satReplayObjs || objects), ordered = drawList.filter(o => o.type === 'grid').concat(drawList.filter(o => o.type !== 'grid'));
    for (const o of ordered) {
      if (o === window.__satEditingText) continue; // being edited in the text box
      if (liveIds.has(o.id)) continue; // someone else is editing it — their live version is drawn below
      targetCtx.save();
      if (o.type === 'stroke') {
        paintStroke(targetCtx, o);   // desk/ink.js: the same painter the PDF Desk uses
      } else if (o.type === 'line') {
        targetCtx.strokeStyle = o.color; targetCtx.lineWidth = o.width || 2.5; targetCtx.lineCap = 'round';
        if (o.dashed) targetCtx.setLineDash([7, 5]);
        targetCtx.beginPath(); targetCtx.moveTo(o.x, o.y); targetCtx.lineTo(o.x + o.w, o.y + o.h); targetCtx.stroke();
      } else if (o.type === 'circle') {
        const b = getBounds(o);
        targetCtx.strokeStyle = o.color; targetCtx.lineWidth = o.width || 2.5;
        targetCtx.beginPath(); targetCtx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2); targetCtx.stroke();
        targetCtx.fillStyle = o.color; targetCtx.beginPath(); targetCtx.arc(b.x + b.w / 2, b.y + b.h / 2, 3, 0, Math.PI * 2); targetCtx.fill();
      } else if (o.type === 'rightTriangle') {
        const b = getBounds(o);
        targetCtx.strokeStyle = o.color; targetCtx.lineWidth = o.width || 2.5; targetCtx.lineJoin = 'round';
        targetCtx.beginPath(); targetCtx.moveTo(b.x, b.y); targetCtx.lineTo(b.x, b.y + b.h); targetCtx.lineTo(b.x + b.w, b.y + b.h); targetCtx.closePath(); targetCtx.stroke();
        const sq = Math.min(16, b.w * 0.22, b.h * 0.22); targetCtx.strokeRect(b.x, b.y + b.h - sq, sq, sq);
      } else if (o.type === 'poly') {
        drawPoly(o, targetCtx);
      } else if (o.type === 'isoTriangle') {
        const b = getBounds(o);
        targetCtx.strokeStyle = o.color; targetCtx.lineWidth = o.width || 2.5; targetCtx.lineJoin = 'round';
        targetCtx.beginPath(); targetCtx.moveTo(b.x + b.w / 2, b.y); targetCtx.lineTo(b.x, b.y + b.h); targetCtx.lineTo(b.x + b.w, b.y + b.h); targetCtx.closePath(); targetCtx.stroke();
      } else if (o.type === 'stamp') {
        drawStamp(o, targetCtx);
      } else if (o.type === 'grid') {
        drawGrid(o, targetCtx);
      } else if (o.type === 'gpt') {
        drawGridPoint(o, targetCtx);
      } else if (o.type === 'arrow' || o.type === 'rightMark' || o.type === 'tick' || (o.type === 'angleArc' && o.a0 != null)) {
        drawMark(o, targetCtx);
      } else if (o.type === 'pin') {
        if (!window.__satReplayObjs) drawPin(o, targetCtx);
      } else if (o.type === 'text') {
        targetCtx.fillStyle = o.color || '#111111';
        drawTextBlock(targetCtx, o.text || '', o.fontSize || 19, o.x, o.y);
      } else if (o.type === 'image') {
        let im = imgCache.get(o.src);
        if (!im) { im = new Image(); im.onload = () => renderBoard(); imgCache.set(o.src, im); showAsset(im, o.src); }
        if (im.complete) { targetCtx.drawImage(im, o.x, o.y, o.w, o.h); targetCtx.strokeStyle = '#111'; targetCtx.lineWidth = 1; targetCtx.strokeRect(o.x, o.y, o.w, o.h); }
      }
      targetCtx.restore();
    }

    // Text other people are typing right now
    if (!skipCam) liveTexts.forEach(t => {
      const fs = t.fontSize || 19, tb = textBlock(String(t.text || ''), fs);
      targetCtx.save();
      targetCtx.strokeStyle = '#2563eb'; targetCtx.lineWidth = 1.2 / cam.z; targetCtx.setLineDash([4 / cam.z, 3 / cam.z]);
      targetCtx.strokeRect(t.x, t.y, tb.w, tb.h);
      targetCtx.setLineDash([]);
      targetCtx.fillStyle = t.color || '#111111';
      drawTextBlock(targetCtx, String(t.text || ''), fs, t.x, t.y);
      targetCtx.font = `700 ${11 / cam.z}px Inter, sans-serif`; targetCtx.fillStyle = '#2563eb'; targetCtx.textBaseline = 'bottom';
      targetCtx.fillText(`${t.name || 'Friend'} is typing…`, t.x, t.y - 2 / cam.z);
      targetCtx.restore();
    });

    if (!skipCam && multiSel.length && !window.__satReplayObjs) {
      const b = selBounds();
      if (b) {
        targetCtx.save(); targetCtx.strokeStyle = '#2563eb'; targetCtx.lineWidth = 1.4 / cam.z; targetCtx.setLineDash([5 / cam.z, 4 / cam.z]);
        targetCtx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); targetCtx.setLineDash([]);
        targetCtx.fillStyle = '#2563eb'; const hs = 10 / cam.z; targetCtx.fillRect(b.x + b.w + 4 - hs / 2, b.y + b.h + 4 - hs / 2, hs, hs);
        targetCtx.restore();
      }
    }
    if (!skipCam && pState && pState.mode === 'lasso' && pState.pts.length > 1) {
      targetCtx.save(); targetCtx.strokeStyle = '#2563eb'; targetCtx.fillStyle = 'rgba(37,99,235,0.06)'; targetCtx.lineWidth = 1.4 / cam.z; targetCtx.setLineDash([5 / cam.z, 4 / cam.z]);
      targetCtx.beginPath(); pState.pts.forEach((p, i) => i ? targetCtx.lineTo(p.x, p.y) : targetCtx.moveTo(p.x, p.y)); targetCtx.closePath(); targetCtx.fill(); targetCtx.stroke();
      targetCtx.restore();
    }
    if (!skipCam) placeSelBar();
    if (!skipCam && selectedId && !window.__satReplayObjs) {
      const sel = objects.find(o => o.id === selectedId);
      if (sel) {
        const b = getBounds(sel);
        targetCtx.save(); targetCtx.strokeStyle = '#111'; targetCtx.lineWidth = 1.2 / cam.z; targetCtx.setLineDash([4 / cam.z, 3 / cam.z]);
        targetCtx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); targetCtx.setLineDash([]);
        if (sel.type !== 'stroke') { targetCtx.fillStyle = '#111'; const hs = 9 / cam.z; targetCtx.fillRect(b.x + b.w + 4 - hs / 2, b.y + b.h + 4 - hs / 2, hs, hs); }
        targetCtx.restore();
      }
    }

    if (!skipCam) {
      const nowTs = Date.now();
      const fadeMs = Number(settings.laserFade) || 1300;
      let anyLaser = false;

      if (laserTrail.length > 1) {
        laserTrail = laserTrail.filter(p => nowTs - p.t < fadeMs);
        if (laserTrail.length > 1) anyLaser = true;
        for (let i = 1; i < laserTrail.length; i++) {
          const age = (nowTs - laserTrail[i].t) / fadeMs;
          targetCtx.save();
          targetCtx.strokeStyle = `rgba(220, 38, 38, ${Math.max(0, 1 - age)})`;
          targetCtx.lineWidth = (4.5 / cam.z) * (1 - age * 0.5);
          targetCtx.lineCap = 'round';
          targetCtx.beginPath(); targetCtx.moveTo(laserTrail[i - 1].x, laserTrail[i - 1].y); targetCtx.lineTo(laserTrail[i].x, laserTrail[i].y); targetCtx.stroke();
          targetCtx.restore();
        }
      }

      Object.values(peerLasers).forEach(pl => {
        pl.points = pl.points.filter(p => nowTs - p.t < fadeMs);
        if (pl.points.length > 1) {
          anyLaser = true;
          for (let i = 1; i < pl.points.length; i++) {
            const age = (nowTs - pl.points[i].t) / fadeMs;
            targetCtx.save();
            targetCtx.strokeStyle = `rgba(220, 38, 38, ${Math.max(0, 1 - age)})`;
            targetCtx.lineWidth = (4.5 / cam.z) * (1 - age * 0.5);
            targetCtx.lineCap = 'round';
            targetCtx.beginPath(); targetCtx.moveTo(pl.points[i - 1].x, pl.points[i - 1].y); targetCtx.lineTo(pl.points[i].x, pl.points[i].y); targetCtx.stroke();
            targetCtx.restore();
          }
        }
        if (nowTs - pl.t < 1500) {
          anyLaser = true;
          targetCtx.save();
          targetCtx.fillStyle = '#dc2626';
          targetCtx.beginPath(); targetCtx.arc(pl.wx, pl.wy, 5 / cam.z, 0, Math.PI * 2); targetCtx.fill();
          targetCtx.restore();
        }
      });

      if (anyLaser) requestAnimationFrame(() => renderBoard());
      targetCtx.restore();
    }
  }

  // The stamped figures are desk/strokes.js.

  /* ==================== POINTER EVENTS ==================== */
  let pState = null;

  // The maths layout inside text is desk/text.js. The editor box below is
  // the text tool, which is UI and goes at step 11.
  /* ==================== COORDINATE GRID ==================== */
  // The coordinate grid is desk/grid.js; the button that drops one stays here.
  document.getElementById('addGridBtn').onclick = () => {
    shapesMenu.classList.remove('show');
    pushUndo();
    const s = Math.min(window.innerWidth, window.innerHeight) * 0.5 / cam.z, u = Math.max(14, Math.round(s / 12)), n = 6;
    const qr = document.getElementById('questionCard').getBoundingClientRect();
    const half = n * u * cam.z, cx = Math.max(window.innerWidth * 0.66, qr.right + half + 40);
    const c = screenToWorld(cx, Math.max(qr.top + half, window.innerHeight * 0.5));
    objects.push({ id: 'o_' + Date.now(), own: clientId, type: 'grid', u, x: c.x - n * u, y: c.y - n * u, w: 2 * n * u, h: 2 * n * u });
    if (!['pen', 'shape'].includes(tool)) setTool('pen');
    renderBoard(); saveWorkspace(); broadcastBoard();
    toast('Tap inside the grid to drop a point · lines snap to the grid · move it with Select (drag its edge)');
  };

  /* ==================== GEOMETRY MARKS ==================== */
  // The geometry marks and the arrows are desk/strokes.js.

  /* ==================== LASSO / MULTI-SELECT ==================== */
  var multiSel = [];
  function clearSel() { selectedId = null; multiSel = []; }
  function selObjs() { const ids = multiSel.length ? multiSel : (selectedId ? [selectedId] : []); return objects.filter(o => ids.includes(o.id)); }
  function selBounds(list = selObjs()) {
    if (!list.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    list.forEach(o => { const b = getBounds(o); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); });
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }
  function cloneSel() { const m = {}; selObjs().forEach(o => m[o.id] = JSON.parse(JSON.stringify(o))); return m; }
  function moveObjFrom(o, s, dx, dy) {
    if (s.points) o.points = s.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
    else { o.x = s.x + dx; o.y = s.y + dy; }
  }
  function scaleObjFrom(o, s, ox, oy, k) {
    if (s.points) { o.points = s.points.map(p => ({ x: ox + (p.x - ox) * k, y: oy + (p.y - oy) * k })); return; }
    o.x = ox + (s.x - ox) * k; o.y = oy + (s.y - oy) * k;
    if (s.w !== undefined) { o.w = s.w * k; o.h = s.h * k; }
    if (s.r !== undefined) o.r = s.r * k;
    if (s.fontSize) o.fontSize = Math.max(6, Math.round(s.fontSize * k));
  }
  function pointInPoly(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  function finishLasso(poly) {
    clearSel();
    if (poly.length < 4) return;
    const got = objects.filter(o => {
      if (o.type === 'pin') return false;
      if (o.points) { const n = o.points.filter(p => pointInPoly(p, poly)).length; return n > o.points.length * 0.5; }
      const b = getBounds(o); return pointInPoly({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, poly);
    });
    if (got.length === 1) selectedId = got[0].id;
    else if (got.length > 1) multiSel = got.map(o => o.id);
  }
  var boardClip = null, clipToken = '', clipNoSys = false;
  function newId() { return 'o_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function pasteObjs(list, dx, dy) {
    if (!list || !list.length) return;
    pushUndo();
    const ids = [];
    list.forEach(s => { const o = JSON.parse(JSON.stringify(s)); o.id = newId(); o.own = clientId; o.onDiagram = false; moveObjFrom(o, s, dx, dy); objects.push(o); ids.push(o.id); });
    clearSel(); if (ids.length === 1) selectedId = ids[0]; else multiSel = ids;
    if (tool !== 'select') setTool('select');
    renderBoard(); saveWorkspace(); broadcastBoard();
  }
  function duplicateSel() { const l = selObjs(); if (l.length) pasteObjs(l, 24 / cam.z, 24 / cam.z); }
  function deleteSel() {
    const ids = selObjs().map(o => o.id); if (!ids.length) return;
    pushUndo(); keepObjects(o => !ids.includes(o.id)); clearSel();
    renderBoard(); saveWorkspace(); broadcastBoard();
  }
  function copySel() {
    const l = selObjs(); if (!l.length) return false;
    boardClip = JSON.parse(JSON.stringify(l)); boardClip.n = 0;
    clipToken = 'satwb-copy-' + Date.now();
    clipNoSys = false;
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(clipToken).catch(() => { clipNoSys = true; }); else clipNoSys = true;
    toast(l.length > 1 ? `Copied ${l.length} items` : 'Copied');
    return true;
  }
  function pasteClip() { if (!boardClip) return; boardClip.n++; pasteObjs(boardClip, 24 * boardClip.n / cam.z, 24 * boardClip.n / cam.z); }
  var selBar = document.getElementById('selBar');
  document.getElementById('selDup').onclick = duplicateSel;
  document.getElementById('selCopy').onclick = () => copySel();
  document.getElementById('selDel').onclick = deleteSel;
  function placeSelBar() {
    const b = (tool === 'select' && !(pState && /move|resize|lasso/.test(pState.mode))) ? selBounds() : null;
    if (!b || window.__satReplayObjs) { selBar.classList.remove('show'); return; }
    const sx = cam.x + (b.x + b.w / 2) * cam.z, sy = cam.y + b.y * cam.z;
    selBar.classList.add('show');
    const w = selBar.offsetWidth || 180;
    selBar.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, sx - w / 2)) + 'px';
    selBar.style.top = Math.max(56, sy - 46) + 'px';
  }

  /* ==================== COPY THE QUESTION'S FIGURE ==================== */
  // `at` (a world point) is where S1 dropped it; the button puts it beside the card.
  function copyQuestionFigure(at) {
    const box = document.getElementById('diagramBox');
    const img = box.querySelector('img'), svg = box.querySelector('svg');
    const place = (src, w0, h0) => {
      const r = box.getBoundingClientRect(), qr = document.getElementById('questionCard').getBoundingClientRect();
      const pos = at ? { x: at.x - 110, y: at.y - 80 } : screenToWorld(Math.max(r.right, qr.right) + 40, r.top);
      const w = Math.min(520, w0 * 1.6), h = w * (h0 / w0);
      pushUndo();
      const id = newId();
      objects.push({ id, own: clientId, type: 'image', src, x: pos.x, y: pos.y, w, h });
      clearSel(); selectedId = id; setTool('select'); renderBoard(); saveWorkspace(); broadcastBoard();
      toast('Figure copied — draw on it, drag to move, corner to resize');
    };
    if (img) { const im = new Image(); im.onload = () => place(img.src, im.width || 300, im.height || 200); im.src = img.src; return; }
    if (!svg) { toast('This question has no figure'); return; }
    const cl = svg.cloneNode(true);
    const vb = svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width ? svg.viewBox.baseVal : null;
    const w0 = svg.width.baseVal.value || (vb && vb.width) || 300, h0 = svg.height.baseVal.value || (vb && vb.height) || 200;
    cl.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); cl.setAttribute('width', w0 * 3); cl.setAttribute('height', h0 * 3);
    if (!cl.getAttribute('viewBox')) cl.setAttribute('viewBox', `0 0 ${w0} ${h0}`);
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(cl));
    const im = new Image();
    im.onload = () => {
      // turn it into a PNG so the board can still be exported
      const cv = document.createElement('canvas'); cv.width = w0 * 3; cv.height = h0 * 3;
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
      let src; try { src = cv.toDataURL('image/png'); } catch { src = url; }
      place(src, w0, h0);
    };
    im.onerror = () => toast('Could not copy this figure');
    im.src = url;
  }
  document.getElementById('diagCopyBtn').onclick = () => copyQuestionFigure();

  /* ==================== SHORTCUT SHEET ==================== */
  function keyName(code) { return String(code || '').replace(/^Key/, '').replace(/^Digit/, ''); }
  const SV = (d, w = 18) => `<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const GI = {
    wheel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>',
    pen: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/><path d="M14 7l3.5 3.5"/>', marker: '<path d="M9.5 14.5L7 20h4.5l1.5-2.5"/><path d="M9 14l8-10 4 3.2-8 10z"/>',
    eraser: '<path d="M4.5 15.5l9-9 6 6-6.5 6.5H8.5z"/><path d="M10 9.5l6 6M13 19h7"/>', select: '<path d="M5.5 12.5c-.6-4.6 3-8 7.3-8s7.2 3 7.2 6.6-3.4 6.4-7.4 6.4c-1.5 0-2.7-.3-3.6-.8"/><path d="M8.8 16.7l-2.3 3.3"/>',
    hand: '<path d="M8 12V6a1.5 1.5 0 013 0v5M11 11V4.5a1.5 1.5 0 013 0V11M14 11V6.5a1.5 1.5 0 013 0V15c0 3.5-2.6 6-6 6-2.6 0-4.3-1.3-5.4-3.4L4 14.6a1.5 1.5 0 012.6-1.5L8 15"/>',
    text: '<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>', shapes: '<path d="M3.5 20h9l-4.5-8z"/><circle cx="16.5" cy="8" r="4"/>',
    formulas: '<path d="M17 5H7l6 7-6 7h10"/>', desmos: '<path d="M4 4v16h16"/><path d="M7 15c2.5-7 5-7 7.5-2.5S18 14 20 7"/>', timer: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.5M9.5 3h5"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>', react: '<circle cx="12" cy="12" r="8.5"/><path d="M8.6 14.2c.9 1.3 2 1.9 3.4 1.9s2.5-.6 3.4-1.9M9 9.6v.6M15 9.6v.6"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>', zen: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    move: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>', check: '<path d="M5 12.5l4.5 4.5L19 7"/>'
  };
  // tiny drawings of each pen gesture (also used by the tips)
  const GESTURE_PIC = {
    scribble: '<svg width="46" height="30" viewBox="0 0 46 30" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20c6-10 12-10 18-2s10 6 20-8" stroke="#2E6FB0" stroke-width="2" opacity=".3"/><path d="M7 25l5-18 5 18 5-18 5 18 5-18 5 18" stroke="#D93A3A" stroke-width="2"/></svg>',
    snap: '<svg width="46" height="30" viewBox="0 0 46 30" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M8 25L21 5l14 20z" stroke="#2E6FB0" stroke-width="2"/><path d="M6 24c4-6 9-14 15-19 4 5 9 13 15 20-9 1-20 0-30-1z" stroke="#2E6FB0" stroke-width="1.2" opacity=".35" stroke-dasharray="2 2"/><circle cx="35" cy="25" r="3.5" fill="#D93A3A" stroke="none"/></svg>',
    loop: '<svg width="46" height="30" viewBox="0 0 46 30" fill="none" stroke-linecap="round"><path d="M16 15c3-3 7 3 10 0s6 0 6 0" stroke="#2E6FB0" stroke-width="2"/><path d="M8 15c0-9 30-11 31 0s-30 9-31 0" stroke="#D93A3A" stroke-width="2"/></svg>',
    cross: '<svg width="46" height="30" viewBox="0 0 46 30" fill="none" stroke-linecap="round"><rect x="7" y="9" width="32" height="12" rx="4" stroke="#B9A797" stroke-width="1.5"/><circle cx="13" cy="15" r="3" stroke="#B9A797" stroke-width="1.5"/><path d="M3 16h40" stroke="#D93A3A" stroke-width="2"/></svg>',
    hold: '<svg width="46" height="30" viewBox="0 0 46 30" fill="none"><circle cx="23" cy="15" r="11" stroke="#D93A3A" stroke-width="2" stroke-dasharray="3 3"/><circle cx="23" cy="15" r="3" fill="#2E6FB0"/></svg>',
    space: '<svg width="46" height="30" viewBox="0 0 46 30" fill="none" stroke-linecap="round"><rect x="5" y="9" width="36" height="12" rx="3" stroke="#2B1A12" stroke-width="1.5"/><path d="M17 15h12" stroke="#2B1A12" stroke-width="1.5"/></svg>'
  };
  let keysHelpHeldAt = 0;
  function keysHelpDown() {
    const el = document.getElementById('keysHelp');
    if (el.classList.contains('show')) { el.classList.remove('show'); keysHelpHeldAt = 0; return; }
    openKeysHelp(); keysHelpHeldAt = Date.now();
  }
  function keysHelpUp() {
    // held for a while = a peek: let go to close. A quick tap keeps it open.
    if (keysHelpHeldAt && Date.now() - keysHelpHeldAt > 400) document.getElementById('keysHelp').classList.remove('show');
    keysHelpHeldAt = 0;
  }
  function openKeysHelp() {
    const kb = settings.keybinds;
    const K = (code) => `<kbd>${keyName(code)}</kbd>`;
    const li = (ic, name, desc, key) => `<div class="kh-li"><span class="pg">${ic}</span><span><b>${name}</b>${desc ? `<em>${desc}</em>` : ''}</span>${key || '<span></span>'}</div>`;
    const gl = (pic, name, desc, off) => `<div class="kh-li g"><span class="pg">${pic}</span><span><b>${name}${off ? ' <span class="off">· off in Settings</span>' : ''}</b><em>${desc}</em></span></div>`;
    const panWith = settings.panButton === 1 ? 'middle-drag' : 'right-drag';
    document.getElementById('keysHelpBody').innerHTML = `
      <div><h4>Tools</h4>
        ${li(SV(GI.pen), 'Pen', 'Write and draw', K(kb.pen))}
        ${li(SV(GI.marker), 'Marker', 'Highlight the question or your working', K(kb.highlighter))}
        ${li(SV(GI.eraser), 'Eraser', 'Only erases your own ink', K(kb.eraser))}
        ${li(SV(GI.select), 'Select', 'Loop around ink to move, copy or delete it', K(kb.select))}
        ${li(SV(GI.hand), 'Hand', 'Move the board, use Desmos and windows', K(kb.cursor))}
        ${li(SV(GI.text), 'Text', 'Type math: x^2, sqrt(3), 3/4, pi', K(kb.text))}
        ${li(SV(GI.shapes), 'Shapes', 'Lines, circles, triangles, a coordinate grid', '')}
        ${li('<svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#D93A3A"/></svg>', 'Laser', 'Point for everyone; it fades', K(kb.laser))}
      </div>
      <div><h4>Gestures with the pen</h4>
        ${gl(GESTURE_PIC.scribble, 'Scribble to erase', 'Scratch back and forth over your ink. No need to switch to the eraser.', settings.scribbleErase === false)}
        ${gl(GESTURE_PIC.snap, 'Hold still to snap', 'Draw a rough line, circle, triangle, square or any 4-sided shape and keep the pen still at the end: it turns clean. Near-right angles become exact, ends stick to nearby corners.', false)}
        ${gl(GESTURE_PIC.hold, 'Press and hold to react', 'Hold the pen still on empty board: reactions and "I’m lost here" open for the room.', settings.holdReact === false)}
        ${gl(SV(GI.wheel), 'Tool wheel', touchUI ? 'Hold the tiramisu chip and slide onto a tool.' : `Hold ${keyName(kb.wheel)}, flick towards a tool, let go. Or tap the right button${settings.panButton === 1 ? '' : ' (dragging it still moves the board)'}.`, settings.wheelKey === false && settings.wheelRight === false && settings.wheelChip === false)}
        ${gl(GESTURE_PIC.space, 'Space + drag moves the board', `Or ${panWith}. Ctrl + scroll or pinch zooms.`, false)}
        ${gl(GESTURE_PIC.loop, 'Write over anything', 'Ink on the question and options is yours. Only letters and buttons are clickable.', false)}
        <div class="kh-math"><span>Math in text:</span><span><code>x^2</code> power</span><span><code>sqrt(3)</code> root</span><span><code>3/4</code> fraction</span><span><code>pi theta deg</code> π θ °</span><span><code>17*23=</code> Enter → answer</span></div>
      </div>
      <div><h4>Everywhere</h4>
        ${li(SV(GI.check), 'Check answer', 'After you tap a letter', '<kbd>Enter</kbd>')}
        ${li(SV(GI.formulas), 'Formulas', 'Cards for this question', K(kb.formulas))}
        ${li(SV(GI.desmos), 'Desmos', 'Graphing calculator', K(kb.desmos))}
        ${li(SV(GI.timer), 'Timer', '', K(kb.timer))}
        ${li(SV(GI.react), 'React', 'Then 1–9 for your first nine', K(kb.react))}
        ${li(SV(GI.zen), 'Zen mode', 'Hide everything but the board', K(kb.zen))}
        ${li(SV(GI.undo), 'Undo / redo', 'Only your own changes', '<span><kbd>Ctrl Z</kbd> <kbd>Ctrl Y</kbd></span>')}
        ${li(SV(GI.move), 'Copy, paste, delete', 'With ink selected', '<span><kbd>Ctrl C</kbd> <kbd>Ctrl V</kbd> <kbd>Del</kbd></span>')}
      </div>`;
    document.getElementById('keysHelpSub').innerHTML = 'Everything Tiramisu can do, on one sheet. Hold <kbd>?</kbd> to peek, let go to close.';
    document.getElementById('keysHelpFoot').innerHTML = `<span>Menu has the rest: replay, save as picture, background, board files, settings.</span><span>Keys can be changed in Settings → Shortcuts.</span>`;
    document.getElementById('keysHelp').classList.add('show');
  }
  // key letters printed on the buttons, always from the current settings
  function paintKeyHints() {
    const kb = settings.keybinds;
    document.querySelectorAll('.kc[data-kb]').forEach(el => { const c = kb[el.dataset.kb]; el.textContent = c ? keyName(c) : ''; });
  }

  /* ==================== FIRST-USE TIPS ==================== */
  // A rule-box tip with a tiny moving demo, shown the first two times a tool is picked, then never again.
  const TIPS = {
    pen: [
      { id: 'scribble', when: () => settings.scribbleErase !== false, title: 'Scribble to erase', text: 'Scratch back and forth over your ink. It fades as you go, so you can stop.',
        demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="d-fade" d="M8 30c8-14 16-14 24-4s14 8 24-10" stroke="#2E6FB0" stroke-width="2.4"/><path class="d-draw" style="--len:150" d="M12 38l6-26 6 26 6-26 6 26 6-26 6 26" stroke="#D93A3A" stroke-width="2.2"/></svg>' },
      { id: 'snap', title: 'Hold still to snap', text: 'Draw a rough line, circle, triangle or 4-sided shape and keep the pen still at the end. It turns clean, and nearly-right angles become exact.',
        demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="d-rough" d="M12 38c5-9 11-20 19-29 5 8 12 18 21 29-13 2-27 1-40 0z" stroke="#2E6FB0" stroke-width="2.2"/><path class="d-clean" d="M12 38L31 9l21 29z" stroke="#2E6FB0" stroke-width="2.2"/><circle class="d-hold" cx="52" cy="38" r="5" stroke="#D93A3A" stroke-width="2"/></svg>' },
      { id: 'wheel', when: () => (touchUI ? settings.wheelChip : settings.wheelKey) !== false, title: 'Tools where your pen is',
        get text() { return touchUI ? 'Hold the tiramisu chip and slide onto a tool.' : `Hold ${keyName(settings.keybinds.wheel)}, flick towards a tool and let go. Tapping the right button works too.`; },
        demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round"><circle cx="32" cy="24" r="19" fill="#4A2E1E" stroke="#EBC27A" stroke-width="3"/><g fill="#FFF9F0"><circle cx="32" cy="11" r="3.4"/><circle cx="45" cy="24" r="3.4"/><circle cx="32" cy="37" r="3.4"/><circle cx="19" cy="24" r="3.4"/></g><path class="d-draw" style="--len:14" d="M32 24h12" stroke="#EBC27A" stroke-width="2.4"/></svg>' }
    ],
    select: [{ id: 'select', title: 'Loop to select', text: 'Draw a loop around ink. Then drag it, or use Duplicate, Copy, Delete.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round"><path d="M22 24c4-4 8 4 12 0s8 0 8 0" stroke="#2E6FB0" stroke-width="2.4"/><path class="d-draw" style="--len:140" d="M12 24c0-13 40-15 41 0s-40 13-41 0" stroke="#D93A3A" stroke-width="2" stroke-dasharray="4 3"/></svg>' }],
    cursor: [{ id: 'hand', title: 'Move the board', text: 'Drag to move. Faster: hold Space and drag with any tool.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none"><g class="d-pan"><path d="M0 12h90M0 24h90M0 36h90M12 0v70M24 0v70M36 0v70M48 0v70M60 0v70M72 0v70" stroke="#E2D3BF" stroke-width="1"/><path d="M30 30c4-8 10-8 14 0" stroke="#2E6FB0" stroke-width="2.4" stroke-linecap="round"/></g></svg>' }],
    eraser: [{ id: 'eraser', title: 'Your ink only', text: 'The eraser never touches other people’s ink. Faster: scribble over ink with the pen.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round"><path class="d-fade" d="M8 18c10-6 18 6 28 0" stroke="#2E6FB0" stroke-width="2.4"/><path d="M28 34c10-6 18 6 28 0" stroke="#D93A3A" stroke-width="2.4"/></svg>' }],
    text: [{ id: 'text', title: 'Type math', text: 'x^2 → x², sqrt(3) → √3, 3/4 → a fraction. 17*23= then Enter writes the answer.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48"><text class="d-type" x="10" y="31" font-family="Fredoka" font-size="15" font-weight="600" fill="#2B1A12">x^2+1</text><text class="d-typed" x="12" y="31" font-family="Fredoka" font-size="17" font-weight="600" fill="#2B1A12">x²+1</text></svg>' }],
    laser: [{ id: 'laser', title: 'Point, don’t draw', text: 'Everyone in the room sees the laser. It fades by itself, nothing to erase.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48"><g class="d-dot"><circle cx="32" cy="24" r="9" fill="#D93A3A" opacity=".18"/><circle cx="32" cy="24" r="4.5" fill="#D93A3A"/></g></svg>' }],
    highlighter: [{ id: 'marker', title: 'Mark what matters', text: 'Highlight numbers in the question or a step in your working. Erase it like ink.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round"><path class="d-draw" style="--len:50" d="M8 26h46" stroke="#FFD34D" stroke-width="10" opacity=".7"/><text x="9" y="30" font-family="Fredoka" font-size="12" font-weight="500" fill="#2B1A12">x = 565π/6</text></svg>' }]
  };
  const TIP_KEY = 'tiramisu_tips_v1';
  let tipSeen = {}; try { tipSeen = JSON.parse(localStorage.getItem(TIP_KEY) || '{}'); } catch {}
  let tipTimer = null, tipShown = null;
  const saveTips = () => { try { localStorage.setItem(TIP_KEY, JSON.stringify(tipSeen)); } catch {} };
  function hideTip() { const b = document.getElementById('tipBox'); if (b) b.classList.remove('show'); tipShown = null; clearTimeout(tipTimer); }
  function maybeTip(t) {
    hideTip();
    if (document.body.classList.contains('zen-active')) return;
    const list = (TIPS[t] || []).filter(x => (!x.when || x.when()) && (tipSeen[x.id] || 0) < 2);
    if (!list.length) return;
    const tip = list[0];
    const anchor = document.querySelector(`#mainToolbar [data-tool="${t}"]`);
    if (!anchor) return;
    tipSeen[tip.id] = (tipSeen[tip.id] || 0) + 1; saveTips();
    const box = document.getElementById('tipBox');
    document.getElementById('tipDemo').innerHTML = tip.demo;
    document.getElementById('tipTitle').textContent = tip.title;
    document.getElementById('tipText').textContent = tip.text;
    const left = TIPS[t].filter(x => (!x.when || x.when()) && (tipSeen[x.id] || 0) < 2).length;
    document.getElementById('tipCount').textContent = tipSeen[tip.id] >= 2 ? 'Last time you’ll see this' : 'Shows once more, then never';
    document.getElementById('tipOk').onclick = () => { tipSeen[tip.id] = 2; saveTips(); hideTip(); };
    const r = anchor.getBoundingClientRect(), w = 320;
    const x = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - 44));
    const tray = document.getElementById('inkStyleBar'); const topY = (tray && tray.classList.contains('show')) ? Math.min(r.top, tray.getBoundingClientRect().top) : r.top;
    box.style.left = x + 'px'; box.style.top = 'auto'; box.style.bottom = (window.innerHeight - topY + 14) + 'px';
    box.style.setProperty('--tail', Math.max(16, Math.min(w - 30, r.left + r.width / 2 - x - 7)) + 'px');
    requestAnimationFrame(() => box.classList.add('show'));
    tipShown = tip.id;
    tipTimer = setTimeout(hideTip, 9000);
  }
  document.getElementById('keysHelpBtn').onclick = () => { const el = document.getElementById('keysHelp'); if (el.classList.contains('show')) el.classList.remove('show'); else openKeysHelp(); };
  document.getElementById('keysHelpClose').onclick = () => document.getElementById('keysHelp').classList.remove('show');
  document.getElementById('keysHelp').addEventListener('pointerdown', (e) => { if (e.target.id === 'keysHelp') e.currentTarget.classList.remove('show'); });

  // iPad / touch screens: the canvas ignores pointers and the stage listens instead (see TOUCH / IPAD INPUT)
  const touchUI = window.matchMedia('(pointer: coarse)').matches || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function capturePtr(e) { try { (touchUI ? boardStage : boardCanvas).setPointerCapture(e.pointerId); } catch {} }
  function onBoardDown(e) {
    if (e.button === Number(settings.panButton)) return;
    if (settings.stylusOnly && e.pointerType === 'touch') {
      pState = { mode: 'pan', sx: e.clientX - cam.x, sy: e.clientY - cam.y };
      capturePtr(e);
      return;
    }
    if (tutorLocked && !isHost && roomChannel) { toast('Board locked by Tutor'); return; }

    const pt = screenToWorld(e.clientX, e.clientY);
    if (spaceHeld || e.button === 1) { pState = { mode: 'pan', sx: e.clientX - cam.x, sy: e.clientY - cam.y }; capturePtr(e); return; }
    if (replay) stopReplay();
    // a "lost here" pin: tap it to mark it explained
    const pin = tool !== 'select' && objects.slice().reverse().find(o => o.type === 'pin' && Math.hypot(o.x - pt.x, o.y - pt.y) < 18 / cam.z);
    if (pin) { openPinMenu(pin, e.clientX, e.clientY); return; }
    armHold(e);

    if (tool === 'text') {
      if (textOpen()) { commitText(); return; }
      const hit = hitTest(pt);
      pState = { mode: 'textTap', sx: e.clientX, sy: e.clientY, hit: hit && hit.type === 'text' ? hit : null };
      return;
    }
    if (tool === 'laser') {
      laserActive = true;
      laserTrail.push({ x: pt.x, y: pt.y, t: Date.now() });
      if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'cursor', payload: curPayload({ wx: pt.x, wy: pt.y, tool: 'laser', laserActive: true }) });
      renderBoard(); return;
    }
    if (tool === 'eraser') {
      const hit = hitTest(pt, isMine, true);
      pushUndo();
      if (hit) { keepObjects(o => o.id !== hit.id); renderBoard(); saveWorkspace(); broadcastBoard(); }
      else eraseHint(pt);
      pState = { mode: 'erase' }; return;
    }
    if (tool === 'select') {
      if (multiSel.length) {
        const mb = selBounds();
        if (mb && Math.hypot(pt.x - (mb.x + mb.w + 4), pt.y - (mb.y + mb.h + 4)) < 16 / cam.z) { pushUndo(); pState = { mode: 'mresize', box: mb, orig: cloneSel() }; capturePtr(e); return; }
        if (mb && pt.x >= mb.x - 6 && pt.x <= mb.x + mb.w + 6 && pt.y >= mb.y - 6 && pt.y <= mb.y + mb.h + 6) { pushUndo(); pState = { mode: 'mmove', sx: pt.x, sy: pt.y, orig: cloneSel() }; capturePtr(e); return; }
        multiSel = [];
      }
      if (selectedId) {
        const sel = objects.find(o => o.id === selectedId);
        if (sel && sel.type !== 'stroke') {
          const b = getBounds(sel);
          if (Math.hypot(pt.x - (b.x + b.w + 4), pt.y - (b.y + b.h + 4)) < 18 / cam.z) {
            pushUndo(); pState = { mode: 'resize', obj: sel, sx: pt.x, sy: pt.y, ow: sel.w || b.w, oh: sel.h || b.h, ofs: sel.fontSize };
            capturePtr(e); return;
          }
        }
      }
      const hit = hitTest(pt); selectedId = hit ? hit.id : null; renderBoard();
      if (hit) {
        pushUndo(); pState = { mode: 'move', obj: hit, sx: pt.x, sy: pt.y, ox: hit.x, oy: hit.y, opts: hit.points ? hit.points.map(p => ({ ...p })) : null };
        capturePtr(e);
      } else { pState = { mode: 'lasso', pts: [pt] }; capturePtr(e); }
      return;
    }
    if (tool === 'shape') {
      pushUndo();
      const SNAPS = ['line', 'dashed', 'arrow', 'rightTriangle', 'isoTriangle'];
      const sp = (SNAPS.includes(shapeType) && snapToGrid(pt)) || pt;
      const obj = { id: newId(), own: clientId, type: shapeType === 'dashed' ? 'line' : shapeType, dashed: shapeType === 'dashed', onDiagram: isInsideDiagram(pt), x: sp.x, y: sp.y, w: 1, h: 1, color: inkColor, width: inkWidth };
      objects.push(obj); pState = { mode: 'shape', obj }; capturePtr(e); return;
    }

    pushUndo();
    const s = { id: 'o_' + Date.now() + Math.random(), own: clientId, type: 'stroke', onDiagram: isInsideDiagram(pt), color: inkColor, width: tool === 'highlighter' ? inkWidth * 3.8 : inkWidth, alpha: tool === 'highlighter' ? 0.28 : 1, points: [pt] };
    objects.push(s); pState = { mode: 'stroke', obj: s, t: Date.now(), t0: Date.now() }; capturePtr(e);
    scheduleSnap();
  }

  function scheduleSnap() {
    if (!pState || !snapOn || tool !== 'pen') return;
    clearTimeout(pState.timer);
    const delay = Number(settings.snapDelay) || 400;
    pState.timer = setTimeout(() => {
      if (pState && pState.mode === 'stroke' && Date.now() - pState.t >= delay - 60) {
        const sn = trySnap(pState.obj, snapWorld());
        if (sn) {
          const idx = objects.findIndex(o => o.id === pState.obj.id);
          if (idx !== -1) objects[idx] = sn;
          pState.obj = sn;
          pState.snapped = true;
          renderBoard();
          saveWorkspace();
          broadcastObject(sn);
        }
      }
    }, delay);
  }

  function onBoardMove(e) {
    const pt = screenToWorld(e.clientX, e.clientY);
    if (tool === 'laser' && laserActive) {
      laserTrail.push({ x: pt.x, y: pt.y, t: Date.now() });
      renderBoard(); return;
    }
    holdMove(e);
    if (!pState) return;
    if (pState.mode === 'textTap') {
      // dragging in text mode moves the board instead
      if (Math.hypot(e.clientX - pState.sx, e.clientY - pState.sy) > 10) pState = { mode: 'pan', sx: pState.sx - cam.x, sy: pState.sy - cam.y, pointerType: pState.pointerType, pointerId: pState.pointerId };
      return;
    }
    if (pState.mode === 'pan') panTo(e.clientX - pState.sx, e.clientY - pState.sy);
    else if (pState.mode === 'erase') { const hit = hitTest(pt, isMine, true); if (hit) { keepObjects(o => o.id !== hit.id); renderBoard(); } else eraseHint(pt); }
    else if (pState.mode === 'stroke' && !pState.snapped) {
      pState.obj.points.push(pt); pState.t = Date.now(); clearTimeout(pState.timer);
      if (roomChannel && Date.now() - (pState.t0 || 0) > 180 && Date.now() - lastLiveStrokeSend > 65) {
        lastLiveStrokeSend = Date.now();
        broadcastObject(pState.obj);
      }
      scheduleSnap();
      renderBoard();
    } else if (pState.mode === 'lasso') {
      const last = pState.pts[pState.pts.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) > 3 / cam.z) { pState.pts.push(pt); renderBoard(); }
    } else if (pState.mode === 'mmove' || pState.mode === 'mresize') {
      if (pState.mode === 'mmove') { const dx = pt.x - pState.sx, dy = pt.y - pState.sy; objects.forEach(o => { const s = pState.orig[o.id]; if (s) moveObjFrom(o, s, dx, dy); }); }
      else {
        const bx = pState.box, k = Math.max(0.1, ((pt.x - bx.x) / bx.w + (pt.y - bx.y) / bx.h) / 2);
        objects.forEach(o => { const s = pState.orig[o.id]; if (s) scaleObjFrom(o, s, bx.x, bx.y, k); });
      }
      if (roomChannel && Date.now() - lastLiveStrokeSend > 80) { lastLiveStrokeSend = Date.now(); broadcastBoard(); }
      renderBoard();
    } else if (pState.mode === 'shape') {
      const SN = ['line', 'arrow', 'rightTriangle', 'isoTriangle'];
      const ep = (SN.includes(pState.obj.type) && snapToGrid(pt)) || pt;
      pState.obj.w = ep.x - pState.obj.x; pState.obj.h = ep.y - pState.obj.y;
      if (roomChannel && Date.now() - lastLiveStrokeSend > 65) {
        lastLiveStrokeSend = Date.now();
        broadcastObject(pState.obj);
      }
      renderBoard();
    } else if (pState.mode === 'move') {
      const dx = pt.x - pState.sx, dy = pt.y - pState.sy;
      if (pState.obj.type === 'stroke') pState.obj.points = pState.opts.map(p => ({ x: p.x + dx, y: p.y + dy }));
      else { pState.obj.x = pState.ox + dx; pState.obj.y = pState.oy + dy; }
      if (roomChannel && Date.now() - lastLiveStrokeSend > 65) {
        lastLiveStrokeSend = Date.now();
        broadcastObject(pState.obj);
      }
      renderBoard();
    } else if (pState.mode === 'resize') {
      const dx = pt.x - pState.sx, dy = pt.y - pState.sy;
      if (pState.obj.type === 'text') pState.obj.fontSize = Math.round(Math.max(6, Math.min(240, (pState.ofs || 19) * Math.max(0.2, (pState.oh + dy) / pState.oh))));
      else { pState.obj.w = Math.max(20, pState.ow + dx); pState.obj.h = Math.max(20, pState.oh + dy); }
      if (roomChannel && Date.now() - lastLiveStrokeSend > 65) {
        lastLiveStrokeSend = Date.now();
        broadcastObject(pState.obj);
      }
      renderBoard();
    }
  }

  async function onBoardUp() {
    clearHold();
    laserActive = false;
    if (pState && pState.mode === 'textTap') { const p = pState; pState = null; openText(p.sx, p.sy, p.hit); return; }
    if (pState && pState.mode === 'lasso') { finishLasso(pState.pts); pState = null; renderBoard(); return; }
    if (pState && pState.mode === 'stroke' && tool === 'pen' && !pState.snapped) {
      // a tap inside a coordinate grid drops a labelled point
      const s = pState.obj, xs = s.points.map(p => p.x), ys = s.points.map(p => p.y);
      if (Math.max(...xs) - Math.min(...xs) < 12 / cam.z && Math.max(...ys) - Math.min(...ys) < 12 / cam.z) {
        const g = snapToGrid(s.points[0]);
        if (g) {
          const idx = objects.indexOf(s);
          const pt0 = { id: s.id, type: 'gpt', x: g.x, y: g.y, gx: g.gx, gy: g.gy, color: s.color };
          if (idx !== -1) objects[idx] = pt0;
          pState.obj = pt0;
        }
      }
    }
    let scribbled = false;
    if (pState && pState.mode === 'stroke' && tool === 'pen' && !pState.snapped && window.__tiramisuFeel && tryScribbleErase(pState.obj)) {
      pState.obj = null;
      scribbled = true;
    }
    if (pState) {
      clearTimeout(pState.timer);
      const finishedObj = pState.obj;
      const wasErase = pState.mode === 'erase' || scribbled;
      /* ==================== NUET: pen marks on the options (once, here, never while drawing) ==================== */
      if (finishedObj && !wasErase && pState.mode === 'stroke' && tool === 'pen' && !pState.snapped && solve.active() && finishedObj.type === 'stroke') {
        if (solve.onStroke(finishedObj) === 'drop') keepObjects(o => o !== finishedObj);
      }
      /* END NUET */
      pState = null;
      renderBoard();
      await saveWorkspace();
      if (finishedObj && !wasErase && objects.includes(finishedObj)) { broadcastObject(finishedObj); broadcastBoard(false, true); }
      else broadcastBoard(false, scribbled);
    }
    closeUndo();
    renderBoard();
  }
  function onBoardDblClick(e) {
    const pt = screenToWorld(e.clientX, e.clientY);
    const hit = hitTest(pt);
    if (hit && hit.type === 'text' && !textOpen()) openText(e.clientX, e.clientY, hit);
  }

  /* ==================== TOUCH / IPAD INPUT ==================== */
  // Rules: Apple Pencil draws. Before a Pencil is seen, one finger draws (with the current tool).
  // Two fingers always pan + pinch-zoom (and cancel a stroke the first finger just started).
  // After a Pencil is seen (or "Stylus Mode" is on), one finger pans and touches never draw.
  // Touches right after/while the Pencil is down are ignored (palm).
  const touchPts = new Map();
  let tapGesture = null;
  let pinch = null;
  let penSeen = false;
  let lastPenUp = 0;
  const UI_TARGETS = '.board-widget, .s1-hit, .choice-letter-hit, #checkStatusChip, #starQuestionBtn, #diagCopyBtn, .gridin-row, button, input, textarea, select, a';

  function touchesDraw() { return !(settings.stylusOnly || penSeen); }
  function setPanHint() {
    const el = document.getElementById('panHintText');
    if (!el) return;
    if (touchUI) el.textContent = touchesDraw() ? '✌️ move / zoom' : '☝️ move · ✏️ draw';
    else el.textContent = Number(settings.panButton) === 2 ? 'Right-drag: Pan' : 'Mid-drag: Pan';
  }
  function startPinch() {
    const [a, b] = [...touchPts.values()];
    pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx0: (a.x + b.x) / 2, my0: (a.y + b.y) / 2, z0: cam.z, cx0: cam.x, cy0: cam.y };
  }
  function updatePinch() {
    const [a, b] = [...touchPts.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    // the world point the two fingers landed on goes where they are now
    zoomAnchored(pinch.mx0, pinch.my0, mx, my, pinch.z0 * d / pinch.d0,
      { x: pinch.cx0, y: pinch.cy0, z: pinch.z0 });
  }
  function cancelActiveStroke() {
    if (!pState) return;
    clearTimeout(pState.timer);
    if ((pState.mode === 'stroke' || pState.mode === 'shape') && pState.obj) {
      const dead = pState.obj;
      keepObjects(o => o !== dead && o.id !== dead.id);
      if (window.__tiramisuFeel) inkSeen.delete(dead.id);
      dropUndo();
      if (roomChannel) broadcastBoard(); // peers may have received part of it
    }
    pState = null; laserActive = false; renderBoard();
  }
  function stageDown(e) {
    if (e.pointerType === 'pen' && !penSeen) {
      penSeen = true; setPanHint();
      if (!settings.stylusOnly) toast('Apple Pencil detected — fingers now move the board');
    }
    if (e.pointerType === 'touch') {
      if (Date.now() - lastPenUp < 400 || (pState && pState.pointerType === 'pen')) return; // palm
      touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPts.size === 1) tapGesture = { start: Date.now(), max: 1, moved: false, at: new Map(), cam: { ...cam } };
      if (tapGesture) { tapGesture.max = Math.max(tapGesture.max, touchPts.size); tapGesture.at.set(e.pointerId, { x: e.clientX, y: e.clientY }); }
      if (touchPts.size === 2) { clearHold(); cancelActiveStroke(); startPinch(); return; }
      if (touchPts.size > 2 || pinch) return;
      if (!touchesDraw() || tool === 'cursor') {
        pState = { mode: 'pan', sx: e.clientX - cam.x, sy: e.clientY - cam.y, pointerType: 'touch', pointerId: e.pointerId };
        return;
      }
    } else if (tool === 'cursor') return;
    if (pState) return; // already busy with another pointer
    onBoardDown(e);
    if (pState) { pState.pointerType = e.pointerType; pState.pointerId = e.pointerId; }
  }
  function stageMove(e) {
    if (e.pointerType === 'touch' && touchPts.has(e.pointerId)) {
      touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (tapGesture && !tapGesture.moved) { const s = tapGesture.at.get(e.pointerId); if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 14) tapGesture.moved = true; }
      if (pinch) { if (touchPts.size >= 2) updatePinch(); return; }
    }
    if (pState && pState.pointerId !== undefined && pState.pointerId !== e.pointerId) return;
    if (pState && pState.mode === 'stroke' && !pState.snapped && e.getCoalescedEvents) {
      // Pencil reports many more points than move events — keep them for smooth ink
      const list = e.getCoalescedEvents();
      const pts = pState.obj.points;
      for (let i = 0; i < list.length - 1; i++) {
        const p = screenToWorld(list[i].clientX, list[i].clientY);
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1.2 / cam.z) pts.push(p);
      }
    }
    onBoardMove(e);
  }
  function stageUp(e) {
    if (e.pointerType === 'pen') lastPenUp = Date.now();
    if (e.pointerType === 'touch' && touchPts.has(e.pointerId)) {
      touchPts.delete(e.pointerId);
      if (touchPts.size === 0 && tapGesture) { // two fingers tapped = undo, three = redo (like Goodnotes / Notability)
        const g = tapGesture; tapGesture = null;
        if (settings.tapUndo !== false && !g.moved && g.max >= 2 && Date.now() - g.start < 350) {
          setCamera(g.cam); // a tap shouldn't leave a tiny accidental zoom behind
          pinch = null; pState = null;
          if (g.max === 2) { undo(); toast('Undo'); } else { redo(); toast('Redo'); }
          return;
        }
      }
      if (pinch) { if (touchPts.size < 2) pinch = null; return; }
    }
    if (pState && pState.pointerId !== undefined && pState.pointerId !== e.pointerId) return;
    onBoardUp(e);
  }

  if (touchUI) {
    document.body.classList.add('touch-ui');
    boardStage.addEventListener('pointerdown', (e) => { if (e.target.closest && e.target.closest(UI_TARGETS)) return; stageDown(e); });
    boardStage.addEventListener('pointermove', stageMove);
    boardStage.addEventListener('pointerup', stageUp);
    boardStage.addEventListener('pointercancel', stageUp);
    boardStage.addEventListener('dblclick', (e) => { if (!(e.target.closest && e.target.closest(UI_TARGETS))) onBoardDblClick(e); });
  } else {
    boardCanvas.addEventListener('pointerdown', onBoardDown);
    boardCanvas.addEventListener('pointermove', onBoardMove);
    boardCanvas.addEventListener('pointerup', onBoardUp);
    boardCanvas.addEventListener('pointercancel', onBoardUp);
    boardCanvas.addEventListener('dblclick', onBoardDblClick);
  }

  // Safari (iPad + Mac trackpads) sends pinch as "gesture" events; use them for board zoom, block page zoom.
  let gestureScale = 1;
  const gestureOverUi = (e) => e.target && e.target.closest && e.target.closest('.desmos-embed, .side-drawer, .modal');
  document.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureScale = 1; }, { passive: false });
  document.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    const f = e.scale / gestureScale; gestureScale = e.scale;
    if (touchPts.size >= 2 || gestureOverUi(e)) return; // finger pinch is handled above
    const x = Number.isFinite(e.clientX) ? e.clientX : window.innerWidth / 2;
    const y = Number.isFinite(e.clientY) ? e.clientY : window.innerHeight / 2;
    zoomAt(x, y, f);
  }, { passive: false });
  document.addEventListener('gestureend', (e) => e.preventDefault(), { passive: false });

  /* ==================== FEELINGS: reactions, "I'm lost here", celebrations, replay ==================== */
  const myName = () => document.getElementById('roomNameInput').value || 'Friend';
  const fxLayer = document.getElementById('fxLayer');
  // Reactions live on the board: they sit at a board spot and move and scale with pan / zoom.
  const liveFx = new Set();
  const fxScale = () => Math.max(0.6, Math.min(1.6, cam.z));
  function placeFx(el) {
    const s = fxScale();
    el.style.left = (cam.x + el._wx * cam.z + el._ox * s) + 'px';
    el.style.top = (cam.y + el._wy * cam.z + el._oy * s) + 'px';
    el.style.scale = s;
  }
  function anchorFx(el, wx, wy, ox, oy) {
    el._wx = wx; el._wy = wy; el._ox = ox; el._oy = oy; placeFx(el); liveFx.add(el);
    const t = setInterval(() => { if (!el.isConnected) { liveFx.delete(el); clearInterval(t); } }, 500);
  }
  function repositionFx() { liveFx.forEach(el => { if (el.isConnected) placeFx(el); else liveFx.delete(el); }); }
  // Emoji floating up from a spot on the board (everyone sees it there)
  function floatEmoji(wx, wy, emoji, name) {
    [0, 1, 2].forEach(i => {
      const d = document.createElement('div');
      d.className = 'fx-emoji'; d.textContent = emoji;
      d.style.fontSize = (i === 1 ? 42 : 28) + 'px'; d.style.animationDelay = (i === 1 ? 0 : 140 + i * 60) + 'ms';
      fxLayer.appendChild(d); anchorFx(d, wx, wy, (i - 1) * 20 + Math.random() * 10 - 5, 0); setTimeout(() => d.remove(), 2300);
    });
    if (name) {
      const n = document.createElement('div'); n.className = 'fx-name'; n.textContent = name;
      fxLayer.appendChild(n); anchorFx(n, wx, wy, 0, 24); setTimeout(() => n.remove(), 1900);
    }
  }
  function sendReaction(pt, emoji) {
    floatEmoji(pt.x, pt.y, emoji, null);
    if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'react', payload: { sender: peerId, questionId: currentQ().id, wx: pt.x, wy: pt.y, emoji, name: myName() } });
  }

  // Picker: press and hold on the board (or the 😀 button)
  const picker = document.getElementById('reactPicker');
  let pickerAt = null, holdTimer = null, holdStart = null, holdLast = null, holdPath = 0;
  function openPicker(sx, sy) {
    pickerAt = screenToWorld(sx, sy);
    picker.classList.add('show');
    const w = picker.offsetWidth, h = picker.offsetHeight;
    picker.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, sx - w / 2)) + 'px';
    picker.style.top = (sy - h - 18 > 8 ? sy - h - 18 : sy + 22) + 'px';
  }
  const closePicker = () => picker.classList.remove('show');
  let lastPtr = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  window.addEventListener('pointermove', (e) => { lastPtr = { x: e.clientX, y: e.clientY }; }, { passive: true });
  // where the mouse last was over the board itself (not over a bar or menu)
  let lastBoardPtr = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  boardStage.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') lastBoardPtr = { x: e.clientX, y: e.clientY }; }, { passive: true });
  picker.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    e.stopPropagation();
    if (!pickerAt) return closePicker();
    if (b.dataset.lost) addLostPin(pickerAt);
    else if (b.dataset.stk != null) { const st = (settings.stickers || [])[Number(b.dataset.stk)]; if (st) sendSticker(pickerAt, st); }
    else sendReaction(pickerAt, b.dataset.r);
    closePicker();
  });
  document.getElementById('reactBtn').onclick = () => openPicker(lastBoardPtr.x, lastBoardPtr.y);
  window.addEventListener('pointerdown', (e) => {
    if (picker.classList.contains('show') && !picker.contains(e.target) && e.target.id !== 'reactBtn') closePicker();
    if (pinMenu.classList.contains('show') && !pinMenu.contains(e.target)) pinMenu.classList.remove('show');
  }, true);
  function clearHold() { clearTimeout(holdTimer); holdTimer = null; holdStart = null; holdLast = null; holdPath = 0; }
  /*
   * Press and hold = the picker. It used to open whenever the pen stayed within 9 px of where it
   * went down for 550 ms, and small or slow writing does exactly that: a dot, a small 0, a pause
   * at the start of a stroke. A hold now has to be a real hold:
   *   - still: the pen's path since it went down stays under HOLD_PATH px, not just its distance
   *     from the start. The path is counted in steps of HOLD_STEP px, so a resting pen's 1-3 px
   *     wobble adds nothing however long it rests, and any written mark (a dot, a small 0) adds fast;
   *   - long enough: 550 ms for mouse and finger, 700 ms for a pen (a pen rests while he thinks);
   *   - on empty board: not on ink, not on the question card.
   */
  const HOLD_PATH = 8, HOLD_MOVE = 9, HOLD_STEP = 3.5;
  function holdMove(e) {
    if (!holdStart) return;
    const p = { x: e.clientX, y: e.clientY }, d = holdLast ? Math.hypot(p.x - holdLast.x, p.y - holdLast.y) : 0;
    if (d >= HOLD_STEP) { holdPath += d; holdLast = p; }
    if (holdPath > HOLD_PATH || Math.hypot(p.x - holdStart.x, p.y - holdStart.y) > HOLD_MOVE) clearHold();
  }
  function holdOnEmpty(h) {
    // by geometry: the question card lets the pen through (pointer-events), so elementFromPoint misses it
    for (const el of document.querySelectorAll('.s1-card, .board-widget')) {
      const r = el.getBoundingClientRect();
      if (r.width && h.x >= r.left && h.x <= r.right && h.y >= r.top && h.y <= r.bottom) return false;
    }
    const dot = pState && pState.obj;   // the dot this press already started is not "ink under it"
    return !hitTest(screenToWorld(h.x, h.y), (o) => o !== dot);
  }
  function armHold(e) {
    clearHold();
    // Select: holding still starts a move. Laser/eraser: holding still is normal use, not a reaction.
    if (tool === 'select' || tool === 'laser' || tool === 'eraser' || settings.holdReact === false) return;
    holdStart = { x: e.clientX, y: e.clientY }; holdLast = holdStart; holdPath = 0;
    holdTimer = setTimeout(() => {
      const h = holdStart; clearHold();
      if (!h || !holdOnEmpty(h)) return;
      if (pState && (pState.mode === 'stroke' || pState.mode === 'shape')) cancelActiveStroke(); // drop the dot
      pState = null; laserActive = false;
      openPicker(h.x, h.y);
    }, e.pointerType === 'pen' ? 700 : 550);
  }

  // "I'm lost here" pins: stay on the board until someone taps ✓ Explained
  function addLostPin(pt) {
    pushUndo();
    objects.push({ id: 'o_' + Date.now(), own: clientId, type: 'pin', x: pt.x, y: pt.y, by: myName() });
    renderBoard(); saveWorkspace(); broadcastBoard();
    sendReaction(pt, '❓');
  }
  function drawPin(o, c) {
    const z = cam.z, r = 13 / z;
    c.save();
    c.beginPath(); c.arc(o.x, o.y, r + 3 / z, 0, Math.PI * 2); c.fillStyle = 'rgba(245,158,11,0.25)'; c.fill();
    c.beginPath(); c.arc(o.x, o.y, r, 0, Math.PI * 2); c.fillStyle = '#f59e0b'; c.fill();
    c.lineWidth = 2 / z; c.strokeStyle = '#fff'; c.stroke();
    c.fillStyle = '#fff'; c.font = `800 ${17 / z}px Inter, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('?', o.x, o.y + 1 / z);
    const label = `${o.by || 'Someone'} is lost here`;
    c.font = `700 ${11 / z}px Inter, sans-serif`;
    const w = c.measureText(label).width + 12 / z;
    c.fillStyle = '#fef3c7'; c.fillRect(o.x - w / 2, o.y + r + 4 / z, w, 17 / z);
    c.fillStyle = '#92400e'; c.fillText(label, o.x, o.y + r + 12.5 / z);
    c.restore();
  }
  const pinMenu = document.getElementById('pinMenu');
  let pinMenuFor = null;
  function openPinMenu(pin, sx, sy) {
    pinMenuFor = pin;
    pinMenu.querySelector('.pm-text').textContent = `❓ ${pin.by || 'Someone'} is lost here`;
    pinMenu.classList.add('show');
    const w = pinMenu.offsetWidth;
    pinMenu.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, sx - w / 2)) + 'px';
    pinMenu.style.top = Math.max(8, sy - 64) + 'px';
  }
  document.getElementById('pinCloseBtn').onclick = () => pinMenu.classList.remove('show');
  document.getElementById('pinDoneBtn').onclick = () => {
    const pin = pinMenuFor; pinMenu.classList.remove('show');
    if (!pin) return;
    pushUndo(); keepObjects(o => o.id !== pin.id);
    renderBoard(); saveWorkspace(); broadcastBoard();
    sendReaction({ x: pin.x, y: pin.y }, '✅');
  };

  // Celebrations: everyone in the room sees them
  let streak = 0;
  const confCanvas = document.getElementById('confettiCanvas'), confCtx = confCanvas.getContext('2d');
  let confParts = [], confRaf = null;
  function confetti(n) {
    const W = window.innerWidth, H = window.innerHeight, dpr = window.devicePixelRatio || 1;
    if (!confRaf) { confCanvas.width = W * dpr; confCanvas.height = H * dpr; confCtx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    const cols = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
    for (let i = 0; i < n; i++) confParts.push({ x: W / 2 + (Math.random() - 0.5) * W * 0.45, y: H * 0.3, vx: (Math.random() - 0.5) * 10, vy: -Math.random() * 10 - 3,
      r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3, w: 6 + Math.random() * 5, h: 9 + Math.random() * 7, c: cols[i % cols.length], life: 0 });
    if (!confRaf) confRaf = requestAnimationFrame(confStep);
  }
  function confStep() {
    confCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    confParts.forEach(p => {
      p.vy += 0.3; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life++;
      confCtx.save(); confCtx.translate(p.x, p.y); confCtx.rotate(p.r); confCtx.globalAlpha = Math.max(0, 1 - p.life / 140);
      confCtx.fillStyle = p.c; confCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); confCtx.restore();
    });
    confParts = confParts.filter(p => p.life < 140 && p.y < window.innerHeight + 40);
    if (confParts.length) confRaf = requestAnimationFrame(confStep);
    else { confRaf = null; confCtx.clearRect(0, 0, window.innerWidth, window.innerHeight); }
  }
  function showBanner(text) {
    const b = document.getElementById('celebrateBanner');
    b.textContent = text; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
    clearTimeout(showBanner.t); showBanner.t = setTimeout(() => b.classList.remove('show'), 2700);
  }
  // kind: correct (1st try) · streak (3+ in a row) · comeback (beat a Wrong-list question) · gotthere (right after a miss)
  function celebrate(kind, who, n) {
    const name = who || 'You';
    const text = kind === 'comeback' ? `💪 Comeback! ${name} beat a Wrong-list question`
      : kind === 'streak' ? `🔥 ${name}: ${n} in a row!`
      : kind === 'gotthere' ? `✓ ${name} got there`
      : `🎉 ${name} got it right!`;
    showBanner(text);
    confetti(kind === 'gotthere' ? 35 : kind === 'correct' ? 110 : 220);
  }

  // Replay: redraw the board in the order it was written, stroke by stroke
  let replay = null;
  const replayBar = document.getElementById('replayBar');
  function startReplay(share = false, speed) {
    const list = objects.filter(o => o.type !== 'pin');
    if (!list.length) { toast('Nothing on the board to replay yet'); return; }
    stopReplay();
    replay = { list, i: 0, k: 0, gap: 0, end: 0, paused: false, speed: speed || replaySpeed };
    document.getElementById('rpPause').textContent = '⏸';
    replayBar.classList.add('show');
    replay.raf = requestAnimationFrame(replayTick);
    if (share && roomChannel) roomChannel.send({ type: 'broadcast', event: 'replay_start', payload: { sender: peerId, questionId: currentQ().id, name: myName(), speed: replay.speed } });
  }
  let replaySpeed = 1;
  function replayTick() {
    const r = replay; if (!r) return;
    if (!r.paused) {
      if (r.i >= r.list.length) { if (++r.end > 50) { stopReplay(); return; } }
      else if (r.gap > 0) r.gap -= r.speed;
      else {
        const o = r.list[r.i];
        const n = o.type === 'stroke' ? o.points.length : o.type === 'text' ? (o.text || '').length : 1;
        r.k += o.type === 'stroke' ? 2.5 * r.speed : o.type === 'text' ? 0.6 * r.speed : 1;
        if (r.k >= n) { r.i++; r.k = 0; r.gap = 7; }
      }
      const shown = r.list.slice(0, r.i);
      const cur = r.list[r.i];
      if (cur && r.k > 0) {
        if (cur.type === 'stroke') shown.push({ ...cur, points: cur.points.slice(0, Math.max(2, Math.ceil(r.k))) });
        else if (cur.type === 'text') shown.push({ ...cur, text: (cur.text || '').slice(0, Math.ceil(r.k)) });
      }
      window.__satReplayObjs = shown;
      renderBoard();
    }
    r.raf = requestAnimationFrame(replayTick);
  }
  function stopReplay() {
    if (replay) cancelAnimationFrame(replay.raf);
    replay = null; window.__satReplayObjs = null;
    replayBar.classList.remove('show');
    renderBoard();
  }
  document.getElementById('replayBtn').onclick = () => startReplay(false);
  document.getElementById('rpStop').onclick = stopReplay;
  document.getElementById('rpPause').onclick = (e) => { if (!replay) return; replay.paused = !replay.paused; e.target.textContent = replay.paused ? '▶' : '⏸'; };
  document.getElementById('rpSpeed').onclick = (e) => {
    replaySpeed = replaySpeed === 1 ? 2 : replaySpeed === 2 ? 4 : 1;
    if (replay) replay.speed = replaySpeed;
    e.target.textContent = replaySpeed + '×';
  };
  document.getElementById('rpShare').onclick = () => { if (!roomChannel) { toast('Join a room to replay for everyone'); return; } startReplay(true); };

  /* ==================== TEXT TOOL ==================== */
  // The box sits exactly where the text will be drawn and at the same on-screen size,
  // so what you type is what lands on the board (at any zoom).
  const textBox = document.getElementById('textEditorBox');
  const symBar = document.getElementById('symBar');
  const measureCtx = document.createElement('canvas').getContext('2d');
  let textTargetWorld = null, editingObj = null, textFont = 19, textColor = '#111111';
  const textOpen = () => textBox.style.display === 'block';
  function textWidth(str, fs) {
    measureCtx.font = `600 ${fs}px Inter, sans-serif`;
    return Math.max(0, ...String(str).split('\n').map(l => measureCtx.measureText(l).width));
  }
  function layoutText() {
    if (!textOpen()) return;
    const z = cam.z, fsS = textFont * z, pad = 2, bw = 1.5;
    const sx = cam.x + textTargetWorld.x * z, sy = cam.y + textTargetWorld.y * z;
    textBox.style.fontSize = fsS + 'px';
    textBox.style.color = textColor;
    const lines = Math.max(1, textBox.value.split('\n').length);
    textBox.style.width = Math.ceil(Math.max(textWidth(textBox.value || 'Type…', fsS) + fsS * 0.7, 30)) + 'px';
    textBox.style.height = Math.ceil(lines * fsS * 1.32) + 'px';
    textBox.style.left = (sx + 3 * z - pad - bw) + 'px';
    textBox.style.top = (sy + 3 * z - 0.16 * fsS - pad - bw) + 'px';
    const vv = window.visualViewport;
    const vTop = vv ? vv.offsetTop : 0, vH = vv ? vv.height : window.innerHeight, vLeft = vv ? vv.offsetLeft : 0;
    const r = textBox.getBoundingClientRect(), bh = symBar.offsetHeight || 44;
    {
      symBar.style.left = Math.max(6, Math.min(r.left, window.innerWidth - symBar.offsetWidth - 6)) + 'px';
      const above = r.top - bh - 8;
      symBar.style.top = (above > vTop + 6 ? above : Math.min(r.bottom + 8, vTop + vH - bh - 6)) + 'px';
    }
    if (window.__quickCalc) updateCalcHint();
  }
  window.__satTextLayout = layoutText;
  // Keep the text you're typing above the on-screen keyboard (moves the board, not the page).
  function keepTextVisible() {
    if (!textOpen()) return;
    const vv = window.visualViewport;
    const r = textBox.getBoundingClientRect();
    const bottom = (vv ? vv.offsetTop + vv.height : window.innerHeight) - 14;
    const top = (vv ? vv.offsetTop : 0) + 14;
    let dy = 0;
    if (r.bottom > bottom) dy = bottom - r.bottom; else if (r.top < top) dy = top - r.top;
    if (dy) panBy(0, dy); else layoutText();
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', keepTextVisible);
    window.visualViewport.addEventListener('scroll', layoutText);
  }
  let textLiveTimer = null, textLiveId = null;
  function sendTextLive(done = false) {
    if (!roomChannel || (tutorLocked && !isHost)) return;
    clearTimeout(textLiveTimer);
    const send = () => roomChannel.send({ type: 'broadcast', event: 'text_live', payload: done
      ? { sender: peerId, questionId: currentQ().id, done: true }
      : { sender: peerId, questionId: currentQ().id, id: textLiveId, x: textTargetWorld.x, y: textTargetWorld.y, text: textBox.value, fontSize: textFont, color: textColor,
          name: document.getElementById('roomNameInput').value || 'Friend' } });
    if (done) send(); else textLiveTimer = setTimeout(send, 120);
  }
  function openText(sx, sy, existing = null) {
    editingObj = existing || null;
    window.__satEditingText = editingObj;
    if (editingObj) {
      textTargetWorld = { x: editingObj.x, y: editingObj.y };
      textFont = editingObj.fontSize || 19; textColor = editingObj.color || '#111111'; textBox.value = editingObj.text || '';
    } else {
      textFont = Math.round(Math.max(8, Math.min(160, (Number(settings.textSize) || 19) / cam.z)));
      const p = screenToWorld(sx, sy);
      textTargetWorld = { x: p.x - 3, y: p.y - textFont * 0.75 }; // the tap lands in the middle of the first line
      textColor = inkColor; textBox.value = '';
    }
    textBox.style.display = 'block'; symBar.classList.add('show');
    textLiveId = editingObj ? editingObj.id : null;
    layoutText(); renderBoard(); sendTextLive();
    try { textBox.focus({ preventScroll: true }); } catch { textBox.focus(); }
    const n = textBox.value.length; textBox.setSelectionRange(n, n);
    setTimeout(keepTextVisible, 350);
  }
  function closeText() {
    sendTextLive(true);
    textBox.style.display = 'none'; symBar.classList.remove('show'); calcHint.classList.remove('show');
    window.__satEditingText = null; editingObj = null;
    if (document.activeElement === textBox) textBox.blur();
  }
  // ---- Quick calc: "17*23=" -> "17*23=391". Understands × ÷ − · x, π √ ² ³ °, %, !, sin/cos/tan (degrees unless π is used), ln, log, implicit ×.
  function calcEval(src) {
    let s = String(src).toLowerCase()
      .replace(/[−–—]/g, '-').replace(/[×·∙⋅✕]/g, '*').replace(/÷/g, '/').replace(/²/g, '^2').replace(/³/g, '^3')
      .replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/\s+/g, '')
      .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')                 // 12,000 -> 12000
      .replace(/(\d|\))x(?=[\d(.]|pi|sqrt)/g, '$1*');         // 2x5 -> 2*5
    const toks = []; let i = 0;
    while (i < s.length) {
      const rest = s.slice(i); let m;
      if ((m = rest.match(/^(\d+\.?\d*|\.\d+)/))) { toks.push({ t: 'n', v: parseFloat(m[1]) }); i += m[1].length; }
      else if ((m = rest.match(/^(sqrt|sin|cos|tan|ln|log|pi)/))) { toks.push({ t: 'id', v: m[1] }); i += m[1].length; }
      else if ('+-*/^()%!°'.includes(s[i])) { toks.push({ t: s[i] }); i++; }
      else throw new Error('char ' + s[i]);
    }
    let p = 0, sawDeg = 0, sawPi = 0, ops = 0;
    const peek = () => toks[p], eat = (t) => { if (toks[p] && toks[p].t === t) { p++; return true; } return false; };
    const startsPrimary = (k) => k && (k.t === 'n' || k.t === 'id' || k.t === '(');
    function expr() { let v = term(); for (;;) { if (eat('+')) { ops++; v += term(); } else if (eat('-')) { ops++; v -= term(); } else return v; } }
    function term() {
      let v = unary();
      for (;;) {
        if (eat('*')) { ops++; v *= unary(); }
        else if (eat('/')) { ops++; const d = unary(); if (d === 0) throw new Error('÷0'); v /= d; }
        else if (startsPrimary(peek())) { ops++; v *= power(); }   // 2pi, 3(4), (2)(3)
        else return v;
      }
    }
    function unary() { if (eat('-')) { ops++; return -unary(); } if (eat('+')) return unary(); return power(); }
    function power() { const b = postfix(); if (eat('^')) { ops++; return Math.pow(b, unary()); } return b; }
    function postfix() {
      let v = primary();
      for (;;) {
        if (eat('%')) { ops++; v /= 100; }
        else if (eat('!')) { ops++; if (!Number.isInteger(v) || v < 0 || v > 170) throw new Error('!'); let f = 1; for (let k = 2; k <= v; k++) f *= k; v = f; }
        else if (eat('°')) { sawDeg++; v *= Math.PI / 180; }
        else return v;
      }
    }
    function primary() {
      const k = toks[p++]; if (!k) throw new Error('end');
      if (k.t === 'n') return k.v;
      if (k.t === '(') { const v = expr(); if (!eat(')') && p < toks.length) throw new Error(')'); return v; }  // a missing last ")" is forgiven
      if (k.t === 'id') {
        if (k.v === 'pi') { sawPi++; ops++; return Math.PI; }
        ops++;
        const d0 = sawDeg, p0 = sawPi;
        const a = k.v === 'sqrt' ? power() : postfix();
        if (k.v === 'sqrt') { if (a < 0) throw new Error('√-'); return Math.sqrt(a); }
        if (k.v === 'ln') return Math.log(a);
        if (k.v === 'log') return Math.log10(a);
        const rad = (sawDeg > d0 || sawPi > p0) ? a : a * Math.PI / 180;   // sin(30) means 30°, sin(pi/6) is radians
        const r = k.v === 'sin' ? Math.sin(rad) : k.v === 'cos' ? Math.cos(rad) : Math.tan(rad);
        return Math.abs(r) < 1e-12 ? 0 : r;
      }
      throw new Error('token ' + k.t);
    }
    const v = expr();
    if (p < toks.length) throw new Error('extra');
    if (!ops) throw new Error('nothing to calculate');
    if (typeof v !== 'number' || !isFinite(v)) throw new Error('not finite');
    return v;
  }
  function calcFormat(r, expr) {
    let out = Math.abs(r - Math.round(r)) < 1e-9 ? String(Math.round(r)) : String(parseFloat(r.toFixed(4)));
    if (!Number.isInteger(+out) && !/^\s*-?\d+\s*\/\s*\d+\s*$/.test(expr) && !/sqrt|√|pi|π|sin|cos|tan|ln|log/i.test(expr)) {
      for (let d = 2; d <= 100; d++) { const n = Math.round(r * d); if (Math.abs(r - n / d) < 1e-9) { out += ` = ${n}/${d}`; break; } }
    }
    return out.replace(/-/g, '−');
  }
  // Returns { line, answer } for a line ending in "=", or null when the line isn't a calculation.
  function calcLine(line) {
    const m = line.match(/^(.*?)([^=]*)=\s*$/);
    if (!m) return null;
    const expr = m[2].trim();
    const bare = expr.replace(/(\d|\))\s*[x×]\s*(?=[\d(.√π]|pi|sqrt)/gi, '$1*').replace(/sqrt|sin|cos|tan|ln|log|pi/gi, '');
    if (!expr || /[a-z]/i.test(bare)) return null; // letters like x, y: algebra, not arithmetic
    try { const r = calcEval(expr); return { answer: calcFormat(r, expr) }; }
    catch (e) { return /[-+*\/^×÷−√π²³!%]|\d\s*\(/.test(expr) ? { error: true } : null; }
  }
  function quickCalc(text) {
    return text.split('\n').map(line => {
      const c = calcLine(line);
      if (!c || !c.answer) return line;
      const t = line.replace(/\s*$/, '');
      return t + (/\s=$/.test(t) ? ' ' : '') + c.answer;
    }).join('\n');
  }
  // Live answer while typing: a chip under the text box.
  const calcHint = document.createElement('div');
  calcHint.id = 'calcHint'; calcHint.className = 'calc-hint'; document.body.appendChild(calcHint);
  function updateCalcHint() {
    if (!textOpen()) { calcHint.classList.remove('show'); return; }
    const v = textBox.value, caretLineEnd = v.slice(0, textBox.selectionEnd || v.length).split('\n').length - 1;
    const line = v.split('\n')[caretLineEnd] || '';
    const c = calcLine(line);
    if (!c) { calcHint.classList.remove('show'); return; }
    calcHint.innerHTML = c.error ? `<span class="mut">Can't calculate this line</span>`
      : `<b>= ${escHtml(c.answer)}</b><span class="mut">${document.body.classList.contains('touch-ui') ? 'Place' : 'Enter'} writes it</span>`;
    calcHint.classList.toggle('err', !!c.error);
    const r = textBox.getBoundingClientRect();
    calcHint.classList.add('show');
    const w = calcHint.offsetWidth, h = calcHint.offsetHeight;
    if (r.right + 12 + w < window.innerWidth - 8) { calcHint.style.left = (r.right + 12) + 'px'; calcHint.style.top = Math.max(8, r.bottom - h - 2) + 'px'; }
    else { calcHint.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + 'px'; calcHint.style.top = (r.bottom + 10) + 'px'; }
  }
  window.__quickCalc = quickCalc; window.__calcEval = calcEval;
  function commitText() {
    if (!textOpen()) return;
    const val = quickCalc(textBox.value.replace(/\s+$/, ''));
    const ed = editingObj;
    closeText();
    if (ed) {
      if (!val.trim()) { pushUndo(); keepObjects(o => o !== ed); }
      else if (val !== ed.text || textFont !== ed.fontSize) { pushUndo(); ed.text = val; ed.fontSize = textFont; }
      else { renderBoard(); return; }
    } else {
      if (!val.trim()) { renderBoard(); return; }
      pushUndo();
      objects.push({ id: 'o_' + Date.now(), own: clientId, type: 'text', x: textTargetWorld.x, y: textTargetWorld.y, text: val, fontSize: textFont, color: textColor });
    }
    renderBoard(); saveWorkspace(); broadcastBoard();
  }
  function cancelText() { closeText(); renderBoard(); }
  textBox.addEventListener('input', () => { layoutText(); sendTextLive(); updateCalcHint(); });
  textBox.addEventListener('keyup', updateCalcHint); textBox.addEventListener('click', updateCalcHint);
  textBox.addEventListener('keydown', (e) => {
    e.stopPropagation(); // no tool shortcuts while typing
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commitText(); }
    else if (e.key === 'Escape') { e.preventDefault(); commitText(); }
  });
  textBox.addEventListener('keyup', (e) => e.stopPropagation());
  function insertAtCaret(str) {
    const a = textBox.selectionStart ?? textBox.value.length, b = textBox.selectionEnd ?? a;
    textBox.value = textBox.value.slice(0, a) + str + textBox.value.slice(b);
    textBox.setSelectionRange(a + str.length, a + str.length);
    layoutText();
  }
  symBar.querySelectorAll('button').forEach(b => {
    b.addEventListener('pointerdown', (e) => e.preventDefault()); // keep the keyboard / caret in the text box
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (b.id === 'doneTextBtn') return commitText();
      if (b.id === 'cancelTextBtn') return cancelText();
      if (b.dataset.size) { textFont = Math.round(Math.max(8, Math.min(240, textFont * (b.dataset.size === '1' ? 1.2 : 1 / 1.2)))); layoutText(); }
      else if (b.dataset.sym) insertAtCaret(b.dataset.sym);
      sendTextLive(); updateCalcHint();
      if (document.activeElement !== textBox) { try { textBox.focus({ preventScroll: true }); } catch { textBox.focus(); } }
    });
  });

  document.getElementById('clearAllBtn').onclick = () => {
    if (!objects.length) return;
    pushUndo(); setObjects([]); selectedId = null; renderBoard(); saveWorkspace(); broadcastBoard();
  };

  /* ==================== DESMOS COMPOSITE SNAPSHOT (EQUATIONS + GRAPH!) ==================== */
  function formatDesmosLatex(expr) {
    if (expr.type === 'table' && expr.columns) {
      return 'Table: ' + expr.columns.map(c => c.latex + (c.values && c.values.length ? `=[${c.values.slice(0, 3).join(',')}]` : '')).join(' | ');
    }
    let s = (expr.latex || '')
      .replace(/\\left|\\right/g, '')
      .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)')
      .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
      .replace(/\\pi/g, 'π')
      .replace(/\\cdot/g, '·')
      .replace(/\\times/g, '×')
      .replace(/\\le/g, '≤')
      .replace(/\\ge/g, '≥')
      .replace(/\\sim/g, '~')
      .replace(/\\theta/g, 'θ')
      .replace(/\^2/g, '²')
      .replace(/\^3/g, '³')
      .replace(/\\text\{([^}]+)\}/g, '$1')
      .replace(/[{}]/g, '');
    if (desmosCalc && desmosCalc.expressionAnalysis && desmosCalc.expressionAnalysis[expr.id]) {
      const ev = desmosCalc.expressionAnalysis[expr.id].evaluation;
      if (ev && typeof ev.value === 'number' && !s.includes('=')) {
        const rounded = Math.round(ev.value * 10000) / 10000;
        s += `  = ${rounded}`;
      }
    }
    return s;
  }

  // Draws [expression list | graph] into a canvas. Resolves null if Desmos isn't live.
  function buildDesmosComposite(totalW = 700, H = 360, pixelRatio = 1) {
    return new Promise((resolve) => {
      if (!desmosCalc) return resolve(null);
      const exprs = desmosCalc.getExpressions().filter(e => (e.latex && e.latex.trim()) || e.type === 'table');
      const exprW = totalW >= 560 ? 240 : Math.round(totalW * 0.4);
      const graphW = Math.max(120, Math.round(totalW - exprW));
      const maxChars = Math.max(10, Math.floor((exprW - 32) / 7));
      desmosCalc.asyncScreenshot({ width: graphW, height: H, showLabels: true, targetPixelRatio: pixelRatio }, (graphUrl) => {
        const gImg = new Image();
        gImg.onload = () => {
          const c = document.createElement('canvas');
          c.width = Math.round((exprW + graphW) * pixelRatio); c.height = Math.round(H * pixelRatio);
          const g = c.getContext('2d');
          g.scale(pixelRatio, pixelRatio);
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, exprW + graphW, H);
          g.fillStyle = '#f8f9fa'; g.fillRect(0, 0, exprW, 28);
          g.strokeStyle = '#e5e7eb'; g.lineWidth = 1;
          g.beginPath(); g.moveTo(0, 28); g.lineTo(exprW, 28); g.moveTo(exprW, 0); g.lineTo(exprW, H); g.stroke();
          g.fillStyle = '#111111'; g.font = 'bold 11px Inter, sans-serif';
          g.fillText('DESMOS EXPRESSIONS', 10, 18);
          let y = 46;
          for (let i = 0; i < exprs.length && y < H - 8; i++) {
            const ex = exprs[i];
            g.fillStyle = ex.color || '#111111';
            g.beginPath(); g.arc(14, y - 4, 5, 0, Math.PI * 2); g.fill();
            g.fillStyle = '#111111';
            g.font = '600 12px Inter, sans-serif';
            const txt = `${i + 1}. ${formatDesmosLatex(ex)}`;
            g.fillText(txt.slice(0, maxChars), 26, y);
            if (txt.length > maxChars) { y += 15; g.fillText(txt.slice(maxChars, maxChars * 2), 26, y); }
            g.strokeStyle = '#f1f5f9'; g.beginPath(); g.moveTo(6, y + 8); g.lineTo(exprW - 6, y + 8); g.stroke();
            y += 26;
          }
          g.drawImage(gImg, exprW, 0, graphW, H);
          resolve(c);
        };
        gImg.onerror = () => resolve(null);
        gImg.src = graphUrl;
      });
    });
  }

  async function snapshotDesmosComposite() {
    if (!desmosCalc) { toast('Put Desmos on board first'); return; }
    const c = await buildDesmosComposite(700, 360, 1);
    if (c) pinImageToBoard(c.toDataURL('image/png'));
  }

  /* ==================== ON-BOARD WIDGETS ==================== */
  function makeWidgetInteractive(el, wd, onResize) {
    const head = el.querySelector('.bw-head');
    const res = el.querySelector('.bw-resize');
    let drag = null;
    head.addEventListener('pointerdown', (e) => {
      if (e.button === Number(settings.panButton) || e.target.tagName === 'BUTTON') return;
      e.stopPropagation(); drag = { mode: 'move', sx: e.clientX, sy: e.clientY, ox: wd.x, oy: wd.y }; head.setPointerCapture(e.pointerId); el.classList.add('lifted');
    });
    res.addEventListener('pointerdown', (e) => {
      if (e.button === Number(settings.panButton)) return;
      e.stopPropagation(); drag = { mode: 'resize', sx: e.clientX, sy: e.clientY, ow: wd.w, oh: wd.h }; res.setPointerCapture(e.pointerId);
    });
    const onMove = (e) => {
      if (!drag) return;
      const dx = (e.clientX - drag.sx) / cam.z, dy = (e.clientY - drag.sy) / cam.z;
      if (drag.mode === 'move') { wd.x = drag.ox + dx; wd.y = drag.oy + dy; el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px'; }
      else { wd.w = Math.max(220, drag.ow + dx); wd.h = Math.max(110, drag.oh + dy); el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px'; if (onResize) onResize(); }
    };
    const onUp = () => { el.classList.remove('lifted'); if (drag) { drag = null; saveWorkspace(); broadcastBoard(); } };
    [head, res].forEach(h => { h.addEventListener('pointermove', onMove); h.addEventListener('pointerup', onUp); h.addEventListener('pointercancel', onUp); });
  }

  function spawnFormulaOnBoard(formulaId) {
    const f = cardById(formulaId); if (!f) return; formulaId = f.id;
    const pos = screenToWorld(window.innerWidth * 0.14, window.innerHeight * 0.24);
    const v2 = CK && CK.isV2(f);
    const wd = { id: 'bw_' + Date.now(), kind: 'formula', formulaId, x: pos.x, y: pos.y, w: v2 ? 400 : 350, h: v2 ? 560 : 185, scaleMode: true, baseW: v2 ? 400 : 350, contentScale: 1 };
    boardWidgets.push(wd); renderBoardWidget(wd); saveWorkspace(); broadcastBoard();
    toast('Formula placed on board');
  }

  // Load a card's Desmos lines into the board calculator (ids card0..card7 are reused, so pressing again replaces them).
  const desmosReadyCbs = [];
  function whenDesmosReady(cb) { if (desmosCalc) cb(); else desmosReadyCbs.push(cb); }
  function flushDesmosReady() { desmosReadyCbs.splice(0).forEach(cb => { try { cb(); } catch (e) { console.warn(e); } }); }
  function putInDesmos(lines, opts = {}) {
    if (!document.getElementById('desmosBoardWidget')) spawnDesmosOnBoard();
    if (!desmosCalc) {
      if (typeof window.Desmos === 'undefined') { toast('Desmos is not loaded (offline?)'); return; }
      toast('Opening Desmos…'); whenDesmosReady(() => putInDesmos(lines, opts)); return;
    }
    if (opts.degreeMode !== undefined) {
      desmosCalc.updateSettings({ degreeMode: opts.degreeMode });
      toast(opts.degreeMode ? 'Desmos switched to Degrees' : 'Desmos switched to Radians');
    } else toast('Put in Desmos');
    lines.forEach((l, i) => desmosCalc.setExpression(typeof l === 'string' ? { id: 'card' + i, latex: l } : Object.assign({}, l, { id: 'card' + i })));
    for (let i = lines.length; i < 8; i++) desmosCalc.removeExpression({ id: 'card' + i });
  }

  function spawnDesmosOnBoard(existing = null) {
    if (document.getElementById('desmosBoardWidget')) { toast('Desmos already on board'); return; }
    const pos = screenToWorld(window.innerWidth * 0.56, window.innerHeight * 0.16);
    const wd = existing || { id: 'bw_desmos', kind: 'desmos', x: pos.x, y: pos.y, w: 460, h: 390 };
    if (!existing) boardWidgets.push(wd);
    renderBoardWidget(wd); saveWorkspace();
    if (!existing) broadcastBoard();
  }

  // Shared "Formulas" window: what one person opens (topic, card, scroll, unit-circle angle) shows for everyone in the room.
  const TOPIC_NAMES = { linear: 'Linear', advanced: 'Advanced', ratios: 'Ratios & %', data: 'Data & Prob', geometry: 'Geometry', trig: 'Trig', circles: 'Circles', desmos: 'Desmos', strategy: 'Strategy' };
  function spawnCardsOnBoard() {
    if (document.getElementById('cardsBoardWidget')) { toast('Formulas window already on board'); return; }
    const pos = screenToWorld(window.innerWidth * 0.03, window.innerHeight * 0.14);
    const wd = { id: 'bw_cards', kind: 'cards', x: pos.x, y: pos.y,
      w: 420, h: 600,
      topic: 'task', q: '', cardId: null, scroll: 0, uc: null };
    boardWidgets = boardWidgets.filter(w => w.id !== 'bw_cards');
    boardWidgets.push(wd); renderBoardWidget(wd); saveWorkspace(); broadcastBoard();
  }
  function renderCardsWidget(el, wd) {
    el.id = 'cardsBoardWidget';
    el.innerHTML = `
      <div class="bw-head"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📐 Formulas · shared</span><div style="display:flex;gap:3px;"><button class="bw-close" title="Close">✕</button></div></div>
      <div class="bw-body cw">
        <div class="cw-top">
          <div class="cw-row1"><button class="cw-btn" data-cw="list" title="Back to the list">☰</button><button class="cw-btn" data-cw="prev" title="Previous card">‹</button><span class="cw-pos"></span><button class="cw-btn" data-cw="next" title="Next card">›</button><input class="cw-search" type="text" placeholder="Search cards…" /></div>
          <div class="cw-chips">${document.getElementById('topicChips').innerHTML}</div>
        </div>
        <div class="cw-view"><div class="cw-zoom"></div></div>
      </div>
      <div class="bw-resize"></div>`;
    const box = el.querySelector('.cw-zoom');
    el._localZoom = () => {
      const z = 1;
      box.style.zoom = z; el.querySelector('.cw-top').style.zoom = z; el.querySelector('.bw-head').style.zoom = z;
      const sh = el.querySelector(':scope > .bw-shield'); if (sh) sh.style.top = el.querySelector('.bw-head').offsetHeight * z + 'px';
    };
    const view = el.querySelector('.cw-view'), search = el.querySelector('.cw-search'), posEl = el.querySelector('.cw-pos');
    let applyingScroll = false, sendTimer = null;
    const share = (delay = 0) => { clearTimeout(sendTimer); sendTimer = setTimeout(() => { saveWorkspace(); broadcastBoard(); }, delay); };
    const items = () => filterCards(wd.topic || 'task', wd.q || '');
    const setScroll = () => {
      applyingScroll = true;
      const max = view.scrollHeight - view.clientHeight;
      view.scrollTop = max > 0 ? (wd.scroll || 0) * max : 0;
      setTimeout(() => { applyingScroll = false; }, 80);
    };
    const open = (id) => { wd.cardId = id; wd.scroll = 0; wd.uc = null; draw(); share(); };
    function draw() {
      const list = items();
      el.querySelectorAll('.cw-chips .chip-btn').forEach(b => b.classList.toggle('active', !wd.q && b.dataset.topic === (wd.topic || 'task')));
      if (document.activeElement !== search) search.value = wd.q || '';
      const f = wd.cardId ? cardById(wd.cardId) : null;
      const idx = f ? list.findIndex(x => x.id === f.id) : -1;
      el.querySelector('[data-cw="list"]').disabled = !f;
      el.querySelector('[data-cw="prev"]').disabled = !list.length || idx <= 0;
      el.querySelector('[data-cw="next"]').disabled = !list.length || (f ? idx === list.length - 1 || idx < 0 : false);
      posEl.textContent = f ? (idx >= 0 ? `${idx + 1} / ${list.length}` : '') : `${list.length} cards`;
      if (f && CK && CK.isV2(f)) {
        box.innerHTML = CK.render(f, 'board');
        CK.hydrate(view.querySelector('.k-card'), f, { renderMath, putInDesmos, widgetState: wd.uc, onWidgetState: (st) => { wd.uc = st; share(); } });
      } else {
        box.innerHTML = list.length
          ? list.map(x => `<button class="cw-item" data-id="${x.id}"><span>${x.title}</span><small>${TOPIC_NAMES[x.topic] || x.topic || ''}</small></button>`).join('')
          : `<div class="cw-empty">${wd.topic === 'task' && !wd.q ? 'No cards linked to this question. Try All or search.' : 'No match.'}</div>`;
        view.querySelectorAll('.cw-item').forEach(b => { b.onclick = (e) => { e.stopPropagation(); open(b.dataset.id); }; });
        renderMath(view);
      }
      setScroll(); requestAnimationFrame(setScroll);
    }
    el.querySelectorAll('.cw-chips .chip-btn').forEach(b => {
      b.onclick = (e) => { e.stopPropagation(); wd.topic = b.dataset.topic; wd.q = ''; wd.cardId = null; wd.scroll = 0; wd.uc = null; draw(); share(); };
    });
    search.addEventListener('input', () => { wd.q = search.value; wd.cardId = null; wd.scroll = 0; wd.uc = null; draw(); share(450); });
    search.addEventListener('keydown', (e) => e.stopPropagation());
    search.addEventListener('keyup', (e) => e.stopPropagation());
    el.querySelector('[data-cw="list"]').onclick = (e) => { e.stopPropagation(); wd.cardId = null; wd.scroll = 0; wd.uc = null; draw(); share(); };
    const step = (d) => {
      const list = items(); if (!list.length) return;
      let i = list.findIndex(x => x.id === wd.cardId);
      i = i < 0 ? (d > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, i + d));
      open(list[i].id);
    };
    el.querySelector('[data-cw="prev"]').onclick = (e) => { e.stopPropagation(); step(-1); };
    el.querySelector('[data-cw="next"]').onclick = (e) => { e.stopPropagation(); step(1); };
    view.addEventListener('scroll', () => {
      if (applyingScroll) return;
      const max = view.scrollHeight - view.clientHeight;
      wd.scroll = max > 0 ? Math.round(view.scrollTop / max * 1000) / 1000 : 0;
      share(250);
    }, { passive: true });
    el.querySelector('.bw-close').onclick = () => { el.remove(); boardWidgets = boardWidgets.filter(x => x.id !== wd.id); saveWorkspace(); broadcastBoard(); };
    worldLayer.appendChild(el);
    el._localZoom();
    draw();
    makeWidgetInteractive(el, wd, () => setScroll());
    el._sync = (nw) => {
      const key = JSON.stringify([wd.topic, wd.q, wd.cardId]), ucKey = JSON.stringify(wd.uc || null), sc = wd.scroll;
      Object.assign(wd, nw);
      el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px'; el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';
      if (JSON.stringify([wd.topic, wd.q, wd.cardId]) !== key) { draw(); return; }
      if (JSON.stringify(wd.uc || null) !== ucKey) { const m = view.querySelector('.k-widget'); if (m && m._setState) m._setState(wd.uc); }
      if (wd.scroll !== sc) setScroll();
    };
  }

  function renderBoardWidget(wd) {
    const el = document.createElement('div');
    el.className = 'board-widget';
    el._wd = wd;
    el._qid = currentQ().id;
    if (wd.kind === 'cards') {
      el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px'; el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';
      renderCardsWidget(el, wd);
      return;
    }
    el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px'; el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';
    if (wd.kind === 'formula') {
      const f = cardById(wd.formulaId) || FORMULAS[0];
      if (f.id !== wd.formulaId && CK && CK.isV2(f)) {
        // An old card pinned before the new cards existed: show its replacement at the new card size.
        wd.formulaId = f.id; wd.w = Math.max(wd.w || 0, 400); wd.h = Math.max(wd.h || 0, 560);
        wd.baseW = 400; wd.contentScale = 1; wd.scaleMode = true;
        el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';
      }
      el.innerHTML = `
        <div class="bw-head">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📐 ${f.title}</span>
          <div style="display:flex;gap:3px;align-items:center;flex-shrink:0;">
            <button class="bw-scale-toggle" title="Toggle scaling text & diagram with the box"></button>
            <button class="bw-scale-reset" title="Reset text & diagram to 100%">1:1</button>
            <button class="bw-close">✕</button>
          </div>
        </div>
        <div class="bw-body" style="overflow-y:auto;overflow-x:hidden;">
          ${CK && CK.isV2(f) ? `<div class="bw-scale-inner" style="padding:8px;transform-origin:0 0;">${CK.render(f, 'board')}</div>` : `
          <div class="bw-scale-inner" style="padding:8px;display:grid;grid-template-columns:80px minmax(0,1fr);gap:8px;align-items:center;transform-origin:0 0;">
            <div class="f-card-vis" style="width:80px;height:68px;">${f.svg}</div>
            <div style="min-width:0;"><div class="f-card-math">${f.math}</div><div class="f-card-note">${f.note}</div>${f.trap ? `<div class="f-card-trap">Trap: ${f.trap}</div>` : ''}</div>
          </div>`}
        </div>
        <div class="bw-resize"></div>`;

      const inner = el.querySelector('.bw-scale-inner');
      const toggleBtn = el.querySelector('.bw-scale-toggle');

      const applyWidgetScale = () => {
        if (wd.scaleMode === undefined) wd.scaleMode = true;
        if (!wd.baseW) wd.baseW = wd.w || 350;
        if (!wd.contentScale) wd.contentScale = 1;
        if (wd.scaleMode) {
          wd.contentScale = Math.max(0.6, Math.min(3, wd.w / wd.baseW));
        }
        const s = wd.contentScale;
        inner.style.transform = `scale(${s})`;
        inner.style.width = `${100 / s}%`;
        toggleBtn.textContent = wd.scaleMode ? 'Aa: Scale' : 'Aa: Lock';
        toggleBtn.style.background = wd.scaleMode ? '#111' : 'transparent';
        toggleBtn.style.color = wd.scaleMode ? '#fff' : '#111';
      };

      toggleBtn.onclick = (e) => {
        e.stopPropagation();
        wd.scaleMode = !wd.scaleMode;
        if (wd.scaleMode) wd.baseW = wd.w / (wd.contentScale || 1);
        applyWidgetScale();
        saveWorkspace(); broadcastBoard();
      };
      el.querySelector('.bw-scale-reset').onclick = (e) => {
        e.stopPropagation();
        wd.contentScale = 1;
        wd.baseW = wd.w;
        applyWidgetScale();
        saveWorkspace(); broadcastBoard();
      };
      el.querySelector('.bw-close').onclick = () => { el.remove(); boardWidgets = boardWidgets.filter(x => x.id !== wd.id); saveWorkspace(); broadcastBoard(); };

      worldLayer.appendChild(el);
      if (CK && CK.isV2(f)) CK.hydrate(el.querySelector('.k-card'), f, Object.assign(cardApi(), { widgetState: wd.uc, onWidgetState: (st) => { wd.uc = st; saveWorkspace(); broadcastBoard(); } }));
      renderMath(el);
      applyWidgetScale();
      makeWidgetInteractive(el, wd, applyWidgetScale);
      el._sync = (nw) => {
        const ucKey = JSON.stringify(wd.uc || null);
        Object.assign(wd, nw);
        el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px'; el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';
        applyWidgetScale();
        if (JSON.stringify(wd.uc || null) !== ucKey) { const m = el.querySelector('.k-widget'); if (m && m._setState) m._setState(wd.uc); }
      };
    } else if (wd.kind === 'desmos') {
      el.id = 'desmosBoardWidget';
      el.innerHTML = `
        <div class="bw-head">
          <span>📈 Desmos (${settings.desmosAngles === 'deg' ? 'Deg' : 'Rad'})</span>
          <div><button id="bwSnapDesmos" title="Pin equations + graph snapshot to board">📸</button><button id="bwSaveDesmos" title="Save graph">💾</button><button class="bw-close">✕</button></div>
        </div>
        <div class="bw-body desmos-embed"><div id="desmosMount" style="width:100%;height:100%;"></div></div><div class="bw-resize"></div>`;
      el.querySelector('.bw-close').onclick = () => {
        if (desmosCalc) savedDesmosState = desmosCalc.getState();
        desmosCalc = null; el.remove(); boardWidgets = boardWidgets.filter(x => x.id !== wd.id); saveWorkspace(); broadcastBoard();
      };
      worldLayer.appendChild(el);
      const mount = el.querySelector('#desmosMount');
      const offline = '<div style="padding:18px;font-size:12px;color:#6b7280;">Offline — paste Desmos photo with Ctrl+V.</div>';
      if (typeof window.Desmos !== 'undefined') {
        // Desmos runs in its own iframe. Board zoom is a CSS scale, and inside a scaled box Desmos misjudges its size
        // and mouse positions (at a distance it switched to "narrow" mode with only its own keypad). An iframe always
        // sees its real size; the browser maps the zoom for it.
        const frame = document.createElement('iframe');
        frame.className = 'desmos-frame'; frame.title = 'Desmos';
        const src = (document.querySelector('script[src*="desmos.com/api"]') || {}).src || '';
        frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}#c{position:absolute;inset:0}</style><script src="${src}"><\/script></head><body><div id="c"></div></body></html>`;
        mount.appendChild(frame);
        frame.addEventListener('load', () => {
          const w = frame.contentWindow;
          if (!el.isConnected || !w) return;
          if (!w.Desmos) { mount.innerHTML = offline; return; }
          desmosCalc = w.Desmos.GraphingCalculator(w.document.getElementById('c'), {
            degreeMode: settings.desmosAngles === 'deg',
            clearIntoDegreeMode: settings.desmosAngles === 'deg',
            projectorMode: zenOn && settings.zenProj
          });
          if (savedDesmosState) desmosCalc.setState(savedDesmosState, { allowUndo: false });
          rememberDesmosIds(desmosCalc.getState());
          // tell the room what this Desmos starts with (old versions never win over the room's newer ones)
          if (roomChannel && roomCode) { const lines = dSnapshot(); if (lines && lines.length) roomChannel.send({ type: 'broadcast', event: 'desmos_lines', payload: { sender: peerId, questionId: currentQ().id, lines } }); }
          desmosCalc.observeEvent('change', onLocalDesmosChange);
          try { desmosCalc.observe('selectedExpressionId', onDesmosSelectionChange); } catch {}
          w.addEventListener('keydown', (ev) => {
            if (ev.key === 'Escape') setActiveWin(null);
            if ((ev.ctrlKey || ev.metaKey) && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(ev.code)) {
              ev.preventDefault(); window.dispatchEvent(new KeyboardEvent('keydown', { code: ev.code, key: ev.key, ctrlKey: true }));
            }
          });
          // pinch / Ctrl+scroll inside Desmos zooms the board too, not the page
          w.addEventListener('wheel', (ev) => {
            if (!(ev.ctrlKey || ev.metaKey)) return;
            ev.preventDefault();
            const r = frame.getBoundingClientRect(), k = r.width / (frame.offsetWidth || r.width);
            ctrlWheelZoom(ev, r.left + ev.clientX * k, r.top + ev.clientY * k);
          }, { passive: false });
          w.document.addEventListener('gesturestart', (ev) => ev.preventDefault(), { passive: false });
          w.document.addEventListener('gesturechange', (ev) => ev.preventDefault(), { passive: false });
          w.addEventListener('pointerdown', () => { if (activeWin !== el) setActiveWin(el); }); // using it = it's the open window
          flushDesmosReady();
        });
      } else mount.innerHTML = offline;
      el.querySelector('#bwSaveDesmos').onclick = () => { if (!desmosCalc) return; savedDesmosState = desmosCalc.getState(); saveWorkspace(); toast('Desmos saved'); };
      el.querySelector('#bwSnapDesmos').onclick = snapshotDesmosComposite;
      makeWidgetInteractive(el, wd, () => { if (desmosCalc) desmosCalc.resize(); });
    }
  }

  /* ==================== DRAWER ==================== */
  const sideDrawer = document.getElementById('sideDrawer');
  const views = { questions: document.getElementById('viewQuestions'), formulas: document.getElementById('viewFormulas'), desmos: document.getElementById('viewDesmos'), photos: document.getElementById('viewPhotos') };
  const subBtns = { questions: document.getElementById('subTabQuestions'), formulas: document.getElementById('subTabFormulas'), desmos: document.getElementById('subTabDesmos'), photos: document.getElementById('subTabPhotos') };
  let activeDrawerTab = null;

  function openDrawerTab(tab) {
    if (sideDrawer.classList.contains('show') && activeDrawerTab === tab) { closeDrawer(); return; }
    activeDrawerTab = tab; sideDrawer.classList.add('show');
    Object.keys(views).forEach(k => { views[k].style.display = k === tab ? 'flex' : 'none'; subBtns[k].classList.toggle('active', k === tab); });
    document.getElementById('tabFormulasBtn').classList.toggle('active', tab === 'formulas');
    document.getElementById('tabDesmosBtn').classList.toggle('active', tab === 'desmos');
    document.getElementById('tabPhotosBtn').classList.toggle('active', tab === 'photos');
  }
  function closeDrawer() {
    sideDrawer.classList.remove('show'); activeDrawerTab = null;
    ['tabFormulasBtn', 'tabDesmosBtn', 'tabPhotosBtn'].forEach(id => document.getElementById(id).classList.remove('active'));
  }
  document.getElementById('openQuestionsBtn').onclick = () => openDrawerTab('questions');
  document.getElementById('tabFormulasBtn').onclick = () => openDrawerTab('formulas');
  document.getElementById('tabDesmosBtn').onclick = () => { if (!document.getElementById('desmosBoardWidget')) spawnDesmosOnBoard(); else openDrawerTab('desmos'); };
  document.getElementById('tabPhotosBtn').onclick = () => openDrawerTab('photos');
  Object.keys(subBtns).forEach(k => { subBtns[k].onclick = () => openDrawerTab(k); });
  document.getElementById('closeDrawerBtn').onclick = closeDrawer;

  let filterTopic = 'ALL', filterDiff = 'all', filterStatus = 'any';
  let filterPapers = new Set(), filterType = null, searchText = ''; // NUET picker: paper chips, CT/PS, the search box
  /* ==================== NUET: the current exam (SAT and NUET never share a list) ==================== */
  // Everything that lists or steps through questions goes through inCollection / examQs, so it only
  // sees the current exam. Ids, progress, stars and boards are untouched. src/world/exam.js.
  let currentExam = readExam(localStorage);
  const examQs = () => examQuestions(QUESTIONS, currentExam);
  const firstOfExam = () => Math.max(0, examIndexes(QUESTIONS, currentExam)[0] ?? 0);
  function setExam(exam) {
    if (exam === currentExam) return;
    currentExam = exam; writeExam(localStorage, exam);
    filterTopic = 'ALL'; filterDiff = 'all'; filterStatus = 'any'; // a topic of the other exam means nothing here
    filterPapers = new Set(); filterType = null; searchText = '';
    document.querySelectorAll('#diffChips .chip-btn').forEach(b => b.classList.toggle('active', b.dataset.diff === 'all'));
    initTopicDropdown(); renderQuestionBrowser(); updateNavText();
  }
  /* END NUET */
  // The "collection" = whatever the question picker filters currently show.
  function statusOk(q) {
    const st = progress[q.id] || {};
    if (filterStatus === 'starred') return !!st.starred;
    if (filterStatus === 'wrong') return !!st.wrong;
    if (filterStatus === 'new') return !st.solved && !st.wrong && !st.wrongCount;
    return true;
  }
  /* NUET picker filters (papers, CT/PS, search): pure rules in world/ingest/picker.js. SAT never reads them. */
  function nuetFilter() {
    const cur = QUESTIONS[currentIndex];
    return { papers: filterPapers, type: filterType, search: parseSearch(searchText), openPaper: filterPapers.size === 1 ? [...filterPapers][0] : (cur ? paperKeyOf(cur) : null) };
  }
  function inCollection(q) {
    if (!inExam(q, currentExam)) return false; // NUET: only the current exam
    if (currentExam === 'nuet' && !nuetMatch(q, nuetFilter())) return false;
    if (filterTopic !== 'ALL' && q.topic !== filterTopic) return false;
    if (filterDiff !== 'all' && q.difficulty !== filterDiff) return false;
    return statusOk(q);
  }
  function collectionIdx() { return QUESTIONS.map((q, i) => i).filter(i => inCollection(QUESTIONS[i])); }
  function updateNavText() {
    const col = collectionIdx();
    const pos = col.indexOf(currentIndex);
    document.getElementById('qNavText').textContent = examLabel(currentExam) + ' · ' + (pos === -1 ? `Not in this list · ${col.length} questions` : `Question ${pos + 1} of ${col.length}`);
    if (document.getElementById('qPickerBackdrop').classList.contains('show')) renderPicker();
  }
  function stepCollection(dir) {
    if (setRun.active()) return; // a set has its own slots
    const col = collectionIdx();
    if (!col.length) { toast('This collection is empty'); return; }
    let next;
    if (dir > 0) next = col.find(i => i > currentIndex); else next = [...col].reverse().find(i => i < currentIndex);
    if (next === undefined) next = dir > 0 ? col[0] : col[col.length - 1];
    switchQuestion(next);
  }
  /* ==================== NUET BANK — questions added from photos (stored on this device) ==================== */
  // The bank itself is world/nuet.js now; what is left here is the modal.
  async function photoToJpeg(file) { // shrink to a sane size so thousands of photos fit
    const bmp = await createImageBitmap(file), k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.82);
  }
  const nuetUI = { queue: [], i: 0, added: [] };
  function nuetRender() {
    const m = document.getElementById('nuetModal'), q = nuetUI.queue, cur = q[nuetUI.i];
    m.querySelector('#nuetPick').style.display = cur ? 'none' : '';
    m.querySelector('#nuetStep').style.display = cur ? '' : 'none';
    m.querySelector('#nuetDelBtn').style.display = currentQ().photo && !currentQ().world ? '' : 'none';
    if (cur) { m.querySelector('#nuetImg').src = cur.url; m.querySelector('#nuetCount').textContent = `Photo ${nuetUI.i + 1} of ${q.length} · which letter is correct?`; }
  }
  async function nuetAnswer(letter) {
    const cur = nuetUI.queue[nuetUI.i]; if (!cur) return;
    const all = await nuetAll(), n = all.reduce((m, r) => Math.max(m, r.n || 0), 0) + 1;
    const rec = { id: 'nuet_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), n, section: document.getElementById('nuetSection').value, answer: letter, img: await photoToJpeg(cur.file), added: Date.now() };
    try { await nuetPut(rec); } catch (e) { toast('Could not save: storage is full'); return; }
    QUESTIONS.push(nuetToQ(rec)); nuetUI.added.push(rec.id);
    URL.revokeObjectURL(cur.url); nuetUI.i++;
    if (nuetUI.i >= nuetUI.queue.length) nuetFinish(); else nuetRender();
  }
  function nuetFinish() {
    const n = nuetUI.added.length, first = nuetUI.added[0];
    nuetUI.queue = []; nuetUI.i = 0; nuetUI.added = [];
    document.getElementById('nuetModal').classList.remove('show');
    try { QUESTIONS.forEach(q => { if (!TOPICS.includes(q.topic)) TOPICS.push(q.topic); }); } catch (e) {}
    initTopicDropdown(); renderQuestionBrowser();
    if (n) { toast(`Added ${n} NUET question${n > 1 ? 's' : ''}`); const idx = QUESTIONS.findIndex(q => q.id === first); if (idx > -1) switchQuestion(idx); }
  }
  /* A PDF with a text layer: drop = read = commit. One summary line and the flags, nothing to accept. */
  async function nuetIngestPdfs(pdfs) {
    const box = document.getElementById('nuetPdf'), line = document.getElementById('nuetPdfLine'), list = document.getElementById('nuetPdfFlags');
    box.style.display = ''; list.innerHTML = ''; line.style.whiteSpace = 'pre-line';
    const kv = { get: idbGet, set: idbSet, keys: idbKeys };
    // an answer key that fits several papers equally: asked once, with the papers as buttons
    const ask = (question, choices) => new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'margin:8px 0;display:flex;flex-wrap:wrap;gap:6px;align-items:center';
      const t = document.createElement('div'); t.textContent = question; t.style.cssText = 'width:100%;font-size:.92em'; wrap.appendChild(t);
      const done = (id) => { wrap.remove(); resolve(id); };
      choices.forEach(c => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip-btn'; b.textContent = c.label; b.onclick = () => done(c.id); wrap.appendChild(b); });
      const no = document.createElement('button'); no.type = 'button'; no.className = 'chip-btn'; no.textContent = 'Not now'; no.onclick = () => done(null); wrap.appendChild(no);
      box.appendChild(wrap);
    });
    try {
      const results = await ingestPdfs(pdfs, kv, { onStatus: (t) => { line.textContent = t; }, ask, keepFile: (sha, buf) => pdfFiles.put(sha, buf) });
      line.textContent = results.map(r => r.error || r.line).join('\n');
      results.forEach(r => (r.flags || []).forEach(fl => { const li = document.createElement('li'); li.textContent = (results.length > 1 ? r.name + ' \u00b7 ' : '') + (fl.n ? 'Q' + fl.n + ': ' : '') + fl.text; list.appendChild(li); }));
      if (results.some(r => !r.error && !r.already)) {
        const had = new Set(QUESTIONS.map(q => q.id));
        await loadWorldQuestions(QUESTIONS, kv, { refresh: true });   // a re-read paper or a key that arrived changes questions already loaded
        QUESTIONS.filter(q => !had.has(q.id)).forEach(q => nuetUI.added.push(q.id));
      }
    } catch (e) { console.warn('pdf ingest', e); line.textContent = 'The PDF could not be read (' + (e && e.message || e) + ')'; }
  }
  function nuetAddFiles(files) {
    const pdfs = [...files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (pdfs.length) nuetIngestPdfs(pdfs);
    const imgs = [...files].filter(f => f.type.startsWith('image/'));
    imgs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    imgs.forEach(f => nuetUI.queue.push({ file: f, url: URL.createObjectURL(f) }));
    nuetRender();
  }
  document.getElementById('openNuetBtn').onclick = () => { document.getElementById('moreMenu').classList.remove('show'); document.getElementById('nuetModal').classList.add('show'); nuetRender(); };
  document.getElementById('nuetClose').onclick = () => nuetFinish();
  document.getElementById('nuetFiles').onchange = (e) => { nuetAddFiles(e.target.files); e.target.value = ''; };
  document.querySelectorAll('#nuetModal [data-ans]').forEach(b => b.onclick = () => nuetAnswer(b.dataset.ans));
  document.getElementById('nuetSkip').onclick = () => { const c = nuetUI.queue[nuetUI.i]; if (c) URL.revokeObjectURL(c.url); nuetUI.i++; if (nuetUI.i >= nuetUI.queue.length) nuetFinish(); else nuetRender(); };
  document.getElementById('nuetDelBtn').onclick = async () => {
    const q = currentQ(); if (!q.photo || q.world || !confirm('Delete this NUET question from this device? This cannot be undone.')) return;
    await nuetDel(q.id); const idx = QUESTIONS.findIndex(x => x.id === q.id); if (idx > -1) QUESTIONS.splice(idx, 1);
    document.getElementById('nuetModal').classList.remove('show'); initTopicDropdown(); renderQuestionBrowser();
    const left = examIndexes(QUESTIONS, 'nuet'); // stay in NUET: the next one, else the one before, else back to SAT
    const nx = left.find(i => i >= idx) ?? left[left.length - 1];
    if (nx === undefined) { setExam('sat'); switchQuestion(firstOfExam()); } else switchQuestion(nx);
    toast('Deleted');
  };
  document.addEventListener('paste', (e) => { const m = document.getElementById('nuetModal'); if (!m.classList.contains('show')) return; const fs = [...(e.clipboardData || {}).files || []]; if (fs.length) { e.preventDefault(); e.stopPropagation(); nuetAddFiles(fs); } }, true);
  document.addEventListener('keydown', (e) => {
    const m = document.getElementById('nuetModal'); if (!m.classList.contains('show') || !nuetUI.queue[nuetUI.i] || e.target.tagName === 'SELECT') return;
    const map = { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'E' }, L = map[e.key.toLowerCase()];
    if (L) { e.preventDefault(); e.stopPropagation(); nuetAnswer(L); } else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); document.getElementById('nuetSkip').click(); }
  }, true);
  const nm = document.getElementById('nuetModal');
  nm.addEventListener('dragover', (e) => e.preventDefault());
  nm.addEventListener('drop', (e) => { e.preventDefault(); nuetAddFiles(e.dataTransfer.files); });

  function initTopicDropdown() {
    document.querySelectorAll('#diffChips .chip-btn').forEach(b => { if (['easy', 'medium', 'hard'].includes(b.dataset.diff)) b.style.display = currentExam === 'nuet' ? 'none' : ''; }); // no difficulty data for NUET
    const EQ = examQs();
    const topics = ['ALL', ...new Set(EQ.map(q => q.topic))];
    const sel = document.getElementById('topicSelect');
    sel.innerHTML = topics.map(t => `<option value="${t}">${t === 'ALL' ? 'All Loaded Topics (' + EQ.length + ')' : t + ' (' + EQ.filter(q => q.topic === t).length + ')'}</option>`).join('');
    sel.value = filterTopic;
    sel.onchange = (e) => { filterTopic = e.target.value; renderQuestionBrowser(); updateNavText(); };
  }
  document.getElementById('diffChips').querySelectorAll('.chip-btn').forEach(b => {
    b.onclick = () => {
      document.getElementById('diffChips').querySelectorAll('.chip-btn').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); if (b.dataset.diff === 'starred' || b.dataset.diff === 'wrong') { filterStatus = b.dataset.diff; filterDiff = 'all'; } else { filterDiff = b.dataset.diff; filterStatus = 'any'; } renderQuestionBrowser(); updateNavText();
    };
  });
  function renderQuestionBrowser() {
    const list = document.getElementById('questionList');
    const items = QUESTIONS.map((q, idx) => ({ q, idx })).filter(({ q }) => inCollection(q));
    const wrongN = examQs().filter(q => progress[q.id] && progress[q.id].wrong).length;
    const wrongChip = document.querySelector('#diffChips .chip-btn[data-diff="wrong"]');
    if (wrongChip) wrongChip.textContent = `✗ Wrong (${wrongN})`;
    list.innerHTML = items.map(({ q, idx }) => {
      const st = progress[q.id] || {};
      return `<div class="q-list-item ${idx === currentIndex ? 'active' : ''}" data-qidx="${idx}"><span><strong>${q.topic}</strong> · ${q.num}</span><span>${st.wrong ? `<span style="color:#dc2626;">✗${st.wrongCount > 1 ? st.wrongCount : ''}</span> ` : ''}${st.starred ? '★ ' : ''}${st.solved ? '✓' : ''}</span></div>`;
    }).join('') || '<div style="font-size:12px;color:#6b7280;">No matching questions.</div>';
    list.querySelectorAll('.q-list-item').forEach(el => { el.onclick = () => switchQuestion(parseInt(el.dataset.qidx, 10)); });
  }

  let formulaTopic = 'task';
  function filterCards(topic, query) {
    const q = (query || '').trim().toLowerCase();
    const matchedIds = currentQ().formulas || [];
    const items = FORMULAS.filter(f => {
      if (q) return CK && CK.isV2(f) ? CK.searchText(f).includes(q) : (f.title + f.note + f.math + f.topic).toLowerCase().includes(q);
      if (topic === 'task') return matchedIds.includes(f.id);
      if (topic === 'all') return true;
      return f.topic === topic;
    });
    if (!q && topic === 'task') items.sort((a, b) => matchedIds.indexOf(a.id) - matchedIds.indexOf(b.id));
    return items;
  }
  function renderFormulas() {
    const list = document.getElementById('formulaList');
    const items = filterCards(formulaTopic, document.getElementById('formulaSearch').value);

    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = '<div style="font-size:12px;color:#6b7280;">No match. Try "All".</div>';
      return;
    }

    items.forEach(f => {
      if (CK && CK.isV2(f)) {
        const wrap = document.createElement('div');
        wrap.innerHTML = CK.render(f, 'drawer');
        const el = wrap.firstElementChild;
        list.appendChild(el);
        el.querySelector('.k-pin').onclick = (e) => { e.stopPropagation(); spawnFormulaOnBoard(f.id); };
        CK.hydrate(el, f, cardApi());
        return;
      }
      const card = document.createElement('div');
      card.className = 'f-card';

      const vis = document.createElement('div');
      vis.className = 'f-card-vis';
      vis.innerHTML = f.svg || '';

      const body = document.createElement('div');

      const titleRow = document.createElement('div');
      titleRow.className = 'f-card-title';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = f.title;
      const pinBtn = document.createElement('button');
      pinBtn.className = 'pin-mini-btn';
      pinBtn.textContent = '+ Board';
      pinBtn.onclick = () => spawnFormulaOnBoard(f.id);
      titleRow.append(titleSpan, pinBtn);

      const mathEl = document.createElement('div');
      mathEl.className = 'f-card-math';
      mathEl.textContent = f.math;

      const noteEl = document.createElement('div');
      noteEl.className = 'f-card-note';
      noteEl.textContent = f.note;

      body.append(titleRow, mathEl, noteEl);

      if (f.trap) {
        const trapEl = document.createElement('div');
        trapEl.className = 'f-card-trap';
        trapEl.textContent = 'Trap: ' + f.trap;
        body.appendChild(trapEl);
      }

      card.append(vis, body);
      list.appendChild(card);
    });

    renderMath(list);
  }
  document.getElementById('topicChips').querySelectorAll('.chip-btn').forEach(b => {
    b.onclick = () => {
      document.getElementById('topicChips').querySelectorAll('.chip-btn').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); formulaTopic = b.dataset.topic; renderFormulas();
    };
  });
  document.getElementById('formulaSearch').oninput = renderFormulas;

  document.getElementById('spawnDesmosOnBoardBtn').onclick = () => spawnDesmosOnBoard();
  document.getElementById('desmosRegPresetBtn').onclick = () => {
    if (!desmosCalc) spawnDesmosOnBoard();
    setTimeout(() => {
      if (!desmosCalc) return;
      desmosCalc.setExpressions([
        { id: 'tbl', type: 'table', columns: [{ latex: 'x_1', values: [] }, { latex: 'y_1', values: [] }] },
        { id: 'reg', latex: 'y_1 \\sim m x_1 + b' }
      ]);
      toast('Empty regression table added');
    }, 80);
  };
  document.getElementById('saveDesmosBtn').onclick = () => { if (!desmosCalc) return; savedDesmosState = desmosCalc.getState(); saveWorkspace(); toast('Desmos saved'); };
  document.getElementById('snapDesmosBtn').onclick = snapshotDesmosComposite;

  function pinImageToBoard(src) {
    const im = new Image();
    im.onload = () => {
      pushUndo();
      const ratio = im.height / im.width || 0.55; const w = Math.min(460, im.width || 420);
      const pos = screenToWorld(window.innerWidth * 0.54, window.innerHeight * 0.28);
      const id = 'o_' + Date.now();
      objects.push({ id, own: clientId, type: 'image', src, x: pos.x, y: pos.y, w, h: w * ratio });
      selectedId = id; setTool('select'); renderBoard(); saveWorkspace(); broadcastBoard();
    };
    showAsset(im, src);
  }

  /* ==================== PHOTOS + SOLO MODE ==================== */
  function renderPhotos() {
    document.getElementById('photoCount').textContent = desmosPhotos.length;
    const list = document.getElementById('photoList');
    const revBtn = document.getElementById('revealSoloPhotosBtn');
    const hidden = soloMode && !soloRevealed && desmosPhotos.length > 0;
    revBtn.style.display = hidden ? 'inline-flex' : 'none';
    if (hidden) { list.innerHTML = '<div style="font-size:12px;color:#6b7280;">Hidden in Solo Mode.</div>'; return; }
    if (!desmosPhotos.length) { list.innerHTML = '<div style="font-size:12px;color:#6b7280;">No photos yet. Press Ctrl+V anywhere.</div>'; return; }
    list.innerHTML = '';
    desmosPhotos.forEach((p, idx) => {
      const row = document.createElement('div');
      row.style.cssText = 'border:1px solid #e5e7eb;border-radius:8px;padding:6px;display:flex;flex-direction:column;gap:6px;';
      row.innerHTML = `<img style="width:100%;max-height:130px;object-fit:contain;background:#fff;" />
        <div style="display:flex;gap:4px;"><button class="tbtn active" data-act="pin" style="flex:1;">+ Board</button><button class="tbtn" data-act="del" style="border:1px solid #e5e7eb;">✕</button></div>`;
      showAsset(row.querySelector('img'), p.src);
      row.querySelector('[data-act="pin"]').onclick = () => pinImageToBoard(p.src);
      row.querySelector('[data-act="del"]').onclick = () => { desmosPhotos = desmosPhotos.filter(x => x.id !== p.id); renderPhotos(); saveWorkspace(); };
      list.appendChild(row);
    });
  }

  document.getElementById('soloModeBtn').onclick = () => {
    soloMode = !soloMode; soloRevealed = false;
    document.getElementById('soloState').textContent = soloMode ? 'ON' : 'OFF';
    document.getElementById('soloModeBtn').classList.toggle('active', soloMode);
    renderPhotos();
  };
  document.getElementById('revealSoloPhotosBtn').onclick = () => { soloRevealed = true; renderPhotos(); };

  function handlePastedFile(file) {
    const r = new FileReader();
    r.onload = async (ev) => {
      let src = ev.target.result;
      if (sb) {
        try {
          const fname = `${currentQ().id}_${Date.now()}.png`;
          const { error } = await sb.storage.from('desmos-images').upload(fname, file, { upsert: true });
          if (!error) src = fname;   // the path; signed on demand when shown
        } catch {}
      }
      if (settings.pasteTarget === 'question') {
        customDiagramImg = src;
        document.getElementById('qDiagramWrap').style.display = 'flex';
        document.getElementById('diagramBox').innerHTML = `<img style="max-width:460px;max-height:260px;display:block;border:1px solid #e5e7eb;" />`;
        showAsset(document.getElementById('diagramBox').querySelector('img'), src);
        toast('Custom question image placed');
      } else {
        desmosPhotos.push({ id: 'p_' + Date.now(), src });
        soloRevealed = true; renderPhotos(); pinImageToBoard(src);
      }
      saveWorkspace();
    };
    r.readAsDataURL(file);
  }
  document.getElementById('uploadPhotoBtn').onclick = () => document.getElementById('uploadPhotoInput').click();
  document.getElementById('uploadPhotoInput').onchange = (e) => { Array.from(e.target.files).forEach(handlePastedFile); e.target.value = ''; };
  window.addEventListener('paste', (e) => {
    if (document.activeElement === textBox || document.activeElement.tagName === 'INPUT') return;
    const items = e.clipboardData && e.clipboardData.items; if (!items) return;
    for (const it of items) { if (it.type.startsWith('image/')) { e.preventDefault(); const f = it.getAsFile(); if (f) handlePastedFile(f); return; } }
    if (boardClip) {
      const txt = e.clipboardData.getData('text/plain');
      if (txt === clipToken || (clipNoSys && !txt)) { e.preventDefault(); pasteClip(); }
    }
  });

  /* ==================== EXPORT PNG ==================== */
  document.getElementById('exportPngBtn').onclick = async () => {
    const q = currentQ();
    // Default page is 1400x950 with world (0,0) at (700,460). Grow it if strokes/widgets sit outside.
    let minX = 0, minY = 0, maxX = 1400, maxY = 950;
    const grow = (x, y, w, h) => {
      if (![x, y, w, h].every(Number.isFinite)) return;
      minX = Math.min(minX, 700 + x - 30); minY = Math.min(minY, 460 + y - 30);
      maxX = Math.max(maxX, 700 + x + w + 30); maxY = Math.max(maxY, 460 + y + h + 30);
    };
    boardWidgets.forEach(wd => { if (wd.kind === 'desmos') grow(wd.x, wd.y, wd.w, wd.h); });
    objects.forEach(o => { try { const b = getBounds(o); grow(b.x, b.y, b.w, b.h); } catch {} });

    const dw = boardWidgets.find(w => w.kind === 'desmos');
    const headH = 26;
    const desmosImg = (dw && desmosCalc) ? await buildDesmosComposite(dw.w, Math.max(80, dw.h - headH), 2) : null;

    const c = document.createElement('canvas'); c.width = Math.ceil(maxX - minX); c.height = Math.ceil(maxY - minY);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.translate(-minX, -minY);
    g.strokeStyle = '#111'; g.lineWidth = 2; g.strokeRect(410, 140, 580, 340);
    g.fillStyle = '#111'; g.font = 'bold 13px Inter, sans-serif'; g.fillText(`${q.topic.toUpperCase()} · ${q.num}`, 430, 165);
    g.font = '15px Inter, sans-serif';
    const plain = q.prompt.replace(/\$/g, '').replace(/\\overline\{([^}]+)\}/g, '$1').replace(/\\widehat\{([^}]+)\}/g, 'arc $1').replace(/\\angle/g, '∠').replace(/\\circ/g, '°').replace(/<br>/g, ' ');
    wrapText(g, plain, 430, 200, 540, 22);
    g.save(); g.translate(700, 460);
    if (dw && desmosImg) {
      // Desmos sits under the ink, same as on screen
      g.fillStyle = '#fff'; g.fillRect(dw.x, dw.y, dw.w, dw.h);
      g.drawImage(desmosImg, dw.x, dw.y + headH, dw.w, dw.h - headH);
      g.fillStyle = '#f8f9fa'; g.fillRect(dw.x, dw.y, dw.w, headH);
      g.fillStyle = '#111'; g.font = '800 11px Inter, sans-serif'; g.fillText('📈 Desmos', dw.x + 8, dw.y + 17);
      g.strokeStyle = '#111'; g.lineWidth = 1.5; g.strokeRect(dw.x, dw.y, dw.w, dw.h);
    }
    renderBoard(g, true);
    g.restore();
    const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = `sat-${q.id}.png`; a.click();
    toast('Exported PNG');
  };
  function wrapText(g, text, x, y, maxW, lh) {
    const words = text.split(' '); let line = '';
    for (const w of words) { const test = line + w + ' '; if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y); line = w + ' '; y += lh; } else line = test; }
    g.fillText(line, x, y);
  }

  /* ==================== ZEN MODE ==================== */
  function toggleZen() {
    zenOn = !zenOn;
    document.body.classList.toggle('zen-active', zenOn);
    if (desmosCalc && settings.zenProj) desmosCalc.updateSettings({ projectorMode: zenOn });
  }
  document.getElementById('zenBtn').onclick = toggleZen;
  document.getElementById('exitZenBtn').onclick = toggleZen;

  /* ==================== SAVE / LOAD / PACK ==================== */
  // The store is desk/board.js. It keeps ink and knows nothing about Desmos,
  // photos, widgets or the figure, so this is where those are handed over.
  openBoard(() => ({
    kind: 'card',
    // null while the bank is still loading: nothing to save, nothing to read.
    id: (!QUESTIONS.length || currentQ().id === 'empty') ? null : currentQ().id,
    room: activeRoom,
  }));
  bindExtras({
    collect: () => ({
      diagramScale, desmosPhotos, boardWidgets, customDiagramImg,
      savedDesmosState: desmosCalc ? desmosCalc.getState() : savedDesmosState,
    }),
    apply: (d) => {
      desmosPhotos = d.desmosPhotos || []; savedDesmosState = d.savedDesmosState || null;
      diagramScale = d.diagramScale || 1; boardWidgets = d.boardWidgets || [];
      boardWidgets.forEach(wd => { if (wd.kind === 'desmos') spawnDesmosOnBoard(wd); else renderBoardWidget(wd); });
      if (d.customDiagramImg) {
        customDiagramImg = d.customDiagramImg;
        document.getElementById('qDiagramWrap').style.display = 'flex';
        document.getElementById('diagramBox').innerHTML = `<img style="max-width:460px;max-height:260px;display:block;" />`;
        showAsset(document.getElementById('diagramBox').querySelector('img'), customDiagramImg);
      }
    },
  });
  bindUndo({
    isDrawing: () => !!pState,
    afterChange: () => { clearSel(); renderBoard(); saveWorkspace(); broadcastBoard(); },
  });

  document.getElementById('exportBtn').onclick = () => {
    const pack = { v: 3, questionId: currentQ().id, objects, diagramScale, desmosPhotos, boardWidgets, savedDesmosState: desmosCalc ? desmosCalc.getState() : savedDesmosState };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(pack)], { type: 'application/json' })); a.download = `sat-pack-${currentQ().id}.json`; a.click(); toast('Pack exported');
  };
  document.getElementById('importBtn').onclick = () => document.getElementById('importInput').click();
  document.getElementById('importInput').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = async (ev) => {
      try {
        const d = JSON.parse(ev.target.result);
        document.querySelectorAll('.board-widget').forEach(w => w.remove());
        setObjects(d.objects || []); desmosPhotos = d.desmosPhotos || []; savedDesmosState = d.savedDesmosState || null; boardWidgets = d.boardWidgets || [];
        boardWidgets.forEach(wd => { if (wd.kind === 'desmos') spawnDesmosOnBoard(wd); else renderBoardWidget(wd); });
        renderPhotos(); renderBoard(); await saveWorkspace(); toast('Pack imported');
      } catch { toast('Bad pack file'); }
    };
    r.readAsText(f); e.target.value = '';
  };

  /* ==================== SETTINGS MODAL ==================== */
  const settingsBackdrop = document.getElementById('settingsBackdrop');
  let listeningKeybind = null;

  const KEY_LABELS = { cursor: 'Hand', select: 'Select', pen: 'Pen', highlighter: 'Highlighter', laser: 'Laser', eraser: 'Eraser', text: 'Text', zen: 'Zen mode', formulas: 'Formulas', desmos: 'Desmos', timer: 'Timer', react: 'Reactions', wheel: 'Tool wheel' };
  function populateSettingsUI() {
    document.getElementById('setSmartPass').checked = !!settings.smartPass;
    document.getElementById('setPanButton').value = String(settings.panButton);
    document.getElementById('setWheelMode').value = settings.wheelMode;
    document.getElementById('setZoomSpeed').value = settings.zoomSpeed;
    document.getElementById('zoomSpeedLabel').textContent = settings.zoomSpeed;
    document.getElementById('setStylusOnly').checked = !!settings.stylusOnly;
    document.getElementById('setDefaultTool').value = settings.defaultTool;
    document.getElementById('setDefaultGrid').value = settings.defaultGrid;
    document.getElementById('setSnapDelay').value = settings.snapDelay;
    document.getElementById('snapDelayLabel').textContent = settings.snapDelay;
    document.getElementById('setLaserFade').value = settings.laserFade;
    document.getElementById('laserFadeLabel').textContent = settings.laserFade;
    document.getElementById('setTextSize').value = settings.textSize;
    document.getElementById('textSizeLabel').textContent = settings.textSize;
    document.getElementById('setDesmosAngles').value = settings.desmosAngles;
    document.getElementById('setZenProj').checked = !!settings.zenProj;
    document.getElementById('setPasteTarget').value = settings.pasteTarget;
    document.getElementById('setSbUrl').value = settings.sbUrl || '';
    document.getElementById('setSbKey').value = settings.sbKey || '';

    const cm = document.getElementById('setColorsMount');
    cm.innerHTML = settings.colors.map((c, i) => `<input type="color" value="${c}" data-cidx="${i}" style="width:28px;height:24px;border:none;padding:0;cursor:pointer;" />`).join('');
    cm.querySelectorAll('input').forEach(inp => {
      inp.onchange = (e) => { settings.colors[Number(inp.dataset.cidx)] = e.target.value; inkColor = e.target.value; renderColorPalette(); saveSettings(); };
    });

    populateTiramisuSettings();
    const km = document.getElementById('keybindsMount');
    km.innerHTML = Object.entries(settings.keybinds).map(([act, code]) => `
      <div class="set-row"><span>${KEY_LABELS[act] || act}</span><button class="keybind-btn" data-act="${act}">${code.replace('Key', '').replace('Digit', '')}</button></div>
    `).join('');
    km.querySelectorAll('.keybind-btn').forEach(b => {
      b.onclick = () => { km.querySelectorAll('.keybind-btn').forEach(x => x.classList.remove('listening')); b.classList.add('listening'); b.textContent = 'Press a key'; listeningKeybind = b.dataset.act; };
    });
  }

  document.getElementById('openSettingsBtn').onclick = () => { populateSettingsUI(); renderAccount(); settingsBackdrop.classList.add('show'); };
  document.getElementById('closeSettingsBtn').onclick = () => { listeningKeybind = null; settingsBackdrop.classList.remove('show'); };
  settingsBackdrop.onclick = (e) => { if (e.target === settingsBackdrop) { listeningKeybind = null; settingsBackdrop.classList.remove('show'); } };

  ['setSmartPass', 'setStylusOnly', 'setZenProj'].forEach(id => {
    document.getElementById(id).onchange = () => {
      settings.smartPass = document.getElementById('setSmartPass').checked;
      settings.stylusOnly = document.getElementById('setStylusOnly').checked;
      setPanHint();
      settings.zenProj = document.getElementById('setZenProj').checked;
      saveSettings();
    };
  });
  document.getElementById('setPanButton').onchange = (e) => { settings.panButton = Number(e.target.value); setPanHint(); saveSettings(); };
  document.getElementById('setWheelMode').onchange = (e) => { settings.wheelMode = e.target.value; saveSettings(); };
  document.getElementById('setZoomSpeed').oninput = (e) => { settings.zoomSpeed = Number(e.target.value); document.getElementById('zoomSpeedLabel').textContent = e.target.value; saveSettings(); };
  document.getElementById('setDefaultTool').onchange = (e) => { settings.defaultTool = e.target.value; setTool(e.target.value); saveSettings(); };
  document.getElementById('setDefaultGrid').onchange = (e) => { settings.defaultGrid = e.target.value; applyGrid(e.target.value); saveSettings(); };
  document.getElementById('setSnapDelay').oninput = (e) => { settings.snapDelay = Number(e.target.value); document.getElementById('snapDelayLabel').textContent = e.target.value; saveSettings(); };
  document.getElementById('setLaserFade').oninput = (e) => { settings.laserFade = Number(e.target.value); document.getElementById('laserFadeLabel').textContent = e.target.value; saveSettings(); };
  document.getElementById('setTextSize').oninput = (e) => { settings.textSize = Number(e.target.value); document.getElementById('textSizeLabel').textContent = e.target.value; saveSettings(); };
  document.getElementById('setDesmosAngles').onchange = (e) => { settings.desmosAngles = e.target.value; if (desmosCalc) desmosCalc.updateSettings({ degreeMode: e.target.value === 'deg' }); saveSettings(); };
  document.getElementById('setPasteTarget').onchange = (e) => { settings.pasteTarget = e.target.value; saveSettings(); };
  document.getElementById('testSbBtn').onclick = () => { settings.sbUrl = document.getElementById('setSbUrl').value; settings.sbKey = document.getElementById('setSbKey').value; saveSettings(); initSupabase(false).then(() => { startSync(); renderAccount(); }); };
  document.getElementById('resetSettingsBtn').onclick = () => { const mc = resetSettings().myColor; inkColor = mc; saveSettings(); renderPickerQuick(); populateSettingsUI(); renderColorPalette(); applyGrid(settings.defaultGrid); toast('Settings reset'); };

  /* ==================== ROOM MODAL ==================== */
  const roomBackdrop = document.getElementById('roomBackdrop');
  document.getElementById('openRoomBtn').onclick = () => roomBackdrop.classList.add('show');
  document.getElementById('closeRoomBtn').onclick = () => roomBackdrop.classList.remove('show');
  roomBackdrop.onclick = (e) => { if (e.target === roomBackdrop) roomBackdrop.classList.remove('show'); };
  document.getElementById('joinRoomBtn').onclick = () => joinRoom(document.getElementById('roomCodeInput').value, false);
  document.getElementById('createRoomBtn').onclick = () => {
    const code = 'SAT' + Math.floor(100 + Math.random() * 899);
    document.getElementById('roomCodeInput').value = code;
    const sbU = (settings.sbUrl || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_URL) || '').trim();
    const sbK = (settings.sbKey || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_ANON_KEY) || '').trim();
    const cfgPart = (sbU && sbK && !(window.APP_CONFIG && window.APP_CONFIG.SUPABASE_URL))
      ? `&cfg=${btoa(JSON.stringify({ u: sbU, k: sbK }))}` : '';
    const url = `${location.origin}${location.pathname}?room=${code}${cfgPart}`;
    navigator.clipboard && navigator.clipboard.writeText(url).catch(() => {});
    joinRoom(code, true);
    toast(`Room ${code} created & invite link copied`);
  };
  document.getElementById('leaveRoomBtn').onclick = () => leaveRoom(true);
  document.getElementById('tutorLockToggle').onchange = (e) => { tutorLocked = e.target.checked; broadcastBoard(); };

  /* ==================== SHORTCUTS (e.code) ==================== */
  window.addEventListener('keydown', (e) => {
    if (deskState.open) return;   // the PDF Desk handles its own keys
    if (listeningKeybind) {
      e.preventDefault(); settings.keybinds[listeningKeybind] = e.code; listeningKeybind = null; saveSettings(); populateSettingsUI(); toast('Shortcut updated'); return;
    }
    if (document.activeElement === textBox) {
      if (e.code === 'Escape' || (e.code === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); commitText(); }
      return;
    }
    if (e.key === 'Escape' && activeWin) { setActiveWin(null); return; }
    let ae = document.activeElement;
    // focus left inside a dialog that's now closed shouldn't block shortcuts
    if (ae && ae.closest && ae.closest('.modal-backdrop') && !ae.closest('.modal-backdrop.show')) { ae.blur(); ae = document.body; }
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable ||
        (ae.closest && ae.closest('.board-widget, .dcg-container, .side-drawer, .modal')))) return; // typing in Desmos etc.

    if (picker.classList.contains('show')) {
      const d = /^Digit([1-9])$/.exec(e.code) || /^Numpad([1-9])$/.exec(e.code);
      if (d) { e.preventDefault(); const r = settings.quick[Number(d[1]) - 1]; if (r && pickerAt) sendReaction(pickerAt, r); closePicker(); return; }
      if (e.code === 'Escape' || e.code === settings.keybinds.react) { e.preventDefault(); closePicker(); return; }
    }
    if (e.code === settings.keybinds.react && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); openPicker(lastBoardPtr.x, lastBoardPtr.y); return;
    }
    if (e.code === settings.keybinds.wheel && settings.wheelKey !== false && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); if (!e.repeat) toolWheel.keyDown(lastBoardPtr); return;
    }
    if (e.code === 'Space' && !spaceHeld) { spaceHeld = true; boardCanvas.classList.remove('pass-through'); boardCanvas.style.cursor = 'grab'; return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
    if (e.code === 'Delete' || e.code === 'Backspace') { deleteSel(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') { e.preventDefault(); setTool('select'); clearSel(); multiSel = objects.filter(o => o.type !== 'pin').map(o => o.id); renderBoard(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') { e.preventDefault(); duplicateSel(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC' && !e.shiftKey) { if (selObjs().length && !(window.getSelection && String(window.getSelection()))) copySel(); return; }
    if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) { e.preventDefault(); if (!e.repeat) keysHelpDown(); return; }
    if (e.code === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !(ae && ae.tagName === 'BUTTON')) { e.preventDefault(); document.getElementById('checkStatusChip').click(); return; }
    if (e.key === 'Escape' && document.getElementById('keysHelp').classList.contains('show')) { document.getElementById('keysHelp').classList.remove('show'); return; }
    if (e.key === 'Escape' && (selectedId || multiSel.length)) { clearSel(); renderBoard(); return; }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const kb = settings.keybinds;
      const keyTool = { [kb.cursor]: 'cursor', [kb.select]: 'select', [kb.pen]: 'pen', [kb.highlighter]: 'highlighter', [kb.laser]: 'laser', [kb.eraser]: 'eraser', [kb.text]: 'text' }[e.code];
      if (keyTool) { if (keyTool !== tool) { setTool(keyTool); maybeTip(keyTool); } }
      else if (e.code === kb.zen) toggleZen();
      else if (e.code === kb.formulas) openDrawerTab('formulas');
      else if (e.code === kb.desmos) document.getElementById('tabDesmosBtn').click();
      else if (e.code === kb.timer) document.getElementById('timerBtn').click();
    }
  });
  window.addEventListener('keyup', (e) => { if (e.code === settings.keybinds.wheel) toolWheel.keyUp(); if (deskState.open) return; if (e.code === 'Space') { spaceHeld = false; setTool(tool, shapeType); } if (e.key === '?' || e.code === 'Slash') keysHelpUp(); });

  /* ==================== BOOT ==================== */
  window.addEventListener('DOMContentLoaded', async () => {
    paintKeyHints();
    const params = new URLSearchParams(location.search);
    const cfgParam = params.get('cfg');
    if (cfgParam) {
      try {
        const dec = JSON.parse(atob(cfgParam));
        if (dec.u && dec.k) {
          settings.sbUrl = dec.u; settings.sbKey = dec.k; saveSettings();
          const cleanUrl = location.pathname + (params.get('room') ? `?room=${params.get('room')}` : '') + location.hash;
          history.replaceState({}, '', cleanUrl);
        }
      } catch {}
    }

    const savedName = localStorage.getItem('sat_wb_name') || ('Friend-' + clientId.slice(-3));
    document.getElementById('roomNameInput').value = savedName;
    document.getElementById('roomNameInput').onchange = (e) => localStorage.setItem('sat_wb_name', e.target.value);

    const startRoom = (params.get('room') || localStorage.getItem('sat_wb_active_room') || 'LOCAL').toUpperCase();
    rememberRoom(startRoom);
    if (startRoom !== 'LOCAL') document.getElementById('roomCodeInput').value = startRoom;

    if (settings.keybinds) delete settings.keybinds.gather; // "Bring everyone" was removed
    delete settings.allowBring;
    if (!settings.myColor) {
      let h = 0; for (const ch of clientId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      settings.myColor = PEOPLE_COLORS[h % PEOPLE_COLORS.length]; saveSettings();
    }
    inkColor = settings.myColor;
    renderPickerQuick();
    renderPickerStickers();
    renderColorPalette();
    applyGrid(settings.defaultGrid);
    setPanHint();
    initTopicDropdown();
    resizeCanvas();
    await loadNuetQuestions(QUESTIONS);
    await loadWorldQuestions(QUESTIONS, { get: idbGet, keys: idbKeys }); // ingested PDFs (world:* keys in the synced store)
    if (currentExam === 'nuet' && !examQs().length) { currentExam = 'sat'; writeExam(localStorage, 'sat'); } // remembered NUET, but none on this device
    initTopicDropdown();
    if (!window.supabase && window.__libsReady) await Promise.race([window.__libsReady, new Promise(r => setTimeout(r, 4000))]);
    await initSupabase(true);
    // accounts: pull before the first board opens (bounded), so a new device does not save an empty board over the real one
    accountPulled = bootAccount();
    await Promise.race([accountPulled, new Promise(r => setTimeout(r, 6000))]);
    setTool(settings.defaultTool || 'pen');
    await switchQuestion(firstOfExam());
    setRun.resume(); // a set he left unfinished picks up where it was

    if (startRoom !== 'LOCAL') {
      await joinRoom(startRoom, localStorage.getItem('sat_wb_host_' + startRoom) === clientId);
    }
  });
    /* ==================== TIRAMISU: people, ink ownership, picker, timer, follow, settings ==================== */
  const PEOPLE_COLORS = ['#3D6BE0', '#F08A24', '#8E5BE8', '#E2559B', '#1C9AA0', '#7A4B32', '#5A8F2E'];
  const people = {}; // cid -> { cid, pid, name, color, t, x, y, presence }
  function myColor() { return settings.myColor || PEOPLE_COLORS[0]; }
  function applyMyColorVars() {
    document.documentElement.style.setProperty('--me', myColor());
    document.documentElement.style.setProperty('--ink', inkColor);
    const dot = $('penInkDot'); if (dot) dot.style.background = inkColor;
  }
  function takenColors() { const now = Date.now(); return Object.values(people).filter(p => p.cid !== clientId && (p.presence || now - p.t < 30000)).map(p => p.color); }
  function hello() { if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'hello', payload: { cid: clientId, pid: peerId, name: myName(), color: myColor() } }); }
  function seePerson(d) {
    if (!d || !d.cid || d.cid === clientId) return;
    const isNew = !people[d.cid];
    const p = people[d.cid] || (people[d.cid] = { cid: d.cid });
    if (isNew) setTimeout(hello, 50);
    if (d.name) p.name = d.name; if (d.color) p.color = d.color; if (d.pid) p.pid = d.pid;
    p.t = Date.now();
    // Two people got the same automatic colour: the one with the larger id moves to a free one.
    // A colour someone picked by hand in Settings is never changed.
    if (!settings.myColorPicked && p.color && p.color.toLowerCase() === myColor().toLowerCase() && clientId > p.cid) {
      const used = new Set(takenColors().map(c => (c || '').toLowerCase()));
      const free = PEOPLE_COLORS.find(c => !used.has(c.toLowerCase()));
      if (free) {
        const old = myColor(); settings.myColor = free; saveSettings();
        if (String(inkColor).toLowerCase() === old.toLowerCase()) inkColor = free;
        renderColorPaletteNew(); setTimeout(() => { hello(); retrack(); }, 0);
      }
    }
    renderPeople();
  }
  function renderPeople() {
    const m = $('peopleMount'); if (!m) return;
    const now = Date.now();
    const list = Object.values(people).filter(p => p.presence || now - p.t < 30000);
    const me = `<button class="av" data-cid="${clientId}" style="background:${myColor()}" title="${escHtml(myName())} (you)">${escHtml(initial(myName()))}</button>`;
    m.innerHTML = roomChannel ? list.map(p => `<button class="av" data-cid="${p.cid}" style="background:${p.color || '#999'}" title="${escHtml(p.name)}">${escHtml(initial(p.name))}</button>`).join('') + me : '';
    m.querySelectorAll('.av').forEach(b => b.onclick = (e) => { e.stopPropagation(); openPersonMenu(b.dataset.cid, b); });
    if (window.__tiramisuFeel) popNewAvatars();
  }
  setInterval(() => { hello(); renderPeople(); }, 10000);

  // ---- menus ----
  function placeMenu(menu, anchor, alignRight) {
    const r = anchor.getBoundingClientRect();
    menu.classList.add('show');
    const w = menu.offsetWidth;
    menu.style.top = (r.bottom + 10) + 'px';
    menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, alignRight ? r.right - w : r.left)) + 'px';
    menu.style.right = 'auto';
  }
  const moreMenu = $('moreMenu');
  $('moreBtn').onclick = (e) => { e.stopPropagation(); const open = !moreMenu.classList.contains('show'); closeMenus(); if (open) { moreMenu.classList.add('show'); $('moreBtn').classList.add('active'); } };
  moreMenu.addEventListener('click', (e) => { if (e.target.closest('.mi')) setTimeout(closeMenus, 0); });
  function closeMenus() {
    ['moreMenu', 'personMenu', 'timerPop'].forEach(id => $(id).classList.remove('show'));
    $('moreBtn').classList.remove('active');
  }
  window.addEventListener('pointerdown', (e) => {
    if (e.target.closest && e.target.closest('.menu, #moreBtn, #timerBtn, .av, #shapesBtn, #shapesMenu')) return;
    closeMenus();
  }, true);

  function openPersonMenu(cid, anchor) {
    const pm = $('personMenu');
    if (cid === clientId) {
      pm.innerHTML = `<div class="mi" style="cursor:default"><span class="av sm" style="background:${myColor()}">${escHtml(initial(myName()))}</span><b>${escHtml(myName())}</b><span class="mut">you</span></div><span class="menu-sep"></span>
        <button class="mi" data-act="color">Change my colour or name</button>`;
    } else {
      const p = people[cid] || {};
      const fol = following && following.cid === cid;
      pm.innerHTML = `<div class="mi" style="cursor:default"><span class="av sm" style="background:${p.color}">${escHtml(initial(p.name))}</span><b>${escHtml(p.name)}</b></div><span class="menu-sep"></span>
        <button class="mi" data-act="follow">${fol ? 'Stop following' : 'Follow ' + escHtml(p.name)}</button>
        <button class="mi" data-act="goto">Go to them once</button>`;
    }
    pm.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
      closeMenus();
      if (b.dataset.act === 'color') openSettings('inks');
      else if (b.dataset.act === 'follow') { if (following && following.cid === cid) stopFollow(); else startFollow(cid); }
      else if (b.dataset.act === 'goto') goToPerson(cid);
    });
    placeMenu(pm, anchor, true);
  }

  // ---- peer cursors (their colour, laser = red dot) ----
  // Cursors stay where people left them. After a minute without any activity they doze off (z z z),
  // and wake with a jolt when that person does something again.
  const SLEEP_MS = 60000;
  const curEls = new Map();
  const isAsleep = (p, now) => now - p.t > SLEEP_MS;
  function renderPeerCursorsNew() {
    const layer = $('cursorsLayer');
    const now = Date.now(), keep = new Set();
    Object.entries(peers).forEach(([key, p]) => {
      if (!Number.isFinite(p.wx)) return;
      const person = people[p.cid || key];
      const here = person && (person.presence || now - person.t < 30000);
      if (!here && now - p.t > 2500) return;            // left the room
      if (now - p.t > 20 * 60000) return;               // gone for ages
      keep.add(key);
      let el = curEls.get(key);
      if (!el || !el.isConnected) {
        el = document.createElement('div'); el.className = 'peer-cursor';
        el.innerHTML = '<span class="pc-icon"></span><span class="peer-tag"></span><span class="zzz" aria-hidden="true"><i>z</i><i>z</i><i>z</i></span>';
        layer.appendChild(el); curEls.set(key, el);
      }
      const c = p.color || '#2A1D16';
      el.style.left = (p.wx * cam.z + cam.x) + 'px'; el.style.top = (p.wy * cam.z + cam.y) + 'px';
      const iconKey = (p.tool === 'laser' ? 'laser' : (p.cs || 'arrow')) + c;
      if (el._iconKey !== iconKey) {
        el._iconKey = iconKey;
        el.querySelector('.pc-icon').innerHTML = p.tool === 'laser'
          ? '<svg width="22" height="22" viewBox="0 0 24 24" style="margin:-11px 0 0 -11px"><circle cx="12" cy="12" r="9" fill="#E5484D" opacity=".25"/><circle cx="12" cy="12" r="5" fill="#E5484D" stroke="#fff" stroke-width="2"/></svg>'
          : cursorSvg(p.cs || 'arrow', c, (p.cs === 'pusheen' || p.cs === 'korilakkuma') ? 38 : 24);
      }
      const tag = el.querySelector('.peer-tag');
      if (tag.textContent !== (p.name || '')) tag.textContent = p.name || '';
      tag.style.background = c;
      const asleep = isAsleep(p, now);
      if (el._asleep && !asleep && !calmMotion()) { el.classList.remove('wake'); void el.offsetWidth; el.classList.add('wake'); setTimeout(() => el.classList.remove('wake'), 600); }
      el.classList.toggle('asleep', asleep && !p.big); el._asleep = asleep;
      el.classList.toggle('big', !!p.big && now - p.t < 1200);
    });
    curEls.forEach((el, k) => { if (!keep.has(k)) { el.remove(); curEls.delete(k); } });
    document.querySelectorAll('#peopleMount .av[data-cid]').forEach(av => {
      const p = peers[av.dataset.cid]; av.classList.toggle('asleep', !!(p && isAsleep(p, now)));
    });
  }
  setInterval(() => { if (Object.keys(peers).length) renderPeerCursorsNew(); }, 1000);
  // I'm awake: any key, tap or scroll keeps my cursor fresh for the others, even without moving it
  // (typing in Desmos, reading the question, using the keyboard).
  let lastCurAt = 0, lastCurWire = null;
  const keepAwake = () => {
    if (!roomChannel || !lastCurWire || Date.now() - lastCurAt < 20000) return;
    lastCurAt = Date.now();
    roomChannel.send({ type: 'broadcast', event: 'cursor', payload: { ...lastCurWire, laserActive: false, t: Date.now() } });
  };
  ['keydown', 'pointerdown', 'wheel', 'input'].forEach(ev => window.addEventListener(ev, keepAwake, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });
  
function curPayload(extra) { lastCurAt = Date.now(); lastCurWire = { sender: peerId, cid: clientId, pid: peerId, name: myName(), color: myColor(), t: Date.now(), big: Date.now() < shakeUntil, cs: myCursorStyle(), ...extra }; return lastCurWire; }

  // ---- ink belongs to the person who drew it ----
  const isMine = (o) => !o.own || o.own === clientId;
  let eraseHintAt = 0;
  function eraseHint(pt) {
    if (Date.now() - eraseHintAt < 2500) return;
    const other = hitTest(pt, (o) => !isMine(o));
    if (!other) return;
    eraseHintAt = Date.now();
    const who = Object.values(people).find(p => p.cid === other.own);
    toast(`That's ${who ? who.name + "'s" : "someone else's"} ink. Your eraser only takes yours.`);
  }
  function renderColorPaletteNew() {
    const mount = $('colorPaletteMount');
    const list = [myColor(), ...settings.colors.filter(c => c.toLowerCase() !== myColor().toLowerCase())];
    if (!list.some(c => c.toLowerCase() === String(inkColor).toLowerCase())) inkColor = myColor();
    mount.innerHTML = list.map((c, i) => `<span class="cdot ${String(inkColor).toLowerCase() === c.toLowerCase() ? 'active' : ''}" data-color="${c}" title="${i ? 'Extra ink' : 'Your colour'}" style="background:${c};"></span>`).join('');
    mount.querySelectorAll('.cdot').forEach(dot => { dot.onclick = () => { inkColor = dot.dataset.color; renderColorPaletteNew(); }; });
    applyMyColorVars();
  }
  $('clearMineBtn').onclick = () => {
    const mine = objects.filter(o => o.own === clientId);
    if (!mine.length) { toast('You have no ink on this question'); return; }
    pushUndo(); keepObjects(o => o.own !== clientId); selectedId = null; renderBoard(); saveWorkspace(); broadcastBoard();
  };
  function confirmBox(title, text, okLabel, fn) {
    $('confirmTitle').textContent = title; $('confirmText').textContent = text; $('confirmOk').textContent = okLabel;
    const bd = $('confirmBackdrop'); bd.classList.add('show');
    const close = () => bd.classList.remove('show');
    $('confirmCancel').onclick = close; bd.onclick = (e) => { if (e.target === bd) close(); };
    $('confirmOk').onclick = () => { close(); fn(); };
    setTimeout(() => $('confirmCancel').focus(), 0);
  }
  $('clearAllBtn').onclick = () => {
    if (!objects.length) { toast('The board is already empty'); return; }
    confirmBox('Clear the whole board?', "Everyone's ink, text and shapes on this question. You can undo it.", 'Clear all', () => {
      pushUndo(); setObjects([]); selectedId = null; renderBoard(); saveWorkspace(); broadcastBoard();
    });
  };

  // ---- pen tray: shows for drawing tools ----
  function updateTray() {
    const drawing = ['pen', 'highlighter', 'shape', 'text'].includes(tool);
    document.getElementById('inkStyleBar').classList.toggle('show', drawing);
  }
  document.querySelectorAll('#mainToolbar .tbtn[data-tool]').forEach(b => {
    b.addEventListener('click', () => { updateTray(); });
  });

  // ---- question picker ----
  const pickerBd = $('qPickerBackdrop');
  const TOPICS = [...new Set(QUESTIONS.map(q => q.topic))];
  const numOf = (q) => (String(q.num).match(/\d+/) || [''])[0];
  function segButtons(mount, opts, cur, onPick) {
    mount.innerHTML = opts.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('');
    mount.querySelectorAll('button').forEach(b => b.onclick = () => onPick(b.dataset.v));
  }
  /* NUET: paper chips (multi-select), CT/PS, status; the grid in one block per paper, numbered by the paper's own Q numbers. */
  function renderPickerNuet() {
    const EQ = examQs(), f = nuetFilter();
    const withoutPaper = (q) => nuetMatch(q, { ...f, papers: new Set() }) && statusOk(q);
    const chips = paperChips(EQ, withoutPaper), tot = chips.reduce((a, c) => a + c.n, 0);
    const tm = $('qpTopics');
    tm.innerHTML = [`<button data-v="ALL" class="${filterPapers.size ? '' : 'on'}">All <small>${tot}</small></button>`,
      ...chips.map(c => `<button data-v="${escHtml(c.key)}" class="${filterPapers.has(c.key) ? 'on' : ''}"${c.reread ? ' title="Drop this file again to re-read it"' : ''}>${escHtml(c.label)} <small>${c.n}</small></button>`)].join('');
    tm.querySelectorAll('button').forEach(b => b.onclick = () => {
      if (b.dataset.v === 'ALL') filterPapers = new Set();
      else { const n = new Set(filterPapers); if (n.has(b.dataset.v)) n.delete(b.dataset.v); else n.add(b.dataset.v); filterPapers = n; }
      afterFilter();
    });
    segButtons($('qpDiff'), [['', 'CT + PS'], ['CT', 'CT'], ['PS', 'PS']], filterType || '', (v) => { filterType = v || null; afterFilter(); });
    const wrongN = EQ.filter(q => progress[q.id] && progress[q.id].wrong).length;
    segButtons($('qpStatus'), [['any', 'Any'], ['new', 'Not tried'], ['wrong', `Wrong (${wrongN})`], ['starred', 'Starred']], filterStatus, (v) => { filterStatus = v; afterFilter(); });
    $('qpJump').placeholder = 'Q number, 2017 14, or a word'; $('qpJump').inputMode = 'text';
    const col = collectionIdx();
    $('qpList').innerHTML = groupByPaper(col, QUESTIONS).map(g => `<div class="qp-sec"><h4>${escHtml(g.label)} <span class="mut">· ${g.items.length}</span></h4><div class="qp-grid">${g.items.map(i => {
      const q = QUESTIONS[i], st = progress[q.id] || {};
      const cls = i === currentIndex ? 'cur' : st.wrong ? 'bad' : st.solved ? 'ok' : '';
      return `<button class="qtile ${cls}" data-i="${i}" title="${escHtml(q.num + (q.skill ? ' · ' + q.skill + (q.ctype ? ' · ' + q.ctype : '') : ''))}">${qnOf(q)}${st.starred ? '<span class="st">★</span>' : ''}</button>`;
    }).join('')}</div></div>`).join('') || '<div class="mut" style="padding:20px 4px">Nothing matches these filters.</div>';
    $('qpList').querySelectorAll('.qtile').forEach(b => b.onclick = () => { closeQPicker(); switchQuestion(Number(b.dataset.i)); });
  }
  function renderPicker() {
    if (currentExam === 'nuet') { renderPickerNuet(); return; }
    $('qpJump').inputMode = 'numeric';
    const tm = $('qpTopics');
    const EQ = examQs();
    const topics = [...new Set(EQ.map(q => q.topic))];
    const base = (q) => (filterDiff === 'all' || q.difficulty === filterDiff) && statusOk(q);
    tm.innerHTML = [['ALL', 'All topics', EQ.filter(base).length], ...topics.map(t => [t, t, EQ.filter(q => q.topic === t && base(q)).length])]
      .map(([v, l, n]) => `<button data-v="${escHtml(v)}" class="${v === filterTopic ? 'on' : ''}">${escHtml(l)} <small>${n}</small></button>`).join('');
    tm.querySelectorAll('button').forEach(b => b.onclick = () => { filterTopic = b.dataset.v; afterFilter(); });
    segButtons($('qpDiff'), [['all', 'Any level'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], filterDiff, (v) => { filterDiff = v; afterFilter(); });
    const wrongN = EQ.filter(q => progress[q.id] && progress[q.id].wrong).length;
    segButtons($('qpStatus'), [['any', 'Any'], ['new', 'Not tried'], ['wrong', `Wrong (${wrongN})`], ['starred', 'Starred']], filterStatus, (v) => { filterStatus = v; afterFilter(); });
    const col = collectionIdx();
    $('qpJump').placeholder = `Jump to #  ·  1–${col.length}`;
    const groups = [];
    col.forEach(i => { const q = QUESTIONS[i], key = q.topic + ' · ' + (q.difficulty || ''); let g = groups[groups.length - 1]; if (!g || g.key !== key) groups.push(g = { key, q, items: [] }); g.items.push(i); });
    $('qpList').innerHTML = groups.map(g => `<div class="qp-sec"><h4>${escHtml(g.q.topic)} ${g.q.difficulty ? `<span class="mut">· ${escHtml(g.q.difficulty[0].toUpperCase() + g.q.difficulty.slice(1))}</span>` : ''}</h4><div class="qp-grid">${g.items.map(i => {
      const q = QUESTIONS[i], st = progress[q.id] || {};
      const cls = i === currentIndex ? 'cur' : st.wrong ? 'bad' : st.solved ? 'ok' : '';
      return `<button class="qtile ${cls}" data-i="${i}" title="${escHtml(q.topic + ' · ' + q.num)}">${numOf(q)}${st.starred ? '<span class="st">★</span>' : ''}</button>`;
    }).join('')}</div></div>`).join('') || '<div class="mut" style="padding:20px 4px">Nothing matches these filters.</div>';
    $('qpList').querySelectorAll('.qtile').forEach(b => b.onclick = () => { closeQPicker(); switchQuestion(Number(b.dataset.i)); });
  }
  function afterFilter() { renderPicker(); renderQuestionBrowser(); updateNavText(); }
  function openQPicker() { if (setRun.active()) return; closeMenus(); renderPicker(); pickerBd.classList.add('show'); const cur = $('qpList').querySelector('.qtile.cur'); if (cur) cur.scrollIntoView({ block: 'center' }); if (!('ontouchstart' in window)) $('qpJump').focus(); }
  function closeQPicker() { pickerBd.classList.remove('show'); $('qpJump').value = ''; if (searchText) { searchText = ''; renderQuestionBrowser(); updateNavText(); } }
  $('qpJump').addEventListener('input', () => { if (currentExam !== 'nuet') return; searchText = $('qpJump').value; afterFilter(); }); // NUET: the box is a live filter
  $('openQuestionsBtn').onclick = () => pickerBd.classList.contains('show') ? closeQPicker() : openQPicker();
  $('qpClose').onclick = closeQPicker;
  pickerBd.onclick = (e) => { if (e.target === pickerBd) closeQPicker(); };
  $('qpJump').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeQPicker(); return; }
    if (e.key !== 'Enter') return;
    if (currentExam === 'nuet') { // the first match of what is typed
      const first = collectionIdx()[0];
      if (!searchText.trim()) return;
      if (first === undefined) { toast('Nothing matches'); return; }
      closeQPicker(); switchQuestion(first); return;
    }
    const col = collectionIdx(), n = parseInt($('qpJump').value, 10);
    if (!(n >= 1 && n <= col.length)) { toast(`Pick a number from 1 to ${col.length}`); return; }
    closeQPicker(); switchQuestion(col[n - 1]);
  });
  $('qpRandom').onclick = () => { const col = collectionIdx().filter(i => i !== currentIndex); if (!col.length) return; closeQPicker(); switchQuestion(col[Math.floor(Math.random() * col.length)]); };
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pickerBd.classList.contains('show')) closeQPicker(); });

  // ---- shared timer ----
  let timer = { state: 'idle', left: 0, endAt: 0, dur: 0 }; // state: idle | run | pause | up
  let tpMinutes = 10, timerTick = null;
  const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function timerLeft() { return timer.state === 'run' ? timer.endAt - Date.now() : timer.left; }
  function paintTimer() {
    const bar = $('timerBar'), txt = $('timerText'), tg = $('timerToggle');
    bar.classList.toggle('up', timer.state === 'up'); bar.classList.toggle('paused', timer.state === 'pause');
    if (timer.state === 'idle') txt.textContent = 'Timer';
    else if (timer.state === 'up') txt.textContent = "Time's up";
    else txt.textContent = fmt(timerLeft());
    tg.style.display = (timer.state === 'run' || timer.state === 'pause') ? '' : 'none';
    tg.innerHTML = timer.state === 'pause' ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z"/></svg>' : '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5.5" width="4" height="13" rx="1.2"/><rect x="13.5" y="5.5" width="4" height="13" rx="1.2"/></svg>';
    tg.title = timer.state === 'pause' ? 'Resume for everyone' : 'Pause for everyone';
    $('tpStart').textContent = timer.state === 'idle' ? 'Start for everyone' : 'Restart with this time';
    $('tpReset').style.display = timer.state === 'idle' ? 'none' : '';
    $('tpMin').textContent = `${tpMinutes} min`;
  }
  function beep() {
    if (settings.timerSound === false) return;
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.28, 0.56].forEach(t0 => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.0001, ac.currentTime + t0); g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t0 + 0.22);
        o.start(ac.currentTime + t0); o.stop(ac.currentTime + t0 + 0.25); });
    } catch {}
  }
  function runTimerLoop() {
    clearInterval(timerTick);
    if (timer.state === 'run') timerTick = setInterval(() => {
      if (timer.state === 'run' && timer.endAt - Date.now() <= 0) { timer = { ...timer, state: 'up', left: 0 }; clearInterval(timerTick); beep(); }
      paintTimer();
    }, 250);
    paintTimer();
  }
  function setTimer(next, send = true) {
    timer = next; runTimerLoop();
    if (send && roomChannel) roomChannel.send({ type: 'broadcast', event: 'timer', payload: { sender: peerId, name: myName(), ...timerWire() } });
  }
  const timerWire = () => ({ state: timer.state, left: Math.max(0, timerLeft()), dur: timer.dur });
  function recvTimer(p) {
    const left = Number(p.left) || 0;
    timer = { state: p.state, left, dur: p.dur, endAt: Date.now() + left };
    runTimerLoop();
  }
  $('timerBtn').onclick = (e) => {
    e.stopPropagation();
    const pop = $('timerPop'); const open = !pop.classList.contains('show'); closeMenus();
    if (timer.state === 'up') { setTimer({ state: 'idle', left: 0, dur: 0, endAt: 0 }); return; }
    if (open) { paintTimer(); placeMenu(pop, $('timerBar'), false); const r = $('timerBar').getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px'; if (r.top > window.innerHeight / 2) pop.style.top = (r.top - pop.offsetHeight - 10) + 'px'; }
  };
  $('timerToggle').onclick = (e) => {
    e.stopPropagation();
    if (timer.state === 'run') setTimer({ ...timer, state: 'pause', left: timerLeft() });
    else if (timer.state === 'pause') setTimer({ ...timer, state: 'run', endAt: Date.now() + timer.left });
  };
  $('timerPop').querySelectorAll('[data-min]').forEach(b => b.onclick = () => { tpMinutes = Number(b.dataset.min); paintTimer(); });
  $('tpLess').onclick = () => { tpMinutes = Math.max(1, tpMinutes - 1); paintTimer(); };
  $('tpMore').onclick = () => { tpMinutes = Math.min(180, tpMinutes + 1); paintTimer(); };
  $('tpStart').onclick = () => { const ms = tpMinutes * 60000; setTimer({ state: 'run', left: ms, dur: ms, endAt: Date.now() + ms }); closeMenus(); };
  $('tpReset').onclick = () => { setTimer({ state: 'idle', left: 0, dur: 0, endAt: 0 }); closeMenus(); };

  // ---- follow / go to / bring everyone ----
  let following = null;          // { cid, name, color }
  const followers = new Set();   // cids following me
  let lastCamSend = 0, camSendTimer = null, applyingRemoteCam = false;
  function viewWire() { return { cx: (window.innerWidth / 2 - cam.x) / cam.z, cy: (window.innerHeight / 2 - cam.y) / cam.z, z: cam.z, W: window.innerWidth, H: window.innerHeight }; }
  function applyView(v) {
    const fit = Math.min(window.innerWidth / (v.W || window.innerWidth), window.innerHeight / (v.H || window.innerHeight));
    const z = Math.max(0.2, Math.min(4, v.z * Math.min(1, fit)));
    applyingRemoteCam = true;
    setCamera({ x: window.innerWidth / 2 - v.cx * z, y: window.innerHeight / 2 - v.cy * z, z });
    applyingRemoteCam = false;
  }
  function sendCam() {
    if (!roomChannel || !followers.size) return;
    const now = Date.now();
    clearTimeout(camSendTimer);
    if (now - lastCamSend < 120) { camSendTimer = setTimeout(sendCam, 130); return; }
    lastCamSend = now;
    roomChannel.send({ type: 'broadcast', event: 'cam', payload: { cid: clientId, ...viewWire() } });
  }
  function onCameraMoved() {
    repositionFx();
    if (following && !applyingRemoteCam) stopFollow();
    sendCam();
  }
  function startFollow(cid) {
    const p = people[cid]; if (!p || !roomChannel) return;
    following = { cid, name: p.name, color: p.color };
    roomChannel.send({ type: 'broadcast', event: 'follow', payload: { from: clientId, to: cid, on: true } });
    const fr = $('followFrame'); fr.style.borderColor = p.color; fr.classList.add('show');
    $('followPill').innerHTML = `<span class="av sm" style="background:${p.color}">${escHtml(initial(p.name))}</span>Following ${escHtml(p.name)}<button class="tbtn tb bordered" id="stopFollowBtn">Stop</button>`;
    $('stopFollowBtn').onclick = stopFollow;
  }
  function stopFollow() {
    if (!following) return;
    if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'follow', payload: { from: clientId, to: following.cid, on: false } });
    following = null; $('followFrame').classList.remove('show');
  }
  function goToPerson(cid) {
    const p = Object.values(peers).find(x => x.sender === cid) || peers[cid];
    if (!p || !Number.isFinite(p.wx)) { toast('Wait until they move their cursor'); return; }
    applyView({ cx: p.wx, cy: p.wy, z: cam.z });
  }
  // ---- room events for all of the above ----
  function wireTiramisuRoom(ch) {
    ch.on('broadcast', { event: 'hello' }, ({ payload }) => seePerson(payload))
      .on('broadcast', { event: 'timer' }, ({ payload }) => { if (payload.sender !== peerId) recvTimer(payload); })
      .on('broadcast', { event: 'timer_req' }, ({ payload }) => { if (payload.sender !== peerId && timer.state !== 'idle') ch.send({ type: 'broadcast', event: 'timer', payload: { sender: peerId, ...timerWire() } }); })
      .on('broadcast', { event: 'follow' }, ({ payload }) => { if (payload.to !== clientId) return; if (payload.on) { followers.add(payload.from); lastCamSend = 0; sendCam(); const p = people[payload.from]; if (p) toast(`${p.name} is following your view`); } else followers.delete(payload.from); })
      .on('broadcast', { event: 'cam' }, ({ payload }) => { if (following && payload.cid === following.cid) applyView(payload); })
      .on('broadcast', { event: 'bye' }, ({ payload }) => { delete people[payload.cid]; if (payload.pid) delete peers[payload.pid]; delete peers[payload.cid]; if (following && following.cid === payload.cid) stopFollow(); renderPeople(); renderPeerCursors(); });
  }
  function onPresenceSync(st) {
    const seen = new Set(), seenPids = new Set();
    Object.entries(st).forEach(([k, arr]) => {
      seenPids.add(k);
      arr.forEach(u => { if (!u.cid) return; seen.add(u.cid); seePerson(u); if (people[u.cid]) people[u.cid].presence = true; });
    });
    Object.values(people).forEach(p => { if (p.cid !== 'ai_tutor' && p.presence && !seen.has(p.cid)) { delete people[p.cid]; if (following && following.cid === p.cid) stopFollow(); } });
    Object.keys(peers).forEach(k => { if (k !== 'ai_tutor' && peers[k].pid && !seenPids.has(peers[k].pid) && Date.now() - peers[k].t > 2500) delete peers[k]; });
    renderPeople(); renderPeerCursors();
  }
  function onRoomJoined() { hello(); renderPeople(); roomChannel.send({ type: 'broadcast', event: 'timer_req', payload: { sender: peerId } }); }
  function onRoomLeft() { Object.keys(people).forEach(k => delete people[k]); followers.clear(); if (following) { following = null; $('followFrame').classList.remove('show'); } renderPeople(); }
  window.addEventListener('pagehide', () => { if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'bye', payload: { cid: clientId } }); });

  // ---- settings: tabs, colours, name, reactions ----
  const TAB_TITLES = { inks: 'Inks', pen: 'Pen & touch', board: 'Board', keys: 'Shortcuts', room: 'Room', react: 'Reactions' };
  function showSettingsTab(t) {
    document.querySelectorAll('.snav').forEach(b => b.classList.toggle('on', b.dataset.stab === t));
    document.querySelectorAll('.spane').forEach(p => p.classList.toggle('on', p.dataset.spane === t));
    $('settingsTabTitle').textContent = TAB_TITLES[t] || 'Settings';
  }
  document.querySelectorAll('.snav').forEach(b => b.onclick = () => showSettingsTab(b.dataset.stab));
  function openSettings(tab) { closeMenus(); populateSettingsUI(); showSettingsTab(tab || 'inks'); settingsBackdrop.classList.add('show'); }
  $('openSettingsBtn').onclick = () => openSettings('inks');
  function renderMyColorSwatches() {
    const taken = Object.values(people).filter(p => p.cid !== clientId && (p.presence || Date.now() - p.t < 30000));
    $('setMyColorMount').innerHTML = PEOPLE_COLORS.map(c => {
      const who = taken.find(p => (p.color || '').toLowerCase() === c.toLowerCase());
      const on = myColor().toLowerCase() === c.toLowerCase();
      return `<button class="sw ${on ? 'on' : ''} ${who ? 'taken' : ''}" data-c="${c}" style="background:${c}" title="${who ? escHtml(who.name) + ' has this one' : on ? 'Your colour' : 'Use this colour'}" aria-label="${c}">${who ? `<span class="av" style="background:${c}">${escHtml(initial(who.name))}</span>` : ''}</button>`;
    }).join('');
    $('setMyColorMount').querySelectorAll('.sw').forEach(b => b.onclick = () => {
      if (b.classList.contains('taken')) { toast(b.title); return; }
      const old = myColor(); settings.myColor = b.dataset.c; settings.myColorPicked = true; saveSettings();
      if (String(inkColor).toLowerCase() === old.toLowerCase()) inkColor = settings.myColor;
      renderMyColorSwatches(); renderColorPaletteNew(); renderPeople(); hello(); retrack(); renderCursorPicker(); setTool(tool, shapeType);
    });
  }
  function renderExtraInks() {
    const m = $('setColorsMount');
    m.innerHTML = settings.colors.map((c, i) => `<label class="sw" style="background:${c}" title="Tap to change"><input type="color" value="${c}" data-i="${i}" /></label>`).join('')
      + (settings.colors.length < 6 ? '<button class="sw sw-add" id="addInkBtn" title="Add an ink">+</button>' : '')
      + (settings.colors.length > 1 ? '<button class="tbtn tb" id="removeInkBtn">Remove last</button>' : '');
    m.querySelectorAll('input[type=color]').forEach(inp => {
      inp.oninput = (e) => { inp.parentElement.style.background = e.target.value; };
      inp.onchange = (e) => { const i = Number(inp.dataset.i), was = settings.colors[i]; settings.colors[i] = e.target.value; if (String(inkColor).toLowerCase() === String(was).toLowerCase()) inkColor = e.target.value; saveSettings(); renderColorPaletteNew(); renderExtraInks(); };
    });
    const add = $('addInkBtn'); if (add) add.onclick = () => { settings.colors.push('#2A1D16'); saveSettings(); renderExtraInks(); renderColorPaletteNew(); };
    const rm = $('removeInkBtn'); if (rm) rm.onclick = () => { settings.colors.pop(); saveSettings(); renderExtraInks(); renderColorPaletteNew(); };
  }
  const EMOJI_BANK = '🤯 🔥 👏 😂 🤔 😭 💀 ❤️ 👍 👎 🙌 💯 ✅ ❌ ⭐ 🎉 😮 😅 🥲 😎 🤓 🧐 😴 🙃 😬 🤝 👀 💡 ⚡ 🚀 🧠 📐 📏 ✏️ 🍰 ☕ 🐢 🐇 🎯 🏆 🫠 🥳 😤 😳 🤡 👻 🙏 💪 ✨ 🌀 ➕ ➖ ✖️ ➗ ❓ ❗ 💤 🔁 ⏰ 🫡'.split(' ');
  let quickSlot = 0;
  // Your reactions: up to QUICK_MAX. Tap a slot to replace it, or the + slot to add; then tap an emoji (or type any emoji).
  const QUICK_MAX = 40;
  function putQuick(emoji) {
    if (!emoji) return;
    if (quickSlot >= settings.quick.length) { if (settings.quick.length >= QUICK_MAX) { toast(`Up to ${QUICK_MAX} reactions`); return; } settings.quick.push(emoji); quickSlot = settings.quick.length; }
    else { settings.quick[quickSlot] = emoji; quickSlot = settings.quick.length; } // after replacing, the next tap adds a new one
    saveSettings(); renderQuickEditor(); renderPickerQuick();
  }
  function renderQuickEditor() {
    if (quickSlot > settings.quick.length) quickSlot = settings.quick.length;
    const m = $('setQuickMount');
    m.innerHTML = settings.quick.map((e, i) => `<button class="qslot ${i === quickSlot ? 'on' : ''}" data-i="${i}" title="Tap, then pick an emoji to replace it">${e}${i === quickSlot && settings.quick.length > 1 ? '<span class="x" data-del="' + i + '">✕</span>' : ''}</button>`).join('')
      + (settings.quick.length < QUICK_MAX ? `<button class="qslot add ${quickSlot >= settings.quick.length ? 'on' : ''}" data-i="${settings.quick.length}" title="Add a reaction">+</button>` : '');
    m.querySelectorAll('.qslot').forEach(b => b.onclick = (ev) => {
      const del = ev.target.closest('[data-del]');
      if (del) { settings.quick.splice(Number(del.dataset.del), 1); quickSlot = settings.quick.length; saveSettings(); renderQuickEditor(); renderPickerQuick(); return; }
      quickSlot = Number(b.dataset.i); renderQuickEditor();
    });
    $('setQuickCount').textContent = `${settings.quick.length} / ${QUICK_MAX}`;
    $('setEmojiGrid').innerHTML = EMOJI_BANK.map(e => `<button data-e="${e}">${e}</button>`).join('');
    $('setEmojiGrid').querySelectorAll('button').forEach(b => b.onclick = () => putQuick(b.dataset.e));
  }
  $('setEmojiAny').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const v = e.target.value.trim(); if (!v) return;
    const first = (window.Intl && Intl.Segmenter) ? [...new Intl.Segmenter().segment(v)][0].segment : [...v][0];
    putQuick(first); e.target.value = '';
  });
  function renderPickerQuick() {
    const pk = $('reactPicker');
    pk.querySelectorAll('button[data-r]').forEach(b => b.remove());
    const sep = pk.querySelector('.tsep');
    settings.quick.forEach(e => { const b = document.createElement('button'); b.dataset.r = e; b.textContent = e; pk.insertBefore(b, sep); });
  }
  function retrack() { if (roomChannel) try { roomChannel.track({ id: peerId, cid: clientId, name: myName(), color: myColor() }); } catch {} }
  function populateTiramisuSettings() {
    renderMyColorSwatches(); renderExtraInks(); renderQuickEditor(); renderStickerSettings();
    $('setNameInput').value = myName();
    $('setHoldReact').checked = settings.holdReact !== false;
    ['wheelKey', 'wheelRight', 'wheelChip'].forEach(k => { $('set_' + k).checked = settings[k] !== false; });
    $('wheelKeyName').textContent = keyName(settings.keybinds.wheel);
    $('setTimerSound').checked = settings.timerSound !== false;
    $('setTapUndo').checked = settings.tapUndo !== false;
    $('setScribbleErase').checked = settings.scribbleErase !== false;
    renderCursorPicker();
  }
  $('setHoldReact').onchange = (e) => { settings.holdReact = e.target.checked; saveSettings(); };
  ['wheelKey', 'wheelRight', 'wheelChip'].forEach(k => { $('set_' + k).onchange = (e) => { settings[k] = e.target.checked; saveSettings(); }; });
  $('setTimerSound').onchange = (e) => { settings.timerSound = e.target.checked; saveSettings(); };
  $('setTapUndo').onchange = (e) => { settings.tapUndo = e.target.checked; saveSettings(); };
  $('setScribbleErase').onchange = (e) => { settings.scribbleErase = e.target.checked; saveSettings(); };
  $('setNameInput').onchange = (e) => {
    const v = e.target.value.trim().slice(0, 24); if (!v) { e.target.value = myName(); return; }
    $('roomNameInput').value = v; localStorage.setItem('sat_wb_name', v); renderPeople(); hello(); retrack();
  };
  $('settingsRoomBtn').onclick = () => { settingsBackdrop.classList.remove('show'); $('openRoomBtn').click(); };
  $('roomNameInput').addEventListener('change', () => { renderPeople(); hello(); retrack(); });


  // ---- Shake to point: wiggle the mouse fast and your cursor swells up on everyone's screen ----
  let shakeUntil = 0;
  const shakeTrail = [];
  const meBig = document.createElement('div'); meBig.id = 'meBig'; document.body.appendChild(meBig);
  function paintMeBig(x, y) {
    meBig.innerHTML = cursorSvg(myCursorStyle(), myColor());
    meBig.style.left = x + 'px'; meBig.style.top = y + 'px';
  }
  boardStage.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const now = Date.now();
    shakeTrail.push({ x: e.clientX, t: now });
    while (shakeTrail.length && now - shakeTrail[0].t > 550) shakeTrail.shift();
    // count direction flips on the x axis, ignoring wobbles shorter than 18px
    let flips = 0, dir = 0, legStart = shakeTrail.length ? shakeTrail[0].x : 0, dist = 0;
    for (let i = 1; i < shakeTrail.length; i++) {
      const dx = shakeTrail[i].x - shakeTrail[i - 1].x; dist += Math.abs(dx);
      const d = Math.sign(dx); if (!d) continue;
      if (dir && d !== dir && Math.abs(shakeTrail[i - 1].x - legStart) > 18) { flips++; legStart = shakeTrail[i - 1].x; }
      if (!dir || d !== dir) dir = d;
    }
    const wasBig = now < shakeUntil;
    if (flips >= 4 && dist > 500) shakeUntil = now + 700;
    const big = now < shakeUntil;
    if (big) { paintMeBig(e.clientX, e.clientY); meBig.classList.add('on'); }
    if (big && !wasBig && roomChannel) { // tell the room right away, don't wait for the next cursor tick
      lastCursorSend = now; const w = screenToWorld(e.clientX, e.clientY);
      roomChannel.send({ type: 'broadcast', event: 'cursor', payload: curPayload({ wx: w.x, wy: w.y, tool, laserActive }) });
    }
  }, true);
  setInterval(() => {
    if (meBig.classList.contains('on') && Date.now() >= shakeUntil) {
      meBig.classList.remove('on');
      if (roomChannel && lastCurWire) roomChannel.send({ type: 'broadcast', event: 'cursor', payload: { ...lastCurWire, big: false, laserActive: false, t: Date.now() } });
    }
  }, 120);
  // ---- Cursor styles: everyone sees yours. The tip is always at the top-left (2,2), so pointing stays exact. ----
  // ---- Cursor styles: seen on your own screen + by everyone else. Tip is always at (2, 2). ----
  const CURSOR_STYLES = [['arrow', 'Arrow'], ['plane', 'Paper plane'], ['pencil', 'Pencil'], ['spoon', 'Spoon'], ['cake', 'Tiramisu'], ['pusheen', 'Pusheen'], ['korilakkuma', 'Korilakkuma']];
  function cursorSvg(style, c, size = 24) {
    const K = '#4A2E1E', S = `stroke="${K}" stroke-width="2" stroke-linejoin="round"`;
    let body;
    if (style === 'plane') body = `<path d="M2 2L22 9.5 13 12.5 9.5 22z" fill="${c}" ${S}/><path d="M2 2L13 12.5" fill="none" stroke="${K}" stroke-width="1.6" stroke-linecap="round"/>`;
    else if (style === 'pencil') body = `<path d="M10 4.8L21.6 16.4 16.4 21.6 4.8 10z" fill="${c}" ${S}/><path d="M21.6 16.4l1.4 1.4a1.6 1.6 0 010 2.3l-2.9 2.9a1.6 1.6 0 01-2.3 0L16.4 21.6z" fill="#F4A6B7" ${S}/><path d="M2 2L10 4.8 4.8 10z" fill="#F5D9B0" ${S}/><path d="M2 2l3.1 1.1L3.1 5.1z" fill="${K}"/>`;
    else if (style === 'spoon') body = `<path d="M10.5 10.5L21 21" stroke="${K}" stroke-width="5.4" stroke-linecap="round"/><path d="M10.5 10.5L21 21" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><ellipse cx="6.6" cy="6.6" rx="6" ry="4.1" transform="rotate(45 6.6 6.6)" fill="${c}" ${S}/><ellipse cx="5.8" cy="5.8" rx="2.4" ry="1.3" transform="rotate(45 5.8 5.8)" fill="#fff" opacity=".55"/>`;
    else if (style === 'cake') body = `<path d="M2 2L21.5 10.5 10.5 21.5z" fill="#E9B977" ${S}/><path d="M15.6 7.9L7.9 15.6" stroke="#FFF4E0" stroke-width="3.2"/><path d="M19.2 9.5L9.5 19.2" stroke="#7A4B32" stroke-width="3"/><path d="M2 2L21.5 10.5 10.5 21.5z" fill="none" ${S}/><circle cx="17.6" cy="17.6" r="2.6" fill="${c}" ${S}/>`;
    else if (style === 'pusheen') body = `
      <path d="M1.5 1.5Q5.2 1.8 6.8 3.6Q5.8 6.2 3.2 6.6Q1.6 4.8 1.5 1.5Z" fill="#FFA8B8" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <rect x="2.6" y="18.2" width="19.6" height="4.2" rx="1.2" fill="#FFA8B8" stroke="${K}" stroke-width="1.4"/>
      <rect x="4.0" y="17.6" width="16.8" height="2.6" rx="0.6" fill="${K}"/>
      <path d="M4.2 17.5C3.6 14.0 3.8 11.4 4.5 10.4L5.2 7.6L7.0 9.2Q7.8 9.0 8.6 9.2L9.8 7.6L11.0 9.2C14.2 8.2 21.2 8.8 21.4 13.0L21.4 17.5Q21.2 19.6 18.0 19.6L6.8 19.6Q4.2 19.6 4.2 17.5Z" fill="#A59B92" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M7.6 9.2L7.6 10.4M8.7 9.2L8.7 10.4" stroke="#5E524B" stroke-width="1.1" stroke-linecap="round"/>
      <path d="M13.5 9.1L14.2 10.9M15.6 9.1L16.2 10.9M17.7 9.6L18.1 11.2" stroke="#5E524B" stroke-width="1.4" stroke-linecap="round"/>
      <path d="M5.6 12.6L6.9 12.6M9.4 12.6L10.7 12.6" stroke="${K}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M7.5 12.8Q7.8 13.4 8.15 12.7Q8.5 13.4 8.8 12.8" fill="none" stroke="${K}" stroke-width="1.0" stroke-linecap="round"/>
      <path d="M4.2 12.0L2.3 11.8M4.2 13.2L2.3 13.4M11.6 12.0L13.5 11.8M11.6 13.2L13.5 13.4" stroke="${K}" stroke-width="1.0" stroke-linecap="round"/>
      <path d="M19.8 17.6Q18.2 18.2 14.0 18.8Q13.2 19.3 13.8 19.8Q18.0 20.2 20.4 19.0" fill="#A59B92" stroke="${K}" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M15.4 18.7L15.6 19.9M17.2 18.4L17.5 19.7M19.0 18.0L19.4 19.3" stroke="#5E524B" stroke-width="1.1" stroke-linecap="round"/>`;
    else if (style === 'korilakkuma') body = `
      <path d="M3.8 3.8Q3.3 2.9 4.5 3.4L7.8 6.4L6.7 7.6Z" fill="#F8E9CE" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M4.8 5.2Q4.2 4.4 5.4 4.7L8.4 7.4L7.3 8.5Z" fill="#F8E9CE" stroke="${K}" stroke-width="1.4" stroke-linejoin="round"/>
      <circle cx="11.4" cy="4.0" r="2.2" fill="#F8E9CE" stroke="${K}" stroke-width="1.4"/><circle cx="11.4" cy="4.0" r="1.25" fill="#F49AC1"/>
      <circle cx="4.8" cy="9.4" r="2.2" fill="#F8E9CE" stroke="${K}" stroke-width="1.4"/><circle cx="4.8" cy="9.4" r="1.25" fill="#F49AC1"/>
      <circle cx="20.6" cy="12.6" r="1.25" fill="#F8E9CE" stroke="${K}" stroke-width="1.3"/>
      <path d="M12.2 7.8L19.8 13.0Q22.4 15.2 20.0 17.8L18.8 19.0Q17.6 20.0 16.4 19.0Q15.2 20.8 12.8 19.0L7.8 12.2Z" fill="#F8E9CE" stroke="${K}" stroke-width="1.5" stroke-linejoin="round"/>
      <ellipse cx="15.8" cy="15.8" rx="3.0" ry="2.5" transform="rotate(-40 15.8 15.8)" fill="#fff"/>
      <circle cx="13.4" cy="13.4" r="1.55" fill="#C83E3B" stroke="${K}" stroke-width="1.1"/>
      <circle cx="12.9" cy="13.0" r="0.28" fill="${K}"/><circle cx="13.9" cy="13.0" r="0.28" fill="${K}"/>
      <circle cx="12.9" cy="13.8" r="0.28" fill="${K}"/><circle cx="13.9" cy="13.8" r="0.28" fill="${K}"/>
      <ellipse cx="9.4" cy="9.2" rx="5.2" ry="4.5" transform="rotate(-35 9.4 9.2)" fill="#F8E9CE" stroke="${K}" stroke-width="1.5"/>
      <circle cx="7.2" cy="9.6" r="0.85" fill="${K}"/><circle cx="10.6" cy="7.6" r="0.85" fill="${K}"/>
      <ellipse cx="9.6" cy="9.8" rx="1.8" ry="1.3" transform="rotate(-35 9.6 9.8)" fill="#fff"/>
      <circle cx="9.4" cy="9.2" r="0.55" fill="${K}"/>
      <path d="M8.9 9.7c.2.45.7.35.85 0 .2.35.7.25.8-.2" fill="none" stroke="${K}" stroke-width="1.0" stroke-linecap="round"/>
      <path d="M18.6 20.4L21.4 22.8M20.6 19.2L22.8 21.2M14.2 20.8L16.0 22.2" stroke="${K}" stroke-width="1.1" stroke-linecap="round"/>
      <path d="M2.2 0.3L2.9 1.6 4.2 2.2 2.9 2.9 2.2 4.2 1.6 2.9 0.3 2.2 1.6 1.6z" fill="#DCE65E" stroke="${K}" stroke-width="0.9" stroke-linejoin="round"/>
      <path d="M0.3 0.7L0.9 1.2M4.1 0.4L3.7 1.1M0.5 4.0L1.2 3.6" stroke="${K}" stroke-width="0.85" stroke-linecap="round"/>`;
    else body = `<path d="M2 2l15 8.2-6.6 1.6L7 18.5z" fill="${c}" ${S}/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" style="overflow:visible">${body}</svg>`;
  }
  function myCursorStyle() { return CURSOR_STYLES.some(([k]) => k === settings.cursorStyle) ? settings.cursorStyle : 'arrow'; }
  function renderCursorPicker() {
    const m = document.getElementById('setCursorMount'); if (!m) return;
    m.innerHTML = CURSOR_STYLES.map(([k, label]) => `<button class="curpick ${k === myCursorStyle() ? 'on' : ''}" data-k="${k}" title="${label}"><span>${cursorSvg(k, myColor(), (k === 'pusheen' || k === 'korilakkuma') ? 40 : 34)}</span><small>${label}</small></button>`).join('');
    m.querySelectorAll('.curpick').forEach(b => b.onclick = () => {
      settings.cursorStyle = b.dataset.k; saveSettings(); renderCursorPicker(); setTool(tool, shapeType);
      if (roomChannel && lastCurWire) roomChannel.send({ type: 'broadcast', event: 'cursor', payload: { ...lastCurWire, cs: settings.cursorStyle, laserActive: false, big: false, t: Date.now() } });
    });
  }

  // ---- Scribble to erase: scratch back and forth over your own ink with the pen and it's gone ----
  function scribbleTargets(s) {
    const sb = scribbleBox(s.points, s.width, cam.z);   // desk/ink.js: is it a scratch-out, and over what
    if (!sb) {
      // a strike-through: two or three big strokes back and forth along a line; it only erases the lines it goes over
      const sw = sweepBox(s.points, s.width, cam.z);
      return sw ? objects.filter(o => o !== s && o.id !== s.id && o.type === 'stroke' && sweepHits(s.points, o.points || [], sw, cam.z)) : null;
    }
    const bx0 = sb.x0, by0 = sb.y0, bx1 = sb.x1, by1 = sb.y1;
    const inBox = (p) => p.x >= bx0 && p.x <= bx1 && p.y >= by0 && p.y <= by1;
    return objects.filter(o => {
      if (o === s || o.id === s.id || ['pin', 'grid', 'image'].includes(o.type)) return false;
      // most of it under the scratch, or a long line the scratch crossed or ran along (desk/ink.js scratchHits)
      if (o.type === 'stroke') { const pts = o.points || []; return pts.length && (pts.filter(inBox).length / pts.length >= 0.6 || scratchHits(s.points, pts, sb)); }
      let b; try { b = getBounds(o); } catch { return false; }
      return b && inBox({ x: b.x + b.w / 2, y: b.y + b.h / 2 }) && b.w <= (bx1 - bx0) * 1.3 && b.h <= (by1 - by0) * 1.3;
    });
  }
  // Called when a pen stroke ends. Returns true when the stroke was a scratch-out (and has been handled).
  function tryScribbleErase(s) {
    if (settings.scribbleErase === false || !s || s.type !== 'stroke') return false;
    const hits = scribbleTargets(s);
    if (!hits || !hits.length) return false;
    const mine = hits.filter(isMine), others = hits.filter(o => !isMine(o));
    if (!mine.length && !others.length) return false;
    inkSeen.delete(s.id); // the scribble itself just disappears; what it covered crumbles
    const gone = new Set(mine.map(o => o.id).concat(s.id));
    keepObjects(o => !gone.has(o.id));
    if (others.length && !mine.length) {
      const who = Object.values(people).find(p => p.cid === others[0].own);
      toast(`That's ${who ? who.name + "'s" : "someone else's"} ink. Scribbling only erases yours.`);
    }
    return true;
  }
  window.__cursorSvg = cursorSvg;
  window.__tiramisu = { people, timer: () => timer, following: () => following, followers, cid: () => clientId, objects: () => objects, peers: () => peers, shakeUntil: () => shakeUntil };

  /* ==================== TELEGRAM STICKERS (via Supabase function tg-stickers) ==================== */
  const STK_MAX = 60;
  function stickerFn() {
    const u = (settings.sbUrl || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_URL) || '').trim().replace(/\/+$/, '');
    return u ? u + '/functions/v1/tg-stickers' : '';
  }
  const stkUrl = (fileId) => `${stickerFn()}?file=${encodeURIComponent(fileId)}`;
  const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);
  let lottieP = null;
  function loadLottie() {
    if (window.lottie) return Promise.resolve(window.lottie);
    if (!lottieP) lottieP = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/lottie-web@5.12.2/build/player/lottie_light.min.js'; sc.onload = () => res(window.lottie); sc.onerror = rej; document.head.appendChild(sc); });
    return lottieP;
  }
  const lottieData = new Map();
  function getLottie(id) { if (!lottieData.has(id)) lottieData.set(id, fetch(stkUrl(id)).then(r => { if (!r.ok) throw new Error('sticker ' + r.status); return r.json(); })); return lottieData.get(id); }
  // A small still picture for grids and the picker.
  function stickerThumb(st) {
    const img = document.createElement('img');
    img.alt = st.emoji || 'sticker'; img.loading = 'lazy'; img.draggable = false;
    img.src = stkUrl(st.kind === 'static' ? st.id : (st.thumb || st.id));
    return img;
  }
  // The full moving sticker for a reaction.
  function stickerFull(st, box) {
    if (st.kind === 'video' && !(isSafari && st.thumb)) {
      const v = document.createElement('video');
      v.src = stkUrl(st.id); v.autoplay = true; v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', '');
      box.appendChild(v); v.play().catch(() => {});
    } else if (st.kind === 'tgs') {
      const holder = document.createElement('div'); box.appendChild(holder);
      Promise.all([loadLottie(), getLottie(st.id)]).then(([L, data]) => { if (holder.isConnected) L.loadAnimation({ container: holder, renderer: 'svg', loop: true, autoplay: true, animationData: data }); })
        .catch(() => { holder.remove(); if (st.thumb) box.appendChild(stickerThumb(st)); });
    } else box.appendChild(stickerThumb(st));
  }
  function floatSticker(wx, wy, st, name) {
    if (!st || !st.id || !stickerFn()) return;
    const d = document.createElement('div'); d.className = 'fx-sticker';
    stickerFull(st, d); fxLayer.appendChild(d); anchorFx(d, wx, wy, 0, 0); setTimeout(() => d.remove(), 2900);
    if (name) {
      const n = document.createElement('div'); n.className = 'fx-name'; n.textContent = name;
      fxLayer.appendChild(n); anchorFx(n, wx, wy, 0, 34); setTimeout(() => n.remove(), 2400);
    }
  }
  function sendSticker(pt, st) {
    const wire = { id: st.id, kind: st.kind, thumb: st.thumb || null, emoji: st.emoji || '' };
    floatSticker(pt.x, pt.y, wire, null);
    if (roomChannel) roomChannel.send({ type: 'broadcast', event: 'react', payload: { sender: peerId, questionId: currentQ().id, wx: pt.x, wy: pt.y, sticker: wire, name: myName() } });
  }
  function renderPickerStickers() {
    const m = document.getElementById('rpStickers'); if (!m) return;
    const list = stickerFn() ? (settings.stickers || []) : [];
    m.innerHTML = ''; m.classList.toggle('has', list.length > 0);
    list.forEach((st, i) => { const b = document.createElement('button'); b.dataset.stk = i; b.title = st.emoji || 'Sticker'; b.appendChild(stickerThumb(st)); m.appendChild(b); });
  }

  // ---- settings: load packs, pick favourites ----
  let stkPack = null;
  const stkStatus = (t) => { document.getElementById('stkStatus').textContent = t || ''; };
  const hasStk = (uid) => (settings.stickers || []).some(s => s.uid === uid);
  function renderStickerSettings() {
    document.getElementById('stkCount').textContent = `${(settings.stickers || []).length} / ${STK_MAX}`;
    const mine = document.getElementById('stkMine'); mine.innerHTML = '';
    (settings.stickers || []).forEach((st, i) => {
      const b = document.createElement('button'); b.title = 'Remove from picker'; b.appendChild(stickerThumb(st));
      const x = document.createElement('span'); x.className = 'x'; x.textContent = '✕'; b.appendChild(x);
      b.onclick = () => { settings.stickers.splice(i, 1); saveSettings(); renderStickerSettings(); renderPickerStickers(); };
      mine.appendChild(b);
    });
    if (!(settings.stickers || []).length) mine.innerHTML = '';
    const packs = document.getElementById('stkPacks');
    packs.innerHTML = (settings.stickerPacks || []).map(p => `<button data-p="${escHtml(p)}" class="${stkPack && stkPack.name === p ? 'on' : ''}">${escHtml(p)}</button>`).join('');
    packs.querySelectorAll('button').forEach(b => b.onclick = () => loadPack(b.dataset.p));
    document.getElementById('stkPackTitle').textContent = stkPack ? `${stkPack.title} · tap to add` : '';
    const grid = document.getElementById('stkPackGrid'); grid.innerHTML = '';
    if (stkPack) stkPack.stickers.forEach(st => {
      const b = document.createElement('button'); b.title = st.emoji || ''; b.classList.toggle('on', hasStk(st.uid)); b.appendChild(stickerThumb(st));
      b.onclick = () => {
        settings.stickers = settings.stickers || [];
        if (hasStk(st.uid)) settings.stickers = settings.stickers.filter(s => s.uid !== st.uid);
        else if (settings.stickers.length >= STK_MAX) { toast(`Picker holds ${STK_MAX} stickers. Remove one first.`); return; }
        else settings.stickers.push({ id: st.id, uid: st.uid, kind: st.kind, thumb: st.thumb, emoji: st.emoji });
        saveSettings(); renderStickerSettings(); renderPickerStickers();
      };
      grid.appendChild(b);
    });
  }
  async function loadPack(raw) {
    const fn = stickerFn();
    if (!fn) { stkStatus('Stickers need the room server. Set it up under Room first.'); return; }
    const name = String(raw || '').trim(); if (!name) { stkStatus('Paste a pack link first.'); return; }
    stkStatus('Loading…');
    try {
      const r = await fetch(`${fn}?set=${encodeURIComponent(name)}`);
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        stkStatus(data.error === 'no_token' ? 'The sticker bot is not set up yet (TELEGRAM_BOT_TOKEN is missing on the server).'
          : data.error === 'bad_name' ? "That doesn't look like a pack link. It should look like t.me/addstickers/SomeName."
          : data.error === 'not_found' ? 'Telegram has no pack with that name.' : `Couldn't load it (${r.status}).`);
        return;
      }
      stkPack = data; stkStatus(`${data.stickers.length} stickers`);
      settings.stickerPacks = [data.name, ...(settings.stickerPacks || []).filter(p => p !== data.name)].slice(0, 8);
      saveSettings(); document.getElementById('stkPackInput').value = ''; renderStickerSettings();
    } catch (e) { stkStatus("Couldn't reach the server. Check your connection."); }
  }
  document.getElementById('stkLoadBtn').onclick = () => loadPack(document.getElementById('stkPackInput').value);
  document.getElementById('stkPackInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadPack(e.target.value); });

  /* ==================== FEEL: bounce, pop, shake, crumble, sticker-in, avatar pop ==================== */
  const calmMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function playAnim(el, cls) {
    if (!el || calmMotion()) return;
    el.classList.remove('anim-pick', 'anim-right', 'anim-wrong', 'anim-in');
    void el.offsetWidth; // restart the animation if it's already running
    el.classList.add(cls);
    el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
  }
  // Answers: bounce on a new pick, pop when right, shake when wrong. Runs for everyone in the room.
  let lastAnswerLook = '';
  function animateAnswer() {
    const q = currentQ(), st = answerState && answerState.qid === q.id ? answerState : null;
    const look = st ? `${q.id}|${st.pick || ''}|${st.result || ''}` : `${q.id}||`;
    const prev = lastAnswerLook; lastAnswerLook = look;
    if (!st || look === prev) return;
    if (prev.split('|')[0] !== q.id && Date.now() - cardArrivedAt < 900) return; // the state that comes with a question you just opened
    const cls = st.result === 'correct' ? 'anim-right' : st.result === 'wrong' ? 'anim-wrong' : 'anim-pick';
    if (q.type === 'mcq') { if (st.pick) playAnim(document.querySelector(`#qChoices .choice-chip[data-choice="${st.pick}"]`), cls); }
    else if (st.result) playAnim(document.getElementById('gridInField'), cls);
  }
  // Ink that leaves the board crumbles: eraser, undo, clear, and the same on everyone's screen.
  let inkSeen = new Map(), inkSeenQ = null;
  function sampleObject(o, n) {
    const out = [];
    if (o.type === 'stroke' && Array.isArray(o.points) && o.points.length) {
      const P = o.points, seg = [0];
      for (let i = 1; i < P.length; i++) seg.push(seg[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y));
      const len = seg[seg.length - 1], k = Math.max(1, Math.min(n, Math.round(len * cam.z / 4)));
      const w = (o.width || 3) / 2;
      for (let j = 0; j < k; j++) { // evenly along the line, a little scattered across its width
        const d = len * (j + Math.random()) / k; let i = 1; while (i < seg.length - 1 && seg[i] < d) i++;
        const t = seg[i] > seg[i - 1] ? (d - seg[i - 1]) / (seg[i] - seg[i - 1]) : 0, a = P[i - 1], b = P[i] || a;
        out.push({ x: a.x + (b.x - a.x) * t + (Math.random() - .5) * w, y: a.y + (b.y - a.y) * t + (Math.random() - .5) * w });
      }
    } else {
      let b; try { b = getBounds(o); } catch { return out; }
      if (!b || ![b.x, b.y, b.w, b.h].every(Number.isFinite)) return out;
      for (let i = 0; i < n; i++) { const t = Math.random(); const side = i % 4;
        out.push(side === 0 ? { x: b.x + t * b.w, y: b.y } : side === 1 ? { x: b.x + b.w, y: b.y + t * b.h } : side === 2 ? { x: b.x + t * b.w, y: b.y + b.h } : { x: b.x, y: b.y + t * b.h }); }
    }
    return out;
  }
  function crumble(gone) {
    if (calmMotion() || !gone.length) return;
    const per = Math.max(4, Math.min(70, Math.floor(420 / gone.length)));
    const frag = document.createDocumentFragment();
    gone.forEach(o => sampleObject(o, per).forEach(p => {
      const d = document.createElement('i'); d.className = 'crumb';
      const sx = cam.x + p.x * cam.z, sy = cam.y + p.y * cam.z;
      if (sx < -20 || sy < -20 || sx > window.innerWidth + 20 || sy > window.innerHeight + 20) return;
      const size = Math.max(2.5, Math.min(9, (o.width || 3) * cam.z * (0.7 + Math.random() * 0.8)));
      d.style.cssText = `left:${sx}px;top:${sy}px;width:${size}px;height:${size}px;background:${o.color || '#2A1D16'};opacity:${o.alpha && o.alpha < 1 ? 0.5 : 1};` +
        `--dx:${(Math.random() * 36 - 18).toFixed(1)}px;--dy:${(24 + Math.random() * 46).toFixed(1)}px;--r:${Math.round(Math.random() * 240 - 120)}deg;animation-delay:${Math.round(Math.random() * 90)}ms`;
      frag.appendChild(d);
    }));
    fxLayer.appendChild(frag);
    setTimeout(() => fxLayer.querySelectorAll('.crumb').forEach(c => c.remove()), 1200); // safety net if animationend never fires
  }
  function watchInk() {
    const qid = currentQ().id;
    const now = new Map(objects.map(o => [o.id, o]));
    if (inkSeenQ === qid) {
      const gone = []; inkSeen.forEach((o, id) => { if (!now.has(id) && o.type !== 'pin') gone.push(o); });
      if (gone.length) crumble(gone);
    }
    inkSeen = now; inkSeenQ = qid;
  }
  fxLayer.addEventListener('animationend', (e) => { if (e.target.classList && e.target.classList.contains('crumb')) e.target.remove(); });
  // New question: the card lands like a sticker pressed onto the board.
  let lastCardQ = null, cardArrivedAt = 0;
  function animateCard() {
    const id = currentQ().id;
    if (lastCardQ !== id) cardArrivedAt = Date.now();
    if (lastCardQ !== null && lastCardQ !== id) playAnim(document.getElementById('questionCard'), 'anim-in');
    lastCardQ = id;
  }
  // Avatars pop in when someone joins.
  const avSeen = new Set();
  function popNewAvatars() {
    const m = document.getElementById('peopleMount'); if (!m) return;
    const here = new Set();
    m.querySelectorAll('.av').forEach(a => { here.add(a.dataset.cid); if (!avSeen.has(a.dataset.cid) && !calmMotion()) a.classList.add('pop-in'); });
    [...avSeen].forEach(c => { if (!here.has(c)) avSeen.delete(c); });
    here.forEach(c => avSeen.add(c));
  }
  window.__tiramisuFeel = true;

  /* ==================== PDF DESK (src/desk/pdf) ==================== */
  // A paper as its real pages, to write on. The files are kept in OPFS and in his account (desk/pdf/files.js);
  // the Desk itself is loaded the first time a paper is opened.
  const pdfFiles = createPdfFiles({
    store: opfsStore(), getSession: currentSession, storage: localStorage,
    persist: () => (navigator.storage && navigator.storage.persist ? navigator.storage.persist() : null),
  });
  let pdfDeskP = null;
  const pdfDesk = () => pdfDeskP || (pdfDeskP = import('./src/desk/pdf/desk.js').then((m) => m.createPdfDesk({
    kv: { get: idbGet, set: idbSet, keys: idbKeys }, files: pdfFiles,
    getInk: () => ({ tool, color: inkColor, width: inkWidth }),
    setTool: (t) => setTool(t),
    setColor: (c) => { inkColor = c; renderColorPaletteNew(); },
    setWidth: (w) => { const b = document.querySelector(`#inkStyleBar .tbtn[data-width="${w}"]`); if (b) b.click(); },
    colors: () => [myColor(), ...settings.colors.filter(c => c.toLowerCase() !== myColor().toLowerCase())],
    clientId: () => clientId, settings: () => settings, toast,
  })));
  function openPaper(sha, page) { return pdfDesk().then((d) => d.open({ sha, page })).catch((e) => { console.warn('pdf desk', e); toast('The paper could not be opened'); }); }
  document.getElementById('openPaperBtn').onclick = () => {
    document.getElementById('moreMenu').classList.remove('show');
    pdfDesk().then((d) => d.openList(document.getElementById('moreBtn'))).catch((e) => { console.warn('pdf desk', e); toast('The papers could not be listed'); });
  };

  /* ==================== NUET: S1 solving page ==================== */
  // The page itself is src/desk/solve-math.js. It is handed the board and the answer code; it never reaches for them.
  const solve = createSolveMath({
    mount: worldLayer, clockBefore: $('timerBar'), storage: localStorage, cam, screenToWorld,
    openPage: (q) => openPaper(String(q.source).replace(/^src:/, ''), q.place && q.place.page),
    objects: () => objects,
    removeInk: (keep, undoable) => { if (undoable) pushUndo(); keepObjects(keep); if (undoable) { closeUndo(); renderBoard(); saveWorkspace(); broadcastBoard(); } },
    setAnswer,
    recordAnswer: (q, ok, shown) => recordAnswer(q, ok, shown, true), // quiet: no banner, no confetti
    next: () => stepCollection(1),
    isStarred: () => !!(progress[currentQ().id] && progress[currentQ().id].starred),
    toggleStar: () => $('starQuestionBtn').click(),
    copyFigure: (at) => copyQuestionFigure(at),
    // The ink written on the card goes where the card goes: the same move the selection uses, one undo step, saved and sent once at the end.
    grabInk: (r) => {
      pushUndo(); holdUndo(true); // the step starts before the card moves, so it can take the card's place with it
      const items = objects.filter(o => { let b; try { b = getBounds(o); } catch { return false; } const cx = b.x + b.w / 2, cy = b.y + b.h / 2; return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h; })
        .map(o => [o, JSON.parse(JSON.stringify(o))]);
      let moved = false;
      return {
        move(dx, dy) {
          if (!items.length || (!dx && !dy && !moved)) return;
          moved = true; items.forEach(([o, s]) => moveObjFrom(o, s, dx, dy)); renderBoard();
        },
        end() { holdUndo(false); closeUndo(); if (moved) { renderBoard(); saveWorkspace(); broadcastBoard(); } },
      };
    },
    renderMath, toast,
  });
  bindUndoExtra({ get: () => solve.getPos(), set: (v) => solve.setPos(v) }); // undo/redo put the card back with its ink
  /* END NUET */

  /* ==================== SET OF 5, BLIND REVIEW, REVEAL ==================== */
  // The flow is src/desk/set-run.js. It drives the S1 card through a "run" and asks switchQuestion (showOpts) what the card should be.
  let savedInk = null;
  const setRun = createSetRun({
    storage: localStorage, bar: $('barTL'), startAfter: $('nextQBtn'),
    pool: () => collectionIdx().map(i => QUESTIONS[i]),
    indexOf: (id) => QUESTIONS.findIndex(q => q.id === id),
    question: (id) => QUESTIONS.find(q => q.id === id) || null,
    progress: () => progress,
    goTo: (idx) => switchQuestion(idx),
    currentIndex: () => currentIndex,
    flush: () => saveWorkspace(),
    exam: () => currentExam,
    solve,
    ink: {
      on: (c) => { if (savedInk === null) savedInk = inkColor; inkColor = c; applyMyColorVars(); },
      off: () => { if (savedInk !== null) { inkColor = savedInk; savedInk = null; applyMyColorVars(); } },
    },
    // His first-pass answer is his first try, and it is recorded once the answers open: quiet, and as a first try of its own.
    record: (q, ok, shown, info) => { missedThisVisit = false; recordAnswer(q, ok, shown, true, info); },
    saveProgress: (id, patch) => { progress[id] = { ...(progress[id] || {}), ...patch }; localStorage.setItem('sat_wb_progress', JSON.stringify(progress)); syncProfileToSupabase(); },
    // A small picture of a question's ink, drawn by the board's own renderer (the same hook the replay uses).
    inkThumb: async (id, w, h) => {
      const rec = await readBoardOf(id);
      const src = ((rec && rec.objects) || []).filter(o => !o.optMark && !['pin', 'image', 'grid', 'gpt'].includes(o.type));
      if (!src.length) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      src.forEach(o => { try { const b = getBounds(o); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); } catch {} });
      if (!isFinite(x0)) return null;
      const bw = Math.max(40, x1 - x0), bh = Math.max(40, y1 - y0), k = Math.min(w / bw, h / bh);
      const list = src.map(o => o.type === 'stroke' ? { ...o, width: Math.max(o.width || 3, 1.7 / k) } : o); // a hair line stays a line at this size
      const dpr = 2, cv = document.createElement('canvas'); cv.width = w * dpr; cv.height = h * dpr;
      const g = cv.getContext('2d');
      g.setTransform(dpr * k, 0, 0, dpr * k, dpr * ((w - bw * k) / 2 - x0 * k), dpr * ((h - bh * k) / 2 - y0 * k));
      window.__satReplayObjs = list;
      try { renderBoard(g, true); } finally { window.__satReplayObjs = null; }
      return cv;
    },
    renderMath, toast,
  });
  /* END SET */

  /* ==================== P2 PAUSE MENU ==================== */
  // The menu itself is src/desk/pause.js. Here it only gets handed what it needs
  // from this file; the words call code that already exists.
  const drills = createDrills({
    storage: localStorage, openMenu: () => pause.open(),
    // Settings opens over the drills screen; its backdrop is the board's own dialog
    openSettings: () => { openSettings('inks'); settingsBackdrop.style.zIndex = '7100'; },
    inkColors: () => [myColor(), ...settings.colors.filter((c) => c.toLowerCase() !== myColor().toLowerCase())],
  });
  // Open a question from outside the list: a filter that hides it is cleared first.
  const goToQuestion = (idx) => {
    if (!inCollection(QUESTIONS[idx])) {
      filterTopic = 'ALL'; filterDiff = 'all'; filterStatus = 'any';
      const sel = $('topicSelect'); if (sel) sel.value = 'ALL';
      document.querySelectorAll('#diffChips .chip-btn').forEach(b => b.classList.toggle('active', b.dataset.diff === 'all'));
    }
    return switchQuestion(idx);
  };
  const me = createMe({
    kv: { get: idbGet, set: idbSet, keys: idbKeys }, storage: localStorage, recorder, flush: () => saveWorkspace(),
    questions: () => QUESTIONS, progress: () => progress, stamp: (id) => changes.stampOf('kv', 'room_LOCAL_q_' + id),
    exam: () => currentExam, name: () => localStorage.getItem('sat_wb_name') || 'You',
    ink: { get: () => myColor(), set: (c) => { const old = myColor(); settings.myColor = c; settings.myColorPicked = true; saveSettings(); if (String(inkColor).toLowerCase() === old.toLowerCase()) inkColor = c; renderColorPaletteNew(); applyMyColorVars(); hello(); retrack(); } },
    cursor: { get: () => myCursorStyle(), set: (k) => { settings.cursorStyle = k; saveSettings(); renderCursorPicker(); setTool(tool, shapeType); } },
    renderMath, toast,
    setOpen: () => setRun.active(),
    startSet: (ids) => setRun.start(ids),
    openQuestion: (id) => goToQuestion(QUESTIONS.findIndex(q => q.id === id)),
    openDrill: (k) => drills.open(k),
    hold: (on) => { if (on) recorder.idle.away(Date.now()); else recorder.idle.back(Date.now()); solve.hold(on); setRun.hold(on); },
  });
  const pause = createPause({
    openMe: () => me.open(),
    openDrills: () => drills.open(),
    questions: () => QUESTIONS,
    index: () => currentIndex,
    boardCanvas,
    // The preview draws the objects with renderBoard's own painters into a small canvas.
    paintBoard: (g, w) => {
      const f = w / window.innerWidth;
      g.save(); g.setTransform(f, 0, 0, f, 0, 0); g.translate(cam.x, cam.y); g.scale(cam.z, cam.z);
      try { renderBoard(g, true); } finally { g.restore(); }
    },
    logo: document.querySelector('#barTL .logo'),
    numLabel: (q) => setRun.numLabel(q),
    renderMath,
    // Same function the Settings button calls.
    openSettings: () => openSettings('inks'),
    // Same flow as the "Add NUET questions" menu item.
    openAddNuet: () => $('openNuetBtn').click(),
    // Same switch the question list uses. A filter that hides the target is cleared first.
    goTo: (idx) => goToQuestion(idx),
    settingsRows: () => [
      { n: 'Scribble erase', on: !!settings.scribbleErase },
      { n: 'Tap to undo', on: !!settings.tapUndo },
      { n: 'Timer sound', on: !!settings.timerSound },
    ],
    settingsInfo: () => ({ tabs: Object.values(TAB_TITLES).join(', ').toLowerCase(), react: String(settings.keybinds.react).replace(/^(Key|Digit)/, '') }),
    // Escape belongs to whatever is open already. Menus and popups close here;
    // anything else that is open (the other handlers close them) just blocks P2.
    claimEsc: () => {
      if (drills.isOpen() || toolWheel.isOpen()) return true;
      const menus = ['moreMenu', 'personMenu', 'timerPop', 'shapesMenu'].filter(id => { const m = document.getElementById(id); return m && m.classList.contains('show'); });
      if (menus.length) { closeMenus(); const sm = document.getElementById('shapesMenu'); if (sm) sm.classList.remove('show'); return true; }
      if (listeningKeybind || activeWin || selectedId || multiSel.length) return true;
      if (document.activeElement === textBox || picker.classList.contains('show')) return true;
      if (document.querySelector('.modal-backdrop.show, .nuet-back.show, #keysHelp.show')) return true;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable ||
          (ae.closest && ae.closest('.board-widget, .dcg-container, .side-drawer, .modal')))) return true;
      return false;
    },
  });
  pause.install();
  fitBars($('barTL'), $('barTR')); // after the set button and the clock are in them
  /* END P2 */

  })();
