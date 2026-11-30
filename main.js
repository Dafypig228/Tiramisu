import {
  store, $, PEOPLE_COLORS, BUILD_VERSION, DEFAULT_SETTINGS,
  escHtml, initial, newId, logError, getErrors, on, emit, toast, saveSettings, homeCam
} from './state.js';
import { CURSOR_STYLES, cursorSvg, myCursorStyle } from './cursors.js';
import { initTextEditor, textOpen, commitText } from './math_text.js';
import { initWidgets, renderFormulas, spawnDesmosOnBoard, spawnCardsOnBoard } from './widgets.js';
import {
  initBoard, renderBoard, resizeCanvas, applyCamera, zoomAt, screenToWorld,
  setTool, applyGrid, applyMyColorVars, renderColorPalette, setPanHint,
  pushUndo, undo, redo, clearSel, selObjs, deleteSel, duplicateSel, copySel, pasteClip,
  getClipboardInfo, cancelActiveStroke, setActiveWin
} from './board.js';
import {
  initQuestions, switchQuestion, handlePastedFile, loadNuetQuestions, updateNavText
} from './questions.js';

let roomsLoadP = null;
async function ensureRooms() {
  if (store.roomsModule) return store.roomsModule;
  if (!roomsLoadP) {
    roomsLoadP = import('./rooms.js').then(async (mod) => {
      store.roomsModule = mod;
      await mod.initRooms();
      return mod;
    }).catch((err) => {
      roomsLoadP = null;
      logError('loadRoomsModule', err);
      toast('Could not load room sync module');
      return null;
    });
  }
  return roomsLoadP;
}

/* ---- Floating FX, Reactions, Pins, Celebrations, Replay ---- */
const fxLayer = $('fxLayer');
const liveFx = new Set();
const fxScale = () => Math.max(0.6, Math.min(1.6, store.cam.z));

function placeFx(el) {
  const s = fxScale();
  el.style.left = (store.cam.x + el._wx * store.cam.z + el._ox * s) + 'px';
  el.style.top = (store.cam.y + el._wy * store.cam.z + el._oy * s) + 'px';
  el.style.scale = s;
}
function anchorFx(el, wx, wy, ox, oy) {
  el._wx = wx; el._wy = wy; el._ox = ox; el._oy = oy;
  placeFx(el); liveFx.add(el);
  const t = setInterval(() => { if (!el.isConnected) { liveFx.delete(el); clearInterval(t); } }, 500);
}
function repositionFx() { liveFx.forEach(el => { if (el.isConnected) placeFx(el); else liveFx.delete(el); }); }

function floatEmoji(wx, wy, emoji, name) {
  [0, 1, 2].forEach(i => {
    const d = document.createElement('div'); d.className = 'fx-emoji'; d.textContent = emoji;
    d.style.fontSize = (i === 1 ? 42 : 28) + 'px'; d.style.animationDelay = (i === 1 ? 0 : 140 + i * 60) + 'ms';
    fxLayer.appendChild(d); anchorFx(d, wx, wy, (i - 1) * 20 + Math.random() * 10 - 5, 0);
    setTimeout(() => d.remove(), 2300);
  });
  if (name) {
    const n = document.createElement('div'); n.className = 'fx-name'; n.textContent = name;
    fxLayer.appendChild(n); anchorFx(n, wx, wy, 0, 24);
    setTimeout(() => n.remove(), 1900);
  }
}

function sendReaction(pt, emoji) {
  floatEmoji(pt.x, pt.y, emoji, null);
  emit('react:send', { pt, emoji });
}

const picker = $('reactPicker'), pinMenu = $('pinMenu');
let pickerAt = null, pinMenuFor = null;
let lastBoardPtr = { x: window.innerWidth / 2, y: window.innerHeight / 2 };

function openPicker(sx, sy) {
  pickerAt = screenToWorld(sx, sy);
  picker.classList.add('show');
  const w = picker.offsetWidth, h = picker.offsetHeight;
  picker.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, sx - w / 2)) + 'px';
  picker.style.top = (sy - h - 18 > 8 ? sy - h - 18 : sy + 22) + 'px';
}
const closePicker = () => picker.classList.remove('show');

function renderPickerQuick() {
  picker.querySelectorAll('button[data-r]').forEach(b => b.remove());
  const sep = picker.querySelector('.sep');
  store.settings.quick.forEach(e => {
    const b = document.createElement('button'); b.dataset.r = e; b.textContent = e;
    picker.insertBefore(b, sep);
  });
}

function addLostPin(pt) {
  pushUndo();
  const name = ($('roomNameInput') && $('roomNameInput').value) || 'Friend';
  store.objects.push({ id: newId(), own: store.clientId, type: 'pin', x: pt.x, y: pt.y, by: name });
  renderBoard(); emit('board:save'); emit('board:broadcast');
  sendReaction(pt, '❓');
}

function openPinMenu(pin, sx, sy) {
  pinMenuFor = pin;
  pinMenu.querySelector('.pm-text').textContent = `❓ ${pin.by || 'Someone'} is lost here`;
  pinMenu.classList.add('show');
  const w = pinMenu.offsetWidth;
  pinMenu.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, sx - w / 2)) + 'px';
  pinMenu.style.top = Math.max(8, sy - 64) + 'px';
}

/* ---- Confetti & Celebrations ---- */
const confCanvas = $('confettiCanvas'), confCtx = confCanvas.getContext('2d');
let confParts = [], confRaf = null;
function confetti(n) {
  const W = window.innerWidth, H = window.innerHeight, dpr = window.devicePixelRatio || 1;
  if (!confRaf) { confCanvas.width = W * dpr; confCanvas.height = H * dpr; confCtx.setTransform(dpr, 0, 0, dpr, 0, 0); }
  const cols = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
  for (let i = 0; i < n; i++) {
    confParts.push({
      x: W / 2 + (Math.random() - 0.5) * W * 0.45, y: H * 0.3,
      vx: (Math.random() - 0.5) * 10, vy: -Math.random() * 10 - 3,
      r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3,
      w: 6 + Math.random() * 5, h: 9 + Math.random() * 7, c: cols[i % cols.length], life: 0
    });
  }
  if (!confRaf) confRaf = requestAnimationFrame(confStep);
}
function confStep() {
  confCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  confParts.forEach(p => {
    p.vy += 0.3; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life++;
    confCtx.save(); confCtx.translate(p.x, p.y); confCtx.rotate(p.r);
    confCtx.globalAlpha = Math.max(0, 1 - p.life / 140); confCtx.fillStyle = p.c;
    confCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); confCtx.restore();
  });
  confParts = confParts.filter(p => p.life < 140 && p.y < window.innerHeight + 40);
  if (confParts.length) confRaf = requestAnimationFrame(confStep);
  else { confRaf = null; confCtx.clearRect(0, 0, window.innerWidth, window.innerHeight); }
}

function celebrate(kind, who, n) {
  const name = who || 'You';
  const text = kind === 'comeback' ? `💪 Comeback! ${name} beat a Wrong-list question`
    : kind === 'streak' ? `🔥 ${name}: ${n} in a row!`
    : kind === 'gotthere' ? `✓ ${name} got there`
    : `🎉 ${name} got it right!`;
  const b = $('celebrateBanner');
  b.textContent = text; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('show'), 2700);
  confetti(kind === 'gotthere' ? 35 : kind === 'correct' ? 110 : 220);
}

