import { store, $, FONT_FAMILY, escHtml, newId, currentQ, emit } from './state.js';

const MATH_TRIGGER = /[\^_\/]|sqrt|\bpi\b|\btheta\b|<=|>=|!=|\+-|\binf\b|\bdeg\b|->/;
const MATH_WORDS = { pi: 'π', theta: 'θ', alpha: 'α', beta: 'β', deg: '°', inf: '∞', Delta: 'Δ', delta: 'δ', degrees: '°' };
const MATH_OPS = [['<=', '≤'], ['>=', '≥'], ['!=', '≠'], ['+-', '±'], ['->', '→'], ['*', '·']];
const mc = document.createElement('canvas').getContext('2d');
const mFont = (s) => `600 ${s}px ${FONT_FAMILY}`;
const textBlockCache = new Map();

function mText(s, size) {
  mc.font = mFont(size);
  return {
    w: mc.measureText(s).width,
    asc: size * 0.76,
    desc: size * 0.22,
    draw(c, x, y) { c.font = mFont(size); c.fillText(s, x, y); }
  };
}

function mRow(items) {
  let w = 0, asc = 0, desc = 0;
  items.forEach(b => { w += b.w; asc = Math.max(asc, b.asc); desc = Math.max(desc, b.desc); });
  return {
    w, asc, desc,
    draw(c, x, y) { let cx = x; items.forEach(b => { b.draw(c, cx, y); cx += b.w; }); }
  };
}

function mSup(base, ex, size, sub) {
  const sh = sub ? -size * 0.24 : size * 0.42;
  return {
    w: base.w + ex.w + size * 0.05,
    asc: Math.max(base.asc, ex.asc + sh),
    desc: Math.max(base.desc, ex.desc - sh),
    draw(c, x, y) { base.draw(c, x, y); ex.draw(c, x + base.w + size * 0.03, y - sh); }
  };
}

function mFrac(num, den, size) {
  const ax = size * 0.28, g = size * 0.14, lw = Math.max(1, size * 0.065), w = Math.max(num.w, den.w) + size * 0.26;
  return {
    w, asc: ax + g + num.desc + num.asc, desc: Math.max(0, den.asc + den.desc + g - ax),
    draw(c, x, y) {
      const y0 = y - ax;
      c.fillRect(x + size * 0.07, y0 - lw / 2, w - size * 0.14, lw);
      num.draw(c, x + (w - num.w) / 2, y0 - g - num.desc);
      den.draw(c, x + (w - den.w) / 2, y0 + g + den.asc);
    }
  };
}

function mSqrt(inner, size) {
  const pad = size * 0.52, top = inner.asc + size * 0.14, lw = Math.max(1, size * 0.065), desc = Math.max(inner.desc, size * 0.12);
  const w = pad + inner.w + size * 0.1;
  return {
    w, asc: top + lw, desc,
    draw(c, x, y) {
      c.save(); c.strokeStyle = c.fillStyle; c.lineWidth = lw; c.lineJoin = 'round'; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x + size * 0.04, y - size * 0.26); c.lineTo(x + size * 0.14, y - size * 0.32);
      c.lineTo(x + size * 0.27, y + desc * 0.8); c.lineTo(x + pad - size * 0.05, y - top); c.lineTo(x + w, y - top);
      c.stroke(); c.restore();
      inner.draw(c, x + pad, y);
    }
  };
}

function mParen(inner, size) {
  const ps = Math.max(size, (inner.asc + inner.desc) * 0.95), yc = (inner.asc - inner.desc) / 2;
  const o = mText('(', ps), cl = mText(')', ps), dy = -yc + 0.27 * ps;
  return {
    w: o.w + inner.w + cl.w, asc: Math.max(inner.asc, yc + 0.5 * ps), desc: Math.max(inner.desc, 0.5 * ps - yc),
    draw(c, x, y) { o.draw(c, x, y + dy); inner.draw(c, x + o.w, y); cl.draw(c, x + o.w + inner.w, y + dy); }
  };
}

