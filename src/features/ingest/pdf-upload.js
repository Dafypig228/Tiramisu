/**
 * features/ingest/pdf-upload.js — a PDF dropped on the "Add NUET questions" modal.
 *
 * Drop = read = commit, one unit, nothing for him to do (ARCHITECTURE.md section 1,
 * situation 1; section 4, stages 1-6 for a PDF with a text layer):
 *   1. receive: sha256; a file that is already in says so and stops, unless it was read by an older
 *      reader (or has no questions, or unreadable text): then it is read again and replaced.
 *      An answer-key PDF (no questions, number-letter pairs) is matched to its paper (world/ingest/keys.js)
 *   2. extract + structure: world/ingest/extract.js and pdf.js (plain code, no AI)
 *   3. crops: figures and picture options are rendered from the page at 2x
 *   4. commit: world/ingest/store.js writes the records, the source record last
 *
 * Browser only (canvas, the vendored pdf.js). pdf.js is loaded with import() on
 * the first PDF, never before. It stays out of the stroke path and yields between
 * pages so the page does not freeze.
 *
 * The check screen of stage 5 is a plain list here: what was flagged and why.
 * It is information; there is nothing to accept.
 */
import { extractPages } from '../../world/ingest/extract.js';
import { parsePaper } from '../../world/ingest/pdf.js';
import { paperShortOf } from '../../world/ingest/picker.js';
import { buildPaper, summaryLine } from '../../world/ingest/records.js';
import { findSource, recordsOfSource, replacePaper, rereadReason, savePaper } from '../../world/ingest/store.js';
import { applyKey, attachStored, buildKeyRecord, keyNums, papersWaiting, pickKey, pickPaper, storedKeys } from '../../world/ingest/keys.js';

let libP = null;
/** The vendored pdf.js, loaded once, when the first PDF arrives. */
function loadPdfjs() {
  if (!libP) {
    libP = import('../../../vendor/pdfjs/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL('../../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    });
  }
  return libP;
}

/** @param {ArrayBuffer} buf @returns {Promise<string>} lowercase hex */
async function sha256Hex(buf) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Render each page that has a crop job once, at 2x, and cut the crops out of it.
 * PNG, or JPEG when that is much smaller (a photo). Fills `props.image`.
 * @returns {Promise<number>} how many crops could not be made
 */
async function renderCrops(doc, paper, onStatus) {
  const byPage = new Map();
  for (const j of paper.cropJobs) { if (!byPage.has(j.page)) byPage.set(j.page, []); byPage.get(j.page).push(j); }
  const recs = new Map(paper.records.map((r) => [r.id, r]));
  let failed = 0, done = 0;
  for (const [n, jobs] of byPage) {
    try {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
      for (const j of jobs) {
        const x = Math.floor(j.box[0] * canvas.width), y = Math.floor(j.box[1] * canvas.height);
        const w = Math.max(1, Math.ceil((j.box[2] - j.box[0]) * canvas.width)), h = Math.max(1, Math.ceil((j.box[3] - j.box[1]) * canvas.height));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
        let url = c.toDataURL('image/png');
        if (url.length > 90000) { const jp = c.toDataURL('image/jpeg', 0.85); if (jp.length < url.length * 0.6) url = jp; }
        recs.get(j.id).props.image = url;
        c.width = 0;
      }
      canvas.width = 0;
      page.cleanup();
    } catch (e) {
      console.warn('crop page', n, e);
      failed += jobs.length;
    }
    done += jobs.length;
    if (onStatus) onStatus(`Cutting out figures, ${done} of ${paper.cropJobs.length}`);
    await tick();
  }
  return failed;
}

/**
 * Several files dropped together. Papers go in first, then answer keys, so that a key
 * dropped with its paper finds it. Each file gets one result, in the order given.
 *
 * @param {File[]} files
 * @param {{get:Function,set:Function,keys:Function}} kv  the board store (core/db.js)
 * @param {{onStatus?: (text:string) => void, ask?: (question:string, choices:{id:string,label:string}[]) => Promise<string|null>, keepFile?: (sha256:string, bytes:ArrayBuffer, name:string) => Promise<any>}} [opts]
 *   ask: called at most once per key that fits several papers equally; null (or no ask) leaves the key waiting
 *   keepFile: called with every PDF dropped, new or already known (the PDF Desk keeps the file: desk/pdf/files.js)
 * @returns {Promise<{ already?: boolean, reread?: boolean, kind?: string, error?: string, label?: string, line?: string, flags?: {n:number|null,text:string}[], summary?: Object, name: string }[]>}
 */
