// ฉาก 3 มิติ: แสดงฐาน ชิ้นงาน ซัพพอร์ต รู และภาพตัดชั้น
import * as T from './vendor/three.js';
import * as G from './geom.js';
import { supportTris } from './support.js';

const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const geo = pos => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.computeBoundingSphere(); return g; };

export class View {
  constructor(host) {
    this.host = host; this.r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false }); this.r.localClippingEnabled = true; this.r.setPixelRatio(Math.min(2, devicePixelRatio)); host.prepend(this.r.domElement);
    this.scene = new T.Scene(); this.cam = new T.PerspectiveCamera(32, 1, 1, 5000); this.cam.up.set(0, 0, 1);
    this.sun = new T.DirectionalLight(0xffffff, 2.1); this.scene.add(new T.HemisphereLight(0xffffff, 0x8a8f94, 1.7), this.cam, this.sun); this.sun.target = new T.Group(); this.scene.add(this.sun.target);
    this.orbit = new T.OrbitControls(this.cam, this.r.domElement); this.orbit.addEventListener('change', () => this.draw());
    this.clip = new T.Plane(new T.Vector3(0, 0, -1), 1e6); this.plate = new T.Group(); this.body = new T.Group(); this.marks = new T.Group(); this.scene.add(this.plate, this.body, this.marks);
    const std = o => new T.MeshStandardMaterial({ flatShading: true, roughness: 0.75, metalness: 0, side: T.DoubleSide, clippingPlanes: [this.clip], ...o });
    this.mat = { part: std({}), sel: std({}), bad: std({}), sup: std({}), hole: std({}), cavity: std({ side: T.DoubleSide }), ghost: std({ transparent: true, opacity: 0.28, depthWrite: false }) };
    this.capMat = new T.MeshBasicMaterial({ transparent: true, side: T.DoubleSide, alphaTest: 0.5 }); this.cap = new T.Mesh(new T.PlaneGeometry(1, 1), this.capMat); this.cap.visible = false; this.scene.add(this.cap);
    this.mark = new T.Mesh(new T.SphereGeometry(1, 20, 12), new T.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthTest: false })); this.mark.visible = false; this.scene.add(this.mark);
    this.geos = new Map(); this.supGeo = new WeakMap(); this.colors(); matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => { this.colors(); this.setPlate(this.size); });
    new ResizeObserver(() => this.resize()).observe(host); this.resize();
  }
  colors() {
    const set = (m, v) => m.color.set(css(v)); set(this.mat.part, '--part'); set(this.mat.sel, '--part-sel'); set(this.mat.bad, '--bad'); set(this.mat.sup, '--support'); set(this.mat.hole, '--ink'); set(this.mat.cavity, '--accent'); set(this.mat.ghost, '--part'); set(this.capMat, '--accent'); set(this.mark.material, '--bad');
    this.scene.background = new T.Color(css('--stage'));
  }
  resize() { const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return; this.r.setSize(w, h, false); this.cam.aspect = w / h; this.pad = innerWidth <= 860 ? 56 : 0; this.cam.setViewOffset(w, h, 0, -this.pad / 2, w, h); this.draw(); } // จอเล็ก: เลื่อนภาพลงหลบปุ่มมุมมอง
  draw() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  paint(cam = this.cam) { this.sun.target.position.copy(this.orbit.target); this.sun.position.copy(cam.position).add(new T.Vector3(0, 0, cam.position.distanceTo(this.orbit.target) * 0.6)); this.r.render(this.scene, cam); }
  setPlate([w, d, h]) {
    this.size = [w, d, h]; this.plate.clear(); const L = [], B = []; const line = (out, a, b) => out.push(...a, ...b);
    for (let x = 0; x <= w + 0.01; x += 10) line(L, [x, 0, 0], [x, d, 0]); for (let y = 0; y <= d + 0.01; y += 10) line(L, [0, y, 0], [w, y, 0]);
    const c = [[0, 0], [w, 0], [w, d], [0, d]]; c.forEach((p, i) => { const q = c[(i + 1) % 4]; line(B, [...p, 0], [...q, 0]); line(B, [...p, h], [...q, h]); line(B, [...p, 0], [...p, h]); });
    const mk = (a, v, o) => new T.LineSegments(geo(new Float32Array(a)), new T.LineBasicMaterial({ color: css(v), transparent: true, opacity: o }));
    const floor = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ color: css('--plate'), side: T.DoubleSide, transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 })); floor.position.set(w / 2, d / 2, -0.05);
    const cv = Object.assign(document.createElement('canvas'), { width: 512, height: 96 }), x = cv.getContext('2d'); x.fillStyle = css('--accent'); x.font = '600 58px "IBM Plex Sans Thai",sans-serif'; x.textAlign = 'center'; x.fillText('หน้าเครื่อง', 256, 68);
    const tex = new T.CanvasTexture(cv); tex.colorSpace = T.SRGBColorSpace; const s = Math.min(90, w * 0.4), tag = new T.Mesh(new T.PlaneGeometry(s, s * 96 / 512), new T.MeshBasicMaterial({ map: tex, transparent: true, side: T.DoubleSide })); tag.position.set(w / 2, -s * 0.13, 0);
    this.plate.add(floor, mk(L, '--grid', 0.55), mk(B, '--grid', 0.8), tag); this.draw();
  }
  geoOf(id, meshes) { if (!this.geos.has(id)) this.geos.set(id, geo(meshes.get(id).tri)); return this.geos.get(id); }
  sync(items, { meshes, sel, xray, raft, world, bad }) {
    this.body.clear(); this.marks.clear();
    for (const [id, g] of this.geos) if (!items.some(i => i.mesh === id || i.cavity === id)) { g.dispose(); this.geos.delete(id); }
    for (const it of items) {
      const w = world(it), M = new T.Matrix4().set(w.m[0], w.m[1], w.m[2], w.t[0], w.m[3], w.m[4], w.m[5], w.t[1], w.m[6], w.m[7], w.m[8], w.t[2], 0, 0, 0, 1);
      const put = (g, mat, group = this.body) => { const o = new T.Mesh(g, mat); o.matrixAutoUpdate = false; o.matrix.copy(M); o.userData.id = it.id; group.add(o); return o; }, ghost = xray && it.cavity;
      put(this.geoOf(it.mesh, meshes), ghost ? this.mat.ghost : bad.has(it.id) ? this.mat.bad : sel.includes(it.id) && items.length > 1 ? this.mat.sel : this.mat.part).renderOrder = ghost ? 2 : 0;
      if (ghost) put(this.geoOf(it.cavity, meshes), this.mat.cavity);
      if (it.holes.length) { const out = []; for (const h of it.holes) G.frustum(out, G.add(G.apply(w.m, h.a), w.t), h.r, G.add(G.apply(w.m, h.b), w.t), h.r, 24); this.marks.add(new T.Mesh(geo(new Float32Array(out)), this.mat.hole)); }
      if (it.sup) { const k = it.sup; let c = this.supGeo.get(k); if (!c || c.raft !== raft) this.supGeo.set(k, c = { raft, g: geo(supportTris(k.list, k, raft)) }); const o = new T.Mesh(c.g, this.mat.sup); o.position.set(it.x, it.y, 0); o.userData.sup = it.id; this.body.add(o); }
    }
    this.draw();
  }
  shift(id, dx, dy) { for (const o of this.body.children) if (o.userData.id === id || o.userData.sup === id) { if (o.matrixAutoUpdate) { o.position.x += dx; o.position.y += dy; } else { o.matrix.elements[12] += dx; o.matrix.elements[13] += dy; } } this.draw(); }
  ray(e) { const b = this.r.domElement.getBoundingClientRect(), c = new T.Raycaster(); c.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), this.cam); const { origin: o, direction: d } = c.ray; return { o: [o.x, o.y, o.z], d: [d.x, d.y, d.z] }; }
  pick(e, items, meshes, world) { // ผิวที่แตะ: { item, p, n } หรือ { item, sup, p }
    const { o, d } = this.ray(e); let best = null;
    for (const it of items) {
      const w = world(it), I = G.invert(w.m), h = G.raycast(meshes.get(it.mesh).tri, G.apply(I, G.add(o, w.t, -1)), G.apply(I, d)); // ไม่ปรับความยาวทิศ ระยะ t จึงเทียบกันได้ทุกชิ้น
      if (h && !(best?.t <= h.t)) { const T3 = [I[0], I[3], I[6], I[1], I[4], I[7], I[2], I[5], I[8]]; best = { t: h.t, item: it, n: G.norm(G.apply(T3, h.n)), local: h.n }; }
      const s = it.sup && this.supGeo.get(it.sup); if (s) { const q = G.raycast(s.g.attributes.position.array, [o[0] - it.x, o[1] - it.y, o[2]], d); if (q && !(best?.t <= q.t)) best = { t: q.t, item: it, sup: true }; }
    }
    if (best) best.p = G.add(o, d, best.t); return best;
  }
  onPlane(e, z) { const { o, d } = this.ray(e), t = (z - o[2]) / d[2]; return Number.isFinite(t) && t > 0 ? G.add(o, d, t) : null; }
  fit(box) { this.look(this.cam.position.clone().sub(this.orbit.target).toArray(), box); } // มุมเดิม แต่ให้เห็นทั้งชิ้น
  look(kind, box) { // มุมมองสำเร็จรูป หรือทิศ [x,y,z]
    const [w, d, h] = this.size, b = box ?? { lo: [0, 0, 0], hi: [w, d, h * 0.35] }, c = [0, 1, 2].map(k => (b.lo[k] + b.hi[k]) / 2), R = Math.hypot(...[0, 1, 2].map(k => b.hi[k] - b.lo[k])) / 2;
    const dir = { front: [0, -1, 0.12], back: [0, 1, 0.12], top: [0, -0.001, 1], under: [0.2, -0.6, -1], left: [-1, 0, 0.12] }[kind] ?? (Array.isArray(kind) ? kind : null) ?? [0.55, -1, 0.55], see = Math.tan(this.cam.fov * Math.PI / 360), tall = 1 - this.pad / (this.host.clientHeight || 1), D = Math.max(R, 12) / Math.sin(Math.atan(see * Math.min(tall, this.cam.aspect))) * 1.02;
    this.orbit.target.set(...c); this.cam.position.set(...G.add(c, G.norm(dir), D)); this.cam.near = Math.max(0.5, D / 200); this.cam.far = D * 8 + 1000; this.cam.updateProjectionMatrix(); this.orbit.update(); this.draw();
  }
  layer(z, L) { // ตัดชิ้นงานที่ความสูง z แล้วปิดหน้าตัดด้วยภาพชั้น
    this.clip.constant = z ?? 1e6; this.cap.visible = !!L;
    if (L) {
      if (L !== this.capSrc) { this.capSrc = L; const cv = Object.assign(document.createElement('canvas'), { width: L.nx, height: L.ny }); cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(L.img.buffer), L.nx, L.ny), 0, 0); this.capMat.map?.dispose(); this.capMat.map = new T.CanvasTexture(cv); this.capMat.needsUpdate = true; }
      this.cap.scale.set(L.nx * L.px, L.ny * L.px, 1); this.cap.position.set(L.x0 + L.nx * L.px / 2, L.y0 + L.ny * L.px / 2, z);
    }
    this.draw();
  }
  point(p, r = 1.6) { this.mark.visible = !!p; if (p) { this.mark.position.set(...p); this.mark.scale.setScalar(r); } this.draw(); }
  thumb(n, box) { // ภาพตัวอย่าง RGB565 ฝังในไฟล์เครื่องพิมพ์
    const cam = this.cam.clone(), keep = { p: this.cam.position.clone(), t: this.orbit.target.clone(), a: this.cam.aspect, near: this.cam.near, far: this.cam.far }; const pad = this.pad; this.pad = 0; this.cam.aspect = 1; this.look('iso', box); cam.copy(this.cam); this.pad = pad; cam.clearViewOffset();
    const buf = Object.assign(document.createElement('canvas'), { width: n, height: n }), w = this.host.clientWidth, h = this.host.clientHeight, clip = this.clip.constant, cap = this.cap.visible; this.clip.constant = 1e6; this.cap.visible = false; this.plate.visible = false;
    this.r.setSize(n, n, false); cam.aspect = 1; cam.updateProjectionMatrix(); this.paint(cam); const x = buf.getContext('2d'); x.drawImage(this.r.domElement, 0, 0, n, n);
    this.plate.visible = true; this.clip.constant = clip; this.cap.visible = cap; this.cam.aspect = keep.a; this.cam.near = keep.near; this.cam.far = keep.far; this.cam.position.copy(keep.p); this.orbit.target.copy(keep.t); this.orbit.update(); this.r.setSize(w, h, false); this.cam.updateProjectionMatrix(); this.draw();
    const d = x.getImageData(0, 0, n, n).data, out = new Uint16Array(n * n); for (let i = 0; i < out.length; i++) out[i] = d[i * 4] >> 3 << 11 | d[i * 4 + 1] >> 2 << 5 | d[i * 4 + 2] >> 3;
    return out;
  }
}
