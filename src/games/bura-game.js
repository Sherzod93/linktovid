// Бура: набор игроков → одна партия на чат, всё в одном сообщении с кнопками. Тексты — узбекские.
// Свою руку игрок смотрит кнопкой «Kartalarim» — ответ на нажатие видит только он.
// Вместо людей можно добавить ботов (id отрицательные); в личке играют только с ботами.
import { InlineKeyboard } from 'grammy';
import { esc, userName, rid, safe, shuffle, isGroupChat } from './util.js';
import { bura, label, MIN_PLAYERS, MAX_PLAYERS } from './bura.js';

const games = new Map(); // chatId → партия

const cardsText = (cards) => cards.map(label).join(' ');
const isBot = (id) => id < 0;

function lobbyView(g) {
  const text =
    `🃏 <b>Bura</b> — ${MIN_PLAYERS} tadan ${MAX_PLAYERS} tagacha oʻyinchi.\n\n` +
    `Oʻyinchilar (${g.names.size}):\n` +
    [...g.names.values()].map((n, i) => `${i + 1}. ${esc(n)}`).join('\n');
  const kb = new InlineKeyboard();
  if (g.group) kb.text('✋ Oʻynayman', `bu:${g.id}:join`).text('🚪 Chiqish', `bu:${g.id}:leave`).row();
  kb.text('🤖 Bot qoʻshish', `bu:${g.id}:bot`).text('▶️ Boshlash', `bu:${g.id}:start`);
  return { text, opts: { parse_mode: 'HTML', reply_markup: kb } };
}

function gameView(g, st) {
  const s = g.state;
  const name = (id) => esc(g.names.get(id));
  const turn = bura.turn(s);
  let text = `🃏 <b>Bura</b> · kozir ${label(s.trumpCard)} · dastada ${s.deck.length}\n\n`;
  text += s.order
    .map((id) => {
      const mark = s.out.has(id) ? '🏳' : !st.over && id === turn ? '▶️' : '▫️';
      return `${mark} ${name(id)} — ${s.hands[id].length} karta`;
    })
    .join('\n');

  if (g.log.length) text += '\n\n' + g.log.join('\n');
  if (s.lastTrick) {
    const lt = s.lastTrick;
    text += `\n\nOldingi olish: ${name(lt.winner)} (${lt.beaten ? `${cardsText(lt.best)} bilan urdi` : `${cardsText(lt.lead)} yurishi urilmadi`})`;
  }
  if (s.table) {
    const t = s.table;
    text += `\n\nStolda — ${name(t.by)} yurishi: <b>${cardsText(t.lead)}</b>`;
    for (const a of t.answers) {
      text += `\n${name(a.by)}: ${a.beat ? `<b>${cardsText(a.cards)}</b> bilan urdi` : 'ura olmadi, kartalar yopiq'}`;
    }
    text += `\nJavob: ${t.lead.length} ta karta, urish kerak: <b>${cardsText(t.best)}</b>`;
  }

  if (st.over) {
    text += `\n\n🏁 <b>${esc(st.text)}</b>\n`;
    text += [...st.scores]
      .sort((a, b) => b.pts - a.pts)
      .map((x) => `${st.winners.includes(x.id) ? '🏆' : x.out ? '🏳' : '▫️'} ${name(x.id)} — ${x.pts}`)
      .join('\n');
    if (st.winners.length > 1) text += '\nPeshqadamlar orasida durang.';
    return { text, opts: { parse_mode: 'HTML' } };
  }

  text += `\n\nNavbat: <b>${name(turn)}</b> — ${s.table ? 'javob berish' : 'yurish'}`;
  const kb = new InlineKeyboard().text('🃏 Kartalarim', `bu:${g.id}:h`).row();
  s.hands[turn].forEach((_, i) => kb.text(`${s.sel.includes(i) ? '✅ ' : ''}Karta ${i + 1}`, `bu:${g.id}:s${i}`));
  kb.row().text(s.table ? '⚔ Javob berish' : '▶ Yurish', `bu:${g.id}:p`);
  kb.row().text('🏳 Taslim boʻlish', `bu:${g.id}:r`);
  return { text, opts: { parse_mode: 'HTML', reply_markup: kb } };
}

/** Боты ходят, пока очередь у них; что сделали — в g.log (видно всем). */
function runBots(g) {
  const s = g.state;
  while (!bura.status(s).over && isBot(bura.turn(s))) {
    const who = bura.turn(s);
    const answering = Boolean(s.table);
    bura.botPlay(s);
    const t = s.table;
    const beat = answering && (t ? t.answers.at(-1)?.beat : s.lastTrick?.winner === who);
    if (!answering) g.log.push(`${g.names.get(who)}: ${cardsText(t?.lead ?? s.lastTrick.lead)} bilan yurdi`);
    else g.log.push(`${g.names.get(who)}: ${beat ? 'urdi' : 'ura olmadi'}`);
    if (g.log.length > 6) g.log.shift();
  }
}

/** Все люди сдались — дальше играть некому, партия кончена. */
const humansLeft = (s) => s.order.some((id) => !isBot(id) && !s.out.has(id));

