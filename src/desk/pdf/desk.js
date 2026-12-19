/**
 * desk/pdf/desk.js — the PDF Desk: an uploaded paper as its real pages, to write on.
 *
 * The accepted design is PDF-Desk.dc.html, in plain DOM. Pieces, each in its own
 * file so that all the arithmetic is checked in Node (tools/check_desk.mjs):
 *
 *   layout.js   the grid, Infinite / Pages, zoom, splits ("room"), page <-> screen
 *   budget.js   canvas pixel caps (iOS 5,242,880), which pages get a canvas
 *   render.js   pdf.js behind a queue that never starts while a stroke is going down
 *   inkpage.js  what is stored for ink and rooms (page fractions; `pdfink:` / `pdfsplit:`)
 *   keys.js     the answer tabs, the chip, the jump to the key, the way back
 *   files.js    the PDF files themselves (OPFS, and his account's bucket)
 *   papers.js   which papers there are
 *
 * Ink is the board's: the same stroke shape, the same painter and the same
 * scratch-out test (desk/ink.js), the same undo (desk/board.js createUndo, over
 * this paper's strokes), and the Surface descriptor of the board decides where a
 * page's ink is kept. What this file adds is only pointer handling for pages.
 *
 * It is loaded with import() the first time a paper is opened, and is solo:
 * nothing here is sent to a room.
 */
import { createUndo } from '../board.js';
import { paintStroke, scribbleBox, mostlyInside, scratchHits, sweepBox, sweepHits, strokeNear } from '../ink.js';
import { isIOS, keepCount, maxPixels, planBase, planRegion, wantedPages } from './budget.js';
import { deskState } from './state.js';
import { createRenderer } from './render.js';
import { listPapers, loadPaper } from './papers.js';
import {
  MAX_COLS, MAX_ROWS, clamp, contentToDisplay, displayToContent, layoutView, pageTiles,
  perScreen, pointAt, scrollForPage, sortSplits, splitTop, step, whereLabel, zoomAround, afterGridChange,
} from './layout.js';
import {
  INK_BASE_W, canCloseSplit, displayPoints, minSplitHeight, newStroke, pageInkKey, parseInkKey, penPx, setSplit, splitsFromRecord,
  splitsKey, splitsToRecord, storePoint, strokesFromRecord, zoneOf,
} from './inkpage.js';
import { answerText, backLabel, keyTarget, placeChip, placeTabs, popJump, pushJump, questionsOnPage } from './keys.js';

const PREF_KEY = 'tira.pdfdesk';
const WIDTH_STEPS = [2, 3.5, 6];

const ICON = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  hand: '<path d="M8 12V6a1.5 1.5 0 013 0v5M11 11V4.5a1.5 1.5 0 013 0V11M14 11V6.5a1.5 1.5 0 013 0V15c0 3.5-2.6 6-6 6-2.6 0-4.3-1.3-5.4-3.4L4 14.6a1.5 1.5 0 012.6-1.5L8 15"/>',
  pen: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/><path d="M14 7l3.5 3.5"/>',
  marker: '<path d="M9.5 14.5L7 20h4.5l1.5-2.5"/><path d="M9 14l8-10 4 3.2-8 10z"/>',
  eraser: '<path d="M4.5 15.5l9-9 6 6-6.5 6.5H8.5z"/><path d="M10 9.5l6 6M13 19h7"/>',
  inf: '<path d="M6 3h12v7H6zM6 14h12v10"/>',
  pages: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  jump: '<path d="M7 17L17 7M9 7h8v8"/>',
  ns: '<path d="M12 3v18M7 8l5-5 5 5M7 16l5 5 5-5"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
};
const svg = (d, s = 20, extra = '') => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;

const CSS = `
.pdk-root{position:fixed;inset:0;z-index:8200;overflow:hidden;font-family:Fredoka,system-ui,sans-serif;color:#2A1D16;background-color:#F7EBDA;background-image:radial-gradient(#DFC5A8 1.2px,transparent 1.3px);background-size:22px 22px;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;outline:none}
.pdk-stage{position:absolute;inset:0;overflow:hidden;z-index:0}
.pdk-page{position:absolute;left:0;top:0;will-change:transform}
.pdk-sheet{position:absolute;inset:0;background:#fff;border:1.5px solid #CDB59C;border-radius:3px;box-shadow:0 2px 0 #E2CDB4,0 10px 22px -14px rgba(74,46,30,.45)}
.pdk-tile{position:absolute;left:0;overflow:hidden;pointer-events:none}
.pdk-tile canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
.pdk-tile canvas.pdk-detail{width:auto;height:auto}
.pdk-room{position:absolute;left:-1px;right:-1px;background-color:#FFF9F0;background-image:radial-gradient(#E6D2BA 1px,transparent 1.2px);background-size:14px 14px;border-top:1.5px dashed #CDB59C;border-bottom:1.5px dashed #CDB59C;pointer-events:none}
.pdk-ink,.pdk-live{position:absolute;pointer-events:none;display:block}
.pdk-num{position:absolute;right:6px;bottom:4px;font:500 11px Fredoka,sans-serif;color:#B9A08A;pointer-events:none}
.pdk-grip{position:absolute;left:-36px;width:28px;height:28px;margin-top:-14px;border:2px solid #4A2E1E;border-radius:9px;box-sizing:border-box;background:#FFF9F0;box-shadow:0 2px 0 #4A2E1E;display:flex;align-items:center;justify-content:center;cursor:ns-resize;touch-action:none;opacity:0;transition:opacity .14s ease;color:#4A2E1E;padding:0}
.pdk-page:hover .pdk-grip.have,.pdk-page.active .pdk-grip.have,.pdk-grip.on{opacity:1}
.pdk-grip.new{display:none}
.pdk-page.edge .pdk-grip.new,.pdk-page.active.touch .pdk-grip.new{display:flex;opacity:1}
.pdk-edge{position:absolute;left:-46px;top:0;width:46px;touch-action:none}
.pdk-seam{position:absolute;left:0;right:0;height:0;border-top:2px dashed #EBC27A;pointer-events:none;opacity:0}
.pdk-grip.on ~ .pdk-seam{opacity:1}
.pdk-tab{position:absolute;padding:0 8px 0 6px;border:1.5px solid #4A2E1E;border-left:0;border-radius:0 8px 8px 0;background:#EBC27A;box-shadow:0 2px 0 #4A2E1E;font:600 12px Fredoka,sans-serif;color:#2A1D16;display:flex;align-items:center;gap:3px;cursor:pointer;white-space:nowrap;transition:transform .14s ease,background-color .12s ease;touch-action:manipulation}
.pdk-tab:hover{transform:translateX(3px);background:#F8E2B4}
.pdk-mark{position:absolute;border-radius:4px;background:rgba(235,194,122,.55);box-shadow:0 0 0 2px #E2A443;transform-origin:0 50%;animation:pdkGlow .7s cubic-bezier(.22,.8,.3,1) both;pointer-events:none}
.pdk-chip{position:absolute;z-index:35;display:flex;align-items:center;gap:6px;height:40px;padding:0 5px 0 10px;box-sizing:border-box;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:13px;box-shadow:0 3px 0 #4A2E1E,0 12px 22px -12px rgba(74,46,30,.5);animation:pdkPeek .2s cubic-bezier(.22,.8,.3,1) both;white-space:nowrap}
.pdk-chip .q{font:500 13px Fredoka,sans-serif;color:#8A6A52}
.pdk-chip .a{min-width:30px;height:28px;padding:0 6px;box-sizing:border-box;border-radius:8px;background:rgba(235,194,122,.5);box-shadow:inset 0 0 0 1.5px #E2A443;display:flex;align-items:center;justify-content:center;font:600 19px Fredoka,sans-serif}
.pdk-chip button{width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:#6E5A4C;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.pdk-chip button:hover{background:#F6E6D0}
.pdk-back{position:absolute;left:24px;bottom:26px;z-index:30;height:48px;padding:0 18px 0 12px;border:2px solid #4A2E1E;border-radius:16px;background:#EBC27A;box-shadow:0 3px 0 #4A2E1E,inset 0 -5px 0 #D9A45A,inset 0 2px 0 #F8E2B4;font:600 16px Fredoka,sans-serif;color:#2A1D16;display:flex;align-items:center;gap:8px;cursor:pointer;animation:pdkBackIn .3s cubic-bezier(.22,.8,.3,1) both}
.pdk-back:active{transform:translateY(2px);box-shadow:0 0 0 #4A2E1E,inset 0 2px 0 #F8E2B4}
.pdk-back .n{min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#4A2E1E;color:#FFF9F0;font:600 12px Fredoka,sans-serif;display:inline-flex;align-items:center;justify-content:center}
.pdk-bar{z-index:30}
.pdk-bar .lbl{position:relative;padding:0 8px;font:500 15px Fredoka,sans-serif;white-space:nowrap;max-width:36vw;overflow:hidden;text-overflow:ellipsis}
.pdk-bar .lbl::after{content:"";position:absolute;left:8px;right:8px;bottom:2px;height:3px;border-radius:3px;background:#EBC27A;opacity:.9}
.pdk-bar .where{min-width:84px;text-align:center;font:500 14px Fredoka,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap}
.pdk-seg{display:flex;height:40px;padding:3px;box-sizing:border-box;border-radius:13px;background:#F6E6D0;gap:2px}
.pdk-seg .tbtn{height:34px;min-width:0;padding:0 12px;gap:6px;border-radius:10px}
.pdk-seg .tbtn.active{background:#FFF9F0;color:#2A1D16;border-color:#4A2E1E;box-shadow:0 2px 0 #4A2E1E;transform:none}
.pdk-pick{position:absolute;right:0;top:54px;z-index:40;padding:12px;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:16px;box-shadow:0 3px 0 #4A2E1E,0 16px 30px -14px rgba(74,46,30,.5)}
.pdk-pick .hint{font:500 13px Fredoka,sans-serif;color:#6E5A4C;margin-bottom:8px;white-space:nowrap}
.pdk-pick .cells{display:grid;grid-template-columns:repeat(5,30px);gap:5px}
.pdk-pick .cell{width:30px;height:38px;border:1.5px solid #CDB59C;border-radius:5px;box-sizing:border-box;background:#fff;cursor:pointer}
.pdk-pick .cell.on{background:#EBC27A;border-color:#4A2E1E}
.pdk-note{position:absolute;left:50%;bottom:92px;transform:translateX(-50%);z-index:50;max-width:min(520px,86vw);padding:8px 14px;border:2px solid #4A2E1E;border-radius:13px;background:#FFF9F0;box-shadow:0 3px 0 #4A2E1E;font:500 14px Fredoka,sans-serif;pointer-events:none}
.pdk-missing{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);z-index:20;width:min(460px,88vw);padding:22px 24px;border:2px solid #4A2E1E;border-radius:22px;background:#FFF9F0;box-shadow:0 4px 0 #4A2E1E;text-align:center}
.pdk-missing h3{margin:0 0 6px;font:600 20px Fredoka,sans-serif}
.pdk-missing p{margin:0 0 14px;font:400 15px/1.45 Fredoka,sans-serif;color:#6E5A4C}
.pdk-missing .drop{border:2px dashed #CDB59C;border-radius:16px;padding:22px 10px;font:500 15px Fredoka,sans-serif;color:#6E5A4C;cursor:pointer}
.pdk-missing .drop.over{background:#F6E6D0;border-color:#4A2E1E}
.pdk-list{position:fixed;z-index:8300;min-width:300px;max-width:min(440px,92vw);max-height:min(60vh,520px);overflow:auto;padding:8px;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:20px;box-shadow:0 4px 0 #4A2E1E}
.pdk-list .h{font:600 12px Fredoka,sans-serif;color:#6E5A4C;padding:6px 10px 2px}
.pdk-list .it{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;padding:6px 10px;border:0;border-radius:12px;background:transparent;color:#2A1D16;font:500 15px Fredoka,sans-serif;cursor:pointer;text-align:left}
.pdk-list .it:hover{background:#F6E6D0}
.pdk-list .it .p{margin-left:auto;font:500 13px Fredoka,sans-serif;color:#8A6A52;white-space:nowrap}
.pdk-list .none{padding:12px;font:400 14px/1.45 Fredoka,sans-serif;color:#6E5A4C}
@keyframes pdkGlow{0%{opacity:0;transform:scaleX(.6)}30%{opacity:1;transform:scaleX(1)}100%{opacity:1;transform:scaleX(1)}}
@keyframes pdkPeek{0%{opacity:0;scale:.92}100%{opacity:1;scale:1}}
@keyframes pdkBackIn{0%{opacity:0;translate:0 14px}100%{opacity:1;translate:0 0}}
@media (prefers-reduced-motion:reduce){.pdk-mark,.pdk-chip,.pdk-back{animation:none}.pdk-tab,.pdk-grip{transition:none}}
`;

