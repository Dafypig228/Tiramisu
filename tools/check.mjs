/**
 * tools/check.mjs — the checks that run in CI.
 *
 * Run: node tools/check.mjs   (from the site folder)
 *
 * ARCHITECTURE.md section 7. There is no build step, so this is the only thing
 * standing between a typo and a blank page on GitHub Pages.
 *
 *   1. every ES module under src/ parses and its imports resolve
 *   2. no bare import specifiers anywhere (rule 1: no CDN, no node_modules)
 *   3. every classic script parses
 *   4. the contracts accept what they should and reject what they should not,
 *      the legacy board keys still come out of a surface, and undo leaves a
 *      peer's strokes alone
 *   5. no duplicate question ids across the banks, and the hand-written NUET
 *      section <select> still matches world/nuet.js
 *   6. tools/check_cards.js passes
 *
 * Not here yet: "every bank passes world/schema validate()". The banks are
 * still in their old shape; they start going through world/ at section 6
 * step 7, with the migration, and this file gains that check then.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, dirname, relative, extname, resolve } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = [/^vendor[\\/]/, /^_backup_/, /^_to_delete[\\/]/, /^Claude outputs[\\/]/, /^data[\\/]local[\\/]/, /^node_modules[\\/]/, /^\.git[\\/]/];

const problems = [];
const fail = (s) => problems.push(s);
let checked = 0;

/** @returns {string[]} repo-relative paths */
function walk(dir = root) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(root, full);
    if (SKIP.some((re) => re.test(rel))) continue;
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(rel);
  }
  return out;
}

const files = walk();
const scripts = files.filter((f) => ['.js', '.mjs'].includes(extname(f)));
const srcModules = scripts.filter((f) => f.replace(/\\/g, '/').startsWith('src/'));
const classics = scripts.filter((f) => !srcModules.includes(f) && !f.replace(/\\/g, '/').startsWith('tools/'));

// ---- 1. every module under src/ parses, and importing it resolves its imports ----
for (const f of srcModules) {
  try {
    await import(pathToFileURL(join(root, f)).href);
    checked++;
  } catch (e) {
    fail(`${f}: will not import — ${e.message}`);
  }
}

// ---- 2 & 3. imports: relative only, and they must exist ----
// Only real import/export statements. The banks are full of prose like
// `from "(3)one-variable data....pdf"`, which is not an import.
const IMPORT_RES = [
  /\b(?:import|export)\s[^;\n]*?\bfrom\s*['"]([^'"]+)['"]/g,  // static, with a from clause
  /\bimport\s*['"]([^'"]+)['"]/g,                             // side-effect only
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,                   // dynamic
];
for (const f of scripts) {
  const text = readFileSync(join(root, f), 'utf8');
  const specs = IMPORT_RES.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]));
  for (const spec of specs) {
    if (spec.startsWith('node:')) continue;             // CI scripts may use the stdlib
    if (/^https?:/.test(spec)) {
      fail(`${f}: imports over the network ("${spec}"). Libraries live in vendor/.`);
      continue;
    }
    if (!spec.startsWith('.') && !spec.startsWith('/')) {
      fail(`${f}: bare import specifier "${spec}". There is no build step and no import map; `
        + 'commit a browser-ready bundle in vendor/ and import it by relative path.');
      continue;
    }
    const target = resolve(dirname(join(root, f)), spec);
    // data/local/ is his own files, gitignored: the pen drills' reader imports its seed there
    // inside try/catch, so the file being absent (GitHub Pages, CI) is normal, not a broken import.
    if (relative(root, target).replace(/\\/g, '/').startsWith('data/local/')) continue;
    if (!existsSync(target) && !existsSync(`${target}.js`) && !existsSync(`${target}.mjs`)) {
      fail(`${f}: imports "${spec}", which does not exist`);
    }
  }
}

// ---- 3. classic scripts (browser <script> files, CommonJS tools) parse ----
for (const f of classics) {
  try {
    execFileSync(process.execPath, ['--check', join(root, f)], { stdio: 'pipe' });
    checked++;
  } catch (e) {
    fail(`${f}: does not parse — ${String(e.stderr || e.message).split('\n').slice(0, 3).join(' ')}`);
  }
}

// ---- 4. the contracts accept the good and reject the bad ----
const schema = await import(pathToFileURL(join(root, 'src/world/schema.js')).href);
const log = await import(pathToFileURL(join(root, 'src/you/log.js')).href);
const board = await import(pathToFileURL(join(root, 'src/desk/board.js')).href);
const profiles = await import(pathToFileURL(join(root, 'src/core/profiles.js')).href);

/** @param {string} name @param {boolean} cond */
const expect = (name, cond) => { if (!cond) fail(`contract: ${name}`); else checked++; };

const goodQuestion = {
  id: 'q:tsa-oxford-2016-s1-14', kind: 'question', v: 1,
  origin: { source: 'src:abc123', place: { page: 11, box: [0.1, 0.2, 0.9, 0.5] } },
  props: {
    text: 'What is the value of $x$?', options: { A: '1', B: '2', C: '3' },
    answer: 'C', type: 'single', lang: 'en', flags: [], text_from: 'layer', verified: true,
  },
  provenance: { by: 'ingest', upload: 'up:1' },
};
expect('a good question record passes', schema.validate([goodQuestion]).ok);
expect('an answer no option offers is caught',
  !schema.validate([{ ...goodQuestion, props: { ...goodQuestion.props, answer: 'E' } }]).ok);
expect('an unknown kind is caught', !schema.validate([{ ...goodQuestion, kind: 'thing' }]).ok);
expect('a duplicate id is caught', !schema.validate([goodQuestion, goodQuestion]).ok);
expect('a box outside the page is caught',
  !schema.validate([{ ...goodQuestion, origin: { source: 'src:a', place: { page: 1, box: [0, 0, 2, 1] } } }]).ok);
expect('an AI record with no reason is caught',
  !schema.validate([{ ...goodQuestion, provenance: { by: 'ai' } }]).ok);
expect('a date with no kind is caught',
  schema.validateDate({ text: '1711-1781', from: 1711, to: 1781 }).length > 0);
expect('life and reign dates both pass',
  schema.validateDate({ text: '1711-1781', kind: 'life', from: 1711, to: 1781 }).length === 0
  && schema.validateDate({ text: '1771-1781', kind: 'reign', from: 1771, to: 1781 }).length === 0);
