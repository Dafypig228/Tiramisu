/**
 * features/drills/drills.js — the pen theme drills. Accepted design: drills-ref/Drill-Pen.
 *
 * One card on a plain board with the board's own bars around it (topic, clock, Menu, Pen/Eraser,
 * ink, undo, Keys & gestures). No answer box, no keyboard. He writes the answer anywhere with the pen and submits it with a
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
 * in a row and the level's clock starts. A skip turns the card into its steps (the method, every
 * line, the answer) until he presses Next; the card comes back later and the pile can be tapped.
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
const DAY_KEY = 'tira.drillDay', STATS_KEY = 'tira.drillStats', ANSWERS_KEY = 'tira.drillAnswers', LEVELS_KEY = 'tira.drillLevels', SKILL_KEY = 'tira.drillSkill', PEN_KEY = 'tira.drillPen';
/** The skill menu's sections (NUET spec order: number, algebra, geometry, data). */
const GROUPS = [
  ['Number', ['Arithmetic', 'Fractions', 'Percent', 'Ratio', 'Units', 'Standard form', 'Surds', 'Powers']],
  ['Algebra', ['Equations', 'Expanding', 'Factoring', 'Simultaneous', 'Sequences']],
  ['Geometry and trig', ['Angles', 'Pythagoras', 'Area and volume', 'Trig']],
  ['Data', ['Probability']],
];
/** Pen widths, the board's own three (thin, medium, bold). */
const PENS = [2, 3.4, 6];
/** One worked example per skill, shown in the skill picker. Typed by hand, each one checked. */
const EXAMPLES = {
  Arithmetic: '48 × 25 = 1200', Fractions: '[[3/4]] + [[1/6]] = [[11/12]]', Percent: '15% of 240 = 36', Ratio: '120 in 3 : 5 → 45 and 75',
  Units: '3.5 km = 3500 m', 'Standard form': '0.00042 = 4.2 × 10^{-4}', Surds: '√72 = 6√2', Powers: '2^{10} = 1024',
  Equations: '3x + 7 = 22 → x = 5', Expanding: '(x + 3)(x − 2) = x^{2} + x − 6', Factoring: 'x^{2} + 5x + 6 = (x + 2)(x + 3)',
  Simultaneous: 'x + y = 10, x − y = 4 → x = 7', Sequences: '5, 8, 11, … → 3n + 2', Angles: 'hexagon: each angle 120°',
  Pythagoras: '6 and 8 → hypotenuse 10', 'Area and volume': 'circle, r = 6 → area 36π', Trig: 'sin 30° = [[1/2]]', Probability: 'two dice, sum 7 → [[6/36]] = [[1/6]]',
};
/** A learning round (a new level, no clock) is this many cards, or ends early when the level's clock starts. */
export const LEARN_CARDS = 8;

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
  const f = document.createDocumentFragment(), parts = String(text).split(/(\^\{[^}]*\}|\[\[[^\]]*\]\])/);
  for (const p of parts) {
    if (!p) continue;
    if (p.startsWith('^{')) { const u = document.createElement('sup'); u.textContent = p.slice(2, -1); u.style.cssText = 'font-size:.66em;line-height:0'; f.append(u); }
    else if (p.startsWith('[[')) {
      const [a, b] = p.slice(2, -2).split('/'), w = document.createElement('span');
      w.style.cssText = 'display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;font-size:.78em;line-height:1.05;margin:0 2px';
      const t = document.createElement('span'), d = document.createElement('span'); t.textContent = a; d.textContent = b;
      t.style.cssText = 'padding:0 2px;border-bottom:1.6px solid currentColor'; d.style.cssText = 'padding:0 2px';
      w.append(t, d); f.append(w);
    } else f.append(p);
  }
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

// the board's own icons (index.html), so the drills' bars are the board's bars
const SVG20 = (d) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  pen: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/><path d="M14 7l3.5 3.5"/>',
  eraser: '<path d="M4.5 15.5l9-9 6 6-6.5 6.5H8.5z"/><path d="M10 9.5l6 6M13 19h7"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>',
  clear: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  clock: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.5M9.5 3h5"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  board: '<path d="M15 6l-6 6 6 6"/>',
  modes: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  next: '<path d="M5 12h13M13 6l6 6-6 6"/>',
};

