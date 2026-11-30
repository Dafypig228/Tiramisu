import {
  store, $, PEOPLE_COLORS, escHtml, initial, currentQ, myName, myColor,
  saveSettings, toast, logError, on, emit, clearBoardMemory
} from './state.js';
import { cursorSvg, myCursorStyle } from './cursors.js';
import {
  shareableDesmos, dSnapshot, dApply, dMergeIntoSaved, applyRemoteWidgets
} from './widgets.js';
import {
  renderBoard, applyCamera, closeUndo, noteRemote, renderColorPalette, setTool
} from './board.js';
import {
  switchQuestion, saveWorkspace, paintAnswer, updateNavText
} from './questions.js';

let initialized = false;
let syncedObjs = new Map(), syncedWidgets = new Map();
let dbWriteTimer = null, pendingDbSnapshot = null, lastMeta = '';
let lastCamSend = 0, camSendTimer = null, applyingRemoteCam = false;
let boardSchemaWarned = false;
const SLEEP_MS = 60000;
const curEls = new Map();

/* ---- Diffing Helpers ---- */
export function snapshotSynced() {
  syncedObjs = new Map(store.objects.filter(o => o && o.id).map(o => [o.id, JSON.stringify(o)]));
  syncedWidgets = new Map(store.boardWidgets.filter(w => w && w.id).map(w => [w.id, JSON.stringify(w)]));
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

function mergeRemoteObject(obj) {
  if (!obj || !obj.id) return;
  const idx = store.objects.findIndex(o => o.id === obj.id);
  noteRemote(obj.id);
  if (idx !== -1) store.objects[idx] = obj;
  else store.objects.push(obj);
  syncedObjs.set(obj.id, JSON.stringify(obj));
}

function applyBoardOps(p) {
  (p.objDel || []).forEach(id => {
    noteRemote(id);
    store.objects = store.objects.filter(o => o.id !== id);
    syncedObjs.delete(id);
    if (store.selectedId === id) store.selectedId = null;
  });
  (p.objUp || []).forEach(o => mergeRemoteObject(o));
  if ((p.wUp && p.wUp.length) || (p.wDel && p.wDel.length)) {
    const list = store.boardWidgets.filter(w => !(p.wDel || []).includes(w.id)).map(w => ({ ...w }));
    (p.wUp || []).forEach(w => { const i = list.findIndex(x => x.id === w.id); if (i >= 0) list[i] = w; else list.push(w); });
    applyRemoteWidgets(list);
    (p.wDel || []).forEach(id => syncedWidgets.delete(id));
    (p.wUp || []).forEach(w => syncedWidgets.set(w.id, JSON.stringify(w)));
  }
}

function boardPayload() {
  return {
    sender: store.peerId, questionId: currentQ().id, objects: store.objects,
    tutorLocked: store.tutorLocked, answer: store.answerState,
    boardWidgets: store.boardWidgets,
    desmosState: shareableDesmos(store.desmosCalc ? store.desmosCalc.getState() : store.savedDesmosState),
    desmosLines: dSnapshot()
  };
}

export function curPayload(extra) {
  store.lastCurWire = {
    sender: store.peerId, cid: store.clientId, pid: store.peerId,
    name: myName(), color: myColor(), t: Date.now(),
    big: Date.now() < store.shakeUntil, cs: myCursorStyle(), ...extra
  };
  return store.lastCurWire;
}

/* ---- Supabase Init + Profile Sync ---- */
export async function initSupabase(silent = false) {
  const url = (store.settings.sbUrl || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_URL) || '').trim();
  const key = (store.settings.sbKey || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_ANON_KEY) || '').trim();
  if (!url || !key || typeof window.supabase === 'undefined') {
    store.sb = null;
    if ($('sbStatusText')) $('sbStatusText').textContent = 'Local mode (IndexedDB)';
    return false;
  }
  try {
    store.sb = window.supabase.createClient(url, key);
    const oldCid = store.clientId;
    const { data: sess } = await store.sb.auth.getSession();
    if (sess && sess.session && sess.session.user) {
      store.clientId = sess.session.user.id;
    } else {
      const { data: anonData, error: anonErr } = await store.sb.auth.signInAnonymously().catch((e) => ({ data: null, error: e }));
      if (anonData && anonData.user) store.clientId = anonData.user.id;
      else {
        logError('supabase:anon', anonErr);
        if ($('sbStatusText')) $('sbStatusText').textContent = 'Live sync only — enable Anonymous sign-ins for room DB';
        if (!silent) toast('Supabase: anonymous sign-in is off');
        return true;
      }
    }
    if (store.clientId !== oldCid) {
      localStorage.setItem('sat_wb_cid', store.clientId);
      delete store.people[oldCid];
      delete store.peers[oldCid];
      emit('client:migrated', { oldCid, newCid: store.clientId });
      await saveWorkspace();
    }
    if ($('sbStatusText')) $('sbStatusText').textContent = 'Connected (Auto-Login Ready)';
    if (!silent) toast('Supabase connected');
    return true;
  } catch (err) {
    logError('initSupabase', err);
    store.sb = null;
    if ($('sbStatusText')) $('sbStatusText').textContent = 'Invalid Supabase URL/Key';
    return false;
  }
}

export async function syncProfileToSupabase() {
  if (!store.sb) return;
  try {
    const { sbUrl, sbKey, ...safeSettings } = store.settings;
    const { error } = await store.sb.from('user_profiles').upsert({
      client_id: store.clientId,
      display_name: myName(),
      settings: safeSettings,
      progress: store.progress,
      updated_at: new Date().toISOString()
    });
    if (error) logError('syncProfile', error);
  } catch (err) { logError('syncProfile', err); }
}