export function registerBura(bot, { isOwner }) {
  bot.command('bura', async (ctx) => {
    if (games.has(ctx.chat.id)) return ctx.reply('Bu yerda bura allaqachon ketyapti. Toʻxtatish: /stopbura');
    const g = {
      id: rid(), chatId: ctx.chat.id, group: isGroupChat(ctx), creator: ctx.from.id,
      names: new Map([[ctx.from.id, userName(ctx.from)]]), bots: 0, log: [],
    };
    games.set(ctx.chat.id, g);
    if (!g.group) {
      g.bots = 1; // в личке сразу один бот, можно добавить ещё
      g.names.set(-1, '🤖 Bot 1');
    }
    const v = lobbyView(g);
    const m = await ctx.reply(v.text, v.opts);
    g.msgId = m.message_id;
  });

  bot.command('stopbura', async (ctx) => {
    const g = games.get(ctx.chat.id);
    if (!g) return ctx.reply('Bu yerda bura yoʻq.');
    if (ctx.from.id !== g.creator && !isOwner(ctx.from.id)) return ctx.reply('Faqat oʻyinni ochgan odam toʻxtata oladi.');
    games.delete(ctx.chat.id);
    await safe(ctx.api.editMessageReplyMarkup(g.chatId, g.msgId, { reply_markup: { inline_keyboard: [] } }));
    await ctx.reply('Bura toʻxtatildi.');
  });

  bot.callbackQuery(/^bu:(\w+):(\w+)$/, async (ctx) => {
    const [, gid, action] = ctx.match;
    const g = games.get(ctx.chat?.id);
    if (!g || g.id !== gid) return ctx.answerCallbackQuery({ text: 'Bu oʻyin allaqachon tugagan.' });
    const uid = ctx.from.id;
    const alert = (text) => ctx.answerCallbackQuery({ text, show_alert: true });
    const show = async (v) => safe(ctx.editMessageText(v.text, v.opts));
    const boss = uid === g.creator || isOwner(uid);

    if (!g.state) {
      if (action === 'join') {
        if (g.names.has(uid)) return ctx.answerCallbackQuery({ text: 'Siz allaqachon oʻyindasiz.' });
        if (g.names.size >= MAX_PLAYERS) return alert(`Joy yoʻq: koʻpi bilan ${MAX_PLAYERS} kishi.`);
        g.names.set(uid, userName(ctx.from));
        await show(lobbyView(g));
        return ctx.answerCallbackQuery({ text: 'Siz oʻyindasiz!' });
      }
      if (action === 'bot') {
        if (!boss) return alert('Botni oʻyinni ochgan odam qoʻshadi.');
        if (g.names.size >= MAX_PLAYERS) return alert(`Joy yoʻq: koʻpi bilan ${MAX_PLAYERS} kishi.`);
        g.bots++;
        g.names.set(-g.bots, `🤖 Bot ${g.bots}`);
        await show(lobbyView(g));
        return ctx.answerCallbackQuery({ text: 'Bot qoʻshildi.' });
      }
      if (action === 'leave') {
        if (!g.names.delete(uid)) return ctx.answerCallbackQuery({ text: 'Siz roʻyxatda yoʻqsiz.' });
        if (![...g.names.keys()].some((id) => !isBot(id))) {
          games.delete(g.chatId);
          await safe(ctx.editMessageText('🃏 Bura bekor qilindi.'));
        } else {
          await show(lobbyView(g));
        }
        return ctx.answerCallbackQuery({ text: 'Siz chiqdingiz.' });
      }
      if (action === 'start') {
        if (!boss) return alert('Faqat oʻyinni ochgan odam boshlaydi.');
        if (g.names.size < MIN_PLAYERS) return alert(`Kamida ${MIN_PLAYERS} oʻyinchi kerak (botni ham qoʻshsa boʻladi).`);
        g.state = bura.create(shuffle([...g.names.keys()])); // порядок за столом — случайный
        runBots(g);
        const st = bura.status(g.state);
        if (st.over) games.delete(g.chatId);
        await show(gameView(g, st));
        return ctx.answerCallbackQuery({ text: 'Tarqatdim! Kartalaringiz — «Kartalarim» tugmasida.' });
      }
      return ctx.answerCallbackQuery({ text: 'Oʻyin hali boshlanmadi.' });
    }

    const s = g.state;
    if (!g.names.has(uid)) return ctx.answerCallbackQuery({ text: 'Siz bu oʻyinda qatnashmaysiz.' });
    if (action === 'h') return alert(bura.peek(s, uid));

    if (action === 'r') {
      if (s.out.has(uid)) return ctx.answerCallbackQuery({ text: 'Siz allaqachon taslim boʻlgansiz.' });
      bura.resign(s, uid);
    } else {
      if (s.out.has(uid)) return ctx.answerCallbackQuery({ text: 'Siz taslim boʻlgansiz, endi yurmaysiz.' });
      const turn = bura.turn(s);
      if (uid !== turn) return ctx.answerCallbackQuery({ text: `Hozir ${g.names.get(turn)} yuradi.` });
      const leading = !s.table;
      const res = bura.tap(s, action);
      if (res.alert) return alert(res.alert);
      if (action === 'p' && leading) g.log = []; // новый круг — журнал ботов с чистого листа
    }
    let st = bura.status(s);
    if (!st.over && humansLeft(s)) {
      runBots(g);
      st = bura.status(s);
    }
    if (!st.over && !humansLeft(s)) {
      // остались одни боты — доигрывают без людей, итог виден сразу
      while (!bura.status(s).over) bura.botPlay(s);
      st = bura.status(s);
    }
    if (st.over) games.delete(g.chatId);
    await show(gameView(g, st));
    return ctx.answerCallbackQuery();
  });
}
