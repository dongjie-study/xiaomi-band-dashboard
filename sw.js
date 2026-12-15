/* 小米手环看板 · 慢网/离线加速 Service Worker（2026-12-15 新增）
 *
 * 目的：线上（Cloudflare Pages）单次请求往返经常 2~7 秒，页面首屏要发好几个请求，
 *       所以「点开很慢」。这里把「重复打开」变成秒开，同时不牺牲数据新鲜度。
 *
 * 策略（只处理同源 GET，第三方与 sw.js 本身不拦截）：
 *   1) 静态资源（assets/vendor 图表库、*.css、*.js、*.webp/*.png）
 *      → 缓存优先 + 后台更新（stale-while-revalidate）：打开即用，下一次打开拿到新版。
 *   2) 数据 JSON（data/、reports/、history*.json、hourly/、stats_data.js）与 HTML 页面
 *      → 网络优先：2.5 秒内拿到就用网络（并写缓存）；超时/断网就用缓存兜底，
 *        网络请求继续在后台跑完并刷新缓存（下次打开就是新的）。
 *   3) 没有任何缓存时，行为与原来完全一致（老老实实等网络）。
 *
 * 数据新鲜度：只要网络在 2.5 秒内响应，看到的永远是最新数据；
 *             刚推送完又恰好超时，才会看到上一次缓存，再刷新一次即可（或 Ctrl+F5 强制绕过）。
 */
var VERSION = 'v1-20261215';
var STATIC_CACHE = 'mi-static-' + VERSION;
var DATA_CACHE = 'mi-data-' + VERSION;
var TIMEOUT_MS = 2500;

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (k) {
      if (k.indexOf('mi-') === 0 && k !== STATIC_CACHE && k !== DATA_CACHE) return caches.delete(k);
      return null;
    }));
    await self.clients.claim();
  })());
});

function isStatic(url) {
  var p = url.pathname;
  if (/\/sw\.js$/.test(p)) return false;
  if (p.indexOf('/assets/vendor/') >= 0) return true;
  return /\.(css|js|webp|png|jpg|jpeg|svg|woff2?)$/.test(p);
}

function isData(url) {
  var p = url.pathname;
  return /\.json$/.test(p) || /stats_data\.js$/.test(p);
}

/* 缓存优先 + 后台更新 */
async function staleWhileRevalidate(req) {
  var cache = await caches.open(STATIC_CACHE);
  var cached = await cache.match(req);
  var netP = fetch(req).then(function (res) {
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  });
  netP.catch(function () {});
  if (cached) return cached;
  return netP;
}

/* 网络优先 + 超时回落缓存（网络请求不中断，继续刷新缓存） */
function networkFirst(req) {
  var cacheP = caches.open(DATA_CACHE);
  var netP = fetch(req).then(function (res) {
    if (res && res.ok) { cacheP.then(function (c) { c.put(req, res.clone()); }); }
    return res;
  });
  netP.catch(function () {});
  var timeoutP = new Promise(function (_, reject) {
    setTimeout(function () { reject(new Error('sw-timeout')); }, TIMEOUT_MS);
  });
  return Promise.race([netP, timeoutP]).catch(async function () {
    var cache = await cacheP;
    var cached = await cache.match(req) || await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    return netP;   /* 没有缓存 → 与原来一样等网络 */
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  if (/\/sw\.js$/.test(url.pathname)) return;

  var accept = req.headers.get('accept') || '';
  if (req.mode === 'navigate' || accept.indexOf('text/html') >= 0 || /\.html?$/.test(url.pathname)) {
    e.respondWith(networkFirst(req));
    return;
  }
  if (isData(url)) { e.respondWith(networkFirst(req)); return; }
  if (isStatic(url)) { e.respondWith(staleWhileRevalidate(req)); return; }
  /* 其余请求不拦截，走浏览器默认行为 */
});
