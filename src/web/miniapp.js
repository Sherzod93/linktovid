// Связка Mini App с ботом: веб-сервер и команды игр. Все игры идут только в Mini App:
// /chess, /checkers, /bura, /mafia и /play в чате их не начинают, а открывают Mini App —
// в личке кнопкой web_app (партия с ботами), в группе — комнатой со ссылкой «Oʻynash».
import { MAILINGS } from '../access.js';
import { InlineKeyboard } from 'grammy';
import { createWebServer } from './server.js';
import { createRoom, GAMES, summary, tallyLines, persistRooms, setNotifier } from './rooms.js';
import { setQuizSource } from './adapters.js';
import path from 'node:path';
import { quizSource } from '../games/quiz-ai.js';
import { QuizHistory } from '../games/quiz-history.js';
import { esc, safe, isGroupChat } from '../games/util.js';
import { TIME_CONTROLS } from '../games/chess-clock.js';

const MEMBER = new Set(['creator', 'administrator', 'member', 'restricted']);

/** roomsFile — файл, где комнаты переживают перезапуск бота (null — только в памяти, как в тестах). */
// Королевский вид карточек игр в группе (владелец, 22.12.2026): корона у заголовка, золотая линия с лилиями,
// содержимое — цитатой (в Telegram это рамка с цветной полосой). Разметка только текстовая — другой в сообщениях нет.
const RULE = '⚜️ ━━━━━━━━━━━━ ⚜️';
export const royalCard = (head, body, foot = []) => [`👑 ${head}`, RULE, `<blockquote>${body.join('\n')}</blockquote>`, ...foot].join('\n');

