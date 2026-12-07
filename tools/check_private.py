#!/usr/bin/env python3
"""Guard for the PUBLIC repo: fail if personal data or secrets are about to be committed.

usage: python3 -I tools/check_private.py            # checks files tracked/staged by git
       python3 -I tools/check_private.py FILE...    # checks the given files

Extra private patterns (one regex per line) can be kept in private/forbidden.txt —
that folder is gitignored, so the patterns themselves never reach GitHub.
"""
import fnmatch
import os
import re
import subprocess
import sys

FORBIDDEN_NAMES = [
    "gym_history*.json", "gym_sets*.csv", "athlete-profile*.md", "athlete_config*.json",
    "program-*.md", "chatgpt_summary*.md", "gym_sheet_export*", "tg_*.txt",
    "*.backup.json", "*-backup-*.json", ".env", ".env.*", "*.secret", "*.secrets",
    "secrets*", "config.local.*", "apps-script.local.*", ".clasp.json", ".clasprc.json",
]
FORBIDDEN_DIRS = ["private/", "data/", "backups/", "out/"]
PATTERNS = {
    "адрес Apps Script": r"script\.google\.com/macros/s/[A-Za-z0-9_-]{10,}",
    "id деплоя Apps Script": r"\bAKfyc[A-Za-z0-9_-]{20,}",
    "GitHub-токен": r"\b(ghp|gho|ghu|ghs)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}",
    "Google API key": r"\bAIza[0-9A-Za-z_-]{30,}",
    "id Google Таблицы": r"docs\.google\.com/spreadsheets/d/[A-Za-z0-9_-]{20,}",
    "антропометрия": r"\"(height_cm|bodyweight_kg)\"\s*:\s*\d",
    "история тренировок": r"\"sessions\"\s*:\s*\[\s*\{",
}
SELF = "tools/check_private.py"


def tracked_files():
    out = subprocess.run(["git", "ls-files", "-c", "-o", "--exclude-standard"],
                         capture_output=True, text=True, check=True).stdout
    return [f for f in out.splitlines() if f]


def main(argv):
    files = argv or tracked_files()
    extra = []
    if os.path.exists("private/forbidden.txt"):
        extra = [l.strip() for l in open("private/forbidden.txt", encoding="utf-8")
                 if l.strip() and not l.startswith("#")]
    problems = []
    for f in files:
        base = os.path.basename(f)
        if any(fnmatch.fnmatch(base, p) for p in FORBIDDEN_NAMES) or \
                any(f.startswith(d) for d in FORBIDDEN_DIRS):
            problems.append(f"{f}: приватный файл по имени/папке")
            continue
        if f == SELF or not os.path.isfile(f):
            continue
        try:
            text = open(f, encoding="utf-8").read()
        except UnicodeDecodeError:
            continue
        for label, rx in PATTERNS.items():
            if re.search(rx, text):
                problems.append(f"{f}: найдено — {label}")
        for rx in extra:
            if re.search(rx, text, re.IGNORECASE):
                problems.append(f"{f}: совпадение с private/forbidden.txt")
    if problems:
        print("СТОП: в публичный репозиторий попадают приватные данные:")
        print("\n".join("  - " + p for p in problems))
        return 1
    print(f"OK: проверено файлов — {len(files)}, приватных данных не найдено.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
