// เขียนไฟล์ .goo (ELEGOO รุ่น V3.0) ค่าตัวเลขเรียงไบต์ใหญ่ก่อน
import { exposure } from './printers.js';

const HEADER = 195477, DELIM = [0x0d, 0x0a], MAGIC = [7, 0, 0, 0, 0x44, 0x4c, 0x50, 0];
class Out {
  constructor(n) { this.b = new Uint8Array(n); this.v = new DataView(this.b.buffer); this.o = 0; }
  raw(a) { this.b.set(a, this.o); this.o += a.length; return this; }
  str(s, n) { for (let i = 0; i < Math.min(s.length, n - 1); i++) this.b[this.o + i] = s.charCodeAt(i) & 127; this.o += n; return this; }
  u8(x) { this.v.setUint8(this.o++, x); return this; }
  u16(...a) { for (const x of a) { this.v.setUint16(this.o, x); this.o += 2; } return this; }
  u32(x) { this.v.setUint32(this.o, x); this.o += 4; return this; }
  f32(...a) { for (const x of a) { this.v.setFloat32(this.o, x); this.o += 4; } return this; }
}
const motion = (printer, r) => printer.tilt // ถาดเอียง: เครื่องคุมจังหวะเอง ไฟล์ต้องใส่ระยะยกเกือบศูนย์
  ? { lift: 0.05, up: 0.05, down: 0.05, rest: 0 } : { lift: r.lift, up: r.liftSpeed, down: r.retractSpeed, rest: r.rest };

// small/big: ภาพตัวอย่าง RGB565 (Uint16Array 116x116 และ 290x290)
export function gooHeader({ printer, r, layers, seconds, mm3, small, big, date }) {
  const o = new Out(HEADER), m = motion(printer, r), pic = (a, n) => { for (let i = 0; i < n; i++) o.u16(a?.[i] ?? 0); o.raw(DELIM); };
  o.raw([0x56, 0x33, 0x2e, 0x30]).raw(MAGIC).str('print3d', 32).str('1.0', 24).str(date, 24).str(printer.name, 32).str('MSLA', 32).str(r.id ?? 'custom', 32).u16(1, 1, 0);
  pic(small, 116 * 116); pic(big, 290 * 290);
  o.u32(layers).u16(...printer.res).u8(1).u8(0); // ภาพในไฟล์กลับซ้ายขวาแล้ว (จอฉายจากด้านล่าง)
  o.f32(...printer.size, r.layer, r.exp).u8(1).f32(0, 0, 0, m.rest, 0, 0, m.rest, r.bottomExp).u32(r.bottom);
  o.f32(m.lift, m.up, m.lift, m.up, m.lift, m.down, m.lift, m.down, 0, 0, 0, 0, 0, 0, 0, 0).u16(255, 255).u8(r.fade ? 1 : 0);
  const g = mm3 / 1000 * r.density;
  o.u32(Math.round(seconds)).f32(mm3, g, g / 1000 * r.price).str('THB', 8).u32(HEADER).u8(1).u16(r.fade);
  return o.b;
}
export function gooLayer(L, k, { printer, r }) {
  const [W, H] = printer.res, m = motion(printer, r), max = (L.rowMax < 0 ? 0 : L.start[L.rowMax + 1]) * 4 + 16, o = new Out(66 + 2 + 4 + 1 + max + 1 + 2);
  o.u16(0).f32(printer.size[2], (k + 1) * r.layer, exposure(k, r), 0, 0, 0, m.rest, m.lift, m.up, 0, 0, m.lift, m.down, 0, 0).u16(255).raw(DELIM);
  const lenAt = o.o; o.u32(0).u8(0x55); const b = o.b; let p = o.o, at = 0, sum = 0;
  const run = (n, white) => {
    if (!n) return; const head = white ? 0xc0 : 0, ext = n < 16 ? 0 : n < 4096 ? 1 : n < 1048576 ? 2 : 3;
    b[p++] = head | ext << 4 | n & 15; if (ext > 2) b[p++] = n >>> 20; if (ext > 1) b[p++] = n >>> 12; if (ext) b[p++] = n >>> 4;
  };
  // หมุนทั้งสองแกน = ภาพกลับด้านแบบที่จอใต้ถาดต้องใช้ จึงไล่แถวและช่วงย้อนหลัง
  let from = -1;
  for (let y = L.rowMax; y >= L.rowMin; y--) for (let s = L.start[y + 1] - 2; s >= L.start[y]; s -= 2) {
    const a = (H - 1 - y) * W + (W - L.spans[s + 1]), e = a + L.spans[s + 1] - L.spans[s];
    if (a === at && from >= 0) { at = e; continue; } // ต่อกันพอดีข้ามแถว
    if (from >= 0) run(at - from, true); run(a - at, false); from = a; at = e;
  }
  if (from >= 0) run(at - from, true); run(W * H - at, false);
  for (let i = o.o; i < p; i++) sum = sum + b[i] & 255;
  b[p++] = ~sum & 255; o.v.setUint32(lenAt, p - lenAt - 4); b[p++] = 0x0d; b[p++] = 0x0a;
  return b.slice(0, p);
}
export const gooFooter = () => Uint8Array.from([0, 0, 0, ...MAGIC]);
