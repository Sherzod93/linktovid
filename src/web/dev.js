// Проверка Mini App в браузере без Telegram: npm run dev:web
// Поднимает веб-сервер с тестовым токеном (не настоящим), заводит комнату шахмат и печатает
// две ссылки — за двух игроков. initData подписаны тестовым токеном, как это делает Telegram.
import { createWebServer } from './server.js';
import { createRoom } from './rooms.js';
import { signInitData } from './auth.js';

const TOKEN = '123456:dev-token-not-real';
const PORT = 3100;

const server = createWebServer({ botToken: TOKEN, isOwner: (id) => id === 1001, checkMember: async () => true });
const room = createRoom({ game: 'chess', chatId: -1 });

server.listen(PORT, '127.0.0.1', () => {
  for (const [id, name] of [[1001, 'Oʻyinchi Bir'], [1002, 'Oʻyinchi Ikki'], [1003, 'Tomoshabin']]) {
    const data = signInitData({ auth_date: Math.floor(Date.now() / 1000), user: { id, first_name: name }, start_param: room.id }, TOKEN);
    console.log(`${name}: http://127.0.0.1:${PORT}/#tgWebAppData=${encodeURIComponent(data)}&tgWebAppVersion=8.0&tgWebAppPlatform=web`);
  }
  // как из чата с ботом: без комнаты — меню уровней и партия с ботом (1001 — владелец)
  const own = signInitData({ auth_date: Math.floor(Date.now() / 1000), user: { id: 1001, first_name: 'Egasi' } }, TOKEN);
  console.log(`Bot bilan chatdan: http://127.0.0.1:${PORT}/?solo#tgWebAppData=${encodeURIComponent(own)}&tgWebAppVersion=8.0&tgWebAppPlatform=web`);
});
