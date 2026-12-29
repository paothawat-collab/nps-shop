import * as G from './geom.js';
import { View } from './view.js';
import { PRINTERS, RESINS, FIELDS, layerCount, printSeconds } from './printers.js';
import { SIZES } from './support.js';
import { drill } from './hollow.js';
import { pack, bestRotation } from './arrange.js';
import { zipSync, unzipSync, strToU8, strFromU8 } from './vendor/fflate.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const num = (v, d = 0) => v.toLocaleString('th-TH', { minimumFractionDigits: d, maximumFractionDigits: d });
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('print3d.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('print3d.' + k, JSON.stringify(v)); } catch { /* ที่เก็บเต็มหรือปิดอยู่ ใช้งานต่อได้ */ } },
};
let toastTimer;
const toast = text => { $('toast').textContent = text; $('toast').hidden = !text; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000); };

/* ---------- ข้อมูลงาน ---------- */
// ชิ้นงานแก้โดยสร้างก้อนใหม่เสมอ ย้อนกลับจึงแค่หยิบก้อนเก่ามาใช้
const meshes = new Map(); // id → { tri, report }
const S = { items: [], sel: [], step: 'files', printer: store.get('printer', PRINTERS[0].id), custom: store.get('custom', [200, 120, 200]), resin: store.get('resin', { ...RESINS[0] }), sup: { size: 'medium', gap: 3, lift: 5, raft: true, ...store.get('sup', {}) }, drag: matchMedia('(pointer:coarse)').matches ? 'look' : 'move', supMode: 'look', layer: 1 };
const history = []; let risk = null, view, uid = Date.now();
const newId = () => 'm' + (uid++).toString(36);
const printer = () => PRINTERS.find(p => p.id === S.printer) ?? { id: S.printer, name: S.printer === 'custom-fdm' ? 'เครื่องเส้นของฉัน' : 'เครื่องเรซิ่นของฉัน', type: S.printer === 'custom-fdm' ? 'fdm' : 'resin', size: S.custom };
const isResin = () => printer().type === 'resin';
const STEPS = [['files', 'จัดงาน'], ['place', 'วางงาน'], ['hollow', 'กลวง เจาะรู'], ['support', 'ซัพพอร์ต'], ['check', 'จำลองปริ้น'], ['resin', 'ค่าเรซิ่น'], ['export', 'ส่งออก']];
const steps = () => STEPS.filter(([id]) => isResin() || ['files', 'place', 'export'].includes(id));

const memo = new WeakMap();
function world(it) { // ตำแหน่งจริงบนฐานของชิ้นงาน
  let w = memo.get(it); if (w) return w;
  const m = G.matrix(it.rot, it.scale), b = G.bounds(meshes.get(it.mesh).tri, m), t = [it.x, it.y, it.lift - b.lo[2]], box = { lo: G.add(b.lo, t), hi: G.add(b.hi, t), size: b.size }, all = { lo: [...box.lo], hi: [...box.hi] };
  for (const s of it.sup?.list ?? []) for (const p of s.p) for (const k of [0, 1]) { const v = p[k] + (k ? it.y : it.x), r = s.rad + (p[2] === 0 ? 1.7 : 0); all.lo[k] = Math.min(all.lo[k], v - r); all.hi[k] = Math.max(all.hi[k], v + r); }
  memo.set(it, w = { m, t, box, all }); return w;
}
const outside = it => { const { all } = world(it), s = printer().size; return all.lo[0] < -0.01 || all.lo[1] < -0.01 || all.hi[0] > s[0] + 0.01 || all.hi[1] > s[1] + 0.01 || all.hi[2] > s[2] + 0.01; };
const picked = () => S.sel.length ? S.items.filter(i => S.sel.includes(i.id)) : S.items;
const one = () => S.sel.length === 1 ? S.items.find(i => i.id === S.sel[0]) : S.items.length === 1 ? S.items[0] : null;
const sceneBox = () => S.items.length ? S.items.map(i => world(i).all).reduce((a, b) => ({ lo: a.lo.map((v, k) => Math.min(v, b.lo[k])), hi: a.hi.map((v, k) => Math.max(v, b.hi[k])) })) : null;
const height = () => sceneBox()?.hi[2] ?? 0;

const keys = new WeakMap(); let keyNo = 0;
const sceneKey = () => { if (!keys.has(S.items)) keys.set(S.items, ++keyNo); return `${keys.get(S.items)}/${S.sup.raft}`; };
const spec = it => { const { m, t } = world(it); return { name: it.name, mesh: it.mesh, cavity: it.cavity, m, t, lift: it.lift, holes: it.holes, sup: it.sup }; };
const sceneArgs = () => ({ key: sceneKey(), items: S.items.map(spec), raft: S.sup.raft });

function commit(items, sel = S.sel) {
  history.push({ items: S.items, sel: S.sel }); if (history.length > 40) history.shift();
  S.items = items; S.sel = sel.filter(id => items.some(i => i.id === id)); refresh(); autosave();
  const live = new Set([S, ...history].flatMap(h => h.items.flatMap(i => [i.mesh, i.cavity]))); // ผิวที่ย้อนกลับไปหาไม่ได้แล้ว คืนหน่วยความจำ
  for (const id of meshes.keys()) if (!live.has(id)) { meshes.delete(id); if (sent.delete(id)) post('drop', { id }); }
}
const patch = (list, fn) => { const ids = new Set(list.map(i => i.id)); commit(S.items.map(it => ids.has(it.id) ? { ...it, ...fn(it) } : it)); };
function reshape(list, fn, resize = false) { // หมุนหรือย่อขยายแล้ว ของเดิมใช้ต่อไม่ได้
  if (!list.length) return;
  const lost = [list.some(i => i.sup) && 'ซัพพอร์ต', resize && list.some(i => i.cavity) && 'โพรงและรู'].filter(Boolean);
  patch(list, it => ({ ...fn(it), sup: null, ...(resize && it.cavity ? { cavity: null, saved: 0, holes: [] } : {}) })); view.fit(sceneBox());
  if (lost.length) toast(`ลบ${lost.join('กับ')}เดิมแล้ว เพราะชิ้นงานเปลี่ยน ทำใหม่ในขั้นถัดไป หรือกดย้อนกลับ`);
}
$('undo').onclick = () => { const h = history.pop(); if (!h) return; S.items = h.items; S.sel = h.sel.filter(id => h.items.some(i => i.id === id)); refresh(); autosave(); };

