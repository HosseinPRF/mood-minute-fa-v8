// Mood Minute - IndexedDB helper (English only)
const DB_NAME = "mood_minute_db";
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains("entries")) {
        const store = db.createObjectStore("entries", { keyPath: "id" });
        store.createIndex("by_time", "time", { unique: false });
      }

      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "key" });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, storeName, mode = "readonly") {
  const t = db.transaction(storeName, mode);
  return { store: t.objectStore(storeName), done: new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }) };
}

export async function putEntry(entry) {
  const db = await openDb();
  const { store, done } = tx(db, "entries", "readwrite");
  store.put(entry);
  await done;
  db.close();
}

export async function getEntries({ since = 0, limit = 5000 } = {}) {
  const db = await openDb();
  const { store } = tx(db, "entries");
  const index = store.index("by_time");

  return new Promise((resolve, reject) => {
    const out = [];
    const range = IDBKeyRange.lowerBound(since);
    const req = index.openCursor(range, "prev");
    req.onsuccess = () => {
      const cur = req.result;
      if (cur && out.length < limit) {
        out.push(cur.value);
        cur.continue();
      } else {
        db.close();
        resolve(out);
      }
    };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

export async function deleteAll() {
  const db = await openDb();
  await Promise.all([
    new Promise((res, rej) => { const t = db.transaction("entries", "readwrite"); t.objectStore("entries").clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }),
    new Promise((res, rej) => { const t = db.transaction("settings", "readwrite"); t.objectStore("settings").clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }),
  ]);
  db.close();
}

export async function setSetting(key, value) {
  const db = await openDb();
  const { store, done } = tx(db, "settings", "readwrite");
  store.put({ key, value });
  await done;
  db.close();
}

export async function getSetting(key, fallback = null) {
  const db = await openDb();
  const { store } = tx(db, "settings");
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => { db.close(); resolve(req.result ? req.result.value : fallback); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

export async function exportAll() {
  const entries = await getEntries({ since: 0, limit: 100000 });
  const db = await openDb();
  const { store } = tx(db, "settings");
  const settings = await new Promise((resolve, reject) => {
    const out = {};
    const req = store.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) {
        out[cur.value.key] = cur.value.value;
        cur.continue();
      } else {
        resolve(out);
      }
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return { version: 1, exportedAt: Date.now(), entries, settings };
}

export async function importAll(payload) {
  if (!payload || typeof payload !== "object") throw new Error("Invalid import file.");
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  const settings = payload.settings && typeof payload.settings === "object" ? payload.settings : {};

  const db = await openDb();
  const t1 = db.transaction("entries", "readwrite");
  const s1 = t1.objectStore("entries");
  for (const e of entries) s1.put(e);

  const t2 = db.transaction("settings", "readwrite");
  const s2 = t2.objectStore("settings");
  for (const [k, v] of Object.entries(settings)) s2.put({ key: k, value: v });

  await Promise.all([
    new Promise((res, rej) => { t1.oncomplete = () => res(); t1.onerror = () => rej(t1.error); t1.onabort = () => rej(t1.error); }),
    new Promise((res, rej) => { t2.oncomplete = () => res(); t2.onerror = () => rej(t2.error); t2.onabort = () => rej(t2.error); }),
  ]);
  db.close();
}
