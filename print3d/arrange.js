// จัดเรียงบนฐาน และหาท่าวางที่ดี
import { norm, dot, qfromto, apply, matrix } from './geom.js';

// จัดเป็นแถว ชิ้นลึกก่อน แล้วเลื่อนทั้งกลุ่มไปกลางฐาน: sizes [[กว้าง, ลึก]] → [[x, y]] (จุดกลางชิ้น) หรือ null ถ้าไม่พอที่
export function pack(sizes, W, D, gap = 3) {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b][1] - sizes[a][1] || sizes[b][0] - sizes[a][0]), out = sizes.map(() => null), rows = [];
  for (const i of order) {
    const [w, d] = sizes[i]; let row = rows.find(r => r.w + gap + w <= W && d <= r.d);
    if (!row) { const y = rows.length ? rows.at(-1).y + rows.at(-1).d + gap : 0; if (w > W || y + d > D) continue; rows.push(row = { y, d, w: -gap, ids: [] }); }
    row.ids.push([i, row.w + gap + w / 2]); row.w += gap + w;
  }
  const depth = rows.length ? rows.at(-1).y + rows.at(-1).d : 0;
  for (const r of rows) for (const [i, x] of r.ids) out[i] = [x + (W - r.w) / 2, r.y + r.d / 2 + (D - depth) / 2];
  return out;
}

// คืนควอเทอร์เนียนที่ทำให้ผิวคว่ำน้อยที่สุด (เรซิ่น) หรือก้นแบนกว้างสุดและยื่นน้อยสุด (เส้น)
export function bestRotation(tri, scale, type) {
  const m = matrix([0, 0, 0, 1], scale), n = tri.length / 9, step = Math.max(1, Math.floor(n / 40000)), N = [], bins = new Map(); let total = 0;
  for (let i = 0; i < n; i += step) {
    const t = i * 9, a = apply(m, [tri[t], tri[t + 1], tri[t + 2]]), b = apply(m, [tri[t + 3], tri[t + 4], tri[t + 5]]), c = apply(m, [tri[t + 6], tri[t + 7], tri[t + 8]]);
    const x = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), y = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), z = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), area = Math.hypot(x, y, z) / 2; if (area < 1e-9) continue;
    const u = [x / area / 2, y / area / 2, z / area / 2], k = u.map(v => Math.round(v * 12)).join(); N.push([...u, area, a]); total += area;
    const q = bins.get(k) ?? [0, 0, 0, 0]; for (let e = 0; e < 3; e++) q[e] += u[e] * area; q[3] += area; bins.set(k, q);
  }
  const flat = [...bins.values()].sort((a, b) => b[3] - a[3]).slice(0, 14).map(q => norm(q.slice(0, 3))), around = Array.from({ length: 160 }, (_, i) => { const z = 1 - (2 * i + 1) / 160, r = Math.sqrt(1 - z * z), a = i * 2.399963; return [Math.cos(a) * r, Math.sin(a) * r, z]; });
  let best = null;
  for (const d of [[0, 0, -1], ...flat, ...(type === 'fdm' ? [] : around)]) { // d = ทิศที่จะหันลงฐาน
    let hang = 0, touch = 0, low = -Infinity, top = Infinity; for (const v of N) { const p = dot(v[4], d); if (p > low) low = p; if (p < top) top = p; }
    for (const v of N) { const f = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; if (f <= 0) continue; if (type === 'fdm') { if (f > 0.999 && low - dot(v[4], d) < 0.3) touch += v[3]; else if (f > 0.72) hang += v[3]; } else hang += v[3] * f ** 3; }
    const cost = type === 'fdm' ? hang - Math.min(touch, total * 0.1) * 2 + (low - top) * 0.2 : hang + (low - top) * total * 0.0004;
    if (!best || cost < best.cost - 1e-6) best = { cost, d };
  }
  return qfromto(best.d, [0, 0, -1]);
}
