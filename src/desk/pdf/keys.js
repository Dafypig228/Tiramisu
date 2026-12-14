/**
 * desk/pdf/keys.js — the answer tabs, the chip, the jump to the key and the way back. Pure.
 *
 * Each question on a page has a gold "key" tab on the page's right edge, level
 * with the top of the question (the question record's `origin.place`). A tap
 * shows a small chip beside it with that question's answer and nothing else.
 * The arrow on the chip opens the key page in place with the answer's line
 * highlighted (`props.answer_at`), and a "back to Q14" pill returns to exactly
 * where he was. A question with no known answer has no tab.
 */
import { contentToDisplay } from './layout.js';

/** Height of a tab for a page of this displayed height. */
export const tabHeight = (pageBase) => Math.max(16, Math.min(26, 0.045 * pageBase));

/**
 * The questions of a paper that sit on a page and have an answer, for tabs.
 * @param {{ n: number, page: number, box: number[], answer: string|string[]|null }[]} questions  `page` counts from 1
 * @param {number} page  1-based
 */
export function questionsOnPage(questions, page) {
  return questions.filter((q) => q.page === page && q.answer != null && String(q.answer) !== '').sort((a, b) => a.box[1] - b.box[1] || a.n - b.n);
}

/**
 * Tab positions on one page. Level with the top of each question (through the
 * page's splits, so a tab stays beside its question when room is opened above
 * it), pushed down where two would touch, kept inside the page.
 * @param {{ qs: {n:number, box:number[]}[], splits: import('./layout.js').Split[], base: number, h: number }} o
 *   base: the page's height without splits; h: with them (both in pixels)
 * @returns {{ n: number, y: number, h: number }[]}  y = top of the tab, from the top of the page
 */
export function placeTabs({ qs, splits, base, h }) {
  const th = tabHeight(base);
  const out = [];
  let floor = 0;
  for (const q of qs) {
    let y = contentToDisplay(splits, q.box[1]) * base - th / 2 + 2;
    y = Math.max(y, floor);
    y = Math.min(y, h - th);
    out.push({ n: q.n, y, h: th });
    floor = y + th + 2;
  }
  return out;
}

/**
 * Where the chip goes: to the right of its tab, or to its left when there is no
 * room, and inside the free area of the window.
 * @returns {{ x: number, y: number, origin: '0 50%'|'100% 50%' }}
 */
export function placeChip({ tabX, tabY, vw, vh, chipW = 124, chipH = 40, top = 76, bottom = 96 }) {
  let x = tabX + 52, origin = '0 50%';
  if (x + chipW > vw - 12) { x = tabX - chipW - 58; origin = '100% 50%'; }
  const y = Math.max(top, Math.min(vh - bottom - chipH - 4, tabY - 20));
  return { x, y, origin };
}

/** What the chip shows. "B", or "B, D" for several, or the typed answer. */
export function answerText(answer) {
  if (Array.isArray(answer)) return answer.join(', ');
  return String(answer ?? '');
}

/**
 * Where a question's answer is written: this paper's own page, or a separate key
 * file. Null when nothing is known about where (the chip then has no arrow).
 * @param {{ answer_at?: {page:number, box:number[]} }} q  question props
 * @param {{ sha256: string, answers_from?: {sha256:string} }} src  the paper's source props
 * @returns {{ sha: string, page: number, box: number[], same: boolean }|null}
 */
export function keyTarget(q, src) {
  if (!q || !q.answer_at || !src) return null;
  const from = src.answers_from && src.answers_from.sha256;
  const sha = from || src.sha256;
  return { sha, page: q.answer_at.page, box: q.answer_at.box, same: sha === src.sha256 };
}

/* ------------------------------------------------------------------ the way back */

/**
 * Jumps stack: each jump to a key pushes where he was; "back" pops one.
 * An entry is `{ q, mode, screen, scrollX, scrollY, zoom, inKey }`, enough to put the view back exactly.
 * @template T @param {T[]} stack @param {T} entry @returns {T[]}
 */
export const pushJump = (stack, entry) => [...stack, entry];

/** @template T @param {T[]} stack @returns {{ stack: T[], entry: T|null }} */
export function popJump(stack) {
  if (!stack.length) return { stack, entry: null };
  return { stack: stack.slice(0, -1), entry: stack[stack.length - 1] };
}

/** "back to Q14", and how many jumps are stacked behind it (shown on the pill when more than one). */
export function backLabel(stack) {
  const top = stack[stack.length - 1];
  return top ? { text: `back to Q${top.q}`, count: stack.length, showCount: stack.length > 1 } : null;
}