expect('an unverified vision question shows its crop',
  schema.displayAs({ text_from: 'vision', verified: false, flags: [] }) === 'crop');
expect('a verified clean vision question shows its text',
  schema.displayAs({ text_from: 'vision', verified: true, flags: [] }) === 'text');
expect('a flagged text-layer question shows both',
  schema.displayAs({ text_from: 'layer', verified: true, flags: ['table footnote merged'] }) === 'text+crop');
expect('a link to a missing record is caught',
  !schema.validate([goodQuestion], [{ from: goodQuestion.id, rel: 'about', to: 'p:nobody', provenance: { by: 'rule' } }]).ok);

const goodEntry = { id: 'l1', t: 1000, verb: 'q.pick', object: 'q:1', v: log.LOG_SCHEMA_VERSION };
expect('a good log entry passes', log.validate([goodEntry]).ok);
expect('an unknown verb is caught', !log.validate([{ ...goodEntry, verb: 'q.vibe' }]).ok);
expect('a log that goes back in time is caught',
  !log.validate([goodEntry, { ...goodEntry, id: 'l2', t: 500 }]).ok);
expect('a fast pick at the end of a section is a panic fill',
  log.isPanicFill({ msOnQuestion: 900, msLeftInSection: 30000 }));
expect('a considered answer at the end of a section is not',
  !log.isPanicFill({ msOnQuestion: 40000, msLeftInSection: 30000 }));
expect('panic fills never feed the models', !log.countsTowardModels({ verb: 'q.fill' }));

const goodStroke = {
  id: 's1', tool: 'pen', color: '#2A1D16', w: 2, surface: 'card',
  attempt: 1, pass: 'first', owner: 'mine', pts: [[0, 0, 0.5, 0], [1, 1, 0.5, 16]],
};
expect('a good stroke passes', board.validate({ strokes: [goodStroke] }).ok);
expect('a blind-review stroke on a redo passes',
  board.validate({ strokes: [{ ...goodStroke, pass: 'blind', attempt: 2, owner: 'room' }] }).ok);
expect('a stroke with no points is caught', !board.validate({ strokes: [{ ...goodStroke, pts: [] }] }).ok);
expect('a stroke whose time runs backwards is caught',
  !board.validate({ strokes: [{ ...goodStroke, pts: [[0, 0, 0.5, 30], [1, 1, 0.5, 0]] }] }).ok);
expect('a point without t is caught',
  !board.validate({ strokes: [{ ...goodStroke, pts: [[0, 0, 0.5]] }] }).ok);
expect('page_norm points outside the page are caught',
  !board.validate({ strokes: [{ ...goodStroke, surface: 'page_norm', pts: [[2, 0, 0.5, 0]] }] }).ok);
expect('a cover on a PDF page passes',
  board.validate({ masks: [{ id: 'm1', kind: 'cover', surface: 'page_norm', box: [0.1, 0.1, 0.4, 0.2], lifted: false }] }).ok);

