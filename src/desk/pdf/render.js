/**
 * desk/pdf/render.js — pdf.js, behind a queue that stays out of the way of the pen.
 *
 * pdf.js (vendor/pdfjs) is loaded with import() the first time a paper is opened.
 * A page is drawn in pieces ("tiles": the stretches between its splits), each on
 * a canvas of its own, and a tile can be drawn for just a region of itself, at
 * its own scale: that is how a page bigger than the canvas cap is drawn sharp
 * where he is looking (desk/pdf/budget.js decides the sizes).
 *
 * Nothing here runs on the stroke path. Jobs run one at a time, in the idle time
 * of the page, and none starts while a stroke is being drawn (`busy()`); a job
 * that the Desk no longer wants is cancelled before it starts, or between the
 * pdf.js render and the copy to the visible canvas, so a late page never lands
 * on a canvas that has been given to another.
 */

let libP = null;
/** The vendored pdf.js, loaded once. */
export function loadPdfjs() {
  if (!libP) {
    libP = import('../../../vendor/pdfjs/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL('../../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    });
  }
  return libP;
}

const idle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 250 }) : setTimeout(fn, 16));

/**
 * @param {Object} deps
 * @param {(sha:string) => Promise<Uint8Array|null>} deps.getBytes  the file (desk/pdf/files.js)
 * @param {() => boolean} deps.busy  true while a stroke is going down: nothing starts then
 */
export function createRenderer(deps) {
  /** @type {Map<string, Promise<{doc:any, n:number, sizes:{w:number,h:number}[]}|null>>} */
  const docs = new Map();
  const queue = [];
  let running = false;
  let scratch = null;

  /** Open a file as a pdf.js document; null when the file is not here. */
  function openDoc(sha) {
    if (!docs.has(sha)) {
      docs.set(sha, (async () => {
        const bytes = await deps.getBytes(sha);
        if (!bytes) return null;
        const lib = await loadPdfjs();
        // pdf.js takes the buffer over, so it gets a copy and `bytes` stays his
        const doc = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
        const sizes = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const p = await doc.getPage(i);
          const v = p.getViewport({ scale: 1 });
          sizes.push({ w: v.width, h: v.height });
          p.cleanup();
        }
        return { doc, n: doc.numPages, sizes };
      })().catch((e) => { console.warn('pdf open', e); docs.delete(sha); return null; }));
    }
    return docs.get(sha);
  }

  /** Let a file go (the whole document, and its jobs). */
  function closeDoc(sha) {
    const p = docs.get(sha);
    docs.delete(sha);
    if (p) p.then((d) => { try { d && d.doc.destroy(); } catch { /* gone */ } });
  }

  async function run(job) {
    if (job.dead()) return;
    const d = await openDoc(job.sha);
    if (!d || job.dead()) return;
    const page = await d.doc.getPage(job.page);
    try {
      const { w: pw, h: ph } = d.sizes[job.page - 1];
      const r = job.region;
      // pdf scale = canvas pixels per PDF point: the canvas is `cw` wide for the region's width of the page
      const s = job.cw / (Math.max(1e-6, r.fx1 - r.fx0) * pw);
      const vp = page.getViewport({ scale: s, offsetX: -r.fx0 * pw * s, offsetY: -r.fy0 * ph * s });
      scratch = scratch || document.createElement('canvas');
      scratch.width = job.cw; scratch.height = job.ch;
      const g = scratch.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, job.cw, job.ch);
      const task = page.render({ canvasContext: g, canvas: scratch, viewport: vp });
      job.cancel = () => { try { task.cancel(); } catch { /* done */ } };
      await task.promise;
      if (job.dead()) return;
      // copy once it is whole, so a canvas that is already showing a page never goes blank while the sharper one is made
      const c = job.canvas;
      c.width = job.cw; c.height = job.ch;
      c.getContext('2d').drawImage(scratch, 0, 0);
      if (job.done) job.done();
    } catch (e) {
      if (!(e && /cancel/i.test(String(e.name || e.message)))) console.warn('pdf render', e);
    } finally {
      try { page.cleanup(); } catch { /* ok */ }
      if (scratch) { scratch.width = 0; scratch.height = 0; }
    }
  }

  function pump() {
    if (running || !queue.length) return;
    running = true;
    idle(async () => {
      try {
        if (deps.busy()) { running = false; setTimeout(pump, 60); return; }
        queue.sort((a, b) => a.prio - b.prio);
        const job = queue.shift();
        if (job) await run(job);
      } finally {
        running = false;
        if (queue.length) setTimeout(pump, 0);
      }
    });
  }

  return {
    openDoc, closeDoc,
    /**
     * Ask for a canvas to be drawn.
     * @param {{ sha:string, page:number, region:{fx0:number,fy0:number,fx1:number,fy1:number}, cw:number, ch:number, canvas:HTMLCanvasElement, prio?:number, dead:()=>boolean, done?:()=>void }} job
     *   `dead()` says the answer is no longer wanted; `prio` lower runs first
     */
    draw(job) {
      job.prio = job.prio ?? 5;
      // the same canvas asked twice: the older ask is dropped
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].canvas === job.canvas) queue.splice(i, 1);
      queue.push(job);
      pump();
    },
    /** Nothing more for these canvases (a page was let go). */
    forget(canvas) {
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].canvas === canvas) { if (queue[i].cancel) queue[i].cancel(); queue.splice(i, 1); }
    },
    pending: () => queue.length + (running ? 1 : 0),
  };
}
