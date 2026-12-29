/**
 * P1 移动端浏览器版 Service Worker。
 *
 * 策略：
 *  - 仅处理同源 GET，跳过 /api/（局域网同步服务端接口，绝不缓存）
 *  - 导航请求：网络优先，失败回退已缓存的 index.html（断网可直接打开应用）
 *  - 静态资源（JS/CSS/图标/manifest）：网络优先 + 缓存兜底，发版即时生效且离线可用
 *  - 其余同源 GET：网络优先，失败回退缓存
 */
const CACHE_NAME = 'erp-p1-v2';
const PRECACHE = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  return /\.(js|css|png|svg|ico|woff2?|webmanifest)$/i.test(url.pathname)
    || url.pathname.startsWith('/assets/');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 同步/主机接口不缓存，避免读到陈旧账套数据
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('/index.html', copy));
          }
          return res;
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match('/')) || Response.error()),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(async () => (await caches.match(req)) || Response.error()),
    );
    return;
  }

  event.respondWith(
    fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(async () => (await caches.match(req)) || Response.error()),
  );
});
