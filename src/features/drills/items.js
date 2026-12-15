/**
 * features/drills/items.js — what a drill asks. Every item is { q, a, key }: the question,
 * the answer in simplest form, and a key that names the item for the stats. Three skills,
 * each with a speed target in seconds. The generators are the prototype's (drills-ref/comp2.js).
 *
 * `val` reads an answer the way he writes it (√, a/b, a√b) as a number; `near` compares two.
 * Pure: no DOM, no storage (the stats are handed in).
 */
export const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
const R = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const surd = (a, b) => (a === 1 ? '' : a) + '√' + b;
const fr = (n, d) => { const g = gcd(n, d) || 1; n /= g; d /= g; if (d < 0) { n = -n; d = -d; } return d === 1 ? String(n) : n + '/' + d; };
export function val(s) {
  s = String(s).replace(/\s+/g, ''); if (!s) return NaN;
  const part = (p) => { if (!p) return NaN; let sg = 1; if (p[0] === '-') { sg = -1; p = p.slice(1); } const i = p.indexOf('√'); if (i < 0) return p === '' || p === '.' ? NaN : sg * Number(p); const a = p.slice(0, i), b = p.slice(i + 1); if (!b) return NaN; return sg * (a === '' ? 1 : Number(a)) * Math.sqrt(Number(b)); };
  const k = s.indexOf('/'); return k < 0 ? part(s) : part(s.slice(0, k)) / part(s.slice(k + 1));
}
export const near = (a, b) => isFinite(a) && isFinite(b) && Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));

// every item: q (the question), a (the answer in simplest form), pre / suf (printed around the box), key
export const SKILLS = {
  Surds: { target: 7, make() {
    const t = pick(['simplify', 'simplify', 'square', 'add', 'inside', 'rational']);
    const b = pick([2, 3, 5, 6, 7]), a = pick([2, 3, 4, 5, 6, 7]); const n = a * a * b;
    if (t === 'simplify') return { q: 'Simplify √' + n + '.', a: surd(a, b), key: '√' + n };
    if (t === 'square') return { q: 'A square has an area of ' + n + ' cm². How long is one side, in cm? Exact value.', a: surd(a, b), key: 'side √' + n };
    if (t === 'add') { const p = R(2, 4), q = p + R(1, 3); const x = p * p * b, y = q * q * b; return { q: 'Work out √' + x + ' + √' + y + '. Give your answer in simplest form.', a: surd(p + q, b), key: '√' + x + '+√' + y }; }
    if (t === 'inside') return { q: surd(a, b) + ' = √n. What is n?', a: String(n), key: surd(a, b) + ' = √n' };
    const k = pick([2, 3, 5]), m = k * pick([1, 2, 3]);
    return { q: 'Rationalise the denominator: ' + m + '/√' + k + '.', a: surd(m / k, k), key: m + '/√' + k };
  } },
  Fractions: { target: 9, make() {
    const t = pick(['add', 'tank', 'of']); const ds = [3, 4, 5, 6, 8, 12];
    let d1 = pick(ds), d2 = pick(ds.filter((d) => d !== d1)); let n1 = R(1, d1 - 1), n2 = R(1, d2 - 1);
    while (gcd(n1, d1) > 1) n1 = R(1, d1 - 1); while (gcd(n2, d2) > 1) n2 = R(1, d2 - 1);
    if (t === 'tank' && n1 * d2 <= n2 * d1) [n1, d1, n2, d2] = [n2, d2, n1, d1];
    if (t === 'add') return { q: 'Work out ' + n1 + '/' + d1 + ' + ' + n2 + '/' + d2 + '. Simplest form.', a: fr(n1 * d2 + n2 * d1, d1 * d2), key: n1 + '/' + d1 + '+' + n2 + '/' + d2 };
    if (t === 'tank') return { q: 'A tank is ' + n1 + '/' + d1 + ' full. Then ' + n2 + '/' + d2 + ' of the whole tank is used. What fraction of the tank is full now?', a: fr(n1 * d2 - n2 * d1, d1 * d2), key: 'tank' };
    return { q: 'What is ' + n1 + '/' + d1 + ' of ' + n2 + '/' + d2 + '?', a: fr(n1 * n2, d1 * d2), key: n1 + '/' + d1 + ' of' };
  } },
  Percent: { target: 10, make() {
    const t = pick(['of', 'chain', 'reverse', 'chain']);
    if (t === 'of') { const p = pick([12, 15, 35, 45, 120, 150]), x = pick([40, 60, 80, 120, 240, 360]); return { q: 'What is ' + p + '% of ' + x + '?', a: String(p * x / 100), key: p + '% of ' + x }; }
    if (t === 'chain') { const a = pick([10, 20, 50]), b = pick([10, 20, 40, 50]); const ch = a - b - a * b / 100; return { q: 'A price goes up by ' + a + '%, then the new price goes down by ' + b + '%. By what percent did it change overall? Write a fall as a negative number.', a: String(ch), key: '+' + a + ' −' + b }; }
    const p = pick([20, 25, 40]), orig = pick([80, 120, 160, 200, 240]); const now = orig * (1 - p / 100);
    return { q: 'After a ' + p + '% discount, a coat costs ' + now + '. What was the price before the discount?', a: String(orig), key: 'before −' + p + '%' };
  } }
};

export const SKILL_NAMES = Object.keys(SKILLS);

/** How much more often an item should come up: 1 for one he has no trouble with, up to 7. */
export function weightOf(stats, skill, key) {
  const s = stats && stats[skill + '|' + key];
  if (!s) return 1;
  return 1 + Math.max(0, Math.min(6, 2 * (s.m || 0) + (s.s || 0) - (s.ok || 0)));
}

/**
 * The next item: a handful of fresh ones, one picked by weight, so skipped and slow
 * items return more often. Never one of the `last` questions when it can be avoided.
 * @param {string} skill @param {Object} stats @param {string[]} last @param {()=>number} [rnd]
 */
export function nextItem(skill, stats, last = [], rnd = Math.random) {
  const cands = [];
  for (let i = 0; i < 12 && cands.length < 8; i++) {
    const it = SKILLS[skill].make();
    if (!last.includes(it.q) && !cands.some((c) => c.q === it.q)) cands.push(it);
  }
  if (!cands.length) return SKILLS[skill].make();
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
