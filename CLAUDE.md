# CLAUDE.md — правила работы в репозитории gym-app

Личное PWA-приложение для тренировок на гипертрофию. Код полностью пишет Claude; владелец даёт гайдлайны
и тестирует на телефоне. Общение — на русском.

## Перед работой прочитать
1. Этот файл.
2. `docs/decisions.md` — принятые решения (D1…); новые решения дописывать туда.
3. `docs/roadmap.md` — фазы и что сейчас в работе.
4. Спецификацию текущей фазы — сейчас `docs/mvp-spec.md`.
5. `docs/science.md` — проверенные источники для научных утверждений.
6. Приватный контекст (НЕ в репозитории, лежит в папке проекта Claude): `athlete-profile.md`,
   `program-*.md`, `athlete_config.json`, `gym_history.json`.

## Публичный репозиторий: что нельзя коммитить никогда
- историю тренировок, профиль атлета, программу с весами, выгрузки таблиц, ТГ-логи, бэкапы;
- адрес развёрнутого Apps Script, id Google Таблицы, токены и ключи.

Защита в три слоя: `.gitignore` → `tools/check_private.py` (локально и хуком `.githooks/pre-commit`,
включается `git config core.hooksPath .githooks`) → CI `privacy-check` на каждый пуш. Перед каждым коммитом
запускать `python3 -I tools/check_private.py`. Если что-то приватное всё же попало в коммит — не пушить;
если уже запушено — сказать владельцу сразу (нужна чистка истории и смена токена).

Приватные данные попадают на телефон только из Google Таблицы через Apps Script (или импортом файла),
а не из кода.

## Правила проекта
- **Названия упражнений** — как в истории владельца (словарь `DISPLAY` в `tools/build_base.py`); если
  соответствие неизвестно — на английском. На русский не переводить.
- **Наука** — только с проверенными первоисточниками из `docs/science.md`. Ничего не выдумывать.
  Эвристики и решения «по опыту» явно помечать как эвристику.
- **Данные**: телефон (рабочая копия, офлайн) → Google Таблица (главный источник) через Apps Script.
  Бэкапы обязательны, схема — D12 в `docs/decisions.md`.
- **Изменения программы** — в приватном `athlete_config.json` (ключ `program`), затем пересобрать
  `gym_history.json` (`tools/build_base.py`) и `program-*.md` (`tools/render_program.py`).
- **Тренировки текстом в формате ТГ** — дописать в приватный ТГ-лог и пересобрать базу через `build_base.py`.
- **Каждая итерация** заканчивается рабочей версией на телефоне (GitHub Pages) и коротким списком
  «что проверить».

## Структура
```
app/        PWA (vanilla JS, без сборки) → GitHub Pages
tools/      build_base.py (сборка истории из логов), render_program.py, check_private.py
docs/       decisions, roadmap (блок-схема — обновлять по факту шагов), mvp-spec, science
tests/      тесты логики на синтетических данных
.github/    privacy-check, deploy-pages
```

## Команды
```sh
# сборка базы (приватные файлы лежат вне репо, например в ../private/)
python3 -I tools/build_base.py <gym_sheet_export.txt> <tg_2026-08_09.txt> <out_dir> [tg_2026-10_11.txt ...] \
    --config <athlete_config.json>
python3 -I tools/render_program.py <out_dir>/gym_history.json <program-*.md>
python3 -I tools/check_private.py
node tests/logic.test.js      # тесты логики (синтетические данные)
# локальный просмотр PWA
python3 -m http.server -d app 8000
```

## Релиз PWA
Пуш в `main` с изменениями в `app/` → workflow `deploy-pages` → https://ralkovich.github.io/gym-app/.
При каждом релизе поднимать `VERSION` в `app/sw.js`, иначе телефон держит старый кэш.
