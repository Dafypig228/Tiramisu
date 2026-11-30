import { store, FONT_FAMILY, isMine, myName, toast } from './state.js';
import { textBlock } from './math_text.js';

export const vsub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const vadd = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const vmul = (a, k) => ({ x: a.x * k, y: a.y * k });
export const vlen = (a) => Math.hypot(a.x, a.y);
export const vdist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const vrot = (a, t) => ({ x: a.x * Math.cos(t) - a.y * Math.sin(t), y: a.x * Math.sin(t) + a.y * Math.cos(t) });

export function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function getBounds(o) {
  if (o.type === 'pin') { const r = 15 / store.cam.z; return { x: o.x - r, y: o.y - r, w: 2 * r, h: 2 * r }; }
  if (o.type === 'stroke') {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of o.points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
    return { x: minX - 5, y: minY - 5, w: Math.max(14, maxX - minX + 10), h: Math.max(14, maxY - minY + 10) };
  }
  if (o.type === 'text') { const tb = textBlock(o.text, o.fontSize || 19); return { x: o.x, y: o.y, w: tb.w, h: tb.h }; }
  if (o.type === 'gpt') return { x: o.x - 6, y: o.y - 6, w: 12, h: 12 };
  const w = o.w || 0, h = o.h || 0;
  return { x: Math.min(o.x, o.x + w), y: Math.min(o.y, o.y + h), w: Math.abs(w), h: Math.abs(h) };
}

/* ---- Coordinate Grid ---- */
export function gridGeom(o) {
  const b = getBounds(o), u = o.u || 30;
  return { b, u, ox: b.x + b.w / 2, oy: b.y + b.h / 2, nx: Math.floor(b.w / 2 / u), ny: Math.floor(b.h / 2 / u) };
}

export function drawGrid(o, c) {
  const { b, u, ox, oy, nx, ny } = gridGeom(o);
  c.save();
  c.fillStyle = 'rgba(255,255,255,0.92)'; c.fillRect(b.x, b.y, b.w, b.h);
  c.strokeStyle = '#E8DFD3'; c.lineWidth = 1;
  c.beginPath();
  for (let i = -nx; i <= nx; i++) { const x = ox + i * u; c.moveTo(x, b.y); c.lineTo(x, b.y + b.h); }
  for (let j = -ny; j <= ny; j++) { const y = oy + j * u; c.moveTo(b.x, y); c.lineTo(b.x + b.w, y); }
  c.stroke();
  c.strokeStyle = '#C9B7A4'; c.strokeRect(b.x, b.y, b.w, b.h);
  c.strokeStyle = '#4A2E1E'; c.fillStyle = '#4A2E1E'; c.lineWidth = 1.6;
  c.beginPath(); c.moveTo(b.x + 2, oy); c.lineTo(b.x + b.w - 2, oy); c.moveTo(ox, b.y + b.h - 2); c.lineTo(ox, b.y + 2); c.stroke();
  const ah = 7;
  c.beginPath(); c.moveTo(b.x + b.w - 2, oy); c.lineTo(b.x + b.w - 2 - ah, oy - ah * 0.6); c.lineTo(b.x + b.w - 2 - ah, oy + ah * 0.6); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(ox, b.y + 2); c.lineTo(ox - ah * 0.6, b.y + 2 + ah); c.lineTo(ox + ah * 0.6, b.y + 2 + ah); c.closePath(); c.fill();

  const fs = Math.max(8, Math.min(13, u * 0.4)), step = u < 13 ? 5 : u < 22 ? 2 : 1;
  c.font = `600 ${fs}px ${FONT_FAMILY}`; c.fillStyle = '#6E5A4C';
  c.textAlign = 'center'; c.textBaseline = 'top';
  for (let i = -nx + 1; i < nx; i++) if (i && i % step === 0) { c.fillText(String(i).replace('-', '−'), ox + i * u, oy + 3); c.fillRect(ox + i * u - 0.6, oy - 3, 1.2, 6); }
  c.textAlign = 'right'; c.textBaseline = 'middle';
  for (let j = -ny + 1; j < ny; j++) if (j && j % step === 0) { c.fillText(String(j).replace('-', '−'), ox - 5, oy - j * u); c.fillRect(ox - 3, oy - j * u - 0.6, 6, 1.2); }
  c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillStyle = '#2A1D16'; c.font = `italic 700 ${fs + 2}px ${FONT_FAMILY}`;
  c.fillText('x', b.x + b.w - fs - 4, oy - 7); c.fillText('y', ox + 7, b.y + fs + 6);
  c.restore();
}

