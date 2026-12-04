import 'dotenv/config';
import { Bot, InputFile, GrammyError } from 'grammy';
import fs from 'node:fs/promises';
import { registerMafia } from './games/mafia.js';
import { registerDuel } from './games/duel.js';
import { chess } from './games/chess.js';
import { checkers } from './games/checkers.js';
import { registerBura } from './games/bura-game.js';
import { startMiniApp } from './web/miniapp.js';
import { parseMessageLink } from './tg-link.js';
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
bot.command('id', (ctx) => ctx.reply(`Sizning ID: ${ctx.from?.id}\nBu chat ID si: ${ctx.chat.id}`));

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
      await ctx.reply('Tayyor: YouTube yoki Instagram havolasini yuboring — videoni qaytaraman.').catch(() => {});
    } else if (!chatAllowed(chatId)) {
      console.log(`${new Date().toISOString()} чужая группа ${chatId} «${ctx.chat.title}», добавил ${ctx.from.id} — выхожу`);
      await ctx.reply('Bu shaxsiy bot, bu guruhda ishlamaydi.').catch(() => {});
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
  if (ctx.chat.type === 'private') return ctx.reply('Bu shaxsiy bot.');
});

const HELP =
  'Video havolasini yuboring — faylni qaytaraman.\n\n' +
  'Qoʻllab-quvvatlanadi:\n' +
  '• YouTube — video, Shorts\n' +
  '• Instagram — Reels, postlar (karusellar ham)\n\n' +
  `Telegram botlar uchun cheklovi — fayl ${config.maxFileMb} MB gacha, sifat ${config.maxHeight}p gacha.\n\n` +
  'Oʻyinlar:\n' +
  '/chess — shaxmat (guruhda — ikki kishi yoki bot bilan, shaxsiy chatda — bot bilan)\n' +
  '/checkers — shashka (xuddi shunday)\n' +
  '/bura — bura, 2–6 oʻyinchi, botlar ham qoʻshsa boʻladi\n' +
  '/stopbura — burani toʻxtatish\n' +
  '/mafia — mafiya: ovchilar tinch aholiga qarshi (faqat guruhda)\n' +
  '/stopmafia — mafiyani toʻxtatish\n' +
  '/play — Telegram oynasida shaxmat (Mini App): guruhda — ikki kishi, shaxsiy chatda — bot bilan';

bot.command(['start', 'help'], (ctx) => ctx.reply(HELP));

// /del ответом на сообщение бота — бот его удаляет (только владелец).
// /del <ссылка на сообщение> — то же по ссылке, из любого чата, хоть из лички с ботом.
bot.command('del', async (ctx) => {
  if (!owners.has(ctx.from?.id)) return;
  if (ctx.match) {
    const link = parseMessageLink(ctx.match);
    if (!link) return ctx.reply('Havola tushunarsiz. Masalan: /del https://t.me/c/1234567890/42');
    try {
      await ctx.api.deleteMessage(link.chatId, link.messageId);
      await ctx.reply('Oʻchirildi.');
    } catch (e) {
      await ctx.reply(`Oʻchirib boʻlmadi: ${e.description ?? e.message}`);
    }
    return;
  }
  const target = ctx.message.reply_to_message;
  if (!target || target.from?.id !== ctx.me.id) {
    return ctx.reply('/del ni bot xabariga javob qilib yuboring yoki havolasini qoʻshing: /del https://t.me/c/…/…');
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
    return isGroup(ctx) ? undefined : ctx.reply('YouTube yoki Instagram havolasini koʻrmayapman. /help');
  }

  console.log(`${new Date().toISOString()} ${ctx.chat.type} ${ctx.chat.id} от ${ctx.from?.id} ${link.source} ${link.url}`);

  // всё отвечаем ответом на сообщение со ссылкой — в группе видно, к чему видео
  const replyTo = { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } };

  const uid = ctx.from.id;
  if (busy.has(uid)) return ctx.reply('Kuting, oldingi video hali yuklanyapti.', replyTo);
  busy.add(uid);

  const status = await ctx.reply('⏳ Yuklanyapti…', replyTo);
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
    if (!sent) throw new Error(`Fayl ${config.maxFileMb} MB dan katta — Telegram uni yuborishga ruxsat bermaydi.`);
    await ctx.api.deleteMessage(ctx.chat.id, status.message_id).catch(() => {});
  } catch (err) {
    const msg = err instanceof GrammyError ? `Telegram rad etdi: ${err.description}` : err.message;
    console.error(new Date().toISOString(), link.url, msg);
    await ctx.api.editMessageText(ctx.chat.id, status.message_id, '❌ ' + msg).catch(() => ctx.reply('❌ ' + msg, replyTo));
  } finally {
    busy.delete(uid);
    if (result) await cleanup(result.dir);
  }
});

bot.catch((err) => console.error('Ошибка бота:', err.error));

await bot.api.setMyCommands([
  { command: 'chess', description: 'Shaxmat bot bilan' },
  { command: 'checkers', description: 'Shashka bot bilan' },
  { command: 'bura', description: 'Bura botlar bilan' },
  { command: 'stopbura', description: 'Burani toʻxtatish' },
  { command: 'play', description: 'Shaxmat Telegram oynasida (Mini App)' },
  { command: 'help', description: 'Bot nima qila oladi' },
]);
await bot.api.setMyCommands(
  [
    { command: 'mafia', description: 'Mafiya: ovchilar tinch aholiga qarshi' },
    { command: 'chess', description: 'Shaxmat: ikki kishi yoki bot bilan' },
    { command: 'checkers', description: 'Shashka: ikki kishi yoki bot bilan' },
    { command: 'bura', description: 'Bura: 2–6 oʻyinchi, botlar bilan ham' },
    { command: 'stopbura', description: 'Burani toʻxtatish' },
    { command: 'play', description: 'Telegram oynasida oʻyin (Mini App)' },
    { command: 'stopmafia', description: 'Mafiyani toʻxtatish' },
    { command: 'help', description: 'Bot nima qila oladi' },
  ],
  { scope: { type: 'all_group_chats' } },
);
console.log('Бот запущен. Ctrl+C — остановить.');
bot.start({ drop_pending_updates: true });

for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => bot.stop());