export function startMiniApp(bot, { config, isOwner, access = null, roomsFile = null }) {
  const web = config.web;
  // вопросы «Millioner» — Gemini, ключ как у /ai; какие вопросы кто уже видел — рядом с комнатами (data/quiz-history.json)
  const quizHistory = new QuizHistory({ file: roomsFile && path.join(path.dirname(roomsFile), 'quiz-history.json') });
  setQuizSource(quizSource(config, process.env.GEMINI_API_KEY, undefined, quizHistory));
  const server = createWebServer({
    botToken: bot.token,
    isOwner,
    admin: access && adminApi(bot, access),
    checkMember: async (chatId, userId) => MEMBER.has((await bot.api.getChatMember(chatId, userId)).status),
  });
  // порт занят (старая копия бота ещё не вышла, другой сайт) — без этого обработчика процесс падал
  // целиком, и вместе с Mini App переставали работать все команды. Теперь бот работает дальше, без игр.
  server.on('error', (e) => console.error(new Date().toISOString(), `Mini App: порт ${web.port} не открылся —`, e.code ?? e.message));
  server.listen(web.port, web.host, () => console.log(`Mini App: http://${web.host}:${web.port} → ${web.url}`));

  // miniAppShortName = null — главное Mini App бота (BotFather → Bot Settings → Configure Mini App),
  // иначе — приложение, заведённое через /newapp с этим коротким именем
  const link = (room) =>
    web.miniAppShortName
      ? `https://t.me/${bot.botInfo.username}/${web.miniAppShortName}?startapp=${room.id}`
      : `https://t.me/${bot.botInfo.username}?startapp=${room.id}`;

  // в чате с ботом — кнопка web_app (работает только в личке): game — сразу эта игра, иначе меню
  const soloButton = (ctx, game) => {
    const url = game ? `${web.url}${web.url.includes('?') ? '&' : '?'}game=${game}` : web.url;
    const kb = new InlineKeyboard().webApp(game ? `${GAMES[game]} — bot bilan` : '🎮 Oʻyinlar — bot bilan', url);
    return ctx.reply(
      game ? `${GAMES[game]} Telegram oynasida ochiladi:` : 'Shaxmat, shashka, bura, mafiya, «Millioner», bouling va bilyardni Telegram oynasida oʻynang:',
      { reply_markup: kb },
    );
  };

  // /admin — владелец в личке: кнопка страницы управления доступом
  bot.command('admin', (ctx) => {
    if (isGroupChat(ctx) || !isOwner(ctx.from?.id)) return;
    const kb = new InlineKeyboard().webApp('⚙️ Boshqaruv', `${web.url}/admin.html`);
    return ctx.reply('Qaysi guruhlar va kimlar botdan foydalana olishini shu yerda boshqarasiz:', { reply_markup: kb });
  });

  bot.command('play', async (ctx) => {
    if (!isGroupChat(ctx)) return soloButton(ctx);
    const kb = new InlineKeyboard();
    for (const [key, title] of Object.entries(GAMES)) kb.text(title, `pl:${key}`);
    await ctx.reply(royalCard('<b>Oʻyinlar saroyi</b>', ['Nima oʻynaymiz?', 'Oʻyin Telegram ichida toʻliq taxta bilan ochiladi.']), { parse_mode: 'HTML', reply_markup: kb });
  });

  // /chess, /checkers, /bura, /mafia — в личке кнопка Mini App, в группе сразу комната этой игры
  // /chess blitz — сразу с часами: bullet, blitz (3+2), blitz5, rapid, classic
  const TC_WORDS = { bullet: 'bullet', bullit: 'bullet', blitz: 'blitz3', blits: 'blitz3', blitz3: 'blitz3', blitz5: 'blitz5', rapid: 'rapid', tez: 'rapid', classic: 'classic', klassika: 'classic' };
  for (const game of Object.keys(GAMES)) {
    bot.command(game, async (ctx) => {
      if (!isGroupChat(ctx)) return soloButton(ctx, game);
      const m = await ctx.reply('⏳');
      const tc = game === 'chess' ? TC_WORDS[String(ctx.match ?? '').trim().toLowerCase()] : undefined;
      await openRoom(ctx, game, m.message_id, tc);
    });
  }

  bot.callbackQuery(/^pl:(\w+)$/, async (ctx) => {
    const game = ctx.match[1];
    if (!GAMES[game] || !isGroupChat(ctx)) return ctx.answerCallbackQuery();
    await openRoom(ctx, game, ctx.callbackQuery.message.message_id);
    return ctx.answerCallbackQuery();
  });

  // комната игры в группе: сообщение msgId становится её карточкой со ссылкой «Oʻynash»
  async function openRoom(ctx, game, msgId, tc) {
    const room = createRoom({ game, chatId: ctx.chat.id });
    room.msgId = msgId;
    if (tc) room.tc = tc;
    const kb = new InlineKeyboard().url('▶️ Oʻynash', link(room));
    attachCard(room);
    // карточка — списком: кто играет, как начать, что важно знать (владелец, 22.12.2026: «тексты списком»)
    const pair = ['👥 «Oʻynash»ni birinchi bosgan ikki kishi oʻynaydi', '👀 Qolganlar tomosha qiladi'];
    const lines = {
      billiards: [...pair, '🤖 Xonani ochgan odam bot qoʻshishi mumkin', '▶️ Keyin «Boshlash» bosiladi', '🎱 Istalgan sharni urasiz, kim koʻp tushirsa — oʻsha yutadi'],
      bowling: ['👥 «Oʻynash»ni bosganlar oʻyinga qoʻshiladi (1–6 kishi)', '▶️ Xonani ochgan odam oʻyinni boshlaydi', '🎳 Hamma navbat bilan 10 freym otadi'],
      millioner: ['👥 «Oʻynash»ni bosganlar oʻyinga qoʻshiladi (1–20 kishi)', '▶️ Xonani ochgan odam oʻyinni boshlaydi', '❓ Hamma bir xil 15 ta savolga bir vaqtda javob beradi', '❌ Xato qilgan chiqib ketadi', '🤖 Savollarni sunʼiy intellekt tuzadi'],
      bura: ['👥 «Oʻynash»ni bosganlar oʻyinga qoʻshiladi (2–6 kishi)', '🤖 Xonani ochgan odam botlarni qoʻshishi mumkin', '▶️ Keyin oʻyinni boshlaydi'],
      mafia: ['👥 «Oʻynash»ni bosganlar oʻyinga qoʻshiladi (4–20 kishi)', '▶️ Xonani ochgan odam oʻyinni boshlaydi', '🤖 Kishi kam boʻlsa — botlar qoʻshiladi', '🤫 Rolingizni faqat oʻzingiz koʻrasiz'],
    }[game] ?? [...pair, '🤖 Bitta oʻyinchi bot bilan ham oʻynashi mumkin'];
    if (game === 'chess') lines.push(`⏱ Rejim: ${TIME_CONTROLS[room.tc ?? 'none'].label} — xonani ochgan oʻzgartira oladi`, '⚡ Soat bilan: /chess blitz, /chess rapid, /chess bullet');
    await safe(ctx.api.editMessageText(room.chatId, room.msgId, royalCard(`<b>${GAMES[game]}</b> — xona ochiq`, lines), { parse_mode: 'HTML', reply_markup: kb }));
  }

  // карточка комнаты в группе меняется на начале и конце игры.
  // Игра началась — мест нет: кнопка у всех становится «Tomosha qilish» (кнопка одна на всех в группе;
  // игроки уже в игре, а нажав её, всё равно попадают в свою партию игроками)
  function attachCard(room) {
    if (room.chatId === null || !room.msgId) return;
    // ссылка — только когда понадобится: при восстановлении комнат после перезапуска (persistRooms)
    // бот ещё не знает своё имя (bot.botInfo до bot.init бросает) — раньше это роняло весь бот при старте,
    // если в data/rooms.json была комната из группы
    room.onChange = (r, event) => {
      if (event !== 'start' && event !== 'end') return;
      const watchKb = new InlineKeyboard().url('👀 Tomosha qilish', link(r));
      const head = event === 'start' ? `<b>${GAMES[r.game]}</b> — oʻyin boshlandi` : `🏁 <b>${GAMES[r.game]}</b> — oʻyin tugadi`;
      const foot = event === 'start' ? ['', '👀 Kuzatish uchun pastdagi tugmani bosing.'] : [];
      // счёт всех партий комнаты: после реванша карточка показывает новую партию, а прежние итоги не теряются
      const tally = tallyLines(r, event === 'start' ? 1 : 2);
      const text = royalCard(head, summary(r), [...(tally.length ? [`<blockquote>${tally.join('\n')}</blockquote>`] : []), ...foot.filter(Boolean)]);
      safe(bot.api.editMessageText(r.chatId, r.msgId, text, { parse_mode: 'HTML', reply_markup: watchKb }));
    };
  }

  if (roomsFile) persistRooms(roomsFile, attachCard);

  // кого нет в комнате — в личку: зашёл игрок (создателю), игра началась, ваш ход. Не писал боту — Telegram не даст, молчим.
  setNotifier((room, uid, kind, who) => {
    const game = GAMES[room.game];
    const text =
      kind === 'join'
        ? `👋 <b>${esc(room.names.get(who) ?? 'Oʻyinchi')}</b> «${game}» xonangizga kirdi. Oʻyinni boshlash uchun oching.`
        : kind === 'start'
          ? `▶️ «${game}» oʻyini boshlandi.`
          : `⏰ «${game}»: navbat sizda!`;
    const kb = new InlineKeyboard().url(kind === 'join' ? '▶️ Xonani ochish' : '🎮 Oʻyinga qaytish', link(room));
    bot.api.sendMessage(uid, text, { parse_mode: 'HTML', reply_markup: kb }).catch((e) => console.error(`уведомление ${uid}: ${e.description ?? e.message}`));
  });
  return server;
}

