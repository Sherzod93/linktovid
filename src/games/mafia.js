// Мафия в группе: только охотники и мирные жители.
// Роль и ночной выбор — кнопками в группе: ответ на нажатие видит только нажавший.
import { InlineKeyboard } from 'grammy';
import { esc, userName, rid, safe, shuffle, isGroupChat } from './util.js';

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 20;
const NIGHT_SEC = 60;
const DAY_SEC = 120;

const ROLE = { hunter: '🔫 охотник', citizen: '🙂 мирный житель' };
const huntersCount = (n) => Math.max(1, Math.floor(n / 4)); // 4–7 → 1, 8–11 → 2, …

const games = new Map(); // chatId → игра

const alive = (g) => [...g.players.values()].filter((p) => p.alive);
const send = (g, text, kb) =>
  g.api.sendMessage(g.chatId, text, { parse_mode: 'HTML', reply_markup: kb });
const dropKb = (g, msgId) =>
  safe(g.api.editMessageReplyMarkup(g.chatId, msgId, { reply_markup: { inline_keyboard: [] } }));

function finish(g) {
  clearTimeout(g.timer);
  g.phase = 'over';
  games.delete(g.chatId);
}

/** Победитель голосования: при равенстве — случайный из лидеров (allowTie) или никто. */
function top(votes, allowTie) {
  const tally = new Map();
  for (const t of votes.values()) tally.set(t, (tally.get(t) ?? 0) + 1);
  if (!tally.size) return null;
  const max = Math.max(...tally.values());
  const leaders = [...tally].filter(([, n]) => n === max).map(([id]) => id);
  if (leaders.length > 1 && !allowTie) return null;
  return leaders[Math.floor(Math.random() * leaders.length)];
}

const rolesList = (g) =>
  [...g.players.values()]
    .map((p) => `${p.alive ? '' : '💀 '}${esc(p.name)} — ${ROLE[p.role]}`)
    .join('\n');

// ---------- набор ----------

const lobbyText = (g) =>
  `🎭 <b>Мафия: охотники против мирных</b>\n\n` +
  `Охотники ночью убивают, мирные днём голосуют, кого изгнать. ` +
  `Нужно от ${MIN_PLAYERS} игроков, охотник — один на каждых четырёх.\n\n` +
  `Игроки (${g.players.size}):\n` +
  [...g.players.values()].map((p, i) => `${i + 1}. ${esc(p.name)}`).join('\n');

const lobbyKb = (g) =>
  new InlineKeyboard()
    .text('✋ Играю', `m:${g.id}:join`)
    .text('🚪 Выйти', `m:${g.id}:leave`)
    .row()
    .text('▶️ Начать', `m:${g.id}:start`);

const roleBtn = (g, kb) => kb.text('🎭 Моя роль', `m:${g.id}:role`);

function playersKb(g, action, extra) {
  const kb = new InlineKeyboard();
  alive(g).forEach((p, i) => {
    kb.text(p.name.slice(0, 28), `m:${g.id}:${action}:${p.id}`);
    if (i % 2) kb.row();
  });
  kb.row();
  if (extra) extra(kb);
  return roleBtn(g, kb);
}

// ---------- ход игры ----------

async function startGame(g) {
  const ids = shuffle([...g.players.keys()]);
  const h = huntersCount(ids.length);
  ids.forEach((id, i) => (g.players.get(id).role = i < h ? 'hunter' : 'citizen'));
  g.phase = 'started';
  await safe(g.api.editMessageText(g.chatId, g.lobbyMsg, lobbyText(g) + '\n\nНабор закрыт.', { parse_mode: 'HTML' }));
  await send(
    g,
    `🎭 <b>Игра началась!</b> Игроков: ${ids.length}, охотников: ${h}.\n` +
      `Узнайте свою роль кнопкой — ответ увидите только вы.`,
    roleBtn(g, new InlineKeyboard()),
  );
  await startNight(g);
}

async function startNight(g) {
  g.phase = 'night';
  g.round++;
  g.nightVotes = new Map();
  const round = g.round;
  const m = await send(
    g,
    `🌙 <b>Ночь ${round}.</b> Город засыпает.\n` +
      `Охотники, выберите жертву. Кто что нажал, видит только бот. Время — ${NIGHT_SEC} с.`,
    playersKb(g, 'nv'),
  );
  g.phaseMsg = m.message_id;
  g.timer = setTimeout(() => endNight(g, round).catch(console.error), NIGHT_SEC * 1000);
}

