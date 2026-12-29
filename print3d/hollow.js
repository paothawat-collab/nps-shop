// ทำกลวง: แปลงเป็นตารางลูกบาศก์ หาระยะถึงผิว แล้วสร้างผิวโพรงที่ความลึกเท่าผนัง
import { Slicer, bitmap } from './slice.js';
import { bounds, volume, flipFaces, raycast, add, dist, norm } from './geom.js';

export function voxelize(tri, h, pad = 2) {
  const b = bounds(tri), o = b.lo.map(v => v - pad * h), n = b.size.map(s => Math.ceil(s / h) + 2 * pad), mask = new Uint8Array(n[0] * n[1] * n[2]);
  new Slicer(tri, null, { x0: o[0], y0: o[1], px: h, py: h, nx: n[0], ny: n[1] }).run(o[2] + h / 2, h, n[2], (L, k) => bitmap(L, n[0], mask, k * n[0] * n[1]));
  return { mask, n, o, h, solid(x, y, z) { const i = Math.floor((x - o[0]) / h), j = Math.floor((y - o[1]) / h), k = Math.floor((z - o[2]) / h); return i >= 0 && j >= 0 && k >= 0 && i < n[0] && j < n[1] && k < n[2] && mask[(k * n[1] + j) * n[0] + i] === 1; } };
}
export const voxelSize = (size, want, budget = 14e6) => Math.max(want, Math.cbrt(size[0] * size[1] * size[2] / budget));

// ระยะจากช่องข้างในถึงช่องข้างนอกที่ใกล้ที่สุด (Felzenszwalb, แม่นตรง)
function distance({ mask, n }) {
  const [X, Y, Z] = n, F = new Float32Array(mask.length), INF = 1e9; for (let i = 0; i < F.length; i++) F[i] = mask[i] ? INF : 0;
  const M = Math.max(X, Y, Z), f = new Float64Array(M), v = new Int32Array(M), z = new Float64Array(M + 1);
  const line = (at, step, len) => {
    let any = false; for (let q = 0; q < len; q++) { f[q] = F[at + q * step]; if (f[q]) any = true; } if (!any) return;
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) { let s; do { const r = v[k]; s = (f[q] + q * q - f[r] - r * r) / (2 * (q - r)); } while (s <= z[k] && --k >= 0); k++; v[k] = q; z[k] = s; z[k + 1] = Infinity; }
    k = 0; for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const d = q - v[k]; F[at + q * step] = d * d + f[v[k]]; }
  };
  for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) line((k * Y + j) * X, 1, X);
  for (let k = 0; k < Z; k++) for (let i = 0; i < X; i++) line(k * Y * X + i, X, Y);
  for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) line(j * X + i, X * Y, Z);
  for (let i = 0; i < F.length; i++) F[i] = Math.sqrt(F[i]);
  return F;
}
// แยกก้อน 3 มิติของช่องที่ test เป็นจริง
export function components(n, test) {
  const [X, Y, Z] = n, XY = X * Y, seen = new Uint8Array(XY * Z), out = []; let stack = new Int32Array(1 << 16), top = 0;
  const visit = q => { if (seen[q] || !test(q)) return; seen[q] = 1; if (top === stack.length) { const b = new Int32Array(top * 2); b.set(stack); stack = b; } stack[top++] = q; };
  for (let s = 0; s < seen.length; s++) {
    visit(s); if (!top) continue;
    const cells = [];
    while (top) {
      const c = stack[--top]; cells.push(c); const x = c % X, y = (c - x) / X % Y;
      if (x > 0) visit(c - 1); if (x < X - 1) visit(c + 1); if (y > 0) visit(c - X); if (y < Y - 1) visit(c + X); if (c >= XY) visit(c - XY); if (c + XY < seen.length) visit(c + XY);
    }
    out.push(cells);
  }
  return out;
}
export function hollow(tri, wall, progress = () => {}) {
  const b = bounds(tri), h = voxelSize(b.size, Math.min(0.6, wall / 4)), V = voxelize(tri, h); progress(0.25);
  const F = distance(V), [X, Y, Z] = V.n; progress(0.6);
  for (let i = 0; i < F.length; i++) F[i] = (F[i] - 0.5) * h - wall; // > 0 = ในโพรง
  // ทิ้งโพรงจิ๋ว: ประหยัดเรซิ่นไม่ได้แต่ขังเรซิ่น
  const comps = components(V.n, i => F[i] > 0), minCells = 60 / h ** 3; let pockets = 0;
  for (const c of comps) if (c.length < minCells) for (const i of c) F[i] = -h; else pockets++;
  progress(0.75);
  const tris = surface(F, V.n, V.o, h); if (volume(tris) > 0) flipFaces(tris); // ผิวโพรงหันเข้าหาที่ว่าง
  return { tri: tris, pockets, volume: Math.abs(volume(tris)) };
}
function surface(F, [X, Y, Z], o, h) { // surface nets
  const ids = new Int32Array(X * Y * Z).fill(-1), V = [], out = [], XY = X * Y, corner = [0, 1, X, X + 1, XY, XY + 1, XY + X, XY + X + 1];
  const pairs = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < Z - 1; k++) for (let j = 0; j < Y - 1; j++) for (let i = 0; i < X - 1; i++) {
    const c = k * XY + j * X + i; let m = 0; for (let e = 0; e < 8; e++) if (F[c + corner[e]] > 0) m |= 1 << e;
    if (m === 0 || m === 255) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of pairs) if ((m >> a & 1) !== (m >> b & 1)) { const fa = F[c + corner[a]], t = fa / (fa - F[c + corner[b]]); x += (a & 1) + t * ((b & 1) - (a & 1)); y += (a >> 1 & 1) + t * ((b >> 1 & 1) - (a >> 1 & 1)); z += (a >> 2) + t * ((b >> 2) - (a >> 2)); n++; }
    ids[c] = V.length / 3; V.push(o[0] + (i + 0.5 + x / n) * h, o[1] + (j + 0.5 + y / n) * h, o[2] + (k + 0.5 + z / n) * h);
  }
  const quad = (a, b, c, d, flip) => { const q = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]; for (const cell of q) { const v = ids[cell] * 3; out.push(V[v], V[v + 1], V[v + 2]); } };
  for (let k = 1; k < Z - 1; k++) for (let j = 1; j < Y - 1; j++) for (let i = 1; i < X - 1; i++) {
    const c = k * XY + j * X + i, s = F[c] > 0;
    if (s !== F[c + 1] > 0) quad(c - X - XY, c - XY, c, c - X, !s);
    if (s !== F[c + X] > 0) quad(c - 1 - XY, c - 1, c, c - XY, !s);
    if (s !== F[c + XY] > 0) quad(c - 1 - X, c - X, c, c - 1, !s);
  }
  return new Float32Array(out);
}

