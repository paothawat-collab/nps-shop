import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from './geom.js';
import { check, normalize, fillHoles, parseFile, writeSTL, write3MF, parseSTL } from './mesh.js';
import { Slicer, analyze, bitmap } from './slice.js';
import { hollow, autoHoles, drill, voxelize } from './hollow.js';
import { Supporter, supportTris, SIZES } from './support.js';
import { pack, bestRotation } from './arrange.js';
import { gooHeader, gooLayer, gooFooter } from './goo.js';
import { PRINTERS, RESINS, layerCount, exposure, printSeconds } from './printers.js';
import { subtract } from './vendor/csg.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ได้ ${a} ควรเป็น ${b} ±${tol}`);
const box = (w, d, h, x = 0, y = 0, z = 0) => { // กล่องฐานอยู่ที่ z
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * w / 2, y + b * d / 2]), o = [];
  for (let i = 0; i < 4; i++) { const p = c[i], q = c[(i + 1) % 4]; o.push(...p, z, ...q, z, ...q, z + h, ...p, z, ...q, z + h, ...p, z + h); }
  o.push(...c[0], z, ...c[2], z, ...c[1], z, ...c[0], z, ...c[3], z, ...c[2], z, ...c[0], z + h, ...c[1], z + h, ...c[2], z + h, ...c[0], z + h, ...c[2], z + h, ...c[3], z + h);
  return new Float32Array(o);
};
const cyl = (a, b, r, n = 48) => { const o = []; G.frustum(o, a, r, b, r, n); return new Float32Array(o); };
const scene = (...parts) => { const tri = G.concat(parts.map(p => p[0])), group = new Uint8Array(tri.length / 9); let at = 0; for (const [t, g] of parts) { group.fill(g, at / 9, (at + t.length) / 9); at += t.length; } return { tri, group, box: G.bounds(tri) }; };
const sliceVolume = ({ tri, group, box: b }, px = 0.05, dz = 0.05) => { let v = 0; const n = Math.ceil(b.hi[2] / dz); new Slicer(tri, group, { x0: b.lo[0] - 1, y0: b.lo[1] - 1, px, py: px, nx: Math.ceil((b.size[0] + 2) / px), ny: Math.ceil((b.size[1] + 2) / px) }).run(dz / 2, dz, n, L => { v += L.px; }); return v * px * px * dz; };
const run = (s, o = {}) => analyze(s.tri, s.group, s.box, { layer: 0.05, ...o });

