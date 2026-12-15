/**
 * features/drills/reader.js — the handwriting reader for drill answers: digits, minus,
 * dot, root signs and stacked fractions.
 *
 * The reading logic is the tested prototype (drills-ref/rec.js), unchanged. What is
 * added is only keeping his own samples: they live in localStorage (`tira.hand`) as
 * integer arrays, at most MAX_PER_SYMBOL per symbol (oldest dropped), and the first
 * time there are none, the local seed (data/local/hand-seed.js, never committed) is
 * learned. With no samples and no seed the reader falls back to its built-in shapes.
 * No DOM at import time (tools/check.mjs imports this file in Node).
 */
export const HAND_KEY = 'tira.hand';
export const MAX_PER_SYMBOL = 40;
const SAMPLES = [];   // { k, p } — the same samples as USER, as strokes of integer points
let store = null;

/* ---------- a small handwriting reader for answers: digits, minus, dot, √, stacked fractions ----------
   $P point-cloud matcher (Vatavu, Anthony, Wobbrock 2012) for single symbols; layout by bounding boxes. */
const NP = 32;
function pathLen(pts) { let d = 0; for (let i = 1; i < pts.length; i++) if (pts[i].id === pts[i - 1].id) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); return d; }
function resample(pts, n) {
  const I = pathLen(pts) / (n - 1); let D = 0; const out = [{ ...pts[0] }]; pts = pts.map((p) => ({ ...p }));
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].id !== pts[i - 1].id) continue;
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (D + d >= I && d > 0) { const t = (I - D) / d; const q = { x: pts[i - 1].x + t * (pts[i].x - pts[i - 1].x), y: pts[i - 1].y + t * (pts[i].y - pts[i - 1].y), id: pts[i].id }; out.push(q); pts.splice(i, 0, q); D = 0; }
    else D += d;
  }
  while (out.length < n) out.push({ ...pts[pts.length - 1] });
  return out.slice(0, n);
}
function norm(strokes) {
  let pts = []; strokes.forEach((s, k) => s.forEach(([x, y]) => pts.push({ x, y, id: k })));
  if (pts.length < 2) pts.push({ ...pts[0], x: pts[0].x + .1 });
  pts = resample(pts, NP);
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9; pts.forEach((p) => { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); });
  const sz = Math.max(maxX - minX, maxY - minY) || 1; pts = pts.map((p) => ({ x: (p.x - minX) / sz, y: (p.y - minY) / sz, id: p.id }));
  let cx = 0, cy = 0; pts.forEach((p) => { cx += p.x; cy += p.y; }); cx /= pts.length; cy /= pts.length;
  return pts.map((p) => ({ x: p.x - cx, y: p.y - cy, id: p.id }));
}
function cloudDist(a, b, start) {
  const n = a.length, used = new Array(n).fill(false); let sum = 0, i = start;
  do { let min = Infinity, idx = -1; for (let j = 0; j < n; j++) if (!used[j]) { const d = Math.hypot(a[i].x - b[j].x, a[i].y - b[j].y); if (d < min) { min = d; idx = j; } }
    used[idx] = true; const w = 1 - ((i - start + n) % n) / n; sum += w * min; i = (i + 1) % n; } while (i !== start);
  return sum;
}
function match(a, b) { const step = Math.floor(Math.sqrt(a.length)); let m = Infinity; for (let i = 0; i < a.length; i += step) m = Math.min(m, cloudDist(a, b, i), cloudDist(b, a, i)); return m; }
const ell = (cx, cy, rx, ry, a0, dir, n = 20) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + dir * i / n * Math.PI * 2; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
const S = (...pts) => pts;            // one stroke
const V = (...strokes) => strokes;     // one way of writing a symbol
const TPL_RAW = {
  '0': [V(ell(50, 50, 30, 48, -Math.PI / 2, -1)), V(ell(50, 50, 30, 48, -Math.PI / 2, 1)), V(ell(50, 50, 34, 46, -Math.PI / 3, -1))],
  '1': [V(S([34, 22], [54, 0], [54, 100]))],
  '2': [V(S([18, 25], [30, 6], [52, 0], [74, 10], [78, 30], [62, 55], [20, 98], [85, 98])), V(S([20, 22], [45, 0], [72, 8], [70, 35], [15, 100], [88, 96]))],
  '3': [V(S([18, 10], [45, 0], [72, 10], [70, 35], [42, 48], [72, 58], [80, 82], [55, 100], [18, 92])), V(S([20, 5], [75, 5], [45, 45], [75, 60], [75, 88], [50, 100], [18, 90]))],
  '4': [V(S([62, 0], [10, 65], [90, 65]), S([66, 25], [66, 100])), V(S([20, 0], [15, 60], [85, 60]), S([68, 0], [68, 100])), V(S([60, 0], [10, 65], [90, 65], [66, 40], [66, 100]))],
  '5': [V(S([78, 0], [28, 0], [22, 45], [55, 36], [80, 56], [76, 88], [48, 100], [15, 90])), V(S([28, 0], [22, 45], [55, 36], [80, 56], [76, 88], [48, 100], [15, 90]), S([28, 0], [80, 0]))],
  '6': [V(S([72, 0], [42, 14], [20, 52], [24, 88], [50, 100], [76, 86], [76, 62], [52, 50], [24, 62])), V(S([70, 0], [30, 40], [22, 75], [40, 100], [70, 92], [72, 65], [45, 55], [25, 70]))],
  '7': [V(S([12, 0], [88, 0], [38, 100])), V(S([12, 0], [88, 0], [38, 100]), S([35, 52], [75, 52])), V(S([12, 10], [12, 0], [88, 0], [45, 100]))],
  '8': [V(S([70, 14], [50, 0], [26, 12], [30, 34], [70, 62], [76, 88], [50, 100], [24, 88], [30, 62], [70, 34], [72, 14])), V(ell(50, 25, 22, 24, Math.PI / 2, 1, 14), ell(50, 74, 27, 26, -Math.PI / 2, -1, 14))],
  '9': [V(S([76, 22], [56, 3], [30, 8], [24, 32], [44, 50], [76, 34], [76, 4], [74, 100])), V(ell(48, 28, 26, 26, 0, -1, 16), S([74, 28], [72, 100])), V(S([74, 10], [50, 0], [26, 20], [40, 48], [74, 30], [68, 100]))]
};
const TPL = []; Object.keys(TPL_RAW).forEach((k) => TPL_RAW[k].forEach((st) => TPL.push({ k, c: norm(st) })));