/* ---- Room State & Saved Rooms List ---- */
function setRoomStatus(msg, tone = 'neutral') {
  const el = $('roomSyncStatus');
  if (!el) return;
  const colors = {
    warn: ['#FBE2D4', '#B23F1B'],
    ok: ['#DCEFCB', '#2F6B1F'],
    err: ['#FADBD1', '#A3321A'],
    neutral: ['#FFF9F0', '#4A2E1E']
  }[tone] || ['#FFF9F0', '#4A2E1E'];
  el.textContent = msg;
  el.style.background = colors[0];
  el.style.color = colors[1];
}

export function rememberRoom(code) {
  code = (code || 'LOCAL').trim().toUpperCase() || 'LOCAL';
  store.activeRoom = code;
  if (!store.savedRooms.includes(code)) store.savedRooms.push(code);
  localStorage.setItem('sat_wb_active_room', code);
  localStorage.setItem('sat_wb_saved_rooms', JSON.stringify(store.savedRooms));
  const url = new URL(location.href);
  if (code === 'LOCAL') url.searchParams.delete('room');
  else url.searchParams.set('room', code);
  history.replaceState({}, '', url.pathname + url.search);
  $('roomBadgeText').textContent = code === 'LOCAL' ? 'Personal board' : `Room ${code}`;
  renderSavedRooms();
}

export function renderSavedRooms() {
  const mount = $('savedRoomsList');
  if (!mount) return;
  mount.innerHTML = '';
  store.savedRooms.forEach(code => {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:inline-flex;align-items:center;gap:2px;';
    const btn = document.createElement('button');
    btn.className = 'chip-btn' + (code === store.activeRoom ? ' active' : '');
    btn.textContent = code === 'LOCAL' ? 'Personal board' : code;
    btn.onclick = () => swapRoom(code);
    wrap.appendChild(btn);
    if (code !== 'LOCAL') {
      const del = document.createElement('button');
      del.className = 'chip-btn'; del.textContent = '×'; del.title = 'Remove room from list';
      del.onclick = (e) => {
        e.stopPropagation();
        store.savedRooms = store.savedRooms.filter(r => r !== code);
        localStorage.setItem('sat_wb_saved_rooms', JSON.stringify(store.savedRooms));
        if (store.activeRoom === code) swapRoom('LOCAL');
        else renderSavedRooms();
      };
      wrap.appendChild(del);
    }
    mount.appendChild(wrap);
  });
}

async function swapRoom(code) {
  code = (code || 'LOCAL').trim().toUpperCase() || 'LOCAL';
  if (store.hasLoadedCurrentQ) await saveWorkspace();
  if (code === 'LOCAL') { await leaveRoom(true); return; }
  await joinRoom(code, localStorage.getItem('sat_wb_host_' + code) === store.clientId);
}

/* ---- Normalized DB Read/Write (rooms + room_boards) ---- */
function makeDbSnapshot() {
  return {
    roomCode: store.roomCode,
    qId: currentQ().id,
    tutorLocked: store.tutorLocked,
    isHost: store.isHost,
    objects: JSON.parse(JSON.stringify(store.objects)),
    boardWidgets: JSON.parse(JSON.stringify(store.boardWidgets)),
    desmosState: store.desmosCalc ? store.desmosCalc.getState() : store.savedDesmosState,
    answerState: store.answerState && store.answerState.qid === currentQ().id ? store.answerState : null
  };
}

async function writeRoomDb(snap) {
  const s = snap || makeDbSnapshot();
  if (!s.roomCode || !store.sb || (s.tutorLocked && !s.isHost)) return;
  const now = new Date().toISOString();

  const { error: metaErr } = await store.sb.from('rooms').update({
    tutor_locked: s.tutorLocked,
    current_question_id: s.qId,
    updated_at: now
  }).eq('room_code', s.roomCode);
  if (metaErr) logError('rooms:update', metaErr);

  const { error: boardErr } = await store.sb.from('room_boards').upsert({
    room_code: s.roomCode,
    question_id: s.qId,
    owner_id: 'shared',
    board_objects: s.objects,
    board_widgets: s.boardWidgets,
    desmos_state: s.desmosState,
    answer_state: s.answerState,
    updated_by: store.clientId,
    updated_at: now
  }, { onConflict: 'room_code,question_id,owner_id' });

  if (boardErr) {
    logError('room_boards:upsert', boardErr);
    if (!boardSchemaWarned && (boardErr.code === '42P01' || /room_boards/i.test(boardErr.message))) {
      boardSchemaWarned = true;
      toast('Run supabase_schema.sql in Supabase to save per-question room boards');
    }
  }
}

export function flushRoomDb() {
  if (!dbWriteTimer) return;
  clearTimeout(dbWriteTimer);
  dbWriteTimer = null;
  const snap = pendingDbSnapshot;
  pendingDbSnapshot = null;
  if (snap) writeRoomDb(snap);
}

export async function loadRoomBoardIfAvailable(qId) {
  if (!store.roomCode || !store.sb) return;
  const { data, error } = await store.sb.from('room_boards')
    .select('*').eq('room_code', store.roomCode).eq('question_id', qId).eq('owner_id', 'shared').maybeSingle();
  if (error) {
    if (error.code !== '42P01') logError('room_boards:select', error);
    return;
  }
  if (!data || currentQ().id !== qId) return;
  const hasRemote = (data.board_objects && data.board_objects.length) ||
    (data.board_widgets && data.board_widgets.length) || data.desmos_state || data.answer_state;
  const localEmpty = !store.objects.length && !store.boardWidgets.length && !store.savedDesmosState;
  if (hasRemote && localEmpty) {
    closeUndo();
    store.objects = data.board_objects || [];
    applyRemoteWidgets(data.board_widgets || [], data.desmos_state || null);
    if (data.answer_state && data.answer_state.qid === qId) {
      store.answerState = data.answer_state;
      paintAnswer();
    }
    snapshotSynced();
    await saveWorkspace();
  }
}

