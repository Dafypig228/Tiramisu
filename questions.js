import {
  store, $, FONT_FAMILY, escHtml, initial, newId, currentQ, workspaceKey,
  clearBoardMemory, idbGet, idbSet, toast, renderMath, logError, emit, on
} from './state.js';
import { renderFormulas, renderBoardWidget, spawnDesmosOnBoard, buildDesmosComposite, findOpenSpot } from './widgets.js';
import {
  renderBoard, clearSel, closeUndo, pushUndo, pinImageToBoard,
  animateAnswer, animateCard, setTool, cancelActiveStroke, screenToWorld
} from './board.js';
import { getBounds } from './snap.js';

/* ---- Collection Filtering & Question Picker ---- */
export function statusOk(q) {
  const st = store.progress[q.id] || {};
  if (store.filterStatus === 'starred') return !!st.starred;
  if (store.filterStatus === 'wrong') return !!st.wrong;
  if (store.filterStatus === 'new') return !st.solved && !st.wrong && !st.wrongCount;
  return true;
}

export function inCollection(q) {
  if (store.filterTopic !== 'ALL' && q.topic !== store.filterTopic) return false;
  if (store.filterDiff !== 'all' && q.difficulty !== store.filterDiff) return false;
  return statusOk(q);
}

export function collectionIdx() {
  return store.QUESTIONS.map((q, i) => i).filter(i => inCollection(store.QUESTIONS[i]));
}

export function updateNavText() {
  const col = collectionIdx(), pos = col.indexOf(store.currentIndex);
  $('qNavText').textContent = pos === -1 ? `Not in this list · ${col.length} questions` : `Question ${pos + 1} of ${col.length}`;
  if ($('qPickerBackdrop').classList.contains('show')) renderPicker();
}

export function stepCollection(dir) {
  const col = collectionIdx();
  if (!col.length) { toast('This collection is empty'); return; }
  let next = dir > 0 ? col.find(i => i > store.currentIndex) : [...col].reverse().find(i => i < store.currentIndex);
  if (next === undefined) next = dir > 0 ? col[0] : col[col.length - 1];
  switchQuestion(next);
}

const numOf = (q) => (String(q.num).match(/\d+/) || [''])[0];
function segButtons(mount, opts, cur, onPick) {
  mount.innerHTML = opts.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('');
  mount.querySelectorAll('button').forEach(b => { b.onclick = () => onPick(b.dataset.v); });
}

export function renderPicker() {
  const topics = [...new Set(store.QUESTIONS.map(q => q.topic))];
  const base = (q) => (store.filterDiff === 'all' || q.difficulty === store.filterDiff) && statusOk(q);
  const tm = $('qpTopics');
  tm.innerHTML = [['ALL', 'All topics', store.QUESTIONS.filter(base).length], ...topics.map(t => [t, t, store.QUESTIONS.filter(q => q.topic === t && base(q)).length])]
    .map(([v, l, n]) => `<button data-v="${escHtml(v)}" class="${v === store.filterTopic ? 'on' : ''}">${escHtml(l)} <small>${n}</small></button>`).join('');
  tm.querySelectorAll('button').forEach(b => { b.onclick = () => { store.filterTopic = b.dataset.v; renderPicker(); updateNavText(); }; });

  segButtons($('qpDiff'), [['all', 'Any level'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], store.filterDiff, (v) => {
    store.filterDiff = v; renderPicker(); updateNavText();
  });
  const wrongN = store.QUESTIONS.filter(q => store.progress[q.id] && store.progress[q.id].wrong).length;
  segButtons($('qpStatus'), [['any', 'Any'], ['new', 'Not tried'], ['wrong', `Wrong (${wrongN})`], ['starred', 'Starred']], store.filterStatus, (v) => {
    store.filterStatus = v; renderPicker(); updateNavText();
  });

  const col = collectionIdx();
  $('qpJump').placeholder = `Jump to #  ·  1–${col.length}`;
  const groups = [];
  col.forEach(i => {
    const q = store.QUESTIONS[i], key = q.topic + ' · ' + (q.difficulty || '');
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) groups.push(g = { key, q, items: [] });
    g.items.push(i);
  });
  $('qpList').innerHTML = groups.map(g => `
    <div class="qp-sec">
      <h4>${escHtml(g.q.topic)} ${g.q.difficulty ? `<span class="mut">· ${escHtml(g.q.difficulty[0].toUpperCase() + g.q.difficulty.slice(1))}</span>` : ''}</h4>
      <div class="qp-grid">${g.items.map(i => {
        const q = store.QUESTIONS[i], st = store.progress[q.id] || {};
        const cls = i === store.currentIndex ? 'cur' : st.wrong ? 'bad' : st.solved ? 'ok' : '';
        return `<button class="qtile ${cls}" data-i="${i}" title="${escHtml(q.topic + ' · ' + q.num)}">${numOf(q)}${st.starred ? '<span class="st">★</span>' : ''}</button>`;
      }).join('')}</div>
    </div>`).join('') || '<div class="mut" style="padding:20px 4px">Nothing matches these filters.</div>';
  $('qpList').querySelectorAll('.qtile').forEach(b => {
    b.onclick = () => { closeQPicker(); switchQuestion(Number(b.dataset.i)); };
  });
}

