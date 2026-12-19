/**
 * features/drills/items.js — what a drill asks. Every item is { q, a, key, w, lvl }: the question,
 * the answer in simplest form, a key that names the item for the stats, `w`, the worked
 * solution as short lines (the last line ends in the answer), and the level it came from.
 * `w` is what a skip shows, what the faded cards of a new level show part of, and what the
 * "how" sheet's examples are made of.
 *
 * Each skill is split into small levels (Math Academy's "knowledge points"): a level opens only
 * when the one before it is fast. Each level has a name, a short method (`how`) and a
 * generator. `SKILLS[skill].make()` still makes an item from any level (tools/check.mjs uses it).
 *
 * `val` reads an answer the way he writes it (√, a/b, a√b) as a number; `near` compares two.
 * Pure: no DOM, no storage (the stats and the level progress are handed in).
 */
export const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const lcm = (a, b) => a / gcd(a, b) * b;
const R = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const surd = (a, b) => (a === 1 ? '' : a) + '√' + b;
const fr = (n, d) => { const g = gcd(n, d) || 1; n /= g; d /= g; if (d < 0) { n = -n; d = -d; } return d === 1 ? String(n) : n + '/' + d; };
/** A number without float dust: 1.2000000000000002 → "1.2". */
const num = (x) => String(+(+x).toFixed(6));
export function val(s) {
  s = String(s).replace(/\s+/g, ''); if (!s) return NaN;
  const part = (p) => { if (!p) return NaN; let sg = 1; if (p[0] === '-') { sg = -1; p = p.slice(1); } const i = p.indexOf('√'); if (i < 0) return p === '' || p === '.' ? NaN : sg * Number(p); const a = p.slice(0, i), b = p.slice(i + 1); if (!b) return NaN; return sg * (a === '' ? 1 : Number(a)) * Math.sqrt(Number(b)); };
  const k = s.indexOf('/'); return k < 0 ? part(s) : part(s.slice(0, k)) / part(s.slice(k + 1));
}
export const near = (a, b) => isFinite(a) && isFinite(b) && Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));

/* ---------- Surds ---------- */
const SURDS = [
  { name: 'Square roots', how: 'Know the squares by heart: 4, 9, 16, 25, 36, 49, 64, 81, 100, 121, 144, 169, 196, 225. √n is the number that times itself gives n.',
    make() { const k = R(2, 15), n = k * k; return { q: 'Work out √' + n + '.', a: String(k), key: '√' + n, w: [k + ' × ' + k + ' = ' + n, '√' + n + ' = ' + k] }; } },
  { name: 'Simplify √n', how: 'Find the biggest square that divides n (try 4, 9, 16, 25, 36, 49…). Split √n into √square × √rest, and take the square root of the square.',
    make() {
      const b = pick([2, 3, 5, 6, 7]), a = pick([2, 3, 4, 5, 6, 7]), n = a * a * b, sq = a * a;
      const w = [n + ' = ' + sq + ' × ' + b, '√' + n + ' = √' + sq + ' × √' + b, '= ' + surd(a, b)];
      if (Math.random() < .25) return { q: 'A square has an area of ' + n + ' cm². How long is one side, in cm? Exact value.', a: surd(a, b), key: 'side √' + n, w: ['side = √' + n, ...w] };
      return { q: 'Simplify √' + n + '.', a: surd(a, b), key: '√' + n, w };
    } },
  { name: 'Add surds', how: 'Simplify each surd first, so they have the same √ part. Then add the numbers in front: 4√2 + 5√2 = 9√2. Going the other way, a√b = √(a²·b).',
    make() {
      const b = pick([2, 3, 5]);
      if (Math.random() < .3) { const a = pick([2, 3, 4, 5]), n = a * a * b; return { q: surd(a, b) + ' = √n. What is n?', a: String(n), key: surd(a, b) + ' = √n', w: [surd(a, b) + ' = √' + (a * a) + ' × √' + b, '= √(' + (a * a) + ' × ' + b + ')', 'n = ' + n] }; }
      const p = R(2, 4), q = p + R(1, 3), x = p * p * b, y = q * q * b;
      return { q: 'Work out √' + x + ' + √' + y + '. Give your answer in simplest form.', a: surd(p + q, b), key: '√' + x + '+√' + y, w: ['√' + x + ' = ' + surd(p, b), '√' + y + ' = ' + surd(q, b), surd(p, b) + ' + ' + surd(q, b) + ' = ' + surd(p + q, b)] };
    } },
  { name: 'Rationalise', how: 'To get the √ out of the bottom, multiply top and bottom by that √: a/√b = a√b/b. Then simplify the number in front.',
    make() {
      const k = pick([2, 3, 5]), m = k * pick([1, 2, 3]);
      return { q: 'Rationalise the denominator: ' + m + '/√' + k + '.', a: surd(m / k, k), key: m + '/√' + k, w: ['top and bottom × √' + k, '= ' + m + '√' + k + '/' + k, '= ' + surd(m / k, k)] };
    } },
];

