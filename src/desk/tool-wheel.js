/**
 * desk/tool-wheel.js — C6, the tool wheel: eight tools in a ring at the pen.
 *
 * Three ways in, each with its own switch in Settings:
 *   - hold Q and flick; let go to take the tool. A flick faster than 120 ms
 *     never shows the ring. A plain tap of Q leaves the wheel open.
 *   - tap the right button (or the pen's side button). Dragging it still pans.
 *   - hold the tiramisu chip (the way in on an iPad), slide onto a tool.
 *
 * The slots never move: the direction is what the hand learns. Tools only,
 * never pages; pages live in the pause menu.
 *
 * It knows nothing about the board. It is handed what it needs, and says which
 * tool was picked. While it is closed it costs nothing on the stroke path: the
 * move listeners exist only while the ring is open or the right button is down.
 */

const K = '#4A2E1E', TX = '#2A1D16';
const line = (d) => `<path d="${d}" fill="none" stroke="${K}" stroke-width="2.2"/>`;

/** Clockwise from the top. `tool` is the name setTool() knows. */
export const SLOTS = [
  { tool: 'pen', name: 'Pen', svg: `<path class="tw-ink" d="M4 20l1-4.5 3.5 3.5z" stroke="${K}" stroke-width="1.6"/>` + line('M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z M14 7l3.5 3.5') },
  { tool: 'highlighter', name: 'Marker', svg: '<path d="M3 21.5h8" fill="none" stroke="#EBC27A" stroke-width="3.6"/>' + line('M9.5 14.5L7 20h4.5l1.5-2.5 M9 14l8-10 4 3.2-8 10z') },
  { tool: 'text', name: 'Text', svg: line('M5 6V4.5h14V6M12 4.5v15M9 19.5h6') },
  { tool: 'shape', name: 'Shapes', svg: line('M3.5 20h9l-4.5-8z M20.5 8a4 4 0 1 1-8 0a4 4 0 1 1 8 0') },
  { tool: 'eraser', name: 'Eraser', svg: '<path d="M4.5 15.5l5.5-5.5 6 6-3 3H8.5z" fill="#F4A6B7"/>' + line('M4.5 15.5l9-9 6 6-6.5 6.5H8.5z M10 9.5l6 6M13 19h7') },
  { tool: 'laser', name: 'Laser', svg: `<circle cx="12" cy="12" r="9" fill="none" stroke="#E5484D" stroke-width="2" opacity=".45"/><circle cx="12" cy="12" r="4.8" fill="#E5484D" stroke="${K}" stroke-width="1.8"/>` },
  { tool: 'cursor', name: 'Hand', svg: line('M8 12V6a1.5 1.5 0 013 0v5M11 11V4.5a1.5 1.5 0 013 0V11M14 11V6.5a1.5 1.5 0 013 0V15c0 3.5-2.6 6-6 6-2.6 0-4.3-1.3-5.4-3.4L4 14.6a1.5 1.5 0 012.6-1.5L8 15') },
  { tool: 'select', name: 'Select', svg: line('M6 3.5l12 7.2-5.3 1.6-2.3 5.2z') },
];

const N = SLOTS.length, STEP = Math.PI * 2 / N;
const DEAD = 30;        // px round the centre that pick nothing
const REACH = 190;      // px: with an open wheel, further out than this is "outside"
const TAP = 12;         // px: Q let go this close to where it went down was a tap
const SHOW_MS = 120, CHIP_MS = 300, PLAY_MS = 170;

/**
 * Which slot a direction points at.
 * @param {number} dx
 * @param {number} dy
 * @param {number} [reach] beyond this distance nothing is aimed at
 * @returns {number|null} index into SLOTS
 */
export function aimAt(dx, dy, reach = Infinity) {
  const d = Math.hypot(dx, dy);
  if (d < DEAD || d > reach) return null;
  return ((Math.round(Math.atan2(dy, dx) / STEP) + 2) % N + N) % N;
}