export function broadcastBoard(full = false, forceDb = false) {
  if (!store.roomCode || (store.tutorLocked && !store.isHost)) return;
  if (full) {
    snapshotSynced();
    if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'board_sync', payload: boardPayload() });
  } else {
    const o = diffAgainst(store.objects, syncedObjs), w = diffAgainst(store.boardWidgets, syncedWidgets);
    const meta = JSON.stringify([store.tutorLocked]);
    const changed = o.up.length || o.del.length || w.up.length || w.del.length || meta !== lastMeta;
    lastMeta = meta;
    if (changed && store.roomChannel) {
      store.roomChannel.send({
        type: 'broadcast', event: 'board_ops',
        payload: { sender: store.peerId, questionId: currentQ().id, objUp: o.up, objDel: o.del, wUp: w.up, wDel: w.del, tutorLocked: store.tutorLocked }
      });
    }
    if (!changed && !forceDb) return;
  }
  pendingDbSnapshot = makeDbSnapshot();
  clearTimeout(dbWriteTimer);
  dbWriteTimer = setTimeout(() => {
    dbWriteTimer = null;
    const snap = pendingDbSnapshot;
    pendingDbSnapshot = null;
    if (snap) writeRoomDb(snap);
  }, full ? 0 : 900);
}

function broadcastObject(obj) {
  if (!store.roomChannel || !obj || (store.tutorLocked && !store.isHost)) return;
  syncedObjs.set(obj.id, JSON.stringify(obj));
  store.roomChannel.send({
    type: 'broadcast', event: 'obj_upsert',
    payload: { sender: store.peerId, questionId: currentQ().id, obj }
  });
}

/* ---- People, Avatars, Follow, Cursors ---- */
function takenColors() {
  const now = Date.now();
  return Object.values(store.people).filter(p => p.cid !== store.clientId && (p.presence || now - p.t < 30000)).map(p => p.color);
}
function retrack() {
  if (store.roomChannel) {
    try { store.roomChannel.track({ id: store.peerId, cid: store.clientId, name: myName(), color: myColor() }); }
    catch (e) { logError('retrack', e); }
  }
}
export function hello() {
  if (store.roomChannel) store.roomChannel.send({
    type: 'broadcast', event: 'hello',
    payload: { cid: store.clientId, pid: store.peerId, name: myName(), color: myColor() }
  });
}

const avSeen = new Set();
function popNewAvatars() {
  const m = $('peopleMount'); if (!m) return;
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const here = new Set();
  m.querySelectorAll('.av').forEach(a => {
    here.add(a.dataset.cid);
    if (!avSeen.has(a.dataset.cid) && !calm) a.classList.add('pop-in');
  });
  [...avSeen].forEach(c => { if (!here.has(c)) avSeen.delete(c); });
  here.forEach(c => avSeen.add(c));
}

export function renderPeople() {
  const m = $('peopleMount'); if (!m) return;
  const now = Date.now();
  const list = Object.values(store.people).filter(p => p.presence || now - p.t < 30000);
  const me = `<button class="av" data-cid="${store.clientId}" style="background:${myColor()}" title="${escHtml(myName())} (you)">${escHtml(initial(myName()))}</button>`;
  m.innerHTML = store.roomChannel
    ? list.map(p => `<button class="av" data-cid="${p.cid}" style="background:${p.color || '#999'}" title="${escHtml(p.name)}">${escHtml(initial(p.name))}</button>`).join('') + me
    : '';
  m.querySelectorAll('.av').forEach(b => { b.onclick = (e) => { e.stopPropagation(); emit('person:menu', { cid: b.dataset.cid, anchor: b }); }; });
  popNewAvatars();
}

function seePerson(d) {
  if (!d || !d.cid || d.cid === store.clientId) return;
  const isNew = !store.people[d.cid];
  const p = store.people[d.cid] || (store.people[d.cid] = { cid: d.cid });
  if (isNew) setTimeout(hello, 50);
  if (d.name) p.name = d.name; if (d.color) p.color = d.color; if (d.pid) p.pid = d.pid;
  p.t = Date.now();
  if (!store.settings.myColorPicked && p.color && p.color.toLowerCase() === myColor().toLowerCase() && store.clientId > p.cid) {
    const used = new Set(takenColors().map(c => (c || '').toLowerCase()));
    const free = PEOPLE_COLORS.find(c => !used.has(c.toLowerCase()));
    if (free) {
      const old = myColor(); store.settings.myColor = free; saveSettings();
      if (String(store.inkColor).toLowerCase() === old.toLowerCase()) store.inkColor = free;
      renderColorPalette(); setTimeout(() => { hello(); retrack(); }, 0);
    }
  }
  renderPeople();
}

