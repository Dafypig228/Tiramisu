/**
 * tools/sync_test.mjs — core/sync.js and core/account.js against a fake server.
 *
 * Run: node tools/sync_test.mjs   (from the site folder)
 *
 * Not shipped to the page and not in tools/check.mjs. There is no network and no
 * Google here: the "server" is an in-memory object that behaves like the tables
 * in supabase/migrations/20261202_accounts_sync.sql (server-set updated_at, an
 * older client_t is ignored on update), and each "device" has its own storage.
 * Real sign-in is not testable from here; that is by hand.
 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const imp = (p, q = '') => import(pathToFileURL(join(root, p)).href + q);

/* ---- the global localStorage that core/changes.js reads: one per device, switched by as() ---- */
let cur = null;
globalThis.localStorage = {
  getItem: (k) => (cur.ls.has(k) ? cur.ls.get(k) : null),
  setItem: (k, v) => { cur.ls.set(k, String(v)); },
};

const { createSync, mergeProgress, settingsAreDefault, dataUrlToBlob, blobToDataUrl } = await imp('src/core/sync.js');
const { parseAuthReturn, cleanAuthUrl, createAccount } = await imp('src/core/account.js');

/* ---- fake Supabase ---- */
function makeServer() {
  let tick = 0;
  const S = { tables: { user_kv: [], user_nuet: [], user_profiles: [] }, files: new Map(), upserts: 0, onUpsert: null };
  const pk = { user_kv: ['user_id', 'key'], user_nuet: ['user_id', 'id'], user_profiles: ['client_id'] };
  function client(uid, anonymous) {
    const from = (table) => ({
      upsert: async (rows, opts) => {
        rows = Array.isArray(rows) ? rows : [rows];
        S.upserts++;
        if (S.onUpsert) S.onUpsert(table, rows);
        for (const r of rows) {
          if (r.user_id && r.user_id !== uid) return { error: { message: 'rls' } };
          const keys = pk[table];
          const old = S.tables[table].find((x) => keys.every((k) => x[k] === r[k]));
          if (old) {
            if (table !== 'user_profiles' && r.client_t < old.client_t) continue;   // the trigger
            Object.assign(old, structuredClone(r), { updated_at: new Date(Date.UTC(2026, 11, 2, 0, 0, 0) + ++tick * 1000).toISOString() });
          } else S.tables[table].push({ ...structuredClone(r), updated_at: new Date(Date.UTC(2026, 11, 2, 0, 0, 0) + ++tick * 1000).toISOString() });
        }
        return { error: null };
      },
      select: () => {
        let rows = S.tables[table].filter((r) => table === 'user_profiles' || r.user_id === uid);
        const q = {
          order: () => { rows = [...rows].sort((a, b) => a.updated_at < b.updated_at ? -1 : 1); return q; },
          limit: (n) => { rows = rows.slice(0, n); return q; },
          gte: (c, v) => { rows = rows.filter((r) => r[c] >= v); return q; },
          eq: (c, v) => { rows = rows.filter((r) => r[c] === v); return q; },
          maybeSingle: async () => ({ data: rows[0] ? structuredClone(rows[0]) : null, error: null }),
          then: (ok, no) => Promise.resolve({ data: structuredClone(rows), error: null }).then(ok, no),
        };
        return q;
      },
    });
    const storage = { from: () => ({
      upload: async (p, blob) => { if (!p.startsWith(uid + '/')) return { error: { message: 'rls' } }; S.files.set(p, blob); return { error: null }; },
      download: async (p) => (S.files.has(p) ? { data: S.files.get(p), error: null } : { data: null, error: { message: 'missing' } }),
      remove: async (ps) => { ps.forEach((p) => S.files.delete(p)); return { error: null }; },
    }) };
    return { from, storage, uid, anonymous };
  }
  S.client = client;
  return S;
}