export async function ingestPdfs(files, kv, opts = {}) {
  const say = opts.onStatus || (() => {});
  const ask = opts.ask || null;
  const jobs = [];
  /* 1. read every file: its hash, whether it is already in, what is in it */
  for (const file of files) {
    const job = { file, name: file.name };
    jobs.push(job);
    try {
      job.buf = await file.arrayBuffer();
      job.sha = await sha256Hex(job.buf);
      if (opts.keepFile) { try { await opts.keepFile(job.sha, job.buf.slice(0), job.name); } catch (e) { console.warn('keep pdf', e); } }
      job.have = await findSource(kv, job.sha);
      if (job.have) {
        job.isKey = job.have.props.role === 'answer_key';
        job.old = job.isKey ? [] : await recordsOfSource(kv, job.have.id);
        job.reason = rereadReason(job.have, job.old);
        if (!job.reason) continue;
      }
      say(`Reading ${file.name}`);
      const lib = await loadPdfjs();
      const doc = await lib.getDocument({ data: new Uint8Array(job.buf.slice(0)), fontExtraProperties: true }).promise;
      try {
        const pages = await extractPages(doc, lib, { onPage: (n, t) => say(`Reading ${file.name}, page ${n} of ${t}`) });
        job.parsed = parsePaper(pages);
        job.numPages = doc.numPages;
      } finally { try { doc.destroy(); } catch { /* already gone */ } }
    } catch (e) {
      console.warn('pdf read', e);
      job.error = `${file.name}: could not be read (${(e && e.message) || e})`;
    }
  }
  const results = jobs.map((j) => (j.error ? { name: j.name, error: j.error } : null));
  const sameDrop = new Set();
  const isKeyJob = (j) => (j.parsed ? j.parsed.kind === 'key' : !!j.isKey);
  /* 2. papers */
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i];
    if (results[i] || isKeyJob(j)) continue;
    try { results[i] = { name: j.name, ...(await commitPaper(j, kv, say, ask, sameDrop)) }; } catch (e) { console.warn('pdf paper', e); results[i] = { name: j.name, error: `${j.name}: could not be saved (${(e && e.message) || e})` }; }
  }
  /* 3. answer keys */
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i];
    if (results[i] || !isKeyJob(j)) continue;
    try { results[i] = { name: j.name, kind: 'key', ...(await commitKey(j, kv, ask, sameDrop)) }; } catch (e) { console.warn('pdf key', e); results[i] = { name: j.name, error: `${j.name}: could not be saved (${(e && e.message) || e})` }; }
  }
  /* 4. a key that attached to a paper from this same drop: one line for the pair, no stale "no answer key" note */
  results.forEach((r) => {
    if (!r || r.kind !== 'key' || !r.attachedTo) return;
    const p = results.find((x) => x && x.summary && x.sourceId === r.attachedTo);
    if (!p) return;
    p.summary.answers = r.matched;
    p.summary.answersFrom = { name: r.name, matched: r.matched, total: r.total };
    p.line = (p.reread ? 'Re-read with the newer reader: ' : '') + summaryLine(p.summary);
    p.flags = (p.flags || []).filter((f) => !/no answer key found/i.test(f.text || ''));
    r.merged = true;
  });
  return results.filter((r) => !(r && r.merged));
}

/** One file; the same as ingestPdfs([file]). */
export async function ingestPdf(file, kv, opts = {}) {
  return (await ingestPdfs([file], kv, opts))[0];
}

const descOf = (src, qs) => ({ id: src.id, name: src.props.name, label: src.props.label, nums: qs, rec: src });