/* ---------- matching against his own samples: ordered points + dynamic time warping ---------- */
export const USER = [];   // { k, q } — filled from saved samples; empty means fall back to the built-in shapes
function seqOf(strokes, n = 48) {
  const pts = []; strokes.forEach((s) => s.forEach((p) => pts.push(p)));
  if (pts.length < 2) pts.push([pts[0][0] + .5, pts[0][1] + .5]);
  let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const I = L / (n - 1) || 1; let D = 0; const out = [pts[0]]; let prev = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const cur = pts[i]; let d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    while (D + d >= I && d > 0) { const t = (I - D) / d; const q = [prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]; out.push(q); prev = q; d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]); D = 0; }
    D += d; prev = cur;
  }
  while (out.length < n) out.push(pts[pts.length - 1]);
  const o = out.slice(0, n), b = box([o]), sz = Math.max(b.w, b.h) || 1; let cx = 0, cy = 0;
  const r = o.map(([x, y]) => [(x - b.x0) / sz, (y - b.y0) / sz]); r.forEach((p) => { cx += p[0]; cy += p[1]; }); cx /= n; cy /= n;
  return r.map(([x, y]) => [x - cx, y - cy]);
}
function dtw(a, b, w = 6) {
  const n = a.length; let prev = new Float64Array(n + 1).fill(1e9); prev[0] = 0;
  for (let i = 1; i <= n; i++) { const cur = new Float64Array(n + 1).fill(1e9); for (let j = Math.max(1, i - w); j <= Math.min(n, i + w); j++) { const c = Math.hypot(a[i - 1][0] - b[j - 1][0], a[i - 1][1] - b[j - 1][1]); cur[j] = c + Math.min(prev[j], cur[j - 1], prev[j - 1]); } prev = cur; }
  return prev[n] / n;
}
const SEEN = [];
// read a whole answer; afterwards SEEN holds each symbol it saw, so a confirmed answer can teach the reader
export function readAnswer(strokes) { SEEN.length = 0; return readRow(strokes); }
export function learnFromSeen() { SEEN.forEach((g) => learnQuiet(g.t, g.s)); saveHand(); }
export function learn(k, strokes) { learnQuiet(k, strokes); saveHand(); }
// the same, without saving: used when many samples go in at once
function learnQuiet(k, strokes) {
  if (!/^[0-9-]$/.test(k)) return;
  USER.push({ k, q: seqOf(strokes) });
  SAMPLES.push({ k, p: strokes.map((s) => s.map(([x, y]) => [Math.round(x), Math.round(y)])) });
  let n = 0; for (const u of USER) if (u.k === k) n++;
  while (n-- > MAX_PER_SYMBOL) { const i = USER.findIndex((u) => u.k === k); USER.splice(i, 1); SAMPLES.splice(SAMPLES.findIndex((u) => u.k === k), 1); }
}