export function openQPicker() {
  emit('menus:close');
  renderPicker();
  $('qPickerBackdrop').classList.add('show');
  const cur = $('qpList').querySelector('.qtile.cur');
  if (cur) cur.scrollIntoView({ block: 'center' });
  if (!store.touchUI) $('qpJump').focus();
}
export function closeQPicker() {
  $('qPickerBackdrop').classList.remove('show');
  $('qpJump').value = '';
}

/* ---- Answer State & Check ---- */
export function paintAnswer() {
  const q = currentQ();
  const st = store.answerState && store.answerState.qid === q.id ? store.answerState : null;
  document.querySelectorAll('#qChoices .choice-chip').forEach(c => {
    c.classList.remove('selected', 'correct', 'wrong');
    const t = c.querySelector('.pick-by'); if (t) t.remove();
  });
  const field = $('gridInField');
  field.classList.remove('correct', 'wrong');
  if (!st) { animateAnswer(); return; }
  const who = st.byPeer !== store.peerId && st.by
    ? `<span class="pick-by" title="${escHtml(st.by)}" style="background:${escHtml(st.color || '#6E5A4C')}">${escHtml(initial(st.by))}</span>`
    : '';
  if (q.type === 'mcq') {
    store.picked = st.pick || null;
    const chip = st.pick && document.querySelector(`#qChoices .choice-chip[data-choice="${st.pick}"]`);
    if (chip) { chip.classList.add(st.result || 'selected'); if (who) chip.insertAdjacentHTML('beforeend', who); }
  } else {
    if (st.byPeer !== store.peerId || document.activeElement !== field) field.value = st.val || '';
    if (st.result) field.classList.add(st.result);
  }
  animateAnswer();
}

export function setAnswer(patch) {
  store.answerState = {
    qid: currentQ().id, byPeer: store.peerId,
    by: ($('roomNameInput') && $('roomNameInput').value) || 'Friend',
    color: store.settings.myColor, ...patch
  };
  paintAnswer();
  emit('answer:state', store.answerState);
}

function recordAnswer(q, correct, shown) {
  const st = { ...(store.progress[q.id] || {}) };
  let kind = null;
  if (correct) {
    st.solved = true;
    if (!store.missedThisVisit) {
      store.streak++;
      kind = st.wrong ? 'comeback' : store.streak >= 3 ? 'streak' : 'correct';
      if (st.wrong) st.wrong = false;
    } else { store.streak = 0; kind = 'gotthere'; }
  } else {
    store.streak = 0;
    if (!store.missedThisVisit) st.wrongCount = (st.wrongCount || 0) + 1;
    st.wrong = true; store.missedThisVisit = true;
    toast('Not yet. Added to the Wrong list.');
  }
  if (kind) emit('celebrate', { kind, who: null, n: store.streak });
  store.progress[q.id] = st;
  localStorage.setItem('sat_wb_progress', JSON.stringify(store.progress));
  updateNavText();
  emit('profile:sync');
  emit('answer:check', { questionId: q.id, shown, correct, kind, streak: store.streak });
}

