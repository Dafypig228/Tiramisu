/**
 * desk/pdf/papers.js — which papers there are to open, and what the Desk needs to know about one.
 *
 * From the records the ingest wrote (world/ingest/store.js): one `source` per
 * PDF, a `question` per question with `origin.place` ({ page, box } as
 * fractions) and, when the key is known, `props.answer` and `props.answer_at`
 * (where in the key file that answer is written).
 *
 * The functions take the store as an argument ({ get, keys }) so they run in Node.
 */
import { WORLD } from '../../world/ingest/store.js';

/**
 * Every ingested paper (not the answer keys), newest first.
 * @param {{get:Function,keys:Function}} kv
 * @returns {Promise<{ sha: string, id: string, label: string, short: string, pages: number, questions: number, added: number }[]>}
 */
export async function listPapers(kv) {
  const out = [];
  for (const k of await kv.keys()) {
    if (!k.startsWith(WORLD + 'src:')) continue;
    const r = await kv.get(k);
    if (!r || r.kind !== 'source' || !r.props || r.props.format !== 'pdf' || r.props.role === 'answer_key') continue;
    out.push({ sha: r.props.sha256, id: r.id, label: r.props.label || r.props.name, short: r.props.short || r.props.label || '', pages: r.props.pages || 0, questions: (r.props.questions || []).length, added: r.props.added || 0 });
  }
  return out.sort((a, b) => b.added - a.added);
}

/**
 * One paper for the Desk.
 * @param {{get:Function}} kv
 * @param {string} sha
 * @returns {Promise<null | {
 *   sha: string, label: string, name: string, pages: number,
 *   source: Object,
 *   questions: { id: string, n: number, page: number, box: number[], answer: any, answer_at: any }[],
 *   key: { sha: string, name: string, pages: number, same: boolean } | null,
 * }>}
 */
export async function loadPaper(kv, sha) {
  const src = await kv.get(WORLD + 'src:' + sha);
  if (!src || src.kind !== 'source') return null;
  const questions = [];
  for (const id of src.props.questions || []) {
    const q = await kv.get(WORLD + id);
    if (!q || !q.props || !q.origin || !q.origin.place) continue;
    questions.push({ id: q.id, n: q.props.n, page: q.origin.place.page, box: q.origin.place.box, answer: q.props.answer ?? null, answer_at: q.props.answer_at || null });
  }
  questions.sort((a, b) => a.n - b.n);
  let key = null;
  const from = src.props.answers_from;
  if (from && from.sha256) {
    const kr = await kv.get(WORLD + 'src:' + from.sha256);
    key = { sha: from.sha256, name: from.name, pages: (kr && kr.props && kr.props.pages) || 0, same: from.sha256 === sha };
  } else if (questions.some((q) => q.answer_at)) key = { sha, name: src.props.name, pages: src.props.pages || 0, same: true };
  return { sha, label: src.props.label || src.props.name, name: src.props.name, pages: src.props.pages || 0, source: src, questions, key };
}
