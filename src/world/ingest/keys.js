/**
 * world/ingest/keys.js — answer keys that arrive as a file of their own.
 *
 * A PDF with at least ten "number, letter" pairs and no questions is an answer
 * key, not a paper (pdf.js says so with kind: 'key'). It is matched to its paper
 * without him doing anything:
 *
 *   - the paper must be one the key can be for: the numbers in the key and the
 *     questions of the paper agree (23 answers, 23 questions);
 *   - among those, the evidence is: the file names without words like "answers",
 *     "key", "leaks" are the same (2026_NUET_Math_Wave1_Leaks / ..._Answers); the
 *     two files arrived in the same drop; the year and the wave/part/section
 *     numbers in the names are the same.
 *   - one paper that fits: attach. Several: the one with clearly more evidence;
 *     if they tie, he is asked once, with the papers as buttons. None: the key is
 *     stored as a source record of its own and attaches when its paper is added.
 *
 * A key record is a `source` with props.role 'answer_key': the answers, where each
 * sits on its page (the PDF Desk answer chip crops it later), the name of the
 * file, and `attached_to` (the paper's source id, or null while it waits). It is
 * written like every other world record, so it syncs like they do.
 *
 * The paper's questions get `answer` and `answer_at`, and its source gets
 * `answers_from` { name, sha256, matched, total }.
 *
 * Pure, except the functions that take a store (`kv`: get, set, keys).
 */
import { paperLabel, paperShortOf } from './picker.js';
import { PARSER_VERSION } from './records.js';

const WORDS = /(?:^|\s)(?:answers?|answer key|keys?|ответы|ответ|жауаптар|жауап|solutions?|leaks?|questions?|with|only)(?=\s|$)/gi;

/** The name of a file without the words that say what kind of file it is, lowercase, single spaces. */
export function stemOf(name) {
  return String(name || '').replace(/\.pdf$/i, '').toLowerCase().replace(/[_\-.()[\]]+/g, ' ').replace(WORDS, ' ').replace(WORDS, ' ').replace(/\s+/g, ' ').trim();
}

/** Years and "wave 1" / "part 2" / "section 3" numbers in a file name, as a sorted list. */
export function seriesOf(name) {
  const s = String(name || '').replace(/\.pdf$/i, '').toLowerCase().replace(/[_\-.]+/g, ' ');
  const out = new Set();
  for (const m of s.matchAll(/(?:^|\D)((?:19|20)\d{2})(?!\d)/g)) out.add(m[1]);
  for (const m of s.matchAll(/(wave|part|variant|set|section|вариант)\s*(\d+)/g)) out.add(`${m[1]} ${m[2]}`);
  return [...out].sort();
}

/** @returns {boolean} the numbers of the key and the numbers of the paper's questions agree (at least 90% of the larger set) */
export function numbersAgree(keyNums, paperNums) {
  const a = new Set(keyNums), b = new Set(paperNums);
  if (!a.size || !b.size) return false;
  let both = 0;
  for (const n of a) if (b.has(n)) both++;
  return both / Math.max(a.size, b.size) >= 0.9;
}

/**
 * Evidence that a key belongs to a paper, beyond the numbers agreeing.
 * @param {{name:string}} key
 * @param {{name:string, id:string}} paper
 * @param {Set<string>} [sameDrop]  ids of the papers dropped together with the key
 * @returns {number} 0..7
 */
export function evidence(key, paper, sameDrop = new Set()) {
  let score = 0;
  const sk = stemOf(key.name), sp = stemOf(paper.name);
  if (sk && sk === sp) score += 4;
  if (sameDrop.has(paper.id)) score += 2;
  const a = seriesOf(key.name), b = seriesOf(paper.name);
  if (a.length && a.join('|') === b.join('|')) score += 1;
  return score;
}

/**
 * Which paper does a key belong to?
 * @param {{name:string, nums:number[]}} key
 * @param {{id:string, name:string, nums:number[]}[]} papers  papers that can take answers
 * @param {Set<string>} [sameDrop]
 * @returns {{ attach: Object|null, ask: Object[]|null, fits: Object[] }}
 *   attach: the one paper; ask: papers to choose from; both null: none fits
 */
export function pickPaper(key, papers, sameDrop = new Set()) {
  const fits = papers.filter((p) => numbersAgree(key.nums, p.nums));
  if (!fits.length) return { attach: null, ask: null, fits };
  if (fits.length === 1) return { attach: fits[0], ask: null, fits };
  const scored = fits.map((p) => ({ p, s: evidence(key, p, sameDrop) })).sort((x, y) => y.s - x.s);
  if (scored[0].s > scored[1].s) return { attach: scored[0].p, ask: null, fits };
  return { attach: null, ask: scored.filter((x) => x.s === scored[0].s).map((x) => x.p), fits };
}

/**
 * And the other way round: a paper has just arrived, which of the waiting keys is its?
 * @param {{id:string, name:string, nums:number[]}} paper
 * @param {{id:string, name:string, nums:number[]}[]} keys  waiting keys
 */
export function pickKey(paper, keys, sameDrop = new Set()) {
  const fits = keys.filter((k) => numbersAgree(k.nums, paper.nums));
  if (!fits.length) return { attach: null, ask: null, fits };
  if (fits.length === 1) return { attach: fits[0], ask: null, fits };
  const scored = fits.map((k) => ({ k, s: evidence(k, paper, sameDrop) })).sort((x, y) => y.s - x.s);
  if (scored[0].s > scored[1].s) return { attach: scored[0].k, ask: null, fits };
  return { attach: null, ask: scored.filter((x) => x.s === scored[0].s).map((x) => x.k), fits };
}

/* ------------------------------------------------------------------ records */

