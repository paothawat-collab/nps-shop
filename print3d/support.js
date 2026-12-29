// ซัพพอร์ต: หาจุดที่ต้องค้ำ เดินเส้นลงฐานโดยไม่ชนตัวงาน แล้วสร้างรูปทรง
// ซัพพอร์ตหนึ่งต้น = { p: [จุดแตะผิว, ..., ปลายล่าง], tip, rad, foot: 'plate' | 'model' } พิกัดเทียบกับจุดวางของชิ้นงาน
import { norm, add, dist, frustum, ball, bar, bounds, faceNormal } from './geom.js';
import { voxelize, voxelSize } from './hollow.js';

export const SIZES = { light: { tip: 0.15, rad: 0.45, gap: 4 }, medium: { tip: 0.2, rad: 0.6, gap: 3 }, heavy: { tip: 0.3, rad: 0.85, gap: 2.4 } };

// ดัชนีสามเหลี่ยมตามช่อง XY ไว้หาผิวเหนือจุดใด ๆ เร็ว ๆ
function surfaceIndex(tri, cell = 1.5) {
  const b = bounds(tri), nx = Math.ceil(b.size[0] / cell) + 1, ny = Math.ceil(b.size[1] / cell) + 1, start = new Int32Array(nx * ny + 1);
  const each = fn => { for (let t = 0; t < tri.length; t += 9) {
    const i0 = Math.floor((Math.min(tri[t], tri[t + 3], tri[t + 6]) - b.lo[0]) / cell), i1 = Math.floor((Math.max(tri[t], tri[t + 3], tri[t + 6]) - b.lo[0]) / cell), j0 = Math.floor((Math.min(tri[t + 1], tri[t + 4], tri[t + 7]) - b.lo[1]) / cell), j1 = Math.floor((Math.max(tri[t + 1], tri[t + 4], tri[t + 7]) - b.lo[1]) / cell);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * nx + i, t);
  } };
  each(c => start[c + 1]++); for (let i = 0; i < nx * ny; i++) start[i + 1] += start[i];
  const list = new Int32Array(start[nx * ny]), at = start.slice(); each((c, t) => { list[at[c]++] = t; });
  const cellOf = (x, y) => { const i = Math.floor((x - b.lo[0]) / cell), j = Math.floor((y - b.lo[1]) / cell); return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; };
  return {
    under(x, y, z, tol) { // ผิวคว่ำที่ใกล้ความสูง z ที่สุด
      const c = cellOf(x, y); let best = null; if (c < 0) return null;
      for (let q = start[c]; q < start[c + 1]; q++) {
        const t = list[q], ax = tri[t], ay = tri[t + 1], bx = tri[t + 3], by = tri[t + 4], cx = tri[t + 6], cy = tri[t + 7], D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if (D >= -1e-12) continue; // D < 0 = ผิวหันลง
        const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / D, v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / D; if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
        const h = tri[t + 2] + u * (tri[t + 5] - tri[t + 2]) + v * (tri[t + 8] - tri[t + 2]), e = Math.abs(h - z); if (e <= tol && (!best || e < best.e)) best = { e, c: [x, y, h], n: faceNormal(tri, t) };
      }
      return best;
    },
    lowest(x, y, z, r, tol) { // มุมต่ำสุดใกล้ ๆ (ปลายแหลม)
      let best = null; const seen = new Set();
      for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
        const c = cellOf(x + dx, y + dy); if (c < 0 || seen.has(c)) continue; seen.add(c);
        for (let q = start[c]; q < start[c + 1]; q++) for (let k = 0; k < 9; k += 3) { const t = list[q] + k; if (Math.abs(tri[t + 2] - z) <= tol && Math.hypot(tri[t] - x, tri[t + 1] - y) <= r && (!best || tri[t + 2] < best[2])) best = [tri[t], tri[t + 1], tri[t + 2]]; }
      }
      return best && { c: best, n: [0, 0, -1] };
    },
  };
}

