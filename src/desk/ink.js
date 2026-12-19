/**
 * desk/ink.js — the parts of freehand ink that do not depend on where the ink is.
 *
 * A stroke is `{ color, width, alpha, points: [{x, y}, ...] }`. The board draws
 * it in world units under the camera; a PDF page draws the same stroke in page
 * fractions scaled to the page on screen (desk/pdf). Both paint it with
 * `paintStroke`, and both decide "that was a scratch-out" with `scribbleBox`,
 * so the pen feels the same on a question and on a page, and scribble erase
 * (GOD TIER, CLAUDE.md rule 4) has one definition.
 *
 * Pure: a canvas context or numbers in, drawing or numbers out. Nothing here
 * is allowed to grow work on the stroke path: `paintStroke` is what the board
 * already did for every stroke on every move, moved here unchanged.
 *
 * Moved out of app.js (renderBoard, scribbleTargets) with no change to either.
 */

/**
 * Paint one pen or highlighter stroke: quadratic curves through the midpoints.
 * With the defaults it is exactly what the board always drew. A PDF page passes
 * the page's pixel size as (sx, sy) because its points are fractions, and `wk`
 * to scale the pen width with the page.
 * @param {CanvasRenderingContext2D} c
 * @param {{color:string, width:number, alpha?:number, points:{x:number,y:number}[]}} o
 * @param {number} [sx] @param {number} [sy] @param {number} [wk]
 */
export function paintStroke(c, o, sx = 1, sy = 1, wk = 1) {
  const P = o.points;
  if (P.length < 2) return;
  c.strokeStyle = o.color; c.lineWidth = o.width * wk; c.lineCap = 'round'; c.lineJoin = 'round'; c.globalAlpha = o.alpha || 1;
  c.beginPath(); c.moveTo(P[0].x * sx, P[0].y * sy);
  for (let i = 1; i < P.length - 1; i++) c.quadraticCurveTo(P[i].x * sx, P[i].y * sy, (P[i].x + P[i + 1].x) / 2 * sx, (P[i].y + P[i + 1].y) / 2 * sy);
  c.lineTo(P[P.length - 1].x * sx, P[P.length - 1].y * sy); c.stroke();
}

/** Turns along one axis that each cover more than `share` of that axis' span. */
function turns(P, ax, span, share) {
  let flips = 0, dir = 0, legStart = P[0][ax];
  for (let i = 1; i < P.length; i++) {
    const d = Math.sign(P[i][ax] - P[i - 1][ax]); if (!d) continue;
    if (dir && d !== dir && Math.abs(P[i - 1][ax] - legStart) > span * share) { flips++; legStart = P[i - 1][ax]; }
    if (!dir || d !== dir) dir = d;
  }
  return flips;
}

/**
 * Was this stroke a scratch-out? If so, the box it scratched over (padded by
 * 1.5 pen widths), else null. Four shapes count, all measured against his own
 * handwriting (no digit stroke of his passes any of them):
 *   1. back and forth along its long side: a path 3.2x its size, five turns (the original rule);
 *   2. back and forth along its short side (a quick scratch that drifts down a tall digit): the same;
 *   3. a small tangle of loops: a path 4.5x its size and three turns either way. Digits top out
 *      near 3.5x, an 8 included;
 *   4. a zigzag that travels along a long line: six turns across it, each over most of its height.
 * @param {{x:number,y:number}[]} P  the stroke's points
 * @param {number} width  pen width, in the same units as the points
 * @param {number} z  zoom: the size gates are in screen pixels, `10 / z` in the points' units
 * @returns {{x0:number,y0:number,x1:number,y1:number}|null}
 */