/* ---------- Fractions ---------- */
const coprime = (d) => { let n = R(1, d - 1); while (gcd(n, d) > 1) n = R(1, d - 1); return n; };
const two = () => { const ds = [3, 4, 5, 6, 8, 12]; const d1 = pick(ds), d2 = pick(ds.filter((d) => d !== d1)); return [coprime(d1), d1, coprime(d2), d2]; };
const FRACTIONS = [
  { name: 'Simplify a fraction', how: 'Find the biggest number that divides both top and bottom, and divide both by it. 18/24: both divide by 6, so 3/4.',
    make() { const d = pick([3, 4, 5, 7, 8, 9]), n = coprime(d), g = pick([2, 3, 4, 6, 8]); return { q: 'Simplify ' + n * g + '/' + d * g + '.', a: fr(n, d), key: n * g + '/' + d * g, w: ['both divide by ' + g, n * g + '/' + d * g + ' = ' + fr(n, d)] }; } },
  { name: 'Fraction of a number', how: 'Divide by the bottom first, then multiply by the top. 3/8 of 64: 64 ÷ 8 = 8, then 8 × 3 = 24.',
    make() { const d = pick([3, 4, 5, 6, 8]), n = coprime(d), x = d * R(2, 12); return { q: 'What is ' + n + '/' + d + ' of ' + x + '?', a: String(x / d * n), key: n + '/' + d + ' of ' + x, w: [x + ' ÷ ' + d + ' = ' + x / d, x / d + ' × ' + n + ' = ' + x / d * n] }; } },
  { name: 'Multiply fractions', how: '"Of" means times. Cancel a top with a bottom first if they share a factor, then multiply the tops and multiply the bottoms.',
    make() { const [n1, d1, n2, d2] = two(); return { q: 'What is ' + n1 + '/' + d1 + ' of ' + n2 + '/' + d2 + '?', a: fr(n1 * n2, d1 * d2), key: n1 + '/' + d1 + ' of', w: [n1 + '/' + d1 + ' × ' + n2 + '/' + d2, '= ' + n1 * n2 + '/' + d1 * d2, '= ' + fr(n1 * n2, d1 * d2)] }; } },
  { name: 'Add and subtract', how: 'Use the smallest common bottom (LCM), not the two bottoms multiplied. Rewrite both fractions over it, add or take away the tops, then simplify.',
    make() {
      let [n1, d1, n2, d2] = two();
      const tank = Math.random() < .4;
      if (tank && n1 * d2 <= n2 * d1) [n1, d1, n2, d2] = [n2, d2, n1, d1];
      const L = lcm(d1, d2), a1 = n1 * L / d1, a2 = n2 * L / d2, top = tank ? a1 - a2 : a1 + a2;
      const w = ['common bottom ' + L, n1 + '/' + d1 + ' = ' + a1 + '/' + L + ',  ' + n2 + '/' + d2 + ' = ' + a2 + '/' + L, a1 + (tank ? ' − ' : ' + ') + a2 + ' = ' + top + ', so ' + fr(top, L)];
      if (tank) return { q: 'A tank is ' + n1 + '/' + d1 + ' full. Then ' + n2 + '/' + d2 + ' of the whole tank is used. What fraction of the tank is full now?', a: fr(top, L), key: 'tank', w: [n1 + '/' + d1 + ' − ' + n2 + '/' + d2, ...w] };
      return { q: 'Work out ' + n1 + '/' + d1 + ' + ' + n2 + '/' + d2 + '. Simplest form.', a: fr(top, L), key: n1 + '/' + d1 + '+' + n2 + '/' + d2, w };
    } },
];

