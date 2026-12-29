import { PROVINCES, VEHICLE_TYPES, OFFENCES, CHANNELS, route, MODELS, isWeak, cleanPlate, plateComplete, toLocal, readExif, missing, draft, fieldRows, geminiBody, parseReading } from './core.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('report.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('report.' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const say = (id, text, cls) => { const n = $(id); n.textContent = text; n.hidden = !text; if (cls !== undefined) n.className = cls; };
let toastTimer;
const toast = text => { say('toast', text); clearTimeout(toastTimer); toastTimer = setTimeout(() => say('toast', ''), 5000); };

/* ---------- สถานะของเรื่องที่กำลังทำ ---------- */
let shots, clip, found, picked, pos, timeFrom, textEdited, caseId, unverified, run = 0; // unverified: ทะเบียนมาจาก AI และยังไม่มีคนเทียบกับภาพ
const TIME_NOTE = { file: 'เวลานี้มาจากตัวไฟล์ อาจไม่ใช่เวลาเกิดเหตุ ตรวจก่อนส่ง', stamp: 'เวลานี้ AI อ่านจากตัวเลขที่ขึ้นในภาพ ตรวจก่อนส่ง' };
const TIME_RANK = { file: 1, stamp: 2, exif: 3, user: 4 };
const FIELDS = ['plate', 'province', 'type', 'color', 'brand', 'side', 'note', 'time', 'place'];
let offence = '';

function setTime(value, from) {
  if (!value || TIME_RANK[from] <= (TIME_RANK[timeFrom] ?? 0)) return;
  $('time').value = value; timeFrom = from; say('timemsg', TIME_NOTE[from] ?? '');
}
function setPos(lat, lng, label) {
  pos = lat == null ? null : { lat, lng };
  $('nogps').hidden = !pos;
  say('gpsmsg', pos ? `${label} ${lat.toFixed(5)}, ${lng.toFixed(5)}` : (label ?? ''));
}

/* ---------- หลักฐาน ---------- */
const loadImage = blob => new Promise((ok, no) => {
  const url = URL.createObjectURL(blob), img = new Image();
  img.onload = () => ok({ img, url }); img.onerror = () => { URL.revokeObjectURL(url); no(new Error('decode')); }; img.src = url;
});
async function addFiles(files) {
  const mine = run;
  for (const file of files) {
    if (file.type.startsWith('video/')) { setClip(file); continue; }
    if (shots.length >= 8) { toast('ใส่ได้ไม่เกิน 8 รูป'); break; }
    try {
      const [{ img, url }, meta] = [await loadImage(file), readExif(await file.slice(0, 262144).arrayBuffer())];
      if (mine !== run) return;
      shots.push({ file, img, url });
      setTime(meta.time, 'exif'); setTime(toLocal(new Date(file.lastModified)), 'file');
      if (meta.lat != null && !pos) setPos(meta.lat, meta.lng, 'พิกัดจากรูป');
    } catch { toast(`เปิดไฟล์ ${file.name} ไม่ได้ ลองรูปแบบ JPG`); }
  }
  render();
}
function setClip(file) {
  if (clip) URL.revokeObjectURL(clip.url);
  clip = { file, url: URL.createObjectURL(file) };
  $('video').src = clip.url;
  setTime(toLocal(new Date(file.lastModified)), 'file');
  render();
}
$('video').onerror = () => { if (clip) toast('เครื่องนี้เล่นคลิปนี้ไม่ได้ ยังแนบส่งได้ แต่ให้ AI อ่านต้องใช้รูปแคปหน้าจอแทน'); };
const toJpeg = (canvas, q) => new Promise(ok => canvas.toBlob(ok, 'image/jpeg', q));
function paint(src, w, h, max) {
  const s = Math.min(1, max / Math.max(w, h)), c = el('canvas', { width: Math.round(w * s), height: Math.round(h * s) });
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c;
}
async function frame() {
  const v = $('video'); if (!v.videoWidth) throw new Error('video');
  const blob = await toJpeg(paint(v, v.videoWidth, v.videoHeight, 4096), .92);
  const file = new File([blob], `frame-${v.currentTime.toFixed(1)}s.jpg`, { type: 'image/jpeg' });
  return { file, ...(await loadImage(blob)), frame: true };
}
const seek = t => new Promise((ok, no) => {
  const v = $('video'), timer = setTimeout(() => done(no, new Error('video')), 5000);
  const done = (f, x) => { clearTimeout(timer); v.removeEventListener('seeked', hit); f(x); }, hit = () => done(ok);
  v.addEventListener('seeked', hit); v.currentTime = t;
});
$('grab').onclick = async () => {
  if (shots.length >= 8) return toast('ใส่ได้ไม่เกิน 8 รูป');
  const mine = run;
  try { $('video').pause(); const f = await frame(); if (mine === run) { shots.push(f); render(); } }
  catch { toast('ยังจับภาพไม่ได้ กดเล่นคลิปก่อนแล้วลองใหม่'); }
};
$('dropclip').onclick = () => { dropClip(); render(); };
function dropClip() { if (clip) URL.revokeObjectURL(clip.url); clip = null; $('video').removeAttribute('src'); $('video').load(); }
for (const id of ['cam', 'pick']) $(id).onchange = async e => { const files = [...e.target.files]; e.target.value = ''; await addFiles(files); };

/* ---------- AI ---------- */
class Friendly extends Error {}
const AI_WAIT = 25000;                                         // ปกติตอบใน 5-15 วินาที
async function askGemini(jpegs) {
  const key = store.get('key', ''), body = JSON.stringify(geminiBody(jpegs));
  let last;
  for (const model of [...MODELS, 'wait', ...MODELS]) {
    if (model === 'wait') {                                    // ทุกรุ่นแน่นพร้อมกัน พักแล้วลองอีกรอบเดียว
      if (last !== 503) break;
      say('readmsg', 'AI คนใช้เยอะ กำลังลองใหม่…', 'soft'); await new Promise(r => setTimeout(r, 4000)); continue;
    }
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body, signal: AbortSignal.timeout(AI_WAIT),
      });
      if (res.ok) return { ...parseReading(await res.json(), jpegs.length), weak: isWeak(model) };
    } catch (e) {
      if (e.name === 'TimeoutError') { last = 'slow'; say('readmsg', 'AI ตอบช้า กำลังลองตัวสำรอง…', 'soft'); continue; }
      if (!res?.ok) throw new Friendly('ต่ออินเทอร์เน็ตไม่ได้ ลองใหม่ หรือพิมพ์ทะเบียนเอง');
    }
    last = res.ok ? 0 : res.status;                            // 0 = ตอบมาแต่อ่านไม่ได้
    if (![0, 404, 429, 500, 503].includes(last)) break;
  }
  throw new Friendly(last === 'slow' ? 'AI ตอบช้าเกินไป ลองใหม่ หรือพิมพ์ทะเบียนเอง' : [400, 401, 403].includes(last) ? 'คีย์ใช้ไม่ได้ ตรวจคีย์ในหน้าตั้งค่า' : last === 429 ? 'โควตาของคีย์หมดชั่วคราว รอสักครู่ หรือพิมพ์ทะเบียนเอง' : 'AI ยังไม่ว่าง ลองใหม่ หรือพิมพ์ทะเบียนเอง');
}
$('read').onclick = async () => {
  if (!store.get('key', '')) { show('set'); say('keymsg', 'ใส่คีย์ก่อน แล้วกลับไปกดให้ AI อ่านอีกครั้ง', 'bad'); $('key').focus(); return; }
  const mine = run, btn = $('read'); btn.disabled = true; say('readmsg', 'กำลังอ่านทะเบียน…', 'soft');
  try {
    let views = [...shots];
    if (!views.length) {
      const v = $('video'); v.pause();
      if (!v.videoWidth || !isFinite(v.duration)) throw new Friendly('เปิดคลิปไม่ได้ กดเล่นคลิปก่อนแล้วลองใหม่');
      for (let i = 0; i < 6; i++) { await seek(v.duration * (i + .5) / 6); views.push(await frame()); }
    }
    const jpegs = await Promise.all(views.map(async s => {
      const blob = await toJpeg(paint(s.img, s.img.naturalWidth, s.img.naturalHeight, 2560), .88);
      return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
    }));
    const { vehicles, time, weak } = await askGemini(jpegs);
    if (mine !== run) return;
    found = vehicles.map(x => ({ ...x, weak, shot: views[x.image], crop: cropPlate(views[x.image], x.box) }));
    // ภาพที่สุ่มจากคลิป เก็บเฉพาะใบที่เห็นทะเบียน
    if (!shots.length) { const keep = new Set(found.map(x => x.shot).filter(Boolean)); shots = views.filter(s => keep.has(s)); }
    setTime(time, 'stamp');
    say('readmsg', !found.length ? 'อ่านทะเบียนไม่ได้ ลองรูปที่ชัดกว่านี้ หรือพิมพ์เอง' : found.length === 1 ? 'อ่านได้ 1 คัน เทียบกับภาพป้ายด้านล่าง' : `พบ ${found.length} คัน เลือกคันที่ทำผิดด้านล่าง`, '');
    picked = null;                                             // ไม่แตะ unverified: ทะเบียนเดิมที่ยังไม่ยืนยันต้องยังถูกกัน
    if (found.length === 1) pickVehicle(0);
  } catch (e) {
    if (mine === run) say('readmsg', e instanceof Friendly ? e.message : 'อ่านไม่สำเร็จ ลองใหม่ หรือพิมพ์ทะเบียนเอง', 'bad');
  } finally { btn.disabled = false; if (mine === run) render(); }
};
function cropPlate(shot, box) {
  if (!shot || !box) return '';
  const { naturalWidth: W, naturalHeight: H } = shot.img, [y0, x0, y1, x1] = box.map(n => n / 1000);
  const mx = (x1 - x0) * .25, my = (y1 - y0) * .35;
  const x = Math.max(0, x0 - mx) * W, y = Math.max(0, y0 - my) * H, w = Math.min(1, x1 + mx) * W - x, h = Math.min(1, y1 + my) * H - y;
  if (w < 4 || h < 4) return '';
  const s = 480 / w, c = el('canvas', { width: 480, height: Math.max(1, Math.min(480, Math.round(h * s))) });
  c.getContext('2d').drawImage(shot.img, x, y, w, h, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', .8);
}
function pickVehicle(i) {
  picked = i; const v = found[i];
  for (const k of ['plate', 'province', 'type', 'color', 'brand', 'side']) $(k).value = v[k];
  unverified = true; render();
}

/* ---------- วาดหน้าจอ ---------- */
const routing = () => route(offence, $('type').value, $('claim').checked);
const current = () => ({ ...Object.fromEntries(FIELDS.map(k => [k, $(k).value.trim()])), unverified, claiming: routing().claiming, offence, lat: pos?.lat ?? null, lng: pos?.lng ?? null, photos: shots.length, clips: clip ? 1 : 0 });
function render() {
  $('shots').hidden = !shots.length;
  $('shots').replaceChildren(...shots.map((s, i) => {
    const x = el('button', { onclick: () => { URL.revokeObjectURL(s.url); shots.splice(i, 1); render(); } }, el('span', { textContent: '×' }));
    x.setAttribute('aria-label', `เอารูปที่ ${i + 1} ออก`);
    return el('div', { className: 'shot' }, el('img', { src: s.url, alt: `หลักฐานรูปที่ ${i + 1}` }), x);
  }));
  $('clip').hidden = !clip; $('read').hidden = !shots.length && !clip;
  $('found').hidden = found.length < 2;
  $('found').replaceChildren(...found.map((v, i) => {
    const b = el('button', { className: 'chip', textContent: [v.plate, v.color, v.type].filter(Boolean).join(' '), onclick: () => pickVehicle(i) });
    b.setAttribute('aria-pressed', picked === i); return b;
  }));
  const crop = found[picked]?.crop; $('crop').hidden = !crop; if (crop) $('crop').src = crop;
  document.querySelectorAll('#offences button').forEach(b => b.setAttribute('aria-pressed', b.dataset.id === offence));
  const o = OFFENCES.find(x => x.id === offence);
  say('hint', o?.hint ?? '');
  $('channels').replaceChildren(...routing().channels.map(id => {
    const c = CHANNELS[id], a = el('a', { className: 'btn small', href: c.href, textContent: c.action });
    if (!c.href.startsWith('tel:')) { a.target = '_blank'; a.rel = 'noopener'; }
    a.setAttribute('aria-label', `${c.action} ${c.name}`);
    return el('div', { className: 'chan' }, el('div', {}, el('b', { textContent: c.name }), el('span', { className: 'soft', textContent: c.note })), a);
  }));
  sync();
}
function sync() {
  const c = current(), left = missing(c);
  say('platemsg', c.plate.includes('?') ? 'เครื่องหมาย ? คือตัวที่ AI อ่านไม่ออก ดูภาพแล้วพิมพ์แก้'
    : c.plate && !plateComplete(c.plate) ? 'รูปแบบทะเบียนยังไม่ครบ ตรวจอีกครั้ง'
    : unverified ? `${found[picked]?.weak ? 'รอบนี้ใช้ AI รุ่นสำรอง ซึ่งอ่านพลาดบ่อยกว่า ' : ''}AI อาจสลับอักษรที่คล้ายกัน เช่น ฬ กับ พ เทียบกับภาพทีละตัวก่อนส่ง` : '');
  $('confirm').hidden = !unverified;
  $('confirm').textContent = c.plate.includes('?') ? 'ตัวที่อ่านออกตรงกับภาพ ส่งแบบไม่ครบ' : 'ตรวจแล้ว ทะเบียนตรงกับภาพ';
  say('todo', left.length ? `ยังขาด: ${left.join(', ')}` : '');
  if (!textEdited) $('text').value = draft(c, store.get('me', {}));
  $('redo').hidden = !textEdited;
  $('fields').replaceChildren(...fieldList(fieldRows(c), blocked));
  const r = routing();
  say('rewardmsg', r.note); $('claimbox').hidden = !r.claiming; $('saveframes').hidden = !shots.some(s => s.frame);
  $('share').className = r.claiming ? 'btn' : 'btn main';     // ขอส่วนแบ่งต้องยื่นผ่านเว็บขนส่ง ปุ่มแชร์จึงเป็นรอง
}

$('province').append(...PROVINCES.map(p => el('option', { textContent: p, value: p })));
$('type').append(...VEHICLE_TYPES.map(p => el('option', { textContent: p, value: p })));
for (const g of new Set(OFFENCES.map(o => o.group))) {
  $('offences').append(el('div', { style: 'display:grid;gap:.375rem' }, el('p', { className: 'soft', textContent: g }), el('div', { className: 'chips' },
    ...OFFENCES.filter(o => o.group === g).map(o => { const b = el('button', { className: 'chip', textContent: o.label, onclick: () => { offence = offence === o.id ? '' : o.id; render(); } }); b.dataset.id = o.id; return b; }))));
}
FIELDS.forEach(k => $(k).addEventListener('input', () => { if (k === 'time') { timeFrom = 'user'; say('timemsg', ''); } sync(); }));
$('plate').addEventListener('input', () => { unverified = false; sync(); }); // คนพิมพ์แก้เอง ถือว่าดูแล้ว
$('confirm').onclick = () => { unverified = false; sync(); };
$('plate').addEventListener('change', () => { $('plate').value = cleanPlate($('plate').value); sync(); });
$('text').addEventListener('input', () => { textEdited = true; $('redo').hidden = false; });
$('redo').onclick = () => { textEdited = false; sync(); };
$('claim').checked = store.get('claim', true);
$('claim').onchange = () => { store.set('claim', $('claim').checked); render(); };
$('nogps').onclick = () => { setPos(null); sync(); };
$('gps').onclick = () => {
  const mine = run; say('gpsmsg', 'กำลังหาตำแหน่ง…');
  const fail = () => { if (mine === run) say('gpsmsg', 'หาตำแหน่งไม่ได้ เปิดสิทธิ์ตำแหน่งให้เบราว์เซอร์ หรือพิมพ์สถานที่เอง'); };
  if (!navigator.geolocation) return fail();
  navigator.geolocation.getCurrentPosition(p => { if (mine === run) { setPos(p.coords.latitude, p.coords.longitude, 'ตำแหน่งตอนนี้'); sync(); } }, fail, { enableHighAccuracy: true, timeout: 15000 });
};

/* ---------- ส่งและเก็บประวัติ ---------- */
function saveCase() {
  const c = current(), list = store.get('cases', []);
  caseId ??= Date.now();
  const old = list.find(x => x.id === caseId);
  const item = { status: 0, ref: '', ...old, id: caseId, plate: c.plate, province: c.province, offence, text: $('text').value, fields: fieldRows(c), crop: found[picked]?.crop ?? '' };
  if (!store.set('cases', [item, ...list.filter(x => x.id !== caseId)])) toast('ที่เก็บในเครื่องเต็ม ลบเรื่องเก่าในประวัติก่อน');
}
// แถวละช่อง พร้อมปุ่มคัดลอกเฉพาะค่านั้น
const fieldList = (rows, stop = () => false) => rows.map(([name, value]) => {
  const b = el('button', { className: 'btn small', textContent: 'คัดลอก', onclick: async () => { if (!stop()) toast(await copyText(value) ? `คัดลอก${name}แล้ว` : 'คัดลอกไม่ได้ กดค้างที่ข้อความแทน'); } });
  b.setAttribute('aria-label', `คัดลอก${name}`);
  return el('div', {}, el('p', {}, el('span', { className: 'soft', textContent: name }), el('br'), value), b);
});
const copyText = async t => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };
// กันแจ้งผิดคัน: ทะเบียนจาก AI ต้องมีคนยืนยันก่อนส่งออกทุกทาง
function blocked() {
  if (!unverified) return false;
  $('plate').scrollIntoView({ block: 'center' }); toast('เทียบทะเบียนกับภาพ แล้วกดยืนยันก่อนส่ง'); return true;
}
$('copy').onclick = async () => {
  if (blocked()) return;
  saveCase();
  if (await copyText($('text').value)) toast('คัดลอกแล้ว วางในแชตของหน่วยงานได้เลย'); else { $('text').select(); toast('คัดลอกอัตโนมัติไม่ได้ กดค้างที่ข้อความเพื่อคัดลอก'); }
};
$('share').onclick = async () => {
  if (blocked()) return;
  const text = $('text').value, files = [...shots.map(s => s.file), ...(clip ? [clip.file] : [])];
  saveCase();
  const data = files.length ? { files, text } : { text };
  if (!navigator.share || !navigator.canShare?.(data)) {
    await copyText(text); return toast('เครื่องนี้แชร์ไฟล์จากเว็บไม่ได้ คัดลอกข้อความให้แล้ว เปิดช่องทางด้านล่างแล้วแนบรูปเอง');
  }
  copyText(text);                                              // บางแอปรับแต่รูปแล้วทิ้งข้อความ จึงคัดลอกสำรองไว้
  try { await navigator.share(data); toast('ถ้าข้อความไม่ติดไปกับรูป ให้กดวางในแชต คัดลอกไว้ให้แล้ว'); }
  catch (e) { if (e.name !== 'AbortError') toast('แชร์ไม่สำเร็จ ข้อความคัดลอกไว้แล้ว แนบรูปเองได้'); }
};
$('claimgo').onclick = async () => {
  if (blocked()) return;
  saveCase();
  const copied = await copyText($('text').value);
  const opened = window.open(CHANNELS.recompense.href, '_blank');
  toast((copied ? 'คัดลอกข้อความแล้ว วางในเว็บขนส่งได้เลย' : 'คัดลอกอัตโนมัติไม่ได้ กดค้างที่ข้อความเพื่อคัดลอก') + (opened ? '' : ' แล้วกดเปิดเว็บด้านล่าง'));
  if (opened) opened.opener = null;
};
$('keep').onclick = () => { if (!blocked()) { saveCase(); toast('เก็บไว้ในประวัติแล้ว รูปและคลิปไม่ได้เก็บในนี้ อย่าลบไฟล์ต้นฉบับในเครื่อง'); } };
$('saveframes').onclick = () => shots.filter(s => s.frame).forEach((s, i) => setTimeout(() => el('a', { href: s.url, download: s.file.name }).click(), i * 400));
const STATUS = ['ยังไม่ได้แจ้ง', 'แจ้งแล้ว รอผล', 'ได้เงินแล้ว', 'ไม่ผ่าน'];
const statusOf = c => c.status ?? (c.done ? 1 : 0);            // done = ข้อมูลจากเวอร์ชันแรก
function renderList() {
  const list = store.get('cases', []), update = (id, patch) => { store.set('cases', store.get('cases', []).map(c => c.id === id ? { ...c, ...patch } : c)); };
  $('tab-list').replaceChildren(...(list.length ? list.map(c => {
    const ref = el('input', { value: c.ref, placeholder: 'เลขรับเรื่อง (ถ้ามี)', oninput: e => update(c.id, { ref: e.target.value }) }); ref.setAttribute('aria-label', 'เลขรับเรื่อง');
    const st = el('select', { onchange: e => { update(c.id, { status: +e.target.value }); renderList(); } }, ...STATUS.map((t, i) => el('option', { value: i, textContent: t, selected: i === statusOf(c) }))); st.setAttribute('aria-label', 'สถานะ');
    return el('section', { className: 'case' },
      el('h2', { textContent: [c.plate || 'ไม่มีทะเบียน', c.province].filter(Boolean).join(' ') }),
      el('p', { textContent: `${OFFENCES.find(o => o.id === c.offence)?.label ?? 'ไม่ระบุความผิด'} · ${new Date(c.id).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' })}` }),
      ...(c.crop ? [el('img', { src: c.crop, alt: 'ภาพป้ายทะเบียน' })] : []), st, ref,
      ...(c.fields?.length ? [el('details', {}, el('summary', { textContent: 'คัดลอกทีละช่อง' }), el('div', { className: 'fields' }, ...fieldList(c.fields)))] : []),
      el('details', {}, el('summary', { textContent: 'ข้อความที่ร่างไว้' }), el('pre', { textContent: c.text })),
      el('div', { className: 'row' },
        el('button', { className: 'btn small', textContent: 'คัดลอก', onclick: async () => toast(await copyText(c.text) ? 'คัดลอกแล้ว' : 'คัดลอกไม่ได้ กดค้างที่ข้อความแทน') }),
        el('button', { className: 'btn small', textContent: 'ลบ', onclick: () => { if (confirm('ลบเรื่องนี้ออกจากเครื่อง?')) { store.set('cases', store.get('cases', []).filter(x => x.id !== c.id)); renderList(); } } })));
  }) : [el('section', {}, el('h2', { textContent: 'ยังไม่มีเรื่อง' }), el('p', { textContent: 'เรื่องที่กดส่ง แชร์ หรือคัดลอกจะมาอยู่ตรงนี้ เก็บในเครื่องนี้เท่านั้น' }))]));
}
function reset() {
  run++; shots?.forEach(s => URL.revokeObjectURL(s.url));
  shots = []; found = []; picked = null; unverified = false; timeFrom = null; textEdited = false; caseId = undefined; offence = '';
  dropClip(); FIELDS.forEach(k => { $(k).value = ''; });
  setPos(null); say('readmsg', ''); say('timemsg', ''); render();
}
$('reset').onclick = () => { if (confirm('ล้างข้อมูลหน้านี้แล้วเริ่มเรื่องใหม่?')) { reset(); scrollTo(0, 0); } };