/** A paper: build it, cut the pictures, save it (or replace the old reading), then see if a waiting key is its own. */
async function commitPaper(j, kv, say, ask, sameDrop) {
  const have = j.have;
  if (have && !j.reason) {
    sameDrop.add(have.id);
    const extra = await takeWaitingKey(kv, have.id, ask, sameDrop);
    const q = (have.props.questions || []).length;
    return { already: true, label: have.props.label, line: `${have.props.label} is already here (${q} questions${extra ? `, answers from ${extra.name} (${extra.matched}/${extra.total})` : ''}).` };
  }
  const parsed = j.parsed;
  if (parsed.refused) return { error: `${paperShortOf({ name: j.name })}: ${parsed.refused} \u2014 nothing added` };
  if (!parsed.questions.length) return { error: `${j.name}: no questions found. A scan or a photo of a page has no text to read; add it as photos instead.` };
  const paper = buildPaper(parsed, { sha256: j.sha, name: j.name, pages: j.numPages });
  if (paper.cropJobs.length) {
    say('Cutting out figures');
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(j.buf.slice(0)), fontExtraProperties: true }).promise;
    try {
      const failed = await renderCrops(doc, paper, say);
      if (failed) paper.summary.flagList.push({ n: null, text: `${failed} figure image${failed > 1 ? 's' : ''} could not be cut out; those questions show without it` });
    } finally { try { doc.destroy(); } catch { /* already gone */ } }
  }
  // a re-read paper keeps the answers its key gave it
  const noAnswers = !parsed.questions.some((q) => q.answer);
  if (have && have.props.answers_from && noAnswers) {
    const keyRec = await findSource(kv, have.props.answers_from.sha256);
    if (keyRec) {
      const r = applyKey(paper.records, keyRec);
      paper.summary.answers = r.matched;
      paper.summary.answersFrom = { name: keyRec.props.name, matched: r.matched, total: r.total };
    }
  }
  say('Saving');
  if (have) await replacePaper(kv, paper, j.old); else await savePaper(kv, paper);
  sameDrop.add(paper.sourceId);
  if (paper.summary.answersFrom) {
    const keyRec = await findSource(kv, have.props.answers_from.sha256);
    if (keyRec) await kv.set('world:' + keyRec.id, { ...keyRec, props: { ...keyRec.props, attached_to: paper.sourceId } });
  } else if (noAnswers) {
    const got = await takeWaitingKey(kv, paper.sourceId, ask, sameDrop);
    if (got) { paper.summary.answers = got.matched; paper.summary.answersFrom = { name: got.name, matched: got.matched, total: got.total }; }
  }
  return { reread: !!have, sourceId: paper.sourceId, label: paper.summary.label, line: (have ? 'Re-read with the newer reader: ' : '') + summaryLine(paper.summary), flags: paper.summary.flagList, summary: paper.summary, problems: paper.problems };
}

/** A stored paper with unanswered questions: is one of the keys that are waiting its own? */
async function takeWaitingKey(kv, paperId, ask, sameDrop) {
  const waiting = await papersWaiting(kv, null);
  const me = waiting.find((p) => p.id === paperId);
  if (!me) return null;
  const keys = (await storedKeys(kv)).filter((k) => !k.props.attached_to);
  if (!keys.length) return null;
  const pick = pickKey(me, keys.map((k) => ({ id: k.id, name: k.props.name, nums: keyNums(k), rec: k })), sameDrop);
  let key = pick.attach;
  if (!key && pick.ask && ask) {
    const id = await ask(`More than one waiting answer key fits ${me.label}. Which is its key?`, pick.ask.map((k) => ({ id: k.id, label: k.name })));
    key = pick.ask.find((k) => k.id === id) || null;
  }
  if (!key) return null;
  const r = await attachStored(kv, paperId, key.rec);
  return { name: key.name, matched: r.matched, total: r.total };
}

/** An answer key: attach it to its paper, or keep it until the paper comes. */
async function commitKey(j, kv, ask, sameDrop) {
  let rec = j.have && j.isKey ? j.have : null;
  if (!rec || j.reason) {
    const parsed = j.parsed;
    if (!parsed || parsed.kind !== 'key') return { error: `${j.name}: no questions found. A scan or a photo of a page has no text to read; add it as photos instead.` };
    rec = buildKeyRecord(parsed, { sha256: j.sha, name: j.name, pages: j.numPages }, { attachedTo: rec ? rec.props.attached_to : null });
  }
  if (rec.props.attached_to) {
    const paper = await findSource(kv, rec.props.attached_to);
    if (paper) {
      if (!j.have || j.reason) { await kv.set('world:' + rec.id, rec); await attachStored(kv, paper.id, rec); }
      const a = paper.props.answers_from || {};
      return { already: !j.reason, line: `Answer key for ${paper.props.label} \u2014 ${j.reason ? 're-read, ' : 'already '}attached (${a.matched ?? rec.props.count}/${a.total ?? rec.props.count})`, flags: [] };
    }
    rec.props.attached_to = null;     // the paper is gone: wait again
  }
  const key = { name: j.name, nums: keyNums(rec) };
  const pick = pickPaper(key, await papersWaiting(kv, rec.props.sha256), sameDrop);
  let paper = pick.attach;
  if (!paper && pick.ask && ask) {
    const id = await ask(`The answer key ${j.name} fits more than one paper. Which is its paper?`, pick.ask.map((p) => ({ id: p.id, label: p.label })));
    paper = pick.ask.find((p) => p.id === id) || null;
  }
  await kv.set('world:' + rec.id, rec);
  if (!paper) return { line: 'Answer key saved \u2014 it will attach when its paper is added', flags: [] };
  const r = await attachStored(kv, paper.id, rec);
  return { line: `Answer key for ${paper.label} \u2014 attached (${r.matched}/${r.total})`, flags: [], attachedTo: paper.id, matched: r.matched, total: r.total };
}