const CSS = `
.tw-root{position:fixed;inset:0;z-index:300;touch-action:none;user-select:none;-webkit-user-select:none;font-family:Fredoka,sans-serif;cursor:default}
.tw-root.go{pointer-events:none}
.tw-ring{position:absolute;width:400px;height:400px;margin:-200px 0 0 -200px;opacity:0}
.tw-root.vis .tw-ring{opacity:1}
.tw-root.vis .tw-disc{animation:twRing .2s cubic-bezier(.22,.8,.3,1) both}
.tw-disc{position:absolute;inset:0;overflow:visible}
.tw-sec{transition:opacity .12s}
.tw-it{position:absolute;transform:translate(-50%,-50%);z-index:2;pointer-events:none;transition:left .22s cubic-bezier(.22,.8,.3,1),top .22s cubic-bezier(.22,.8,.3,1)}
.tw-root.vis .tw-in{animation:twItem .24s cubic-bezier(.22,.8,.3,1) both}
.tw-in{display:block}
.tw-pill{position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;padding:4px;border:2px solid transparent;border-radius:16px;color:#F6E6D0;font:600 12px/1 Fredoka,sans-serif;white-space:nowrap;transition:transform .14s ease-out,background-color .12s,box-shadow .2s,padding .14s}
.tw-coin{position:relative;display:block;box-sizing:content-box;width:30px;height:30px;padding:7px;border-radius:50%;border:2px solid ${TX};background:#FFF9F0;box-shadow:0 3px 0 ${TX},inset 0 -4px 0 #F6E6D0;transition:padding .14s}
.tw-it.main .tw-coin{width:32px;height:32px}
.tw-coin svg{display:block;width:100%;height:100%;overflow:visible}
.tw-ink{fill:var(--tw-ink,#3D6BE0)}
.tw-dot{display:none;position:absolute;right:-2px;bottom:0;box-sizing:border-box;width:14px;height:14px;border-radius:50%;border:2px solid #FFF9F0;box-shadow:0 0 0 1.5px ${TX};background:var(--tw-ink,#3D6BE0)}
.tw-it.cur .tw-dot{display:block}
.tw-key{display:none;font:500 13px/1 Fredoka,sans-serif;color:#6E5A4C;margin-top:3px}
.tw-it.on{z-index:6}
.tw-it.on .tw-pill{flex-direction:row;gap:9px;padding:8px 14px 8px 11px;border-color:${TX};background:#FFF9F0;box-shadow:0 4px 0 ${TX},inset 0 -5px 0 #EBC27A,0 18px 26px -14px rgba(0,0,0,.65);color:${TX};font-size:20px}
.tw-it.on .tw-coin{width:28px;height:28px;padding:0;border-color:transparent;border-width:0;background:none;box-shadow:none}
.tw-it.on .tw-key{display:inline}
.tw-it.on .tw-dot{right:-6px;bottom:-5px}
.tw-hub{position:absolute;left:166px;top:166px;width:68px;height:68px;z-index:4;pointer-events:none}
.tw-hub i{position:absolute;inset:0;border-radius:50%;box-sizing:border-box}
.tw-hub i:nth-of-type(1){background:${TX};transform:translateY(3px)}
.tw-hub i:nth-of-type(2){border:2.5px solid ${TX};background:#FFF9F0;box-shadow:inset 0 -5px 0 #EBC27A,inset 0 2px 0 #fff}
.tw-hub b{position:absolute;left:25px;top:23px;width:18px;height:18px;box-sizing:border-box;border-radius:50%;border:2.5px solid #FFF9F0;box-shadow:0 0 0 2px ${TX};background:var(--tw-ink,#3D6BE0);opacity:0;transform:scale(.4);transition:opacity .15s,transform .2s cubic-bezier(.22,.8,.3,1)}
.tw-root.aim .tw-hub b{opacity:1;transform:none}
.tw-notch{position:absolute;inset:0;overflow:visible;opacity:0;transition:opacity .15s}
.tw-root.off .tw-notch{opacity:1}
.tw-chip{position:absolute;width:32px;height:32px;box-sizing:border-box;border:2.2px solid ${TX};border-radius:10px;overflow:hidden;box-shadow:0 3px 0 ${TX};z-index:8;pointer-events:none;background:linear-gradient(#7A4B32 0 32%,${TX} 32% 40%,#FFF4E0 40% 60%,${TX} 60% 68%,#E9B977 68%);transition:left .3s cubic-bezier(.3,.7,.25,1),top .3s cubic-bezier(.3,.7,.25,1),transform .3s cubic-bezier(.3,.7,.25,1)}
.tw-flash{position:fixed;z-index:301;display:flex;align-items:center;gap:6px;padding:5px 11px 5px 8px;border:2px solid ${TX};border-radius:12px;background:#FFF9F0;box-shadow:0 3px 0 ${TX},inset 0 -4px 0 #EBC27A;font:600 14px Fredoka,sans-serif;color:${TX};white-space:nowrap;pointer-events:none;transform:translate(14px,-46px) rotate(-3deg);animation:twFlash .7s ease both}
.tw-flash svg{width:16px;height:16px}
@keyframes twRing{0%{transform:scale(.78) rotate(-14deg);opacity:0}100%{transform:none;opacity:1}}
@keyframes twItem{0%{transform:scale(.4);opacity:0}100%{transform:none;opacity:1}}
@keyframes twFlash{0%{opacity:0;margin-top:6px}15%{opacity:1;margin-top:0}75%{opacity:1}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.tw-root *,.tw-flash{animation:none!important;transition:none!important}}
`;