test('รูปทรงพื้นฐานปิดทึบและผิวหันออก', () => {
  const b = []; G.ball(b, [0, 0, 0], 2); const f = []; G.frustum(f, [0, 0, 5], 1, [3, 0, 0], 2); const r = []; G.bar(r, [0, 0], [10, 4], 2, 1);
  for (const [name, t] of Object.entries({ box: box(10, 20, 30), ball: new Float32Array(b), frustum: new Float32Array(f), bar: new Float32Array(r), column: G.sampleColumn() })) { const c = check(t); assert.deepEqual([c.open, c.bad], [0, 0], name); assert.ok(c.volume > 0, name); }
  near(G.volume(box(10, 20, 30)), 6000, 0.01);
});
test('หมุน ย่อขยาย และกลับด้านซ้ายขวา ผิวยังหันออก', () => {
  const m = G.matrix(G.qaxis([1, 0, 0], 90), [2, 1, 1]), t = G.bake(box(10, 20, 30), m);
  assert.deepEqual(G.bounds(t).size.map(v => Math.round(v)), [20, 30, 20]);
  near(G.volume(G.bake(box(10, 20, 30), G.matrix([0, 0, 0, 1], [-1, 1, 1]))), 6000, 0.01);
  const v = G.apply(G.matrix(G.qfromto(G.norm([1, 2, 3]), [0, 0, -1])), G.norm([1, 2, 3])); near(v[2], -1, 1e-6);
  const p = [1, 2, 3], k = G.matrix(G.qaxis(G.norm([1, 1, 0]), 33), [2, 3, 4]); G.apply(G.invert(k), G.apply(k, p)).forEach((x, i) => near(x, p[i], 1e-9));
});
test('ไฟล์ STL/OBJ/3MF ไปกลับแล้วเท่าเดิม', () => {
  const c = G.sampleColumn(), v = G.volume(c), stl = writeSTL(c); near(G.volume(parseSTL(stl.buffer)), v, 1e-3);
  const z = write3MF([{ name: 'เสา <1> & "2"', tri: c }, { name: 'กล่อง', tri: box(5, 5, 5, 40) }]), back = parseFile('a.3mf', z.buffer);
  assert.equal(back.length, 2); near(G.volume(back[0].tri), v, 1); near(G.bounds(back[1].tri).lo[0], 37.5, 1e-3); assert.equal(check(back[0].tri).open, 0);
  const ascii = 'solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1e0 0\nendloop\nendfacet\nendsolid'; assert.equal(parseFile('a.stl', new TextEncoder().encode(ascii).buffer)[0].tri.length, 9);
  const obj = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1/1/1 2/2/2 3 4\nf -4 -3 -2\n'; assert.equal(parseFile('a.obj', new TextEncoder().encode(obj).buffer)[0].tri.length, 27);
  assert.throws(() => parseFile('a.step', new ArrayBuffer(10)), /STL/); assert.throws(() => parseFile('a.stl', new ArrayBuffer(10)), /ไม่พบ/);
});
test('ตรวจรูรั่วและซ่อมได้ ผิวกลับในพลิกให้เอง', () => {
  const b = box(10, 10, 10), leaky = b.slice(0, b.length - 18); assert.equal(check(leaky).open, 4);
  const f = fillHoles(leaky); assert.equal(f.closed, 1); assert.deepEqual([check(f.tri).open, check(f.tri).bad], [0, 0]); near(G.volume(f.tri), 1000, 0.01);
  assert.ok(normalize(G.flipFaces(box(10, 10, 10))).report.volume > 0);
});
test('ตัดชั้น: ปริมาตรตรง เปลือกซ้อนกันนับครั้งเดียว โพรงและรูถูกหักออก', () => {
  near(sliceVolume(scene([box(10, 10, 10), 0])), 1000, 6);
  near(sliceVolume(scene([box(10, 10, 10), 0], [box(10, 10, 10, 5), 0])), 1500, 9);
  const inner = G.flipFaces(box(6, 6, 6, 0, 0, 2)); near(sliceVolume(scene([box(10, 10, 10), 0], [inner, 1])), 784, 6);
  // เปลือกซ้อนกัน + โพรง: โพรงต้องยังว่าง
  near(sliceVolume(scene([box(10, 10, 10), 0], [box(10, 10, 10), 0], [inner, 1])), 784, 6);
  near(sliceVolume(scene([box(10, 10, 10), 0], [cyl([0, 0, -1], [0, 0, 11], 2), 3])), 1000 - Math.PI * 40, 8);
  near(sliceVolume(scene([box(10, 10, 10), 0], [cyl([0, 0, -1], [0, 0, 11], 2), 3], [cyl([0, 0, 0], [0, 0, 10], 1), 2])), 1000 - Math.PI * 30, 8);
  const c = G.sampleColumn(); near(sliceVolume(scene([c, 0]), 0.08, 0.08), G.volume(c), 120);
});
test('กลวง: ผนังหนาตามที่ตั้ง ผิวโพรงปิดสนิทและหันเข้าหาที่ว่าง', () => {
  const b = box(40, 40, 40), h = hollow(b, 2.4), k = check(h.tri), s = G.bounds(h.tri).size;
  assert.equal(h.pockets, 1); assert.equal(k.open, 0); assert.ok(G.volume(h.tri) < 0);
  s.forEach(v => near(v, 40 - 4.8, 0.9)); near(h.volume, 35.2 ** 3, 35.2 ** 3 * 0.05);
  assert.equal(hollow(box(4, 4, 4), 2.4).pockets, 0);
});
test('รูระบายอัตโนมัติทะลุถึงโพรงจริง', () => {
  const b = box(30, 30, 40), h = hollow(b, 2), solid = scene([b, 0], [h.tri, 1]), shut = run(solid);
  assert.equal(shut.trapped.length, 1); near(shut.trapped[0].ml, h.volume / 1000, 1.5);
  for (const lift of [0, 5]) { const up = t => G.bake(t, G.matrix([0, 0, 0, 1]), [0, 0, lift]), B = up(b), C = up(h.tri), holes = autoHoles(B, C, lift, 2); assert.equal(holes.length, 2); if (!lift) for (const q of holes) near(q.a[2], q.b[2], 1e-6); assert.equal(run(scene([B, 0], [C, 1], ...holes.map(q => [cyl(q.a, q.b, 1.5), 3]))).trapped.length, 0); }
});
test('แตะเจาะรู: แตะตรงไหนรอบเสาเซาะร่องก็ทะลุถึงโพรง', () => {
  const s = 50 / 86, tri = G.bake(G.sampleColumn(), G.matrix([0, 0, 0, 1], [s, s, s])), b = G.bounds(tri), cav = hollow(tri, 2.2).tri, mid = [0, 1].map(k => (b.lo[k] + b.hi[k]) / 2), O = voxelize(tri, 0.3), C = voxelize(cav, 0.3);
  for (let deg = 0; deg < 360; deg += 6) for (const f of [0.3, 0.6]) {
    const u = [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), 0], o = [mid[0] + u[0] * 50, mid[1] + u[1] * 50, b.lo[2] + b.size[2] * f], q = G.raycast(tri, o, u.map(v => -v)), p = G.add(o, u, -q.t);
    const h = drill(cav, p, G.norm(q.n), 2.2, 1.75); assert.ok(h, `${deg}°`); assert.ok(!O.solid(...h.a), `${deg}° ปากรูอยู่นอกงาน`); assert.ok(C.solid(...h.b), `${deg}° ก้นรูอยู่ในโพรง`); assert.ok(G.dist(p, h.b) < 6, `${deg}° ไม่ยาวเกิน`);
  }
  assert.equal(drill(cav, [mid[0] + 50, mid[1], 0], [1, 0, 0], 2.2, 1.75), null);
});
test('จุดเสี่ยง: เกาะลอยและถ้วยดูด', () => {
  const t = run(scene([box(10, 10, 5), 0], [box(4, 4, 4, 12, 0, 8), 0])); assert.equal(t.islands.length, 1); near(t.islands[0].x, 12, 0.3); near(t.islands[0].z, 8, 0.1); near(t.volume, 564, 6);
  assert.equal(run(scene([box(10, 10, 5), 0])).islands.length, 0);
  const cup = run(scene([box(20, 20, 12), 0], [box(16, 16, 12, 0, 0, 2), 3])); assert.equal(cup.trapped.length, 0); assert.equal(cup.cups.length, 1); near(cup.cups[0].area, 256, 15); // ถ้วยหงาย
});
test('ซัพพอร์ต: ทุกจุดคว่ำมีต้นค้ำ ไม่ทะลุตัวงาน และไม่เหลือเกาะลอย', () => {
  const m = G.matrix(G.qaxis([1, 0, 0], 40)), c0 = G.sampleColumn(), lift = 5 - G.bounds(c0, m).lo[2], c = G.bake(c0, m, [0, 0, lift]);
  const S = new Supporter(c, [-100, -100, 100, 100]), { supports, failed } = S.auto(SIZES.medium, false); assert.ok(supports.length > 20 && supports.length < 600, String(supports.length)); assert.ok(failed <= supports.length * 0.03, `เดินเส้นไม่ได้ ${failed}`);
  for (const s of supports) { near(s.p[0][2], S.snap(...s.p[0]).c[2], 0.8); for (let i = 1; i < s.p.length - 1; i++) assert.ok(!S.V.solid(...s.p[i])); if (s.foot === 'plate') assert.equal(s.p.at(-1)[2], 0); }
  const t = supportTris(supports, S.braces(supports)), k = check(t); assert.equal(k.open, 0); assert.ok(G.bounds(t).lo[2] >= -1e-6);
  const before = run(scene([c, 0])).islands, after = run(scene([c, 0], [t, 2])).islands; assert.ok(before.length >= 1); assert.ok(after.length <= 1, JSON.stringify(after.slice(0, 5)));
});
test('ซัพพอร์ตใต้โต๊ะ: วางเต็มแผ่นและอยู่ในขอบฐาน', () => {
  const table = G.concat([box(4, 4, 20), box(30, 30, 3, 0, 0, 20)]), S = new Supporter(table, [-16, -16, 16, 16]), { supports } = S.auto(SIZES.medium, true);
  assert.ok(supports.length > 60 && supports.length < 220, String(supports.length)); for (const s of supports) for (const p of s.p) assert.ok(Math.abs(p[0]) <= 16 && Math.abs(p[1]) <= 16);
});
test('ซัพพอร์ตลงฐานไม่ได้ ให้ยืนบนตัวงาน', () => {
  const t = G.concat([box(90, 90, 3), box(4, 4, 20, 0, 0, 2.9), box(30, 30, 3, 0, 0, 22.8)]), S = new Supporter(t, [-50, -50, 50, 50]), { supports, failed } = S.auto(SIZES.medium, true);
  const on = supports.filter(s => s.foot === 'model'); assert.ok(on.length > 20, String(on.length)); assert.ok(failed <= 2, String(failed)); for (const s of on) near(s.p.at(-1)[2], 3, 0.4);
  const tri = supportTris(supports, S.braces(supports)); assert.equal(run(scene([t, 0], [tri, 2])).islands.length, 0);
});
test('จัดเรียงไม่ซ้อนกันและอยู่ในฐาน หาท่าวางได้', () => {
  const sizes = [[50, 30], [20, 80], [60, 60], [30, 30], [40, 20]], pos = pack(sizes, 210, 118, 3); assert.ok(pos.every(Boolean));
  pos.forEach((p, i) => { [0, 1].forEach(k => assert.ok(p[k] - sizes[i][k] / 2 >= -1e-9 && p[k] + sizes[i][k] / 2 <= [210, 118][k] + 1e-9)); pos.forEach((q, j) => { if (j > i) assert.ok(Math.abs(p[0] - q[0]) >= (sizes[i][0] + sizes[j][0]) / 2 + 2.9 || Math.abs(p[1] - q[1]) >= (sizes[i][1] + sizes[j][1]) / 2 + 2.9); }); });
  assert.equal(pack([[300, 10]], 210, 118)[0], null);
  const flat = G.bounds(G.bake(box(40, 30, 5), G.matrix(G.qmul(bestRotation(G.bake(box(40, 30, 5), G.matrix(G.qaxis([1, 0, 0], 37))), [1, 1, 1], 'fdm'), G.qaxis([1, 0, 0], 37))))); near(flat.size[2], 5, 0.05);
});
test('STL ที่เจาะรูแล้ว ปริมาตรตรงกับที่ตัดชั้นได้', () => {
  const b = box(20, 20, 20), h = hollow(b, 2), solid = G.concat([b, h.tri]), hole = cyl([0, 0, -1], [0, 0, 4], 2, 24), cut = subtract(solid, hole);
  near(G.volume(cut), sliceVolume(scene([b, 0], [h.tri, 1], [hole, 3])), 15);
});

