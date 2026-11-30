import {
  store, $, FONT_FAMILY, newId, currentQ, isMine, myColor,
  homeCam, toast, logError, on, emit, saveSettings
} from './state.js';
import { cursorSvg, myCursorStyle } from './cursors.js';
import { drawTextBlock, textOpen, openText, commitText, layoutText } from './math_text.js';
import {
  getBounds, polyWorld, drawPoly, drawGrid, snapToGrid,
  drawGridPoint, trySnap, tryScribbleErase, pointInPoly
} from './snap.js';
import { findOpenSpot } from './widgets.js';

const staticCanvas = $('staticCanvas');
const sCtx = staticCanvas.getContext('2d');
const boardCanvas = $('boardCanvas');
const ctx = boardCanvas.getContext('2d');
const boardStage = $('boardStage');
const worldLayer = $('worldLayer');
const fxLayer = $('fxLayer');
const selBar = $('selBar');

const imgCache = new Map();
const grids = ['grid-dot', 'grid-square', 'grid-none'];
const UI_TARGETS = '.board-widget, .choice-letter-hit, #checkStatusChip, #starQuestionBtn, .q-diagram-bar, .gridin-row, button, input, textarea, select, a';
const PASSTHROUGH_SEL = '.bw-head, .bw-resize, .desmos-frame, .q-diagram-bar, .choice-letter-hit, #checkStatusChip, #starQuestionBtn, .gridin-row, .k-interactive, .board-widget button, .board-widget input, .cw-top, .cw-view';

const touchPts = new Map();
let tapGesture = null, pinch = null, penSeen = false, lastPenUp = 0;
let rightPan = null, eraseHintAt = 0, lastLiveStrokeSend = 0, lastCursorSend = 0;
let winPending = null, winTipShown = false, holdTimer = null, holdStart = null;
let boardClip = null, clipToken = '', clipNoSys = false;
let inkSeen = new Map(), inkSeenQ = null;
let lastAnswerLook = '', lastCardQ = null, cardArrivedAt = 0;

const calmMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const drawsOverWindows = () => store.tool !== 'cursor' && store.tool !== 'select' && !store.spaceHeld;
export const touchesDraw = () => !(store.settings.stylusOnly || penSeen);

export function screenToWorld(sx, sy) {
  return { x: (sx - store.cam.x) / store.cam.z, y: (sy - store.cam.y) / store.cam.z };
}

export function setPanHint() {
  const el = $('panHintText');
  if (!el) return;
  if (store.touchUI) el.textContent = touchesDraw() ? '✌️ move / zoom' : '☝️ move · ✏️ draw';
  else el.textContent = Number(store.settings.panButton) === 2 ? 'Right-drag: Pan' : 'Mid-drag: Pan';
}

export function applyMyColorVars() {
  document.documentElement.style.setProperty('--me', myColor());
  document.documentElement.style.setProperty('--ink', store.inkColor);
  const dot = $('penInkDot');
  if (dot) dot.style.background = store.inkColor;
}

export function renderColorPalette() {
  const mount = $('colorPaletteMount');
  if (!mount) return;
  const list = [myColor(), ...store.settings.colors.filter(c => c.toLowerCase() !== myColor().toLowerCase())];
  if (!list.some(c => c.toLowerCase() === String(store.inkColor).toLowerCase())) store.inkColor = myColor();
  mount.innerHTML = list.map((c, i) => `<span class="cdot ${String(store.inkColor).toLowerCase() === c.toLowerCase() ? 'active' : ''}" data-color="${c}" title="${i ? 'Extra ink' : 'Your colour'}" style="background:${c};"></span>`).join('');
  mount.querySelectorAll('.cdot').forEach(dot => {
    dot.onclick = () => { store.inkColor = dot.dataset.color; renderColorPalette(); };
  });
  applyMyColorVars();
}

export function applyGrid(g) {
  grids.forEach(x => boardStage.classList.remove(x));
  if (g !== 'grid-none') boardStage.classList.add(g);
}

