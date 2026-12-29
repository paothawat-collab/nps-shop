// คณิตพื้นฐาน: การหมุน การย่อขยาย และรูปทรงง่าย ๆ (หน่วยเป็นมิลลิเมตร แกน Z ชี้ขึ้นจากฐาน)
// "tri" ทั้งแอพคือ Float32Array สามเหลี่ยมละ 9 ค่า (x,y,z ของ 3 มุม) เวียนทวนเข็มเมื่อมองจากข้างนอก

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ควอเทอร์เนียน [x,y,z,w]
export const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const qaxis = (axis, deg) => { const h = deg * Math.PI / 360, s = Math.sin(h); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)]; };
export function qfromto(a, b) { // หมุนเวกเตอร์หน่วย a ไปทับ b
  const d = dot(a, b);
  if (d < -0.999999) return [...norm(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0])), 0];
  const c = cross(a, b), l = Math.hypot(c[0], c[1], c[2], 1 + d);
  return [c[0] / l, c[1] / l, c[2] / l, (1 + d) / l];
}

// เมทริกซ์ 3x3 (เรียงตามแถว) = หมุน × ย่อขยาย
export function matrix(q, s = [1, 1, 1]) {
  const [x, y, z, w] = q;
  return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y - z * w) * s[1], 2 * (x * z + y * w) * s[2],
    2 * (x * y + z * w) * s[0], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z - x * w) * s[2],
    2 * (x * z - y * w) * s[0], 2 * (y * z + x * w) * s[1], (1 - 2 * (x * x + y * y)) * s[2]];
}
export const apply = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[6] * p[0] + m[7] * p[1] + m[8] * p[2]];
export const det = m => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
export function invert(m) {
  const d = 1 / det(m);
  return [(m[4] * m[8] - m[5] * m[7]) * d, (m[2] * m[7] - m[1] * m[8]) * d, (m[1] * m[5] - m[2] * m[4]) * d,
    (m[5] * m[6] - m[3] * m[8]) * d, (m[0] * m[8] - m[2] * m[6]) * d, (m[2] * m[3] - m[0] * m[5]) * d,
    (m[3] * m[7] - m[4] * m[6]) * d, (m[1] * m[6] - m[0] * m[7]) * d, (m[0] * m[4] - m[1] * m[3]) * d];
}

export function bake(tri, m, t = [0, 0, 0], out = new Float32Array(tri.length), at = 0) {
  const flip = det(m) < 0; // กลับด้านแล้วต้องสลับมุม ไม่งั้นผิวจะหันเข้าใน
  for (let i = 0; i < tri.length; i += 3) {
    const x = tri[i], y = tri[i + 1], z = tri[i + 2], k = (i / 3) % 3, o = at + i + (flip && k ? (k === 1 ? 3 : -3) : 0);
    out[o] = m[0] * x + m[1] * y + m[2] * z + t[0]; out[o + 1] = m[3] * x + m[4] * y + m[5] * z + t[1]; out[o + 2] = m[6] * x + m[7] * y + m[8] * z + t[2];
  }
  return out;
}
export function bounds(tri, m) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i += 3) {
    let x = tri[i], y = tri[i + 1], z = tri[i + 2];
    if (m) { const a = m[0] * x + m[1] * y + m[2] * z, b = m[3] * x + m[4] * y + m[5] * z; z = m[6] * x + m[7] * y + m[8] * z; x = a; y = b; }
    if (x < lo[0]) lo[0] = x; if (x > hi[0]) hi[0] = x;
    if (y < lo[1]) lo[1] = y; if (y > hi[1]) hi[1] = y;
    if (z < lo[2]) lo[2] = z; if (z > hi[2]) hi[2] = z;
  }
  return { lo, hi, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}
export function volume(tri) {
  let v = 0;
  for (let i = 0; i < tri.length; i += 9) {
    const ax = tri[i], ay = tri[i + 1], az = tri[i + 2], bx = tri[i + 3], by = tri[i + 4], bz = tri[i + 5], cx = tri[i + 6], cy = tri[i + 7], cz = tri[i + 8];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}
export function flipFaces(tri) {
  for (let i = 0; i < tri.length; i += 9) for (let k = 3; k < 6; k++) { const v = tri[i + k]; tri[i + k] = tri[i + k + 3]; tri[i + k + 3] = v; }
  return tri;
}
export function concat(list) {
  const out = new Float32Array(list.reduce((n, a) => n + a.length, 0)); let at = 0;
  for (const a of list) { out.set(a, at); at += a.length; }
  return out;
}

// ยิงเส้นหาผิวที่ใกล้ที่สุด คืน { t, i, n } (n = ทิศผิว)
export function raycast(tri, o, d, tmin = 1e-6) {
  let best = Infinity, hit = -1;
  for (let i = 0; i < tri.length; i += 9) {
    const ax = tri[i], ay = tri[i + 1], az = tri[i + 2], e1x = tri[i + 3] - ax, e1y = tri[i + 4] - ay, e1z = tri[i + 5] - az, e2x = tri[i + 6] - ax, e2y = tri[i + 7] - ay, e2z = tri[i + 8] - az;
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, D = e1x * px + e1y * py + e1z * pz;
    if (D > -1e-14 && D < 1e-14) continue;
    const f = 1 / D, sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az, u = f * (sx * px + sy * py + sz * pz);
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = f * (d[0] * qx + d[1] * qy + d[2] * qz);
    if (v < 0 || u + v > 1) continue;
    const t = f * (e2x * qx + e2y * qy + e2z * qz);
    if (t > tmin && t < best) { best = t; hit = i; }
  }
  return hit < 0 ? null : { t: best, i: hit, n: faceNormal(tri, hit) };
}
export const faceNormal = (t, i) => norm(cross([t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]], [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]]));

