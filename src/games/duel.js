// Партия на двоих (шахматы, шашки, бура): вызов → принятие → игра кнопками в сообщении группы.
// Движок без buttons() рисуется доской 8×8 и получает в tap() номер клетки;
// с buttons() — рисует свои кнопки и получает в tap() строку действия.
import { InlineKeyboard } from 'grammy';
import { esc, userName, rid, safe, isGroupChat } from './util.js';

const IDLE_MS = 24 * 3600 * 1000; // брошенные партии забываем через сутки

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
        ? `🏁 <b>${st.text} Победа: ${engine.icons[st.winner]} — ${esc(player(g, st.winner).name)}</b>`
        : `🏁 <b>${st.text}</b>`;
    } else {
      text += `Ход: ${engine.icons[turn]} — ${esc(player(g, turn).name)}`;
      if (st.text) text += `\n<b>${st.text}</b>`;
    }
    if (s.last) text += `\nПоследний ход: ${esc(s.last)}`;
    if (engine.info) text += `\n\n${esc(engine.info(s))}`;

    const kb = new InlineKeyboard();
    if (engine.buttons) {
      // своя раскладка кнопок (карты): add(текст, действие), row() — новая строка
      engine.buttons(s, {
        add: (label, act) => kb.text(label, `${prefix}:${g.id}:${act}`),
        row: () => kb.row(),
      }, st);
    } else {
      for (let r = 0; r < 8; r++) {
        if (r) kb.row();
        for (let c = 0; c < 8; c++) kb.text(engine.cell(s, r * 8 + c), `${prefix}:${g.id}:${r * 8 + c}`);
      }
    }
    if (!st.over) kb.row().text('🏳 Сдаться', `${prefix}:${g.id}:r`);
    return { text, opts: { parse_mode: 'HTML', reply_markup: kb } };
  }

  bot.command(cmd, async (ctx) => {
    if (!isGroupChat(ctx)) return ctx.reply('Играть можно в группе.');
    const g = { id: rid(), creator: { id: ctx.from.id, name: userName(ctx.from) }, touched: Date.now() };
    games.set(g.id, g);
    const kb = new InlineKeyboard().text('🤝 Принять вызов', `${prefix}:${g.id}:a`).text('✖ Отмена', `${prefix}:${g.id}:x`);
    await ctx.reply(`<b>${engine.title}</b>\n${esc(g.creator.name)} ищет соперника.`, { parse_mode: 'HTML', reply_markup: kb });
  });

  bot.callbackQuery(new RegExp(`^${prefix}:(\\w+):(\\w+)$`), async (ctx) => {
    const [, gid, action] = ctx.match;
    const g = games.get(gid);
    if (!g) return ctx.answerCallbackQuery({ text: 'Эта партия уже закончилась.' });
    g.touched = Date.now();
    const uid = ctx.from.id;
    const alert = (text) => ctx.answerCallbackQuery({ text, show_alert: true });

    if (!g.state) {
      // ещё вызов
      if (action === 'x') {
        if (uid !== g.creator.id && !isOwner(uid)) return alert('Отменить может тот, кто вызвал.');
        games.delete(gid);
        await safe(ctx.editMessageText(`${engine.title}: вызов отменён.`));
        return ctx.answerCallbackQuery();
      }
      if (action !== 'a') return ctx.answerCallbackQuery();
      if (uid === g.creator.id) return alert('Ждём соперника — с самим собой играть нельзя.');
      const rival = { id: uid, name: userName(ctx.from) };
      [g.white, g.black] = Math.random() < 0.5 ? [g.creator, rival] : [rival, g.creator];
      g.state = engine.create();
      const v = render(g);
      await safe(ctx.editMessageText(v.text, v.opts));
      return ctx.answerCallbackQuery({ text: 'Партия началась!' });
    }

    const color = uid === g.white.id ? 'w' : uid === g.black.id ? 'b' : null;
    if (!color) return ctx.answerCallbackQuery({ text: 'Вы не участвуете в этой партии.' });

    if (action === 'r') {
      games.delete(gid);
      const winner = color === 'w' ? 'b' : 'w';
      const v = render(g, { over: true, winner, text: `Партию сдал(а) ${player(g, color).name}.` });
      await safe(ctx.editMessageText(v.text, v.opts));
      return ctx.answerCallbackQuery();
    }

    // подсмотреть свою руку можно в любой момент — ответ видит только нажавший
    if (action === 'h' && engine.peek) return alert(engine.peek(g.state, color));

    let arg = action;
    if (!engine.buttons) {
      arg = Number(action);
      if (!Number.isInteger(arg) || arg < 0 || arg > 63) return ctx.answerCallbackQuery();
    }
    const turn = engine.turn(g.state);
    if (color !== turn) return ctx.answerCallbackQuery({ text: `Сейчас ход соперника: ${player(g, turn).name}.` });

    const res = engine.tap(g.state, arg);
    if (res.alert) return ctx.answerCallbackQuery({ text: res.alert });
    const st = engine.status(g.state);
    if (st.over) games.delete(gid);
    const v = render(g, st);
    await safe(ctx.editMessageText(v.text, v.opts));
    return ctx.answerCallbackQuery();
  });
}
