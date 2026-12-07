// Gym PWA — фаза 1 (MVP). Личных данных в коде нет: программа и история импортируются файлом
// и живут только в IndexedDB телефона (до синхронизации с Таблицей в фазе 2).
"use strict";

const L = window.GymLogic;
const APP_VERSION = "0.2.0";
const $app = document.getElementById("app");

const state = {
  base: null,          // импортированный gym_history.json (без sessions)
  ex: {},              // id → упражнение
  program: null,
  sessions: [],
  active: null,        // тренировка в процессе
  settings: { units: {}, stackStepLb: 5, plateKg: 1 },
  screen: "today",
  view: null,          // доп. параметры экрана
  timer: null,         // {start, min, max, label, beeped}
};

// ---------------- утилиты ----------------
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const exName = (id) => (state.ex[id] ? state.ex[id].name : id);
const fmtDate = (iso) => { const [y, m, d] = iso.split("-"); return `${d}.${m}.${y.slice(2)}`; };
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const restText = (r) => `${r[0] / 60}–${r[1] / 60} мин`.replace(/\./g, ",");
const unitOf = (exId) => state.settings.units[exId] || L.defaultUnit(state.ex[exId]);

function weightLabel(kg, exId) {
  if (kg == null) return "подобрать";
  if (unitOf(exId) === "lb") {
    const d = L.decomposeLb(kg, state.settings);
    return `${d.lb} lb${d.plates ? ` + ${d.plates} бл.` : ""} <span class="muted">(${L.fmtNum(d.kg)} кг)</span>`;
  }
  return `${L.fmtNum(kg)} кг`;
}

function sourceBadge(s) {
  if (s.source === "app") return "приложение";
  if ((s.source || "").startsWith("telegram")) return "ТГ";
  if ((s.source || "").startsWith("sheet")) return "таблица";
  return s.source || "";
}

async function saveActive() { await DB.set("active", state.active); }
async function saveSettings() { await DB.set("settings", state.settings); }

// ---------------- загрузка ----------------
async function load() {
  state.base = await DB.get("base");
  state.settings = Object.assign(state.settings, (await DB.get("settings")) || {});
  state.active = (await DB.get("active")) || null;
  state.sessions = await DB.allSessions();
  indexBase();
}

function indexBase() {
  state.ex = {};
  state.program = null;
  if (!state.base) return;
  for (const e of state.base.exercises || []) state.ex[e.id] = e;
  state.program = (state.base.programs || []).find((p) => p.status === "active") || (state.base.programs || [])[0] || null;
}

async function importFile(file) {
  const text = await file.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { return toast("Это не JSON-файл"); }
  if (!data.exercises || !data.programs || !Array.isArray(data.sessions)) {
    return toast("Не похоже на gym_history.json: нет exercises / programs / sessions");
  }
  const sessions = data.sessions;
  const base = Object.assign({}, data);
  delete base.sessions;
  base.imported_at = new Date().toISOString();
  // Импортированные записи заменяют прежние импортированные; записи приложения сохраняются,
  // а если в файле есть запись приложения с тем же id и большим rev — берём её.
  const mine = new Map(state.sessions.filter((s) => s.source === "app").map((s) => [s.id, s]));
  const toPut = [];
  for (const s of sessions) {
    if (s.source === "app") {
      const cur = mine.get(s.id);
      if (!cur || (s.rev || 0) > (cur.rev || 0)) toPut.push(s);
    } else toPut.push(s);
  }
  for (const s of state.sessions) if (s.source !== "app") await DB.deleteSession(s.id);
  await DB.putSessions(toPut);
  await DB.set("base", base);
  await load();
  toast(`Загружено: ${sessions.length} тренировок, ${base.exercises.length} упражнений`);
  go("today");
}

function exportData() {
  const out = Object.assign({}, state.base, {
    sessions: state.sessions.slice().sort((a, b) => (a.date + (a.started_at || "")).localeCompare(b.date + (b.started_at || ""))),
  });
  out.meta = Object.assign({}, out.meta, { exported_at: new Date().toISOString(), app_version: APP_VERSION });
  const name = `gym-export-${L.localDate()}.json`;
  const blob = new Blob([JSON.stringify(out, null, 1)], { type: "application/json" });
  const file = new File([blob], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: name }).catch(() => {});
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}

