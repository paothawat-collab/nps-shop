// งานหนักทั้งหมดทำที่นี่ หน้าจอจะได้ไม่ค้าง
import * as G from './geom.js';
import { parseFile, normalize, fillHoles, check, writeSTL, write3MF } from './mesh.js';
import { hollow, autoHoles } from './hollow.js';
import { Slicer, analyze } from './slice.js';
import { Supporter, supportTris } from './support.js';
import { gooHeader, gooLayer, gooFooter } from './goo.js';
import { printSeconds } from './printers.js';

const mesh = new Map(); let supporter, scene;
const holeTri = (it, h) => { const w = p => G.add(G.apply(it.m, p), it.t), out = []; G.frustum(out, w(h.a), h.r, w(h.b), h.r, 24); return new Float32Array(out); };
const supTri = (it, raft) => it.sup ? G.bake(supportTris(it.sup.list, it.sup, raft), [1, 0, 0, 0, 1, 0, 0, 0, 1], [it.t[0], it.t[1], 0]) : new Float32Array(0);
function build({ key, items, raft }) { // รวมทุกชิ้นบนฐาน พร้อมบอกว่าอะไรเป็นเนื้อ โพรง ซัพพอร์ต รู
  if (scene?.key === key) return scene;
  const parts = [];
  for (const it of items) { parts.push([G.bake(mesh.get(it.mesh), it.m, it.t), 0]); if (it.cavity) parts.push([G.bake(mesh.get(it.cavity), it.m, it.t), 1]); for (const h of it.holes) parts.push([holeTri(it, h), 3]); parts.push([supTri(it, raft), 2]); }
  const tri = G.concat(parts.map(p => p[0])), group = new Uint8Array(tri.length / 9); let at = 0;
  for (const [t, g] of parts) { group.fill(g, at, at += t.length / 9); }
  return scene = { key, tri, group, box: G.bounds(tri) };
}
const forSupport = ({ key, item, area }) => supporter?.key === key ? supporter : supporter = Object.assign(new Supporter(G.bake(mesh.get(item.mesh), item.m, [0, 0, item.t[2]]), area), { key });
async function solidParts(items, raft) { // ตัวงาน + โพรง ที่เจาะรูจริงแล้ว แยกจากซัพพอร์ต
  const out = [];
  for (const it of items) {
    let tri = G.bake(mesh.get(it.mesh), it.m, it.t); if (it.cavity) tri = G.concat([tri, G.bake(mesh.get(it.cavity), it.m, it.t)]);
    if (it.holes.length) { const { subtract } = await import('./vendor/csg.js'); for (const h of it.holes) tri = subtract(tri, holeTri(it, h)); }
    out.push({ name: it.name, tri: G.concat([tri, supTri(it, raft)]) });
  }
  return out;
}

const ops = {
  mesh({ id, tri }) { mesh.set(id, tri); },
  drop({ id }) { mesh.delete(id); },
  parse({ name, buf }) { return parseFile(name, buf).map(p => ({ name: p.name, ...normalize(p.tri) })); },
  fill({ id }) { const { tri, closed } = fillHoles(mesh.get(id)); return { tri, closed, report: check(tri) }; },
  hollow({ id, scale, wall }, tell) {
    const I = [0, 0, 0, 1], r = hollow(G.bake(mesh.get(id), G.matrix(I, scale)), wall, tell); if (!r.pockets) return r;
    const tri = G.bake(r.tri, G.matrix(I, scale.map(s => 1 / s))); if (G.volume(tri) > 0) G.flipFaces(tri); return { ...r, tri };
  },
  holes({ item, wall }) { return autoHoles(G.bake(mesh.get(item.mesh), item.m, item.t), G.bake(mesh.get(item.cavity), item.m, item.t), item.lift, wall); },
  support(a, tell) { const s = forSupport(a); tell(0.3); const r = s.auto(a.size, a.item.lift < 0.05, tell); return { ...r, ...s.braces(r.supports) }; },
  addSupports(a) { // จุดที่แตะเอง หรือจุดเสี่ยงที่ให้เติม
    const s = forSupport(a), list = [...a.list]; let failed = 0;
    for (const p of a.points) { const at = p.n ? p : s.snap(...p.c), r = s.route(at.c, at.n, a.size); if (r) list.push(r); else failed++; }
    return { supports: list, failed, ...s.braces(list) };
  },
  analyze(a, tell) { const s = build(a); return { ...analyze(s.tri, s.group, s.box, { layer: a.layer, progress: tell }), top: s.box.hi[2] }; },
  layer(a) { // ภาพหน้าตัดชั้นเดียวสำหรับดูบนจอ
    const s = build(a), px = Math.max(0.05, Math.max(s.box.size[0], s.box.size[1]) / 1100), g = { x0: s.box.lo[0] - px, y0: s.box.lo[1] - px, px, py: px, nx: Math.ceil(s.box.size[0] / px) + 2, ny: Math.ceil(s.box.size[1] / px) + 2 };
    const L = new Slicer(s.tri, s.group, g).layerAt(a.z), img = new Uint32Array(g.nx * g.ny);
    for (let r = L.rowMin; r <= L.rowMax; r++) for (let i = L.start[r]; i < L.start[r + 1]; i += 2) img.fill(0xffffffff, (g.ny - 1 - r) * g.nx + L.spans[i], (g.ny - 1 - r) * g.nx + L.spans[i + 1]);
    return { ...g, img, area: L.px * px * px };
  },
  goo(a, tell) {
    const s = build(a), { printer: p, r } = a, [W, H] = p.res, n = a.layers, chunks = [], S = new Slicer(s.tri, s.group, { x0: 0, y0: 0, px: p.size[0] / W, py: p.size[1] / H, nx: W, ny: H });
    let px = 0, hold = [], size = 0; const flush = () => { chunks.push(new Blob(hold)); hold = []; size = 0; };
    S.run(r.layer / 2, r.layer, n, (L, k) => { px += L.px; const b = gooLayer(L, k, { printer: p, r }); hold.push(b); size += b.length; if (size > 4e6) flush(); if (k % 25 === 0) tell(k / n); });
    flush(); const mm3 = px * (p.size[0] / W) * (p.size[1] / H) * r.layer;
    return { blob: new Blob([gooHeader({ printer: p, r, layers: n, seconds: printSeconds(n, r, p), mm3, small: a.small, big: a.big, date: a.date }), ...chunks, gooFooter()], { type: 'application/octet-stream' }), mm3 };
  },
  async stl(a) { return new Blob([writeSTL(G.concat((await solidParts(a.items, a.raft)).map(p => p.tri)))], { type: 'model/stl' }); },
  async '3mf'(a) { return new Blob([write3MF(await solidParts(a.items, a.raft))], { type: 'model/3mf' }); },
};
const buffers = (v, out = new Set()) => { if (ArrayBuffer.isView(v)) out.add(v.buffer); else if (v && typeof v === 'object' && !(v instanceof Blob)) for (const x of Object.values(v)) if (x && typeof x === 'object') buffers(x, out); return out; };
let queue = Promise.resolve();
self.onmessage = ({ data: { id, op, args } }) => { queue = queue.then(async () => {
  try { const result = await ops[op](args, p => postMessage({ id, progress: p })); postMessage({ id, result }, op === 'mesh' ? [] : [...buffers(result)]); }
  catch (e) { postMessage({ id, error: e instanceof RangeError ? 'หน่วยความจำไม่พอ ลองลดจำนวนชิ้นหรือใช้ไฟล์ที่ละเอียดน้อยลง' : e.message }); }
}); };
