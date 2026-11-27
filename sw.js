/* =========================================================
 * 待办清单 Service Worker
 * 更新缓存时：把 CACHE_VERSION 改成新值（如 "v2"），
 * 旧缓存会在 activate 阶段被自动清理。
 * =======================================================*/
const CACHE_VERSION = "v1";
const CACHE_NAME = `fission-cache-${CACHE_VERSION}`;

/* 必须预缓存的核心资源（确定存在的文件）。
 * 图标文件可能尚未准备好，不在此预缓存（改为运行时缓存，避免 install 失败）。*/
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.json"
];

/* Supabase 相关请求一律走网络，不缓存。
 * 匹配规则：URL 主机名包含 supabase，或路径含 /auth/v1、/rest/v1、/realtime/v1。*/
function isSupabaseRequest(url) {
  return (
    url.hostname.indexOf("supabase") !== -1 ||
    url.pathname.indexOf("/auth/v1") !== -1 ||
    url.pathname.indexOf("/rest/v1") !== -1 ||
    url.pathname.indexOf("/realtime/v1") !== -1 ||
    url.pathname.indexOf("/storage/v1") !== -1
  );
}

/* install：预缓存核心资源，单个失败不影响整体安装 */
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        PRECACHE_URLS.map((u) => cache.add(u))
      );
      results.forEach((r, i) => {
        if (r.status === "rejected") {
          console.warn("[sw] precache failed:", PRECACHE_URLS[i]);
        }
      });
    }).then(() => self.skipWaiting())
  );
});

/* activate：清理旧版本缓存 */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

/* fetch：路由策略 */
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }

  // Supabase：只走网络
  if (isSupabaseRequest(url)) return;
  // 跨域（如 CDN 引入的 supabase-js）：走网络，不缓存
  if (url.origin !== self.location.origin) return;

  // 导航请求（页面加载）：网络优先，失败回退缓存的 index.html
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match("./index.html").then((r) => r || caches.match("./")))
    );
    return;
  }

  // 同源静态资源：缓存优先，回退网络，成功则写入缓存
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
    })
  );
});
