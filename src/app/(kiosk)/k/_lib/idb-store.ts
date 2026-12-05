import type { CachedSurvey, KioskStore, PairedDevice, QueuedResponse } from "./types";

// IndexedDB implementation of KioskStore (browser only).

const DB_NAME = "sikia-kiosk";
const META = "meta";
const QUEUE = "queue";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(META);
      db.createObjectStore(QUEUE, { keyPath: "idempotencyKey" }).createIndex("queuedAt", "queuedAt");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open IndexedDB"));
  });
}

// Resolves when the transaction has committed, so a queued response is on disk
// before the respondent sees the thank-you screen.
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export function createIdbStore(): KioskStore {
  const dbPromise = open();

  async function getMeta<T>(key: string): Promise<T | null> {
    const db = await dbPromise;
    const value: unknown = await request(db.transaction(META).objectStore(META).get(key));
    return (value as T | undefined) ?? null;
  }

  async function setMeta(key: string, value: unknown): Promise<void> {
    const db = await dbPromise;
    const tx = db.transaction(META, "readwrite");
    if (value === null) tx.objectStore(META).delete(key);
    else tx.objectStore(META).put(value, key);
    await done(tx);
  }

  return {
    getDevice: () => getMeta<PairedDevice>("device"),
    setDevice: (device) => setMeta("device", device),
    getSurvey: () => getMeta<CachedSurvey>("survey"),
    setSurvey: (survey) => setMeta("survey", survey),

    async enqueue(response: QueuedResponse) {
      const db = await dbPromise;
      const tx = db.transaction(QUEUE, "readwrite");
      tx.objectStore(QUEUE).put(response);
      await done(tx);
    },

    async peek(limit: number) {
      const db = await dbPromise;
      const index = db.transaction(QUEUE).objectStore(QUEUE).index("queuedAt");
      return (await request(index.getAll(null, limit))) as QueuedResponse[];
    },

    async remove(keys: readonly string[]) {
      if (keys.length === 0) return;
      const db = await dbPromise;
      const tx = db.transaction(QUEUE, "readwrite");
      for (const key of keys) tx.objectStore(QUEUE).delete(key);
      await done(tx);
    },

    async count() {
      const db = await dbPromise;
      return request(db.transaction(QUEUE).objectStore(QUEUE).count());
    },
  };
}

// Without this, browsers may evict the queue under storage pressure.
export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // Not supported (older Safari): the queue still works, with weaker guarantees.
  }
}