async function endNight(g, round) {
  if (g.phase !== 'night' || g.round !== round) return;
  clearTimeout(g.timer);
  g.phase = 'resolving';
  await dropKb(g, g.phaseMsg);
  const victim = g.players.get(top(g.nightVotes, true));
  if (victim) {
    victim.alive = false;
    await send(g, `☀️ <b>Утро.</b> Этой ночью охотники убили: <b>${esc(victim.name)}</b> (${ROLE[victim.role]}).`);
  } else {
    await send(g, `☀️ <b>Утро.</b> Этой ночью никто не погиб.`);
  }
  if (!(await checkWin(g))) await startDay(g);
}

const dayText = (g) => {
  const votes = [...g.dayVotes].map(([from, to]) => {
    const target = to ? esc(g.players.get(to).name) : 'никого';
    return `${esc(g.players.get(from).name)} → ${target}`;
  });
  return (
    `☀️ <b>День ${g.round}.</b> Обсудите и проголосуйте, кого изгнать. ` +
    `Голосуют живые игроки, голос можно сменить. Время — ${DAY_SEC} с.\n\n` +
    `В игре: ${alive(g).map((p) => esc(p.name)).join(', ')}\n\n` +
    (votes.length ? `Голоса:\n${votes.join('\n')}` : 'Голосов пока нет.')
  );
};

const dayKb = (g) => playersKb(g, 'dv', (kb) => kb.text('🤷 Никого', `m:${g.id}:dv:0`).row());

async function startDay(g) {
  g.phase = 'day';
  g.dayVotes = new Map();
  const round = g.round;
  const m = await send(g, dayText(g), dayKb(g));
  g.phaseMsg = m.message_id;
  g.timer = setTimeout(() => endDay(g, round).catch(console.error), DAY_SEC * 1000);
}

async function endDay(g, round) {
  if (g.phase !== 'day' || g.round !== round) return;
  clearTimeout(g.timer);
  g.phase = 'resolving';
  await dropKb(g, g.phaseMsg);
  const outId = top(g.dayVotes, false); // ничья или «никого» — никто не изгнан
  const out = outId ? g.players.get(outId) : null;
  if (out) {
    out.alive = false;
    await send(g, `⚖️ Город изгнал: <b>${esc(out.name)}</b> (${ROLE[out.role]}).`);
  } else {
    await send(g, `⚖️ Город не договорился — никто не изгнан.`);
  }
  if (!(await checkWin(g))) await startNight(g);
}

async function checkWin(g) {
  const a = alive(g);
  const h = a.filter((p) => p.role === 'hunter').length;
  let win = null;
  if (h === 0) win = '🙂 Мирные жители победили!';
  else if (h >= a.length - h) win = '🔫 Охотники победили!';
  if (!win) return false;
  finish(g);
  await send(g, `🏁 <b>${win}</b>\n\n${rolesList(g)}`);
  return true;
}

// ---------- регистрация ----------

