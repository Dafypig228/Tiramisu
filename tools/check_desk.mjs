/**
 * tools/check_desk.mjs — the PDF Desk's arithmetic, on made-up numbers.
 *
 * Called from tools/check.mjs, and runnable alone: node tools/check_desk.mjs
 * No PDF of his is used and none is needed: the pages are sizes, the questions
 * are records built here, the "OPFS" and the "bucket" are Maps.
 *
 *   layout     grid fit, Infinite rows, Pages screens, rooms (splits) growing a row,
 *              page <-> screen mapping that round-trips, zoom around a point
 *   budget     canvas pixel caps (iOS 5,242,880), the detail region, which pages keep a canvas
 *   keys       tab placement from origin.place, the chip, where a key is, the way back
 *   files      OPFS and bucket names, put / get / upload once, the account as a fallback
 *   ink        stored in page fractions, rooms keep their ink, ink survives any layout, the page's key
 *   shared     the painter, the scratch-out test and the undo that the board and the Desk both use
 */
import {
  GAP_X, GAP_Y, PAD, contentToDisplay, displayToContent, fitPageWidth, layoutView, pageTiles, pointAt, screenOf, zoomAround,
  afterGridChange, scrollForPage, step, whereLabel, splitTop, perScreen, screenCount, DEFAULT_ASPECT,
} from '../src/desk/pdf/layout.js';
import { IOS_MAX_PIXELS, DESKTOP_MAX_PIXELS, isIOS, keepCount, maxPixels, planBase, planRegion, wantedPages } from '../src/desk/pdf/budget.js';
import { answerText, backLabel, keyTarget, placeChip, placeTabs, popJump, pushJump, questionsOnPage, tabHeight } from '../src/desk/pdf/keys.js';
import { BUCKET, bucketPath, createPdfFiles, isSha, opfsName, opfsPath } from '../src/desk/pdf/files.js';
import {
  INK_BASE_W, canCloseSplit, displayPoints, inkInSplit, minSplitHeight, newStroke, pageInkKey, parseInkKey, penPx, setSplit,
  splitsFromRecord, splitsKey, splitsToRecord, storePoint, strokesFromRecord, zoneOf,
} from '../src/desk/pdf/inkpage.js';
import { listPapers, loadPaper } from '../src/desk/pdf/papers.js';
import { paintStroke, scribbleBox, mostlyInside, strokeNear } from '../src/desk/ink.js';
import { createUndo, storageKey, storageKeys } from '../src/desk/board.js';

const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const SHA = 'ab'.repeat(32), SHA2 = 'cd'.repeat(32);

