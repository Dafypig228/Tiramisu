/**
 * desk/pdf/files.js — keeping the PDFs themselves.
 *
 * ARCHITECTURE.md D5: big files live in OPFS, named by sha256. The records in
 * the board store say what a paper contains; this says where the paper is.
 *
 *   this device   OPFS  pdf/<sha256>.pdf
 *   his account   the private bucket `user-files`, <uid>/pdf/<sha256>.pdf
 *                 (the bucket's policies already allow anything under his own
 *                 <uid>/ folder, see supabase/migrations/20261202_accounts_sync.sql)
 *
 * Opening a paper: OPFS first, else download from the bucket (and keep it in
 * OPFS), else null, and the Desk says "drop this file again to open it".
 * Dropping a file stores it here (pdf-upload.js calls `put` for every PDF it is
 * given, new or known), so a paper dropped before this existed is picked up the
 * next time its file is dropped.
 *
 * The OPFS part is behind `store` ({ read, write, has, list }) and the account
 * behind `getSession`, so tools/check_desk.mjs runs the logic with fakes.
 */

export const OPFS_DIR = 'pdf';
export const BUCKET = 'user-files';
const UP_KEY = 'tira_pdf_up_';   // + uid -> JSON list of shas that are in the bucket

/** @param {string} s */
export const isSha = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
/** The file's name inside the OPFS folder. */
export const opfsName = (sha) => `${sha}.pdf`;
/** Its whole OPFS path. */
export const opfsPath = (sha) => `${OPFS_DIR}/${opfsName(sha)}`;
/** Its path in the bucket: the first segment must be the user's id (the policies check it). */
export const bucketPath = (uid, sha) => `${uid}/pdf/${sha}.pdf`;

/**
 * The real OPFS store. Safari only has `createWritable` from 26, so where it is
 * missing the write goes through a one-shot worker with `createSyncAccessHandle`
 * (D5: the fast handle only exists in a Worker). Where OPFS is not there at all
 * (some private modes), files are kept in memory for this visit only.
 * @param {Navigator} nav
 * @returns {{ read:(sha:string)=>Promise<Uint8Array|null>, write:(sha:string, bytes:Uint8Array)=>Promise<void>, has:(sha:string)=>Promise<boolean>, list:()=>Promise<string[]>, persistent:boolean }}
 */
export function opfsStore(nav = navigator) {
  const mem = new Map();
  const ok = !!(nav && nav.storage && nav.storage.getDirectory);
  const dir = async () => (await nav.storage.getDirectory()).getDirectoryHandle(OPFS_DIR, { create: true });
  const fileOf = async (sha, create) => (await dir()).getFileHandle(opfsName(sha), { create });
  async function viaWorker(sha, bytes) {
    const code = `self.onmessage=async(e)=>{try{const r=await navigator.storage.getDirectory();const d=await r.getDirectoryHandle(${JSON.stringify(OPFS_DIR)},{create:true});const f=await d.getFileHandle(e.data.name,{create:true});const a=await f.createSyncAccessHandle();a.truncate(0);a.write(new Uint8Array(e.data.buf),{at:0});a.flush();a.close();self.postMessage({ok:true})}catch(x){self.postMessage({ok:false,err:String(x)})}}`;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const w = new Worker(url);
    try {
      await new Promise((res, rej) => {
        w.onmessage = (m) => (m.data.ok ? res() : rej(new Error(m.data.err)));
        w.onerror = (e) => rej(new Error(e.message || 'worker'));
        const copy = bytes.slice().buffer;
        w.postMessage({ name: opfsName(sha), buf: copy }, [copy]);
      });
    } finally { w.terminate(); URL.revokeObjectURL(url); }
  }
  return {
    persistent: ok,
    async read(sha) {
      if (!ok) return mem.get(sha) || null;
      try { return new Uint8Array(await (await (await fileOf(sha, false)).getFile()).arrayBuffer()); } catch { return null; }
    },
    async write(sha, bytes) {
      if (!ok) { mem.set(sha, bytes); return; }
      const fh = await fileOf(sha, true);
      if (typeof fh.createWritable === 'function') {
        const w = await fh.createWritable();
        try { await w.write(bytes); } finally { await w.close(); }
      } else await viaWorker(sha, bytes);
    },
    async has(sha) {
      if (!ok) return mem.has(sha);
      try { const f = await (await fileOf(sha, false)).getFile(); return f.size > 0; } catch { return false; }
    },
    async list() {
      if (!ok) return [...mem.keys()];
      const out = [];
      try { for await (const [name] of (await dir()).entries()) { const m = /^([0-9a-f]{64})\.pdf$/.exec(name); if (m) out.push(m[1]); } } catch { /* none */ }
      return out;
    },
  };
}

