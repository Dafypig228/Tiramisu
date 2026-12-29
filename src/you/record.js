/**
 * you/record.js — writes what he did into the log, and keeps it.
 *
 * The shape of an entry is you/log.js. This file decides when one is written and
 * where it lives: in the same synced store as the boards (core/db.js), one record
 * per device per day, under `log:<device>:<YYYY-MM-DD>`. core/sync.js already
 * carries every key of that store between his devices, so there is no new table.
 *
 * One record per device is the point: sync keeps the later write of a record, so
 * two devices sharing one would erase each other's day. Here no two devices ever
 * write the same key.
 *
 * It never touches the board or `progress`. If the store fails, an answer is
 * still recorded in `progress` exactly as before; only the history misses it.
 */
import { LOG_KEY, LOG_SCHEMA_VERSION, validateEntry } from './log.js';

export const LOG_PREFIX = 'log:';
/** This device's own name. Not `clientId`: that becomes the account id after sign-in, the same on every device. */
export const DEVICE_KEY = 'tira.dev';
/** No tap, key or stroke for this long: the rest of the pause is not time on the question. */
export const IDLE_MS = 5 * 60 * 1000;
/** A question left unanswered is written down only if he spent at least this on it. */
export const LEFT_MIN_MS = 15 * 1000;

const two = (n) => String(n).padStart(2, '0');
/** The local calendar day of a moment. @param {number} t */
export function dayOf(t) { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }

/** Two lists of entries as one: each id once, oldest first. */
export function mergeEntries(a, b) {
  const m = new Map();
  for (const e of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) if (e && e.id && !m.has(e.id)) m.set(e.id, e);
  return [...m.values()].sort((x, y) => x.t - y.t);
}

/**
 * Time without anyone there. `touch` on every tap, key or stroke; `away`/`back`
 * around a hidden tab, because the card's clock already stops for that.
 */
export function createIdle(limit = IDLE_MS) {
  let last = 0, idle = 0, gone = false;
  const settle = (t) => { if (last && !gone) idle += Math.max(0, t - last - limit); last = t; };
  return {
    reset(t) { last = t; idle = 0; gone = false; },
    touch(t) { settle(t); },
    away(t) { settle(t); gone = true; },
    back(t) { last = t; gone = false; },
    /** Idle time so far, the pause in progress included. */
    ms(t) { return idle + (last && !gone ? Math.max(0, t - last - limit) : 0); },
  };
}

/**
 * @param {Object} deps
 * @param {{get:(k:string)=>Promise<*>, set:(k:string,v:*)=>Promise<void>, keys:()=>Promise<string[]>}} deps.kv  the synced store
 * @param {Storage} deps.storage
 * @param {() => number} [deps.now]
 * @param {(...a:any[]) => void} [deps.warn]
 */
