/**
 * desk/option-marks.js — what a pen stroke over the answer options means.
 *
 * A closed loop round an option PICKS it; a fairly straight stroke through an
 * option CROSSES it out. The thresholds are the ones in the accepted design
 * (Solve-Math), copied as they are.
 *
 * This runs once, on pointer-up, and only for a stroke whose box touches the
 * options (CLAUDE.md rule 4: nothing is added to the stroke path while he is
 * drawing). It reads the points, never changes them, and never touches the DOM.
 */

/**
 * @typedef {{x: number, y: number}} Pt
 * @typedef {{l: string, x: number, y: number, w: number, h: number}} OptRect
 *   An option's box in the same coordinates as the points.
 */

/** Bounding box of a stroke and its length. @param {Pt[]} pts */
export function strokeBox(pts) {
  let len = 0, minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  pts.forEach((p, i) => {
    if (i) len += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
    minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x);
    miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y);
  });
  return { minx, miny, maxx, maxy, len };
}

/**
 * Does the stroke's box touch the box that holds all the options? The cheap
 * gate: anything that fails it is never looked at again.
 * @param {Pt[]} pts
 * @param {{x: number, y: number, w: number, h: number}|null} area
 * @returns {boolean}
 */
export function touchesArea(pts, area) {
  if (!area || !pts.length) return false;
  const b = strokeBox(pts);
  return b.maxx >= area.x && b.minx <= area.x + area.w && b.maxy >= area.y && b.miny <= area.y + area.h;
}

/** The box round all option boxes, or null. @param {OptRect[]} rects */
export function areaOf(rects) {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w)), y2 = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

/**
 * @param {Pt[]} pts
 * @param {OptRect[]} rects
 * @returns {{l: string, kind: 'circle'|'slash'}|null}
 */
export function classify(pts, rects) {
  if (pts.length < 4) return null;
  const { minx, miny, maxx, maxy, len } = strokeBox(pts);
  const bw = maxx - minx, bh = maxy - miny, big = Math.max(bw, bh);
  if (big < 18) return null;
  const a = pts[0], z = pts[pts.length - 1], gap = Math.hypot(a.x - z.x, a.y - z.y);
  const closed = gap < big * 0.45 && len > (bw + bh) * 1.4;
  let best = null, bestScore = 0;
  rects.forEach((rc) => {
    const ix = Math.max(0, Math.min(maxx, rc.x + rc.w) - Math.max(minx, rc.x));
    const iy = Math.max(0, Math.min(maxy, rc.y + rc.h) - Math.max(miny, rc.y));
    const cov = (ix * iy) / (rc.w * rc.h);
    if (closed) {
      const cx = rc.x + rc.w / 2, cy = rc.y + rc.h / 2;
      const inside = cx > minx && cx < maxx && cy > miny && cy < maxy;
      const tooBig = bw > rc.w * 2.2;
      if (inside && !tooBig && cov > bestScore) { best = { l: rc.l, kind: 'circle' }; bestScore = cov; }
    }
  });
  if (best) return best;
  const chord = Math.hypot(z.x - a.x, z.y - a.y);
  if (closed || chord / len < 0.7) return null;
  const dense = [];
  pts.forEach((p, i) => {
    if (!i) { dense.push(p); return; }
    const q = pts[i - 1], d = Math.hypot(p.x - q.x, p.y - q.y), n = Math.max(1, Math.ceil(d / 3));
    for (let t = 1; t <= n; t++) dense.push({ x: q.x + (p.x - q.x) * t / n, y: q.y + (p.y - q.y) * t / n });
  });
  const step = len / Math.max(1, dense.length - 1);
  rects.forEach((rc) => {
    const pad = 6; let inside = 0;
    dense.forEach((p) => { if (p.x > rc.x - pad && p.x < rc.x + rc.w + pad && p.y > rc.y - pad && p.y < rc.y + rc.h + pad) inside += step; });
    if (inside >= rc.w * 0.35 && inside >= len * 0.3 && inside > bestScore) { best = { l: rc.l, kind: 'slash' }; bestScore = inside; }
  });
  return best;
}

/** Adaptive layout: a row when every option is short, else stacked rows. @param {string[]} values */
export function stacked(values) {
  return values.some((v) => String(v).length > 9);
}
