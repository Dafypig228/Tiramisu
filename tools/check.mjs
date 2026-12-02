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
const SKIP = [/^vendor[\\/]/, /^_backup_/, /^_to_delete[\\/]/, /^Claude outputs[\\/]/, /^node_modules[\\/]/, /^\.git[\\/]/];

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
expect('a kind the store does not keep yet is not a key',
  board.storageKey({ kind: 'page_norm', id: 'src:a', page: 3 }) === null);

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
  expect('time away is logged (how long and how many times) while the question keeps counting',
    r.ms === 39000 && r.awayMs === 20000 && r.awayN === 2 && setRun.recMs(r, 99999) === 39000);
  const r2 = setRun.newRec('b'); setRun.recEnter(r2, 1000);
  expect('time on a question includes the stretch in progress', setRun.recMs(r2, 6000) === 5000);
  expect('a set past its pace is overtime', setRun.overtime(5 * 96000, 5, 'sat') && !setRun.overtime(5 * 90000, 5, 'sat'));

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

// photo -> text for NUET (world/transcribe.js, desk/solve-math.js): the record fields, the display rule, the backfill, the hash cache
{
  const tx = await import(pathToFileURL(join(root, 'src/world/transcribe.js')).href);
  const nuetMod = await import(pathToFileURL(join(root, 'src/world/nuet.js')).href);
  const solveMod = await import(pathToFileURL(join(root, 'src/desk/solve-math.js')).href);
  const b64 = (s) => 'data:image/jpeg;base64,' + Buffer.from(s).toString('base64');
  const photo = (id, n, s, extra = {}) => ({ id, n, section: 'Critical thinking', answer: 'B', img: b64(s), added: 1, ...extra });
  const prose = { passage: 'Para one.\n\nPara two.', text: 'Which assumption does the argument need?', options: { A: 'a', B: 'b', C: 'c', D: 'd', E: 'e' }, has_math: false, lang: 'en', flags: [] };
  const maths = { passage: '', text: 'If $x^2=9$, what is $x$?', options: { A: '$3$', B: '$-3$', C: '$\\pm 3$', D: '0', E: '' }, has_math: true, lang: 'en', flags: [] };

  // record fields after a transcription
  const n1 = tx.normalizeTx({ ...prose, passage: '  Para one.\r\n\r\nPara two. ', junk: 1 });
  const rec1 = tx.applyTx(photo('a', 1, 'one'), n1, 'h1', 1000);
  expect('a transcription lands on the record', rec1.text_from === 'vision' && rec1.verified === false && rec1.tx_hash === 'h1' && rec1.tx_at === 1000
    && rec1.passage === 'Para one.\n\nPara two.' && rec1.options.E === 'e' && rec1.has_math === false && rec1.lang === 'en' && Array.isArray(rec1.flags) && rec1.answer === 'B' && rec1.img);
  expect('an answer with no stem is refused', tx.normalizeTx({ ...prose, text: '  ' }) === null && tx.normalizeTx(null) === null);
  expect('an unknown language and a missing has_math fall back to the careful values', (() => { const t = tx.normalizeTx({ text: 'x', lang: 'de' }); return t.lang === 'en' && t.has_math === true && t.options.A === '' && t.passage === null; })());
  expect('no options found is flagged', tx.normalizeTx({ text: 'x', has_math: false }).flags.length === 1);

  // display rule: prose shows text, math keeps the photo until verified, flags hold anything back, verified wins
  const mk = (o, extra) => ({ ...tx.applyTx(photo('d', 1, 'd'), tx.normalizeTx(o), 'h', 1), ...extra });
  expect('no transcription: photo', tx.txDisplay(photo('p', 1, 'p')) === 'photo');
  expect('prose, no flags: text right away', tx.txDisplay(mk(prose)) === 'text');
  expect('prose with a flag: photo', tx.txDisplay(mk({ ...prose, flags: ['unreadable word'] })) === 'photo');
  expect('math, not verified: photo', tx.txDisplay(mk(maths)) === 'photo');
  expect('math, verified: text', tx.txDisplay(mk(maths, { verified: true })) === 'text');
  expect('verified wins over flags that are still there', tx.txDisplay(mk({ ...prose, flags: ['x'] }, { verified: true })) === 'text');
  expect('the check list is: unverified, or flagged', tx.needsCheck(mk(maths)) && tx.needsCheck(mk({ ...prose, flags: ['x'] })) && !tx.needsCheck(mk(prose, { verified: true })) && !tx.needsCheck(photo('p', 1, 'p')));
  const acc = tx.acceptTx(mk({ ...maths, flags: ['x'] }), { text: ' fixed ' }, 5);
  expect('accept verifies, clears flags, keeps the edit', acc.verified === true && acc.flags.length === 0 && acc.text === 'fixed' && tx.txDisplay(acc) === 'text');
  const qProse = nuetMod.nuetToQ(mk(prose)), qMath = nuetMod.nuetToQ(mk(maths)), qPlain = nuetMod.nuetToQ(photo('p', 2, 'p')), qOk = nuetMod.nuetToQ(mk(maths, { verified: true }));
  expect('nuetToQ: still a NUET photo question for the rest of the app', [qProse, qMath, qPlain].every((q) => q.photo === true && q.type === 'mcq' && q.answer === 'B' && examMod.examOf(q) === 'nuet'));
  expect('nuetToQ: tx.shown follows the display rule', qProse.tx.shown === true && qMath.tx.shown === false && qOk.tx.shown === true && qPlain.tx === undefined);
  expect('nuetToQ: trailing empty options are dropped', Object.keys(qMath.tx.options).join('') === 'ABCD' && Object.keys(qProse.tx.options).join('') === 'ABCDE');
  // what the S1 card lists
  expect('card: prose shows text and its options', solveMod.textView(qProse) && solveMod.optionList(qProse).map((o) => o[1]).join() === 'a,b,c,d,e');
  expect('card: the photo toggle gives the photo with bare letters', !solveMod.textView(qProse, true) && solveMod.optionList(qProse, true).every((o) => o[1] === '') && solveMod.optionList(qProse, true).length === 5);
  expect('card: held-back math is a photo with bare letters', !solveMod.textView(qMath) && solveMod.optionList(qMath).every((o) => o[1] === ''));
  expect('card: options are escaped, LaTeX left alone', (() => { const o = solveMod.optionList(nuetMod.nuetToQ(mk({ ...prose, options: { A: 'a<b', B: '$x<1$' } }))); return o[0][1] === 'a&lt;b' && o[1][1] === '$x&lt;1$'; })());
  expect('card: text becomes safe paragraphs', tx.paragraphsHtml('a <b>\nc\n\nd') === '<p>a &lt;b&gt;<br>c</p><p>d</p>' && tx.inlineHtml('x<y') === 'x&lt;y');

  // backfill selection
  const recs = [photo('r3', 3, 'c'), photo('r1', 1, 'a'), photo('r2', 2, 'b', { text_from: 'vision', text: 'done' }), photo('r4', 4, 'd'), { id: 'r5', n: 5, img: '' }];
  expect('backfill: photos with no text, in number order, a few at a time', tx.pickBackfill(recs, { max: 2 }).map((r) => r.id).join() === 'r1,r3');
  const fails = new Map([['r1', { n: 1, at: 1000 }]]);
  expect('backfill: a failed one waits out its backoff', tx.pickBackfill(recs, { max: 3, failures: fails, now: 1000 + 59000 }).map((r) => r.id).join() === 'r3,r4'
    && tx.pickBackfill(recs, { max: 3, failures: fails, now: 1000 + 61000 }).map((r) => r.id).join() === 'r1,r3,r4');
  expect('backfill: backoff doubles and stops at an hour', tx.backoffMs(1) === 60000 && tx.backoffMs(2) === 120000 && tx.backoffMs(20) === 3600000);

  // hash cache: the same photo is never sent twice
  let calls = 0;
  const invoke = async () => { calls++; return prose; };
  const first = await tx.transcribeRecord(photo('h1', 1, 'same bytes'), { invoke, all: [], now: 10 });
  const twinRec = photo('h2', 2, 'same bytes');
  const second = await tx.transcribeRecord(twinRec, { invoke, all: [first.rec], now: 20 });
  expect('hash: the second copy of a photo does not call the function', calls === 1 && second.cached && second.rec.text === prose.text && second.rec.tx_hash === first.rec.tx_hash && second.rec.id === 'h2');
  expect('hash: a record that already has its text for this photo is left alone', (await tx.transcribeRecord(first.rec, { invoke, all: [first.rec] })).rec === first.rec && calls === 1);
  await tx.transcribeRecord(first.rec, { invoke, all: [first.rec], force: true });
  expect('hash: retry (force) does call again', calls === 2);
  expect('hash: different photos have different hashes', (await tx.hashImage(b64('x'))) !== (await tx.hashImage(b64('y'))) && (await tx.hashImage(b64('x'))).length === 64);
  const verifiedTwin = { ...first.rec, verified: true, flags: [] };
  expect('hash: a copy of an accepted twin stays accepted', (await tx.transcribeRecord(photo('h3', 3, 'same bytes'), { invoke, all: [verifiedTwin] })).rec.verified === true);

  // the worker: saves, never throws, backs off when the function is not there, keeps going on one bad photo
  {
    const db = new Map([photo('w1', 1, 'w-one'), photo('w2', 2, 'w-two')].map((r) => [r.id, r]));
    const saved = []; let t = 0, down = true, bad = false; const timers = [];
    const w = tx.createTranscriber({
      getAll: async () => [...db.values()], get: async (id) => db.get(id) || null,
      put: async (r) => { db.set(r.id, r); saved.push(r.id); },
      invoke: async () => { if (down) throw tx.classifyError({ name: 'FunctionsFetchError', message: 'Failed to fetch' }); if (bad) throw tx.classifyError({ message: 'x' }, { error: 'bad_model_output' }); return prose; },
      now: () => t, setTimer: (fn, ms) => { timers.push([fn, ms]); return timers.length; }, gapMs: 0,
    });
    await w.kick(); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
    expect('worker: function not deployed leaves the photos alone and says unavailable', saved.length === 0 && w.status().available === false);
    down = false; t = 10 * 60000;
    await w.kick(); for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
    expect('worker: after the backoff it transcribes and saves with the record fields', saved.length === 2 && db.get('w1').text_from === 'vision' && db.get('w1').verified === false && db.get('w2').tx_hash.length === 64 && w.status().available);
    const w2 = tx.createTranscriber({ getAll: async () => [...db.values()], get: async (id) => db.get(id) || null, put: async () => { throw new Error('no'); }, invoke: async () => prose, now: () => t, setTimer: () => 1, gapMs: 0 });
    db.set('w3', photo('w3', 3, 'w-three'));
    await w2.kick(); for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
    expect('worker: a failing save never throws out of the worker', !db.get('w3').text_from);
  }
}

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

// ---- 6. the card checks ----
try {
  execFileSync(process.execPath, [join(root, 'tools/check_cards.js')], { stdio: 'pipe', cwd: root });
  checked++;
} catch (e) {
  fail(`tools/check_cards.js failed:\n${String(e.stdout || e.message).trim()}`);
}

// ---- report ----
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`OK: ${checked} checks, ${scripts.length} script(s), ${ids.size} questions, no duplicate ids.`);