/* ---------- ตัวประมวลผลเบื้องหลัง ---------- */
let worker, sent, waiting = new Map(), callNo = 0;
function boot() {
  worker = new Worker('worker.js', { type: 'module' }); sent = new Set();
  worker.onmessage = ({ data: { id, progress, result, error } }) => { const w = waiting.get(id); if (!w) return; if (progress !== undefined) return w.tell?.(progress); waiting.delete(id); error !== undefined ? w.no(new Error(error)) : w.ok(result); };
  worker.onerror = e => { e.preventDefault(); for (const w of waiting.values()) w.no(new Error('ตัวประมวลผลหยุดทำงาน อาจเพราะหน่วยความจำไม่พอ')); waiting.clear(); worker.terminate(); boot(); };
}
const post = (op, args, tell, transfer = []) => new Promise((ok, no) => { const id = ++callNo; waiting.set(id, { ok, no, tell }); worker.postMessage({ id, op, args }, transfer); });
function call(op, args, tell, transfer) {
  const need = new Set([args.id, args.item?.mesh, args.item?.cavity, ...(args.items ?? []).flatMap(i => [i.mesh, i.cavity])].filter(Boolean));
  for (const id of need) if (!sent.has(id)) { sent.add(id); post('mesh', { id, tri: meshes.get(id).tri }).catch(() => {}); }
  return post(op, args, tell, transfer);
}
const CANCEL = new Error('cancel'); let active = 0;
async function job(text, fn) { // งานที่ต้องรอ: มีแถบความคืบหน้าและหยุดได้
  if (active) return; active = 1; $('busyText').textContent = text; $('bar').removeAttribute('value'); const timer = setTimeout(() => { $('busy').hidden = false; $('cancel').focus(); }, 200);
  try { return await fn(p => { $('bar').value = p; }, t => { $('busyText').textContent = t; }); }
  catch (e) { if (e !== CANCEL) { console.error(e); toast(`${text} ไม่สำเร็จ: ${e.message}`); } }
  finally { clearTimeout(timer); $('busy').hidden = true; active = 0; }
}
$('cancel').onclick = () => { worker.terminate(); for (const w of waiting.values()) w.no(CANCEL); waiting.clear(); boot(); };

/* ---------- 1 จัดงาน ---------- */
async function addFiles(files) {
  const list = [...files], project = list.find(f => /\.p3d$/i.test(f.name)); if (project) return openProject(project);
  if (!list.length) return;
  await job('กำลังเปิดไฟล์', async (tell, say) => {
    const fresh = [], failed = [];
    for (const f of list) { say(`กำลังเปิด ${f.name}`); try { const buf = await f.arrayBuffer(); fresh.push(...await call('parse', { name: f.name, buf }, tell, [buf])); } catch (e) { if (e === CANCEL) throw e; failed.push(`${f.name}: ${e.message}`); } }
    if (fresh.length) addMeshes(fresh); if (failed.length) toast(failed.join('\n'));
  });
}
function addMeshes(list) {
  const fresh = list.map(p => { const id = newId(); meshes.set(id, { tri: p.tri, report: p.report }); return { id: newId(), name: p.name, mesh: id, x: 0, y: 0, lift: 0, rot: [0, 0, 0, 1], scale: [1, 1, 1], cavity: null, saved: 0, holes: [], sup: null }; });
  commit(arranged([...S.items, ...fresh]), fresh.map(i => i.id)); view.look('iso', sceneBox());
}
const addSample = () => { const tri = G.sampleColumn(); tri.forEach((v, i) => { if (i % 3 === 2) tri[i] = v - 43; }); addMeshes([{ name: 'เสาโรมันจิ๋ว (ตัวอย่าง)', tri, report: { tris: tri.length / 9, open: 0, bad: 0, volume: G.volume(tri) } }]); };
for (const id of ['add', 'add2']) $(id).onclick = () => $('file').click();
for (const id of ['sample', 'sample2']) $(id).onclick = addSample;
$('file').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
for (const [name, on] of [['dragenter', 1], ['dragover', 1], ['dragleave', 0], ['drop', 0]]) addEventListener(name, e => { e.preventDefault(); $('stage').classList.toggle('drop', !!on); if (name === 'drop') addFiles(e.dataTransfer.files); });

const issue = (cls, title, text, ...more) => el('li', { className: cls }, el('strong', { textContent: title }), ...(text ? [el('span', { className: 'soft', textContent: text })] : []), ...more);
const button = (text, onclick, cls = 'btn') => el('button', { className: cls, textContent: text, onclick });
function fitScale(it) { const { size } = world(it).box, s = printer().size; return Math.min((s[0] - 4) / size[0], (s[1] - 4) / size[1], (s[2] - 8) / size[2]); }
const rescale = (it, k) => reshape([it], i => ({ scale: i.scale.map(v => v * k) }), true);
const refit = (it, k) => { rescale(it, k); if (S.items.some(outside)) { S.items = arranged(S.items); refresh(); } view.fit(sceneBox()); }; // ขยาย/ย่อมาก ๆ แล้วชิ้นอาจหลุดฐานหรือหลุดภาพ
function health() {
  const it = one(), box = $('health'); box.replaceChildren(); if (!it) return;
  const { report: r } = meshes.get(it.mesh), size = world(it).box.size, big = Math.max(...size), ul = el('ul', { className: 'issues' });
  if (big < 3) ul.append(issue('bad', 'ชิ้นงานเล็กผิดปกติ', 'ไฟล์อาจใช้หน่วยอื่น ลองขยายตามหน่วยเดิม', el('div', { className: 'chips' }, button('จากเซนติเมตร ×10', () => refit(it, 10), ''), button('จากนิ้ว ×25.4', () => refit(it, 25.4), ''), button('จากเมตร ×1000', () => refit(it, 1000), ''))));
  if (outside(it) && fitScale(it) < 1) ul.append(issue('bad', 'ใหญ่กว่าพื้นที่พิมพ์', `เครื่องนี้พิมพ์ได้ ${printer().size.map(v => num(v)).join(' × ')} มม.`, button('ย่อให้พอดีเครื่อง', () => refit(it, fitScale(it) * 0.999))));
  if (r.open) ul.append(issue('bad', `ผิวรั่ว ${num(r.open)} ขอบ`, 'ผิวไม่ปิดสนิท อาจพิมพ์แล้วแหว่ง', button('ซ่อมรูรั่ว', () => repair(it))));
  if (r.bad) ul.append(issue('', `ผิวซ้อนหรือหันสลับ ${num(r.bad)} ขอบ`, 'มักยังพิมพ์ได้ ดูให้แน่ใจในขั้นจำลองปริ้น'));
  if (!r.open && !r.bad) ul.append(issue('ok', 'ผิวปิดสนิท พร้อมใช้'));
  box.append(el('h3', { textContent: 'ผลตรวจไฟล์' }), el('dl', {}, el('dt', { textContent: 'สามเหลี่ยม' }), el('dd', { textContent: num(r.tris) }), el('dt', { textContent: 'ขนาด (มม.)' }), el('dd', { textContent: size.map(v => num(v, 1)).join(' × ') }), el('dt', { textContent: 'ปริมาตร' }), el('dd', { textContent: `${num(solidMl(it), 1)} มล.` })), ul);
}
const repair = it => job('กำลังซ่อมผิว', async () => { const r = await call('fill', { id: it.mesh }), id = newId(); meshes.set(id, { tri: r.tri, report: r.report }); patch([it], () => ({ mesh: id })); toast(r.report.open ? `ปิดได้ ${r.closed} รู แต่ยังรั่วอีก ${r.report.open} ขอบ` : `ปิดรูรั่ว ${r.closed} รูแล้ว`); });

