import { store, $, FONT_FAMILY, currentQ, toast, renderMath, logError, emit } from './state.js';

const DESMOS_SRC = 'https://www.desmos.com/api/v1.11/calculator.js?apiKey=dcb31709b452b1cf9dc26972add0fda6';
const TOPIC_NAMES = {
  linear: 'Linear', advanced: 'Advanced', ratios: 'Ratios & %', data: 'Data & Prob',
  geometry: 'Geometry', trig: 'Trig', circles: 'Circles', desmos: 'Desmos', strategy: 'Strategy'
};

/* ---- Find Open Space (never covers #questionCard or existing widgets) ---- */
export function findOpenSpot(w, h) {
  const card = $('questionCard');
  const cardH = card ? (card.offsetHeight || 420) : 420;
  const rects = [
    { x: -295, y: -240, w: 590, h: cardH },
    ...store.boardWidgets.map(wd => ({ x: wd.x, y: wd.y, w: wd.w || 380, h: wd.h || 340 }))
  ];
  const overlaps = (ax, ay) => {
    const pad = 22;
    return rects.some(r => ax < r.x + r.w + pad && ax + w + pad > r.x && ay < r.y + r.h + pad && ay + h + pad > r.y);
  };
  const candidates = [
    { x: 325, y: -240 },
    { x: 325, y: -240 + Math.max(h + 28, 390) },
    { x: -295 - w - 30, y: -240 },
    { x: -295, y: -240 + cardH + 30 },
    { x: 325 + w + 28, y: -240 },
    { x: 325, y: 190 }
  ];
  for (const c of candidates) {
    if (!overlaps(c.x, c.y)) return c;
  }
  const n = store.boardWidgets.length;
  return { x: 325 + n * 28, y: -240 + n * 28 };
}

/* ---- Desmos Lamport Expression Sync ---- */
function canon(x) {
  if (Array.isArray(x)) return '[' + x.map(canon).join(',') + ']';
  if (x && typeof x === 'object') return '{' + Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}';
  return JSON.stringify(x);
}

export function shareableDesmos(st) {
  if (!st) return st;
  const copy = { ...st, graph: { ...(st.graph || {}) } };
  Object.keys(copy.graph).forEach(k => { if (k === 'viewport' || k.startsWith('__')) delete copy.graph[k]; });
  return copy;
}

const desmosList = (st) => (st && st.expressions && st.expressions.list) || [];
const dBlank = (e) => !e || (e.type === 'expression' && !String(e.latex || '').trim());
const dLive = (st) => desmosList(st).filter(e => !dBlank(e));
const dJ = (e) => e ? canon({ ...e, id: undefined }) : null;

let dClock = 0, dQid = null, desmosSendTimer = null;
const dMeta = new Map();
const dKeyOf = new Map();
const dPending = new Map();
const dNewer = (a, b) => !b || a.v > b.v || (a.v === b.v && String(a.by) > String(b.by));

function dEnsureQ() {
  const q = currentQ().id;
  if (dQid !== q) { dQid = q; dMeta.clear(); dKeyOf.clear(); dPending.clear(); }
}

export function rememberDesmosIds(state) {
  dEnsureQ();
  dLive(state).forEach(e => {
    if (!dKeyOf.has(e.id)) {
      const k = dMeta.has(e.id) ? 'seed:' + e.id : e.id;
      dKeyOf.set(e.id, k);
      dMeta.set(k, { v: 0, by: '', j: dJ(e), lid: e.id });
    }
  });
  if (!dMeta.has('__graph')) dMeta.set('__graph', { v: 0, by: '', j: canon(shareableDesmos(state).graph || {}) });
}

function dCollect() {
  dEnsureQ();
  const st = store.desmosCalc.getState(), list = dLive(st), out = [], seen = new Set();
  list.forEach(e => {
    let k = dKeyOf.get(e.id);
    if (!k) { k = store.peerId + ':' + e.id; dKeyOf.set(e.id, k); }
    seen.add(k);
    const m = dMeta.get(k), j = dJ(e);
    if (!m || m.j !== j) { const v = ++dClock; dMeta.set(k, { v, by: store.peerId, j, lid: e.id }); out.push({ k, v, by: store.peerId, e }); }
  });
  dMeta.forEach((m, k) => {
    if (k === '__graph' || seen.has(k) || m.j === null || dPending.has(k)) return;
    const v = ++dClock; dMeta.set(k, { ...m, v, by: store.peerId, j: null }); out.push({ k, v, by: store.peerId, e: null });
  });
  const g = shareableDesmos(st).graph || {}, gj = canon(g), gm = dMeta.get('__graph');
  if (!gm || gm.j !== gj) { const v = ++dClock; dMeta.set('__graph', { v, by: store.peerId, j: gj }); out.push({ k: '__graph', v, by: store.peerId, e: g }); }
  return out;
}

