// Проверка Mini App в браузере без Telegram: npm run dev:web
// Поднимает веб-сервер с тестовым токеном (не настоящим), заводит по комнате каждой игры
// и печатает ссылки — за двух игроков и зрителя, плюс ссылку «как из чата с ботом».
// initData подписаны тестовым токеном, как это делает Telegram. 1001 — владелец бота.
import { createWebServer } from './server.js';
import { createRoom, GAMES } from './rooms.js';
import { signInitData } from './auth.js';
import { Access } from '../access.js';
import { setQuizSource } from './adapters.js';
import { quizSource } from '../games/quiz-ai.js';

const TOKEN = '123456:dev-token-not-real';

// вопросы «Millioner»: с GEMINI_API_KEY (node --env-file=.env) — настоящие от ИИ, без него — выдуманные
const fakeQuestions = () =>
  Array.from({ length: 15 }, (_, i) => ({
    q: `${i + 1}-savol: ${i + 2} + ${i + 3} nechaga teng?`,
    options: [String(2 * i + 5), String(2 * i + 4), String(2 * i + 6), String(2 * i + 7)],
    correct: 0,
    note: 'Oddiy qoʻshish.',
  }));
setQuizSource(
  process.env.GEMINI_API_KEY
    ? quizSource({ ai: { models: ['gemini-3.5-flash', 'gemini-3.1-flash-lite'] } }, process.env.GEMINI_API_KEY)
    : async () => (await new Promise((r) => setTimeout(r, 1500)), fakeQuestions()),
);
const PORT = 3100;

// страница управления — на выдуманных группах и людях, без файлов
const access = new Access({ dir: null, configChats: [-1001000000001], owners: [1001] });
await access.allowChat(-1001000000002, 'Futbol muxlislari');
await access.allowUser(2002, 'Aziz Karimov');
await access.reject('chat', -1001000000003, { title: 'Begona guruh', by: 'Sardor (@sardor)' });
await access.reject('user', 2003, { title: 'Dilnoza' });
const admin = {
  list: async () => access.list(),
  async act({ action, kind, id, name, what, on }) {
    id = Number(id);
    if (action === 'mailing') return (await access.setMailing(id, what, on), null);
    if (action === 'allow') return kind === 'chat' ? (await access.allowChat(id, null), null) : (await access.allowUser(id, name ?? null), null);
    if (action === 'deny') return (kind === 'chat' ? await access.denyChat(id) : await access.denyUser(id)) ? null : 'Olib tashlab boʻlmaydi.';
    if (action === 'forget') return (await access.forget(kind, id), null);
    return 'Notoʻgʻri soʻrov.';
  },
};
const server = createWebServer({ botToken: TOKEN, isOwner: (id) => id === 1001, checkMember: async () => true, admin });
const link = (user, startParam, tag, page = '') => {
  const data = signInitData({ auth_date: Math.floor(Date.now() / 1000), user, ...(startParam ? { start_param: startParam } : {}) }, TOKEN);
  // ?tag — чтобы браузер перезагружал страницу при смене ссылки (меняется не только #)
  return `http://127.0.0.1:${PORT}/${page}?${tag}#tgWebAppData=${encodeURIComponent(data)}&tgWebAppVersion=8.0&tgWebAppPlatform=web`;
};

server.listen(PORT, '127.0.0.1', () => {
  for (const game of Object.keys(GAMES)) {
    const room = createRoom({ game, chatId: -1 });
    for (const [id, name] of [[1001, 'Oʻyinchi Bir'], [1002, 'Oʻyinchi Ikki'], [1003, 'Tomoshabin']]) {
      console.log(`${game} — ${name}: ${link({ id, first_name: name }, room.id, `${game}-${id}`)}`);
    }
  }
  console.log(`Bot bilan chatdan: ${link({ id: 1001, first_name: 'Egasi' }, null, 'solo')}`);
  console.log(`Boshqaruv (/admin): ${link({ id: 1001, first_name: 'Egasi' }, null, 'admin', 'admin.html')}`);
});