/* ---------- 2 วางงาน ---------- */
function arranged(items) {
  const [W, D] = printer().size, pos = pack(items.map(i => { const b = world(i).all; return [b.hi[0] - b.lo[0], b.hi[1] - b.lo[1]]; }), W, D); let spill = 0;
  return items.map((it, i) => { const b = world(it).all, c = pos[i] ?? [W + 20 + (b.hi[0] - b.lo[0]) / 2 + 12 * spill++, D / 2]; return { ...it, x: it.x + c[0] - (b.lo[0] + b.hi[0]) / 2, y: it.y + c[1] - (b.lo[1] + b.hi[1]) / 2 }; });
}
$('arrange').onclick = () => { const next = arranged(S.items); commit(next); if (next.some(outside)) toast('ฐานไม่พอวางทุกชิ้น ชิ้นที่ล้นอยู่ด้านขวาของฐาน'); };
$('orient').onclick = () => { reshape(picked(), it => ({ rot: bestRotation(meshes.get(it.mesh).tri, it.scale, printer().type), lift: 0 })); S.items = arranged(S.items); refresh(); view.fit(sceneBox()); };
[['X', [1, 0, 0], 'หน้า–หลัง'], ['Y', [0, 1, 0], 'ซ้าย–ขวา'], ['Z', [0, 0, 1], 'รอบตัว']].forEach(([n, axis, label]) => $('turns').append(el('span', { textContent: label }), ...[-1, 1].map(s => el('button', { className: 'btn', textContent: s < 0 ? '↺' : '↻', ariaLabel: `หมุน${label} ${s < 0 ? 'ทวน' : 'ตาม'} (แกน ${n})`, onclick: () => reshape(picked(), it => ({ rot: G.qmul(G.qaxis(axis, s * $('turn').value), it.rot) })) }))));
['sx', 'sy', 'sz'].forEach((id, k) => $(id).onchange = e => { const it = one(), v = +e.target.value; if (it && v > 0) rescale(it, v / world(it).box.size[k]); else refresh(); });
$('pct').onchange = e => { const v = +e.target.value / 100; if (v > 0) reshape(picked(), it => ({ scale: it.scale.map(s => Math.sign(s) * v) }), true); else refresh(); };
$('mirror').onclick = () => reshape(picked(), it => ({ scale: [-it.scale[0], it.scale[1], it.scale[2]] }));
const seg = (id, get, set) => { const b = [...$(id).children]; b.forEach(n => { n.setAttribute('role', 'radio'); n.onclick = () => { set(n.dataset.v); refresh(); }; }); return () => b.forEach(n => n.setAttribute('aria-checked', n.dataset.v === get())); };
const showDrag = seg('dragMode', () => S.drag, v => { S.drag = v; }), showSup = seg('supMode', () => S.supMode, v => { S.supMode = v; }), showSize = seg('supSize', () => S.sup.size, v => { S.sup.size = v; S.sup.gap = SIZES[v].gap; store.set('sup', S.sup); });

/* ---------- 3 กลวง เจาะรู ---------- */
$('doHollow').onclick = () => job('กำลังทำกลวง', async (tell, say) => {
  const list = picked(), wall = +$('wall').value, got = new Map(); if (!list.length) return toast('ยังไม่มีชิ้นงาน');
  for (const it of list) { say(`กำลังทำกลวง ${it.name}`); const r = await call('hollow', { id: it.mesh, scale: it.scale, wall }, tell); if (!r.pockets) continue; const id = newId(); meshes.set(id, { tri: r.tri }); got.set(it.id, { cavity: id, wall, saved: r.volume / 1000, holes: [] }); }
  if (!got.size) return toast('ชิ้นงานบางหรือเล็กเกินจะกลวงที่ผนังหนาเท่านี้ ลองลดความหนาผนัง');
  patch(list.filter(i => got.has(i.id)), it => got.get(it.id)); toast(`ประหยัดเรซิ่นได้ ${num([...got.values()].reduce((s, g) => s + g.saved, 0), 1)} มล. ต่อไปเจาะรูระบาย`);
});
$('noHollow').onclick = () => patch(picked(), () => ({ cavity: null, saved: 0, holes: [] }));
$('autoHole').onclick = () => job('กำลังหาจุดเจาะรู', async () => {
  const list = picked().filter(i => i.cavity), got = new Map(); if (!list.length) return toast('ทำกลวงก่อน แล้วค่อยเจาะรู');
  for (const it of list) { const w = world(it), I = G.invert(w.m), holes = await call('holes', { item: spec(it), wall: it.wall }); got.set(it.id, holes.map(h => ({ a: G.apply(I, G.add(h.a, w.t, -1)), b: G.apply(I, G.add(h.b, w.t, -1)), r: $('holeD').value / 2 }))); }
  const n = [...got.values()].reduce((s, h) => s + h.length, 0); patch(list, it => ({ holes: got.get(it.id) })); toast(n ? `เจาะให้ ${n} รู ใกล้ก้นโพรง แตะรูเพื่อลบ หรือแตะผิวเพื่อเพิ่ม` : 'หาจุดเจาะไม่ได้ ลองแตะผิวชิ้นงานเพื่อเจาะเอง');
});
$('clearHole').onclick = () => patch(picked(), () => ({ holes: [] }));
function tapHole(hit) {
  const it = hit.item, w = world(it), I = G.invert(w.m), toLocal = p => G.apply(I, G.add(p, w.t, -1)), old = it.holes.find(h => G.dist(G.add(G.apply(w.m, h.a), w.t), hit.p) < h.r + 1.2);
  if (old) return patch([it], () => ({ holes: it.holes.filter(h => h !== old) }));
  if (!it.cavity) return toast('ชิ้นนี้ยังตันอยู่ กดทำกลวงก่อน');
  const r = $('holeD').value / 2, h = drill(G.bake(meshes.get(it.cavity).tri, w.m, w.t), hit.p, hit.n, it.wall, r); if (!h) return toast('ข้างในตรงนี้ไม่มีโพรง ลองแตะจุดอื่น');
  patch([it], () => ({ holes: [...it.holes, { a: toLocal(h.a), b: toLocal(h.b), r }] }));
}

