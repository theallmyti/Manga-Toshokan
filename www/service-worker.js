// Manga Toshokan service worker (web/PWA only; not registered in the APK).
// Bump VERSION when the precached asset list changes. Code updates do not
// need a bump: HTML/JS/CSS/JSON are served network-first.
const PREFIX = "manga-toshokan-";
const VERSION = "v10";
const CACHE_NAME = PREFIX + VERSION;
// Caches from older builds of this app (safe to delete).
const LEGACY_PREFIXES = ["manga-library-"];

// Paths are relative to this file, so it works under any mount point.
// CORE must all cache or the install fails (and the old worker stays);
// OPTIONAL failures are tolerated.
const CORE = [
    "./",
    "index.html",
    "insets.js?v=10",
    "style.css?v=10",
    "background.js?v=10",
    "app.js?v=10"
];
const OPTIONAL = [
    "manifest.json",
    "logo.jpg",
    "bg-landscape.jpg",
    "icons/icon-192.png",
    "icons/icon-512.png"
];

const INDEX_URL = new URL("index.html", self.registration.scope).href;

self.addEventListener("install", event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        // Rejects (failing the install) if any core asset is unavailable.
        await cache.addAll(CORE.map(a => new Request(a, { cache: "reload" })));
        await Promise.all(OPTIONAL.map(a =>
            cache.add(a).catch(err => console.warn("SW optional precache failed:", a, err))));
        await self.skipWaiting();
    })());
});

self.addEventListener("activate", event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys
                    .filter(key => key !== CACHE_NAME &&
                        (key.startsWith(PREFIX) || LEGACY_PREFIXES.some(p => key.startsWith(p))))
                    .map(key => caches.delete(key))
            )
        ).then(() => self.clients.claim())
    );
});

function isCodeRequest(req, url) {
    if (req.mode === "navigate") return true;
    return /\.(html|js|css|json)$/i.test(url.pathname) || url.pathname.endsWith("/");
}

// Stores a copy of the response, keeping the fetch event alive until the
// write finishes. Storage errors (e.g. quota) are logged, never thrown.
function store(event, cache, req, res) {
    if (!res || !res.ok) return;
    const write = cache.put(req, res.clone()).catch(err => console.warn("SW cache write failed:", req.url, err));
    event.waitUntil(write);
}

async function networkFirst(event) {
    const req = event.request;
    const cache = await caches.open(CACHE_NAME);
    try {
        const res = await (req.mode === "navigate" ? fetch(req) : fetch(new Request(req, { cache: "no-cache" })));
        store(event, cache, req, res);
        return res;
    } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
        if (hit) return hit;
        if (req.mode === "navigate") {
            const index = await cache.match(INDEX_URL);
            if (index) return index;
        }
        throw err;
    }
}

async function cacheFirst(event) {
    const req = event.request;
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    store(event, cache, req, res);
    return res;
}

self.addEventListener("fetch", event => {
    const req = event.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    // Only handle our own files. Supabase, CDN and cover requests pass through.
    if (url.origin !== self.location.origin) return;
    // Always fetch the version file fresh.
    if (url.pathname.endsWith("/version.json")) return;

    event.respondWith(isCodeRequest(req, url) ? networkFirst(event) : cacheFirst(event));
});
