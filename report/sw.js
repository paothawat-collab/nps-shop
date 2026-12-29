// ใช้เน็ตก่อนเสมอ เน็ตหลุดค่อยใช้ของที่เก็บไว้ (ไม่ต้องเปลี่ยนเลขเวอร์ชันเมื่อแก้ไฟล์)
// แยกจาก sw.js ของร้าน และไม่ลบแคชของร้าน
const CACHE = 'report-v1';
const FILES = ['./', './app.js', './core.js', './manifest.webmanifest', './icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try { const res = await fetch(e.request, { cache: 'no-cache' }); if (res.ok) await cache.put(e.request, res.clone()); return res; }
    catch { return (await cache.match(e.request, { ignoreSearch: true })) ?? Response.error(); }
  })());
});
