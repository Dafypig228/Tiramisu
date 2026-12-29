/**
 * ui/fit-bars.js — keeps the two top bars from covering each other.
 *
 * How wide they are depends on the topic's name, the timer and who is in the
 * room, so no fixed screen width can decide it. This measures: it starts from
 * the full bars and gives up one thing at a time, the least useful first, until
 * they fit. What each step hides is CSS in index.html (body.fit1 … body.fit5).
 *
 * It runs when a bar or the window changes size, once per frame at most.
 */

export const STEPS = ['fit1', 'fit2', 'fit3', 'fit4', 'fit5'];
const GAP = 12;

/**
 * @param {HTMLElement} left
 * @param {HTMLElement} right
 * @param {HTMLElement} [root] gets the fit classes
 */
export function fitBars(left, right, root = document.body) {
  let raf = 0;
  const fits = () => right.getBoundingClientRect().left - left.getBoundingClientRect().right >= GAP;
  function fit() {
    raf = 0;
    if (!left.offsetWidth || !right.offsetWidth) return; // Zen: both are hidden
    root.classList.remove(...STEPS);
    for (const step of STEPS) { if (fits()) return; root.classList.add(step); }
  }
  const ask = () => { if (!raf) raf = requestAnimationFrame(fit); };
  const ro = new ResizeObserver(ask);
  ro.observe(left); ro.observe(right);
  addEventListener('resize', ask);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(ask);
  fit();
}