/* ---------- ไฟล์ .goo ---------- */
function decode(file, p) { // ตัวอ่านแยกต่างหากตามสเปก ไว้เช็กสิ่งที่เขียน
  const v = new DataView(file.buffer, file.byteOffset), layers = v.getUint32(p.at), out = []; let o = 195477;
  for (let k = 0; k < layers; k++) {
    const head = { z: v.getFloat32(o + 6), exp: v.getFloat32(o + 10), rest: v.getFloat32(o + 26), lift: v.getFloat32(o + 30), up: v.getFloat32(o + 34) }; assert.equal(v.getUint16(o + 64), 0x0d0a); const len = v.getUint32(o + 66); o += 70; assert.equal(file[o], 0x55);
    let i = o + 1, sum = 0; const end = o + len - 1, runs = []; let px = 0;
    while (i < end) { const b = file[i++], type = b >> 6, ext = b >> 4 & 3; assert.ok(type === 0 || type === 3); let n = 0; for (let e = 0; e < ext; e++) n = n * 256 + file[i++]; n = n * 16 + (b & 15); runs.push([n, type === 3]); px += n; }
    for (let q = o + 1; q < end; q++) sum = sum + file[q] & 255; assert.equal(file[end], ~sum & 255, 'checksum'); assert.equal(v.getUint16(end + 1), 0x0d0a); o = end + 3; out.push({ ...head, runs, px });
  }
  assert.deepEqual([...file.subarray(o)], [0, 0, 0, 7, 0, 0, 0, 0x44, 0x4c, 0x50, 0]); return out;
}
test('.goo: หัวไฟล์ ชั้น และทิศภาพถูกต้อง', () => {
  for (const id of ['mars4', 'saturn4u16k']) {
    const printer = PRINTERS.find(p => p.id === id), r = { ...RESINS[0], layer: 0.5, bottom: 2, fade: 2 }, [W, H] = printer.res;
    // ตัว L ที่มุมหน้าซ้าย: ขายาวไปทางขวา ขาสั้นไปทางหลัง → ถ้ากลับด้านผิดจะจับได้
    const s = scene([box(20, 2, 2, 11, 2), 0], [box(2, 8, 2, 2, 5), 0]), n = layerCount(2, r), parts = [];
    new Slicer(s.tri, s.group, { x0: 0, y0: 0, px: printer.size[0] / W, py: printer.size[1] / H, nx: W, ny: H }).run(r.layer / 2, r.layer, n, (L, k) => { parts.push(gooLayer(L, k, { printer, r })); });
    const all = [gooHeader({ printer, r, layers: n, seconds: 100, mm3: 5, date: '2026-01-01 00:00:00' }), ...parts, gooFooter()], file = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let at = 0; for (const a of all) { file.set(a, at); at += a.length; }
    const hdr = 4 + 8 + 32 + 24 + 24 + 96 + 6 + 116 * 116 * 2 + 2 + 290 * 290 * 2 + 2, v = new DataView(file.buffer);
    assert.equal(String.fromCharCode(...file.subarray(0, 4)), 'V3.0'); assert.equal(v.getUint16(hdr + 4), W); assert.equal(v.getUint16(hdr + 6), H); assert.deepEqual([file[hdr + 8], file[hdr + 9]], [1, 0]); near(v.getFloat32(hdr + 10), printer.size[0], 1e-3); near(v.getFloat32(hdr + 22), 0.5, 1e-6);
    const L = decode(file, { at: hdr }); assert.equal(L.length, 4); assert.deepEqual(L.map(l => +l.z.toFixed(3)), [0.5, 1, 1.5, 2]); near(L[0].exp, 30, 1e-6); assert.ok(L[2].exp < 30 && L[2].exp > L[3].exp && L[3].exp > r.exp);
    near(L[0].lift, printer.tilt ? 0.05 : r.lift, 1e-6); assert.equal(L[0].rest, printer.tilt ? 0 : 1);
    const lit = new Set(); let pos = 0; for (const [len, on] of L[0].runs) { if (on) for (let q = pos; q < pos + len; q += 7) lit.add(`${Math.floor((q % W) / W * printer.size[0])},${Math.floor(Math.floor(q / W) / H * printer.size[1])}`); pos += len; } assert.equal(pos, W * H);
    const seen = (x, y) => lit.has(`${Math.floor(printer.size[0] - x)},${Math.floor(printer.size[1] - y)}`); // มองภาพปกติ (แถวบนก่อน) ต้องเป็นภาพกลับซ้ายขวาของชิ้นงานที่มองจากบน
    assert.ok(seen(19, 2) && seen(2, 7.5) && !seen(19, 7.5));
  }
});
test('เวลาพิมพ์และชั้นไล่แสง', () => {
  const r = RESINS[0], p = PRINTERS[0]; assert.equal(layerCount(10, r), 200); assert.equal(layerCount(109.83, { ...r, layer: 0.035 }), 3138); assert.equal(exposure(0, r), 30); assert.equal(exposure(50, r), 2.5);
  near(printSeconds(3138, { ...r, layer: 0.035, exp: 2.55 }, p) / 3600, 5.65, 0.15);
  assert.ok(PRINTERS.every(q => q.size.every(v => v > 50) && (q.type === 'fdm' || q.res[0] > q.res[1])));
});