export class Supporter {
  // tri: ชิ้นงานที่หมุน/ยกแล้ว, area: ขอบฐานพิมพ์เทียบกับจุดวางของชิ้นงาน [x0, y0, x1, y1]
  constructor(tri, area) {
    this.tri = tri; this.area = area; this.box = bounds(tri);
    this.V = voxelize(tri, voxelSize(this.box.size, 0.22, 22e6), 1); this.index = surfaceIndex(tri); this.lows = {};
  }
  low(rad) { // ความสูงของเนื้อล่างสุดในรัศมีเสา → เสาตั้งตรงได้ถึงแค่ไหน
    return this.lows[rad] ??= (() => {
      const { mask, n: [X, Y, Z], h } = this.V, a = new Int16Array(X * Y).fill(32767), r = Math.ceil(rad / h);
      for (let k = Z - 1; k >= 0; k--) for (let i = 0, o = k * X * Y; i < X * Y; i++) if (mask[o + i]) a[i] = k;
      const pass = (src, step, len, lines, lstep) => { const out = new Int16Array(X * Y); for (let l = 0; l < lines; l++) for (let q = 0; q < len; q++) { let m = 32767; for (let d = Math.max(0, q - r); d <= Math.min(len - 1, q + r); d++) { const v = src[l * lstep + d * step]; if (v < m) m = v; } out[l * lstep + q * step] = m; } return out; };
      return pass(pass(a, 1, X, Y, X), X, Y, X, 1);
    })();
  }
  standing(x, y, z, rad) { // ตั้งเสาตรงจากฐานถึง z ที่ (x,y) ได้ไหม
    const { n, o, h } = this.V, A = this.area; if (A && (x - rad < A[0] || y - rad < A[1] || x + rad > A[2] || y + rad > A[3])) return false;
    const i = Math.floor((x - o[0]) / h), j = Math.floor((y - o[1]) / h), r = Math.ceil((rad + 0.35) / h);
    if (i < -r || j < -r || i >= n[0] + r || j >= n[1] + r) return true;
    const k = this.low(rad + 0.35)[Math.max(0, Math.min(n[1] - 1, j)) * n[0] + Math.max(0, Math.min(n[0] - 1, i))];
    return k === 32767 || o[2] + k * h >= z;
  }
  free(a, b, rad, skip = 0) { // เส้นเอียงผ่านที่ว่างไหม
    const L = dist(a, b), s = Math.max(this.V.h, 0.35), d = norm(add(b, a, -1)), r = rad + 0.15;
    for (let t = skip; t <= L; t += s) { const p = add(a, d, t); for (const [x, y] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (this.V.solid(p[0] + x, p[1] + y, p[2])) return false; }
    return true;
  }
  route(c, n, size) { // เดินเส้นจากจุดแตะลงฐาน
    const { tip, rad } = size, done = (p, foot) => ({ p, tip, rad, foot });
    if (c[2] < 2.4) return this.standing(c[0], c[1], c[2] - 0.3, 0.1) ? done([c, [c[0], c[1], 0]], 'plate') : null;
    const h = Math.hypot(n[0], n[1]), base = norm([n[0], n[1], -Math.max(-n[2], h, 0.2)]), heads = [[base, 2], [[0, 0, -1], 2]];
    for (const len of [2, 3.2, 1.2]) for (let i = 0; i < 12; i++) { const a = Math.atan2(n[1], n[0]) + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 6; heads.push([norm([Math.cos(a), Math.sin(a), -1]), len]); }
    let fallback = null;
    for (const [d, len0] of heads) {
      const len = Math.min(len0, (c[2] - 1.3) / -d[2]), e = add(c, d, len); if (!this.free(c, e, rad * 0.7, Math.min(0.9, len * 0.5))) continue;
      if (this.standing(e[0], e[1], e[2], rad)) return done([c, e, [e[0], e[1], 0]], 'plate');
      fallback ??= e;
    }
    if (!fallback) return null;
    const e = fallback;
    for (let r = 0.8; r <= Math.min(24, e[2] - 1.6); r += 0.8) for (let i = 0; i < 20; i++) { // หักข้อ 45° ออกไปหาที่ลง
      const a = i * Math.PI / 10, k = [e[0] + Math.cos(a) * r, e[1] + Math.sin(a) * r, e[2] - r];
      if (this.standing(k[0], k[1], k[2], rad) && this.free(e, k, rad)) return done([c, e, k, [k[0], k[1], 0]], 'plate');
    }
    for (let z = e[2]; z > 0; z -= this.V.h) if (this.V.solid(e[0], e[1], z)) return done([c, e, [e[0], e[1], z]], 'model'); // ลงฐานไม่ได้ ยืนบนตัวงาน
    return null;
  }
  snap(x, y, z) { const h = this.V.h; return this.index.under(x, y, z, 3 * h) ?? this.index.lowest(x, y, z, 2.5 * h, 3 * h) ?? { c: [x, y, z], n: [0, 0, -1] }; }
  // เลือกจุดค้ำ: เกาะลอยทุกเกาะ + ผิวคว่ำที่ชันไม่ถึง 45° + ผิวเอียง 45–56° แบบห่าง ๆ ไว้รับแรงดึงตอนยก
  points(gap, onPlate) {
    const { mask, n: [X, Y, Z], o, h } = this.V, XY = X * Y, out = [], cells = new Map(), key = (x, y) => Math.floor(x / gap) * 100003 + Math.floor(y / gap);
    const near = (x, y, z, d) => { const i = Math.floor(x / gap), j = Math.floor(y / gap); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of cells.get((i + a) * 100003 + j + b) ?? []) if (Math.hypot(p[0] - x, p[1] - y, (p[2] - z) * 0.6) < d) return true; return false; };
    const put = (i, k) => { const x = o[0] + (i % X + 0.5) * h, y = o[1] + (Math.floor(i / X) + 0.5) * h, z = o[2] + k * h; const s = this.snap(x, y, z); out.push(s); const q = key(x, y); cells.set(q, [...(cells.get(q) ?? []), [x, y, z]]); };
    const seen = new Uint8Array(XY), stack = new Int32Array(XY), dirs = [-1, 1, -X, X];
    let k0 = 0; while (k0 < Z && !mask.subarray(k0 * XY, (k0 + 1) * XY).includes(1)) k0++;
    for (let k = onPlate ? k0 + 1 : k0; k < Z; k++) {
      const cur = k * XY, prev = k > k0 ? cur - XY : -1; seen.fill(0);
      const flood = (s, test) => { let top = 0, held = false, sum = [0, 0]; const list = []; stack[top++] = s; seen[s] = 1; while (top) { const c = stack[--top]; list.push(c); sum[0] += c % X; sum[1] += Math.floor(c / X); if (prev >= 0 && mask[prev + c]) held = true; for (const d of dirs) { const q = c + d; if (!seen[q] && test(q)) { seen[q] = 1; stack[top++] = q; } } } return { list, held, sum }; };
      const loose = [];
      for (let i = 0; i < XY; i++) if (!seen[i] && mask[cur + i]) { const f = flood(i, q => mask[cur + q] === 1); if (!f.held) loose.push(f); }
      const spread = (list, d) => { for (const i of list) { const x = o[0] + (i % X + 0.5) * h, y = o[1] + (Math.floor(i / X) + 0.5) * h; if (!near(x, y, o[2] + k * h, d)) put(i, k); } };
      for (const { list, sum } of loose) {
        const cx = sum[0] / list.length, cy = sum[1] / list.length; let best = list[0], bd = Infinity; for (const i of list) { const d = Math.hypot(i % X - cx, Math.floor(i / X) - cy); if (d < bd) { bd = d; best = i; } }
        if (!near(o[0] + (best % X + 0.5) * h, o[1] + (Math.floor(best / X) + 0.5) * h, o[2] + k * h, 0.6)) put(best, k);
        spread(list.sort((a, b) => a - b), gap);
      }
      if (prev < 0) continue;
      seen.fill(0); const hang = i => mask[cur + i] === 1 && !(mask[prev + i] || mask[prev + i - 1] || mask[prev + i + 1] || mask[prev + i - X] || mask[prev + i + X] || mask[prev + i - X - 1] || mask[prev + i - X + 1] || mask[prev + i + X - 1] || mask[prev + i + X + 1]);
      for (let i = X; i < XY - X; i++) if (!seen[i] && hang(i)) { const { list } = flood(i, hang); if (list.length * h * h >= 0.35) spread(list, gap); }
      if (k - 3 < k0) continue;
      const p3 = cur - 3 * XY, Y2 = 2 * X; seen.fill(0);
      const lean = i => mask[cur + i] === 1 && !(mask[p3 + i] || mask[p3 + i - 2] || mask[p3 + i + 2] || mask[p3 + i - Y2] || mask[p3 + i + Y2] || mask[p3 + i - Y2 - 2] || mask[p3 + i - Y2 + 2] || mask[p3 + i + Y2 - 2] || mask[p3 + i + Y2 + 2]);
      for (let i = Y2; i < XY - Y2; i++) if (!seen[i] && lean(i)) { const { list } = flood(i, lean); if (list.length * h * h >= 0.35) spread(list, gap * 1.8); }
    }
    return out;
  }
  auto(size, onPlate, progress = () => {}) {
    const pts = this.points(size.gap, onPlate), out = []; let failed = 0;
    pts.forEach(({ c, n }, i) => { const s = this.route(c, n, size); if (s) out.push({ ...s, auto: true }); else failed++; if (i % 40 === 0) progress(0.4 + 0.6 * i / pts.length); });
    return { supports: out, failed };
  }
  // ค้ำยันเสาสูงเข้าหากัน + คานฐานกันล้ม
  braces(list) {
    const poles = list.filter(s => s.foot === 'plate').map(s => ({ x: s.p.at(-1)[0], y: s.p.at(-1)[1], top: s.p.at(-2)[2], rad: s.rad })), out = [], links = [], done = new Set();
    poles.forEach((a, i) => {
      const near = poles.map((b, j) => ({ b, j, d: Math.hypot(a.x - b.x, a.y - b.y) })).filter(q => q.j !== i && q.d > 1.2 && q.d < 12).sort((p, q) => p.d - q.d).slice(0, 3);
      for (const { b, j, d } of near) {
        const id = Math.min(i, j) + ',' + Math.max(i, j); if (done.has(id)) continue; done.add(id); links.push([[a.x, a.y], [b.x, b.y]]);
        let flip = false; for (let z = 3; z + d < Math.min(a.top, b.top) - 0.5; z += d + 5, flip = !flip) { const [p, q] = flip ? [b, a] : [a, b], s = [p.x, p.y, z], e = [q.x, q.y, z + d]; if (this.free(s, e, 0.35)) out.push([s, e, Math.min(a.rad, b.rad) * 0.7]); }
      }
    });
    return { braces: out, links };
  }
}

export function supportTris(list, { braces = [], links = [] } = {}, raft = true) {
  const out = [];
  for (const { p, tip, rad, foot } of list) {
    const c = p[0], last = p.at(-1), d = norm(add(p[1], c, -1));
    if (p.length === 2) frustum(out, add(c, d, -0.25), tip, last, rad); // เตี้ยมาก: แท่งเดียวจบ
    else {
      frustum(out, add(c, d, -0.25), tip, p[1], rad); // ปลายจิ้มเข้าเนื้อเล็กน้อยให้ติดจริง
      for (let i = 1; i < p.length - 1; i++) { ball(out, p[i], rad); const end = i === p.length - 2 && foot === 'model', q = p[i + 1]; if (dist(p[i], q) > 0.05) frustum(out, p[i], rad, end ? [q[0], q[1], q[2] - 0.25] : q, end ? tip * 1.4 : rad); }
    }
    if (foot === 'plate') frustum(out, [last[0], last[1], 0], rad + 1.7, [last[0], last[1], 1], rad + 0.4, 12);
  }
  for (const [a, b, r] of braces) frustum(out, a, r, b, r, 6);
  if (raft) for (const [a, b] of links) bar(out, a, b, 1.8, 0.7);
  return new Float32Array(out);
}
