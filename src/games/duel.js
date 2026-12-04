// Партия на двоих (шахматы, шашки): вызов → принятие → доска из кнопок в сообщении.
// Соперником может быть бот: кнопка «🤖 Bot bilan» в группе, в личке — сразу бот. Тексты — узбекские.
// Если у игры есть уровни силы (шахматы), перед партией с ботом игрок выбирает уровень.
import { InlineKeyboard } from 'grammy';
import { esc, userName, rid, safe, isGroupChat } from './util.js';

const IDLE_MS = 24 * 3600 * 1000; // брошенные партии забываем через сутки
export const BOT_PLAYER = { id: 0, name: '🤖 Bot', bot: true };

export function registerDuel(bot, { cmd, prefix, engine, isOwner }) {
  const games = new Map(); // id → партия

  setInterval(() => {
    for (const [id, g] of games) if (Date.now() - g.touched > IDLE_MS) games.delete(id);
  }, 3600 * 1000).unref();

  const player = (g, color) => (color === 'w' ? g.white : g.black);

  function render(g, result) {
    const s = g.state;
    const turn = engine.turn(s);
    const st = result ?? engine.status(s);
    let text =
      `<b>${engine.title}</b>\n` +
      `${engine.icons.w}: ${esc(g.white.name)}\n${engine.icons.b}: ${esc(g.black.name)}\n\n`;
    if (st.over) {
      text += st.winner
        ? `🏁 <b>${st.text} Gʻolib: ${engine.icons[st.winner]} — ${esc(player(g, st.winner).name)}</b>`
        : `🏁 <b>${st.text}</b>`;
    } else {
      text += `Navbat: ${engine.icons[turn]} — ${esc(player(g, turn).name)}`;
      if (player(g, turn).bot) text += ' (oʻylayapti…)';
      if (st.text) text += `\n<b>${st.text}</b>`;
    }
    if (s.last) text += `\nOxirgi yurish: ${esc(s.last)}`;

    const kb = new InlineKeyboard();
    for (let r = 0; r < 8; r++) {
      if (r) kb.row();
      for (let c = 0; c < 8; c++) kb.text(engine.cell(s, r * 8 + c), `${prefix}:${g.id}:${r * 8 + c}`);
    }
    if (!st.over) kb.row().text('🏳 Taslim boʻlish', `${prefix}:${g.id}:r`);
    return { text, opts: { parse_mode: 'HTML', reply_markup: kb } };
  }

  /** Бот ходит, пока его очередь (он играет одной стороной — это один ход). */
  async function botTurn(g) {
    const s = g.state;
    if (engine.status(s).over || !player(g, engine.turn(s)).bot) return;
    g.thinking = true;
    try {
      await engine.botMove(s);
    } finally {
      g.thinking = false;
    }
  }

  /** Начать партию: цвета случайно; если бот белыми — он ходит сразу. */
  async function start(g, rival, level) {
    [g.white, g.black] = Math.random() < 0.5 ? [g.creator, rival] : [rival, g.creator];
    g.state = engine.create(level);
    await botTurn(g);
    if (engine.status(g.state).over) games.delete(g.id);
    return render(g);
  }

  /** Кнопки выбора уровня бота: l0…lN. */
  function levelView(g) {
    const kb = new InlineKeyboard();
    engine.levels.forEach((name, i) => {
      kb.text(`${i + 1}. ${name}`, `${prefix}:${g.id}:l${i}`);
      if (i % 2) kb.row();
    });
    kb.row().text('✖ Bekor qilish', `${prefix}:${g.id}:x`);
    return {
      text: `<b>${engine.title}</b> — 🤖 bot bilan\n${esc(g.creator.name)}, bot kuchini tanlang:`,
      opts: { parse_mode: 'HTML', reply_markup: kb },
    };
  }

  const botName = (level) => (engine.levels ? `🤖 Bot (${engine.levels[level]})` : BOT_PLAYER.name);

  bot.command(cmd, async (ctx) => {
    const g = { id: rid(), creator: { id: ctx.from.id, name: userName(ctx.from) }, touched: Date.now() };
    games.set(g.id, g);
    if (!isGroupChat(ctx)) {
      // в личке соперник — бот; есть уровни — сначала выбор уровня
      g.vsBot = true;
      if (engine.levels) {
        const v = levelView(g);
        return ctx.reply(v.text, v.opts);
      }
      const m = await ctx.reply('⏳');
      const v = await start(g, BOT_PLAYER);
      return ctx.api.editMessageText(ctx.chat.id, m.message_id, v.text, v.opts);
    }
    const kb = new InlineKeyboard()
      .text('🤝 Qabul qilish', `${prefix}:${g.id}:a`)
      .text('🤖 Bot bilan', `${prefix}:${g.id}:b`)
      .row()
      .text('✖ Bekor qilish', `${prefix}:${g.id}:x`);
    await ctx.reply(`<b>${engine.title}</b>\n${esc(g.creator.name)} raqib qidiryapti.`, { parse_mode: 'HTML', reply_markup: kb });
  });

  bot.callbackQuery(new RegExp(`^${prefix}:(\\w+):(\\w+)$`), async (ctx) => {
    const [, gid, action] = ctx.match;
    const g = games.get(gid);
    if (!g) return ctx.answerCallbackQuery({ text: 'Bu oʻyin allaqachon tugagan.' });
    g.touched = Date.now();
    const uid = ctx.from.id;
    const alert = (text) => ctx.answerCallbackQuery({ text, show_alert: true });

    if (!g.state) {
      // ещё вызов
      const mine = uid === g.creator.id || isOwner(uid);
      if (action === 'x') {
        if (!mine) return alert('Faqat chaqirgan odam bekor qila oladi.');
        games.delete(gid);
        await safe(ctx.editMessageText(`${engine.title}: chaqiruv bekor qilindi.`));
        return ctx.answerCallbackQuery();
      }
      if (action === 'b') {
        if (!mine) return alert('Bot bilan oʻyinni chaqirgan odam boshlaydi.');
        g.vsBot = true;
        await ctx.answerCallbackQuery();
        if (engine.levels) {
          const v = levelView(g);
          return safe(ctx.editMessageText(v.text, v.opts));
        }
        const v = await start(g, BOT_PLAYER);
        return safe(ctx.editMessageText(v.text, v.opts));
      }
      const lv = /^l(\d)$/.exec(action);
      if (lv) {
        if (!mine) return alert('Bot kuchini chaqirgan odam tanlaydi.');
        const level = Number(lv[1]);
        if (!g.vsBot || !engine.levels?.[level]) return ctx.answerCallbackQuery();
        if (g.starting) return ctx.answerCallbackQuery();
        g.starting = true;
        await ctx.answerCallbackQuery({ text: `Daraja: ${engine.levels[level]}. Oʻyin boshlandi!` });
        const v = await start(g, { ...BOT_PLAYER, name: botName(level) }, level);
        return safe(ctx.editMessageText(v.text, v.opts));
      }
      if (action !== 'a' || g.vsBot) return ctx.answerCallbackQuery();
      if (uid === g.creator.id) return alert('Raqib kutilyapti — oʻzingiz bilan oʻynab boʻlmaydi.');
      const v = await start(g, { id: uid, name: userName(ctx.from) });
      await safe(ctx.editMessageText(v.text, v.opts));
      return ctx.answerCallbackQuery({ text: 'Oʻyin boshlandi!' });
    }

    const color = uid === g.white.id ? 'w' : uid === g.black.id ? 'b' : null;
    if (!color) return ctx.answerCallbackQuery({ text: 'Siz bu oʻyinda qatnashmaysiz.' });

    if (action === 'r') {
      games.delete(gid);
      const winner = color === 'w' ? 'b' : 'w';
      const v = render(g, { over: true, winner, text: `${player(g, color).name} taslim boʻldi.` });
      await safe(ctx.editMessageText(v.text, v.opts));
      return ctx.answerCallbackQuery();
    }

    const i = Number(action);
    if (!Number.isInteger(i) || i < 0 || i > 63) return ctx.answerCallbackQuery();
    if (g.thinking) return ctx.answerCallbackQuery({ text: 'Bot oʻylayapti…' });
    const turn = engine.turn(g.state);
    if (color !== turn) return ctx.answerCallbackQuery({ text: `Hozir raqib yuradi: ${player(g, turn).name}.` });

    const res = engine.tap(g.state, i);
    if (res.alert) return ctx.answerCallbackQuery({ text: res.alert });
    await ctx.answerCallbackQuery();
    let st = engine.status(g.state);
    const botNext = !st.over && player(g, engine.turn(g.state)).bot;
    let v = render(g, st);
    await safe(ctx.editMessageText(v.text, v.opts));
    if (botNext) {
      await botTurn(g);
      if (!games.has(gid)) return; // пока бот думал, партию сдали
      st = engine.status(g.state);
      v = render(g, st);
      await safe(ctx.editMessageText(v.text, v.opts));
    }
    if (st.over) games.delete(gid);
  });
}
