import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVINCES, OFFENCES, CHANNELS, route, cleanPlate, plateComplete, normalizeTime, thaiTime, readExif, missing, draft, fieldRows, parseReading } from './core.js';

test('จังหวัดครบ 77 + เบตง ไม่ซ้ำ', () => { assert.equal(PROVINCES.length, 78); assert.equal(new Set(PROVINCES).size, 78); });
test('ทุกความผิดมีช่องทางแจ้งที่มีอยู่จริง', () => { for (const o of OFFENCES) for (const claim of [true, false]) { const c = route(o.id, '', claim).channels; assert.ok(c.length); c.forEach(id => assert.ok(CHANNELS[id], id)); } });
test('ขอส่วนแบ่งได้เฉพาะความผิดของขนส่ง และไปเว็บขอส่วนแบ่ง', () => {
  assert.deepEqual(OFFENCES.filter(o => !o.reward).map(o => o.id), ['redlight', 'wrongway', 'cutoff', 'reckless', 'other-police']);
  for (const o of OFFENCES) { const r = route(o.id, '', true); assert.equal(r.claiming, !!o.reward, o.id); assert.equal(r.channels[0], o.reward ? 'recompense' : 'tajarajorn'); assert.equal(!!r.note, !o.reward); }
  assert.ok(!route('smoke', '', false).channels.includes('recompense'));
  assert.match(route('redlight', 'แท็กซี่', true).note, /แจ้งขนส่งแทน/); assert.doesNotMatch(route('redlight', 'รถเก๋ง', true).note, /แจ้งขนส่งแทน/);
  assert.match(draft({ offence: 'smoke', claiming: true }), /ขอรับเงินสินบน/); assert.doesNotMatch(draft({ offence: 'redlight', claiming: false }), /เงินสินบน/);
});

test('จัดรูปทะเบียน', () => {
  for (const [raw, want] of [['1กข1234', '1กข 1234'], ['1 กข - 1234', '1กข 1234'], ['กข 5', 'กข 5'], ['๗๐-๑๒๓๔', '70-1234'], ['701234', '70-1234'],
    ['1กข 12?4', '1กข 12?4'], ['1ก? 1234', '1ก? 1234'], ['', ''], [null, '']]) assert.equal(cleanPlate(raw), want, String(raw));
});
test('ทะเบียนที่อ่านไม่ครบไม่นับว่าสมบูรณ์', () => {
  for (const p of ['1กข 1234', 'กข 5', '70-1234']) assert.ok(plateComplete(p), p);
  for (const p of ['1กข 12?4', '1ก? 1234', '1กข', '1234', '']) assert.ok(!plateComplete(p), p);
});
test('เวลา: รองรับ พ.ศ. และปัดค่าที่ไม่มีจริง', () => {
  assert.equal(normalizeTime('2026:12:26 08:15:30'), '2026-12-26T08:15');
  assert.equal(normalizeTime('2569-12-26 08:15'), '2026-12-26T08:15');
  for (const bad of ['2026-02-30 08:15', '0000:00:00 00:00:00', '2026-12-26 25:00', 'x', '']) assert.equal(normalizeTime(bad), '', bad);
  assert.equal(thaiTime('2026-12-26T08:05'), 'วันเสาร์ที่ 26 ธันวาคม 2569 เวลา 08:05 น.');
});

function jpegWithExif({ le, latRef = 'N' }) {
  const b = new DataView(new ArrayBuffer(400)), T = 12;
  const w16 = (o, x) => b.setUint16(T + o, x, le), w32 = (o, x) => b.setUint32(T + o, x, le);
  const str = (o, s) => [...s].forEach((c, i) => b.setUint8(T + o + i, c.charCodeAt(0)));
  const entry = (o, tag, type, n, val) => { w16(o, tag); w16(o + 2, type); w32(o + 4, n); if (typeof val === 'string') str(o + 8, val); else w32(o + 8, val); };
  b.setUint16(0, 0xFFD8); b.setUint16(2, 0xFFE1); b.setUint16(4, 390); b.setUint32(6, 0x45786966);
  b.setUint16(T, le ? 0x4949 : 0x4D4D); w16(2, 42); w32(4, 8);
  w16(8, 2); entry(10, 0x8769, 4, 1, 40); entry(22, 0x8825, 4, 1, 60);
  w16(40, 1); entry(42, 0x9003, 2, 20, 120); str(120, '2026:12:26 08:15:30');
  w16(60, 4); entry(62, 1, 2, 2, latRef); entry(74, 2, 5, 3, 150); entry(86, 3, 2, 2, 'E'); entry(98, 4, 5, 3, 180);
  [[13, 1], [45, 1], [0, 1]].forEach(([n, d], i) => { w32(150 + i * 8, n); w32(154 + i * 8, d); });
  [[100, 1], [30, 1], [3600, 100]].forEach(([n, d], i) => { w32(180 + i * 8, n); w32(184 + i * 8, d); });
  return b.buffer;
}
test('อ่านเวลาและพิกัดจาก EXIF ทั้งสอง endian', () => {
  for (const le of [true, false]) {
    const x = readExif(jpegWithExif({ le }));
    assert.equal(x.time, '2026-12-26T08:15'); assert.equal(x.lat, 13.75); assert.ok(Math.abs(x.lng - 100.51) < 1e-9);
  }
  assert.equal(readExif(jpegWithExif({ le: true, latRef: 'S' })).lat, -13.75);
});
test('ไฟล์เสียหรือถูกตัดไม่ทำให้พัง', () => {
  const full = jpegWithExif({ le: true });
  for (let n = 0; n < 400; n += 7) assert.doesNotThrow(() => readExif(full.slice(0, n)));
});

