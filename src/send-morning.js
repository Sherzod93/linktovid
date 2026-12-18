// Утреннее пожелание из cron — отдельный процесс, бот для этого не нужен: сообщение уходит через
// Bot API (sendMessage), опрос Telegram не трогается, поэтому с работающим ботом не конфликтует.
//
//   npm run morning                         — во все группы бота, раз в день (повтор за день — пропуск)
//   npm run morning -- --hour 7             — то же, но только если в Ташкенте сейчас 7-й час (для cron: --hour 8 — в 08:00)
//   npm run morning -- --chat <ID> --force  — проверка: в один чат, без учёта «уже отправлено»
//
// cron на сервере (время сервера — Берлин, с переходом на летнее) — см. README, раздел про пожелание.
import 'dotenv/config';
import fs from 'node:fs/promises';
import { Api } from 'grammy';
import { askAi } from './ai.js';
import { sendMorning } from './morning.js';
import { addedChatIds, mailingOff } from './access.js';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (!config.morning) {
  console.log('morning в config.json выключен (null) — ничего не шлю.');
  process.exit(0);
}
if (!process.env.BOT_TOKEN) {
  console.error('Нет BOT_TOKEN в .env');
  process.exit(1);
}

// группы — те же, где работает бот: из config.json и куда его добавил владелец (data/chats.json)
const added = await addedChatIds(new URL('data/chats.json', root));
// группы, где пожелание выключено переключателем на странице управления (data/mailing.json), — мимо
const off = await mailingOff(new URL('data/mailing.json', root), 'morning');
const chats = opt('--chat') ? [Number(opt('--chat'))] : [...new Set([...(config.allowedChatIds ?? []), ...added])].filter((id) => !off.has(id));

if (!chats.length) {
  console.log(`${new Date().toISOString()} ertalabki tilak: пропуск — во всех группах выключено на странице управления`);
  process.exit(0);
}
const api = new Api(process.env.BOT_TOKEN);
await fs.mkdir(new URL('data/', root), { recursive: true });
const result = await sendMorning({
  chats,
  send: (chatId, text) => api.sendMessage(chatId, text),
  write: async (prompt) =>
    config.ai &&
    (await askAi(prompt, { apiKey: process.env.GEMINI_API_KEY, claudeKey: process.env.ANTHROPIC_API_KEY, ...config.ai, tools: [], whole: true })).text, // оборванное пожелание не шлём
  // проверка в один чат не отмечает день — иначе настоящая рассылка в группы бы пропустилась
  stateFile: opt('--chat') ? null : new URL('data/morning.json', root),
  force: args.includes('--force'),
  onlyHour: opt('--hour') === undefined ? null : Number(opt('--hour')),
});

if (result.skipped) console.log(`${new Date().toISOString()} ertalabki tilak: пропуск — ${result.skipped}`);
process.exit(result.failed?.length && !result.sent.length ? 1 : 0);
