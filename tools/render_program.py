#!/usr/bin/env python3
"""Render the active program from gym_history.json to markdown.
usage: python3 -I render_program.py <gym_history.json> <out.md>"""
import json, sys
b = json.load(open(sys.argv[1], encoding="utf-8"))
cat = {e["id"]: e for e in b["exercises"]}
P = b["programs"][0]
nm = lambda i: cat[i]["name"]
L = [f"# Программа: {P['name']}\n",
     f"Старт: {P['start_date']} · {P['schedule']['sessions_per_week']} тренировки в неделю · порядок A → B → C "
     "(дни: вт / чт / сб — важен порядок, а не дни)\n",
     "Названия упражнений — как в твоей истории. Веса недели 1: ≈85–90% последнего рабочего (≈80%, если "
     "упражнения не было с августа). Для тренажёров в фунтах — приблизительный эквивалент, бери ближайший вес на стеке.\n",
     "## Недели\n"]
for w in P["weeks"]:
    rir = w["target_rir"]; rir = f"{rir[0]}–{rir[1]}" if isinstance(rir, list) else rir
    L.append(f"- **Неделя {w['week']}** — запас (RIR) {rir}" + (f". {w['why']}" if w.get("why") else ""))
L += ["\n## Прогрессия\n", P["progression"]["rule"]]
st = P["progression"]["steps"]
L.append(f"\nШаг: штанга +{st['barbell']} кг · блоки/тренажёры +{st['cable_or_machine']:g} кг (доп. блин) "
         f"или следующая плитка стека · гантели — {st['dumbbell']}.\n")
L += ["## Локоть\n", P["elbow_rule"] + "\n"]
fmt_min = lambda sec: f"{sec/60:g}"
for d in P["days"]:
    L += [f"## День {d['id']} — {d['name']}\n",
          "| # | Упражнение | Подходы × повторы | Вес нед. 1 | Отдых | Последний раз |",
          "|---|---|---|---|---|---|"]
    for s in d["slots"]:
        w = f"{s['week1_weight_kg']:g} кг" if s["week1_weight_kg"] is not None else "подобрать"
        if s.get("week1_weight_lb_approx"):
            w += f" (≈{s['week1_weight_lb_approx']} lb)"
        rest = f"{fmt_min(s['rest_sec'][0])}–{fmt_min(s['rest_sec'][1])} мин"
        name = nm(s["exercise_id"])
        if s["alternatives"]:
            name += " · альт.: " + ", ".join(nm(a) for a in s["alternatives"])
        tag = []
        if s["optional"]:
            tag.append("по желанию" + (f", с недели {s['from_week']}" if s["from_week"] > 1 else ""))
        if s["superset"]:
            tag.append(f"суперсет {s['superset']}")
        if tag:
            name += f" *({'; '.join(tag)})*"
        L.append(f"| {d['id']}{s['slot']} | {name} | {s['sets']} × {s['rep_range'][0]}–{s['rep_range'][1]} | {w} "
                 f"| {rest} | {s['last_logged'] or '—'} |")
        if s["note"]:
            L.append(f"|  | ↳ {s['note']} | | | | |")
    L.append("")
L.append("## Недельный объём (прямой подход = 1, косвенный = 0.5)\n")
v1 = P["weekly_fractional_sets"]["week2_core"]; v2 = P["weekly_fractional_sets"]["week2_with_optional"]
names = {"chest": "Грудь", "front_delts": "Передняя дельта", "side_delts": "Средняя дельта",
         "rear_delts": "Задняя дельта", "triceps": "Трицепс", "biceps": "Бицепс", "lats": "Широчайшие",
         "upper_back": "Верх спины", "lower_back": "Поясница", "glutes": "Ягодицы", "quads": "Квадрицепс",
         "hamstrings": "Бицепс бедра", "adductors": "Приводящие", "calves": "Икры"}
L += ["| Мышцы | Основная программа | С доп. упражнениями |", "|---|---|---|"]
L += [f"| {n} | {v1[k]:g} | {v2[k]:g} |" for k, n in names.items()]
L.append("\nИкры и приводящие — один чередующийся слот, поэтому объём по ним — среднее за две недели. Ноги "
         "сознательно легче верха: день C не должен стать днём, который хочется пропустить. Через 3 недели — "
         "пересмотр по фактической регулярности.")
open(sys.argv[2], "w", encoding="utf-8").write("\n".join(L) + "\n")
