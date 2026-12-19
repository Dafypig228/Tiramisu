/**
 * features/drills/drills.js — the pen theme drills. Accepted design: drills-ref/Drill-Pen.
 *
 * One card on a plain board: a skill chip, the question, a thin pace bar. No buttons, no
 * answer box, no keyboard. He writes the answer anywhere with the pen and submits it with a
 * double underline or a loop; a straight line across the card skips; a scribble erases.
 * What he wrote is read by reader.js. Right: the card flies off. A skip or the end of the
 * round with the card open is the only miss; a misread or "simplify further" is just a tag
 * and he writes again. A skipped card comes back after three others in the same round.
 *
 * Own screen, own canvas of ink (an SVG here), own pointer handlers: it never touches the
 * main board's objects, strokes or undo, and nothing runs on the main board's stroke path.
 * Drills do not go into FSRS. Every answer goes to the log (`drill.answer`).
 *
 * Learning before speed (items.js has the levels): each skill is split into small levels, and a
 * level opens only when the one before it is fast. A new level starts with learning rounds:
 * no clock, LEARN_CARDS cards, and the card shows the worked solution, one line less after
 * every right answer (backward fading) until the bare question is left; five bare cards right
 * in a row and the level's clock starts. A skip shows the whole worked solution for a moment.
 * The "how" chip opens the level's method and two worked examples, only when he asks, never in
 * a timed round.
 *
 * Storage (all localStorage, injected): tira.drillDay {d, n} rounds done today,
 * tira.drillStats per-item misses/slow answers (weights the next items), tira.drillAnswers
 * how many answers he has submitted in total (the gesture hint goes after 2),
 * tira.drillLevels per-skill level progress (items.js), tira.hand (reader.js), tira.log (you/log.js).
 *
 * No DOM at import time: tools/check.mjs imports this file in Node and tests the gesture
 * classifiers below.
 */
import { readAnswer, learnFromSeen, initReader, box } from './reader.js';
import { SKILLS, SKILL_NAMES, val, near, nextItem, noteResult, roundPlan, noteLevel, shownLines, progressOf } from './items.js';
import { appendLog } from '../../you/log.js';
import { scribbleBox, mostlyInside, scratchHits, sweepBox, sweepHits } from '../../desk/ink.js';

export const ROUND_SECS = 60;
export const ROUNDS_PER_DAY = 3;
/** 'round 2 of 3', then 'round 4 · extra' past the day's three. */
export const roundLabel = (r) => r <= ROUNDS_PER_DAY ? 'round ' + r + ' of ' + ROUNDS_PER_DAY : 'round ' + r + ' \u00b7 extra';
export const HINT_UNTIL = 2;                  // the gesture row goes after this many submitted answers
const DAY_KEY = 'tira.drillDay', STATS_KEY = 'tira.drillStats', ANSWERS_KEY = 'tira.drillAnswers', LEVELS_KEY = 'tira.drillLevels', SKILL_KEY = 'tira.drillSkill', PEN_KEY = 'tira.drillPen', GUIDE_KEY = 'tira.drillGuide';
/** The skill menu's sections (NUET spec order: number, algebra, geometry, data). */
const GROUPS = [
  ['Number', ['Arithmetic', 'Fractions', 'Percent', 'Ratio', 'Units', 'Standard form', 'Surds', 'Powers']],
  ['Algebra', ['Equations', 'Expanding', 'Factoring', 'Simultaneous', 'Sequences']],
  ['Geometry and trig', ['Angles', 'Pythagoras', 'Area and volume', 'Trig']],
  ['Data', ['Probability']],
];
/** Pen sizes: thin, normal, thick. */
const PENS = [2.4, 3.4, 5.2];
/** A learning round (a new level, no clock) is this many cards, or ends early when the level's clock starts. */
export const LEARN_CARDS = 8;
/** How long a skipped card shows its worked solution before the next card comes. */
const SOLUTION_MS = 2600;

