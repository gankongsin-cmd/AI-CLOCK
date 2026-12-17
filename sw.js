// Airi Clock Offline PWA Service Worker
// - Network-First for HTML/CSS/JS so GitHub Pages updates apply immediately when online
// - Cache-First for immutable Live2D model assets & pinned Live2D CDN scripts for offline cold start
// - Explicitly bypasses cloud AI/TTS/Weather/GitHub APIs and /audio/*.mp3 (cached in IndexedDB)

const CACHE_VERSION = 'airi-clock-pwa-v20261217c';
const MODEL_CDN_CACHE = 'airi-clock-assets-v1';

const CORE_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './css/style.css',
  './js/alarm-audio-store.js',
  './js/alarm.js',
  './js/ambient.js',
  './js/app.js',
  './js/audio.js',
  './js/brain.js',
  './js/chat-log.js',
  './js/clock.js',
  './js/companion.js',
  './js/config.js',
  './js/dino-stage.js',
  './js/dino.js',
  './js/listener.js',
  './js/live2d.js',
  './js/personalities.js',
  './js/timer.js',
  './js/tts-cache.js',
  './js/weather.js',
];

const LOCAL_MODEL_2048_ASSETS = [
  './models/white-angel/angel.2048.model3.json',
  './models/white-angel/angel.cdi3.json',
  './models/white-angel/angel.moc3',
  './models/white-angel/angel.physics3.json',
  './models/white-angel/chibang.motion3.json',
  './models/white-angel/textures_2048/texture_00.png',
];

const CACHEABLE_CDN_HOSTS = new Set(['cubism.live2d.com', 'cdn.jsdelivr.net']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(CACHE_VERSION);
      await Promise.allSettled(
        CORE_SHELL_ASSETS.map((url) =>
          shellCache.add(new Request(url, { cache: 'reload' })).catch(() => {})
        )
      );
      const assetCache = await caches.open(MODEL_CDN_CACHE);
      await Promise.allSettled(
        LOCAL_MODEL_2048_ASSETS.map(async (url) => {
          const existing = await assetCache.match(url);
          if (!existing) {
            await assetCache.add(url).catch(() => {});
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k !== CACHE_VERSION && k !== MODEL_CDN_CACHE)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

function isModelOrImmutableAsset(url) {
  return (
    url.pathname.includes('/models/') ||
    /\.(?:moc3|png|jpg|jpeg|webp|svg|ico|woff2?)$/i.test(url.pathname)
  );
}

function shouldBypass(url, request) {
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

  // Never intercept local dev APIs or MP3 audio files (managed by IndexedDB alarm-audio-store)
  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/api/')) return true;
    if (url.pathname.includes('/audio/') && /\.(?:mp3|m4a|ogg|wav)$/i.test(url.pathname)) {
      return true;
    }
    return false;
  }

  // Only cache pinned Live2D runtime scripts/models from approved CDN hosts;
  // bypass DeepSeek, SiliconFlow, Open-Meteo, GitHub API, etc.
  return !CACHEABLE_CDN_HOSTS.has(url.hostname);
}

async function networkFirst(request, cacheName, fallbackUrl = null) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      const cleanUrl = new URL(request.url);
      cleanUrl.search = '';
      cache.put(cleanUrl.href, response.clone()).catch(() => {});
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached =
      (await cache.match(request)) ||
      (await cache.match(request, { ignoreSearch: true })) ||
      (fallbackUrl ? await cache.match(fallbackUrl, { ignoreSearch: true }) : null);
    if (cached) return cached;
    return new Response('Offline', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && (response.ok || response.type === 'opaque')) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (shouldBypass(url, request)) return;

  // Cross-origin Live2D CDN scripts/models: Cache-First so offline cold start keeps Live2D working
  if (url.origin !== self.location.origin) {
    event.respondWith(
      cacheFirst(request, MODEL_CDN_CACHE).catch(
        () => new Response('', { status: 504, statusText: 'Offline CDN Miss' })
      )
    );
    return;
  }

  // App navigation (index.html): Network-First with offline fallback to ./index.html
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, CACHE_VERSION, './index.html'));
    return;
  }

  // Heavy static Live2D model assets & icons: Cache-First
  if (isModelOrImmutableAsset(url)) {
    event.respondWith(cacheFirst(request, MODEL_CDN_CACHE));
    return;
  }

  // HTML / CSS / JS / manifest: Network-First so new GitHub deploys show up right away
  event.respondWith(networkFirst(request, CACHE_VERSION));
});