/* ---- Replay ---- */
function replayTick() {
  const r = store.replay; if (!r) return;
  if (!r.paused) {
    if (r.i >= r.list.length) { if (++r.end > 50) { stopReplay(); return; } }
    else if (r.gap > 0) r.gap -= r.speed;
    else {
      const o = r.list[r.i];
      const n = o.type === 'stroke' ? o.points.length : o.type === 'text' ? (o.text || '').length : 1;
      r.k += o.type === 'stroke' ? 2.5 * r.speed : o.type === 'text' ? 0.6 * r.speed : 1;
      if (r.k >= n) { r.i++; r.k = 0; r.gap = 7; }
    }
    const shown = r.list.slice(0, r.i), cur = r.list[r.i];
    if (cur && r.k > 0) {
      if (cur.type === 'stroke') shown.push({ ...cur, points: cur.points.slice(0, Math.max(2, Math.ceil(r.k))) });
      else if (cur.type === 'text') shown.push({ ...cur, text: (cur.text || '').slice(0, Math.ceil(r.k)) });
    }
    window.__satReplayObjs = shown;
    renderBoard();
  }
  r.raf = requestAnimationFrame(replayTick);
}
function startReplay(share = false, speed) {
  const list = store.objects.filter(o => o.type !== 'pin');
  if (!list.length) { toast('Nothing on the board to replay yet'); return; }
  stopReplay();
  store.replay = { list, i: 0, k: 0, gap: 0, end: 0, paused: false, speed: speed || store.replaySpeed };
  $('rpPause').textContent = '⏸';
  $('replayBar').classList.add('show');
  store.replay.raf = requestAnimationFrame(replayTick);
  if (share) emit('replay:share', { speed: store.replay.speed });
}
function stopReplay() {
  if (!store.replay && !window.__satReplayObjs) return;
  if (store.replay) cancelAnimationFrame(store.replay.raf);
  store.replay = null; window.__satReplayObjs = null;
  $('replayBar').classList.remove('show');
  renderBoard();
}

/* ---- Shared / Local Timer ---- */
let timer = { state: 'idle', left: 0, endAt: 0, dur: 0 }, tpMinutes = 10, timerTick = null;
const fmtTime = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const timerLeft = () => timer.state === 'run' ? timer.endAt - Date.now() : timer.left;
const timerWire = () => ({ state: timer.state, left: Math.max(0, timerLeft()), dur: timer.dur });

function paintTimer() {
  const bar = $('timerBar'), txt = $('timerText'), tg = $('timerToggle');
  bar.classList.toggle('up', timer.state === 'up');
  bar.classList.toggle('paused', timer.state === 'pause');
  txt.textContent = timer.state === 'idle' ? 'Timer' : timer.state === 'up' ? "Time's up" : fmtTime(timerLeft());
  tg.style.display = (timer.state === 'run' || timer.state === 'pause') ? '' : 'none';
  tg.innerHTML = timer.state === 'pause'
    ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z"/></svg>'
    : '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5.5" width="4" height="13" rx="1.2"/><rect x="13.5" y="5.5" width="4" height="13" rx="1.2"/></svg>';
  tg.title = timer.state === 'pause' ? 'Resume for everyone' : 'Pause for everyone';
  $('tpStart').textContent = timer.state === 'idle' ? 'Start for everyone' : 'Restart with this time';
  $('tpReset').style.display = timer.state === 'idle' ? 'none' : '';
  $('tpMin').textContent = `${tpMinutes} min`;
}

function beep() {
  if (store.settings.timerSound === false) return;
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.28, 0.56].forEach(t0 => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, ac.currentTime + t0);
      g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t0 + 0.22);
      o.start(ac.currentTime + t0); o.stop(ac.currentTime + t0 + 0.25);
    });
  } catch (e) { logError('timerBeep', e); }
}

function runTimerLoop() {
  clearInterval(timerTick);
  if (timer.state === 'run') timerTick = setInterval(() => {
    if (timer.state === 'run' && timer.endAt - Date.now() <= 0) {
      timer = { ...timer, state: 'up', left: 0 }; clearInterval(timerTick); beep();
    }
    paintTimer();
  }, 250);
  paintTimer();
}
function setTimer(next, send = true) {
  timer = next; runTimerLoop();
  if (send) emit('timer:send', timerWire());
}
function recvTimer(p) {
  const left = Number(p.left) || 0;
  timer = { state: p.state, left, dur: p.dur, endAt: Date.now() + left };
  runTimerLoop();
}

/* ---- Drawer, Menus, Settings & Keys Help ---- */
const sideDrawer = $('sideDrawer'), moreMenu = $('moreMenu');
const views = { formulas: $('viewFormulas'), desmos: $('viewDesmos'), photos: $('viewPhotos') };
const subBtns = { formulas: $('subTabFormulas'), desmos: $('subTabDesmos'), photos: $('subTabPhotos') };
let activeDrawerTab = null;

function openDrawerTab(tab) {
  if (sideDrawer.classList.contains('show') && activeDrawerTab === tab) { closeDrawer(); return; }
  activeDrawerTab = tab; sideDrawer.classList.add('show');
  Object.keys(views).forEach(k => { views[k].style.display = k === tab ? 'flex' : 'none'; subBtns[k].classList.toggle('active', k === tab); });
  $('tabFormulasBtn').classList.toggle('active', tab === 'formulas');
  $('tabDesmosBtn').classList.toggle('active', tab === 'desmos');
}
function closeDrawer() {
  sideDrawer.classList.remove('show'); activeDrawerTab = null;
  $('tabFormulasBtn').classList.remove('active');
  $('tabDesmosBtn').classList.remove('active');
}

function closeMenus() {
  ['moreMenu', 'personMenu', 'timerPop'].forEach(id => $(id).classList.remove('show'));
  $('moreBtn').classList.remove('active');
}
function placeMenu(menu, anchor, alignRight) {
  const r = anchor.getBoundingClientRect();
  menu.classList.add('show');
  const w = menu.offsetWidth;
  menu.style.top = (r.bottom + 10) + 'px';
  menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, alignRight ? r.right - w : r.left)) + 'px';
  menu.style.right = 'auto';
}

function openPersonMenu(cid, anchor) {
  const pm = $('personMenu');
  const name = ($('roomNameInput') && $('roomNameInput').value) || 'Friend';
  const color = store.settings.myColor || PEOPLE_COLORS[0];
  if (cid === store.clientId) {
    pm.innerHTML = `<div class="mi" style="cursor:default"><span class="av sm" style="background:${color}">${escHtml(initial(name))}</span><b>${escHtml(name)}</b><span class="mut">you</span></div><span class="menu-sep"></span>
      <button class="mi" data-act="color">Change my colour or name</button>`;
  } else {
    const p = store.people[cid] || {}, fol = store.following && store.following.cid === cid;
    pm.innerHTML = `<div class="mi" style="cursor:default"><span class="av sm" style="background:${p.color}">${escHtml(initial(p.name))}</span><b>${escHtml(p.name)}</b></div><span class="menu-sep"></span>
      <button class="mi" data-act="follow">${fol ? 'Stop following' : 'Follow ' + escHtml(p.name)}</button>
      <button class="mi" data-act="goto">Go to them once</button>`;
  }
  pm.querySelectorAll('[data-act]').forEach(b => {
    b.onclick = () => {
      closeMenus();
      if (b.dataset.act === 'color') openSettings('inks');
      else if (b.dataset.act === 'follow' && store.roomsModule) {
        if (store.following && store.following.cid === cid) store.roomsModule.stopFollow();
        else store.roomsModule.startFollow(cid);
      } else if (b.dataset.act === 'goto' && store.roomsModule) {
        store.roomsModule.goToPerson(cid);
      }
    };
  });
  placeMenu(pm, anchor, true);
}