const frac = (box, size) => {
  const c = (v) => Math.max(0, Math.min(1, v));
  const r = (v) => Math.round(v * 10000) / 10000;
  return [r(c((box.x0 - 2) / size.w)), r(c((box.y0 - 2) / size.h)), r(c((box.x1 + 2) / size.w)), r(c((box.y1 + 2) / size.h))];
};

/**
 * The source record of an answer-key file.
 * @param {Object} parsed  parsePaper() result with kind 'key'
 * @param {{sha256:string, name:string, pages:number}} file
 * @param {{now?:number, attachedTo?:string|null}} [opts]
 */
export function buildKeyRecord(parsed, file, opts = {}) {
  const sizes = new Map((parsed.pageSizes || []).map((p) => [p.n, p]));
  const answers = {}, where = {};
  for (const [n, L] of Object.entries(parsed.answers || {})) {
    answers[n] = L;
    const w = parsed.where && parsed.where[n];
    if (w) where[n] = { page: w.page, box: frac(w.box, sizes.get(w.page) || { w: 595, h: 842 }) };
  }
  const id = 'src:' + file.sha256;
  return {
    id, kind: 'source', v: 1, origin: { source: id },
    props: {
      format: 'pdf', role: 'answer_key', sha256: file.sha256, name: file.name, label: paperLabel(file.name), short: paperShortOf({ name: file.name }),
      parser: PARSER_VERSION, pages: file.pages, answers, where, count: Object.keys(answers).length, questions: [], exam: 'nuet',
      attached_to: opts.attachedTo ?? null, added: opts.now ?? Date.now(),
    },
    provenance: { by: 'ingest', upload: 'up:' + file.sha256.slice(0, 12) },
  };
}

/** The numbers of a stored key. */
export const keyNums = (rec) => Object.keys(rec.props.answers || {}).map(Number);

/**
 * Put a key's answers on a paper's records (in place). Questions the key has no
 * answer for keep what they had.
 * @param {Object[]} records  the paper's records (the source and the questions)
 * @param {Object} keyRec     a key record
 * @returns {{matched:number, total:number, changed:Object[]}}
 */
export function applyKey(records, keyRec) {
  const src = records.find((r) => r.kind === 'source');
  const qs = records.filter((r) => r.kind === 'question');
  const changed = [];
  let matched = 0;
  for (const q of qs) {
    const L = keyRec.props.answers[String(q.props.n)];
    if (!L) continue;
    matched++;
    const at = keyRec.props.where && keyRec.props.where[String(q.props.n)];
    if (q.props.answer !== L || (at && !q.props.answer_at)) {
      q.props.answer = L;
      if (at) q.props.answer_at = at;
      q.v = (q.v || 1) + 1;
      changed.push(q);
    }
    q.props.flags = (q.props.flags || []).filter((f) => !/^(the key says|no answer for this question)/.test(f));
    if (q.props.options && Object.keys(q.props.options).length && !(L in q.props.options)) q.props.flags.push(`the key says ${L}, which is not one of the options found`);
  }
  if (src) {
    src.props.answers_from = { name: keyRec.props.name, sha256: keyRec.props.sha256, matched, total: qs.length };
    if (Array.isArray(src.props.flags)) src.props.flags = src.props.flags.filter((f) => !/no answer key found/i.test(typeof f === 'string' ? f : (f && f.text) || ''));
    if (!changed.includes(src)) changed.push(src);
  }
  return { matched, total: qs.length, changed };
}

/* ------------------------------------------------------------------ the store */

const WORLD = 'world:';

/** Every stored source that is an answer key. */
export async function storedKeys(kv) {
  const out = [];
  for (const k of await kv.keys()) {
    if (!k.startsWith(WORLD + 'src:')) continue;
    const r = await kv.get(k);
    if (r && r.kind === 'source' && r.props && r.props.role === 'answer_key') out.push(r);
  }
  return out;
}

/**
 * Stored papers that can take answers from a key: papers (not keys) with a question that has none,
 * or that already took theirs from this very key.
 * @returns {Promise<{id:string, name:string, label:string, nums:number[], rec:Object}[]>}
 */
export async function papersWaiting(kv, keySha) {
  const out = [];
  const keys = await kv.keys();
  const recs = [];
  for (const k of keys) if (k.startsWith(WORLD) && !k.startsWith(WORLD + 'links:')) { const r = await kv.get(k); if (r && r.id && r.kind) recs.push(r); }
  const byId = new Map(recs.map((r) => [r.id, r]));
  for (const s of recs) {
    if (s.kind !== 'source' || (s.props && s.props.role === 'answer_key')) continue;
    const qs = (s.props.questions || []).map((id) => byId.get(id)).filter(Boolean);
    if (!qs.length) continue;
    const mine = s.props.answers_from && keySha && s.props.answers_from.sha256 === keySha;
    if (!qs.some((q) => !q.props.answer) && !mine) continue;
    if (s.props.answers_from && !mine) continue;
    out.push({ id: s.id, name: s.props.name, label: s.props.label, nums: qs.map((q) => q.props.n), rec: s });
  }
  return out;
}

/**
 * Put a stored key on a stored paper and write both. @returns {Promise<{matched:number,total:number}>}
 */
export async function attachStored(kv, paperSourceId, keyRec) {
  const src = await kv.get(WORLD + paperSourceId);
  const qs = [];
  for (const id of src.props.questions || []) { const q = await kv.get(WORLD + id); if (q) qs.push(q); }
  const { matched, total, changed } = applyKey([src, ...qs], keyRec);
  for (const r of changed) await kv.set(WORLD + r.id, r);
  const key = { ...keyRec, props: { ...keyRec.props, attached_to: paperSourceId } };
  await kv.set(WORLD + key.id, key);
  return { matched, total };
}
