/**
 * world/ingest/mathlayout.js — math that a PDF lays out by position, read back as text.
 *
 * A PDF has no "fraction" or "square root": a stacked fraction is a numerator run
 * above a thin rule above a denominator run, a radical is a "√" glyph followed by
 * a thin rule over the text it covers, a superscript is a smaller run raised above
 * the baseline. This file turns those positions into LaTeX, in the text the rest
 * of the parser works with:
 *
 *   assemble(items)        one line of runs -> text, scripts as `$^{3}$`, math items as `$...$`
 *   restructureMath(page)  stacked fractions and radicals on a page -> one run each (`\frac{..}{..}`)
 *   splitAtX / splitAtChar split one run where a rule or a marker cuts it
 *
 * Pure: page model in, page model out (see pdf.js for the model). Nothing is fixed
 * silently: when a reconstruction is not certain (a fraction with no bar to prove
 * it, a bar with words that do not fit above and below it) the place is returned
 * in `uncertain`, and the question that contains it is flagged "math layout
 * uncertain" (pdf.js), which makes the card show the picture of the question.
 *
 * Page model: items { s, x0, y0, x1, y1, fs, bold, rot }, y counted from the top,
 * y1 is the baseline, y0 = y1 - 0.85 * fs.
 */

const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const cx = (b) => (b.x0 + b.x1) / 2;

/* ------------------------------------------------------------------ widths and splits */

