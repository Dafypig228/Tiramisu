/**
 * tools/check_ingest.mjs — the PDF ingest, on small made-up pages.
 *
 * Called from tools/check.mjs, so it runs in CI where his PDFs are not. The
 * "pages" below are hand-built text runs and ruling lines in the parser's page
 * model (src/world/ingest/pdf.js). No sentence here comes from any real paper.
 */
import { parsePaper, ctType, buildLines, findTables, parseAnswerKey, bodyFontSize, MATH_UNCERTAIN } from '../src/world/ingest/pdf.js';
import { restructureMath, splitAtX, assemble } from '../src/world/ingest/mathlayout.js';
import { stemOf, seriesOf, numbersAgree, evidence, pickPaper, pickKey, buildKeyRecord, applyKey, papersWaiting, attachStored, storedKeys, keyNums } from '../src/world/ingest/keys.js';
import { paperLabel as paperLabelOf } from '../src/world/ingest/picker.js';
import { PARSER_VERSION, buildPaper, paperLabel, paperShort, summaryLine } from '../src/world/ingest/records.js';
import { worldToQ, tableHtml, textHtml } from '../src/world/ingest/toq.js';
import { paperYear, paperShortOf, parseSearch, nuetMatch, paperChips, groupByPaper, typeOf, qnOf, paperKeyOf } from '../src/world/ingest/picker.js';
import { decodeFonts, dropRunning, shiftText, wordHits } from '../src/world/ingest/decode.js';
import { examOf } from '../src/world/exam.js';
import { savePaper, loadWorldQuestions, findSource, WORLD, rereadReason, staleIds, replacePaper, recordsOfSource, loadWorld } from '../src/world/ingest/store.js';

/** One text run. y is the baseline from the top of the page. */
const T = (s, x0, y1, o = {}) => {
  const fs = o.fs ?? 11, w = o.w ?? s.length * fs * 0.5;
  return { s, x0, x1: x0 + w, y0: y1 - fs * 0.85, y1, fs, bold: !!o.bold, rot: false };
};
const H = (x0, x1, y) => ({ x0, x1, y0: y, y1: y });
const V = (x, y0, y1) => ({ x0: x, x1: x, y0, y1 });
const R = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });
const page = (n, items, lines = [], shapes = []) => ({ n, w: 595, h: 842, items, lines, shapes });

function options(x, y, texts, step = 25) {
  return texts.flatMap((t, i) => [T('ABCDE'[i], x, y + i * step, { bold: true, w: 8 }), T(t, x + 21, y + i * step - 1)]);
}

/** A three-page paper: a Critical Thinking question with a glued number, a table question with an option grid, a question over a page break with picture options, and a key. */
function fixture() {
  const p1 = [
    T('3', 295, 45, { w: 6 }), T('© UCLES 2099', 50, 804, { fs: 8 }),
    // Q1: the number is glued to the first line, and sits left of the body column
    T('1 The council banned cars from the centre.', 50, 100, { w: 250 }),
    T('Traffic fell, so the ban worked well overall.', 80, 112.6, { w: 250 }),
    T('Shops downtown still reported fewer visitors.', 80, 125.2, { w: 250 }),
    T('Which one of the following is the main conclusion of the above argument?', 80, 152, { w: 380 }),
    ...options(80, 182, ['The ban worked.', 'Shops lost visitors.', 'Cars are bad.', 'Traffic fell by half.', 'Nothing changed.']),
    // Q2: a table, then an option grid (A B / C D / E), one option with a superscript
    T('2', 51, 330, { bold: true, w: 6 }),
    T('A box has the sizes in the table below.', 80, 330, { w: 250 }),
    T('wide', 90, 356), T('tall', 160, 356), T('deep', 230, 356),
    T('3', 90, 372), T('4', 160, 372), T('5', 230, 372),
    T('How many cubic units does the box hold?', 80, 420, { w: 250 }),
    T('A', 80, 450, { bold: true, w: 8 }), T('60 m', 101, 449, { w: 20 }), T('3', 121.5, 445, { fs: 7, w: 4 }),
    T('B', 280, 450, { bold: true, w: 8 }), T('12', 301, 449),
    T('C', 80, 475, { bold: true, w: 8 }), T('47', 101, 474),
    T('D', 280, 475, { bold: true, w: 8 }), T('33', 301, 474),
    T('E', 80, 500, { bold: true, w: 8 }), T('9', 101, 499),
    // Q3 begins low on the page and continues on the next one
    T('3', 51, 700, { bold: true, w: 6 }),
    T('Two friends are comparing how far they walked,', 80, 700, { w: 300 }),
  ];
  const l1 = [H(80, 280, 340), H(80, 280, 360), H(80, 280, 380), V(80, 340, 380), V(150, 340, 380), V(220, 340, 380), V(280, 340, 380)];
  const p2 = [
    T('4', 295, 45, { w: 6 }), T('© UCLES 2099', 50, 804, { fs: 8 }),
    T('and each says the other went further.', 80, 100, { w: 250 }),
    T('How far did the first friend walk?', 80, 150, { w: 250 }),
    ...options(80, 180, ['2 km', '3 km', '4 km', '5 km', '6 km']),
    T('4', 51, 330, { bold: true, w: 6 }),
    T('The picture below shows a plan.', 80, 330, { w: 250 }),
    T('Which one of the following shapes can be drawn from the plan?', 80, 460, { w: 330 }),
    T('A', 80, 490, { bold: true, w: 8 }), T('B', 280, 490, { bold: true, w: 8 }),
    T('C', 80, 600, { bold: true, w: 8 }), T('D', 280, 600, { bold: true, w: 8 }),
    T('E', 80, 710, { bold: true, w: 8 }),
  ];
  const s2 = [R(100, 350, 260, 440),                          // the figure in the stem
    R(110, 500, 160, 560), R(310, 500, 360, 560), R(110, 610, 160, 670), R(310, 610, 360, 670), R(110, 720, 160, 780)];  // five picture options
  const key = [T('Answer key', 80, 90, { bold: true, w: 70 })];
  const ans = ['E', 'C', 'A', 'D', 'B', 'B', 'A', 'C'];
  ans.forEach((a, i) => { key.push(T(String(i + 1), 100, 130 + i * 15, { w: 6 })); key.push(T(a, 180, 130 + i * 15, { w: 7 })); });
  return [page(1, p1, l1), page(2, p2, [], s2), page(3, key)];
}