/* ---------- pen gestures (ported unchanged from the prototype) ---------- */
const sbox = (s) => box([s]);
function plen(s) { let d = 0; for (let i = 1; i < s.length; i++) d += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); return d; }
// loose on purpose: a quick circle around big writing rarely closes neatly
export function isLoop(s) { const b = sbox(s); if (s.length < 8 || b.w < 30 || b.h < 22) return false; return Math.hypot(s[0][0] - s[s.length - 1][0], s[0][1] - s[s.length - 1][1]) < .45 * Math.max(b.w, b.h) && plen(s) > 2.0 * Math.max(b.w, b.h); }
function inPoly(x, y, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
export function isStraight(s) { const ch = Math.hypot(s[s.length - 1][0] - s[0][0], s[s.length - 1][1] - s[0][1]); return ch > 280 && plen(s) / ch < 1.12; }
// back-and-forth along x or along y; a small scratch counts (5 px turns), but it has to be dense:
// a long path packed into a small box (measured on his own digits: none passes both tests). stroke() also erases only when it
// lands on ink, so a scribble shape drawn on empty board stays as writing.
function reversals(s, ax) { let rev = 0, dir = 0, ext = s[0][ax]; for (const p of s) { const v = p[ax], d = Math.sign(v - ext); if (Math.abs(v - ext) >= 5) { if (dir && d !== dir) rev++; dir = d; ext = v; } else if ((dir > 0 && v > ext) || (dir < 0 && v < ext)) ext = v; } return rev; }
export function isScribble(s) { const b = sbox(s); if (s.length < 6) return false; const r = Math.max(reversals(s, 0), reversals(s, 1)), d = plen(s) / Math.max(b.w, b.h, 1); return (r >= 4 && d > 3.5) || (r >= 6 && d > 2.2); }
/** The ink a scribble rubs out: strokes with a point inside the scribble's box (a little grown). */
export function scribbled(ink, st) { const b = sbox(st), m = 6; return ink.filter((k) => !k.loop && k.p.some(([x, y]) => x >= b.x0 - m && x <= b.x1 + m && y >= b.y0 - m && y <= b.y1 + m)); }
export function isFlat(s) { const b = sbox(s); return b.w > 30 && b.h < b.w * .3 && plen(s) < b.w * 1.4; }
// the written answer that sits on a line: ink just above it, grown upward while the ink keeps touching
export function above(ink, x0, x1, y) {
  const pool = ink.filter((k) => !k.loop && !k.line);
  const ov = (b, l, r) => Math.min(b.x1, r) - Math.max(b.x0, l) > Math.min(b.w, r - l) * .3;
  const got = pool.filter((k) => { const b = sbox(k.p); return ov(b, x0 - 16, x1 + 16) && b.y1 <= y + 14 && b.y1 > y - 90; });
  if (!got.length) return [];
  let grew = true;
  while (grew) {
    grew = false; const u = box(got.map((k) => k.p));
    pool.forEach((k) => { if (got.includes(k)) return; const b = sbox(k.p); if (b.y1 <= y + 14 && ov(b, u.x0 - 14, u.x1 + 14) && b.y1 > u.y0 - 36) { got.push(k); grew = true; } });
  }
  return got;
}
const hit = (a, b) => !(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0);
const CARD = { x0: 330, y0: 104, x1: 950, y1: 290 };

/**
 * Does stroke `st` finish a double underline? Two flat strokes 3–46 px apart that overlap by
 * at least 45%, with no other ink between them, and the written answer sitting on the upper one.
 * @param {{id:string,p:number[][],loop?:boolean}[]} ink what is on the board now (not including st)
 * @param {number[][]} st the stroke just drawn
 * @returns {{ twin: Object, ans: Object[] } | null}
 */
export function findDouble(ink, st) {
  if (!isFlat(st)) return null;
  const nb = sbox(st), ny = (nb.y0 + nb.y1) / 2;
  const twin = [...ink].reverse().find((k) => { if (k.loop || !isFlat(k.p)) return false; const b = sbox(k.p), y = (b.y0 + b.y1) / 2; const o = Math.min(b.x1, nb.x1) - Math.max(b.x0, nb.x0); return Math.abs(y - ny) > 3 && Math.abs(y - ny) < 46 && o > Math.min(b.w, nb.w) * .45; });
  if (!twin) return null;
  const tb = sbox(twin.p), top = Math.min((tb.y0 + tb.y1) / 2, ny);
  const between = ink.some((k) => { if (k === twin || k.loop) return false; const b = sbox(k.p), c = (b.y0 + b.y1) / 2; return c > top + 2 && c < Math.max((tb.y0 + tb.y1) / 2, ny) - 2 && b.x1 > Math.min(tb.x0, nb.x0) && b.x0 < Math.max(tb.x1, nb.x1); });
  const ans = between ? [] : above(ink.filter((k) => k !== twin), Math.min(tb.x0, nb.x0), Math.max(tb.x1, nb.x1), top);
  return ans.length ? { twin, ans } : null;
}
/** The ink a loop `st` goes around (centres inside it), or []. */
export function findInLoop(ink, st) {
  if (!isLoop(st)) return [];
  return ink.filter((k) => !k.loop && (() => { const b = sbox(k.p); return inPoly((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, st); })());
}
/** Does the line `st` cross the card (skip)? */
export function isSkip(st, card = CARD) {
  if (!isStraight(st)) return false;
  const mid = st[Math.floor(st.length / 2)], b = sbox(st);
  return hit(b, card) && mid[1] > card.y0 - 20 && mid[1] < card.y1 + 20;
}
/** How the answer read from the ink compares with the item: right, or equal-but-not-simplest. */
export function judge(txt, it) {
  const ok = txt.replace(/^1√/, '√') === it.a;
  const eq = !ok && near(val(txt), val(it.a));
  return { ok, note: eq ? (/\/.*√/.test(txt) ? 'no √ under the line' : 'simplify further') : '' };
}

const pts = (st) => st.map(([x, y]) => ({ x, y }));
/** Was the stroke a scratch-out, and over what box? The board's rule (desk/ink.js), so the pen erases the same everywhere. */
export function scratchBox(st) { return scribbleBox(pts(st), 3.4, 1); }

/* ---------- the screen ---------- */
const H = (tag, css, ...kids) => {
  const el = document.createElement(tag);
  if (css) el.style.cssText = css;
  for (const c of kids) if (c != null) el.append(c);
  return el;
};
const SVGNS = 'http://www.w3.org/2000/svg';
const FONT = 'Fredoka, system-ui, sans-serif';
/** Text with ^{…} parts raised (powers in Powers items), as DOM nodes. */
function rich(text) {
  const f = document.createDocumentFragment(), parts = String(text).split(/\^\{([^}]*)\}/);
  parts.forEach((p, i) => { if (!p) return; if (i % 2) { const u = document.createElement('sup'); u.textContent = p; u.style.cssText = 'font-size:.66em;line-height:0'; f.append(u); } else f.append(p); });
  return f;
}
const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', 'n': 'ⁿ' };
/** The same text flat, for places that only take plain text: ^{-3} → ⁻³, anything else → ^(…). */
const flat = (text) => String(text).replace(/\^\{([^}]*)\}/g, (_, e) => ([...e].every((c) => SUP[c]) ? [...e].map((c) => SUP[c]).join('') : '^(' + e + ')'));
const svgHtml = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; };
const pathD = (p) => 'M' + p.map((q) => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' L');
const dayNum = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
const dayKey = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const readJson = (st, k, d) => { try { const v = JSON.parse(st.getItem(k)); return v == null ? d : v; } catch { return d; } };
const writeJson = (st, k, v) => { try { st.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } };

const HINT_ICON = (inner, extra = '') => `<svg aria-hidden="true" width="34" height="24" viewBox="0 0 34 24" fill="none" stroke="#3D6BE0" stroke-width="2.4" stroke-linecap="round" ${extra}>${inner}</svg>`;
const HINTS = [
  [HINT_ICON('<path d="M6 16c4-10 8-10 10 0s6 8 12-6"></path>'), '<b>1.</b> write the answer anywhere below'],
  [HINT_ICON('<path d="M9 9h16" stroke-width="2"></path><path d="M4 16h26M4 21h26"></path>'), '<b>2.</b> underline it twice, or circle it'],
  [HINT_ICON('<path d="M4 16l6-9 4 10 5-11 4 10 6-9"></path>'), 'wrong? scribble it out or use the eraser'],
  [HINT_ICON('<rect x="5" y="4" width="20" height="16" rx="3" stroke="#4A2E1E" stroke-width="2"></rect><path d="M1 20L31 5"></path>'), 'line across the card = skip'],
];
const BAR = 'position:absolute;top:16px;display:flex;align-items:center;gap:6px;height:52px;box-sizing:border-box;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:18px;box-shadow:0 3px 0 #4A2E1E,0 12px 24px -14px rgba(74,46,30,.45),inset 0 2px 0 #fff;';

/**
 * @param {Object} deps
 * @param {Storage} deps.storage          localStorage
 * @param {Element} [deps.mount]          where the screen goes (document.body)
 * @param {()=>void} [deps.openMenu]      the brand pill in the top bar: close the drills, open the Pause menu
 * @returns {{ open: ()=>Promise<void>, close: ()=>void, isOpen: ()=>boolean }}
 */