export function gridAt(pt) {
  for (let i = store.objects.length - 1; i >= 0; i--) {
    const o = store.objects[i]; if (o.type !== 'grid') continue;
    const b = getBounds(o);
    if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) return o;
  }
  return null;
}

export function snapToGrid(pt) {
  const g = gridAt(pt); if (!g) return null;
  const { u, ox, oy } = gridGeom(g), gx = Math.round((pt.x - ox) / u), gy = Math.round((oy - pt.y) / u);
  return { x: ox + gx * u, y: oy - gy * u, gx, gy };
}

export function drawGridPoint(o, c) {
  c.save(); c.fillStyle = o.color || '#2A1D16';
  c.beginPath(); c.arc(o.x, o.y, 4.2, 0, Math.PI * 2); c.fill();
  const label = `(${String(o.gx).replace('-', '−')}, ${String(o.gy).replace('-', '−')})`;
  c.font = `700 12px ${FONT_FAMILY}`; c.textBaseline = 'bottom';
  c.lineWidth = 3.5; c.strokeStyle = 'rgba(255,249,240,0.95)'; c.lineJoin = 'round';
  c.strokeText(label, o.x + 6, o.y - 5); c.fillText(label, o.x + 6, o.y - 5);
  c.restore();
}

/* ---- Smart Shape Snap (ShortStraw + Magnets) ---- */
const SNAP_ANG = 7 * Math.PI / 180;
const angAt = (prev, v, next) => {
  const a = vsub(prev, v), b = vsub(next, v);
  return Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / ((vlen(a) * vlen(b)) || 1))));
};
const dirDiff = (a, b) => {
  const d = Math.abs(Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x)) % Math.PI;
  return Math.min(d, Math.PI - d);
};
const axisTurn = (v) => {
  const t = Math.atan2(v.y, v.x), q = Math.round(t / (Math.PI / 2)) * (Math.PI / 2);
  return Math.abs(t - q) < 5 * Math.PI / 180 ? q - t : 0;
};
const centroid = (vs) => vmul(vs.reduce((s, v) => vadd(s, v), { x: 0, y: 0 }), 1 / vs.length);
const rotAll = (vs, t) => { if (!t) return vs; const c = centroid(vs); return vs.map(v => vadd(c, vrot(vsub(v, c), t))); };

function resample(pts, n, closed) {
  const P = closed ? [...pts, pts[0]] : pts; let total = 0;
  for (let i = 1; i < P.length; i++) total += vdist(P[i], P[i - 1]);
  const S = total / (closed ? n : n - 1); if (!S) return null;
  const out = [{ ...P[0] }]; let acc = 0, prev = P[0];
  for (let i = 1; i < P.length && out.length < n; i++) {
    let cur = P[i], d = vdist(prev, cur);
    while (acc + d >= S && out.length < n) {
      const t = (S - acc) / d, q = { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t };
      out.push(q); prev = q; d = vdist(prev, cur); acc = 0;
    }
    acc += d; prev = cur;
  }
  while (out.length < n) out.push({ ...P[P.length - 1] });
  return out;
}

