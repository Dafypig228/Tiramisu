/**
 * tools/audit_banks.mjs — what the old banks are missing.
 *
 * Run: node tools/audit_banks.mjs
 *
 * ARCHITECTURE.md section 6 step 7: "old banks load through it unchanged; run
 * validate() and list the failures."
 *
 * This is a report, not a gate. It always exits 0 and is deliberately not part
 * of tools/check.mjs: the banks in data/ predate D1 and cannot pass its schema
 * until they are converted or backfilled, and a permanently red CI teaches you
 * to ignore CI. When the banks are converted, this moves into check.mjs.
 *
 * Nothing is written. The banks are projected into D1 records in memory and
 * thrown away.
 */
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import { buildCatalog } from '../src/world/catalog.js';
import { questionToRecord, questionLinks } from '../src/world/migrations.js';
import { validate, validateRecord } from '../src/world/schema.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- load the banks the way the page does ----
const html = readFileSync(join(root, 'index.html'), 'utf8');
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

const catalog = buildCatalog({
  questions: ctx.SAT_QUESTIONS || [],
  cards: ctx.SAT_FORMULAS || [],
  cardMapOld: ctx.CARD_MAP_OLD || {},
  formulaOverrides: ctx.FORMULA_OVERRIDES || null,
  cardLinkFix: ctx.CARD_LINK_FIX || null,
});

// ---- project and validate ----
const records = catalog.questions.map(questionToRecord);
const links = catalog.questions.flatMap(questionLinks);

/** @type {Map<string, {count: number, example: string}>} */
const kinds = new Map();
let clean = 0;
for (const rec of records) {
  const problems = validateRecord(rec);
  if (!problems.length) { clean++; continue; }
  for (const p of problems) {
    // "cir_e1: props.answer: missing" -> "props.answer: missing"
    const kind = p.replace(/^[^:]+:\s*/, '');
    const hit = kinds.get(kind) || { count: 0, example: p };
    hit.count++;
    kinds.set(kind, hit);
  }
}

const whole = validate(records, links);

console.log(`Banks: ${records.length} questions, ${catalog.cards.length} cards, ${links.length} card links.`);
console.log(`Projected into D1 records: ${clean} valid, ${records.length - clean} with something missing.\n`);

if (kinds.size === 0) {
  console.log('Nothing missing. Move this check into tools/check.mjs.');
} else {
  console.log('What is missing, most common first:\n');
  const rows = [...kinds.entries()].sort((a, b) => b[1].count - a[1].count);
  for (const [kind, { count, example }] of rows) {
    console.log(`  ${String(count).padStart(5)}  ${kind}`);
    console.log(`         e.g. ${example}`);
  }
}

if (catalog.duplicateIds.length) {
  console.log(`\nDuplicate ids: ${catalog.duplicateIds.join(', ')}`);
}

const dangling = whole.problems.filter((p) => p.startsWith('link to ')).length;
if (dangling) {
  console.log(`\n${dangling} card link(s) point at a card that is not a World record yet.`);
  console.log('Expected: cards are not projected here, only questions are.');
}

console.log('\nThis is a report. It does not fail, and it is not in CI.');