/* ---- fake devices ---- */
async function makeDevice(name, server, uid, anonymous) {
  const dev = { name, ls: new Map(), kv: new Map(), nu: new Map(), applied: [], uid, anonymous, profile: { progress: {}, hasName: false, settings: {}, settingsDefault: true }, profileApplied: null };
  dev.changes = await imp('src/core/changes.js', '?dev=' + name);
  dev.as = async (fn) => { const prev = cur; cur = dev; try { return await fn(); } finally { cur = prev; } };
  dev.session = () => ({ client: server.client(dev.uid, dev.anonymous), uid: dev.uid, anonymous: dev.anonymous });
  const timers = [];
  dev.sync = createSync({
    getSession: async () => (dev.uid ? dev.session() : null),
    changes: dev.changes,
    kv: { get: async (k) => (dev.kv.has(k) ? structuredClone(dev.kv.get(k)) : null), set: async (k, v) => { dev.kv.set(k, structuredClone(v)); dev.changes.markDirty('kv', k); }, keys: async () => [...dev.kv.keys()] },
    nuet: {
      get: async (id) => (dev.nu.has(id) ? { ...dev.nu.get(id) } : null),
      put: async (r) => { dev.nu.set(r.id, { ...r }); dev.changes.markDirty('nuet', r.id); },
      del: async (id) => { dev.nu.delete(id); dev.changes.markDirty('nuet', id); },
      all: async () => [...dev.nu.values()],
    },
    store: { getItem: (k) => (dev.ls.has(k) ? dev.ls.get(k) : null), setItem: (k, v) => dev.ls.set(k, String(v)) },
    profile: { read: () => dev.profile, apply: (p) => { if (dev.profile.apply) dev.profile.apply(p); else dev.profileApplied = p; }, upload: () => { if (dev.profile.upload) dev.profile.upload(); } },
    onApplied: (info) => dev.applied.push(info),
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: () => {},
    warn: (...x) => { if (process.env.DBG) console.log("WARN", ...x); },
  });
  // a local write, the way the stores do it: write, then markDirty
  dev.write = (k, v) => dev.as(async () => { dev.kv.set(k, structuredClone(v)); dev.changes.markDirty('kv', k); });
  dev.timers = timers;
  return dev;
}
// the stores' own markDirty must also run in the device's storage: wrap every sync call
const run = (dev, fn) => dev.as(fn);
const stamp = (dev, k) => dev.as(async () => dev.changes.stampOf('kv', k));

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.log('FAIL ' + name + '\n' + (e && e.stack || e)); process.exitCode = 1; }
}

await test('dirty queue is pushed, row carries the change time, queue empties', async () => {
  const S = makeServer(), A = await makeDevice('a1', S, 'u1', false);
  await A.write('room_LOCAL_q_5', { objects: [1, 2] });
  const t = await stamp(A, 'room_LOCAL_q_5');
  const r = await run(A, async () => { const before = A.changes.pendingChanges().length; const res = await A.sync.push(); return { before, res, after: A.changes.pendingChanges().length }; });
  assert.equal(r.before, 1); assert.deepEqual(r.res, { sent: 1, failed: 0 }); assert.equal(r.after, 0);
  assert.equal(S.tables.user_kv.length, 1);
  assert.equal(S.tables.user_kv[0].client_t, t);
  assert.deepEqual(S.tables.user_kv[0].value, { objects: [1, 2] });
});

await test('a change rewritten while it is being sent is not cleared', async () => {
  const S = makeServer(), A = await makeDevice('a2', S, 'u1', false);
  await A.write('k', { v: 1 });
  S.onUpsert = () => { A.kv.set('k', { v: 2 }); A.changes.markDirty('kv', 'k'); };   // he draws while the request is in flight
  await run(A, () => A.sync.push());
  S.onUpsert = null;
  const left = await run(A, () => A.changes.pendingChanges());
  assert.equal(left.length, 1, 'still queued');
  assert.deepEqual(S.tables.user_kv[0].value, { v: 1 });
  await run(A, () => A.sync.push());
  assert.equal((await run(A, () => A.changes.pendingChanges())).length, 0);
  assert.deepEqual(S.tables.user_kv[0].value, { v: 2 });
});

await test('same-millisecond rewrite still gets a newer stamp', async () => {
  const S = makeServer(), A = await makeDevice('a3', S, 'u1', false);
  const d = Date.now; Date.now = () => 5000;
  try { await A.write('k', 1); const t1 = await stamp(A, 'k'); await A.write('k', 2); assert.ok(await stamp(A, 'k') > t1); } finally { Date.now = d; }
});

