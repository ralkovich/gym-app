#!/usr/bin/env python3
"""Build a normalized training-history seed from the GYM sheet export,
the Telegram text log and the Full Body session from the ChatGPT summary.

Personal data (athlete profile, program, per-exercise notes, known data issues)
lives in a PRIVATE JSON config that is never committed to the public repo.

usage: python3 -I tools/build_base.py <sheet_export> <tg_log> <out_dir> [extra_tg_log ...] \
           --config <athlete_config.json>
"""
import argparse
import csv
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import date

_ap = argparse.ArgumentParser()
_ap.add_argument("sheet"); _ap.add_argument("tg"); _ap.add_argument("out_dir")
_ap.add_argument("extra_tg", nargs="*")
_ap.add_argument("--config", required=True, help="приватный athlete_config.json")
_args = _ap.parse_args()
SHEET_PATH, TG_PATH, OUT_DIR, EXTRA_TG = _args.sheet, _args.tg, _args.out_dir, _args.extra_tg
with open(_args.config, encoding="utf-8") as _f:
    CFG = json.load(_f)
PLATE_KG = CFG.get("plate_addon_kg", 1.0)  # доп. блин на блоках/тренажёрах
os.makedirs(OUT_DIR, exist_ok=True)

ISSUES = []


def issue(kind, where, text, assumption=None, needs_answer=False):
    ISSUES.append({"kind": kind, "where": where, "text": text,
                   "assumption": assumption, "needs_answer": needs_answer})


# --------------------------------------------------------------------------
# Exercise catalog
# --------------------------------------------------------------------------
MUSCLES = ["chest", "front_delts", "side_delts", "rear_delts", "triceps", "biceps",
           "forearms", "lats", "upper_back", "lower_back", "abs", "glutes",
           "quads", "hamstrings", "adductors", "calves"]


def ex(id, name, name_ru, equipment, pattern, primary, secondary=(), status="active",
       elbow="ok", aliases=(), notes=None):
    # status / elbow / notes are personal: they come from CFG["exercise_overrides"]
    return {"id": id, "name": name, "name_ru": name_ru, "equipment": equipment,
            "pattern": pattern, "primary": list(primary), "secondary": list(secondary),
            "status": status, "elbow": elbow, "aliases": list(aliases), "notes": notes}