const isAsleep = (p, now) => now - p.t > SLEEP_MS;
export function renderPeerCursors() {
  const layer = $('cursorsLayer'), now = Date.now(), keep = new Set();
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  Object.entries(store.peers).forEach(([key, p]) => {
    if (!Number.isFinite(p.wx)) return;
    const person = store.people[p.cid || key];
    const here = person && (person.presence || now - person.t < 30000);
    if (!here && now - p.t > 2500) return;
    if (now - p.t > 20 * 60000) return;
    keep.add(key);
    let el = curEls.get(key);
    if (!el || !el.isConnected) {
      el = document.createElement('div'); el.className = 'peer-cursor';
      el.innerHTML = '<span class="pc-icon"></span><span class="peer-tag"></span><span class="zzz" aria-hidden="true"><i>z</i><i>z</i><i>z</i></span>';
      layer.appendChild(el); curEls.set(key, el);
    }
    const c = p.color || '#2A1D16';
    el.style.left = (p.wx * store.cam.z + store.cam.x) + 'px';
    el.style.top = (p.wy * store.cam.z + store.cam.y) + 'px';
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
    if (el._asleep && !asleep && !calm) {
      el.classList.remove('wake'); void el.offsetWidth; el.classList.add('wake');
      setTimeout(() => el.classList.remove('wake'), 600);
    }
    el.classList.toggle('asleep', asleep && !p.big);
    el._asleep = asleep;
    el.classList.toggle('big', !!p.big && now - p.t < 1200);
  });
  curEls.forEach((el, k) => { if (!keep.has(k)) { el.remove(); curEls.delete(k); } });
  document.querySelectorAll('#peopleMount .av[data-cid]').forEach(av => {
    const p = store.peers[av.dataset.cid];
    av.classList.toggle('asleep', !!(p && isAsleep(p, now)));
  });
}

function viewWire() {
  return {
    cx: (window.innerWidth / 2 - store.cam.x) / store.cam.z,
    cy: (window.innerHeight / 2 - store.cam.y) / store.cam.z,
    z: store.cam.z, W: window.innerWidth, H: window.innerHeight
  };
}
function applyView(v) {
  const fit = Math.min(window.innerWidth / (v.W || window.innerWidth), window.innerHeight / (v.H || window.innerHeight));
  const z = Math.max(0.2, Math.min(4, v.z * Math.min(1, fit)));
  applyingRemoteCam = true;
  store.cam = { x: window.innerWidth / 2 - v.cx * z, y: window.innerHeight / 2 - v.cy * z, z };
  applyCamera();
  applyingRemoteCam = false;
}
function sendCam() {
  if (!store.roomChannel || !store.followers.size) return;
  const now = Date.now();
  clearTimeout(camSendTimer);
  if (now - lastCamSend < 120) { camSendTimer = setTimeout(sendCam, 130); return; }
  lastCamSend = now;
  store.roomChannel.send({ type: 'broadcast', event: 'cam', payload: { cid: store.clientId, ...viewWire() } });
}

export function startFollow(cid) {
  const p = store.people[cid]; if (!p || !store.roomChannel) return;
  store.following = { cid, name: p.name, color: p.color };
  store.roomChannel.send({ type: 'broadcast', event: 'follow', payload: { from: store.clientId, to: cid, on: true } });
  const fr = $('followFrame'); fr.style.borderColor = p.color; fr.classList.add('show');
  $('followPill').innerHTML = `<span class="av sm" style="background:${p.color}">${escHtml(initial(p.name))}</span>Following ${escHtml(p.name)}<button class="tbtn bordered" id="stopFollowBtn">Stop</button>`;
  $('stopFollowBtn').onclick = stopFollow;
}

export function stopFollow() {
  if (!store.following) return;
  if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'follow', payload: { from: store.clientId, to: store.following.cid, on: false } });
  store.following = null;
  $('followFrame').classList.remove('show');
}

export function goToPerson(cid) {
  const p = Object.values(store.peers).find(x => x.cid === cid || x.sender === cid) || store.peers[cid];
  if (!p || !Number.isFinite(p.wx)) { toast('Wait until they move their cursor'); return; }
  applyView({ cx: p.wx, cy: p.wy, z: store.cam.z });
}

/* ---- Join / Leave Room ---- */
async function applyRoomSnapshot(r) {
  if (r.current_question_id) {
    const idx = store.QUESTIONS.findIndex(q => q.id === r.current_question_id);
    if (idx !== -1) await switchQuestion(idx, true);
  }
  const qId = currentQ().id;
  let boardRow = null;
  if (store.sb) {
    const { data, error } = await store.sb.from('room_boards')
      .select('*').eq('room_code', r.room_code).eq('question_id', qId).eq('owner_id', 'shared').maybeSingle();
    if (error && error.code !== '42P01') logError('room_boards:snapshot', error);
    boardRow = data;
  }

  const remoteObjs = (boardRow && boardRow.board_objects) || r.board_objects || [];
  const remoteWidgets = Array.isArray(boardRow && boardRow.board_widgets) ? boardRow.board_widgets
    : (Array.isArray(r.board_widgets) ? r.board_widgets : []);
  const remoteDesmos = (boardRow && boardRow.desmos_state) || r.desmos_state || null;
  const remoteAnswer = (boardRow && boardRow.answer_state) || null;

  if (remoteObjs.length || remoteWidgets.length || remoteDesmos || remoteAnswer) {
    closeUndo();
    store.objects = remoteObjs;
    applyRemoteWidgets(remoteWidgets, remoteDesmos);
    if (remoteAnswer && remoteAnswer.qid === qId) { store.answerState = remoteAnswer; paintAnswer(); }
    await saveWorkspace();
  } else {
    await switchQuestion(store.currentIndex, false, true);
  }
  store.tutorLocked = !!r.tutor_locked;
  $('tutorLockToggle').checked = store.tutorLocked;
  snapshotSynced();
  renderBoard();
}