// the live board: one array, changed in place, never replaced
const live = board.objects;
board.setObjects([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
expect('setObjects fills the board without replacing the array',
  board.objects === live && live.length === 3 && live[2].id === 'c');
board.keepObjects((o) => o.id !== 'b');
expect('keepObjects drops what fails and keeps the order',
  board.objects === live && live.map((o) => o.id).join('') === 'ac');
board.setObjects(null);
expect('setObjects with nothing empties the board', board.objects === live && live.length === 0);

// where a surface is kept: the keys are legacy, and boards drawn before rooms
// existed must still open
expect('a card in the local room keeps its legacy key',
  board.storageKey({ kind: 'card', id: 'q1', room: 'LOCAL' }) === 'room_LOCAL_q_q1');
expect('no room is the local room',
  board.storageKey({ kind: 'card', id: 'q1' }) === 'room_LOCAL_q_q1');
expect('a card in a room is that room’s board',
  board.storageKey({ kind: 'card', id: 'q1', room: 'WXYZ' }) === 'room_WXYZ_q_q1');
expect('a local card falls back to the pre-room key',
  board.storageKeys({ kind: 'card', id: 'q1', room: 'LOCAL' }).join(' ') === 'room_LOCAL_q_q1 q_q1');
expect('a room board has no older key to fall back to',
  board.storageKeys({ kind: 'card', id: 'q1', room: 'WXYZ' }).length === 1);
expect('nothing open is not a key', board.storageKey({ kind: 'card', id: null }) === null
  && board.storageKeys({ kind: 'card', id: null }).length === 0);
expect('a PDF page is kept under pdfink:<sha256>:<page>',
  board.storageKey({ kind: 'page_norm', id: 'ab12', page: 3 }) === 'pdfink:ab12:3');
expect('a PDF with no page open is not a key (each page is saved on its own)',
  board.storageKey({ kind: 'page_norm', id: 'ab12' }) === null);
expect('a kind the store does not keep yet is not a key',
  board.storageKey({ kind: 'study', id: 'x', page: 3 }) === null);

// open() asked through a function follows what is open
let openQ = 'q1';
board.open(() => ({ kind: 'card', id: openQ, room: 'LOCAL' }));
expect('the board reads the open surface every time it needs it',
  board.storageKey() === 'room_LOCAL_q_q1'
  && (openQ = 'q2', board.storageKey() === 'room_LOCAL_q_q2'));

// undo: his act comes back, a peer's does not go away (situation 9)
board.bindUndo({});
board.setObjects([{ id: 'mine', v: 1 }, { id: 'theirs', v: 1 }]);
board.pushUndo();
board.objects[0].v = 2;
board.objects[1].v = 99;          // a peer changed this one while his act was open
board.noteRemote('theirs');
board.closeUndo();
board.undo();
expect('undo puts his own change back',
  board.objects.find((o) => o.id === 'mine').v === 1);
expect('undo leaves a peer’s change alone',
  board.objects.find((o) => o.id === 'theirs').v === 99);
board.redo();
expect('redo does it again', board.objects.find((o) => o.id === 'mine').v === 2);

// a cancelled act leaves nothing behind: the next undo reaches past it to the
// act before, instead of undoing the one that never happened
board.pushUndo();
board.objects[0].v = 3;
board.dropUndo();
board.closeUndo();
board.undo();
expect('an act that was cancelled is not on the stack',
  board.objects.find((o) => o.id === 'mine').v === 1);

// the stacks are per thing, not per room: switching rooms keeps them
board.setObjects([{ id: 'mine', v: 1 }]);
board.pushUndo();
board.objects[0].v = 5;
board.closeUndo();
openQ = 'q3';
board.undo();
expect('another question has its own stack', board.objects[0].v === 5);
openQ = 'q2';
board.undo();
expect('the stack is still there for the question it belongs to', board.objects[0].v === 1);
board.setObjects([]);

// the card's place rides on the same undo step as the ink it carried (S1)
let cardAt = { x: 0, y: 0 };
board.bindUndoExtra({ get: () => cardAt, set: (v) => { cardAt = v; } });
openQ = 'q4';
board.setObjects([{ id: 'ink', v: 1 }]);
board.pushUndo(); board.holdUndo(true);            // a drag begins
cardAt = { x: 50, y: 20 }; board.objects[0].v = 2;
board.holdUndo(false); board.closeUndo();
board.undo();
expect('undoing a card drag puts the card and its ink back together', cardAt.x === 0 && board.objects[0].v === 1);
board.redo();
expect('redo moves both again', cardAt.x === 50 && board.objects[0].v === 2);
board.pushUndo(); board.holdUndo(true);            // a drag with nothing on the card
cardAt = { x: 90, y: 90 };
board.holdUndo(false); board.closeUndo();
board.undo();
expect('a card drag with no ink on it is an undo step too', cardAt.x === 50 && board.objects[0].v === 2);
board.pushUndo(); board.objects[0].v = 7; board.closeUndo();
board.undo();
expect('a step that did not move the card leaves the card where it is', cardAt.x === 50 && board.objects[0].v === 2);
board.bindUndoExtra(null);
board.setObjects([]);

// the camera: three numbers, and everyone else hears about it
const camera = await import(pathToFileURL(join(root, 'src/desk/camera.js')).href);
let moves = 0;
const stopCounting = camera.onCameraChange(() => { moves++; });
camera.resetCamera(1000, 800);
expect('home is the origin a little up and left of the middle, at 1:1',
  camera.cam.x === 480 && camera.cam.y === 384 && camera.cam.z === 1);
expect('a move tells the listeners', moves === 1);

camera.panBy(20, -10);
expect('panBy moves by that much', camera.cam.x === 500 && camera.cam.y === 374);
camera.panTo(100, 100);
expect('panTo moves to there, at the same zoom',
  camera.cam.x === 100 && camera.cam.y === 100 && camera.cam.z === 1);

// the point under the cursor must not move when the wheel zooms
const underCursor = camera.screenToWorld(640, 400);
camera.zoomAt(640, 400, 2);
const stillThere = camera.screenToWorld(640, 400);
expect('zooming keeps the point under the cursor where it is',
  Math.abs(stillThere.x - underCursor.x) < 1e-9 && Math.abs(stillThere.y - underCursor.y) < 1e-9);
expect('zoomAt multiplies the zoom', camera.cam.z === 2);

camera.zoomAt(640, 400, 100);
expect('a gesture cannot zoom past the limit', camera.cam.z === camera.MAX_Z);
camera.zoomAt(640, 400, 0.0001);
expect('nor below it', camera.cam.z === camera.MIN_Z);

// pinch: the point the fingers landed on ends up under them now
camera.setCamera({ x: 100, y: 100, z: 1 });
const landedOn = camera.screenToWorld(300, 300);
camera.zoomAnchored(300, 300, 500, 420, 1.5, { x: 100, y: 100, z: 1 });
const nowUnder = camera.screenToWorld(500, 420);
expect('pinch carries the point the fingers landed on to where they are now',
  Math.abs(nowUnder.x - landedOn.x) < 1e-9 && Math.abs(nowUnder.y - landedOn.y) < 1e-9);

// following a friend may sit outside the gesture limits
camera.setCamera({ x: 0, y: 0, z: 3.6 });
expect('setCamera does not clamp, so a follower can match a wider view',
  camera.cam.z === 3.6);

const camObject = camera.cam;
camera.resetCamera(800, 600);
expect('the camera is never replaced', camera.cam === camObject);
expect('screen and world are inverses of each other', (() => {
  const [sx, sy] = camera.worldToScreen(123, -45);
  const w = camera.screenToWorld(sx, sy);
  return Math.abs(w.x - 123) < 1e-9 && Math.abs(w.y + 45) < 1e-9;
})());

const before = moves;
stopCounting();
camera.panBy(1, 1);
expect('a listener that stopped is not called again', moves === before);

// maths in text: the cheap test that decides whether a line is parsed at all
const dtext = await import(pathToFileURL(join(root, 'src/desk/text.js')).href);
expect('a line with maths in it is parsed',
  ['x^2', 'sqrt(3)', '(a+b)/(c)', 'pi r^2', 'x <= 3', '45 deg', 'a -> b']
    .every((l) => dtext.MATH_TRIGGER.test(l)));
expect('plain prose is left alone',
  ['so the answer is 42', 'check this later', 'two apples and three pears']
    .every((l) => !dtext.MATH_TRIGGER.test(l)));

expect('the profiles pass their own checks', profiles.validate().ok);
expect('NUET is 60 questions', profiles.totalQuestions(profiles.NUET) === 60);
expect('NUET has no negative marking', profiles.NUET.negativeMarking === false);
expect('NUET is pencil-only with no calculator',
  profiles.NUET.input === 'paper' && profiles.NUET.calculator === 'none');
expect('NUET can run a mock', profiles.canRunMock(profiles.NUET).ok);
expect('SAT cannot run a mock until its sections and timing are filled in',
  !profiles.canRunMock(profiles.SAT).ok);
expect('a profile whose pace contradicts its length is caught',
  profiles.validateProfile({ ...profiles.NUET, secondsPerQuestion: 60 }).length > 0);

// the current exam: SAT never lists NUET, NUET never lists SAT
const examMod = await import(pathToFileURL(join(root, 'src/world/exam.js')).href);
const mixed = [{ id: 's1', topic: 'Linear' }, { id: 'n1', photo: true, topic: 'NUET · Math' }, { id: 's2', topic: 'Circles' },
  { id: 'n2', photo: true, topic: 'NUET · Problem solving' }, { id: 'x1', exam: 'nuet' }];
expect('a photo question is NUET, any other is SAT',
  examMod.examOf(mixed[0]) === 'sat' && examMod.examOf(mixed[1]) === 'nuet' && examMod.examOf(null) === 'sat');
expect('an explicit exam on a record wins', examMod.examOf(mixed[4]) === 'nuet');
expect('SAT sees no NUET question', examMod.examIndexes(mixed, 'sat').join() === '0,2');
expect('NUET sees no SAT question', examMod.examIndexes(mixed, 'nuet').join() === '1,3,4');
expect('examQuestions keeps list order', examMod.examQuestions(mixed, 'nuet').map((q) => q.id).join() === 'n1,n2,x1');
const mem = { v: null, getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
expect('nothing remembered means SAT', examMod.readExam(mem) === 'sat');
examMod.writeExam(mem, 'nuet');
expect('the exam is remembered', examMod.readExam(mem) === 'nuet');
mem.v = 'gre';
expect('a stored exam nobody knows falls back to SAT', examMod.readExam(mem) === 'sat');
expect('a NUET topic loses its prefix in the nav pill', examMod.topicShort({ topic: 'NUET · Math' }) === 'Math');

// pen marks on the options (S1): the design's thresholds
const marks = await import(pathToFileURL(join(root, 'src/desk/option-marks.js')).href);
const solveMod = await import(pathToFileURL(join(root, 'src/desk/solve-math.js')).href);
const row = ['A', 'B', 'C', 'D', 'E'].map((l, i) => ({ l, x: i * 108, y: 0, w: 100, h: 70 }));
const line = (x1, y1, x2, y2, n = 20) => Array.from({ length: n + 1 }, (_, i) => ({ x: x1 + (x2 - x1) * i / n, y: y1 + (y2 - y1) * i / n }));
const loop = (cx, cy, rx, ry, n = 40) => Array.from({ length: n + 1 }, (_, i) => ({ x: cx + rx * Math.cos(2 * Math.PI * i / n), y: cy + ry * Math.sin(2 * Math.PI * i / n) }));
const c = (r) => JSON.stringify(r);
expect('a loop round C picks C', c(marks.classify(loop(258, 35, 60, 50), row)) === c({ l: 'C', kind: 'circle' }));
expect('a loop wider than two options picks nothing', marks.classify(loop(250, 35, 250, 50), row) === null);
expect('a straight stroke through B crosses B out', c(marks.classify(line(120, 5, 190, 65), row)) === c({ l: 'B', kind: 'slash' }));
expect('a stroke that straddles two options equally crosses neither', marks.classify(line(60, 35, 150, 35), row) === null);
expect('a wavy stroke is not a cross-out',
  marks.classify(Array.from({ length: 30 }, (_, i) => ({ x: 120 + i * 2.4, y: 35 + (i % 2 ? 28 : -28) })), row) === null);
expect('a dot is nothing', marks.classify(line(50, 30, 53, 32, 5), row) === null);
expect('an open stroke that is a loop but not closed is not a pick',
  marks.classify(loop(258, 35, 60, 50, 40).slice(0, 22), row) === null || marks.classify(loop(258, 35, 60, 50, 40).slice(0, 22), row).kind !== 'circle');
expect('a stroke away from the options never reaches classify',
  !marks.touchesArea(line(0, 200, 400, 260), marks.areaOf(row)) && marks.touchesArea(line(0, 30, 50, 40), marks.areaOf(row)));
expect('letters and short answers lay out as a row, long ones stack',
  !marks.stacked(['A', 'B', '2√3', '3√2']) && marks.stacked(['A', 'The hypotenuse is 4']));
// SAT on the same card: layout counts what is visible, not the LaTeX source
// new classify rules: where a loop or a strike may land on an option
const stackRows = ['A', 'B', 'C', 'D'].map((l, i) => ({ l, x: 0, y: i * 56, w: 480, h: 46, dot: { x: 22, y: i * 56 + 23 } }));
expect('a loop round the letter badge picks that option', c(marks.classify(loop(22, 79, 20, 18), stackRows)) === c({ l: 'B', kind: 'circle' }));
expect('a loop round the option text picks that option', c(marks.classify(loop(240, 135, 120, 22), stackRows)) === c({ l: 'C', kind: 'circle' }));
expect('a loop round the whole option picks it', c(marks.classify(loop(240, 23, 250, 26), stackRows)) === c({ l: 'A', kind: 'circle' }));
expect('a loop much bigger than an option picks nothing', marks.classify(loop(240, 90, 250, 120), stackRows) === null && marks.classify(loop(250, 35, 250, 50), row) === null);
expect('a short horizontal strike over the content crosses it', c(marks.classify(line(210, 135, 250, 136, 8), stackRows)) === c({ l: 'C', kind: 'slash' }));
expect('a long horizontal strike crosses it', c(marks.classify(line(40, 24, 440, 22), stackRows)) === c({ l: 'A', kind: 'slash' }));
expect('a diagonal strike crosses it', c(marks.classify(line(180, 60, 300, 100), stackRows)) === c({ l: 'B', kind: 'slash' }));
expect('a tiny stroke is not a strike', marks.classify(line(210, 135, 225, 136, 8), stackRows) === null);
expect('a strike that mostly lies outside the option crosses nothing', marks.classify(line(200, 40, 200, 200), stackRows) === null);
expect('a strike keeps its minimum in board units (zoomed out: 28px is more board)', marks.classify(line(210, 135, 250, 136, 8), stackRows, { minLen: 60 }) === null);
expect('paused time does not count toward the question',
  solveMod.elapsedMs({ t0: 1000, tEnd: 0, pausedAt: 0, pausedMs: 0 }, 11000) === 10000
  && solveMod.elapsedMs({ t0: 1000, tEnd: 0, pausedAt: 5000, pausedMs: 0 }, 99000) === 4000
  && solveMod.elapsedMs({ t0: 1000, tEnd: 21000, pausedAt: 0, pausedMs: 8000 }, 99000) === 12000);
// the tab going away: the question-bank clock stops and comes back; a pause he asked for stays
{
  const C = { t0: 0, tEnd: 0, pausedAt: 0, pausedMs: 0 };
  solveMod.clockPause(C, 10000, true);
  expect('a hidden tab stops the bank clock', solveMod.elapsedMs(C, 50000) === 10000);
  solveMod.clockResume(C, 30000, true);
  expect('coming back starts it again and the time away does not count', solveMod.elapsedMs(C, 35000) === 15000);
  solveMod.clockPause(C, 40000, false);
  solveMod.clockResume(C, 45000, true);
  expect('a pause he asked for is not undone by the tab coming back', C.pausedAt === 40000);
}

// the set of 5, the three that come back, the reveal (src/desk/set-run.js)
const setRun = await import(pathToFileURL(join(root, 'src/desk/set-run.js')).href);
{
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pool = Array.from({ length: 12 }, (_, i) => ({ id: 'q' + i }));
  const prog = { q0: { solved: true }, q1: { wrong: true, wrongCount: 1 }, q2: { wrong: true }, q3: { solved: true }, q4: { wrongCount: 2, solved: true } };
  const ids = setRun.pickSet(pool, prog, 5, rnd);
  expect('a set is five different questions', ids.length === 5 && new Set(ids).size === 5);
  expect('not-tried questions come first', ids.every((id) => !['q0', 'q1', 'q2', 'q3', 'q4'].includes(id)));
  const ids2 = setRun.pickSet(pool.slice(0, 7), prog, 5, rnd);
  expect('when there are not enough new ones, wrong ones come next, then the rest',
    ids2.length === 5 && ids2.slice(0, 2).every((id) => ['q5', 'q6'].includes(id)) && ids2.slice(2, 4).every((id) => ['q1', 'q2'].includes(id)));
  expect('a short list gives a short set', setRun.pickSet(pool.slice(0, 3), {}, 5, rnd).length === 3);

  const mk = (id, seq, ms) => { const r = setRun.newRec(id); seq.forEach((v) => setRun.recPick(r, v)); r.ms = ms; return r; };
  const five = [mk('a', ['B'], 70000), mk('b', ['B', 'D', 'C'], 80000), mk('c', ['A'], 60000), mk('d', ['A'], 160000), mk('e', ['E'], 90000)];
  const rv = setRun.pickReview(five, rnd);
  expect('three come back, in set order', rv.length === 3 && rv.map((r) => r.id).join() === ['b', 'd'].concat(rv.map((r) => r.id).filter((x) => !['b', 'd'].includes(x))).sort((x, y) => 'abcde'.indexOf(x) - 'abcde'.indexOf(y)).join());
  expect('the one he changed is "changed", the longest is "slowest", the rest is random',
    rv.find((r) => r.id === 'b').reason === 'changed' && rv.find((r) => r.id === 'd').reason === 'slowest' && rv.filter((r) => r.reason === 'random').length === 1);
  expect('the lines come from the data: the story of the picks, the time against the median of the others',
    rv.find((r) => r.id === 'b').why === 'You went B → D → C' && rv.find((r) => r.id === 'd').why === '2:40 here · others about 1:15'
    && rv.find((r) => r.reason === 'random').why === 'Random, so the review stays blind');
  expect('a hover says why', rv.find((r) => r.id === 'b').hover === 'changed your answer twice');
  const none = setRun.pickReview([mk('a', ['A'], 5000), mk('b', ['B'], 9000), mk('c', ['C'], 7000)], rnd);
  expect('with nothing changed it is the slowest, then random', none.length === 3 && none.find((r) => r.id === 'b').reason === 'slowest');
  expect('an unpick is not a change of mind', setRun.changesOf(mk('a', ['A', null, 'A'], 1)) === 0 && setRun.changeLine(['A']) === '');
  expect('median of an even count is the middle pair', setRun.median([60000, 80000, 90000, 160000]) === 85000 && setRun.median([]) === 0);
  expect('time reads as m:ss', setRun.fmtMs(160000) === '2:40' && setRun.fmtMs(0) === '0:00');

  const r = setRun.newRec('a');
  setRun.recEnter(r, 1000); setRun.recHide(r, 11000); setRun.recShow(r, 21000);
  setRun.recHide(r, 30000); setRun.recLeave(r, 40000);
  expect('a hidden tab pauses the question clock; the time away is logged (how long, how many times)',
    r.ms === 29000 - 10000 + 0 && r.awayMs === 20000 && r.awayN === 2 && r.since === 0 && setRun.recMs(r, 99999) === 19000);
  const h = setRun.newRec('h'); setRun.recEnter(h, 1000); setRun.recHide(h, 6000);
  expect('while the tab is hidden the time on the question does not move', setRun.recMs(h, 6000) === 5000 && setRun.recMs(h, 500000) === 5000);
  setRun.recHide(h, 9000);
  expect('hiding twice does not restart the away time', h.hiddenAt === 6000);
  setRun.recShow(h, 66000);
  expect('coming back resumes from there, without the hidden minute', setRun.recMs(h, 70000) === 9000 && h.awayMs === 60000 && h.awayN === 1);
  const r2 = setRun.newRec('b'); setRun.recEnter(r2, 1000);
  expect('time on a question includes the stretch in progress', setRun.recMs(r2, 6000) === 5000);
  expect('a set past its pace is overtime', setRun.overtime(5 * 96000, 5, 'sat') && !setRun.overtime(5 * 90000, 5, 'sat'));
  expect('the pace comes from the exam profile: SAT 95 s, NUET 120 s',
    setRun.paceMs('sat') === 95000 && setRun.paceMs('nuet') === 120000 && setRun.paceMs('sat') === profiles.SAT.secondsPerQuestion * 1000);
  expect('NUET overtime is judged at 2:00 a question, not the SAT pace',
    !setRun.overtime(5 * 110000, 5, 'nuet') && setRun.overtime(5 * 121000, 5, 'nuet') && setRun.overtime(5 * 110000, 5, 'sat'));
  expect('an exam without a pace is never overtime', setRun.overtime(1e9, 5, 'nope') === false);
  {
    const g = setRun.newRec('g'); setRun.recEnter(g, 1000);
    expect('a normal tick is not a sleep', setRun.recGap(g, 1000, 2000) === false && g.ms === 0 && g.since === 1000 && g.awayN === 0);
    expect('a jump over 30 s between ticks is paused time (laptop slept)',
      setRun.recGap(g, 10000, 3600000) === true && g.ms === 9000 && g.since === 3600000 && g.awayMs === 3590000 && g.awayN === 1 && setRun.recMs(g, 3605000) === 14000);
    const g2 = setRun.newRec('g2'); setRun.recEnter(g2, 1000); setRun.recHide(g2, 2000);
    expect('a hidden tab is not also cut as a gap', setRun.recGap(g2, 2000, 900000) === false && g2.awayN === 0 && g2.hiddenAt === 2000);
  }
  expect('the level is dropped from the number inside a set and kept in the bank',
    setRun.numLabel({ num: 'Medium #10' }, true) === '#10' && setRun.numLabel({ num: 'Hard #9' }, true) === '#9' && setRun.plainNum('#7') === '#7'
    && setRun.numLabel({ num: 'Medium #10' }, false) === 'Medium #10');
  {
    const a = readFileSync(join(root, 'app.js'), 'utf8');
    expect('the nav pill and the question label read the set-aware number', a.includes('setRun.numLabel(q)') && a.includes('numLabel: (q) => setRun.numLabel(q)'));
    const sr = readFileSync(join(root, 'src/desk/set-run.js'), 'utf8');
    expect('no set card puts the level in its chip or note', !/chip:[^\n]*(difficulty|\.num)/.test(sr) && !/note:[^\n]*(difficulty|\.num)/.test(sr));
  }

  const qm = { id: 'm', answer: 'C', choices: { A: '1', B: '2', C: '3' } }, qg = { id: 'g', type: 'gridin', answer: '3/4' };
  expect('right is right for a letter and for a typed number, a blank is not',
    setRun.isRight(qm, 'C') && !setRun.isRight(qm, 'B') && !setRun.isRight(qm, null) && setRun.isRight(qg, '0.75') && !setRun.isRight(qg, ''));
  expect('what reviewing did', setRun.outcomeOf(false, true) === 'W→R' && setRun.outcomeOf(true, false) === 'R→W' && setRun.outcomeOf(true, true) === 'R→R' && setRun.outcomeOf(false, false) === 'W→W');
  const t = setRun.tally([{ firstOk: true, brOk: null }, { firstOk: false, brOk: true }, { firstOk: true, brOk: false }, { firstOk: false, brOk: false }, { firstOk: true, brOk: true }]);
  expect('W→R and R→W are counted over the ones that came back', t.total === 5 && t.right === 3 && t.wToR === 1 && t.rToW === 1);
  expect('the summary line', setRun.summaryLine(t) === '3/5 first pass · W→R 1 · R→W 1');
  const saved = JSON.parse(JSON.stringify({ v: 1, phase: 'play', ids: ['a', 'b'], cur: 9, recs: { a: { ...setRun.newRec('a'), since: 5, hiddenAt: 6 }, b: setRun.newRec('b') } }));
  const back = setRun.sanitize(saved);
  expect('a saved set comes back without the time the page was closed', back && back.recs.a.since === 0 && back.recs.a.hiddenAt === 0 && back.cur === 1);
  expect('a broken saved set is not resumed', setRun.sanitize({ v: 1, phase: 'play', ids: ['a'], recs: {} }) === null && setRun.sanitize(null) === null && setRun.sanitize({ v: 2 }) === null);
}

expect('LaTeX options are measured by what they show (3/4, 6√2, 22% fit a row)',
  solveMod.visibleLength('$\\frac{3}{4}$') === 3 && solveMod.visibleLength('$6\\sqrt{2}$') === 3 && solveMod.visibleLength('$22\\%$') === 3
  && !solveMod.optionsStacked(['$\\frac{3}{4}$', '$6\\sqrt{2}$', '$22\\%$', '$\\$20.50$']));
expect('a long option, a long expression and a plain sentence stack',
  solveMod.optionsStacked(['$x^2+3x-4=10$', '$1$']) && solveMod.optionsStacked(['A', 'Neither of the two']) && solveMod.visibleLength('The hypotenuse is 4') === 19);
expect('HTML tags and a math picture are measured as what they show (picture = 5)',
  solveMod.visibleLength('<b>ab</b>') === 2 && solveMod.visibleLength('<img class="cb-m" src="x.webp">') === 5);
expect('NUET photo options (empty) still lay out as a row', !solveMod.optionsStacked(['', '', '', '', '']));
expect('no choices means a typed answer; a photo or an MCQ never is',
  solveMod.isGridIn({ type: 'gridin', answer: '880' }) && solveMod.isGridIn({ answer: '1' })
  && !solveMod.isGridIn({ type: 'mcq', choices: { A: '1' } }) && !solveMod.isGridIn({ photo: true, type: 'mcq', choices: { A: '' } })
  && !solveMod.isGridIn({ choices: { A: '1', B: '2' } }));
expect('a typed answer matches by value: 3/4 = 0.75, 880 is not 88',
  solveMod.gridMatches('3/4', '0.75') && solveMod.gridMatches('0.75', '3/4') && solveMod.gridMatches('880', '880') && !solveMod.gridMatches('88', '880') && !solveMod.gridMatches('x', '1'));
expect('the Aa size and the card position survive bad storage',
  solveMod.readFs({ getItem: () => '99' }) === 18 && solveMod.readFs({ getItem: () => '22' }) === 22
  && solveMod.readPos({ getItem: () => '{oops' }) === null && solveMod.readPos({ getItem: () => '{"x":3,"y":4}' }).y === 4);

// ---- 5. no duplicate question ids across the banks ----
const html = readFileSync(join(root, 'index.html'), 'utf8');

// The NUET section list is hand-written HTML, and every record is filed under
// whatever that <select> says, so the two drifting apart would file questions
// under a section nothing else knows.
const nuet = await import(pathToFileURL(join(root, 'src/world/nuet.js')).href);
const sel = (html.match(/<select id="nuetSection">[\s\S]*?<\/select>/) || [''])[0];
const nuetOptions = [...sel.matchAll(/<option[^>]*>([^<]*)</g)].map((m) => m[1].trim());
expect('the NUET section <select> matches NUET_SECTIONS',
  nuetOptions.length > 0 && nuetOptions.join('|') === nuet.NUET_SECTIONS.join('|'));
const srcs = [...html.matchAll(/<script src="([^"]+)"/g)]
  .map((m) => m[1].split('?')[0])
  .filter((s) => !/^https?:|app\.js|config\.js|^vendor\//.test(s));
const stub = () => new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => '' : stub()), apply: () => stub(), set: () => true,
});
const ctx = { console };
ctx.window = ctx; ctx.document = stub(); ctx.navigator = { userAgent: '' }; ctx.setTimeout = () => 0;
createContext(ctx);
for (const s of srcs) {
  if (/q_circles/.test(s)) ctx.SAT_QUESTIONS = [];
  runInContext(readFileSync(join(root, s), 'utf8'), ctx, { filename: s });
}
const ids = new Map();
for (const q of ctx.SAT_QUESTIONS || []) {
  if (!q || !q.id) { fail('a question in the banks has no id'); continue; }
  ids.set(q.id, (ids.get(q.id) || 0) + 1);
}
for (const [id, n] of ids) if (n > 1) fail(`duplicate question id "${id}" (${n} times)`);
checked++;

// ---- 5b. pen drills: the items, the gesture classifiers, the log writer ----
{
  const items = await import(pathToFileURL(join(root, 'src/features/drills/items.js')).href);
  const dr = await import(pathToFileURL(join(root, 'src/features/drills/drills.js')).href);
  const squarefree = (n) => { for (let d = 2; d * d <= n; d++) if (n % (d * d) === 0) return false; return true; };
  const simplest = (a) => {
    if (/^-?\d+(\.\d+)?$/.test(a)) return true;                // a plain number (percent answers may have a decimal)
    a = a.replace(/^-/, '');                                       // a minus in front changes nothing below (trig, roots)
    let r = a.match(/^(\d*)√(\d+)\/(\d+)$/);                       // a√b/c (exact trig values): b squarefree, a and c share nothing
    if (r) return squarefree(+r[2]) && +r[2] > 1 && r[1] !== '1' && +r[3] > 1 && items.gcd(+(r[1] || 1), +r[3]) === 1;
    let m = a.match(/^(\d*)√(\d+)$/);                              // a√b, b squarefree
    if (m) return squarefree(+m[2]) && +m[2] > 1 && m[1] !== '1';
    m = a.match(/^(\d+)\/(\d+)$/);                                // a/b in lowest terms, b > 1
    return !!m && +m[2] > 1 && items.gcd(+m[1], +m[2]) === 1;
  };
  expect('val reads √, a√b, a/b and negatives',
    items.near(items.val('6√2'), 6 * Math.SQRT2) && items.near(items.val('7/12'), 7 / 12)
    && items.near(items.val('-4'), -4) && items.near(items.val('2√3'), items.val('√12')) && Number.isNaN(items.val('')));
  expect('near accepts equal values and rejects different ones',
    items.near(items.val('6√2'), items.val('√72')) && !items.near(items.val('6√2'), items.val('5√2')));
  let bad = '';
  for (const sk of items.SKILL_NAMES) {
    for (let i = 0; i < 200 && !bad; i++) {
      const it = items.SKILLS[sk].make();
      if (!it.q || !it.key || typeof it.a !== 'string') bad = `${sk}: incomplete item ${JSON.stringify(it)}`;
      else if (!items.near(items.val(it.a), items.val(it.a)) || !Number.isFinite(items.val(it.a))) bad = `${sk}: "${it.a}" does not read as a number (${it.q})`;
      else if (!simplest(it.a)) bad = `${sk}: "${it.a}" is not in simplest form (${it.q})`;
      else if (dr.judge(it.a, it).ok !== true) bad = `${sk}: the canonical answer "${it.a}" is not judged right`;
    }
  }
  expect('every generated item has its answer in simplest form' + (bad ? ' (' + bad + ')' : ''), !bad);
  expect('an equal but unsimplified answer is "simplify further", not right',
    dr.judge('√72', { a: '6√2' }).ok === false && dr.judge('√72', { a: '6√2' }).note === 'simplify further'
    && dr.judge('2/4', { a: '1/2' }).note === 'simplify further' && dr.judge('5√2', { a: '6√2' }).note === '');
  expect('a leading 1 before the root is forgiven', dr.judge('1√2', { a: '√2' }).ok);
  const line = (x0, x1, y) => Array.from({ length: 12 }, (_, i) => [x0 + (x1 - x0) * i / 11, y + (i % 2) * 0.5]);
  const blob = { id: 'a', p: [[500, 400], [505, 392], [510, 400], [515, 390], [520, 402], [525, 395]] };
  const one = line(480, 560, 420), two = line(482, 562, 430);
  expect('a flat stroke is flat, a long diagonal is not', dr.isFlat(one) && !dr.isFlat([[0, 0], [60, 60], [120, 120]]));
  expect('a double underline is accepted', !!dr.findDouble([blob, { id: 'u', p: one }], two));
  expect('a single underline is not a double', dr.findDouble([blob], one) === null);
  expect('two lines too far apart are not a double', dr.findDouble([blob, { id: 'u', p: one }], line(482, 562, 470)) === null);
  expect('a line drawn through the answer between the two breaks it',
    dr.findDouble([blob, { id: 'm', p: [[515, 424], [520, 426], [525, 428]] }, { id: 'u', p: one }], two) === null);
  const circle = Array.from({ length: 40 }, (_, i) => [510 + 50 * Math.cos(i / 39 * 2 * Math.PI * 1.1), 395 + 40 * Math.sin(i / 39 * 2 * Math.PI * 1.1)]);
  expect('a loop is accepted and holds the ink inside it', dr.isLoop(circle) && dr.findInLoop([blob], circle).length === 1);
  expect('a single short stroke is not a loop', !dr.isLoop(line(480, 560, 420)));
  expect('a long straight line across the card skips; the same line off the card does not',
    dr.isSkip([[300, 200], [650, 200], [1000, 200]]) && !dr.isSkip([[300, 600], [650, 600], [1000, 600]]) && !dr.isSkip([[400, 200], [500, 200], [600, 200]]));
  const zig = Array.from({ length: 30 }, (_, i) => [500 + (i % 2 ? 30 : 0), 300 + i]);
  expect('a scribble erases, a plain stroke does not', dr.isScribble(zig) && !dr.isScribble(line(480, 560, 420)));
  const st = {};
  items.noteResult(st, 'Surds', '√72', 'skipped', 0); items.noteResult(st, 'Surds', '√72', 'timeout', 0);
  expect('a missed item weighs more than a fresh one', items.weightOf(st, 'Surds', '√72') === 5 && items.weightOf(st, 'Surds', '√8') === 1);
  const logmod = await import(pathToFileURL(join(root, 'src/you/log.js')).href);
  const mem = { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = v; } };
  const e1 = logmod.appendLog(mem, 'drill.answer', '√72', { result: 'correct', data: { skill: 'Surds', ms: 3100, read: '6√2' } });
  const e2 = logmod.appendLog(mem, 'drill.answer', '√8', { result: 'skipped', data: { skill: 'Surds', ms: 7000, read: '' } });
  expect('the log writer appends entries that pass the contract',
    !!e1 && !!e2 && logmod.validate(JSON.parse(mem.d[logmod.LOG_KEY])).ok);
  expect('the log writer refuses an entry the contract rejects', logmod.appendLog(mem, 'drill.answer', '√8', { result: 'maybe' }) === null);
}