const icon = (s) => `<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${s.svg}</svg>`;
const polar = (r, a) => (200 + r * Math.cos(a)).toFixed(1) + ',' + (200 + r * Math.sin(a)).toFixed(1);
const sector = (i) => {
  const a = -Math.PI / 2 + (i - 0.5) * STEP, b = a + STEP;
  return `M${polar(133.5, a)} A133.5,133.5 0 0 1 ${polar(133.5, b)} L${polar(36, b)} A36,36 0 0 0 ${polar(36, a)} Z`;
};

/**
 * @param {Object} deps
 * @param {(tool: string, at: {x:number,y:number}) => void} deps.pick
 * @param {() => string} deps.tool               the tool in the hand now
 * @param {() => string} deps.ink                its colour
 * @param {(tool: string) => string} deps.keyOf  the key printed beside the name, or ''
 * @param {() => boolean} deps.canOpen           false mid-stroke and under other screens
 * @param {(p: {x:number,y:number}) => void} [deps.moved] where the pointer went meanwhile
 */
export function createToolWheel(deps) {
  let R = null;            // the DOM, built on first use
  let S = null;            // { cx, cy, bx, by, kind: 'hold'|'click', src, sel, vis }
  let ptr = { x: 0, y: 0 }, showT = 0, playT = 0, deg = 0;

  function build() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
    const root = document.createElement('div'); root.className = 'tw-root'; root.setAttribute('aria-hidden', 'true');
    const spokes = SLOTS.map((_, i) => { const a = -Math.PI / 2 + (i + 0.5) * STEP; return `M${polar(37, a)} L${polar(133, a)}`; }).join(' ');
    root.innerHTML = `<div class="tw-ring">
      <svg class="tw-disc" width="400" height="400" viewBox="0 0 400 400"><defs>
        <linearGradient id="twCocoa" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#5A3824"/><stop offset=".6" stop-color="${K}"/><stop offset="1" stop-color="#3E2618"/></linearGradient>
        <pattern id="twDots" patternUnits="userSpaceOnUse" width="22" height="22"><circle cx="11" cy="11" r="2" fill="#FFF9F0" opacity=".09"/></pattern></defs>
        <circle cx="200" cy="205" r="150" fill="${TX}"/><circle cx="200" cy="200" r="150" fill="${TX}"/><circle cx="200" cy="200" r="147.5" fill="#FFF9F0"/>
        <circle cx="200" cy="200" r="141" fill="#EBC27A"/><circle cx="200" cy="200" r="136" fill="${TX}"/>
        <circle cx="200" cy="200" r="133.5" fill="url(#twCocoa)"/><circle cx="200" cy="200" r="133.5" fill="url(#twDots)"/>
        <path class="tw-sec" fill="#EBC27A" opacity="0"/>
        <path d="${spokes}" stroke="#EBC27A" stroke-opacity=".22" stroke-width="1.2" stroke-linecap="round"/>
        <path d="M200,68V77M332,200H323M200,332V323M68,200H77" stroke="#EBC27A" stroke-width="3.5" stroke-linecap="round"/></svg>
      ${SLOTS.map((s, i) => `<div class="tw-it${i % 2 ? '' : ' main'}"><span class="tw-in" style="animation-delay:${(0.03 + i * 0.016).toFixed(3)}s"><span class="tw-pill"><span class="tw-coin">${icon(s)}<span class="tw-dot"></span></span><span>${s.name}</span><span class="tw-key"></span></span></span></div>`).join('')}
      <div class="tw-hub"><svg class="tw-notch" width="68" height="68" viewBox="0 0 68 68"><path d="M34,-11L27,1L41,1Z" fill="#EBC27A" stroke="${TX}" stroke-width="2.2" stroke-linejoin="round"/></svg><i></i><i></i><b></b></div>
      <span class="tw-chip"></span></div>`;
    const q = (s) => root.querySelector(s);
    R = { root, ring: q('.tw-ring'), sec: q('.tw-sec'), notch: q('.tw-notch'), chip: q('.tw-chip'), items: [...root.querySelectorAll('.tw-it')], pills: [...root.querySelectorAll('.tw-pill')], keys: [...root.querySelectorAll('.tw-key')] };
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('pointerdown', onDown);
  }

  /* ---------- drawing it ---------- */
  function paint() {
    const { sel } = S;
    R.root.classList.toggle('aim', sel != null);
    let chip = { x: 184, y: 184, rot: -8, sc: 1 };
    R.items.forEach((el, i) => {
      const th = -Math.PI / 2 + i * STEP, ux = Math.cos(th), uy = Math.sin(th), on = sel === i;
      const rad = on ? 130 : 87, x = 200 + rad * ux, y = 200 + rad * uy;
      el.style.left = x + 'px'; el.style.top = y + 'px';
      el.classList.toggle('on', on);
      if (!on) { R.pills[i].style.transform = ''; return; }
      const w = SLOTS[i].name.length * 11.5 + 58 + (R.keys[i].textContent ? 14 : 0);
      const dx = Math.max(-1, Math.min(1, (ptr.x - (S.cx - 200 + x)) / (w / 2))), dy = Math.max(-1, Math.min(1, (ptr.y - (S.cy - 200 + y)) / 20));
      R.pills[i].style.transform = S.done ? 'scale(1.2)' : `perspective(500px) translateY(-2px) rotate(-2.5deg) rotateX(${(-dy * 9.6).toFixed(1)}deg) rotateY(${(dx * 12).toFixed(1)}deg)`;
      const off = Math.abs(ux) * (w / 2 + 20) + Math.abs(uy) * 40;
      chip = { x: x + ux * off - 16, y: y + uy * off - 16, rot: ux * 16 - 6, sc: 0.95 };
    });
    if (sel != null) R.sec.setAttribute('d', sector(sel));
    R.sec.style.opacity = sel != null ? 0.2 : 0;
    R.chip.style.left = chip.x + 'px'; R.chip.style.top = chip.y + 'px'; R.chip.style.transform = `rotate(${chip.rot}deg) scale(${chip.sc})`;
  }
  function flash(s, at) {
    const f = document.createElement('div'); f.className = 'tw-flash'; f.setAttribute('aria-hidden', 'true');
    f.style.left = Math.min(at.x, innerWidth - 130) + 'px'; f.style.top = Math.max(at.y, 52) + 'px';
    f.style.setProperty('--tw-ink', deps.ink());
    f.innerHTML = icon(s) + s.name;
    document.body.append(f); setTimeout(() => f.remove(), 700);
  }

  /* ---------- opening and closing ---------- */
  // Centred on the pen, unless that would push a name off the screen.
  const keep = (v, m, size) => (size < m * 2 ? size / 2 : Math.max(m, Math.min(size - m, v)));

  function open(p, src, kind, vis) {
    if (S) close();
    if (!deps.canOpen()) return false;
    if (!R) build();
    const cx = keep(p.x, 200, innerWidth), cy = keep(p.y, 190, innerHeight);
    S = { cx, cy, bx: src === 'chip' ? cx : p.x, by: src === 'chip' ? cy : p.y, sx: p.x, sy: p.y, kind, src, sel: null, vis: false, done: false };
    ptr = { x: p.x, y: p.y };
    const ink = deps.ink(), now = deps.tool();
    R.root.style.setProperty('--tw-ink', ink);
    R.root.className = 'tw-root';
    R.ring.style.left = cx + 'px'; R.ring.style.top = cy + 'px';
    SLOTS.forEach((s, i) => { R.items[i].classList.toggle('cur', s.tool === now); R.keys[i].textContent = deps.keyOf(s.tool) || ''; });
    paint();
    document.body.append(R.root);
    addEventListener('pointermove', onMove, true); addEventListener('pointerup', onUp, true); addEventListener('pointercancel', close, true);
    addEventListener('keydown', onKey, true); addEventListener('wheel', onWheel, { capture: true, passive: false }); addEventListener('blur', close); addEventListener('resize', close);
    if (vis) show(); else showT = setTimeout(show, SHOW_MS);
    return true;
  }
  function show() { clearTimeout(showT); if (!S || S.vis) return; S.vis = true; R.root.classList.add('vis'); }
  function close() {
    clearTimeout(showT); clearTimeout(playT);
    if (!S) return;
    S = null; R.root.remove();
    removeEventListener('pointermove', onMove, true); removeEventListener('pointerup', onUp, true); removeEventListener('pointercancel', close, true);
    removeEventListener('keydown', onKey, true); removeEventListener('wheel', onWheel, { capture: true }); removeEventListener('blur', close); removeEventListener('resize', close);
  }
  // The tool is in the hand at once; only the picture takes its 170 ms, and the pen can already draw through it.
  function take(i) {
    const s = SLOTS[i], at = { ...ptr }, seen = S.vis;
    S.sel = i; S.done = true; paint(); R.root.classList.add('go');
    if (seen) playT = setTimeout(close, PLAY_MS); else close();
    if (s.tool !== 'shape') flash(s, at);
    deps.pick(s.tool, at);
  }

  /* ---------- aiming ---------- */
  function aim() {
    const dx = ptr.x - S.bx, dy = ptr.y - S.by, d = Math.hypot(dx, dy);
    S.sel = aimAt(dx, dy, S.kind === 'click' || S.src === 'chip' ? REACH : Infinity);
    R.root.classList.toggle('off', d >= DEAD);
    const a = Math.atan2(dy, dx) * 180 / Math.PI + 90;
    deg += ((a - deg) % 360 + 540) % 360 - 180; // the short way round
    R.notch.style.transform = `rotate(${deg.toFixed(1)}deg)`;
  }
  function track(e) { ptr = { x: e.clientX, y: e.clientY }; if (deps.moved) deps.moved(ptr); }
  function onMove(e) { if (!S || S.done) return; track(e); aim(); paint(); }
  // Let go: of Q, or of the chip.
  function letGo() {
    if (!S || S.kind !== 'hold' || S.done) return;
    if (Math.hypot(ptr.x - S.sx, ptr.y - S.sy) < TAP) { S.kind = 'click'; S.bx = S.cx; S.by = S.cy; S.sel = null; show(); paint(); return; } // a tap: it stays open
    if (S.sel == null) close(); else take(S.sel);
  }
  function onUp(e) { if (S && S.src === 'chip' && S.kind === 'hold') { track(e); aim(); letGo(); } }
  function onDown(e) {
    if (!S || S.done) return;
    e.preventDefault(); eatClick();
    track(e); aim();
    if (e.button === 2 || S.sel == null) { close(); return; }
    take(S.sel);
  }
  // The press that picked a tool must not go on to click what is under it.
  function eatClick() {
    const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); off(); };
    const off = () => { removeEventListener('click', stop, true); removeEventListener('pointerdown', off, true); };
    setTimeout(() => { addEventListener('pointerdown', off, true); }, 0);
    addEventListener('click', stop, true);
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (!isKey(e) && !/^(Shift|Control|Alt|Meta)/.test(e.key)) close(); // any other key does its own job
  }
  function onWheel(e) { e.preventDefault(); e.stopPropagation(); }
  let isKey = () => false;

  /* ---------- the three ways in ---------- */
  /** The key went down. @param {{x:number,y:number}} at the pointer */
  function keyDown(at) {
    if (S && S.kind === 'click' && !S.done) { if (S.sel != null) take(S.sel); else close(); return; }
    open(at, 'key', 'hold', false);
  }
  function keyUp() { if (S && S.src === 'key') letGo(); }

  /**
   * Tapping the right button on the board. Must be attached before the board's own handlers.
   * @param {Element} el
   * @param {{on: () => boolean, pans: () => boolean}} o pans: the same button also moves the board
   */
  function onRightTap(el, o) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 2 || !o.on() || (e.target.closest && e.target.closest('.dcg-container, input, textarea, select'))) return;
      if (!o.pans()) { e.preventDefault(); e.stopImmediatePropagation(); }
      const x = e.clientX, y = e.clientY, id = e.pointerId, slack = e.pointerType === 'mouse' ? 4 : 7; // a pen's side button shakes the tip
      let far = false;
      const mv = (m) => { if (m.pointerId === id && Math.hypot(m.clientX - x, m.clientY - y) > slack) far = true; };
      const up = (u) => {
        if (u.pointerId !== id) return;
        removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
        if (u.type === 'pointerup' && !far) setTimeout(() => open({ x, y }, 'right', 'click', true), 0); // after the board has let go of its pan
      };
      addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
    }, true);
  }

  /**
   * Holding the tiramisu chip. A plain click still belongs to the pause menu.
   * @param {HTMLElement} el
   * @param {() => boolean} on
   */
  function onChipHold(el, on) {
    let t = 0;
    el.style.touchAction = 'none'; el.style.webkitTouchCallout = 'none';
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !on()) return;
      const x = e.clientX, y = e.clientY;
      clearTimeout(t);
      const mv = (m) => { if (Math.hypot(m.clientX - x, m.clientY - y) > TAP) end(); };
      const end = () => { clearTimeout(t); removeEventListener('pointermove', mv, true); removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true); };
      addEventListener('pointermove', mv, true); addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true);
      t = setTimeout(() => { end(); if (open({ x, y }, 'chip', 'hold', true)) eatClick(); }, CHIP_MS);
    });
  }

  return { keyDown, keyUp, onRightTap, onChipHold, close, isOpen: () => !!S, setKey: (fn) => { isKey = fn; } };
}