export async function joinRoom(code, hostFlag = false) {
  code = (code || '').trim().toUpperCase();
  if (!code) return;

  if (store.hasLoadedCurrentQ && store.activeRoom !== code) await saveWorkspace();
  clearBoardMemory();
  if (store.roomChannel && store.sb) { await store.sb.removeChannel(store.roomChannel); store.roomChannel = null; }

  if (hostFlag) localStorage.setItem('sat_wb_host_' + code, store.clientId);
  store.isHost = hostFlag || (localStorage.getItem('sat_wb_host_' + code) === store.clientId);
  store.roomCode = code;
  rememberRoom(code);

  const hasSb = store.sb || await initSupabase(true);
  if (!hasSb) {
    $('roomLiveControls').style.display = 'none';
    $('leaveRoomBtn').style.display = 'inline-flex';
    setRoomStatus(`Local only (${code}) — add Supabase URL & Key in Settings to sync devices`, 'warn');
    await switchQuestion(store.currentIndex, false, true);
    toast(`Room ${code} (local only — no Supabase key)`);
    return;
  }

  $('roomLiveControls').style.display = 'flex';
  $('leaveRoomBtn').style.display = 'inline-flex';
  setRoomStatus(`Connecting to live room ${code}...`, 'neutral');

  const { data: existing, error: fetchErr } = await store.sb.from('rooms').select('*').eq('room_code', code).maybeSingle();
  if (fetchErr) {
    logError('rooms:fetch', fetchErr);
    setRoomStatus(`DB warning: ${fetchErr.message} (live broadcast still connecting)`, 'warn');
  }

  if (existing) {
    if (existing.host_id === store.clientId) {
      store.isHost = true;
      localStorage.setItem('sat_wb_host_' + code, store.clientId);
    }
    await applyRoomSnapshot(existing);
  } else {
    store.isHost = true;
    localStorage.setItem('sat_wb_host_' + code, store.clientId);
    await switchQuestion(store.currentIndex, false, true);
    const now = new Date().toISOString();
    const { error: upErr } = await store.sb.from('rooms').upsert({
      room_code: code, host_id: store.clientId, tutor_locked: store.tutorLocked,
      current_question_id: currentQ().id, updated_at: now
    }, { onConflict: 'room_code' });
    if (upErr) logError('rooms:create', upErr);
    await writeRoomDb(makeDbSnapshot());
  }
  $('tutorLockToggle').disabled = !store.isHost;

  const ch = store.roomChannel = store.sb.channel(`room:${code}`, { config: { presence: { key: store.peerId } } });
  ch.on('presence', { event: 'sync' }, () => {
      const st = ch.presenceState();
      const names = Object.values(st).flat().map(u => u.name || 'Friend');
      $('roomPeersList').textContent = `Online (${names.length}): ${names.join(', ')}`;
      $('roomBadgeText').textContent = `Room ${code} · ${names.length}`;
      setRoomStatus(`Live in ${code} · ${names.length} online (${names.join(', ')})`, 'ok');
      const seen = new Set(), seenPids = new Set();
      Object.entries(st).forEach(([k, arr]) => {
        seenPids.add(k);
        arr.forEach(u => { if (!u.cid) return; seen.add(u.cid); seePerson(u); if (store.people[u.cid]) store.people[u.cid].presence = true; });
      });
      Object.values(store.people).forEach(p => {
        if (p.presence && !seen.has(p.cid)) {
          delete store.people[p.cid];
          if (store.following && store.following.cid === p.cid) stopFollow();
        }
      });
      Object.keys(store.peers).forEach(k => {
        if (store.peers[k].pid && !seenPids.has(store.peers[k].pid) && Date.now() - store.peers[k].t > 2500) delete store.peers[k];
      });
      renderPeople(); renderPeerCursors();
    })
    .on('presence', { event: 'join' }, ({ key }) => {
      if (key === store.peerId) return;
      if (store.isHost || store.objects.length || store.boardWidgets.length) {
        ch.send({ type: 'broadcast', event: 'board_sync', payload: { ...boardPayload(), to: key } });
      }
    })
    .on('broadcast', { event: 'request_sync' }, ({ payload }) => {
      if (payload.sender === store.peerId) return;
      if (store.isHost || store.objects.length || store.boardWidgets.length) {
        ch.send({ type: 'broadcast', event: 'board_sync', payload: { ...boardPayload(), to: payload.sender } });
      }
    })
    .on('broadcast', { event: 'board_ops' }, ({ payload }) => {
      if (payload.sender === store.peerId) return;
      if (payload.questionId !== currentQ().id) {
        ch.send({ type: 'broadcast', event: 'request_sync', payload: { sender: store.peerId } });
        return;
      }
      applyBoardOps(payload);
      if (typeof payload.tutorLocked === 'boolean') {
        store.tutorLocked = payload.tutorLocked;
        $('tutorLockToggle').checked = store.tutorLocked;
      }
      renderBoard(); saveWorkspace();
    })
    .on('broadcast', { event: 'obj_upsert' }, ({ payload }) => {
      if (payload.sender === store.peerId || payload.questionId !== currentQ().id) return;
      mergeRemoteObject(payload.obj); renderBoard(); saveWorkspace();
    })
    .on('broadcast', { event: 'board_sync' }, async ({ payload }) => {
      if (payload.sender === store.peerId) return;
      if (payload.to && payload.to !== store.peerId) return;
      if (payload.questionId && payload.questionId !== currentQ().id) {
        const idx = store.QUESTIONS.findIndex(q => q.id === payload.questionId);
        if (idx !== -1) await switchQuestion(idx, true);
      }
      closeUndo();
      store.objects = payload.objects || [];
      if (store.pState && store.pState.obj && store.pState.obj.id && !store.objects.some(o => o.id === store.pState.obj.id)) {
        store.objects.push(store.pState.obj);
      }
      store.tutorLocked = !!payload.tutorLocked;
      if (Array.isArray(payload.boardWidgets)) applyRemoteWidgets(payload.boardWidgets, payload.desmosState, payload.desmosLines);
      if (payload.answer && payload.answer.qid === currentQ().id) { store.answerState = payload.answer; paintAnswer(); }
      snapshotSynced();
      $('tutorLockToggle').checked = store.tutorLocked;
      renderBoard();
      await saveWorkspace();
    })
    .on('broadcast', { event: 'desmos_lines' }, ({ payload }) => {
      if (payload.sender === store.peerId || payload.questionId !== currentQ().id) return;
      if (store.desmosCalc) { dApply(payload.lines); store.savedDesmosState = store.desmosCalc.getState(); }
      else dMergeIntoSaved(payload.lines || []);
      saveWorkspace();
    })
    .on('broadcast', { event: 'answer_state' }, ({ payload }) => {
      if (payload.sender === store.peerId || !payload.state || payload.state.qid !== currentQ().id) return;
      store.answerState = payload.state; paintAnswer();
    })
    .on('broadcast', { event: 'answer_check' }, ({ payload }) => {
      if (payload.sender === store.peerId) return;
      const sameQ = payload.questionId === currentQ().id;
      if (payload.correct && payload.kind && sameQ) emit('celebrate', { kind: payload.kind, who: payload.name, n: payload.streak });
      else toast(`${payload.name} answered ${payload.shown}${sameQ ? '' : ' (other question)'} — ${payload.correct ? 'correct ✓' : 'not yet'}`);
    })
    .on('broadcast', { event: 'text_live' }, ({ payload }) => {
      if (payload.sender === store.peerId) return;
      if (payload.done || payload.questionId !== currentQ().id) delete store.peerTexts[payload.sender];
      else store.peerTexts[payload.sender] = { ...payload, t: Date.now() };
      renderBoard();
    })
    .on('broadcast', { event: 'react' }, ({ payload }) => {
      if (payload.sender === store.peerId || payload.questionId !== currentQ().id) return;
      if (payload.sticker) floatSticker(payload.wx, payload.wy, payload.sticker, payload.name);
      else emit('react:remote', payload);
    })
    .on('broadcast', { event: 'replay_start' }, ({ payload }) => {
      if (payload.sender === store.peerId || payload.questionId !== currentQ().id) return;
      emit('replay:remote', payload);
    })
    .on('broadcast', { event: 'hello' }, ({ payload }) => seePerson(payload))
    .on('broadcast', { event: 'timer' }, ({ payload }) => { if (payload.sender !== store.peerId) emit('timer:remote', payload); })
    .on('broadcast', { event: 'timer_req' }, ({ payload }) => { if (payload.sender !== store.peerId) emit('timer:req'); })
    .on('broadcast', { event: 'follow' }, ({ payload }) => {
      if (payload.to !== store.clientId) return;
      if (payload.on) {
        store.followers.add(payload.from); lastCamSend = 0; sendCam();
        const p = store.people[payload.from]; if (p) toast(`${p.name} is following your view`);
      } else store.followers.delete(payload.from);
    })
    .on('broadcast', { event: 'cam' }, ({ payload }) => { if (store.following && payload.cid === store.following.cid) applyView(payload); })
    .on('broadcast', { event: 'bye' }, ({ payload }) => {
      delete store.people[payload.cid]; if (payload.pid) delete store.peers[payload.pid]; delete store.peers[payload.cid];
      if (store.following && store.following.cid === payload.cid) stopFollow();
      renderPeople(); renderPeerCursors();
    })
    .on('broadcast', { event: 'cursor' }, ({ payload }) => {
      if (payload.sender === store.peerId || payload.pid === store.peerId) return;
      if (payload.cid === store.clientId && !Object.values(store.people).some(p => p.pid === payload.pid && p.presence)) return;
      const pKey = payload.pid || payload.sender;
      store.peers[pKey] = { ...payload, t: Date.now() };
      seePerson({ cid: payload.cid || payload.sender, pid: payload.pid, name: payload.name, color: payload.color });
      if (payload.tool === 'laser') {
        if (!store.peerLasers[pKey]) store.peerLasers[pKey] = { points: [] };
        if (payload.laserActive) store.peerLasers[pKey].points.push({ x: payload.wx, y: payload.wy, t: Date.now() });
        store.peerLasers[pKey].wx = payload.wx; store.peerLasers[pKey].wy = payload.wy; store.peerLasers[pKey].t = Date.now();
        renderBoard();
      }
      renderPeerCursors();
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await ch.track({ id: store.peerId, cid: store.clientId, name: myName(), color: myColor() });
        hello(); renderPeople();
        ch.send({ type: 'broadcast', event: 'timer_req', payload: { sender: store.peerId } });
        ch.send({ type: 'broadcast', event: 'request_sync', payload: { sender: store.peerId } });
        toast(`Connected live to room ${code}`);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setRoomStatus(`Realtime connection error (${status})`, 'err');
      }
    });
}