// ---------------- навигация ----------------
function go(screen, view) {
  state.screen = screen; state.view = view || null;
  render();
  window.scrollTo(0, 0);
}

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

function render() {
  if (!state.base && state.screen !== "settings") state.screen = "onboarding";
  const screens = { onboarding, today, workout, history, session: sessionView, settings, finish };
  $app.innerHTML = (screens[state.screen] || today)() + (state.screen === "workout" || state.screen === "finish" ? "" : tabbar());
  renderTimer();
}

function tabbar() {
  const t = (id, label) => `<button class="tab ${state.screen === id || (id === "history" && state.screen === "session") ? "on" : ""}" data-go="${id}">${label}</button>`;
  return `<nav class="tabbar">${t("today", "Сегодня")}${t("history", "История")}${t("settings", "Настройки")}</nav>`;
}

// ---------------- экраны ----------------
function onboarding() {
  return `
  <h1>Gym</h1>
  <div class="card">
    <h2>Загрузи программу и историю</h2>
    <p class="muted">Выбери файл <b>gym_history.json</b> (из «Файлов»). Он хранится только на этом телефоне;
    в код и на GitHub не попадает. Позже данные будут приходить из Google Таблицы.</p>
    <label class="btn">Выбрать файл<input type="file" accept=".json,application/json" data-import hidden></label>
  </div>`;
}

function today() {
  const P = state.program;
  if (!P) return `<h1>Сегодня</h1><div class="card">В файле нет программы.</div>`;
  const morning = morningCheckCard();
  if (state.active) {
    const a = state.active;
    const done = a.slots.reduce((n, s) => n + s.sets.length, 0);
    return `<h1>Сегодня</h1>${morning}
    <div class="card">
      <h2>Тренировка ${esc(a.day_id)} идёт</h2>
      <p class="muted">Начата ${new Date(a.started_at).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })} · записано подходов: ${done}</p>
      <button class="btn" data-action="resume">Продолжить</button>
    </div>`;
  }
  const n = L.nextDay(state.sessions, P);
  const d = n.day;
  const rir = L.rirText(n.weekInfo.target_rir);
  const beforeStart = L.localDate() < P.start_date;
  const rows = d.slots.filter((s) => !s.from_week || s.from_week <= n.week).map((s) => {
    const rec = L.recommend({ sessions: state.sessions, program: P, slot: s, exId: s.exercise_id, ex: state.ex[s.exercise_id], targetRir: n.weekInfo.target_rir });
    const sets = n.week === 1 && s.week1_sets ? s.week1_sets : s.sets;
    return `<li><div><b>${esc(d.id + s.slot)}</b> ${esc(exName(s.exercise_id))}${s.optional ? ' <span class="tag">по желанию</span>' : ""}
      <div class="muted">${sets} × ${s.rep_range[0]}–${s.rep_range[1]} · ${weightLabel(rec.weightKg, s.exercise_id)}</div></div></li>`;
  }).join("");
  return `<h1>Сегодня</h1>${morning}
  <div class="card">
    <div class="muted">${esc(P.name)}${beforeStart ? ` · старт ${fmtDate(P.start_date)}` : ""}</div>
    <h2 class="big">День ${esc(d.id)} — ${esc(d.name)}</h2>
    <div class="pill">Неделя ${n.week}${n.beyondPlan ? " (план закончился — пора оценить цикл)" : ""} · запас RIR ${esc(rir)}</div>
    ${n.weekInfo.why ? `<p class="muted small">${esc(n.weekInfo.why)}</p>` : ""}
    <ul class="list">${rows}</ul>
    <button class="btn" data-action="start">Начать тренировку</button>
  </div>
  <p class="muted small center">Выполнено тренировок по программе: ${n.completed}</p>`;
}

function morningCheckCard() {
  const s = pendingMorning();
  if (!s) return "";
  const items = Object.keys(s.joint).filter((k) => s.joint[k].morning == null).map((exId) => `
    <div class="joint"><div>${esc(exName(exId))} <span class="muted">(во время: ${s.joint[exId].during})</span></div>
    <div class="chips">${[...Array(11).keys()].map((v) => `<button class="chip" data-action="morning" data-sid="${s.id}" data-ex="${exId}" data-v="${v}">${v}</button>`).join("")}</div></div>`).join("");
  return `<div class="card warn"><h2>Как сустав наутро после ${fmtDate(s.date)}?</h2><p class="muted small">0 — ничего, 10 — сильная боль.</p>${items}</div>`;
}