export function createDrills(deps) {
  const storage = deps.storage;
  let S = null;            // null while closed
  let ui = null;           // the elements
  let readerReady = false;

  const reduced = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  function newState() {
    const day = readJson(storage, DAY_KEY, null);
    const n = day && day.d === dayKey() ? day.n : 0;
    return {
      phase: 'ready', cur: null, skill: SKILL_NAMES[0], round: n + 1, doneToday: n,
      done: [], backs: [], t0: 0, now: 0, itemT0: 0, ink: [], tags: [], drawing: null, pending: false,
      answers: readJson(storage, ANSWERS_KEY, 0) | 0, stats: readJson(storage, STATS_KEY, {}), timers: [], iv: 0, ck: 0,
      prog: readJson(storage, LEVELS_KEY, {}), chosen: readJson(storage, SKILL_KEY, null), pen: Math.min(2, Math.max(0, readJson(storage, PEN_KEY, 1) | 0)), erase: false, guide: readJson(storage, GUIDE_KEY, true) !== false, menu: false, mode: 'timed', levels: null, events: [], shown: 0, how: false, undo: [], redo: [],
    };
  }
  const later = (fn, ms) => { const t = setTimeout(() => { if (S) fn(); }, ms); S.timers.push(t); };
  function makeItem() {
    const last = S.done.slice(-3).map((d) => d.q);
    return nextItem(S.skill, S.stats, last, Math.random, S.levels);
  }
  function setupRound(round) {
    // the skill he picked stays until he picks another (or Mix); with none picked, rounds rotate through all of them
    S.round = round; S.skill = SKILL_NAMES.includes(S.chosen) ? S.chosen : SKILL_NAMES[(round - 1 + dayNum()) % SKILL_NAMES.length];
    const plan = roundPlan(S.prog, S.skill); S.mode = plan.mode; S.levels = plan.levels; S.events = [];
    S.phase = 'ready'; S.done = []; S.backs = []; S.ink = []; S.tags = []; S.pending = false; S.ck++;
    S.cur = makeItem();
  }
  function start() {
    const t = Date.now();
    Object.assign(S, { phase: 'run', t0: t, now: t, itemT0: t, done: [], backs: [], tags: [], events: [], ck: S.ck + 1 });
  }
  function endRound() {
    const timed = S.mode === 'timed', t = timed ? S.t0 + ROUND_SECS * 1000 : Date.now();
    if (S.cur && timed) log('timeout', S.cur, S.skill, Math.max(0, t - S.itemT0), '');
    if (S.cur && timed) { noteResult(S.stats, S.skill, S.cur.key, 'timeout', 0); noteLevel(S.prog, S.skill, S.cur.lvl, 'timeout', 0, false); writeJson(storage, LEVELS_KEY, S.prog); }
    writeJson(storage, STATS_KEY, S.stats);
    S.doneToday = Math.max(S.doneToday, S.round);
    writeJson(storage, DAY_KEY, { d: dayKey(), n: S.doneToday });
    Object.assign(S, { phase: 'end', now: t, ink: [], tags: [], pending: false });
  }
  function log(result, it, skill, ms, read) {
    appendLog(storage, 'drill.answer', it.key, { set: `drill-${dayKey()}-r${S.round}`, result, data: { skill, ms: Math.round(ms), read, lvl: it.lvl, mode: S.mode, help: S.shown } });
  }
  // result: 'correct' | 'skipped'
  function finish(result, wrote) {
    const it = S.cur, t = Date.now(), ok = result === 'correct';
    const ms = t - S.itemT0;
    const backs = S.backs.map((b) => ({ ...b, n: b.n - 1 }));
    const again = S.done.some((d) => d.q === it.q && !d.ok);
    if (!ok && !again) backs.push({ it, n: 3 });
    S.done.push({ q: it.q, key: it.key, ok, ms, a: it.a, w: it.w, you: wrote });
    log(result, it, S.skill, ms, wrote);
    noteResult(S.stats, S.skill, it.key, result, ms);
    writeJson(storage, STATS_KEY, S.stats);
    const ev = noteLevel(S.prog, S.skill, it.lvl, result, ms, S.shown > 0);
    if (ev) S.events.push({ ev, lvl: ev === 'open' ? it.lvl + 1 : it.lvl });
    writeJson(storage, LEVELS_KEY, S.prog);
    const due = backs.find((b) => b.n <= 0);
    S.backs = backs.filter((b) => b !== due);
    S.pending = true;
    const next = () => {
      S.ink = []; S.tags = []; S.undo = []; S.redo = []; ui.inkG.style.opacity = '1'; ui.ghost.replaceChildren();
      if (S.mode === 'learn' && (S.done.length >= LEARN_CARDS || S.events.some((e) => e.ev === 'timed'))) { S.pending = false; endRound(); renderAll(true); return; }
      S.cur = due ? due.it : makeItem();
      S.itemT0 = Date.now(); S.now = S.itemT0; S.ck++;
      S.pending = false;
      renderAll(true);
    };
    if (ok) {
      showGhost(it, true);
      ui.inkG.style.opacity = '0';
      S.cur = null; renderAll(true);
      later(next, 380);
    } else {
      // a skip shows the whole worked solution first (the clock waits), then the card goes to the pile
      const paused = Date.now();
      showSolution(it);
      ui.inkG.style.opacity = '0'; ui.cardBox.replaceChildren(); ui.card = null; ui.pace = null; S.tags = []; renderTags();
      later(() => { if (S.mode === 'timed') S.t0 += Date.now() - paused; showGhost(it, false); later(next, 380); }, SOLUTION_MS);
    }
  }

  /* ---------- strokes ---------- */
  function stroke(st) {
    if (S.pending) return;
    if (S.phase === 'end') {
      setupRound(S.round + 1); start(); renderAll(true); return;
    }
    if (S.erase) { eraseAlong(st); return; }
    if (S.phase === 'ready') start();
    // scribble erase: the board's own rules (desk/ink.js: what counts as a scratch, and what it hits)
    const sb = scratchBox(st), sw = sb ? null : sweepBox(pts(st), 3.4, 1);
    if (sb || sw) {
      const sp = pts(st), gone = S.ink.filter((k) => !k.loop && (sb ? mostlyInside(pts(k.p), sb) || scratchHits(sp, pts(k.p), sb) : sweepHits(sp, pts(k.p), sw, 1)));
      if (gone.length) {
        snap();
        // rubbing out means rewriting: the submit marks and their tags go too
        S.ink = S.ink.filter((k) => !gone.includes(k) && !k.loop);
        S.tags = [];
        renderInk(); renderTags(); return;
      }
    }
    if (isSkip(st, cardRect())) { finish('skipped', ''); return; }
    const id = Math.random().toString(36).slice(2);
    const dbl = findDouble(S.ink, st);
    if (dbl) {
      const ink = S.ink.map((k) => (k === dbl.twin ? { ...k, loop: true } : k));
      answerFrom(dbl.ans, { id, p: st, loop: true }, ink, box(dbl.ans.map((k) => k.p)));
      return;
    }
    const inside = findInLoop(S.ink, st);
    if (inside.length) { answerFrom(inside, { id, p: st, loop: true }, S.ink, sbox(st)); return; }
    snap();
    S.ink = [...S.ink, { id, p: st, w: PENS[S.pen] }];
    renderInk();
  }
  /* ---------- tools: the eraser (rubs out whatever it touches), clear, pen size ---------- */
  function eraseAlong(st) {
    const r = 9;
    const near = (k) => k.p.some(([x, y]) => st.some(([a, b]) => Math.abs(a - x) < r && Math.abs(b - y) < r));
    const gone = S.ink.filter((k) => !k.loop && near(k));
    if (!gone.length) return;
    snap();
    S.ink = S.ink.filter((k) => !gone.includes(k) && !k.loop);
    S.tags = [];
    renderInk(); renderTags();
  }
  function clearInk() {
    if (!S || S.pending || !S.ink.length) return;
    snap(); S.ink = []; S.tags = []; renderInk(); renderTags();
  }
  function setPen(i) { S.pen = i; S.erase = false; writeJson(storage, PEN_KEY, i); ui.live.setAttribute('stroke-width', String(PENS[i])); ui.live.setAttribute('stroke', '#3D6BE0'); renderTools(); }
  function setErase(on) { S.erase = on; ui.live.setAttribute('stroke', on ? 'rgba(74,46,30,.35)' : '#3D6BE0'); ui.live.setAttribute('stroke-width', on ? '18' : String(PENS[S.pen])); renderTools(); }
  function setGuide(on) { S.guide = on; writeJson(storage, GUIDE_KEY, on); renderTools(); renderHint(); }
  /* ---------- undo / redo (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y): the ink and its tags on this card ---------- */
  function snap() { S.undo.push({ ink: S.ink, tags: S.tags }); if (S.undo.length > 60) S.undo.shift(); S.redo = []; }
  function undoInk(back) {
    if (!S || S.pending || S.phase === 'end') return;
    const from = back ? S.undo : S.redo, to = back ? S.redo : S.undo, st = from.pop();
    if (!st) return;
    to.push({ ink: S.ink, tags: S.tags });
    S.ink = st.ink; S.tags = st.tags; renderInk(); renderTags();
  }
  function cardRect() { return ui.card ? { x0: CARD.x0, y0: CARD.y0, x1: CARD.x1, y1: CARD.y0 + ui.card.offsetHeight } : CARD; }
  function answerFrom(strokes, mark, ink, b) {
    const txt = readAnswer(strokes.map((k) => k.p));
    const j = judge(txt, S.cur);
    const tag = { loop: mark.id, x: Math.min(b.x1 + 18, 1040), y: Math.max(b.y0, cardRect().y1 + 10), ok: j.ok, txt: txt || '?', note: j.note };
    snap();
    S.ink = [...ink, mark]; S.tags = [...S.tags.filter((t) => !t.ok), tag];
    S.answers++; writeJson(storage, ANSWERS_KEY, S.answers);
    renderInk(); renderTags(); renderHint();
    if (j.ok) {
      learnFromSeen();                          // the confirmed answer teaches the reader (and saves)
      S.pending = true;                         // no second submit while the card flies off
      later(() => { finish('correct', txt); }, 380);
    }
  }

  /* ---------- pointer input: its own, on its own root ---------- */
  function local(e) { const r = ui.stage.getBoundingClientRect(); return [(e.clientX - r.left) * 1280 / r.width, (e.clientY - r.top) * 800 / r.height]; }
  function onDown(e) {
    e.stopPropagation();
    if (!(e.target.closest && e.target.closest('[data-ui]'))) e.preventDefault();   // no mouse events after it, no text selection
    if (!e.isPrimary || (e.button != null && e.button > 0)) return;
    if (e.target.closest && e.target.closest('[data-ui]')) return;
    try { ui.root.setPointerCapture(e.pointerId); } catch { /* fine */ }
    S.drawing = [local(e)]; S.drawId = e.pointerId;
    ui.live.setAttribute('d', '');
  }
  function onMove(e) {
    if (!S.drawing || e.pointerId !== S.drawId) return;
    e.stopPropagation();
    const p = local(e), d = S.drawing, q = d[d.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.5) return;
    d.push(p);
    ui.live.setAttribute('d', pathD(d));
  }
  function onUp(e) {
    if (!S.drawing || e.pointerId !== S.drawId) return;
    e.stopPropagation();
    const d = S.drawing; S.drawing = null; ui.live.setAttribute('d', '');
    if (d.length > 2) stroke(d);
  }

  /* ---------- drawing the screen ---------- */
  function build() {
    const root = H('div', `position:fixed;inset:0;z-index:7000;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;cursor:crosshair;font-family:${FONT};color:#2A1D16;background-color:#F7EBDA;background-image:radial-gradient(ellipse at 22% 18%, rgba(255,251,244,.9) 0%, rgba(255,251,244,0) 55%), radial-gradient(#DFC5A8 1.3px, transparent 1.4px);background-size:100% 100%, 28px 28px`);
    root.className = 'dr-root'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Drills'); root.tabIndex = -1;
    const outer = H('div', 'position:absolute;left:0;top:0;transform-origin:0 0');
    const stage = H('div', 'position:absolute;width:1280px;height:800px');
    const pile = H('div', 'position:absolute;left:1010px;top:560px;width:230px;height:160px;pointer-events:none');
    const cardBox = H('div', '');
    const ghost = H('div', '');
    const hint = H('div', 'position:absolute;left:330px;width:620px;display:grid;grid-template-columns:1fr 1fr;gap:8px 18px;white-space:nowrap;pointer-events:none;font:500 16px ' + FONT + ';color:#6E5A4C');
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('width', '1280'); svg.setAttribute('height', '800'); svg.setAttribute('viewBox', '0 0 1280 800'); svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    svg.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;overflow:visible';
    const inkG = document.createElementNS(SVGNS, 'g'); inkG.style.transition = 'opacity .22s';
    const live = document.createElementNS(SVGNS, 'path'); live.setAttribute('stroke', '#3D6BE0'); live.setAttribute('stroke-width', String(PENS[S.pen]));
    svg.append(inkG, live);
    const tags = H('div', '');
    const end = H('div', '');
    const left = H('div', BAR + 'left:16px;padding:3px 12px 3px 6px'); left.dataset.ui = '1';
    const right = H('div', BAR + 'right:16px;padding:3px 10px 3px 4px'); right.dataset.ui = '1';
    const tools = H('div', 'position:absolute;left:34px;top:150px;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 6px;box-sizing:border-box;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:18px;box-shadow:0 3px 0 #4A2E1E,0 12px 24px -14px rgba(74,46,30,.45),inset 0 2px 0 #fff');
    tools.dataset.ui = '1';
    const menuLayer = H('div', '');
    stage.append(pile, cardBox, ghost, hint, svg, tags, end, tools, menuLayer);
    outer.append(stage, left, right);
    root.append(outer);
    ui = { root, outer, stage, pile, cardBox, ghost, hint, tools, menuLayer, inkG, live, tags, end, left, right, card: null, pace: null, clock: null, clockWrap: null, rightTxt: null };
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onUp);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    // the pen also fires mouse and touch events; none of them may reach the board underneath
    for (const t of ['mousedown', 'mousemove', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'dblclick', 'wheel', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave']) root.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) root.addEventListener(t, (e) => e.stopPropagation());
    // The sketch has brand, clock and round count in its bars; the brand pill leads to the Pause menu.
    window.addEventListener('resize', fit);
    window.addEventListener('keydown', onKey, true);
  }
  function fit() {
    if (!ui) return;
    // one scale for everything; the outer layer is the whole window in those units, so the bars sit at
    // its real edges on a wide screen, and the 1280 x 800 middle (card, ink, end screen) is centred in it
    const s = Math.min(window.innerWidth / 1280, window.innerHeight / 800), W = window.innerWidth / s, Hh = window.innerHeight / s;
    Object.assign(ui.outer.style, { width: W + 'px', height: Hh + 'px', transform: `scale(${s})` });
    Object.assign(ui.stage.style, { left: (W - 1280) / 2 + 'px', top: (Hh - 800) / 2 + 'px' });
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (ui && ui.how) closeHow(); else if (S && S.menu) closeMenu(); else close(); return; }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); e.stopPropagation(); setErase(!S.erase); return; }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) { e.preventDefault(); e.stopPropagation(); undoInk(k === 'z' && !e.shiftKey); return; }
    e.stopPropagation();                         // the hidden board gets no shortcuts while the drills are open
  }

  function renderAll(card) {
    if (!S || !ui) return;
    if (card) renderCard();
    renderTop(); renderPile(); renderTools(); renderHint(); renderInk(); renderTags(); renderEnd(); renderMenu();
  }
  const cardCss = 'position:absolute;left:330px;top:104px;width:620px;box-sizing:border-box;padding:18px 22px;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:18px;';
  function chip(text, size = 15) { const c = H('span', `padding:2px 10px;border:2px solid #4A2E1E;border-radius:8px;background:#EBC27A;font:600 ${size}px ${FONT}`); c.textContent = text; return c; }
  const levelName = (lvl) => S.skill + ' ' + (lvl + 1) + ' \u00b7 ' + SKILLS[S.skill].levels[lvl].name;
  // worked lines under a question: `n` of them shown, then a dashed blank where his part starts
  function workLines(it, n, open) {
    const box = H('div', `margin-top:12px;padding:10px 14px;border:2px dashed #D8BE9C;border-radius:12px;background:#FFFDF8;display:flex;flex-direction:column;gap:4px;font:500 21px ${FONT};color:#4A3426`);
    it.w.slice(0, n).forEach((l) => { const d = H('div', ''); d.append(rich(l)); box.append(d); });
    if (open) { const d = H('div', 'height:22px;margin-top:2px;border-bottom:2px dashed #D9A45A;width:46%'); box.append(d); }
    return box;
  }
  function renderCard() {
    ui.cardBox.replaceChildren(); ui.card = null; ui.pace = null; S.shown = 0;
    if (S.phase === 'end' || !S.cur) return;
    const it = S.cur;
    const card = H('div', cardCss + 'box-shadow:0 3px 0 #4A2E1E,0 14px 26px -16px rgba(74,46,30,.5),inset 0 2px 0 #fff;transform:rotate(-.8deg)');
    card.className = 'dr-card'; card.dataset.role = 'card';
    const note = H('span', `font:500 15px ${FONT};color:#8A6A52`); note.textContent = S.done.some((d) => d.q === it.q && !d.ok) ? 'back again' : '';
    const q = H('div', `margin-top:14px;font:500 26px ${FONT};line-height:1.4`); q.append(rich(it.q));
    const head = H('div', 'display:flex;align-items:center;gap:10px', skillButton(levelName(it.lvl) + ' \u00b7 ' + (S.done.length + 1)), note);
    if (S.mode === 'learn') head.append(H('span', 'flex:1'), howChip());
    card.append(head, q);
    if (S.mode === 'learn') {
      S.shown = shownLines(S.prog, S.skill, it);
      if (S.shown > 0) card.append(workLines(it, S.shown, S.shown < it.w.length));
      // what to do with this card, in words: a learning card shows part of the answer
      const todo = H('div', `margin-top:12px;font:600 18px ${FONT};color:#7A4B32`);
      todo.textContent = S.shown >= it.w.length ? 'Copy the answer below the card, then underline it twice.'
        : S.shown > 0 ? 'Finish it below the card: write the answer, then underline it twice.'
        : 'Write the answer below the card, then underline it twice.';
      card.append(todo);
      ui.pace = null;
    } else {
      const pace = H('div', 'height:100%;width:0;border-radius:4px;background:#EBC27A');
      card.append(H('div', 'margin-top:16px;height:6px;border-radius:4px;background:#F1DFC8;overflow:hidden', pace));
      ui.pace = pace;
    }
    ui.cardBox.append(card); ui.card = card;
    tickView();
  }
  // a skipped card, answered: the question, every worked line and the answer
  function showSolution(it) {
    const c = H('div', cardCss + 'box-shadow:0 3px 0 #4A2E1E,0 14px 26px -16px rgba(74,46,30,.5),inset 0 2px 0 #fff;transform:rotate(-.8deg);pointer-events:none;z-index:3');
    c.className = 'dr-in';
    const q = H('div', `margin-top:14px;font:500 26px ${FONT};line-height:1.4`); q.append(rich(it.q));
    const a = H('span', `padding:2px 12px;border:2px solid #4A2E1E;border-radius:9px;background:#E4F0D6;font:600 24px ${FONT}`); a.textContent = it.a;
    const lab = H('span', `font:500 16px ${FONT};color:#6E5A4C`); lab.textContent = 'how it goes';
    c.append(H('div', 'display:flex;align-items:center;gap:10px', chip(levelName(it.lvl)), lab), q, workLines(it, it.w.length, false), H('div', 'margin-top:12px;display:flex;align-items:center;gap:10px', a));
    ui.ghost.replaceChildren(c);
  }
  // the "how?" chip sits where the pen already is (on the card, or under the end screen's title), never
  // in a far corner: with a pen, the trip to the screen's edge is the slow part
  /* ---------- picking the skill: the chip on the card opens a menu of every skill, grouped, with its progress ---------- */
  function pickSkill(k) {
    if (!S) return;
    S.chosen = k; writeJson(storage, SKILL_KEY, k); S.menu = false;
    setupRound(S.phase === 'end' ? S.round + 1 : S.round);   // a round in progress is dropped: nothing of it was logged as missed
    renderAll(true);
  }
  function skillButton(text) {
    const b = H('button', `all:unset;box-sizing:border-box;cursor:pointer;pointer-events:auto;display:inline-flex;align-items:center;gap:6px;padding:2px 8px 2px 10px;border:2px solid #4A2E1E;border-radius:8px;background:#EBC27A;box-shadow:0 2px 0 #4A2E1E;font:600 15px ${FONT};white-space:nowrap`);
    b.type = 'button'; b.dataset.ui = '1'; b.title = 'Choose what to drill';
    b.append(text, svgHtml('<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#4A2E1E" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5L6 8l3.5-3.5"></path></svg>'));
    b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); S.menu = !S.menu; renderMenu(); });
    return b;
  }
  function closeMenu() { if (S) { S.menu = false; renderMenu(); } }
  /** Four small marks for a skill's levels: empty = not open yet, half = open (learning), full = timed. */
  function pips(skill) {
    const p = S.prog[skill], n = SKILLS[skill].levels.length, row = H('span', 'display:inline-flex;gap:3px');
    for (let i = 0; i < n; i++) {
      const L = p && i < p.open ? p.L[i] : null;
      row.append(H('span', `width:9px;height:9px;border-radius:3px;border:1.6px solid #4A2E1E;box-sizing:border-box;background:${!L ? 'transparent' : L.timed ? '#4A2E1E' : '#EBC27A'}`));
    }
    return row;
  }
  function renderMenu() {
    ui.menuLayer.replaceChildren();
    if (!S.menu) return;
    const veil = H('div', 'position:absolute;inset:-400px -800px;z-index:18'); veil.dataset.ui = '1';
    veil.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); closeMenu(); });
    const top = S.phase === 'end' ? 150 : CARD.y0 + 50;
    const panel = H('div', `position:absolute;left:170px;top:${top}px;z-index:19;width:940px;max-height:${790 - top}px;overflow:auto;box-sizing:border-box;padding:14px 16px 12px;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:18px;box-shadow:0 3px 0 #4A2E1E,0 24px 40px -18px rgba(74,46,30,.6),inset 0 2px 0 #fff`);
    panel.dataset.ui = '1'; panel.className = 'dr-in';
    const row = (label, sub, on, pick, extra) => {
      const b = H('button', `all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:10px;min-height:38px;padding:3px 10px;border-radius:10px;border:2px solid ${on ? '#4A2E1E' : 'transparent'};background:${on ? '#F6E6D0' : 'transparent'};font:600 17px ${FONT}`);
      b.type = 'button'; b.dataset.ui = '1';
      const name = H('span', 'flex:1;display:flex;flex-direction:column;line-height:1.15'); name.append(label);
      if (sub) { const t = H('span', `font:500 13px ${FONT};color:#8A6A52`); t.textContent = sub; name.append(t); }
      b.append(name); if (extra) b.append(extra);
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); pick(); });
      return b;
    };
    const head = H('div', `display:flex;align-items:center;gap:14px;margin-bottom:2px;font:600 20px ${FONT}`); head.append('What to drill');
    const mix = row('Mix', 'a different skill every round', !SKILL_NAMES.includes(S.chosen), () => pickSkill(null)); mix.style.flex = '0 0 260px';
    const hint = H('span', `flex:1;text-align:right;font:500 14px ${FONT};color:#8A6A52`); hint.textContent = 'squares = its 4 levels: yellow learning, dark timed';
    head.append(mix, hint);
    panel.append(head);
    for (const [g, names] of GROUPS) {
      const gt = H('div', `margin:8px 0 2px 10px;font:600 13px ${FONT};letter-spacing:.06em;text-transform:uppercase;color:#8A6A52`); gt.textContent = g;
      const grid = H('div', 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:2px 6px');
      for (const k of names.filter((n) => SKILLS[n])) {
        const p = progressOf(S.prog, k), lv = SKILLS[k].levels[p.open - 1];
        grid.append(row(k, 'level ' + p.open + ': ' + lv.name, S.chosen === k, () => pickSkill(k), pips(k)));
      }
      panel.append(gt, grid);
    }
    ui.menuLayer.append(veil, panel);
  }
  /* ---------- the tool strip, left of the writing: pen sizes, eraser, undo, redo, clear, the answering guide ---------- */
  const TOOL_ICONS = {
    erase: '<path d="M8 18l-4-4a2 2 0 0 1 0-3l8-8a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-7 7H8z"></path><path d="M9 9l6 6"></path><path d="M13 21h8"></path>',
    undo: '<path d="M9 14L4 9l5-5"></path><path d="M4 9h10a6 6 0 0 1 0 12h-3"></path>',
    redo: '<path d="M15 14l5-5-5-5"></path><path d="M20 9H10a6 6 0 0 0 0 12h3"></path>',
    clear: '<path d="M4 7h16"></path><path d="M9 7V4h6v3"></path><path d="M6 7l1 13h10l1-13"></path>',
    guide: '<circle cx="12" cy="12" r="9"></circle><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.5v.7"></path><path d="M12 17.5v.1"></path>',
  };
  function renderTools() {
    if (!ui) return;
    ui.tools.replaceChildren();
    const btn = (title, inner, on, fn) => {
      const b = H('button', `all:unset;box-sizing:border-box;cursor:pointer;width:44px;height:44px;display:flex;align-items:center;justify-content:center;border-radius:12px;border:2px solid ${on ? '#4A2E1E' : 'transparent'};background:${on ? '#EBC27A' : 'transparent'}`);
      b.type = 'button'; b.title = title; b.dataset.ui = '1'; b.setAttribute('aria-label', title); b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.append(inner);
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); fn(); });
      return b;
    };
    const icon = (d) => svgHtml(`<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#4A2E1E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`);
    PENS.forEach((w, i) => ui.tools.append(btn(['Thin pen', 'Pen', 'Thick pen'][i], svgHtml(`<span style="width:${[7, 11, 16][i]}px;height:${[7, 11, 16][i]}px;border-radius:50%;background:#3D6BE0"></span>`), !S.erase && S.pen === i, () => setPen(i))));
    const sep = () => H('span', 'width:26px;height:2px;border-radius:2px;background:#F1DFC8;margin:2px 0');
    ui.tools.append(sep(), btn('Eraser (E)', icon(TOOL_ICONS.erase), S.erase, () => setErase(!S.erase)),
      btn('Undo (Ctrl+Z)', icon(TOOL_ICONS.undo), false, () => undoInk(true)),
      btn('Redo (Ctrl+Y)', icon(TOOL_ICONS.redo), false, () => undoInk(false)),
      btn('Clear the board', icon(TOOL_ICONS.clear), false, clearInk),
      sep(), btn(S.guide ? 'Hide how to answer' : 'Show how to answer', icon(TOOL_ICONS.guide), S.guide, () => setGuide(!S.guide)));
  }
  function howChip() {
    const b = H('button', `all:unset;box-sizing:border-box;cursor:pointer;pointer-events:auto;height:34px;display:inline-flex;align-items:center;padding:0 14px;border:2px solid #4A2E1E;border-radius:10px;background:#F6E6D0;box-shadow:0 2px 0 #4A2E1E;font:600 17px ${FONT};white-space:nowrap;transform:rotate(-2deg)`);
    b.type = 'button'; b.textContent = 'how?'; b.dataset.ui = '1';
    b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); openHow(); });
    return b;
  }
  // the level's method and two fresh worked examples; opened from the "how" chip, closed by any tap
  function openHow() {
    if (!S || !ui || (S.phase === 'run' && S.mode === 'timed')) return;
    const lvl = S.cur ? S.cur.lvl : S.levels[S.levels.length - 1], L = SKILLS[S.skill].levels[lvl];
    const veil = H('div', 'position:absolute;inset:0;z-index:20;background:rgba(74,46,30,.18);display:flex;align-items:flex-start;justify-content:center;padding-top:90px;box-sizing:border-box');
    veil.dataset.ui = '1';
    const sheet = H('div', 'width:760px;max-height:640px;overflow:auto;box-sizing:border-box;padding:22px 26px;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:20px;box-shadow:0 3px 0 #4A2E1E,0 22px 40px -18px rgba(74,46,30,.6),inset 0 2px 0 #fff;transform:rotate(-.4deg)');
    sheet.className = 'dr-in';
    const how = H('div', `margin-top:14px;font:500 21px ${FONT};line-height:1.45`); how.append(rich(L.how));
    sheet.append(chip(levelName(lvl), 16), how);
    for (let k = 0; k < 2; k++) {
      const it = { ...L.make(), lvl };
      const q = H('div', `margin-top:18px;font:600 19px ${FONT};line-height:1.35`); q.append('Example ' + (k + 1) + ': ', rich(it.q));
      sheet.append(q, workLines(it, it.w.length, false));
    }
    const foot = H('div', `margin-top:16px;font:500 16px ${FONT};color:#8A6A52`); foot.textContent = 'Tap anywhere to close.';
    sheet.append(foot);
    veil.append(sheet);
    veil.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); closeHow(); });
    closeHow(); ui.how = veil; ui.outer.append(veil);
  }
  function closeHow() {
    if (ui && ui.how) { ui.how.remove(); ui.how = null; }
  }
  function showGhost(it, ok) {
    const g = H('div', cardCss + 'box-shadow:0 3px 0 #4A2E1E;pointer-events:none;z-index:3');
    g.className = ok ? 'dr-away' : 'dr-back';
    const q = H('div', `margin-top:14px;font:500 26px ${FONT};line-height:1.4`); q.append(rich(it.q));
    g.append(chip(levelName(it.lvl)), q);
    ui.ghost.replaceChildren(g);
  }
  function renderPile() {
    ui.pile.replaceChildren();
    if (!S.backs.length || S.phase !== 'run') { ui.pile.style.display = 'none'; return; }
    ui.pile.style.display = 'block';
    const lab = H('span', `position:absolute;left:0;top:-30px;padding:2px 10px;border:2px solid #4A2E1E;border-radius:9px;background:#EBC27A;font:600 15px ${FONT};white-space:nowrap;transform:rotate(-3deg)`);
    lab.textContent = 'comes back: ' + S.backs.length;
    ui.pile.append(lab);
    S.backs.forEach((b, k) => {
      const fq = flat(b.it.q), t = fq.length > 60 ? fq.slice(0, 58) + '…' : fq;
      const c = H('div', `position:absolute;left:${k * 14}px;top:${-k * 10}px;width:200px;box-sizing:border-box;padding:10px 12px;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:12px;box-shadow:0 3px 0 #4A2E1E;transform:rotate(${[-5, 3, -2, 4][k % 4]}deg);font:500 14px ${FONT};line-height:1.3`);
      c.className = 'dr-in'; c.textContent = t; ui.pile.append(c);
    });
  }
  function renderHint() {
    // how to answer: under the card until he hides it (the ? in the tool strip brings it back)
    const on = S.guide && S.phase !== 'end';
    ui.hint.style.display = on ? 'grid' : 'none';
    if (!on) return;
    ui.hint.style.top = (cardRect().y1 + 18) + 'px';
    if (!ui.hint.firstChild) {
      for (const [icon, text] of HINTS) { const s = H('span', 'display:flex;align-items:center;gap:8px'); s.append(svgHtml(icon)); const t = H('span', ''); t.innerHTML = text; s.append(t); ui.hint.append(s); }
    }
  }
  function renderInk() {
    ui.inkG.replaceChildren();
    for (const k of S.ink) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', pathD(k.p)); p.setAttribute('stroke', k.loop ? '#4A2E1E' : '#3D6BE0'); p.setAttribute('stroke-width', k.loop ? '2.6' : String(k.w || 3.4));
      ui.inkG.append(p);
    }
  }
  function renderTags() {
    ui.tags.replaceChildren();
    for (const t of S.tags) {
      const w = H('div', `position:absolute;left:${t.x}px;top:${t.y}px;display:flex;flex-direction:column;gap:6px;pointer-events:none`);
      w.className = 'dr-tag';
      const b = H('b', `font:600 24px ${FONT};color:${t.ok ? '#3E7B2C' : '#2A1D16'}`); b.textContent = t.txt;
      const pill = H('span', `align-self:flex-start;display:flex;align-items:center;gap:8px;padding:4px 12px;border:2px solid #4A2E1E;border-radius:12px;background:${t.ok ? '#E4F0D6' : '#FFF9F0'};box-shadow:0 2px 0 #4A2E1E;font:500 17px ${FONT};white-space:nowrap`);
      pill.append((t.ok ? 'right' : 'reads as') + ' ', b);
      w.append(pill);
      if (!t.ok && !t.note) { const n = H('span', `font:500 15px ${FONT};color:#6E5A4C;white-space:nowrap`); n.textContent = 'not what you wrote? scribble it out, write it again'; w.append(n); }
      if (t.note) { const n = H('span', `align-self:flex-start;padding:8px 12px 6px;background:#F3D38E;border:2px solid #4A2E1E;border-radius:6px 14px 14px 14px;box-shadow:0 3px 0 #4A2E1E;transform:rotate(3deg);font:700 28px Caveat, cursive;line-height:1;white-space:nowrap`); n.textContent = t.note; w.append(n); }
      ui.tags.append(w);
    }
  }
  const mmss = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  function renderTop() {
    const right = S.done.filter((d) => d.ok).length;
    ui.left.replaceChildren();
    const brand = H('button', `all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;height:42px;padding:0 10px 0 6px;font:600 17px ${FONT}`);
    brand.type = 'button'; brand.title = 'Menu';
    brand.append(svgHtml('<span style="width:30px;height:30px;border-radius:9px;border:2px solid #4A2E1E;box-sizing:border-box;overflow:hidden;display:flex;flex-direction:column;transform:rotate(-6deg);box-shadow:0 2px 0 #4A2E1E"><span style="height:8px;background:#7A4B32"></span><span style="height:9px;background:#FFF4E0;border-top:2px solid #4A2E1E;border-bottom:2px solid #4A2E1E"></span><span style="flex:1;background:#E9B977"></span></span>'), 'tiramisu');
    brand.addEventListener('click', () => { close(); if (deps.openMenu) deps.openMenu(); });
    const where = H('span', `position:relative;padding:0 8px;font:500 16px ${FONT};white-space:nowrap`);
    where.append('Drills · ' + S.skill, svgHtml('<svg aria-hidden="true" width="100%" height="8" viewBox="0 0 110 8" preserveAspectRatio="none" style="position:absolute;left:8px;bottom:-6px;width:calc(100% - 16px)" fill="none" stroke="#EBC27A" stroke-width="3" stroke-linecap="round"><path d="M2 5 Q30 1 58 4 T108 3"></path></svg>'));
    const slots = H('span', 'display:flex;align-items:center;gap:4px;margin-left:6px;max-width:420px;flex-wrap:wrap');
    const sq = (bg, dashed) => { const s = H('span', `width:16px;height:16px;border:2px ${dashed ? 'dashed' : 'solid'} #4A2E1E;border-radius:5px;box-sizing:border-box;background:${bg}`); s.className = 'dr-slot'; return s; };
    S.done.forEach((d) => slots.append(sq(d.ok ? '#A8C98E' : '#FBE3DC', false)));
    if (S.phase === 'run') slots.append(sq('#FFF9F0', true));
    const out = H('button', `all:unset;box-sizing:border-box;cursor:pointer;height:40px;display:flex;align-items:center;gap:6px;padding:0 10px;border-radius:12px;font:600 15px ${FONT};color:#4A3426;white-space:nowrap`);
    out.type = 'button'; out.title = 'Back to the board (Esc)'; out.append(svgHtml('<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4A2E1E" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"></path></svg>'), 'board');
    out.addEventListener('click', () => close());
    ui.left.append(brand, out, H('span', 'width:2px;height:26px;background:#F1DFC8;border-radius:2px'), where, slots);

    ui.right.replaceChildren();
    const wrap = H('span', `height:40px;display:flex;align-items:center;gap:7px;padding:0 12px;border-radius:13px;font:600 18px ${FONT};font-variant-numeric:tabular-nums;white-space:nowrap`);
    wrap.append(svgHtml('<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M20 13a8 8 0 1 1-16 0a8 8 0 1 1 16 0M12 9v4l2 2M10 2h4"></path></svg>'));
    const clock = document.createElement('span'); wrap.append(clock);
    const txt = H('span', `padding:0 4px;font:500 16px ${FONT};color:#4A3426;white-space:nowrap`);
    txt.textContent = (S.phase === 'end' ? '' : right + ' right · ') + (S.mode === 'learn' ? 'learning · ' : '') + roundLabel(S.round);
    ui.right.append(wrap, txt);
    ui.clock = clock; ui.clockWrap = wrap;
    tickView();
  }
  // the parts that move every tenth of a second: the clock and the pace bar
  function tickView() {
    if (!S || !ui || !ui.clock) return;
    const run = S.phase === 'run';
    const left = S.phase === 'ready' ? ROUND_SECS : Math.max(0, ROUND_SECS - (S.now - S.t0) / 1000);
    ui.clock.textContent = S.phase === 'end' ? 'done' : S.mode === 'learn' ? 'no clock' : mmss(Math.ceil(left));
    ui.clockWrap.style.background = left < 10 && run && S.mode === 'timed' ? '#FBE3DC' : '#F6E6D0';
    if (ui.pace && S.cur) {
      const el = run ? (S.now - S.itemT0) / 1000 : 0, target = SKILLS[S.skill].target;
      ui.pace.style.width = Math.min(100, el / target * 100) + '%';
      ui.pace.style.background = el > target ? '#D9A45A' : '#EBC27A';
    }
  }
  function renderEnd() {
    ui.end.replaceChildren();
    if (S.phase !== 'end') return;
    const okD = S.done.filter((d) => d.ok), missed = S.done.filter((d) => !d.ok);
    const played = S.done.length > 0;
    const med = okD.length ? okD.map((d) => d.ms).sort((a, b) => a - b)[Math.floor(okD.length / 2)] / 1000 : 0;
    const src = [];
    missed.forEach((d) => { if (src.length < 2 && !src.some((x) => x.d.q === d.q)) src.push({ d, tag: 'skipped', bg: '#FBE3DC' }); });
    [...okD].sort((a, b) => b.ms - a.ms).forEach((d) => { if (src.length < 3 && !src.some((x) => x.d.q === d.q)) src.push({ d, tag: 'slowest · ' + (d.ms / 1000).toFixed(1) + ' s', bg: '#F7DFAE' }); });
    const top = H('div', 'position:absolute;left:0;right:0;top:96px;display:flex;flex-direction:column;align-items:center;gap:12px;pointer-events:none');
    const title = H('div', `font:600 48px ${FONT};letter-spacing:-0.01em`); title.className = 'dr-in';
    const learn = S.mode === 'learn', lvl0 = S.levels ? S.levels[S.levels.length - 1] : 0;
    title.textContent = learn ? okD.length + ' of ' + S.done.length + ' right.' : okD.length + ' right in ' + ROUND_SECS + ' s.';
    const pill = H('div', `padding:5px 16px;border:2px solid #4A2E1E;border-radius:12px;background:#FFF9F0;box-shadow:0 2px 0 #4A2E1E;font:500 17px ${FONT};color:#4A3426`); pill.className = 'dr-in';
    pill.textContent = learn ? levelName(lvl0) + ' \u00b7 learning, no clock \u00b7 ' + missed.length + ' skipped' : S.skill + ' · ' + (played ? med.toFixed(1) : '0') + ' s a card (target ' + SKILLS[S.skill].target + ' s) · ' + missed.length + ' skipped';
    const evs = S.events.map((e) => e.ev === 'timed' ? levelName(e.lvl) + ': five right without help. From its next round, it has a clock.' : levelName(e.lvl) + ' is open. It starts with a learning round.');
    if (learn && !S.events.length) { const p = progressOf(S.prog, S.skill).L[lvl0]; evs.push(p.streak + ' of 5 bare cards right in a row. Five, and the clock starts.'); }
    evs.forEach((t) => { const e = H('div', `font:500 18px ${FONT};color:#4A3426`); e.className = 'dr-in'; e.textContent = t; top.append(e); });
    top.prepend(title, pill);
    const nextSkill = H('div', `margin-top:4px;display:flex;align-items:center;gap:10px;font:500 17px ${FONT};color:#4A3426`);
    nextSkill.append('Next round:', skillButton(SKILL_NAMES.includes(S.chosen) ? S.chosen : 'Mix'), H('span', 'width:8px'), howChip());
    top.append(nextSkill);
    const row = H('div', 'position:absolute;left:0;right:0;top:' + (300 + (S.events.length || learn ? 34 : 0)) + 'px;display:flex;justify-content:center;gap:26px;pointer-events:none');
    src.forEach((c, k) => {
      const w = H('div', `position:relative;width:320px;margin-top:${[14, 0, 14][k]}px;transform:rotate(${[-3, 0, 3][k]}deg);animation-delay:${k * .06}s`); w.className = 'dr-in';
      const tag = H('span', `position:absolute;left:50%;top:-17px;transform:translateX(-50%) rotate(${[-3, 2, -2][k]}deg);z-index:2;padding:3px 12px;border:2px solid #4A2E1E;border-radius:10px;background:${c.bg};box-shadow:0 2px 0 #4A2E1E;font:600 15px ${FONT};white-space:nowrap`); tag.textContent = c.tag;
      const q = H('div', `font:500 17px ${FONT};line-height:1.35`); q.append(rich(c.d.q));
      const a = H('span', `padding:2px 10px;border:2px solid #4A2E1E;border-radius:9px;background:#E4F0D6;font:600 20px ${FONT}`); a.textContent = c.d.a;
      const you = H('span', `font:500 15px ${FONT};color:#6E5A4C`); you.textContent = c.d.ok ? '' : c.d.w ? flat(c.d.w.join('  →  ')) : 'skipped';
      w.append(tag, H('div', 'box-sizing:border-box;padding:22px 16px 14px;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:16px;box-shadow:0 3px 0 #4A2E1E,0 18px 26px -18px rgba(74,46,30,.55)', q, H('div', 'margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap', a, you)));
      row.append(w);
    });
    const next = H('div', `position:absolute;left:0;right:0;top:570px;text-align:center;font:500 22px ${FONT};pointer-events:none`); next.className = 'dr-in';
    next.textContent = S.round < ROUNDS_PER_DAY ? 'Draw anything on the board to start round ' + (S.round + 1) + ' of ' + ROUNDS_PER_DAY + '.' : (S.round === ROUNDS_PER_DAY ? 'That was round ' + ROUNDS_PER_DAY + ' of ' + ROUNDS_PER_DAY + '. ' : '') + 'Draw anything to do another round.';
    ui.end.append(top, row, next);
  }

  /* ---------- open / close ---------- */
  async function open() {
    if (S) return;
    S = newState();                              // claim the screen first: a second click while the reader loads does nothing
    if (!readerReady) { await initReader(storage); readerReady = true; }
    if (!S) return;                              // closed while the reader loaded
    build(); fit();
    (deps.mount || document.body).append(ui.root);
    setupRound(S.doneToday + 1);         // 3 a day is the plan, not a lock: past it, rounds go on as extras
    S.iv = setInterval(() => {
      if (S.phase !== 'run' || S.pending || S.mode !== 'timed') return;   // a card on its way out finishes first; learning rounds have no clock
      S.now = Date.now();
      if (S.now - S.t0 >= ROUND_SECS * 1000) { endRound(); renderAll(true); } else tickView();
    }, 100);
    renderAll(true);
    ui.root.focus({ preventScroll: true });
  }
  function close() {
    if (!S) return;
    clearInterval(S.iv); S.timers.forEach(clearTimeout);
    window.removeEventListener('resize', fit);
    window.removeEventListener('keydown', onKey, true);
    if (ui) ui.root.remove();
    S = null; ui = null;
  }
  return { open, close, isOpen: () => !!S };
}