/* ---------- รูปทรงปิดทึบสำหรับซัพพอร์ตและรูระบาย ---------- */
function ring(c, dir, r, sides) {
  const a = norm(Math.abs(dir[2]) > 0.9 ? cross(dir, [1, 0, 0]) : cross(dir, [0, 0, 1])), b = cross(dir, a);
  return Array.from({ length: sides }, (_, i) => { const w = i / sides * 2 * Math.PI, u = Math.cos(w) * r, v = Math.sin(w) * r; return [c[0] + a[0] * u + b[0] * v, c[1] + a[1] * u + b[1] * v, c[2] + a[2] * u + b[2] * v]; });
}
export function frustum(out, p, r0, q, r1, sides = 8) { // กรวยตัดปิดหัวท้าย จาก p ไป q
  const d = norm(add(q, p, -1)), A = ring(p, d, r0, sides), B = ring(q, d, r1, sides);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    out.push(...A[i], ...A[j], ...B[j], ...A[i], ...B[j], ...B[i], ...p, ...A[j], ...A[i], ...q, ...B[i], ...B[j]);
  }
}
export function ball(out, c, r, sides = 8) {
  const rows = [-1, 0, 1].map(k => ring([c[0], c[1], c[2] + r * Math.sin(k * Math.PI / 4)], [0, 0, 1], r * Math.cos(k * Math.PI / 4), sides)), lo = [c[0], c[1], c[2] - r], hi = [c[0], c[1], c[2] + r];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    out.push(...lo, ...rows[0][j], ...rows[0][i], ...hi, ...rows[2][i], ...rows[2][j]);
    for (let k = 0; k < 2; k++) out.push(...rows[k][i], ...rows[k][j], ...rows[k + 1][j], ...rows[k][i], ...rows[k + 1][j], ...rows[k + 1][i]);
  }
}
export function bar(out, a, b, w, h) { // คานแบนบนฐาน กว้าง w สูง h
  const d = norm([b[0] - a[0], b[1] - a[1], 0]), s = [-d[1] * w / 2, d[0] * w / 2], c = [[a[0] - s[0], a[1] - s[1]], [b[0] - s[0], b[1] - s[1]], [b[0] + s[0], b[1] + s[1]], [a[0] + s[0], a[1] + s[1]]];
  for (let i = 0; i < 4; i++) { const p = c[i], q = c[(i + 1) % 4]; out.push(...p, 0, ...q, 0, ...q, h, ...p, 0, ...q, h, ...p, h); }
  out.push(...c[0], 0, ...c[2], 0, ...c[1], 0, ...c[0], 0, ...c[3], 0, ...c[2], 0, ...c[0], h, ...c[1], h, ...c[2], h, ...c[0], h, ...c[2], h, ...c[3], h);
}

// ชิ้นตัวอย่าง: เสาโรมันจิ๋ว ร่องรอบต้น หัวเสาบาน (มีส่วนยื่นให้ลองซัพพอร์ต)
export function sampleColumn() {
  const prof = [[0, 17], [4, 17], [4.6, 15.6], [6, 16.4], [8, 16.4], [9.4, 14.2], [11, 12.8], [13, 12.2], [40, 11.6], [64, 10.4], [66, 10.6], [67, 11.6], [68.4, 11.6], [69.4, 10.8], [72, 11.4], [76, 14], [79, 17.6], [80, 18.4], [86, 18.4]];
  const N = 192, rows = prof.flatMap(([z, r], i) => { const n = i === 7 || i === 8 ? 24 : i ? 1 : 0, [z0, r0] = prof[i - 1] ?? []; return n > 1 ? Array.from({ length: n }, (_, k) => [z0 + (z - z0) * (k + 1) / n, r0 + (r - r0) * (k + 1) / n]) : [[z, r]]; });
  const pt = ([z, r], i) => {
    const a = i / N * 2 * Math.PI, inFlute = z > 13 && z < 64 ? Math.min(1, (z - 13) / 3, (64 - z) / 3) : 0;
    let R = r - inFlute * 1.1 * Math.abs(Math.sin(a * 8)) ** 0.8;
    if (z >= 79 || z <= 4) { const c = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))); R = Math.min(r / c, r * 1.32); } // แผ่นฐานและแผ่นหัวเป็นสี่เหลี่ยม
    return [Math.cos(a) * R, Math.sin(a) * R, z];
  };
  const out = [], P = rows.map(r => Array.from({ length: N }, (_, i) => pt(r, i))), lo = [0, 0, rows[0][0]], hi = [0, 0, rows.at(-1)[0]], T = P.at(-1);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    out.push(...lo, ...P[0][j], ...P[0][i], ...hi, ...T[i], ...T[j]);
    for (let k = 0; k + 1 < P.length; k++) out.push(...P[k][i], ...P[k][j], ...P[k + 1][j], ...P[k][i], ...P[k + 1][j], ...P[k + 1][i]);
  }
  return new Float32Array(out);
}
