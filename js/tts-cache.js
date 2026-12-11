// Persistent local TTS audio cache (IndexedDB + tiny hot RAM LRU)
// Permanently caches repeatable CosyVoice2 clips (body taps, wake greetings)
// so replays are instant (<15ms), offline-capable, and cost 0 cloud quota.

const DB_NAME = 'airi_tts_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'clips';
const DEFAULT_MAX_ENTRIES = 220;
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024; // 20 MB cap for 2GB old tablets
const DEFAULT_HOT_RAM_MAX = 6; // Keep at most 6 recent clips (~200KB) in RAM
const MAX_SINGLE_CLIP_BYTES = 2 * 1024 * 1024;
const LRU_TOUCH_INTERVAL_MS = 60 * 60 * 1000; // Refresh IDB lastUsedAt at most once per hour to spare tablet eMMC flash

export function buildTtsCacheKey({ model, voice, speed, input }) {
  const normSpeed = Number(speed || 1.08).toFixed(2);
  return `v1|${String(model || '').trim()}|${String(voice || '').trim()}|${normSpeed}|${String(input || '').trim()}`;
}

export function formatBytesCompact(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function createTtsCache({
  maxEntries = DEFAULT_MAX_ENTRIES,
  maxBytes = DEFAULT_MAX_BYTES,
  hotMax = DEFAULT_HOT_RAM_MAX,
  dbName = DB_NAME,
} = {}) {
  const hotRam = new Map();
  const lastIdbTouch = new Map();
  const fallbackMem = new Map(); // Used only when IndexedDB is unavailable
  let dbPromise = null;
  let idbUnavailable = typeof indexedDB === 'undefined';

  function touchHotRam(key, arrayBuffer) {
    if (!arrayBuffer || !(arrayBuffer instanceof ArrayBuffer)) return;
    if (hotRam.has(key)) {
      hotRam.delete(key);
    }
    hotRam.set(key, arrayBuffer.slice(0));
    while (hotRam.size > hotMax) {
      const oldestKey = hotRam.keys().next().value;
      hotRam.delete(oldestKey);
    }
  }

  function openDb() {
    if (idbUnavailable) return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(dbName, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('lastUsedAt', 'lastUsedAt', { unique: false });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // Ignore
            }
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          idbUnavailable = true;
          dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          resolve(null);
        };
      } catch {
        idbUnavailable = true;
        dbPromise = null;
        resolve(null);
      }
    });

    return dbPromise;
  }

  function pruneFallbackMem() {
    const capEntries = Math.min(maxEntries, 40);
    const capBytes = Math.min(maxBytes, 4 * 1024 * 1024);
    let total = 0;
    for (const item of fallbackMem.values()) total += item.size;
    while (fallbackMem.size > capEntries || total > capBytes) {
      const oldestKey = fallbackMem.keys().next().value;
      if (!oldestKey) break;
      const item = fallbackMem.get(oldestKey);
      fallbackMem.delete(oldestKey);
      hotRam.delete(oldestKey);
      total -= item?.size || 0;
    }
  }

  function pruneIdb(db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const index = store.index('lastUsedAt');
        const entries = [];
        let totalBytes = 0;

        // Cursor scan collects only lightweight metadata (key, size) so we never
        // hold all audio ArrayBuffers simultaneously in 2GB tablet RAM.
        const cursorReq = index.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            const size = Number(cursor.value?.size) || cursor.value?.buffer?.byteLength || 0;
            entries.push({ key: cursor.primaryKey, size });
            totalBytes += size;
            cursor.continue();
            return;
          }

          let count = entries.length;
          let i = 0;
          while ((count > maxEntries || totalBytes > maxBytes) && i < entries.length) {
            const victim = entries[i++];
            try {
              store.delete(victim.key);
              hotRam.delete(victim.key);
            } catch {
              // Ignore single delete errors
            }
            count -= 1;
            totalBytes -= victim.size;
          }
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function get(key) {
    if (!key) return null;

    const hot = hotRam.get(key);
    if (hot && hot.byteLength > 256) {
      touchHotRam(key, hot);
      if (fallbackMem.has(key)) {
        const mem = fallbackMem.get(key);
        fallbackMem.delete(key);
        fallbackMem.set(key, { ...mem, lastUsedAt: Date.now() });
      } else if (!idbUnavailable) {
        const now = Date.now();
        const prevTouch = lastIdbTouch.get(key) || 0;
        if (now - prevTouch >= LRU_TOUCH_INTERVAL_MS) {
          lastIdbTouch.set(key, now);
          // Throttled best-effort LRU timestamp refresh in IndexedDB
          openDb().then((db) => {
            if (!db) return;
            try {
              const tx = db.transaction(STORE_NAME, 'readwrite');
              const store = tx.objectStore(STORE_NAME);
              const getReq = store.get(key);
              getReq.onsuccess = () => {
                if (getReq.result && now - (Number(getReq.result.lastUsedAt) || 0) >= LRU_TOUCH_INTERVAL_MS) {
                  store.put({ ...getReq.result, lastUsedAt: now });
                }
              };
            } catch {
              // Ignore best-effort touch errors
            }
          });
        }
      }
      return hot.slice(0);
    }

    const db = await openDb();
    if (!db) {
      const mem = fallbackMem.get(key);
      if (!mem?.buffer || mem.buffer.byteLength <= 256) return null;
      fallbackMem.delete(key);
      fallbackMem.set(key, { ...mem, lastUsedAt: Date.now() });
      touchHotRam(key, mem.buffer);
      return mem.buffer.slice(0);
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result;
          const buf = rec?.buffer;
          if (!(buf instanceof ArrayBuffer) || buf.byteLength <= 256) {
            resolve(null);
            return;
          }
          const copy = buf.slice(0);
          touchHotRam(key, copy);
          resolve(copy);

          // Update lastUsedAt at most once per hour so tablet eMMC flash isn't rewritten on every tap
          const now = Date.now();
          if (now - (Number(rec.lastUsedAt) || 0) >= LRU_TOUCH_INTERVAL_MS) {
            lastIdbTouch.set(key, now);
            try {
              const touchTx = db.transaction(STORE_NAME, 'readwrite');
              touchTx.objectStore(STORE_NAME).put({ ...rec, lastUsedAt: now });
            } catch {
              // Best-effort LRU timestamp refresh
            }
          } else {
            lastIdbTouch.set(key, Number(rec.lastUsedAt) || now);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function set(key, arrayBuffer, meta = {}) {
    if (!key || !(arrayBuffer instanceof ArrayBuffer)) return false;
    const size = arrayBuffer.byteLength;
    if (size <= 256 || size > MAX_SINGLE_CLIP_BYTES) return false;

    const safeBuf = arrayBuffer.slice(0);
    touchHotRam(key, safeBuf);

    const db = await openDb();
    if (!db) {
      if (fallbackMem.has(key)) fallbackMem.delete(key);
      fallbackMem.set(key, {
        key,
        buffer: safeBuf,
        size,
        lastUsedAt: Date.now(),
        text: String(meta.text || '').slice(0, 60),
      });
      pruneFallbackMem();
      return true;
    }

    const saved = await new Promise((resolve) => {
      try {
        const now = Date.now();
        lastIdbTouch.set(key, now);
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          key,
          buffer: safeBuf,
          size,
          lastUsedAt: now,
          text: String(meta.text || '').slice(0, 60),
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });

    if (saved) {
      await pruneIdb(db);
    }
    return saved;
  }

  async function getStats() {
    const db = await openDb();
    if (!db) {
      let totalBytes = 0;
      for (const item of fallbackMem.values()) totalBytes += item.size;
      return { count: fallbackMem.size, totalBytes, persisted: false };
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        let count = 0;
        let totalBytes = 0;
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            count += 1;
            totalBytes += Number(cursor.value?.size) || cursor.value?.buffer?.byteLength || 0;
            cursor.continue();
          } else {
            resolve({ count, totalBytes, persisted: true });
          }
        };
        req.onerror = () => resolve({ count: 0, totalBytes: 0, persisted: true });
      } catch {
        resolve({ count: 0, totalBytes: 0, persisted: false });
      }
    });
  }

  async function clear() {
    hotRam.clear();
    lastIdbTouch.clear();
    fallbackMem.clear();
    const db = await openDb();
    if (!db) return;

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return {
    get,
    set,
    getStats,
    clear,
  };
}
