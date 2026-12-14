/**
 * desk/pdf/layout.js — where the pages of a paper go on the screen. Pure.
 *
 * The accepted design is PDF-Desk.dc.html. A paper is shown as a grid of
 * `rows x cols` pages, in one of two layouts:
 *
 *   infinite  all the rows in one scrolling column; the wheel, a swipe or a
 *             drag moves the view, pages are the size the grid asks for
 *   pages     one screen at a time (rows x cols pages); the arrows, the wheel
 *             and a swipe flip screens, and the pages are sized so that the
 *             whole screen fits
 *
 * Zoom multiplies the page width in both. Everything here is numbers in, numbers
 * out, so tools/check_desk.mjs can run it in Node; desk.js only draws it.
 *
 * Coordinates:
 *   - a page is `w` wide and `base = w * aspect` tall. Positions inside a page
 *     are fractions: x of the width, y of `base`.
 *   - a "split" is room opened inside a page (MarginNote style): `{ id, at, h }`,
 *     `at` is where in the page's own content (0..1 of `base`) the room opens and
 *     `h` is how much room, as a fraction of `base`. The page gets taller by `h`
 *     and what was below `at` moves down. Positions on the screen are in
 *     "display" fractions (content plus the room above it); positions stored with
 *     ink are in content fractions, or relative to a split.
 */

export const GAP_X = 40;      // between columns: the key tabs and the room handles live here
export const GAP_Y = 22;      // between rows
export const PAD = { top: 86, bottom: 96, left: 56, right: 40 };   // the pills float over these
export const DEFAULT_ASPECT = 1.414;
export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 5;
export const MAX_ROWS = 4;
export const MAX_COLS = 5;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ splits */

/** @typedef {{ id: string, at: number, h: number }} Split */

/** Splits of one page, top to bottom (a copy). @param {Split[]} [list] @returns {Split[]} */
export function sortSplits(list) {
  return (list || []).filter((s) => s && s.h > 0).map((s) => s).sort((a, b) => a.at - b.at);
}

/** How much taller the splits make a page, as a fraction of `base`. */
export function splitSum(list) {
  let t = 0;
  for (const s of list || []) if (s && s.h > 0) t += s.h;
  return t;
}

/**
 * Where content at fraction `fy` of the page is shown, as a display fraction.
 * Content at exactly `at` is below the room.
 * @param {Split[]} list @param {number} fy
 */
export function contentToDisplay(list, fy) {
  let d = fy;
  for (const s of list || []) if (s && s.h > 0 && s.at <= fy) d += s.h;
  return d;
}

/**
 * Where a split's room begins, as a display fraction.
 * @param {Split[]} list sorted @param {string} id
 */
export function splitTop(list, id) {
  let before = 0;
  for (const s of sortSplits(list)) {
    if (s.id === id) return s.at + before;
    before += s.h;
  }
  return NaN;
}

/**
 * What is at display fraction `dy`: the page's content (and where in it), or the
 * room of one split (and how far down in it). Above the page and below it, the
 * nearest edge of the content.
 * @param {Split[]} list
 * @param {number} dy
 * @returns {{ zone: 'content', y: number } | { zone: 'split', id: string, y: number }}
 */
export function displayToContent(list, dy) {
  let before = 0;
  for (const s of sortSplits(list)) {
    const top = s.at + before;
    if (dy < top) return { zone: 'content', y: dy - before };
    if (dy < top + s.h) return { zone: 'split', id: s.id, y: dy - top };
    before += s.h;
  }
  return { zone: 'content', y: dy - before };
}

/* ------------------------------------------------------------------ the fit */

/**
 * The page width at which `rows x cols` pages fit the area.
 * @param {{ areaW: number, areaH: number, rowAspects: number[], cols: number, gapX?: number, gapY?: number }} o
 *   rowAspects: for each row of the grid, how tall its tallest page is, in page widths
 */
export function fitPageWidth(o) {
  const gx = o.gapX ?? GAP_X, gy = o.gapY ?? GAP_Y, rows = o.rowAspects.length;
  const byW = (o.areaW - (o.cols - 1) * gx) / o.cols;
  const sum = o.rowAspects.reduce((a, b) => a + b, 0) || 1;
  const byH = (o.areaH - (rows - 1) * gy) / sum;
  return Math.max(20, Math.min(byW, byH));
}

/** Height of a page, in page widths, with its splits. */
export const pageAspect = (aspect, splits) => aspect * (1 + splitSum(splits));

/**
 * Where a block of content of the given size starts on one axis: centred when it
 * fits the area, else scrolled (and the scroll is kept inside the block).
 * @returns {{ start: number, scroll: number, max: number }}
 */
export function placeAxis(content, area, areaStart, scroll) {
  if (content <= area) return { start: areaStart + (area - content) / 2, scroll: 0, max: 0 };
  const max = content - area, s = clamp(scroll || 0, 0, max);
  return { start: areaStart - s, scroll: s, max };
}