await test('pull: newer remote applies, newer local is kept, own rows are not re-applied', async () => {
  const S = makeServer();
  const A = await makeDevice('a4', S, 'u1', false), B = await makeDevice('b4', S, 'u1', false);
  await A.write('X', { from: 'A' }); await A.write('Y', { from: 'A' });
  await run(A, () => A.sync.push());
  // B has its own, newer X, and an older Y
  B.kv.set('X', { from: 'B' }); await B.as(async () => { B.changes.setStamp('kv', 'X', Date.now() + 100000); B.changes.setStamp('kv', 'Y', 1); });
  B.kv.set('Y', { from: 'B-old' });
  const got = await run(B, () => B.sync.pull());
  assert.deepEqual(got.kv, ['Y']);
  assert.deepEqual(B.kv.get('X'), { from: 'B' });
  assert.deepEqual(B.kv.get('Y'), { from: 'A' });
  assert.equal(B.applied.length, 1);
  assert.equal((await run(B, () => B.changes.pendingChanges())).length, 0, 'pulled data did not bounce back as a change');
  const again = await run(B, () => B.sync.pull());
  assert.deepEqual(again.kv, [], 'second pull has nothing new to apply');
});

await test('anonymous sessions push but never pull', async () => {
  const S = makeServer();
  const A = await makeDevice('a5', S, 'u1', false), B = await makeDevice('b5', S, 'u1', true);
  await A.write('X', 1); await run(A, () => A.sync.push());
  const got = await run(B, () => B.sync.pull());
  assert.deepEqual(got, { kv: [], nuet: [], profile: false });
  assert.equal(B.kv.size, 0);
  await B.write('Z', 9); await run(B, () => B.sync.push());
  assert.ok(S.tables.user_kv.some((r) => r.key === 'Z'), 'anonymous push still happens');
});

await test('server keeps the newer copy when an old device pushes late', async () => {
  const S = makeServer(), A = await makeDevice('a6', S, 'u1', false);
  await A.write('X', { v: 'a-new' });
  await run(A, () => A.sync.push());
  const t = S.tables.user_kv[0].client_t;
  await S.client('u1').from('user_kv').upsert({ user_id: 'u1', key: 'X', value: { v: 'old' }, deleted: false, client_t: t - 1 }, { onConflict: 'user_id,key' });
  assert.deepEqual(S.tables.user_kv[0].value, { v: 'a-new' });
  await S.client('u1').from('user_kv').upsert({ user_id: 'u1', key: 'X', value: { v: 'newer' }, deleted: false, client_t: t + 1 }, { onConflict: 'user_id,key' });
  assert.deepEqual(S.tables.user_kv[0].value, { v: 'newer' });
});

await test('first session with a new user id queues everything on the device', async () => {
  const S = makeServer(), A = await makeDevice('a7', S, 'u2', true);
  A.kv.set('old1', { objects: [] }); A.kv.set('old2', { objects: [3] });         // written before sync existed: no queue entry
  A.nu.set('nuet_1', { id: 'nuet_1', n: 1, section: 'Math', answer: 'B', img: 'data:image/jpeg;base64,/9j/AA==', added: 1 });
  await run(A, () => A.sync.onSession());
  assert.deepEqual(S.tables.user_kv.map((r) => r.key).sort(), ['old1', 'old2']);
  assert.equal(S.tables.user_nuet.length, 1);
  assert.equal(A.ls.get('tira_sync_uid'), 'u2');
  // same user again: nothing is re-queued
  const n = S.upserts; A.kv.set('old3', {}); await run(A, () => A.sync.onSession());
  assert.equal(S.upserts, n, 'no re-upload without a change');
  // user changes (sign-out then sign-in): everything is queued again
  A.uid = 'u3'; A.anonymous = false; await run(A, () => A.sync.onSession());
  assert.ok(S.tables.user_kv.filter((r) => r.user_id === 'u3').length === 3);
});

await test('NUET photo: round trip through the fake bucket, then deletion', async () => {
  const S = makeServer();
  const A = await makeDevice('a8', S, 'u1', false), B = await makeDevice('b8', S, 'u1', false);
  const img = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 1, 2, 3, 4, 5, 250, 251, 252]).toString('base64');
  const rec = { id: 'nuet_abc1', n: 7, section: 'Critical thinking', answer: 'C', img, added: 123 };
  await A.as(async () => { A.nu.set(rec.id, { ...rec }); A.changes.markDirty('nuet', rec.id); });
  await run(A, () => A.sync.push());
  const row = S.tables.user_nuet[0];
  assert.equal(row.photo_path, 'u1/nuet/nuet_abc1.jpg');
  assert.equal(row.data.img, undefined, 'the row has no photo in it');
  assert.equal(row.data.n, 7);
  assert.ok(S.files.has('u1/nuet/nuet_abc1.jpg'));
  assert.equal(S.files.get('u1/nuet/nuet_abc1.jpg').type, 'image/jpeg');
  const got = await run(B, () => B.sync.onSession());
  assert.deepEqual(B.nu.get('nuet_abc1'), rec, 'same record, same photo, byte for byte');
  assert.deepEqual(B.applied.at(-1).nuet, ['nuet_abc1']);
  // delete on A
  await A.as(async () => { A.nu.delete(rec.id); A.changes.markDirty('nuet', rec.id); });
  await run(A, () => A.sync.push());
  assert.equal(S.tables.user_nuet[0].deleted, true);
  assert.equal(S.files.size, 0, 'the photo file is removed');
  await run(B, () => B.sync.pull());
  assert.equal(B.nu.has('nuet_abc1'), false);
});