export function dSnapshot() {
  if (!store.desmosCalc) return null;
  dCollect();
  const st = store.desmosCalc.getState(), byId = new Map(dLive(st).map(e => [e.id, e])), out = [];
  dMeta.forEach((m, k) => out.push({
    k, v: m.v, by: m.by,
    e: k === '__graph' ? (shareableDesmos(st).graph || {}) : (m.j === null ? null : byId.get(m.lid) || null)
  }));
  return out;
}

function dWrite(r, lid, l) {
  const calc = store.desmosCalc;
  if (r.k === '__graph') {
    const st = calc.getState(), vp = st.graph && st.graph.viewport;
    const merged = { ...st, graph: { ...(r.e || {}) } };
    if (vp) merged.graph.viewport = vp;
    calc.setState(merged, { allowUndo: false });
    dMeta.set('__graph', { v: r.v, by: r.by, j: canon(shareableDesmos(calc.getState()).graph || {}) });
    return;
  }
  if (r.e === null) { if (l) calc.removeExpression({ id: lid }); dMeta.set(r.k, { v: r.v, by: r.by, j: null, lid }); return; }
  const e = { ...r.e, id: lid };
  if (e.type === 'expression' || e.type === 'table') {
    if (l && l.type !== e.type) calc.removeExpression({ id: lid });
    calc.setExpression(e);
  } else {
    const st = calc.getState(), list = desmosList(st).slice(), i = list.findIndex(x => x.id === lid);
    if (i >= 0) list[i] = e; else list.push(e);
    calc.setState({ ...st, expressions: { ...(st.expressions || {}), list } }, { allowUndo: false });
  }
  dKeyOf.set(lid, r.k);
  const now = desmosList(calc.getState()).find(x => x.id === lid);
  dMeta.set(r.k, { v: r.v, by: r.by, j: now ? dJ(now) : dJ(e), lid });
}

function dLidFor(k, r, usedIds) {
  const m = dMeta.get(k); if (m && m.lid) return m.lid;
  const want = r.e && r.e.id;
  if (want && !usedIds.has(want) && !dKeyOf.has(want)) return want;
  let id; do { id = 'r' + Math.random().toString(36).slice(2, 8); } while (usedIds.has(id) || dKeyOf.has(id));
  return id;
}

export function dApply(entries, full = false) {
  const calc = store.desmosCalc;
  if (!calc || !Array.isArray(entries)) return;
  dEnsureQ();
  const all = desmosList(calc.getState()), used = new Set(all.map(e => e.id));
  const byId = new Map(all.filter(e => !dBlank(e)).map(e => [e.id, e]));
  const busy = calc.selectedExpressionId;
  let graph = null;
  entries.forEach(r0 => {
    if (!r0 || !Number.isFinite(r0.v)) return;
    const k = r0.k || r0.id; if (!k) return;
    const r = { ...r0, k, e: k !== '__graph' && dBlank(r0.e) ? null : r0.e };
    dClock = Math.max(dClock, r.v);
    const m = dMeta.get(k);
    if (!dNewer(r, m)) return;
    if (k === '__graph') { graph = r; return; }
    const lid = dLidFor(k, r, used); used.add(lid);
    const l = byId.get(lid);
    if (l && m && dJ(l) !== m.j && dJ(l) !== dJ(r.e)) return;
    if (lid === busy) { dPending.set(k, r); return; }
    if (r.e === null && !l) { dMeta.set(k, { v: r.v, by: r.by, j: null, lid }); return; }
    dWrite(r, lid, l);
  });
  if (graph) { if (busy) dPending.set('__graph', graph); else dWrite(graph); }
  if (full) {
    const keys = new Set(entries.map(r => r && (r.k || r.id)));
    [...byId.values()].forEach(e => {
      const k = dKeyOf.get(e.id), m = k && dMeta.get(k);
      if (k && !keys.has(k) && m && m.v === 0 && m.j === dJ(e) && e.id !== busy) {
        calc.removeExpression({ id: e.id }); dMeta.delete(k); dKeyOf.delete(e.id);
      }
    });
  }
}

