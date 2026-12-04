// Проверка Mini App в браузере без Telegram: npm run dev:web
// Поднимает веб-сервер с тестовым токеном (не настоящим), заводит по комнате каждой игры
// и печатает ссылки — за двух игроков и зрителя, плюс ссылку «как из чата с ботом».
// initData подписаны тестовым токеном, как это делает Telegram. 1001 — владелец бота.
import { createWebServer } from './server.js';
import { createRoom, GAMES } from './rooms.js';
import { signInitData } from './auth.js';

const TOKEN = '123456:dev-token-not-real';
const PORT = 3100;

const server = createWebServer({ botToken: TOKEN, isOwner: (id) => id === 1001, checkMember: async () => true });
const link = (user, startParam, tag) => {
  const data = signInitData({ auth_date: Math.floor(Date.now() / 1000), user, ...(startParam ? { start_param: startParam } : {}) }, TOKEN);
  // ?tag — чтобы браузер перезагружал страницу при смене ссылки (меняется не только #)
  return `http://127.0.0.1:${PORT}/?${tag}#tgWebAppData=${encodeURIComponent(data)}&tgWebAppVersion=8.0&tgWebAppPlatform=web`;
};

server.listen(PORT, '127.0.0.1', () => {
  for (const game of Object.keys(GAMES)) {
    const room = createRoom({ game, chatId: -1 });
    for (const [id, name] of [[1001, 'Oʻyinchi Bir'], [1002, 'Oʻyinchi Ikki'], [1003, 'Tomoshabin']]) {
      console.log(`${game} — ${name}: ${link({ id, first_name: name }, room.id, `${game}-${id}`)}`);
    }
  }
  console.log(`Bot bilan chatdan: ${link({ id: 1001, first_name: 'Egasi' }, null, 'solo')}`);
});
