// Auto-discovers alarm audio files from local server (/api/audio-list),
// GitHub Pages repository contents API (zero Actions / zero manual JSON needed),
// or optional ./audio/manifest.json, and caches selected ringtones offline in IndexedDB
// for instant, zero-network-latency playback on 2GB old tablets.

const DB_NAME = 'airi_alarm_audio_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';
const TRACK_LIST_CACHE_KEY = 'airi_alarm_tracks_v1';
const TRACK_LIST_TTL_MS = 15 * 60 * 1000; // 15 minutes to avoid GitHub API rate limits
const MAX_CACHED_TRACKS = 4;
const MAX_SINGLE_TRACK_BYTES = 18 * 1024 * 1024; // 18 MB safety cap per track
const AUDIO_EXT_RE = /\.(mp3|m4a|ogg|wav)$/i;
const DEFAULT_TRACK_URL = './audio/angel_morning.mp3';

export function isCustomAlarmTrackUrl(value) {
  const str = String(value || '').trim();
  return str.startsWith('./audio/') && !str.includes('..') && AUDIO_EXT_RE.test(str);
}

export function extractTrackNameFromUrl(url) {
  const clean = String(url || '').split('?')[0].split('#')[0];
  const raw = clean.replace(/^\.\/audio\//, '');
  try {
    return decodeURIComponent(raw) || 'angel_morning.mp3';
  } catch {
    return raw || 'angel_morning.mp3';
  }
}

export function normalizeTrackUrl(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str || str === 'custom_file') return DEFAULT_TRACK_URL;
  if (str === 'synth') return 'synth';
  if (isCustomAlarmTrackUrl(str)) return str;
  return DEFAULT_TRACK_URL;
}

export function inferGitHubRepoFromLocation(loc = globalThis.location) {
  const hostname = String(loc?.hostname || '').toLowerCase();
  if (!hostname.endsWith('.github.io')) return '';
  const owner = hostname.slice(0, -'.github.io'.length);
  if (!owner || owner.includes('.')) return '';
  const pathname = String(loc?.pathname || '/');
  const firstSeg = pathname.split('/').filter(Boolean)[0] || '';
  if (!firstSeg || firstSeg.includes('.')) {
    return `${owner}/${owner}.github.io`;
  }
  return `${owner}/${firstSeg}`;
}

export function normalizeRepoSlug(raw) {
  const str = String(raw || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = str.split('/').filter(Boolean);
  if (parts.length < 2) return '';
  const owner = parts[0];
  const repo = parts[1];
  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) return '';
  return `${owner}/${repo}`;
}

export function formatTrackBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function sortTracks(list) {
  return [...list].sort((a, b) => {
    const aDefault = a.url === DEFAULT_TRACK_URL ? 0 : 1;
    const bDefault = b.url === DEFAULT_TRACK_URL ? 0 : 1;
    if (aDefault !== bDefault) return aDefault - bDefault;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
  });
}

function makeTrackItem({ name, url, size = 0, version = '', source = 'repo' }) {
  const cleanName = String(name || extractTrackNameFromUrl(url)).trim();
  const cleanUrl = url && isCustomAlarmTrackUrl(url) ? url : `./audio/${encodeURIComponent(cleanName)}`;
  return {
    name: cleanName,
    url: cleanUrl,
    size: Number(size) || 0,
    version: String(version || ''),
    source,
  };
}

async function fetchJsonWithTimeout(url, { timeoutMs = 6000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers, cache: 'no-cache' });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