function updateStarUI() {
  const st = store.progress[currentQ().id] || {};
  const sb = $('starQuestionBtn');
  sb.classList.toggle('on', !!st.starred);
  const lb = sb.querySelector('span'); if (lb) lb.textContent = st.starred ? 'Starred' : 'Star';
}

/* ---- Workspace Persistence (Personal vs Room) ---- */
const pendingSaves = new Map();
let switchSeq = 0;

export function saveWorkspace() {
  if (!store.QUESTIONS.length || currentQ().id === 'empty') return Promise.resolve();
  const key = workspaceKey(currentQ().id);
  const snapshot = {
    objects: store.objects,
    desmosPhotos: store.desmosPhotos,
    boardWidgets: store.boardWidgets,
    customDiagramImg: store.customDiagramImg,
    savedDesmosState: store.desmosCalc ? store.desmosCalc.getState() : store.savedDesmosState
  };
  const p = idbSet(key, snapshot).finally(() => {
    if (pendingSaves.get(key) === p) pendingSaves.delete(key);
  });
  pendingSaves.set(key, p);
  return p;
}

export async function loadWorkspace(seq = switchSeq) {
  const qId = currentQ().id, key = workspaceKey(qId);
  if (pendingSaves.has(key)) await pendingSaves.get(key);
  if (seq !== switchSeq) return;

  let d = await idbGet(key);
  if (seq !== switchSeq) return;
  if (!d && store.activeRoom === 'LOCAL') {
    d = await idbGet('q_' + qId);
    if (seq !== switchSeq) return;
  }
  if (d) {
    store.objects = d.objects || [];
    store.desmosPhotos = d.desmosPhotos || [];
    store.savedDesmosState = d.savedDesmosState || null;
    store.boardWidgets = d.boardWidgets || [];
    store.boardWidgets.forEach(wd => { if (wd.kind === 'desmos') spawnDesmosOnBoard(wd); else renderBoardWidget(wd); });
    if (d.customDiagramImg) {
      store.customDiagramImg = d.customDiagramImg;
      $('qDiagramWrap').style.display = 'flex';
      $('diagramBox').innerHTML = `<img src="${store.customDiagramImg}" style="max-width:460px;max-height:260px;display:block;" />`;
    }
  }
  const localEmpty = !store.objects.length && !store.boardWidgets.length && !store.savedDesmosState;
  if (localEmpty && store.roomCode && store.roomsModule && store.roomsModule.loadRoomBoardIfAvailable) {
    await store.roomsModule.loadRoomBoardIfAvailable(qId);
  }
}