CATALOG = [
    # chest
    ex("bb_bench_press", "Barbell Bench Press", "Жим штанги лёжа", "barbell", "horizontal_push",
       ["chest"], ["front_delts", "triceps"],
       aliases=["BB chest press", "BB Bench Press"]),
    ex("db_bench_press", "Dumbbell Bench Press", "Жим гантелей лёжа", "dumbbell", "horizontal_push",
       ["chest"], ["front_delts", "triceps"],
       aliases=["DB chest press", "DB Bench Press"]),
    ex("db_incline_press", "Incline Dumbbell Press", "Жим гантелей на наклонной", "dumbbell",
       "incline_push", ["chest"], ["front_delts", "triceps"],
       aliases=["DB incline press", "Inclined DB Press", "Incline DB Press"]),
    ex("smith_chest_press", "Smith Machine Press", "Жим в Смите", "smith", "horizontal_push",
       ["chest"], ["front_delts", "triceps"],
       aliases=["Smith Chest Press"]),
    ex("machine_chest_fly", "Machine Chest Fly", "Сведения в тренажёре", "machine", "fly",
       ["chest"], ["front_delts"], aliases=["Chest fly", "Chest Fly"]),
    ex("db_fly", "Dumbbell Fly", "Разводка гантелей", "dumbbell", "fly",
       ["chest"], ["front_delts"],
       aliases=["DB flyes", "Разводка гантелей"]),
    ex("hammer_chest_press", "Hammer Strength Chest Press", "Жим в Хаммере", "machine",
       "horizontal_push", ["chest"], ["front_delts", "triceps"], aliases=["Hammer chest press"]),
    ex("dips", "Dips (Gravitron / bodyweight)", "Брусья (гравитрон)", "assisted_machine",
       "vertical_push_down", ["chest", "triceps"], ["front_delts"], aliases=["Dips", "Dips gravi", "Assisted Dips"]),
    # back
    ex("pullup", "Pull-up (assisted)", "Подтягивания (с помощью)", "assisted_machine",
       "vertical_pull", ["lats"], ["biceps", "upper_back"],
       aliases=["Assisted pull-ups", "Подтягивания"]),
    ex("scapular_pullup", "Scapular Pull-up", "Лопаточные подтягивания", "bodyweight",
       "scapular_depression", ["upper_back"], ["lats"], aliases=["Scapular pull-ups"]),
    ex("lat_pulldown", "Lat Pulldown", "Тяга верхнего блока", "cable_machine", "vertical_pull",
       ["lats"], ["biceps", "upper_back"], aliases=["Lat pulldown", "Lat Pulldown"]),
    ex("single_arm_cable_pulldown", "Single-arm Cable Pulldown", "Тяга блока одной рукой", "cable",
       "vertical_pull", ["lats"], ["biceps"],
       aliases=["Cable one-hand pulldown", "Cable one-hand lat pulldown", "Single-arm Cable Pulldown"]),
    ex("cable_two_hand_pulldown", "Cable Two-hand Pulldown", "Тяга блока двумя руками", "cable",
       "vertical_pull", ["lats"], ["biceps"], aliases=["Cable two-hand pulldown"]),
    ex("cable_pullover", "Cable Pullover", "Пуловер на блоке", "cable", "shoulder_extension",
       ["lats"], [], aliases=["Cable pullover"]),
    ex("row_machine", "Machine Row", "Тяга в тренажёре", "machine", "horizontal_pull",
       ["upper_back", "lats"], ["biceps", "rear_delts"],
       aliases=["Row machine", "Row Machine", "Row"]),
    ex("low_row", "Low Row", "Нижняя тяга", "cable_machine", "horizontal_pull",
       ["upper_back", "lats"], ["biceps", "rear_delts"], aliases=["Low Row"]),
    ex("row_wide_grip", "Wide-grip Row", "Тяга широким хватом", "cable_machine", "horizontal_pull",
       ["upper_back"], ["lats", "rear_delts", "biceps"], aliases=["Row wide grip"]),
    ex("cable_horizontal_row", "Cable Horizontal Row", "Горизонтальная тяга блока", "cable",
       "horizontal_pull", ["upper_back", "lats"], ["biceps", "rear_delts"],
       aliases=["Cable horizontal row", "Cable Horizontal Row"]),
    ex("bb_bent_over_row", "Barbell Bent-over Row", "Тяга штанги в наклоне", "barbell",
       "horizontal_pull", ["upper_back", "lats"], ["biceps", "rear_delts", "lower_back"],
       aliases=["BB bent-over row"]),
    ex("back_extension", "Back Extension", "Гиперэкстензия", "bench", "spinal_extension",
       ["lower_back"], ["glutes", "hamstrings"],
       aliases=["Hyperextension", "Экстензия", "Back Extension", "Гиперэкстензия"]),
    # shoulders
    ex("db_shoulder_press", "Dumbbell Shoulder Press", "Жим гантелей сидя", "dumbbell",
       "vertical_push", ["front_delts"], ["side_delts", "triceps"], aliases=["DB shoulders press", "DB Shoulder Press", "Shoulder press"]),
    ex("machine_shoulder_press", "Machine Shoulder Press", "Жим в тренажёре на плечи", "machine",
       "vertical_push", ["front_delts"], ["side_delts", "triceps"], aliases=["Press machine", "Machine Shoulder Press"]),
    ex("cable_lateral_raise", "Cable Lateral Raise", "Махи в сторону на блоке", "cable",
       "shoulder_abduction", ["side_delts"], [],
       aliases=["Cable lateral raises", "Cable Lateral Raise"]),
    ex("rear_delt_samurai", "Cable Rear Delt Fly (Samurai)", "Разведения на заднюю дельту (самурай)",
       "cable", "horizontal_abduction", ["rear_delts"], ["upper_back"],
       aliases=["Rear delt samurai", "Cable Samurai"]),
    # arms
    ex("seated_db_curl", "Seated Dumbbell Curl", "Сгибания с гантелями сидя", "dumbbell",
       "elbow_flexion", ["biceps"], ["forearms"],
       aliases=["Seated DB curls", "Biceps seated curls", "Seated DB Curl"]),
    ex("cable_triceps_extension", "Cable Triceps Pushdown (no attachment)", "Разгибания на трицепс на блоке",
       "cable", "elbow_extension", ["triceps"], [],
       aliases=["Cable tricep extensions", "Cable triceps extension", "Triceps Extension",
                "Triceps Cable extensions"]),
    ex("overhead_cable_triceps_extension", "Overhead Cable Triceps Extension",
       "Разгибания из-за головы на блоке", "cable", "elbow_extension_overhead", ["triceps"], []),
    ex("cable_rope_pushdown", "Cable Rope Pushdown", "Разгибания на блоке с канатом", "cable",
       "elbow_extension", ["triceps"], []),
    ex("cable_curl", "Cable Curl", "Сгибания на блоке", "cable", "elbow_flexion", ["biceps"],
       ["forearms"]),
    # legs
    ex("bb_squat", "Barbell Back Squat", "Приседания со штангой", "barbell", "squat",
       ["quads", "glutes"], ["adductors", "lower_back"],
       aliases=["BB Squats", "Squats", "BB squats", "BB Squat"]),
    ex("smith_squat", "Smith Machine Squat", "Приседания в Смите", "smith", "squat",
       ["quads", "glutes"], ["adductors"], aliases=["Smith squat"]),
    ex("leg_press", "Leg Press", "Жим ногами", "machine", "squat",
       ["quads", "glutes"], ["adductors"], aliases=["Leg press", "Leg Press"]),
    ex("rdl", "Romanian Deadlift", "Румынская тяга", "barbell", "hinge",
       ["hamstrings", "glutes"], ["lower_back"], aliases=["RDL"]),
    ex("seated_leg_curl", "Seated Leg Curl", "Сгибания ног сидя", "machine", "knee_flexion",
       ["hamstrings"], [], aliases=["Leg curl", "Seated Leg curl", "Leg Curl"]),
    ex("leg_extension", "Leg Extension", "Разгибания ног", "machine", "knee_extension",
       ["quads"], [], aliases=["Leg extension", "Leg Extension"]),
    ex("hip_adduction_machine", "Hip Adduction Machine", "Сведения ног в тренажёре", "machine",
       "hip_adduction", ["adductors"], [], aliases=["Adductors", "Adductor"]),
    ex("bulgarian_split_squat", "Bulgarian Split Squat", "Болгарские выпады", "dumbbell",
       "split_squat", ["quads", "glutes"], ["adductors"],
       aliases=["Bulgarian lunges", "Bulgarian Lunges"]),
    ex("smith_bulgarian_split_squat", "Smith Bulgarian Split Squat", "Болгарские выпады в Смите",
       "smith", "split_squat", ["quads", "glutes"], ["adductors"],
       aliases=["Smith Bulgarian lunges"]),
    ex("standing_calf_raise", "Standing Calf Raise", "Подъёмы на носки стоя", "dumbbell",
       "calf_raise", ["calves"], [], aliases=["Standing Calves"]),
    ex("seated_calf_raise", "Seated Calf Raise", "Подъёмы на носки сидя", "machine",
       "calf_raise", ["calves"], [], aliases=["Seated Calves Machine"]),
    # core
    ex("sprinter_situp", "Sprinter Sit-up", "Скручивания «спринтер»", "bodyweight", "trunk_flexion",
       ["abs"], [], aliases=["Sprinter sit-ups"]),
    ex("supported_v_up", "Supported V-up", "V-скручивания с опорой", "bodyweight", "trunk_flexion",
       ["abs"], [], aliases=["Supported v-ups"]),
]
# Names exactly as the user writes them (pinned list in TG first, then the logs).
# Exercises the user never named get a standard English name.
DISPLAY = {
    "bb_bench_press": "BB Bench Press", "db_bench_press": "DB Bench Press", "db_incline_press": "DB incline press",
    "smith_chest_press": "Smith Chest Press", "machine_chest_fly": "Chest Fly", "db_fly": "Разводка гантелей",
    "hammer_chest_press": "Hammer chest press", "dips": "Assisted Dips", "pullup": "Pull-ups",
    "scapular_pullup": "Scapular pull-ups", "lat_pulldown": "Lat pulldown",
    "single_arm_cable_pulldown": "Single-arm Cable Pulldown", "cable_two_hand_pulldown": "Cable two-hand pulldown",
    "cable_pullover": "Cable pullover", "row_machine": "Row machine", "low_row": "Low row",
    "row_wide_grip": "Row wide grip", "cable_horizontal_row": "Cable horizontal row",
    "bb_bent_over_row": "BB bent-over row", "back_extension": "Экстензия",
    "db_shoulder_press": "DB Shoulder Press", "machine_shoulder_press": "Press machine",
    "cable_lateral_raise": "Cable Lateral Raise", "rear_delt_samurai": "Cable Samurai",
    "seated_db_curl": "Seated DB Curl", "cable_triceps_extension": "Cable Triceps Extension",
    "bb_squat": "BB Squat", "smith_squat": "Smith Squat", "leg_press": "Leg press", "rdl": "RDL",
    "seated_leg_curl": "Leg Curl", "leg_extension": "Leg Extension", "hip_adduction_machine": "Adductor",
    "bulgarian_split_squat": "Bulgarian Lunges", "smith_bulgarian_split_squat": "Smith Bulgarian lunges",
    "standing_calf_raise": "Calf Raises", "seated_calf_raise": "Seated Calves Machine",
    "sprinter_situp": "Sprinter sit-ups", "supported_v_up": "Supported v-ups",
}
for e in CATALOG:
    e.update(CFG.get("exercise_overrides", {}).get(e["id"], {}))
    e["standard_name"] = e["name"]
    e["name"] = DISPLAY.get(e["id"], e["name"])
    e["name_source"] = "user" if e["id"] in DISPLAY else "standard_en"
    e.pop("name_ru", None)
    for a in (e["name"], e["standard_name"]):
        if a not in e["aliases"]:
            e["aliases"].append(a)
