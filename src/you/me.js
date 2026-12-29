/**
 * you/me.js — opens the Me page (me/index.html) over the board and hands it what it counts.
 *
 * The page is its own document in a frame: its styles and names cannot reach the board, and it costs
 * nothing until it is opened. It gets one object, `window.tiraMe`, and nothing else. It reads the log,
 * the saved boards and the question bank; it writes only his own choices for that page (`me:prefs` in the
 * synced store) and two settings that already exist, ink colour and cursor. Solving always happens on the
 * board: the page asks for a set or a question, and closes.
 */
import { SKILLS } from '../features/drills/items.js';
import { HAND_KEY } from '../features/drills/reader.js';

export const PREFS_KEY = 'me:prefs';
const BOARD = /^room_LOCAL_q_(.+)$/;

/** His pen strokes on one saved board, as the page draws them. @param {Object} rec */
export function strokesOf(rec) {
  return ((rec && rec.objects) || [])
    .filter((o) => o && o.type === 'stroke' && !o.optMark && !(o.alpha < 1) && Array.isArray(o.points) && o.points.length > 1)
    .map((o) => ({ p: o.points.map((q) => (Array.isArray(q) ? [q[0], q[1]] : [q.x, q.y])), c: o.color }));
}

/**
 * Digits he wrote himself, without the samples every browser starts with (hand-seed.js).
 * @param {Storage} storage @param {{t:string, s:number[][][]}[]} seed
 * @returns {Object<string, number[][][][]>} digit -> samples
 */
export function ownDigits(storage, seed) {
  const out = {};
  try {
    const flat = (s) => JSON.stringify(s.map((l) => l.flat()));
    const known = new Set(seed.map((x) => x.t + flat(x.s)));
    const d = JSON.parse(storage.getItem(HAND_KEY) || 'null');
    for (const x of (d && d.n) || []) {
      if (!/^[0-9]$/.test(x.k) || known.has(x.k + JSON.stringify(x.p))) continue;
      (out[x.k] = out[x.k] || []).push(x.p.map((f) => { const l = []; for (let i = 0; i + 1 < f.length; i += 2) l.push([f[i], f[i + 1]]); return l; }));
    }
  } catch { /* unreadable: the page leaves that part out */ }
  return out;
}

/**
 * @param {Object} deps
 * @param {{get:Function,set:Function,keys:Function}} deps.kv   the synced store
 * @param {Storage} deps.storage
 * @param {Object} deps.recorder                 src/you/record.js
 * @param {() => Object[]} deps.questions
 * @param {() => Object} deps.progress
 * @param {(id:string) => number} deps.stamp      when that question's board was last written
 * @param {() => string} deps.exam
 * @param {() => string} deps.name
 * @param {{get:()=>string, set:(c:string)=>void}} deps.ink
 * @param {{get:()=>string, set:(k:string)=>void}} deps.cursor
 * @param {(el:Element) => void} deps.renderMath
 * @param {(ids:string[]) => boolean} deps.startSet   false when a set is already open
 * @param {(id:string) => void} deps.openQuestion
 * @param {(skill:string) => void} deps.openDrill
 * @param {(on:boolean) => void} deps.hold        the question under the page is not being solved
 */
export function createMe(deps) {
  let frame = null, opening = false, guard = 0;

  function close() {
    clearTimeout(guard);
    if (!frame) return;
    frame.remove(); frame = null; delete window.tiraMe;
    window.removeEventListener('keydown', onKey, true);
    deps.hold(false);
  }
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const leave = (fn) => { close(); fn(); };

  async function open() {
    if (frame || opening) return;
    opening = true;
    try {
      deps.hold(true);
      await deps.flush(); // the open board, so the page sees its ink
      await deps.recorder.ready; await deps.recorder.absorb(); await deps.recorder.flush();
      const keys = (await deps.kv.keys()).filter((k) => BOARD.test(k));
      const boards = new Map();
      await Promise.all(keys.map(async (k) => { const s = strokesOf(await deps.kv.get(k)); if (s.length) boards.set(BOARD.exec(k)[1], s); }));
      const prefs = (await deps.kv.get(PREFS_KEY)) || {};
      let seed = []; try { seed = (await import('../features/drills/hand-seed.js')).default; } catch { /* no seed */ }
      let saveT = 0;
      window.tiraMe = {
        log: deps.recorder.all(), questions: deps.questions(), progress: deps.progress(), boards, prefs, skills: SKILLS,
        digits: ownDigits(deps.storage, seed), stamp: deps.stamp, exam: deps.exam, name: deps.name,
        ink: deps.ink.get, setInk: deps.ink.set, cursor: deps.cursor.get, setCursor: deps.cursor.set, math: deps.renderMath,
        save(k, v) { prefs[k] = v; clearTimeout(saveT); saveT = setTimeout(() => deps.kv.set(PREFS_KEY, prefs), 250); },
        set(ids) { if (deps.setOpen()) return 'busy'; leave(() => deps.startSet(ids)); return 'ok'; },
        open(id) { if (deps.setOpen()) return 'busy'; leave(() => deps.openQuestion(id)); return 'ok'; },
        drill(k) { leave(() => deps.openDrill(k)); },
        close,
        ready() { clearTimeout(guard); if (frame) { frame.style.opacity = '1'; frame.contentWindow.focus(); } },
      };
      frame = document.createElement('iframe');
      frame.id = 'meFrame'; frame.title = 'Me'; frame.src = 'me/index.html';
      frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:7000;background:#FFF4E0;opacity:0;transition:opacity .16s';
      document.body.append(frame);
      // a page that did not load must not lie over the board, unseen
      clearTimeout(guard); guard = setTimeout(() => { if (frame) { close(); deps.toast('Me could not be opened'); } }, 12000);
      window.addEventListener('keydown', onKey, true);
    } catch (e) { console.warn('[me]', e); deps.hold(false); deps.toast('Me could not be opened'); }
    finally { opening = false; }
  }
  return { open, close, isOpen: () => !!frame };
}