function mTokens(s) {
  const t = []; let i = 0;
  const word = (wd) => {
    while (wd) {
      if (wd.startsWith('sqrt')) { t.push({ k: 'sqrt' }); wd = wd.slice(4); continue; }
      const gk = Object.keys(MATH_WORDS).sort((a, b) => b.length - a.length).find(k => wd === k);
      if (gk) { t.push({ k: 'var', v: MATH_WORDS[gk] }); return; }
      t.push({ k: wd.length === 1 ? 'var' : 'word', v: wd }); return;
    }
  };
  while (i < s.length) {
    const r = s.slice(i); let m;
    if ((m = r.match(/^\d+(\.\d+)?/))) { t.push({ k: 'num', v: m[0] }); i += m[0].length; continue; }
    if ((m = r.match(/^[A-Za-z]+/))) { word(m[0]); i += m[0].length; continue; }
    const op = MATH_OPS.find(([a]) => r.startsWith(a));
    if (op) { t.push({ k: 'sym', v: op[1] }); i += op[0].length; continue; }
    const ch = s[i]; t.push({ k: '()^_/'.includes(ch) ? ch : 'sym', v: ch }); i++;
  }
  return t;
}

function mAst(s) {
  const tk = mTokens(s); let i = 0;
  const fracs = (a) => {
    for (let j = 1; j < a.length - 1; j++) {
      if (a[j].op && a[j - 1].ok && a[j + 1].ok) { a.splice(j - 1, 3, { t: 'frac', n: a[j - 1], d: a[j + 1], ok: true }); j--; }
    }
    return a;
  };
  function prim() {
    const t = tk[i++];
    if (t.k === '(') { const c = seq(); if (tk[i] && tk[i].k === ')') i++; return { t: 'grp', c, ok: true }; }
    if (t.k === 'sqrt') { const a = (i < tk.length && tk[i].k !== ')') ? prim() : { t: 'txt', v: ' ' }; return { t: 'sqrt', a, ok: true }; }
    if (t.k === 'num' || t.k === 'var') return { t: 'txt', v: t.v, ok: true };
    if (t.k === 'word') return { t: 'txt', v: t.v, ok: t.v.length <= 2 };
    return { t: 'txt', v: t.k === 'sym' ? t.v : t.k, op: t.k === '/', ok: false };
  }
  function post() {
    let a = prim();
    while (i < tk.length && (tk[i].k === '^' || tk[i].k === '_')) {
      const k = tk[i++].k; if (i >= tk.length || tk[i].k === ')') break;
      let e;
      if (tk[i].k === 'sym' && tk[i].v === '-' && tk[i + 1] && (tk[i + 1].k === 'num' || tk[i + 1].k === 'var')) {
        e = { t: 'txt', v: '−' + tk[i + 1].v }; i += 2;
      } else e = prim();
      a = { t: k === '^' ? 'sup' : 'sub', b: a, e, ok: true };
    }
    return a;
  }
  function seq() { const out = []; while (i < tk.length && tk[i].k !== ')') out.push(post()); return fracs(out); }
  const all = [];
  while (i < tk.length) { all.push(...seq()); if (i < tk.length) { all.push({ t: 'txt', v: ')' }); i++; } }
  return all;
}

function mInner(n, s) { return n.t === 'grp' ? mRow(n.c.map(x => mLay(x, s))) : mLay(n, s); }
function mLay(n, s) {
  if (n.t === 'txt') return mText(n.v, s);
  if (n.t === 'grp') return mParen(mRow(n.c.map(x => mLay(x, s))), s);
  if (n.t === 'sqrt') return mSqrt(mInner(n.a, s), s);
  if (n.t === 'sup' || n.t === 'sub') return mSup(mLay(n.b, s), mInner(n.e, Math.max(7, s * 0.7)), s, n.t === 'sub');
  if (n.t === 'frac') return mFrac(mInner(n.n, s * 0.9), mInner(n.d, s * 0.9), s);
  return mText('', s);
}

export function textBlock(text, fs) {
  const key = fs + '|' + text;
  let tb = textBlockCache.get(key);
  if (tb) return tb;
  let top = 0, w = fs * 0.6;
  const lines = String(text || '').split('\n').map(ln => {
    const box = MATH_TRIGGER.test(ln) ? mRow(mAst(ln).map(n => mLay(n, fs))) : mText(ln, fs);
    const asc = Math.max(fs * 0.95, box.asc + fs * 0.05);
    const h = Math.max(fs * 1.32, asc + box.desc + fs * 0.25);
    const L = { box, base: top + asc };
    top += h; w = Math.max(w, box.w);
    return L;
  });
  tb = { w: w + 8, h: top + 6, lines };
  if (textBlockCache.size > 400) textBlockCache.clear();
  textBlockCache.set(key, tb);
  return tb;
}

export function drawTextBlock(c, text, fs, x, y) {
  c.textBaseline = 'alphabetic';
  textBlock(text, fs).lines.forEach(L => L.box.draw(c, x + 3, y + 3 + L.base));
}

