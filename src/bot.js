import 'dotenv/config';
import { Bot, InputFile, GrammyError } from 'grammy';
import fs from 'node:fs/promises';
import { registerMafia } from './games/mafia.js';
import { registerDuel } from './games/duel.js';
import { chess } from './games/chess.js';
import { checkers } from './games/checkers.js';
import { registerBura } from './games/bura-game.js';
import { startMiniApp } from './web/miniapp.js';
import { config, findLink, download, cleanup, cleanupAll } from './downloader.js';

// видео на диске не храним: каждое удаляется сразу после отправки,
// а остатки от аварийного завершения — при старте
await cleanupAll();

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('Нет BOT_TOKEN: скопируйте .env.example в .env и вставьте токен от @BotFather.');
  process.exit(1);
}

const bot = new Bot(token);
const busy = new Set(); // одна загрузка на пользователя одновременно

const isGroup = (ctx) => ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';

// --- Доступ: личка — только владельцы, группы — из config или куда бота добавил владелец ---
const owners = new Set(config.ownerIds);
const openMode = owners.size === 0; // владелец не задан — бот открыт всем (как раньше)
const CHATS_FILE = new URL('../data/chats.json', import.meta.url);
const allowedChats = new Set(config.allowedChatIds);
const addedChats = new Set(await fs.readFile(CHATS_FILE, 'utf8').then(JSON.parse, () => []));
const chatAllowed = (id) => allowedChats.has(id) || addedChats.has(id);
const saveChats = async () => {
  await fs.mkdir(new URL('../data/', import.meta.url), { recursive: true });
  await fs.writeFile(CHATS_FILE, JSON.stringify([...addedChats]));
};
if (openMode) console.warn('ownerIds в config.json пуст — бот открыт всем. Узнать свой ID: /id');

// /id — до проверки доступа, чтобы владелец мог узнать свой ID
bot.command('id', (ctx) => ctx.reply(`Ваш ID: ${ctx.from?.id}\nID этого чата: ${ctx.chat.id}`));

// бота добавили в группу или убрали из неё
bot.on('my_chat_member', async (ctx) => {
  if (!isGroup(ctx) || openMode) return;
  const status = ctx.myChatMember.new_chat_member.status;
  const chatId = ctx.chat.id;
  if (status === 'member' || status === 'administrator') {
    if (owners.has(ctx.from.id)) {
      if (!chatAllowed(chatId)) {
        addedChats.add(chatId);
        await saveChats();
      }
      console.log(`${new Date().toISOString()} добавлен владельцем в ${chatId} «${ctx.chat.title}»`);
      await ctx.reply('Готово: пришлите ссылку на YouTube или Instagram — верну видео.').catch(() => {});
    } else if (!chatAllowed(chatId)) {
      console.log(`${new Date().toISOString()} чужая группа ${chatId} «${ctx.chat.title}», добавил ${ctx.from.id} — выхожу`);
      await ctx.reply('Это личный бот, в этой группе он не работает.').catch(() => {});
      await ctx.leaveChat().catch(() => {});
    }
  } else if ((status === 'left' || status === 'kicked') && addedChats.delete(chatId)) {
    await saveChats();
  }
});

bot.use(async (ctx, next) => {
  if (openMode || !ctx.chat) return next();
  if (isGroup(ctx)) {
    if (chatAllowed(ctx.chat.id)) return next();
    // попали в группу мимо my_chat_member (например, добавили до этой проверки) — уходим
    console.log(`${new Date().toISOString()} сообщение из чужой группы ${ctx.chat.id} — выхожу`);
    return ctx.leaveChat().catch(() => {});
  }
  if (ctx.chat.type === 'private' && owners.has(ctx.from?.id)) return next();
  if (ctx.chat.type === 'private') return ctx.reply('Это личный бот.');
});

const HELP =
  'Пришлите ссылку на видео — верну файл.\n\n' +
  'Поддерживается:\n' +
  '• YouTube — видео, Shorts\n' +
  '• Instagram — Reels, посты (в т.ч. карусели)\n\n' +
  `Лимит Telegram для ботов — ${config.maxFileMb} МБ на файл, качество до ${config.maxHeight}p.\n\n` +
  'Игры в группе:\n' +
  '/mafia — мафия: охотники против мирных\n' +
  '/chess — шахматы на двоих\n' +
  '/checkers — шашки на двоих\n' +
  '/bura — бура на 2–6 игроков\n' +
  '/stopbura — остановить буру\n' +
  '/play — игра в окне Telegram (Mini App)\n' +
  '/stopmafia — остановить мафию';