/* ---------- 4 ซัพพอร์ต ---------- */
const supSize = () => ({ ...SIZES[S.sup.size], gap: S.sup.gap });
const supArgs = it => { const s = spec(it), [W, D] = printer().size, area = [-it.x, -it.y, W - it.x, D - it.y]; return { key: [it.mesh, ...s.m, s.t[2], ...area].join(), item: s, area, size: supSize() }; };
$('doSup').onclick = () => job('กำลังสร้างซัพพอร์ต', async (tell, say) => {
  const list = picked(), got = new Map(); let failed = 0; if (!list.length) return toast('ยังไม่มีชิ้นงาน');
  for (const it of list) { say(`กำลังสร้างซัพพอร์ต ${it.name}`); const next = { ...it, lift: S.sup.lift, sup: null }, r = await call('support', supArgs(next), tell); failed += r.failed; got.set(it.id, { lift: S.sup.lift, sup: { list: r.supports, braces: r.braces, links: r.links } }); }
  patch(list, it => got.get(it.id)); view.fit(sceneBox()); const n = [...got.values()].reduce((s, g) => s + g.sup.list.length, 0);
  toast(n ? `สร้าง ${num(n)} ต้น${failed ? ` อีก ${failed} จุดเดินเส้นลงฐานไม่ได้ ลองหมุนท่าวาง` : ''}` : 'ท่านี้ไม่มีจุดที่ต้องค้ำ');
});
$('clearSup').onclick = () => patch(picked(), () => ({ sup: null, lift: 0 }));
async function changeSup(it, list, points = []) {
  const r = await call('addSupports', { ...supArgs(it), list, points }); patch([it], () => ({ sup: r.supports.length ? { list: r.supports, braces: r.braces, links: r.links } : null })); return r;
}
function tapSupport(hit) {
  const it = hit.item, at = [hit.p[0] - it.x, hit.p[1] - it.y, hit.p[2]], list = it.sup?.list ?? [];
  if (S.supMode === 'add') { if (hit.sup) return toast('ตรงนี้มีเสาอยู่แล้ว ลองแตะผิวชิ้นงาน'); job('กำลังเพิ่มเสา', async () => { const r = await changeSup(it, list, [{ c: at, n: hit.n }]); if (r.failed) toast('จุดนี้เดินเส้นลงฐานไม่ได้'); }); return; }
  const far = s => { let m = Infinity; for (let i = 1; i < s.p.length; i++) { const a = s.p[i - 1], d = G.add(s.p[i], a, -1), t = Math.max(0, Math.min(1, G.dot(G.add(at, a, -1), d) / (G.dot(d, d) || 1))); m = Math.min(m, G.dist(at, G.add(a, d, t))); } return m; };
  const best = list.reduce((b, s) => { const d = far(s); return d < b.d ? { s, d } : b; }, { d: 2.5 }).s; if (best) job('กำลังลบเสา', () => changeSup(it, list.filter(s => s !== best)));
}