// ---- the recorder: what he did, written once, on every device (src/you/record.js) ----
{
  const R = await import(pathToFileURL(join(root, 'src/you/record.js')).href);
  const L = await import(pathToFileURL(join(root, 'src/you/log.js')).href);
  const mkKv = (m = new Map()) => ({ m, get: async (k) => { await 0; return m.has(k) ? JSON.parse(m.get(k)) : null; }, set: async (k, v) => { await 0; m.set(k, JSON.stringify(v)); }, keys: async () => [...m.keys()] });
  const mkSt = (d = {}) => ({ d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = v; } });
  let t = new Date(2026, 11, 29, 23, 50).getTime();
  const mk = (kv, st, warn) => R.createRecorder({ kv, storage: st, now: () => t, warn: warn || (() => {}) });
  const Q = { id: 'q1', topic: 'Algebra', difficulty: 'Hard' }, X = { ok: true, shown: 'B', again: false, ms: 60000, exam: 'nuet' };
  const kv = mkKv(), a = mk(kv, mkSt()); await a.ready;

  a.opened(); t += 60000;
  const w = a.answered(Q, { ...X, ok: false, shown: 'A' }); t += 20000;
  const w2 = a.answered(Q, { ...X, again: true, ms: 80000 });
  expect('first try and the second go on one visit share attempt 1', w.attempt === 1 && w.data.n === 1 && w.result === 'wrong' && w2.attempt === 1 && w2.data.n === 2 && w2.result === 'correct');
  t += 86400000; a.opened(); t += 30000;
  expect('the next visit is attempt 2', a.answered(Q, { ...X, ms: 30000 }).attempt === 2);
  const o1 = a.answered({ id: 'old' }, { ...X, before: { solved: true } }), o2 = a.answered({ id: 'old' }, { ...X, before: { solved: true } });
  expect('a question solved before the log began is never called a first try', o1.attempt === 2 && o1.data.old === true && o2.attempt === 3 && !o2.data.old);
  expect('a blank in a set is skipped, not wrong', a.answered({ id: 'b' }, { ...X, ok: false, shown: '', set: 'set-1' }).result === 'skipped');
  await a.flush();
  expect('one record per day, and every entry passes the contract', kv.m.size === 2 && [...kv.m.keys()].every((k) => k.startsWith('log:' + a.device + ':2026-12-')) && L.validate(a.all()).ok);

  const b = mk(kv, mkSt({ 'tira.dev': 'ipad' })); await b.ready;
  expect('another device knows the earlier tries', b.answered(Q, X).attempt === 3);
  await b.flush();
  expect('and writes its own record', [...kv.m.keys()].filter((k) => k.startsWith('log:ipad:')).length === 1);
  const before = a.all().length; await a.pulled([...kv.m.keys()]);
  expect('what it wrote arrives here once', a.all().length === before + 1 && a.answered(Q, X).attempt === 4);
  await a.flush();

  const st = mkSt({ 'tira.dev': 'lap' }), kv2 = mkKv(), t1 = mk(kv2, st), t2 = mk(kv2, st); await t1.ready; await t2.ready;
  t1.answered({ id: 'x' }, X); await t1.flush(); t2.answered({ id: 'y' }, X); await t2.flush(); t1.answered({ id: 'z' }, X); await t1.flush();
  expect('two tabs on one device do not erase each other', JSON.parse([...kv2.m.values()][0]).length === 3);
  const mine = [...kv2.m.keys()][0]; await kv2.set(mine, JSON.parse(kv2.m.get(mine)).slice(0, 1)); await t1.pulled([mine]);
  expect('an older copy of this day coming back loses nothing', JSON.parse(kv2.m.get(mine)).length === 3);

  const sd = mkSt(); L.appendLog(sd, 'drill.answer', '√72', { result: 'correct', data: { skill: 'Surds', ms: 3100 } }); L.appendLog(sd, 'drill.answer', '√8', { result: 'wrong', data: { skill: 'Surds', ms: 900 } });
  const kv3 = mkKv(), d = mk(kv3, sd); await d.ready; await d.flush();
  expect('drill answers move into the synced store once', d.all().length === 2 && sd.d['tira.log'] === '[]');
  await d.absorb(); expect('and only once', d.all().length === 2);
  const sd2 = mkSt(); L.appendLog(sd2, 'drill.answer', '√72', { result: 'correct' });
  const dead = mk({ get: async () => null, set: async () => {}, keys: async () => [] }, sd2); await dead.ready; await dead.flush();
  expect('a store that does not keep anything never costs the drill list', JSON.parse(sd2.d['tira.log']).length === 1);
  const bad = mk({ get: async () => { throw new Error('x'); }, set: async () => { throw new Error('x'); }, keys: async () => { throw new Error('x'); } }, mkSt());
  await bad.ready; expect('a broken store never throws at an answer', !!bad.answered(Q, X)); await bad.flush();

  const id = R.createIdle(300000); id.reset(1); id.touch(100001); id.touch(1000001);
  expect('fifteen minutes of nothing count as five', id.ms(1000001) === 600000);
  id.away(1010001); expect('a hidden tab is not counted twice', id.ms(9000000) === 600000); id.back(9000000); expect('and it goes on after', id.ms(9000100) === 600000);
  a.opened(); t += 10000; expect('a glance at a question is not written down', a.left(Q, 10000, 'sat') === null);
  t += 50000; expect('a minute on it without an answer is', a.left(Q, 60000, 'sat', ['Timur']).data.with[0] === 'Timur');
}

// ---- 6. the card checks ----
try {
  execFileSync(process.execPath, [join(root, 'tools/check_cards.js')], { stdio: 'pipe', cwd: root });
  checked++;
} catch (e) {
  fail(`tools/check_cards.js failed:\n${String(e.stdout || e.message).trim()}`);
}

// ---- 7. PDF ingest: the layout rules on made-up pages, records, storage and the card question ----
try {
  const { runIngestChecks } = await import(pathToFileURL(join(root, 'tools/check_ingest.mjs')).href);
  await runIngestChecks(expect);
} catch (e) {
  fail(`tools/check_ingest.mjs: ${e.stack || e.message}`);
}

// ---- 8. PDF Desk: the grid, the pages, the canvas caps, the answer tabs, the files, the ink on a page ----
try {
  const { runDeskChecks } = await import(pathToFileURL(join(root, 'tools/check_desk.mjs')).href);
  await runDeskChecks(expect);
} catch (e) {
  fail(`tools/check_desk.mjs: ${e.stack || e.message}`);
}

// ---- report ----
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`OK: ${checked} checks, ${scripts.length} script(s), ${ids.size} questions, no duplicate ids.`);