function findCorners(R, closed) {
  const n = R.length, W = 3, at = (i) => R[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  const straw = R.map((_, i) => vdist(at(i - W), at(i + W)));
  const sorted = [...straw].sort((a, b) => a - b), thr = sorted[Math.floor(n / 2)] * 0.92;
  let cs = [];
  for (let i = closed ? 0 : W; i < (closed ? n : n - W); i++) {
    if (straw[i] >= thr) continue;
    let best = i;
    while (i < (closed ? n : n - W) && straw[i] < thr) { if (straw[i] < straw[best]) best = i; i++; }
    cs.push(best);
  }
  if (closed && cs.length > 1 && cs[0] + n - cs[cs.length - 1] < W * 2) {
    const a = cs[0], b = cs.pop();
    cs[0] = straw[a] < straw[b] ? a : b;
  }
  if (!closed) cs = [0, ...cs.filter(i => i > 2 && i < n - 3), n - 1];
  let changed = true;
  while (changed && cs.length > (closed ? 3 : 2)) {
    changed = false;
    for (let k = 0; k < cs.length; k++) {
      if (!closed && (k === 0 || k === cs.length - 1)) continue;
      const pv = R[cs[(k - 1 + cs.length) % cs.length]], v = R[cs[k]], nx = R[cs[(k + 1) % cs.length]];
      if (angAt(pv, v, nx) > 150 * Math.PI / 180) { cs.splice(k, 1); changed = true; break; }
    }
  }
  return cs;
}

function straightRatio(R, i, k, closed) {
  const n = R.length; let len = 0, a = i;
  while (a !== k) { const b = closed ? (a + 1) % n : a + 1; len += vdist(R[a], R[b]); a = b; if (!closed && a >= n - 1 && a !== k) break; }
  return len / (vdist(R[i], R[k]) || 1);
}

export function polyWorld(o) { return (o.vs || []).map(([u, v]) => ({ x: o.x + u * o.w, y: o.y + v * o.h })); }

function snapMagnets(excludeId) {
  const out = [];
  for (const o of store.objects) {
    if (!o || o.id === excludeId) continue;
    if (o.type === 'line' || o.type === 'arrow') out.push({ x: o.x, y: o.y }, { x: o.x + o.w, y: o.y + o.h });
    else if (o.type === 'poly') polyWorld(o).forEach(v => out.push(v));
    else if (o.type === 'circle') { const b = getBounds(o); out.push({ x: b.x + b.w / 2, y: b.y + b.h / 2 }); }
    else if (o.type === 'rightTriangle') { const b = getBounds(o); out.push({ x: b.x, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }); }
    else if (o.type === 'isoTriangle') { const b = getBounds(o); out.push({ x: b.x + b.w / 2, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }); }
    else if (o.type === 'gpt') out.push({ x: o.x, y: o.y });
  }
  return out;
}

function nearestMagnet(p, mags, tol) {
  let best = null, bd = tol;
  for (const m of mags) { const d = vdist(p, m); if (d < bd) { bd = d; best = m; } }
  return best;
}

function stickVertices(vs, excludeId) {
  const g = vs.map(v => snapToGrid(v));
  if (g.every(Boolean)) return g.map(q => ({ x: q.x, y: q.y }));
  const mags = snapMagnets(excludeId), tol = 18 / store.cam.z; let best = null;
  for (const v of vs) {
    const m = nearestMagnet(v, mags, tol);
    if (m && (!best || vdist(v, m) < best.d)) best = { d: vdist(v, m), dx: m.x - v.x, dy: m.y - v.y };
  }
  return best ? vs.map(v => ({ x: v.x + best.dx, y: v.y + best.dy })) : vs;
}

function regularTriangle(vs) {
  vs = rotAll(vs, (() => { for (let i = 0; i < 3; i++) { const t = axisTurn(vsub(vs[(i + 1) % 3], vs[i])); if (t) return t; } return 0; })());
  const right = [];
  for (let i = 0; i < 3; i++) {
    const A = vs[(i + 2) % 3], B = vs[i], C = vs[(i + 1) % 3];
    if (Math.abs(angAt(A, B, C) - Math.PI / 2) < SNAP_ANG) {
      const M = vmul(vadd(A, C), 0.5), r = vdist(A, C) / 2, d = vsub(B, M), L = vlen(d) || 1;
      vs[i] = vadd(M, vmul(d, r / L)); right.push(i); break;
    }
  }
  const side = (i) => vdist(vs[(i + 1) % 3], vs[(i + 2) % 3]);
  const s = [side(0), side(1), side(2)], close = (a, b) => Math.abs(a - b) / Math.max(a, b) < 0.06;
  if (!right.length && close(s[0], s[1]) && close(s[1], s[2])) {
    let base = 0, flat = Infinity;
    for (let i = 0; i < 3; i++) {
      const e = vsub(vs[(i + 2) % 3], vs[(i + 1) % 3]), f = Math.abs(Math.atan2(e.y, e.x)) % Math.PI, ff = Math.min(f, Math.PI - f);
      if (ff < flat) { flat = ff; base = i; }
    }
    const P = vs[(base + 1) % 3], Q = vs[(base + 2) % 3], M = vmul(vadd(P, Q), 0.5), e = vsub(Q, P), nrm = { x: -e.y, y: e.x };
    const sign = Math.sign((vs[base].x - M.x) * nrm.x + (vs[base].y - M.y) * nrm.y) || 1;
    vs[base] = vadd(M, vmul(nrm, sign * Math.sqrt(3) / 2));
  } else {
    for (let i = 0; i < 3; i++) {
      if (close(s[(i + 1) % 3], s[(i + 2) % 3])) {
        if (right.length && right[0] !== i) continue;
        const P = vs[(i + 1) % 3], Q = vs[(i + 2) % 3], M = vmul(vadd(P, Q), 0.5), e = vsub(Q, P), L = vlen(e) || 1, nrm = { x: -e.y / L, y: e.x / L };
        const h = (vs[i].x - M.x) * nrm.x + (vs[i].y - M.y) * nrm.y;
        vs[i] = vadd(M, vmul(nrm, right.length ? Math.sign(h) * L / 2 : h));
        break;
      }
    }
  }
  return { vs, right };
}

function regularQuad(vs) {
  const e = [0, 1, 2, 3].map(i => vsub(vs[(i + 1) % 4], vs[i])), c = centroid(vs);
  const angs = [0, 1, 2, 3].map(i => angAt(vs[(i + 3) % 4], vs[i], vs[(i + 1) % 4]));
  const near = (a, b, tol) => Math.abs(a - b) / Math.max(a, b) < tol;
  const par02 = dirDiff(e[0], e[2]) < SNAP_ANG * 1.3, par13 = dirDiff(e[1], e[3]) < SNAP_ANG * 1.3;
  if (angs.every(a => Math.abs(a - Math.PI / 2) < SNAP_ANG * 1.6)) {
    const u = vmul(vsub(e[0], e[2]), 0.5);
    let t = Math.atan2(u.y, u.x); t += axisTurn(u);
    let w = (vlen(e[0]) + vlen(e[2])) / 2, h = (vlen(e[1]) + vlen(e[3])) / 2;
    if (near(w, h, 0.08)) w = h = (w + h) / 2;
    const ux = { x: Math.cos(t), y: Math.sin(t) }, uy0 = { x: -ux.y, y: ux.x };
    const turn = Math.sign(e[0].x * e[1].y - e[0].y * e[1].x) || 1, uy = vmul(uy0, turn);
    const v0 = vsub(vsub(c, vmul(ux, w / 2)), vmul(uy, h / 2));
    return { vs: [v0, vadd(v0, vmul(ux, w)), vadd(vadd(v0, vmul(ux, w)), vmul(uy, h)), vadd(v0, vmul(uy, h))], right: [] };
  }
  if (par02 && par13) {
    let a = vmul(vsub(e[0], e[2]), 0.5), b = vmul(vsub(e[1], e[3]), 0.5);
    if (near(vlen(a), vlen(b), 0.08)) { const L = (vlen(a) + vlen(b)) / 2; a = vmul(a, L / vlen(a)); b = vmul(b, L / vlen(b)); }
    const t = axisTurn(a) || axisTurn(b); a = vrot(a, t); b = vrot(b, t);
    const v0 = vsub(c, vmul(vadd(a, b), 0.5));
    return { vs: [v0, vadd(v0, a), vadd(vadd(v0, a), b), vadd(v0, b)], right: [] };
  }
  if (par02 || par13) {
    const k = par02 ? 0 : 1, A = vs[k], B = vs[k + 1], C = vs[k + 2], D = vs[(k + 3) % 4];
    let d = vsub(vsub(B, A), vsub(D, C)); d = vmul(d, 1 / (vlen(d) || 1)); d = vrot(d, axisTurn(d));
    const m1 = vmul(vadd(A, B), 0.5), m2 = vmul(vadd(C, D), 0.5), L1 = vdist(A, B), L2 = vdist(C, D);
    const n = { x: -d.y, y: d.x }, gap = (m2.x - m1.x) * n.x + (m2.y - m1.y) * n.y;
    let shift = (m2.x - m1.x) * d.x + (m2.y - m1.y) * d.y;
    const A2 = vsub(m1, vmul(d, L1 / 2)), B2 = vadd(m1, vmul(d, L1 / 2)), right = [];
    if (near(vdist(A, D), vdist(B, C), 0.08)) shift = 0;
    let D2 = vadd(vadd(m1, vmul(n, gap)), vmul(d, shift - L2 / 2)), C2 = vadd(vadd(m1, vmul(n, gap)), vmul(d, shift + L2 / 2));
    if (Math.abs(angAt(B2, A2, D2) - Math.PI / 2) < SNAP_ANG) {
      const off = (A2.x - D2.x) * d.x + (A2.y - D2.y) * d.y; D2 = vadd(D2, vmul(d, off)); C2 = vadd(C2, vmul(d, off)); right.push(0, 3);
    } else if (Math.abs(angAt(A2, B2, C2) - Math.PI / 2) < SNAP_ANG) {
      const off = (B2.x - C2.x) * d.x + (B2.y - C2.y) * d.y; D2 = vadd(D2, vmul(d, off)); C2 = vadd(C2, vmul(d, off)); right.push(1, 2);
    }
    const out = [A2, B2, C2, D2], shiftIdx = (i) => (i + k) % 4, res = [];
    for (let i = 0; i < 4; i++) res[shiftIdx(i)] = out[i];
    return { vs: res, right: right.map(shiftIdx) };
  }
  return { vs: rotAll(vs, axisTurn(e[0]) || axisTurn(e[1]) || axisTurn(e[2]) || axisTurn(e[3])), right: [] };
}

function makePoly(stroke, vs, closed, right) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const v of vs) { minX = Math.min(minX, v.x); minY = Math.min(minY, v.y); maxX = Math.max(maxX, v.x); maxY = Math.max(maxY, v.y); }
  const w = Math.max(1e-3, maxX - minX), h = Math.max(1e-3, maxY - minY);
  return {
    id: stroke.id, own: stroke.own, type: 'poly', closed, right: right || [],
    x: minX, y: minY, w, h, vs: vs.map(v => [(v.x - minX) / w, (v.y - minY) / h]),
    color: stroke.color, width: stroke.width
  };
}