/* ---- Animations / Feel ---- */
export function playAnim(el, cls) {
  if (!el || calmMotion()) return;
  el.classList.remove('anim-pick', 'anim-right', 'anim-wrong', 'anim-in');
  void el.offsetWidth;
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

export function animateAnswer() {
  const q = currentQ();
  const st = store.answerState && store.answerState.qid === q.id ? store.answerState : null;
  const look = st ? `${q.id}|${st.pick || ''}|${st.result || ''}` : `${q.id}||`;
  const prev = lastAnswerLook; lastAnswerLook = look;
  if (!st || look === prev) return;
  if (prev.split('|')[0] !== q.id && Date.now() - cardArrivedAt < 900) return;
  const cls = st.result === 'correct' ? 'anim-right' : st.result === 'wrong' ? 'anim-wrong' : 'anim-pick';
  if (q.type === 'mcq') {
    if (st.pick) playAnim(document.querySelector(`#qChoices .choice-chip[data-choice="${st.pick}"]`), cls);
  } else if (st.result) {
    playAnim($('gridInField'), cls);
  }
}

export function animateCard() {
  const id = currentQ().id;
  if (lastCardQ !== id) cardArrivedAt = Date.now();
  if (lastCardQ !== null && lastCardQ !== id) playAnim($('questionCard'), 'anim-in');
  lastCardQ = id;
}

function sampleObject(o, n) {
  const out = [];
  if (o.type === 'stroke' && Array.isArray(o.points) && o.points.length) {
    const P = o.points, seg = [0];
    for (let i = 1; i < P.length; i++) seg.push(seg[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y));
    const len = seg[seg.length - 1], k = Math.max(1, Math.min(n, Math.round(len * store.cam.z / 4))), w = (o.width || 3) / 2;
    for (let j = 0; j < k; j++) {
      const d = len * (j + Math.random()) / k; let i = 1; while (i < seg.length - 1 && seg[i] < d) i++;
      const t = seg[i] > seg[i - 1] ? (d - seg[i - 1]) / (seg[i] - seg[i - 1]) : 0, a = P[i - 1], b = P[i] || a;
      out.push({ x: a.x + (b.x - a.x) * t + (Math.random() - 0.5) * w, y: a.y + (b.y - a.y) * t + (Math.random() - 0.5) * w });
    }
  } else {
    let b; try { b = getBounds(o); } catch { return out; }
    if (!b || ![b.x, b.y, b.w, b.h].every(Number.isFinite)) return out;
    for (let i = 0; i < n; i++) {
      const t = Math.random(), side = i % 4;
      out.push(side === 0 ? { x: b.x + t * b.w, y: b.y }
        : side === 1 ? { x: b.x + b.w, y: b.y + t * b.h }
        : side === 2 ? { x: b.x + t * b.w, y: b.y + b.h }
        : { x: b.x, y: b.y + t * b.h });
    }
  }
  return out;
}

function crumble(gone) {
  if (calmMotion() || !gone.length) return;
  const per = Math.max(4, Math.min(70, Math.floor(420 / gone.length)));
  const frag = document.createDocumentFragment();
  gone.forEach(o => sampleObject(o, per).forEach(p => {
    const d = document.createElement('i'); d.className = 'crumb';
    const sx = store.cam.x + p.x * store.cam.z, sy = store.cam.y + p.y * store.cam.z;
    if (sx < -20 || sy < -20 || sx > window.innerWidth + 20 || sy > window.innerHeight + 20) return;
    const size = Math.max(2.5, Math.min(9, (o.width || 3) * store.cam.z * (0.7 + Math.random() * 0.8)));
    d.style.cssText = `left:${sx}px;top:${sy}px;width:${size}px;height:${size}px;background:${o.color || '#2A1D16'};opacity:${o.alpha && o.alpha < 1 ? 0.5 : 1};`
      + `--dx:${(Math.random() * 36 - 18).toFixed(1)}px;--dy:${(24 + Math.random() * 46).toFixed(1)}px;--r:${Math.round(Math.random() * 240 - 120)}deg;animation-delay:${Math.round(Math.random() * 90)}ms`;
    frag.appendChild(d);
  }));
  fxLayer.appendChild(frag);
  setTimeout(() => fxLayer.querySelectorAll('.crumb').forEach(c => c.remove()), 1200);
}

function watchInk() {
  const qid = currentQ().id;
  const now = new Map(store.objects.map(o => [o.id, o]));
  if (inkSeenQ === qid) {
    const gone = [];
    inkSeen.forEach((o, id) => { if (!now.has(id) && o.type !== 'pin') gone.push(o); });
    if (gone.length) crumble(gone);
  }
  inkSeen = now; inkSeenQ = qid;
}

/* ---- Object Rendering ---- */
function drawStamp(o, c) {
  const b = getBounds(o);
  c.strokeStyle = o.color || '#2A1D16'; c.fillStyle = o.color || '#2A1D16';
  c.lineWidth = 2.2; c.lineJoin = 'round'; c.font = `700 13px ${FONT_FAMILY}`;
  if (o.kind === '306090') {
    c.beginPath(); c.moveTo(b.x + 16, b.y + 8); c.lineTo(b.x + 16, b.y + b.h - 18); c.lineTo(b.x + b.w - 12, b.y + b.h - 18); c.closePath(); c.stroke();
    c.strokeRect(b.x + 16, b.y + b.h - 30, 12, 12);
    c.fillText('x√3', b.x - 10, b.y + b.h / 2); c.fillText('x', b.x + b.w / 2 - 4, b.y + b.h - 4); c.fillText('2x', b.x + b.w / 2 + 12, b.y + b.h / 2 - 12);
  } else if (o.kind === '454590') {
    c.beginPath(); c.moveTo(b.x + 18, b.y + 10); c.lineTo(b.x + 18, b.y + b.h - 18); c.lineTo(b.x + b.w - 18, b.y + b.h - 18); c.closePath(); c.stroke();
    c.strokeRect(b.x + 18, b.y + b.h - 30, 12, 12);
    c.fillText('x', b.x + 4, b.y + b.h / 2); c.fillText('x', b.x + b.w / 2 - 4, b.y + b.h - 4); c.fillText('x√2', b.x + b.w / 2 + 8, b.y + b.h / 2 - 10);
  }
}

function drawArrow(o, c) {
  c.strokeStyle = o.color || '#2A1D16'; c.fillStyle = o.color || '#2A1D16';
  c.lineWidth = o.width || 2.2; c.lineCap = 'round'; c.lineJoin = 'round';
  const len = Math.hypot(o.w, o.h) || 1, ux = o.w / len, uy = o.h / len;
  const hl = Math.min(16, len * 0.4) + (o.width || 2) * 1.5, ex = o.x + o.w, ey = o.y + o.h;
  c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(ex - ux * hl * 0.6, ey - uy * hl * 0.6); c.stroke();
  c.beginPath(); c.moveTo(ex, ey);
  c.lineTo(ex - ux * hl - uy * hl * 0.5, ey - uy * hl + ux * hl * 0.5);
  c.lineTo(ex - ux * hl + uy * hl * 0.5, ey - uy * hl - ux * hl * 0.5);
  c.closePath(); c.fill();
}

export function drawPin(o, c) {
  const z = store.cam.z, r = 13 / z;
  c.save();
  c.beginPath(); c.arc(o.x, o.y, r + 3 / z, 0, Math.PI * 2); c.fillStyle = 'rgba(245,158,11,0.25)'; c.fill();
  c.beginPath(); c.arc(o.x, o.y, r, 0, Math.PI * 2); c.fillStyle = '#f59e0b'; c.fill();
  c.lineWidth = 2 / z; c.strokeStyle = '#fff'; c.stroke();
  c.fillStyle = '#fff'; c.font = `800 ${17 / z}px ${FONT_FAMILY}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('?', o.x, o.y + 1 / z);
  const label = `${o.by || 'Someone'} is lost here`;
  c.font = `600 ${11 / z}px ${FONT_FAMILY}`;
  const w = c.measureText(label).width + 12 / z;
  c.fillStyle = '#fef3c7'; c.fillRect(o.x - w / 2, o.y + r + 4 / z, w, 17 / z);
  c.fillStyle = '#92400e'; c.fillText(label, o.x, o.y + r + 12.5 / z);
  c.restore();
}

function drawObject(o, c) {
  c.save();
  if (o.type === 'stroke') {
    if (o.points.length >= 2) {
      c.strokeStyle = o.color; c.lineWidth = o.width; c.lineCap = 'round'; c.lineJoin = 'round'; c.globalAlpha = o.alpha || 1;
      c.beginPath(); c.moveTo(o.points[0].x, o.points[0].y);
      for (let i = 1; i < o.points.length - 1; i++) {
        c.quadraticCurveTo(o.points[i].x, o.points[i].y, (o.points[i].x + o.points[i + 1].x) / 2, (o.points[i].y + o.points[i + 1].y) / 2);
      }
      c.lineTo(o.points[o.points.length - 1].x, o.points[o.points.length - 1].y);
      c.stroke();
    }
  } else if (o.type === 'line') {
    c.strokeStyle = o.color; c.lineWidth = o.width || 2.5; c.lineCap = 'round';
    if (o.dashed) c.setLineDash([7, 5]);
    c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(o.x + o.w, o.y + o.h); c.stroke();
  } else if (o.type === 'circle') {
    const b = getBounds(o);
    c.strokeStyle = o.color; c.lineWidth = o.width || 2.5;
    c.beginPath(); c.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2); c.stroke();
    c.fillStyle = o.color; c.beginPath(); c.arc(b.x + b.w / 2, b.y + b.h / 2, 3, 0, Math.PI * 2); c.fill();
  } else if (o.type === 'rightTriangle') {
    const b = getBounds(o);
    c.strokeStyle = o.color; c.lineWidth = o.width || 2.5; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(b.x, b.y); c.lineTo(b.x, b.y + b.h); c.lineTo(b.x + b.w, b.y + b.h); c.closePath(); c.stroke();
    const sq = Math.min(16, b.w * 0.22, b.h * 0.22); c.strokeRect(b.x, b.y + b.h - sq, sq, sq);
  } else if (o.type === 'poly') {
    drawPoly(o, c);
  } else if (o.type === 'isoTriangle') {
    const b = getBounds(o);
    c.strokeStyle = o.color; c.lineWidth = o.width || 2.5; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(b.x + b.w / 2, b.y); c.lineTo(b.x, b.y + b.h); c.lineTo(b.x + b.w, b.y + b.h); c.closePath(); c.stroke();
  } else if (o.type === 'stamp') {
    drawStamp(o, c);
  } else if (o.type === 'grid') {
    drawGrid(o, c);
  } else if (o.type === 'gpt') {
    drawGridPoint(o, c);
  } else if (o.type === 'arrow') {
    drawArrow(o, c);
  } else if (o.type === 'pin') {
    if (!window.__satReplayObjs) drawPin(o, c);
  } else if (o.type === 'text') {
    c.fillStyle = o.color || '#2A1D16';
    drawTextBlock(c, o.text || '', o.fontSize || 19, o.x, o.y);
  } else if (o.type === 'image') {
    let im = imgCache.get(o.src);
    if (!im) { im = new Image(); im.onload = () => renderBoard(); im.src = o.src; imgCache.set(o.src, im); }
    if (im.complete) { c.drawImage(im, o.x, o.y, o.w, o.h); c.strokeStyle = '#4A2E1E'; c.lineWidth = 1; c.strokeRect(o.x, o.y, o.w, o.h); }
  }
  c.restore();
}

function getActiveIds() {
  const ids = new Set();
  if (store.pState) {
    if (store.pState.obj && store.pState.obj.id) ids.add(store.pState.obj.id);
    if (store.pState.movingIds) store.pState.movingIds.forEach(id => ids.add(id));
  }
  return ids;
}

/* ---- Two-Canvas Rendering ---- */
export function renderStatic() {
  if (!window.__satReplayObjs && !store.pState) watchInk();
  const dpr = window.devicePixelRatio || 1;
  sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  sCtx.save();
  sCtx.translate(store.cam.x, store.cam.y);
  sCtx.scale(store.cam.z, store.cam.z);

  const liveTexts = Object.values(store.peerTexts).filter(t => Date.now() - t.t < 20000);
  const liveIds = new Set(liveTexts.map(t => t.id).filter(Boolean));
  const activeIds = getActiveIds();
  const drawList = window.__satReplayObjs || store.objects;
  const ordered = drawList.filter(o => o.type === 'grid').concat(drawList.filter(o => o.type !== 'grid'));

  for (const o of ordered) {
    if (o === store.editingObj || liveIds.has(o.id) || activeIds.has(o.id)) continue;
    drawObject(o, sCtx);
  }
  sCtx.restore();
}

export function renderActive() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  ctx.save();
  ctx.translate(store.cam.x, store.cam.y);
  ctx.scale(store.cam.z, store.cam.z);

  // Active stroke, shape, or dragged/resized objects
  const activeIds = getActiveIds();
  if (activeIds.size) {
    for (const o of store.objects) {
      if (activeIds.has(o.id)) drawObject(o, ctx);
    }
  }

  // Remote live typing previews
  const liveTexts = Object.values(store.peerTexts).filter(t => Date.now() - t.t < 20000);
  liveTexts.forEach(t => {
    const fs = t.fontSize || 19, tb = textBlockLabel(t);
    ctx.save();
    ctx.strokeStyle = '#3D6BE0'; ctx.lineWidth = 1.2 / store.cam.z; ctx.setLineDash([4 / store.cam.z, 3 / store.cam.z]);
    ctx.strokeRect(t.x, t.y, tb.w, tb.h); ctx.setLineDash([]);
    ctx.fillStyle = t.color || '#2A1D16';
    drawTextBlock(ctx, String(t.text || ''), fs, t.x, t.y);
    ctx.font = `700 ${11 / store.cam.z}px ${FONT_FAMILY}`; ctx.fillStyle = '#3D6BE0'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${t.name || 'Friend'} is typing…`, t.x, t.y - 2 / store.cam.z);
    ctx.restore();
  });

  if (store.multiSel.length && !window.__satReplayObjs) {
    const b = selBounds();
    if (b) {
      ctx.save(); ctx.strokeStyle = '#3D6BE0'; ctx.lineWidth = 1.4 / store.cam.z; ctx.setLineDash([5 / store.cam.z, 4 / store.cam.z]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); ctx.setLineDash([]);
      ctx.fillStyle = '#3D6BE0'; const hs = 10 / store.cam.z; ctx.fillRect(b.x + b.w + 4 - hs / 2, b.y + b.h + 4 - hs / 2, hs, hs);
      ctx.restore();
    }
  }
  if (store.pState && store.pState.mode === 'lasso' && store.pState.pts.length > 1) {
    ctx.save(); ctx.strokeStyle = '#3D6BE0'; ctx.fillStyle = 'rgba(61,107,224,0.06)';
    ctx.lineWidth = 1.4 / store.cam.z; ctx.setLineDash([5 / store.cam.z, 4 / store.cam.z]);
    ctx.beginPath(); store.pState.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  placeSelBar();

  if (store.selectedId && !window.__satReplayObjs) {
    const sel = store.objects.find(o => o.id === store.selectedId);
    if (sel) {
      const b = getBounds(sel);
      ctx.save(); ctx.strokeStyle = '#4A2E1E'; ctx.lineWidth = 1.4 / store.cam.z; ctx.setLineDash([4 / store.cam.z, 3 / store.cam.z]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); ctx.setLineDash([]);
      if (sel.type !== 'stroke') { ctx.fillStyle = '#4A2E1E'; const hs = 9 / store.cam.z; ctx.fillRect(b.x + b.w + 4 - hs / 2, b.y + b.h + 4 - hs / 2, hs, hs); }
      ctx.restore();
    }
  }

  // Lasers
  const nowTs = Date.now(), fadeMs = Number(store.settings.laserFade) || 1300;
  let anyLaser = false;
  if (store.laserTrail.length > 1) {
    store.laserTrail = store.laserTrail.filter(p => nowTs - p.t < fadeMs);
    if (store.laserTrail.length > 1) anyLaser = true;
    for (let i = 1; i < store.laserTrail.length; i++) {
      const age = (nowTs - store.laserTrail[i].t) / fadeMs;
      ctx.save(); ctx.strokeStyle = `rgba(220,38,38,${Math.max(0, 1 - age)})`;
      ctx.lineWidth = (4.5 / store.cam.z) * (1 - age * 0.5); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(store.laserTrail[i - 1].x, store.laserTrail[i - 1].y); ctx.lineTo(store.laserTrail[i].x, store.laserTrail[i].y); ctx.stroke();
      ctx.restore();
    }
  }
  Object.values(store.peerLasers).forEach(pl => {
    pl.points = pl.points.filter(p => nowTs - p.t < fadeMs);
    if (pl.points.length > 1) {
      anyLaser = true;
      for (let i = 1; i < pl.points.length; i++) {
        const age = (nowTs - pl.points[i].t) / fadeMs;
        ctx.save(); ctx.strokeStyle = `rgba(220,38,38,${Math.max(0, 1 - age)})`;
        ctx.lineWidth = (4.5 / store.cam.z) * (1 - age * 0.5); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(pl.points[i - 1].x, pl.points[i - 1].y); ctx.lineTo(pl.points[i].x, pl.points[i].y); ctx.stroke();
        ctx.restore();
      }
    }
    if (nowTs - pl.t < 1500) {
      anyLaser = true;
      ctx.save(); ctx.fillStyle = '#dc2626'; ctx.beginPath(); ctx.arc(pl.wx, pl.wy, 5 / store.cam.z, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  });
  ctx.restore();
  if (anyLaser) requestAnimationFrame(() => renderActive());
}

function textBlockLabel(t) {
  return { w: Math.max(40, String(t.text || '').length * (t.fontSize || 19) * 0.55), h: (t.fontSize || 19) * 1.4 };
}

export function renderBoard(targetCtx = null, skipCam = false) {
  if (targetCtx) {
    const list = window.__satReplayObjs || store.objects;
    const ordered = list.filter(o => o.type === 'grid').concat(list.filter(o => o.type !== 'grid'));
    for (const o of ordered) drawObject(o, targetCtx);
    return;
  }
  renderStatic();
  renderActive();
}

export function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  [staticCanvas, boardCanvas].forEach(cv => {
    cv.width = Math.floor(window.innerWidth * dpr);
    cv.height = Math.floor(window.innerHeight * dpr);
  });
  applyCamera();
}

export function applyCamera() {
  worldLayer.style.transform = `translate(${store.cam.x}px, ${store.cam.y}px) scale(${store.cam.z})`;
  $('boardZoomReset').textContent = Math.round(store.cam.z * 100) + '%';
  boardStage.style.backgroundPosition = `${store.cam.x}px ${store.cam.y}px`;
  renderBoard();
  layoutText();
  emit('cam:moved');
}

export function zoomAt(sx, sy, factor) {
  const nz = Math.min(3, Math.max(0.35, store.cam.z * factor));
  const wx = (sx - store.cam.x) / store.cam.z, wy = (sy - store.cam.y) / store.cam.z;
  store.cam.z = nz; store.cam.x = sx - wx * nz; store.cam.y = sy - wy * nz;
  applyCamera();
}

/* ---- Undo / Redo (per-user selective) ---- */
function objMap() { return new Map(store.objects.filter(o => o && o.id).map(o => [o.id, JSON.stringify(o)])); }

export function closeUndo() {
  const e = store.undoOpen; if (!e) return; store.undoOpen = null;
  const now = objMap(), ids = new Set([...e.before.keys(), ...now.keys()]), changes = [];
  ids.forEach(id => { if (!e.remote.has(id) && e.before.get(id) !== now.get(id)) changes.push([id, e.before.has(id) ? e.before.get(id) : null]); });
  if (!changes.length) return;
  const u = store.undoByQ[e.qid] || (store.undoByQ[e.qid] = []);
  u.push(changes); if (u.length > 80) u.shift();
  store.redoByQ[e.qid] = [];
}

export function pushUndo() {
  closeUndo();
  const e = store.undoOpen = { qid: currentQ().id, before: objMap(), remote: new Set() };
  setTimeout(() => { if (store.undoOpen === e && !store.pState) closeUndo(); }, 0);
}

export function noteRemote(id) { if (store.undoOpen && id) store.undoOpen.remote.add(id); }

function applyChanges(changes) {
  const inv = [];
  changes.forEach(([id, json]) => {
    const i = store.objects.findIndex(o => o.id === id);
    inv.push([id, i >= 0 ? JSON.stringify(store.objects[i]) : null]);
    if (json === null) { if (i >= 0) store.objects.splice(i, 1); }
    else { const o = JSON.parse(json); if (i >= 0) store.objects[i] = o; else store.objects.push(o); }
  });
  return inv;
}

export function undo() {
  closeUndo();
  const id = currentQ().id, u = store.undoByQ[id];
  if (!u || !u.length) return;
  (store.redoByQ[id] || (store.redoByQ[id] = [])).push(applyChanges(u.pop()));
  clearSel(); renderBoard(); emit('board:save'); emit('board:broadcast');
}

export function redo() {
  closeUndo();
  const id = currentQ().id, r = store.redoByQ[id];
  if (!r || !r.length) return;
  (store.undoByQ[id] || (store.undoByQ[id] = [])).push(applyChanges(r.pop()));
  clearSel(); renderBoard(); emit('board:save'); emit('board:broadcast');
}

/* ---- Selection / Lasso / Clipboard ---- */
export function clearSel() { store.selectedId = null; store.multiSel = []; }
export function selObjs() {
  const ids = store.multiSel.length ? store.multiSel : (store.selectedId ? [store.selectedId] : []);
  return store.objects.filter(o => ids.includes(o.id));
}
function selBounds(list = selObjs()) {
  if (!list.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  list.forEach(o => { const b = getBounds(o); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); });
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
function cloneSel() { const m = {}; selObjs().forEach(o => { m[o.id] = JSON.parse(JSON.stringify(o)); }); return m; }
function moveObjFrom(o, s, dx, dy) {
  if (s.points) o.points = s.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
  else { o.x = s.x + dx; o.y = s.y + dy; }
}
function scaleObjFrom(o, s, ox, oy, k) {
  if (s.points) { o.points = s.points.map(p => ({ x: ox + (p.x - ox) * k, y: oy + (p.y - oy) * k })); return; }
  o.x = ox + (s.x - ox) * k; o.y = oy + (s.y - oy) * k;
  if (s.w !== undefined) { o.w = s.w * k; o.h = s.h * k; }
  if (s.fontSize) o.fontSize = Math.max(6, Math.round(s.fontSize * k));
}

function finishLasso(poly) {
  clearSel();
  if (poly.length < 4) return;
  const got = store.objects.filter(o => {
    if (o.type === 'pin') return false;
    if (o.points) { const n = o.points.filter(p => pointInPoly(p, poly)).length; return n > o.points.length * 0.5; }
    const b = getBounds(o); return pointInPoly({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, poly);
  });
  if (got.length === 1) store.selectedId = got[0].id;
  else if (got.length > 1) store.multiSel = got.map(o => o.id);
}

function pasteObjs(list, dx, dy) {
  if (!list || !list.length) return;
  pushUndo();
  const ids = [];
  list.forEach(s => {
    const o = JSON.parse(JSON.stringify(s));
    o.id = newId(); o.own = store.clientId;
    moveObjFrom(o, s, dx, dy);
    store.objects.push(o); ids.push(o.id);
  });
  clearSel();
  if (ids.length === 1) store.selectedId = ids[0]; else store.multiSel = ids;
  if (store.tool !== 'select') setTool('select');
  renderBoard(); emit('board:save'); emit('board:broadcast');
}

export function duplicateSel() { const l = selObjs(); if (l.length) pasteObjs(l, 24 / store.cam.z, 24 / store.cam.z); }
export function deleteSel() {
  const ids = selObjs().map(o => o.id); if (!ids.length) return;
  pushUndo(); store.objects = store.objects.filter(o => !ids.includes(o.id)); clearSel();
  renderBoard(); emit('board:save'); emit('board:broadcast');
}
export function copySel() {
  const l = selObjs(); if (!l.length) return false;
  boardClip = JSON.parse(JSON.stringify(l)); boardClip.n = 0;
  clipToken = 'satwb-copy-' + Date.now(); clipNoSys = false;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(clipToken).catch(() => { clipNoSys = true; });
  } else clipNoSys = true;
  toast(l.length > 1 ? `Copied ${l.length} items` : 'Copied');
  return true;
}
export function pasteClip() {
  if (!boardClip) return false;
  boardClip.n++;
  pasteObjs(boardClip, 24 * boardClip.n / store.cam.z, 24 * boardClip.n / store.cam.z);
  return true;
}
export function getClipboardInfo() { return { boardClip, clipToken, clipNoSys }; }

function placeSelBar() {
  const b = (store.tool === 'select' && !(store.pState && /move|resize|lasso/.test(store.pState.mode))) ? selBounds() : null;
  if (!b || window.__satReplayObjs) { selBar.classList.remove('show'); return; }
  const sx = store.cam.x + (b.x + b.w / 2) * store.cam.z, sy = store.cam.y + b.y * store.cam.z;
  selBar.classList.add('show');
  const w = selBar.offsetWidth || 180;
  selBar.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, sx - w / 2)) + 'px';
  selBar.style.top = Math.max(56, sy - 46) + 'px';
}

