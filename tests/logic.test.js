// node tests/logic.test.js — синтетические данные, без личной информации.
const assert = require("assert");
const L = require("../app/logic.js");

const ex = {
  bench: { id: "bench", equipment: "barbell" },
  fly: { id: "fly", equipment: "machine" },
  curl: { id: "curl", equipment: "dumbbell" },
};
const slot = (exercise_id, w1, range = [6, 10]) => ({ slot: 1, exercise_id, alternatives: [], sets: 3, rep_range: range, week1_weight_kg: w1, rest_sec: [60, 90] });
const program = {
  id: "p1", start_date: "2030-01-01", schedule: { order: ["A", "B", "C"] },
  weeks: [{ week: 1, target_rir: 3 }, { week: 2, target_rir: 2 }, { week: 3, target_rir: [1, 2] }],
  days: ["A", "B", "C"].map((id) => ({ id, name: id, slots: [slot("bench", 60)] })),
};
const sess = (date, day, exId, sets, extra = {}) => Object.assign({
  id: date + day, date, started_at: date + "T10:00:00Z", finished_at: date + "T11:00:00Z", program_id: "p1", day_id: day,
  entries: [{ exercise_id: exId, sets: sets.map(([w, r, rir]) => ({ weight_kg: w, reps: r, rir, segment: 0 })) }],
}, extra);

// порядок дней и недели
let n = L.nextDay([], program);
assert.equal(n.day.id, "A"); assert.equal(n.week, 1);
n = L.nextDay([sess("2030-01-01", "A", "bench", [])], program);
assert.equal(n.day.id, "B");
const three = ["A", "B", "C"].map((d, i) => sess(`2030-01-0${i + 1}`, d, "bench", []));
n = L.nextDay(three, program);
assert.equal(n.day.id, "A"); assert.equal(n.week, 2); assert.equal(n.weekInfo.target_rir, 2);
// незавершённые и удалённые не считаются
n = L.nextDay([sess("2030-01-01", "A", "bench", [], { finished_at: null }), sess("2030-01-02", "A", "bench", [], { deleted: true })], program);
assert.equal(n.day.id, "A");

const rec = (sessions, s = slot("bench", 60), e = ex.bench, rir = 2) =>
  L.recommend({ sessions, program, slot: s, exId: s.exercise_id, ex: e, targetRir: rir });

// неделя 1: вес из программы, даже если до старта было тяжелее
assert.equal(rec([sess("2029-12-01", "A", "bench", [[70, 10]], { program_id: null })]).weightKg, 60);
// все подходы на верхней границе → +2.5 (штанга)
assert.equal(rec([sess("2030-01-01", "A", "bench", [[60, 10], [60, 10], [60, 10]])]).weightKg, 62.5);
// верх, но запас меньше целевого → тот же вес
assert.equal(rec([sess("2030-01-01", "A", "bench", [[60, 10, 0], [60, 10, 1], [60, 10, 1]])], undefined, undefined, 2).weightKg, 60);
// в диапазоне → тот же
assert.equal(rec([sess("2030-01-01", "A", "bench", [[60, 10], [60, 8], [60, 7]])]).weightKg, 60);
// дважды ниже нижней границы → −1 шаг
const low = [sess("2030-01-01", "A", "bench", [[60, 6], [60, 5]]), sess("2030-01-04", "A", "bench", [[60, 6], [60, 5]])];
assert.equal(rec(low).weightKg, 57.5);
// один раз ниже → тот же
assert.equal(rec([low[1]]).weightKg, 60);
// тренажёр: +1 кг (доп. блин); гантели: +1 до 10, +2 после
assert.equal(rec([sess("2030-01-01", "A", "fly", [[45, 15], [45, 15]])], slot("fly", 45, [10, 15]), ex.fly).weightKg, 46);
assert.equal(rec([sess("2030-01-01", "A", "curl", [[12, 12], [12, 12]])], slot("curl", 10, [8, 12]), ex.curl).weightKg, 14);
assert.equal(rec([sess("2030-01-01", "A", "curl", [[9, 12], [9, 12]])], slot("curl", 9, [8, 12]), ex.curl).weightKg, 10);

// фунты: раскладка «плитка + доп. блины»
assert.deepEqual(L.decomposeLb(45, { stackStepLb: 5, plateKg: 1 }), { lb: 100, plates: 0, kg: 45.36 });
let d = L.decomposeLb(46.36, { stackStepLb: 5, plateKg: 1 });
assert.equal(d.lb, 100); assert.equal(d.plates, 1);
assert.equal(L.lbToKg(100, 1, 1), 46.36);
assert.equal(L.defaultUnit(ex.fly), "lb"); assert.equal(L.defaultUnit(ex.bench), "kg");

// формат записи
assert.equal(L.formatSets([{ weight_kg: 13, reps: 15 }, { weight_kg: 14, reps: 12 }, { weight_kg: 14, reps: 12 }]), "13×15 → 14×12/12");
console.log("logic tests: OK");
