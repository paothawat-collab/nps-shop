/* =========================================================
   Service Worker — ร้านหนองภัยศูนย์เสาโรมัน (NPS เสาโรมัน)
   • แคช app shell + โลโก้/ไอคอน เปิดออฟไลน์ได้ (ฝั่งลูกค้าเห็นหน้าเว็บแม้เน็ตหลุด)
   • ข้อมูลสินค้าในโหมด Firebase ใช้ offline cache ของ Firestore แยกต่างหาก
   • เปลี่ยนเลข CACHE_VERSION ทุกครั้งที่อัปเดตไฟล์ เพื่อให้เครื่องลูกค้าโหลดของใหม่
   ========================================================= */

const CACHE_VERSION = 'nps-v12';
const APP_SHELL = [
  './',
  './index.html',
  './firebase-config.js',
  './manifest.webmanifest',
  './catalog.json',
  './assets/logo.png',
  './assets/logo-mark.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './apple-touch-icon.png',
  './favicon.png',
  './favicon.ico'
];
// ตัวโปรแกรม Firebase: ถ้าโหลดไม่ได้ตอนเน็ตหลุด ร้านจะสลับไปโหมด local ที่ไม่มีสินค้า
// ให้เลขเวอร์ชันตรงกับ V ใน index.html (ถ้าไม่ตรงยังใช้ได้ แต่จะเก็บไว้ก็ต่อเมื่อเปิดร้านรอบถัดไป)
const FIREBASE_SDK = ['app', 'firestore', 'auth'].map(n => `https://www.gstatic.com/firebasejs/12.15.0/firebase-${n}.js`);
const OTHER_APPS = ['./report/', './print3d/'].map(p => new URL(p, self.registration.scope).pathname); // เว็บที่มี service worker ของตัวเอง

// ติดตั้ง: พรีแคช app shell (เผื่อบางไฟล์ไม่มี ก็ไม่ให้ install ล้ม)
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // reload = ข้ามแคชของเบราว์เซอร์ เวอร์ชันใหม่จะได้ไม่เก็บไฟล์เก่า
    await Promise.allSettled([...APP_SHELL.map(u => cache.add(new Request(u, { cache: 'reload' }))), ...FIREBASE_SDK.map(u => cache.add(u))]);
    self.skipWaiting();
  })());
});

// เปิดใช้งาน: ลบแคชเวอร์ชันเก่าของร้าน (ไม่แตะแคชของเว็บอื่นในโดเมนเดียวกัน เช่น report/)
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('nps-') && k !== CACHE_VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin === location.origin && OTHER_APPS.some(p => url.pathname.startsWith(p))) return;

  // ตัวโปรแกรม Firebase (ไฟล์ล็อกเวอร์ชัน ไม่เปลี่ยนเนื้อหา) → ใช้แคชก่อน
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // อย่ายุ่งกับ Firestore/Firebase/Google APIs — ปล่อยให้ SDK จัดการ (รวม offline cache เอง)
  if (/firestore|firebaseio|googleapis|gstatic|identitytoolkit|google\.com/.test(url.hostname)) {
    return;
  }

  // คำขอเปิดหน้า (navigation) → ลองเน็ตก่อน, ล้มเหลวค่อยใช้แคช index.html (รองรับ SPA hash route)
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        return fresh;
      } catch (err) {
        const cache = await caches.open(CACHE_VERSION);
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  // ไฟล์เว็บเดียวกัน (same-origin) → cache-first พร้อมอัปเดตเบื้องหลัง (stale-while-revalidate)
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(req);
      const network = fetch(req).then(res => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => null);
      return cached || (await network) || Response.error();
    })());
    return;
  }

  // ทรัพยากรภายนอก (ฟอนต์ / qrcode cdn) → stale-while-revalidate
  e.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const cached = await cache.match(req);
    const network = fetch(req).then(res => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    return cached || (await network) || Response.error();
  })());
});