export function registerMafia(bot, { isOwner }) {
  bot.command('mafia', async (ctx) => {
    if (!isGroupChat(ctx)) return ctx.reply('В мафию играют в группе.');
    if (games.has(ctx.chat.id)) return ctx.reply('Игра в этом чате уже идёт. Остановить: /stopmafia');
    const g = { id: rid(), chatId: ctx.chat.id, creator: ctx.from.id, phase: 'lobby', players: new Map(), round: 0, api: ctx.api };
    g.players.set(ctx.from.id, { id: ctx.from.id, name: userName(ctx.from), role: null, alive: true });
    games.set(ctx.chat.id, g);
    const m = await ctx.reply(lobbyText(g), { parse_mode: 'HTML', reply_markup: lobbyKb(g) });
    g.lobbyMsg = m.message_id;
  });

  bot.command('stopmafia', async (ctx) => {
    const g = games.get(ctx.chat.id);
    if (!g) return ctx.reply('Игры в мафию здесь нет.');
    if (ctx.from.id !== g.creator && !isOwner(ctx.from.id)) return ctx.reply('Остановить игру может тот, кто её начал.');
    const started = g.phase !== 'lobby';
    finish(g);
    if (!started) await dropKb(g, g.lobbyMsg);
    if (g.phaseMsg) await dropKb(g, g.phaseMsg);
    await ctx.reply('Игра остановлена.' + (started ? `\n\n${rolesList(g)}` : ''), { parse_mode: 'HTML' });
  });

  bot.callbackQuery(/^m:(\w+):(\w+)(?::(\d+))?$/, async (ctx) => {
    const [, gid, action, arg] = ctx.match;
    const g = games.get(ctx.chat?.id);
    if (!g || g.id !== gid) return ctx.answerCallbackQuery({ text: 'Эта игра уже закончилась.' });
    const uid = ctx.from.id;
    const me = g.players.get(uid);
    const alert = (text) => ctx.answerCallbackQuery({ text, show_alert: true });

    switch (action) {
      case 'join': {
        if (g.phase !== 'lobby') return alert('Набор уже закрыт.');
        if (me) return ctx.answerCallbackQuery({ text: 'Вы уже в игре.' });
        if (g.players.size >= MAX_PLAYERS) return alert(`Мест нет: максимум ${MAX_PLAYERS}.`);
        g.players.set(uid, { id: uid, name: userName(ctx.from), role: null, alive: true });
        await safe(ctx.editMessageText(lobbyText(g), { parse_mode: 'HTML', reply_markup: lobbyKb(g) }));
        return ctx.answerCallbackQuery({ text: 'Вы в игре!' });
      }
      case 'leave': {
        if (g.phase !== 'lobby') return alert('Игра уже идёт.');
        if (!me) return ctx.answerCallbackQuery({ text: 'Вас нет в списке.' });
        g.players.delete(uid);
        if (!g.players.size) {
          finish(g);
          await safe(ctx.editMessageText('🎭 Набор в мафию отменён.'));
        } else {
          await safe(ctx.editMessageText(lobbyText(g), { parse_mode: 'HTML', reply_markup: lobbyKb(g) }));
        }
        return ctx.answerCallbackQuery({ text: 'Вы вышли.' });
      }
      case 'start': {
        if (g.phase !== 'lobby') return ctx.answerCallbackQuery();
        if (uid !== g.creator && !isOwner(uid)) return alert('Начать может тот, кто открыл набор.');
        if (g.players.size < MIN_PLAYERS) return alert(`Нужно минимум ${MIN_PLAYERS} игрока, сейчас ${g.players.size}.`);
        await ctx.answerCallbackQuery();
        return startGame(g);
      }
      case 'role': {
        if (!me) return alert('Вы не участвуете в этой игре.');
        if (!me.role) return alert('Игра ещё не началась.');
        let text = `Вы — ${ROLE[me.role]}.`;
        if (me.role === 'hunter') {
          const mates = [...g.players.values()].filter((p) => p.role === 'hunter' && p.id !== uid);
          text += mates.length ? ` Другие охотники: ${mates.map((p) => p.name).join(', ')}.` : ' Вы единственный охотник.';
          text += ' Ночью выберите жертву кнопкой с её именем.';
        } else {
          text += ' Днём вычислите охотников и голосуйте против них.';
        }
        if (!me.alive) text += ' Вы выбыли из игры.';
        return alert(text.slice(0, 200));
      }
      case 'nv': {
        if (g.phase !== 'night') return ctx.answerCallbackQuery({ text: 'Ночь закончилась.' });
        if (!me?.alive || me.role !== 'hunter') return alert('Ночью выбирают только охотники.');
        const target = g.players.get(Number(arg));
        if (!target?.alive) return alert('Этот игрок уже выбыл.');
        if (target.role === 'hunter') return alert('Это охотник — выберите другого.');
        g.nightVotes.set(uid, target.id);
        await alert(`Ваш выбор: ${target.name}. Можно передумать до конца ночи.`);
        const hunters = alive(g).filter((p) => p.role === 'hunter');
        if (hunters.every((p) => g.nightVotes.has(p.id))) await endNight(g, g.round);
        return;
      }
      case 'dv': {
        if (g.phase !== 'day') return ctx.answerCallbackQuery({ text: 'Голосование закончилось.' });
        if (!me?.alive) return alert('Голосуют только живые игроки.');
        const targetId = Number(arg);
        if (targetId && !g.players.get(targetId)?.alive) return alert('Этот игрок уже выбыл.');
        g.dayVotes.set(uid, targetId);
        await safe(ctx.editMessageText(dayText(g), { parse_mode: 'HTML', reply_markup: dayKb(g) }));
        await ctx.answerCallbackQuery({ text: 'Голос принят.' });
        if (alive(g).every((p) => g.dayVotes.has(p.id))) await endDay(g, g.round);
        return;
      }
      default:
        return ctx.answerCallbackQuery();
    }
  });
}