export async function leaveRoom(reloadBoard = true) {
  flushRoomDb();
  if (store.hasLoadedCurrentQ) await saveWorkspace();
  clearBoardMemory();
  if (store.roomChannel && store.sb) await store.sb.removeChannel(store.roomChannel);
  store.roomChannel = null; store.roomCode = null; store.isHost = false; store.peers = {};
  Object.keys(store.people).forEach(k => delete store.people[k]);
  store.followers.clear();
  if (store.following) { store.following = null; $('followFrame').classList.remove('show'); }
  Object.keys(store.peerLasers).forEach(k => delete store.peerLasers[k]);
  $('cursorsLayer').innerHTML = '';
  $('roomLiveControls').style.display = 'none';
  $('leaveRoomBtn').style.display = 'none';
  setRoomStatus('Personal board (this device only)', 'neutral');
  rememberRoom('LOCAL');
  renderPeople();
  if (reloadBoard) {
    await switchQuestion(store.currentIndex, false, true);
    toast('Back to your personal board');
  }
}

/* ---- Telegram Stickers ---- */
const STK_MAX = 60;
const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent);
let lottieP = null, stkPack = null;
const lottieData = new Map();

function stickerFn() {
  const u = (store.settings.sbUrl || (window.APP_CONFIG && window.APP_CONFIG.SUPABASE_URL) || '').trim().replace(/\/+$/, '');
  return u ? u + '/functions/v1/tg-stickers' : '';
}
const stkUrl = (fileId) => `${stickerFn()}?file=${encodeURIComponent(fileId)}`;

