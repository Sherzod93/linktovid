import 'dotenv/config';
import { Bot, InputFile, GrammyError, InlineKeyboard } from 'grammy';
import fs from 'node:fs/promises';
import { startMiniApp } from './web/miniapp.js';
import { Access } from './access.js';
import { Replies, deliverParts } from './replies.js';
import { parseMessageLink, parseChatId } from './tg-link.js';
import { isRussian, translate } from './translate.js';
import { askAi, AiError, splitMessage } from './ai.js';
import { AI_TOOLS, runAiAction } from './ai-actions.js';
import { ChatHistory, refreshPolls } from './history.js';
import { loadUsage, formatUsage } from './gemini-usage.js';
import { NewsStore, newsAsk, newsOnRequest, sendDigest, NEWS_TOOL } from './news.js';
import { fileURLToPath } from 'node:url';
import { config, findLink, download, cleanup, cleanupAll } from './downloader.js';
import { morningPrompt, fallbackWish } from './morning.js';
import { transcribe, sttReady } from './transcribe.js';
import { youtubeWatch } from './youtube-check.js';
import { balance, enough } from './vidkraken.js';
import { Birthdays, parseBirthday, formatBirthday, congratulate, birthdayPrompt, fallbackBirthday } from './birthdays.js';
import { esc } from './games/util.js';
import { LiveLocation } from './live-location.js';
import path from 'node:path';
import crypto from 'node:crypto';

// видео на диске не храним: каждое удаляется сразу после отправки,
// а остатки от аварийного завершения — при старте
await cleanupAll();

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('Нет BOT_TOKEN: скопируйте .env.example в .env и вставьте токен от @BotFather.');
  process.exit(1);
}

const bot = new Bot(token);
// Видео одного человека качаются по очереди, по одному: несколько ссылок подряд не отклоняются, а ждут
// (владелец, 21.12.2026 — раньше на вторую ссылку бот отвечал «Kuting, oldingi video…» и не качал её)
const queues = new Map(); // id → { tail: Promise, size }
const MAX_QUEUE = 10;

const isGroup = (ctx) => ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';

// --- Доступ: группы — из config или разрешённые владельцем; личка — владельцы и разрешённые люди.
// Всё, кроме config.json, владелец меняет на странице управления (/admin) или командами ниже.
const owners = new Set(config.ownerIds);
const openMode = owners.size === 0; // владелец не задан — бот открыт всем (как раньше)
const access = new Access({ dir: new URL('../data/', import.meta.url), configChats: config.allowedChatIds, owners: config.ownerIds });
await access.load();
const chatAllowed = (id) => access.chatAllowed(id);
const birthdays = new Birthdays({ file: fileURLToPath(new URL('../data/birthdays.json', import.meta.url)) });
await birthdays.load();
// кто-то без доступа добавил бота в группу или написал ему — владельцу в личку, с ID и кнопкой
// страницы управления (один раз на группу или человека, пока владелец не решит)
const notifyOwners = async (text) => {
  const kb = config.web?.url ? new InlineKeyboard().webApp('⚙️ Boshqaruv', `${config.web.url}/admin.html`) : undefined;
  for (const id of owners) await bot.api.sendMessage(id, text, { reply_markup: kb }).catch(() => {});
};
const userName = (u) => [u?.first_name, u?.last_name].filter(Boolean).join(' ') + (u?.username ? ` (@${u.username})` : '');
if (openMode) console.warn('ownerIds в config.json пуст — бот открыт всем. Узнать свой ID: /id');

// grammY без runner обрабатывает обновления строго по одному: пока бот 5–90 с отвечает на /ai,
// переводит или качает чужое видео, следующая ссылка стоит в очереди. Обработку запускаем и не
// ждём — следующее сообщение берётся сразу. Ошибки ловим здесь: bot.catch их уже не увидит.
// Одна загрузка на человека по-прежнему держится очередью queues.
bot.use((ctx, next) => {
  next().catch((err) => console.error(new Date().toISOString(), 'Ошибка бота:', err?.error ?? err));
});

// /id — до проверки доступа, чтобы владелец мог узнать свой ID
bot.command('id', (ctx) => ctx.reply(`Sizning ID: ${ctx.from?.id}\nBu chat ID si: ${ctx.chat.id}`));

// бота добавили в группу или убрали из неё
bot.on('my_chat_member', async (ctx) => {
  if (!isGroup(ctx) || openMode) return;
  const status = ctx.myChatMember.new_chat_member.status;
  const chatId = ctx.chat.id;
  if (status === 'member' || status === 'administrator') {
    if (owners.has(ctx.from.id)) {
      await access.allowChat(chatId, ctx.chat.title);
      console.log(`${new Date().toISOString()} добавлен владельцем в ${chatId} «${ctx.chat.title}»`);
      await ctx.reply('Tayyor: YouTube yoki Instagram havolasini yuboring — videoni qaytaraman.').catch(() => {});
    } else if (!chatAllowed(chatId)) {
      console.log(`${new Date().toISOString()} чужая группа ${chatId} «${ctx.chat.title}», добавил ${ctx.from.id} — выхожу`);
      if (await access.reject('chat', chatId, { title: ctx.chat.title, by: userName(ctx.from) }))
        await notifyOwners(`🚪 Botni guruhga qoʻshishdi, ruxsat yoʻq — bot chiqib ketdi.\nGuruh: ${ctx.chat.title}\nGuruh ID: ${chatId}\nQoʻshgan: ${userName(ctx.from)} (ID ${ctx.from.id})\n\nRuxsat berish — «Boshqaruv» sahifasida.`);
      await ctx.reply(`Bu shaxsiy bot, bu guruhda ishlamaydi.\nGuruh ID: ${chatId} — ruxsat uchun bot egasiga yuboring.`).catch(() => {});
      await ctx.leaveChat().catch(() => {});
    } else {
      await access.allowChat(chatId, ctx.chat.title); // название группы — для страницы управления
    }
  } else if (status === 'left' || status === 'kicked') {
    // бота убрали из группы — разрешение снимается (кроме групп из config.json)
    if (await access.denyChat(chatId)) console.log(`${new Date().toISOString()} бота убрали из ${chatId} «${ctx.chat.title}»`);
  }
});