export function drawPoly(o, c) {
  const V = polyWorld(o); if (V.length < 2) return;
  c.strokeStyle = o.color; c.lineWidth = o.width || 2.5; c.lineJoin = 'round'; c.lineCap = 'round';
  c.beginPath(); c.moveTo(V[0].x, V[0].y);
  for (let i = 1; i < V.length; i++) c.lineTo(V[i].x, V[i].y);
  if (o.closed) c.closePath();
  c.stroke();
  for (const i of (o.right || [])) {
    const n = V.length, B = V[i], A = V[(i - 1 + n) % n], C = V[(i + 1) % n];
    if (!o.closed && (i === 0 || i === n - 1)) continue;
    const s = Math.min(14, vdist(A, B) * 0.22, vdist(B, C) * 0.22);
    const ua = vmul(vsub(A, B), 1 / (vdist(A, B) || 1)), uc = vmul(vsub(C, B), 1 / (vdist(C, B) || 1));
    const p1 = vadd(B, vmul(ua, s)), p3 = vadd(B, vmul(uc, s)), p2 = vadd(p1, vmul(uc, s));
    c.save(); c.lineWidth = Math.max(1.4, (o.width || 2.5) * 0.6);
    c.beginPath(); c.moveTo(p1.x, p1.y); c.lineTo(p2.x, p2.y); c.lineTo(p3.x, p3.y); c.stroke(); c.restore();
  }
}