/**
 * @param {Object} deps
 * @param {ReturnType<typeof opfsStore>} deps.store
 * @param {() => Promise<{client:Object, uid:string}|null>} deps.getSession  the Supabase client and user, or null
 * @param {{getItem:Function,setItem:Function}} deps.storage  localStorage-like (which shas are in the bucket)
 * @param {() => Promise<any>} [deps.persist]  navigator.storage.persist, asked once
 */
export function createPdfFiles(deps) {
  let persisted = false;
  const flights = new Map();   // sha -> upload in flight

  const upSet = (uid) => { try { return new Set(JSON.parse(deps.storage.getItem(UP_KEY + uid) || '[]')); } catch { return new Set(); } };
  const markUp = (uid, sha) => { const s = upSet(uid); s.add(sha); try { deps.storage.setItem(UP_KEY + uid, JSON.stringify([...s])); } catch { /* full */ } };

  async function upload(sha, bytes) {
    const ses = await deps.getSession();
    if (!ses || upSet(ses.uid).has(sha)) return false;
    if (flights.has(sha)) return flights.get(sha);
    const p = (async () => {
      const { error } = await ses.client.storage.from(BUCKET).upload(bucketPath(ses.uid, sha), new Blob([bytes], { type: 'application/pdf' }), { upsert: false, contentType: 'application/pdf' });
      if (error && !(String(error.statusCode) === '409' || /already exists|duplicate/i.test(error.message || ''))) throw error;
      markUp(ses.uid, sha);
      return true;
    })().catch((e) => { console.warn('pdf upload', e && e.message || e); return false; }).finally(() => flights.delete(sha));
    flights.set(sha, p);
    return p;
  }

  return {
    /** Is the file on this device? */
    has: (sha) => deps.store.has(sha),

    /**
     * Keep a file: on this device now, in the account in the background.
     * Never throws; resolves true when it is on this device.
     * @param {string} sha @param {Uint8Array|ArrayBuffer} data
     */
    async put(sha, data) {
      if (!isSha(sha)) return false;
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      try {
        if (!persisted && deps.persist) { persisted = true; try { await deps.persist(); } catch { /* the browser said no */ } }
        if (!(await deps.store.has(sha))) await deps.store.write(sha, bytes);
      } catch (e) { console.warn('pdf keep', e && e.message || e); return false; }
      upload(sha, bytes);   // not awaited: the drop does not wait for the network
      return true;
    },

    /**
     * The file, from this device or from the account; null when neither has it.
     * @param {string} sha @returns {Promise<Uint8Array|null>}
     */
    async get(sha) {
      if (!isSha(sha)) return null;
      const here = await deps.store.read(sha);
      if (here && here.length) return here;
      try {
        const ses = await deps.getSession();
        if (!ses) return null;
        const { data, error } = await ses.client.storage.from(BUCKET).download(bucketPath(ses.uid, sha));
        if (error || !data) return null;
        const bytes = new Uint8Array(await data.arrayBuffer());
        try { await deps.store.write(sha, bytes); markUp(ses.uid, sha); } catch { /* it still opens */ }
        return bytes;
      } catch (e) { console.warn('pdf download', e && e.message || e); return null; }
    },

    /** Upload the files that are on this device and not in the account yet (offline drops, drops before sign-in). */
    async uploadPending() {
      const ses = await deps.getSession();
      if (!ses) return 0;
      const have = upSet(ses.uid);
      let n = 0;
      for (const sha of await deps.store.list()) {
        if (have.has(sha)) continue;
        const bytes = await deps.store.read(sha);
        if (bytes && await upload(sha, bytes)) n++;
      }
      return n;
    },
  };
}