function pendingMorning() {
  const now = Date.now();
  return state.sessions
    .filter((s) => s.source === "app" && !s.deleted && s.joint && Object.values(s.joint).some((j) => j.morning == null))
    .filter((s) => { const h = (now - Date.parse(s.finished_at)) / 36e5; return h >= 6 && h <= 60; })
    .sort((a, b) => b.finished_at.localeCompare(a.finished_at))[0];
}

// ---------- тренировка ----------
function startWorkout() {
  const P = state.program;
  const n = L.nextDay(state.sessions, P);
  state.active = {
    id: L.uuid(), started_at: new Date().toISOString(), date: L.localDate(),
    program_id: P.id, day_id: n.day.id, week: n.week, target_rir: n.weekInfo.target_rir,
    split_tag: n.day.name, current: 0, joint: {},
    slots: n.day.slots.filter((s) => !s.from_week || s.from_week <= n.week).map((s) => ({
      key: n.day.id + s.slot, slot: s.slot, exercise_id: s.exercise_id, sets: [], skipped: false, draft: null,
    })),
  };
  saveActive();
  go("workout");
}

function slotDef(a, i) {
  const day = state.program.days.find((d) => d.id === a.day_id);
  return day.slots.find((s) => s.slot === a.slots[i].slot);
}

function makeDraft(a, i) {
  const st = a.slots[i], def = slotDef(a, i), exId = st.exercise_id;
  const prevSet = st.sets[st.sets.length - 1];
  let kg, reps;
  if (prevSet) { kg = prevSet.weight_kg; reps = prevSet.reps; }
  else {
    const rec = L.recommend({ sessions: state.sessions, program: state.program, slot: def, exId, ex: state.ex[exId], targetRir: a.target_rir });
    kg = rec.weightKg;
    const lastWs = rec.basis ? L.workingSets(rec.basis.entry) : [];
    reps = lastWs[0] && rec.change === 0 ? lastWs[0].reps : def.rep_range[1];
  }
  const unit = unitOf(exId);
  if (unit === "lb") {
    const d = kg != null ? L.decomposeLb(kg, state.settings) : { lb: 50, plates: 0 };
    return { unit, lb: d.lb, plates: d.plates, kg: null, reps, rir: null };
  }
  return { unit, kg: kg != null ? kg : 20, reps, rir: null };
}

function draftKg(d) {
  return d.unit === "lb" ? L.lbToKg(d.lb, d.plates, state.settings.plateKg) : d.kg;
}