export function scribbleBox(P, width, z = 1) {
  if (!P || P.length < 10) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, L = 0;
  P.forEach((p, i) => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); if (i) L += Math.hypot(p.x - P[i - 1].x, p.y - P[i - 1].y); });
  const w = x1 - x0, h = y1 - y0, ext = Math.max(w, h), long = w >= h ? 'x' : 'y', short = long === 'x' ? 'y' : 'x';
  const spanL = ext, spanS = Math.min(w, h), u = 1 / z;
  if (ext < 10 * u) return null;
  const pad = (width || 3) * 1.5, out = { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
  const dense = L >= 3.2 * ext;
  if (dense && ext >= 18 * u && P.length >= 12 && turns(P, long, spanL, 0.25) >= 5) return out;      // 1
  if (dense && spanS >= 10 * u && turns(P, short, spanS, 0.4) >= 5) return out;                         // 2
  if (L >= 4.5 * ext && ext >= 14 * u && Math.max(turns(P, 'x', w, 0.4), turns(P, 'y', h, 0.4)) >= 3) return out;   // 3
  if (spanS >= 8 * u && spanS < ext && L > 1.2 * ext && turns(P, short, spanS, 0.4) >= 6) return out;  // 4
  return null;
}

/**
 * Is this stroke under the scratch? At least 60% of its points inside the box.
 * @param {{x:number,y:number}[]} pts
 * @param {{x0:number,y0:number,x1:number,y1:number}} b
 */
export function mostlyInside(pts, b) {
  if (!pts || !pts.length) return false;
  let n = 0;
  for (const p of pts) if (p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1) n++;
  return n / pts.length >= 0.6;
}

/**
 * A sweep: crossing a line out with two or three big strokes back and forth along it, the way
 * people strike through a word on paper. Not dense enough for scribbleBox, so it only counts when
 * it lands on ink: the caller erases the strokes it crosses at least twice (crossCount) and
 * nothing else; a sweep over empty board stays as ink.
 * Shape: lying flat, 100 px or wider and at least 1.5x as wide as it is tall (bigger and flatter
 * than any digit; a vertical line is scratched out with scribbleBox's shapes instead), at least two turns along its long side, each leg over a quarter of its length, and a
 * path at least 1.8x its size (so a plain line or an arc is never one).
 * @returns {{x0:number,y0:number,x1:number,y1:number}|null} its box, padded like scribbleBox's
 */
export function sweepBox(P, width, z = 1) {
  if (!P || P.length < 6) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, L = 0;
  P.forEach((p, i) => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); if (i) L += Math.hypot(p.x - P[i - 1].x, p.y - P[i - 1].y); });
  const w = x1 - x0, h = y1 - y0;
  // lying flat (as wide as 1.5x its height): every digit, his 4 written down-up-down included, is taller than wide
  if (w < 100 / z || w < 1.5 * h) return null;
  // there and back once is enough when it is long and flat (a strike through a word); otherwise two turns
  const once = w >= 3 * h && L >= 1.6 * w && turns(P, 'x', w, 0.5) >= 1;
  if (!once && (L < 1.8 * w || turns(P, 'x', w, 0.25) < 2)) return null;
  const pad = (width || 3) * 1.5;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

/**
 * Is this stroke what a sweep strikes through? Only a line-like stroke (at least 2.5x as long as
 * it is wide, 60 px or longer) lying the same way as the sweep, a quarter or more of it inside the
 * sweep's box, and with the sweep on both sides of it. Digits are never targets here: scratching a
 * digit out is scribbleBox's job, so a digit written next to another one can never erase it.
 * @param {{x:number,y:number}[]} scr  the sweep's points   @param {{x:number,y:number}[]} pts  the stroke's
 * @param {{x0:number,y0:number,x1:number,y1:number}} b  sweepBox's box   @param {number} z  zoom
 */
export function sweepHits(scr, pts, b, z = 1) {
  if (!pts || pts.length < 1) return false;
  // a word (or any small marks) it strikes through: the sweep crosses the stroke, and the stroke sits inside the sweep's length
  { let sx0 = Infinity, sx1 = -Infinity; for (const p of pts) { sx0 = Math.min(sx0, p.x); sx1 = Math.max(sx1, p.x); }
    const mid = (sx0 + sx1) / 2;
    const flat = b.x1 - b.x0 >= 3 * (b.y1 - b.y0);   // a strike through writing is long and flat; a big 2 is not
    if (flat && pts.length > 1 && mid >= b.x0 && mid <= b.x1 && crossCount(scr, pts) >= 1) return true; }
  if (pts.length < 2) return false;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, inside = 0;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); if (p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1) inside++; }
  const w = x1 - x0, h = y1 - y0, lg = Math.max(w, h), sh = Math.min(w, h);
  if (lg < 60 / z || lg < 2.5 * sh || inside < 0.25 * pts.length) return false;
  if ((w >= h) !== (b.x1 - b.x0 >= b.y1 - b.y0)) return false;
  // it has to go over the line: parts of the sweep both above and below it (a stroke that only
  // touches the line from one side, like a digit sitting on a fraction bar, is not striking it out)
  const sorted = pts.slice().sort((p, q) => p.x - q.x), gap = 4 / z;
  const lineY = (x) => { let lo = 0, hi = sorted.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sorted[m].x < x) lo = m; else hi = m; } return Math.abs(sorted[lo].x - x) < Math.abs(sorted[hi].x - x) ? sorted[lo].y : sorted[hi].y; };
  let above = false, below = false;
  for (const p of scr) { if (p.x < x0 || p.x > x1) continue; const d = p.y - lineY(p.x); if (d < -gap) above = true; else if (d > gap) below = true; if (above && below) return true; }
  return false;
}