export function applyDesmosState(state) {
  const calc = store.desmosCalc;
  if (!calc || !state) return;
  dEnsureQ();
  if ([...dMeta.values()].some(m => m.v > 0)) return;
  const merged = { ...shareableDesmos(state) }, vp = calc.getState().graph;
  if (vp && vp.viewport) merged.graph = { ...merged.graph, viewport: vp.viewport };
  if (canon(shareableDesmos(calc.getState())) !== canon(shareableDesmos(state))) calc.setState(merged, { allowUndo: false });
  dMeta.clear(); dKeyOf.clear(); rememberDesmosIds(calc.getState());
}

function onDesmosSelectionChange() {
  const calc = store.desmosCalc;
  if (!calc || !dPending.size) return;
  const busy = calc.selectedExpressionId;
  const all = desmosList(calc.getState()), byId = new Map(all.filter(e => !dBlank(e)).map(e => [e.id, e])), used = new Set(all.map(e => e.id));
  [...dPending.entries()].forEach(([k, r]) => {
    const m = dMeta.get(k), lid = k === '__graph' ? null : dLidFor(k, r, used);
    if ((lid && lid === busy) || (k === '__graph' && busy)) return;
    dPending.delete(k);
    if (!dNewer(r, m)) return;
    const l = lid ? byId.get(lid) : null;
    if (k !== '__graph' && l && m && dJ(l) !== m.j) return;
    dWrite(r, lid, l);
  });
}

export function dMergeIntoSaved(entries) {
  const st = store.savedDesmosState ? JSON.parse(JSON.stringify(store.savedDesmosState)) : { expressions: { list: [] }, graph: {} };
  const list = desmosList(st);
  entries.forEach(r => {
    const k = r && (r.k || r.id); if (!k) return;
    if (k === '__graph') { st.graph = { ...(r.e || {}), ...(st.graph && st.graph.viewport ? { viewport: st.graph.viewport } : {}) }; return; }
    const id = (r.e && r.e.id) || String(k).split(':').pop();
    const i = list.findIndex(x => x.id === id);
    if (r.e === null || dBlank(r.e)) { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = r.e; else list.push(r.e);
  });
  st.expressions = { ...(st.expressions || {}), list };
  store.savedDesmosState = st;
}

function onLocalDesmosChange() {
  clearTimeout(desmosSendTimer);
  desmosSendTimer = setTimeout(() => {
    if (!store.desmosCalc) return;
    const st = store.desmosCalc.getState();
    store.savedDesmosState = st;
    emit('board:save');
    const lines = dCollect();
    if (!lines.length) return;
    if (!store.roomCode || (store.tutorLocked && !store.isHost)) return;
    emit('desmos:lines', { lines, state: st });
  }, 350);
}

/* ---- Desmos Composite Snapshot ---- */
function formatDesmosLatex(expr) {
  if (expr.type === 'table' && expr.columns) {
    return 'Table: ' + expr.columns.map(c => c.latex + (c.values && c.values.length ? `=[${c.values.slice(0, 3).join(',')}]` : '')).join(' | ');
  }
  let s = (expr.latex || '')
    .replace(/\\left|\\right/g, '').replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^}]+)\}/g, '√($1)').replace(/\\pi/g, 'π').replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×').replace(/\\le/g, '≤').replace(/\\ge/g, '≥').replace(/\\sim/g, '~')
    .replace(/\\theta/g, 'θ').replace(/\^2/g, '²').replace(/\^3/g, '³')
    .replace(/\\text\{([^}]+)\}/g, '$1').replace(/[{}]/g, '');
  const calc = store.desmosCalc;
  if (calc && calc.expressionAnalysis && calc.expressionAnalysis[expr.id]) {
    const ev = calc.expressionAnalysis[expr.id].evaluation;
    if (ev && typeof ev.value === 'number' && !s.includes('=')) s += `  = ${Math.round(ev.value * 10000) / 10000}`;
  }
  return s;
}