function workout() {
  const a = state.active;
  if (!a) return today();
  const i = a.current, st = a.slots[i], def = slotDef(a, i), exId = st.exercise_id, ex = state.ex[exId];
  if (!st.draft || st.draft.unit !== unitOf(exId)) st.draft = makeDraft(a, i);
  const d = st.draft;
  const rec = L.recommend({ sessions: state.sessions, program: state.program, slot: def, exId, ex, targetRir: a.target_rir });
  const hist = L.entriesFor(state.sessions, exId).slice(0, 5);
  const plannedSets = a.week === 1 && def.week1_sets ? def.week1_sets : def.sets;
  const alts = [def.exercise_id].concat(def.alternatives || []);
  const chipsNav = a.slots.map((s, k) => `<button class="chip ${k === i ? "on" : ""} ${s.sets.length ? "done" : ""} ${s.skipped ? "skip" : ""}" data-action="goto" data-i="${k}">${esc(s.key)}</button>`).join("");
  const setsList = st.sets.map((s, k) => `<li><span>${k + 1}. ${weightLabel(s.weight_kg, exId)} × <b>${s.reps}</b>${s.rir != null ? ` · RIR ${s.rir}` : ""}</span>
     <button class="link" data-action="delset" data-k="${k}">✕</button></li>`).join("");
  const weightCtl = d.unit === "lb"
    ? `${stepper("lb", d.lb, "lb", state.settings.stackStepLb)}${stepper("plates", d.plates, "доп. блин", 1)}`
    : stepper("kg", d.kg, "кг", L.stepKg(ex, d.kg) === 2.5 ? 2.5 : 1);
  const joint = L.needsJointCheck(ex) ? `
    <div class="joint"><div class="muted small">Сустав во время упражнения, 0–10</div>
    <div class="chips">${[...Array(11).keys()].map((v) => `<button class="chip ${a.joint[exId] && a.joint[exId].during === v ? "on" : ""}" data-action="joint" data-v="${v}">${v}</button>`).join("")}</div>
    <div class="muted small">≤ 2 и не хуже наутро — оставляем; больше или нарастает — меняем вариант (эвристика).</div></div>` : "";
  return `
  <header class="wtop">
    <button class="link" data-action="home">‹ Сегодня</button>
    <span class="muted">День ${esc(a.day_id)} · нед. ${a.week} · RIR ${esc(L.rirText(a.target_rir))}</span>
    <button class="link" data-action="tofinish">Завершить</button>
  </header>
  <div class="chips nav">${chipsNav}</div>
  <div class="card">
    <div class="muted">${esc(st.key)}${def.superset ? ` · суперсет ${esc(def.superset)}` : ""}${def.optional ? " · по желанию" : ""}</div>
    <h2 class="big">${esc(exName(exId))}</h2>
    ${alts.length > 1 ? `<select class="alt" data-action="alt">${alts.map((x) => `<option value="${x}" ${x === exId ? "selected" : ""}>${x === exId ? "Заменить упражнение ▾" : esc(exName(x))}</option>`).join("")}</select>` : ""}
    <div class="pill">${plannedSets} × ${def.rep_range[0]}–${def.rep_range[1]} · отдых ${restText(def.rest_sec)}</div>
    ${def.note ? `<p class="muted small">${esc(def.note)}</p>` : ""}
    <div class="rec"><div>Сегодня: <b>${weightLabel(rec.weightKg, exId)}</b></div><div class="muted small">${esc(rec.reason)}</div></div>
    <details class="hist"><summary>В прошлый раз: ${hist[0] ? `${esc(L.formatSets(hist[0].entry.sets))} · ${fmtDate(hist[0].date)}` : "нет записей"}</summary>
      <ul>${hist.map((h) => `<li>${fmtDate(h.date)} — ${esc(L.formatSets(h.entry.sets))}</li>`).join("")}</ul></details>
  </div>
  <div class="card">
    <ul class="sets">${setsList || '<li class="muted">Подходов пока нет</li>'}</ul>
    <div class="ctl">
      ${weightCtl}
      ${stepper("reps", d.reps, "повторы", 1)}
      <div class="rir"><span class="muted small">Запас (RIR)</span><div class="chips">${[0, 1, 2, 3, 4].map((v) => `<button class="chip ${d.rir === v ? "on" : ""}" data-action="rir" data-v="${v}">${v === 4 ? "4+" : v}</button>`).join("")}</div></div>
      <button class="link small" data-action="unit">единицы: ${d.unit} ↔ ${d.unit === "lb" ? "кг" : "lb"}</button>
    </div>
    <button class="btn" data-action="logset">Записать подход ${st.sets.length + 1}${st.sets.length + 1 > plannedSets ? " (сверх плана)" : ""}</button>
    ${joint}
  </div>
  <div class="row">
    ${i > 0 ? '<button class="btn ghost" data-action="prev">‹ Назад</button>' : ""}
    ${!st.sets.length ? '<button class="btn ghost" data-action="skip">Пропустить</button>' : ""}
    ${i < a.slots.length - 1 ? '<button class="btn ghost" data-action="next">Дальше ›</button>' : '<button class="btn ghost" data-action="tofinish">К итогу ›</button>'}
  </div>
  <div class="spacer"></div>`;
}

function stepper(field, value, label, step) {
  return `<div class="stepper"><span class="muted small">${label}</span>
    <div class="sc"><button class="sb" data-action="step" data-f="${field}" data-d="-${step}">−</button>
    <input inputmode="decimal" data-field="${field}" value="${value == null ? "" : L.fmtNum(value)}">
    <button class="sb" data-action="step" data-f="${field}" data-d="${step}">+</button></div></div>`;
}