/**
 * @typedef {Object} ViewState
 * @property {'infinite'|'pages'} mode
 * @property {number} n            pages in the paper
 * @property {number[]} aspects    page height / width, per page (index 0 = page 1)
 * @property {Object<number, Split[]>} splits   by page index
 * @property {number} rows @property {number} cols
 * @property {number} vw @property {number} vh   the window
 * @property {number} zoom         1 = the page width the grid asks for
 * @property {number} scrollX @property {number} scrollY
 * @property {number} screen       (pages mode) 0-based
 */

/** One screen holds this many pages. */
export const perScreen = (rows, cols) => rows * cols;
/** How many screens a paper has in pages mode. */
export const screenCount = (n, rows, cols) => Math.max(1, Math.ceil(n / (rows * cols)));

/**
 * Lay the paper out.
 * @param {ViewState} st
 * @returns {{
 *   w: number, items: {i:number, x:number, y:number, w:number, h:number, base:number}[],
 *   scrollX:number, scrollY:number, maxX:number, maxY:number, screen:number, screens:number,
 *   first:number, last:number, contentH:number, contentW:number
 * }}
 *   items[].h is the displayed height (with its splits), base the height without them;
 *   `first` and `last` are the 0-based pages the view starts and ends at.
 */
export function layoutView(st) {
  const { n, rows, cols, vw, vh } = st;
  const aspectOf = (i) => (st.aspects && st.aspects[i]) || DEFAULT_ASPECT;
  const spl = (i) => (st.splits && st.splits[i]) || [];
  const areaW = vw - PAD.left - PAD.right;
  const per = perScreen(rows, cols), screens = screenCount(n, rows, cols);
  const zoom = clamp(st.zoom || 1, ZOOM_MIN, ZOOM_MAX);
  const rowAspect = (r) => {   // tallest page of grid row r
    let m = 0;
    for (let c = 0; c < cols; c++) { const i = r * cols + c; if (i >= n) break; m = Math.max(m, pageAspect(aspectOf(i), spl(i))); }
    return m;
  };
  const ref = aspectOf(0);

  if (st.mode === 'pages') {
    const screen = clamp(st.screen || 0, 0, screens - 1);
    const r0 = Math.floor((screen * per) / cols);
    const ras = [];
    for (let k = 0; k < rows; k++) ras.push(rowAspect(r0 + k) || ref);
    const areaH = vh - PAD.top - PAD.bottom;
    const w = fitPageWidth({ areaW, areaH, rowAspects: ras, cols }) * zoom;
    const gw = cols * w + (cols - 1) * GAP_X;
    const gh = ras.reduce((a, b) => a + b, 0) * w + (rows - 1) * GAP_Y;
    const ax = placeAxis(gw, areaW, PAD.left, st.scrollX), ay = placeAxis(gh, areaH, PAD.top, st.scrollY);
    const items = [];
    let y = ay.start;
    for (let k = 0; k < rows; k++) {
      for (let c = 0; c < cols; c++) {
        const i = (r0 + k) * cols + c;
        if (i >= n) break;
        const a = aspectOf(i);
        items.push({ i, x: ax.start + c * (w + GAP_X), y, w, h: w * pageAspect(a, spl(i)), base: w * a });
      }
      y += ras[k] * w + GAP_Y;
    }
    const first = screen * per;
    return { w, items, scrollX: ax.scroll, scrollY: ay.scroll, maxX: ax.max, maxY: ay.max, screen, screens, first, last: Math.min(n, first + per) - 1, contentH: gh, contentW: gw };
  }

  // infinite: the width comes from the grid with no splits, so opening room never resizes the paper
  const areaH = vh - PAD.top - PAD.bottom;
  const w = fitPageWidth({ areaW, areaH, rowAspects: new Array(rows).fill(ref), cols }) * zoom;
  const gw = cols * w + (cols - 1) * GAP_X;
  const nRows = Math.ceil(n / cols);
  const ys = [], hs = [];
  let tot = PAD.top;
  for (let r = 0; r < nRows; r++) { ys.push(tot); const h = (rowAspect(r) || ref) * w; hs.push(h); tot += h + GAP_Y; }
  const contentH = tot - GAP_Y + PAD.bottom;
  const ax = placeAxis(gw, areaW, PAD.left, st.scrollX);
  const maxY = Math.max(0, contentH - vh), sy = clamp(st.scrollY || 0, 0, maxY);
  const items = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols), c = i % cols, a = aspectOf(i);
    items.push({ i, x: ax.start + c * (w + GAP_X), y: ys[r] - sy, w, h: w * pageAspect(a, spl(i)), base: w * a });
  }
  // first / last: the pages whose row crosses the line under the top pill, and the bottom of the window
  const line = PAD.top + 4;
  let first = 0, last = n - 1;
  for (let r = 0; r < nRows; r++) if (ys[r] - sy + hs[r] > line) { first = r * cols; break; }
  for (let r = nRows - 1; r >= 0; r--) if (ys[r] - sy < vh - PAD.bottom) { last = Math.min(n - 1, r * cols + cols - 1); break; }
  return { w, items, scrollX: ax.scroll, scrollY: sy, maxX: ax.max, maxY, screen: Math.floor(first / per), screens, first, last, contentH, contentW: gw };
}