bot.use(async (ctx, next) => {
  if (openMode || !ctx.chat) return next();
  if (isGroup(ctx)) {
    if (chatAllowed(ctx.chat.id)) return next();
    // попали в группу мимо my_chat_member (например, добавили до этой проверки) — уходим
    console.log(`${new Date().toISOString()} сообщение из чужой группы ${ctx.chat.id} — выхожу`);
    if (await access.reject('chat', ctx.chat.id, { title: ctx.chat.title, by: userName(ctx.from) }))
      await notifyOwners(`🚪 Ruxsatsiz guruhdan xabar keldi — bot chiqib ketdi.\nGuruh: ${ctx.chat.title}\nGuruh ID: ${ctx.chat.id}\n\nRuxsat berish — «Boshqaruv» sahifasida.`);
    return ctx.leaveChat().catch(() => {});
  }
  if (ctx.chat.type === 'private' && access.userAllowed(ctx.from?.id)) return next();
  if (ctx.chat.type === 'private') {
    if (await access.reject('user', ctx.from.id, { title: userName(ctx.from) }))
      await notifyOwners(`👤 Botga yozishdi, ruxsat yoʻq.\nKim: ${userName(ctx.from)}\nID: ${ctx.from.id}\n\nRuxsat berish — «Boshqaruv» sahifasida.`);
    return ctx.reply(`Bu shaxsiy bot.\nSizning ID: ${ctx.from.id} — ruxsat uchun bot egasiga yuboring.`);
  }
});

// переписка группы за сегодня — для /ai (config.ai.chatHistory); пишется до всех обработчиков
const history = new ChatHistory({ file: new URL('../data/history.json', import.meta.url), maxChars: config.ai?.historyMaxChars, maxRows: config.ai?.historyMaxRows, days: config.ai?.historyDays });
await fs.mkdir(new URL('../data/', import.meta.url), { recursive: true });
await history.load();
bot.use((ctx, next) => {
  const msg = ctx.message ?? ctx.editedMessage;
  if (msg && isGroup(ctx) && config.ai?.chatHistory) history.record(msg);
  // кто пишет в группе — того в ней и поздравлять с днём рождения
  if (ctx.message && isGroup(ctx) && ctx.from && !ctx.from.is_bot && chatAllowed(ctx.chat.id)) birthdays.seen(ctx.chat.id, ctx.from.id, plainName(ctx.from));
  return next();
});