function loadLottie() {
  if (window.lottie) return Promise.resolve(window.lottie);
  if (!lottieP) lottieP = new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/lottie-web@5.12.2/build/player/lottie_light.min.js';
    sc.onload = () => res(window.lottie); sc.onerror = rej;
    document.head.appendChild(sc);
  });
  return lottieP;
}
function getLottie(id) {
  if (!lottieData.has(id)) {
    lottieData.set(id, fetch(stkUrl(id)).then(r => { if (!r.ok) throw new Error('sticker ' + r.status); return r.json(); }));
  }
  return lottieData.get(id);
}
function stickerThumb(st) {
  const img = document.createElement('img');
  img.alt = st.emoji || 'sticker'; img.loading = 'lazy'; img.draggable = false;
  img.src = stkUrl(st.kind === 'static' ? st.id : (st.thumb || st.id));
  return img;
}
function stickerFull(st, box) {
  if (st.kind === 'video' && !(isSafari && st.thumb)) {
    const v = document.createElement('video');
    v.src = stkUrl(st.id); v.autoplay = true; v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('playsinline', '');
    box.appendChild(v); v.play().catch(() => {});
  } else if (st.kind === 'tgs') {
    const holder = document.createElement('div'); box.appendChild(holder);
    Promise.all([loadLottie(), getLottie(st.id)])
      .then(([L, data]) => { if (holder.isConnected) L.loadAnimation({ container: holder, renderer: 'svg', loop: true, autoplay: true, animationData: data }); })
      .catch(() => { holder.remove(); if (st.thumb) box.appendChild(stickerThumb(st)); });
  } else box.appendChild(stickerThumb(st));
}

export function floatSticker(wx, wy, st, name) {
  if (!st || !st.id || !stickerFn()) return;
  const d = document.createElement('div'); d.className = 'fx-sticker';
  stickerFull(st, d); $('fxLayer').appendChild(d);
  emit('fx:anchor', { el: d, wx, wy, ox: 0, oy: 0 });
  setTimeout(() => d.remove(), 2900);
  if (name) {
    const n = document.createElement('div'); n.className = 'fx-name'; n.textContent = name;
    $('fxLayer').appendChild(n);
    emit('fx:anchor', { el: n, wx, wy, ox: 0, oy: 34 });
    setTimeout(() => n.remove(), 2400);
  }
}

export function sendSticker(pt, st) {
  const wire = { id: st.id, kind: st.kind, thumb: st.thumb || null, emoji: st.emoji || '' };
  floatSticker(pt.x, pt.y, wire, null);
  if (store.roomChannel) store.roomChannel.send({
    type: 'broadcast', event: 'react',
    payload: { sender: store.peerId, questionId: currentQ().id, wx: pt.x, wy: pt.y, sticker: wire, name: myName() }
  });
}

export function renderPickerStickers() {
  const m = $('rpStickers'); if (!m) return;
  const list = stickerFn() ? (store.settings.stickers || []) : [];
  m.innerHTML = ''; m.classList.toggle('has', list.length > 0);
  list.forEach((st, i) => {
    const b = document.createElement('button'); b.dataset.stk = i; b.title = st.emoji || 'Sticker';
    b.appendChild(stickerThumb(st)); m.appendChild(b);
  });
}

const stkStatus = (t) => { $('stkStatus').textContent = t || ''; };
const hasStk = (uid) => (store.settings.stickers || []).some(s => s.uid === uid);

export function renderStickerSettings() {
  $('stkCount').textContent = `${(store.settings.stickers || []).length} / ${STK_MAX}`;
  const mine = $('stkMine'); mine.innerHTML = '';
  (store.settings.stickers || []).forEach((st, i) => {
    const b = document.createElement('button'); b.title = 'Remove from picker'; b.appendChild(stickerThumb(st));
    const x = document.createElement('span'); x.className = 'x'; x.textContent = '✕'; b.appendChild(x);
    b.onclick = () => { store.settings.stickers.splice(i, 1); saveSettings(); renderStickerSettings(); renderPickerStickers(); };
    mine.appendChild(b);
  });
  const packs = $('stkPacks');
  packs.innerHTML = (store.settings.stickerPacks || []).map(p => `<button data-p="${escHtml(p)}" class="${stkPack && stkPack.name === p ? 'on' : ''}">${escHtml(p)}</button>`).join('');
  packs.querySelectorAll('button').forEach(b => { b.onclick = () => loadPack(b.dataset.p); });
  $('stkPackTitle').textContent = stkPack ? `${stkPack.title} · tap to add` : '';
  const grid = $('stkPackGrid'); grid.innerHTML = '';
  if (stkPack) stkPack.stickers.forEach(st => {
    const b = document.createElement('button'); b.title = st.emoji || ''; b.classList.toggle('on', hasStk(st.uid)); b.appendChild(stickerThumb(st));
    b.onclick = () => {
      store.settings.stickers = store.settings.stickers || [];
      if (hasStk(st.uid)) store.settings.stickers = store.settings.stickers.filter(s => s.uid !== st.uid);
      else if (store.settings.stickers.length >= STK_MAX) { toast(`Picker holds ${STK_MAX} stickers.`); return; }
      else store.settings.stickers.push({ id: st.id, uid: st.uid, kind: st.kind, thumb: st.thumb, emoji: st.emoji });
      saveSettings(); renderStickerSettings(); renderPickerStickers();
    };
    grid.appendChild(b);
  });
}

