// ตัดโมเดลเป็นชั้น: แต่ละชั้นได้ "ช่วงพิกเซล" ต่อแถว ไม่ต้องสร้างภาพเต็มจอ (จอ 16K = 94 ล้านพิกเซลต่อชั้น)
// กลุ่ม: 0 ตัวงาน, 1 โพรง, 2 ซัพพอร์ต, 3 รูระบาย → เนื้อเรซิ่น = (ตัวงาน − โพรง − รู) ∪ ซัพพอร์ต
// เปลือกที่ซ้อนทับกันนับรวมเป็นเนื้อเดียว จึงใช้กับโมเดลที่ประกอบจากหลายชิ้นได้โดยไม่ต้องรวมชิ้นก่อน

const grow = (a, n) => { const b = new a.constructor(Math.max(n, a.length * 2)); b.set(a); return b; };

export class Slicer {
  // grid: { x0, y0, px, py, nx, ny } มุมล่างซ้ายและขนาดพิกเซล (มม.)
  constructor(tri, group, grid) {
    this.tri = tri; this.group = group; this.g = grid;
    this.row = new Int32Array(4096); this.cx = new Float64Array(4096); this.tag = new Int8Array(4096); this.n = 0;
    this.start = new Int32Array(grid.ny + 1); this.order = new Int32Array(4096);
    this.layer = { rowMin: 0, rowMax: -1, start: new Int32Array(grid.ny + 1), spans: new Int32Array(8192), px: 0 };
  }
  cross(t, z) { // รอยตัดของสามเหลี่ยมหนึ่งกับระนาบ z
    const T = this.tri, g = this.g, az = T[t + 2] >= z, bz = T[t + 5] >= z, cz = T[t + 8] >= z;
    if (az === bz && bz === cz) return;
    let ux, uy, dx, dy;
    for (let k = 0; k < 9; k += 3) {
      const p = t + k, q = t + (k + 3) % 9, up = T[p + 2] < z && T[q + 2] >= z, down = T[p + 2] >= z && T[q + 2] < z;
      if (!up && !down) continue;
      // คิดจากมุมล่างขึ้นบนเสมอ ขอบที่ใช้ร่วมกันจะได้ค่าเดียวกันเป๊ะ ชั้นจึงไม่มีรอยรั่ว
      const lo = up ? p : q, hi = up ? q : p, f = (z - T[lo + 2]) / (T[hi + 2] - T[lo + 2]), x = T[lo] + f * (T[hi] - T[lo]), y = T[lo + 1] + f * (T[hi + 1] - T[lo + 1]);
      if (up) { ux = x; uy = y; } else { dx = x; dy = y; }
    }
    const a = (uy - g.y0) / g.py - 0.5, b = (dy - g.y0) / g.py - 0.5;
    if (a === b) return;
    const j0 = Math.max(0, Math.ceil(Math.min(a, b))), j1 = Math.min(g.ny, Math.ceil(Math.max(a, b)));
    if (j0 >= j1) return;
    const A = (ux - g.x0) / g.px - 0.5, B = (dx - g.x0) / g.px - 0.5, s = (B - A) / (b - a), tag = (this.group ? this.group[t / 9] : 0) + 1;
    if (this.n + j1 - j0 > this.row.length) { const m = this.n + j1 - j0; this.row = grow(this.row, m); this.cx = grow(this.cx, m); this.tag = grow(this.tag, m); }
    for (let j = j0; j < j1; j++) { const n = this.n++; this.row[n] = j; this.cx[n] = A + (j - a) * s; this.tag[n] = a < b ? tag : -tag; }
  }
  finish() { // จุดตัด → ช่วงพิกเซลที่เป็นเนื้อ
    const { row, cx, tag, n, start, layer: L } = this, nx = this.g.nx; let lo = this.g.ny, hi = -1;
    for (let i = 0; i < n; i++) { const r = row[i]; if (r < lo) lo = r; if (r > hi) hi = r; }
    L.rowMin = lo; L.rowMax = hi; L.px = 0; let w = 0;
    if (hi < 0) { L.rowMin = 0; return L; }
    start.fill(0, lo, hi + 2);
    for (let i = 0; i < n; i++) start[row[i] + 1]++;
    for (let r = lo; r <= hi; r++) start[r + 1] += start[r];
    if (this.order.length < n) this.order = new Int32Array(row.length);
    const order = this.order, at = this.at ??= new Int32Array(this.g.ny + 1); at.set(start.subarray(lo, hi + 1), lo);
    for (let i = 0; i < n; i++) order[at[row[i]]++] = i;
    if (L.spans.length < n * 2) L.spans = new Int32Array(row.length * 2);
    const spans = L.spans;
    for (let r = lo; r <= hi; r++) {
      const s = start[r], e = start[r + 1]; L.start[r] = w;
      for (let gap = e - s > 40 ? 13 : 1; gap; gap = gap === 13 ? 4 : gap === 4 ? 1 : 0) for (let i = s + gap; i < e; i++) { // เรียงตามแกน X
        const v = order[i], x = cx[v]; let k = i - gap; while (k >= s && cx[order[k]] > x) { order[k + gap] = order[k]; k -= gap; } order[k + gap] = v;
      }
      let w0 = 0, w1 = 0, w2 = 0, w3 = 0, solid = false, from = 0;
      for (let i = s; i < e; i++) {
        const v = order[i], t = tag[v], d = t > 0 ? 1 : -1;
        switch (t * d) { case 1: w0 += d; break; case 2: w1 += d; break; case 3: w2 += d; break; default: w3 += d; }
        const now = (w0 !== 0 && w1 === 0 && w3 === 0) || w2 !== 0;
        if (now === solid) continue;
        solid = now; const c = Math.max(0, Math.min(nx, Math.ceil(cx[v])));
        if (now) from = c;
        else if (c > from) { if (w > L.start[r] && spans[w - 1] >= from) { L.px += c - spans[w - 1]; spans[w - 1] = c; } else { spans[w++] = from; spans[w++] = c; L.px += c - from; } }
      }
    }
    L.start[hi + 1] = w;
    return L;
  }
  layerAt(z) { this.n = 0; for (let t = 0; t < this.tri.length; t += 9) this.cross(t, z); return this.finish(); } // ชั้นเดียว
  // ไล่ทุกชั้น k ที่ความสูง z0 + k*dz; ข้อมูลชั้นใช้ซ้ำที่เดิม ถ้าจะเก็บต้องคัดลอก
  run(z0, dz, count, cb) {
    const T = this.tri, N = T.length / 9, first = new Int32Array(count + 1), k0 = new Int32Array(N), k1 = new Int32Array(N);
    for (let i = 0, t = 0; i < N; i++, t += 9) {
      const lo = Math.min(T[t + 2], T[t + 5], T[t + 8]), hi = Math.max(T[t + 2], T[t + 5], T[t + 8]);
      k0[i] = Math.max(0, Math.ceil((lo - z0) / dz - 1e-5)); k1[i] = Math.min(count - 1, Math.floor((hi - z0) / dz + 1e-5));
      if (k0[i] <= k1[i]) first[k0[i] + 1]++;
    }
    for (let k = 0; k < count; k++) first[k + 1] += first[k];
    const order = new Int32Array(first[count]), at = first.slice(0, count);
    for (let i = 0; i < N; i++) if (k0[i] <= k1[i]) order[at[k0[i]]++] = i;
    let live = new Int32Array(4096), n = 0;
    for (let k = 0; k < count; k++) {
      const add = first[k + 1] - first[k]; if (n + add > live.length) live = grow(live, n + add);
      for (let i = first[k]; i < first[k + 1]; i++) live[n++] = order[i];
      this.n = 0; let w = 0; const z = z0 + k * dz;
      for (let i = 0; i < n; i++) { const t = live[i]; this.cross(t * 9, z); if (k1[t] > k) live[w++] = t; }
      n = w;
      if (cb(this.finish(), k, z) === false) return;
    }
  }
}