/** How many times the polyline `a` crosses the polyline `b`. */
export function crossCount(a, b) {
  const cr = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  let n = 0;
  for (let i = 1; i < a.length; i++) {
    const p1 = a[i - 1], p2 = a[i];
    for (let j = 1; j < b.length; j++) {
      const q1 = b[j - 1], q2 = b[j];
      if (Math.max(p1.x, p2.x) < Math.min(q1.x, q2.x) || Math.max(q1.x, q2.x) < Math.min(p1.x, p2.x)) continue;
      if (Math.max(p1.y, p2.y) < Math.min(q1.y, q2.y) || Math.max(q1.y, q2.y) < Math.min(p1.y, p2.y)) continue;
      const d1 = cr(q1, q2, p1), d2 = cr(q1, q2, p2), d3 = cr(p1, p2, q1), d4 = cr(p1, p2, q2);
      if ((d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0)) n++;
    }
  }
  return n;
}

/**
 * Does a scratch hit this stroke even though most of the stroke is outside it? A small scratch
 * over part of a long line (a fraction bar, an underline, a long arrow) leaves most of the line
 * outside the box, so "60% inside" misses it. It hits when the scratch crosses the stroke twice or
 * more (back and forth across it), or the stroke runs through the box for at least half its long side
 * (a scratch along the line).
 * @param {{x:number,y:number}[]} scr  the scratch's points
 * @param {{x:number,y:number}[]} pts  the stroke's points
 * @param {{x0:number,y0:number,x1:number,y1:number}} b  the box from scribbleBox
 */
export function scratchHits(scr, pts, b) {
  if (!pts || pts.length < 2) return false;
  const inb = (p) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
  let len = 0;
  for (let i = 1; i < pts.length; i++) if (inb(pts[i - 1]) && inb(pts[i])) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (len >= 0.5 * Math.max(b.x1 - b.x0, b.y1 - b.y0)) return true;
  const cr = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  let n = 0;
  for (let i = 1; i < scr.length; i++) {
    const p1 = scr[i - 1], p2 = scr[i];
    for (let j = 1; j < pts.length; j++) {
      const q1 = pts[j - 1], q2 = pts[j];
      if (Math.max(p1.x, p2.x) < Math.min(q1.x, q2.x) || Math.max(q1.x, q2.x) < Math.min(p1.x, p2.x)) continue;
      if (Math.max(p1.y, p2.y) < Math.min(q1.y, q2.y) || Math.max(q1.y, q2.y) < Math.min(p1.y, p2.y)) continue;
      const d1 = cr(q1, q2, p1), d2 = cr(q1, q2, p2), d3 = cr(p1, p2, q1), d4 = cr(p1, p2, q2);
      if ((d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0) && ++n >= 2) return true;
    }
  }
  return false;
}

/**
 * Is the point within `tol` of any point of the stroke? What the eraser asks.
 * @param {{x:number,y:number}[]} pts @param {number} x @param {number} y @param {number} tol
 * @param {number} [sx] @param {number} [sy]  scale the stroke's points first (page fractions to pixels)
 */
export function strokeNear(pts, x, y, tol, sx = 1, sy = 1) {
  for (const p of pts) if (Math.hypot(p.x * sx - x, p.y * sy - y) < tol) return true;
  return false;
}