export function pinImageToBoard(src) {
  const im = new Image();
  im.onload = () => {
    pushUndo();
    const ratio = im.height / im.width || 0.55;
    const w = Math.min(460, im.width || 420), h = w * ratio;
    const pos = findOpenSpot(w, h);
    const id = newId();
    store.objects.push({ id, own: store.clientId, type: 'image', src, x: pos.x, y: pos.y, w, h });
    clearSel(); store.selectedId = id; setTool('select'); renderBoard(); emit('board:save'); emit('board:broadcast');
  };
  im.src = src;
}

/* ---- Hit Testing ---- */
function hitTest(pt, ok, edgesOnly) {
  const tol = 11 / store.cam.z;
  for (let i = store.objects.length - 1; i >= 0; i--) {
    const o = store.objects[i];
    if (ok && !ok(o)) continue;
    if (o.type === 'stroke') {
      if (o.points.some(p => Math.hypot(p.x - pt.x, p.y - pt.y) < tol)) return o;
    } else if (o.type === 'line' || o.type === 'poly') {
      const V = o.type === 'line' ? [{ x: o.x, y: o.y }, { x: o.x + o.w, y: o.y + o.h }] : polyWorld(o), m = V.length;
      let hit = false;
      for (let k = 0; k < m - (o.type === 'poly' && o.closed ? 0 : 1) && !hit; k++) {
        const A = V[k], B = V[(k + 1) % m], ab = { x: B.x - A.x, y: B.y - A.y };
        const L2 = ab.x * ab.x + ab.y * ab.y || 1;
        const t = Math.max(0, Math.min(1, ((pt.x - A.x) * ab.x + (pt.y - A.y) * ab.y) / L2));
        hit = Math.hypot(pt.x - (A.x + ab.x * t), pt.y - (A.y + ab.y * t)) < tol;
      }
      if (!hit && !edgesOnly && o.type === 'poly' && o.closed) hit = pointInPoly(pt, V);
      if (hit) return o;
    } else if (o.type === 'grid') {
      const b = getBounds(o), t2 = tol * 1.4;
      const inX = pt.x >= b.x - t2 && pt.x <= b.x + b.w + t2, inY = pt.y >= b.y - t2 && pt.y <= b.y + b.h + t2;
      if (inX && inY && (pt.x < b.x + t2 || pt.x > b.x + b.w - t2 || pt.y < b.y + t2 || pt.y > b.y + b.h - t2)) return o;
    } else {
      const b = getBounds(o);
      if (pt.x >= b.x - tol && pt.x <= b.x + b.w + tol && pt.y >= b.y - tol && pt.y <= b.y + b.h + tol) return o;
    }
  }
  return null;
}