export function trySnap(stroke) {
  const pts = stroke.points; if (!pts || pts.length < 6) return null;
  const f = pts[0], l = pts[pts.length - 1];
  let len = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) len += vdist(pts[i], pts[i - 1]);
    minX = Math.min(minX, pts[i].x); minY = Math.min(minY, pts[i].y);
    maxX = Math.max(maxX, pts[i].x); maxY = Math.max(maxY, pts[i].y);
  }
  const direct = vdist(f, l), bw = maxX - minX, bh = maxY - minY, diag = Math.hypot(bw, bh);
  const base = { id: stroke.id, own: stroke.own, color: stroke.color, width: stroke.width };
  if (direct > 25 && len / direct < 1.12) {
    const mags = snapMagnets(stroke.id), tol = 18 / store.cam.z;
    const a = nearestMagnet(f, mags, tol) || snapToGrid(f) || f;
    let z = nearestMagnet(l, mags, tol) || snapToGrid(l) || l;
    const zm = nearestMagnet(l, mags, tol) || snapToGrid(l);
    if (!zm) {
      const v = vsub(z, a), t = Math.atan2(v.y, v.x), q = Math.round(t / (Math.PI / 4)) * (Math.PI / 4);
      if (Math.abs(t - q) < 4 * Math.PI / 180) z = vadd(a, vrot(v, q - t));
    }
    return { ...base, type: 'line', x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y, dashed: false };
  }
  if (diag * store.cam.z < 40) return null;
  const closed = direct < Math.max(bw, bh) * 0.3;
  const R0 = resample(pts, 64, closed); if (!R0) return null;
  const R = R0.map((p, i) => {
    const n = R0.length, a = R0[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], c = R0[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    return (!closed && (i === 0 || i === n - 1)) ? p : { x: (a.x + 2 * p.x + c.x) / 4, y: (a.y + 2 * p.y + c.y) / 4 };
  });
  const cs = findCorners(R, closed);
  if (closed && cs.length <= 2 && bw > 24 && bh > 24) {
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, rx = bw / 2, ry = bh / 2;
    let err = 0;
    for (const p of R) err += Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1);
    if (err / R.length < 0.13) {
      let C = { x: cx, y: cy };
      const m = nearestMagnet(C, snapMagnets(stroke.id), 18 / store.cam.z) || snapToGrid(C);
      if (m) C = { x: m.x, y: m.y };
      let w = bw, h = bh;
      if (Math.abs(bw - bh) < Math.max(bw, bh) * 0.15) w = h = (bw + bh) / 2;
      return { ...base, type: 'circle', x: C.x - w / 2, y: C.y - h / 2, w, h };
    }
  }
  const idx = cs;
  if (closed && idx.length < 3) return null;
  for (let k = 0; k < idx.length - (closed ? 0 : 1); k++) if (straightRatio(R, idx[k], idx[(k + 1) % idx.length], closed) > 1.13) return null;
  let vs = idx.map(i => ({ ...R[i] })), right = [];
  if (!closed) {
    if (vs.length < 3 || vs.length > 6 || diag * store.cam.z < 80) return null;
    for (let i = 1; i < vs.length; i++) if (vdist(vs[i], vs[i - 1]) * store.cam.z < 30) return null;
    for (let i = 1; i < vs.length; i++) {
      const v = vsub(vs[i], vs[i - 1]), t = Math.atan2(v.y, v.x), q = Math.round(t / (Math.PI / 4)) * (Math.PI / 4);
      if (Math.abs(t - q) < 5 * Math.PI / 180) {
        const nv = vadd(vs[i - 1], vrot(v, q - t)), dx = nv.x - vs[i].x, dy = nv.y - vs[i].y;
        for (let k = i; k < vs.length; k++) vs[k] = { x: vs[k].x + dx, y: vs[k].y + dy };
      }
    }
    for (let i = 1; i < vs.length - 1; i++) if (Math.abs(angAt(vs[i - 1], vs[i], vs[i + 1]) - Math.PI / 2) < SNAP_ANG) right.push(i);
    vs = stickVertices(vs.map(v => nearestMagnet(v, snapMagnets(stroke.id), 18 / store.cam.z) || v), stroke.id);
    return makePoly(stroke, vs, false, right);
  }
  if (vs.length === 3) ({ vs, right } = regularTriangle(vs));
  else if (vs.length === 4) ({ vs, right } = regularQuad(vs));
  else if (vs.length > 8) return null;
  return makePoly(stroke, stickVertices(vs, stroke.id), true, right);
}

