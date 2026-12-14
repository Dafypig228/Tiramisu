/**
 * desk/pdf/budget.js — how big a page's canvas may be, and which pages get one. Pure.
 *
 * ARCHITECTURE.md situation 8: "Safari doesn't run out of memory". Safari on iPad
 * kills a tab that holds too many pixels, so:
 *
 *   - a canvas is capped at 5,242,880 pixels on iOS / iPadOS (the cap pdf.js's own
 *     viewer uses there) and 16,777,216 (4096 x 4096) elsewhere;
 *   - a page bigger than the cap is drawn whole at a lower scale (blurry but
 *     there), and the part of it that is on the screen is drawn again sharp on a
 *     second, smaller canvas (the "detail"), which is dropped when the zoom changes;
 *   - only the pages in or near the view have a canvas at all, and at most about
 *     two screens' worth are kept; the rest are released.
 */

export const IOS_MAX_PIXELS = 5242880;
export const DESKTOP_MAX_PIXELS = 16777216;

/** @param {{ userAgent?: string, platform?: string, maxTouchPoints?: number }} nav  navigator, or a stand-in */
export function isIOS(nav) {
  if (!nav) return false;
  return /iPad|iPhone|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && (nav.maxTouchPoints || 0) > 1);
}

/** @param {boolean} ios */
export const maxPixels = (ios) => (ios ? IOS_MAX_PIXELS : DESKTOP_MAX_PIXELS);

/**
 * A whole page: at the device's scale if that fits the cap, else the largest scale that does.
 * @param {{ w: number, h: number, dpr: number, max: number }} o  page size in CSS pixels
 * @returns {{ scale: number, cw: number, ch: number, capped: boolean }}  scale: canvas pixels per CSS pixel
 */
export function planBase({ w, h, dpr, max }) {
  const need = w * dpr * h * dpr;
  const scale = need <= max ? dpr : dpr * Math.sqrt(max / need);
  const cw = Math.max(1, Math.floor(w * scale)), ch = Math.max(1, Math.floor(h * scale));
  return { scale, cw, ch, capped: scale < dpr * 0.999 };
}

/**
 * The part of a page that is on the screen, for a canvas of its own.
 * Falls back to the whole page when the whole page fits the cap.
 * @param {{ page: {x:number,y:number,w:number,h:number}, vw: number, vh: number, margin?: number, dpr: number, max: number }} o
 *   page: where it is on the screen, in CSS pixels
 * @returns {{ full: boolean, fx0: number, fy0: number, fx1: number, fy1: number, scale: number, cw: number, ch: number } | null}
 *   the region is in fractions of the page; null when none of the page is in view
 */
export function planRegion({ page, vw, vh, margin = 0.25, dpr, max }) {
  const whole = planBase({ w: page.w, h: page.h, dpr, max });
  if (!whole.capped) return { full: true, fx0: 0, fy0: 0, fx1: 1, fy1: 1, scale: whole.scale, cw: whole.cw, ch: whole.ch };
  const mx = vw * margin, my = vh * margin;
  const x0 = Math.max(page.x, -mx), x1 = Math.min(page.x + page.w, vw + mx);
  const y0 = Math.max(page.y, -my), y1 = Math.min(page.y + page.h, vh + my);
  if (x1 <= x0 || y1 <= y0) return null;
  const rw = x1 - x0, rh = y1 - y0;
  const scale = Math.min(dpr, Math.sqrt(max / (rw * dpr * rh * dpr)) * dpr);
  return {
    full: false,
    fx0: (x0 - page.x) / page.w, fy0: (y0 - page.y) / page.h, fx1: (x1 - page.x) / page.w, fy1: (y1 - page.y) / page.h,
    scale, cw: Math.max(1, Math.floor(rw * scale)), ch: Math.max(1, Math.floor(rh * scale)),
  };
}

/**
 * Which pages get a canvas, which are let go.
 * A page is wanted when any of it is within `margin` of the window (one window
 * height above and below by default). Nearest first, at most `keep` of them.
 * @param {{ items: {i:number,y:number,h:number}[], vh: number, margin?: number, keep: number, have: Iterable<number> }} o
 * @returns {{ want: number[], drop: number[], visible: number[] }}
 */
export function wantedPages({ items, vh, margin = vh, keep, have }) {
  const scored = [];
  const visible = [];
  for (const it of items) {
    const above = -(it.y + it.h), below = it.y - vh;      // > 0 when fully off that edge
    const away = Math.max(above, below, 0);
    if (away === 0) visible.push(it.i);
    if (away <= margin) scored.push({ i: it.i, away, mid: Math.abs(it.y + it.h / 2 - vh / 2) });
  }
  scored.sort((a, b) => a.away - b.away || a.mid - b.mid);
  const want = scored.slice(0, Math.max(keep, visible.length)).map((s) => s.i);
  const keepSet = new Set(want);
  const drop = [...have].filter((i) => !keepSet.has(i));
  return { want, drop, visible };
}

/** How many canvases to keep: about two screens, and never fewer than a few. */
export const keepCount = (rows, cols) => Math.max(4, rows * cols * 2);