// Голосовые, аудио, видео и кружки → текст своими силами (src/transcribe.js, config.stt), без ИИ:
// в группе — сразу, в историю переписки (/ai видит, что сказали); ответ /ai на такое сообщение — тоже по тексту.
const stt = config.stt && (await sttReady(config.stt)) ? config.stt : null;
const saidCache = new Map(); // `${chat}:${message}` → текст (личка и ответы /ai; в группе он ещё и в истории)
const mediaOf = (msg) => {
  const f = msg?.voice ?? msg?.audio ?? msg?.video ?? msg?.video_note ?? (/^(audio|video)\//.test(msg?.document?.mime_type ?? '') ? msg.document : null);
  return f && { file: f, kind: msg.voice ? 'ovozli xabar' : msg.video_note ? 'video xabar' : msg.audio || f.mime_type?.startsWith('audio/') ? 'audio' : 'video' };
};
async function mediaText(chatId, msg) {
  const key = `${chatId}:${msg.message_id}`;
  if (saidCache.has(key)) return saidCache.get(key);
  const m = mediaOf(msg);
  if (!stt || !m) return null;
  // Bot API отдаёт боту файлы до 20 МБ
  if ((m.file.file_size ?? 0) > (stt.maxMb ?? 20) * 1024 * 1024) return null;
  const file = await bot.api.getFile(m.file.file_id);
  const dir = path.resolve(fileURLToPath(new URL('../', import.meta.url)), config.tempDir);
  const tmp = path.join(dir, `stt-${crypto.randomUUID()}${path.extname(file.file_path ?? '')}`);
  try {
    const res = await fetch(`https://api.telegram.org/file/bot${bot.token}/${file.file_path}`, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`файл: HTTP ${res.status}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(tmp, Buffer.from(await res.arrayBuffer()));
    const t0 = Date.now();
    const r = await transcribe(tmp, stt);
    console.log(`${new Date().toISOString()} речь ${chatId}/${msg.message_id}: ${m.kind} ${r.duration} с, ${r.lang}, ${r.text.length} знаков за ${((Date.now() - t0) / 1000).toFixed(1)} с`);
    const text = r.text.trim() || null;
    saidCache.set(key, text);
    if (saidCache.size > 300) saidCache.delete(saidCache.keys().next().value);
    return text;
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
bot.use((ctx, next) => {
  const msg = ctx.message;
  if (stt && stt.auto !== false && msg && isGroup(ctx) && config.ai?.chatHistory && mediaOf(msg)) {
    mediaText(ctx.chat.id, msg)
      .then((text) => text && history.setSaid(ctx.chat.id, msg.message_id, text))
      .catch((e) => console.error(new Date().toISOString(), `речь ${ctx.chat.id}/${msg.message_id}:`, e.description ?? e.message));
  }
  return next();
});

const HELP =
  'Video havolasini yuboring — faylni qaytaraman.\n\n' +
  'Qoʻllab-quvvatlanadi:\n' +
  '• YouTube — video, Shorts\n' +
  '• Instagram — Reels, postlar (karusellar ham)\n\n' +
  `Telegram botlar uchun cheklovi — fayl ${config.maxFileMb} MB gacha, sifat ${config.maxHeight}p gacha. ` +
  `Kattaroq videolarni (${config.maxSourceMb} MB gacha) oʻzim siqib yuboraman.\n\n` +
  'Sunʼiy intellektga savol: /ai savolingiz — yoki xabarga javob qilib /ai. ' +
  'Bot javobiga javob yozsangiz, suhbat davom etadi.\n\n' +
  'Oʻyinlar Telegram oynasida (Mini App) — guruhda odamlar bilan, shaxsiy chatda bot bilan:\n' +
  '/mafia — mafiya: ovchilar oddiy oʻyinchilarga qarshi, 4–20 kishi\n' +
  '/chess — shaxmat\n' +
  '/checkers — shashka\n' +
  '/bura — bura, 2–6 oʻyinchi, botlar ham qoʻshsa boʻladi\n' +
  '/chess blitz, /chess rapid, /chess bullet — shaxmat soat bilan\n' +
  '/millioner — 15 savollik viktorina (guruhda — bir necha kishi bilan), savollarni sunʼiy intellekt tuzadi\n' +
  '/bowling — bouling, 1–6 kishi navbat bilan, 10 freym\n' +
  '/billiards — bilyard, ikki kishi yoki bot bilan: kim koʻp shar tushirsa, yutadi\n' +
  '/play — oʻyinni tanlash\n\n' +
  'Tugʻilgan kuningizni yozing — shu kuni guruhda tabriklayman: /birthday 15.03';

bot.command(['start', 'help'], (ctx) => ctx.reply(HELP));

// /birthday 15.03 — свой день рождения (поздравление в группах, src/birthdays.js); без даты — что записано;
// /birthday off — стереть. Владелец ответом на сообщение человека записывает дату ему.
const plainName = (u) => [u?.first_name, u?.last_name].filter(Boolean).join(' ') || 'Doʻstimiz';
const tgBirthday = async (id) => {
  const b = (await bot.api.getChat(id)).birthdate;
  return b ? { day: b.day, month: b.month } : null;
};
bot.command(['birthday', 'tugilgankun'], async (ctx) => {
  const arg = ctx.match.trim();
  const target = owners.has(ctx.from?.id) && ctx.message.reply_to_message?.from && !ctx.message.reply_to_message.from.is_bot ? ctx.message.reply_to_message.from : ctx.from;
  const whose = target.id === ctx.from.id ? 'Tugʻilgan kuningiz' : `${plainName(target)}ning tugʻilgan kuni`;
  const replyTo = { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } };
  if (isGroup(ctx)) birthdays.seen(ctx.chat.id, target.id, plainName(target));
  if (/^(off|oʻchir|o'chir|ochir|yoʻq|stop)$/i.test(arg)) {
    await birthdays.remove(target.id);
    return ctx.reply(`${whose} oʻchirildi.`, replyTo);
  }
  if (!arg) {
    const own = birthdays.get(target.id);
    const tg = own ? null : await tgBirthday(target.id).catch(() => null);
    if (own) return ctx.reply(`${whose}: ${formatBirthday(own)}. Oʻzgartirish: /birthday 20.04, oʻchirish: /birthday off`, replyTo);
    if (tg) return ctx.reply(`${whose} Telegram profilidan olindi: ${formatBirthday(tg)}. Shu kuni guruhda tabriklayman.`, replyTo);
    return ctx.reply('Tugʻilgan kuningizni kun.oy koʻrinishida yozing, masalan: /birthday 15.03 — shu kuni guruhda tabriklayman.', replyTo);
  }
  const b = parseBirthday(arg);
  if (!b) return ctx.reply('Sanani tushunmadim. Masalan: /birthday 15.03 (kun.oy).', replyTo);
  await birthdays.set(target.id, plainName(target), b);
  console.log(`${new Date().toISOString()} день рождения ${target.id} — ${formatBirthday(b)} (записал ${ctx.from.id})`);
  return ctx.reply(`🎂 ${whose} yozib qoʻyildi: ${formatBirthday(b)}. Shu kuni guruhda tabriklayman!`, replyTo);
});

// Доступ групп — только владелец и только в личке с ботом:
//   /allow <ID группы> — разрешить группу заранее: потом бота туда может добавить кто угодно
//   /deny <ID группы>  — запретить, бот выходит из группы
//   /chats             — список разрешённых групп
// Разрешённые так группы лежат в data/chats.json, рядом с теми, куда бота добавил сам владелец.
const ownerPrivate = (ctx) => ctx.chat?.type === 'private' && owners.has(ctx.from?.id);
const chatName = async (id) => {
  const chat = await bot.api.getChat(id).catch(() => null);
  return chat?.title ? `${id} «${chat.title}»` : `${id}`;
};

bot.command('allow', async (ctx) => {
  if (!ownerPrivate(ctx)) return;
  const id = parseChatId(ctx.match);
  if (id === null) return ctx.reply('Guruh ID sini yozing. Masalan: /allow -1001234567890\nID ni guruhda /id buyrugʻi koʻrsatadi.');
  if (chatAllowed(id)) return ctx.reply(`${await chatName(id)} — allaqachon ruxsat berilgan.`);
  await access.allowChat(id, (await bot.api.getChat(id).catch(() => null))?.title ?? null);
  console.log(`${new Date().toISOString()} владелец разрешил группу ${id}`);
  await ctx.reply(`Ruxsat berildi: ${await chatName(id)}. Endi botni bu guruhga istalgan kishi qoʻsha oladi.`);
});

bot.command('deny', async (ctx) => {
  if (!ownerPrivate(ctx)) return;
  const id = parseChatId(ctx.match);
  if (id === null) return ctx.reply('Guruh ID sini yozing. Masalan: /deny -1001234567890');
  if (access.configChats.has(id)) return ctx.reply(`${id} config.json da yozilgan — uni faqat oʻsha fayldan olib tashlash mumkin.`);
  if (!access.chats.has(id)) return ctx.reply(`${id} — ruxsat berilganlar roʻyxatida yoʻq.`);
  const name = await chatName(id);
  await access.denyChat(id);
  const left = await bot.api.leaveChat(id).then(() => true, () => false);
  console.log(`${new Date().toISOString()} владелец запретил группу ${id}${left ? ', бот вышел' : ''}`);
  await ctx.reply(`Ruxsat olib tashlandi: ${name}.${left ? ' Bot guruhdan chiqdi.' : ''}`);
});

bot.command('chats', async (ctx) => {
  if (!ownerPrivate(ctx)) return;
  const ids = access.list().chats.map((c) => c.id);
  if (!ids.length) return ctx.reply('Ruxsat berilgan guruhlar yoʻq. Qoʻshish: /allow <guruh ID>');
  const lines = await Promise.all(ids.map(async (id) => `• ${await chatName(id)}${access.configChats.has(id) ? ' (config.json)' : ''}`));
  await ctx.reply(`Ruxsat berilgan guruhlar:\n${lines.join('\n')}`);
});

// Отказ Telegram в удалении → понятная причина. Бот-участник (не админ) удаляет только свои
// сообщения и только за 48 часов; чужие — только админ с правом «Удалять сообщения».
async function delError(ctx, chatId, e) {
  const raw = e.description ?? e.message;
  if (/message to delete not found/i.test(raw)) return 'xabar topilmadi — allaqachon oʻchirilgan yoki havola notoʻgʻri.';
  if (/chat not found/i.test(raw)) return 'bot bu guruhda yoʻq yoki havola notoʻgʻri.';
  if (!/can't be deleted|not enough rights/i.test(raw)) return raw;
  const me = await ctx.api.getChatMember(chatId, ctx.me.id).catch(() => null);
  if (me?.status === 'administrator' && !me.can_delete_messages)
    return 'botda «Xabarlarni oʻchirish» huquqi yoʻq — guruh sozlamalarida bering.';
  if (me?.status === 'administrator') return 'Telegram ruxsat bermadi (guruh egasining xabarini bot oʻchira olmaydi).';
  return 'bot guruhda admin emas — faqat oʻz xabarlarini va faqat 48 soat ichida oʻchira oladi. ' +
    'Boshqalarning xabarini oʻchirish uchun botni admin qilib, «Xabarlarni oʻchirish» huquqini bering.';
}

// /del ответом на сообщение бота — бот его удаляет (только владелец).
// /del <ссылка на сообщение> — то же по ссылке, из любого чата, хоть из лички с ботом. /delete — то же самое.
bot.command(['del', 'delete'], async (ctx) => {
  if (!owners.has(ctx.from?.id)) return;
  if (ctx.match) {
    const link = parseMessageLink(ctx.match);
    if (!link) return ctx.reply('Havola tushunarsiz. Masalan: /del https://t.me/c/1234567890/42');
    try {
      await ctx.api.deleteMessage(link.chatId, link.messageId);
      console.log(`${new Date().toISOString()} /del ${link.chatId}/${link.messageId} — удалено`);
      await ctx.reply('Oʻchirildi.');
    } catch (e) {
      console.error(`${new Date().toISOString()} /del ${link.chatId}/${link.messageId}: ${e.description ?? e.message}`);
      await ctx.reply(`Oʻchirib boʻlmadi: ${await delError(ctx, link.chatId, e)}`);
    }
    return;
  }
  const target = ctx.message.reply_to_message;
  if (!target || target.from?.id !== ctx.me.id) {
    return ctx.reply('/del ni bot xabariga javob qilib yuboring yoki havolasini qoʻshing: /del https://t.me/c/…/…');
  }
  await ctx.api
    .deleteMessage(ctx.chat.id, target.message_id)
    .catch(async (e) => ctx.reply(`Oʻchirib boʻlmadi: ${await delError(ctx, ctx.chat.id, e)}`));
  await ctx.deleteMessage().catch(() => {}); // свою команду бот удалит, только если он админ группы
});

// Вопросы к ИИ (Gemini, запасной — Claude): /ai <вопрос>, или /ai ответом на сообщение — вопрос о нём,
// или ответ на ответ бота — продолжение разговора. Настройка ai в config.json, null выключает.
const aiKey = process.env.GEMINI_API_KEY;
const claudeKey = process.env.ANTHROPIC_API_KEY;
const aiAnswers = new Map(); // `${chat}:${message}` → { question, answer } — для продолжения разговора
const aiLastAsk = new Map(); // id пользователя → время прошлого вопроса, для cooldownSec
const aiBusy = new Set();

// Ответы бота на сообщения людей — чтобы, когда человек правит своё сообщение, бот поправил свой ответ
// (src/replies.js). Только в памяти: после перезапуска старые правки бот не отслеживает.
const botReplies = new Replies();
const remember = (chatId, msgId, rec) => botReplies.set(chatId, msgId, rec);
const deliver = (ctx, parts, old, extra) => deliverParts(ctx.api, ctx.chat.id, parts, old, extra);

// ask(текст) — как из (исправленного) текста человека снова получить вопрос; edit — прежний ответ бота
async function answerAi(ctx, question, context = [], { ask = (t) => ({ question: t }), edit = null } = {}) {
  const msg = ctx.message ?? ctx.editedMessage;
  const replyTo = { reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } };
  if (!config.ai) return;
  if (!aiKey && !(claudeKey && config.ai.claude)) return ctx.reply('Savol-javob hali sozlanmagan (GEMINI_API_KEY yoʻq).', replyTo);
  const uid = ctx.from.id;
  if (aiBusy.has(uid)) return ctx.reply('Kuting, oldingi savolingizga javob tayyorlanyapti.', replyTo);
  const wait = ((aiLastAsk.get(uid) ?? 0) + config.ai.cooldownSec * 1000 - Date.now()) / 1000;
  if (wait > 0 && !owners.has(uid)) return ctx.reply(`Keyingi savolni ${Math.ceil(wait)} soniyadan keyin bering.`, replyTo);

  aiBusy.add(uid);
  aiLastAsk.set(uid, Date.now());
  await ctx.replyWithChatAction('typing').catch(() => {});
  try {
    let chatLog = '';
    if (isGroup(ctx) && config.ai.chatHistory) {
      await refreshPolls(ctx.api, history, ctx.chat.id, config.ai.pollPeekChatId ?? config.ownerIds[0]);
      chatLog = history.recentText(ctx.chat.id);
    }
    const tools = config.ai.actions ? [...AI_TOOLS, ...(config.news ? [NEWS_TOOL] : [])] : [];
    const { text: answer, calls, model } = await askAi(question.slice(0, config.ai.maxQuestionChars), { apiKey: aiKey, claudeKey, ...config.ai, context, chatLog, tools });
    console.log(`${new Date().toISOString()} ИИ ${ctx.chat.id} от ${uid} (${model}): вопрос ${question.length} зн., переписка ${chatLog.length} зн., ответ ${answer?.length ?? 0} зн.${calls.length ? `, действия: ${calls.map((c) => c.name).join(', ')}` : ''}`);
    // правка без текста в ответе (только действие) — прежний ответ остаётся
    const ids = answer || !edit ? await deliver(ctx, answer ? splitMessage(answer) : [], edit?.ids, replyTo) : edit.ids;
    if (ids.length) {
      remember(ctx.chat.id, msg.message_id, { kind: 'ai', ids, ask });
      aiAnswers.set(`${ctx.chat.id}:${ids.at(-1)}`, { question, answer });
      if (aiAnswers.size > 1000) aiAnswers.delete(aiAnswers.keys().next().value);
    }
    // действия (опрос, место, новости) при правке не повторяем — иначе пришли бы второй раз
    for (const call of edit ? [] : calls.slice(0, 3)) {
      try {
        if (call.name === 'send_news') {
          await sendNewsRequest(ctx, { topics: call.args?.topics ?? [], wish: call.args?.wish ?? '' });
          continue;
        }
        const done = await runAiAction(ctx.api, ctx.chat.id, call, replyTo);
        // опрос, созданный ботом, — в переписку от имени попросившего: /ai потом видит его итоги
        if (done?.poll && isGroup(ctx) && config.ai.chatHistory) {
          const who = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ');
          history.record({ ...done, chat: ctx.chat, from: { first_name: `${who} (bot orqali)` } });
        }
      } catch (e) {
        console.error(new Date().toISOString(), `ИИ действие ${call.name}:`, e.description ?? e.message);
        await ctx.reply(`❌ ${e.description ? `Telegram rad etdi: ${e.description}` : e.message}`, replyTo).catch(() => {});
      }
    }
  } catch (e) {
    console.error(new Date().toISOString(), 'ИИ:', e.message);
    const ids = await deliver(ctx, [`❌ ${e instanceof AiError ? e.message : 'Javob olib boʻlmadi.'}`], edit?.ids, replyTo).catch(() => []);
    // ошибку тоже помним: человек исправит вопрос — ошибка сменится ответом
    if (ids.length) remember(ctx.chat.id, msg.message_id, { kind: 'ai', ids, ask });
  } finally {
    aiBusy.delete(uid);
  }
}

// /limit — сколько запросов и токенов Gemini ушло за сутки Google и сколько осталось (если лимит известен)
bot.command('limit', async (ctx) => {
  const models = [...new Set([...(config.ai?.models ?? []), ...(config.news?.models ?? [])])];
  await ctx.reply(formatUsage(await loadUsage(), models), { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } });
});

bot.command('ai', async (ctx) => {
  const replied = ctx.message.reply_to_message;
  let about = replied?.text ?? replied?.caption ?? '';
  const ask = ctx.match.trim();
  // ответ на голосовое, аудио или видео — по его расшифровке (из истории или распознаём сейчас)
  const media = mediaOf(replied);
  if (media && stt) {
    await ctx.replyWithChatAction('typing').catch(() => {});
    const said = history.said(ctx.chat.id, replied.message_id) ?? (await mediaText(ctx.chat.id, replied).catch((e) => {
      console.error(new Date().toISOString(), 'речь для /ai:', e.description ?? e.message);
      return null;
    }));
    if (said) about = [about, `[${media.kind}da aytilgani:] «${said}»`].filter(Boolean).join('\n\n');
    else if (!about) return ctx.reply('Bu xabardagi nutqni oʻqib boʻlmadi (fayl 20 MB dan katta yoki ovoz yoʻq).', { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } });
  }
  const build = (a) => ({ question: a && about ? `${about}\n\n${a}` : a || (media && about ? `${about}\n\nShu xabarda nima deyilganini qisqacha aytib ber.` : about) });
  const { question } = build(ask);
  if (!question) return askAiQuestion(ctx);
  // при правке «/ai …» вопрос — снова текст после команды
  return answerAi(ctx, question, [], { ask: (t) => build(t.replace(/^\/ai(@\w+)?/i, '').trim()) });
});

// Утреннее пожелание (config.morning): текст пишет ИИ, без переписки группы и без действий.
// Рассылку по утрам делает cron (npm run morning), бот только показывает пример по /tong.
const writeWish = async (prompt) => config.ai && (await askAi(prompt, { apiKey: aiKey, claudeKey, ...config.ai, tools: [], whole: true })).text;

// /tong — владелец проверяет пожелание сейчас, в этом чате (рассылку по расписанию не трогает)
bot.command('tong', async (ctx) => {
  if (!owners.has(ctx.from?.id)) return;
  await ctx.replyWithChatAction('typing').catch(() => {});
  const text = await writeWish(morningPrompt()).catch((e) => {
    console.error(new Date().toISOString(), '/tong — ИИ:', e.message);
    return null;
  });
  await ctx.reply(text?.trim() || fallbackWish());
});

// /ai без текста (нажали в меню команд — Telegram сразу отправляет её): бот просит вопрос через
// ForceReply — у человека сам открывается ответ с подсказкой, кнопку жать не нужно (владелец,
// 17.12.2026: кнопка «Savol yozish» с inline-вставкой «@бот ai » отменена — «without pushing the button»).
// Вставить текст в поле ввода сам бот не может. Ответ на это сообщение уходит в ИИ.
const aiPrompts = new Set(); // `${chat}:${message}` — сообщения бота «напишите вопрос»
async function askAiQuestion(ctx) {
  const sent = await ctx.reply('✍️ Savolingizni yozing.', {
    reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true },
    reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'ai: savolingiz…' },
  });
  aiPrompts.add(`${ctx.chat.id}:${sent.message_id}`);
  if (aiPrompts.size > 1000) aiPrompts.delete(aiPrompts.values().next().value);
}

// «@бот ai вопрос» — так приходит текст, вставленный кнопкой «Savol yozish»: inline-результатов бот
// не даёт, и Telegram отправляет набранное обычным сообщением.
const aiMention = (ctx, text) => text.match(new RegExp(`^@${ctx.me.username}\\s+ai\\b\\s*([\\s\\S]*)$`, 'i'))?.[1].trim();
// Живая геопозиция владельца в одну группу по расписанию — настройка liveLocation в config.json, null выключает.
// Обновления приходят из лички владельца: новое сообщение с геопозицией и правки «живой» точки.
const liveLocation = config.liveLocation?.chatId
  ? new LiveLocation(bot.api, { ...config.liveLocation, file: fileURLToPath(new URL('../data/live-location.json', import.meta.url)) })
  : null;
if (liveLocation) {
  await liveLocation.load();
  bot.on(['message:location', 'edited_message:location'], (ctx, next) => {
    const m = ctx.msg;
    if (ctx.chat.type !== 'private' || ctx.from?.id !== liveLocation.userId) return next();
    return liveLocation.onLocation(ctx.from.id, ctx.chat.type, m.location);
  });
}

bot.on('inline_query', (ctx) => ctx.answerInlineQuery([], { cache_time: 300 }));
bot.on('message:text', (ctx, next) => {
  const q = aiMention(ctx, ctx.message.text);
  if (q === undefined) return next();
  if (!q) return askAiQuestion(ctx);
  return answerAi(ctx, q, [], { ask: (t) => ({ question: aiMention(ctx, t) ?? t }) });
});

// Ответ (reply) на любое сообщение бота — бот отвечает через ИИ:
// на свой ответ ИИ — продолжение разговора с прошлым вопросом и ответом;
// на просьбу «напишите вопрос» — сам вопрос;
// на остальное (выпуск новостей, перевод, видео…) — с текстом того сообщения, чтобы было ясно, о чём речь.
// Команды и ссылки на видео идут дальше, в свои обработчики.
bot.on('message:text', (ctx, next) => {
  const replied = ctx.message.reply_to_message;
  const text = ctx.message.text;
  if (replied?.from?.id !== ctx.me.id || text.startsWith('/') || findLink(text)) return next();
  const key = `${ctx.chat.id}:${replied.message_id}`;
  if (aiPrompts.has(key)) {
    aiPrompts.delete(key);
    return answerAi(ctx, text);
  }
  const prev = aiAnswers.get(key);
  if (prev) {
    const context = [
      { role: 'user', text: prev.question },
      { role: 'model', text: prev.answer },
    ];
    return answerAi(ctx, text, context, { ask: (t) => ({ question: t, context }) });
  }
  const about = (replied.text ?? replied.caption ?? '').slice(0, 3000);
  const what = replied.video ? 'video' : replied.photo ? 'rasm' : replied.poll ? `soʻrovnoma «${replied.poll.question}»` : replied.venue ? `joy «${replied.venue.title}»` : '';
  const quote = about ? `Botning xabari${what ? ` (${what})` : ''}:\n«${about}»` : what ? `Bot yuborgan ${what}.` : '';
  const build = (t) => ({ question: quote ? `${quote}\n\nFoydalanuvchi shu xabarga javob yozdi: ${t}` : t });
  return answerAi(ctx, build(text).question, [], { ask: build });
});

// Утренние новости (config.news, src/news.js) шлёт cron: npm run news. По просьбе — любой в чате:
// /news [пожелание] или словами через ИИ («пришли новости про футбол» → действие send_news).
// Утренний выпуск это не отменяет и день не отмечает.
const newsBusy = new Set(); // чаты, где выпуск по просьбе уже собирается
async function sendNewsRequest(ctx, { topics = [], wish = '' } = {}) {
  const replyTo = { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } };
  if (!config.news || !aiKey) return ctx.reply('Yangiliklar hali sozlanmagan.', replyTo);
  if (newsBusy.has(ctx.chat.id)) return ctx.reply('Kuting, yangiliklar yigʻilyapti.', replyTo);
  newsBusy.add(ctx.chat.id);
  const wait = await ctx.reply('📰 Yangiliklar yigʻilyapti…', replyTo).catch(() => null);
  try {
    // хранилище общее с cron — читается заново, чтобы не затереть отметку дня
    const store = new NewsStore({ file: fileURLToPath(new URL('../data/news.json', import.meta.url)) });
    await store.load();
    const digest = await newsOnRequest(store, { cfg: config.news, ask: newsAsk(config, aiKey, { allowEmpty: Boolean(wish) }), topics, wish });
    console.log(`${new Date().toISOString()} новости по просьбе ${ctx.chat.id} от ${ctx.from?.id}: темы [${topics.join(', ')}] пожелание ${wish.length} зн. → ${digest ? `${digest.items.length} шт.` : 'нет'}`);
    if (digest) await sendDigest(ctx.api, ctx.chat.id, digest, replyTo);
    else await ctx.reply(wish ? `Soʻnggi sutkada «${wish}» boʻyicha yangilik topilmadi.` : 'Soʻnggi sutkada yangilik topilmadi.', replyTo);
  } catch (e) {
    console.error(new Date().toISOString(), 'новости по просьбе:', e.message);
    await ctx.reply('Yangiliklarni yigʻib boʻlmadi, birozdan keyin urinib koʻring.', replyTo).catch(() => {});
  } finally {
    newsBusy.delete(ctx.chat.id);
    if (wait) await ctx.api.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
  }
}
bot.command('news', (ctx) => sendNewsRequest(ctx, { wish: ctx.match.trim() }));

// игры — до обработчика ссылок, чтобы команды не ушли туда
const isOwner = (id) => owners.has(id);
// все игры — только в Mini App: их команды открывают её (miniapp.js)
// имя бота нужно Mini App для ссылок комнат (в том числе восстановленных из data/rooms.json) — узнаём до неё
await bot.init();
const webServer = startMiniApp(bot, { config, isOwner, access, roomsFile: fileURLToPath(new URL('../data/rooms.json', import.meta.url)) });

// Перевод русских сообщений в группах — настройка translate в config.json, null выключает.
// Переводится и текст, и подпись к фото или видео: посты из каналов часто пересылают с картинкой.
// edit — прежний перевод: человек поправил сообщение
const translateReply = async (ctx, edit = null) => {
  const msg = ctx.message ?? ctx.editedMessage;
  const text = msg.text ?? msg.caption ?? '';
  // в лог — решение по каждому сообщению с кириллицей (без самого текста), чтобы было видно,
  // почему перевод не пришёл
  const log = (what) =>
    /[А-Яа-яЁё]/.test(text) &&
    console.log(`${new Date().toISOString()} перевод ${ctx.chat.id}/${msg.message_id}${edit ? ' (правка)' : ''} (${text.length} зн.${msg.forward_origin ? ', переслано' : ''}${msg.caption ? ', подпись' : ''}): ${what}`);
  if (!config.translate) return log('выключен в config.json');
  if (ctx.from?.is_bot) return log('пишет бот');
  if (text.startsWith('/')) return log('команда');
  // исправили так, что переводить больше нечего — прежний перевод убираем
  const drop = async (why) => {
    if (edit) {
      for (const id of edit.ids) await ctx.api.deleteMessage(ctx.chat.id, id).catch(() => {});
      botReplies.delete(ctx.chat.id, msg.message_id);
    }
    return log(why);
  };
  if (!isRussian(text)) return drop('не русский по буквам и словам');
  try {
    const out = await translate(text, config.translate);
    if (out.lang !== config.translate.from) return drop(`Google видит язык ${out.lang} — не переводим`);
    const ids = await deliver(ctx, [`🇺🇿 ${out.text}`.slice(0, 4096)], edit?.ids, {
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
    });
    remember(ctx.chat.id, msg.message_id, { kind: 'translate', ids });
    log(edit ? 'исправлен' : 'отправлен');
  } catch (e) {
    console.error(new Date().toISOString(), 'перевод:', e.message);
  }
};

bot.on('message:caption', (ctx) => (isGroup(ctx) ? translateReply(ctx) : undefined));

// Человек поправил сообщение, на которое бот уже ответил, — бот отвечает заново и правит свой ответ
// (ответ ИИ или перевод). Опросы, места и новости заново не шлёт. Сообщения, на которые бот не
// отвечал, правка не трогает.
bot.on(['edited_message:text', 'edited_message:caption'], async (ctx) => {
  const m = ctx.editedMessage;
  const rec = botReplies.get(ctx.chat.id, m.message_id);
  if (!rec) return;
  const text = m.text ?? m.caption ?? '';
  console.log(`${new Date().toISOString()} правка ${ctx.chat.id}/${m.message_id} — заново: ${rec.kind}`);
  if (rec.kind === 'translate') return translateReply(ctx, rec);
  const next = rec.ask?.(text);
  if (next?.question) return answerAi(ctx, next.question, next.context ?? [], { ask: rec.ask, edit: rec });
});

bot.on('message:text', async (ctx) => {
  const link = findLink(ctx.message.text);
  if (!link) {
    // в группе обычная переписка: русский текст бот переводит на узбекский, остальное не трогает
    if (isGroup(ctx)) return translateReply(ctx);
    return ctx.reply('YouTube yoki Instagram havolasini koʻrmayapman. /help');
  }

  console.log(`${new Date().toISOString()} ${ctx.chat.type} ${ctx.chat.id} от ${ctx.from?.id} ${link.source} ${link.url}`);

  // всё отвечаем ответом на сообщение со ссылкой — в группе видно, к чему видео
  const replyTo = { reply_parameters: { message_id: ctx.message.message_id, allow_sending_without_reply: true } };

  const uid = ctx.from.id;
  const q = queues.get(uid) ?? { tail: Promise.resolve(), size: 0 };
  if (q.size >= MAX_QUEUE) return ctx.reply(`Navbatda ${MAX_QUEUE} ta video bor — ular yuklanib boʻlguncha kuting.`, replyTo);
  const ahead = q.size;
  q.size++;
  queues.set(uid, q);
  // в очереди — сразу «ждёт», чтобы человек видел, что ссылка принята
  const queued = ahead ? ctx.reply(`⏳ Navbatda: oldingi ${ahead} ta videodan keyin yuklanadi.`, replyTo).catch(() => null) : null;
  const run = q.tail.then(() => loadVideo(ctx, link, replyTo, queued));
  q.tail = run.catch(() => {});
  await run.finally(() => {
    if (--q.size === 0) queues.delete(uid);
  });
});

async function loadVideo(ctx, link, replyTo, queued) {
  // качать начинаем сразу, а «⏳» и «загружает видео» шлём параллельно — не ждём Telegram перед yt-dlp
  const started = Date.now();
  // большое видео сжимается под лимит Telegram — это до пары минут, человек должен видеть, что работа идёт
  const onShrink = () => status && ctx.api.editMessageText(ctx.chat.id, status.message_id, '⏳ Video katta — siqilyapti, bir necha daqiqa kuting…').catch(() => {});
  let status = null;
  const job = download(link, { onShrink });
  job.catch(() => {}); // ошибку разберёт await ниже; без этого — «необработанный отказ», пока шлём «⏳»
  let result;
  try {
    status = await queued;
    if (status) await ctx.api.editMessageText(ctx.chat.id, status.message_id, '⏳ Yuklanyapti…').catch(() => {});
    else status = await ctx.reply('⏳ Yuklanyapti…', replyTo);
    ctx.replyWithChatAction('upload_video').catch(() => {});
    result = await job;
    const downloaded = Date.now();
    // ссылку YouTube после удачной отправки бот удаляет (владелец, 22.12.2026) — вместе с ней пропадёт и цитата
    // в ответе, поэтому в группе под видео — кто его прислал
    const dropLink = link.source === 'youtube';
    const by = dropLink && isGroup(ctx) ? { caption: `👤 ${userName(ctx.from)}` } : {};
    let sent = 0;
    for (const f of result.files) {
      if (f.sizeMb > config.maxFileMb) continue;
      const file = new InputFile(f.path);
      const extra = { ...replyTo, ...by };
      if (f.kind === 'video') {
        await ctx.replyWithVideo(file, { ...extra, supports_streaming: true });
      } else {
        await ctx.replyWithPhoto(file, extra);
      }
      sent++;
    }
    if (!sent) throw new Error(`Fayl ${config.maxFileMb} MB dan katta — Telegram uni yuborishga ruxsat bermaydi.`);
    const t = result.timing ?? {};
    const mb = result.files.reduce((s, f) => s + f.sizeMb, 0);
    console.log(
      `${new Date().toISOString()} ${link.source} готово за ${((Date.now() - started) / 1000).toFixed(1)} с: скачать ${t.download?.toFixed(1)} с, ` +
        `номер ${t.phones?.toFixed(1)} с, сжать ${t.shrink?.toFixed(1)} с, отправить ${((Date.now() - downloaded) / 1000).toFixed(1)} с, ${mb.toFixed(1)} МБ`,
    );
    await ctx.api.deleteMessage(ctx.chat.id, status.message_id).catch(() => {});
    // в группе удалить чужое сообщение бот может, только если он админ с правом удалять
    if (dropLink) await ctx.deleteMessage().catch((e) => console.error(new Date().toISOString(), 'ссылка не удалена:', e.description ?? e.message));
  } catch (err) {
    const msg = err instanceof GrammyError ? `Telegram rad etdi: ${err.description}` : err.message;
    console.error(new Date().toISOString(), link.url, msg);
    const say = () => ctx.reply('❌ ' + msg, replyTo).catch(() => {});
    if (status) await ctx.api.editMessageText(ctx.chat.id, status.message_id, '❌ ' + msg).catch(say);
    else await say();
  } finally {
    // «⏳» не ушло, а загрузка шла — дождаться её, чтобы убрать временную папку
    if (!result) result = await job.catch(() => null);
    if (result) await cleanup(result.dir);
  }
}

bot.catch((err) => console.error('Ошибка бота:', err.error));

// Дни рождения: каждые 10 минут с config.birthdays.hour (9:00) до 22:00 по Ташкенту — кого сегодня поздравить
// в группах (выключается переключателем «Tugʻilgan kun» в /admin). Дата из профиля Telegram — один запрос
// на человека в день.
function startBirthdays() {
  if (!config.birthdays) return;
  const tgCache = { day: null, map: new Map() };
  const run = async () => {
    const t = new Date(Date.now() + 5 * 3600_000); // Ташкент, UTC+5 без летнего времени
    const h = t.getUTCHours();
    if (h < (config.birthdays.hour ?? 9) || h >= 22) return;
    const key = t.toISOString().slice(0, 10);
    if (tgCache.day !== key) Object.assign(tgCache, { day: key, map: new Map() });
    const birthdayOf = async (id) => {
      const own = birthdays.get(id);
      if (own) return own;
      if (!tgCache.map.has(id)) tgCache.map.set(id, await tgBirthday(id).catch(() => null));
      return tgCache.map.get(id);
    };
    const n = await congratulate(birthdays, {
      date: { y: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), key },
      birthdayOf,
      chatOn: (id) => chatAllowed(id) && access.mailingOn(id, 'birthday'),
      send: async (chatId, id, name) => {
        const wish = (await writeWish(birthdayPrompt(name)).catch(() => null))?.trim() || fallbackBirthday();
        await bot.api.sendMessage(chatId, `🎉 <a href="tg://user?id=${id}">${esc(name)}</a>, tugʻilgan kuningiz bilan!\n\n${esc(wish)}`, { parse_mode: 'HTML' });
        console.log(`${new Date().toISOString()} день рождения: поздравлен ${id} в ${chatId}`);
      },
    });
    if (n) console.log(`${new Date().toISOString()} дни рождения: поздравлено ${n}`);
  };
  const go = () => run().catch((e) => console.error(new Date().toISOString(), 'дни рождения:', e.message));
  setTimeout(go, 90_000).unref();
  setInterval(go, 10 * 60_000).unref();
}

// Раз в config.youtubeCheck.everyHours часов — качается ли YouTube; cookies истекли — владельцу в личку (src/youtube-check.js)
function startYoutubeCheck() {
  const c = config.youtubeCheck;
  if (!c?.url || !owners.size) return;
  const tick = youtubeWatch({
    stateFile: fileURLToPath(new URL('../data/youtube-check.json', import.meta.url)),
    check: async () => cleanup((await download({ url: c.url, source: 'youtube' }, { free: true })).dir), // проверяем cookies, а платный сервис каждый час не дёргаем,
    backup: process.env.VIDKRAKEN_API_KEY ? async () => enough(await balance(process.env.VIDKRAKEN_API_KEY)) : null,
    notify: async (text) => {
      for (const id of owners) await bot.api.sendMessage(id, text).catch((e) => console.error(new Date().toISOString(), 'проверка YouTube: не отправлено', id, e.description ?? e.message));
    },
  });
  const run = () => tick().catch((e) => console.error(new Date().toISOString(), 'проверка YouTube:', e.message));
  setTimeout(run, 60_000).unref(); // первая — через минуту после запуска (после замены cookies — перезапуск и проверка)
  setInterval(run, (c.everyHours ?? 6) * 3600_000).unref();
}

// Меню команд — группами (владелец, 23.12.2026): игры, потом ИИ и дни рождения, в конце служебные. Разделителей и
// заголовков в меню Telegram нет — группы видны только порядком.
// У игр — только название (владелец, 17.12.2026); пустым описание Telegram не принимает.
const gameCommands = [
  { command: 'checkers', description: 'Shashka' },
  { command: 'billiards', description: 'Bilyard' },
  { command: 'chess', description: 'Shaxmat' },
  { command: 'bowling', description: 'Bouling' },
  { command: 'bura', description: 'Bura' },
  { command: 'mafia', description: 'Mafiya' },
  { command: 'millioner', description: 'Millioner' },
  { command: 'play', description: 'Oʻyinlar' },
];
const birthdayCommand = { command: 'birthday', description: 'Tugʻilgan kun: /birthday 15.03' };
const helpCommand = { command: 'help', description: 'Bot nima qila oladi' };
const privateCommands = [
  ...gameCommands,
  { command: 'ai', description: 'Sunʼiy intellektga savol berish' },
  birthdayCommand,
  { command: 'limit', description: 'Gemini limiti: bugun qancha ishlatildi' },
  helpCommand,
];
// Меню команд — после запуска опроса и без await на верхнем уровне: раньше любая ошибка setMyCommands
// (429 «retry after» после частых перезапусков, сбой сети) роняла процесс до bot.start — бот не отвечал
// ни на одну команду, а pm2 после 20 падений переставал его поднимать.
async function setMenus() {
  const set = (cmds, scope, what) =>
    bot.api.setMyCommands(cmds, scope && { scope }).catch((e) => console.error(new Date().toISOString(), 'меню команд', what, e.description ?? e.message));
  await set(privateCommands, null, 'личка');
  // владельцу в личке — то же меню плюс /admin (страница управления); другим её не видно
  for (const id of owners)
    await set([...privateCommands, { command: 'admin', description: 'Boshqaruv: guruhlar va kimlar foydalana oladi' }], { type: 'chat', chat_id: id }, `владельца ${id}`); // владелец мог ещё не писать боту
  await set(
    [...gameCommands, { command: 'ai', description: 'Sunʼiy intellektga savol: /ai savolingiz' }, birthdayCommand, helpCommand],
    { type: 'all_group_chats' },
    'группы',
  );
}
// Опрос Telegram упал (409 Conflict — запущена вторая копия с тем же токеном, или сеть) — grammY
// перестаёт получать сообщения, а процесс живёт дальше, и pm2 видит «online». Выходим с ошибкой,
// чтобы pm2 перезапустил бота (restart_delay в ecosystem.config.cjs).
bot
  .start({
    drop_pending_updates: true,
    onStart: (me) => {
      console.log(`Бот @${me.username} запущен. Ctrl+C — остановить.`);
      setMenus();
      startYoutubeCheck();
      startBirthdays();
      liveLocation?.start();
    },
  })
  .catch((e) => {
    console.error(new Date().toISOString(), 'Опрос Telegram остановился, выхожу для перезапуска:', e.description ?? e.message);
    process.exit(1);
  });

// Остановка (Ctrl+C, pm2 stop/restart): раньше останавливался только опрос, а веб-сервер Mini App держал
// процесс живым — бот молчал, порт 3000 оставался занят, и новая копия падала с EADDRINUSE.
// Теперь — остановить опрос, закрыть сервер и выйти (комнаты сохраняет rooms.js по тому же сигналу).
let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(0), 3000).unref();
  await bot.stop().catch(() => {});
  webServer?.close();
  webServer?.closeAllConnections?.();
  process.exit(0);
};
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, shutdown);