CAT = {e["id"]: e for e in CATALOG}
ALIAS = {}
for e in CATALOG:
    for a in e["aliases"]:
        ALIAS[a.lower().strip()] = e["id"]


def resolve(name, where):
    key = name.lower().strip()
    if key in ALIAS:
        return ALIAS[key]
    issue("unknown_exercise", where, f"Не распознано упражнение: {name!r}")
    return None


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------
def num(s):
    return float(s.replace(",", "."))


def mkset(weight=None, reps=None, raw_weight=None, segment=0, flags=None, **extra):
    d = {"weight_kg": weight, "reps": reps, "segment": segment, "flags": list(flags or [])}
    if raw_weight is not None:
        d["weight_raw"] = raw_weight
    d.update(extra)
    return d


def parse_reps(t):
    t = t.replace("х", "x").replace("X", "x")
    m = re.fullmatch(r"(\d+)x(\d+)", t)
    if m:
        return [int(m.group(1))] * int(m.group(2)), False
    if "/" in t:
        parts = t.split("/")
        return [int(p) for p in parts if p], t.endswith("/")
    if re.fullmatch(r"\d+", t):
        return [int(t)], False
    return None, False


def parse_weight(t):
    """Returns dict of weight fields or None."""
    t = t.replace(",", ".").replace("х", "x").lower()
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\+(\d+)pl", t)
    if m:
        return {"weight_kg": float(m.group(1)) + int(m.group(2)) * PLATE_KG,
                "stack_kg": float(m.group(1)), "addon_plates": int(m.group(2)), "raw": t}
    m = re.fullmatch(r"(\d+(?:\.\d+)?)x2", t)
    if m:
        return {"weight_kg": float(m.group(1)), "implements": 2, "raw": t}
    m = re.fullmatch(r"(\d+(?:\.\d+)?)(?:kg|кг)?", t)
    if m:
        return {"weight_kg": float(m.group(1)), "raw": t}
    return None