/* ---- Question Switching ---- */
export async function switchQuestion(idx, fromRemote = false, forceReload = false) {
  const seq = ++switchSeq;
  if (store.replay) emit('replay:stop');
  cancelActiveStroke();
  emit('room:flushDb');
  emit('text:commit');
  if (store.hasLoadedCurrentQ && store.QUESTIONS.length && currentQ().id !== 'empty') saveWorkspace();

  store.hasLoadedCurrentQ = false;
  store.currentIndex = store.QUESTIONS.length ? (idx + store.QUESTIONS.length) % store.QUESTIONS.length : 0;
  const q = currentQ();
  store.picked = null;
  store.answerState = null;
  store.customDiagramImg = null;
  store.soloRevealed = false;
  store.missedThisVisit = false;

  $('qMetaLabel').innerHTML = `<span class="topic">${escHtml(q.topic)}</span>${escHtml(q.num)}`;
  $('qNavTopic').textContent = q.topic;
  animateCard();
  updateNavText();
  $('qPrompt').innerHTML = q.prompt;

  const diagWrap = $('qDiagramWrap'), diagBox = $('diagramBox');
  if (q.diagramHtml) { diagWrap.style.display = 'flex'; diagBox.innerHTML = q.diagramHtml; }
  else { diagWrap.style.display = 'none'; diagBox.innerHTML = ''; }

  $('questionCard').classList.toggle('nuet', !!q.photo);
  const choicesEl = $('qChoices'), gridEl = $('qGridIn'), hint = $('qHint');
  if (q.type === 'mcq') {
    choicesEl.style.display = 'grid'; gridEl.style.display = 'none';
    choicesEl.innerHTML = Object.entries(q.choices).map(([k, v]) => `
      <div class="choice-chip" data-choice="${k}">
        <span class="choice-letter-hit" data-pick="${k}">${k}</span>
        <span>${v}</span>
      </div>`).join('');
    choicesEl.querySelectorAll('.choice-letter-hit').forEach(btn => {
      btn.onclick = (e) => { e.stopPropagation(); setAnswer({ pick: btn.dataset.pick, result: null }); };
    });
    if (hint) hint.textContent = 'Tap a letter to pick it. Writing over the options is fine.';
  } else {
    choicesEl.style.display = 'none'; gridEl.style.display = 'flex';
    if (hint) hint.textContent = 'Type the answer, then check. 3/4 and 0.75 both work.';
    $('gridInField').value = '';
  }

  updateStarUI();
  renderMath($('questionCard'));
  renderFormulas();

  document.querySelectorAll('.board-widget').forEach(w => w.remove());
  store.desmosCalc = null;
  closeUndo();
  store.objects = []; store.boardWidgets = []; store.desmosPhotos = []; store.savedDesmosState = null;
  clearSel();
  renderPhotos();
  renderBoard();

  if (!fromRemote || forceReload) await loadWorkspace(seq);
  if (seq !== switchSeq) return;

  store.hasLoadedCurrentQ = true;
  renderPhotos();
  renderBoard();
  if (!fromRemote && !forceReload) emit('board:broadcast', { full: true });
  else emit('board:snapshotSynced');
}

/* ---- Photos Drawer ---- */
export function renderPhotos() {
  $('photoCount').textContent = store.desmosPhotos.length;
  const list = $('photoList'), revBtn = $('revealSoloPhotosBtn');
  const hidden = store.soloMode && !store.soloRevealed && store.desmosPhotos.length > 0;
  revBtn.style.display = hidden ? 'inline-flex' : 'none';
  if (hidden) { list.innerHTML = '<div style="font-size:13px;color:var(--mut);">Hidden (Hide photos ON).</div>'; return; }
  if (!store.desmosPhotos.length) { list.innerHTML = '<div style="font-size:13px;color:var(--mut);">No photos yet. Press Ctrl+V anywhere.</div>'; return; }
  list.innerHTML = '';
  store.desmosPhotos.forEach((p) => {
    const row = document.createElement('div');
    row.style.cssText = 'border:2px solid var(--k);border-radius:14px;padding:8px;display:flex;flex-direction:column;gap:6px;background:#fff;';
    row.innerHTML = `<img src="${p.src}" style="width:100%;max-height:140px;object-fit:contain;background:#fff;cursor:pointer;" title="Click to pin to board" />
      <div style="display:flex;gap:6px;"><button class="tbtn active" data-act="pin" style="flex:1;">+ Pin to Board</button><button class="tbtn bordered" data-act="del">✕</button></div>`;
    row.querySelector('img').onclick = () => pinImageToBoard(p.src);
    row.querySelector('[data-act="pin"]').onclick = () => pinImageToBoard(p.src);
    row.querySelector('[data-act="del"]').onclick = () => {
      store.desmosPhotos = store.desmosPhotos.filter(x => x.id !== p.id);
      renderPhotos(); saveWorkspace();
    };
    list.appendChild(row);
  });
}

