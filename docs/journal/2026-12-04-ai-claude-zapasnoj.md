# 04.12.2026 — /ai: Claude Haiku 5.5 запасным к Gemini

**Задача** (Шерзод): «can you add the claude API». Уточнено вопросами: роль — запасной
(сначала бесплатный Gemini, Claude — только когда Gemini не нашёл ответа, перегружен, упёрся
в лимит или молчит; платим только за такие вопросы), модель — Haiku 5.5 (`claude-haiku-5-5`).

## Что сделано

- `626a24e` в `main`, выкачено на сервер (pm2 `linktovid`, online).
- `src/ai.js`: `askAi` после всех моделей `ai.models` зовёт `askClaude` — официальный SDK
  `@anthropic-ai/sdk` 1.17, та же системная подсказка с перепиской группы, прошлый обмен
  (`model` → `assistant`), действия (описания Gemini → `tools` с `input_schema`, ответ — блоки
  `text` и `tool_use`). `output_config.effort: low`, `maxRetries: 0`, таймаут из конфига.
- Пустой ответ Gemini (фильтр) теперь тоже повод спросить следующую модель — так «не нашёл»
  доходит до Claude.
- Ошибки SDK — по типам (`APIConnectionTimeoutError`, `RateLimitError`, `AuthenticationError`,
  `APIError` со статусом), без разбора текста.
- `config.json` → `ai.claude` `{ model, maxOutputTokens: 2048, timeoutSec: 40 }`; ключ —
  `ANTHROPIC_API_KEY` в `.env` (в `.env.example` описан). README дополнен.
- Тесты: +4 в `test/ai.test.js` (Claude не зовётся, когда Gemini ответил; переход при 503 и
  пустом ответе; оборванный ответ без действий; ошибки; нет ключа Gemini). Всего 75, все зелёные.

## Варианты

- Claude основным или отдельной командой `/claude` — владелец выбрал запасной.
- Opus/Sonnet — дороже в 20–40 раз; выбран Haiku (~$0.002 за вопрос с перепиской).
- «Gemini не нашёл» как распознавание фраз «не знаю» в ответе — не делали: ненадёжно и
  удвоило бы платные запросы. Взяли только пустой ответ.

## Не сделано

- На сервере нет `ANTHROPIC_API_KEY` — запасной пока не работает (бот ведёт себя как раньше).
  Живой проверки Claude не было.

## Следующий шаг

Владелец создаёт ключ на console.anthropic.com (API Keys), пополняет баланс, записывает
учётку и организацию ключа, дописывает `ANTHROPIC_API_KEY=…` в `.env` на сервере
(`/home/islomphone-video/htdocs/video.islomphone.uz/.env`). После — `pm2 restart linktovid`
и проверка: тестовый вызов `askClaude` скриптом на сервере.

## Грабли

- `node -e` внутри `ssh '… su -c "…"'` ломает кавычки — проверки на сервере гонять файлом-скриптом.
- `JSON.stringify` переформатирует весь `config.json` — правки в нём точечно.
- Haiku 5.5 думает по умолчанию, размышление входит в `max_tokens`: 1024 мало, поставили 2048.
