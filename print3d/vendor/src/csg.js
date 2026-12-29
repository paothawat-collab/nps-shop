// ตัดรูออกจากโมเดลเพื่อส่งออกเป็น STL: subtract(ตัวงาน, ตัวตัด) รับและคืน Float32Array สามเหลี่ยมละ 9 ค่า
import { BufferGeometry, BufferAttribute } from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
const brush = pos => { const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(pos, 3)); const b = new Brush(g); b.updateMatrixWorld(); return b; };
export function subtract(a, b) {
  const ev = new Evaluator(); ev.attributes = ['position']; ev.useGroups = false;
  const g = ev.evaluate(brush(a), brush(b), SUBTRACTION).geometry, p = g.attributes.position.array, ix = g.index, range = g.drawRange;
  const n = Math.min(range.count, ix ? ix.count : p.length / 3), out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = (ix ? ix.array[range.start + i] : range.start + i) * 3; out[i * 3] = p[v]; out[i * 3 + 1] = p[v + 1]; out[i * 3 + 2] = p[v + 2]; }
  return out;
}
