/**
 * world/transcribe.js — photo → text for NUET questions.
 *
 * A NUET record starts as a photo (world/nuet.js). The Edge Function
 * `transcribe` (supabase/functions/transcribe) reads the photo with a vision
 * model; this file is the client side: what goes onto the record, which
 * records still need it, when a photo is shown and when its text is, and the
 * small background worker that does it without ever blocking the UI.
 *
 * New fields on the record (they live inside the record's JSON, so core/sync.js
 * sends them with it, no schema change):
 *   text_from 'vision' · verified false · passage string|null · text string ·
 *   options {A..E} · has_math bool · lang 'en'|'ru'|'kk' · flags string[] ·
 *   tx_hash sha256 of the photo bytes · tx_at ms
 *
 * Display rule (ARCHITECTURE.md D1, with one deviation he decided): text from
 * vision shows as TEXT when it is verified, or when it has no math and no
 * flags (prose). Anything else shows the photo until he accepts it on the
 * check screen. The text is stored either way.
 *
 * Nothing here touches the DOM or the network by itself: the call to the
 * function (`invoke`), the clock and the timers are handed in, so all of it
 * runs in Node (tools/check.mjs) as it runs in the browser. No imports.
 */

export const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E'];
const LANGS = ['en', 'ru', 'kk'];
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;   // same limit as the function

/** Does this record carry a transcription? @param {Object} r */
export function hasTranscript(r) {
  return !!(r && r.text_from === 'vision' && typeof r.text === 'string' && r.text.trim());
}

/**
 * What the card shows for this record.
 * @param {Object} r
 * @returns {'photo'|'text'} 'photo' when there is no usable text, or it has math
 *   (or flags) that nobody has verified yet.
 */
export function txDisplay(r) {
  if (!hasTranscript(r)) return 'photo';
  if (r.verified === true) return 'text';
  if (r.has_math === false && !(Array.isArray(r.flags) && r.flags.length)) return 'text';
  return 'photo';
}

/** Is a transcription waiting for a human look (the check screen's list)? @param {Object} r */
export function needsCheck(r) {
  if (!hasTranscript(r)) return false;
  return r.verified !== true || (Array.isArray(r.flags) && r.flags.length > 0);
}

/**
 * Make the function's answer safe to store: right types, trimmed, every option
 * key present, a language we know. Returns null for an answer with no stem
 * (nothing to show), so a useless answer never marks a record as transcribed.
 * @param {*} raw
 * @returns {{passage:string|null,text:string,options:Object<string,string>,has_math:boolean,lang:string,flags:string[]}|null}
 */
export function normalizeTx(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const str = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '');
  const text = str(raw.text);
  if (!text) return null;
  const options = {};
  const src = raw.options && typeof raw.options === 'object' ? raw.options : {};
  for (const l of OPTION_LETTERS) options[l] = str(src[l]);
  const flags = (Array.isArray(raw.flags) ? raw.flags : []).map(str).filter(Boolean).slice(0, 12);
  const optionsFound = OPTION_LETTERS.filter((l) => options[l]).length;
  if (optionsFound === 0 && !flags.some((f) => /option/i.test(f))) flags.push('No answer options were found in the photo');
  return {
    passage: str(raw.passage) || null,
    text,
    options,
    // when the model leaves it out, assume the cautious answer: there is math
    has_math: typeof raw.has_math === 'boolean' ? raw.has_math : true,
    lang: LANGS.includes(raw.lang) ? raw.lang : 'en',
    flags,
  };
}

/**
 * The record after a transcription. verified goes back to false and flags to
 * what the model said: a new transcription is a new thing to check.
 * @param {Object} rec
 * @param {Object} tx     normalizeTx output
 * @param {string} hash   sha256 of the photo
 * @param {number} now
 * @param {{verified?:boolean}} [keep]  a copy of an already accepted twin keeps its verification
 */
export function applyTx(rec, tx, hash, now, keep = {}) {
  return {
    ...rec,
    text_from: 'vision',
    verified: keep.verified === true,
    passage: tx.passage,
    text: tx.text,
    options: { ...tx.options },
    has_math: tx.has_math,
    lang: tx.lang,
    flags: keep.verified === true ? [] : [...tx.flags],
    tx_hash: hash,
    tx_at: now,
  };
}

/** Accept on the check screen: the text he edited stays, flags go, verified is true. @param {Object} rec @param {Object} [edit] */
export function acceptTx(rec, edit = {}, now = Date.now()) {
  const str = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '');
  const out = { ...rec, verified: true, flags: [], tx_at: now };
  if ('passage' in edit) out.passage = str(edit.passage) || null;
  if ('text' in edit && str(edit.text)) out.text = str(edit.text);
  if (edit.options) { out.options = {}; for (const l of OPTION_LETTERS) out.options[l] = str(edit.options[l]); }
  return out;
}