def sets_from(wf, reps, segment, flags=()):
    out = []
    for r in reps:
        s = mkset(weight=wf.get("weight_kg") if wf else None, reps=r,
                  raw_weight=wf.get("raw") if wf else None, segment=segment, flags=flags)
        if wf:
            for k in ("stack_kg", "addon_plates", "implements"):
                if k in wf:
                    s[k] = wf[k]
        out.append(s)
    return out


# --------------------------------------------------------------------------
# Google Sheet export
# --------------------------------------------------------------------------
def read_sheet_blocks(path):
    text = open(path, encoding="utf-8").read()
    sheets = {}
    cur = None
    for line in text.splitlines():
        m = re.match(r"## Sheet name: (.+)", line)
        if m:
            cur = m.group(1).strip()
            sheets[cur] = []
            continue
        if cur is not None:
            sheets[cur].append(line)
    out = {}
    for name, lines in sheets.items():
        rows = list(csv.reader(lines))
        blocks, blk = [], None
        for r in rows:
            if name == "2025":
                r = r[1:] if r else r
            if not r or all(not c.strip() for c in r):
                blk = None
                continue
            if blk is None:
                blk = {"title": r[0].strip(), "dates": [c.strip() for c in r[1:]], "rows": []}
                blocks.append(blk)
            else:
                blk["rows"].append([c for c in r])
        out[name] = blocks
    return out


def sheet_year(name):
    return 2025 if name == "2025" else 2000 + int(name.split("/")[1])