function finish() {
  const a = state.active;
  const mins = Math.round((Date.now() - Date.parse(a.started_at)) / 60000);
  const rows = a.slots.filter((s) => s.sets.length).map((s) => `<li><b>${esc(s.key)}</b> ${esc(exName(s.exercise_id))}<div class="muted">${esc(L.formatSets(s.sets))}</div></li>`).join("");
  const missed = a.slots.filter((s) => !s.sets.length).map((s) => s.key).join(", ");
  return `
  <header class="wtop"><button class="link" data-action="back">‹ К тренировке</button><span></span><span></span></header>
  <h1>Итог</h1>
  <div class="card"><div class="pill">${mins} мин · ${a.slots.reduce((n, s) => n + s.sets.length, 0)} подходов</div>
    <ul class="list">${rows || '<li class="muted">Ничего не записано</li>'}</ul>
    ${missed ? `<p class="muted small">Без записей: ${esc(missed)}</p>` : ""}
    <textarea data-field="notes" placeholder="Заметка к тренировке (по желанию)">${esc(a.notes || "")}</textarea>
    <button class="btn" data-action="save">Сохранить тренировку</button>
    <button class="btn ghost danger" data-action="discard">Удалить без сохранения</button>
  </div>`;
}

async function saveWorkout() {
  const a = state.active;
  const now = new Date().toISOString();
  const session = {
    id: a.id, rev: 1, source: "app", app_version: APP_VERSION,
    athlete_id: "athlete_1", gym_id: "gym_1",
    date: a.date, started_at: a.started_at, finished_at: now,
    duration_min: Math.round((Date.parse(now) - Date.parse(a.started_at)) / 60000),
    program_id: a.program_id, day_id: a.day_id, week: a.week, target_rir: a.target_rir,
    split_tag: a.split_tag, notes: a.notes || null,
    joint: Object.keys(a.joint).length ? a.joint : null,
    entries: a.slots.filter((s) => s.sets.length).map((s, order) => ({
      exercise_id: s.exercise_id, slot: s.key, raw_name: exName(s.exercise_id), order,
      superset_group: slotDef(a, a.slots.indexOf(s)).superset || null,
      sets: s.sets.map((x, k) => Object.assign({ set_no: k + 1, segment: 0, flags: [] }, x)),
    })),
    skipped: a.slots.filter((s) => !s.sets.length).map((s) => s.key),
  };
  await DB.putSession(session);
  state.active = null; state.timer = null;
  await DB.del("active");
  state.sessions = await DB.allSessions();
  toast("Тренировка сохранена на телефоне");
  go("today");
}

// ---------- история ----------
function history() {
  const list = state.sessions.filter((s) => !s.deleted)
    .sort((a, b) => (b.date + (b.started_at || "")).localeCompare(a.date + (a.started_at || "")));
  return `<h1>История</h1>
  <ul class="list card">${list.map((s) => `<li data-go="session" data-id="${s.id}" class="tap">
    <div><b>${fmtDate(s.date)}</b> ${esc(s.day_id ? `День ${s.day_id} — ` : "")}${esc(s.split_tag || "")}
    <div class="muted small">${sourceBadge(s)} · упражнений: ${(s.entries || []).length}${s.duration_min ? ` · ${s.duration_min} мин` : ""}</div></div><span class="muted">›</span></li>`).join("") || '<li class="muted">Пусто</li>'}</ul>`;
}

function sessionView() {
  const s = state.sessions.find((x) => x.id === state.view);
  if (!s) return history();
  const joint = s.joint ? Object.entries(s.joint).map(([k, v]) => `<li>${esc(exName(k))}: во время ${v.during ?? "—"}, наутро ${v.morning ?? "—"}</li>`).join("") : "";
  return `<header class="wtop"><button class="link" data-go="history">‹ История</button><span></span><span></span></header>
  <h1>${fmtDate(s.date)}</h1>
  <div class="card"><div class="muted">${esc(s.split_tag || "")} · ${sourceBadge(s)}${s.week ? ` · неделя ${s.week}` : ""}</div>
    <ul class="list">${(s.entries || []).map((e) => `<li><div>${esc(exName(e.exercise_id) || e.raw_name)}<div class="muted">${esc(L.formatSets(e.sets || []))}</div></div></li>`).join("")}</ul>
    ${joint ? `<h2>Сустав</h2><ul>${joint}</ul>` : ""}
    ${s.notes ? `<p class="muted">${esc(s.notes)}</p>` : ""}
    ${s.source === "app" ? `<button class="btn ghost danger" data-action="delsession" data-id="${s.id}">Удалить тренировку</button>` : ""}
  </div>`;
}