await test('re-saving an unchanged board is not a change (opening a question on a second device)', async () => {
  const S = makeServer();
  const A = await makeDevice('a9', S, 'u1', false), B = await makeDevice('b9', S, 'u1', false);
  await A.write('q1', { objects: [{ id: 1 }], extra: 'x' });
  await run(A, () => A.sync.push());
  await run(B, () => B.sync.onSession());
  assert.deepEqual(B.kv.get('q1'), { objects: [{ id: 1 }], extra: 'x' });
  const stampAfterPull = await stamp(B, 'q1');
  await B.as(async () => { B.kv.set('q1', structuredClone(B.kv.get('q1'))); B.changes.markDirty('kv', 'q1'); });   // leaving the question saves it again
  const n = S.upserts;
  await run(B, () => B.sync.push());
  assert.equal(S.upserts, n, 'nothing sent');
  assert.equal(await stamp(B, 'q1'), stampAfterPull, 'write time put back, so a newer remote copy still wins');
  assert.equal((await run(B, () => B.changes.pendingChanges())).length, 0);
});

await test('failure keeps the queue and schedules a retry; nothing throws', async () => {
  const S = makeServer(), A = await makeDevice('a10', S, 'u1', false);
  await A.write('k', 1);
  S.onUpsert = () => { throw new Error('offline'); };
  const res = await run(A, () => A.sync.push());
  S.onUpsert = null;
  assert.equal(res.failed > 0, true);
  assert.equal((await run(A, () => A.changes.pendingChanges())).length, 1);
  assert.ok(A.timers.length >= 1, 'retry scheduled');
});

await test('profile: merge is applied, nothing happens when there is nothing to merge', async () => {
  const S = makeServer(), A = await makeDevice('a11', S, 'u1', false);
  S.tables.user_profiles.push({ client_id: 'u1', display_name: 'Adil', settings: { zoomSpeed: 40, sbUrl: 'https://x', sbKey: 'k', _t: 5000 }, progress: { a: { solved: true }, b: { wrongCount: 2 } }, updated_at: 'x' });
  A.profile = { progress: { a: { wrong: true, wrongCount: 1 }, c: { starred: true } }, hasName: false, settings: { zoomSpeed: 22 }, settingsDefault: true };
  await run(A, () => A.sync.pull());
  const p = A.profileApplied;
  assert.deepEqual(p.progress, { a: { wrong: true, wrongCount: 1, solved: true }, b: { wrongCount: 2 }, c: { starred: true } });
  assert.equal(p.name, 'Adil');
  assert.deepEqual(p.settings, { zoomSpeed: 40 }, 'his own server address is not overwritten');
  A.profileApplied = null; A.profile = { progress: p.progress, hasName: true, settings: { zoomSpeed: 22 }, settingsDefault: false };
  await run(A, () => A.sync.pull());
  assert.equal(A.profileApplied, null);
});

await test('mergeProgress', () => {
  assert.deepEqual(mergeProgress({}, {}), {});
  assert.deepEqual(mergeProgress(null, { a: { solved: true } }), { a: { solved: true } });
  assert.deepEqual(mergeProgress({ a: { solved: false, starred: true, wrongCount: 3, note: 'L' } }, { a: { solved: true, starred: false, wrongCount: 1, note: 'R', extra: 1 } }),
    { a: { solved: true, starred: true, wrongCount: 3, note: 'L', extra: 1 } }, 'local wins ties, flags stick, count is the max');
  const l = { a: { wrongCount: 1 } }; mergeProgress(l, { a: { wrongCount: 5 } }); assert.equal(l.a.wrongCount, 1, 'inputs untouched');
  assert.deepEqual(mergeProgress({ a: { solved: true } }, { a: { solved: true } }), { a: { solved: true } }, 'no invented fields');
});

