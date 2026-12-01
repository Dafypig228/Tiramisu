/**
 * desk/board.js — the stroke format and the board's API.
 *
 * ARCHITECTURE.md, "The ink model". A stroke has four separate properties,
 * because one "role" field cannot express a Blind Review pass on a redo inside
 * a room. Masks are not ink.
 *
 * The board shows whatever World object is open. It knows nothing about sets,
 * exams or rooms: those are tools, and tools talk to the board through this
 * API, never by reaching into its arrays.
 *
 * Contract only. The drawing engine has not moved here yet; MAP.md says what
 * will. Nothing in this file runs on import.
 */

/** What a stroke is on, and therefore which coordinates its points are in. */
export const SURFACES = Object.freeze([
  'card',       // a question card
  'page_norm',  // a PDF page, in fractions of the page, so zoom cannot shift it
  'study',      // a study page
  'world',      // the open canvas
]);

/** Which pass the stroke belongs to. Blind Review writes in the second colour. */
export const PASSES = Object.freeze([
  'first',          // the first pass at the question
  'blind',          // Blind Review, after the answer is hidden again
  'recall_check',   // checking what he wrote down from memory
]);

/** Who owns the ink. His undo must never remove a friend's strokes. */
export const OWNERS = Object.freeze(['mine', 'room', 'friend']);

export const TOOLS = Object.freeze(['pen', 'highlighter', 'laser', 'shape', 'text']);

/** Masks are a surface treatment, not ink: PDF covers, occlusion boxes, option flaps. */
export const MASK_KINDS = Object.freeze(['cover', 'occlusion', 'flap', 'ghost']);

/**
 * @typedef {[number, number, number, number]} Point
 *   [x, y, pressure, t]. `t` is required: replay at real pace and time-per-question
 *   both read it, and a stroke without it cannot be replayed.
 */

/**
 * @typedef {Object} Stroke
 * @property {string} id
 * @property {string} tool      One of TOOLS.
 * @property {string} color
 * @property {number} w         Width.
 * @property {string} surface   One of SURFACES.
 * @property {number} attempt   First try = 1, redo #1 = 2. Separate records, so
 *                              "first try vs redo" is a comparison of two attempts.
 * @property {string} pass      One of PASSES.
 * @property {string} owner     One of OWNERS.
 * @property {Point[]} pts
 */

/**
 * @typedef {Object} Mask
 * @property {string} id
 * @property {string} kind      One of MASK_KINDS.
 * @property {string} surface   One of SURFACES.
 * @property {number[]} box     [x0, y0, x1, y1] in the surface's coordinates.
 * @property {boolean} lifted   True while the thing underneath is being shown.
 */

/**
 * The board API. A tool may do these things and nothing else; in particular no
 * tool may hold a reference to the board's own arrays.
 *
 * This is the shape to implement at step 8, and the list to check a move
 * against. It is documentation, not a base class: there is no `new Board()`
 * here, because the drawing engine has not moved yet.
 *
 * @typedef {Object} BoardApi
 * @property {(objectId: string, surface: string) => void} open
 *   Show a World object. The board forgets nothing: ink is keyed by object.
 * @property {() => Readonly<Stroke[]>} strokes
 *   A read-only view. Callers must not mutate it.
 * @property {(s: Stroke) => void} addStroke
 * @property {(ids: string[]) => void} removeStrokes
 * @property {(m: Mask) => void} addMask
 * @property {(id: string, lifted: boolean) => void} liftMask
 * @property {(owner: string) => void} undo
 *   Undo only `owner`'s last act. Situation 9: his undo never removes a friend's.
 * @property {(owner: string) => void} redo
 * @property {(pass: string) => void} setPass
 *   Switch to Blind Review without touching first-pass ink.
 * @property {(attempt: number) => void} setAttempt
 * @property {(fn: (ev: { type: string, stroke?: Stroke }) => void) => () => void} on
 *   Subscribe. Returns an unsubscribe. The room and the log listen here instead
 *   of being called by the board.
 */

/** The methods above, as a list, so a move can be checked against it. */
export const BOARD_API = Object.freeze([
  'open', 'strokes', 'addStroke', 'removeStrokes', 'addMask', 'liftMask',
  'undo', 'redo', 'setPass', 'setAttempt', 'on',
]);

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isStr = (x) => typeof x === 'string' && x.length > 0;

/**
 * @param {*} pt
 * @param {string} where
 * @returns {string[]} problems
 */
export function validatePoint(pt, where) {
  if (!Array.isArray(pt) || pt.length !== 4) return [`${where}: a point is [x, y, pressure, t]`];
  if (!pt.every(Number.isFinite)) return [`${where}: a point value is not a number`];
  const p = [];
  if (pt[2] < 0 || pt[2] > 1) p.push(`${where}: pressure must be 0..1`);
  if (pt[3] < 0) p.push(`${where}: t must not be negative`);
  return p;
}

/**
 * @param {*} s
 * @returns {string[]} problems
 */