/* ---------- 5 จำลองปริ้น ---------- */
const riskNow = () => risk?.key === sceneKey() && risk.layer === S.resin.layer ? risk : null;
async function inspect() {
  if (!isResin() || !S.items.length || riskNow()) return;
  await job('กำลังตรวจจุดเสี่ยง', async tell => { const key = sceneKey(), layer = S.resin.layer, r = await call('analyze', { ...sceneArgs(), layer }, tell); risk = { ...r, key, layer }; });
  refresh();
}
$('recheck').onclick = () => { risk = null; inspect(); };
const layers = () => layerCount(height(), S.resin);
const goto = (z, p) => { S.layer = Math.max(1, Math.min(layers(), Math.round(z / S.resin.layer + 0.5))); showLayer(); view.point(p); };
let layerBusy = false, layerWant = null;
function showLayer() {
  const n = layers(); S.layer = Math.max(1, Math.min(n, S.layer)); $('layer').max = n; $('layer').value = S.layer; const z = (S.layer - 0.5) * S.resin.layer; $('layerOut').textContent = `ชั้น ${num(S.layer)}/${num(n)} · ${num(S.layer * S.resin.layer, 2)} มม.`;
  layerWant = z; if (layerBusy) return; layerBusy = true;
  (async () => { while (layerWant !== null && S.step === 'check' && S.items.length) { const at = layerWant; layerWant = null; view.layer(at); const L = await call('layer', { ...sceneArgs(), z: at }); if (S.step === 'check') view.layer(at, L); } })().catch(e => { if (e !== CANCEL) console.error(e); }).finally(() => { layerBusy = false; });
}
$('layer').oninput = e => { S.layer = +e.target.value; view.point(null); showLayer(); };
$('down').onclick = () => { S.layer--; view.point(null); showLayer(); }; $('up').onclick = () => { S.layer++; view.point(null); showLayer(); };
const spots = (list, label) => el('div', { className: 'chips' }, ...list.slice(0, 20).map(p => button(label(p), () => goto(p.z, [p.x, p.y, p.z]), '')), ...(list.length > 20 ? [el('span', { className: 'soft', textContent: `และอีก ${list.length - 20} จุด` })] : []));
function riskItems(fix) {
  const r = riskNow(), out = [], over = S.items.filter(outside); if (over.length) out.push(issue('bad', `ล้นพื้นที่พิมพ์ ${over.length} ชิ้น`, over.map(i => i.name).join(', '), ...(fix ? [button('ไปวางงาน', () => go('place'))] : [])));
  const leak = S.items.filter(i => meshes.get(i.mesh).report.open); if (leak.length) out.push(issue('bad', `ผิวรั่ว ${leak.length} ชิ้น`, leak.map(i => i.name).join(', '), ...(fix ? [button('ไปซ่อม', () => { S.sel = [leak[0].id]; go('files'); })] : [])));
  if (!isResin()) return out; if (!r) { out.push(issue('', 'ยังไม่ได้ตรวจจุดเสี่ยง', '', button('ตรวจเลย', inspect))); return out; }
  if (r.islands.length) out.push(issue('bad', `ลอยไม่มีอะไรค้ำ ${r.islands.length} จุด`, 'จุดพวกนี้จะหลุดลงไปในถาดเรซิ่น', button(`เติมซัพพอร์ตให้ ${r.islands.length} จุด`, fixIslands, 'btn main'), spots(r.islands, p => `สูง ${num(p.z, 1)} มม.`)));
  if (r.trapped.length) out.push(issue('bad', `เรซิ่นค้างในโพรง ${num(r.trapped.reduce((s, t) => s + t.ml, 0), 1)} มล.`, 'โพรงไม่มีทางออก ชิ้นงานอาจแตกภายหลัง', button('ไปเจาะรู', () => go('hollow')), spots(r.trapped, p => `${num(p.ml, 1)} มล.`)));
  if (r.cups.length) out.push(issue('', `ถ้วยดูด ${r.cups.length} จุด`, 'ระหว่างพิมพ์อากาศเข้าไม่ถึง แรงดูดอาจทำให้ชั้นแยก เอียงชิ้นงานหรือเจาะรูใกล้ฐาน', spots(r.cups, p => `${num(p.area)} ตร.มม. ที่ ${num(p.z, 1)} มม.`)));
  if (r.base > 0 && r.base < 20) out.push(issue('', 'พื้นที่ติดฐานน้อย', `ชั้นแรกมีแค่ ${num(r.base, 1)} ตร.มม. เสี่ยงหลุดจากฐาน`));
  if (!r.islands.length && !r.trapped.length) out.push(issue('ok', 'ไม่พบจุดลอยและเรซิ่นค้าง'));
  return out;
}
const fixIslands = () => job('กำลังเติมซัพพอร์ต', async () => {
  const todo = new Map(); let failed = 0, added = 0;
  for (const p of riskNow().islands) { const it = S.items.map(i => { const { lo, hi } = world(i).all; return { i, d: Math.max(lo[0] - p.x, p.x - hi[0], lo[1] - p.y, p.y - hi[1]) }; }).sort((a, b) => a.d - b.d)[0].i; todo.set(it.id, [...(todo.get(it.id) ?? []), { c: [p.x - it.x, p.y - it.y, p.z] }]); }
  const got = new Map(); for (const [id, points] of todo) { const it = S.items.find(i => i.id === id), r = await call('addSupports', { ...supArgs(it), list: it.sup?.list ?? [], points }); failed += r.failed; added += points.length - r.failed; got.set(id, { sup: { list: r.supports, braces: r.braces, links: r.links } }); }
  patch(S.items.filter(i => got.has(i.id)), it => got.get(it.id)); toast(`เติมแล้ว ${added} จุด${failed ? ` อีก ${failed} จุดเดินเส้นไม่ได้` : ''}`);
}).then(inspect);

/* ---------- 6 ค่าเรซิ่น ---------- */
const mine = () => store.get('resins', []);
function resinForm() {
  const all = [...RESINS, ...mine()]; $('resin').replaceChildren(...all.map(r => el('option', { value: r.id, textContent: r.name }))); $('resin').value = S.resin.id; $('delResin').disabled = !mine().some(r => r.id === S.resin.id);
  $('fields').replaceChildren(...[...new Set(FIELDS.map(f => f[6]))].filter(g => g !== 'การยก' || !printer().tilt).flatMap(g => [el('h3', { textContent: g }), el('div', { className: 'grid2' }, ...FIELDS.filter(f => f[6] === g).map(([k, label, unit, min, max, step]) => {
    const i = el('input', { type: 'number', inputMode: 'decimal', min, max, step, value: S.resin[k], id: 'r-' + k }); i.onchange = () => { const v = Math.min(max, Math.max(min, +i.value || min)); S.resin = { ...S.resin, [k]: ['bottom', 'fade'].includes(k) ? Math.round(v) : v }; store.set('resin', S.resin); refresh(); }; return el('label', { className: 'f' }, `${label} (${unit})`, i);
  }))]));
  if (printer().tilt) $('fields').append(el('p', { className: 'soft', textContent: 'เครื่องถาดเอียงคุมการยกเอง จึงไม่มีช่องตั้งระยะยก' }));
}
$('resin').onchange = e => { S.resin = { ...[...RESINS, ...mine()].find(r => r.id === e.target.value) }; store.set('resin', S.resin); refresh(); };
$('saveResin').onclick = () => {
  const box = el('div', { className: 'row' }), name = el('input', { type: 'text', className: 'btn', placeholder: 'ชื่อเรซิ่น', ariaLabel: 'ชื่อโปรไฟล์', maxLength: 40 }), done = () => { const n = name.value.trim(); if (!n) return name.focus(); const r = { ...S.resin, id: 'my' + Date.now().toString(36), name: n }; store.set('resins', [...mine(), r]); S.resin = r; store.set('resin', r); box.remove(); refresh(); toast(`เซฟ ${n} แล้ว`); };
  $('saveResin').parentElement.nextElementSibling?.remove(); box.append(name, button('เซฟ', done, 'btn main')); $('saveResin').parentElement.after(box); name.onkeydown = e => { if (e.key === 'Enter') done(); }; name.focus();
};
$('delResin').onclick = () => { store.set('resins', mine().filter(r => r.id !== S.resin.id)); S.resin = { ...RESINS[0] }; store.set('resin', S.resin); refresh(); };