await test('settingsAreDefault ignores colour and server fields', () => {
  assert.equal(settingsAreDefault({ a: 1, myColor: '#fff', sbUrl: 'u' }, { a: 1, myColor: null, sbUrl: '' }), true);
  assert.equal(settingsAreDefault({ a: 2 }, { a: 1 }), false);
});

await test('data URL <-> Blob', async () => {
  const u = 'data:image/jpeg;base64,/9j/4AAQ';
  const b = dataUrlToBlob(u); assert.equal(b.type, 'image/jpeg');
  assert.equal(await blobToDataUrl(b), u);
});

await test('auth return: parse, clean, fall back when the Google account already exists', async () => {
  const r = parseAuthReturn('?room=ABC', '#error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked');
  assert.equal(r.code, 'identity_already_exists');
  assert.equal(parseAuthReturn('?error=access_denied', '').error, 'access_denied');
  assert.equal(parseAuthReturn('', '#access_token=a&refresh_token=b').tokens, true);
  assert.equal(cleanAuthUrl('/app/', '?room=ABC&error=x&error_code=y', '#error_description=z'), '/app/?room=ABC');

  const calls = [], toasts = [], urls = [];
  const mk = (link) => ({ auth: {
    getSession: async () => ({ data: { session: { user: { id: 'u', is_anonymous: true } } } }),
    linkIdentity: async (o) => { calls.push(['link', o]); return link; },
    signInWithOAuth: async (o) => { calls.push(['oauth', o]); return { error: null }; },
    signOut: async (o) => { calls.push(['out', o]); return { error: null }; },
  } });
  const loc = { origin: 'https://x.github.io', pathname: '/satwhiteboard/', search: '', hash: '' };
  // 1. linkIdentity itself refuses
  let c = mk({ error: { code: 'identity_already_exists', message: 'x' } });
  let acc = createAccount({ getClient: () => c, toast: (m) => toasts.push(m), location: loc, history: { replaceState: (a, b, u) => urls.push(u) }, reinit: async () => {} });
  await acc.signIn();
  assert.deepEqual(calls.map((x) => x[0]), ['link', 'oauth']);
  assert.equal(calls[0][1].options.redirectTo, 'https://x.github.io/satwhiteboard/');
  // the room in the address survives the round trip; auth params do not
  calls.length = 0;
  const locRoom = { ...loc, search: '?room=SAT208&code=abc&error=x' };
  const accRoom = createAccount({ getClient: () => mk({ error: null }), toast: () => {}, location: locRoom, history: { replaceState() {} }, reinit: async () => {} });
  await accRoom.signIn();
  assert.equal(calls[0][1].options.redirectTo, 'https://x.github.io/satwhiteboard/?room=SAT208');
  calls.length = 0; await acc.signIn();
  // 2. the refusal comes back in the URL after the redirect
  calls.length = 0;
  const loc2 = { ...loc, search: '?room=ABC&error=server_error&error_code=identity_already_exists' };
  acc = createAccount({ getClient: () => c, toast: (m) => toasts.push(m), location: loc2, history: { replaceState: (a, b, u) => urls.push(u) }, reinit: async () => {} });
  await acc.finishReturn(parseAuthReturn(loc2.search, loc2.hash));
  assert.deepEqual(calls.map((x) => x[0]), ['oauth']);
  assert.equal(urls.at(-1), '/satwhiteboard/?room=ABC');
  assert.ok(toasts.some((m) => /already has a Tiramisu account/.test(m)));
  // 3. tokens came back but the client is still anonymous: do not claim success
  toasts.length = 0;
  await acc.finishReturn({ error: '', code: '', description: '', tokens: true });
  assert.deepEqual(toasts, ['Google sign-in did not finish. Try again.']);
  // sign-out is this device only
  calls.length = 0; await acc.signOut(); assert.deepEqual(calls[0], ['out', { scope: 'local' }]);
  // no client: says so, does not throw
  toasts.length = 0; acc = createAccount({ getClient: () => null, toast: (m) => toasts.push(m), location: loc, history: {}, reinit: async () => {} });
  await acc.signIn(); assert.equal(toasts.length, 1);
});