function eraseHint(pt) {
  if (Date.now() - eraseHintAt < 2500) return;
  const other = hitTest(pt, (o) => !isMine(o));
  if (!other) return;
  eraseHintAt = Date.now();
  const who = Object.values(store.people).find(p => p.cid === other.own);
  toast(`That's ${who ? who.name + "'s" : "someone else's"} ink. Your eraser only takes yours.`);
}

/* ---- Tool State & Window Shields ---- */
export function updateTray() {
  const drawing = ['pen', 'highlighter', 'shape', 'text'].includes(store.tool);
  $('inkStyleBar').classList.toggle('show', drawing);
}

export function refreshShields() {
  if (store.activeWin && !store.activeWin.isConnected) store.activeWin = null;
  const on = drawsOverWindows();
  document.querySelectorAll('#worldLayer > .board-widget').forEach(w => {
    let sh = w.querySelector(':scope > .bw-shield');
    if (!sh) { sh = document.createElement('div'); sh.className = 'bw-shield'; w.appendChild(sh); }
    const head = w.querySelector(':scope > .bw-head');
    sh.style.top = (head ? head.offsetHeight : 0) + 'px';
    w.classList.toggle('bw-shielded', on && w !== store.activeWin);
  });
}

export function setActiveWin(el) {
  el = el || null;
  if (store.activeWin === el) return;
  if (store.activeWin) store.activeWin.classList.remove('bw-active');
  store.activeWin = el;
  if (store.activeWin) store.activeWin.classList.add('bw-active');
  else if (document.activeElement && document.activeElement.tagName === 'IFRAME') document.activeElement.blur();
  refreshShields();
}

