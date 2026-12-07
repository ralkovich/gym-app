// Фаза 0: оболочка PWA. Проверяет то, на чём будет стоять MVP:
// установка, офлайн, локальное хранилище (IndexedDB) и его постоянство.
// Личных данных здесь нет и не будет: они приходят на телефон из Google Таблицы.
"use strict";

const $ = (id) => document.getElementById(id);

function row(label, ok, detail) {
  const li = document.createElement("li");
  li.innerHTML = `<span>${label}</span><span class="${ok ? "ok" : "bad"}">${detail}</span>`;
  $("checks").appendChild(li);
}

function idbRoundTrip() {
  return new Promise((resolve) => {
    const req = indexedDB.open("gym-selftest", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onerror = () => resolve(false);
    req.onsuccess = () => {
      const db = req.result;
      const stamp = Date.now();
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(stamp, "last");
      tx.oncomplete = () => {
        const get = db.transaction("kv").objectStore("kv").get("last");
        get.onsuccess = () => { resolve(get.result === stamp); db.close(); };
        get.onerror = () => resolve(false);
      };
      tx.onerror = () => resolve(false);
    };
  });
}

async function runChecks() {
  $("checks").innerHTML = "";
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  row("Запущено как приложение", standalone, standalone ? "да" : "нет — установи на экран");
  const sw = "serviceWorker" in navigator && !!(await navigator.serviceWorker.getRegistration());
  row("Офлайн-режим (service worker)", sw, sw ? "готов" : "нет");
  row("Сеть", navigator.onLine, navigator.onLine ? "онлайн" : "офлайн");
  const idb = "indexedDB" in window && await idbRoundTrip();
  row("Локальная база (IndexedDB)", idb, idb ? "пишет и читает" : "ошибка");
  let persisted = false;
  if (navigator.storage && navigator.storage.persist) {
    persisted = await navigator.storage.persisted() || await navigator.storage.persist();
  }
  row("Постоянное хранилище", persisted, persisted ? "выдано" : "не выдано");
  if (navigator.storage && navigator.storage.estimate) {
    const { quota } = await navigator.storage.estimate();
    row("Квота хранилища", quota > 50e6, quota ? `${Math.round(quota / 1e6)} МБ` : "неизвестно");
  }
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : "другая";
  row("Система", true, os);
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then((reg) => {
    navigator.serviceWorker.addEventListener("message", (e) => { if (e.data.version) $("ver").textContent = e.data.version; });
    reg.active.postMessage("version");
    runChecks();
  });
}
$("recheck").addEventListener("click", runChecks);
runChecks();