/** Rough glyph widths in em (a serif or sans text face), only used to cut one run in two. */
export function approxW(ch) {
  if (/[0-9]/.test(ch)) return 0.5;
  if (ch === ' ') return 0.25;
  if (/[.,:;'|!]/.test(ch)) return 0.25;
  if (/[ilj]/.test(ch)) return 0.28;
  if (/[frt()\[\]]/.test(ch)) return 0.34;
  if (/[mwMW]/.test(ch)) return 0.8;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[+\-=<>−×÷≤≥≠]/.test(ch)) return 0.58;
  return 0.5;
}

/** x positions of the boundaries between the characters of a run: [x0, ..., x1], length + 1 values. */
function boundaries(it) {
  const s = String(it.s), ws = [...s].map(approxW), total = ws.reduce((a, b) => a + b, 0) || 1;
  const scale = (it.x1 - it.x0) / total;
  const out = [it.x0];
  for (const w of ws) out.push(out[out.length - 1] + w * scale);
  out[out.length - 1] = it.x1;
  return out;
}

/** Cut a run after its k-th character. @returns {[Object,Object]} */
export function splitAtChar(it, k) {
  const b = boundaries(it), s = String(it.s);
  const left = { ...it, s: s.slice(0, k), x1: b[k] };
  const right = { ...it, s: s.slice(k), x0: b[k] };
  return [left, right];
}

/** Cut a run where x falls, at a character boundary. @returns {[Object,Object]|null} null when x is outside the run */
export function splitAtX(it, x) {
  const s = String(it.s);
  if (!(x > it.x0 + 0.5 && x < it.x1 - 0.5) || s.length < 2) return null;
  const b = boundaries(it);
  let best = 1;
  for (let k = 1; k < s.length; k++) if (Math.abs(b[k] - x) < Math.abs(b[best] - x)) best = k;
  return splitAtChar(it, best);
}

/* ------------------------------------------------------------------ text from runs */

/** A text made safe inside a `$...$` formula. */
export function mathEsc(s) {
  return String(s).replace(/[   ]/g, ' ').replace(/\\/g, '\\backslash ').replace(/([{}%#&_$])/g, '\\$1');
}

/** Text outside a formula: `$` is always `\$`. */
const clean = (s) => String(s).replace(/[   ]/g, ' ').replace(/\$/g, '\\$');

/**
 * Runs of one line, left to right, to text. A run with `tag` 'sup' or 'sub' is a
 * script; a run with `math` is already a formula (its `s` is LaTeX). Scripts and
 * formulas that touch are one `$...$`, so two formulas never meet as `$$`.
 * @param {Object[]} its  sorted by x0
 * @param {{math?: boolean}} [opt]  math: the result goes inside a formula (no `$` signs)
 * @returns {string}
 */
export function assemble(its, opt = {}) {
  const inMath = !!opt.math;
  const out = [];      // { m: boolean, v: string }
  let tagOpen = null, tagBuf = '';
  const closeTag = () => {
    if (tagOpen) { out.push({ m: true, v: `${tagOpen === 'sup' ? '^' : '_'}{${tagBuf}}` }); tagOpen = null; tagBuf = ''; }
  };
  const endsSpace = () => { const l = out[out.length - 1]; return !l || (!l.m && /\s$/.test(l.v)); };
  let prev = null;
  for (const it of its) {
    const gap = prev ? it.x0 - prev.x1 : 0;
    const thr = prev && prev.fname && it.fname && prev.fname !== it.fname ? 0.12 : 0.2;   // a change of font (an italic variable) leaves less room than a space
    if (it.tag && !it.math) {
      if (tagOpen !== it.tag) { closeTag(); tagOpen = it.tag; }
      tagBuf += mathEsc(it.s.trim());
      if (/\s$/.test(it.s)) { closeTag(); out.push({ m: false, v: ' ' }); }
    } else {
      closeTag();
      if (it.math) {
        if (prev && gap > it.fs * thr && !endsSpace()) out.push({ m: false, v: ' ' });
        out.push({ m: true, v: it.s });
      } else {
        const s = inMath ? mathEsc(it.s) : clean(it.s);
        const afterFormula = out.length && out[out.length - 1].m && /^[,.;:?!)\]]/.test(s);   // "$..$ :" is not a word break
        if (prev && gap > it.fs * thr && !endsSpace() && !/^\s/.test(s) && !afterFormula) out.push({ m: false, v: ' ' });
        out.push({ m: false, v: s });
      }
    }
    prev = it;
  }
  closeTag();
  // formulas that touch are one formula
  const merged = [];
  for (const p of out) {
    const l = merged[merged.length - 1];
    if (l && l.m === p.m) l.v += p.v; else merged.push({ ...p });
  }
  if (inMath) return merged.map((p) => p.v).join('').replace(/\s+/g, ' ').trim();
  return merged.map((p) => (p.m ? `$${p.v}$` : p.v)).join('');
}

/**
 * Runs that sit at different heights and sizes (the inside of a numerator, a
 * denominator, a radical), to LaTeX with `^{}` and `_{}`. A smaller run raised
 * above the baseline is a superscript, lowered a subscript.
 */
export function mathJoin(items) {
  const its = [...items].sort((a, b) => a.x0 - b.x0);
  if (!its.length) return '';
  const maxFs = Math.max(...its.map((i) => i.fs));
  const base = median(its.filter((i) => i.fs >= maxFs * 0.98).map((i) => i.y1));
  const tagged = its.map((i) => {
    const shift = base - i.y1;
    const tag = !i.math && i.fs <= maxFs * 0.97 && shift >= 0.22 * maxFs ? 'sup' : !i.math && i.fs <= maxFs * 0.97 && shift <= -0.18 * maxFs ? 'sub' : null;
    return { ...i, tag };
  });
  return assemble(tagged, { math: true });
}

/* ------------------------------------------------------------------ a script is a smaller run next to a bigger one */

/**
 * Runs that are a superscript or subscript of a neighbour: smaller than it
 * (at most 97%), touching it, and raised or lowered by a fraction of its size.
 * A script may follow another script on the same level (x^{n+1} as two runs).
 * @param {Object[]} items
 * @returns {Map<Object,'sup'|'sub'>}
 */
export function findScripts(items) {
  const res = new Map();
  const pool = items.filter((i) => !i.rot && i.s.trim() !== '');
  const cand = pool.filter((i) => !i.math);
  const touch = (a, b) => (a.x0 - b.x1 >= -1.6 && a.x0 - b.x1 <= 3.6) || (b.x0 - a.x1 >= -1.6 && b.x0 - a.x1 <= 3.6);
  for (let round = 0; round < 3; round++) {
    for (const it of cand) {
      if (res.has(it)) continue;
      for (const h of pool) {
        if (h === it) continue;
        if (!touch(it, h)) continue;
        const hostScript = res.get(h);
        if (hostScript) { if (it.fs <= h.fs * 1.05 && Math.abs(it.y1 - h.y1) <= it.fs * 0.2) { res.set(it, hostScript); break; } continue; }
        if (it.fs > h.fs * 0.97) continue;
        const shift = h.y1 - it.y1;
        if (shift >= 0.22 * h.fs && shift <= 0.9 * h.fs) { res.set(it, 'sup'); break; }
        if (shift <= -0.15 * h.fs && shift >= -0.7 * h.fs) { res.set(it, 'sub'); break; }
      }
    }
  }
  return res;
}

/* ------------------------------------------------------------------ fractions and radicals */

function mk(s, x0, x1, y1, fs, ext, uncertain) {
  return {
    s, x0, x1, y0: y1 - fs * 0.85, y1, fs, bold: false, rot: false, font: 'math', fname: 'math', comp: false,
    math: true, ext, uncertain: !!uncertain,
  };
}

/** the run without the blank at its ends */
const inkX = (it) => {
  const s = String(it.s), b = boundaries(it), lead = s.length - s.trimStart().length, end = s.trimEnd().length;
  return [b[lead], b[Math.max(lead, end)]];
};

const tableRuleSet = (rules) => {
  // rules that belong to a ruled grid (2+ horizontal and 2+ vertical rules touching) are a table, not fractions
  const par = rules.map((_, i) => i);
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const touches = (a, b) => a.x0 - 1.5 <= b.x1 && b.x0 - 1.5 <= a.x1 && a.y0 - 1.5 <= b.y1 && b.y0 - 1.5 <= a.y1;
  for (let i = 0; i < rules.length; i++) for (let j = i + 1; j < rules.length; j++) if (touches(rules[i].b, rules[j].b)) par[find(i)] = find(j);
  const groups = new Map();
  rules.forEach((r, i) => { const k = find(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  const table = new Set();
  for (const g of groups.values()) {
    const hs = g.filter((r) => (r.b.x1 - r.b.x0) >= (r.b.y1 - r.b.y0)), vs = g.length - hs.length;
    if (hs.length >= 2 && vs >= 2) g.forEach((r) => table.add(r));
  }
  return table;
};

/**
 * Stacked fractions and radicals on one page, as single runs of LaTeX.
 *
 *   fraction: a thin horizontal rule with a run (or runs) right above it and right
 *     below it, both inside its width -> `\frac{num}{den}`. Rules that belong to a
 *     table are never read as fractions.
 *   radical: "√" immediately followed by a thin rule over some text -> `\sqrt{text}`.
 *     A "√" with no rule over anything is left as it is.
 *   no rule: two smaller runs stacked and centred on each other around the baseline
 *     of their neighbour -> `\frac{..}{..}`, always reported as uncertain.
 *
 * @param {Object} page
 * @param {number} body  body font size
 * @returns {{ page: Object, uncertain: {x0:number,y0:number,x1:number,y1:number}[], fractions: number, radicals: number }}
 */
export function restructureMath(page, body) {
  let live = page.items.filter((i) => i);
  const lines = [...(page.lines || [])], shapes = [...(page.shapes || [])];
  // thin rules, from the rules and from thin filled shapes
  const all = [];
  for (const l of lines) all.push({ b: l, from: 'lines', obj: l });
  for (const s of shapes) {
    const w = s.x1 - s.x0, h = s.y1 - s.y0;
    if (!s.img && Math.min(w, h) <= 1.8 && Math.max(w, h) >= 3) all.push({ b: s, from: 'shapes', obj: s });
  }
  const inTable = tableRuleSet(all);
  const rules = all.filter((r) => !inTable.has(r) && (r.b.x1 - r.b.x0) >= (r.b.y1 - r.b.y0) && (r.b.x1 - r.b.x0) >= 3.5 && (r.b.x1 - r.b.x0) <= page.w * 0.4 && (r.b.y1 - r.b.y0) <= 1.8 && r.b.y0 > page.h * 0.04 && r.b.y1 < page.h * 0.96)
    .sort((a, b) => a.b.y0 - b.b.y0 || a.b.x0 - b.b.x0);
  const consumed = new Set();
  const uncertain = [];
  let fractions = 0, radicals = 0;
  const live_ = () => live.filter((i) => !i.rot && i.s.trim() !== '');

  const isRoot = (it) => it.s.trim().endsWith('√');
  const rootOf = (R) => live_().find((it) => isRoot(it) && it.x1 >= R.b.x0 - 3.2 && it.x1 <= R.b.x0 + 1.6 && it.y1 >= R.b.y0 - 1 && it.y0 - 2.4 * body <= R.b.y1);
  // each root sign owns the TOPMOST rule that starts at its right edge; a fraction bar inside the radicand starts just as close
  const radicalRules = new Set();
  for (const S of live_().filter(isRoot)) {
    const mine = rules.filter((R) => rootOf(R) === S).sort((a, b) => a.b.y0 - b.b.y0);
    if (mine.length) radicalRules.add(mine[0]);
  }

  /** the baseline of the line a formula sits on: a neighbouring plain run, else a guess from the rule */
  const baselineNear = (x0, x1, guess, skip) => {
    let best = null;
    for (const it of live_()) {
      if (skip.has(it) || it.math || it.fs < body * 0.9) continue;
      const near = (it.x1 <= x0 + 1 && x0 - it.x1 <= 16) || (it.x0 >= x1 - 1 && it.x0 - x1 <= 16);
      if (near && Math.abs(it.y1 - guess) <= body * 0.65 && (!best || Math.abs(it.y1 - guess) < Math.abs(best.y1 - guess))) best = it;
    }
    return best ? best.y1 : guess;
  };

  /* ---- fractions with a rule ---- */
  for (const R of rules) {
    if (radicalRules.has(R) || consumed.has(R)) continue;
    const cyR = (R.b.y0 + R.b.y1) / 2;
    const cand = live_().filter((it) => { const [a, b] = inkX(it); return (a + b) / 2 >= R.b.x0 - 1.5 && (a + b) / 2 <= R.b.x1 + 1.5; });
    const aboveAll = cand.filter((it) => it.y1 <= cyR + 0.15 * body && it.y1 >= cyR - 1.35 * body);
    const belowAll = cand.filter((it) => it.y1 > cyR + 0.15 * body && it.y1 <= cyR + 1.45 * body && it.y0 >= cyR - 0.3 * body);
    if (!aboveAll.length || !belowAll.length) {
      if (aboveAll.length || belowAll.length) {
        // a short rule with words on one side only: not a fraction, but say so if it looks like one
        const side = aboveAll.length ? aboveAll : belowAll;
        const w = Math.max(...side.map((i) => i.x1)) - Math.min(...side.map((i) => i.x0));
        if (Math.abs(w - (R.b.x1 - R.b.x0)) <= 3 && side.every((i) => i.fs < body * 0.97)) uncertain.push({ x0: R.b.x0, y0: cyR - body, x1: R.b.x1, y1: cyR + body });
      }
      continue;
    }
    const rowOf = (list, dir) => {
      const maxFs = Math.max(...list.map((i) => i.fs));
      const mb = median(list.filter((i) => i.fs >= maxFs * 0.98).map((i) => i.y1));
      const fsm = maxFs;
      return { mb, fsm, items: list.filter((i) => i.y1 >= mb - 0.75 * fsm && i.y1 <= mb + 0.45 * fsm), all: list, dir };
    };
    const num = rowOf(aboveAll, 'up'), den = rowOf(belowAll, 'down');
    const gapN = cyR - num.mb, gapD = Math.min(...den.items.map((i) => i.y1 - i.fs * 0.85)) - cyR;
    if (gapN < 0.05 * num.fsm || gapN > 1.0 * num.fsm || gapD < -0.25 * den.fsm || gapD > 1.0 * den.fsm) continue;
    let unsure = num.items.length < aboveAll.length || den.items.length < belowAll.length;
    const span = (list) => ({ x0: Math.min(...list.map((i) => inkX(i)[0])), x1: Math.max(...list.map((i) => inkX(i)[1])) });
    const sn = span(num.items), sd = span(den.items);
    if (sn.x0 < R.b.x0 - 4 || sn.x1 > R.b.x1 + 4 || sd.x0 < R.b.x0 - 4 || sd.x1 > R.b.x1 + 4) unsure = true;
    const used = new Set([...num.items, ...den.items]);
    const tex = `\\frac{${mathJoin(num.items)}}{${mathJoin(den.items)}}`;
    const y1 = baselineNear(R.b.x0, R.b.x1, cyR + 0.3 * body, used);
    const x0 = Math.min(R.b.x0, sn.x0, sd.x0), x1 = Math.max(R.b.x1, sn.x1, sd.x1);
    const top = Math.min(...num.items.map((i) => i.y0)), bot = Math.max(...den.items.map((i) => i.y1));
    const synth = mk(tex, x0, x1, y1, body, { y0: top, y1: bot }, unsure);
    live = live.filter((i) => !used.has(i)); live.push(synth);
    consumed.add(R); fractions++;
    if (unsure) uncertain.push({ x0, y0: top, x1, y1: bot });
  }

  /* ---- radicals: the glyph, then a rule over what it covers ---- */
  for (const R of rules) {
    if (!radicalRules.has(R) || consumed.has(R)) continue;
    const S = rootOf(R);
    if (!S) continue;
    const cyR = (R.b.y0 + R.b.y1) / 2;
    // text that begins before the rule's end but runs on is cut where the rule ends
    for (const it of [...live_()]) {
      if (it.x0 >= R.b.x0 - 1 && it.x0 < R.b.x1 - 1 && it.x1 > R.b.x1 + 1.5 && it.y1 > cyR && it.y1 <= cyR + 2.2 * body) {
        const parts = splitAtX(it, R.b.x1);
        if (parts) { const k = live.indexOf(it); live.splice(k, 1, parts[0], parts[1]); }
      }
    }
    const below = live_().filter((it) => it !== S && it.x0 >= R.b.x0 - 1.2 && it.x1 <= R.b.x1 + 1.5 && it.y1 > cyR + 0.2 * body && it.y1 <= cyR + 2.2 * body);
    if (!below.length) { uncertain.push({ x0: S.x0, y0: cyR - body, x1: R.b.x1, y1: cyR + body }); continue; }
    const maxFs = Math.max(...below.map((i) => i.fs));
    const mb = Math.min(...below.filter((i) => i.fs >= maxFs * 0.9).map((i) => i.y1));
    const covered = below.filter((i) => i.y1 >= mb - 0.9 * maxFs && i.y1 <= mb + 0.5 * maxFs);
    const used = new Set(covered);
    const tex = `\\sqrt{${mathJoin(covered)}}`;
    const x0 = Math.min(S.x0, ...covered.map((i) => i.x0)), x1 = Math.max(R.b.x1, ...covered.map((i) => i.x1));
    const unsure = covered.some((i) => i.uncertain);
    // a longer run that ends in the root sign keeps what comes before it
    let before = null;
    if (S.s.trim() !== '√') {
      const k = S.s.lastIndexOf('√');
      const parts = splitAtChar(S, k);
      before = parts[0];
      used.add(S);
    } else used.add(S);
    const ext = { y0: Math.min(R.b.y0, ...covered.map((i) => (i.ext ? i.ext.y0 : i.y0))), y1: Math.max(...covered.map((i) => (i.ext ? i.ext.y1 : i.y1))) };
    const synth = mk(tex, before ? S.x0 + (before.x1 - before.x0) : S.x0, x1, mb, Math.max(body, S.fs), ext, unsure);
    live = live.filter((i) => !used.has(i));
    if (before) live.push(before);
    live.push(synth);
    consumed.add(R); radicals++;
    if (unsure) uncertain.push({ x0, y0: ext.y0, x1, y1: ext.y1 });
  }

  /* ---- stacked runs with no rule: reported as uncertain ---- */
  {
    const small = live_().filter((i) => !i.math && i.fs <= body * 0.97 && i.s.trim().length <= 14);
    const taken = new Set();
    for (const A of small) {
      if (taken.has(A)) continue;
      const B = small.find((b) => b !== A && !taken.has(b)
        && b.y0 - A.y1 >= 0.1 * A.fs && b.y0 - A.y1 <= 1.0 * A.fs
        && Math.abs(cx(A) - cx(b)) <= Math.max(1.5, 0.15 * Math.max(A.x1 - A.x0, b.x1 - b.x0))
        && Math.min(A.x1, b.x1) - Math.max(A.x0, b.x0) >= 0.5 * Math.min(A.x1 - A.x0, b.x1 - b.x0));
      if (!B) continue;
      // labels of a drawing ("1/4", "3/4" on a chart) are not fractions
      const nearDrawing = [...shapes, ...lines].some((g) => g.x1 >= Math.min(A.x0, B.x0) - 8 && g.x0 <= Math.max(A.x1, B.x1) + 8 && g.y1 >= A.y0 - 8 && g.y0 <= B.y1 + 8 && Math.max(g.x1 - g.x0, g.y1 - g.y0) >= 6);
      if (nearDrawing) continue;
      const nb = live_().find((m) => !m.math && m.fs > A.fs / 0.97 && ((Math.abs(m.x1 - Math.min(A.x0, B.x0)) <= 6) || (Math.abs(m.x0 - Math.max(A.x1, B.x1)) <= 6))
        && A.y1 < m.y1 - 0.15 * A.fs && B.y1 > m.y1 + 0.3 * A.fs);
      if (!nb) continue;
      taken.add(A); taken.add(B);
      const x0 = Math.min(A.x0, B.x0), x1 = Math.max(A.x1, B.x1);
      const synth = mk(`\\frac{${mathJoin([A])}}{${mathJoin([B])}}`, x0, x1, nb.y1, body, { y0: A.y0, y1: B.y1 }, true);
      live = live.filter((i) => i !== A && i !== B); live.push(synth);
      uncertain.push({ x0, y0: A.y0, x1, y1: B.y1 }); fractions++;
    }
  }

  const keep = (arr, from) => arr.filter((o) => ![...consumed].some((r) => r.from === from && r.obj === o));
  return {
    page: { ...page, items: live, lines: keep(lines, 'lines'), shapes: keep(shapes, 'shapes'), uncertain },
    uncertain, fractions, radicals,
  };
}
