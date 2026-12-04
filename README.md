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
| `phoneSubtitle` | `true` — номер телефона из подписи поста Instagram пишется внизу видео («Tel: +998 90 123 45 67», до двух номеров). Видео при этом перекодируется. `false` — выключено. |
| `cookiesFiles` | Файлы cookies для YouTube и Instagram (см. ниже). Нет файла — качаем без входа. |
| `ownerIds` | Telegram ID владельцев (узнать — `/id` боту). Только им бот отвечает в личке, и только их добавление в группу он принимает. Пусто — бот открыт всем. |
| `allowedChatIds` | Группы, где бот работает всегда. Группы, куда бота добавил владелец, запоминаются сами в `data/chats.json`. Из остальных групп бот выходит. |

## Cookies YouTube и Instagram

С серверных IP YouTube отвечает «Sign in to confirm you're not a bot», а Instagram — «empty
media response»: без входа в аккаунт видео не отдают. Тогда:

1. Войдите в браузере в YouTube (Google) или Instagram — **отдельным, не основным аккаунтом**:
   при частых загрузках его могут ограничить.
2. Расширением вроде «Get cookies.txt LOCALLY» сохраните cookies сайта в формате Netscape:
   `youtube.com` → `cookies-youtube.txt`, `instagram.com` → `cookies-instagram.txt`.
   Для YouTube cookies лучше выгружать из приватного окна и сразу закрыть его — иначе
   браузер обновит сессию и выгруженные cookies перестанут действовать.
3. Положите файлы рядом с `package.json` (в git они не попадают) и перезапустите бота.
   Cookies — это доступ к аккаунту: храните их как пароль.

## Ограничения

- Файлы больше 50 МБ не отправить через обычный Bot API. Для длинных видео нужен свой
  [Local Bot API Server](https://github.com/tdlib/telegram-bot-api) (до 2 ГБ).
- YouTube иногда просит «подтвердить, что вы не бот» — помогает обновление yt-dlp:
  `node_modules\youtube-dl-exec\bin\yt-dlp.exe -U`.
- Скачивайте только то, на что у вас есть право.