/* ---------- 7 ส่งออก ---------- */
const fileName = ext => (S.items[0]?.name ?? 'งานพิมพ์').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) + (S.items.length > 1 ? `_และอีก${S.items.length - 1}ชิ้น` : '') + '.' + ext;
const plainName = ext => { const n = fileName(ext); return /^[\x20-\x7e]+$/.test(n) ? n : `print_${new Date().toLocaleString('sv').replace(/\D/g, '').slice(2, 12)}.${ext}`; }; // จอเครื่องพิมพ์แสดงชื่อไทยไม่ได้
function download(blob, name) { const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
const size = b => b > 1e6 ? `${num(b / 1e6, 1)} MB` : `${num(b / 1e3)} KB`;
const ready = () => S.items.length ? true : (toast('ยังไม่มีชิ้นงานบนฐาน'), false);
const exportMesh = kind => ready() && job(`กำลังเขียนไฟล์ ${kind.toUpperCase()}`, async () => { const b = await call(kind, sceneArgs()), n = fileName(kind); download(b, n); toast(`บันทึก ${n} แล้ว (${size(b.size)})`); });
const exportGoo = () => {
  if (!ready()) return; if (S.items.some(outside)) return toast('มีชิ้นงานล้นพื้นที่พิมพ์ ย้ายหรือย่อก่อนส่งออก');
  const p = printer(), r = S.resin, d = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace('T', ' '), box = sceneBox(), small = view.thumb(116, box), big = view.thumb(290, box);
  job('กำลังตัดชั้น', async tell => { const { blob } = await call('goo', { ...sceneArgs(), printer: p, r, layers: layers(), small, big, date: d }, tell), n = plainName('goo'); download(blob, n); toast(`บันทึก ${n} แล้ว (${size(blob.size)}) คัดลอกลงแฟลชไดรฟ์แล้วเสียบที่เครื่องได้เลย`); });
};
function exportPanel() {
  $('preflight').replaceChildren(el('ul', { className: 'issues' }, ...riskItems(true))); const p = printer(), box = $('exports'), soft = t => el('p', { className: 'soft', textContent: t });
  if (p.goo) box.replaceChildren(button('บันทึกไฟล์ .goo', exportGoo, 'btn main big'), soft(`สำหรับ ${p.name} เสียบแฟลชไดรฟ์แล้วพิมพ์ได้เลย`), el('p', { className: 'note', textContent: 'ใช้กับเครื่องนี้ครั้งแรก ให้พิมพ์ชิ้นเล็กทดสอบก่อน' }), el('h3', { textContent: 'เปิดต่อในโปรแกรมอื่น' }));
  else if (isResin()) box.replaceChildren(button('บันทึก STL พร้อมซัพพอร์ต', () => exportMesh('stl'), 'btn main big'), soft('เครื่องนี้ยังเขียนไฟล์เครื่องโดยตรงไม่ได้ เปิด STL ใน Chitubox หรือ Lychee แล้วสไลซ์ต่อ ซัพพอร์ตและรูติดไปแล้ว ไม่ต้องทำซ้ำ'));
  else box.replaceChildren(button('บันทึก 3MF', () => exportMesh('3mf'), 'btn main big'), soft('เปิดใน Creality Print, Bambu Studio หรือ OrcaSlicer แล้วสไลซ์ต่อ ให้โปรแกรมนั้นสร้างซัพพอร์ตแบบเส้น'));
  box.append(el('div', { className: 'row' }, ...(p.goo || !isResin() ? [button('บันทึก STL', () => exportMesh('stl'))] : []), ...(isResin() ? [button('บันทึก 3MF', () => exportMesh('3mf'))] : [])));
}

/* ---------- โปรเจกต์และกู้งาน ---------- */
const snapshot = () => ({ version: 1, items: S.items, sel: S.sel, printer: S.printer, custom: S.custom, resin: S.resin });
const used = () => [...new Set(S.items.flatMap(i => [i.mesh, i.cavity]).filter(Boolean))];
$('save').onclick = () => ready() && job('กำลังเซฟโปรเจกต์', async () => {
  await new Promise(r => setTimeout(r, 30)); const files = { 'project.json': strToU8(JSON.stringify({ ...snapshot(), reports: Object.fromEntries(used().map(id => [id, meshes.get(id).report ?? null])) })) };
  for (const id of used()) { const t = meshes.get(id).tri; files[`mesh/${id}.bin`] = new Uint8Array(t.buffer, t.byteOffset, t.byteLength); }
  const b = new Blob([zipSync(files, { level: 1 })]), n = fileName('p3d'); download(b, n); toast(`บันทึก ${n} แล้ว (${size(b.size)})`);
});
$('open').onclick = () => $('proj').click(); $('proj').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openProject(f); };
const openProject = f => job('กำลังเปิดโปรเจกต์', async () => {
  let zip, p; try { zip = unzipSync(new Uint8Array(await f.arrayBuffer())); p = JSON.parse(strFromU8(zip['project.json'])); } catch { throw new Error('ไฟล์นี้ไม่ใช่โปรเจกต์ .p3d หรือไฟล์เสีย'); }
  restore(p, Object.keys(p.reports).map(id => { const b = zip[`mesh/${id}.bin`]; return [id, { tri: new Float32Array(b.slice().buffer), report: p.reports[id] }]; })); view.look('iso', sceneBox());
});
function restore(p, list) {
  const has = new Map(list), rename = new Map(); for (const [id, m] of has) { const n = newId(); rename.set(id, n); meshes.set(n, m); }
  const items = p.items.filter(i => has.has(i.mesh) && (!i.cavity || has.has(i.cavity))).map(i => ({ ...i, mesh: rename.get(i.mesh), cavity: i.cavity ? rename.get(i.cavity) : null }));
  S.printer = p.printer ?? S.printer; S.custom = p.custom ?? S.custom; S.resin = { ...RESINS[0], ...p.resin }; view.setPlate(printer().size); commit(items, p.sel ?? []);
}
const db = () => new Promise((ok, no) => { const r = indexedDB.open('print3d', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const idb = async (mode, fn) => { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } };
let saveTimer; function autosave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => idb('readwrite', s => S.items.length ? s.put({ ...snapshot(), meshes: used().map(id => [id, meshes.get(id)]) }, 'work') : s.delete('work')).catch(() => {}), 1200); }