def parse_2025_cell(cell, where):
    c = cell.strip()
    m = re.fullmatch(r"(.+?)\s*x(\d+)", c)
    if m:
        wf = parse_weight(m.group(1))
        n = int(m.group(2))
        if wf is None:
            issue("unparsed", where, f"Вес не распознан: {cell!r}")
        return sets_from(wf, [None] * n, 0, flags=["reps_not_recorded"])
    m = re.fullmatch(r"(\d+(?:\.\d+)?)->(\d+(?:\.\d+)?)kg", c)
    if m:
        return [mkset(num(m.group(1)), None, m.group(1), 0, ["reps_not_recorded", "set_count_unknown"]),
                mkset(num(m.group(2)), None, m.group(2), 1, ["reps_not_recorded", "set_count_unknown"])]
    wf = parse_weight(c)
    if wf:
        return [mkset(wf["weight_kg"], None, wf["raw"], 0, ["reps_not_recorded", "set_count_unknown"])]
    issue("unparsed", where, f"Ячейка не распознана: {cell!r}")
    return []


VARIANT_PREFIXES = ["Ultra Deep", "Leg press", "Leg extension", "Smith"]


def parse_2026_cell(cell, where):
    raw = cell.strip()
    flags, variant = [], None
    if "(drop)" in raw:
        flags.append("drop_set"); raw = raw.replace("(drop)", "").strip()
    if "(ass)" in raw:
        flags.append("assisted_reps"); raw = raw.replace("(ass)", "").strip()
    if raw.endswith("*a"):
        flags.append("assisted_reps"); raw = raw[:-2].strip()
    for p in VARIANT_PREFIXES:
        if raw.startswith(p + " "):
            variant = p; raw = raw[len(p):].strip(); break
    sets = []
    for seg, part in enumerate(p.strip() for p in raw.split("->")):
        toks = part.replace("х", "x").split()
        if len(toks) == 2:
            wf = parse_weight(toks[0]); reps, trailing = parse_reps(toks[1])
        elif len(toks) == 1:
            wf = None; reps, trailing = parse_reps(toks[0])
        else:
            wf, reps, trailing = None, None, False
        if reps is None or (len(toks) == 2 and wf is None):
            issue("unparsed", where, f"Ячейка не распознана: {cell!r}")
            continue
        segflags = list(flags)
        if trailing:
            segflags.append("planned_set_not_recorded")
        sets += sets_from(wf, reps, seg, segflags)
    return variant, sets


def ddmm_to_date(s, year):
    m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})", s)
    if not m:
        return None
    return date(year, int(m.group(2)), int(m.group(1))).isoformat()


def row_override(row_name, sheet, dstr):
    """Context-dependent exercise ids for sheet rows (from the private config)."""
    for o in CFG.get("sheet_row_overrides", []):
        if o["row"] != row_name or ("sheet" in o and o["sheet"] != sheet):
            continue
        if "dates" not in o:
            return o["then"]
        return o["then"] if dstr in o["dates"] else o["else"]
    return None


def build_sheet_sessions(blocks_by_sheet):
    sessions, plans = [], []
    for sheet, blocks in blocks_by_sheet.items():
        year = sheet_year(sheet)
        for b in blocks:
            if all(re.fullmatch(r"\.\d{2}", d) for d in b["dates"] if d):
                # 06/26: planned weights only, no sessions performed
                plans.append({
                    "id": f"plan_{sheet.replace('/', '_')}_{b['title']}",
                    "source": f"sheet:{sheet}", "split_tag": b["title"],
                    "note": "Заготовка на июнь 2026: только стартовые веса, дат и подходов нет",
                    "entries": [{"exercise_id": resolve(r[0], f"{sheet}/{b['title']}"),
                                 "raw_name": r[0].strip(),
                                 "planned_weight_raw": (r[1].strip() if len(r) > 1 else None) or None}
                                for r in b["rows"]]})
                continue
            for ci, dstr in enumerate(b["dates"]):
                if not dstr:
                    continue
                iso = ddmm_to_date(dstr, year)
                entries = []
                for order, r in enumerate(b["rows"]):
                    row_name = r[0].strip()
                    cell = r[ci + 1].strip() if ci + 1 < len(r) else ""
                    if not cell or cell == "-":
                        continue
                    where = f"sheet {sheet} / {b['title']} / {dstr} / {row_name}"
                    variant = None
                    if sheet == "2025":
                        sets = parse_2025_cell(cell, where)
                    else:
                        variant, sets = parse_2026_cell(cell, where)
                    # resolve exercise with context overrides
                    ex_id, ex_variant = row_override(row_name, sheet, dstr), None
                    if ex_id:
                        pass
                    elif variant == "Smith":
                        ex_id = "smith_squat"
                    elif variant == "Leg press":
                        ex_id = "leg_press"
                    elif variant == "Leg extension":
                        ex_id = "leg_extension"
                    elif variant == "Ultra Deep":
                        ex_id, ex_variant = "bb_squat", "ultra_deep"
                    else:
                        ex_id = resolve(row_name, where)
                    entries.append({"exercise_id": ex_id, "variant": ex_variant, "raw_name": row_name,
                                    "raw": cell, "order": order, "superset_group": None,
                                    "sets": sets})
                if not entries:
                    continue
                sessions.append({"date": iso, "date_raw": dstr, "split_tag": b["title"],
                                 "source": f"sheet:{sheet}", "entries": entries})
    return sessions, plans


