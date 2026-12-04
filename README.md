# linktovid — Telegram-бот «ссылка → видео»

Присылаете боту ссылку на YouTube (видео, Shorts) или Instagram (Reels, посты, карусели) —
он скачивает и возвращает файл прямо в чат.

Под капотом: Node.js + [grammY](https://grammy.dev), загрузка — `yt-dlp`
(пакет `youtube-dl-exec`), склейка дорожек — `ffmpeg` (пакет `ffmpeg-static`). Оба бинарника
ставятся сами через `npm install`, Python не нужен.

## Запуск

1. Создайте бота у [@BotFather](https://t.me/BotFather) → `/newbot` → скопируйте токен.
2. `copy .env.example .env` и впишите `BOT_TOKEN=...`.
3. `npm install` (один раз), затем `npm start`.

На сервере бот работает под `pm2` — пошагово в [docs/deploy.md](docs/deploy.md).

Проверка загрузчика без Telegram: `npm run check -- https://youtu.be/jNQXAC9IVRw`

## Настройки — `config.json`

| Поле | Что делает |
|---|---|
| `maxFileMb` | Лимит размера файла. Обычный Bot API режет на 50 МБ. |
| `maxHeight` | Максимальное качество (720 → 720p), чтобы влезать в лимит. |
| `downloadTimeoutSec` | Сколько ждать загрузку. |
| `tempDir` | Временная папка, чистится после каждой отправки. |
| `instagramCookiesFile` | Путь к `cookies.txt` для Instagram (см. ниже), иначе `null`. |
| `allowedUserIds` | Список Telegram ID, кому можно пользоваться. Пусто — всем. |

## Instagram и cookies

Instagram часто не отдаёт видео без входа («empty media response»). Тогда:

1. Войдите в Instagram в браузере (лучше отдельным, не основным аккаунтом).
2. Расширением вроде «Get cookies.txt LOCALLY» сохраните cookies `instagram.com` в
   `cookies-instagram.txt` в корне проекта (в git не попадает).
3. В `config.json`: `"instagramCookiesFile": "cookies-instagram.txt"`.

## Ограничения

- Файлы больше 50 МБ не отправить через обычный Bot API. Для длинных видео нужен свой
  [Local Bot API Server](https://github.com/tdlib/telegram-bot-api) (до 2 ГБ).
- YouTube иногда просит «подтвердить, что вы не бот» — помогает обновление yt-dlp:
  `node_modules\youtube-dl-exec\bin\yt-dlp.exe -U`.
- Скачивайте только то, на что у вас есть право.