function confirmBox(title, text, okLabel, fn) {
  $('confirmTitle').textContent = title; $('confirmText').textContent = text; $('confirmOk').textContent = okLabel;
  const bd = $('confirmBackdrop'); bd.classList.add('show');
  const close = () => bd.classList.remove('show');
  $('confirmCancel').onclick = close; bd.onclick = (e) => { if (e.target === bd) close(); };
  $('confirmOk').onclick = () => { close(); fn(); };
  setTimeout(() => $('confirmCancel').focus(), 0);
}

/* ---- Shortcuts & Tips ---- */
const keyName = (code) => String(code || '').replace(/^Key/, '').replace(/^Digit/, '');
function paintKeyHints() {
  const kb = store.settings.keybinds;
  document.querySelectorAll('.kc[data-kb]').forEach(el => { const c = kb[el.dataset.kb]; el.textContent = c ? keyName(c) : ''; });
}

const TIPS = {
  pen: [
    { id: 'scribble', when: () => store.settings.scribbleErase !== false, title: 'Scribble to erase', text: 'Scratch back and forth over your ink. It fades as you go.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="d-fade" d="M8 30c8-14 16-14 24-4s14 8 24-10" stroke="#2E6FB0" stroke-width="2.4"/><path class="d-draw" style="--len:150" d="M12 38l6-26 6 26 6-26 6 26 6-26 6 26" stroke="#D93A3A" stroke-width="2.2"/></svg>' },
    { id: 'snap', title: 'Hold still to snap', text: 'Draw a rough line, circle, triangle or 4-sided shape and keep still at the end.',
      demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="d-rough" d="M12 38c5-9 11-20 19-29 5 8 12 18 21 29-13 2-27 1-40 0z" stroke="#2E6FB0" stroke-width="2.2"/><path class="d-clean" d="M12 38L31 9l21 29z" stroke="#2E6FB0" stroke-width="2.2"/><circle class="d-hold" cx="52" cy="38" r="5" stroke="#D93A3A" stroke-width="2"/></svg>' }
  ],
  select: [{ id: 'select', title: 'Loop to select', text: 'Draw a loop around ink. Then drag it, or Duplicate / Copy / Delete.',
    demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round"><path d="M22 24c4-4 8 4 12 0s8 0 8 0" stroke="#2E6FB0" stroke-width="2.4"/><path class="d-draw" style="--len:140" d="M12 24c0-13 40-15 41 0s-40 13-41 0" stroke="#D93A3A" stroke-width="2" stroke-dasharray="4 3"/></svg>' }],
  cursor: [{ id: 'hand', title: 'Move the board', text: 'Drag to move. Faster: hold Space and drag with any tool.',
    demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none"><g class="d-pan"><path d="M0 12h90M0 24h90M0 36h90M12 0v70M24 0v70M36 0v70M48 0v70M60 0v70M72 0v70" stroke="#E2D3BF" stroke-width="1"/><path d="M30 30c4-8 10-8 14 0" stroke="#2E6FB0" stroke-width="2.4" stroke-linecap="round"/></g></svg>' }],
  eraser: [{ id: 'eraser', title: 'Your ink only', text: "The eraser never touches other people's ink.",
    demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round"><path class="d-fade" d="M8 18c10-6 18 6 28 0" stroke="#2E6FB0" stroke-width="2.4"/><path d="M28 34c10-6 18 6 28 0" stroke="#D93A3A" stroke-width="2.4"/></svg>' }],
  text: [{ id: 'text', title: 'Type math', text: 'x^2 → x², sqrt(3) → √3, 3/4 → fraction. 17*23= then Enter writes the answer.',
    demo: '<svg width="64" height="48" viewBox="0 0 64 48"><text class="d-type" x="10" y="31" font-family="Fredoka" font-size="15" font-weight="600" fill="#2B1A12">x^2+1</text><text class="d-typed" x="12" y="31" font-family="Fredoka" font-size="17" font-weight="600" fill="#2B1A12">x²+1</text></svg>' }],
  laser: [{ id: 'laser', title: 'Point, don’t draw', text: 'Everyone in the room sees the laser. It fades by itself.',
    demo: '<svg width="64" height="48" viewBox="0 0 64 48"><g class="d-dot"><circle cx="32" cy="24" r="9" fill="#D93A3A" opacity=".18"/><circle cx="32" cy="24" r="4.5" fill="#D93A3A"/></g></svg>' }],
  highlighter: [{ id: 'marker', title: 'Mark what matters', text: 'Highlight numbers in the question or a step in your working.',
    demo: '<svg width="64" height="48" viewBox="0 0 64 48" fill="none" stroke-linecap="round"><path class="d-draw" style="--len:50" d="M8 26h46" stroke="#FFD34D" stroke-width="10" opacity=".7"/><text x="9" y="30" font-family="Fredoka" font-size="12" font-weight="500" fill="#2B1A12">x = 565π/6</text></svg>' }]
};
const TIP_KEY = 'tiramisu_tips_v1';
let tipSeen = {}; try { tipSeen = JSON.parse(localStorage.getItem(TIP_KEY) || '{}'); } catch {}
let tipTimer = null, tipShown = null;
const saveTips = () => { try { localStorage.setItem(TIP_KEY, JSON.stringify(tipSeen)); } catch {} };
function hideTip() { const b = $('tipBox'); if (b) b.classList.remove('show'); tipShown = null; clearTimeout(tipTimer); }
function maybeTip(t) {
  hideTip();
  if (document.body.classList.contains('zen-active')) return;
  const list = (TIPS[t] || []).filter(x => (!x.when || x.when()) && (tipSeen[x.id] || 0) < 2);
  if (!list.length) return;
  const tip = list[0], anchor = document.querySelector(`#mainToolbar [data-tool="${t}"]`);
  if (!anchor) return;
  tipSeen[tip.id] = (tipSeen[tip.id] || 0) + 1; saveTips();
  const box = $('tipBox');
  $('tipDemo').innerHTML = tip.demo; $('tipTitle').textContent = tip.title; $('tipText').textContent = tip.text;
  $('tipCount').textContent = tipSeen[tip.id] >= 2 ? 'Last time you’ll see this' : 'Shows once more, then never';
  $('tipOk').onclick = () => { tipSeen[tip.id] = 2; saveTips(); hideTip(); };
  const r = anchor.getBoundingClientRect(), w = 320;
  const x = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - 44));
  const tray = $('inkStyleBar'), topY = (tray && tray.classList.contains('show')) ? Math.min(r.top, tray.getBoundingClientRect().top) : r.top;
  box.style.left = x + 'px'; box.style.top = 'auto'; box.style.bottom = (window.innerHeight - topY + 14) + 'px';
  box.style.setProperty('--tail', Math.max(16, Math.min(w - 30, r.left + r.width / 2 - x - 7)) + 'px');
  requestAnimationFrame(() => box.classList.add('show'));
  tipShown = tip.id; tipTimer = setTimeout(hideTip, 9000);
}

let keysHelpHeldAt = 0;
function openKeysHelp() {
  const kb = store.settings.keybinds, K = (c) => `<kbd>${keyName(c)}</kbd>`;
  const SV = (d) => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const li = (ic, name, desc, key) => `<div class="kh-li"><span class="pg">${ic}</span><span><b>${name}</b>${desc ? `<em>${desc}</em>` : ''}</span>${key || '<span></span>'}</div>`;
  const panWith = Number(store.settings.panButton) === 1 ? 'middle-drag' : 'right-drag';
  $('keysHelpBody').innerHTML = `
    <div><h4>Tools</h4>
      ${li(SV('<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/><path d="M14 7l3.5 3.5"/>'), 'Pen', 'Write and draw', K(kb.pen))}
      ${li(SV('<path d="M9.5 14.5L7 20h4.5l1.5-2.5"/><path d="M9 14l8-10 4 3.2-8 10z"/>'), 'Marker', 'Highlight the question or your working', K(kb.highlighter))}
      ${li(SV('<path d="M4.5 15.5l9-9 6 6-6.5 6.5H8.5z"/><path d="M10 9.5l6 6M13 19h7"/>'), 'Eraser', 'Only erases your own ink', K(kb.eraser))}
      ${li(SV('<path d="M5.5 12.5c-.6-4.6 3-8 7.3-8s7.2 3 7.2 6.6-3.4 6.4-7.4 6.4c-1.5 0-2.7-.3-3.6-.8"/><path d="M8.8 16.7l-2.3 3.3"/>'), 'Select', 'Loop around ink to move, copy or delete it', K(kb.select))}
      ${li(SV('<path d="M8 12V6a1.5 1.5 0 013 0v5M11 11V4.5a1.5 1.5 0 013 0V11M14 11V6.5a1.5 1.5 0 013 0V15c0 3.5-2.6 6-6 6-2.6 0-4.3-1.3-5.4-3.4L4 14.6a1.5 1.5 0 012.6-1.5L8 15"/>'), 'Hand', 'Move the board, use Desmos and windows', K(kb.cursor))}
      ${li(SV('<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>'), 'Text', 'Type math: x^2, sqrt(3), 3/4, pi', K(kb.text))}
      ${li('<svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#D93A3A"/></svg>', 'Laser', 'Point for everyone; it fades', K(kb.laser))}
    </div>
    <div><h4>Gestures</h4>
      ${li('✏️', 'Scribble to erase', 'Scratch back and forth over your ink with the pen.' + (store.settings.scribbleErase === false ? ' (Off in Settings)' : ''), '')}
      ${li('📐', 'Hold still to snap', 'Draw a rough line, circle, triangle, or quad and hold still at the end.', '')}
      ${li('😀', 'Press & hold to react', 'Hold still on empty board to open reactions and "I’m lost here".', '')}
      ${li('✋', 'Space + drag moves board', `Or ${panWith}. Ctrl + scroll or pinch zooms.`, '')}
      <div class="kh-math"><span>Math in text:</span><span><code>x^2</code> power</span><span><code>sqrt(3)</code> root</span><span><code>3/4</code> fraction</span><span><code>pi theta deg</code> π θ °</span><span><code>17*23=</code> Enter → answer</span></div>
    </div>
    <div><h4>Everywhere</h4>
      ${li('✓', 'Check answer', 'After picking a letter', '<kbd>Enter</kbd>')}
      ${li('𝑓', 'Formulas', 'Cards for this question', K(kb.formulas))}
      ${li('📈', 'Desmos', 'Graphing calculator', K(kb.desmos))}
      ${li('⏱', 'Timer', '', K(kb.timer))}
      ${li('😊', 'React', 'Then 1–9 for first nine', K(kb.react))}
      ${li('👁', 'Zen mode', 'Hide everything but board', K(kb.zen))}
      ${li('↩', 'Undo / redo', 'Only your own changes', '<span><kbd>Ctrl Z</kbd> <kbd>Ctrl Y</kbd></span>')}
      ${li('⧉', 'Copy / paste / del', 'With ink selected', '<span><kbd>Ctrl C</kbd> <kbd>Ctrl V</kbd> <kbd>Del</kbd></span>')}
    </div>`;
  $('keysHelpSub').innerHTML = 'Everything Tiramisu can do, on one sheet. Hold <kbd>?</kbd> to peek, let go to close.';
  $('keysHelpFoot').innerHTML = '<span>Menu has replay, save as picture, background, board files, settings.</span><span>Keys can be changed in Settings → Shortcuts.</span>';
  $('keysHelp').classList.add('show');
}
function keysHelpDown() {
  const el = $('keysHelp');
  if (el.classList.contains('show')) { el.classList.remove('show'); keysHelpHeldAt = 0; return; }
  openKeysHelp(); keysHelpHeldAt = Date.now();
}
function keysHelpUp() {
  if (keysHelpHeldAt && Date.now() - keysHelpHeldAt > 400) $('keysHelp').classList.remove('show');
  keysHelpHeldAt = 0;
}

/* ---- Settings UI ---- */
let listeningKeybind = null, quickSlot = 0;
const KEY_LABELS = {
  cursor: 'Hand', select: 'Select', pen: 'Pen', highlighter: 'Highlighter',
  laser: 'Laser', eraser: 'Eraser', text: 'Text', zen: 'Zen mode',
  formulas: 'Formulas', desmos: 'Desmos', photos: 'Photos', timer: 'Timer', react: 'Reactions'
};
const EMOJI_BANK = '🤯 🔥 👏 😂 🤔 😭 💀 ❤️ 👍 👎 🙌 💯 ✅ ❌ ⭐ 🎉 😮 😅 🥲 😎 🤓 🧐 😴 🙃 😬 🤝 👀 💡 ⚡ 🚀 🧠 📐 📏 ✏️ 🍰 ☕ 🐢 🐇 🎯 🏆 🫠 🥳 😤 😳 🤡 👻 🙏 💪 ✨ 🌀 ➕ ➖ ✖️ ➗ ❓ ❗ 💤 🔁 ⏰ 🫡'.split(' ');

function renderMyColorSwatches() {
  const myC = store.settings.myColor || PEOPLE_COLORS[0];
  const taken = Object.values(store.people).filter(p => p.cid !== store.clientId && (p.presence || Date.now() - p.t < 30000));
  $('setMyColorMount').innerHTML = PEOPLE_COLORS.map(c => {
    const who = taken.find(p => (p.color || '').toLowerCase() === c.toLowerCase());
    const onC = myC.toLowerCase() === c.toLowerCase();
    return `<button class="sw ${onC ? 'on' : ''} ${who ? 'taken' : ''}" data-c="${c}" style="background:${c}" title="${who ? escHtml(who.name) + ' has this one' : onC ? 'Your colour' : 'Use this colour'}">${who ? `<span class="av" style="background:${c}">${escHtml(initial(who.name))}</span>` : ''}</button>`;
  }).join('');
  $('setMyColorMount').querySelectorAll('.sw').forEach(b => {
    b.onclick = () => {
      if (b.classList.contains('taken')) { toast(b.title); return; }
      const old = store.settings.myColor || PEOPLE_COLORS[0];
      store.settings.myColor = b.dataset.c; store.settings.myColorPicked = true; saveSettings();
      if (String(store.inkColor).toLowerCase() === old.toLowerCase()) store.inkColor = store.settings.myColor;
      renderMyColorSwatches(); renderColorPalette(); renderCursorPicker(); setTool(store.tool, store.shapeType);
      if (store.roomsModule) { store.roomsModule.renderPeople(); store.roomsModule.hello(); }
    };
  });
}

function renderExtraInks() {
  const m = $('setColorsMount');
  m.innerHTML = store.settings.colors.map((c, i) => `<label class="sw" style="background:${c}" title="Tap to change"><input type="color" value="${c}" data-i="${i}" /></label>`).join('')
    + (store.settings.colors.length < 6 ? '<button class="sw sw-add" id="addInkBtn" title="Add an ink">+</button>' : '')
    + (store.settings.colors.length > 1 ? '<button class="tbtn" id="removeInkBtn">Remove last</button>' : '');
  m.querySelectorAll('input[type=color]').forEach(inp => {
    inp.oninput = (e) => { inp.parentElement.style.background = e.target.value; };
    inp.onchange = (e) => {
      const i = Number(inp.dataset.i), was = store.settings.colors[i];
      store.settings.colors[i] = e.target.value;
      if (String(store.inkColor).toLowerCase() === String(was).toLowerCase()) store.inkColor = e.target.value;
      saveSettings(); renderColorPalette(); renderExtraInks();
    };
  });
  if ($('addInkBtn')) $('addInkBtn').onclick = () => { store.settings.colors.push('#2A1D16'); saveSettings(); renderExtraInks(); renderColorPalette(); };
  if ($('removeInkBtn')) $('removeInkBtn').onclick = () => { store.settings.colors.pop(); saveSettings(); renderExtraInks(); renderColorPalette(); };
}

function renderCursorPicker() {
  const m = $('setCursorMount'); if (!m) return;
  const curColor = store.settings.myColor || PEOPLE_COLORS[0];
  m.innerHTML = CURSOR_STYLES.map(([k, label]) => `<button class="curpick ${k === myCursorStyle() ? 'on' : ''}" data-k="${k}" title="${label}"><span>${cursorSvg(k, curColor, (k === 'pusheen' || k === 'korilakkuma') ? 40 : 34)}</span><small>${label}</small></button>`).join('');
  m.querySelectorAll('.curpick').forEach(b => {
    b.onclick = () => {
      store.settings.cursorStyle = b.dataset.k; saveSettings(); renderCursorPicker(); setTool(store.tool, store.shapeType);
      if (store.roomChannel && store.lastCurWire) emit('cursor:move', { ...store.lastCurWire, cs: store.settings.cursorStyle, laserActive: false, big: false });
    };
  });
}

function putQuick(emoji) {
  if (!emoji) return;
  if (quickSlot >= store.settings.quick.length) {
    if (store.settings.quick.length >= 40) { toast('Up to 40 reactions'); return; }
    store.settings.quick.push(emoji); quickSlot = store.settings.quick.length;
  } else {
    store.settings.quick[quickSlot] = emoji; quickSlot = store.settings.quick.length;
  }
  saveSettings(); renderQuickEditor(); renderPickerQuick();
}

function renderQuickEditor() {
  if (quickSlot > store.settings.quick.length) quickSlot = store.settings.quick.length;
  const m = $('setQuickMount');
  m.innerHTML = store.settings.quick.map((e, i) => `<button class="qslot ${i === quickSlot ? 'on' : ''}" data-i="${i}">${e}${i === quickSlot && store.settings.quick.length > 1 ? '<span class="x" data-del="' + i + '">✕</span>' : ''}</button>`).join('')
    + (store.settings.quick.length < 40 ? `<button class="qslot add ${quickSlot >= store.settings.quick.length ? 'on' : ''}" data-i="${store.settings.quick.length}">+</button>` : '');
  m.querySelectorAll('.qslot').forEach(b => {
    b.onclick = (ev) => {
      const del = ev.target.closest('[data-del]');
      if (del) { store.settings.quick.splice(Number(del.dataset.del), 1); quickSlot = store.settings.quick.length; saveSettings(); renderQuickEditor(); renderPickerQuick(); return; }
      quickSlot = Number(b.dataset.i); renderQuickEditor();
    };
  });
  $('setQuickCount').textContent = `${store.settings.quick.length} / 40`;
  $('setEmojiGrid').innerHTML = EMOJI_BANK.map(e => `<button data-e="${e}">${e}</button>`).join('');
  $('setEmojiGrid').querySelectorAll('button').forEach(b => { b.onclick = () => putQuick(b.dataset.e); });
}

function populateSettingsUI() {
  const s = store.settings;
  $('setSmartPass').checked = !!s.smartPass;
  $('setPanButton').value = String(s.panButton);
  $('setWheelMode').value = s.wheelMode;
  $('setZoomSpeed').value = s.zoomSpeed; $('zoomSpeedLabel').textContent = s.zoomSpeed;
  $('setStylusOnly').checked = !!s.stylusOnly;
  $('setDefaultTool').value = s.defaultTool;
  $('setDefaultGrid').value = s.defaultGrid;
  $('setSnapDelay').value = s.snapDelay; $('snapDelayLabel').textContent = s.snapDelay;
  $('setLaserFade').value = s.laserFade; $('laserFadeLabel').textContent = s.laserFade;
  $('setTextSize').value = s.textSize; $('textSizeLabel').textContent = s.textSize;
  $('setDesmosAngles').value = s.desmosAngles;
  $('setZenProj').checked = !!s.zenProj;
  $('setPasteTarget').value = s.pasteTarget;
  $('setSbUrl').value = s.sbUrl || '';
  $('setSbKey').value = s.sbKey || '';
  $('setNameInput').value = $('roomNameInput').value || 'Friend';
  $('setHoldReact').checked = s.holdReact !== false;
  $('setTimerSound').checked = s.timerSound !== false;
  $('setTapUndo').checked = s.tapUndo !== false;
  $('setScribbleErase').checked = s.scribbleErase !== false;
  $('errorCountLabel').textContent = String(getErrors().length);

  renderMyColorSwatches(); renderExtraInks(); renderQuickEditor(); renderCursorPicker();
  if (store.roomsModule) store.roomsModule.renderStickerSettings();

  const km = $('keybindsMount');
  km.innerHTML = Object.entries(s.keybinds).map(([act, code]) => `<div class="set-row"><span>${KEY_LABELS[act] || act}</span><button class="keybind-btn" data-act="${act}">${keyName(code)}</button></div>`).join('');
  km.querySelectorAll('.keybind-btn').forEach(b => {
    b.onclick = () => { km.querySelectorAll('.keybind-btn').forEach(x => x.classList.remove('listening')); b.classList.add('listening'); b.textContent = 'Press a key'; listeningKeybind = b.dataset.act; };
  });
}

const TAB_TITLES = { inks: 'Inks', pen: 'Pen & touch', board: 'Board', keys: 'Shortcuts', room: 'Room & Diagnostics', react: 'Reactions' };
function showSettingsTab(t) {
  document.querySelectorAll('.snav').forEach(b => b.classList.toggle('on', b.dataset.stab === t));
  document.querySelectorAll('.spane').forEach(p => p.classList.toggle('on', p.dataset.spane === t));
  $('settingsTabTitle').textContent = TAB_TITLES[t] || 'Settings';
  if (t === 'room' || t === 'react') ensureRooms().then(m => { if (m && t === 'react') m.renderStickerSettings(); });
}
function openSettings(tab = 'inks') {
  closeMenus(); populateSettingsUI(); showSettingsTab(tab); $('settingsBackdrop').classList.add('show');
}

function toggleZen() {
  store.zenOn = !store.zenOn;
  document.body.classList.toggle('zen-active', store.zenOn);
  if (store.desmosCalc && store.settings.zenProj) store.desmosCalc.updateSettings({ projectorMode: store.zenOn });
}

/* ---- Main Event Wiring & Boot ---- */
function wireUI() {
  $('buildTag').textContent = BUILD_VERSION;

  on('settings:saved', paintKeyHints);
  on('cam:moved', repositionFx);
  on('react:open', ({ x, y }) => openPicker(x, y));
  on('react:remote', (p) => {
    floatEmoji(p.wx, p.wy, p.emoji, p.name);
    if (p.emoji === '❓') toast(`❓ ${p.name} is lost here`);
  });
  on('pin:open', ({ pin, x, y }) => openPinMenu(pin, x, y));
  on('celebrate', ({ kind, who, n }) => celebrate(kind, who, n));
  on('replay:stop', stopReplay);
  on('replay:remote', (p) => { toast(`▶ ${p.name} is replaying the explanation`); startReplay(false, p.speed); });
  on('timer:remote', recvTimer);
  on('timer:req', () => { if (timer.state !== 'idle') emit('timer:send', timerWire()); });
  on('text:commit', commitText);
  on('menus:close', closeMenus);
  on('person:menu', ({ cid, anchor }) => openPersonMenu(cid, anchor));
  on('fx:anchor', ({ el, wx, wy, ox, oy }) => anchorFx(el, wx, wy, ox, oy));

  // Toolbars & Drawers
  document.querySelectorAll('.toolbar-top .tbtn[data-tool]').forEach(b => {
    b.onclick = () => { setTool(b.dataset.tool); maybeTip(b.dataset.tool); };
  });
  $('boardCanvas').addEventListener('pointerdown', () => { if (tipShown) setTimeout(hideTip, 1200); });
  document.querySelectorAll('#inkStyleBar .tbtn[data-width]').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('#inkStyleBar .tbtn[data-width]').forEach(x => x.classList.remove('active'));
      b.classList.add('active'); store.inkWidth = parseFloat(b.dataset.width);
    };
  });
  $('snapBtn').onclick = () => { store.snapOn = !store.snapOn; $('snapBtn').classList.toggle('active', store.snapOn); };

  const shapesMenu = $('shapesMenu');
  $('shapesBtn').onclick = (e) => { e.stopPropagation(); shapesMenu.classList.toggle('show'); };
  window.addEventListener('click', () => shapesMenu.classList.remove('show'));
  shapesMenu.querySelectorAll('button[data-shape]').forEach(b => { b.onclick = () => { setTool('shape', b.dataset.shape); shapesMenu.classList.remove('show'); }; });
  shapesMenu.querySelectorAll('button[data-stamp]').forEach(b => {
    b.onclick = () => {
      shapesMenu.classList.remove('show'); pushUndo();
      const c = screenToWorld(window.innerWidth * 0.65, window.innerHeight * 0.5), id = newId();
      store.objects.push({ id, own: store.clientId, type: 'stamp', kind: b.dataset.stamp, x: c.x - 85, y: c.y - 70, w: 170, h: 140, color: store.inkColor });
      store.selectedId = id; setTool('select'); renderBoard(); emit('board:save'); emit('board:broadcast');
    };
  });

  $('gridBtn').onclick = () => {
    const list = ['grid-dot', 'grid-square', 'grid-none'];
    const cur = list.findIndex(g => $('boardStage').classList.contains(g));
    const nxt = list[(cur + 1) % list.length];
    applyGrid(nxt); store.settings.defaultGrid = nxt; saveSettings();
  };

  $('tabFormulasBtn').onclick = () => openDrawerTab('formulas');
  $('tabDesmosBtn').onclick = () => { if (!$('desmosBoardWidget')) spawnDesmosOnBoard(); else openDrawerTab('desmos'); };
  $('tabPhotosBtn').onclick = () => openDrawerTab('photos');
  Object.keys(subBtns).forEach(k => { subBtns[k].onclick = () => openDrawerTab(k); });
  $('closeDrawerBtn').onclick = closeDrawer;

  $('zenBtn').onclick = toggleZen;
  $('exitZenBtn').onclick = toggleZen;

  $('moreBtn').onclick = (e) => { e.stopPropagation(); const open = !moreMenu.classList.contains('show'); closeMenus(); if (open) { moreMenu.classList.add('show'); $('moreBtn').classList.add('active'); } };
  moreMenu.addEventListener('click', (e) => { if (e.target.closest('.mi')) setTimeout(closeMenus, 0); });
  window.addEventListener('pointerdown', (e) => {
    if (!(e.target.closest && e.target.closest('.menu, #moreBtn, #timerBtn, .av, #shapesBtn, #shapesMenu'))) closeMenus();
    if (picker.classList.contains('show') && !picker.contains(e.target) && e.target.id !== 'reactBtn') closePicker();
    if (pinMenu.classList.contains('show') && !pinMenu.contains(e.target)) pinMenu.classList.remove('show');
  }, true);

  $('clearMineBtn').onclick = () => {
    if (!store.objects.some(o => o.own === store.clientId)) { toast('You have no ink on this question'); return; }
    pushUndo(); store.objects = store.objects.filter(o => o.own !== store.clientId);
    clearSel(); renderBoard(); emit('board:save'); emit('board:broadcast');
  };
  $('clearAllBtn').onclick = () => {
    if (!store.objects.length) { toast('The board is already empty'); return; }
    confirmBox('Clear the whole board?', "Everyone's ink, text and shapes on this question. You can undo it.", 'Clear all', () => {
      pushUndo(); store.objects = []; clearSel(); renderBoard(); emit('board:save'); emit('board:broadcast');
    });
  };

  // Timer
  $('timerBtn').onclick = (e) => {
    e.stopPropagation();
    const pop = $('timerPop'), open = !pop.classList.contains('show'); closeMenus();
    if (timer.state === 'up') { setTimer({ state: 'idle', left: 0, dur: 0, endAt: 0 }); return; }
    if (open) {
      paintTimer(); placeMenu(pop, $('timerBar'), false);
      const r = $('timerBar').getBoundingClientRect();
      pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
    }
  };
  $('timerToggle').onclick = (e) => {
    e.stopPropagation();
    if (timer.state === 'run') setTimer({ ...timer, state: 'pause', left: timerLeft() });
    else if (timer.state === 'pause') setTimer({ ...timer, state: 'run', endAt: Date.now() + timer.left });
  };
  $('timerPop').querySelectorAll('[data-min]').forEach(b => { b.onclick = () => { tpMinutes = Number(b.dataset.min); paintTimer(); }; });
  $('tpLess').onclick = () => { tpMinutes = Math.max(1, tpMinutes - 1); paintTimer(); };
  $('tpMore').onclick = () => { tpMinutes = Math.min(180, tpMinutes + 1); paintTimer(); };
  $('tpStart').onclick = () => { const ms = tpMinutes * 60000; setTimer({ state: 'run', left: ms, dur: ms, endAt: Date.now() + ms }); closeMenus(); };
  $('tpReset').onclick = () => { setTimer({ state: 'idle', left: 0, dur: 0, endAt: 0 }); closeMenus(); };

  // Reactions & Pins & Replay
  $('boardStage').addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') lastBoardPtr = { x: e.clientX, y: e.clientY }; }, { passive: true });
  $('reactBtn').onclick = () => openPicker(lastBoardPtr.x, lastBoardPtr.y);
  picker.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    e.stopPropagation(); if (!pickerAt) return closePicker();
    if (b.dataset.lost) addLostPin(pickerAt);
    else if (b.dataset.stk != null && store.roomsModule) {
      const st = (store.settings.stickers || [])[Number(b.dataset.stk)];
      if (st) store.roomsModule.sendSticker(pickerAt, st);
    } else if (b.dataset.r) sendReaction(pickerAt, b.dataset.r);
    closePicker();
  });
  $('pinCloseBtn').onclick = () => pinMenu.classList.remove('show');
  $('pinDoneBtn').onclick = () => {
    const pin = pinMenuFor; pinMenu.classList.remove('show'); if (!pin) return;
    pushUndo(); store.objects = store.objects.filter(o => o.id !== pin.id);
    renderBoard(); emit('board:save'); emit('board:broadcast');
    sendReaction({ x: pin.x, y: pin.y }, '✅');
  };
  $('replayBtn').onclick = () => startReplay(false);
  $('rpStop').onclick = stopReplay;
  $('rpPause').onclick = (e) => { if (!store.replay) return; store.replay.paused = !store.replay.paused; e.target.textContent = store.replay.paused ? '▶' : '⏸'; };
  $('rpSpeed').onclick = (e) => {
    store.replaySpeed = store.replaySpeed === 1 ? 2 : store.replaySpeed === 2 ? 4 : 1;
    if (store.replay) store.replay.speed = store.replaySpeed;
    e.target.textContent = store.replaySpeed + '×';
  };
  $('rpShare').onclick = () => { if (!store.roomChannel) { toast('Join a room to replay for everyone'); return; } startReplay(true); };

  // Settings modal
  document.querySelectorAll('.snav').forEach(b => { b.onclick = () => showSettingsTab(b.dataset.stab); });
  $('openSettingsBtn').onclick = () => openSettings('inks');
  $('closeSettingsBtn').onclick = () => { listeningKeybind = null; $('settingsBackdrop').classList.remove('show'); };
  $('settingsBackdrop').onclick = (e) => { if (e.target.id === 'settingsBackdrop') { listeningKeybind = null; $('settingsBackdrop').classList.remove('show'); } };
  ['setSmartPass', 'setStylusOnly', 'setZenProj'].forEach(id => {
    $(id).onchange = () => {
      store.settings.smartPass = $('setSmartPass').checked;
      store.settings.stylusOnly = $('setStylusOnly').checked;
      store.settings.zenProj = $('setZenProj').checked;
      setPanHint(); saveSettings();
    };
  });
  $('setPanButton').onchange = (e) => { store.settings.panButton = Number(e.target.value); setPanHint(); saveSettings(); };
  $('setWheelMode').onchange = (e) => { store.settings.wheelMode = e.target.value; saveSettings(); };
  $('setZoomSpeed').oninput = (e) => { store.settings.zoomSpeed = Number(e.target.value); $('zoomSpeedLabel').textContent = e.target.value; saveSettings(); };
  $('setDefaultTool').onchange = (e) => { store.settings.defaultTool = e.target.value; setTool(e.target.value); saveSettings(); };
  $('setDefaultGrid').onchange = (e) => { store.settings.defaultGrid = e.target.value; applyGrid(e.target.value); saveSettings(); };
  $('setSnapDelay').oninput = (e) => { store.settings.snapDelay = Number(e.target.value); $('snapDelayLabel').textContent = e.target.value; saveSettings(); };
  $('setLaserFade').oninput = (e) => { store.settings.laserFade = Number(e.target.value); $('laserFadeLabel').textContent = e.target.value; saveSettings(); };
  $('setTextSize').oninput = (e) => { store.settings.textSize = Number(e.target.value); $('textSizeLabel').textContent = e.target.value; saveSettings(); };
  $('setDesmosAngles').onchange = (e) => { store.settings.desmosAngles = e.target.value; if (store.desmosCalc) store.desmosCalc.updateSettings({ degreeMode: e.target.value === 'deg' }); saveSettings(); };
  $('setPasteTarget').onchange = (e) => { store.settings.pasteTarget = e.target.value; saveSettings(); };
  $('setHoldReact').onchange = (e) => { store.settings.holdReact = e.target.checked; saveSettings(); };
  $('setTimerSound').onchange = (e) => { store.settings.timerSound = e.target.checked; saveSettings(); };
  $('setTapUndo').onchange = (e) => { store.settings.tapUndo = e.target.checked; saveSettings(); };
  $('setScribbleErase').onchange = (e) => { store.settings.scribbleErase = e.target.checked; saveSettings(); };
  $('setEmojiAny').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const v = e.target.value.trim(); if (!v) return;
    const first = (window.Intl && Intl.Segmenter) ? [...new Intl.Segmenter().segment(v)][0].segment : [...v][0];
    putQuick(first); e.target.value = '';
  });
  $('setNameInput').onchange = (e) => {
    const v = e.target.value.trim().slice(0, 24); if (!v) { e.target.value = $('roomNameInput').value || 'Friend'; return; }
    $('roomNameInput').value = v; localStorage.setItem('sat_wb_name', v);
    if (store.roomsModule) { store.roomsModule.renderPeople(); store.roomsModule.hello(); }
  };
  $('copyErrorsBtn').onclick = () => {
    const errs = getErrors();
    const txt = errs.length ? JSON.stringify(errs, null, 2) : 'No errors recorded.';
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => toast(errs.length ? `Copied ${errs.length} errors` : 'No errors to copy')).catch(() => toast(txt));
    else toast(txt);
  };
  $('testSbBtn').onclick = async () => {
    store.settings.sbUrl = $('setSbUrl').value; store.settings.sbKey = $('setSbKey').value; saveSettings();
    const m = await ensureRooms(); if (m) m.initSupabase(false);
  };
  $('resetSettingsBtn').onclick = () => {
    const mc = store.settings.myColor;
    store.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    store.settings.myColor = mc; store.inkColor = mc; saveSettings();
    renderPickerQuick(); populateSettingsUI(); renderColorPalette(); applyGrid(store.settings.defaultGrid);
    toast('Settings reset');
  };

  // Room Modal (lazy-loads rooms.js on first click)
  const openRoomModal = async () => { await ensureRooms(); $('roomBackdrop').classList.add('show'); };
  $('openRoomBtn').onclick = openRoomModal;
  $('settingsRoomBtn').onclick = () => { $('settingsBackdrop').classList.remove('show'); openRoomModal(); };
  $('closeRoomBtn').onclick = () => $('roomBackdrop').classList.remove('show');
  $('roomBackdrop').onclick = (e) => { if (e.target.id === 'roomBackdrop') $('roomBackdrop').classList.remove('show'); };

  // Keys Help
  $('keysHelpBtn').onclick = () => { const el = $('keysHelp'); if (el.classList.contains('show')) el.classList.remove('show'); else openKeysHelp(); };
  $('keysHelpClose').onclick = () => $('keysHelp').classList.remove('show');
  $('keysHelp').addEventListener('pointerdown', (e) => { if (e.target.id === 'keysHelp') e.currentTarget.classList.remove('show'); });

  // Shake-to-point
  const shakeTrail = [], meBig = document.createElement('div');
  meBig.id = 'meBig'; document.body.appendChild(meBig);
  $('boardStage').addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const now = Date.now();
    shakeTrail.push({ x: e.clientX, t: now });
    while (shakeTrail.length && now - shakeTrail[0].t > 550) shakeTrail.shift();
    let flips = 0, dir = 0, legStart = shakeTrail.length ? shakeTrail[0].x : 0, dist = 0;
    for (let i = 1; i < shakeTrail.length; i++) {
      const dx = shakeTrail[i].x - shakeTrail[i - 1].x; dist += Math.abs(dx);
      const d = Math.sign(dx); if (!d) continue;
      if (dir && d !== dir && Math.abs(shakeTrail[i - 1].x - legStart) > 18) { flips++; legStart = shakeTrail[i - 1].x; }
      if (!dir || d !== dir) dir = d;
    }
    const wasBig = now < store.shakeUntil;
    if (flips >= 4 && dist > 500) store.shakeUntil = now + 700;
    const big = now < store.shakeUntil;
    if (big) {
      meBig.innerHTML = cursorSvg(myCursorStyle(), store.settings.myColor || PEOPLE_COLORS[0]);
      meBig.style.left = e.clientX + 'px'; meBig.style.top = e.clientY + 'px';
      meBig.classList.add('on');
    }
    if (big && !wasBig && store.roomChannel) {
      const w = screenToWorld(e.clientX, e.clientY);
      emit('cursor:move', { wx: w.x, wy: w.y, tool: store.tool, laserActive: store.laserActive });
    }
  }, true);
  setInterval(() => {
    if (meBig.classList.contains('on') && Date.now() >= store.shakeUntil) {
      meBig.classList.remove('on');
      if (store.roomChannel && store.lastCurWire) emit('cursor:move', { ...store.lastCurWire, big: false, laserActive: false });
    }
  }, 120);

  // Paste handler
  window.addEventListener('paste', (e) => {
    if (document.activeElement === $('textEditorBox') || document.activeElement.tagName === 'INPUT') return;
    const items = e.clipboardData && e.clipboardData.items; if (!items) return;
    for (const it of items) {
      if (it.type.startsWith('image/')) { e.preventDefault(); const f = it.getAsFile(); if (f) handlePastedFile(f); return; }
    }
    const clip = getClipboardInfo();
    if (clip.boardClip) {
      const txt = e.clipboardData.getData('text/plain');
      if (txt === clip.clipToken || (clip.clipNoSys && !txt)) { e.preventDefault(); pasteClip(); }
    }
  });

  // Global Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    if (listeningKeybind) {
      e.preventDefault(); store.settings.keybinds[listeningKeybind] = e.code; listeningKeybind = null;
      saveSettings(); populateSettingsUI(); toast('Shortcut updated'); return;
    }
    if (document.activeElement === $('textEditorBox')) {
      if (e.code === 'Escape' || (e.code === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); commitText(); }
      return;
    }
    if (e.key === 'Escape' && store.activeWin) { setActiveWin(null); return; }
    let ae = document.activeElement;
    if (ae && ae.closest && ae.closest('.modal-backdrop') && !ae.closest('.modal-backdrop.show')) { ae.blur(); ae = document.body; }
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable ||
      (ae.closest && ae.closest('.board-widget, .dcg-container, .side-drawer, .modal')))) return;

    if (picker.classList.contains('show')) {
      const d = /^Digit([1-9])$/.exec(e.code) || /^Numpad([1-9])$/.exec(e.code);
      if (d) { e.preventDefault(); const r = store.settings.quick[Number(d[1]) - 1]; if (r && pickerAt) sendReaction(pickerAt, r); closePicker(); return; }
      if (e.code === 'Escape' || e.code === store.settings.keybinds.react) { e.preventDefault(); closePicker(); return; }
    }
    if (e.code === store.settings.keybinds.react && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); openPicker(lastBoardPtr.x, lastBoardPtr.y); return;
    }
    if (e.code === 'Space' && !store.spaceHeld) {
      store.spaceHeld = true; $('boardCanvas').classList.remove('pass-through'); $('boardCanvas').style.cursor = 'grab'; return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
    if (e.code === 'Delete' || e.code === 'Backspace') { deleteSel(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
      e.preventDefault(); setTool('select'); clearSel();
      store.multiSel = store.objects.filter(o => o.type !== 'pin').map(o => o.id); renderBoard(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') { e.preventDefault(); duplicateSel(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC' && !e.shiftKey) {
      if (selObjs().length && !(window.getSelection && String(window.getSelection()))) copySel();
      return;
    }
    if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) { e.preventDefault(); if (!e.repeat) keysHelpDown(); return; }
    if (e.code === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !(ae && ae.tagName === 'BUTTON')) {
      e.preventDefault(); $('checkStatusChip').click(); return;
    }
    if (e.key === 'Escape' && $('keysHelp').classList.contains('show')) { $('keysHelp').classList.remove('show'); return; }
    if (e.key === 'Escape' && (store.selectedId || store.multiSel.length)) { clearSel(); renderBoard(); return; }

    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const kb = store.settings.keybinds;
      const keyTool = {
        [kb.cursor]: 'cursor', [kb.select]: 'select', [kb.pen]: 'pen',
        [kb.highlighter]: 'highlighter', [kb.laser]: 'laser', [kb.eraser]: 'eraser', [kb.text]: 'text'
      }[e.code];
      if (keyTool) { if (keyTool !== store.tool) { setTool(keyTool); maybeTip(keyTool); } }
      else if (e.code === kb.zen) toggleZen();
      else if (e.code === kb.formulas) openDrawerTab('formulas');
      else if (e.code === kb.desmos) $('tabDesmosBtn').click();
      else if (e.code === kb.photos) openDrawerTab('photos');
      else if (e.code === kb.timer) $('timerBtn').click();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') { store.spaceHeld = false; setTool(store.tool, store.shapeType); }
    if (e.key === '?' || e.code === 'Slash') keysHelpUp();
  });

  // Expose debug helper
  window.__tiramisu = {
    people: store.people, timer: () => timer, following: () => store.following,
    followers: store.followers, cid: () => store.clientId, objects: () => store.objects,
    peers: () => store.peers, shakeUntil: () => store.shakeUntil,
    spawnCardsOnBoard, getErrors
  };
}