export function createAlarmAudioStore() {
  let dbPromise = null;
  const memFallback = new Map();

  function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'url' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function getCachedRecord(url) {
    const key = normalizeTrackUrl(url);
    if (!isCustomAlarmTrackUrl(key)) return null;
    const db = await openDb();
    if (!db) {
      return memFallback.get(key) || null;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function listCachedRecords() {
    const db = await openDb();
    if (!db) {
      return Array.from(memFallback.values());
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  async function putCachedRecord(record, protectedUrls = []) {
    const db = await openDb();
    if (!db) {
      memFallback.set(record.url, record);
      while (memFallback.size > MAX_CACHED_TRACKS) {
        const oldest = Array.from(memFallback.values())
          .filter((r) => !protectedUrls.includes(r.url) && r.url !== record.url)
          .sort((a, b) => (a.cachedAt || 0) - (b.cachedAt || 0))[0];
        if (!oldest) break;
        memFallback.delete(oldest.url);
      }
      return;
    }

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });

    // Prune older unused cached ringtones so 2GB old tablet storage stays clean
    const all = await listCachedRecords();
    if (all.length > MAX_CACHED_TRACKS) {
      const keep = new Set([record.url, ...protectedUrls]);
      const evictable = all
        .filter((item) => !keep.has(item.url))
        .sort((a, b) => (a.cachedAt || 0) - (b.cachedAt || 0));
      const excess = all.length - MAX_CACHED_TRACKS;
      if (evictable.length > 0 && excess > 0) {
        await new Promise((resolve) => {
          try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            for (const item of evictable.slice(0, excess)) {
              store.delete(item.url);
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      }
    }
  }

  async function clearCache() {
    memFallback.clear();
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  function loadPersistedDiscovery() {
    try {
      const raw = localStorage.getItem(TRACK_LIST_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.tracks)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function savePersistedDiscovery(payload) {
    try {
      localStorage.setItem(TRACK_LIST_CACHE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }

  async function probeLocalApi() {
    const res = await fetchJsonWithTimeout('./api/audio-list', { timeoutMs: 2500 });
    if (!res.ok || !Array.isArray(res.data?.files)) return null;
    return res.data.files
      .filter((f) => f && AUDIO_EXT_RE.test(String(f.name || '')))
      .map((f) =>
        makeTrackItem({
          name: f.name,
          url: f.url,
          size: f.size,
          version: f.version,
          source: 'local',
        })
      );
  }

  async function probeGitHubRepo(repoSlug) {
    const slug = normalizeRepoSlug(repoSlug);
    if (!slug) return null;
    const headers = { Accept: 'application/vnd.github+json' };
    // Try `audio` first (user deploys public/ contents to repo root), then `public/audio`
    for (const dir of ['audio', 'public/audio']) {
      const res = await fetchJsonWithTimeout(`https://api.github.com/repos/${slug}/contents/${dir}`, {
        timeoutMs: 6500,
        headers,
      });
      if (!res.ok || !Array.isArray(res.data)) continue;
      const items = res.data
        .filter((f) => f && f.type === 'file' && AUDIO_EXT_RE.test(String(f.name || '')) && !f.name.startsWith('.'))
        .map((f) =>
          makeTrackItem({
            name: f.name,
            url: `./audio/${encodeURIComponent(f.name)}`,
            size: f.size,
            version: f.sha || String(f.size || ''),
            source: 'github',
          })
        );
      return items;
    }
    return null;
  }

  async function probeStaticManifest() {
    const res = await fetchJsonWithTimeout('./audio/manifest.json', { timeoutMs: 3500 });
    if (!res.ok || !res.data) return null;
    const rawList = Array.isArray(res.data) ? res.data : Array.isArray(res.data.files) ? res.data.files : null;
    if (!rawList) return null;
    return rawList
      .map((entry) => {
        if (typeof entry === 'string') {
          if (!AUDIO_EXT_RE.test(entry)) return null;
          return makeTrackItem({ name: extractTrackNameFromUrl(entry), source: 'manifest' });
        }
        if (entry && AUDIO_EXT_RE.test(String(entry.name || entry.url || ''))) {
          return makeTrackItem({
            name: entry.name || extractTrackNameFromUrl(entry.url),
            url: entry.url,
            size: entry.size,
            version: entry.version || entry.sha,
            source: 'manifest',
          });
        }
        return null;
      })
      .filter(Boolean);
  }

  /**
   * Discovers available ringtones automatically from:
   * 1. Local dev server (/api/audio-list)
   * 2. GitHub Contents API (auto-inferred on *.github.io, or user-provided repoSlug)
   * 3. Optional ./audio/manifest.json
   * Always merges locally cached ringtones + default ./audio/alarm.mp3 fallback.
   */
  async function discoverTracks({ forceRefresh = false, repoSlug = '' } = {}) {
    const inferredRepo = inferGitHubRepoFromLocation();
    const effectiveRepo = normalizeRepoSlug(repoSlug) || inferredRepo;
    const cachedRecords = await listCachedRecords();
    const cachedByUrl = new Map(cachedRecords.map((r) => [r.url, r]));

    let discovered = null;
    let source = 'fallback';

    // Use persisted discovery list within TTL unless forced or repo slug changed
    if (!forceRefresh) {
      const persisted = loadPersistedDiscovery();
      if (
        persisted &&
        Date.now() - (persisted.fetchedAt || 0) < TRACK_LIST_TTL_MS &&
        (persisted.repo || '') === effectiveRepo &&
        persisted.tracks.length > 0
      ) {
        discovered = persisted.tracks;
        source = persisted.source || 'cached-list';
      }
    }

    if (!discovered) {
      // 1) Local server directory scan (instant on localhost / LAN)
      const localTracks = await probeLocalApi();
      if (localTracks && localTracks.length > 0) {
        discovered = localTracks;
        source = 'local';
      }

      // 2) GitHub repository contents auto-detection (works directly on *.github.io!)
      if (!discovered && effectiveRepo) {
        const ghTracks = await probeGitHubRepo(effectiveRepo);
        if (ghTracks && ghTracks.length > 0) {
          discovered = ghTracks;
          source = 'github';
        }
      }

      // 3) Optional ./audio/manifest.json fallback (e.g., Cloudflare Pages / custom domain)
      if (!discovered) {
        const manifestTracks = await probeStaticManifest();
        if (manifestTracks && manifestTracks.length > 0) {
          discovered = manifestTracks;
          source = 'manifest';
        }
      }

      if (discovered && discovered.length > 0) {
        savePersistedDiscovery({
          tracks: discovered,
          source,
          repo: effectiveRepo,
          fetchedAt: Date.now(),
        });
      } else {
        // Offline / rate-limited fallback: reuse stale persisted list if available
        const stale = loadPersistedDiscovery();
        if (stale && stale.tracks.length > 0) {
          discovered = stale.tracks;
          source = 'stale-list';
        }
      }
    }

    const mergedMap = new Map();
    for (const item of discovered || []) {
      const norm = makeTrackItem(item);
      const cacheRec = cachedByUrl.get(norm.url);
      mergedMap.set(norm.url, {
        ...norm,
        size: norm.size || cacheRec?.size || 0,
        cached: Boolean(cacheRec && cacheRec.blob && (!norm.version || !cacheRec.version || cacheRec.version === norm.version)),
        staleCache: Boolean(cacheRec && norm.version && cacheRec.version && cacheRec.version !== norm.version),
      });
    }

    // Merge any already-cached offline tracks that might not be in current listing
    for (const rec of cachedRecords) {
      if (!mergedMap.has(rec.url) && isCustomAlarmTrackUrl(rec.url)) {
        mergedMap.set(rec.url, {
          name: rec.name || extractTrackNameFromUrl(rec.url),
          url: rec.url,
          size: rec.size || rec.blob?.size || 0,
          version: rec.version || '',
          source: 'cache-only',
          cached: true,
          staleCache: false,
        });
      }
    }

    // Always ensure built-in default track exists as fallback choice
    if (mergedMap.size === 0) {
      const cacheRec = cachedByUrl.get(DEFAULT_TRACK_URL);
      mergedMap.set(DEFAULT_TRACK_URL, {
        name: 'angel_morning.mp3',
        url: DEFAULT_TRACK_URL,
        size: cacheRec?.size || 0,
        version: cacheRec?.version || '',
        source: 'default',
        cached: Boolean(cacheRec?.blob),
        staleCache: false,
      });
    }

    return {
      tracks: sortTracks(Array.from(mergedMap.values())),
      source,
      repo: effectiveRepo,
      inferredRepo,
    };
  }

  /**
   * Fetches and stores a selected ringtone blob into IndexedDB so alarms ring offline with 0 delay.
   */
  async function ensureCached(trackOrUrl, { force = false, protectedUrls = [] } = {}) {
    const rawUrl = typeof trackOrUrl === 'string' ? trackOrUrl : trackOrUrl?.url;
    const url = normalizeTrackUrl(rawUrl);
    if (!isCustomAlarmTrackUrl(url)) {
      return { ok: false, reason: 'not-custom-track' };
    }
    const expectedVersion = typeof trackOrUrl === 'object' ? String(trackOrUrl?.version || '') : '';
    const existing = await getCachedRecord(url);
    if (
      !force &&
      existing &&
      existing.blob &&
      existing.blob.size > 256 &&
      (!expectedVersion || !existing.version || existing.version === expectedVersion)
    ) {
      return {
        ok: true,
        fromCache: true,
        url,
        name: existing.name,
        size: existing.size || existing.blob.size,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const fetchUrl = force || expectedVersion ? `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(expectedVersion || String(Date.now()))}` : url;
      const res = await fetch(fetchUrl, { signal: controller.signal });
      if (!res.ok) {
        return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
      }
      const blob = await res.blob();
      if (!blob || blob.size < 256) {
        return { ok: false, reason: '音频文件为空' };
      }
      if (blob.size > MAX_SINGLE_TRACK_BYTES) {
        return { ok: false, reason: '单个铃声超过 18MB 上限' };
      }
      const name =
        (typeof trackOrUrl === 'object' && trackOrUrl?.name) || extractTrackNameFromUrl(url);
      const record = {
        url,
        name,
        size: blob.size,
        type: blob.type || 'audio/mpeg',
        version: expectedVersion || res.headers.get('etag') || String(blob.size),
        cachedAt: Date.now(),
        blob,
      };
      await putCachedRecord(record, protectedUrls);
      return { ok: true, fromCache: false, url, name, size: blob.size };
    } catch (err) {
      return { ok: false, reason: err?.message || '下载缓存失败' };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Returns a playable audio src for HTMLAudioElement:
   * - If cached in IndexedDB, returns an offline blob: URL (0 network I/O, streams cleanly).
   * - Otherwise returns the direct ./audio/... URL and warms the cache in background.
   */
  async function resolvePlayableSource(rawUrl, { expectedVersion = '', warmInBackground = true } = {}) {
    const url = normalizeTrackUrl(rawUrl);
    if (!isCustomAlarmTrackUrl(url)) return null;

    const existing = await getCachedRecord(url);
    const hasFreshCache =
      existing &&
      existing.blob &&
      existing.blob.size > 256 &&
      (!expectedVersion || !existing.version || existing.version === expectedVersion);

    if (hasFreshCache && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return {
        src: URL.createObjectURL(existing.blob),
        isObjectUrl: true,
        fromCache: true,
        url,
      };
    }

    if (warmInBackground) {
      ensureCached({ url, version: expectedVersion }).catch(() => {});
    }
    return {
      src: url,
      isObjectUrl: false,
      fromCache: false,
      url,
    };
  }

  async function getCacheStats() {
    const all = await listCachedRecords();
    const totalBytes = all.reduce((sum, r) => sum + (Number(r.size) || r.blob?.size || 0), 0);
    return {
      count: all.length,
      totalBytes,
      urls: all.map((r) => r.url),
    };
  }

  return {
    discoverTracks,
    ensureCached,
    resolvePlayableSource,
    getCachedRecord,
    getCacheStats,
    clearCache,
  };
}
