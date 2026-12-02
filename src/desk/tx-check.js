/**
 * desk/tx-check.js — the check screen for transcribed NUET questions (plain
 * version). A list of the questions whose text nobody has looked at yet (math
 * not verified, or the model left flags): the photo on the left, the text on
 * the right and editable (passage, stem, options A–E), the flags, and two
 * buttons: Accept (verified, flags cleared) and Retry transcription.
 *
 * It opens when he asks (the NUET part of the ⋯ menu, or the small link on a
 * card that is showing a photo). It never opens by itself and nothing here
 * pops up: no badge, no toast on its own. The modal reuses the NUET dialog's
 * classes (`nuet-back`, `nuet-box`) so the rest of the page already treats it
 * as an open dialog.
 */
import { OPTION_LETTERS, acceptTx, needsCheck } from '../world/transcribe.js';

const PAGE = 5;

/**
 * @param {Object} deps
 * @param {() => Promise<Object[]>} deps.all        every NUET record on this device
 * @param {(rec:Object) => Promise<void>} deps.put   save (marks it for sync)
 * @param {(rec:Object) => Promise<Object|null>} deps.retry   transcribe again now; the new record, or null
 * @param {() => {available:boolean}} deps.status
 * @param {(rec:Object) => void} deps.onChange       a record changed (the board's question must follow)
 * @param {() => void} [deps.onClose]
 */
export function createTxCheck(deps) {
  let back = null, listEl = null, noteEl = null, titleEl = null, shown = PAGE, focusId = null;

  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  function build() {
    back = h('div', 'nuet-back txc-back');
    const box = h('div', 'nuet-box txc-box');
    const top = h('div', 'nuet-top');
    titleEl = h('b', '', 'Check transcriptions');
    const close = h('button', 'txc-btn', 'Close'); close.type = 'button';
    close.onclick = () => api.close();
    top.append(titleEl, close);
    noteEl = h('div', 'txc-note');
    listEl = h('div', 'txc-list');
    box.append(top, noteEl, listEl);
    back.append(box);
    back.addEventListener('mousedown', (e) => { if (e.target === back) api.close(); });
    document.body.appendChild(back);
  }

  async function pending() {
    return (await deps.all()).filter(needsCheck).sort((a, b) => (a.n || 0) - (b.n || 0));
  }

  async function paint() {
    const list = await pending();
    titleEl.textContent = list.length ? `Check transcriptions (${list.length})` : 'Check transcriptions';
    noteEl.textContent = deps.status().available ? '' : "Transcription isn't available right now. Photos stay as they are and it tries again later.";
    listEl.textContent = '';
    if (!list.length) { listEl.appendChild(h('div', 'txc-empty', 'Nothing to check.')); return; }
    let upTo = shown;
    if (focusId) { const i = list.findIndex((r) => r.id === focusId); if (i >= upTo) upTo = i + 1; }
    list.slice(0, upTo).forEach((r) => listEl.appendChild(item(r)));
    if (list.length > upTo) {
      const more = h('button', 'txc-btn', `Show ${Math.min(PAGE, list.length - upTo)} more`); more.type = 'button';
      more.onclick = () => { shown = upTo + PAGE; paint(); };
      listEl.appendChild(more);
    }
    if (focusId) {
      const el = listEl.querySelector(`[data-id="${CSS.escape(focusId)}"]`);
      if (el) el.scrollIntoView({ block: 'start' });
      focusId = null;
    }
  }

  function item(r) {
    const row = h('div', 'txc-item'); row.dataset.id = r.id;
    const left = h('div', 'txc-left');
    const img = h('img', 'txc-photo'); img.src = r.img; img.alt = `NUET question ${r.n}`;
    left.append(h('div', 'txc-cap', `${r.section} · Q${r.n} · marked ${r.answer || '–'}`), img);
    const right = h('div', 'txc-right');
    const area = (label, value, rows) => {
      const wrap = h('label', 'txc-field'); wrap.append(h('span', '', label));
      const t = h('textarea'); t.rows = rows; t.value = value || ''; t.spellcheck = false; wrap.append(t);
      right.append(wrap); return t;
    };
    const passage = area('Passage', r.passage, 4);
    const stem = area('Question', r.text, 3);
    const opts = {};
    OPTION_LETTERS.forEach((l) => {
      const wrap = h('label', 'txc-opt'); wrap.append(h('span', '', l));
      const i = h('input'); i.type = 'text'; i.value = (r.options && r.options[l]) || ''; i.spellcheck = false; wrap.append(i);
      right.append(wrap); opts[l] = i;
    });
    if (r.flags && r.flags.length) {
      const ul = h('ul', 'txc-flags'); r.flags.forEach((f) => ul.append(h('li', '', f)));
      right.append(ul);
    }
    const meta = h('div', 'txc-meta', `${r.has_math === false ? 'No math: shows as text' : 'Has math: the card shows the photo until you accept'} · ${r.lang || 'en'}`);
    const msg = h('span', 'txc-msg');
    const acc = h('button', 'txc-btn txc-go', 'Accept'); acc.type = 'button';
    const retry = h('button', 'txc-btn', 'Retry transcription'); retry.type = 'button';
    acc.onclick = async () => {
      const out = acceptTx(r, { passage: passage.value, text: stem.value, options: Object.fromEntries(OPTION_LETTERS.map((l) => [l, opts[l].value])) });
      if (!out.text) { msg.textContent = 'The question text is empty.'; return; }
      try { await deps.put(out); } catch { msg.textContent = 'Could not save.'; return; }
      deps.onChange(out); paint();
    };
    retry.onclick = async () => {
      retry.disabled = acc.disabled = true; msg.textContent = 'Working…';
      const out = await deps.retry(r);
      if (out) { deps.onChange(out); paint(); } else { retry.disabled = acc.disabled = false; msg.textContent = 'Could not transcribe it now.'; noteEl.textContent = deps.status().available ? '' : "Transcription isn't available right now."; }
    };
    right.append(meta, h('div', 'txc-btns')); right.lastChild.append(acc, retry, msg);
    row.append(left, right);
    return row;
  }

  const api = {
    /** How many are waiting. @returns {Promise<number>} */
    count: async () => (await pending()).length,
    /** Open the screen; with an id, scroll to that question. */
    async open(id) {
      if (!back) build();
      shown = PAGE; focusId = id || null;
      back.classList.add('show');
      await paint();
    },
    close() { if (back && back.classList.contains('show')) { back.classList.remove('show'); if (deps.onClose) deps.onClose(); } },
    isOpen: () => !!(back && back.classList.contains('show')),
  };
  return api;
}
