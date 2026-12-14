// tools/ingest_local.mjs — runs the PDF ingest on his real papers. LOCAL ONLY.
//
//   node tools/ingest_local.mjs            the TSA papers and the 2026_NUET_* files in the repo folder
//                                          (an answer-key PDF is matched to its paper and the match is reported)
//   node tools/ingest_local.mjs file.pdf   any other file(s)
//   node tools/ingest_local.mjs --dump 14  also print question 14 of every file
//
// Needs the pdf.js *legacy* build for Node, which is not in the repo (the site
// uses the browser build in vendor/pdfjs). Install it anywhere outside the repo
// (`npm i pdfjs-dist`) and point PDFJS_NODE at legacy/build/pdf.mjs, or leave it
// where this script looks (see CANDIDATES). With no pdf.js or no PDFs it prints
// SKIP and exits 0, so it can sit next to the CI checks.
//
// It prints counts only (and, with --dump, text of one question to your own
// terminal). It writes nothing into the repo. Do not paste its output anywhere
// public: the numbers are fine, the question text is his.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const CANDIDATES = [
  process.env.PDFJS_NODE,
  path.join(os.tmpdir(), 'pj', 'package', 'legacy', 'build', 'pdf.mjs'),
  '/tmp/pj/package/legacy/build/pdf.mjs',
].filter(Boolean);
const pdfjsPath = CANDIDATES.find((p) => fs.existsSync(p));
const args = process.argv.slice(2);
const dumpAt = args.includes('--dump') ? Number(args[args.indexOf('--dump') + 1]) : null;
let files = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--dump'));
if (!files.length) files = fs.readdirSync(root).filter((f) => /^(TSA_|2026_NUET).*\.pdf$/i.test(f)).map((f) => path.join(root, f));
files = files.filter((f) => fs.existsSync(f));

if (!pdfjsPath) { console.log('ingest_local: SKIP (no pdf.js for Node: npm i pdfjs-dist outside the repo, set PDFJS_NODE to legacy/build/pdf.mjs)'); process.exit(0); }
if (!files.length) { console.log('ingest_local: SKIP (no PDFs found: the TSA papers are local only)'); process.exit(0); }

const lib = await import(pathToFileURL(pdfjsPath).href);
const { extractPages } = await import('../src/world/ingest/extract.js');
const { parsePaper } = await import('../src/world/ingest/pdf.js');
const { buildPaper } = await import('../src/world/ingest/records.js');
const { MATH_UNCERTAIN } = await import('../src/world/ingest/pdf.js');
const keysMod = await import('../src/world/ingest/keys.js');
const readPaper = [], readKeys = [];

