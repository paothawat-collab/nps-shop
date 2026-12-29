// เครื่องพิมพ์และค่าตั้งต้น
// ขนาดจอ/พื้นที่พิมพ์ของเครื่องเรซิ่นเทียบกับโปรไฟล์ของโปรแกรม UVtools
// goo = ส่งออกไฟล์ .goo ให้เครื่องได้เลย, tilt = เครื่องถาดเอียง (ไม่ยกฐานทุกชั้น)
const R = (id, name, w, d, h, rx, ry, o = {}) => ({ id, name, type: 'resin', size: [w, d, h], res: [rx, ry], ...o });
const F = (id, name, w, d, h) => ({ id, name, type: 'fdm', size: [w, d, h] });
const goo = { goo: true }, tilt = { goo: true, tilt: true };
export const PRINTERS = [
  R('saturn4u16k', 'ELEGOO Saturn 4 Ultra 16K', 211.68, 118.37, 220, 15120, 6230, tilt),
  R('saturn4u', 'ELEGOO Saturn 4 Ultra 12K', 218.88, 122.88, 220, 11520, 5120, tilt),
  R('saturn4', 'ELEGOO Saturn 4', 218.88, 122.88, 220, 11520, 5120, goo),
  R('saturn3u', 'ELEGOO Saturn 3 Ultra', 218.88, 122.88, 260, 11520, 5120, goo),
  R('saturn3', 'ELEGOO Saturn 3', 218.88, 122.88, 250, 11520, 5120, goo),
  R('mars5u', 'ELEGOO Mars 5 Ultra', 153.36, 77.76, 165, 8520, 4320, tilt),
  R('mars5', 'ELEGOO Mars 5', 143.43, 89.6, 150, 4098, 2560, goo),
  R('mars4u', 'ELEGOO Mars 4 Ultra', 153.36, 77.76, 165, 8520, 4320, goo),
  R('mars4', 'ELEGOO Mars 4', 153.36, 77.76, 175, 8520, 4320, goo),
  R('mars4max', 'ELEGOO Mars 4 Max', 195.84, 122.4, 150, 5760, 3600, goo),
  R('jupiter2', 'ELEGOO Jupiter 2', 302.4, 161.98, 300, 15120, 6230, goo),
  R('m7pro', 'Anycubic Photon Mono M7 Pro', 223.642, 126.976, 230, 13312, 5120),
  R('m5s', 'Anycubic Photon Mono M5s', 218.88, 122.88, 200, 11520, 5120),
  R('mono4', 'Anycubic Photon Mono 4', 153.408, 87.04, 165, 9024, 5120),
  R('halotx1', 'Creality Halot X1', 211.68, 118.37, 200, 15120, 6230),
  R('halotmage', 'Creality Halot Mage', 228.096, 128.304, 230, 7680, 4320),
  R('mighty8k', 'Phrozen Sonic Mighty 8K', 218.88, 123.12, 235, 7680, 4320),
  F('sparkxi7', 'Creality SPARKX i7', 260, 260, 255),
  F('hi', 'Creality Hi', 260, 260, 300),
  F('k1', 'Creality K1', 220, 220, 250),
  F('k1max', 'Creality K1 Max', 300, 300, 300),
  F('k2plus', 'Creality K2 Plus', 350, 350, 350),
  F('ender3v3', 'Creality Ender-3 V3', 220, 220, 250),
  F('a1mini', 'Bambu Lab A1 mini', 180, 180, 180),
  F('a1', 'Bambu Lab A1 / P1S / X1C', 256, 256, 256),
];
// เวลาฉายขึ้นกับยี่ห้อเรซิ่นและเครื่อง ค่าพวกนี้เป็นแค่จุดเริ่ม
const base = { layer: 0.05, exp: 2.5, bottomExp: 30, bottom: 5, fade: 5, rest: 1, lift: 7, liftSpeed: 70, retractSpeed: 150, density: 1.1, price: 900 };
export const RESINS = [
  { id: 'std', name: 'เรซิ่นทั่วไป (Standard)', ...base },
  { id: 'abs', name: 'ABS-like / เหนียว', ...base, exp: 2.8, bottomExp: 32, density: 1.12, price: 1100 },
  { id: 'wash', name: 'ล้างน้ำ (Water washable)', ...base, exp: 2.6, density: 1.15, price: 1000 },
  { id: 'fine', name: 'งานละเอียด ชั้นบาง', ...base, layer: 0.035, exp: 2.2, bottomExp: 28, bottom: 6 },
];
export const FIELDS = [ // [ชื่อค่า, ป้าย, หน่วย, ต่ำสุด, สูงสุด, ขั้น, กลุ่ม]
  ['layer', 'ความหนาชั้น', 'มม.', 0.01, 0.2, 0.005, 'แสง'], ['exp', 'เวลาฉาย', 'วินาที', 0.3, 60, 0.05, 'แสง'],
  ['bottomExp', 'ฉายชั้นฐาน', 'วินาที', 1, 200, 1, 'แสง'], ['bottom', 'จำนวนชั้นฐาน', 'ชั้น', 1, 30, 1, 'แสง'], ['fade', 'ชั้นไล่แสงหลังฐาน', 'ชั้น', 0, 30, 1, 'แสง'],
  ['rest', 'พักก่อนฉาย', 'วินาที', 0, 30, 0.1, 'การยก'], ['lift', 'ระยะยก', 'มม.', 1, 20, 0.5, 'การยก'], ['liftSpeed', 'ความเร็วยก', 'มม./นาที', 10, 600, 5, 'การยก'], ['retractSpeed', 'ความเร็วลง', 'มม./นาที', 10, 800, 5, 'การยก'],
  ['density', 'ความหนาแน่น', 'ก./มล.', 0.8, 2, 0.01, 'ต้นทุน'], ['price', 'ราคาเรซิ่น', 'บาท/กก.', 0, 20000, 10, 'ต้นทุน'],
];
export const layerCount = (height, r) => Math.max(1, Math.ceil(height / r.layer - 1e-4));
export function exposure(k, r) { // เวลาฉายของชั้นที่ k (นับจาก 0)
  if (k < r.bottom) return r.bottomExp;
  return k < r.bottom + r.fade ? Math.max(r.exp, r.bottomExp - (r.bottomExp - r.exp) * (k - r.bottom + 1) / (r.fade + 1)) : r.exp;
}
export function printSeconds(layers, r, printer) {
  let s = 0; for (let k = 0; k < Math.min(layers, r.bottom + r.fade); k++) s += exposure(k, r) - r.exp;
  const move = printer.tilt ? 3.9 : r.lift / r.liftSpeed * 60 + r.lift / r.retractSpeed * 60 + r.rest + 0.5; // ถาดเอียงใช้ราว 4 วินาทีต่อชั้น
  return s + layers * (r.exp + move);
}
