/**
 * desk/pdf/inkpage.js — ink on a PDF page: what is stored, and how it maps to the screen. Pure.
 *
 * Strokes keep the board's own shape (`{ id, own, type:'stroke', color, width,
 * alpha, points:[{x,y}] }`), so desk/ink.js paints and judges them with the
 * board's code. What differs is the coordinates (ARCHITECTURE.md D1, "location
 * is kept in the source's own coordinates"):
 *
 *   x      a fraction of the page width (0..1)
 *   y      a fraction of the page's height without splits (0..1)
 *   width  in "page pixels" at INK_BASE_W: the pen is that wide on a page that
 *          is INK_BASE_W CSS pixels wide, and scales with the page
 *
 * so the grid, the zoom or the layout can change and the ink stays where he put it.
 * A stroke also carries `pg` (the page, from 1) and, when he wrote inside a room
 * he had opened (a split), `sp` (that split's id): its y is then measured from
 * the top of that room, so it stays in the gap. Ink below a room is in content
 * coordinates and moves down with the content it was written next to.
 *
 * Kept per page under `pdfink:<sha256>:<page>` as `{ v: 1, strokes: [...] }`, and
 * the rooms per paper under `pdfsplit:<sha256>` as `{ v: 1, splits: { "<page>": [{id, at, h}] } }`.
 * Both are ordinary keys of the board store, so core/sync.js carries them like
 * any board: the later write of a key wins.
 */
import { storageKey } from '../board.js';
import { contentToDisplay, displayToContent, sortSplits, splitTop, clamp } from './layout.js';

export const INK_BASE_W = 640;
/** The storage key of one page's ink (the Surface descriptor decides it: desk/board.js storageKey). */
export const pageInkKey = (sha, page) => storageKey({ kind: 'page_norm', id: sha, page });
export const splitsKey = (sha) => `pdfsplit:${sha}`;
export const INK_PREFIX = 'pdfink:';
/** @param {string} key @returns {{sha:string, page:number}|null} */
export function parseInkKey(key) {
  const m = /^pdfink:([0-9a-f]{64}):(\d+)$/.exec(key || '');
  return m ? { sha: m[1], page: Number(m[2]) } : null;
}

/** The pen width on a page that is `pageW` CSS pixels wide. */
export const penPx = (width, pageW) => width * pageW / INK_BASE_W;

/**
 * A point on the screen's page, as stored. `sp` is fixed when the stroke begins
 * (a stroke that started in a room stays in it).
 * @param {import('./layout.js').Split[]} splits  this page's
 * @param {string|undefined} sp
 * @param {number} fx  fraction of the width
 * @param {number} dy  display fraction (of the page's height without splits)
 * @returns {{x:number, y:number}}
 */
export function storePoint(splits, sp, fx, dy) {
  const x = clamp(fx, 0, 1);
  if (sp) {
    const top = splitTop(splits, sp);
    return { x, y: dy - (Number.isFinite(top) ? top : 0) };
  }
  const z = displayToContent(splits, dy);
  if (z.zone === 'content') return { x, y: clamp(z.y, 0, 1) };
  const s = splits.find((t) => t.id === z.id);
  return { x, y: clamp(s ? s.at : 0, 0, 1) };
}

/** A stored stroke's points as display fractions. @returns {{x:number,y:number}[]} */
export function displayPoints(splits, stroke) {
  const P = stroke.points;
  const out = new Array(P.length);
  if (stroke.sp) {
    const top = splitTop(splits, stroke.sp);
    const t = Number.isFinite(top) ? top : 0;
    for (let i = 0; i < P.length; i++) out[i] = { x: P[i].x, y: P[i].y + t };
  } else {
    for (let i = 0; i < P.length; i++) out[i] = { x: P[i].x, y: contentToDisplay(splits, P[i].y) };
  }
  return out;
}

/** What the zone under a display point is: where a stroke that begins here belongs. @returns {string|undefined} the split id, or undefined for content */
export function zoneOf(splits, dy) {
  const z = displayToContent(splits, dy);
  return z.zone === 'split' ? z.id : undefined;
}

/**
 * The strokes written inside one split's room.
 * @param {Object[]} strokes @param {string} id
 */
export const inkInSplit = (strokes, id) => strokes.filter((s) => s.sp === id);

/** How tall a split must stay so its ink still fits: the lowest ink in it, a little below. 0 with none. */
export function minSplitHeight(strokes, id) {
  let m = 0;
  for (const s of strokes) if (s.sp === id) for (const p of s.points) m = Math.max(m, p.y);
  return m > 0 ? Math.min(1, m + 0.01) : 0;
}

/** Can this split be closed? Not while there is ink in it. */
export const canCloseSplit = (strokes, id) => inkInSplit(strokes, id).length === 0;

/**
 * Open a new split, or resize one. Returns a new list of this page's splits.
 * @param {import('./layout.js').Split[]} list
 * @param {{ id: string, at?: number, h: number, minH?: number }} o
 */
export function setSplit(list, { id, at, h, minH = 0 }) {
  const height = clamp(h, Math.max(0, minH), 0.9);
  const rest = (list || []).filter((s) => s.id !== id);
  if (height < 0.04 && !minH) return sortSplits(rest);                  // dragged back to nothing: not a split
  const cur = (list || []).find((s) => s.id === id);
  return sortSplits([...rest, { id, at: at ?? (cur ? cur.at : 0), h: Math.max(height, 0.04) }]);
}

/** Per-page split lists from the stored record. @returns {Object<number, import('./layout.js').Split[]>} keyed by 0-based page index */
export function splitsFromRecord(rec) {
  const out = {};
  if (!rec || typeof rec !== 'object' || !rec.splits) return out;
  for (const [pg, list] of Object.entries(rec.splits)) {
    const i = Number(pg) - 1;
    if (!Number.isInteger(i) || i < 0 || !Array.isArray(list)) continue;
    const ok = list.filter((s) => s && typeof s.id === 'string' && Number.isFinite(s.at) && Number.isFinite(s.h) && s.h > 0).map((s) => ({ id: s.id, at: clamp(s.at, 0, 1), h: clamp(s.h, 0.01, 0.9) }));
    if (ok.length) out[i] = sortSplits(ok);
  }
  return out;
}

/** The stored record for these splits (page index -> list). */
export function splitsToRecord(byIndex) {
  const splits = {};
  for (const [i, list] of Object.entries(byIndex || {})) if (list && list.length) splits[String(Number(i) + 1)] = list.map((s) => ({ id: s.id, at: s.at, h: s.h }));
  return { v: 1, splits };
}

/** A fresh stroke for a page. */
export function newStroke({ id, own, color, width, alpha, page, sp }) {
  const s = { id, own, type: 'stroke', color, width, alpha, points: [], pg: page };
  if (sp) s.sp = sp;
  return s;
}

/** Strokes of one page out of a stored record, tolerating junk. */
export function strokesFromRecord(rec, page) {
  if (!rec || !Array.isArray(rec.strokes)) return [];
  return rec.strokes.filter((s) => s && typeof s.id === 'string' && Array.isArray(s.points) && s.points.length && s.points.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))).map((s) => ({ ...s, pg: page }));
}