export function handlePastedFile(file) {
  const r = new FileReader();
  r.onload = async (ev) => {
    let src = ev.target.result;
    if (store.sb) {
      try {
        const fname = `${currentQ().id}_${Date.now()}.png`;
        const { error } = await store.sb.storage.from('desmos-images').upload(fname, file, { upsert: true });
        if (!error) {
          const { data } = store.sb.storage.from('desmos-images').getPublicUrl(fname);
          if (data && data.publicUrl) src = data.publicUrl;
        } else logError('storage:upload', error);
      } catch (err) { logError('storage:upload', err); }
    }
    if (store.settings.pasteTarget === 'question') {
      store.customDiagramImg = src;
      $('qDiagramWrap').style.display = 'flex';
      $('diagramBox').innerHTML = `<img src="${src}" style="max-width:460px;max-height:260px;display:block;border:1.5px solid var(--k);" />`;
      toast('Custom question image placed');
    } else {
      store.desmosPhotos.push({ id: 'p_' + Date.now(), src });
      store.soloRevealed = true; renderPhotos(); pinImageToBoard(src);
    }
    saveWorkspace();
  };
  r.readAsDataURL(file);
}

/* ---- NUET Photo Bank ---- */
function nuetDb() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('tiramisu_nuet', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function nuetAll() {
  const db = await nuetDb();
  return new Promise(ok => { const r = db.transaction('q').objectStore('q').getAll(); r.onsuccess = () => ok(r.result || []); r.onerror = () => ok([]); });
}
async function nuetPut(rec) {
  const db = await nuetDb();
  return new Promise((ok, no) => { const t = db.transaction('q', 'readwrite'); t.objectStore('q').put(rec); t.oncomplete = () => ok(); t.onerror = () => no(t.error); });
}
async function nuetDel(id) {
  const db = await nuetDb();
  return new Promise(ok => { const t = db.transaction('q', 'readwrite'); t.objectStore('q').delete(id); t.oncomplete = () => ok(); t.onerror = () => ok(); });
}
function nuetToQ(r) {
  return {
    id: r.id, topic: 'NUET · ' + r.section, difficulty: '', num: '#' + r.n,
    prompt: '', photo: true, diagramHtml: `<img class="nuet-photo" src="${r.img}" alt="NUET question ${r.n}">`,
    type: 'mcq', choices: { A: '', B: '', C: '', D: '', E: '' }, answer: r.answer || '', formulas: []
  };
}
export async function loadNuetQuestions() {
  try {
    (await nuetAll()).sort((a, b) => a.n - b.n).forEach(r => {
      if (!store.QUESTIONS.some(q => q.id === r.id)) store.QUESTIONS.push(nuetToQ(r));
    });
  } catch (e) { logError('loadNuetQuestions', e); }
}

async function photoToJpeg(file) {
  const bmp = await createImageBitmap(file), k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

/* ---- Export PNG ---- */
function wrapText(g, text, x, y, maxW, lh) {
  const words = text.split(' '); let line = '';
  for (const w of words) {
    const test = line + w + ' ';
    if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y); line = w + ' '; y += lh; }
    else line = test;
  }
  g.fillText(line, x, y);
}