# --------------------------------------------------------------------------
# Telegram log
# --------------------------------------------------------------------------
TG_DATE_FIX = CFG.get("tg_date_fix", {})


def parse_tg_entry(line, where):
    s = line.strip()
    flags = []
    if s.startswith("⬆️") or s.startswith("⬆"):
        flags.append("marked_increase_next")
        s = s.lstrip("⬆️").lstrip("️").strip()
    m = re.search(r"\d+(?:[.,]\d+)?\s*кг|\b\d+/\d*", s)
    name, spec = (s, "") if not m else (s[:m.start()].strip(), s[m.start():].strip())
    modifiers, variant = [], None
    pm = re.search(r"\(([^)]*)\)", name)
    if pm:
        modifiers.append(pm.group(1).strip())
        name = (name[:pm.start()] + name[pm.end():]).strip()
    if name.endswith(" h-b-h"):
        variant = "hand-by-hand"; name = name[:-6].strip()
    gravitron = False
    if name.lower().endswith(" gravi"):
        gravitron = True
    ex_id = "standing_calf_raise" if name == "Calves" else resolve(name, where)
    sets = []
    if not spec:
        flags.append("no_sets_recorded")
    for seg, part in enumerate(p.strip() for p in spec.split("->") if spec):
        w = None
        mw = re.search(r"(\d+(?:[.,]\d+)?)\s*кг", part)
        rest, pre = part, ""
        if mw:
            w = num(mw.group(1)); pre = part[:mw.start()].strip(); rest = part[mw.end():].strip()
        mr = re.search(r"(\d+(?:/\d*)*)\s*$", rest)
        segflags = list(flags)
        mod = None
        if mr and not (mw is None and rest.strip() == mr.group(1) and False):
            reps, trailing = parse_reps(mr.group(1))
            mod = (pre + " " + rest[:mr.start()]).strip() or None
        else:
            reps, trailing = [], False
            mod = (pre + " " + rest).strip() or None
            segflags.append("no_reps_recorded")
        if trailing:
            segflags.append("planned_set_not_recorded")
        if not reps:
            reps = [None]
            if "no_reps_recorded" not in segflags:
                segflags.append("no_reps_recorded")
        for r in reps:
            st = mkset(weight=None if gravitron else w, reps=r, segment=seg, flags=segflags)
            if gravitron:
                st["assist_kg"] = w
            if mod:
                st["modifier"] = mod.replace("+1 rope", "+1 band")
            sets.append(st)
    return {"exercise_id": ex_id, "variant": variant, "raw_name": name, "raw": line.strip(),
            "modifiers": modifiers, "superset_group": None, "sets": sets}


def build_tg_sessions(path, year=2026):
    lines = open(path, encoding="utf-8").read().splitlines()
    sessions, cur, ss_counter, pending_plus = [], None, 0, False
    for i, ln in enumerate(lines, 1):
        s = ln.strip()
        if not s or s.startswith(">"):
            continue
        m = re.fullmatch(r"\d{1,2}\.\d{2}", s)
        if m:
            raw = s
            fixed = TG_DATE_FIX.get(raw, raw)
            cur = {"date": ddmm_to_date(fixed, year), "date_raw": raw, "split_tag": None,
                   "source": "telegram", "source_line": i, "entries": []}
            if fixed != raw:
                cur["date_fixed_from"] = raw
            sessions.append(cur)
            continue
        if s.startswith("#"):
            cur["split_tag"] = s[1:].strip()
            continue
        if s == "+":
            ss_counter += 1
            cur["entries"][-1]["superset_group"] = ss_counter
            pending_plus = True
            continue
        e = parse_tg_entry(s, f"telegram line {i} ({cur['date_raw']})")
        e["order"] = len(cur["entries"])
        if pending_plus:
            e["superset_group"] = ss_counter
            pending_plus = False
        cur["entries"].append(e)
    # dedupe identical reposts
    seen, unique, dups = {}, [], []
    for s in sessions:
        key = (s["date"], s["split_tag"],
               json.dumps([(e["raw_name"], [(x["weight_kg"], x["reps"]) for x in e["sets"]])
                           for e in s["entries"]], ensure_ascii=False))
        if key in seen:
            dups.append((s["date_raw"], s["source_line"], seen[key]))
            continue
        seen[key] = s["source_line"]
        unique.append(s)
    return unique, dups