await test('joining an account that has data: the account wins, local-only boards are copied up', async () => {
  const S = makeServer();
  const A = await makeDevice('a12', S, 'acct', false), B = await makeDevice('b12', S, 'anon-b', true);
  await A.write('K', { from: 'account', objects: [1] });
  await run(A, () => A.sync.push());
  const serverK = structuredClone(S.tables.user_kv.find((r) => r.key === 'K'));
  await B.write('K', { from: 'B', objects: [9, 9] }); await B.write('L', { only: 'B' });   // weeks of drawing, edited before sign-in
  B.uid = 'acct'; B.anonymous = false;
  S.onUpsert = (t, rows) => { S.sent = (S.sent || []).concat(rows.map((r) => r.key)); };
  await run(B, () => B.sync.onSession());
  S.onUpsert = null;
  assert.deepEqual(B.kv.get('K'), { from: 'account', objects: [1] });
  assert.deepEqual(S.tables.user_kv.find((r) => r.key === 'K'), serverK, 'server K untouched');
  assert.deepEqual(B.kv.get('bak:K'), { from: 'B', objects: [9, 9] });
  assert.deepEqual(S.tables.user_kv.find((r) => r.key === 'L').value, { only: 'B' });
  assert.deepEqual(S.sent, ['L'], 'nothing pushed for K');
  assert.equal(await stamp(B, 'K'), serverK.client_t, 'server stamp adopted');
  assert.equal(B.ls.get('tira_sync_uid'), 'acct');
  assert.equal((await run(B, () => B.changes.pendingChanges())).length, 0);
  // an edit after the switch is the only thing that sends K again
  await B.write('K', { from: 'B', edited: 1 }); await run(B, () => B.sync.push());
  assert.deepEqual(S.tables.user_kv.find((r) => r.key === 'K').value, { from: 'B', edited: 1 });
});

await test('sign-out to a fresh anonymous user with an empty server copies everything up', async () => {
  const S = makeServer(), A = await makeDevice('a13', S, 'acct', false);
  A.kv.set('K', { v: 1 }); A.kv.set('bak:K', { v: 0 });
  A.nu.set('nuet_9', { id: 'nuet_9', n: 1, img: 'data:image/jpeg;base64,/9j/AA==' });
  A.ls.set('tira_sync_uid', 'acct');
  A.uid = 'fresh'; A.anonymous = true;
  await run(A, () => A.sync.onSession());
  assert.deepEqual(S.tables.user_kv.filter((r) => r.user_id === 'fresh').map((r) => r.key), ['K'], 'bak: is not listed');
  assert.equal(S.tables.user_nuet.filter((r) => r.user_id === 'fresh').length, 1);
  assert.equal(A.ls.get('tira_sync_uid'), 'fresh');
});

await test('pull fails during a switch: nothing pushed, uid not recorded, next onSession completes it', async () => {
  const S = makeServer();
  const A = await makeDevice('a14', S, 'acct', false), B = await makeDevice('b14', S, 'anon-b', true);
  await A.write('K', { from: 'account' }); await run(A, () => A.sync.push());
  await B.write('K', { from: 'B' }); await B.write('L', 1);
  B.uid = 'acct'; B.anonymous = false;
  const sel = S.client; let broken = true;
  S.client = (uid, an) => { const c = sel(uid, an); const f = c.from; c.from = (t) => { if (broken) throw new Error('offline'); return f(t); }; return c; };
  const n = S.upserts;
  await run(B, () => B.sync.onSession());
  assert.equal(S.upserts, n, 'nothing pushed');
  await run(B, () => B.sync.push());
  assert.equal(S.upserts, n, 'not even an explicit push goes out mid-switch');
  assert.equal(B.ls.get('tira_sync_uid') ?? null, null);
  assert.deepEqual(B.kv.get('K'), { from: 'B' });
  broken = false;
  await run(B, () => B.sync.onSession());
  assert.equal(B.ls.get('tira_sync_uid'), 'acct');
  assert.deepEqual(B.kv.get('K'), { from: 'account' });
  assert.deepEqual(S.tables.user_kv.find((r) => r.key === 'K').value, { from: 'account' });
  assert.ok(S.tables.user_kv.some((r) => r.key === 'L'));
});