// ---------- настройки ----------
function settings() {
  const b = state.base;
  const appCount = state.sessions.filter((s) => s.source === "app" && !s.deleted).length;
  return `<h1>Настройки</h1>
  <div class="card"><h2>Данные</h2>
    <p class="muted small">${b ? `Загружено ${fmtDate(b.imported_at.slice(0, 10))} · тренировок всего: ${state.sessions.length}, из приложения: ${appCount}` : "Данные не загружены"}</p>
    <label class="btn ghost">Импорт gym_history.json<input type="file" accept=".json,application/json" data-import hidden></label>
    ${b ? '<button class="btn ghost" data-action="export">Экспорт всего в JSON</button>' : ""}
    <p class="muted small">Пока нет синхронизации с Таблицей (фаза 2), делай экспорт после тренировок: на iOS удаление приложения стирает его данные.</p>
  </div>
  <div class="card"><h2>Тренажёры в фунтах</h2>
    ${stepperPlain("stackStepLb", state.settings.stackStepLb, "шаг плитки стека, lb")}
    ${stepperPlain("plateKg", state.settings.plateKg, "доп. блин, кг")}
  </div>
  <div class="card"><h2>Диагностика</h2><ul class="checks" id="checks"></ul>
    <button class="btn ghost" data-action="diag">Проверить</button></div>
  <p class="muted small center">Версия ${APP_VERSION}</p>`;
}

function stepperPlain(field, value, label) {
  return `<div class="stepper"><span class="muted small">${label}</span><div class="sc">
    <input inputmode="decimal" data-setting="${field}" value="${value}"></div></div>`;
}

async function runDiag() {
  const box = document.getElementById("checks"); if (!box) return;
  const rows = [];
  const add = (l, ok, d) => rows.push(`<li><span>${l}</span><span class="${ok ? "ok" : "bad"}">${d}</span></li>`);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  add("Запущено как приложение", standalone, standalone ? "да" : "нет");
  const sw = "serviceWorker" in navigator && !!(await navigator.serviceWorker.getRegistration());
  add("Офлайн-режим", sw, sw ? "готов" : "нет");
  let persisted = false;
  if (navigator.storage && navigator.storage.persist) persisted = (await navigator.storage.persisted()) || (await navigator.storage.persist());
  add("Постоянное хранилище", persisted, persisted ? "выдано" : "не выдано");
  box.innerHTML = rows.join("");
}

// ---------------- таймер отдыха ----------------
let audioCtx = null;
function beep(times) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    for (let k = 0; k < times; k++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
      const t0 = audioCtx.currentTime + k * 0.3;
      g.gain.setValueAtTime(0.25, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);
      o.start(t0); o.stop(t0 + 0.22);
    }
  } catch (e) { /* звук недоступен */ }
  if (navigator.vibrate) navigator.vibrate(200);
}

function startTimer(rest) {
  state.timer = { start: Date.now(), min: rest[0], max: rest[1], beeped: 0 };
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  renderTimer();
}

function renderTimer() {
  let el = document.getElementById("timer");
  if (!state.timer || state.screen !== "workout") { if (el) el.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "timer"; document.body.appendChild(el); }
  const t = state.timer, sec = (Date.now() - t.start) / 1000;
  const phase = sec >= t.max ? "over" : sec >= t.min ? "ready" : "rest";
  el.className = `timer ${phase}`;
  el.innerHTML = `<span>Отдых <b>${mmss(sec)}</b> <span class="small">/ ${mmss(t.min)}–${mmss(t.max)}</span></span>
    <button class="link" data-action="stoptimer">✕</button>`;
  if (sec >= t.min && t.beeped < 1) { t.beeped = 1; beep(1); }
  if (sec >= t.max && t.beeped < 2) { t.beeped = 2; beep(2); }
}
setInterval(() => { if (state.timer) renderTimer(); }, 500);