export function setTool(nextTool, nextShape = null) {
  if (nextTool !== 'text') commitText();
  store.tool = nextTool; store.shapeType = nextShape;
  document.querySelectorAll('.toolbar-top .tbtn[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === nextTool));
  $('shapesBtn').classList.toggle('active', nextTool === 'shape');
  boardCanvas.classList.toggle('pass-through', nextTool === 'cursor' && !store.spaceHeld);
  refreshShields();
  const st = myCursorStyle(), sz = (st === 'pusheen' || st === 'korilakkuma') ? 52 : 28, hs = Math.round(sz * 2 / 24);
  const myCur = `url("data:image/svg+xml,${encodeURIComponent(cursorSvg(st, myColor(), sz))}") ${hs} ${hs}, auto`;
  boardStage.style.cursor = store.spaceHeld ? 'grab' : myCur;
  boardCanvas.style.cursor = store.spaceHeld ? 'grab' : nextTool === 'text' ? 'text' : myCur;
  if (nextTool !== 'select') { clearSel(); renderBoard(); }
  updateTray();
}

function updateSmartPassThrough(clientX, clientY) {
  if (store.touchUI || store.pState || rightPan || store.spaceHeld) return;
  if (store.tool === 'cursor') { boardCanvas.classList.add('pass-through'); return; }
  if (!store.settings.smartPass) { boardCanvas.classList.remove('pass-through'); return; }
  const els = document.elementsFromPoint(clientX, clientY);
  const sel = drawsOverWindows()
    ? '.board-widget, .q-diagram-bar, .choice-letter-hit, #checkStatusChip, #starQuestionBtn, .gridin-row'
    : PASSTHROUGH_SEL;
  boardCanvas.classList.toggle('pass-through', els.some(el => el.matches && el.matches(sel)));
}

/* ---- Pointer Lifecycle ---- */
function clearHold() { clearTimeout(holdTimer); holdTimer = null; holdStart = null; }
function armHold(e) {
  clearHold();
  if (store.tool === 'select' || store.tool === 'laser' || store.tool === 'eraser' || store.settings.holdReact === false) return;
  holdStart = { x: e.clientX, y: e.clientY };
  holdTimer = setTimeout(() => {
    const h = holdStart; clearHold(); if (!h) return;
    if (store.pState && (store.pState.mode === 'stroke' || store.pState.mode === 'shape')) cancelActiveStroke();
    store.pState = null; store.laserActive = false;
    emit('react:open', h);
  }, 550);
}

export function cancelActiveStroke() {
  if (!store.pState) return;
  clearTimeout(store.pState.timer);
  if ((store.pState.mode === 'stroke' || store.pState.mode === 'shape') && store.pState.obj) {
    const dead = store.pState.obj;
    store.objects = store.objects.filter(o => o !== dead && o.id !== dead.id);
    inkSeen.delete(dead.id);
    store.undoOpen = null;
    if (store.roomChannel) emit('board:broadcast');
  }
  store.pState = null; store.laserActive = false;
  renderBoard();
}

function capturePtr(e) { try { (store.touchUI ? boardStage : boardCanvas).setPointerCapture(e.pointerId); } catch {} }

function scheduleSnap() {
  const p = store.pState;
  if (!p || !store.snapOn || store.tool !== 'pen') return;
  clearTimeout(p.timer);
  const delay = Number(store.settings.snapDelay) || 400;
  p.timer = setTimeout(() => {
    if (store.pState && store.pState.mode === 'stroke' && Date.now() - store.pState.t >= delay - 60) {
      const sn = trySnap(store.pState.obj);
      if (sn) {
        const idx = store.objects.findIndex(o => o.id === store.pState.obj.id);
        if (idx !== -1) store.objects[idx] = sn;
        store.pState.obj = sn;
        store.pState.snapped = true;
        renderActive();
        emit('board:save');
        emit('board:upsertObj', sn);
      }
    }
  }, delay);
}

function onBoardDown(e) {
  if (e.button === Number(store.settings.panButton)) return;
  if (store.settings.stylusOnly && e.pointerType === 'touch') {
    store.pState = { mode: 'pan', sx: e.clientX - store.cam.x, sy: e.clientY - store.cam.y };
    capturePtr(e); return;
  }
  if (store.tutorLocked && !store.isHost && store.roomChannel) { toast('Board locked by Tutor'); return; }
  const pt = screenToWorld(e.clientX, e.clientY);
  if (store.spaceHeld || e.button === 1) {
    store.pState = { mode: 'pan', sx: e.clientX - store.cam.x, sy: e.clientY - store.cam.y };
    capturePtr(e); return;
  }
  if (store.replay) emit('replay:stop');

  const pin = store.tool !== 'select' && store.objects.slice().reverse().find(o => o.type === 'pin' && Math.hypot(o.x - pt.x, o.y - pt.y) < 18 / store.cam.z);
  if (pin) { emit('pin:open', { pin, x: e.clientX, y: e.clientY }); return; }
  armHold(e);

  if (store.tool === 'text') {
    if (textOpen()) { commitText(); return; }
    const hit = hitTest(pt);
    store.pState = { mode: 'textTap', sx: e.clientX, sy: e.clientY, hit: hit && hit.type === 'text' ? hit : null };
    return;
  }
  if (store.tool === 'laser') {
    store.laserActive = true;
    store.laserTrail.push({ x: pt.x, y: pt.y, t: Date.now() });
    emit('cursor:move', { wx: pt.x, wy: pt.y, tool: 'laser', laserActive: true });
    renderActive(); return;
  }
  if (store.tool === 'eraser') {
    const hit = hitTest(pt, isMine, true);
    pushUndo();
    if (hit) { store.objects = store.objects.filter(o => o.id !== hit.id); renderBoard(); emit('board:save'); emit('board:broadcast'); }
    else eraseHint(pt);
    store.pState = { mode: 'erase' }; return;
  }
  if (store.tool === 'select') {
    if (store.multiSel.length) {
      const mb = selBounds();
      if (mb && Math.hypot(pt.x - (mb.x + mb.w + 4), pt.y - (mb.y + mb.h + 4)) < 16 / store.cam.z) {
        pushUndo();
        store.pState = { mode: 'mresize', box: mb, orig: cloneSel(), movingIds: new Set(store.multiSel) };
        capturePtr(e); renderBoard(); return;
      }
      if (mb && pt.x >= mb.x - 6 && pt.x <= mb.x + mb.w + 6 && pt.y >= mb.y - 6 && pt.y <= mb.y + mb.h + 6) {
        pushUndo();
        store.pState = { mode: 'mmove', sx: pt.x, sy: pt.y, orig: cloneSel(), movingIds: new Set(store.multiSel) };
        capturePtr(e); renderBoard(); return;
      }
      store.multiSel = [];
    }
    if (store.selectedId) {
      const sel = store.objects.find(o => o.id === store.selectedId);
      if (sel && sel.type !== 'stroke') {
        const b = getBounds(sel);
        if (Math.hypot(pt.x - (b.x + b.w + 4), pt.y - (b.y + b.h + 4)) < 18 / store.cam.z) {
          pushUndo();
          store.pState = { mode: 'resize', obj: sel, sx: pt.x, sy: pt.y, ow: sel.w || b.w, oh: sel.h || b.h, ofs: sel.fontSize, movingIds: new Set([sel.id]) };
          capturePtr(e); renderBoard(); return;
        }
      }
    }
    const hit = hitTest(pt);
    store.selectedId = hit ? hit.id : null;
    if (hit) {
      pushUndo();
      store.pState = {
        mode: 'move', obj: hit, sx: pt.x, sy: pt.y, ox: hit.x, oy: hit.y,
        opts: hit.points ? hit.points.map(p => ({ ...p })) : null,
        movingIds: new Set([hit.id])
      };
      capturePtr(e); renderBoard();
    } else {
      store.pState = { mode: 'lasso', pts: [pt] };
      capturePtr(e); renderActive();
    }
    return;
  }
  if (store.tool === 'shape') {
    pushUndo();
    const SNAPS = ['line', 'dashed', 'arrow', 'rightTriangle', 'isoTriangle'];
    const sp = (SNAPS.includes(store.shapeType) && snapToGrid(pt)) || pt;
    const obj = {
      id: newId(), own: store.clientId,
      type: store.shapeType === 'dashed' ? 'line' : store.shapeType,
      dashed: store.shapeType === 'dashed',
      x: sp.x, y: sp.y, w: 1, h: 1, color: store.inkColor, width: store.inkWidth
    };
    store.objects.push(obj);
    store.pState = { mode: 'shape', obj };
    capturePtr(e); renderActive(); return;
  }

  pushUndo();
  const s = {
    id: newId(), own: store.clientId, type: 'stroke', color: store.inkColor,
    width: store.tool === 'highlighter' ? store.inkWidth * 3.8 : store.inkWidth,
    alpha: store.tool === 'highlighter' ? 0.28 : 1,
    points: [pt]
  };
  store.objects.push(s);
  store.pState = { mode: 'stroke', obj: s, t: Date.now(), t0: Date.now() };
  capturePtr(e); scheduleSnap(); renderActive();
}

function onBoardMove(e) {
  const pt = screenToWorld(e.clientX, e.clientY);
  if (store.tool === 'laser' && store.laserActive) {
    store.laserTrail.push({ x: pt.x, y: pt.y, t: Date.now() });
    renderActive(); return;
  }
  if (holdStart && Math.hypot(e.clientX - holdStart.x, e.clientY - holdStart.y) > 9) clearHold();
  const p = store.pState;
  if (!p) return;
  if (p.mode === 'textTap') {
    if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 10) {
      store.pState = { mode: 'pan', sx: p.sx - store.cam.x, sy: p.sy - store.cam.y, pointerType: p.pointerType, pointerId: p.pointerId };
    }
    return;
  }
  if (p.mode === 'pan') { store.cam.x = e.clientX - p.sx; store.cam.y = e.clientY - p.sy; applyCamera(); }
  else if (p.mode === 'erase') {
    const hit = hitTest(pt, isMine, true);
    if (hit) { store.objects = store.objects.filter(o => o.id !== hit.id); renderBoard(); }
    else eraseHint(pt);
  } else if (p.mode === 'stroke' && !p.snapped) {
    p.obj.points.push(pt); p.t = Date.now(); clearTimeout(p.timer);
    if (store.roomChannel && Date.now() - (p.t0 || 0) > 180 && Date.now() - lastLiveStrokeSend > 65) {
      lastLiveStrokeSend = Date.now();
      emit('board:upsertObj', p.obj);
    }
    scheduleSnap(); renderActive();
  } else if (p.mode === 'lasso') {
    const last = p.pts[p.pts.length - 1];
    if (Math.hypot(pt.x - last.x, pt.y - last.y) > 3 / store.cam.z) { p.pts.push(pt); renderActive(); }
  } else if (p.mode === 'mmove' || p.mode === 'mresize') {
    if (p.mode === 'mmove') {
      const dx = pt.x - p.sx, dy = pt.y - p.sy;
      store.objects.forEach(o => { const s = p.orig[o.id]; if (s) moveObjFrom(o, s, dx, dy); });
    } else {
      const bx = p.box, k = Math.max(0.1, ((pt.x - bx.x) / bx.w + (pt.y - bx.y) / bx.h) / 2);
      store.objects.forEach(o => { const s = p.orig[o.id]; if (s) scaleObjFrom(o, s, bx.x, bx.y, k); });
    }
    if (store.roomChannel && Date.now() - lastLiveStrokeSend > 80) { lastLiveStrokeSend = Date.now(); emit('board:broadcast'); }
    renderActive();
  } else if (p.mode === 'shape') {
    const SN = ['line', 'arrow', 'rightTriangle', 'isoTriangle'];
    const ep = (SN.includes(p.obj.type) && snapToGrid(pt)) || pt;
    p.obj.w = ep.x - p.obj.x; p.obj.h = ep.y - p.obj.y;
    if (store.roomChannel && Date.now() - lastLiveStrokeSend > 65) { lastLiveStrokeSend = Date.now(); emit('board:upsertObj', p.obj); }
    renderActive();
  } else if (p.mode === 'move') {
    const dx = pt.x - p.sx, dy = pt.y - p.sy;
    if (p.obj.type === 'stroke') p.obj.points = p.opts.map(q => ({ x: q.x + dx, y: q.y + dy }));
    else { p.obj.x = p.ox + dx; p.obj.y = p.oy + dy; }
    if (store.roomChannel && Date.now() - lastLiveStrokeSend > 65) { lastLiveStrokeSend = Date.now(); emit('board:upsertObj', p.obj); }
    renderActive();
  } else if (p.mode === 'resize') {
    const dx = pt.x - p.sx, dy = pt.y - p.sy;
    if (p.obj.type === 'text') p.obj.fontSize = Math.round(Math.max(6, Math.min(240, (p.ofs || 19) * Math.max(0.2, (p.oh + dy) / p.oh))));
    else { p.obj.w = Math.max(20, p.ow + dx); p.obj.h = Math.max(20, p.oh + dy); }
    if (store.roomChannel && Date.now() - lastLiveStrokeSend > 65) { lastLiveStrokeSend = Date.now(); emit('board:upsertObj', p.obj); }
    renderActive();
  }
}

