// IndexedDB: kv (база: упражнения, программа, настройки) и sessions (тренировки, ключ id).
(function (root) {
  "use strict";
  const NAME = "gym", VER = 1;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VER);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("sessions")) db.createObjectStore("sessions", { keyPath: "id" });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return dbp;
  }

  function tx(store, mode, fn) {
    return open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      Promise.resolve(fn(s)).then((v) => { out = v; });
      t.oncomplete = () => resolve(out && out.result !== undefined && out instanceof IDBRequest ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  const DB = {
    get: (k) => open().then((db) => req(db.transaction("kv").objectStore("kv").get(k))),
    set: (k, v) => tx("kv", "readwrite", (s) => { s.put(v, k); }),
    del: (k) => tx("kv", "readwrite", (s) => { s.delete(k); }),
    allSessions: () => open().then((db) => req(db.transaction("sessions").objectStore("sessions").getAll())),
    putSession: (x) => tx("sessions", "readwrite", (s) => { s.put(x); }),
    putSessions: (xs) => tx("sessions", "readwrite", (s) => { xs.forEach((x) => s.put(x)); }),
    deleteSession: (id) => tx("sessions", "readwrite", (s) => { s.delete(id); }),
    clearAll: () => open().then((db) => Promise.all(["kv", "sessions"].map((n) =>
      new Promise((res, rej) => { const t = db.transaction(n, "readwrite"); t.objectStore(n).clear(); t.oncomplete = res; t.onerror = () => rej(t.error); })))),
  };
  root.DB = DB;
})(window);