// ---------------- события ----------------
document.addEventListener("click", async (e) => {
  const goEl = e.target.closest("[data-go]");
  if (goEl) return go(goEl.dataset.go, goEl.dataset.id);
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const act = el.dataset.action, a = state.active;
  const st = a && a.slots[a.current];
  switch (act) {
    case "start": return startWorkout();
    case "resume": return go("workout");
    case "home": return go("today");
    case "goto": a.current = +el.dataset.i; await saveActive(); return render();
    case "prev": a.current--; await saveActive(); return render();
    case "next": a.current++; await saveActive(); return render();
    case "skip": st.skipped = true; if (a.current < a.slots.length - 1) a.current++; await saveActive(); return render();
    case "tofinish": return go("finish");
    case "back": return go("workout");
    case "step": {
      const f = el.dataset.f, dlt = parseFloat(el.dataset.d), dr = st.draft;
      dr[f] = Math.max(0, L.round2((Number(dr[f]) || 0) + dlt));
      await saveActive(); return render();
    }
    case "rir": st.draft.rir = st.draft.rir === +el.dataset.v ? null : +el.dataset.v; await saveActive(); return render();
    case "unit": {
      const cur = unitOf(st.exercise_id);
      state.settings.units[st.exercise_id] = cur === "lb" ? "kg" : "lb";
      st.draft = null; await saveSettings(); await saveActive(); return render();
    }
    case "logset": {
      const dr = st.draft;
      if (!(dr.reps > 0)) return toast("Укажи повторы");
      const set = { weight_kg: draftKg(dr), reps: Math.round(dr.reps), rir: dr.rir,
        weight_input: dr.unit === "lb" ? { value: dr.lb, unit: "lb", plates: dr.plates } : { value: dr.kg, unit: "kg" },
        logged_at: new Date().toISOString() };
      st.sets.push(set); st.skipped = false;
      dr.rir = null;
      await saveActive();
      startTimer(slotDef(a, a.current).rest_sec);
      return render();
    }
    case "delset": st.sets.splice(+el.dataset.k, 1); await saveActive(); return render();
    case "joint": {
      const v = +el.dataset.v;
      a.joint[st.exercise_id] = { during: v, morning: null };
      await saveActive(); return render();
    }
    case "stoptimer": state.timer = null; return renderTimer();
    case "save": return saveWorkout();
    case "discard":
      if (!confirm("Удалить тренировку без сохранения?")) return;
      state.active = null; state.timer = null; await DB.del("active"); return go("today");
    case "morning": {
      const s = state.sessions.find((x) => x.id === el.dataset.sid);
      s.joint[el.dataset.ex].morning = +el.dataset.v; s.rev = (s.rev || 1) + 1;
      await DB.putSession(s); return render();
    }
    case "delsession": {
      if (!confirm("Удалить эту тренировку?")) return;
      const s = state.sessions.find((x) => x.id === el.dataset.id);
      s.deleted = true; s.rev = (s.rev || 1) + 1;   // D12: удаление — флаг, а не стирание
      await DB.putSession(s); return go("history");
    }
    case "export": return exportData();
    case "diag": return runDiag();
  }
});

document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.matches("[data-import]") && t.files[0]) return importFile(t.files[0]);
  if (t.matches("select[data-action=alt]")) {
    const st = state.active.slots[state.active.current];
    st.exercise_id = t.value; st.draft = null; await saveActive(); return render();
  }
  if (t.matches("[data-field]") && state.active) {
    const f = t.dataset.field;
    if (f === "notes") { state.active.notes = t.value; return saveActive(); }
    const st = state.active.slots[state.active.current];
    const v = parseFloat(t.value.replace(",", "."));
    if (!isNaN(v)) st.draft[f] = v;
    await saveActive(); return render();
  }
  if (t.matches("[data-setting]")) {
    const v = parseFloat(t.value.replace(",", "."));
    if (v > 0) { state.settings[t.dataset.setting] = v; await saveSettings(); }
  }
});

// ---------------- старт ----------------
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js");
  // новая версия активировалась — перезагрузить один раз (данные тренировки в IndexedDB не теряются)
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) location.reload(); });
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
load().then(() => { state.screen = state.active ? "workout" : "today"; render(); });