function onBoardUp() {
  clearHold();
  store.laserActive = false;
  const p = store.pState;
  if (p && p.mode === 'textTap') { store.pState = null; openText(p.sx, p.sy, p.hit); return; }
  if (p && p.mode === 'lasso') { finishLasso(p.pts); store.pState = null; renderActive(); return; }
  if (p && p.mode === 'stroke' && store.tool === 'pen' && !p.snapped) {
    const s = p.obj, xs = s.points.map(q => q.x), ys = s.points.map(q => q.y);
    if (Math.max(...xs) - Math.min(...xs) < 12 / store.cam.z && Math.max(...ys) - Math.min(...ys) < 12 / store.cam.z) {
      const g = snapToGrid(s.points[0]);
      if (g) {
        const idx = store.objects.indexOf(s);
        const pt0 = { id: s.id, own: s.own, type: 'gpt', x: g.x, y: g.y, gx: g.gx, gy: g.gy, color: s.color };
        if (idx !== -1) store.objects[idx] = pt0;
        p.obj = pt0;
      }
    }
  }
  let scribbled = false;
  if (p && p.mode === 'stroke' && store.tool === 'pen' && !p.snapped && tryScribbleErase(p.obj, inkSeen)) {
    p.obj = null; scribbled = true;
  }
  if (p) {
    clearTimeout(p.timer);
    const finishedObj = p.obj;
    const wasErase = p.mode === 'erase' || scribbled;
    store.pState = null;
    renderBoard();
    emit('board:save');
    if (finishedObj && !wasErase && store.objects.includes(finishedObj)) {
      emit('board:upsertObj', finishedObj);
      emit('board:broadcast', { forceDb: true });
    } else {
      emit('board:broadcast', { forceDb: scribbled });
    }
  }
  closeUndo();
  renderBoard();
}