bot.command(['start', 'help'], (ctx) => ctx.reply(HELP));

// /del ответом на сообщение бота — бот его удаляет (только владелец)
bot.command('del', async (ctx) => {
  if (!owners.has(ctx.from?.id)) return;
  const target = ctx.message.reply_to_message;
  if (!target || target.from?.id !== ctx.me.id) {
    return ctx.reply('/del ni bot xabariga javob qilib yuboring.');
  }
  await ctx.api.deleteMessage(ctx.chat.id, target.message_id).catch((e) => ctx.reply(`Oʻchirib boʻlmadi: ${e.description ?? e.message}`));
  await ctx.deleteMessage().catch(() => {}); // свою команду бот удалит, только если он админ группы
});

// игры — до обработчика ссылок, чтобы команды не ушли туда
const isOwner = (id) => owners.has(id);
registerMafia(bot, { isOwner });
registerDuel(bot, { cmd: 'chess', prefix: 'ch', engine: chess, isOwner });
registerDuel(bot, { cmd: 'checkers', prefix: 'ck', engine: checkers, isOwner });
registerBura(bot, { isOwner });
startMiniApp(bot, { config, isOwner });

bot.on('message:text', async (ctx) => {
  const link = findLink(ctx.message.text);
  if (!link) {
    // в группе обычная переписка — не наше дело
    return isGroup(ctx) ? undefined : ctx.reply('Не вижу ссылки на YouTube или Instagram. /help');
  }

  console.log(`${new Date().toISOString()} ${ctx.chat.type} ${ctx.chat.id} от ${ctx.from?.id} ${link.source} ${link.url}`);

  // всё отвечаем ответом на сообщение со ссылкой — в группе видно, к чему видео
  const replyTo = { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } };

  const uid = ctx.from.id;
  if (busy.has(uid)) return ctx.reply('Подождите, предыдущее видео ещё качается.', replyTo);
  busy.add(uid);

  const status = await ctx.reply('⏳ Скачиваю…', replyTo);
  await ctx.replyWithChatAction('upload_video').catch(() => {});

  let result;
  try {
    result = await download(link);
    let sent = 0;
    for (const f of result.files) {
      if (f.sizeMb > config.maxFileMb) continue;
      const file = new InputFile(f.path);
      const extra = { ...replyTo };
      if (f.kind === 'video') {
        await ctx.replyWithVideo(file, { ...extra, supports_streaming: true });
      } else {
        await ctx.replyWithPhoto(file, extra);
      }
      sent++;
    }
    if (!sent) throw new Error(`Файл больше ${config.maxFileMb} МБ — Telegram не даст его отправить.`);
    await ctx.api.deleteMessage(ctx.chat.id, status.message_id).catch(() => {});
  } catch (err) {
    const msg = err instanceof GrammyError ? `Telegram отказал: ${err.description}` : err.message;
    console.error(new Date().toISOString(), link.url, msg);
    await ctx.api.editMessageText(ctx.chat.id, status.message_id, '❌ ' + msg).catch(() => ctx.reply('❌ ' + msg, replyTo));
  } finally {
    busy.delete(uid);
    if (result) await cleanup(result.dir);
  }
});

bot.catch((err) => console.error('Ошибка бота:', err.error));

await bot.api.setMyCommands([{ command: 'help', description: 'Что умеет бот' }]);
await bot.api.setMyCommands(
  [
    { command: 'mafia', description: 'Мафия: охотники против мирных' },
    { command: 'chess', description: 'Шахматы на двоих' },
    { command: 'checkers', description: 'Шашки на двоих' },
    { command: 'bura', description: 'Бура на 2–6 игроков' },
    { command: 'stopbura', description: 'Остановить буру' },
    { command: 'play', description: 'Игра в окне Telegram (Mini App)' },
    { command: 'stopmafia', description: 'Остановить мафию' },
    { command: 'help', description: 'Что умеет бот' },
  ],
  { scope: { type: 'all_group_chats' } },
);
console.log('Бот запущен. Ctrl+C — остановить.');
bot.start({ drop_pending_updates: true });

for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => bot.stop());
