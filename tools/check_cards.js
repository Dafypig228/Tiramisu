// Run: node tools/check_cards.js   (from the site folder)
// Fails if any question has no hand-picked cards, or a list names a card that doesn't exist.
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1].split('?')[0]).filter(s => !/^https?:|app\.js|config\.js/.test(s));
const stub = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(), apply: () => stub(), set: () => true });
const ctx = { console }; ctx.window = ctx; ctx.document = stub(); ctx.navigator = { userAgent: '' }; ctx.setTimeout = () => 0;
vm.createContext(ctx);
for (const s of srcs) { if (/q_circles/.test(s)) ctx.SAT_QUESTIONS = []; vm.runInContext(fs.readFileSync(path.join(root, s), 'utf8'), ctx, { filename: s }); }
const cards = new Set(ctx.SAT_FORMULAS.filter(f => f && f.v === 2).map(f => f.id));
const map = ctx.TASK_CARDS || {}, qs = ctx.SAT_QUESTIONS;
const problems = [];
qs.forEach(q => {
  const l = map[q.id];
  if (!l || !l.length) problems.push(`${q.id}: no hand-picked cards`);
  else l.forEach(c => { if (!cards.has(c)) problems.push(`${q.id}: card ${c} does not exist`); });
});
Object.keys(map).forEach(id => { if (!qs.find(q => q.id === id)) problems.push(`${id}: in the card list but not a question`); });
if (problems.length) { console.log(problems.join('\n')); console.log(`\n${problems.length} problem(s)`); process.exit(1); }
console.log(`OK: all ${qs.length} questions have hand-picked cards (${cards.size} cards).`);