await test('normal pull over a different local value keeps bak:<key>; bak: keys are never pushed', async () => {
  const S = makeServer();
  const A = await makeDevice('a15', S, 'u1', false), B = await makeDevice('b15', S, 'u1', false);
  await A.write('X', { v: 'new' }); await run(A, () => A.sync.push());
  B.kv.set('X', { v: 'old' }); await B.as(async () => B.changes.setStamp('kv', 'X', 1));
  await run(B, () => B.sync.pull());
  assert.deepEqual(B.kv.get('X'), { v: 'new' });
  assert.deepEqual(B.kv.get('bak:X'), { v: 'old' });
  assert.equal((await run(B, () => B.changes.pendingChanges())).length, 0);
  // even if a bak: key is somehow queued, it is dropped, not sent
  await B.as(async () => B.changes.markDirty('kv', 'bak:X'));
  const n = S.upserts; await run(B, () => B.sync.push());
  assert.equal(S.upserts, n);
  assert.ok(!S.tables.user_kv.some((r) => r.key.startsWith('bak:')));
  assert.equal((await run(B, () => B.changes.pendingChanges())).length, 0);
});


/* ---- settings: one synced record, the later change wins ---- */
function liveSettings(dev, S, settings) {
  dev.profile = { progress: {}, hasName: true, settings, settingsDefault: false };
  dev.profile.apply = (p) => { if (p.settings) Object.assign(dev.profile.settings, p.settings); dev.profileApplied = p; };
  dev.uploads = [];
  dev.upload = () => dev.as(async () => {   // what app.js syncProfileToSupabase does
    const up = await dev.sync.settingsToUpload();
    const row = { client_id: dev.uid, display_name: 'x', progress: {} };
    if (up) { row.settings = up.value; dev.uploads.push(up.value); }
    await dev.session().client.from('user_profiles').upsert(row);
    if (up) up.done();
  });
  dev.profile.upload = () => { dev.upload(); };
  return dev;
}
const serverSettings = (S, uid) => S.tables.user_profiles.find((r) => r.client_id === uid)?.settings;

await test('settings: two devices with different settings, the later change wins on both', async () => {
  const S = makeServer();
  const A = liveSettings(await makeDevice('a16', S, 'u1', false), S, { stickers: ['a'], myColor: '#aaa', sbUrl: 'A' });
  const B = liveSettings(await makeDevice('b16', S, 'u1', false), S, { stickers: ['b'], myColor: '#bbb', sbUrl: 'B' });
  await run(A, () => A.sync.onSession()); await A.upload();
  assert.deepEqual(Object.keys(serverSettings(S, 'u1')).sort(), ['_t', 'stickers'], 'device-only keys do not travel');
  await run(B, () => B.sync.onSession());
  assert.deepEqual(B.profile.settings, { stickers: ['a'], myColor: '#bbb', sbUrl: 'B' }, 'joining: the account wins, own device-only keys stay');
  B.profile.settings.stickers = ['b2']; await B.upload();
  await run(A, () => A.sync.pull());
  assert.deepEqual(A.profile.settings, { stickers: ['b2'], myColor: '#aaa', sbUrl: 'A' });
  A.profile.settings.stickers = ['a3']; await A.upload();
  await run(B, () => B.sync.pull());
  assert.deepEqual(B.profile.settings.stickers, ['a3']);
  assert.deepEqual(serverSettings(S, 'u1').stickers, ['a3']);
  assert.ok(A.uploads.every((u) => typeof u._t === 'number') && B.uploads.every((u) => typeof u._t === 'number'), 'never without _t');
});

await test('settings: joining an account, its settings win and this device-only keys are kept', async () => {
  const S = makeServer();
  S.tables.user_profiles.push({ client_id: 'acct', display_name: 'Adil', progress: {}, settings: { stickers: ['acct'], zoomSpeed: 40, sbUrl: 'S', _t: 100 }, updated_at: 'x' });
  const D = liveSettings(await makeDevice('d17', S, 'acct', false), S, { stickers: ['dev'], zoomSpeed: 5, sbUrl: 'mine', sbKey: 'k', myColor: '#fff' });
  await run(D, () => D.sync.onSession());
  assert.deepEqual(D.profile.settings, { stickers: ['acct'], zoomSpeed: 40, sbUrl: 'mine', sbKey: 'k', myColor: '#fff' });
  assert.equal(D.uploads.length, 0, 'nothing of this device went up');
  assert.deepEqual(serverSettings(S, 'acct').stickers, ['acct']);
});