export function validateStroke(s) {
  if (!isObj(s)) return ['stroke: not an object'];
  const p = [];
  const at = isStr(s.id) ? s.id : '(no id)';
  if (!isStr(s.id)) p.push('stroke: no id');
  if (!TOOLS.includes(s.tool)) p.push(`${at}: tool "${s.tool}" is not one of ${TOOLS.join(', ')}`);
  if (!isStr(s.color)) p.push(`${at}: no colour`);
  if (!Number.isFinite(s.w) || s.w <= 0) p.push(`${at}: w must be a positive number`);
  if (!SURFACES.includes(s.surface)) p.push(`${at}: surface "${s.surface}" is not one of ${SURFACES.join(', ')}`);
  if (!PASSES.includes(s.pass)) p.push(`${at}: pass "${s.pass}" is not one of ${PASSES.join(', ')}`);
  if (!OWNERS.includes(s.owner)) p.push(`${at}: owner "${s.owner}" is not one of ${OWNERS.join(', ')}`);
  if (!(Number.isInteger(s.attempt) && s.attempt >= 1)) p.push(`${at}: attempt must be an integer from 1`);

  if (!Array.isArray(s.pts) || s.pts.length === 0) {
    p.push(`${at}: no points`);
  } else {
    s.pts.forEach((pt, i) => p.push(...validatePoint(pt, `${at}: pts[${i}]`)));
    // Replay reads t in order; a stroke whose time goes backwards cannot be played.
    for (let i = 1; i < s.pts.length; i++) {
      if (Array.isArray(s.pts[i]) && Array.isArray(s.pts[i - 1]) && s.pts[i][3] < s.pts[i - 1][3]) {
        p.push(`${at}: pts[${i}] goes back in time`);
        break;
      }
    }
    // page_norm is in fractions of the page so that zoom cannot shift a cover
    // off the answer it hides (situation 8).
    if (s.surface === 'page_norm') {
      const bad = s.pts.find((pt) => Array.isArray(pt) && (pt[0] < 0 || pt[0] > 1 || pt[1] < 0 || pt[1] > 1));
      if (bad) p.push(`${at}: page_norm points must be fractions of the page, 0..1`);
    }
  }
  return p;
}

/**
 * @param {*} m
 * @returns {string[]} problems
 */
export function validateMask(m) {
  if (!isObj(m)) return ['mask: not an object'];
  const p = [];
  const at = isStr(m.id) ? m.id : '(no id)';
  if (!isStr(m.id)) p.push('mask: no id');
  if (!MASK_KINDS.includes(m.kind)) p.push(`${at}: kind "${m.kind}" is not one of ${MASK_KINDS.join(', ')}`);
  if (!SURFACES.includes(m.surface)) p.push(`${at}: surface "${m.surface}" is not one of ${SURFACES.join(', ')}`);
  if (!Array.isArray(m.box) || m.box.length !== 4 || !m.box.every(Number.isFinite)) {
    p.push(`${at}: box must be [x0, y0, x1, y1]`);
  } else if (m.surface === 'page_norm' && !m.box.every((n) => n >= 0 && n <= 1)) {
    p.push(`${at}: a page_norm box must be fractions of the page, 0..1`);
  }
  if (m.lifted !== undefined && typeof m.lifted !== 'boolean') p.push(`${at}: lifted must be true or false`);
  return p;
}

/**
 * @param {{ strokes?: Stroke[], masks?: Mask[] }} board
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function validate(board) {
  const problems = [];
  if (!isObj(board)) return { ok: false, problems: ['board: not an object'] };

  const seen = new Set();
  for (const s of board.strokes || []) {
    problems.push(...validateStroke(s));
    if (isObj(s) && isStr(s.id)) {
      if (seen.has(s.id)) problems.push(`${s.id}: duplicate id`);
      seen.add(s.id);
    }
  }
  for (const m of board.masks || []) {
    problems.push(...validateMask(m));
    if (isObj(m) && isStr(m.id)) {
      if (seen.has(m.id)) problems.push(`${m.id}: duplicate id`);
      seen.add(m.id);
    }
  }
  return { ok: problems.length === 0, problems };
}

/* ------------------------------------------------------------------ *
 * The live board.
 *
 * Section 6 step 8. Everything above is the contract; this is the one
 * piece of state it describes that has actually moved: the array of what
 * is on the board.
 *
 * It is a `const` that is never replaced. It used to be a `let` in app.js
 * that eighteen places reassigned — the room overwriting it from a
 * snapshot, the eraser filtering it, load and import replacing it — and
 * while it could be reassigned, nothing could hold on to it, so no part of
 * the Desk could be moved out without carrying app.js with it.
 *
 * Now the board owns it: `setObjects` and `keepObjects` change its
 * contents in place, so a module that imports `objects` always sees the
 * board as it is now.
 *
 * It is still the raw array app.js draws from, not the read-only view
 * `BoardApi.strokes()` describes, and the objects in it are still today's
 * shape, not `Stroke`. Those are the next moves, not this one.
 * ------------------------------------------------------------------ */

/** What is on the board right now. Mutated in place; never reassigned. */
export const objects = [];

/**
 * Replace everything on the board.
 * @param {Object[]} next  Copied in; the caller's array is not kept.
 */
export function setObjects(next) {
  objects.length = 0;
  if (!Array.isArray(next)) return;
  for (let i = 0; i < next.length; i++) objects.push(next[i]);
}

/**
 * Keep the objects that pass, drop the rest. The erasers, the room's
 * deletes and "clear my ink" are all this.
 * @param {(o: Object, i: number) => boolean} pred
 */
export function keepObjects(pred) {
  let w = 0;
  for (let i = 0; i < objects.length; i++) if (pred(objects[i], i)) objects[w++] = objects[i];
  objects.length = w;
}