// หาจุดเจาะรูระบาย: โพรงละ 2 รู ใกล้ก้นโพรง ผนังบาง และห่างกัน (พิกัดบนฐาน)
export function autoHoles(outer, cavity, lift, wall) {
  const b = bounds(outer), h = voxelSize(b.size, 0.5, 8e6), O = voxelize(outer, h), C = voxelize(cavity, h, 0), holes = [];
  const dirs = [[0, 0, -1], ...Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6), 0])].slice(lift < 2 ? 1 : 0); // ก้นติดฐาน เจาะลงล่างไปก็ตัน
  for (const cells of components(C.n, i => C.mask[i] === 1)) {
    const zOf = c => C.o[2] + (Math.floor(c / (C.n[0] * C.n[1])) + 0.5) * h; let lo = Infinity, hi = -Infinity;
    for (const c of cells) { const z = zOf(c); if (z < lo) lo = z; if (z > hi) hi = z; }
    const top = lo + Math.max(2.5, (hi - lo) * 0.12), low = cells.filter(c => zOf(c) <= top).map(c => [C.o[0] + (c % C.n[0] + 0.5) * h, C.o[1] + (Math.floor(c / C.n[0]) % C.n[1] + 0.5) * h, zOf(c)]), step = Math.max(1, Math.floor(low.length / 900)), cand = [];
    for (let i = 0; i < low.length; i += step) for (const d of dirs) {
      let t = 0, p = low[i], gap = 0; const at = s => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];
      while (C.solid(...at(t)) && t < 400) t += h; const enter = t;
      while (O.solid(...at(t)) && t < 400) { if (C.solid(...at(t))) gap = 1; t += h; }
      if (gap || t >= 400 || t - enter > wall * 3 + 2) continue;
      cand.push({ a: at(t + 0.8), b: at(enter - 0.8 - h), cost: t - enter + (p[2] - lo) * 0.4 - (d[2] < 0 ? wall * 0.3 : 0) });
    }
    cand.sort((x, y) => x.cost - y.cost); if (!cand.length) continue;
    const first = cand[0], far = p => Math.hypot(p.a[0] - first.a[0], p.a[1] - first.a[1], p.a[2] - first.a[2]), best = cand.reduce((m, p) => Math.max(m, far(p)), 0);
    holes.push(first); const second = cand.find(p => far(p) > Math.max(4, best * 0.6)); if (second) holes.push(second);
  }
  return holes.map(x => ({ a: x.a, b: x.b }));
}
// เจาะจากจุดที่แตะ: ตรงเข้าตามผิวก่อน ถ้าผิวตรงนั้นเอียงหลบโพรง (ร่อง รอยจีบ) ให้เล็งไปผิวโพรงที่ใกล้สุด
export function drill(cavity, p, n, wall, r) {
  let near = null, d = wall * 4 + 3; for (let i = 0; i < cavity.length; i += 3) { const v = [cavity[i], cavity[i + 1], cavity[i + 2]], k = dist(v, p); if (k < d) { d = k; near = v; } }
  if (!near) return null; const q = raycast(cavity, p, n.map(v => -v)); if (q && q.t < d * 1.15) return { a: add(p, n, 0.8), b: add(p, n, -q.t - 1) };
  const dir = norm(add(near, p, -1)); return { a: add(p, dir, -0.8 - r), b: add(near, dir, 1) };
}