await test('settings: a new account with none gets this device\'s', async () => {
  const S = makeServer();
  const D = liveSettings(await makeDevice('d18', S, 'fresh', true), S, { stickers: ['dev'], sbUrl: 'mine' });
  await run(D, () => D.sync.onSession());
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(serverSettings(S, 'fresh') && Object.keys(serverSettings(S, 'fresh')).sort(), ['_t', 'stickers']);
});

await test('settings: server settings without _t lose to a stamped local change, but win on a uid switch', async () => {
  const S = makeServer();
  S.tables.user_profiles.push({ client_id: 'u1', display_name: 'Adil', progress: {}, settings: { stickers: ['old'] }, updated_at: 'x' });
  const A = liveSettings(await makeDevice('a19', S, 'u1', false), S, { stickers: ['mine'] });
  A.ls.set('tira_sync_uid', 'u1');
  await run(A, () => A.sync.pull());
  assert.deepEqual(A.profile.settings.stickers, ['mine'], 'time 0 vs time 0: nothing applied');
  await A.upload();
  assert.equal(A.uploads.length, 0, 'never stamped, so not uploaded');
  A.profile.settings.stickers = ['mine2']; await A.upload();
  assert.equal(serverSettings(S, 'u1').stickers[0], 'mine2');
  assert.ok(serverSettings(S, 'u1')._t > 0);
  // a device joining the same kind of account takes the server's
  S.tables.user_profiles.push({ client_id: 'u2', display_name: 'Adil', progress: {}, settings: { stickers: ['old2'] }, updated_at: 'x' });
  const B = liveSettings(await makeDevice('b19', S, 'u2', false), S, { stickers: ['b'] });
  await run(B, () => B.sync.onSession());
  assert.deepEqual(B.profile.settings.stickers, ['old2']);
  assert.equal(B.uploads.length, 0);
});

await test('settings: unchanged settings are not uploaded again', async () => {
  const S = makeServer();
  const A = liveSettings(await makeDevice('a20', S, 'u1', false), S, { stickers: ['a'] });
  await run(A, () => A.sync.onSession()); await A.upload();
  const n = A.uploads.length;
  assert.equal(n, 1);
  await A.upload(); await run(A, () => A.sync.pull()); await A.upload();
  assert.equal(A.uploads.length, n);
  assert.equal(await A.as(() => A.sync.settingsToUpload()), null);
  A.profile.settings.sbUrl = 'other'; await A.upload();   // device-only key: not a change
  assert.equal(A.uploads.length, n);
});

await test('answers on two devices on the same day both reach both (src/you/record.js)', async () => {
  const { createRecorder } = await imp('src/you/record.js');
  const S = makeServer(), A = await makeDevice('a21', S, 'u1', false), B = await makeDevice('b21', S, 'u1', false);
  const rec = (dev) => { const r = createRecorder({ kv: { get: (k) => dev.as(async () => (dev.kv.has(k) ? structuredClone(dev.kv.get(k)) : null)), set: (k, v) => dev.write(k, v), keys: async () => [...dev.kv.keys()] },
    storage: { getItem: (k) => dev.ls.get(k) ?? null, setItem: (k, v) => dev.ls.set(k, v) }, warn: () => {} }); return r; };
  const a = rec(A), b = rec(B); await a.ready; await b.ready;
  assert.notEqual(a.device, b.device);
  const X = { ok: true, shown: 'A', again: false, ms: 1000, exam: 'sat' };
  a.answered({ id: 'q1' }, X); a.answered({ id: 'q2' }, X); b.answered({ id: 'q3' }, X); await a.flush(); await b.flush();
  await run(A, () => A.sync.push()); await run(B, () => B.sync.push());
  await run(A, () => A.sync.pull()); await run(B, () => B.sync.pull());
  await a.pulled(A.applied.flatMap((i) => i.kv)); await b.pulled(B.applied.flatMap((i) => i.kv));
  const ids = (r) => r.all().map((e) => e.object).sort().join();
  assert.equal(ids(a), 'q1,q2,q3'); assert.equal(ids(b), 'q1,q2,q3');
  // and on: more on the same day after a pull
  a.answered({ id: 'q4' }, X); await a.flush(); await run(A, () => A.sync.push()); await run(B, () => B.sync.pull());
  await b.pulled(B.applied.flatMap((i) => i.kv));
  assert.equal(ids(b), 'q1,q2,q3,q4');
  assert.equal(b.answered({ id: 'q1' }, X).attempt, 2);
});

console.log(process.exitCode ? '\nFAILED' : `\nall ${passed} passed`);