const full = { offence: 'redlight', plate: '1กข 1234', province: 'ชลบุรี', type: 'รถเก๋ง', color: 'สีขาว', brand: 'Toyota', time: '2026-12-26T08:15', place: 'แยกหนองมน', lat: 13.75, lng: 100.51, photos: 2, clips: 1 };
test('ร่างเรื่องครบ และไม่มีบรรทัดว่างเปล่าเมื่อข้อมูลขาด', () => {
  const t = draft(full, { name: 'ก', phone: '081' });
  for (const s of ['แจ้งเบาะแสรถฝ่าไฟแดง', 'ทะเบียน: 1กข 1234 ชลบุรี', 'ลักษณะรถ: รถเก๋ง สีขาว Toyota', 'พิกัด: https://maps.google.com/?q=13.750000,100.510000', 'หลักฐาน: รูป 2 รูป และคลิป 1 คลิป', 'ผู้แจ้ง: ก โทร. 081']) assert.ok(t.includes(s), s);
  assert.deepEqual(missing(full), []);
  assert.doesNotMatch(draft({}), /undefined|null|: *$/m);
  assert.match(draft({ offence: 'refuse' }), /^แจ้งเบาะแสแท็กซี่ปฏิเสธผู้โดยสาร/);
  OFFENCES.forEach(o => assert.doesNotMatch(draft({ offence: o.id }), /รถรถ|อื่น ๆ/));
});
test('ทะเบียนจาก AI ที่ยังไม่ยืนยันถูกนับว่ายังขาด', () => assert.deepEqual(missing({ ...full, unverified: true }), ['ยืนยันทะเบียนกับภาพ']));
test('ทะเบียนไม่ครบถูกเตือนและระบุในร่าง', () => {
  assert.ok(missing({ ...full, plate: '1กข 12?4' }).includes('ทะเบียนยังไม่ครบ'));
  assert.match(draft({ ...full, plate: '1กข 12?4' }), /ทะเบียน \(เห็นไม่ครบ\): 1กข 12\?4/);
});

test('แยกช่องสำหรับกรอกฟอร์ม', () => {
  const f = Object.fromEntries(fieldRows({ ...full, offence: 'smoke', claiming: true, note: 'ควันหนามาก' }));
  assert.equal(f['เลขทะเบียน'], '1กข 1234'); assert.equal(f['จังหวัด'], 'ชลบุรี'); assert.equal(f['วันที่เกิดเหตุ'], '26/12/2569'); assert.equal(f['เวลา'], '08:15'); assert.equal(f['พิกัด'], '13.750000, 100.510000');
  assert.match(f['รายละเอียด'], /^พบเห็นรถปล่อยควันดำ ควันหนามาก มีหลักฐานเป็นรูป 2 รูป และคลิป 1 คลิป มีความประสงค์ขอรับเงินสินบน/); assert.ok(!f['รายละเอียด'].includes('\n'));
  assert.deepEqual(fieldRows({}).map(r => r[0]), ['รายละเอียด']); assert.ok(!JSON.stringify(fieldRows({ time: 'x' })).match(/NaN|undefined|null/));
});

const reply = o => ({ candidates: [{ content: { parts: [{ thought: true, text: 'คิด' }, { text: JSON.stringify(o) }] } }] });
test('กรองคำตอบ AI ที่ผิดรูปแบบ', () => {
  const r = parseReading(reply({ stamp: '2569-12-26 08:15', vehicles: [
    { image: 1, plate: '1กข1234', province: 'กรุงเทพฯ', type: 'รถเก๋ง', color: 'ขาว', plate_box: [10, 20, 30, 40] },
    { image: 9, plate: '70-1234', province: 'ดาวอังคาร', type: 'ยานอวกาศ', plate_box: [30, 20, 10, 40] },
    { image: 1, plate: '' }] }), 1);
  assert.equal(r.time, '2026-12-26T08:15'); assert.equal(r.vehicles.length, 2);
  assert.equal(r.vehicles[0].province, 'กรุงเทพมหานคร'); assert.deepEqual(r.vehicles[0].box, [10, 20, 30, 40]);
  assert.deepEqual([r.vehicles[1].province, r.vehicles[1].type, r.vehicles[1].image, r.vehicles[1].box], ['', '', null, null]);
  assert.throws(() => parseReading({ candidates: [{ finishReason: 'SAFETY' }] }, 1));
});