function injectCss() {
  if (document.getElementById('pdkCss')) return;
  const s = document.createElement('style'); s.id = 'pdkCss'; s.textContent = CSS; document.head.appendChild(s);
}
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let idn = 0;
const newId = (p) => `${p}${Date.now().toString(36)}${(idn++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
async function sha256Hex(buf) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {Object} hooks  what the site hands the Desk (app.js wires these)
 * @param {{get:Function,set:Function,keys:Function}} hooks.kv
 * @param {ReturnType<import('./files.js').createPdfFiles>} hooks.files
 * @param {() => {tool:string, color:string, width:number}} hooks.getInk
 * @param {(tool:string) => void} hooks.setTool
 * @param {(color:string) => void} hooks.setColor
 * @param {(width:number) => void} hooks.setWidth
 * @param {() => string[]} hooks.colors
 * @param {() => string} hooks.clientId
 * @param {() => Object} hooks.settings   the site's settings (stylusOnly, scribbleErase, keybinds)
 * @param {(text:string) => void} [hooks.toast]
 */
export function createPdfDesk(hooks) {
  const ios = isIOS(typeof navigator !== 'undefined' ? navigator : null);
  const MAXPX = maxPixels(ios);
  /** @type {HTMLElement|null} */ let root = null;
  /** @type {Object|null} */ let S = null;
  let listEl = null, penSeen = false, spaceHeld = false, noteTimer = 0, raf = 0, settleTimer = 0, lastFlip = 0;
  const renderer = createRenderer({ getBytes: (sha) => hooks.files.get(sha), busy: () => !!(S && S.P && (S.P.mode === 'stroke' || S.P.mode === 'erase')) });

  const dpr = () => window.devicePixelRatio || 1;
  const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch { return {}; } };
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify({ mode: S.mode, rows: S.rows, cols: S.cols })); } catch { /* full */ } };
  const ink = () => hooks.getInk();
  const effTool = () => { const t = ink().tool; return ['pen', 'highlighter', 'eraser', 'cursor'].includes(t) ? t : 'pen'; };

  function note(text) {
    if (!root) { if (hooks.toast) hooks.toast(text); return; }
    let n = root.querySelector('.pdk-note');
    if (!n) { n = el('div', 'pdk-note'); root.appendChild(n); }
    n.textContent = text;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => n.remove(), 2800);
  }

  /* ------------------------------------------------------------------ the view */

  /** The view state the layout reads: the paper's, or the key page's while a key is open. */
  function vstate() {
    if (S.key) {
      const k = S.key;
      return { mode: 'pages', n: 1, aspects: [k.aspect], splits: {}, rows: 1, cols: 1, vw: S.vw, vh: S.vh, zoom: k.zoom, scrollX: k.scrollX, scrollY: k.scrollY, screen: 0 };
    }
    return { mode: S.mode, n: S.n, aspects: S.aspects, splits: S.splits, rows: S.rows, cols: S.cols, vw: S.vw, vh: S.vh, zoom: S.zoom, scrollX: S.scrollX, scrollY: S.scrollY, screen: S.screen };
  }
  function putView(v) {   // write the clamped scroll back
    const tgt = S.key || S;
    tgt.scrollX = v.scrollX; tgt.scrollY = v.scrollY;
    if (!S.key) S.screen = v.screen;
  }
  const docSha = () => (S.key ? S.key.sha : S.sha);
  const splitsOf = (docs, i) => (docs === S.sha && S.splits[i]) || [];

  function requestRender() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; if (S) render(); });
  }

  function layout() {
    const v = layoutView(vstate());
    putView(v);
    S.view = v;
    return v;
  }

  function render() {
    const v = layout();
    syncPages(v);
    syncChrome(v);
    syncChip(v);
    scheduleSettle();
  }

  function scheduleSettle() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { if (S) settle(); }, 140);
  }

  /* ------------------------------------------------------------------ pages */

  const entryKey = (sha, i) => (S && S.key && sha === S.key.sha ? `${sha}:p${S.key.page}` : `${sha}:${i}`);

  function makeEntry(sha, i) {
    const e = { key: entryKey(sha, i), sha, i, pageNo: S.key && sha === S.key.sha ? S.key.page : i + 1, tick: 0, tiles: new Map(), ink: null, inkPlan: null, inkSig: '', w: 0, base: 0, h: 0, sig: '', hidden: false };
    e.el = el('div', 'pdk-page');
    e.el.style.zIndex = String(Math.max(1, 10000 - i)); // an earlier page's key tabs sit over the next page's edge strip
    e.sheet = el('div', 'pdk-sheet'); e.el.appendChild(e.sheet);
    e.tileLayer = el('div'); e.el.appendChild(e.tileLayer);
    e.roomLayer = el('div'); e.el.appendChild(e.roomLayer);
    e.inkCanvas = el('canvas', 'pdk-ink'); e.el.appendChild(e.inkCanvas);
    e.marks = el('div'); e.el.appendChild(e.marks);
    e.num = el('div', 'pdk-num'); e.num.textContent = String(i + 1); e.el.appendChild(e.num);
    e.tabLayer = el('div'); e.el.appendChild(e.tabLayer);
    e.uiLayer = el('div'); e.el.appendChild(e.uiLayer);
    e.edge = el('div', 'pdk-edge'); e.edge.setAttribute('data-ui', '1'); e.uiLayer.appendChild(e.edge);
    S.stage.appendChild(e.el);
    S.entries.set(e.key, e);
    return e;
  }

  function releaseEntry(e) {
    for (const t of e.tiles.values()) { renderer.forget(t.base); if (t.detail) renderer.forget(t.detail); t.base.width = 0; if (t.detail) t.detail.width = 0; }
    renderer.forget(e.inkCanvas); e.inkCanvas.width = 0;
    e.el.remove();
    S.entries.delete(e.key);
  }

  function syncPages(v) {
    const sha = docSha();
    const items = v.items.map((it) => ({ i: it.i, y: it.y, h: it.h }));
    const keep = keepCount(S.key ? 1 : S.rows, S.key ? 1 : S.cols);
    const have = [...S.entries.values()].filter((e) => e.sha === sha).map((e) => e.i);
    const { want } = wantedPages({ items, vh: S.vh, keep, have });
    S.tick++;
    const wantSet = new Set(want);
    for (const e of S.entries.values()) {
      const on = e.sha === sha && wantSet.has(e.i) && e.key === entryKey(e.sha, e.i);
      if (!on && !e.hidden) { e.hidden = true; e.el.style.display = 'none'; }
    }
    for (const it of v.items) {
      if (!wantSet.has(it.i)) continue;
      let e = S.entries.get(entryKey(sha, it.i));
      if (!e) e = makeEntry(sha, it.i);
      e.tick = S.tick;
      if (e.hidden) { e.hidden = false; e.el.style.display = ''; }
      place(e, it);
    }
    // let go of the oldest hidden pages beyond what we keep
    const all = [...S.entries.values()];
    if (all.length > keep) {
      const hidden = all.filter((e) => e.hidden).sort((a, b) => a.tick - b.tick);
      let extra = all.length - keep;
      for (const e of hidden) { if (extra <= 0) break; releaseEntry(e); extra--; }
    }
    // pages mode: the next screen is drawn ahead, quietly, so flipping is not blank
    if (!S.key && S.mode === 'pages' && S.screen + 1 < v.screens) prefetch(S.screen + 1);
  }

  function prefetch(screen) {
    if (S.prefetched === screen + ':' + S.sig()) return;
    S.prefetched = screen + ':' + S.sig();
    const v2 = layoutView({ ...vstate(), screen, scrollX: 0, scrollY: 0 });
    for (const it of v2.items) {
      const k = entryKey(S.sha, it.i);
      if (S.entries.has(k)) continue;
      const e = makeEntry(S.sha, it.i);
      e.hidden = true; e.el.style.display = 'none'; e.tick = S.tick - 1;
      place(e, it, true);
    }
  }

  function place(e, it, quiet) {
    const geo = `${it.w.toFixed(1)}|${it.base.toFixed(1)}|${it.h.toFixed(1)}`;
    e.el.style.transform = `translate(${it.x.toFixed(2)}px,${it.y.toFixed(2)}px)`;
    e.it = it;
    const splits = splitsOf(e.sha, e.i);
    const hs = S.hl && S.hl.sha === e.sha && S.hl.page === e.pageNo ? S.hl.k : '';
    const sig = geo + '|' + hs + '|' + splits.map((s) => `${s.id}:${s.at.toFixed(4)}:${s.h.toFixed(4)}`).join(',') + '|' + (S.key ? 'k' : 'm');
    if (sig !== e.sig) {
      e.sig = sig;
      e.w = it.w; e.base = it.base; e.h = it.h;
      e.el.style.width = it.w + 'px'; e.el.style.height = it.h + 'px';
      layoutTiles(e, it, splits);
      layoutRooms(e, it, splits);
      layoutTabs(e, it, splits);
      layoutMarks(e, it, splits);
      layoutInk(e, it);
      e.edge.style.height = it.h + 'px';
      e.num.style.fontSize = Math.max(9, Math.min(14, Math.round(11 * it.w / 300))) + 'px';
    }
    if (!quiet) e.el.classList.toggle('active', S.activePage === e.pageNo && e.sha === S.sha);
  }

  /* ---- tiles: the stretches of the page between its rooms, each on a canvas of its own ---- */

  function layoutTiles(e, it, splits) {
    const want = pageTiles(splits);
    const old = e.tiles;
    const next = new Map();
    const gone = [];
    for (const t of want) {
      let tile = old.get(t.key);
      if (!tile) {
        tile = { key: t.key, wrap: el('div', 'pdk-tile'), base: el('canvas'), detail: null, rendered: 0, detailFor: '', c0: t.c0, c1: t.c1 };
        tile.wrap.appendChild(tile.base);
        e.tileLayer.appendChild(tile.wrap);
        copyFromOld(tile, t, old);
      } else old.delete(t.key);
      tile.c0 = t.c0; tile.c1 = t.c1; tile.d0 = t.d0;
      tile.wrap.style.top = t.d0 * it.base + 'px';
      tile.wrap.style.width = it.w + 'px';
      tile.wrap.style.height = (t.c1 - t.c0) * it.base + 'px';
      next.set(t.key, tile);
    }
    for (const tile of old.values()) gone.push(tile);
    for (const tile of gone) { renderer.forget(tile.base); if (tile.detail) renderer.forget(tile.detail); tile.base.width = 0; tile.wrap.remove(); }
    e.tiles = next;
    for (const tile of next.values()) if (!tile.rendered || Math.abs(it.w / tile.rendered - 1) > 0.04) { if (!tile.rendered) requestTile(e, tile, 1); }
  }

  /** A tile that is new because a room opened or closed: show the old picture of its stretch at once; the sharp one follows. */
  function copyFromOld(tile, t, old) {
    const th = (t.c1 - t.c0);
    for (const o of old.values()) {
      if (!o.rendered || !o.base.width) continue;
      const a = Math.max(t.c0, o.c0), b = Math.min(t.c1, o.c1);
      if (b <= a) continue;
      if (!tile.base.width) { tile.base.width = o.base.width; tile.base.height = Math.max(1, Math.round(o.base.height / (o.c1 - o.c0) * th)); }
      const sy = (a - o.c0) / (o.c1 - o.c0) * o.base.height, sh = (b - a) / (o.c1 - o.c0) * o.base.height;
      const dy = (a - t.c0) / th * tile.base.height, dh = (b - a) / th * tile.base.height;
      try { tile.base.getContext('2d').drawImage(o.base, 0, sy, o.base.width, sh, 0, dy, tile.base.width, dh); tile.rendered = o.rendered; } catch { /* the sharp one follows */ }
    }
  }

  function requestTile(e, tile, prio = 5) {
    const it = e.it;
    const th = (tile.c1 - tile.c0) * it.base;
    const plan = planBase({ w: it.w, h: th, dpr: dpr(), max: MAXPX });
    const gen = (tile.gen = (tile.gen || 0) + 1);
    const sha = e.sha, pageNo = e.pageNo, w = it.w, key = e.key;
    renderer.draw({
      sha, page: pageNo, region: { fx0: 0, fy0: tile.c0, fx1: 1, fy1: tile.c1 }, cw: plan.cw, ch: plan.ch, canvas: tile.base, prio,
      dead: () => !S || !S.entries.has(key) || tile.gen !== gen || !e.tiles.has(tile.key),
      done: () => { tile.rendered = w; tile.capped = plan.capped; if (S && S.entries.has(key)) wakeDetail(e, tile); },
    });
  }

  /** A tile bigger than the canvas cap is drawn whole but blurry; the part in view is drawn again, sharp, on a canvas of its own. */
  function wakeDetail(e, tile) {
    const it = e.it;
    if (!it || e.hidden) return;
    if (!tile.capped) { dropDetail(tile); return; }
    const th = (tile.c1 - tile.c0) * it.base;
    const reg = planRegion({ page: { x: it.x, y: it.y + tile.d0 * it.base, w: it.w, h: th }, vw: S.vw, vh: S.vh, dpr: dpr(), max: MAXPX });
    if (!reg || reg.full) { dropDetail(tile); return; }
    const sig = `${it.w.toFixed(1)}:${reg.fx0.toFixed(3)}:${reg.fy0.toFixed(3)}:${reg.fx1.toFixed(3)}:${reg.fy1.toFixed(3)}`;
    // the detail we have still covers what is in view: leave it
    if (tile.detail && tile.detailW === it.w && tile.detailReg && coversView(tile.detailReg, it, tile, reg)) return;
    if (tile.detailFor === sig) return;
    tile.detailFor = sig;
    if (!tile.detail) { tile.detail = el('canvas', 'pdk-detail'); tile.wrap.appendChild(tile.detail); }
    const d = tile.detail, gen = (tile.dgen = (tile.dgen || 0) + 1), key = e.key, w = it.w;
    d.style.left = reg.fx0 * 100 + '%'; d.style.top = reg.fy0 * 100 + '%'; d.style.width = (reg.fx1 - reg.fx0) * 100 + '%'; d.style.height = (reg.fy1 - reg.fy0) * 100 + '%';
    renderer.draw({
      sha: e.sha, page: e.pageNo, region: { fx0: reg.fx0, fy0: tile.c0 + reg.fy0 * (tile.c1 - tile.c0), fx1: reg.fx1, fy1: tile.c0 + reg.fy1 * (tile.c1 - tile.c0) },
      cw: reg.cw, ch: reg.ch, canvas: d, prio: 2,
      dead: () => !S || !S.entries.has(key) || tile.dgen !== gen,
      done: () => { tile.detailReg = reg; tile.detailW = w; },
    });
  }
  const coversView = (have, it, tile, want) => have.fx0 <= want.fx0 + 0.02 && have.fx1 >= want.fx1 - 0.02 && have.fy0 <= want.fy0 + 0.02 && have.fy1 >= want.fy1 - 0.02;
  function dropDetail(tile) {
    if (!tile.detail) return;
    renderer.forget(tile.detail); tile.detail.width = 0; tile.detail.remove(); tile.detail = null; tile.detailFor = ''; tile.detailReg = null; tile.dgen = (tile.dgen || 0) + 1;
  }

  /** After a pause in scrolling or zooming: redraw what was stretched, and keep the sharp part where he is looking. */
  function settle() {
    for (const e of S.entries.values()) {
      if (e.hidden || !e.it) continue;
      for (const tile of e.tiles.values()) {
        if (!tile.rendered || Math.abs(e.it.w / tile.rendered - 1) > 0.04) { dropDetail(tile); requestTile(e, tile, 3); }
        else wakeDetail(e, tile);
      }
      layoutInk(e, e.it, true);
    }
  }

  /* ---- rooms (splits) and their handles ---- */

  function layoutRooms(e, it, splits) {
    e.roomLayer.textContent = '';
    for (const o of e.uiLayer.querySelectorAll('.pdk-grip.have,.pdk-seam')) o.remove();
    if (e.sha !== S.sha) return;
    let before = 0;
    for (const s of sortSplits(splits)) {
      const top = (s.at + before) * it.base, hh = s.h * it.base;
      const room = el('div', 'pdk-room'); room.style.top = top + 'px'; room.style.height = hh + 'px';
      e.roomLayer.appendChild(room);
      const grip = el('button', 'pdk-grip have', svg(ICON.ns, 14));
      grip.type = 'button'; grip.setAttribute('data-ui', '1'); grip.title = 'Drag to make more room · double-click to close'; grip.setAttribute('aria-label', 'Room on this page');
      grip.style.top = top + hh / 2 + 'px';
      grip.dataset.id = s.id;
      grip.addEventListener('pointerdown', (ev) => gripDown(ev, e, s.id));
      grip.addEventListener('dblclick', (ev) => { ev.preventDefault(); closeRoom(e, s.id); });
      e.uiLayer.appendChild(grip);
      const seam = el('div', 'pdk-seam'); seam.style.top = top + hh / 2 + 'px'; e.uiLayer.appendChild(seam);
      before += s.h;
    }
    // the grip for opening new room: follows the pointer along the page's left edge
    if (!e.newGrip) {
      const g = el('button', 'pdk-grip new', svg(ICON.ns, 14));
      g.type = 'button'; g.setAttribute('data-ui', '1'); g.title = 'Drag down to make room to write'; g.setAttribute('aria-label', 'Make room');
      g.addEventListener('pointerdown', (ev) => gripDown(ev, e, null));
      e.edge.addEventListener('pointermove', (ev) => {
        if (ev.pointerType === 'touch' || (S.P && S.P.mode === 'split')) return;
        const r = e.el.getBoundingClientRect();
        e.newGrip.style.top = clamp(ev.clientY - r.top, 14, e.h - 14) + 'px';
        e.el.classList.add('edge');
      });
      // the grip is a sibling of the strip, so crossing onto it must not count as leaving
      const gone = (ev) => { if (ev.relatedTarget && (ev.relatedTarget === g || g.contains(ev.relatedTarget) || ev.relatedTarget === e.edge)) return; if (!(S.P && S.P.mode === 'split')) e.el.classList.remove('edge'); };
      e.edge.addEventListener('pointerleave', gone);
      g.addEventListener('pointerleave', gone);
      g.style.top = Math.round(e.h * 0.5) + 'px';
      e.newGrip = g; e.uiLayer.appendChild(g);
    }
  }

  function gripDown(ev, e, id) {
    if (ev.button > 0) return;
    ev.preventDefault(); ev.stopPropagation();
    const grip = ev.currentTarget;
    const now = Date.now();
    // two quick taps close an open room (touch has no dblclick we can trust)
    if (id && S.lastGrip && S.lastGrip.id === id && now - S.lastGrip.t < 380) { S.lastGrip = null; closeRoom(e, id); return; }
    if (id) S.lastGrip = { id, t: now };
    const r = e.el.getBoundingClientRect();
    const dy = (ev.clientY - r.top) / e.base;   // display fraction at the pointer
    let sid = id, at = 0;
    if (id) { const cur = splitsOf(e.sha, e.i).find((s) => s.id === id); at = cur ? cur.at : 0; }
    else {
      const z = displayToContent(splitsOf(e.sha, e.i), dy);
      if (z.zone !== 'content') return;     // inside a room already
      sid = newId('sp_'); at = clamp(z.y, 0, 0.98);
    }
    S.P = { mode: 'split', pid: ev.pointerId, e, id: sid, at, isNew: !id, minH: id ? minSplitHeight(S.strokes.filter((s) => s.pg === e.pageNo), id) : 0 };
    try { grip.setPointerCapture(ev.pointerId); } catch { /* ok */ }
    grip.classList.add('on');
    const move = (m) => { if (!S.P || S.P.mode !== 'split') return; dragRoom(m.clientY); };
    const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); grip.classList.remove('on'); endRoomDrag(); };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  }

  function dragRoom(clientY) {
    const P = S.P, e = P.e;
    const it = S.view.items.find((t) => t.i === e.i) || e.it;
    if (!it) return;
    const list = splitsOf(e.sha, e.i);
    const top = (() => { const t = splitTop(list.some((s) => s.id === P.id) ? list : [...list, { id: P.id, at: P.at, h: 0.001 }], P.id); return it.y + t * it.base; })();
    const h = (clientY - top) / it.base;
    S.splits = { ...S.splits, [e.i]: setSplit(list, { id: P.id, at: P.at, h, minH: P.minH }) };
    if (!S.splits[e.i].length) delete S.splits[e.i];
    render();
  }

  function endRoomDrag() {
    const P = S.P; S.P = null;
    if (!P) return;
    saveSplits();
    paintInkPage(P.e);
    render();
  }

  function closeRoom(e, id) {
    const strokes = S.strokes.filter((s) => s.pg === e.pageNo);
    if (!canCloseSplit(strokes, id)) { note('There is writing in this room. Erase it first, then close the room.'); return; }
    const list = splitsOf(e.sha, e.i).filter((s) => s.id !== id);
    const next = { ...S.splits };
    if (list.length) next[e.i] = list; else delete next[e.i];
    S.splits = next;
    saveSplits();
    render();
  }

  /* ---- answer tabs, marks ---- */

  function layoutTabs(e, it, splits) {
    e.tabLayer.textContent = '';
    if (e.sha !== S.sha || S.key) return;
    const qs = questionsOnPage(S.paper.questions, e.pageNo);
    if (!qs.length) return;
    const tabs = placeTabs({ qs, splits, base: it.base, h: it.h });
    const fs = Math.max(9, Math.min(13, Math.round(tabs[0].h * 0.5)));
    for (const t of tabs) {
      const b = el('button', 'pdk-tab', `${tabs[0].h >= 22 ? `key ${t.n}` : 'key'}${svg(ICON.jump, fs + 1)}`);
      b.type = 'button'; b.setAttribute('data-ui', '1');
      b.title = `Show the answer to Q${t.n}`; b.setAttribute('aria-label', b.title);
      b.style.left = it.w - 1 + 'px'; b.style.top = t.y + 'px'; b.style.height = t.h + 'px'; b.style.fontSize = fs + 'px';
      b.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      b.addEventListener('click', (ev) => { ev.stopPropagation(); S.peek = S.peek && S.peek.n === t.n ? null : { n: t.n, i: e.i, y: t.y, h: t.h }; render(); });
      e.tabLayer.appendChild(b);
    }
  }

  function layoutMarks(e, it, splits) {
    e.marks.textContent = '';
    const hl = S.hl;
    if (!hl || hl.sha !== e.sha || hl.page !== e.pageNo) return;
    const [x0, y0, x1, y1] = hl.box;
    const m = el('div', 'pdk-mark');
    const pad = 2;
    m.style.left = x0 * it.w - pad + 'px'; m.style.width = (x1 - x0) * it.w + 2 * pad + 'px';
    m.style.top = contentToDisplay(splits, y0) * it.base - pad + 'px'; m.style.height = (y1 - y0) * it.base + 2 * pad + 'px';
    e.marks.appendChild(m);
  }

  /* ---- ink on a page ---- */

  const pageStrokes = (pageNo) => S.strokes.filter((s) => s.pg === pageNo);

  function layoutInk(e, it, settling) {
    if (e.sha !== S.sha || S.key) { e.inkCanvas.style.display = 'none'; return; }
    e.inkCanvas.style.display = '';
    const plan = planRegion({ page: { x: it.x, y: it.y, w: it.w, h: it.h }, vw: S.vw, vh: S.vh, dpr: dpr(), max: MAXPX });
    if (!plan) return;
    const had = e.inkPlan;
    if (had && !plan.full && !settling && had.w === it.w && had.h === it.h && !had.full && coversView(had, it, null, plan)) return;
    if (had && plan.full && had.full && had.w === it.w && had.h === it.h && !e.inkDirty) return;
    e.inkPlan = { ...plan, w: it.w, h: it.h };
    const c = e.inkCanvas;
    c.style.left = plan.fx0 * it.w + 'px'; c.style.top = plan.fy0 * it.h + 'px';
    c.style.width = (plan.fx1 - plan.fx0) * it.w + 'px'; c.style.height = (plan.fy1 - plan.fy0) * it.h + 'px';
    c.width = plan.cw; c.height = plan.ch;
    e.inkDirty = false;
    paintInkPage(e);
  }

  function paintInkPage(e) {
    const plan = e.inkPlan;
    if (!plan || e.sha !== S.sha) return;
    const c = e.inkCanvas, g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.setTransform(plan.scale, 0, 0, plan.scale, -plan.fx0 * e.w * plan.scale, -plan.fy0 * e.h * plan.scale);
    const splits = splitsOf(e.sha, e.i), wk = e.w / INK_BASE_W;
    for (const s of pageStrokes(e.pageNo)) paintStroke(g, { color: s.color, width: s.width, alpha: s.alpha, points: displayPoints(splits, s) }, e.w, e.base, wk);
    g.globalAlpha = 1;
  }
  const paintPage = (pageNo) => { const e = S.entries.get(entryKey(S.sha, pageNo - 1)); if (e) { e.inkDirty = true; paintInkPage(e); } };

  /* ---- saving ---- */

  const strip = (s) => { const { pg, ...r } = s; return r; };
  function savePage(pageNo) {
    const strokes = pageStrokes(pageNo).map(strip);
    S.savedSig.set(pageNo, JSON.stringify(strokes));
    const key = pageInkKey(S.sha, pageNo);
    const rec = { v: 1, strokes };
    S.writes = S.writes.then(() => hooks.kv.set(key, rec)).catch((e) => console.warn('pdf ink save', e));
  }
  function saveSplits() {
    const rec = splitsToRecord(S.splits), key = splitsKey(S.sha);
    S.savedSplits = JSON.stringify(rec);
    S.writes = S.writes.then(() => hooks.kv.set(key, rec)).catch((e) => console.warn('pdf rooms save', e));
  }
  /** After an undo or redo: whatever page changed is saved and redrawn. */
  function afterUndo() {
    const pages = new Set([...S.strokes.map((s) => s.pg), ...S.savedSig.keys()]);
    for (const pg of pages) {
      const sig = JSON.stringify(pageStrokes(pg).map(strip));
      if (sig !== (S.savedSig.get(pg) ?? '[]')) { savePage(pg); paintPage(pg); }
    }
  }

  /* ---- pointer: draw, erase, pan, pinch ---- */

  const touchDraws = () => !(hooks.settings().stylusOnly || penSeen);

  function locate(hit) {
    const it = S.view.items.find((t) => t.i === hit.i);
    return { it, e: S.entries.get(entryKey(S.sha, hit.i)) };
  }

  function startStroke(ev, hit) {
    const { it, e } = locate(hit);
    if (!e || !e.inkPlan) return;
    const t = effTool(), cur = ink();
    const splits = splitsOf(S.sha, hit.i);
    const sp = zoneOf(splits, hit.fd);
    const hl = t === 'highlighter';
    const stroke = newStroke({ id: newId('o_'), own: hooks.clientId(), color: cur.color, width: hl ? cur.width * 3.8 : cur.width, alpha: hl ? 0.28 : 1, page: e.pageNo, sp });
    S.undo.push();
    S.strokes.push(stroke);
    const p0 = storePoint(splits, sp, hit.fx, hit.fd);
    stroke.points.push(p0);
    const live = liveFor(e);
    S.P = { mode: 'stroke', pid: ev.pointerId, e, it, stroke, splits, sp, disp: [dispPoint(splits, stroke, p0)], last: { x: ev.clientX, y: ev.clientY }, hl, live, t0: Date.now() };
    captureP(ev);
  }
  const dispPoint = (splits, stroke, p) => (stroke.sp ? { x: p.x, y: p.y + splitTop(splits, stroke.sp) } : { x: p.x, y: contentToDisplay(splits, p.y) });

  /** One canvas, moved onto the page being drawn on, the size of its ink canvas. */
  function liveFor(e) {
    if (!S.live) { S.live = el('canvas', 'pdk-live'); }
    const L = S.live, c = e.inkCanvas;
    if (L.parentNode !== e.el) e.el.insertBefore(L, e.marks);
    L.style.left = c.style.left; L.style.top = c.style.top; L.style.width = c.style.width; L.style.height = c.style.height;
    L.width = c.width; L.height = c.height;
    const plan = e.inkPlan, g = L.getContext('2d');
    g.setTransform(plan.scale, 0, 0, plan.scale, -plan.fx0 * e.w * plan.scale, -plan.fy0 * e.h * plan.scale);
    L.style.display = '';
    return L;
  }
  function clearLive() { if (S.live) { S.live.width = 0; S.live.style.display = 'none'; } }

  function addPoints(P, list) {
    const { it, e } = P;
    for (const m of list) {
      const dx = m.clientX - P.last.x, dy = m.clientY - P.last.y;
      if (Math.hypot(dx, dy) < 1.2) continue;
      P.last = { x: m.clientX, y: m.clientY };
      const fx = (m.clientX - it.x) / it.w, fd = (m.clientY - it.y) / it.base;
      const p = storePoint(P.splits, P.sp, fx, fd);
      P.stroke.points.push(p);
      P.disp.push(dispPoint(P.splits, P.stroke, p));
    }
    // the live stroke: a pen only draws what is new, a highlighter (see-through) is drawn whole each time
    const g = P.live.getContext('2d'), n = P.disp.length, wk = e.w / INK_BASE_W, D = P.disp;
    if (P.hl) {
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, P.live.width, P.live.height); g.restore();
      paintStroke(g, { color: P.stroke.color, width: P.stroke.width, alpha: P.stroke.alpha, points: D }, e.w, e.base, wk);
    } else if (n >= 2) {
      g.strokeStyle = P.stroke.color; g.lineWidth = P.stroke.width * wk; g.lineCap = 'round'; g.lineJoin = 'round'; g.globalAlpha = 1;
      g.beginPath();
      if (n === 2) { g.moveTo(D[0].x * e.w, D[0].y * e.base); g.lineTo(D[1].x * e.w, D[1].y * e.base); }
      else {
        const a = D[n - 3], b = D[n - 2], c2 = D[n - 1];
        g.moveTo(n === 3 ? a.x * e.w : (a.x + b.x) / 2 * e.w, n === 3 ? a.y * e.base : (a.y + b.y) / 2 * e.base);
        g.quadraticCurveTo(b.x * e.w, b.y * e.base, (b.x + c2.x) / 2 * e.w, (b.y + c2.y) / 2 * e.base);
      }
      g.stroke();
    }
  }

  function endStroke(cancel) {
    const P = S.P; S.P = null;
    const { e, stroke } = P;
    if (cancel || stroke.points.length < 2) {
      // a tap or a cancelled stroke leaves nothing
      const i = S.strokes.indexOf(stroke); if (i >= 0) S.strokes.splice(i, 1);
      S.undo.drop();
      clearLive();
      return;
    }
    // a scratch-out erases the ink under it (the board's own test, desk/ink.js), and itself
    let scribbled = false;
    if (effTool() === 'pen' && hooks.settings().scribbleErase !== false && !P.hl) {
      const px = (s) => displayPoints(P.splits, s).map((p) => ({ x: p.x * e.w, y: p.y * e.base }));
      const sp = px(stroke), box = scribbleBox(sp, penPx(stroke.width, e.w), 1);
      const sw = box ? null : sweepBox(sp, penPx(stroke.width, e.w), 1);   // or a strike-through along a line
      if (box || sw) {
        const mine = hooks.clientId();
        const hit = S.strokes.filter((s) => s !== stroke && s.pg === e.pageNo && (!s.own || s.own === mine) && (box ? mostlyInside(px(s), box) || scratchHits(sp, px(s), box) : sweepHits(sp, px(s), sw, 1)));
        if (hit.length) {
          const gone = new Set(hit.map((s) => s.id).concat(stroke.id));
          for (let i = S.strokes.length - 1; i >= 0; i--) if (gone.has(S.strokes[i].id)) S.strokes.splice(i, 1);
          scribbled = true;
        }
      }
    }
    S.undo.close();
    paintInkPage(e);        // the page's own canvas first, then the live one goes: no gap in between
    clearLive();
    savePage(e.pageNo);
    void scribbled;
  }

  function startErase(ev, hit) {
    const { it, e } = locate(hit);
    if (!e) return;
    S.undo.push();
    S.P = { mode: 'erase', pid: ev.pointerId, e, it, splits: splitsOf(S.sha, hit.i), changed: false };
    captureP(ev);
    eraseAt(S.P, ev.clientX, ev.clientY);
  }
  function eraseAt(P, cx, cy) {
    const { e, it } = P, mine = hooks.clientId();
    const x = cx - it.x, y = cy - it.y;
    for (let i = S.strokes.length - 1; i >= 0; i--) {
      const s = S.strokes[i];
      if (s.pg !== e.pageNo || (s.own && s.own !== mine)) continue;
      if (strokeNear(displayPoints(P.splits, s), x, y, 11, e.w, e.base)) { S.strokes.splice(i, 1); P.changed = true; paintInkPage(e); break; }
    }
  }
  function endErase() {
    const P = S.P; S.P = null;
    S.undo.close();
    if (P.changed) savePage(P.e.pageNo);
  }

  function startPan(ev) {
    S.P = { mode: 'pan', pid: ev.pointerId, sx: ev.clientX, sy: ev.clientY, x0: (S.key || S).scrollX || 0, y0: (S.key || S).scrollY || 0, moved: false, touch: ev.pointerType === 'touch', t0: Date.now() };
    captureP(ev);
  }
  function movePan(ev) {
    const P = S.P, dx = ev.clientX - P.sx, dy = ev.clientY - P.sy;
    if (Math.hypot(dx, dy) > 6) P.moved = true;
    const tgt = S.key || S;
    tgt.scrollX = P.x0 - dx; tgt.scrollY = P.y0 - dy;
    requestRender();
  }
  function endPan(ev) {
    const P = S.P; S.P = null;
    // pages mode, not zoomed in: a swipe sideways turns the screen
    const dx = ev.clientX - P.sx, dy = ev.clientY - P.sy;
    if (!S.key && S.mode === 'pages' && S.zoom <= 1.02 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.4 && Date.now() - P.t0 < 700) flip(dx < 0 ? 1 : -1);
  }

  function captureP(ev) { try { S.stage.setPointerCapture(ev.pointerId); } catch { /* ok */ } }

  function cancelDrawing() {
    if (!S.P) return;
    if (S.P.mode === 'stroke') endStroke(true);
    else if (S.P.mode === 'erase') endErase();
    else S.P = null;
  }

  function onDown(ev) {
    if (!S || (ev.target.closest && ev.target.closest('[data-ui]'))) return;
    if (S.peek) { S.peek = null; requestRender(); }
    closePicker();
    if (ev.pointerType === 'pen') penSeen = true;
    const t = effTool();
    if (ev.pointerType === 'touch') {
      S.touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (S.touches.size === 2) { cancelDrawing(); startPinch(); return; }
      if (S.touches.size > 2 || S.pinch) return;
      if (Date.now() - S.lastPenUp < 400 || (S.P && S.P.pid !== ev.pointerId)) return;     // a palm next to the Pencil
      if (!touchDraws() || t === 'cursor' || S.key) { startPan(ev); return; }
    } else if (ev.button === 1 || ev.button === 2 || spaceHeld || t === 'cursor' || S.key) {
      if (ev.button === 1) ev.preventDefault();
      startPan(ev); return;
    } else if (ev.button !== 0) return;
    if (S.P) return;
    const hit = pointAt(S.view, ev.clientX, ev.clientY);
    if (!hit || !hit.inside) { startPan(ev); return; }
    S.activePage = hit.i + 1;
    for (const e of S.entries.values()) if (!e.hidden) e.el.classList.toggle('active', e.sha === S.sha && e.pageNo === S.activePage);
    for (const e of S.entries.values()) e.el.classList.toggle('touch', ev.pointerType === 'touch');
    { const pe = S.entries.get(entryKey(S.sha, hit.i)); if (pe && pe.newGrip) pe.newGrip.style.top = clamp(ev.clientY - (S.view.items.find((t) => t.i === hit.i) || { y: 0 }).y, 14, pe.h - 14) + 'px'; }
    if (t === 'eraser') startErase(ev, hit); else startStroke(ev, hit);
  }

  function onMove(ev) {
    if (!S) return;
    if (ev.pointerType === 'touch' && S.touches.has(ev.pointerId)) {
      S.touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (S.pinch) { if (S.touches.size >= 2) movePinch(); return; }
    }
    const P = S.P;
    if (!P || P.pid !== ev.pointerId) return;
    if (P.mode === 'stroke') addPoints(P, ev.getCoalescedEvents && ev.pointerType === 'pen' ? ev.getCoalescedEvents().concat(ev) : [ev]);
    else if (P.mode === 'erase') eraseAt(P, ev.clientX, ev.clientY);
    else if (P.mode === 'pan') movePan(ev);
  }

  function onUp(ev) {
    if (!S) return;
    if (ev.pointerType === 'pen') S.lastPenUp = Date.now();
    if (ev.pointerType === 'touch' && S.touches.has(ev.pointerId)) {
      S.touches.delete(ev.pointerId);
      if (S.pinch) { if (S.touches.size < 2) { S.pinch = null; } return; }
    }
    const P = S.P;
    if (!P || P.pid !== ev.pointerId) return;
    if (P.mode === 'stroke') endStroke(ev.type === 'pointercancel');
    else if (P.mode === 'erase') endErase();
    else if (P.mode === 'pan') endPan(ev);
  }

  function startPinch() {
    const [a, b] = [...S.touches.values()];
    S.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }
  function movePinch() {
    const [a, b] = [...S.touches.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const tgt = S.key || S;
    const r = zoomAround(vstate(), tgt.zoom * d / S.pinch.d, S.pinch.mx, S.pinch.my);
    tgt.zoom = r.zoom; tgt.scrollX = r.scrollX - (mx - S.pinch.mx); tgt.scrollY = r.scrollY - (my - S.pinch.my);
    S.pinch.d = d; S.pinch.mx = mx; S.pinch.my = my;
    requestRender();
  }

  function zoomBy(factor, sx, sy) {
    const tgt = S.key || S;
    const r = zoomAround(vstate(), tgt.zoom * factor, sx, sy);
    tgt.zoom = r.zoom; tgt.scrollX = r.scrollX; tgt.scrollY = r.scrollY;
    requestRender();
  }

  function onWheel(ev) {
    if (!S || (ev.target.closest && ev.target.closest('.pdk-pick,.pdk-list'))) return;
    ev.preventDefault();
    if (S.P && S.P.mode === 'stroke') return;
    const k = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? S.vh : 1;
    if (ev.ctrlKey || ev.metaKey) { zoomBy(Math.exp(-Math.max(-30, Math.min(30, ev.deltaY * k)) * 0.01), ev.clientX, ev.clientY); return; }  // a mouse notch is about x1.35, a pinch sends small steps
    const tgt = S.key || S;
    if (!S.key && S.mode === 'pages' && S.zoom <= 1.02) {
      // one flip per burst of wheel events: a trackpad keeps sending them for a second after the finger lifts
      const now = Date.now(), gap = now - lastFlip;
      lastFlip = now;
      if (gap < 220 || Math.abs(ev.deltaY) < 4) return;
      flip(ev.deltaY > 0 ? 1 : -1); return;
    }
    tgt.scrollX += (ev.shiftKey ? ev.deltaY : ev.deltaX) * k; tgt.scrollY += (ev.shiftKey ? 0 : ev.deltaY) * k;
    requestRender();
  }

  /** Safari on a Mac sends a trackpad pinch as gesture events. */
  let gScale = 1;
  const onGestureStart = (ev) => { ev.preventDefault(); gScale = 1; };
  const onGestureChange = (ev) => { ev.preventDefault(); const f = ev.scale / gScale; gScale = ev.scale; zoomBy(f, Number.isFinite(ev.clientX) ? ev.clientX : S.vw / 2, Number.isFinite(ev.clientY) ? ev.clientY : S.vh / 2); };

  /* ------------------------------------------------------------------ moving around */

  function flip(dir) {
    if (S.key) return;
    const r = step(vstate(), dir, S.view || layout());
    S.screen = r.screen; S.scrollY = r.scrollY; S.scrollX = 0;
    S.peek = null;
    render();
  }

  /** Bring page `pageNo` (from 1) into view, a display fraction `fd` of the way down it. */
  function goToPage(pageNo, fd = 0, where = 0.1) {
    const i = clamp(pageNo - 1, 0, S.n - 1);
    S.peek = null;
    if (S.mode === 'pages') { S.screen = Math.floor(i / perScreen(S.rows, S.cols)); S.scrollX = 0; S.scrollY = 0; }
    else { S.scrollY = scrollForPage({ ...vstate(), mode: 'infinite' }, i, fd, where); }
    render();
  }

  function setMode(mode) {
    if (S.mode === mode) return;
    const first = (S.view || layout()).first;
    S.mode = mode; S.scrollX = 0; S.scrollY = 0;
    if (mode === 'pages') S.screen = Math.floor(first / perScreen(S.rows, S.cols));
    else S.scrollY = scrollForPage({ ...vstate(), mode: 'infinite' }, first, 0, 0);
    savePrefs(); render();
  }
  function setGrid(rows, cols) {
    const first = (S.view || layout()).first;
    const r = afterGridChange({ ...vstate(), mode: S.mode }, rows, cols, first);
    S.rows = rows; S.cols = cols; S.screen = r.screen; S.scrollX = 0; S.scrollY = S.mode === 'infinite' ? r.scrollY : 0;
    savePrefs(); render();
  }

  /* ------------------------------------------------------------------ the answer */

  const qOf = (n) => S.paper.questions.find((q) => q.n === n);

  function tabPos(it, n) {
    const qs = questionsOnPage(S.paper.questions, it.i + 1);
    const t = placeTabs({ qs, splits: splitsOf(S.sha, it.i), base: it.base, h: it.h }).find((x) => x.n === n);
    return t ? { x: it.x + it.w - 1, y: it.y + t.y, h: t.h } : null;
  }

  function syncChip(v) {
    let chip = root.querySelector('.pdk-chip');
    const pk = S.peek;
    const it = pk && !S.key ? v.items.find((t) => t.i === pk.i) : null;
    const pos = it && tabPos(it, pk.n);
    if (!pk || !pos || pos.y + pos.h < 60 || pos.y > S.vh - 60) { if (chip) chip.remove(); if (pk && !pos) S.peek = null; return; }
    const q = qOf(pk.n), tgt = keyTarget({ answer_at: q.answer_at }, { sha256: S.sha, answers_from: S.paper.source.props.answers_from });
    const sig = `${pk.n}`;
    if (!chip || chip.dataset.sig !== sig) {
      if (chip) chip.remove();
      chip = el('div', 'pdk-chip', `<span class="q">Q${pk.n}</span><span class="a">${esc(answerText(q.answer))}</span>${tgt ? `<button type="button" data-ui="1" title="Open the key page" aria-label="Open the key page">${svg(ICON.jump, 15)}</button>` : ''}`);
      chip.dataset.sig = sig; chip.setAttribute('data-ui', '1');
      chip.title = tgt ? (tgt.same ? 'from the key page of this paper' : 'from the answer key file') : '';
      chip.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      const b = chip.querySelector('button');
      if (b) b.addEventListener('click', () => jumpToKey(pk.n));
      root.appendChild(chip);
    }
    const c = placeChip({ tabX: pos.x, tabY: pos.y + pos.h / 2, vw: S.vw, vh: S.vh });
    chip.style.left = c.x + 'px'; chip.style.top = c.y + 'px'; chip.style.transformOrigin = c.origin;
  }

  async function jumpToKey(n) {
    const q = qOf(n);
    const tgt = keyTarget({ answer_at: q.answer_at }, { sha256: S.sha, answers_from: S.paper.source.props.answers_from });
    if (!tgt) return;
    const entry = { q: n, mode: S.mode, screen: S.screen, scrollX: S.scrollX, scrollY: S.scrollY, zoom: S.zoom, key: S.key ? { ...S.key } : null, hl: S.hl };
    S.peek = null;
    if (tgt.same) {
      S.stack = pushJump(S.stack, entry);
      S.hl = { sha: S.sha, page: tgt.page, box: tgt.box, k: Date.now() };
      goToPage(tgt.page, contentToDisplay(splitsOf(S.sha, tgt.page - 1), tgt.box[1]), 0.3);
      return;
    }
    const d = await renderer.openDoc(tgt.sha);
    if (!d) { note('The answer key file is not on this device. Drop it again on Add NUET questions, and it opens here.'); return; }
    S.stack = pushJump(S.stack, entry);
    S.key = { sha: tgt.sha, page: tgt.page, aspect: (d.sizes[tgt.page - 1].h / d.sizes[tgt.page - 1].w) || 1.414, n: d.n, zoom: 1, scrollX: 0, scrollY: 0 };
    S.hl = { sha: tgt.sha, page: tgt.page, box: tgt.box, k: Date.now() };
    render();
  }

  function goBack() {
    const r = popJump(S.stack);
    if (!r.entry) return;
    const b = r.entry;
    S.stack = r.stack;
    S.hl = b.hl || null;
    S.key = b.key || null;
    S.mode = b.mode; S.screen = b.screen; S.scrollX = b.scrollX; S.scrollY = b.scrollY; S.zoom = b.zoom;
    S.peek = null;
    render();
  }

  /* ------------------------------------------------------------------ the chrome */

  function syncChrome(v) {
    const q = (s) => root.querySelector(s);
    const k = S.key;
    q('.pdk-label').textContent = k ? `${S.paper.label} · answers` : S.paper.label;
    q('.pdk-where').textContent = k ? `answer key · p. ${k.page}` : whereLabel(v, S.mode, S.n);
    q('.pdk-prev').disabled = !!k; q('.pdk-next').disabled = !!k;
    root.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === S.mode));
    q('.pdk-gridtxt').textContent = `${S.rows} × ${S.cols}`;
    q('.pdk-grid').disabled = !!k;
    const cur = ink(), t = effTool();
    root.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
    root.querySelectorAll('.pdk-pal .cdot').forEach((d) => d.classList.toggle('active', d.dataset.color.toLowerCase() === String(cur.color).toLowerCase()));
    root.querySelectorAll('[data-width]').forEach((b) => b.classList.toggle('active', Number(b.dataset.width) === Number(cur.width)));
    q('.pdk-zoomtxt').textContent = Math.round((k ? k.zoom : S.zoom) * 100) + '%';
    q('.pdk-ink-tools').style.opacity = k ? '.45' : '';
    // the way back
    let back = q('.pdk-back');
    const bl = backLabel(S.stack);
    if (!bl) { if (back) back.remove(); }
    else {
      if (!back) {
        back = el('button', 'pdk-back'); back.type = 'button'; back.setAttribute('data-ui', '1');
        back.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        back.addEventListener('click', goBack);
        root.appendChild(back);
      }
      back.innerHTML = `${svg(ICON.back, 18, 'stroke-width="2.6"')}<span>${esc(bl.text)}</span>${bl.showCount ? `<span class="n">${bl.count}</span>` : ''}`;
    }
  }

  function buildChrome() {
    const stage = el('div', 'pdk-stage');
    root.appendChild(stage);
    const left = el('div', 'bar bar-tl pdk-bar', `
      <button type="button" class="tbtn bordered pdk-close" data-ui="1" title="Back to the board (Esc)">${svg(ICON.back, 18)}<span>board</span></button>
      <span class="sep"></span>
      <span class="lbl pdk-label"></span>
      <span class="sep"></span>
      <button type="button" class="tbtn ib pdk-prev" aria-label="Previous">${svg(ICON.back, 20)}</button>
      <span class="where pdk-where"></span>
      <button type="button" class="tbtn ib pdk-next" aria-label="Next">${svg(ICON.next, 20)}</button>`);
    left.setAttribute('data-ui', '1');
    const right = el('div', 'bar bar-tr pdk-bar', `
      <span class="pdk-seg">
        <button type="button" class="tbtn" data-mode="infinite">${svg(ICON.inf, 16)}Infinite</button>
        <button type="button" class="tbtn" data-mode="pages">${svg(ICON.pages, 16)}Pages</button>
      </span>
      <span style="position:relative">
        <button type="button" class="tbtn bordered pdk-grid" title="Pages at once: rows × columns" style="font-variant-numeric:tabular-nums">${svg(ICON.grid, 18)}<span class="pdk-gridtxt"></span><span style="color:#8A6A52;font-size:12px">▾</span></button>
      </span>`);
    right.setAttribute('data-ui', '1');
    const bottom = el('div', 'bar bar-bc pdk-bar', `
      <button type="button" class="tbtn ib pdk-undo" aria-label="Undo" title="Undo my last change (Ctrl+Z)">${svg(ICON.undo)}</button>
      <button type="button" class="tbtn ib pdk-redo" aria-label="Redo" title="Redo (Ctrl+Y)">${svg(ICON.redo)}</button>
      <span class="sep"></span>
      <span class="pdk-ink-tools" style="display:flex;align-items:center;gap:4px">
        <button type="button" class="tbtn ib" data-tool="cursor" aria-label="Hand" title="Hand: move the pages">${svg(ICON.hand)}</button>
        <button type="button" class="tbtn ib" data-tool="pen" aria-label="Pen" title="Pen">${svg(ICON.pen)}</button>
        <button type="button" class="tbtn ib" data-tool="highlighter" aria-label="Marker" title="Highlighter">${svg(ICON.marker)}</button>
        <button type="button" class="tbtn ib" data-tool="eraser" aria-label="Eraser" title="Eraser: your own ink">${svg(ICON.eraser)}</button>
        <span class="sep"></span>
        ${WIDTH_STEPS.map((w) => `<button type="button" class="tbtn ib" data-width="${w}" aria-label="Width ${w}"><span class="wbar" style="height:${Math.round(w * 1.15)}px"></span></button>`).join('')}
        <span class="sep"></span>
        <span class="palette pdk-pal"></span>
      </span>
      <span class="sep"></span>
      <button type="button" class="tbtn pdk-zoomtxt zoomtxt" title="Back to the fitted size">100%</button>`);
    bottom.setAttribute('data-ui', '1');
    root.append(left, right, bottom);
    const pal = root.querySelector('.pdk-pal');
    const colors = hooks.colors();
    pal.innerHTML = colors.map((c, i) => `<span class="cdot" data-color="${esc(c)}" title="${i ? 'Extra ink' : 'Your colour'}" style="background:${esc(c)}"></span>`).join('');
    pal.querySelectorAll('.cdot').forEach((d) => { d.onclick = () => { hooks.setColor(d.dataset.color); syncChrome(S.view); }; });
    root.querySelectorAll('[data-tool]').forEach((b) => { b.onclick = () => { hooks.setTool(b.dataset.tool); syncChrome(S.view); }; });
    root.querySelectorAll('[data-width]').forEach((b) => { b.onclick = () => { hooks.setWidth(Number(b.dataset.width)); syncChrome(S.view); }; });
    root.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
    root.querySelector('.pdk-close').onclick = () => close();
    root.querySelector('.pdk-prev').onclick = () => flip(-1);
    root.querySelector('.pdk-next').onclick = () => flip(1);
    root.querySelector('.pdk-undo').onclick = () => { if (S.ready && !S.key) S.undo.undo(); };
    root.querySelector('.pdk-redo').onclick = () => { if (S.ready && !S.key) S.undo.redo(); };
    root.querySelector('.pdk-zoomtxt').onclick = () => { const t = S.key || S; t.zoom = 1; t.scrollX = 0; if (S.key || S.mode === 'pages') t.scrollY = 0; render(); };
    root.querySelector('.pdk-grid').onclick = (ev) => { ev.stopPropagation(); togglePicker(); };
    return stage;
  }

  function closePicker() { const p = root && root.querySelector('.pdk-pick'); if (p) p.remove(); }
  function togglePicker() {
    if (root.querySelector('.pdk-pick')) { closePicker(); return; }
    const holder = root.querySelector('.pdk-grid').parentNode;
    const pick = el('div', 'pdk-pick'); pick.setAttribute('data-ui', '1');
    const hint = el('div', 'hint', 'pick how many pages at once');
    const cells = el('div', 'cells');
    const paint = (pr, pc) => {
      cells.querySelectorAll('.cell').forEach((c) => { const r = Number(c.dataset.r), k = Number(c.dataset.c); c.classList.toggle('on', pr ? r <= pr && k <= pc : r <= S.rows && k <= S.cols); });
      hint.textContent = pr ? `${pr} row${pr > 1 ? 's' : ''} × ${pc} across` : 'pick how many pages at once';
    };
    for (let r = 1; r <= MAX_ROWS; r++) for (let c = 1; c <= MAX_COLS; c++) {
      const cell = el('span', 'cell'); cell.dataset.r = r; cell.dataset.c = c;
      cell.addEventListener('pointerenter', () => paint(r, c));
      cell.addEventListener('click', () => { closePicker(); setGrid(r, c); });
      cells.appendChild(cell);
    }
    pick.addEventListener('pointerleave', () => paint(0, 0));
    pick.append(hint, cells);
    holder.appendChild(pick);
    paint(0, 0);
  }

  /* ------------------------------------------------------------------ opening and closing */

  function onKey(ev) {
    if (!S) return;
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (S.peek) { S.peek = null; render(); return; }
      if (root.querySelector('.pdk-pick')) { closePicker(); return; }
      if (S.key) { if (S.stack.length) goBack(); else { S.key = null; render(); } return; }
      close(); return;
    }
    if (!S.ready) return;
    if (mod && ev.code === 'KeyZ') { ev.preventDefault(); if (!S.key) (ev.shiftKey ? S.undo.redo() : S.undo.undo()); return; }
    if (mod && ev.code === 'KeyY') { ev.preventDefault(); if (!S.key) S.undo.redo(); return; }
    if (mod && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0'].includes(ev.code)) {
      ev.preventDefault();
      const t = S.key || S;
      if (/Digit0|Numpad0/.test(ev.code)) { t.zoom = 1; t.scrollX = 0; render(); } else zoomBy(/Minus|Subtract/.test(ev.code) ? 0.86 : 1.16, S.vw / 2, S.vh / 2);
      return;
    }
    if (mod || ev.altKey) return;
    if (ev.code === 'Space') { spaceHeld = true; ev.preventDefault(); return; }
    if (ev.key === 'ArrowRight' || ev.key === 'PageDown') { ev.preventDefault(); flip(1); return; }
    if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') { ev.preventDefault(); flip(-1); return; }
    const kb = hooks.settings().keybinds || {};
    const tool = { [kb.cursor]: 'cursor', [kb.pen]: 'pen', [kb.highlighter]: 'highlighter', [kb.eraser]: 'eraser' }[ev.code];
    if (tool) { hooks.setTool(tool); syncChrome(S.view); }
  }
  const onKeyUp = (ev) => { if (ev.code === 'Space') spaceHeld = false; };
  const onResize = () => { if (S) { S.vw = window.innerWidth; S.vh = window.innerHeight; S.entries.forEach((e) => { e.sig = ''; e.inkPlan = null; }); requestRender(); } };

  async function readInk(sha) {
    const out = [], saved = new Map();
    for (const k of await hooks.kv.keys()) {
      const p = parseInkKey(k);
      if (!p || p.sha !== sha) continue;
      const rec = await hooks.kv.get(k);
      const list = strokesFromRecord(rec, p.page);
      out.push(...list);
      saved.set(p.page, JSON.stringify(list.map(strip)));
    }
    return { strokes: out, saved };
  }

  async function open({ sha, page = 1 }) {
    if (S) { if (S.sha === sha && S.ready) { goToPage(page); return; } await close(); }
    injectCss();
    const p = prefs();
    root = el('div', 'pdk-root');
    root.tabIndex = -1;
    document.body.appendChild(root);
    S = {
      sha, ready: false, paper: null, mode: p.mode === 'infinite' ? 'infinite' : 'pages', rows: clamp(p.rows | 0 || 2, 1, MAX_ROWS), cols: clamp(p.cols | 0 || 3, 1, MAX_COLS),
      zoom: 1, scrollX: 0, scrollY: 0, screen: 0, n: 0, aspects: [], splits: {}, strokes: [], savedSig: new Map(), savedSplits: '',
      entries: new Map(), tick: 0, key: null, stack: [], hl: null, peek: null, activePage: 0, vw: window.innerWidth, vh: window.innerHeight,
      P: null, touches: new Map(), pinch: null, lastPenUp: 0, live: null, writes: Promise.resolve(), view: null, undo: null, prefetched: '',
      sig() { return `${this.rows}x${this.cols}|${JSON.stringify(this.splits)}`; },
    };
    S.stage = buildChrome();
    S.view = { items: [], first: 0, last: 0, screens: 1, w: 0 };
    syncChromeSafe();
    deskState.open = true;
    deskState.onSynced = onSynced;
    const stage = S.stage;
    stage.addEventListener('pointerdown', onDown);
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerup', onUp);
    stage.addEventListener('pointercancel', onUp);
    stage.addEventListener('contextmenu', (ev) => ev.preventDefault());
    root.addEventListener('wheel', onWheel, { passive: false });
    root.addEventListener('gesturestart', onGestureStart); root.addEventListener('gesturechange', onGestureChange);
    window.addEventListener('keydown', onKey, true); window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('resize', onResize);
    root.focus();

    const paper = await loadPaper(hooks.kv, sha);
    if (!S || S.sha !== sha) return;
    if (!paper) { note('That paper is not in this library.'); await close(); return; }
    S.paper = paper;
    const d = await renderer.openDoc(sha);
    if (!S || S.sha !== sha) return;
    if (!d) { showMissing(paper, page); return; }
    await begin(paper, d, page);
  }

  function syncChromeSafe() {
    S.paper = S.paper || { label: '', questions: [], source: { props: {} } };
    try { syncChrome(S.view); } catch { /* the paper is not here yet */ }
  }

  async function begin(paper, d, page) {
    S.n = d.n; S.aspects = d.sizes.map((s) => s.h / s.w);
    const ink0 = await readInk(S.sha);
    if (!S || S.sha !== paper.sha) return;
    S.strokes.length = 0; S.strokes.push(...ink0.strokes); S.savedSig = ink0.saved;
    S.splits = splitsFromRecord(await hooks.kv.get(splitsKey(S.sha)));
    S.savedSplits = JSON.stringify(splitsToRecord(S.splits));
    S.undo = createUndo({ objects: () => S.strokes, key: () => S.sha });
    S.undo.bind({ isDrawing: () => !!(S.P && S.P.mode === 'stroke'), afterChange: afterUndo });
    S.ready = true;
    const m = root.querySelector('.pdk-missing'); if (m) m.remove();
    goToPage(page, 0, 0);
    hooks.files.uploadPending().catch(() => {});
  }

  /** The file is neither here nor in his account: say so, and take it if he drops it. */
  function showMissing(paper, page) {
    const m = el('div', 'pdk-missing', `<h3>${esc(paper.label)}</h3>
      <p>This paper was added before the Desk kept its file, so there is no copy to show as pages. Drop the same PDF here to open it.</p>
      <label class="drop">Drop <b>${esc(paper.name)}</b> here, or tap to choose it<input type="file" accept="application/pdf,.pdf" hidden></label>`);
    m.setAttribute('data-ui', '1');
    const drop = m.querySelector('.drop'), input = m.querySelector('input');
    const take = async (file) => {
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha = await sha256Hex(bytes);
      if (sha !== paper.sha) { note(`That is a different file. This paper is ${paper.name}.`); return; }
      await hooks.files.put(sha, bytes);
      const d = await renderer.openDoc(sha);
      if (d && S && S.sha === sha) { m.remove(); await begin(paper, d, page); } else note('That file could not be opened.');
    };
    input.onchange = () => take(input.files[0]);
    drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); take(ev.dataTransfer.files[0]); });
    root.appendChild(m);
  }

  async function close() {
    if (!S) return;
    const s = S;
    cancelDrawing();
    clearTimeout(settleTimer); if (raf) { cancelAnimationFrame(raf); raf = 0; }
    try { await s.writes; } catch { /* logged */ }
    window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('resize', onResize);
    for (const e of [...s.entries.values()]) releaseEntry(e);
    renderer.closeDoc(s.sha); if (s.key) renderer.closeDoc(s.key.sha);
    if (root) root.remove();
    root = null; S = null;
    deskState.open = false; deskState.onSynced = null;
    if (hooks.onClose) hooks.onClose();
  }

  /** Ink or rooms for the open paper arrived from another device: the later write is the one he sees. */
  async function onSynced(keys) {
    if (!S || !S.ready) return;
    for (const k of keys) {
      const p = parseInkKey(k);
      if (p && p.sha === S.sha && !(S.P && S.P.e && S.P.e.pageNo === p.page)) {
        const list = strokesFromRecord(await hooks.kv.get(k), p.page);
        for (let i = S.strokes.length - 1; i >= 0; i--) if (S.strokes[i].pg === p.page) S.strokes.splice(i, 1);
        S.strokes.push(...list);
        S.savedSig.set(p.page, JSON.stringify(list.map(strip)));
        paintPage(p.page);
      } else if (k === splitsKey(S.sha)) {
        S.splits = splitsFromRecord(await hooks.kv.get(k));
        S.entries.forEach((e) => { e.sig = ''; });
        requestRender();
      }
    }
  }

  /* ------------------------------------------------------------------ the list of papers */

  function closeList() { if (listEl) { listEl.remove(); listEl = null; document.removeEventListener('pointerdown', outside, true); } }
  function outside(ev) { if (listEl && !listEl.contains(ev.target)) closeList(); }

  /** A small list of his ingested papers, under `anchor`. */
  async function openList(anchor) {
    closeList();
    injectCss();
    const papers = await listPapers(hooks.kv);
    listEl = el('div', 'pdk-list');
    listEl.innerHTML = '<div class="h">Papers</div>' + (papers.length
      ? papers.map((p) => `<button type="button" class="it" data-sha="${esc(p.sha)}">${svg(ICON.doc, 18)}<span>${esc(p.label)}</span><span class="p">${p.pages} pages</span></button>`).join('')
      : '<div class="none">No paper yet. Drop a PDF on Add NUET questions and it will be here.</div>');
    const r = anchor ? anchor.getBoundingClientRect() : { right: window.innerWidth - 14, bottom: 70 };
    listEl.style.top = Math.round(r.bottom + 6) + 'px';
    listEl.style.right = Math.max(10, Math.round(window.innerWidth - r.right)) + 'px';
    listEl.querySelectorAll('.it').forEach((b) => { b.onclick = () => { closeList(); open({ sha: b.dataset.sha }); }; });
    document.body.appendChild(listEl);
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  }

  return { open, openList, close, isOpen: () => !!S };
}