let bad = 0;
for (const file of files) {
  const buf = fs.readFileSync(file);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const t0 = Date.now();
  const doc = await lib.getDocument({ data: new Uint8Array(buf), verbosity: 0, fontExtraProperties: true }).promise;
  const pages = await extractPages(doc, lib, { yieldEvery: false });
  const t1 = Date.now();
  const parsed = parsePaper(pages);
  const paper = buildPaper(parsed, { sha256: sha, name: path.basename(file), pages: doc.numPages });
  const t2 = Date.now();
  if (parsed.refused) { console.log(`\n== ${path.basename(file)}: REFUSED: ${parsed.refused}`); bad++; continue; }
  if (parsed.kind === 'key') {
    const rec = keysMod.buildKeyRecord(parsed, { sha256: sha, name: path.basename(file), pages: doc.numPages });
    console.log(`\n== ${path.basename(file)}  (${doc.numPages} pages): ANSWER KEY, not a paper`);
    console.log(`label: ${rec.props.label}   answers: ${rec.props.count}   located on the page: ${Object.keys(rec.props.where).length}   letters: ${[...new Set(Object.values(rec.props.answers))].sort().join('')}`);
    readKeys.push(rec);
    continue;
  }
  const qs = parsed.questions;
  const count = (f) => qs.filter(f).length;
  const flagged = qs.filter((q) => q.flags.length);
  console.log(`\n== ${path.basename(file)}  (${doc.numPages} pages, extract ${t1 - t0} ms, parse ${t2 - t1} ms)`);
  console.log(`label: ${paper.summary.label}`);
  if ((parsed.decoded || []).length) console.log('decoded fonts: ' + parsed.decoded.map((d) => `${d.font} +${d.offset}${d.score == null ? '' : ' score ' + d.score}${d.borderline ? ' BORDERLINE' : ''}`).join('; '));
  console.log(`questions found: ${qs.length} / ${parsed.expected}   missing: ${parsed.missing.join(',') || 'none'}`);
  console.log(`answers matched: ${count((q) => q.answer)} / ${parsed.expected}   key entries: ${Object.keys(parsed.answers).length}`);
  console.log(`CT ${count((q) => q.skill === 'CT')} / PS ${count((q) => q.skill === 'PS')}   CT with an argument split off: ${count((q) => q.skill === 'CT' && q.stimulus)}`);
  const optCounts = {};
  qs.forEach((q) => { const k = Object.keys(q.options).length; optCounts[k] = (optCounts[k] || 0) + 1; });
  console.log(`options per question: ${Object.entries(optCounts).map(([k, n]) => `${n}x${k}`).join(', ')}   all options found: ${count((q) => Object.keys(q.options).length >= 2 && Object.values(q.options).every((v) => v) )}`);
  console.log(`options: all five ${count((q) => Object.keys(q.options).length === 5)}, picture options ${count((q) => Object.keys(q.optionImages).length)} questions (${qs.reduce((a, q) => a + Object.keys(q.optionImages).length, 0)} crops)`);
  console.log(`tables: ${qs.reduce((a, q) => a + q.tables.length, 0)} in ${count((q) => q.tables.length)} questions   figures: ${qs.reduce((a, q) => a + q.figures.length, 0)} in ${count((q) => q.figures.length)} questions`);
  console.log(`spanning pages: ${count((q) => q.pages.length > 1)}   flagged: ${flagged.length}   paper flags: ${parsed.flags.length}`);
  const types = {};
  qs.forEach((q) => { const k = q.ctype || 'PS'; types[k] = (types[k] || 0) + 1; });
  console.log('types:', JSON.stringify(types));
  const failures = [];
  for (let n = 1; n <= parsed.expected; n++) {
    const q = qs.find((x) => x.n === n);
    if (!q) { failures.push(`Q${n}: not found`); continue; }
    if (!q.answer) failures.push(`Q${n}: no answer`);
    if (Object.keys(q.options).length < 2) failures.push(`Q${n}: ${Object.keys(q.options).length} options`);
    if (!q.text && !Object.keys(q.optionImages).length) failures.push(`Q${n}: no question text`);
    for (const [L, v] of Object.entries(q.options)) if (!v && !q.optionImages[L]) failures.push(`Q${n}: option ${L} is empty`);
  }
  failures.push(...parsed.flags.filter((x) => !/no answer key found in the file/.test(x) || parsed.questions.some((q) => q.answer)));
  // maths: which questions have a stacked fraction or a radical, and was each read with confidence
  const mathQs = qs.filter((q) => /\\frac|\\sqrt/.test([q.text, q.stimulus || '', ...Object.values(q.options)].join(' ')));
  if (mathQs.length) {
    console.log(`maths: ${parsed.mathStats.fractions} fractions, ${parsed.mathStats.radicals} radicals read; ${mathQs.length} questions have them, ${mathQs.filter((q) => q.flags.includes(MATH_UNCERTAIN)).length} of those flagged "${MATH_UNCERTAIN}"`);
    const fr = mathQs.filter((q) => /\\frac/.test([q.text, q.stimulus || '', ...Object.values(q.options)].join(' ')));
    console.log(`  with a fraction: ${fr.map((q) => 'Q' + q.n + (q.flags.includes(MATH_UNCERTAIN) ? ' (flagged: shows its picture)' : ' (reconstructed)')).join(', ') || 'none'}`);
    const ra = mathQs.filter((q) => /\\sqrt/.test([q.text, q.stimulus || '', ...Object.values(q.options)].join(' ')));
    console.log(`  with a radical:  ${ra.map((q) => 'Q' + q.n).join(', ') || 'none'}`);
  }
  readPaper.push({ file, sha, parsed, paper });
  console.log(`failures (${failures.length}):`);
  failures.forEach((f) => console.log('  ' + f));
  console.log('flags by question:');
  flagged.forEach((q) => console.log(`  Q${q.n}: ${q.flags.join(' | ')}`));
  const probs = paper.problems;
  console.log(`schema problems in records: ${probs.length}`);
  probs.slice(0, 8).forEach((p) => console.log('  ' + p));
  const sz = (o) => JSON.stringify(o).length;
  console.log(`records: ${paper.records.length} (${Math.round(paper.records.reduce((a, r) => a + sz(r), 0) / 1024)} KB without images)   crops to render: ${paper.cropJobs.length}`);
  if (dumpAt) {
    const q = qs.find((x) => x.n === dumpAt);
    if (q) console.log('\n--- Q' + q.n + ' ---\n' + JSON.stringify({ ...q, place: undefined }, null, 1));
  }
  if (failures.length || probs.length || qs.length !== parsed.expected) bad++;
}
// answer keys: which paper is each one for
for (const key of readKeys) {
  const papers = readPaper.filter((p) => p.parsed.questions.length && p.parsed.questions.some((q) => !q.answer))
    .map((p) => ({ id: p.paper.sourceId, name: path.basename(p.file), label: p.paper.summary.label, nums: p.parsed.questions.map((q) => q.n), p }));
  const same = new Set(papers.map((p) => p.id));         // dropped in the same run
  const pick = keysMod.pickPaper({ name: key.props.name, nums: keysMod.keyNums(key) }, papers, same);
  console.log(`\nanswer key ${key.props.name}: ${pick.attach ? 'attaches to ' + pick.attach.name : pick.ask ? 'fits several: ' + pick.ask.map((p) => p.name).join(', ') + ' (he would be asked)' : 'fits no paper here (kept waiting)'}`);
  if (pick.attach) {
    const recs = pick.attach.p.paper.records;
    const r = keysMod.applyKey(recs, key);
    const sample = recs.find((x) => x.kind === 'question' && x.props.answer_at);
    console.log(`  answers attached: ${r.matched} / ${r.total}   with their place on the key page: ${recs.filter((x) => x.kind === 'question' && x.props.answer_at).length}`);
    const wrong = recs.filter((x) => x.kind === 'question' && x.props.flags.some((f) => /^the key says/.test(f)));
    console.log(`  answers that are not one of the options found: ${wrong.length}${wrong.length ? ' (' + wrong.map((x) => 'Q' + x.props.n).join(', ') + ')' : ''}`);
    console.log(`  the paper's source records: answers_from ${JSON.stringify(recs.find((x) => x.kind === 'source').props.answers_from)}`);
    const s = pick.attach.p.paper.summary; s.answers = r.matched; s.answersFrom = { name: key.props.name, matched: r.matched, total: r.total };
    const { summaryLine } = await import('../src/world/ingest/records.js');
    console.log('  summary: ' + summaryLine(s));
  }
}
process.exit(0);
