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

/**
 * Was this stroke a scratch-out? If so, the box it scratched over (padded by
 * 1.5 pen widths), else null. Needs at least 12 points, a path at least 3.2
 * times its own extent, and five turns along its long axis.
 * @param {{x:number,y:number}[]} P  the stroke's points
 * @param {number} width  pen width, in the same units as the points
 * @param {number} z  zoom: the size gates are in screen pixels, `18 / z` in the points' units
 * @returns {{x0:number,y0:number,x1:number,y1:number}|null}
 */
export function scribbleBox(P, width, z = 1) {
  if (!P || P.length < 12) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, L = 0;
  P.forEach((p, i) => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); if (i) L += Math.hypot(p.x - P[i - 1].x, p.y - P[i - 1].y); });
  const w = x1 - x0, h = y1 - y0, ext = Math.max(w, h);
  if (ext < 18 / z || L < 3.2 * ext) return null;
  const ax = w >= h ? 'x' : 'y', span = ax === 'x' ? w : h, minLeg = span * 0.25;
  let flips = 0, dir = 0, legStart = P[0][ax];
  for (let i = 1; i < P.length; i++) {
    const d = Math.sign(P[i][ax] - P[i - 1][ax]); if (!d) continue;
    if (dir && d !== dir && Math.abs(P[i - 1][ax] - legStart) > minLeg) { flips++; legStart = P[i - 1][ax]; }
    if (!dir || d !== dir) dir = d;
  }
  if (flips < 5) return null; // a scratch-out goes back and forth at least three times
  const pad = (width || 3) * 1.5;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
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
 * Is the point within `tol` of any point of the stroke? What the eraser asks.
 * @param {{x:number,y:number}[]} pts @param {number} x @param {number} y @param {number} tol
 * @param {number} [sx] @param {number} [sy]  scale the stroke's points first (page fractions to pixels)
 */
export function strokeNear(pts, x, y, tol, sx = 1, sy = 1) {
  for (const p of pts) if (Math.hypot(p.x * sx - x, p.y * sy - y) < tol) return true;
  return false;
}