// ภาพ 0/1 ของชั้น
export function bitmap(L, nx, out, offset = 0) {
  for (let r = L.rowMin; r <= L.rowMax; r++) for (let s = L.start[r]; s < L.start[r + 1]; s += 2) out.fill(1, offset + r * nx + L.spans[s], offset + r * nx + L.spans[s + 1]);
}

/* ---------- ตรวจจุดเสี่ยง ---------- */
const find = (p, i) => { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; };
// แบ่งชั้นเป็นเกาะ ๆ ด้วย union-find บนช่วงพิกเซล แล้วดูว่าเกาะไหนไม่มีเนื้อชั้นก่อนหน้ารองรับ
export function islandsOf(L, P) {
  const n = L.rowMax < 0 ? 0 : L.start[L.rowMax + 1] / 2, p = Int32Array.from({ length: n }, (_, i) => i), held = new Uint8Array(n);
  for (let r = L.rowMin; r <= L.rowMax; r++) {
    if (r > L.rowMin) for (let a = L.start[r - 1], b = L.start[r]; a < L.start[r] && b < L.start[r + 1];) {
      if (L.spans[a] <= L.spans[b + 1] && L.spans[b] <= L.spans[a + 1]) { const x = find(p, a / 2), y = find(p, b / 2); if (x !== y) p[x] = y; }
      if (L.spans[a + 1] < L.spans[b + 1]) a += 2; else b += 2;
    }
    if (P && r >= P.rowMin && r <= P.rowMax) for (let a = P.start[r], b = L.start[r]; a < P.start[r + 1] && b < L.start[r + 1];) {
      if (P.spans[a] < L.spans[b + 1] && L.spans[b] < P.spans[a + 1]) held[b / 2] = 1;
      if (P.spans[a + 1] < L.spans[b + 1]) a += 2; else b += 2;
    }
  }
  const comp = new Map();
  for (let i = 0; i < n; i++) if (held[i]) comp.set(find(p, i), null);
  for (let r = L.rowMin; r <= L.rowMax; r++) for (let s = L.start[r]; s < L.start[r + 1]; s += 2) {
    const id = find(p, s / 2); let c = comp.get(id); if (c === null) continue;
    if (!c) comp.set(id, c = { px: 0, best: 0 });
    const w = L.spans[s + 1] - L.spans[s]; c.px += w; if (w > c.best) { c.best = w; c.x = (L.spans[s] + L.spans[s + 1]) / 2; c.y = r + 0.5; }
  }
  return [...comp.values()].filter(Boolean);
}
const keep = L => ({ rowMin: L.rowMin, rowMax: L.rowMax, start: L.start.slice(0, L.rowMax + 2), spans: L.spans.slice(0, L.rowMax < 0 ? 0 : L.start[L.rowMax + 1]) });

