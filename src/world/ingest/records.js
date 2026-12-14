/**
 * world/ingest/records.js — what the parser found, as World records (D1).
 *
 * Pure. `buildPaper(parsed, file)` turns the parser's questions into:
 *   - one `source`   (sha256, name, pages: the PDF itself is not kept in a record)
 *   - a `question`   per question: text, options (or option_images), answer, type,
 *                    skill/ctype, tables, flags, text_from 'layer', verified false
 *   - a `passage`    per Critical Thinking argument, linked from its question
 *   - a `figure`     per drawing and per picture option; the image is filled in
 *                    later from `cropJobs` (the browser renders it, see crops.js)
 *   - links          `figure_of` (figure -> question) and `in_context` (question -> passage)
 *
 * Ids come from the file's sha256 and the question number, so the same file
 * dropped again makes the same ids (the store skips what it already has) and
 * nothing is ever a second copy.
 *
 * Why `passage` and not `context`: schema.js says `context` is a stimulus shared
 * by several questions; a TSA argument belongs to one question and is read as
 * text, which is what the passage page (S2) will open as a book. The question
 * keeps `props.passage = "p:..."` and the same link as an `in_context` record.
 */
import { validate } from '../schema.js';
import { paperLabel, paperShortOf } from './picker.js';
import { MATH_UNCERTAIN } from './pdf.js';

export { paperLabel };

/** Bump when parsing changes what a paper's records mean: a paper read by an older reader is re-read when its file is dropped again (store.js rereadReason). */
export const PARSER_VERSION = 3;

/** The short form for the chip: "TSA Oxford 2017 Section 1" -> "TSA 2017". */
export function paperShort(label) {
  return paperShortOf({ name: label });
}

const frac = (box, size) => {
  const c = (v) => Math.max(0, Math.min(1, v));
  const pad = 3;
  const r = (v) => Math.round(v * 10000) / 10000;
  return [r(c((box.x0 - pad) / size.w)), r(c((box.y0 - pad) / size.h)), r(c((box.x1 + pad) / size.w)), r(c((box.y1 + pad) / size.h))];
};

/**
 * @param {Object} parsed  parsePaper() result
 * @param {{sha256:string, name:string, pages:number}} file
 * @param {{now?: number}} [opts]
 * @returns {{
 *   records: Object[], links: Object[], cropJobs: {id:string, page:number, box:number[]}[],
 *   summary: Object, problems: string[], sourceId: string,
 * }}
 */