/* ---- Quick Calculator ("17*23=") ---- */
export function calcEval(src) {
  let s = String(src).toLowerCase()
    .replace(/[−–—]/g, '-').replace(/[×·∙⋅✕]/g, '*').replace(/÷/g, '/').replace(/²/g, '^2').replace(/³/g, '^3')
    .replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/\s+/g, '')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d|\))x(?=[\d(.]|pi|sqrt)/g, '$1*');
  const toks = []; let i = 0;
  while (i < s.length) {
    const rest = s.slice(i); let m;
    if ((m = rest.match(/^(\d+\.?\d*|\.\d+)/))) { toks.push({ t: 'n', v: parseFloat(m[1]) }); i += m[1].length; }
    else if ((m = rest.match(/^(sqrt|sin|cos|tan|ln|log|pi)/))) { toks.push({ t: 'id', v: m[1] }); i += m[1].length; }
    else if ('+-*/^()%!°'.includes(s[i])) { toks.push({ t: s[i] }); i++; }
    else throw new Error('char ' + s[i]);
  }
  let p = 0, sawDeg = 0, sawPi = 0, ops = 0;
  const peek = () => toks[p];
  const eat = (t) => { if (toks[p] && toks[p].t === t) { p++; return true; } return false; };
  const startsPrimary = (k) => k && (k.t === 'n' || k.t === 'id' || k.t === '(');
  function expr() {
    let v = term();
    for (;;) { if (eat('+')) { ops++; v += term(); } else if (eat('-')) { ops++; v -= term(); } else return v; }
  }
  function term() {
    let v = unary();
    for (;;) {
      if (eat('*')) { ops++; v *= unary(); }
      else if (eat('/')) { ops++; const d = unary(); if (d === 0) throw new Error('÷0'); v /= d; }
      else if (startsPrimary(peek())) { ops++; v *= power(); }
      else return v;
    }
  }
  function unary() { if (eat('-')) { ops++; return -unary(); } if (eat('+')) return unary(); return power(); }
  function power() { const b = postfix(); if (eat('^')) { ops++; return Math.pow(b, unary()); } return b; }
  function postfix() {
    let v = primary();
    for (;;) {
      if (eat('%')) { ops++; v /= 100; }
      else if (eat('!')) { ops++; if (!Number.isInteger(v) || v < 0 || v > 170) throw new Error('!'); let f = 1; for (let k = 2; k <= v; k++) f *= k; v = f; }
      else if (eat('°')) { sawDeg++; v *= Math.PI / 180; }
      else return v;
    }
  }
  function primary() {
    const k = toks[p++]; if (!k) throw new Error('end');
    if (k.t === 'n') return k.v;
    if (k.t === '(') { const v = expr(); if (!eat(')') && p < toks.length) throw new Error(')'); return v; }
    if (k.t === 'id') {
      if (k.v === 'pi') { sawPi++; ops++; return Math.PI; }
      ops++;
      const d0 = sawDeg, p0 = sawPi;
      const a = k.v === 'sqrt' ? power() : postfix();
      if (k.v === 'sqrt') { if (a < 0) throw new Error('√-'); return Math.sqrt(a); }
      if (k.v === 'ln') return Math.log(a);
      if (k.v === 'log') return Math.log10(a);
      const rad = (sawDeg > d0 || sawPi > p0) ? a : a * Math.PI / 180;
      const r = k.v === 'sin' ? Math.sin(rad) : k.v === 'cos' ? Math.cos(rad) : Math.tan(rad);
      return Math.abs(r) < 1e-12 ? 0 : r;
    }
    throw new Error('token ' + k.t);
  }
  const v = expr();
  if (p < toks.length) throw new Error('extra');
  if (!ops) throw new Error('nothing to calculate');
  if (typeof v !== 'number' || !isFinite(v)) throw new Error('not finite');
  return v;
}

function calcFormat(r, expr) {
  let out = Math.abs(r - Math.round(r)) < 1e-9 ? String(Math.round(r)) : String(parseFloat(r.toFixed(4)));
  if (!Number.isInteger(+out) && !/^\s*-?\d+\s*\/\s*\d+\s*$/.test(expr) && !/sqrt|√|pi|π|sin|cos|tan|ln|log/i.test(expr)) {
    for (let d = 2; d <= 100; d++) { const n = Math.round(r * d); if (Math.abs(r - n / d) < 1e-9) { out += ` = ${n}/${d}`; break; } }
  }
  return out.replace(/-/g, '−');
}

