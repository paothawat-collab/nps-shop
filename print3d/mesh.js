// อ่าน/เขียนไฟล์ 3 มิติ และตรวจความสมบูรณ์ของผิว
import { unzipSync, zipSync, strToU8, strFromU8 } from './vendor/fflate.js';
import { volume, flipFaces, bounds } from './geom.js';

/* ---------- อ่านไฟล์ ---------- */
export function parseFile(name, buf) {
  const ext = name.toLowerCase().split('.').pop(), base = name.replace(/\.[^.]+$/, '');
  const parts = ext === 'stl' ? [{ name: base, tri: parseSTL(buf) }] : ext === 'obj' ? [{ name: base, tri: parseOBJ(new TextDecoder().decode(buf)) }] : ext === '3mf' ? parse3MF(new Uint8Array(buf), base) : null;
  if (!parts) throw new Error(`ยังเปิดไฟล์ .${ext} ไม่ได้ ใช้ STL, OBJ หรือ 3MF`);
  const good = parts.map(p => ({ ...p, tri: dropBroken(p.tri) })).filter(p => p.tri.length);
  if (!good.length) throw new Error('ไม่พบโมเดลในไฟล์นี้');
  return good;
}
function dropBroken(tri) { // ทิ้งสามเหลี่ยมที่มีค่าพิกัดเสีย
  let w = 0;
  for (let i = 0; i + 8 < tri.length; i += 9) {
    let ok = true;
    for (let k = 0; k < 9; k++) if (!Number.isFinite(tri[i + k])) { ok = false; break; }
    if (ok) { if (w !== i) tri.copyWithin(w, i, i + 9); w += 9; }
  }
  return w === tri.length ? tri : tri.slice(0, w);
}
export function parseSTL(buf) {
  const v = new DataView(buf), n = buf.byteLength >= 84 ? v.getUint32(80, true) : 0;
  const text = () => new TextDecoder().decode(buf);
  if (buf.byteLength !== 84 + 50 * n && /^\s*solid/.test(new TextDecoder().decode(buf.slice(0, 80)))) {
    const s = text();
    if (/facet/.test(s.slice(0, 2000))) {
      const out = [], re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; let m;
      while ((m = re.exec(s))) out.push(+m[1], +m[2], +m[3]);
      return new Float32Array(out.slice(0, out.length - out.length % 9));
    }
  }
  const count = Math.min(n, Math.floor((buf.byteLength - 84) / 50)), out = new Float32Array(Math.max(0, count) * 9);
  for (let i = 0, o = 96, w = 0; i < count; i++, o += 50) for (let k = 0; k < 36; k += 4) out[w++] = v.getFloat32(o + k, true);
  return out;
}
export function parseOBJ(s) {
  const V = [], out = [];
  for (let i = 0; i < s.length;) {
    let e = s.indexOf('\n', i); if (e < 0) e = s.length;
    const c = s.charCodeAt(i), next = s.charCodeAt(i + 1);
    if (c === 118 && (next === 32 || next === 9)) { const p = s.slice(i + 2, e).trim().split(/\s+/); V.push(+p[0], +p[1], +p[2]); }
    else if (c === 102 && (next === 32 || next === 9)) {
      const f = s.slice(i + 2, e).trim().split(/\s+/).map(t => { const k = parseInt(t, 10); return (k < 0 ? V.length / 3 + k : k - 1) * 3; });
      for (let k = 2; k < f.length; k++) for (const a of [f[0], f[k - 1], f[k]]) out.push(V[a], V[a + 1], V[a + 2]);
    }
    i = e + 1;
  }
  return new Float32Array(out);
}
const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*"([^"]*)"`))?.[1];
const UNIT = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const mat = s => { const m = s?.trim().split(/\s+/).map(Number); return m?.length === 12 && m.every(Number.isFinite) ? m : ID; };
const mul = (a, b) => { // จุดเป็นเวกเตอร์แถว: ใช้ a ก่อน แล้ว b
  const o = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c] + (r === 3 ? b[9 + c] : 0));
  return o;
};
export function parse3MF(bytes, base) {
  const zip = unzipSync(bytes, { filter: f => /\.model$/i.test(f.name) }), models = {};
  for (const [path, data] of Object.entries(zip)) {
    const xml = strFromU8(data), objs = {};
    for (const m of xml.matchAll(/<(?:\w+:)?object\s([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g)) {
      const V = [], tri = [], parts = [];
      for (const v of m[2].matchAll(/<(?:\w+:)?vertex\s([^>]*)>/g)) V.push(+attr(v[1], 'x'), +attr(v[1], 'y'), +attr(v[1], 'z'));
      for (const t of m[2].matchAll(/<(?:\w+:)?triangle\s([^>]*)>/g)) for (const k of ['v1', 'v2', 'v3']) { const a = +attr(t[1], k) * 3; tri.push(V[a], V[a + 1], V[a + 2]); }
      for (const c of m[2].matchAll(/<(?:\w+:)?component\s([^>]*)>/g)) parts.push({ id: attr(c[1], 'objectid'), path: attr(c[1], 'path'), m: mat(attr(c[1], 'transform')) });
      objs[attr(m[1], 'id')] = { name: attr(m[1], 'name'), type: attr(m[1], 'type'), tri, parts };
    }
    models['/' + path.replace(/^\//, '')] = { objs, unit: UNIT[attr(xml.match(/<(?:\w+:)?model\s([^>]*)>/)?.[1] ?? '', 'unit') ?? 'millimeter'] ?? 1, items: [...xml.matchAll(/<(?:\w+:)?item\s([^>]*)>/g)].map(i => ({ id: attr(i[1], 'objectid'), path: attr(i[1], 'path'), m: mat(attr(i[1], 'transform')) })) };
  }
  const collect = (path, id, m, out, depth = 0) => {
    const o = models[path]?.objs[id]; if (!o || depth > 8) return out;
    for (let i = 0; i < o.tri.length; i += 3) { const x = o.tri[i], y = o.tri[i + 1], z = o.tri[i + 2]; for (let c = 0; c < 3; c++) out.push(x * m[c] + y * m[3 + c] + z * m[6 + c] + m[9 + c]); }
    for (const p of o.parts) collect(p.path ?? path, p.id, mul(p.m, m), out, depth + 1);
    return out;
  };
  const root = Object.keys(models).find(k => models[k].items.length) ?? Object.keys(models)[0]; if (!root) return [];
  const M = models[root], items = M.items.length ? M.items : Object.keys(M.objs).map(id => ({ id, m: ID }));
  return items.map((it, i) => ({ name: models[it.path ?? root]?.objs[it.id]?.name || (items.length > 1 ? `${base} ${i + 1}` : base), tri: Float32Array.from(collect(it.path ?? root, it.id, it.m, []), v => v * M.unit) }));
}

/* ---------- ตรวจผิว ---------- */
// รวมมุมที่พิกัดตรงกัน → ดัชนีมุม
export function weld(tri) {
  const n = tri.length / 3, bits = new Int32Array(tri.buffer, tri.byteOffset, tri.length); let size = 1024; while (size < n) size *= 2;
  const table = new Int32Array(size).fill(-1), idx = new Uint32Array(n), first = []; let count = 0;
  for (let i = 0; i < tri.length; i++) if (tri[i] === 0) tri[i] = 0; // -0 กับ 0 ต้องนับเป็นจุดเดียวกัน
  for (let i = 0; i < n; i++) {
    const a = bits[i * 3], b = bits[i * 3 + 1], c = bits[i * 3 + 2];
    let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791); h = (h ^ (h >>> 15)) & (size - 1);
    for (;; h = (h + 1) & (size - 1)) {
      const id = table[h];
      if (id < 0) { table[h] = count; first.push(i); idx[i] = count++; break; }
      const f = first[id] * 3; if (bits[f] === a && bits[f + 1] === b && bits[f + 2] === c) { idx[i] = id; break; }
    }
  }
  return { idx, count, first };
}
function edges(idx) { // ตารางขอบ: นับว่าถูกใช้ทิศไปและทิศกลับกี่ครั้ง
  let size = 1024; while (size < idx.length) size *= 2;
  const A = new Int32Array(size).fill(-1), B = new Int32Array(size), fwd = new Uint8Array(size), bwd = new Uint8Array(size); let flat = 0;
  for (let i = 0; i < idx.length; i += 3) {
    if (idx[i] === idx[i + 1] || idx[i + 1] === idx[i + 2] || idx[i] === idx[i + 2]) { flat++; continue; }
    for (let k = 0; k < 3; k++) {
      const p = idx[i + k], q = idx[i + (k + 1) % 3], a = Math.min(p, q), b = Math.max(p, q);
      let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663); h = (h ^ (h >>> 15)) & (size - 1);
      while (A[h] >= 0 && (A[h] !== a || B[h] !== b)) h = (h + 1) & (size - 1);
      A[h] = a; B[h] = b; const t = p < q ? fwd : bwd; if (t[h] < 255) t[h]++;
    }
  }
  return { size, A, B, fwd, bwd, flat };
}
export function check(tri) {
  const w = weld(tri), e = edges(w.idx); let open = 0, bad = 0;
  for (let h = 0; h < e.size; h++) if (e.A[h] >= 0) { const s = e.fwd[h] + e.bwd[h]; if (s === 1) open++; else if (e.fwd[h] !== e.bwd[h] || s > 2) bad++; }
  return { tris: tri.length / 9, open, bad, volume: volume(tri) };
}
// จัดให้พร้อมใช้: วางกึ่งกลาง ผิวหันออก แล้วตรวจ
export function normalize(tri) {
  const b = bounds(tri), c = [0, 1, 2].map(k => (b.lo[k] + b.hi[k]) / 2);
  for (let i = 0; i < tri.length; i += 3) { tri[i] -= c[0]; tri[i + 1] -= c[1]; tri[i + 2] -= c[2]; }
  if (volume(tri) < 0) flipFaces(tri);
  return { tri, size: b.size, report: check(tri) };
}
// ปิดรูรั่ว: ไล่ขอบเปิดเป็นวง แล้วปิดด้วยพัดจากจุดกึ่งกลาง
export function fillHoles(tri) {
  const w = weld(tri), e = edges(w.idx), next = new Map(), at = id => { const i = w.first[id] * 3; return [tri[i], tri[i + 1], tri[i + 2]]; };
  for (let h = 0; h < e.size; h++) if (e.A[h] >= 0 && e.fwd[h] + e.bwd[h] === 1) { const [p, q] = e.fwd[h] ? [e.A[h], e.B[h]] : [e.B[h], e.A[h]]; next.set(p, [...(next.get(p) ?? []), q]); }
  const out = []; let closed = 0;
  for (const start of [...next.keys()]) while (next.get(start)?.length) {
    const loop = [start], seen = new Map([[start, 0]]);
    for (let p = start; ;) {
      const q = next.get(p)?.pop(); if (q === undefined) break;
      if (seen.has(q)) { // ได้วงหนึ่งแล้ว ตัดออกมาปิด
        const ringIds = loop.splice(seen.get(q)); ringIds.forEach(v => seen.delete(v));
        const P = ringIds.map(at), c = [0, 1, 2].map(k => P.reduce((s, v) => s + v[k], 0) / P.length);
        if (P.length === 3) out.push(...P[1], ...P[0], ...P[2]); else P.forEach((a, i) => out.push(...P[(i + 1) % P.length], ...a, ...c));
        closed++; if (!loop.length) break;
        loop.push(q); seen.set(q, loop.length - 1); p = q; continue;
      }
      seen.set(q, loop.length); loop.push(q); p = q;
    }
  }
  const res = new Float32Array(tri.length + out.length); res.set(tri); res.set(out, tri.length);
  return { tri: res, closed };
}

/* ---------- เขียนไฟล์ ---------- */
export function writeSTL(tri) {
  const n = tri.length / 9, buf = new ArrayBuffer(84 + n * 50), v = new DataView(buf);
  new Uint8Array(buf).set(strToU8('NPS print3d (mm)')); v.setUint32(80, n, true);
  for (let i = 0, o = 84; i < tri.length; i += 9, o += 50) {
    const ux = tri[i + 3] - tri[i], uy = tri[i + 4] - tri[i + 1], uz = tri[i + 5] - tri[i + 2], wx = tri[i + 6] - tri[i], wy = tri[i + 7] - tri[i + 1], wz = tri[i + 8] - tri[i + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz) || 1;
    v.setFloat32(o, nx / l, true); v.setFloat32(o + 4, ny / l, true); v.setFloat32(o + 8, nz / l, true);
    for (let k = 0; k < 9; k++) v.setFloat32(o + 12 + k * 4, tri[i + k], true);
  }
  return new Uint8Array(buf);
}
const xmlText = s => s.replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
export function write3MF(objects) { // objects: [{ name, tri }] พิกัดจริงบนฐาน
  const f = v => +v.toFixed(5), body = objects.map((o, i) => {
    const { idx, first } = weld(o.tri), V = first.map(k => `<vertex x="${f(o.tri[k * 3])}" y="${f(o.tri[k * 3 + 1])}" z="${f(o.tri[k * 3 + 2])}"/>`), T = [];
    for (let k = 0; k < idx.length; k += 3) if (idx[k] !== idx[k + 1] && idx[k + 1] !== idx[k + 2] && idx[k] !== idx[k + 2]) T.push(`<triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>`);
    return `<object id="${i + 1}" type="model" name="${xmlText(o.name)}"><mesh><vertices>${V.join('')}</vertices><triangles>${T.join('')}</triangles></mesh></object>`;
  });
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(`<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="th" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${body.join('')}</resources><build>${objects.map((_, i) => `<item objectid="${i + 1}"/>`).join('')}</build></model>`),
  }, { level: 6 });
}