/* ---- Boot ---- */
async function boot() {
  const params = new URLSearchParams(location.search);
  const cfgParam = params.get('cfg');
  if (cfgParam) {
    try {
      const dec = JSON.parse(atob(cfgParam));
      if (dec.u && dec.k) {
        store.settings.sbUrl = dec.u; store.settings.sbKey = dec.k; saveSettings();
        const cleanUrl = location.pathname + (params.get('room') ? `?room=${params.get('room')}` : '');
        history.replaceState({}, '', cleanUrl);
      }
    } catch (e) { logError('boot:cfg', e); }
  }

  const savedName = localStorage.getItem('sat_wb_name') || ('Friend-' + store.clientId.slice(-3));
  $('roomNameInput').value = savedName;
  $('roomNameInput').onchange = (e) => {
    localStorage.setItem('sat_wb_name', e.target.value);
    if (store.roomsModule) { store.roomsModule.renderPeople(); store.roomsModule.hello(); }
  };

  if (!store.settings.myColor) {
    let h = 0; for (const ch of store.clientId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    store.settings.myColor = PEOPLE_COLORS[h % PEOPLE_COLORS.length];
    saveSettings();
  }
  store.inkColor = store.settings.myColor;

  const startRoom = (params.get('room') || localStorage.getItem('sat_wb_active_room') || 'LOCAL').toUpperCase();
  store.activeRoom = startRoom;
  if (startRoom !== 'LOCAL') {
    $('roomCodeInput').value = startRoom;
    $('roomBadgeText').textContent = `Room ${startRoom}`;
  }

  store.cam = homeCam();
  paintKeyHints();
  renderPickerQuick();
  renderColorPalette();
  applyGrid(store.settings.defaultGrid);
  setPanHint();

  initTextEditor();
  initWidgets();
  initBoard();
  initQuestions();
  wireUI();

  resizeCanvas();
  await loadNuetQuestions();
  setTool(store.settings.defaultTool || 'pen');
  await switchQuestion(0);
  updateNavText();

  if (startRoom !== 'LOCAL' || (store.settings.stickers || []).length > 0) {
    const rooms = await ensureRooms();
    if (rooms && startRoom !== 'LOCAL') {
      await rooms.joinRoom(startRoom, localStorage.getItem('sat_wb_host_' + startRoom) === store.clientId);
    }
  }
}

if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot);
else boot();