export function buildPaper(parsed, file, opts = {}) {
  const sha12 = file.sha256.slice(0, 12);
  const sourceId = 'src:' + file.sha256;
  const label = paperLabel(file.name), short = paperShortOf({ name: file.name, pdf_year: parsed.titleYear });
  const upload = 'up:' + sha12;
  const prov = { by: 'ingest', upload };
  const sizes = new Map((parsed.pageSizes || []).map((p) => [p.n, p]));
  const records = [], links = [], cropJobs = [];
  const qids = [];

  for (const q of parsed.questions) {
    const id = `q:${sha12}-${q.n}`;
    const size = sizes.get(q.place.page) || { w: 595, h: 842 };
    const place = { page: q.place.page, box: frac(q.place.box, size) };
    const figIds = [];
    q.figures.forEach((f, k) => {
      const fid = `f:${sha12}-${q.n}-${k + 1}`;
      const box = frac(f.box, sizes.get(f.page) || size);
      records.push({ id: fid, kind: 'figure', v: 1, origin: { source: sourceId, place: { page: f.page, box } }, props: { role: 'figure', question: id, image: null }, provenance: prov });
      links.push({ from: fid, rel: 'figure_of', to: id, provenance: prov });
      cropJobs.push({ id: fid, page: f.page, box });
      figIds.push(fid);
    });
    const optionImages = {};
    for (const [L, oi] of Object.entries(q.optionImages)) {
      const fid = `f:${sha12}-${q.n}-${L}`;
      const box = frac(oi.box, sizes.get(oi.page) || size);
      optionImages[L] = { page: oi.page, box, figure: fid };
      records.push({ id: fid, kind: 'figure', v: 1, origin: { source: sourceId, place: { page: oi.page, box } }, props: { role: 'option', letter: L, question: id, image: null }, provenance: prov });
      links.push({ from: fid, rel: 'figure_of', to: id, provenance: prov });
      cropJobs.push({ id: fid, page: oi.page, box });
    }
    let passage = null;
    if (q.stimulus) {
      passage = `p:${sha12}-${q.n}`;
      records.push({ id: passage, kind: 'passage', v: 1, origin: { source: sourceId, place }, props: { text: q.stimulus, lang: 'en', text_from: 'layer', for: id }, provenance: prov });
      links.push({ from: id, rel: 'in_context', to: passage, provenance: prov });
    }
    // a question whose math could not be read with confidence is shown as the picture of its place on the page
    const crops = [];
    if (q.flags.includes(MATH_UNCERTAIN)) {
      (q.segBoxes || []).forEach((sb, k) => {
        const fid = `f:${sha12}-${q.n}-q${k + 1}`;
        const box = frac(sb.box, sizes.get(sb.page) || size);
        records.push({ id: fid, kind: 'figure', v: 1, origin: { source: sourceId, place: { page: sb.page, box } }, props: { role: 'question', question: id, image: null }, provenance: prov });
        links.push({ from: fid, rel: 'figure_of', to: id, provenance: prov });
        cropJobs.push({ id: fid, page: sb.page, box });
        crops.push(fid);
      });
    }
    const props = {
      text: q.text, options: q.options, answer: q.answer, type: 'single',
      context: null, passage, tables: q.tables, lang: 'en', flags: q.flags,
      text_from: 'layer', verified: false,
      n: q.n, skill: q.skill, ctype: q.ctype, figures: figIds,
    };
    if (crops.length) props.crops = crops;
    if (q.answer && parsed.where && parsed.where[q.n]) { const w = parsed.where[q.n]; props.answer_at = { page: w.page, box: frac(w.box, sizes.get(w.page) || size) }; }
    if (Object.keys(optionImages).length) props.option_images = optionImages;
    records.push({ id, kind: 'question', v: 1, origin: { source: sourceId, place }, props, provenance: prov });
    qids.push(id);
  }

  const source = {
    id: sourceId, kind: 'source', v: 1, origin: { source: sourceId },
    props: { format: 'pdf', sha256: file.sha256, name: file.name, label, short, pdf_year: parsed.titleYear ?? null, parser: PARSER_VERSION, decoded: (parsed.decoded || []).map((d) => ({ font: d.font, offset: d.offset, score: d.score })), pages: file.pages, questions: qids, exam: 'nuet', added: opts.now ?? Date.now() },
    provenance: prov,
  };
  records.unshift(source);

  const qs = parsed.questions;
  const flagged = qs.filter((q) => q.flags.length);
  const summary = {
    label, short, questions: qs.length, expected: parsed.expected,
    answers: qs.filter((q) => q.answer).length,
    ct: qs.filter((q) => q.skill === 'CT').length, ps: qs.filter((q) => q.skill === 'PS').length,
    flagged: flagged.length,
    flagList: [...parsed.flags.map((t) => ({ n: null, text: t })), ...flagged.flatMap((q) => q.flags.map((t) => ({ n: q.n, text: t })))],
    figures: records.filter((r) => r.kind === 'figure' && r.props.role !== 'question').length,
    math: parsed.mathStats || { fractions: 0, radicals: 0, uncertain: 0 },
    uncertainQuestions: qs.filter((q) => q.flags.includes(MATH_UNCERTAIN)).length,
    answersFrom: null,
    tables: qs.reduce((a, q) => a + q.tables.length, 0),
    pictureOptions: qs.filter((q) => Object.keys(q.optionImages).length).length,
  };
  const check = validate(records, links);
  // a paper whose answers are in another file has no answers yet: that is not a fault
  const problems = parsed.keyPage >= 0 ? check.problems : check.problems.filter((p) => !/\.answer: missing/.test(p));
  return { records, links, cropJobs, summary, problems, sourceId };
}

/**
 * The one plain line the modal shows after a drop.
 *   "TSA Oxford 2017 Section 1: 50 questions, 50 answers, 25 CT / 25 PS, 1 flagged"
 *   "NUET 2026 Math \u00b7 Wave 1: 23 questions, answers from 2026_NUET_Math_Wave1_Answers.pdf (23/23), 2 flagged"
 *   "NUET 2026 Math \u00b7 Wave 1: 23 questions, no answers yet (add its answer key)"
 */
export function summaryLine(s) {
  const parts = [`${s.label}: ${s.questions} questions`];
  if (s.answersFrom) parts.push(`answers from ${s.answersFrom.name} (${s.answersFrom.matched}/${s.answersFrom.total})`);
  else if (s.answers) parts.push(`${s.answers} answers`);
  else parts.push('no answers yet (add its answer key)');
  if (s.ct) parts.push(`${s.ct} CT / ${s.ps} PS`);
  if (s.flagged) parts.push(`${s.flagged} flagged`);
  return parts.join(', ');
}