/* ---- Scribble to Erase ---- */
export function scribbleTargets(s) {
  const P = s.points; if (!P || P.length < 12) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, L = 0;
  P.forEach((p, i) => {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    if (i) L += Math.hypot(p.x - P[i - 1].x, p.y - P[i - 1].y);
  });
  const w = x1 - x0, h = y1 - y0, ext = Math.max(w, h);
  if (ext < 18 / store.cam.z || L < 3.2 * ext) return null;
  const ax = w >= h ? 'x' : 'y', span = ax === 'x' ? w : h, minLeg = span * 0.25;
  let flips = 0, dir = 0, legStart = P[0][ax];
  for (let i = 1; i < P.length; i++) {
    const d = Math.sign(P[i][ax] - P[i - 1][ax]); if (!d) continue;
    if (dir && d !== dir && Math.abs(P[i - 1][ax] - legStart) > minLeg) { flips++; legStart = P[i - 1][ax]; }
    if (!dir || d !== dir) dir = d;
  }
  if (flips < 5) return null;
  const pad = (s.width || 3) * 1.5, bx0 = x0 - pad, by0 = y0 - pad, bx1 = x1 + pad, by1 = y1 + pad;
  const inBox = (p) => p.x >= bx0 && p.x <= bx1 && p.y >= by0 && p.y <= by1;
  return store.objects.filter(o => {
    if (o === s || o.id === s.id || ['pin', 'grid', 'image'].includes(o.type)) return false;
    if (o.type === 'stroke') { const pts = o.points || []; return pts.length && pts.filter(inBox).length / pts.length >= 0.6; }
    let b; try { b = getBounds(o); } catch { return false; }
    return b && inBox({ x: b.x + b.w / 2, y: b.y + b.h / 2 }) && b.w <= (bx1 - bx0) * 1.3 && b.h <= (by1 - by0) * 1.3;
  });
}

export function tryScribbleErase(s, inkSeen) {
  if (store.settings.scribbleErase === false || !s || s.type !== 'stroke') return false;
  const hits = scribbleTargets(s);
  if (!hits || !hits.length) return false;
  const mine = hits.filter(isMine), others = hits.filter(o => !isMine(o));
  if (!mine.length && !others.length) return false;
  if (inkSeen) inkSeen.delete(s.id);
  const gone = new Set(mine.map(o => o.id).concat(s.id));
  store.objects = store.objects.filter(o => !gone.has(o.id));
  if (others.length && !mine.length) {
    const who = Object.values(store.people).find(p => p.cid === others[0].own);
    toast(`That's ${who ? who.name + "'s" : "someone else's"} ink. Scribbling only erases yours.`);
  }
  return true;
}