export function calcLine(line) {
  const m = line.match(/^(.*?)([^=]*)=\s*$/);
  if (!m) return null;
  const expr = m[2].trim();
  const bare = expr.replace(/(\d|\))\s*[x×]\s*(?=[\d(.√π]|pi|sqrt)/gi, '$1*').replace(/sqrt|sin|cos|tan|ln|log|pi/gi, '');
  if (!expr || /[a-z]/i.test(bare)) return null;
  try { return { answer: calcFormat(calcEval(expr), expr) }; }
  catch { return /[-+*\/^×÷−√π²³!%]|\d\s*\(/.test(expr) ? { error: true } : null; }
}

export function quickCalc(text) {
  return text.split('\n').map(line => {
    const c = calcLine(line);
    if (!c || !c.answer) return line;
    const t = line.replace(/\s*$/, '');
    return t + (/\s=$/.test(t) ? ' ' : '') + c.answer;
  }).join('\n');
}

/* ---- Text Editor UI ---- */
let textTargetWorld = null, textFont = 19, textColor = '#2A1D16', textLiveTimer = null, textLiveId = null;
const calcHint = document.createElement('div');
calcHint.id = 'calcHint'; calcHint.className = 'calc-hint';
document.body.appendChild(calcHint);

const textWidth = (str, fs) => {
  mc.font = mFont(fs);
  return Math.max(0, ...String(str).split('\n').map(l => mc.measureText(l).width));
};

export const textOpen = () => {
  const tb = $('textEditorBox');
  return !!tb && tb.style.display === 'block';
};

export function updateCalcHint() {
  const tb = $('textEditorBox');
  if (!textOpen()) { calcHint.classList.remove('show'); return; }
  const v = tb.value;
  const caretLine = v.slice(0, tb.selectionEnd || v.length).split('\n').length - 1;
  const line = v.split('\n')[caretLine] || '';
  const c = calcLine(line);
  if (!c) { calcHint.classList.remove('show'); return; }
  calcHint.innerHTML = c.error
    ? `<span class="mut">Can't calculate this line</span>`
    : `<b>= ${escHtml(c.answer)}</b><span class="mut">${store.touchUI ? 'Place' : 'Enter'} writes it</span>`;
  calcHint.classList.toggle('err', !!c.error);
  const r = tb.getBoundingClientRect();
  calcHint.classList.add('show');
  const w = calcHint.offsetWidth, h = calcHint.offsetHeight;
  if (r.right + 12 + w < window.innerWidth - 8) {
    calcHint.style.left = (r.right + 12) + 'px';
    calcHint.style.top = Math.max(8, r.bottom - h - 2) + 'px';
  } else {
    calcHint.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + 'px';
    calcHint.style.top = (r.bottom + 10) + 'px';
  }
}

export function layoutText() {
  if (!textOpen()) return;
  const tb = $('textEditorBox'), sb = $('symBar');
  const z = store.cam.z, fsS = textFont * z, pad = 2, bw = 2;
  const sx = store.cam.x + textTargetWorld.x * z, sy = store.cam.y + textTargetWorld.y * z;
  tb.style.fontSize = fsS + 'px';
  tb.style.color = textColor;
  const lines = Math.max(1, tb.value.split('\n').length);
  tb.style.width = Math.ceil(Math.max(textWidth(tb.value || 'Type…', fsS) + fsS * 0.7, 30)) + 'px';
  tb.style.height = Math.ceil(lines * fsS * 1.32) + 'px';
  tb.style.left = (sx + 3 * z - pad - bw) + 'px';
  tb.style.top = (sy + 3 * z - 0.16 * fsS - pad - bw) + 'px';

  const vv = window.visualViewport;
  const vTop = vv ? vv.offsetTop : 0, vH = vv ? vv.height : window.innerHeight;
  const r = tb.getBoundingClientRect(), bh = sb.offsetHeight || 44;
  sb.style.left = Math.max(6, Math.min(r.left, window.innerWidth - sb.offsetWidth - 6)) + 'px';
  const above = r.top - bh - 8;
  sb.style.top = (above > vTop + 6 ? above : Math.min(r.bottom + 8, vTop + vH - bh - 6)) + 'px';
  updateCalcHint();
}

export function keepTextVisible() {
  if (!textOpen()) return;
  const vv = window.visualViewport;
  const r = $('textEditorBox').getBoundingClientRect();
  const bottom = (vv ? vv.offsetTop + vv.height : window.innerHeight) - 14;
  const top = (vv ? vv.offsetTop : 0) + 14;
  let dy = 0;
  if (r.bottom > bottom) dy = bottom - r.bottom;
  else if (r.top < top) dy = top - r.top;
  if (dy) { store.cam.y += dy; emit('cam:apply'); }
  else layoutText();
}

function sendTextLive(done = false) {
  if (!store.roomChannel || (store.tutorLocked && !store.isHost)) return;
  clearTimeout(textLiveTimer);
  const tb = $('textEditorBox');
  const send = () => emit('text:live', done
    ? { done: true }
    : { done: false, id: textLiveId, x: textTargetWorld.x, y: textTargetWorld.y, text: tb.value, fontSize: textFont, color: textColor });
  if (done) send(); else textLiveTimer = setTimeout(send, 120);
}

export function openText(sx, sy, existing = null) {
  const tb = $('textEditorBox'), sb = $('symBar');
  store.editingObj = existing || null;
  if (store.editingObj) {
    textTargetWorld = { x: store.editingObj.x, y: store.editingObj.y };
    textFont = store.editingObj.fontSize || 19;
    textColor = store.editingObj.color || '#2A1D16';
    tb.value = store.editingObj.text || '';
  } else {
    textFont = Math.round(Math.max(8, Math.min(160, (Number(store.settings.textSize) || 19) / store.cam.z)));
    const p = { x: (sx - store.cam.x) / store.cam.z, y: (sy - store.cam.y) / store.cam.z };
    textTargetWorld = { x: p.x - 3, y: p.y - textFont * 0.75 };
    textColor = store.inkColor;
    tb.value = '';
  }
  tb.style.display = 'block';
  sb.classList.add('show');
  textLiveId = store.editingObj ? store.editingObj.id : null;
  layoutText();
  emit('board:render');
  sendTextLive();
  try { tb.focus({ preventScroll: true }); } catch { tb.focus(); }
  const n = tb.value.length;
  tb.setSelectionRange(n, n);
  setTimeout(keepTextVisible, 350);
}

function closeText() {
  sendTextLive(true);
  const tb = $('textEditorBox');
  tb.style.display = 'none';
  $('symBar').classList.remove('show');
  calcHint.classList.remove('show');
  store.editingObj = null;
  if (document.activeElement === tb) tb.blur();
}

export function commitText() {
  if (!textOpen()) return;
  const tb = $('textEditorBox');
  const val = quickCalc(tb.value.replace(/\s+$/, ''));
  const ed = store.editingObj;
  closeText();
  if (ed) {
    if (!val.trim()) {
      emit('board:pushUndo');
      store.objects = store.objects.filter(o => o !== ed);
    } else if (val !== ed.text || textFont !== ed.fontSize) {
      emit('board:pushUndo');
      ed.text = val; ed.fontSize = textFont;
    } else {
      emit('board:render');
      return;
    }
  } else {
    if (!val.trim()) { emit('board:render'); return; }
    emit('board:pushUndo');
    store.objects.push({
      id: newId(), own: store.clientId, type: 'text',
      x: textTargetWorld.x, y: textTargetWorld.y, text: val, fontSize: textFont, color: textColor
    });
  }
  emit('board:render');
  emit('board:save');
  emit('board:broadcast');
}

export function cancelText() {
  closeText();
  emit('board:render');
}

export function initTextEditor() {
  const tb = $('textEditorBox'), sb = $('symBar');
  tb.addEventListener('input', () => { layoutText(); sendTextLive(); updateCalcHint(); });
  tb.addEventListener('keyup', updateCalcHint);
  tb.addEventListener('click', updateCalcHint);
  tb.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commitText(); }
    else if (e.key === 'Escape') { e.preventDefault(); commitText(); }
  });
  tb.addEventListener('keyup', (e) => e.stopPropagation());

  function insertAtCaret(str) {
    const a = tb.selectionStart ?? tb.value.length, b = tb.selectionEnd ?? a;
    tb.value = tb.value.slice(0, a) + str + tb.value.slice(b);
    tb.setSelectionRange(a + str.length, a + str.length);
    layoutText();
  }

  sb.querySelectorAll('button').forEach(b => {
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (b.id === 'doneTextBtn') return commitText();
      if (b.id === 'cancelTextBtn') return cancelText();
      if (b.dataset.size) {
        textFont = Math.round(Math.max(8, Math.min(240, textFont * (b.dataset.size === '1' ? 1.2 : 1 / 1.2))));
        layoutText();
      } else if (b.dataset.sym) {
        insertAtCaret(b.dataset.sym);
      }
      sendTextLive();
      updateCalcHint();
      if (document.activeElement !== tb) {
        try { tb.focus({ preventScroll: true }); } catch { tb.focus(); }
      }
    });
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', keepTextVisible);
    window.visualViewport.addEventListener('scroll', layoutText);
  }

  window.__dbgTB = textBlock;
  window.__quickCalc = quickCalc;
  window.__calcEval = calcEval;
}