/** sha256 (hex) of the photo's bytes: a data URL, or bare base64. Same photo, same hash. @param {string} img */
export async function hashImage(img) {
  const b64 = String(img).replace(/^data:[^,]*,/, '');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Rough decoded size of a data URL in bytes. @param {string} img */
export function imageBytes(img) {
  const b64 = String(img).replace(/^data:[^,]*,/, '');
  return Math.floor(b64.length * 3 / 4);
}

/**
 * A transcribed record with this photo hash, other than `rec` itself: the same
 * photo is never sent twice.
 * @param {Object[]} all  @param {string} hash  @param {string} [exceptId]
 */
export function findCached(all, hash, exceptId) {
  return all.find((r) => r && r.id !== exceptId && r.tx_hash === hash && hasTranscript(r)) || null;
}

/**
 * Which records the background worker should do next: photos with no
 * transcription, not tried too recently, oldest number first.
 * @param {Object[]} records
 * @param {{max?:number, failures?:Map<string,{n:number,at:number}>, now?:number, skip?:Set<string>, baseMs?:number}} [o]
 * @returns {Object[]}
 */
export function pickBackfill(records, o = {}) {
  const { max = 2, failures = new Map(), now = Date.now(), skip = new Set(), baseMs = 60000 } = o;
  return records
    .filter((r) => r && r.id && typeof r.img === 'string' && r.img.startsWith('data:') && !r.text_from && !skip.has(r.id))
    .filter((r) => {
      const f = failures.get(r.id);
      return !f || now - f.at >= backoffMs(f.n, baseMs);
    })
    .sort((a, b) => (a.n || 0) - (b.n || 0))
    .slice(0, max);
}

/** 1 min, 2, 4 … up to an hour. @param {number} n failures so far */
export function backoffMs(n, base = 60000) {
  return Math.min(base * 2 ** Math.max(0, n - 1), 3600000);
}

/**
 * Transcribe one record: cache by photo hash first, else call the function.
 * Returns the record to save; never saves it itself.
 * @param {Object} rec
 * @param {{invoke:(body:Object)=>Promise<Object>, all?:Object[], force?:boolean, now?:number}} o
 *   invoke resolves with the function's JSON and throws an Error whose `.code`
 *   says why it could not (see classifyError).
 * @returns {Promise<{rec:Object, cached:boolean}>}
 */
export async function transcribeRecord(rec, o) {
  const now = o.now ?? Date.now();
  if (typeof rec.img !== 'string' || !rec.img.startsWith('data:')) throw codeError('no_photo');
  if (imageBytes(rec.img) > MAX_IMAGE_BYTES) throw codeError('too_big');
  const hash = await hashImage(rec.img);
  if (!o.force) {
    if (rec.tx_hash === hash && hasTranscript(rec)) return { rec, cached: true };
    const twin = findCached(o.all || [], hash, rec.id);
    if (twin) {
      const tx = { passage: twin.passage ?? null, text: twin.text, options: twin.options || {}, has_math: twin.has_math, lang: twin.lang, flags: twin.flags || [] };
      return { rec: applyTx(rec, tx, hash, now, { verified: twin.verified === true }), cached: true };
    }
  }
  const raw = await o.invoke({ image: rec.img, hint: { section: rec.section } });
  const tx = normalizeTx(raw);
  if (!tx) throw codeError('empty');
  return { rec: applyTx(rec, tx, hash, now), cached: false };
}

function codeError(code, msg) {
  const e = new Error(msg || code); e.code = code; return e;
}

/**
 * Turn whatever the Supabase client gave back for a failed call into an Error
 * with a short `.code`: 'unavailable' (function not deployed, offline, no key,
 * not signed in: nothing will work until something changes, so stop for a
 * while) or 'item' (this photo failed, the next may be fine).
 * @param {*} err  @param {*} [body] the parsed error body when there is one
 */
export function classifyError(err, body) {
  const status = err && err.context && err.context.status;
  const code = (body && body.error) || (err && err.code) || '';
  const e = new Error((body && (body.detail || body.error)) || (err && err.message) || 'transcription failed');
  if (['no_key', 'unauthorized', 'no_client', 'offline'].includes(code) || [401, 403, 404, 503].includes(status)
    || (err && /FunctionsFetchError|FunctionsRelayError|Failed to fetch|NetworkError/i.test(String(err.name || err.message)))) {
    e.code = 'unavailable';
  } else if (code === 'rate_limited' || status === 429) e.code = 'unavailable';
  else if (code === 'too_big' || status === 413) e.code = 'too_big';
  else e.code = 'item';
  e.detail = code || status || '';
  return e;
}

/**
 * The background worker. Photos with no text are done a couple at a time with
 * a pause between; a failure backs off (per photo, and for everything when the
 * function itself is out of reach); nothing is ever thrown at the caller.
 * @param {Object} d
 * @param {() => Promise<Object[]>} d.getAll    every record on this device
 * @param {(id:string) => Promise<Object|null>} d.get
 * @param {(rec:Object) => Promise<void>} d.put       nuetPut: marks it for sync
 * @param {(body:Object) => Promise<Object>} d.invoke
 * @param {(rec:Object) => void} [d.onChange]  a record got its text
 * @param {() => number} [d.now]
 * @param {(fn:Function, ms:number) => *} [d.setTimer]
 * @param {number} [d.gapMs]   pause between two photos (1500)
 * @param {number} [d.concurrency] (2)
 */
export function createTranscriber(d) {
  const now = d.now || Date.now;
  const setTimer = d.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const gapMs = d.gapMs ?? 1500;
  const concurrency = d.concurrency ?? 2;
  const failures = new Map();
  const busy = new Set();
  let blockedUntil = 0, blockedN = 0, reason = '', running = 0, timer = null, stopped = false;

  const status = () => ({ available: now() >= blockedUntil, reason, running });

  async function one(rec, force = false) {
    busy.add(rec.id);
    try {
      const all = await d.getAll();
      const { rec: next, cached } = await transcribeRecord(rec, { invoke: d.invoke, all, force, now: now() });
      if (cached && next === rec) return next;
      const fresh = (await d.get(rec.id)) || null;
      if (!fresh) return null;                                     // deleted while we waited
      if (!force && fresh.text_from) return fresh;                 // another path got there first
      if (fresh.img !== rec.img) return fresh;                     // the photo changed: this answer is for another one
      const out = { ...fresh, ...pickTx(next) };
      await d.put(out);
      failures.delete(rec.id); blockedN = 0; blockedUntil = 0; reason = '';
      if (d.onChange) d.onChange(out);
      return out;
    } catch (e) {
      const f = failures.get(rec.id) || { n: 0, at: 0 };
      failures.set(rec.id, { n: f.n + 1, at: now() });
      if (e && e.code === 'unavailable') {
        blockedN++; blockedUntil = now() + backoffMs(blockedN, 60000); reason = e.detail ? String(e.detail) : 'unavailable';
      } else if (e && e.code === 'too_big') failures.set(rec.id, { n: 99, at: now() });
      return null;
    } finally { busy.delete(rec.id); }
  }

  /** Look for work and do it. Safe to call as often as you like. */
  async function kick() {
    if (stopped || running >= concurrency || now() < blockedUntil) { arm(); return; }
    let all;
    try { all = await d.getAll(); } catch { return; }
    const todo = pickBackfill(all, { max: concurrency - running, failures, now: now(), skip: busy });
    if (!todo.length) { arm(); return; }
    for (const rec of todo) {
      running++;
      one(rec).finally(() => { running--; setTimer(kick, gapMs); });
    }
  }
  /** If work is only waiting for a backoff to end, wake up then. */
  function arm() {
    if (timer || stopped) return;
    const wait = blockedUntil > now() ? blockedUntil - now() : 0;
    const waits = [...failures.values()].filter((f) => f.n < 99).map((f) => f.at + backoffMs(f.n) - now()).filter((w) => w > 0);
    const next = Math.min(...(wait ? [wait] : []), ...waits);
    if (!Number.isFinite(next)) return;
    timer = setTimer(() => { timer = null; kick(); }, Math.max(1000, next));
  }

  return {
    kick,
    /** Retry one record now (the check screen's button). Resolves with the record, or null when it failed. */
    retry: (rec) => one(rec, true),
    status,
    stop() { stopped = true; },
    /** for tests */ failures,
  };
}

/** Only the fields a transcription owns. */
function pickTx(r) {
  const { text_from, verified, passage, text, options, has_math, lang, flags, tx_hash, tx_at } = r;
  return { text_from, verified, passage, text, options, has_math, lang, flags, tx_hash, tx_at };
}

/** Plain text → safe HTML: paragraphs on blank lines, <br> on single line breaks. @param {string} s */
export function paragraphsHtml(s) {
  const esc = (x) => x.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return String(s ?? '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
}

/** Option text → safe inline HTML (LaTeX in $…$ is left for renderMath). @param {string} s */
export function inlineHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])).replace(/\n/g, '<br>');
}