export async function runIngestChecks(expect) {
  const pages = fixture();
  const out = parsePaper(pages);
  const q = (n) => out.questions.find((x) => x.n === n);

  // numbers: bold, glued, in sequence; the key page is not a question page
  expect('ingest: finds questions 1 to 4', out.questions.map((x) => x.n).join(',') === '1,2,3,4');
  expect('ingest: the glued number "1 The council..." is split off the text', q(1) && q(1).stimulus.startsWith('The council banned cars') && !/^1\b/.test(q(1).stimulus));
  expect('ingest: the key lists 8 and the paper has 4, so 5 to 8 are reported missing', out.missing.join(',') === '5,6,7,8');
  expect('ingest: page furniture (page number, copyright) is not question text', !out.questions.some((x) => /UCLES|^\d+$/.test(x.text)));

  // answers
  expect('ingest: answers come from the key page', q(1).answer === 'E' && q(2).answer === 'C' && q(4).answer === 'D');
  const k = parseAnswerKey(pages, 11);
  expect('ingest: parseAnswerKey reads number-letter rows and finds the page', k.firstPage === 2 && k.map[8] === 'C');
  const glueKey = [page(1, [T('Correct Answer', 50, 60, { w: 80 }), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n, i) => T(`${n}. ${'ABCDEABCD'[i]}`, 100, 100 + i * 14, { w: 20 }))])];
  expect('ingest: a key written "1. A" in one run is read too', parseAnswerKey(glueKey, 11).map[9] === 'D');

  // options and the column rule
  expect('ingest: Q1 has five options, text on the letter\'s row', Object.keys(q(1).options).join('') === 'ABCDE' && q(1).options.D === 'Traffic fell by half.');
  expect('ingest: Q2 options in a grid keep their own cell', q(2).options.B === '12' && q(2).options.D === '33' && q(2).options.E === '9');
  expect('ingest: a superscript run becomes $^{3}$', q(2).options.A === '60 m$^{3}$');
  expect('ingest: Q3 continues on the next page and takes its options there', q(3).pages.join() === '1,2' && q(3).options.C === '4 km' && /^Two friends.*each says the other went further\./.test(q(3).text));
  expect('ingest: Q4 starts a new question on page 2, not part of Q3', !/picture below/.test(q(3).text));

  // tables
  expect('ingest: Q2 has a real table from the ruling lines', q(2).tables.length === 1 && q(2).tables[0].length === 2 && q(2).tables[0][0].join('|') === 'wide|tall|deep' && q(2).tables[0][1].join('|') === '3|4|5');
  expect('ingest: the table is a [[table:0]] placeholder in the text, and its words are not', /\[\[table:0\]\]/.test(q(2).text) && !/wide/.test(q(2).text));
  const emptyGrid = findTables([H(0, 90, 0), H(0, 90, 30), H(0, 90, 60), V(0, 0, 60), V(45, 0, 60), V(90, 0, 60)], [], 11);
  expect('ingest: a drawn grid with no words in it is not a table', emptyGrid.length === 0);

  // figures and picture options
  expect('ingest: Q4 has one figure from the drawing in the stem', q(4).figures.length === 1 && q(4).figures[0].page === 2);
  expect('ingest: Q4 picture options: one crop per letter, letter included', Object.keys(q(4).optionImages).join('') === 'ABCDE' && q(4).optionImages.D.box.y0 < 600 + 1);
  expect('ingest: picture options are not also figures', q(4).figures.length === 1);

  // CT: stimulus split and type
  expect('ingest: Q1 is Critical Thinking, main conclusion, with the argument split off', q(1).skill === 'CT' && q(1).ctype === 'main conclusion' && /^Which one of the following is the main conclusion/.test(q(1).text) && q(1).stimulus.includes('Shops downtown'));
  expect('ingest: the argument is two lines of one paragraph, joined', !q(1).stimulus.includes('\n'));
  expect('ingest: Q2 is Problem Solving, nothing split off', q(2).skill === 'PS' && q(2).stimulus === null);
  const wording = [
    ['Which one of the following best expresses the main conclusion of the above argument?', 'main conclusion'],
    ['Which one of the following can be drawn as a conclusion from the above passage?', 'drawing a conclusion'],
    ['Which one of the following is an underlying assumption of the above argument?', 'assumption'],
    ['Which one of the following, if true, most strengthens the above argument?', 'strengthen'],
    ['Which one of the following, if true, most weakens the above argument?', 'weaken'],
    ['Which one of the following best expresses the flaw in the above argument?', 'flaw'],
    ['Which one of the following most closely parallels the reasoning used in the above argument?', 'matching arguments'],
    ['Which one of the following illustrates the principle used in the above argument?', 'principle'],
    ['How many cubic units does the box hold?', null],
    ['What is the lowest price he can pay?', null],
  ];
  expect('ingest: type tags from the wording', wording.every(([t, want]) => ctType(t) === want));

  // text lines
  const lines = buildLines([T('2 m', 80, 100, { w: 17 }), T('2 ', 97, 96, { fs: 7, w: 4 }), T('is $5.00', 101, 100, { w: 30 })], 11);
  expect('ingest: a dollar sign is escaped and a superscript is inline', lines.length === 1 && lines[0].text === '2 m$^{2}$ is \\$5.00');
  expect('ingest: body font size is the commonest one', bodyFontSize(pages) === 11);

  // records: ids, source, links, schema
  const sha = 'ab12cd34ef56'.repeat(5) + 'abcd';
  const a = buildPaper(out, { sha256: sha, name: 'TSA_Oxford_2017_Section_1_with_answers.pdf', pages: 3 }, { now: 1 });
  const b = buildPaper(parsePaper(fixture()), { sha256: sha, name: 'TSA_Oxford_2017_Section_1_with_answers.pdf', pages: 3 }, { now: 2 });
  const c = buildPaper(parsePaper(fixture()), { sha256: 'ff'.repeat(32), name: 'x.pdf', pages: 3 });
  expect('ingest: the records pass world/schema validate()', a.problems.length === 0);
  expect('ingest: ids are stable across re-uploads (same file, same ids)', a.records.map((r) => r.id).join() === b.records.map((r) => r.id).join());
  expect('ingest: a different file gets different ids', !c.records.some((r) => a.records.some((s) => s.id === r.id)));
  expect('ingest: ids are derived from the sha and the number', a.records.some((r) => r.id === `q:${sha.slice(0, 12)}-14`) === false && a.records.some((r) => r.id === `q:${sha.slice(0, 12)}-3`));
  expect('ingest: no duplicate ids in one paper', new Set(a.records.map((r) => r.id)).size === a.records.length);
  expect('ingest: the argument is a passage record linked in_context from its question', a.records.some((r) => r.kind === 'passage' && r.props.for === `q:${sha.slice(0, 12)}-1`) && a.links.some((l) => l.rel === 'in_context' && l.from === `q:${sha.slice(0, 12)}-1`));
  expect('ingest: each figure is linked figure_of its question and has a crop job', a.links.filter((l) => l.rel === 'figure_of').length === 6 && a.cropJobs.length === 6);
  expect('ingest: records keep the place in the source as page fractions', a.records.filter((r) => r.kind === 'question').every((r) => r.origin.place.box.every((v) => v >= 0 && v <= 1)));
  expect('ingest: the source record holds sha256 and name but not the file', a.records[0].kind === 'source' && a.records[0].props.sha256 === sha && a.records[0].props.name.endsWith('.pdf'));
  expect('ingest: layer text is marked text_from layer, not verified', a.records.filter((r) => r.kind === 'question').every((r) => r.props.text_from === 'layer' && r.props.verified === false));
  expect('ingest: label and short label', paperLabel('TSA_Oxford_2017_Section_1_with_answers.pdf') === 'TSA Oxford 2017 Section 1' && paperShort('TSA Oxford 2017 Section 1') === 'TSA 2017');
  expect('ingest: the summary line is one plain line', /^TSA Oxford 2017 Section 1: 4 questions, 4 answers, 1 CT \/ 3 PS/.test(summaryLine(a.summary)));

  // what the card gets
  const recs = new Map(a.records.map((r) => [r.id, r]));
  for (const r of a.records) if (r.kind === 'figure') r.props.image = 'data:image/png;base64,AAAA';
  const qc = worldToQ(recs.get(`q:${sha.slice(0, 12)}-1`), recs);
  expect('ingest: the card question is a NUET mcq with a chip like "TSA 2017 · Q1"', qc.exam === 'nuet' && qc.type === 'mcq' && qc.num === 'TSA 2017 · Q1' && qc.topic === 'NUET · Critical thinking' && qc.answer === 'E');
  expect('ingest: examOf says NUET for an ingested question', examOf(qc) === 'nuet');
  expect('ingest: the argument shows above the question stem', qc.prompt.indexOf('The council banned') > -1 && qc.prompt.indexOf('The council banned') < qc.prompt.indexOf('Which one of the following'));
  const q2c = worldToQ(recs.get(`q:${sha.slice(0, 12)}-2`), recs);
  expect('ingest: a table shows as a real <table> in the prompt', /<table/.test(q2c.prompt) && /<td[^>]*>wide<\/td>/.test(q2c.prompt) && !/\[\[table/.test(q2c.prompt));
  expect('ingest: a superscript shows as <sup>', /60 m<sup>3<\/sup>/.test(q2c.choices.A));
  const q4c = worldToQ(recs.get(`q:${sha.slice(0, 12)}-4`), recs);
  expect('ingest: picture options show as images; the figure goes in diagramHtml', /<img/.test(q4c.choices.C) && /<img/.test(q4c.diagramHtml));
  expect('ingest: a dollar sign is its own text node, so KaTeX leaves it alone', textHtml('costs \\$2 and \\$3') === '<p>costs <span>$</span>2 and <span>$</span>3</p>');
  expect('ingest: table html escapes its cells', tableHtml([['<b>', 'a&b']]).includes('&lt;b&gt;') && tableHtml([['<b>', 'a&b']]).includes('a&amp;b'));
  // storage: one key per record in the key/value store that sync already carries
  const mem = new Map();
  const kv = { get: async (k) => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : null), set: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); }, keys: async () => [...mem.keys()] };
  const first = await savePaper(kv, a);
  expect('ingest: every record is one world:<id> key', first.written === a.records.length && mem.has(WORLD + `q:${sha.slice(0, 12)}-1`) && [...mem.keys()].every((k) => k.startsWith(WORLD)));
  const again = await savePaper(kv, a);
  expect('ingest: dropping the same file again writes nothing new', again.written === 0 && again.skipped === a.records.length && !!(await findSource(kv, sha)));
  const bank = [];
  expect('ingest: the questions load back for the picker, in paper order', (await loadWorldQuestions(bank, kv)) === 4 && bank.map((x) => x.num).join() === 'TSA 2017 \u00b7 Q1,TSA 2017 \u00b7 Q2,TSA 2017 \u00b7 Q3,TSA 2017 \u00b7 Q4');
  expect('ingest: loading twice does not duplicate', (await loadWorldQuestions(bank, kv)) === 0 && bank.length === 4);
  const src = mem.get(WORLD + 'src:' + sha); mem.delete(WORLD + 'src:' + sha);
  expect('ingest: a paper without its source record (an interrupted drop) is not shown', (await loadWorldQuestions([], kv)) === 0);
  mem.set(WORLD + 'src:' + sha, src);
  expect('ingest: with the source back it is shown again', (await loadWorldQuestions([], kv)) === 4);
  // the NUET picker: labels, chips, search
  expect('picker: the year comes from the file name', paperYear('TSA_Oxford_2017_Section_1_with_answers.pdf', 2018) === 2017 && paperShortOf({ name: 'TSA_Oxford_2019_Section_1.pdf', pdf_year: 2018 }) === 'TSA 2019');
  expect('picker: no year in the name: the year printed in the PDF', paperShortOf({ name: 'tsa section 1 old.pdf', pdf_year: 2012 }) === 'tsa 2012' && paperYear('scan.pdf', null) === null);
  expect('picker: no year anywhere keeps a short name', paperShortOf({ name: 'My paper.pdf' }) === 'My paper');
  expect('picker: a label stored by an earlier upload is corrected from the source record', worldToQ(recs.get(`q:${sha.slice(0, 12)}-1`), new Map([...recs, [recs.get(`q:${sha.slice(0, 12)}-1`).origin.source, { ...a.records[0], props: { ...a.records[0].props, short: 'TSA 2018', name: 'TSA_2019.pdf' } }]])).num === 'TSA 2019 \u00b7 Q1');
  const mk = (paper, short, year, n, skill, text) => ({ id: paper + n, paper, paperShort: short, year, qn: n, skill, num: `${short} \u00b7 Q${n}`, topic: 'NUET', search: text.toLowerCase(), exam: 'nuet' });
  const pbank = [];
  for (let n = 1; n <= 6; n++) pbank.push(mk('src:a', 'TSA 2017', 2017, n, n % 2 ? 'CT' : 'PS', n === 4 ? 'The Cube is rolled' : 'plain text ' + n));
  for (let n = 1; n <= 6; n++) pbank.push(mk('src:b', 'TSA 2019', 2019, n, n <= 3 ? 'CT' : 'PS', n === 2 ? 'cube net' : 'other ' + n));
  pbank.push({ id: 'nuet_x', topic: 'NUET \u00b7 Math', num: '#1', photo: true, exam: 'nuet' });
  const keep = (f) => pbank.filter((q) => nuetMatch(q, f));
  const F = (o) => ({ papers: new Set(), type: null, search: { kind: 'none' }, openPaper: null, ...o });
  expect('picker: parseSearch: a number, a year and a number, a year, words, nothing', JSON.stringify([parseSearch('14'), parseSearch('q14'), parseSearch('2017 14'), parseSearch('2017'), parseSearch('Cube Net'), parseSearch('a'), parseSearch('')]) === JSON.stringify([{ kind: 'n', n: 14 }, { kind: 'n', n: 14 }, { kind: 'yearn', year: 2017, n: 14 }, { kind: 'year', year: 2017 }, { kind: 'word', words: ['cube', 'net'] }, { kind: 'none' }, { kind: 'none' }]));
  expect('picker: no filters: everything, photos too', keep(F({})).length === 13);
  expect('picker: one paper chip', keep(F({ papers: new Set(['src:b']) })).length === 6);
  expect('picker: two paper chips add up', keep(F({ papers: new Set(['src:a', 'src:b']) })).length === 12);
  expect('picker: the photos chip is its own group', keep(F({ papers: new Set(['photos']) })).length === 1 && paperKeyOf(pbank[12]) === 'photos');
  expect('picker: a paper plus CT', keep(F({ papers: new Set(['src:b']), type: 'CT' })).length === 3);
  expect('picker: CT across papers (photos have no type)', keep(F({ type: 'CT' })).length === 6 && keep(F({ type: 'PS' })).length === 6);
  expect('picker: "14"-style search is the Q number of the open paper', keep(F({ search: parseSearch('2'), openPaper: 'src:a' })).map((q) => q.id).join() === 'src:a2');
  expect('picker: with no paper open the number is in every paper', keep(F({ search: parseSearch('2') })).length === 2);
  expect('picker: "2017 4" is that paper\'s Q4', keep(F({ search: parseSearch('2017 4'), openPaper: 'src:b' })).map((q) => q.id).join() === 'src:a4');
  expect('picker: a word is searched in the text, any case', keep(F({ search: parseSearch('CUBE') })).map((q) => q.id).join() === 'src:a4,src:b2');
  expect('picker: a word with a paper chip', keep(F({ search: parseSearch('cube'), papers: new Set(['src:b']) })).map((q) => q.id).join() === 'src:b2');
  expect('picker: typeOf and qnOf, including photos and a record with no number', typeOf(pbank[0]) === 'CT' && typeOf(pbank[12]) === null && typeOf({ topic: 'NUET \u00b7 Problem solving' }) === 'PS' && qnOf(pbank[12]) === 1 && qnOf({}) === 0 && qnOf({ qn: 7 }) === 7);
  const chips = paperChips(pbank, (q) => nuetMatch(q, F({ type: 'CT' })));
  expect('picker: chips list each paper once with how many pass the other filters', JSON.stringify(chips.map((c) => [c.label, c.n])) === JSON.stringify([['TSA 2017', 3], ['TSA 2019', 3], ['Photos', 0]]));
  const blocks = groupByPaper(pbank.map((_, i) => i), pbank);
  expect('picker: the grid has one block per paper, in paper order', blocks.length === 3 && blocks[0].items.join() === '0,1,2,3,4,5' && blocks[1].items.join() === '6,7,8,9,10,11');
  expect('picker: a question with missing fields does not crash the rules', nuetMatch({}, F({ type: 'CT', search: parseSearch('cube') })) === false && nuetMatch({}, F({})) === true);
  // fonts that return glyph ids: decoded when they need it, never when they do not, refused when they cannot be
  const glyphs = (text) => [...text].map((ch) => (ch === ' ' ? '\u0003' : ch === '\u00a9' ? '\u008b' : String.fromCharCode(ch.charCodeAt(0) - 29))).join('');
  const prose = 'The people said that this is one of the first and most common things which we can use for the other time. ' +
    'If there are some more of them and you would like to know what they have done about it then there is a way to do so.';
  const run = (font, s, y, o = {}) => ({ ...T(s, 80, y, { w: s.length * 5 }), font, fname: o.fname || 'AAAAAA+Arial', comp: o.comp ?? true });
  expect('decode: +29 turns glyph ids into text, glyph 3 into a space', shiftText(glyphs('This week a chef'), 29).text === 'This week a chef');
  const pg = (items) => [{ n: 1, w: 595, h: 842, items, lines: [], shapes: [] }];
  const dd = decodeFonts(pg([run('f1', glyphs(prose), 100), run('f1', glyphs(prose), 120)]));
  expect('decode: a font that returns glyph ids is found and decoded with offset 29', dd.decoded.length === 1 && dd.decoded[0].offset === 29 && dd.pages[0].items[0].s === prose && !dd.refused);
  const plain = decodeFonts(pg([run('f2', prose, 100, { comp: false }), run('f2', prose, 120, { comp: false })]));
  expect('decode: text that already reads fine is never decoded', plain.decoded.length === 0 && plain.pages[0].items[0].s === prose && !plain.refused);
  const plainCid = decodeFonts(pg([run('f3', prose, 100), run('f3', prose, 120), run('f4', '12 15 20 31 4.5 7', 140)]));
  expect('decode: a composite font with normal text, and a font of digits, are left alone', plainCid.decoded.length === 0 && plainCid.pages[0].items[2].s === '12 15 20 31 4.5 7');
  const junk = Array.from({ length: 12 }, (_, i) => '\u0005\u0003\u0004\u0003\u0006\u0003\u0007\u0003xyzzy\u0003q\u0005\u0003\u0003\u0009'.slice(0, 20 + i));
  const bad = decodeFonts(pg([run('f5', prose, 100, { comp: false }), ...junk.map((j, i) => run('f6', j, 120 + i * 10))]));
  expect('decode: garbage that no offset turns into English is refused, with a reason', !!bad.refused && /couldn.t be decoded/.test(bad.refused) && bad.garbage.length === 1);
  const small = decodeFonts(pg([run('f1', glyphs(prose), 100), run('f1', glyphs(prose), 120), run('fb', glyphs('A'), 140), run('fb', glyphs('B 12'), 160)]));
  expect('decode: a font with too little text (the A-E letters) takes the document offset', small.decoded.length === 2 && small.pages[0].items[2].s === 'A' && small.pages[0].items[3].s === 'B 12');
  expect('decode: an apostrophe, parentheses and a plural apostrophe come back from the plain spaces pdf.js leaves', shiftText(glyphs('it') + ' ' + glyphs('s ok') + glyphs(' ') + ' ' + glyphs('x') + glyphs('') + ' ' + glyphs(' end'), 29).text === "it's ok (x) end");
  expect('decode: an equals sign between two spaces', shiftText(glyphs('a ') + ' ' + glyphs(' b'), 29).text === 'a = b');
  expect('decode: word scoring tells English from noise', wordHits(prose) > 0.5 && wordHits('7KLV ZHHN D FRQWURYHUVLDO FKHI LV XUJLQJ KLV LV ZKDW') < 0.1);
  const foot = (n) => ({ n, w: 595, h: 842, items: [T(`Running title Page ${n} / 32`, 200, 820), T('7', 46, 60, { bold: true }), T(`body line number ${n} here`, 80, 300)], lines: [], shapes: [] });
  const dr = dropRunning([1, 2, 3, 4, 5, 6, 7].map(foot));
  expect('decode: a running footer (digits ignored) is dropped from every page, body text and a left-margin number stay', dr.dropped === 7 && dr.pages.every((p) => !p.items.some((i) => /Running/.test(i.s)) && p.items.some((i) => i.s === '7') && p.items.length === 2));
  expect('decode: a few pages are never taken for having a running footer', dropRunning([1, 2, 3].map(foot)).dropped === 0);
  // the whole parse on a paper whose every font returns glyph ids
  const garbled = fixture().map((p) => ({ ...p, items: p.items.map((i) => ({ ...i, s: glyphs(i.s), font: i.bold ? 'gB' : 'gR', fname: (i.bold ? 'ZZZZ+Arial-BoldMT' : 'ZZZZ+ArialMT'), comp: true })) }));
  const gp = parsePaper(garbled);
  expect('decode: a paper in glyph ids parses like the plain one (questions, answers, options)', !gp.refused && gp.questions.map((x) => x.n).join() === '1,2,3,4' && gp.questions[0].options.D === 'Traffic fell by half.' && gp.questions[0].answer === 'E' && gp.decoded.length >= 1);
  const refusedPaper = parsePaper(pg([run('f5', prose, 100, { comp: false }), ...junk.map((j, i) => run('f6', j, 120 + i * 10))]));
  expect('decode: a paper that cannot be decoded is refused whole: no questions, a reason', refusedPaper.questions.length === 0 && /couldn.t be decoded/.test(refusedPaper.refused));
  const plainFont = a.records[0].props;
  expect('decode: the source record keeps which fonts were decoded and by what offset', Array.isArray(plainFont.decoded) && buildPaper(gp, { sha256: 'cd'.repeat(32), name: 'g.pdf', pages: 3 }).records[0].props.decoded.every((d) => d.offset === 29));
  expect('decode: a clear decode is not borderline; a weak one is flagged on the questions it touched', dd.borderline === false && gp.borderline === (gp.decoded.some((d) => d.borderline)) && gp.questions.every((x) => x.flags.some((f) => /borderline/.test(f)) === gp.borderline));
  // a paper that is already in, read by an older reader, is read again and replaced
  const srcRec = a.records[0], mine = a.records.filter((r) => r.origin && r.origin.source === srcRec.id);
  expect('reread: the source records which reader made it', srcRec.props.parser === PARSER_VERSION);
  expect('reread: same reader, fine content: left alone', rereadReason(srcRec, mine) === null);
  const withParser = (v) => ({ ...srcRec, props: { ...srcRec.props, parser: v } });
  const noParser = { ...srcRec, props: { ...srcRec.props } }; delete noParser.props.parser;
  expect('reread: an older reader: read again', rereadReason(withParser(PARSER_VERSION - 1), mine) === 'older reader');
  expect('reread: no reader version stored: read again', rereadReason(noParser, mine) === 'older reader');
  expect('reread: no questions: read again', rereadReason(srcRec, mine.filter((r) => r.kind !== 'question')) === 'no questions');
  const scrambled = mine.map((r) => (r.kind === 'question' ? { ...r, props: { ...r.props, text: glyphs(prose).replace(/\u0003/g, ''), options: { A: glyphs(prose).replace(/\u0003/g, '') } } } : r));
  expect('reread: text the decode check calls garbage: read again', rereadReason(srcRec, scrambled) === 'unreadable text');
  expect('reread: nothing stored: nothing to decide', rereadReason(null, []) === null);
  const keepIds = a.records.filter((r) => r.kind === 'question').slice(0, 2).map((r) => r.id);
  const smaller = a.records.filter((r) => r.kind === 'source' || keepIds.includes(r.id));
  const gone = staleIds(mine, smaller);
  expect('reread: records the new run no longer produces are listed, the source never', gone.length === mine.filter((r) => r.kind !== 'source').length - keepIds.length && !gone.includes(srcRec.id) && keepIds.every((i) => !gone.includes(i)));
  // end to end against the store: an old paper (old reader, extra stale record) is replaced
  const mem2 = new Map();
  const kv2 = { get: async (k) => (mem2.has(k) ? JSON.parse(JSON.stringify(mem2.get(k))) : null), set: async (k, v) => { mem2.set(k, JSON.parse(JSON.stringify(v))); }, keys: async () => [...mem2.keys()] };
  const oldPaper = { ...a, records: a.records.map((r) => (r.kind === 'source' ? { ...r, props: { ...r.props, parser: 1 } } : r.kind === 'question' ? { ...r, props: { ...r.props, text: 'old' } } : r)) };
  oldPaper.records.push({ id: `q:${sha.slice(0, 12)}-99`, kind: 'question', v: 1, origin: { source: srcRec.id }, props: { n: 99, text: 'stale', options: {} } });
  await savePaper(kv2, oldPaper);
  const stored = await findSource(kv2, sha), olds = await recordsOfSource(kv2, stored.id);
  expect('reread: the old paper is found by its source and decided on', rereadReason(stored, olds) === 'older reader' && olds.some((r) => r.props.n === 99));
  const rp = await replacePaper(kv2, a, olds);
  const after = await loadWorld(kv2);
  expect('reread: replace overwrites same ids, removes the stale one, writes the new version', rp.removed === 1 && !after.has(`q:${sha.slice(0, 12)}-99`) && after.get(`q:${sha.slice(0, 12)}-1`).props.text !== 'old' && after.get(srcRec.id).props.parser === PARSER_VERSION);
  expect('reread: the removed record is an ordinary value the loader skips, not a delete', JSON.stringify(mem2.get(WORLD + `q:${sha.slice(0, 12)}-99`)) === '{"gone":true}');
  const bank2 = []; await loadWorldQuestions(bank2, kv2);
  expect('reread: after the replace the bank has the paper once, no stale question, nothing to re-read', bank2.length === a.records.filter((r) => r.kind === 'question').length && bank2.every((q) => !q.reread && q.qn !== 99));
  expect('reread: a paper by an older reader marks its questions and its chip', worldToQ(recs.get(`q:${sha.slice(0, 12)}-1`), new Map([...recs, [srcRec.id, withParser(1)]])).reread === true && paperChips([{ ...bank2[0], reread: true }, bank2[1]], () => true).some((c) => c.reread));
  // ---- a paper laid out the way a word processor does it: "N." at the margin, options in a row, A-H, scripts, stacked fractions, radicals
  const BODY = 10.5;
  const W = (s, x0, y1, o = {}) => T(s, x0, y1, { fs: BODY, ...o });
  const opt4 = (y, k = 0) => ['A. ' + (k + 1), 'B. ' + (k + 2), 'C. ' + (k + 3), 'D. ' + (k + 4)].map((s, i) => W(s, 56 + i * 105, y, { w: 24 }));
  const bar = (x0, x1, y) => ({ x0, x1, y0: y - 0.35, y1: y + 0.35 });
  const wave1 = [
    W('1.', 45, 100, { bold: true, w: 8 }), W('If x = ', 56, 100, { w: 32 }),
    T('2R', 90, 94.5, { fs: 9.4, w: 11 }), T('3', 101, 90, { fs: 9, w: 4.5 }), T('g', 94, 108.5, { fs: 9.4, w: 5 }),
    W(', find x:', 109, 100, { w: 40 }),
    W('A. 2 × 10', 56, 130, { w: 40 }), T('9', 96, 126, { fs: 9, w: 4.5 }), W('B. 5', 160, 130, { w: 20 }), W('C. 6', 265, 130, { w: 20 }), W('D. 7', 370, 130, { w: 20 }), W('E. 8', 475, 130, { w: 20 }),
    W('2.', 45, 170), W('Find ', 56, 170, { w: 25 }), W('√', 82, 170, { fs: 11.6, w: 6.4 }), W('3', 88.4, 170, { w: 5.3 }), W(' now', 94, 170, { w: 20 }),
    ...opt4(200, 4),
    W('3.', 45, 230), W('Pick one of the eight', 56, 230, { w: 100 }), W('letters below please.', 45, 243, { w: 100 }),
    ...['a1', 'b1', 'c1', 'd1'].map((x, i) => W('ABCD'[i] + '. ' + x, 56 + i * 105, 270, { w: 24 })),
    ...['e1', 'f1', 'g1', 'h1'].map((x, i) => W('EFGH'[i] + '. ' + x, 56 + i * 105, 285, { w: 24 })),
    W('4.', 45, 320, { bold: true, w: 8 }), W('Take ', 56, 320, { w: 28 }), T('1', 85, 314, { fs: 8, w: 4 }), T('2', 85, 326, { fs: 8, w: 4 }), W(' of it.', 92, 320, { w: 28 }),
    ...opt4(350, 8),
    W('5.', 45, 380), W('About √5 here', 56, 380, { w: 70 }),
    W('A. 7  B. 8  C. 9', 56, 410, { w: 100 }),
  ];
  const wave2 = [];
  for (let n = 6; n <= 12; n++) { const y = 100 + (n - 6) * 90; wave2.push(W(`${n}.`, 45, y), W(`A plain question ${n}`, 56, y, { w: 90 }), ...opt4(y + 30, n)); }
  const wavePages = () => [page(1, JSON.parse(JSON.stringify(wave1)), [bar(88, 106, 97.75), { x0: 88.4, x1: 94, y0: 158.7, y1: 159.4 }]), page(2, JSON.parse(JSON.stringify(wave2)))];
  const wv = parsePaper(wavePages());
  const wq = (n) => wv.questions.find((x) => x.n === n);
  expect('wave: 12 questions found, "N." at the margin, bold or not', wv.questions.length === 12 && wv.missing.length === 0);
  expect('wave: options in a row are kcut at their letters: A. 2 × 10 with a raised 9 is "2 × 10$^{9}$"', wq(1).options.A === '2 × 10$^{9}$' && wq(1).options.B === '5' && wq(1).options.E === '8');
  expect('wave: a stacked fraction with a bar is \\frac{}{} in place, with its own script inside', wq(1).text === 'If x = $\\frac{2R^{3}}{g}$, find x:');
  expect('wave: a root sign with a rule over its text is \\sqrt{}', wq(2).text === 'Find $\\sqrt{3}$ now');
  expect('wave: a root sign with no rule stays a root sign', wq(5).text === 'About √5 here');
  expect('wave: options A to H, two rows of four', Object.keys(wq(3).options).join('') === 'ABCDEFGH' && wq(3).options.E === 'e1' && wq(3).options.H === 'h1');
  expect('wave: several markers in one run are kcut apart', Object.keys(wq(5).options).join('') === 'ABC' && wq(5).options.B === '8');
  expect('wave: a fraction with no bar is read, but said to be uncertain', wq(4).text === 'Take $\\frac{1}{2}$ of it.' && wq(4).flags.includes(MATH_UNCERTAIN));
  expect('wave: only the uncertain question is flagged', wv.questions.filter((x) => x.flags.includes(MATH_UNCERTAIN)).map((x) => x.n).join() === '4');
  expect('wave: fewer options than the rest is flagged, more is not', wq(5).flags.some((f) => /found 3 options, the other questions have 4/.test(f)) && !wq(3).flags.some((f) => /options/.test(f)));
  expect('wave: a maths paper has no Critical Thinking: every question is Problem Solving', wv.questions.every((x) => x.skill === 'PS'));
  expect('wave: no key in the file: no answers, and that is said once for the paper', wv.questions.every((x) => !x.answer) && wv.flags.some((f) => /no answer key/.test(f)) && wv.kind === 'paper');
  expect('wave: counts of what was read', wv.mathStats.fractions === 2 && wv.mathStats.radicals === 1);
  // the same positions read by the helpers one by one
  const one = restructureMath(page(1, [T('√', 10, 50, { fs: 11.6, w: 6 }), T('44', 16, 50, { w: 11 })], [{ x0: 16, x1: 27, y0: 39.6, y1: 40.4 }]), 10.5);
  expect('math: a root sign and a rule: one run of LaTeX, the rule is used up', one.page.items.length === 1 && one.page.items[0].s === '\\sqrt{44}' && one.page.lines.length === 0 && one.radicals === 1);
  const tableLike = restructureMath(page(1, [T('top', 20, 30, { fs: 9 }), T('bottom', 20, 50, { fs: 9 })], [H(15, 60, 38), H(15, 60, 58), H(15, 60, 18), V(15, 18, 58), V(60, 18, 58)]), 10.5);
  expect('math: the rules of a table are never read as fraction bars', tableLike.fractions === 0 && tableLike.page.items.length === 2);
  expect('math: a bar with words on one side only is not a fraction', restructureMath(page(1, [T('under', 20, 50, { fs: 9, w: 20 })], [H(18, 40, 38)]), 10.5).fractions === 0);
  const kcut = splitAtX({ s: '3. Find', x0: 100, x1: 135, fs: 10.5 }, 105.3);
  expect('math: a run is kcut where a rule ends, at a character', kcut && kcut[0].s === '3' && kcut[1].s === '. Find');
  expect('math: two formulas that touch are one formula, never $$', assemble([{ s: '\\frac{1}{2}', math: true, x0: 0, x1: 10, fs: 10 }, { s: '\\sqrt{3}', math: true, x0: 10, x1: 20, fs: 10 }]) === '$\\frac{1}{2}\\sqrt{3}$');
  // a flagged question is shown as its picture
  const wp = buildPaper(wv, { sha256: 'ef'.repeat(32), name: '2030_NUET_Math_Wave2_Leaks.pdf', pages: 2 }, { now: 1 });
  const cropRec = wp.records.filter((r) => r.kind === 'figure' && r.props.role === 'question');
  expect('crops: only the flagged question gets a picture of its place; it is a crop job', cropRec.length === 1 && cropRec[0].props.question.endsWith('-4') && wp.cropJobs.some((j) => j.id === cropRec[0].id) && wp.records.find((r) => r.id.endsWith('-4') && r.kind === 'question').props.crops[0] === cropRec[0].id);
  expect('crops: the figure count does not include them', wp.summary.figures === 0 && wp.summary.uncertainQuestions === 1);
  const wrecs = new Map(wp.records.map((r) => [r.id, r]));
  const q4 = wp.records.find((r) => r.kind === 'question' && r.props.n === 4);
  expect('card: with no picture yet, the question shows as text', worldToQ(q4, wrecs).photo !== true && /frac/.test(worldToQ(q4, wrecs).prompt));
  cropRec[0].props.image = 'data:image/png;base64,AA';
  const c4 = worldToQ(q4, wrecs);
  expect('card: a flagged question with its picture shows the picture, with its letters, and cannot be deleted as a photo', c4.photo === true && c4.world === true && /<img[^>]+Question 4/.test(c4.diagramHtml) && Object.keys(c4.choices).join('') === 'ABCD' && c4.prompt === '' && c4.num.endsWith('Q4'));
  expect('card: the same question searches by its text', /frac/.test(c4.search));
  expect('card: options past E come through to the card', Object.keys(worldToQ(wp.records.find((r) => r.kind === 'question' && r.props.n === 3), wrecs).choices).join('') === 'ABCDEFGH');
  expect('label: the paper is named from its file name', wp.summary.label === 'NUET 2030 Math · Wave 2' && paperLabelOf('2026_NUET_Math_Wave1_Answers.pdf') === 'NUET 2026 Math · Wave 1' && paperShortOf({ name: '2026_NUET_Math_Wave1_Leaks.pdf' }) === 'NUET 2026 · Wave 1');
  expect('label: TSA names are as they were', paperLabelOf('TSA_Oxford_2017_Section_1_with_answers.pdf') === 'TSA Oxford 2017 Section 1' && paperShortOf({ name: 'TSA_Oxford_2017_Section_1_with_answers.pdf' }) === 'TSA 2017');
  expect('summary: no key yet says so; with a key it says where the answers came from', /23|12 questions, no answers yet/.test(summaryLine(wp.summary)) && summaryLine({ ...wp.summary, answers: 12, answersFrom: { name: 'k.pdf', matched: 12, total: 12 }, flagged: 2 }) === 'NUET 2030 Math · Wave 2: 12 questions, answers from k.pdf (12/12), 2 flagged');

  // ---- an answer key in a file of its own
  const keyPage = (pairs, title) => {
    const items = [W(title, 200, 60, { bold: true, w: 150, fs: 15 })];
    pairs.forEach(([n, L], i) => items.push(W(`${n}. ${L}`, 54 + Math.floor(i / 6) * 175, 116 + (i % 6) * 32, { bold: true, w: 20, fs: 11 })));
    return items;
  };
  const pairs12 = Array.from({ length: 12 }, (_, i) => [i + 1, 'ABCDE'[(i * 3) % 5]]);
  const keyPages = (pairs) => [page(1, [W('2030 NUET MATH', 150, 300, { fs: 27, w: 250 }), W('WAVE 2 LEAK COLLECTION (ANSWERS)', 150, 340, { w: 250 })]), page(2, keyPage(pairs, 'WAVE 2 — ANSWER KEY'))];
  const kp = parsePaper(keyPages(pairs12));
  expect('key: a file of number-letter pairs and no questions is an answer key', kp.kind === 'key' && kp.questions.length === 0 && Object.keys(kp.answers).length === 12 && kp.answers[3] === pairs12[2][1]);
  expect('key: every answer knows its place on the page', Object.keys(kp.where).length === 12 && kp.where[1].page === 2 && kp.where[1].box.x1 > kp.where[1].box.x0);
  expect('key: a paper with questions is not a key', wv.kind === 'paper');
  expect('key: fewer than ten pairs and no questions is no key', parsePaper(keyPages(pairs12.slice(0, 9))).kind !== 'key');
  expect('key: a text page with pairs on it is not a key when the rest of the file is text', parsePaper([page(1, Array.from({ length: 60 }, (_, i) => W('some words that make a whole page of text ' + i, 56, 60 + i * 12, { w: 200 }))), page(2, keyPage(pairs12, 'ANSWER KEY'))]).kind !== 'key');
  const keyRec = buildKeyRecord(kp, { sha256: 'ab'.repeat(32), name: '2030_NUET_Math_Wave2_Answers.pdf', pages: 2 }, { now: 5 });
  expect('key: its record is a source with the answers, their places and a waiting state', keyRec.kind === 'source' && keyRec.props.role === 'answer_key' && keyRec.props.count === 12 && keyRec.props.attached_to === null && keyRec.props.where['12'].box.length === 4 && keyRec.props.questions.length === 0);
  // matching
  expect('match: the stem drops the words that say what the file is', stemOf('2026_NUET_Math_Wave1_Answers.pdf') === stemOf('2026_NUET_Math_Wave1_Leaks.pdf') && stemOf('2026_NUET_Math_Wave1_Answers.pdf') === '2026 nuet math wave1' && stemOf('TSA_Oxford_2017_Section_1_with_answers.pdf') === 'tsa oxford 2017 section 1');
  expect('match: years and wave numbers are the series', seriesOf('2026_NUET_Math_Wave1_Leaks.pdf').join() === '2026,wave 1' && seriesOf('x_Wave2.pdf').join() === 'wave 2');
  expect('match: the numbers must agree (23 and 23), not 23 and 50', numbersAgree([...Array(23).keys()].map((n) => n + 1), [...Array(23).keys()].map((n) => n + 1)) && !numbersAgree([...Array(23).keys()].map((n) => n + 1), [...Array(50).keys()].map((n) => n + 1)));
  const nums = (n) => [...Array(n).keys()].map((i) => i + 1);
  const P = (id, name, n) => ({ id, name, label: name, nums: nums(n) });
  expect('match: one paper that fits is the one', pickPaper({ name: 'z.pdf', nums: nums(23) }, [P('a', 'x.pdf', 23), P('b', 'y.pdf', 50)]).attach.id === 'a');
  expect('match: two fit, the same stem wins', pickPaper({ name: '2026_NUET_Math_Wave2_Answers.pdf', nums: nums(23) }, [P('a', '2026_NUET_Math_Wave1_Leaks.pdf', 23), P('b', '2026_NUET_Math_Wave2_Leaks.pdf', 23)]).attach.id === 'b');
  expect('match: two fit, one arrived in the same drop: that one', pickPaper({ name: 'k.pdf', nums: nums(23) }, [P('a', 'p1.pdf', 23), P('b', 'p2.pdf', 23)], new Set(['b'])).attach.id === 'b');
  const ktie = pickPaper({ name: 'k.pdf', nums: nums(23) }, [P('a', 'p1.pdf', 23), P('b', 'p2.pdf', 23)]);
  expect('match: two fit and nothing tells them apart: he is asked, with both as buttons', ktie.attach === null && ktie.ask.length === 2);
  const knone = pickPaper({ name: 'k.pdf', nums: nums(23) }, [P('a', 'p1.pdf', 50)]);
  expect('match: none fits: nothing to attach, nobody to ask', knone.attach === null && knone.ask === null);
  expect('match: a paper that arrives picks among the waiting keys the same way', pickKey(P('a', '2026_NUET_Math_Wave2_Leaks.pdf', 23), [{ ...P('k1', '2026_NUET_Math_Wave1_Answers.pdf', 23) }, { ...P('k2', '2026_NUET_Math_Wave2_Answers.pdf', 23) }]).attach.id === 'k2');
  expect('match: evidence adds up', evidence({ name: '2026_NUET_Math_Wave1_Answers.pdf' }, { id: 'a', name: '2026_NUET_Math_Wave1_Leaks.pdf' }, new Set(['a'])) === 7);
  // the store: a key that waits, a paper that arrives, answers that attach and stay
  const memk = new Map();
  const kvk = { get: async (k) => (memk.has(k) ? JSON.parse(JSON.stringify(memk.get(k))) : null), set: async (k, v) => { memk.set(k, JSON.parse(JSON.stringify(v))); }, keys: async () => [...memk.keys()] };
  await kvk.set(WORLD + keyRec.id, keyRec);
  expect('store: a key dropped first is kept as a record of its own, waiting', (await storedKeys(kvk)).length === 1 && (await storedKeys(kvk))[0].props.attached_to === null && (await loadWorld(kvk)).has(keyRec.id));
  await savePaper(kvk, wp);
  const waiting = await papersWaiting(kvk, keyRec.props.sha256);
  expect('store: the paper that arrives later is a paper that can take answers', waiting.length === 1 && waiting[0].id === wp.sourceId && waiting[0].nums.length === 12);
  const waitingKeys = (await storedKeys(kvk)).filter((k) => !k.props.attached_to).map((k) => ({ id: k.id, name: k.props.name, nums: keyNums(k), rec: k }));
  const took = pickKey(waiting[0], waitingKeys);
  expect('store: it finds its key by the numbers', took.attach && took.attach.id === keyRec.id);
  const kgot = await attachStored(kvk, wp.sourceId, took.attach.rec);
  const kafter = await loadWorld(kvk);
  const aq = (n) => kafter.get(`q:${'ef'.repeat(6)}-${n}`);
  expect('store: every question gets its answer and its place on the key page; the source says where they came from', kgot.matched === 12 && kgot.total === 12 && aq(3).props.answer === pairs12[2][1] && aq(3).props.answer_at.box.length === 4 && kafter.get(wp.sourceId).props.answers_from.name === '2030_NUET_Math_Wave2_Answers.pdf' && kafter.get(wp.sourceId).props.answers_from.matched === 12);
  expect('store: the key is marked attached; nothing is waiting any more', kafter.get(keyRec.id).props.attached_to === wp.sourceId && (await papersWaiting(kvk, 'other')).length === 0);
  const kagain = await attachStored(kvk, wp.sourceId, kafter.get(keyRec.id));
  const kafter2 = await loadWorld(kvk);
  expect('store: dropping the key again changes nothing', kagain.matched === 12 && aq(3).v === kafter2.get(`q:${'ef'.repeat(6)}-3`).v && [...kafter2.keys()].length === [...kafter.keys()].length);
  const bank3 = []; await loadWorldQuestions(bank3, kvk);
  expect('store: the questions of an answered paper come with their answers and no key in the bank', bank3.length === 12 && bank3.every((x) => x.answer) && bank3.find((x) => x.qn === 3).answer === pairs12[2][1]);
  expect('store: an answer past the options found is said on the question', (() => { const r = JSON.parse(JSON.stringify(wp.records)); const k2 = { ...keyRec, props: { ...keyRec.props, answers: { ...keyRec.props.answers, 1: 'H' } } }; applyKey(r, k2); return r.find((x) => x.kind === 'question' && x.props.n === 1).props.flags.some((f) => /the key says H/.test(f)); })());
  // a paper re-read with its key's answers: the key's answers survive a replace
  const oldParserPaper = JSON.parse(JSON.stringify(wp)); oldParserPaper.records.find((r) => r.kind === 'source').props.parser = 2;
  expect('reread: a paper by an older reader is re-read even when its key is attached', rereadReason(oldParserPaper.records[0], oldParserPaper.records.filter((r) => r.kind === 'question')) === 'older reader' && rereadReason(keyRec, []) === null && rereadReason({ ...keyRec, props: { ...keyRec.props, parser: 2 } }, []) === 'older reader');
}