/* ---------- หน้าจอ ---------- */
const solidMl = it => Math.abs(G.det(world(it).m)) * meshes.get(it.mesh).report.volume / 1000;
function totals() {
  const r = S.resin, H = height(), n = H ? layers() : 0, sup = S.items.reduce((s, i) => s + (i.sup?.list.length ?? 0), 0);
  const rough = S.items.reduce((s, i) => s + solidMl(i) - i.saved + (i.sup?.list ?? []).reduce((v, q) => { let l = 0; for (let k = 1; k < q.p.length; k++) l += G.dist(q.p[k], q.p[k - 1]); return v + (Math.PI * q.rad ** 2 * l + 8) / 1000; }, 0), 0), now = riskNow();
  return { H, n, sup, ml: now ? now.volume / 1000 : rough, exact: !!now, sec: n ? printSeconds(n, r, printer()) : 0 };
}
function summary() {
  const box = $('sum'); box.hidden = !S.items.length; if (box.hidden) return; const t = totals(), r = S.resin, g = t.ml * r.density, m = Math.round(t.sec / 60), rows = isResin()
    ? [['จำนวนชั้น', num(t.n)], ['สูง', `${num(t.H, 1)} มม.`], ['เวลาพิมพ์ราว', `${m >= 60 ? `${Math.floor(m / 60)} ชม. ` : ''}${m % 60} นาที`], ['เรซิ่น' + (t.exact ? '' : 'ราว'), `${num(t.ml, 1)} มล. · ${num(g, 1)} ก.`], ['ค่าเรซิ่น', `${num(g / 1000 * r.price, 1)} บาท`], ['ซัพพอร์ต', `${num(t.sup)} จุด`]]
    : [['สูง', `${num(t.H, 1)} มม.`], ['ปริมาตรตัน', `${num(t.ml, 1)} มล.`]];
  box.replaceChildren(el('dl', {}, ...rows.flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])));
}
function listItems() {
  $('listBox').hidden = !S.items.length; $('count').textContent = `${S.items.length} ชิ้น`;
  $('list').replaceChildren(...S.items.map(it => { const s = world(it).box.size, tags = [it.cavity && `กลวง ${num(it.wall, 1)} มม.`, it.holes.length && `${it.holes.length} รู`, it.sup && `ซัพพอร์ต ${num(it.sup.list.length)}`].filter(Boolean).join(' · ');
    return el('li', {}, el('button', { ariaPressed: S.sel.includes(it.id), onclick: e => { S.sel = e.shiftKey || e.ctrlKey || e.metaKey ? (S.sel.includes(it.id) ? S.sel.filter(i => i !== it.id) : [...S.sel, it.id]) : S.sel.length === 1 && S.sel[0] === it.id ? [] : [it.id]; refresh(); } }, el('strong', { textContent: it.name }), el('span', { className: 'soft', textContent: s.map(v => num(v, 1)).join(' × ') + ' มม.' }), ...(tags ? [el('span', { className: 'soft', textContent: tags })] : []), ...(outside(it) ? [el('span', { className: 'out soft', textContent: 'ล้นพื้นที่พิมพ์' })] : []))); }));
  $('del').textContent = S.sel.length && S.sel.length < S.items.length ? `ลบ ${S.sel.length} ชิ้น` : 'ลบทั้งหมด';
}
$('dup').onclick = () => { const n = Math.max(1, Math.min(50, Math.round(+$('copies').value) || 1)), src = picked(), copies = Array.from({ length: n }, () => src.map(i => ({ ...i, id: newId() }))).flat(); const next = arranged([...S.items, ...copies]); commit(next, src.map(i => i.id)); if (next.some(outside)) toast('ฐานไม่พอวางทุกชิ้น ชิ้นที่ล้นอยู่ด้านขวาของฐาน'); };
const remove = () => { const ids = new Set(picked().map(i => i.id)); if (ids.size) commit(S.items.filter(i => !ids.has(i.id)), []); };
$('del').onclick = remove;