export function box(strokes) { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; strokes.forEach((s) => s.forEach(([x, y]) => { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); })); return { x0: a, y0: b, x1: c, y1: d, w: c - a, h: d - b }; }
function isRoot(s) {
  // a tick and a long top bar: lowest point in the left third, then a rise, then a flat run to the right
  const b = box([s]); if (b.w < 18 || b.h < 14) return false;
  let lo = 0; s.forEach((p, i) => { if (p[1] > s[lo][1]) lo = i; });
  const loX = (s[lo][0] - b.x0) / b.w; if (loX > .45 || lo < 1) return false;
  const tail = s.slice(lo); const top = tail.filter((p) => p[1] < b.y0 + b.h * .25); if (!top.length) return false;
  const run = Math.max(...top.map((p) => p[0])) - Math.min(...top.map((p) => p[0]));
  let back = 0; for (let i = lo + 1; i < s.length; i++) back += Math.max(0, s[i - 1][0] - s[i][0]);
  if (back > b.w * .25) return false;
  const end = s[s.length - 1];
  if (end[1] > b.y0 + b.h * .25 || end[0] < b.x0 + b.w * .7) return false;
  if (Math.hypot(end[0] - s[0][0], end[1] - s[0][1]) < b.w * .6) return false;
  return run > b.w * .35;
}
function isLine(s) { const b = box([s]); const [x0, y0] = s[0], [x1, y1] = s[s.length - 1]; const ch = Math.hypot(x1 - x0, y1 - y0); if (ch < 12 || b.h > b.w * .42) return false; let dev = 0; for (const [x, y] of s) dev = Math.max(dev, Math.abs((x1 - x0) * (y0 - y) - (x0 - x) * (y1 - y0)) / ch); return dev < ch * .3; }
function classify(strokes) {
  const b = box(strokes);
  if (b.w < 7 && b.h < 7) return '.';
  if (strokes.length === 1 && isLine(strokes[0]) && !USER.some((t) => t.k === '-')) return '-';
  if (b.w < b.h * .18) return '1';
  if (USER.length) { const q = seqOf(strokes); let best = null, bd = 1e9; USER.forEach((t) => { const d = dtw(q, t.q); if (d < bd) { bd = d; best = t.k; } }); return best; }
  const c = norm(strokes); let best = null, bd = Infinity;
  TPL.forEach((t) => { const d = match(c, t.c); if (d < bd) { bd = d; best = t.k; } });
  return best;
}
function readRow(strokes) {
  // strokes: arrays of [x,y]. returns text with √ and digits
  if (!strokes.length) return '';
  const roots = strokes.filter(isRoot), rest = strokes.filter((s) => !isRoot(s));
  // fraction: a long flat stroke with ink above and below it
  const flats = rest.filter((s) => isLine(s) && box([s]).w > 22);
  for (const f of flats) {
    const fb = box([f]), my = (fb.y0 + fb.y1) / 2;
    const others = strokes.filter((s) => s !== f);
    const over = others.filter((s) => { const b = box([s]); return b.x1 > fb.x0 - 6 && b.x0 < fb.x1 + 6; });
    const up = over.filter((s) => box([s]).y1 < my + 4), dn = over.filter((s) => box([s]).y0 > my - 4);
    if (up.length && dn.length) {
      const left = others.filter((s) => !over.includes(s) && box([s]).x1 <= fb.x0 + 6);
      return readRow(left) + readRow(up) + '/' + readRow(dn);
    }
  }
  // group by overlapping x ranges
  const items = rest.map((s) => ({ s: [s], b: box([s]) })).sort((a, b) => a.b.x0 - b.b.x0);
  const groups = [];
  items.forEach((it) => {
    const g = groups[groups.length - 1];
    if (g) { const ov = Math.min(g.b.x1, it.b.x1) - Math.max(g.b.x0, it.b.x0); if (ov > Math.min(g.b.w, it.b.w) * .3 || (it.b.w < 10 && ov > 0)) { g.s.push(...it.s); g.b = box(g.s); return; } }
    groups.push({ s: [...it.s], b: it.b });
  });
  const marks = roots.map((r) => ({ root: true, b: box([r]) }));
  const all = [...groups.map((g) => { const t = classify(g.s); SEEN.push({ t, s: g.s }); return { t, b: g.b }; }), ...marks.map((m) => ({ t: '√', b: { ...m.b, x0: m.b.x0 } }))];
  all.sort((a, b) => a.b.x0 - b.b.x0);
  return all.map((a) => a.t).join('');
}