// Управление доступом для страницы admin.html. Названия групп без названия берутся у Telegram
// (бот должен в них состоять) и запоминаются.
function adminApi(bot, access) {
  const titles = new Map();
  const title = async (id) => {
    if (!titles.has(id)) titles.set(id, (await bot.api.getChat(id).catch(() => null))?.title ?? null);
    return titles.get(id);
  };
  // фото группы или человека (самое маленькое, 160 px) — через бота: ссылка на файл содержит токен,
  // поэтому страница получает только байты. Кэш на 6 часов, «нет фото» — тоже.
  const photos = new Map(); // id → { at, data: Buffer | null }
  const PHOTO_TTL = 6 * 3600e3;
  async function photo(id) {
    const hit = photos.get(id);
    if (hit && Date.now() - hit.at < PHOTO_TTL) return hit.data;
    let fileId = null;
    if (id < 0) fileId = (await bot.api.getChat(id).catch(() => null))?.photo?.small_file_id ?? null;
    else fileId = (await bot.api.getUserProfilePhotos(id, { limit: 1 }).catch(() => null))?.photos?.[0]?.[0]?.file_id ?? null;
    let data = null;
    if (fileId) {
      const file = await bot.api.getFile(fileId).catch(() => null);
      if (file?.file_path) {
        const res = await fetch(`https://api.telegram.org/file/bot${bot.token}/${file.file_path}`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
        if (res?.ok) data = Buffer.from(await res.arrayBuffer());
      }
    }
    photos.set(id, { at: Date.now(), data });
    if (photos.size > 300) photos.delete(photos.keys().next().value);
    return data;
  }

  return {
    photo,
    async list() {
      const data = access.list();
      for (const c of data.chats) c.title ??= await title(c.id);
      return data;
    },
    // body: { action: 'allow' | 'deny' | 'forget', kind: 'chat' | 'user', id, name? } → null или текст ошибки;
    // { action: 'mailing', kind: 'chat', id, what: 'news' | 'morning' | 'birthday', on } — переключатель рассылки группы
    async act({ action, kind, id, name, what, on } = {}, by) {
      id = Number(id);
      if (!Number.isSafeInteger(id) || id === 0) return 'ID notoʻgʻri.';
      if (kind === 'chat' && id > 0) return 'Guruh ID si manfiy boʻladi (masalan -1001234567890). Guruhda /id yozib bilib oling.';
      if (kind !== 'chat' && kind !== 'user') return 'Notoʻgʻri soʻrov.';
      const who = `${new Date().toISOString()} страница управления (${by.id}):`;
      if (action === 'allow') {
        if (kind === 'chat') await access.allowChat(id, await title(id));
        else await access.allowUser(id, String(name ?? '').slice(0, 100) || access.rejected.get(`user:${id}`)?.title || null);
        console.log(`${who} разрешено ${kind} ${id}`);
        return null;
      }
      if (action === 'deny') {
        const ok = kind === 'chat' ? await access.denyChat(id) : await access.denyUser(id);
        if (!ok) return kind === 'chat' ? 'Bu guruh config.json da yozilgan — faqat oʻsha fayldan olib tashlanadi.' : 'Bot egasini olib tashlab boʻlmaydi.';
        if (kind === 'chat') await bot.api.leaveChat(id).catch(() => {});
        console.log(`${who} запрещено ${kind} ${id}`);
        return null;
      }
      if (action === 'mailing') {
        if (kind !== 'chat' || !MAILINGS.includes(what) || typeof on !== 'boolean') return 'Notoʻgʻri soʻrov.';
        if (!access.chatAllowed(id)) return 'Bu guruh roʻyxatda yoʻq.';
        await access.setMailing(id, what, on);
        console.log(`${who} рассылка ${what} в ${id} — ${on ? 'включена' : 'выключена'}`);
        return null;
      }
      if (action === 'forget') {
        await access.forget(kind, id);
        return null;
      }
      return 'Notoʻgʻri soʻrov.';
    },
  };
}