/* ---------- Percent ---------- */
const EASY = { 50: '÷ 2', 25: '÷ 4', 20: '÷ 5', 10: '÷ 10' };
const PERCENT = [
  { name: 'Easy percents', how: '50% is ÷ 2, 25% is ÷ 4, 20% is ÷ 5, 10% is ÷ 10. 5% is half of 10%.',
    make() {
      const p = pick([50, 25, 20, 10, 5]), x = 20 * R(1, 18), ans = x * p / 100;
      if (p === 5) return { q: 'What is 5% of ' + x + '?', a: num(ans), key: '5% of ' + x, w: ['10% of ' + x + ' = ' + num(x / 10), 'half of that = ' + num(ans)] };
      return { q: 'What is ' + p + '% of ' + x + '?', a: num(ans), key: p + '% of ' + x, w: [p + '% is ' + EASY[p], x + ' ' + EASY[p] + ' = ' + num(ans)] };
    } },
  { name: 'Any percent of', how: 'Turn the percent into a multiplier: 15% is × 0.15, 120% is × 1.2. Or swap: x% of y = y% of x (8% of 25 = 25% of 8 = 2).',
    make() { const p = pick([12, 15, 35, 45, 120, 150]), x = pick([40, 60, 80, 120, 240, 360]), m = p / 100; return { q: 'What is ' + p + '% of ' + x + '?', a: num(p * x / 100), key: p + '% of ' + x, w: [p + '% → × ' + num(m), x + ' × ' + num(m) + ' = ' + num(p * x / 100)] }; } },
  { name: 'Changes in a row', how: 'Each change is a multiplier: up 20% is × 1.2, down 10% is × 0.9. Multiply the multipliers: 1.2 × 0.9 = 1.08, so +8% overall.',
    make() {
      const a = pick([10, 20, 50]), b = pick([10, 20, 40, 50]), m1 = 1 + a / 100, m2 = 1 - b / 100, pr = m1 * m2, ch = a - b - a * b / 100;
      return { q: 'A price goes up by ' + a + '%, then the new price goes down by ' + b + '%. By what percent did it change overall? Write a fall as a negative number.', a: num(ch), key: '+' + a + ' −' + b, w: ['up ' + a + '% → × ' + num(m1) + ',  down ' + b + '% → × ' + num(m2), num(m1) + ' × ' + num(m2) + ' = ' + num(pr), 'so ' + (ch > 0 ? '+' : '') + num(ch) + '%'] };
    } },
  { name: 'Going back', how: 'The new price is the old price × the multiplier, so the old price is the new price ÷ the multiplier. After −25%: old = new ÷ 0.75.',
    make() {
      const p = pick([20, 25, 40]), orig = pick([80, 120, 160, 200, 240]), m = 1 - p / 100, now = orig * m;
      return { q: 'After a ' + p + '% discount, a coat costs ' + num(now) + '. What was the price before the discount?', a: String(orig), key: 'before −' + p + '%', w: ['−' + p + '% → × ' + num(m), 'before × ' + num(m) + ' = ' + num(now), 'before = ' + num(now) + ' ÷ ' + num(m) + ' = ' + orig] };
    } },
];

export const SKILLS = {
  Surds: { target: 7, levels: SURDS, make() { return pick(SURDS).make(); } },
  Fractions: { target: 9, levels: FRACTIONS, make() { return pick(FRACTIONS).make(); } },
  Percent: { target: 10, levels: PERCENT, make() { return pick(PERCENT).make(); } },
};
export const SKILL_NAMES = Object.keys(SKILLS);

/* ---------- levels: which are open, which are timed ---------- */
/** Bare cards in a row, right, a level needs before its clock starts (accuracy before speed). */
export const LEARN_STREAK = 5;
/** Timed cards in a row, right and inside the target time, before the next level opens. */
export const FAST_STREAK = 5;
/** The most worked lines any item has: hiding this many leaves the bare question. */
const MAX_LINES = 4;

/**
 * One skill's progress: `open` is how many levels are open (the last one is the newest),
 * and per level `timed` (its clock is on), `streak` (bare cards right in a row while learning),
 * `fast` (right inside the target in a row while timed) and `hide` (how many worked lines,
 * counted from the end, its learning cards hide: 0 shows the whole solution).
 */
