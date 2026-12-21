// Утренние новости из cron — отдельный процесс, как утреннее пожелание: сообщение уходит через
// Bot API, опрос Telegram не трогается, поэтому с работающим ботом не конфликтует.
//
//   npm run news -- --collect               — только прочитать ленты (cron каждый час)
//   npm run news -- --hour 11               — выпуск во все группы бота, если в Ташкенте 11-й час
//                                             и сегодня ещё не отправлен
//   npm run news -- --hour 11 --until 15    — то же с 11:00 до 15:59: не ушёл (лимит Gemini) — повтор в следующий запуск
//   npm run news -- --chat <ID> --force     — проверка: выпуск в один чат, день не отмечается
//   npm run news -- --chat <ID> --edit <N>  — собрать выпуск заново и заменить им текст сообщения N
//                                             (номер — в data/news.log: «<ID> → сообщение N»)
//
// cron на сервере (время сервера — Берлин, с переходом на летнее) — см. README, раздел про новости.
import 'dotenv/config';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Api } from 'grammy';
import { NewsStore, collectNews, publishNews, skipReason, tashkentNow, newsAsk, buildDigest, editDigest } from './news.js';
import { addedChatIds, mailingOff } from './access.js';

const root = new URL('../', import.meta.url);
const config = JSON.parse(await fs.readFile(new URL('config.json', root), 'utf8'));
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const stamp = () => new Date().toISOString();

if (!config.news) {
  console.log('news в config.json выключен (null) — ничего не делаю.');
  process.exit(0);
}

const store = new NewsStore({ file: fileURLToPath(new URL('data/news.json', root)), keepHours: Math.max(48, (config.news.windowHours ?? 24) + 12) });
await store.load();

if (args.includes('--collect')) {
  const added = await collectNews(store, config.news.feeds);
  console.log(`${stamp()} новости: +${added}, всего ${store.items.length}`);
  process.exit(0);
}

// правка отправленного выпуска: тот же сбор, что у выпуска, но вместо отправки — editMessageText
if (opt('--edit')) {
  const chatId = Number(opt('--chat'));
  const messageId = Number(opt('--edit'));
  if (!chatId || !messageId) {
    console.error('Нужно: --chat <ID> --edit <номер сообщения>');
    process.exit(1);
  }
  const c = config.news;
  await collectNews(store, c.feeds);
  const digest = await buildDigest(store, { ask: newsAsk(config, process.env.GEMINI_API_KEY), windowHours: c.windowHours, maxItems: c.maxItems, maxPerTopic: c.maxPerTopic, maxPerSource: c.maxPerSource, telegram: c.telegram, weather: c.weather, rates: c.rates, prayer: c.prayer, dates: c.dates, photo: false });
  if (!digest) {
    console.log(`${stamp()} новости: правка — новостей нет, сообщение не тронуто`);
    process.exit(1);
  }
  await editDigest(new Api(process.env.BOT_TOKEN), chatId, messageId, digest);
  console.log(`${stamp()} новости: сообщение ${messageId} в ${chatId} заменено, ${digest.items.length} шт.`);
  process.exit(0);
}

const force = args.includes('--force');
const why = skipReason(store, { onlyHour: opt('--hour') === undefined ? null : Number(opt('--hour')), untilHour: opt('--until') === undefined ? null : Number(opt('--until')), force });
if (why) {
  console.log(`${stamp()} новости: пропуск — ${why}`);
  process.exit(0);
}
if (!process.env.BOT_TOKEN || !process.env.GEMINI_API_KEY) {
  console.error('Нет BOT_TOKEN или GEMINI_API_KEY в .env');
  process.exit(1);
}

// группы — те же, где работает бот: из config.json и куда его добавил владелец (data/chats.json)
const added = await addedChatIds(new URL('data/chats.json', root));
// группы, где новости выключены переключателем на странице управления (data/mailing.json), — мимо
const off = await mailingOff(new URL('data/mailing.json', root), 'news');
const chatIds = opt('--chat') ? [Number(opt('--chat'))] : (config.news.chatIds ?? [...new Set([...(config.allowedChatIds ?? []), ...added])]).filter((id) => !off.has(id));

if (!chatIds.length) {
  console.log(`${stamp()} новости: пропуск — во всех группах выключены на странице управления`);
  process.exit(0);
}
const { digest, sent, failed } = await publishNews(store, {
  api: new Api(process.env.BOT_TOKEN),
  cfg: config.news,
  chatIds,
  ask: newsAsk(config, process.env.GEMINI_API_KEY),
});
// проверка в один чат день не отмечает — иначе настоящий выпуск бы пропустился;
// новостей по темам нет — день тоже отмечается, следующий запуск ничего нового не найдёт
if (!opt('--chat') && (sent.length || !digest)) {
  store.sentDate = tashkentNow().day;
  await store.save();
}
console.log(`${stamp()} новости: ${digest ? `${digest.items.length} шт., коллаж ${digest.collage ? 'есть' : 'нет'} → ${sent.join(', ') || '—'}` : 'по темам ничего'}${failed.length ? `, не ушло: ${failed.join(', ')}` : ''}`);
process.exit(failed.length && !sent.length ? 1 : 0);
