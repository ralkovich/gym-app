// Чистая логика без DOM: порядок дней, неделя программы, «в прошлый раз», рекомендация веса,
// единицы. Работает и в браузере (window.GymLogic), и в node (module.exports) для тестов.
(function (root) {
  "use strict";

  const LB = 0.45359237;
  const LB_EQUIPMENT = ["cable", "cable_machine", "machine", "assisted_machine"];

  // ---------- единицы ----------
  function defaultUnit(ex) {
    return ex && LB_EQUIPMENT.includes(ex.equipment) ? "lb" : "kg";
  }

  // Вес на блочном тренажёре в фунтах = плитка стека (кратна stackStepLb) + доп. блины по plateKg.
  // Подбирает раскладку, ближайшую к нужному весу в кг. Блинов не больше maxPlates.
  function decomposeLb(kg, opts) {
    const step = (opts && opts.stackStepLb) || 5;
    const plateKg = (opts && opts.plateKg) || 1;
    const maxPlates = opts && opts.maxPlates != null ? opts.maxPlates : 2;
    let best = null;
    const base = Math.floor(kg / LB / step) * step;
    for (let lb = Math.max(0, base - 2 * step); lb <= base + 2 * step; lb += step) {
      for (let p = 0; p <= maxPlates; p++) {
        const total = lb * LB + p * plateKg;
        // блин «штрафуется» на 0.3 кг: голая плитка предпочтительнее, если почти так же близко (эвристика)
        const d = Math.abs(total - kg) + 0.3 * p;
        if (!best || d < best.diff - 1e-9) best = { lb, plates: p, kg: round2(total), diff: d };
      }
    }
    return { lb: best.lb, plates: best.plates, kg: best.kg };
  }

  function lbToKg(lb, plates, plateKg) {
    return round2(lb * LB + (plates || 0) * (plateKg || 1));
  }

  function round2(x) { return Math.round(x * 100) / 100; }

  // ---------- шаг прогрессии ----------
  // Эвристика по программе: штанга +2.5; блоки/тренажёры +1 кг (доп. блин) или следующая плитка;
  // гантели — следующая пара (принято: +1 кг до 10 кг, дальше +2 кг — уточнить по залу).
  function stepKg(ex, weightKg) {
    const eq = ex && ex.equipment;
    if (eq === "barbell" || eq === "smith") return 2.5;
    if (eq === "dumbbell") return weightKg < 10 ? 1 : 2;
    return 1;
  }

  // ---------- программа ----------
  function programSessions(sessions, program) {
    return sessions
      .filter((s) => s.program_id === program.id && s.finished_at && !s.deleted)
      .sort((a, b) => a.started_at.localeCompare(b.started_at));
  }

  function nextDay(sessions, program) {
    const done = programSessions(sessions, program);
    const order = program.schedule.order;
    const week = Math.floor(done.length / order.length) + 1;
    let dayId = order[0];
    if (done.length) {
      const last = done[done.length - 1].day_id;
      dayId = order[(order.indexOf(last) + 1) % order.length];
    }
    const wk = program.weeks.find((w) => w.week === week) || program.weeks[program.weeks.length - 1];
    return {
      day: program.days.find((d) => d.id === dayId),
      week,
      weekInfo: wk,
      beyondPlan: week > program.weeks.length,
      completed: done.length,
    };
  }

  function rirText(r) {
    return Array.isArray(r) ? `${r[0]}–${r[1]}` : String(r);
  }

  function rirMin(r) { return Array.isArray(r) ? Math.min(...r) : r; }

  // ---------- история ----------
  function entriesFor(sessions, exId) {
    const out = [];
    for (const s of sessions) {
      if (s.deleted) continue;
      for (const e of s.entries || []) {
        if (e.exercise_id === exId && (e.sets || []).some((x) => x.reps != null || x.weight_kg != null)) {
          out.push({ date: s.date, session: s, entry: e });
        }
      }
    }
    out.sort((a, b) => (b.date + (b.session.started_at || "")).localeCompare(a.date + (a.session.started_at || "")));
    return out;
  }

  // «70×10/7», «13×15 → 14×12/12»
  function formatSets(sets) {
    const groups = [];
    for (const s of sets) {
      const w = s.weight_kg != null ? s.weight_kg : (s.assist_kg != null ? `−${s.assist_kg}` : "?");
      const g = groups[groups.length - 1];
      if (g && g.w === w) g.reps.push(s.reps == null ? "?" : s.reps);
      else groups.push({ w, reps: [s.reps == null ? "?" : s.reps] });
    }
    return groups.map((g) => `${fmtNum(g.w)}×${g.reps.join("/")}`).join(" → ");
  }

  function fmtNum(x) {
    return typeof x === "number" ? String(Math.round(x * 100) / 100) : String(x);
  }

  // Рабочие подходы записи: подходы последнего сегмента (после «->» — более тяжёлые/итоговые).
  function workingSets(entry) {
    const sets = (entry.sets || []).filter((s) => s.reps != null);
    if (!sets.length) return [];
    const seg = Math.max(...sets.map((s) => s.segment || 0));
    return sets.filter((s) => (s.segment || 0) === seg);
  }

  // ---------- рекомендация (двойная прогрессия) ----------
  // Все рабочие подходы на верхней границе при целевом RIR → +1 шаг.
  // В диапазоне → тот же вес. Ниже нижней границы два раза подряд → −1 шаг.
  // Неделя 1 / нет записей с начала программы → вес недели 1 из программы.
  function recommend(opts) {
    const { sessions, program, slot, exId, ex, targetRir } = opts;
    const isMain = exId === slot.exercise_id;
    const since = program.start_date;
    const hist = entriesFor(sessions, exId);
    const inProgram = hist.filter((h) => h.date >= since);
    const [lo, hi] = slot.rep_range;
    if (!inProgram.length) {
      if (isMain && slot.week1_weight_kg != null) {
        return { weightKg: slot.week1_weight_kg, reason: "вес недели 1 по программе", basis: null };
      }
      const prev = hist[0] && workingSets(hist[0].entry);
      if (prev && prev.length && prev[0].weight_kg != null) {
        return { weightKg: prev[0].weight_kg, reason: "как в прошлый раз (до программы) — сверь по ощущениям", basis: hist[0] };
      }
      return { weightKg: null, reason: "подобрать вес", basis: null };
    }
    const last = inProgram[0];
    const ws = workingSets(last.entry);
    const w = ws.length ? Math.max(...ws.map((s) => s.weight_kg || 0)) : null;
    if (w == null || !ws.length) return { weightKg: null, reason: "подобрать вес", basis: last };
    const top = ws.filter((s) => s.weight_kg === w);
    const allTop = top.every((s) => s.reps >= hi);
    const rirs = top.map((s) => s.rir).filter((r) => r != null);
    const rirOk = !rirs.length || targetRir == null || Math.min(...rirs) >= rirMin(targetRir);
    if (allTop && rirOk) {
      return { weightKg: round2(w + stepKg(ex, w)), reason: `все подходы ≥ ${hi} — +1 шаг`, basis: last, change: +1 };
    }
    const below = (h) => workingSets(h.entry).some((s) => s.reps < lo);
    if (inProgram.length >= 2 && below(inProgram[0]) && below(inProgram[1])) {
      return { weightKg: round2(Math.max(0, w - stepKg(ex, w))), reason: `дважды ниже ${lo} — −1 шаг`, basis: last, change: -1 };
    }
    if (allTop && !rirOk) {
      return { weightKg: w, reason: "верх диапазона, но запас меньше целевого — тот же вес", basis: last, change: 0 };
    }
    return { weightKg: w, reason: "тот же вес, добирай повторы", basis: last, change: 0 };
  }

  // Упражнения, где нужна оценка сустава (пометки из приватного профиля).
  function needsJointCheck(ex) {
    return !!ex && (["discomfort", "mild_discomfort", "monitor"].includes(ex.elbow) || ex.status === "caution");
  }

  function localDate(d) {
    const x = d || new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  }

  function uuid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  const api = { LB, defaultUnit, decomposeLb, lbToKg, stepKg, nextDay, programSessions, rirText, rirMin,
    entriesFor, formatSets, workingSets, recommend, needsJointCheck, localDate, uuid, round2, fmtNum };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GymLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