# --------------------------------------------------------------------------
# Athlete profile (private config)
# --------------------------------------------------------------------------
ATHLETES = CFG["athletes"]


# --------------------------------------------------------------------------
# Build
# --------------------------------------------------------------------------
blocks = read_sheet_blocks(SHEET_PATH)
sheet_sessions, plans = build_sheet_sessions(blocks)
tg_sessions, tg_dups = build_tg_sessions(TG_PATH)
for extra in EXTRA_TG:
    more, more_dups = build_tg_sessions(extra)
    for x in more:
        x["source"] = "telegram"
        x["source_file"] = os.path.basename(extra)
    tg_sessions += more
    tg_dups += more_dups
all_sessions = sheet_sessions + tg_sessions
all_sessions.sort(key=lambda s: (s["date"], s.get("source_line", 0)))
GYM_ID = "gym_1"
for i, s in enumerate(all_sessions, 1):
    s["id"] = f"s{i:03d}"
    s["athlete_id"] = "athlete_1"
    s["gym_id"] = GYM_ID
    for e in s["entries"]:
        for n, st in enumerate(e["sets"], 1):
            st["set_no"] = n

# Assumptions / questions (in addition to parse issues)
for raw, fixed in TG_DATE_FIX.items():
    note = CFG.get("tg_date_fix_notes", {}).get(raw, {})
    issue("date_fix", f"telegram {raw}", f"Дата {raw} → {fixed}.2026",
          assumption=note.get("assumption"), needs_answer=note.get("needs_answer", False))
for raw, line, orig in tg_dups:
    issue("duplicate_removed", f"telegram line {line}", f"Дубль тренировки {raw} (оригинал — строка {orig})")
for i in CFG.get("known_issues", []):
    issue(**i)

# --------------------------------------------------------------------------
# Active program (private config)
# --------------------------------------------------------------------------
PROGRAM = CFG["program"]


def weekly_volume(program, include_optional=True, week=2):
    vol = defaultdict(float)
    for d in program["days"]:
        for sl in d["slots"]:
            if sl["optional"] and not include_optional:
                continue
            if sl["from_week"] > week:
                continue
            n = sl["week1_sets"] if week == 1 else sl["sets"]
            if sl.get("alternating"):  # alternating slot: count each half
                for exid in [sl["exercise_id"]] + sl["alternatives"]:
                    e = CAT[exid]
                    for m in e["primary"]:
                        vol[m] += n / 2
                    for m in e["secondary"]:
                        vol[m] += n / 4
                continue
            e = CAT[sl["exercise_id"]]
            for m in e["primary"]:
                vol[m] += n
            for m in e["secondary"]:
                vol[m] += n * 0.5
    return {m: round(vol.get(m, 0), 2) for m in MUSCLES}


PROGRAM["weekly_fractional_sets"] = {
    "method": "прямой подход = 1, косвенный = 0.5 (fractional, Pelland et al.)",
    "week1": weekly_volume(PROGRAM, include_optional=False, week=1),
    "week2_core": weekly_volume(PROGRAM, include_optional=False, week=2),
    "week2_with_optional": weekly_volume(PROGRAM, include_optional=True, week=2),
}