/* ---------- เมนูและตั้งค่า ---------- */
function show(tab) {
  for (const t of ['new', 'list', 'set']) $('tab-' + t).hidden = t !== tab;
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (tab === 'list') renderList(); if (tab === 'new') sync();
  if (tab === 'set') { say('keymsg', store.get('key', '') ? 'มีคีย์ในเครื่องนี้แล้ว' : '', 'soft'); $('key').value = ''; }
  scrollTo(0, 0);
}
document.querySelectorAll('nav button').forEach(b => { b.onclick = () => show(b.dataset.tab); });
$('savekey').onclick = () => {
  const k = $('key').value.trim();
  if (!/^[\w.\-]{20,}$/.test(k)) return say('keymsg', 'คีย์ไม่ครบ คัดลอกใหม่ทั้งบรรทัด', 'bad');
  store.set('key', k); $('key').value = ''; say('keymsg', 'บันทึกคีย์แล้ว กลับไปหน้าแจ้งใหม่ได้เลย', '');
};
$('delkey').onclick = () => { store.set('key', ''); say('keymsg', 'ลบคีย์แล้ว', ''); };
const me = store.get('me', {}); $('rname').value = me.name ?? ''; $('rphone').value = me.phone ?? '';
for (const id of ['rname', 'rphone']) $(id).oninput = () => store.set('me', { name: $('rname').value.trim(), phone: $('rphone').value.trim() });

reset();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