export function freshProgress() { return { open: 1, L: [newLevel()] }; }
function newLevel() { return { timed: false, streak: 0, fast: 0, hide: 0 }; }
export function progressOf(all, skill) {
  const p = all[skill] || (all[skill] = freshProgress());
  while (p.L.length < p.open) p.L.push(newLevel());
  return p;
}
/** What a round practises: the newest level while it is still learning (no clock), else every open level, timed. */
export function roundPlan(all, skill) {
  const p = progressOf(all, skill), top = p.open - 1;
  if (!p.L[top].timed) return { mode: 'learn', levels: [top] };
  return { mode: 'timed', levels: Array.from({ length: p.open }, (_, i) => i) };
}
/** How many worked lines a learning card on this level shows (backward fading: the last lines go first). */
export function shownLines(all, skill, it) {
  const L = progressOf(all, skill).L[it.lvl];
  if (!L || L.timed) return 0;
  return Math.max(0, it.w.length - L.hide);
}
/**
 * After one finished card. `helped` = the card showed part of its solution. Returns what
 * changed, for the end screen: 'timed' (this level's clock starts) or 'open' (the next level opened).
 */
export function noteLevel(all, skill, lvl, result, ms, helped) {
  const p = progressOf(all, skill), L = p.L[lvl], ok = result === 'correct';
  if (!L) return '';
  if (!L.timed) {
    if (ok) { L.hide = Math.min(L.hide + 1, MAX_LINES); if (helped) L.streak = 0; else L.streak++; } else { L.hide = Math.max(0, L.hide - 1); L.streak = 0; }
    if (L.streak >= LEARN_STREAK) { L.timed = true; L.fast = 0; return 'timed'; }
    return '';
  }
  if (ok && ms <= SKILLS[skill].target * 1000) L.fast++; else L.fast = 0;
  if (L.fast >= FAST_STREAK && lvl === p.open - 1 && p.open < SKILLS[skill].levels.length) { p.open++; p.L.push(newLevel()); L.fast = 0; return 'open'; }
  return '';
}

/** How much more often an item should come up: 1 for one he has no trouble with, up to 7. */
export function weightOf(stats, skill, key) {
  const s = stats && stats[skill + '|' + key];
  if (!s) return 1;
  return 1 + Math.max(0, Math.min(6, 2 * (s.m || 0) + (s.s || 0) - (s.ok || 0)));
}

/**
 * The next item: a handful of fresh ones, one picked by weight, so skipped and slow
 * items return more often. Never one of the `last` questions when it can be avoided.
 * `levels` (indexes) limits where items come from; with several, the newest comes up three
 * times as often as each older one (older levels stay as review). Without `levels`, any level.
 * @param {string} skill @param {Object} stats @param {string[]} last @param {()=>number} [rnd] @param {number[]} [levels]
 */
export function nextItem(skill, stats, last = [], rnd = Math.random, levels) {
  const all = SKILLS[skill].levels;
  const lv = levels && levels.length ? levels : all.map((_, i) => i);
  const lw = lv.map((_, i) => (i === lv.length - 1 && lv.length > 1 ? 3 : 1));
  let r0 = rnd() * lw.reduce((a, b) => a + b, 0), lvl = lv[lv.length - 1];
  for (let i = 0; i < lv.length; i++) { r0 -= lw[i]; if (r0 < 0) { lvl = lv[i]; break; } }
  const make = () => ({ ...all[lvl].make(), lvl });
  const cands = [];
  for (let i = 0; i < 12 && cands.length < 8; i++) {
    const it = make();
    if (!last.includes(it.q) && !cands.some((c) => c.q === it.q)) cands.push(it);
  }
  if (!cands.length) return make();
  const w = cands.map((c) => weightOf(stats, skill, c.key));
  let r = rnd() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < cands.length; i++) { r -= w[i]; if (r < 0) return cands[i]; }
  return cands[cands.length - 1];
}

/** The stats after one finished item. result: 'correct' | 'skipped' | 'timeout'. */
export function noteResult(stats, skill, key, result, ms) {
  const k = skill + '|' + key;
  const s = stats[k] || (stats[k] = { m: 0, s: 0, ok: 0 });
  const cap = (v) => Math.min(20, v);
  if (result !== 'correct') s.m = cap(s.m + 1);
  else if (ms > SKILLS[skill].target * 1000) s.s = cap(s.s + 1);
  else s.ok = cap(s.ok + 1);
  return stats;
}