/* ---------- keeping his samples ---------- */
function saveHand() {
  if (!store) return;
  // compact: each stroke is one flat integer array [x0, y0, x1, y1, ...]
  const n = SAMPLES.map((s) => ({ k: s.k, p: s.p.map((st) => st.flat()) }));
  try { store.setItem(HAND_KEY, JSON.stringify({ v: 1, n })); } catch { /* full or blocked: the reader still works this session */ }
}
/**
 * Load his samples (or, the first time, the local seed). Call once before reading.
 * @param {Storage} [storage]
 */
const SEEDED_KEY = 'tira.handSeeded';
export async function initReader(storage = globalThis.localStorage) {
  store = storage || null;
  let loaded = 0;
  try {
    const d = store && JSON.parse(store.getItem(HAND_KEY) || 'null');
    if (d && d.v === 1 && Array.isArray(d.n)) {
      for (const x of d.n) {
        const strokes = x.p.map((f) => { const s = []; for (let i = 0; i + 1 < f.length; i += 2) s.push([f[i], f[i + 1]]); return s; });
        if (strokes.length && strokes.every((s) => s.length)) { learnQuiet(x.k, strokes); loaded++; }
      }
    }
  } catch { /* unreadable: start again from the seed */ }
  // His own digits and minus signs from the reader test, learned once per browser even if
  // something was already learned there (a browser that started on the built-in shapes).
  if (store && store.getItem(SEEDED_KEY)) return;
  try {
    const seed = (await import('./hand-seed.js')).default;
    for (const x of seed) learnQuiet(x.t, x.s);
    saveHand();
    if (store) store.setItem(SEEDED_KEY, '1');
  } catch { /* no seed: built-in shapes */ }
}