function onBoardDblClick(e) {
  const pt = screenToWorld(e.clientX, e.clientY);
  const hit = hitTest(pt);
  if (hit && hit.type === 'text' && !textOpen()) openText(e.clientX, e.clientY, hit);
}

/* ---- iPad / Touch Pinch + Palm Rejection + 2/3-Finger Tap Undo ---- */
function startPinch() {
  const [a, b] = [...touchPts.values()];
  pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx0: (a.x + b.x) / 2, my0: (a.y + b.y) / 2, z0: store.cam.z, cx0: store.cam.x, cy0: store.cam.y };
}
function updatePinch() {
  const [a, b] = [...touchPts.values()];
  const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const nz = Math.min(3, Math.max(0.35, pinch.z0 * d / pinch.d0));
  const wx = (pinch.mx0 - pinch.cx0) / pinch.z0, wy = (pinch.my0 - pinch.cy0) / pinch.z0;
  store.cam.z = nz; store.cam.x = mx - wx * nz; store.cam.y = my - wy * nz;
  applyCamera();
}

function stageDown(e) {
  if (e.pointerType === 'pen' && !penSeen) {
    penSeen = true; setPanHint();
    if (!store.settings.stylusOnly) toast('Apple Pencil detected — fingers now move the board');
  }
  if (e.pointerType === 'touch') {
    if (Date.now() - lastPenUp < 400 || (store.pState && store.pState.pointerType === 'pen')) return;
    touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPts.size === 1) tapGesture = { start: Date.now(), max: 1, moved: false, at: new Map(), cam: { ...store.cam } };
    if (tapGesture) { tapGesture.max = Math.max(tapGesture.max, touchPts.size); tapGesture.at.set(e.pointerId, { x: e.clientX, y: e.clientY }); }
    if (touchPts.size === 2) { clearHold(); cancelActiveStroke(); startPinch(); return; }
    if (touchPts.size > 2 || pinch) return;
    if (!touchesDraw() || store.tool === 'cursor') {
      store.pState = { mode: 'pan', sx: e.clientX - store.cam.x, sy: e.clientY - store.cam.y, pointerType: 'touch', pointerId: e.pointerId };
      return;
    }
  } else if (store.tool === 'cursor') return;
  if (store.pState) return;
  onBoardDown(e);
  if (store.pState) { store.pState.pointerType = e.pointerType; store.pState.pointerId = e.pointerId; }
}

function stageMove(e) {
  if (e.pointerType === 'touch' && touchPts.has(e.pointerId)) {
    touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (tapGesture && !tapGesture.moved) {
      const s = tapGesture.at.get(e.pointerId);
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 14) tapGesture.moved = true;
    }
    if (pinch) { if (touchPts.size >= 2) updatePinch(); return; }
  }
  if (store.pState && store.pState.pointerId !== undefined && store.pState.pointerId !== e.pointerId) return;
  if (store.pState && store.pState.mode === 'stroke' && !store.pState.snapped && e.getCoalescedEvents) {
    const list = e.getCoalescedEvents(), pts = store.pState.obj.points;
    for (let i = 0; i < list.length - 1; i++) {
      const p = screenToWorld(list[i].clientX, list[i].clientY), last = pts[pts.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1.2 / store.cam.z) pts.push(p);
    }
  }
  onBoardMove(e);
}

function stageUp(e) {
  if (e.pointerType === 'pen') lastPenUp = Date.now();
  if (e.pointerType === 'touch' && touchPts.has(e.pointerId)) {
    touchPts.delete(e.pointerId);
    if (touchPts.size === 0 && tapGesture) {
      const g = tapGesture; tapGesture = null;
      if (store.settings.tapUndo !== false && !g.moved && g.max >= 2 && Date.now() - g.start < 350) {
        store.cam = { ...g.cam }; applyCamera();
        pinch = null; store.pState = null;
        if (g.max === 2) { undo(); toast('Undo'); } else { redo(); toast('Redo'); }
        return;
      }
    }
    if (pinch) { if (touchPts.size < 2) pinch = null; return; }
  }
  if (store.pState && store.pState.pointerId !== undefined && store.pState.pointerId !== e.pointerId) return;
  onBoardUp();
}