export function analyze(tri, group, box, { layer, onplate = 0, progress } = {}) {
  const H = box.hi[2], dz = Math.max(layer, H / 1400), count = Math.max(1, Math.ceil(H / dz)), pad = 1.2;
  const grid = px => ({ x0: box.lo[0] - pad, y0: box.lo[1] - pad, px, py: px, nx: Math.ceil((box.size[0] + 2 * pad) / px), ny: Math.ceil((box.size[1] + 2 * pad) / px) });
  // 1) เกาะลอย + ปริมาตร
  const g = grid(Math.max(0.08, Math.max(box.size[0], box.size[1]) / 2400)), islands = []; let prev = null, vol = 0, base = 0;
  new Slicer(tri, group, g).run(dz / 2, dz, count, (L, k, z) => {
    vol += L.px * g.px * g.py * dz; if (!k) base = L.px * g.px * g.py;
    if (k) for (const c of islandsOf(L, prev)) { const area = c.px * g.px * g.py; if (area >= 0.03) islands.push({ x: g.x0 + c.x * g.px, y: g.y0 + c.y * g.py, z, area }); }
    prev = keep(L); if (progress && k % 40 === 0) progress(0.6 * k / count);
  });
  // 2) ที่ว่างซึ่งอากาศเข้าไม่ถึง: ระหว่างพิมพ์ = ถ้วยดูด, พิมพ์จบแล้ว = เรซิ่นค้างในโพรง
  const v = grid(Math.max(0.25, Math.max(box.size[0], box.size[1]) / 700)), vz = Math.max(dz, 0.25), vc = Math.max(1, Math.ceil(H / vz));
  let parent = new Int32Array(1 << 16), info = [{ out: true, px: 0 }], used = 1, before = null; const cups = []; parent[0] = 0;
  const join = (a, b) => { a = find(parent, a); b = find(parent, b); if (a === b) return; const [r, c] = info[a].out || (!info[b].out && info[a].px >= info[b].px) ? [a, b] : [b, a]; parent[c] = r; info[r].px += info[c].px; const q = info[c].cup;
    if (info[r].out) { if (q && q.to - q.from > 1) cups.push(q); } else if (q && !(info[r].cup?.area >= q.area)) info[r].cup = q;
  };
  new Slicer(tri, group, v).run(vz / 2, vz, vc + 1, (L, k, z) => { // เกินยอดไปหนึ่งชั้น ภาชนะปากเปิดจะได้ต่อกับข้างนอก
    const start = new Int32Array(v.ny + 1), S = [], id = [];
    for (let r = 0; r < v.ny; r++) {
      start[r] = S.length; let x = 0; const push = (a, b) => { if (b <= a) return; S.push(a, b); const edge = a === 0 || b === v.nx || r === 0 || r === v.ny - 1; if (edge) id.push(0); else { if (used >= parent.length) parent = grow(parent, used + 1); parent[used] = used; info.push({ out: false, px: b - a, x: (a + b) / 2, y: r, z }); id.push(used++); } };
      if (r >= L.rowMin && r <= L.rowMax) for (let s = L.start[r]; s < L.start[r + 1]; s += 2) { push(x, L.spans[s]); x = L.spans[s + 1]; }
      push(x, v.nx);
    }
    start[v.ny] = S.length;
    const link = (A, ai, ra, rb) => { for (let a = A.start[ra], b = start[rb]; a < A.start[ra + 1] && b < start[rb + 1];) { if (A.S[a] < S[b + 1] && S[b] < A.S[a + 1]) join(ai[a / 2], id[b / 2]); if (A.S[a + 1] < S[b + 1]) a += 2; else b += 2; } };
    const cur = { S, start };
    for (let r = 0; r < v.ny; r++) { if (r) link(cur, id, r - 1, r); if (before) link(before, before.id, r, r); }
    const area = new Map();
    for (let i = 0; i < id.length; i++) { const q = find(parent, id[i]); if (!info[q].out) area.set(q, (area.get(q) ?? 0) + S[i * 2 + 1] - S[i * 2]); }
    for (const [q, n] of area) { const a = n * v.px * v.py; const c = info[q].cup; if (c) c.to = z; if (a >= 12 && a > (c?.area ?? 0)) info[q].cup = { area: a, z, to: z, x: v.x0 + info[q].x * v.px, y: v.y0 + info[q].y * v.py, from: info[q].z }; }
    before = { S, start, id }; if (progress && k % 40 === 0) progress(0.6 + 0.4 * k / vc);
  });
  const trapped = [];
  for (let i = 1; i < used; i++) if (parent[i] === i && !info[i].out) { const ml = info[i].px * v.px * v.py * vz / 1000; if (ml >= 0.005) trapped.push({ ml, x: v.x0 + info[i].x * v.px, y: v.y0 + info[i].y * v.py, z: info[i].z }); }
  return { islands, trapped: trapped.sort((a, b) => b.ml - a.ml), cups: cups.sort((a, b) => b.area - a.area), volume: vol, base };
}