/**
 * The scroll that brings page `i` (and `fd`, a display fraction down it) into view:
 * the spot lands `where` of the way down the free area (0 = at the top).
 */
export function scrollForPage(st, i, fd = 0, where = 0) {
  const probe = layoutView({ ...st, mode: 'infinite', scrollY: 0 });
  const it = probe.items[i];
  if (!it) return 0;
  return clamp(it.y + fd * it.base - PAD.top - where * (st.vh - PAD.top - PAD.bottom), 0, probe.maxY);
}

/**
 * The page and spot under a screen point (the nearest page when it is between them).
 * @returns {{ i: number, fx: number, fd: number, inside: boolean }|null}
 */
export function pointAt(view, sx, sy) {
  let best = null, bd = Infinity;
  for (const it of view.items) {
    const dx = sx < it.x ? it.x - sx : sx > it.x + it.w ? sx - it.x - it.w : 0;
    const dy = sy < it.y ? it.y - sy : sy > it.y + it.h ? sy - it.y - it.h : 0;
    const d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = it; }
  }
  if (!best) return null;
  return { i: best.i, fx: (sx - best.x) / best.w, fd: (sy - best.y) / best.base, inside: bd === 0 };
}

/** Where a page point is on the screen. @returns {{x:number,y:number}|null} */
export function screenOf(view, i, fx, fd) {
  const it = view.items.find((t) => t.i === i);
  return it ? { x: it.x + fx * it.w, y: it.y + fd * it.base } : null;
}

/**
 * Zoom, keeping the page point under (sx, sy) where it is. Returns the new
 * zoom and scroll; the caller lays out again with them.
 * @param {ViewState} st @param {number} newZoom @param {number} sx @param {number} sy
 */
export function zoomAround(st, newZoom, sx, sy) {
  const z = clamp(newZoom, ZOOM_MIN, ZOOM_MAX);
  const before = layoutView(st), a = pointAt(before, sx, sy);
  if (!a) return { zoom: z, scrollX: st.scrollX || 0, scrollY: st.scrollY || 0 };
  const s2 = { ...st, zoom: z };
  const after = layoutView(s2);
  const at = screenOf(after, a.i, a.fx, a.fd);
  if (!at) return { zoom: z, scrollX: after.scrollX, scrollY: after.scrollY };
  // a page point further down the screen than before means: scroll that much more
  const probe = layoutView({ ...s2, scrollX: after.scrollX + (at.x - sx), scrollY: after.scrollY + (at.y - sy) });
  return { zoom: z, scrollX: probe.scrollX, scrollY: probe.scrollY };
}

/** The grid picker's choice, as the first page stays in view. @returns {{screen:number, scrollY:number}} */
export function afterGridChange(st, rows, cols, first) {
  const s2 = { ...st, rows, cols, scrollX: 0 };
  return { screen: Math.floor(first / perScreen(rows, cols)), scrollY: scrollForPage({ ...s2, scrollY: 0 }, first, 0, 0) };
}

/** Which pages a screen flip or an arrow goes to. @returns {{screen:number, scrollY:number}} */
export function step(st, dir, view) {
  const per = perScreen(st.rows, st.cols);
  if (st.mode === 'pages') return { screen: clamp((view.screen) + dir, 0, view.screens - 1), scrollY: 0 };
  const to = clamp(view.first + dir * st.cols, 0, st.n - 1);
  return { screen: Math.floor(to / per), scrollY: scrollForPage(st, to, 0, 0) };
}

/** A label for "where am I". "p. 7-12 / 37" in pages mode, "p. 7 / 37" in infinite. */
export function whereLabel(view, mode, n) {
  const a = view.first + 1, b = view.last + 1;
  return mode === 'pages' && b > a ? `p. ${a}–${b} / ${n}` : `p. ${a} / ${n}`;
}

/**
 * The pieces of a page's content between its splits, each with where it is
 * shown. A page with no splits is one piece. Each piece is drawn (by pdf.js)
 * on a canvas of its own, so that the room between pieces is real room.
 * @param {Split[]} splits
 * @returns {{ key: string, c0: number, c1: number, d0: number }[]}  c0..c1 content fractions, d0 display fraction of the top
 */
export function pageTiles(splits) {
  const list = sortSplits(splits);
  const out = [];
  let c0 = 0, shift = 0;
  for (const s of list) {
    out.push({ key: `${c0.toFixed(4)}-${s.at.toFixed(4)}`, c0, c1: s.at, d0: c0 + shift });
    c0 = s.at; shift += s.h;
  }
  out.push({ key: `${c0.toFixed(4)}-1.0000`, c0, c1: 1, d0: c0 + shift });
  return out.filter((t) => t.c1 > t.c0);
}