function ctrlWheelZoom(e, x, y) {
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  const speed = (Number(store.settings.zoomSpeed) || 22) / 10000;
  zoomAt(x, y, Math.exp(-Math.max(-45, Math.min(45, dy)) * speed));
}

function openWindowByTap(el, x, y) {
  setActiveWin(el);
  if (!winTipShown) { winTipShown = true; toast('Window open — tap the board outside it to draw again'); }
  if (el.id === 'desmosBoardWidget') { const f = el.querySelector('iframe'); if (f) try { f.focus(); } catch {} return; }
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
  if (store.touchUI) stageDown(p.ev); else onBoardDown(p.ev);
}

export function initBoard() {
  window.addEventListener('resize', resizeCanvas);
  new MutationObserver(() => refreshShields()).observe(worldLayer, { childList: true });
  fxLayer.addEventListener('animationend', (e) => { if (e.target.classList && e.target.classList.contains('crumb')) e.target.remove(); });

  on('board:render', () => renderBoard());
  on('board:pushUndo', () => pushUndo());
  on('board:pinImage', (src) => pinImageToBoard(src));
  on('cam:apply', () => applyCamera());
  on('cam:ctrlWheel', ({ ev, x, y }) => ctrlWheelZoom(ev, x, y));
  on('win:active', (el) => setActiveWin(el));
  on('client:migrated', ({ oldCid, newCid }) => {
    store.objects.forEach(o => { if (o.own === oldCid) o.own = newCid; });
  });

  boardStage.addEventListener('pointermove', (e) => {
    updateSmartPassThrough(e.clientX, e.clientY);
    if (store.roomChannel && Date.now() - lastCursorSend > 28) {
      lastCursorSend = Date.now();
      const w = screenToWorld(e.clientX, e.clientY);
      emit('cursor:move', { wx: w.x, wy: w.y, tool: store.tool, laserActive: store.laserActive });
    }
  }, true);

  boardStage.addEventListener('contextmenu', (e) => e.preventDefault());
  boardStage.addEventListener('pointerdown', (e) => {
    if (e.button === Number(store.settings.panButton)) {
      e.preventDefault(); e.stopPropagation();
      rightPan = { sx: e.clientX - store.cam.x, sy: e.clientY - store.cam.y };
      boardStage.style.cursor = 'grabbing';
    }
  }, true);

  // Shield taps vs drags over board widgets
  boardStage.addEventListener('pointerdown', (e) => {
    const t = e.target, win = t.closest ? t.closest('.board-widget') : null;
    if (store.activeWin && win !== store.activeWin) {
      setActiveWin(null);
      if (!win && !(t.closest && t.closest(UI_TARGETS))) { e.preventDefault(); e.stopPropagation(); return; }
    }
    if (!win || win === store.activeWin || !drawsOverWindows() || t.closest('.bw-head, .bw-resize')) return;
    if (e.button === Number(store.settings.panButton) || e.button === 1) return;
    e.preventDefault(); e.stopPropagation();
    try { boardStage.setPointerCapture(e.pointerId); } catch {}
    if (winPending && winPending.id !== e.pointerId) { startPendingWin(); if (store.touchUI) stageDown(e); return; }
    winPending = { el: win, id: e.pointerId, x: e.clientX, y: e.clientY, ev: e, started: false };
  }, true);
  boardStage.addEventListener('pointermove', (e) => {
    const p = winPending; if (!p || e.pointerId !== p.id) return;
    if (!p.started) { if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) return; startPendingWin(); }
    if (!store.touchUI) onBoardMove(e);
  }, true);
  const endPendingWin = (e) => {
    const p = winPending; if (!p || e.pointerId !== p.id) return;
    winPending = null;
    if (!p.started) { if (e.type === 'pointerup') openWindowByTap(p.el, p.x, p.y); return; }
    if (!store.touchUI) onBoardUp();
  };
  boardStage.addEventListener('pointerup', endPendingWin, true);
  boardStage.addEventListener('pointercancel', endPendingWin, true);

  window.addEventListener('pointermove', (e) => {
    if (!rightPan) return;
    store.cam.x = e.clientX - rightPan.sx; store.cam.y = e.clientY - rightPan.sy; applyCamera();
  });
  window.addEventListener('pointerup', () => {
    if (rightPan) { rightPan = null; boardStage.style.cursor = ''; setTool(store.tool, store.shapeType); }
  });

  boardStage.addEventListener('wheel', (e) => {
    if (e.target.closest('.side-drawer, .modal, .board-widget .bw-body, .desmos-frame')) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (store.settings.wheelMode === 'alwaysZoom' || e.ctrlKey || e.metaKey) {
      ctrlWheelZoom(e, e.clientX, e.clientY);
    } else {
      store.cam.x -= e.deltaX; store.cam.y -= e.deltaY; applyCamera();
    }
  }, { passive: false });

  window.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.target.closest && e.target.closest('.side-drawer, .modal')) return;
    ctrlWheelZoom(e, e.clientX, e.clientY);
  }, { passive: false, capture: true });

  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(e.code)) {
      e.preventDefault();
      if (e.code === 'Digit0' || e.code === 'Numpad0') { store.cam = homeCam(); applyCamera(); }
      else zoomAt(window.innerWidth / 2, window.innerHeight / 2, /Minus|Subtract/.test(e.code) ? 0.86 : 1.16);
    }
  }, true);

  if (store.touchUI) {
    document.body.classList.add('touch-ui');
    boardStage.addEventListener('pointerdown', (e) => { if (!(e.target.closest && e.target.closest(UI_TARGETS))) stageDown(e); });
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

  let gestureScale = 1;
  const gestureOverUi = (e) => e.target && e.target.closest && e.target.closest('.desmos-frame, .side-drawer, .modal');
  document.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureScale = 1; }, { passive: false });
  document.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    const f = e.scale / gestureScale; gestureScale = e.scale;
    if (touchPts.size >= 2 || gestureOverUi(e)) return;
    const x = Number.isFinite(e.clientX) ? e.clientX : window.innerWidth / 2;
    const y = Number.isFinite(e.clientY) ? e.clientY : window.innerHeight / 2;
    zoomAt(x, y, f);
  }, { passive: false });
  document.addEventListener('gestureend', (e) => e.preventDefault(), { passive: false });

  $('boardZoomOut').onclick = () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 0.86);
  $('boardZoomIn').onclick = () => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1.16);
  $('boardZoomReset').onclick = () => { store.cam = homeCam(); applyCamera(); };
  $('undoBtn').onclick = undo;
  $('redoBtn').onclick = redo;
  $('selDup').onclick = duplicateSel;
  $('selCopy').onclick = () => copySel();
  $('selDel').onclick = deleteSel;
  $('addGridBtn').onclick = () => {
    $('shapesMenu').classList.remove('show');
    pushUndo();
    const s = Math.min(window.innerWidth, window.innerHeight) * 0.5 / store.cam.z;
    const u = Math.max(14, Math.round(s / 12)), n = 6, size = 2 * n * u;
    const pos = findOpenSpot(size, size);
    store.objects.push({ id: newId(), own: store.clientId, type: 'grid', u, x: pos.x, y: pos.y, w: size, h: size });
    if (!['pen', 'shape'].includes(store.tool)) setTool('pen');
    renderBoard(); emit('board:save'); emit('board:broadcast');
    toast('Tap inside the grid to drop a point · drag its edge with Select');
  };

  window.__dbgObjects = () => store.objects;
  window.__dbgPeerTexts = () => store.peerTexts;
}