base = {
    "meta": {
        "schema_version": "0.3",
        "generated": date.today().isoformat(),
        "sources": [
            {"id": "sheet", "desc": "Google Sheet GYM: 2025, 03/26, 04/26, 05/26, 06/26"},
            {"id": "telegram", "desc": "Личный ТГ-канал, авг–ноя 2026"},
            {"id": "chatgpt_summary", "desc": "Саммари чата с ChatGPT: профиль и ограничения"},
        ],
        "conventions": {
            "weight_kg": "рабочий вес; для гантелей — одна гантель; null если неизвестен",
            "assist_kg": "противовес/помощь (гравитрон): меньше = тяжелее",
            "segment": "0 — первый вес в подходе; 1+ — после «->» (смена веса внутри упражнения)",
            "reps": "null — повторы не записаны",
            "flags": ["reps_not_recorded", "set_count_unknown", "no_reps_recorded", "no_sets_recorded",
                      "planned_set_not_recorded", "drop_set", "assisted_reps", "marked_increase_next",
                      "secondhand"],
            "muscle_ids": MUSCLES,
            "exercise_status": ["active", "alternative", "caution", "needs_approval", "excluded"],
        },
    },
    "athletes": ATHLETES,
    "gyms": [{"id": "gym_1", "name": None,
              "note": "Единственный зал; тренажёры могли меняться под тем же названием",
              "equipment": [], "plate_addon_kg": PLATE_KG}],
    "exercises": CATALOG,
    "sessions": all_sessions,
    "plans": plans,
    "programs": [PROGRAM],
    "data_issues": ISSUES,
}

with open(os.path.join(OUT_DIR, "gym_history.json"), "w", encoding="utf-8") as f:
    json.dump(base, f, ensure_ascii=False, indent=2)

with open(os.path.join(OUT_DIR, "gym_sets.csv"), "w", encoding="utf-8", newline="") as f:
    w = csv.writer(f)
    w.writerow(["session_id", "date", "split_tag", "source", "exercise_id", "exercise_name",
                "variant", "raw_name", "set_no", "segment", "weight_kg", "assist_kg", "reps",
                "weight_raw", "modifier", "superset_group", "flags", "raw_entry"])
    for s in all_sessions:
        for e in s["entries"]:
            nm = CAT[e["exercise_id"]]["name"] if e["exercise_id"] in CAT else ""
            for st in e["sets"]:
                w.writerow([s["id"], s["date"], s["split_tag"], s["source"], e["exercise_id"], nm,
                            e.get("variant") or "", e["raw_name"], st["set_no"], st["segment"],
                            st.get("weight_kg"), st.get("assist_kg"), st.get("reps"),
                            st.get("weight_raw", ""), st.get("modifier", ""),
                            e.get("superset_group") or "", "|".join(st["flags"]), e["raw"]])

# ---- report ----
by_src = Counter(s["source"].split(":")[0] for s in all_sessions)
nsets = sum(len(e["sets"]) for s in all_sessions for e in s["entries"])
print("sessions:", len(all_sessions), dict(by_src))
print("entries:", sum(len(s["entries"]) for s in all_sessions), "sets:", nsets)
print("plans:", len(plans))
print("issues:", Counter(i["kind"] for i in ISSUES))
for i in ISSUES:
    if i["kind"] in ("unparsed", "unknown_exercise"):
        print("  !!", i["where"], i["text"])
dates = sorted(s["date"] for s in all_sessions)
print("range:", dates[0], "→", dates[-1])
prev = None
for d in dates:
    if prev:
        gap = (date.fromisoformat(d) - date.fromisoformat(prev)).days
        if gap > 21:
            print(f"  gap {prev} → {d}: {gap} days")
    prev = d
per_month = Counter(d[:7] for d in dates)
print("per month:", dict(sorted(per_month.items())))
used = Counter(e["exercise_id"] for s in all_sessions for e in s["entries"])
print("exercises used:", len(used), "unused in catalog:", [e["id"] for e in CATALOG if e["id"] not in used])

# ---- weight discrepancies on machines/cables (>=20% between consecutive logs) ----
print("\nDISCREPANCIES")
track = defaultdict(list)
for s_ in all_sessions:
    for e in s_["entries"]:
        ws = [st.get("weight_kg") for st in e["sets"] if st.get("weight_kg")]
        aw = [st.get("assist_kg") for st in e["sets"] if st.get("assist_kg")]
        if ws:
            track[e["exercise_id"]].append((s_["date"], max(ws), "w"))
        elif aw:
            track[e["exercise_id"]].append((s_["date"], min(aw), "assist"))
for exid, pts in track.items():
    if CAT[exid]["equipment"] in ("barbell", "dumbbell", "bodyweight", "bench"):
        continue
    for (d0, w0, k0), (d1, w1, k1) in zip(pts, pts[1:]):
        ch = (w1 - w0) / w0
        if abs(ch) >= 0.20:
            gap = (date.fromisoformat(d1) - date.fromisoformat(d0)).days
            print(f"  {exid:<28} {d0} {w0:>6} → {d1} {w1:>6} ({ch:+.0%}, {gap} дн)")
print("\nVOLUME", json.dumps(PROGRAM["weekly_fractional_sets"], ensure_ascii=False, indent=0))
