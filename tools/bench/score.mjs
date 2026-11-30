// Scores a model's answers on a linking benchmark.
// Usage: node tools/bench/score.mjs tools/bench/people-linking-ru-kz.json answers.json
//   answers.json = { "rukz-01": { "decision": "not_a_person" }, "rukz-04": { "decision": "person", "person": "К.Сатпаев (1899-1964)" }, ... }
// Self-check:  node tools/bench/score.mjs tools/bench/people-linking-ru-kz.json --expected   (must print 43/43)
import { readFileSync } from 'node:fs';

const [benchPath, answersPath] = process.argv.slice(2);
const bench = JSON.parse(readFileSync(benchPath, 'utf8'));
const answers = answersPath === '--expected'
  ? Object.fromEntries(bench.cases.map(c => [c.id, c.expected]))
  : JSON.parse(readFileSync(answersPath, 'utf8'));

const nameOf = s => String(s || '').split(' (')[0].trim().toLowerCase();
const byKind = {};
const fails = [];
for (const c of bench.cases) {
  const a = answers[c.id] || {};
  let ok = a.decision === c.expected.decision;
  if (ok && c.expected.decision === 'person') ok = nameOf(a.person) === nameOf(c.expected.person);
  byKind[c.kind] ??= { ok: 0, total: 0 };
  byKind[c.kind].total++;
  if (ok) byKind[c.kind].ok++;
  else fails.push(`${c.id} [${c.kind}] "${c.mention}" (${c.at}) expected ${JSON.stringify(c.expected)} got ${JSON.stringify(a)}`);
}
const total = bench.cases.length, good = total - fails.length;
for (const [k, v] of Object.entries(byKind)) console.log(`${k.padEnd(11)} ${v.ok}/${v.total}`);
console.log(`TOTAL       ${good}/${total}`);
if (fails.length) { console.log('\nFailed:'); fails.forEach(f => console.log('  ' + f)); }
process.exit(fails.length ? 1 : 0);