function go(id) { S.step = id; toast(''); view.point(null); if (id !== 'check') view.layer(null); else S.layer = layers(); refresh(); $('left').scrollTop = 0; if (innerWidth <= 860) document.querySelector('main').scrollTop = 0; if (id === 'check' || id === 'export') inspect(); }
$('next').onclick = () => { const s = steps(), i = s.findIndex(([id]) => id === S.step); if (s[i + 1]) go(s[i + 1][0]); }; $('prev').onclick = () => { const s = steps(), i = s.findIndex(([id]) => id === S.step); if (i > 0) go(s[i - 1][0]); };
function refresh() {
  const s = steps(); if (!s.some(([id]) => id === S.step)) S.step = 'place'; const at = s.findIndex(([id]) => id === S.step), p = printer(), it = one(), list = picked();
  $('steps').replaceChildren(...s.map(([id, name], i) => { const b = el('button', { className: i < at ? 'past' : '', onclick: () => go(id) }, el('b', { textContent: i + 1 }), name); if (i === at) b.setAttribute('aria-current', 'step'); return b; }));
  const cur = $('steps').children[at]; $('steps').scrollTo({ left: cur.offsetLeft - ($('steps').clientWidth - cur.offsetWidth) / 2 });
  document.querySelectorAll('#left>[data-step]').forEach(n => { n.hidden = n.dataset.step !== S.step; });
  $('next').hidden = at === s.length - 1; $('next').textContent = `ต่อไป: ${s[at + 1]?.[1] ?? ''}`; $('next').disabled = !S.items.length; $('prev').disabled = at === 0; $('undo').disabled = !history.length; $('empty').hidden = S.items.length > 0;
  $('printer').value = S.printer; $('customBox').hidden = !S.printer.startsWith('custom'); ['cw', 'cd', 'ch'].forEach((id, k) => { $(id).value = S.custom[k]; });
  health(); summary(); listItems(); showDrag(); showSup(); showSize();
  $('dragHint').textContent = { look: 'ลากเพื่อหมุนภาพ ใช้สองนิ้วซูมและเลื่อน', move: 'ลากชิ้นงานไปวางตรงไหนก็ได้บนฐาน', face: 'แตะผิวเรียบที่อยากให้เป็นก้น' }[S.drag];
  ['sx', 'sy', 'sz'].forEach((id, k) => { $(id).disabled = !it; $(id).value = it ? +world(it).box.size[k].toFixed(2) : ''; }); $('pct').value = list.length ? +(Math.abs(list[0].scale[0]) * 100).toFixed(1) : 100;
  const hollowed = list.filter(i => i.cavity); $('noHollow').disabled = !hollowed.length; $('autoHole').disabled = !hollowed.length; $('clearHole').disabled = !list.some(i => i.holes.length);
  $('wallOut').textContent = `${num(+$('wall').value, 1)} มม.`; $('holeOut').textContent = `${num(+$('holeD').value, 1)} มม.`; $('holeHint').textContent = hollowed.length ? 'แตะผิวชิ้นงานเพื่อเจาะเพิ่ม แตะรูเดิมเพื่อลบ' : 'ทำกลวงก่อน แล้วค่อยเจาะรู';
  const z = SIZES[S.sup.size]; $('supHint').textContent = `ปลายแตะ ${num(z.tip * 2, 1)} มม. เสา ${num(z.rad * 2, 1)} มม. ` + { light: 'เหมาะกับงานเล็ก แกะง่าย', medium: 'ใช้ได้กับงานส่วนใหญ่', heavy: 'เหมาะกับชิ้นใหญ่และหนัก' }[S.sup.size];
  $('gap').value = S.sup.gap; $('gapOut').textContent = `${num(S.sup.gap, 1)} มม.`; $('lift').value = S.sup.lift; $('liftOut').textContent = S.sup.lift ? `${num(S.sup.lift, 1)} มม.` : 'ติดฐาน'; $('raft').checked = S.sup.raft; $('clearSup').disabled = !list.some(i => i.sup);
  if (S.step === 'resin') resinForm(); if (S.step === 'check') $('risks').replaceChildren(...(S.items.length ? [el('ul', { className: 'issues' }, ...riskItems(true))] : [el('p', { className: 'soft', textContent: 'ยังไม่มีชิ้นงาน' })])); if (S.step === 'export') exportPanel();
  $('layerBar').hidden = S.step !== 'check' || !S.items.length; if (!$('layerBar').hidden) showLayer();
  const picking = (S.step === 'hollow' && hollowed.length) || (S.step === 'support' && S.supMode !== 'look') || (S.step === 'place' && S.drag === 'face'); $('stage').classList.toggle('pick', !!picking); $('stage').classList.toggle('move', S.step === 'place' && S.drag === 'move');
  view.sync(S.items, { meshes, sel: S.sel, xray: S.step === 'hollow', raft: S.sup.raft, world, bad: new Set(S.items.filter(outside).map(i => i.id)) });
  store.set('printer', S.printer);
}
for (const id of ['wall', 'holeD']) $(id).oninput = () => { $(id === 'wall' ? 'wallOut' : 'holeOut').textContent = `${num(+$(id).value, 1)} มม.`; };
for (const id of ['gap', 'lift']) { $(id).oninput = () => { S.sup[id] = +$(id).value; $(id + 'Out').textContent = S.sup[id] ? `${num(S.sup[id], 1)} มม.` : 'ติดฐาน'; }; $(id).onchange = () => store.set('sup', S.sup); }
$('raft').onchange = e => { S.sup.raft = e.target.checked; store.set('sup', S.sup); refresh(); };
const group = (label, list) => { const g = el('optgroup', { label }); g.append(...list.map(p => el('option', { value: p.id, textContent: p.name }))); return g; };
$('printer').append(group('เรซิ่น', [...PRINTERS.filter(p => p.type === 'resin'), { id: 'custom-resin', name: 'เครื่องเรซิ่นอื่น (ใส่ขนาดเอง)' }]), group('เส้น (FDM)', [...PRINTERS.filter(p => p.type === 'fdm'), { id: 'custom-fdm', name: 'เครื่องเส้นอื่น (ใส่ขนาดเอง)' }]));
function setPrinter() { view.setPlate(printer().size); if (S.items.length) { const next = arranged(S.items); S.items = next; } refresh(); view.look('iso', sceneBox()); autosave(); }
$('printer').onchange = e => { S.printer = e.target.value; if (S.printer.startsWith('custom')) S.step = 'files'; setPrinter(); if (S.step === 'check' || S.step === 'export') inspect(); };
['cw', 'cd', 'ch'].forEach((id, k) => { $(id).onchange = e => { const v = +e.target.value; if (v >= 20) { S.custom = S.custom.map((c, i) => i === k ? v : c); store.set('custom', S.custom); setPrinter(); } else refresh(); }; });
document.querySelectorAll('[data-look]').forEach(b => { b.onclick = () => view.look(b.dataset.look === 'plate' ? 'iso' : b.dataset.look, b.dataset.look === 'plate' ? null : sceneBox()); });

// แตะ/ลากบนภาพ
view = new View($('stage')); const cv = view.r.domElement; let press = null;
const hitAt = e => view.pick(e, S.items, meshes, world);
cv.addEventListener('pointerdown', e => {
  if (press) { if (press.drag) { press.drag = null; view.orbit.enabled = true; refresh(); } press.multi = true; return; } press = { x: e.clientX, y: e.clientY, id: e.pointerId };
  if (S.step === 'place' && S.drag === 'move' && e.button === 0) { const h = hitAt(e); if (h && !h.sup) { press.drag = { it: h.item, at: h.p, dx: 0, dy: 0 }; view.orbit.enabled = false; cv.setPointerCapture(e.pointerId); } }
}, true);
cv.addEventListener('pointermove', e => {
  if (!press || e.pointerId !== press.id) return; if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) press.moved = true;
  const d = press.drag; if (d && press.moved) { const p = view.onPlane(e, d.at[2]); if (p) { const x = p[0] - d.at[0], y = p[1] - d.at[1]; view.shift(d.it.id, x - d.dx, y - d.dy); d.dx = x; d.dy = y; } }
});
const lift = e => {
  if (!press || e.pointerId !== press.id) { if (press?.multi) return; press = null; return; } const { drag, moved, multi } = press; press = null; view.orbit.enabled = true;
  if (drag && moved && !multi) { S.sel = [drag.it.id]; return patch([drag.it], it => ({ x: it.x + drag.dx, y: it.y + drag.dy })); }
  if (moved || multi || e.type === 'pointercancel' || !S.items.length) return; const h = hitAt(e);
  if (S.step === 'hollow') { if (h && !h.sup) tapHole(h); return; } if (S.step === 'support' && S.supMode !== 'look') { if (h) tapSupport(h); return; }
  if (S.step === 'place' && S.drag === 'face' && h && !h.sup) return reshape([h.item], it => ({ rot: G.qmul(G.qfromto(h.n, [0, 0, -1]), it.rot), lift: 0 }));
  if (S.step !== 'check') { S.sel = h ? [h.item.id] : []; refresh(); }
};
cv.addEventListener('pointerup', lift); cv.addEventListener('pointercancel', lift);
addEventListener('keydown', e => {
  if (active || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); $('undo').click(); } else if (e.key === 'Delete' || e.key === 'Backspace') { if (S.sel.length) remove(); } else if (S.step === 'check' && ['ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); $(e.key === 'ArrowUp' ? 'up' : 'down').click(); }
});

boot(); view.setPlate(printer().size); refresh(); view.look('iso');
idb('readonly', s => s.get('work')).then(w => { if (w?.items?.length && !S.items.length) { restore(w, w.meshes); history.length = 0; refresh(); view.look('iso', sceneBox()); toast('เปิดงานที่ทำค้างไว้ให้แล้ว'); } }).catch(() => {});
document.fonts?.ready.then(() => view.setPlate(printer().size));
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