async function loadPack(raw) {
  const fn = stickerFn();
  if (!fn) { stkStatus('Stickers need a Supabase URL under Room & Diagnostics.'); return; }
  const name = String(raw || '').trim(); if (!name) { stkStatus('Paste a pack link first.'); return; }
  stkStatus('Loading…');
  try {
    const r = await fetch(`${fn}?set=${encodeURIComponent(name)}`);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      stkStatus(data.error === 'no_token' ? 'TELEGRAM_BOT_TOKEN is missing on the server.'
        : data.error === 'bad_name' ? 'Expected a link like t.me/addstickers/SomeName.'
        : data.error === 'not_found' ? 'Telegram has no pack with that name.' : `Couldn't load (${r.status}).`);
      return;
    }
    stkPack = data; stkStatus(`${data.stickers.length} stickers`);
    store.settings.stickerPacks = [data.name, ...(store.settings.stickerPacks || []).filter(p => p !== data.name)].slice(0, 8);
    saveSettings(); $('stkPackInput').value = ''; renderStickerSettings();
  } catch (err) {
    logError('loadStickerPack', err);
    stkStatus("Couldn't reach the server.");
  }
}

/* ---- Room Module Initialization (lazy-loaded once) ---- */
let keepAwakeWired = false;
export async function initRooms() {
  if (initialized) return;
  initialized = true;

  on('settings:saved', () => syncProfileToSupabase());
  on('profile:sync', () => syncProfileToSupabase());
  on('board:broadcast', (opts) => broadcastBoard(!!(opts && opts.full), !!(opts && opts.forceDb)));
  on('board:upsertObj', (obj) => broadcastObject(obj));
  on('board:snapshotSynced', () => snapshotSynced());
  on('room:flushDb', () => flushRoomDb());
  on('desmos:lines', ({ lines, initialOnly }) => {
    if (!store.roomCode || (store.tutorLocked && !store.isHost)) return;
    if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'desmos_lines', payload: { sender: store.peerId, questionId: currentQ().id, lines } });
    if (!initialOnly) broadcastBoard(false, true);
  });
  on('answer:state', (state) => {
    if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'answer_state', payload: { sender: store.peerId, state } });
  });
  on('answer:check', (info) => {
    if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'answer_check', payload: { sender: store.peerId, name: myName(), ...info } });
  });
  on('text:live', (p) => {
    if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'text_live', payload: { sender: store.peerId, questionId: currentQ().id, name: myName(), ...p } });
  });
  on('cursor:move', (extra) => {
    if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'cursor', payload: curPayload(extra) });
  });
  on('cam:moved', () => {
    renderPeerCursors();
    if (store.following && !applyingRemoteCam) stopFollow();
    sendCam();
  });
  on('react:send', ({ pt, emoji }) => {
    if (store.roomChannel) store.roomChannel.send({
      type: 'broadcast', event: 'react',
      payload: { sender: store.peerId, questionId: currentQ().id, wx: pt.x, wy: pt.y, emoji, name: myName() }
    });
  });
  on('timer:send', (wire) => {
    if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'timer', payload: { sender: store.peerId, name: myName(), ...wire } });
  });
  on('replay:share', ({ speed }) => {
    if (store.roomChannel) store.roomChannel.send({
      type: 'broadcast', event: 'replay_start',
      payload: { sender: store.peerId, questionId: currentQ().id, name: myName(), speed }
    });
  });

  if (!keepAwakeWired) {
    keepAwakeWired = true;
    setInterval(() => { hello(); renderPeople(); }, 10000);
    setInterval(() => { if (Object.keys(store.peers).length) renderPeerCursors(); }, 1000);
    let lastCurAt = 0;
    const keepAwake = () => {
      if (!store.roomChannel || !store.lastCurWire || Date.now() - lastCurAt < 20000) return;
      lastCurAt = Date.now();
      store.roomChannel.send({ type: 'broadcast', event: 'cursor', payload: { ...store.lastCurWire, laserActive: false, t: Date.now() } });
    };
    ['keydown', 'pointerdown', 'wheel', 'input'].forEach(ev => window.addEventListener(ev, keepAwake, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });
    window.addEventListener('pagehide', () => {
      flushRoomDb();
      if (store.roomChannel) store.roomChannel.send({ type: 'broadcast', event: 'bye', payload: { cid: store.clientId } });
    });
  }

  $('joinRoomBtn').onclick = () => joinRoom($('roomCodeInput').value, false);
  $('createRoomBtn').onclick = () => {
    const code = 'SAT' + Math.floor(100 + Math.random() * 899);
    $('roomCodeInput').value = code;
    const url = `${location.origin}${location.pathname}?room=${code}`;
    if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
    joinRoom(code, true);
    toast(`Room ${code} created & invite link copied`);
  };
  $('leaveRoomBtn').onclick = () => leaveRoom(true);
  $('tutorLockToggle').onchange = (e) => { store.tutorLocked = e.target.checked; broadcastBoard(false, true); };
  $('stkLoadBtn').onclick = () => loadPack($('stkPackInput').value);
  $('stkPackInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadPack(e.target.value); });

  renderSavedRooms();
  renderPickerStickers();
  if (!window.supabase && window.__libsReady) await Promise.race([window.__libsReady, new Promise(r => setTimeout(r, 4000))]);
  await initSupabase(true);
}