export function createRecorder(deps) {
  const { kv, storage } = deps;
  const now = deps.now || (() => Date.now());
  const warn = deps.warn || ((...a) => console.warn('[log]', ...a));
  const idle = createIdle();
  /** key -> entries, every device's */
  const days = new Map();
  /** question id -> the highest attempt number so far */
  const tries = new Map();
  let chain = Promise.resolve(), lastT = 0;
  /** the last answer, so a second try on the same visit keeps its attempt number */
  let lastPick = null;

  const device = (() => {
    let d = null;
    try { d = storage.getItem(DEVICE_KEY); } catch { /* blocked */ }
    if (!d) { d = Math.random().toString(36).slice(2, 8); try { storage.setItem(DEVICE_KEY, d); } catch { /* this visit only */ } }
    return d;
  })();
  const keyFor = (t) => `${LOG_PREFIX}${device}:${dayOf(t)}`;
  // One write at a time, and each one reads the record first: a second tab on this device writes the same key.
  const seq = (fn) => (chain = chain.then(fn).catch((e) => warn(e && e.message || e)));

  function count() {
    tries.clear();
    for (const list of days.values()) for (const e of list) if (e.verb === 'q.pick') tries.set(e.object, Math.max(tries.get(e.object) || 0, e.attempt || 1));
  }
  async function store(key, entries) {
    const all = mergeEntries(await kv.get(key), entries);
    await kv.set(key, all);
    days.set(key, mergeEntries(all, days.get(key)));
  }

  /** Read every day there is. */
  async function load() {
    for (const k of await kv.keys()) if (k.startsWith(LOG_PREFIX)) days.set(k, mergeEntries(await kv.get(k), days.get(k)));
    count();
  }
  /** The drills write to a plain list on this device (`tira.log`). Move it here, and drop only what is safely stored. */
  async function absorb() {
    let list;
    try { list = JSON.parse(storage.getItem(LOG_KEY) || '[]'); } catch { return; }
    if (!Array.isArray(list) || !list.length) return;
    const by = new Map();
    for (const e of list) if (!validateEntry(e).length) { const k = keyFor(e.t); by.set(k, [...(by.get(k) || []), e]); }
    const done = new Set();
    for (const [k, es] of by) {
      await store(k, es);
      const back = new Set((await kv.get(k) || []).map((e) => e.id));
      for (const e of es) if (back.has(e.id)) done.add(e.id);
    }
    // Read again: a drill may have added one meanwhile.
    try { storage.setItem(LOG_KEY, JSON.stringify(JSON.parse(storage.getItem(LOG_KEY) || '[]').filter((e) => !done.has(e.id)))); } catch { /* next time */ }
  }

  function add(verb, object, rest = {}) {
    const t = lastT = Math.max(now(), lastT);
    const e = { id: `${t.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, t, verb, object, ...rest, v: LOG_SCHEMA_VERSION };
    const bad = validateEntry(e);
    if (bad.length) { warn(bad.join('; ')); return null; }
    const key = keyFor(t);
    days.set(key, [...(days.get(key) || []), e]);
    seq(() => store(key, [e]));
    return e;
  }

  const ready = seq(load).then(() => seq(absorb));
  const facts = (q) => ({ ex: q.exam || (q.photo ? 'nuet' : 'sat'), k: String(q.topic || ''), ...(q.difficulty || q.diff ? { df: String(q.difficulty || q.diff) } : {}) });

  return {
    ready, device, add,
    absorb: () => seq(absorb),
    /** Resolves when everything written so far is stored. */
    flush: () => seq(() => {}),
    /** Everything, from all devices, oldest first. */
    all: () => mergeEntries([...days.values()].flat(), []),
    /** Sync brought these keys from another device. */
    pulled: (keys) => seq(async () => {
      for (const k of keys) if (k.startsWith(LOG_PREFIX)) {
        const got = await kv.get(k), had = days.get(k);
        days.set(k, mergeEntries(got, had));
        if (k.startsWith(`${LOG_PREFIX}${device}:`) && days.get(k).length > (got || []).length) await kv.set(k, days.get(k)); // an older copy of this device's own day came back
      }
      count();
    }),
    idle,
    opened() { idle.reset(now()); },

    /**
     * An answer was checked.
     * @param {Object} q
     * @param {{ok:boolean, shown:string, again:boolean, ms:number|null, before:Object|undefined, exam:string, set?:string, extra?:Object, people?:string[]}} x
     *   again = he already missed it on this visit; before = its `progress` record until now
     */
    answered(q, x) {
      const had = tries.get(q.id) || 0, b = x.before || {};
      const old = !had && !!(b.solved || b.wrong || b.wrongCount); // solved or missed before the log existed
      const same = x.again && lastPick && lastPick.id === q.id ? lastPick : null; // another go on the same visit
      const attempt = same ? same.attempt : had ? had + 1 : old ? 2 : 1;
      const n = same ? same.n + 1 : 1;
      lastPick = { id: q.id, n, attempt };
      tries.set(q.id, Math.max(had, attempt));
      const ms = x.ms == null ? null : Math.max(0, Math.round(x.set ? x.ms : x.ms - idle.ms(now())));
      return add('q.pick', q.id, {
        ...(x.set ? { set: x.set } : {}), attempt,
        result: x.ok ? 'correct' : x.shown === '' ? 'skipped' : 'wrong',
        data: { ...facts(q), ex: x.exam, pick: x.shown, ...(ms == null ? {} : { ms }), n, ...(old ? { old: true } : {}), ...(x.people && x.people.length ? { with: x.people } : {}), ...(x.extra || {}) },
      });
    },
    /** He left a question without answering it. @param {Object} q @param {number|null} ms @param {string} exam @param {string[]} [people] */
    left(q, ms, exam, people) {
      if (ms == null) return null;
      const t = Math.max(0, Math.round(ms - idle.ms(now())));
      if (t < LEFT_MIN_MS) return null;
      return add('q.open', q.id, { data: { ...facts(q), ex: exam, ms: t, ...(people && people.length ? { with: people } : {}) } });
    },
  };
}