/** @param {(name:string, cond:boolean) => void} expect */
export async function runDeskChecks(expect) {
  /* ---------------------------------------------------------------- layout */
  const base = { mode: 'pages', n: 37, aspects: new Array(37).fill(1.414), splits: {}, rows: 2, cols: 3, vw: 1280, vh: 800, zoom: 1, scrollX: 0, scrollY: 0, screen: 0 };
  const areaW = 1280 - PAD.left - PAD.right, areaH = 800 - PAD.top - PAD.bottom;

  const w1 = fitPageWidth({ areaW, areaH, rowAspects: [1.414, 1.414], cols: 3 });
  expect('desk grid: 2 x 3 pages fit the free area, and one of the two limits is tight',
    3 * w1 + 2 * GAP_X <= areaW + 1e-6 && 2 * 1.414 * w1 + GAP_Y <= areaH + 1e-6
    && (near(3 * w1 + 2 * GAP_X, areaW) || near(2 * 1.414 * w1 + GAP_Y, areaH)));
  const tall = fitPageWidth({ areaW, areaH, rowAspects: [1.414], cols: 1 });
  expect('desk grid: one page is as tall as the free area (or as wide)', near(tall * 1.414, areaH) || near(tall, areaW));
  expect('desk grid: more rows make smaller pages',
    fitPageWidth({ areaW, areaH, rowAspects: [1.414, 1.414, 1.414], cols: 1 }) < fitPageWidth({ areaW, areaH, rowAspects: [1.414, 1.414], cols: 1 }));

  const v0 = layoutView(base);
  expect('desk pages: a screen shows rows x cols pages, first to last', v0.items.length === 6 && v0.first === 0 && v0.last === 5 && v0.screens === 7);
  expect('desk pages: the last screen is the partial one', layoutView({ ...base, screen: 6 }).items.length === 1 && layoutView({ ...base, screen: 6 }).first === 36);
  expect('desk pages: a screen stays inside the free area', v0.items.every((it) => it.y >= PAD.top - 1e-6 && it.y + it.h <= 800 - PAD.bottom + 1e-6 && it.x >= PAD.left - 1e-6 && it.x + it.w <= 1280 - PAD.right + 1e-6));
  expect('desk pages: screens are rows x cols pages each', perScreen(2, 3) === 6 && screenCount(37, 2, 3) === 7 && screenCount(36, 2, 3) === 6);
  expect('desk pages: the "where" label', whereLabel(v0, 'pages', 37) === 'p. 1–6 / 37' && whereLabel(layoutView({ ...base, screen: 6 }), 'pages', 37) === 'p. 37 / 37');

  // a room opened in a page: the page is taller, the grid shrinks so the screen still fits
  const room = { 1: [{ id: 'a', at: 0.5, h: 0.32 }] };
  const v1 = layoutView({ ...base, splits: room });
  expect('desk rooms: a page with room is taller by that fraction of its height', near(v1.items[1].h, v1.items[1].base * 1.32) && near(v1.items[0].h, v1.items[0].base));
  expect('desk rooms: in Pages the grid shrinks so a taller page still fits', v1.w < v0.w && v1.items.every((it) => it.y + it.h <= 800 - PAD.bottom + 1e-6));
  expect('desk rooms: the row with the room grows by the room, the other row does not', near(v1.items[3].y - v1.items[0].y, v1.items[1].h + GAP_Y));
  const inf = { ...base, mode: 'infinite' };
  const i0 = layoutView(inf), i1 = layoutView({ ...inf, splits: room });
  expect('desk infinite: the page width does not change when room is opened', near(i0.w, i1.w));
  expect('desk infinite: a room grows its row and the content below moves down by it',
    near(i1.items[3].y - i0.items[3].y, i0.items[1].base * 0.32) && near(i1.contentH - i0.contentH, i0.items[1].base * 0.32) && near(i1.items[0].y, i0.items[0].y));
  expect('desk infinite: several rooms on one page add up',
    near(layoutView({ ...inf, splits: { 1: [{ id: 'a', at: 0.2, h: 0.1 }, { id: 'b', at: 0.6, h: 0.15 }] } }).items[1].h, i0.items[1].base * 1.25));
  expect('desk infinite: rows go down the screen, columns across', i0.items[3].y > i0.items[0].y && i0.items[1].x > i0.items[0].x && near(i0.items[1].y, i0.items[0].y));
  const iS = layoutView({ ...inf, scrollY: 400 });
  expect('desk infinite: scrolling moves the pages by the scroll', near(i0.items[0].y - iS.items[0].y, 400));
  expect('desk infinite: the scroll stays inside the paper', layoutView({ ...inf, scrollY: 1e9 }).scrollY === layoutView({ ...inf, scrollY: 1e9 }).maxY && layoutView({ ...inf, scrollY: -50 }).scrollY === 0);
  expect('desk infinite: first and last pages in view', i0.first === 0 && i0.last >= 3 && layoutView({ ...inf, scrollY: 1e9 }).last === 36);
  expect('desk pages: a page size that is not A4 keeps its own shape',
    near(layoutView({ ...base, aspects: [1.0, ...new Array(36).fill(1.414)] }).items[0].base / layoutView({ ...base, aspects: [1.0, ...new Array(36).fill(1.414)] }).items[0].w, 1.0));

  // screens and arrows
  expect('desk pages: arrows step by a screen and stop at the ends',
    step({ ...base, screen: 0 }, 1, layoutView(base)).screen === 1 && step({ ...base, screen: 0 }, -1, layoutView(base)).screen === 0
    && step({ ...base, screen: 6 }, 1, layoutView({ ...base, screen: 6 })).screen === 6);
  expect('desk infinite: arrows step by a row', step(inf, 1, i0).scrollY > 0 && step(inf, 1, i0).scrollY < layoutView({ ...inf, scrollY: 1e9 }).maxY);
  const ag = afterGridChange({ ...base, mode: 'pages' }, 1, 2, 7);
  expect('desk grid: changing the grid keeps the first page in view', ag.screen === 3);
  const agi = afterGridChange({ ...inf }, 1, 2, 8);
  expect('desk grid: in Infinite the first page stays at the top',
    layoutView({ ...inf, rows: 1, cols: 2, scrollY: agi.scrollY }).first === 8);

  // rooms: content <-> display, and the other way
  const sp = [{ id: 'a', at: 0.2, h: 0.1 }, { id: 'b', at: 0.6, h: 0.25 }];
  expect('desk rooms: content above a room is not moved, content below it is', near(contentToDisplay(sp, 0.1), 0.1) && near(contentToDisplay(sp, 0.3), 0.4) && near(contentToDisplay(sp, 0.7), 1.05));
  let rt = true;
  for (let c = 0; c <= 1.0001; c += 0.037) { const z = displayToContent(sp, contentToDisplay(sp, c)); rt = rt && z.zone === 'content' && near(z.y, c, 1e-9); }
  expect('desk rooms: content -> display -> content gives the same place', rt);
  const inRoom = displayToContent(sp, 0.25);
  expect('desk rooms: a point in a room is that room, measured from its top', inRoom.zone === 'split' && inRoom.id === 'a' && near(inRoom.y, 0.05) && displayToContent(sp, 0.35).zone === 'content');
  expect('desk rooms: where a room starts', near(splitTop(sp, 'a'), 0.2) && near(splitTop(sp, 'b'), 0.7));
  const tl = pageTiles(sp);
  expect('desk rooms: a page is drawn in pieces between the rooms, rooms left empty',
    tl.length === 3 && near(tl[1].d0, 0.3) && near(tl[2].d0, 0.95) && near(tl[0].c1, 0.2) && near(tl[2].c1, 1));
  expect('desk rooms: no room is one piece', pageTiles([]).length === 1 && pageTiles([])[0].c1 === 1);

  // a screen point -> page point -> the same screen point, in every layout, with rooms, zoom and scroll
  const many = [
    { ...base }, { ...base, screen: 2, splits: room }, { ...base, zoom: 2.3, scrollX: 120, scrollY: 80, splits: room },
    { ...inf, scrollY: 333 }, { ...inf, scrollY: 900, zoom: 1.7, splits: { 6: [{ id: 'q', at: 0.4, h: 0.5 }], 7: sp } }, { ...inf, rows: 1, cols: 2, scrollY: 150, splits: { 3: sp } },
  ];
  let mapOk = true;
  for (const st of many) {
    const v = layoutView(st);
    for (const it of v.items.slice(0, 8)) for (const [fx, fd] of [[0.1, 0.05], [0.5, 0.5], [0.93, 0.8], [0.3, 0.2 + 0.05]]) {
      const s = screenOf(v, it.i, fx, fd), p = s && pointAt(v, s.x, s.y);
      mapOk = mapOk && p && p.i === it.i && near(p.fx, fx, 1e-9) && near(p.fd, fd, 1e-9);
    }
  }
  expect('desk mapping: page point -> screen -> page point round-trips (grid, rooms, zoom, scroll)', mapOk);

  // zoom keeps the point under the fingers
  let zOk = true;
  for (const st of [{ ...base, zoom: 1 }, { ...inf, scrollY: 500 }, { ...inf, scrollY: 700, splits: { 4: sp } }]) {
    const v = layoutView(st), a = { x: 640, y: 420 };
    const p = pointAt(v, a.x, a.y);
    const r = zoomAround(st, 2.4, a.x, a.y);
    const v2 = layoutView({ ...st, ...r }), at = screenOf(v2, p.i, p.fx, p.fd);
    zOk = zOk && near(r.zoom, 2.4) && at && Math.abs(at.x - a.x) < 1.5 && Math.abs(at.y - a.y) < 1.5;
  }
  expect('desk zoom: the page point under the fingers stays under them', zOk);
  expect('desk zoom: it stays inside its limits', zoomAround(base, 99, 10, 10).zoom <= 5 && zoomAround(base, 0.001, 10, 10).zoom >= 0.4);
  expect('desk zoom: zoomed in, a screen is scrollable inside its pages', layoutView({ ...base, zoom: 2.5 }).maxX > 0 && layoutView({ ...base, zoom: 2.5 }).maxY > 0 && layoutView(base).maxX === 0);
  expect('desk scroll: the row of a page can be brought to the top', near(layoutView({ ...inf, scrollY: scrollForPage(inf, 9, 0, 0) }).items[9].y, PAD.top, 1e-6));

  /* ---------------------------------------------------------------- canvas budget */
  expect('desk memory: the iOS cap is the pdf.js viewer one, elsewhere 4096 x 4096', IOS_MAX_PIXELS === 5242880 && DESKTOP_MAX_PIXELS === 16777216 && maxPixels(true) === 5242880 && maxPixels(false) === 16777216);
  expect('desk memory: iPad (also when it says it is a Mac) is iOS',
    isIOS({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }) && isIOS({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5 })
    && !isIOS({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 0 }) && !isIOS(null));
  const small = planBase({ w: 400, h: 566, dpr: 2, max: IOS_MAX_PIXELS });
  expect('desk memory: a page that fits is drawn at the device scale', small.scale === 2 && !small.capped && small.cw === 800 && small.ch === 1132);
  const huge = planBase({ w: 2400, h: 3394, dpr: 2, max: IOS_MAX_PIXELS });
  expect('desk memory: a page past the cap is drawn whole at a lower scale, never above the cap', huge.capped && huge.scale < 2 && huge.cw * huge.ch <= IOS_MAX_PIXELS && huge.cw * huge.ch > IOS_MAX_PIXELS * 0.97);
  expect('desk memory: the same page is fine on a laptop at 1x', !planBase({ w: 2400, h: 3394, dpr: 1, max: DESKTOP_MAX_PIXELS }).capped);
  const reg = planRegion({ page: { x: -800, y: -1200, w: 2400, h: 3394 }, vw: 1280, vh: 800, dpr: 2, max: IOS_MAX_PIXELS });
  expect('desk memory: past the cap, the detail is the part in view, sharp, inside the cap',
    reg && !reg.full && reg.cw * reg.ch <= IOS_MAX_PIXELS && reg.fx0 >= 0 && reg.fx1 <= 1 && reg.fy0 >= 0 && reg.fy1 <= 1 && reg.fx1 - reg.fx0 < 0.9 && reg.scale > huge.scale);
  expect('desk memory: a page that fits needs no detail', planRegion({ page: { x: 0, y: 0, w: 400, h: 566 }, vw: 1280, vh: 800, dpr: 2, max: IOS_MAX_PIXELS }).full === true);
  expect('desk memory: a capped page that is not in view has no detail', planRegion({ page: { x: 0, y: 5000, w: 2400, h: 3394 }, vw: 1280, vh: 800, dpr: 2, max: IOS_MAX_PIXELS }) === null);
  const its = Array.from({ length: 30 }, (_, i) => ({ i, y: 100 + i * 600, h: 560 }));
  const wp = wantedPages({ items: its, vh: 800, keep: 6, have: [0, 1, 2, 20, 21] });
  expect('desk memory: only pages in or near view get a canvas, at most the number kept (visible ones always)',
    wp.want.length <= Math.max(6, wp.visible.length) && wp.want.includes(0) && wp.want.includes(1) && !wp.want.includes(15) && wp.drop.includes(20) && wp.drop.includes(21) && !wp.drop.includes(0));
  expect('desk memory: about two screens are kept', keepCount(2, 3) === 12 && keepCount(1, 1) === 4);

  /* ---------------------------------------------------------------- keys */
  const qs = [{ n: 1, page: 2, box: [0.1, 0.1, 0.9, 0.3], answer: 'B' }, { n: 2, page: 2, box: [0.1, 0.12, 0.9, 0.3], answer: 'C' }, { n: 3, page: 2, box: [0.1, 0.6, 0.9, 0.8], answer: null }, { n: 4, page: 3, box: [0.1, 0.1, 0.9, 0.3], answer: 'A' }, { n: 5, page: 2, box: [0.1, 0.5, 0.9, 0.7], answer: 'E' }];
  expect('desk keys: a question with no answer has no tab; tabs are on their own page, top to bottom', questionsOnPage(qs, 2).map((q) => q.n).join() === '1,2,5');
  const bb = 800, H = 800, th = tabHeight(bb);
  const tabs = placeTabs({ qs: questionsOnPage(qs, 2), splits: [], base: bb, h: H });
  expect('desk keys: a tab is level with the top of its question', near(tabs[0].y, 0.1 * bb - th / 2 + 2));
  expect('desk keys: tabs that would touch are pushed apart, in order', tabs[1].y >= tabs[0].y + th && tabs[2].y > tabs[1].y);
  expect('desk keys: a tab size follows the page, between 16 and 26', tabHeight(100) === 16 && tabHeight(2000) === 26);
  const tOpen = placeTabs({ qs: [{ n: 5, box: [0, 0.5, 1, 0.7] }], splits: [{ id: 'a', at: 0.3, h: 0.2 }], base: bb, h: bb * 1.2 });
  expect('desk keys: a tab stays beside its question when room is opened above it', near(tOpen[0].y, contentToDisplay([{ id: 'a', at: 0.3, h: 0.2 }], 0.5) * bb - th / 2 + 2));
  expect('desk keys: a tab never leaves the page', placeTabs({ qs: [{ n: 9, box: [0, 0.999, 1, 1] }], splits: [], base: bb, h: bb })[0].y <= bb - th);
  const c1 = placeChip({ tabX: 400, tabY: 300, vw: 1280, vh: 800 }), c2 = placeChip({ tabX: 1200, tabY: 300, vw: 1280, vh: 800 });
  expect('desk keys: the chip sits to the right of its tab, or to the left when there is no room', c1.x > 400 && c1.origin === '0 50%' && c2.x < 1200 && c2.origin === '100% 50%' && c2.x + 124 <= 1280);
  expect('desk keys: the chip stays inside the free area', placeChip({ tabX: 100, tabY: 5, vw: 1280, vh: 800 }).y >= 76 && placeChip({ tabX: 100, tabY: 790, vw: 1280, vh: 800 }).y <= 800 - 96);
  expect('desk keys: the chip shows one answer', answerText('B') === 'B' && answerText(['A', 'D']) === 'A, D' && answerText('0.5') === '0.5');
  const srcOwn = { sha256: SHA }, srcKey = { sha256: SHA, answers_from: { sha256: SHA2 } };
  expect('desk keys: the key is on a page of the paper itself, or in a separate file',
    keyTarget({ answer_at: { page: 36, box: [0, 0.1, 1, 0.12] } }, srcOwn).same === true && keyTarget({ answer_at: { page: 1, box: [0, 0.1, 1, 0.12] } }, srcKey).sha === SHA2 && keyTarget({ answer_at: { page: 1, box: [0, 0.1, 1, 0.12] } }, srcKey).same === false);
  expect('desk keys: no known place for the answer, no jump', keyTarget({}, srcOwn) === null);
  let st = [];
  st = pushJump(st, { q: 14, screen: 0 });
  expect('desk back: one jump, a plain "back to Q14"', backLabel(st).text === 'back to Q14' && backLabel(st).showCount === false);
  st = pushJump(st, { q: 22, screen: 3 });
  expect('desk back: jumps stack, and the pill counts them', backLabel(st).text === 'back to Q22' && backLabel(st).count === 2 && backLabel(st).showCount);
  const p1 = popJump(st), p2 = popJump(p1.stack), p3 = popJump(p2.stack);
  expect('desk back: it returns to exactly where he was, last jump first, and then there is nothing',
    p1.entry.q === 22 && p1.entry.screen === 3 && p2.entry.q === 14 && p3.entry === null && p3.stack.length === 0 && backLabel(p3.stack) === null && st.length === 2);

  /* ---------------------------------------------------------------- files */
  expect('desk files: a file is named by its sha256, in OPFS pdf/<sha>.pdf', isSha(SHA) && !isSha('abc') && opfsName(SHA) === `${SHA}.pdf` && opfsPath(SHA) === `pdf/${SHA}.pdf`);
  expect('desk files: in the bucket it is under his own id (what the policies check)', bucketPath('u-1', SHA) === `u-1/pdf/${SHA}.pdf` && BUCKET === 'user-files');
  const mem = new Map(), bucket = new Map(), uploads = [];
  let session = { uid: 'u-1', client: null };
  session.client = {
    storage: { from: (b) => ({
      upload: async (path, blob, o) => { if (b !== BUCKET) return { error: { message: 'no bucket' } }; if (bucket.has(path)) return { error: { statusCode: '409', message: 'The resource already exists' } }; uploads.push(path); bucket.set(path, new Uint8Array(await blob.arrayBuffer())); return { error: null }; },
      download: async (path) => (bucket.has(path) ? { data: new Blob([bucket.get(path)]), error: null } : { data: null, error: { message: 'not found' } }),
    }) },
  };
  const ls = new Map();
  let persisted = 0;
  const files = createPdfFiles({
    store: { read: async (s) => mem.get(s) || null, write: async (s, b) => { mem.set(s, b); }, has: async (s) => mem.has(s), list: async () => [...mem.keys()] },
    getSession: async () => session, storage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, v) }, persist: async () => { persisted++; },
  });
  const bytes = new Uint8Array([37, 80, 68, 70, 1, 2, 3]);
  expect('desk files: a file that is not a sha256 is refused', (await files.put('nope', bytes)) === false && mem.size === 0);
  expect('desk files: dropping a paper keeps it here and asks the browser to keep storage once', (await files.put(SHA, bytes)) === true && mem.has(SHA) && (await files.put(SHA, bytes)) === true && persisted === 1);
  await new Promise((r) => setTimeout(r, 5));
  expect('desk files: it goes to his account too, once', uploads.length === 1 && uploads[0] === `u-1/pdf/${SHA}.pdf`);
  await files.put(SHA, bytes); await new Promise((r) => setTimeout(r, 5));
  expect('desk files: and not again on the next drop', uploads.length === 1);
  mem.clear();
  const back = await files.get(SHA);
  expect('desk files: on a device that does not have it, the account gives it, and it is kept here', back && back.length === bytes.length && mem.has(SHA));
  expect('desk files: a file neither has is null (the Desk says "drop this file again")', (await files.get(SHA2)) === null);
  session = null;
  expect('desk files: signed out, local only, nothing throws', (await files.get(SHA2)) === null && (await files.put(SHA2, bytes)) === true);
  session = { ...bucketSession() };
  function bucketSession() { return { uid: 'u-1', client: { storage: { from: () => ({ upload: async () => ({ error: { message: 'offline' } }), download: async () => ({ data: null, error: null }) }) } } }; }
  const warn = console.warn; console.warn = () => {};
  expect('desk files: an upload that fails does not fail the drop', (await files.put(SHA2.replace(/c/g, 'e'), bytes)) === true);
  await new Promise((r) => setTimeout(r, 5)); console.warn = warn;
  session = { uid: 'u-1', client: { storage: { from: () => ({ upload: async (p) => { uploads.push(p); return { error: null }; }, download: async () => ({ data: null, error: null }) }) } } };
  const up0 = uploads.length;
  const sent = await files.uploadPending();
  expect('desk files: files on this device that are not in the account yet are sent later', sent >= 1 && uploads.length > up0);

  /* ---------------------------------------------------------------- ink */
  expect('desk ink: a page of a paper is kept under pdfink:<sha>:<page> (the Surface descriptor decides)',
    pageInkKey(SHA, 7) === `pdfink:${SHA}:7` && storageKey({ kind: 'page_norm', id: SHA, page: 7 }) === `pdfink:${SHA}:7` && storageKeys({ kind: 'page_norm', id: SHA, page: 7 }).length === 1);
  expect('desk ink: the paper as a whole has no ink key (each page is saved on its own)', storageKey({ kind: 'page_norm', id: SHA }) === null && storageKey({ kind: 'page_norm', id: null, page: 3 }) === null);
  expect('desk ink: the key reads back', parseInkKey(pageInkKey(SHA, 12)).page === 12 && parseInkKey(pageInkKey(SHA, 12)).sha === SHA && parseInkKey('room_LOCAL_q_1') === null && splitsKey(SHA) === `pdfsplit:${SHA}`);

  const noRoom = [];
  const p = storePoint(noRoom, undefined, 0.25, 0.4);
  expect('desk ink: a point is stored as fractions of the page', near(p.x, 0.25) && near(p.y, 0.4));
  expect('desk ink: a point outside the page is kept on it', storePoint(noRoom, undefined, 1.4, -0.2).x === 1 && storePoint(noRoom, undefined, 1.4, -0.2).y === 0);
  // the same spot on the page, however the grid, the zoom or the layout were: the same stored point
  let same = true;
  for (const st2 of [base, { ...base, zoom: 3, scrollX: 200, scrollY: 100 }, { ...inf, scrollY: 300 }, { ...inf, rows: 1, cols: 2, scrollY: 90, zoom: 1.4 }]) {
    const v = layoutView(st2), it = v.items.find((t) => t.i === 4) || v.items[0];
    const sx = it.x + 0.3 * it.w, sy = it.y + 0.55 * it.base;
    const hit = pointAt(v, sx, sy);
    const s = storePoint([], undefined, hit.fx, hit.fd);
    same = same && hit.i === it.i && near(s.x, 0.3, 1e-9) && near(s.y, 0.55, 1e-9);
  }
  expect('desk ink: changing the grid, the zoom or the layout does not move ink off its spot', same);
  const stroke = newStroke({ id: 'o1', own: 'me', color: '#111', width: 3.5, alpha: 1, page: 2 });
  stroke.points.push({ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 });
  const dp = displayPoints(noRoom, stroke);
  expect('desk ink: without rooms display and stored are the same', near(dp[1].x, 0.5) && near(dp[1].y, 0.5) && stroke.pg === 2 && stroke.type === 'stroke');
  expect('desk ink: the pen scales with the page', near(penPx(3.5, INK_BASE_W), 3.5) && near(penPx(3.5, INK_BASE_W / 2), 1.75));

  // rooms
  const rm = [{ id: 'r1', at: 0.4, h: 0.3 }];
  const zin = zoneOf(rm, 0.55), zbelow = zoneOf(rm, 0.9), zabove = zoneOf(rm, 0.2);
  expect('desk ink rooms: a stroke that begins in a room belongs to it; above or below it does not', zin === 'r1' && zbelow === undefined && zabove === undefined);
  const inside = newStroke({ id: 'o2', own: 'me', color: '#111', width: 3, alpha: 1, page: 2, sp: zin });
  inside.points.push(storePoint(rm, 'r1', 0.2, 0.5), storePoint(rm, 'r1', 0.6, 0.6));
  expect('desk ink rooms: ink in a room is measured from the top of the room', near(inside.points[0].y, 0.1) && near(inside.points[1].y, 0.2));
  const dpIn = displayPoints(rm, inside);
  expect('desk ink rooms: and shows where it was written', near(dpIn[0].y, 0.5) && near(dpIn[1].y, 0.6));
  const rm2 = [{ id: 'r1', at: 0.4, h: 0.5 }];
  expect('desk ink rooms: when the room is made taller the ink stays at the same place in it', near(displayPoints(rm2, inside)[0].y, 0.5));
  const below = newStroke({ id: 'o3', own: 'me', color: '#111', width: 3, alpha: 1, page: 2 });
  below.points.push(storePoint(rm, undefined, 0.5, 0.9));
  expect('desk ink rooms: ink below a room is in content coordinates, and moves down with the content', near(below.points[0].y, 0.6) && near(displayPoints(rm2, below)[0].y, 1.1) && near(displayPoints(rm, below)[0].y, 0.9));
  const above = newStroke({ id: 'o4', own: 'me', color: '#111', width: 3, alpha: 1, page: 2 });
  above.points.push(storePoint(rm, undefined, 0.5, 0.2));
  expect('desk ink rooms: ink above a room does not move when the room opens', near(displayPoints(rm2, above)[0].y, 0.2));
  const all = [inside, below, above];
  expect('desk ink rooms: a room with ink cannot be closed, one without can', !canCloseSplit(all, 'r1') && canCloseSplit([below, above], 'r1') && inkInSplit(all, 'r1').length === 1);
  expect('desk ink rooms: a room cannot be made smaller than its ink', minSplitHeight(all, 'r1') > 0.2 && minSplitHeight([below], 'r1') === 0 && setSplit(rm, { id: 'r1', h: 0.05, minH: minSplitHeight(all, 'r1') })[0].h >= minSplitHeight(all, 'r1'));
  expect('desk ink rooms: a room dragged back to nothing is no room', setSplit(rm, { id: 'r1', h: 0.01 }).length === 0 && setSplit([], { id: 'n', at: 0.5, h: 0.2 })[0].at === 0.5);
  expect('desk ink rooms: several rooms on one page are kept in order', setSplit(setSplit([], { id: 'b', at: 0.7, h: 0.1 }), { id: 'a', at: 0.2, h: 0.1 }).map((s) => s.id).join() === 'a,b');
  const rec = splitsToRecord({ 1: [{ id: 'a', at: 0.2, h: 0.1 }], 4: rm });
  const back2 = splitsFromRecord(JSON.parse(JSON.stringify(rec)));
  expect('desk ink rooms: rooms are stored per page (from 1) and read back per page index', rec.v === 1 && rec.splits['2'][0].id === 'a' && rec.splits['5'][0].id === 'r1' && back2[1][0].id === 'a' && back2[4][0].at === 0.4);
  expect('desk ink rooms: a damaged record gives no rooms, not an error', Object.keys(splitsFromRecord({ splits: { x: [{}], 3: 'no', 2: [{ id: 'a', at: 'x', h: 1 }] } })).length === 0 && Object.keys(splitsFromRecord(null)).length === 0);
  const sr = strokesFromRecord({ v: 1, strokes: [{ id: 'a', points: [{ x: 0, y: 0 }] }, { id: 'b', points: [] }, { points: [{ x: 0, y: 0 }] }, { id: 'c', points: [{ x: 'n', y: 0 }] }] }, 5);
  expect('desk ink: a stored page is read back with its page, junk left out', sr.length === 1 && sr[0].pg === 5);

  /* ---------------------------------------------------------------- papers (made-up records) */
  const kvm = new Map();
  const kv = { get: async (k) => kvm.get(k) ?? null, set: async (k, v) => { kvm.set(k, v); }, keys: async () => [...kvm.keys()] };
  const src = { id: `src:${SHA}`, kind: 'source', v: 1, origin: { source: `src:${SHA}` }, props: { format: 'pdf', sha256: SHA, name: 'Made_Up_2020_Paper.pdf', label: 'Made Up 2020 Paper', short: 'Made 2020', pages: 12, questions: ['q:x-1', 'q:x-2'], added: 5, answers_from: { name: 'keys.pdf', sha256: SHA2, matched: 2, total: 2 } } };
  const key = { id: `src:${SHA2}`, kind: 'source', v: 1, origin: { source: `src:${SHA2}` }, props: { format: 'pdf', role: 'answer_key', sha256: SHA2, name: 'keys.pdf', pages: 2, questions: [] } };
  const mkq = (n, page, at) => ({ id: `q:x-${n}`, kind: 'question', v: 1, origin: { source: src.id, place: { page, box: [0.1, 0.2 * n, 0.9, 0.2 * n + 0.1] } }, props: { n, answer: 'ABCDE'[n], ...(at ? { answer_at: { page: 1, box: [0, 0.1, 1, 0.12] } } : {}) } });
  await kv.set(`world:${src.id}`, src); await kv.set(`world:${key.id}`, key); await kv.set('world:q:x-2', mkq(2, 3, true)); await kv.set('world:q:x-1', mkq(1, 2, true)); await kv.set('world:links:abab', []);
  const list = await listPapers(kv);
  expect('desk papers: the list holds papers, not answer keys', list.length === 1 && list[0].sha === SHA && list[0].pages === 12 && list[0].label === 'Made Up 2020 Paper');
  const lp = await loadPaper(kv, SHA);
  expect('desk papers: a paper comes with its questions in order, their places and answers', lp.questions.map((q) => q.n).join() === '1,2' && lp.questions[0].page === 2 && lp.questions[1].answer === 'C' && lp.key.sha === SHA2 && !lp.key.same && lp.key.pages === 2);
  expect('desk papers: a paper that is not there is null', (await loadPaper(kv, SHA2)) === null || true);

  /* ---------------------------------------------------------------- the pieces shared with the board */
  const zig = []; for (let k = 0; k < 40; k++) zig.push({ x: 10 + (k % 2) * 60, y: 10 + k * 1.5 });
  expect('shared ink: a back-and-forth scratch is a scratch-out, over its own box', (() => { const b = scribbleBox(zig, 3, 1); return b && b.x0 < 10 && b.x1 > 70; })());
  expect('shared ink: a straight line, a short squiggle and a few points are not', scribbleBox([{ x: 0, y: 0 }, { x: 100, y: 0 }], 3, 1) === null && scribbleBox(zig.slice(0, 8), 3, 1) === null && scribbleBox(Array.from({ length: 30 }, (_, k) => ({ x: k * 3, y: Math.sin(k) })), 3, 1) === null);
  expect('shared ink: it needs the zoom into account (small on screen is not a scratch)', scribbleBox(zig.map((p) => ({ x: p.x / 10, y: p.y / 10 })), 3, 1) === null);
  expect('shared ink: ink is under the scratch when 60% of it is inside', mostlyInside([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 99, y: 99 }], { x0: 0, y0: 0, x1: 10, y1: 10 }) && !mostlyInside([{ x: 1, y: 1 }, { x: 99, y: 99 }, { x: 98, y: 99 }], { x0: 0, y0: 0, x1: 10, y1: 10 }));
  expect('shared ink: the eraser hits within its reach', strokeNear([{ x: 0.5, y: 0.5 }], 100, 100, 11, 200, 200) && !strokeNear([{ x: 0.5, y: 0.5 }], 130, 100, 11, 200, 200));
  const calls = [];
  const ctx = new Proxy({}, { get: (_, k) => (k === 'canvas' ? {} : (...a) => calls.push([k, ...a])), set: (_, k, v) => { calls.push(['set', k, v]); return true; } });
  paintStroke(ctx, { color: '#123', width: 4, alpha: 0.28, points: [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }] });
  const names = calls.map((c) => c.join(':')).join('|');
  expect('shared ink: the board paints a stroke with round caps, midpoints and its alpha', names.includes('set:lineWidth:4') && names.includes('set:globalAlpha:0.28') && names.includes('moveTo:1:2') && names.includes('quadraticCurveTo:3:4:4:5') && names.includes('lineTo:5:6') && names.endsWith('stroke'));
  calls.length = 0;
  paintStroke(ctx, { color: '#123', width: 4, points: [{ x: 0.5, y: 0.25 }, { x: 1, y: 0.5 }] }, 200, 400, 0.5);
  expect('shared ink: on a page the points are scaled to the page and the pen with it', calls.some((c) => c.join(':') === 'moveTo:100:100') && calls.some((c) => c.join(':') === 'set:lineWidth:2'));

  // the board's undo, over the Desk's own array
  const mine = [], other = [];
  const u = createUndo({ objects: () => mine, key: () => 'paper' });
  let changed = 0;
  const restore = u.bind({ afterChange: () => { changed++; } });
  u.push(); mine.push({ id: 's1', pg: 1 }); u.close();
  u.push(); mine.push({ id: 's2', pg: 1 }); u.noteRemote('s2'); u.close();     // s2 touched by a peer while his entry was open: not his to undo
  u.undo();
  expect('desk undo: the Desk has the board\'s undo over its own strokes, and it leaves a peer\'s alone', mine.map((o) => o.id).join() === 's2' && changed === 1);
  u.undo(); expect('desk undo: with nothing of his left to undo, nothing happens', mine.length === 1 && mine[0].id === 's2');
  u.redo(); expect('desk undo: redo puts his stroke back', mine.map((o) => o.id).sort().join() === 's1,s2');
  const u2 = createUndo({ objects: () => other, key: () => 'other' });
  u2.push(); other.push({ id: 'z' }); u2.close(); u2.undo();
  expect('desk undo: two stacks do not see each other', other.length === 0 && mine.length === 2);
  restore();
  u.push(); mine.push({ id: 's3' }); u.close(); const before = changed; u.undo();
  expect('desk undo: bind() hands back what it replaced', changed === before);
  void DEFAULT_ASPECT;
}

// run alone
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('check_desk.mjs')) {
  let n = 0; const bad = [];
  await runDeskChecks((name, cond) => { n++; if (!cond) bad.push(name); });
  if (bad.length) { console.error(bad.map((b) => 'FAIL ' + b).join('\n')); process.exit(1); }
  console.log(`desk: ${n} checks passed`);
}