export function buildDesmosComposite(totalW = 700, H = 360, pixelRatio = 1) {
  return new Promise((resolve) => {
    const calc = store.desmosCalc;
    if (!calc) return resolve(null);
    const exprs = calc.getExpressions().filter(e => (e.latex && e.latex.trim()) || e.type === 'table');
    const exprW = totalW >= 560 ? 240 : Math.round(totalW * 0.4);
    const graphW = Math.max(120, Math.round(totalW - exprW));
    const maxChars = Math.max(10, Math.floor((exprW - 32) / 7));
    calc.asyncScreenshot({ width: graphW, height: H, showLabels: true, targetPixelRatio: pixelRatio }, (graphUrl) => {
      const gImg = new Image();
      gImg.onload = () => {
        const c = document.createElement('canvas');
        c.width = Math.round((exprW + graphW) * pixelRatio); c.height = Math.round(H * pixelRatio);
        const g = c.getContext('2d');
        g.scale(pixelRatio, pixelRatio);
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, exprW + graphW, H);
        g.fillStyle = '#FFF9F0'; g.fillRect(0, 0, exprW, 28);
        g.strokeStyle = '#EAD8C6'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(0, 28); g.lineTo(exprW, 28); g.moveTo(exprW, 0); g.lineTo(exprW, H); g.stroke();
        g.fillStyle = '#2A1D16'; g.font = `bold 11px ${FONT_FAMILY}`;
        g.fillText('DESMOS EXPRESSIONS', 10, 18);
        let y = 46;
        for (let i = 0; i < exprs.length && y < H - 8; i++) {
          const ex = exprs[i];
          g.fillStyle = ex.color || '#2A1D16';
          g.beginPath(); g.arc(14, y - 4, 5, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#2A1D16'; g.font = `600 12px ${FONT_FAMILY}`;
          const txt = `${i + 1}. ${formatDesmosLatex(ex)}`;
          g.fillText(txt.slice(0, maxChars), 26, y);
          if (txt.length > maxChars) { y += 15; g.fillText(txt.slice(maxChars, maxChars * 2), 26, y); }
          g.strokeStyle = '#F6E6D0'; g.beginPath(); g.moveTo(6, y + 8); g.lineTo(exprW - 6, y + 8); g.stroke();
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

export async function snapshotDesmosComposite() {
  if (!store.desmosCalc) { toast('Put Desmos on board first'); return; }
  const c = await buildDesmosComposite(700, 360, 1);
  if (c) emit('board:pinImage', c.toDataURL('image/png'));
}

/* ---- Formula Cards & Board Widgets ---- */
const desmosReadyCbs = [];
const whenDesmosReady = (cb) => { if (store.desmosCalc) cb(); else desmosReadyCbs.push(cb); };
function flushDesmosReady() {
  desmosReadyCbs.splice(0).forEach(cb => { try { cb(); } catch (e) { logError('desmosReady', e); } });
}

export function putInDesmos(lines, opts = {}) {
  if (!$('desmosBoardWidget')) spawnDesmosOnBoard();
  if (!store.desmosCalc) {
    toast('Opening Desmos…');
    whenDesmosReady(() => putInDesmos(lines, opts));
    return;
  }
  if (opts.degreeMode !== undefined) {
    store.desmosCalc.updateSettings({ degreeMode: opts.degreeMode });
    toast(opts.degreeMode ? 'Desmos switched to Degrees' : 'Desmos switched to Radians');
  } else toast('Put in Desmos');
  lines.forEach((l, i) => store.desmosCalc.setExpression(typeof l === 'string' ? { id: 'card' + i, latex: l } : Object.assign({}, l, { id: 'card' + i })));
  for (let i = lines.length; i < 8; i++) store.desmosCalc.removeExpression({ id: 'card' + i });
}

const cardApi = () => ({ renderMath, putInDesmos });

export function filterCards(topic, query) {
  const q = (query || '').trim().toLowerCase();
  const matchedIds = currentQ().formulas || [];
  const items = store.FORMULAS.filter(f => {
    if (q) return store.CK && store.CK.isV2(f) ? store.CK.searchText(f).includes(q) : (f.title + f.note + f.math + f.topic).toLowerCase().includes(q);
    if (topic === 'task') return matchedIds.includes(f.id);
    if (topic === 'all') return true;
    return f.topic === topic;
  });
  if (!q && topic === 'task') items.sort((a, b) => matchedIds.indexOf(a.id) - matchedIds.indexOf(b.id));
  return items;
}

export function renderFormulas() {
  const list = $('formulaList');
  if (!list) return;
  const items = filterCards(store.formulaTopic, $('formulaSearch').value);
  list.innerHTML = '';
  if (!items.length) {
    list.innerHTML = '<div style="font-size:13px;color:var(--mut);">No match. Try "All".</div>';
    return;
  }
  items.forEach(f => {
    if (store.CK && store.CK.isV2(f)) {
      const wrap = document.createElement('div');
      wrap.innerHTML = store.CK.render(f, 'drawer');
      const el = wrap.firstElementChild;
      list.appendChild(el);
      el.querySelector('.k-pin').onclick = (e) => { e.stopPropagation(); spawnFormulaOnBoard(f.id); };
      store.CK.hydrate(el, f, cardApi());
      return;
    }
    const card = document.createElement('div'); card.className = 'f-card';
    const vis = document.createElement('div'); vis.className = 'f-card-vis'; vis.innerHTML = f.svg || '';
    const body = document.createElement('div');
    const titleRow = document.createElement('div'); titleRow.className = 'f-card-title';
    const titleSpan = document.createElement('span'); titleSpan.textContent = f.title;
    const pinBtn = document.createElement('button'); pinBtn.className = 'pin-mini-btn'; pinBtn.textContent = '+ Board';
    pinBtn.onclick = () => spawnFormulaOnBoard(f.id);
    titleRow.append(titleSpan, pinBtn);
    const mathEl = document.createElement('div'); mathEl.className = 'f-card-math'; mathEl.textContent = f.math;
    const noteEl = document.createElement('div'); noteEl.className = 'f-card-note'; noteEl.textContent = f.note;
    body.append(titleRow, mathEl, noteEl);
    if (f.trap) {
      const trapEl = document.createElement('div'); trapEl.className = 'f-card-trap'; trapEl.textContent = 'Trap: ' + f.trap;
      body.appendChild(trapEl);
    }
    card.append(vis, body);
    list.appendChild(card);
  });
  renderMath(list);
}

function makeWidgetInteractive(el, wd, onResize) {
  const head = el.querySelector('.bw-head'), res = el.querySelector('.bw-resize');
  let drag = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.button === Number(store.settings.panButton) || e.target.tagName === 'BUTTON') return;
    e.stopPropagation();
    drag = { mode: 'move', sx: e.clientX, sy: e.clientY, ox: wd.x, oy: wd.y };
    head.setPointerCapture(e.pointerId);
    el.classList.add('lifted');
  });
  res.addEventListener('pointerdown', (e) => {
    if (e.button === Number(store.settings.panButton)) return;
    e.stopPropagation();
    drag = { mode: 'resize', sx: e.clientX, sy: e.clientY, ow: wd.w, oh: wd.h };
    res.setPointerCapture(e.pointerId);
  });
  const onMove = (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.sx) / store.cam.z, dy = (e.clientY - drag.sy) / store.cam.z;
    if (drag.mode === 'move') {
      wd.x = drag.ox + dx; wd.y = drag.oy + dy;
      el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px';
    } else {
      wd.w = Math.max(220, drag.ow + dx); wd.h = Math.max(110, drag.oh + dy);
      el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';
      if (onResize) onResize();
    }
  };
  const onUp = () => {
    el.classList.remove('lifted');
    if (drag) { drag = null; emit('board:save'); emit('board:broadcast'); }
  };
  [head, res].forEach(h => {
    h.addEventListener('pointermove', onMove);
    h.addEventListener('pointerup', onUp);
    h.addEventListener('pointercancel', onUp);
  });
}

export function spawnFormulaOnBoard(formulaId) {
  const f = store.cardById(formulaId); if (!f) return;
  const v2 = store.CK && store.CK.isV2(f);
  const w = v2 ? 400 : 350, h = v2 ? 540 : 190;
  const pos = findOpenSpot(w, h);
  const wd = { id: 'bw_' + Date.now(), kind: 'formula', formulaId: f.id, x: pos.x, y: pos.y, w, h, scaleMode: true, baseW: w, contentScale: 1 };
  store.boardWidgets.push(wd);
  renderBoardWidget(wd);
  emit('board:save');
  emit('board:broadcast');
  toast('Formula placed on board');
}

export function spawnDesmosOnBoard(existing = null) {
  if ($('desmosBoardWidget')) { toast('Desmos already on board'); return; }
  const w = 460, h = 390;
  const pos = existing ? { x: existing.x, y: existing.y } : findOpenSpot(w, h);
  const wd = existing || { id: 'bw_desmos', kind: 'desmos', x: pos.x, y: pos.y, w, h };
  if (!existing) store.boardWidgets.push(wd);
  renderBoardWidget(wd);
  emit('board:save');
  if (!existing) emit('board:broadcast');
}

export function spawnCardsOnBoard() {
  if ($('cardsBoardWidget')) { toast('Formulas window already on board'); return; }
  const w = 420, h = 560;
  const pos = findOpenSpot(w, h);
  const wd = { id: 'bw_cards', kind: 'cards', x: pos.x, y: pos.y, w, h, topic: 'task', q: '', cardId: null, scroll: 0, uc: null };
  store.boardWidgets = store.boardWidgets.filter(x => x.id !== 'bw_cards');
  store.boardWidgets.push(wd);
  renderBoardWidget(wd);
  emit('board:save');
  emit('board:broadcast');
}

function renderCardsWidget(el, wd) {
  el.id = 'cardsBoardWidget';
  el.innerHTML = `
    <div class="bw-head"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📐 Formulas · shared</span><div style="display:flex;gap:3px;"><button class="bw-close" title="Close">✕</button></div></div>
    <div class="bw-body cw">
      <div class="cw-top">
        <div class="cw-row1"><button class="cw-btn" data-cw="list" title="Back to the list">☰</button><button class="cw-btn" data-cw="prev" title="Previous card">‹</button><span class="cw-pos"></span><button class="cw-btn" data-cw="next" title="Next card">›</button><input class="cw-search" type="text" placeholder="Search cards…" /></div>
        <div class="cw-chips">${$('topicChips').innerHTML}</div>
      </div>
      <div class="cw-view"><div class="cw-zoom"></div></div>
    </div>
    <div class="bw-resize"></div>`;
  const box = el.querySelector('.cw-zoom');
  const view = el.querySelector('.cw-view'), search = el.querySelector('.cw-search'), posEl = el.querySelector('.cw-pos');
  let applyingScroll = false, sendTimer = null;
  const share = (delay = 0) => { clearTimeout(sendTimer); sendTimer = setTimeout(() => { emit('board:save'); emit('board:broadcast'); }, delay); };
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
    const f = wd.cardId ? store.cardById(wd.cardId) : null;
    const idx = f ? list.findIndex(x => x.id === f.id) : -1;
    el.querySelector('[data-cw="list"]').disabled = !f;
    el.querySelector('[data-cw="prev"]').disabled = !list.length || idx <= 0;
    el.querySelector('[data-cw="next"]').disabled = !list.length || (f ? idx === list.length - 1 || idx < 0 : false);
    posEl.textContent = f ? (idx >= 0 ? `${idx + 1} / ${list.length}` : '') : `${list.length} cards`;
    if (f && store.CK && store.CK.isV2(f)) {
      box.innerHTML = store.CK.render(f, 'board');
      store.CK.hydrate(view.querySelector('.k-card'), f, {
        renderMath, putInDesmos, widgetState: wd.uc, onWidgetState: (st) => { wd.uc = st; share(); }
      });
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
  el.querySelector('.bw-close').onclick = () => { el.remove(); store.boardWidgets = store.boardWidgets.filter(x => x.id !== wd.id); emit('board:save'); emit('board:broadcast'); };
  $('worldLayer').appendChild(el);
  draw();
  makeWidgetInteractive(el, wd, setScroll);
  el._sync = (nw) => {
    const key = JSON.stringify([wd.topic, wd.q, wd.cardId]), ucKey = JSON.stringify(wd.uc || null), sc = wd.scroll;
    Object.assign(wd, nw);
    el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px'; el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';
    if (JSON.stringify([wd.topic, wd.q, wd.cardId]) !== key) { draw(); return; }
    if (JSON.stringify(wd.uc || null) !== ucKey) { const m = view.querySelector('.k-widget'); if (m && m._setState) m._setState(wd.uc); }
    if (wd.scroll !== sc) setScroll();
  };
}

export function renderBoardWidget(wd) {
  const el = document.createElement('div');
  el.className = 'board-widget';
  el._wd = wd;
  el._qid = currentQ().id;
  el.style.left = wd.x + 'px'; el.style.top = wd.y + 'px'; el.style.width = wd.w + 'px'; el.style.height = wd.h + 'px';

  if (wd.kind === 'cards') { renderCardsWidget(el, wd); return; }

  if (wd.kind === 'formula') {
    const f = store.cardById(wd.formulaId) || store.FORMULAS[0];
    if (f.id !== wd.formulaId && store.CK && store.CK.isV2(f)) {
      wd.formulaId = f.id; wd.w = Math.max(wd.w || 0, 400); wd.h = Math.max(wd.h || 0, 540);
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
        ${store.CK && store.CK.isV2(f)
          ? `<div class="bw-scale-inner" style="padding:8px;transform-origin:0 0;">${store.CK.render(f, 'board')}</div>`
          : `<div class="bw-scale-inner" style="padding:8px;display:grid;grid-template-columns:80px minmax(0,1fr);gap:8px;align-items:center;transform-origin:0 0;">
              <div class="f-card-vis" style="width:80px;height:68px;">${f.svg || ''}</div>
              <div style="min-width:0;"><div class="f-card-math">${f.math}</div><div class="f-card-note">${f.note}</div>${f.trap ? `<div class="f-card-trap">Trap: ${f.trap}</div>` : ''}</div>
            </div>`}
      </div>
      <div class="bw-resize"></div>`;
    const inner = el.querySelector('.bw-scale-inner'), toggleBtn = el.querySelector('.bw-scale-toggle');
    const applyWidgetScale = () => {
      if (wd.scaleMode === undefined) wd.scaleMode = true;
      if (!wd.baseW) wd.baseW = wd.w || 350;
      if (!wd.contentScale) wd.contentScale = 1;
      if (wd.scaleMode) wd.contentScale = Math.max(0.6, Math.min(3, wd.w / wd.baseW));
      const s = wd.contentScale;
      inner.style.transform = `scale(${s})`;
      inner.style.width = `${100 / s}%`;
      toggleBtn.textContent = wd.scaleMode ? 'Aa: Scale' : 'Aa: Lock';
      toggleBtn.style.background = wd.scaleMode ? 'var(--k)' : 'transparent';
      toggleBtn.style.color = wd.scaleMode ? 'var(--wh)' : 'var(--tx)';
    };
    toggleBtn.onclick = (e) => {
      e.stopPropagation(); wd.scaleMode = !wd.scaleMode;
      if (wd.scaleMode) wd.baseW = wd.w / (wd.contentScale || 1);
      applyWidgetScale(); emit('board:save'); emit('board:broadcast');
    };
    el.querySelector('.bw-scale-reset').onclick = (e) => {
      e.stopPropagation(); wd.contentScale = 1; wd.baseW = wd.w;
      applyWidgetScale(); emit('board:save'); emit('board:broadcast');
    };
    el.querySelector('.bw-close').onclick = () => { el.remove(); store.boardWidgets = store.boardWidgets.filter(x => x.id !== wd.id); emit('board:save'); emit('board:broadcast'); };
    $('worldLayer').appendChild(el);
    if (store.CK && store.CK.isV2(f)) store.CK.hydrate(el.querySelector('.k-card'), f, Object.assign(cardApi(), {
      widgetState: wd.uc, onWidgetState: (st) => { wd.uc = st; emit('board:save'); emit('board:broadcast'); }
    }));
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
        <span>📈 Desmos (${store.settings.desmosAngles === 'deg' ? 'Deg' : 'Rad'})</span>
        <div><button id="bwSnapDesmos" title="Pin equations + graph snapshot to board">📸</button><button id="bwSaveDesmos" title="Save graph">💾</button><button class="bw-close">✕</button></div>
      </div>
      <div class="bw-body"><div id="desmosMount" style="width:100%;height:100%;"></div></div><div class="bw-resize"></div>`;
    el.querySelector('.bw-close').onclick = () => {
      if (store.desmosCalc) store.savedDesmosState = store.desmosCalc.getState();
      store.desmosCalc = null; el.remove();
      store.boardWidgets = store.boardWidgets.filter(x => x.id !== wd.id);
      emit('board:save'); emit('board:broadcast');
    };
    $('worldLayer').appendChild(el);
    const mount = el.querySelector('#desmosMount');
    const frame = document.createElement('iframe');
    frame.className = 'desmos-frame'; frame.title = 'Desmos';
    frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}#c{position:absolute;inset:0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;color:#6E5A4C}</style><script src="${DESMOS_SRC}" onerror="window.__desmosErr=true"><\/script></head><body><div id="c">Loading Desmos…</div></body></html>`;
    mount.appendChild(frame);
    frame.addEventListener('load', () => {
      const w = frame.contentWindow;
      if (!el.isConnected || !w) return;
      if (w.__desmosErr || !w.Desmos) {
        mount.innerHTML = '<div style="padding:18px;font-size:13px;color:var(--mut);">Offline — paste a photo onto the board with Ctrl+V.</div>';
        return;
      }
      const cDiv = w.document.getElementById('c'); cDiv.textContent = '';
      const calc = store.desmosCalc = w.Desmos.GraphingCalculator(cDiv, {
        degreeMode: store.settings.desmosAngles === 'deg',
        clearIntoDegreeMode: store.settings.desmosAngles === 'deg',
        projectorMode: store.zenOn && store.settings.zenProj
      });
      if (store.savedDesmosState) calc.setState(store.savedDesmosState, { allowUndo: false });
      rememberDesmosIds(calc.getState());
      if (store.roomChannel && store.roomCode) {
        const lines = dSnapshot();
        if (lines && lines.length) emit('desmos:lines', { lines, initialOnly: true });
      }
      calc.observeEvent('change', onLocalDesmosChange);
      try { calc.observe('selectedExpressionId', onDesmosSelectionChange); } catch (e) { logError('desmos:observe', e); }
      w.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') emit('win:active', null);
        if ((ev.ctrlKey || ev.metaKey) && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(ev.code)) {
          ev.preventDefault(); window.dispatchEvent(new KeyboardEvent('keydown', { code: ev.code, key: ev.key, ctrlKey: true }));
        }
      });
      w.addEventListener('wheel', (ev) => {
        if (!(ev.ctrlKey || ev.metaKey)) return;
        ev.preventDefault();
        const r = frame.getBoundingClientRect(), k = r.width / (frame.offsetWidth || r.width);
        emit('cam:ctrlWheel', { ev, x: r.left + ev.clientX * k, y: r.top + ev.clientY * k });
      }, { passive: false });
      w.document.addEventListener('gesturestart', (ev) => ev.preventDefault(), { passive: false });
      w.document.addEventListener('gesturechange', (ev) => ev.preventDefault(), { passive: false });
      w.addEventListener('pointerdown', () => { if (store.activeWin !== el) emit('win:active', el); });
      flushDesmosReady();
    });
    el.querySelector('#bwSaveDesmos').onclick = () => {
      if (!store.desmosCalc) return;
      store.savedDesmosState = store.desmosCalc.getState();
      emit('board:save'); toast('Desmos saved');
    };
    el.querySelector('#bwSnapDesmos').onclick = snapshotDesmosComposite;
    makeWidgetInteractive(el, wd, () => { if (store.desmosCalc) store.desmosCalc.resize(); });
  }
}

export function applyRemoteWidgets(widgets, desmosState, desmosLines) {
  widgets = Array.isArray(widgets) ? widgets.map(w => ({ ...w })) : [];
  if (desmosState !== undefined && !(Array.isArray(desmosLines) && store.desmosCalc)) store.savedDesmosState = desmosState || null;
  const remoteDesmos = widgets.find(w => w.kind === 'desmos');
  const desmosEl = $('desmosBoardWidget');
  const keep = {};
  document.querySelectorAll('.board-widget').forEach(el => {
    if (el === desmosEl) return;
    const w = el._wd, r = w && widgets.find(x => x.id === w.id);
    if (r && el._sync && el._qid === currentQ().id && r.kind === w.kind && (w.kind !== 'formula' || r.formulaId === w.formulaId)) keep[w.id] = el;
    else el.remove();
  });
  const keepDesmos = !!(desmosEl && remoteDesmos && desmosEl._wd);
  if (desmosEl && !keepDesmos) { desmosEl.remove(); store.desmosCalc = null; }
  store.boardWidgets = widgets;
  widgets.forEach((wd, i) => {
    if (wd.kind === 'desmos' && keepDesmos) {
      const local = Object.assign(desmosEl._wd, wd);
      store.boardWidgets[i] = local;
      desmosEl.style.left = local.x + 'px'; desmosEl.style.top = local.y + 'px';
      desmosEl.style.width = local.w + 'px'; desmosEl.style.height = local.h + 'px';
      if (store.desmosCalc) store.desmosCalc.resize();
      if (Array.isArray(desmosLines) && store.desmosCalc) dApply(desmosLines, true);
      else if (desmosState !== undefined) applyDesmosState(store.savedDesmosState);
    } else if (keep[wd.id]) {
      keep[wd.id]._sync(wd);
      store.boardWidgets[i] = keep[wd.id]._wd;
    } else {
      renderBoardWidget(wd);
    }
  });
}

export function initWidgets() {
  $('topicChips').querySelectorAll('.chip-btn').forEach(b => {
    b.onclick = () => {
      $('topicChips').querySelectorAll('.chip-btn').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      store.formulaTopic = b.dataset.topic;
      renderFormulas();
    };
  });
  $('formulaSearch').oninput = renderFormulas;
  $('spawnDesmosOnBoardBtn').onclick = () => spawnDesmosOnBoard();
  $('desmosRegPresetBtn').onclick = () => {
    if (!store.desmosCalc) spawnDesmosOnBoard();
    whenDesmosReady(() => {
      store.desmosCalc.setExpressions([
        { id: 'tbl', type: 'table', columns: [{ latex: 'x_1', values: [] }, { latex: 'y_1', values: [] }] },
        { id: 'reg', latex: 'y_1 \\sim m x_1 + b' }
      ]);
      toast('Empty regression table added');
    });
  };
  $('saveDesmosBtn').onclick = () => {
    if (!store.desmosCalc) return;
    store.savedDesmosState = store.desmosCalc.getState();
    emit('board:save'); toast('Desmos saved');
  };
  $('snapDesmosBtn').onclick = snapshotDesmosComposite;
  window.__dbgDesmos = () => store.desmosCalc;
}