/**
 * @param {Object} deps
 * @param {Storage} deps.storage          localStorage
 * @param {Element} [deps.mount]          where the screen goes (document.body)
 * @param {()=>void} [deps.openMenu]      the logo and Menu → All modes: close the drills, open the Pause menu
 * @param {()=>void} [deps.openSettings]  Menu → Settings: the board's settings, over the drills
 * @param {()=>string[]} [deps.inkColors] the board's ink colours (his own first)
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
      prog: readJson(storage, LEVELS_KEY, {}), chosen: readJson(storage, SKILL_KEY, null), pen: Math.min(2, Math.max(0, readJson(storage, PEN_KEY, 1) | 0)), color: null, erase: false, picker: false, menuOpen: false, keys: false, shownAt: 0, goOn: null, mode: 'timed', levels: null, events: [], shown: 0, how: false, undo: [], redo: [],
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
    appendLog(storage, 'drill.answer', it.key, { set: `drill-${dayKey()}-r${S.round}`, result, data: { skill, q: it.q, ms: Math.round(ms), read, lvl: it.lvl, mode: S.mode, help: S.shown } });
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
      // a skip: the card turns into its steps (method, every line, the answer) and stays until he
      // presses Next; the clock waits. His ink stays, so he can copy the steps.
      S.pending = false; S.phase = 'shown'; S.shownAt = Date.now(); S.tags = [];
      S.goOn = () => {
        if (!S || S.phase !== 'shown') return;
        if (S.mode === 'timed') S.t0 += Date.now() - S.shownAt;
        S.phase = 'run'; S.goOn = null; S.pending = true;
        showGhost(it, false); ui.cardBox.replaceChildren(); ui.card = null; ui.inkG.style.opacity = '0'; later(next, 380);
      };
      renderAll(true);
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
    const shown = S.phase === 'shown';                 // the steps of a skipped card are up: ink to copy them, no submit, no skip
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
    if (!shown && isSkip(st, cardRect())) { finish('skipped', ''); return; }
    const id = Math.random().toString(36).slice(2);
    const dbl = shown ? null : findDouble(S.ink, st);
    if (dbl) {
      const ink = S.ink.map((k) => (k === dbl.twin ? { ...k, loop: true } : k));
      answerFrom(dbl.ans, { id, p: st, loop: true }, ink, box(dbl.ans.map((k) => k.p)));
      return;
    }
    const inside = shown ? [] : findInLoop(S.ink, st);
    if (inside.length) { answerFrom(inside, { id, p: st, loop: true }, S.ink, sbox(st)); return; }
    snap();
    S.ink = [...S.ink, { id, p: st, w: PENS[S.pen], c: S.color }];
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
  const inkColor = () => S.color || '#3D6BE0';
  function paintLive() { ui.live.setAttribute('stroke', S.erase ? 'rgba(74,46,30,.35)' : inkColor()); ui.live.setAttribute('stroke-width', S.erase ? '18' : String(PENS[S.pen])); }
  function setPen(i) { S.pen = i; S.erase = false; writeJson(storage, PEN_KEY, i); paintLive(); renderTools(); }
  function setColor(c) { S.color = c; S.erase = false; paintLive(); renderTools(); }
  function setErase(on) { S.erase = on; paintLive(); renderTools(); }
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
    renderInk(); renderTags();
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
    const pile = H('div', 'position:absolute;left:1010px;top:520px;width:230px;height:160px;pointer-events:none');
    const cardBox = H('div', '');
    const ghost = H('div', '');
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('width', '1280'); svg.setAttribute('height', '800'); svg.setAttribute('viewBox', '0 0 1280 800'); svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    svg.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;overflow:visible';
    const inkG = document.createElementNS(SVGNS, 'g'); inkG.style.transition = 'opacity .22s';
    const live = document.createElementNS(SVGNS, 'path'); live.setAttribute('stroke', '#3D6BE0'); live.setAttribute('stroke-width', String(PENS[S.pen]));
    svg.append(inkG, live);
    const tags = H('div', '');
    const end = H('div', '');
    // the board's bars (index.html classes .bar, .tbtn): same places, same look, same keys
    const bar = (cls, id) => { const b = H('div', ''); b.className = 'bar ' + cls; b.dataset.ui = '1'; b.style.zIndex = '2'; if (id) b.id = id; return b; };
    const tl = bar('bar-tl'), tr = bar('bar-tr'), bl = bar('bar-bl'), br = bar('bar-br'), bc = bar('bar-bc toolbar-top'), tray = bar('bar-tray show');
    const layer = H('div', 'position:absolute;inset:0;pointer-events:none;z-index:3');   // the picker, the menu, the keys sheet
    stage.append(pile, cardBox, ghost, svg, tags, end);
    outer.append(stage);
    root.append(outer, tl, tr, bl, br, tray, bc, layer);
    ui = { root, outer, stage, pile, cardBox, ghost, inkG, live, tags, end, tl, tr, bl, br, bc, tray, layer, card: null, pace: null, clock: null, clockWrap: null };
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
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (ui && ui.how) closeHow(); else if (S && (S.picker || S.menuOpen || S.keys)) closeLayer(); else close(); return; }
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    if (plain && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); e.stopPropagation(); setErase(true); return; }
    if (plain && (e.key === 'p' || e.key === 'P')) { e.preventDefault(); e.stopPropagation(); setErase(false); return; }
    if (plain && e.key === '?') { e.preventDefault(); e.stopPropagation(); S.keys = !S.keys; S.picker = S.menuOpen = false; renderLayer(); return; }
    if (plain && (e.key === 'Enter' || e.key === ' ') && S && S.goOn) { e.preventDefault(); e.stopPropagation(); S.goOn(); return; }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) { e.preventDefault(); e.stopPropagation(); undoInk(k === 'z' && !e.shiftKey); return; }
    e.stopPropagation();                         // the hidden board gets no shortcuts while the drills are open
  }

  function renderAll(card) {
    if (!S || !ui) return;
    if (card) renderCard();
    renderTop(); renderPile(); renderTools(); renderInk(); renderTags(); renderEnd(); renderLayer();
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
    if (S.phase === 'shown') { showSolution(S.cur); return; }
    const it = S.cur;
    const card = H('div', cardCss + 'box-shadow:0 3px 0 #4A2E1E,0 14px 26px -16px rgba(74,46,30,.5),inset 0 2px 0 #fff;transform:rotate(-.8deg)');
    card.className = 'dr-card'; card.dataset.role = 'card';
    const note = H('span', `font:500 15px ${FONT};color:#8A6A52`); note.textContent = S.done.some((d) => d.q === it.q && !d.ok) ? 'back again' : '';
    const q = H('div', `margin-top:14px;font:500 26px ${FONT};line-height:1.4`); q.append(rich(it.q));
    const head = H('div', 'display:flex;align-items:center;gap:10px', chip(levelName(it.lvl) + ' \u00b7 ' + (S.done.length + 1)), note, H('span', 'flex:1'));
    if (S.mode === 'learn') head.append(howChip());
    head.append(skipChip());
    card.append(head, q);
    if (S.mode === 'learn') {
      S.shown = shownLines(S.prog, S.skill, it);
      if (S.shown > 0) card.append(workLines(it, S.shown, S.shown < it.w.length));
      // what to do with this card, in words: a learning card shows part of the answer
      card.append(todoLine(S.shown >= it.w.length ? 'Copy the answer below the card' : S.shown > 0 ? 'Finish it below the card' : 'Write the answer below the card'));
      ui.pace = null;
    } else {
      const pace = H('div', 'height:100%;width:0;border-radius:4px;background:#EBC27A');
      card.append(H('div', 'margin-top:16px;height:6px;border-radius:4px;background:#F1DFC8;overflow:hidden', pace));
      if (S.answers < 20) card.append(todoLine('Write the answer below the card'));
      ui.pace = pace;
    }
    ui.cardBox.append(card); ui.card = card;
    tickView();
  }
  // a skipped card, answered: the question, every worked line and the answer
  function showSolution(it) {
    const L = SKILLS[S.skill].levels[it.lvl];
    const c = H('div', cardCss + 'box-shadow:0 3px 0 #4A2E1E,0 14px 26px -16px rgba(74,46,30,.5),inset 0 2px 0 #fff;transform:rotate(-.8deg);z-index:3');
    c.className = 'dr-in dr-card';
    const q = H('div', `margin-top:12px;font:500 24px ${FONT};line-height:1.4`); q.append(rich(it.q));
    const how = H('div', `margin-top:12px;font:500 18px ${FONT};line-height:1.45;color:#4A3426`); how.append(H('b', 'font-weight:600', 'How: '), rich(L.how));
    const a = H('span', `padding:2px 12px;border:2px solid #4A2E1E;border-radius:9px;background:#E4F0D6;font:600 24px ${FONT}`); a.textContent = it.a;
    const lab = H('span', `font:500 16px ${FONT};color:#6E5A4C`); lab.textContent = 'skipped: here is how it goes';
    const back = H('span', `flex:1;font:500 15px ${FONT};color:#6E5A4C`); back.textContent = 'This card comes back in a few cards.';
    const next = H('button', `all:unset;box-sizing:border-box;cursor:pointer;pointer-events:auto;height:44px;display:inline-flex;align-items:center;gap:8px;padding:0 18px;border:2px solid #4A2E1E;border-radius:14px;background:#EBC27A;box-shadow:0 3px 0 #4A2E1E;font:600 18px ${FONT}`);
    next.type = 'button'; next.dataset.ui = '1'; next.append('Next', svgHtml(SVG20(IC.next)));
    next.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); if (S.goOn) S.goOn(); });
    c.append(H('div', 'display:flex;align-items:center;gap:10px', chip(levelName(it.lvl)), lab), q, how, workLines(it, it.w.length, false),
      H('div', 'margin-top:14px;display:flex;align-items:center;gap:12px', H('span', `font:500 17px ${FONT}`, 'Answer'), a, back, next));
    ui.cardBox.replaceChildren(c); ui.card = c; ui.pace = null;
  }
  // the "how?" chip sits where the pen already is (on the card, or under the end screen's title), never
  // in a far corner: with a pen, the trip to the screen's edge is the slow part
  /** The one sentence on the card, the same words as in Keys & gestures. */
  function todoLine(first) {
    const t = H('div', `margin-top:12px;font:500 16px ${FONT};color:#6E5A4C`);
    t.textContent = first + ', then underline it twice or circle it.';
    return t;
  }
  /** "Skip · see how": the same as a line across the card, for when he doesn't know it or the gesture. */
  function skipChip() {
    const b = H('button', `all:unset;box-sizing:border-box;cursor:pointer;pointer-events:auto;height:34px;display:inline-flex;align-items:center;padding:0 12px;border:2px solid #4A2E1E;border-radius:10px;background:#FFF9F0;box-shadow:0 2px 0 #4A2E1E;font:600 15px ${FONT};white-space:nowrap`);
    b.type = 'button'; b.textContent = 'Skip · see how'; b.dataset.ui = '1'; b.title = 'Shows how it goes; the card comes back later. Same as a line across the card.';
    b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); if (S.phase === 'ready') start(); if (S.phase === 'run' && !S.pending && S.cur) finish('skipped', ''); });
    return b;
  }
  /* ---------- picking the skill: the topic button in the top-left bar, as on the board ---------- */
  function pickSkill(k) {
    if (!S) return;
    S.chosen = k; writeJson(storage, SKILL_KEY, k); S.picker = false;
    setupRound(S.phase === 'end' ? S.round + 1 : S.round);   // a round in progress is dropped: nothing of it was logged as missed
    renderAll(true);
  }
  function closeLayer() { if (S) { S.picker = S.menuOpen = S.keys = false; renderLayer(); renderTop(); } }
  /** Four small squares for a skill's levels: empty = not open yet, yellow = learning, dark = timed. */
  function pips(skill) {
    const p = S.prog[skill], n = SKILLS[skill].levels.length, row = H('span', 'display:inline-flex;gap:3px');
    for (let i = 0; i < n; i++) {
      const L = p && i < p.open ? p.L[i] : null;
      row.append(H('span', `width:10px;height:10px;border-radius:3px;border:1.6px solid #4A2E1E;box-sizing:border-box;background:${!L ? 'transparent' : L.timed ? '#4A2E1E' : '#EBC27A'}`));
    }
    return row;
  }
  const PANEL = 'position:absolute;pointer-events:auto;box-sizing:border-box;background:#FFF9F0;border:2px solid #4A2E1E;border-radius:22px;box-shadow:0 3px 0 #4A2E1E,0 24px 40px -18px rgba(74,46,30,.6)';
  function veil(dim) {
    const v = H('div', `position:absolute;inset:0;pointer-events:auto;background:${dim ? 'rgba(74,46,30,.18)' : 'transparent'}`); v.dataset.ui = '1';
    v.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); closeLayer(); });
    return v;
  }
  function renderLayer() {
    if (!ui) return;
    ui.layer.replaceChildren();
    if (S.picker) renderPicker();
    else if (S.menuOpen) renderMenuList();
    else if (S.keys) renderKeys();
  }
  // the skill picker: docked under the top-left bar like the board's question picker; every skill with
  // a worked example, the level it is on and its level squares
  function renderPicker() {
    const panel = H('div', PANEL + ';left:14px;top:74px;width:min(900px, calc(100vw - 28px));max-height:calc(100vh - 160px);overflow:auto;padding:16px 18px 14px');
    panel.dataset.ui = '1'; panel.className = 'dr-in';
    const tile = (k, on) => {
      const b = H('button', `all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:2px solid #4A2E1E;border-radius:14px;background:${on ? '#F6E6D0' : '#FFF9F0'};box-shadow:${on ? 'inset 0 0 0 2px #4A2E1E' : '0 2px 0 #4A2E1E'};text-align:left`);
      b.type = 'button'; b.dataset.ui = '1';
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); pickSkill(k === 'Mix' ? null : k); });
      const top = H('span', `display:flex;align-items:center;gap:8px;font:600 17px ${FONT}`); top.append(k);
      if (k !== 'Mix') { top.append(H('span', 'flex:1'), pips(k)); }
      const ex = H('span', `font:500 19px ${FONT};color:#2A1D16;line-height:1.35;min-height:26px`);
      const sub = H('span', `font:500 13px ${FONT};color:#8A6A52`);
      if (k === 'Mix') { ex.textContent = 'a different skill every round'; sub.textContent = 'all 18, in turn'; }
      else { ex.append(rich(EXAMPLES[k] || '')); const pr = progressOf(S.prog, k); sub.textContent = 'level ' + pr.open + ' of 4 · ' + SKILLS[k].levels[pr.open - 1].name; }
      b.append(top, ex, sub);
      return b;
    };
    const head = H('div', `display:flex;align-items:center;gap:12px;margin-bottom:10px;font:600 20px ${FONT}`);
    const x = H('button', `all:unset;cursor:pointer;width:40px;height:40px;display:flex;align-items:center;justify-content:center;border-radius:12px`);
    x.type = 'button'; x.dataset.ui = '1'; x.setAttribute('aria-label', 'Close'); x.append(svgHtml(SVG20(IC.x)));
    x.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); closeLayer(); });
    const leg = H('span', `flex:1;text-align:right;font:500 13px ${FONT};color:#8A6A52`); leg.textContent = 'squares = its 4 levels · yellow learning · dark has a clock';
    head.append('What to drill', leg, x);
    const grid = (names) => { const g = H('div', 'display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px'); names.forEach((k) => g.append(tile(k, k === 'Mix' ? !SKILL_NAMES.includes(S.chosen) : S.chosen === k))); return g; };
    panel.append(head, grid(['Mix']));
    for (const [g, names] of GROUPS) {
      const gt = H('div', `margin:14px 0 8px 2px;font:600 15px ${FONT}`); gt.textContent = g;
      panel.append(gt, grid(names.filter((n) => SKILLS[n])));
    }
    ui.layer.append(veil(false), panel);
  }
  // Menu (top right): the board's settings, back to the board, all modes
  function renderMenuList() {
    const m = H('div', PANEL + ';right:14px;top:74px;width:250px;padding:8px;border-radius:18px;display:flex;flex-direction:column;gap:2px');
    m.dataset.ui = '1'; m.className = 'dr-in';
    const item = (icon, text, fn) => {
      const b = H('button', `all:unset;box-sizing:border-box;cursor:pointer;height:42px;display:flex;align-items:center;gap:10px;padding:0 12px;border-radius:12px;font:500 16px ${FONT}`);
      b.type = 'button'; b.dataset.ui = '1'; b.append(svgHtml(SVG20(icon)), text);
      b.addEventListener('mouseenter', () => { b.style.background = '#F6E6D0'; }); b.addEventListener('mouseleave', () => { b.style.background = ''; });
      b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); closeLayer(); fn(); });
      return b;
    };
    if (deps.openSettings) m.append(item(IC.settings, 'Settings', () => deps.openSettings()));
    m.append(item(IC.board, 'Back to the board', () => close()));
    if (deps.openMenu) m.append(item(IC.modes, 'All modes', () => { close(); deps.openMenu(); }));
    ui.layer.append(veil(false), m);
  }
  // Keys & gestures (bottom right, or ?): every way to do each thing, pen first
  function renderKeys() {
    const card = H('div', PANEL + ';position:relative;width:min(760px, calc(100vw - 40px));padding:20px 24px');
    card.dataset.ui = '1'; card.className = 'dr-in';
    const head = H('div', `display:flex;align-items:center;margin-bottom:10px;font:600 20px ${FONT}`); head.append('Keys & gestures', H('span', 'flex:1'));
    const x = H('button', `all:unset;cursor:pointer;height:36px;display:flex;align-items:center;gap:6px;padding:0 10px;border-radius:12px;font:500 15px ${FONT}`);
    x.type = 'button'; x.dataset.ui = '1'; x.append('Close ', H('span', 'padding:0 6px;border:2px solid #4A2E1E;border-radius:7px;font:600 12px ' + FONT, 'Esc'));
    x.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); closeLayer(); });
    head.append(x);
    const rows = [
      ['Answer', 'Write it anywhere below the card, then underline it twice or circle it.', ''],
      ['Rub out', 'Scribble over it, or strike through it there and back. Or the Eraser.', 'E'],
      ['Back to the pen', '', 'P'],
      ['Don\u2019t know it', 'A long line across the card, or Skip \u00b7 see how. The steps stay until Next; the card comes back later.', 'Enter = Next'],
      ['Method', 'how? on a learning card: the method and two worked examples.', ''],
      ['Undo / redo', '', 'Ctrl+Z / Ctrl+Y'],
      ['What to drill', 'The topic button in the top-left bar.', ''],
      ['Close', 'Back to the board.', 'Esc'],
    ];
    const t = H('div', 'display:grid;grid-template-columns:170px 1fr auto;gap:10px 16px;align-items:baseline');
    for (const [a, b, k] of rows) {
      t.append(H('b', `font:600 16px ${FONT}`, a), H('span', `font:500 16px ${FONT};color:#4A3426;line-height:1.35`, b),
        k ? H('span', `justify-self:end;padding:1px 8px;border:2px solid #4A2E1E;border-radius:8px;background:#FFF9F0;font:600 13px ${FONT};white-space:nowrap`, k) : H('span', ''));
    }
    card.append(head, t);
    ui.layer.append(veil(true), H('div', 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none', card));
  }
  /* ---------- the board's bars: top left (logo, where, topic), top right (clock, menu), bottom (tools, ink, undo, keys) ---------- */
  const tb = (cls, title, inner, fn) => {
    const b = H('button', ''); b.className = 'tbtn ' + cls; b.type = 'button'; b.title = title; b.dataset.ui = '1';
    if (typeof inner === 'string') b.innerHTML = inner; else b.append(...inner);
    b.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); fn(e); });
    return b;
  };
  const sepEl = () => { const x = H('span', ''); x.className = 'sep'; return x; };
  function renderTools() {
    if (!ui) return;
    // bottom centre: Pen and Eraser, the board's tool buttons
    ui.bc.replaceChildren(
      tb('tool' + (!S.erase ? ' active' : ''), 'Pen (P)', `<span class="kc">P</span>${SVG20(IC.pen)}<span class="tl">Pen</span>`, () => setErase(false)),
      tb('tool' + (S.erase ? ' active' : ''), 'Eraser: rub out what it touches (E)', `<span class="kc">E</span>${SVG20(IC.eraser)}<span class="tl">Eraser</span>`, () => setErase(true)),
      sepEl(),
      tb('tool', 'Clear all my writing on this card', `${SVG20(IC.clear)}<span class="tl">Clear</span>`, clearInk));
    // the ink tray: his colours and the three widths
    const cols = (deps.inkColors && deps.inkColors()) || ['#3D6BE0'];
    const lab = H('span', 'padding:0 2px 0 8px'); lab.className = 'mut lbl'; lab.textContent = 'Your ink';
    const pal = H('div', ''); pal.className = 'palette';
    for (const c of cols) {
      const d = H('span', `background:${c}`); d.className = 'cdot' + (inkColor().toLowerCase() === c.toLowerCase() ? ' active' : ''); d.dataset.ui = '1';
      d.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); setColor(c); });
      pal.append(d);
    }
    const widths = PENS.map((w, i) => {
      const b = tb('ib' + (S.pen === i ? ' active' : ''), ['Thin', 'Medium', 'Bold'][i], `<span class="wbar" style="height:${[2, 4, 8][i]}px;background:${inkColor()}"></span>`, () => setPen(i));
      if (S.pen === i) b.style.background = 'var(--crm)';
      return b;
    });
    ui.tray.replaceChildren(lab, pal, sepEl(), ...widths);
    // bottom left: undo, redo; bottom right: keys & gestures
    ui.bl.replaceChildren(tb('ib', 'Undo (Ctrl+Z)', SVG20(IC.undo), () => undoInk(true)), tb('ib', 'Redo (Ctrl+Y)', SVG20(IC.redo), () => undoInk(false)));
    const q = H('span', 'width:24px;height:24px;border-radius:8px;background:#EBC27A;border:2px solid #4A2E1E;display:flex;align-items:center;justify-content:center;font:600 14px/1 Fredoka, sans-serif;box-sizing:border-box', '?');
    const kl = H('span', ''); kl.className = 'lbl'; kl.textContent = 'Keys & gestures';
    ui.br.replaceChildren(tb('tb', 'Every gesture and key on one sheet (?)', [q, kl], () => { S.keys = !S.keys; S.picker = S.menuOpen = false; renderLayer(); }));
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
  // a card from the pile, now: the open card takes its place in the pile
  function takeBack(k) {
    if (!S || S.phase !== 'run' || S.pending) return;
    const b = S.backs[k]; if (!b) return;
    S.backs = S.backs.filter((x) => x !== b);
    if (S.cur) S.backs.push({ it: S.cur, n: 3 });
    S.cur = b.it; S.ink = []; S.tags = []; S.undo = []; S.redo = []; S.itemT0 = Date.now(); S.ck++;
    renderAll(true);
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
      c.className = 'dr-in'; c.textContent = t; c.dataset.ui = '1'; c.style.cursor = 'pointer'; c.style.pointerEvents = 'auto'; c.title = 'Do this one now';
      c.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); takeBack(k); });
      ui.pile.append(c);
    });
    const hint = H('span', `position:absolute;left:0;top:62px;pointer-events:none;font:500 14px ${FONT};color:#6E5A4C;white-space:nowrap`); hint.textContent = 'tap one to do it now';
    ui.pile.append(hint);
  }
  function renderInk() {
    ui.inkG.replaceChildren();
    for (const k of S.ink) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', pathD(k.p)); p.setAttribute('stroke', k.loop ? '#4A2E1E' : k.c || '#3D6BE0'); p.setAttribute('stroke-width', k.loop ? '2.6' : String(k.w || 3.4));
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
    // top left: the logo (all modes), then where he is and the topic button, as on the board
    const logo = H('div', 'cursor:pointer'); logo.className = 'logo'; logo.title = 'All modes'; logo.dataset.ui = '1';
    logo.innerHTML = '<span class="logo-mark" aria-hidden="true"><span></span><span></span><span></span></span><span class="logo-word">tiramisu</span>';
    logo.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); close(); if (deps.openMenu) deps.openMenu(); });
    const n = S.phase === 'end' ? S.done.length : S.done.length + 1;
    const where = (S.mode === 'learn' ? 'Drills \u00b7 learning \u00b7 card ' + Math.min(n, LEARN_CARDS) + ' of ' + LEARN_CARDS : 'Drills \u00b7 ' + roundLabel(S.round));
    const topic = tb('tb', 'Choose what to drill', '', () => { S.picker = !S.picker; S.menuOpen = S.keys = false; renderLayer(); renderTop(); });
    topic.style.cssText = 'gap:8px;flex-direction:column;align-items:flex-start;justify-content:center;height:44px;padding:0 12px';
    topic.setAttribute('aria-haspopup', 'dialog');
    if (S.picker) topic.style.background = 'var(--crm)';
    const t1 = H('span', `font:400 12px/1 ${FONT};color:#6E5A4C`); t1.textContent = where;
    const t2 = H('span', `display:flex;align-items:center;gap:6px;font:600 16px/1.15 ${FONT}`); t2.append(SKILL_NAMES.includes(S.chosen) ? S.skill : 'Mix \u00b7 ' + S.skill, svgHtml(SVG20(IC.down)));
    topic.append(t1, t2);
    const slots = H('span', 'display:flex;align-items:center;gap:4px;margin:0 6px;max-width:300px;flex-wrap:wrap');
    const sq = (bg, dashed) => { const s = H('span', `width:16px;height:16px;border:2px ${dashed ? 'dashed' : 'solid'} #4A2E1E;border-radius:5px;box-sizing:border-box;background:${bg}`); s.className = 'dr-slot'; return s; };
    S.done.forEach((d) => slots.append(sq(d.ok ? '#A8C98E' : '#FBE3DC', false)));
    if (S.phase === 'run' || S.phase === 'shown') slots.append(sq('#FFF9F0', true));
    ui.tl.replaceChildren(logo, sepEl(), topic, ...(slots.childNodes.length ? [sepEl(), slots] : []));
    // top right: the clock, the count, Menu
    const wrap = H('span', `height:40px;display:flex;align-items:center;gap:7px;padding:0 12px;border-radius:13px;font:600 17px ${FONT};font-variant-numeric:tabular-nums;white-space:nowrap`);
    wrap.append(svgHtml(SVG20(IC.clock)));
    const clock = document.createElement('span'); wrap.append(clock);
    const txt = H('span', `padding:0 6px;font:500 15px ${FONT};color:#4A3426;white-space:nowrap`);
    txt.textContent = S.phase === 'end' ? '' : right + ' right';
    const menu = tb('tb', 'Settings, back to the board, all modes', SVG20(IC.menu) + '<span class="lbl">Menu</span>', () => { S.menuOpen = !S.menuOpen; S.picker = S.keys = false; renderLayer(); });
    ui.tr.replaceChildren(wrap, txt, sepEl(), menu);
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
    const pickB = H('button', `all:unset;box-sizing:border-box;cursor:pointer;pointer-events:auto;height:36px;display:inline-flex;align-items:center;gap:6px;padding:0 12px;border:2px solid #4A2E1E;border-radius:10px;background:#EBC27A;box-shadow:0 2px 0 #4A2E1E;font:600 16px ${FONT}`);
    pickB.type = 'button'; pickB.dataset.ui = '1'; pickB.append(SKILL_NAMES.includes(S.chosen) ? S.chosen : 'Mix', svgHtml(SVG20(IC.down)));
    pickB.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); S.picker = true; renderLayer(); renderTop(); });
    nextSkill.append('Next round:', pickB, H('span', 'width:8px'), howChip());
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
  async function open(skill) {
    if (S) return;
    S = newState(); if (SKILL_NAMES.includes(skill)) S.chosen = skill; // claim the screen first: a second click while the reader loads does nothing
    if (!readerReady) { await initReader(storage); readerReady = true; }
    if (!S) return;                              // closed while the reader loaded
    if (deps.inkColors) { const c = deps.inkColors(); if (c && c[0]) S.color = c[0]; }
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
