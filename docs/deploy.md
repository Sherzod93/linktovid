# Перенос бота на сервер (панель с Node.js Site)

Бот не принимает входящих запросов — он сам опрашивает Telegram. Поэтому домен и порт,
которые спросит панель, ему не нужны: подойдут любой поддомен и любой свободный порт.

На сервере нужны: Node.js 22+ (выбирается при создании сайта), `python3` 3.9+ (на нём
работает `yt-dlp` под Linux; на Ubuntu/Debian обычно уже стоит), `git`. `ffmpeg` и `yt-dlp`
ставятся сами через `npm ci`.

| № | Шаг | Кто делает | Как проверить | Статус |
|---|---|---|---|---|
| 1 | В панели: **Create a Node.js Site**, Node.js 24 (или 22), любой поддомен, порт `3000` | Шерзод | Сайт появился в списке, есть SSH-пользователь сайта | — |
| 2 | Зайти по SSH пользователем сайта, перейти в папку сайта | Шерзод | `pwd` показывает папку сайта | — |
| 3 | `git clone https://github.com/Sherzod93/linktovid.git . ` (или в подпапку) | Шерзод | Есть `package.json` | — |
| 4 | `python3 --version` | Шерзод | 3.9 или новее; если нет — попросить установить `python3` | — |
| 5 | `npm ci --omit=dev` | Шерзод | Без ошибок; есть `node_modules/youtube-dl-exec/bin/yt-dlp` | — |
| 6 | Создать `.env`: `BOT_TOKEN=...` (`nano .env`) | Шерзод | `cat .env` показывает токен | — |
| 7 | `npm run check -- https://youtu.be/jNQXAC9IVRw` | Шерзод | Строка `video 0.5 МБ ...` | — |
| 8 | **Остановить бота на домашнем компьютере** | Шерзод / Claude | Процесс `node src/bot.js` дома не запущен | — |
| 9 | `npm i -g pm2` (если нет), `pm2 start ecosystem.config.cjs`, `pm2 save` | Шерзод | `pm2 ls` — `linktovid` в статусе `online` | — |
| 10 | Автозапуск после перезагрузки: `pm2 startup` и выполнить команду, которую он напечатает | Шерзод | После `reboot` `pm2 ls` снова `online` | — |
| 11 | Прислать боту ссылку в личке и в группе | Шерзод | Пришло видео с подписью «Video by @…» | — |

Шаг 8 обязателен: Telegram пускает только одну копию бота с одним токеном. Если работают две,
обе получают ошибку `409 Conflict` и сообщения теряются.

## Обслуживание

- Логи: `pm2 logs linktovid`
- Перезапуск: `pm2 restart linktovid`
- Обновить код с GitHub: `git pull && npm ci --omit=dev && pm2 restart linktovid`
- YouTube перестал отдавать видео — обновить `yt-dlp`:
  `node_modules/youtube-dl-exec/bin/yt-dlp -U && pm2 restart linktovid`
- YouTube или Instagram просят вход — положить `cookies-youtube.txt` / `cookies-instagram.txt`
  рядом с `package.json` (см. README), `chmod 600 cookies-*.txt`, затем `pm2 restart linktovid`.