async function exportPng() {
  const q = currentQ();
  let minX = 0, minY = 0, maxX = 1400, maxY = 950;
  const grow = (x, y, w, h) => {
    if (![x, y, w, h].every(Number.isFinite)) return;
    minX = Math.min(minX, 700 + x - 30); minY = Math.min(minY, 460 + y - 30);
    maxX = Math.max(maxX, 700 + x + w + 30); maxY = Math.max(maxY, 460 + y + h + 30);
  };
  store.boardWidgets.forEach(wd => { if (wd.kind === 'desmos') grow(wd.x, wd.y, wd.w, wd.h); });
  store.objects.forEach(o => { try { const b = getBounds(o); grow(b.x, b.y, b.w, b.h); } catch {} });

  const dw = store.boardWidgets.find(w => w.kind === 'desmos'), headH = 26;
  const desmosImg = (dw && store.desmosCalc) ? await buildDesmosComposite(dw.w, Math.max(80, dw.h - headH), 2) : null;

  const c = document.createElement('canvas'); c.width = Math.ceil(maxX - minX); c.height = Math.ceil(maxY - minY);
  const g = c.getContext('2d'); g.fillStyle = '#FFF9F0'; g.fillRect(0, 0, c.width, c.height);
  g.translate(-minX, -minY);
  g.strokeStyle = '#4A2E1E'; g.lineWidth = 2; g.strokeRect(410, 140, 580, 340);
  g.fillStyle = '#2A1D16'; g.font = `bold 13px ${FONT_FAMILY}`; g.fillText(`${q.topic.toUpperCase()} · ${q.num}`, 430, 165);
  g.font = `15px ${FONT_FAMILY}`;
  const plain = q.prompt.replace(/\$/g, '').replace(/\\overline\{([^}]+)\}/g, '$1')
    .replace(/\\widehat\{([^}]+)\}/g, 'arc $1').replace(/\\angle/g, '∠').replace(/\\circ/g, '°').replace(/<br>/g, ' ');
  wrapText(g, plain, 430, 200, 540, 22);
  g.save(); g.translate(700, 460);
  if (dw && desmosImg) {
    g.fillStyle = '#fff'; g.fillRect(dw.x, dw.y, dw.w, dw.h);
    g.drawImage(desmosImg, dw.x, dw.y + headH, dw.w, dw.h - headH);
    g.fillStyle = '#FFF9F0'; g.fillRect(dw.x, dw.y, dw.w, headH);
    g.fillStyle = '#2A1D16'; g.font = `800 11px ${FONT_FAMILY}`; g.fillText('📈 Desmos', dw.x + 8, dw.y + 17);
    g.strokeStyle = '#4A2E1E'; g.lineWidth = 1.5; g.strokeRect(dw.x, dw.y, dw.w, dw.h);
  }
  renderBoard(g, true);
  g.restore();
  const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = `tiramisu-${q.id}.png`; a.click();
  toast('Exported PNG');
}

export function initQuestions() {
  on('board:save', () => saveWorkspace());

  $('prevQBtn').onclick = () => stepCollection(-1);
  $('nextQBtn').onclick = () => stepCollection(1);
  $('openQuestionsBtn').onclick = () => $('qPickerBackdrop').classList.contains('show') ? closeQPicker() : openQPicker();
  $('qpClose').onclick = closeQPicker;
  $('qPickerBackdrop').onclick = (e) => { if (e.target.id === 'qPickerBackdrop') closeQPicker(); };
  $('qpJump').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeQPicker(); return; }
    if (e.key !== 'Enter') return;
    const col = collectionIdx(), n = parseInt($('qpJump').value, 10);
    if (!(n >= 1 && n <= col.length)) { toast(`Pick a number from 1 to ${col.length}`); return; }
    closeQPicker(); switchQuestion(col[n - 1]);
  });
  $('qpRandom').onclick = () => {
    const col = collectionIdx().filter(i => i !== store.currentIndex);
    if (!col.length) return;
    closeQPicker(); switchQuestion(col[Math.floor(Math.random() * col.length)]);
  };

  $('starQuestionBtn').onclick = () => {
    const id = currentQ().id;
    store.progress[id] = { ...(store.progress[id] || {}), starred: !(store.progress[id] && store.progress[id].starred) };
    localStorage.setItem('sat_wb_progress', JSON.stringify(store.progress));
    updateStarUI(); updateNavText(); emit('profile:sync');
  };

  let gridSendTimer = null;
  $('gridInField').addEventListener('input', (e) => {
    clearTimeout(gridSendTimer);
    const val = e.target.value;
    gridSendTimer = setTimeout(() => setAnswer({ val, result: null }), 300);
  });

  $('checkStatusChip').onclick = () => {
    const q = currentQ();
    if (q.type === 'mcq') {
      if (!store.picked) { toast('Pick an answer first: tap its letter'); return; }
      if (!q.answer) { toast('No answer key saved for this one'); return; }
      const ok = store.picked === q.answer;
      setAnswer({ pick: store.picked, result: ok ? 'correct' : 'wrong' });
      recordAnswer(q, ok, store.picked);
    } else {
      const val = $('gridInField').value.trim();
      if (!val) return;
      const evalNum = (s) => s.includes('/') ? (Number(s.split('/')[0]) / Number(s.split('/')[1])) : Number(s);
      const ok = Math.abs(evalNum(val) - evalNum(String(q.answer))) < 0.001;
      clearTimeout(gridSendTimer);
      setAnswer({ val, result: ok ? 'correct' : 'wrong' });
      recordAnswer(q, ok, val);
    }
  };

  // Copy question figure onto open space on the board
  $('diagCopyBtn').onclick = () => {
    const box = $('diagramBox'), img = box.querySelector('img'), svg = box.querySelector('svg');
    const place = (src, w0, h0) => {
      const w = Math.min(520, w0 * 1.6), h = w * (h0 / w0), pos = findOpenSpot(w, h);
      pushUndo();
      const id = newId();
      store.objects.push({ id, own: store.clientId, type: 'image', src, x: pos.x, y: pos.y, w, h });
      clearSel(); store.selectedId = id; setTool('select'); renderBoard(); saveWorkspace(); emit('board:broadcast');
      toast('Figure copied — drag to move, corner to resize');
    };
    if (img) { const im = new Image(); im.onload = () => place(img.src, im.width || 300, im.height || 200); im.src = img.src; return; }
    if (!svg) { toast('This question has no figure'); return; }
    const cl = svg.cloneNode(true);
    const vb = svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width ? svg.viewBox.baseVal : null;
    const w0 = svg.width.baseVal.value || (vb && vb.width) || 300, h0 = svg.height.baseVal.value || (vb && vb.height) || 200;
    cl.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); cl.setAttribute('width', w0 * 3); cl.setAttribute('height', h0 * 3);
    if (!cl.getAttribute('viewBox')) cl.setAttribute('viewBox', `0 0 ${w0} ${h0}`);
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(cl));
    const im = new Image();
    im.onload = () => {
      const cv = document.createElement('canvas'); cv.width = w0 * 3; cv.height = h0 * 3;
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
      let src; try { src = cv.toDataURL('image/png'); } catch { src = url; }
      place(src, w0, h0);
    };
    im.onerror = () => toast('Could not copy this figure');
    im.src = url;
  };

  // Photos drawer
  $('soloModeBtn').onclick = () => {
    store.soloMode = !store.soloMode; store.soloRevealed = false;
    $('soloState').textContent = store.soloMode ? 'ON' : 'OFF';
    $('soloModeBtn').classList.toggle('active', store.soloMode);
    renderPhotos();
  };
  $('revealSoloPhotosBtn').onclick = () => { store.soloRevealed = true; renderPhotos(); };
  $('uploadPhotoBtn').onclick = () => $('uploadPhotoInput').click();
  $('uploadPhotoInput').onchange = (e) => { Array.from(e.target.files).forEach(handlePastedFile); e.target.value = ''; };

  // Pack export / import & PNG
  $('exportPngBtn').onclick = exportPng;
  $('exportBtn').onclick = () => {
    const pack = {
      v: 4, questionId: currentQ().id, objects: store.objects,
      desmosPhotos: store.desmosPhotos, boardWidgets: store.boardWidgets,
      savedDesmosState: store.desmosCalc ? store.desmosCalc.getState() : store.savedDesmosState
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(pack)], { type: 'application/json' }));
    a.download = `tiramisu-${currentQ().id}.json`; a.click(); toast('Pack exported');
  };
  $('importBtn').onclick = () => $('importInput').click();
  $('importInput').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = async (ev) => {
      try {
        const d = JSON.parse(ev.target.result);
        document.querySelectorAll('.board-widget').forEach(w => w.remove());
        store.objects = d.objects || []; store.desmosPhotos = d.desmosPhotos || [];
        store.savedDesmosState = d.savedDesmosState || null; store.boardWidgets = d.boardWidgets || [];
        store.boardWidgets.forEach(wd => { if (wd.kind === 'desmos') spawnDesmosOnBoard(wd); else renderBoardWidget(wd); });
        renderPhotos(); renderBoard(); await saveWorkspace(); toast('Pack imported');
      } catch (err) { logError('importPack', err); toast('Bad pack file'); }
    };
    r.readAsText(f); e.target.value = '';
  };

  // NUET photo bank modal
  const nuetUI = { queue: [], i: 0, added: [] };
  function nuetRender() {
    const m = $('nuetModal'), q = nuetUI.queue, cur = q[nuetUI.i];
    $('nuetPick').style.display = cur ? 'none' : '';
    $('nuetStep').style.display = cur ? '' : 'none';
    $('nuetDelBtn').style.display = currentQ().photo ? '' : 'none';
    if (cur) { $('nuetImg').src = cur.url; $('nuetCount').textContent = `Photo ${nuetUI.i + 1} of ${q.length} · which letter is correct?`; }
  }
  async function nuetAnswer(letter) {
    const cur = nuetUI.queue[nuetUI.i]; if (!cur) return;
    const all = await nuetAll(), n = all.reduce((m, r) => Math.max(m, r.n || 0), 0) + 1;
    const rec = {
      id: 'nuet_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      n, section: $('nuetSection').value, answer: letter, img: await photoToJpeg(cur.file), added: Date.now()
    };
    try { await nuetPut(rec); } catch (err) { logError('nuetPut', err); toast('Could not save: storage is full'); return; }
    store.QUESTIONS.push(nuetToQ(rec)); nuetUI.added.push(rec.id);
    URL.revokeObjectURL(cur.url); nuetUI.i++;
    if (nuetUI.i >= nuetUI.queue.length) nuetFinish(); else nuetRender();
  }
  function nuetFinish() {
    const n = nuetUI.added.length, first = nuetUI.added[0];
    nuetUI.queue = []; nuetUI.i = 0; nuetUI.added = [];
    $('nuetModal').classList.remove('show');
    if (n) {
      toast(`Added ${n} NUET question${n > 1 ? 's' : ''}`);
      const idx = store.QUESTIONS.findIndex(q => q.id === first);
      if (idx > -1) switchQuestion(idx);
    }
  }
  function nuetAddFiles(files) {
    const imgs = [...files].filter(f => f.type.startsWith('image/'));
    imgs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    imgs.forEach(f => nuetUI.queue.push({ file: f, url: URL.createObjectURL(f) }));
    nuetRender();
  }
  $('openNuetBtn').onclick = () => { emit('menus:close'); $('nuetModal').classList.add('show'); nuetRender(); };
  $('nuetClose').onclick = nuetFinish;
  $('nuetFiles').onchange = (e) => { nuetAddFiles(e.target.files); e.target.value = ''; };
  document.querySelectorAll('#nuetModal [data-ans]').forEach(b => { b.onclick = () => nuetAnswer(b.dataset.ans); });
  $('nuetSkip').onclick = () => {
    const c = nuetUI.queue[nuetUI.i]; if (c) URL.revokeObjectURL(c.url);
    nuetUI.i++; if (nuetUI.i >= nuetUI.queue.length) nuetFinish(); else nuetRender();
  };
  $('nuetDelBtn').onclick = async () => {
    const q = currentQ();
    if (!q.photo || !confirm('Delete this NUET question from this device? This cannot be undone.')) return;
    await nuetDel(q.id);
    const idx = store.QUESTIONS.findIndex(x => x.id === q.id);
    if (idx > -1) store.QUESTIONS.splice(idx, 1);
    $('nuetModal').classList.remove('show');
    switchQuestion(Math.max(0, idx - 1));
    toast('Deleted');
  };
  document.addEventListener('paste', (e) => {
    if (!$('nuetModal').classList.contains('show')) return;
    const fs = [...((e.clipboardData && e.clipboardData.files) || [])];
    if (fs.length) { e.preventDefault(); e.stopPropagation(); nuetAddFiles(fs); }
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!$('nuetModal').classList.contains('show') || !nuetUI.queue[nuetUI.i] || e.target.tagName === 'SELECT') return;
    const map = { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'E' };
    const L = map[e.key.toLowerCase()];
    if (L) { e.preventDefault(); e.stopPropagation(); nuetAnswer(L); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); $('nuetSkip').click(); }
  }, true);
  $('nuetModal').addEventListener('dragover', (e) => e.preventDefault());
  $('nuetModal').addEventListener('drop', (e) => { e.preventDefault(); nuetAddFiles(e.dataTransfer.files); });
}