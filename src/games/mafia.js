// Мафия в группе: только охотники и мирные жители. Тексты — узбекские.
// Роль и ночной выбор — кнопками в группе: ответ на нажатие видит только нажавший.
import { InlineKeyboard } from 'grammy';
import { esc, userName, rid, safe, shuffle, isGroupChat } from './util.js';

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 20;
const NIGHT_SEC = 60;
const DAY_SEC = 120;

const ROLE = { hunter: '🔫 ovchi', citizen: '🙂 tinch aholi' };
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
  `🎭 <b>Mafiya: ovchilar tinch aholiga qarshi</b>\n\n` +
  `Ovchilar kechasi oʻldiradi, tinch aholi kunduzi kimni haydashni ovozga qoʻyadi. ` +
  `Kamida ${MIN_PLAYERS} oʻyinchi kerak, har toʻrt kishiga bitta ovchi.\n\n` +
  `Oʻyinchilar (${g.players.size}):\n` +
  [...g.players.values()].map((p, i) => `${i + 1}. ${esc(p.name)}`).join('\n');

const lobbyKb = (g) =>
  new InlineKeyboard()
    .text('✋ Oʻynayman', `m:${g.id}:join`)
    .text('🚪 Chiqish', `m:${g.id}:leave`)
    .row()
    .text('▶️ Boshlash', `m:${g.id}:start`);

const roleBtn = (g, kb) => kb.text('🎭 Mening rolim', `m:${g.id}:role`);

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
  await safe(g.api.editMessageText(g.chatId, g.lobbyMsg, lobbyText(g) + '\n\nQabul yopildi.', { parse_mode: 'HTML' }));
  await send(
    g,
    `🎭 <b>Oʻyin boshlandi!</b> Oʻyinchilar: ${ids.length}, ovchilar: ${h}.\n` +
      `Rolingizni tugma orqali bilib oling — javobni faqat siz koʻrasiz.`,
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
    `🌙 <b>${round}-kecha.</b> Shahar uxlaydi.\n` +
      `Ovchilar, qurbonni tanlang. Kim nimani bosganini faqat bot koʻradi. Vaqt — ${NIGHT_SEC} soniya.`,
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
    await send(g, `☀️ <b>Tong.</b> Bu kecha ovchilar oʻldirdi: <b>${esc(victim.name)}</b> (${ROLE[victim.role]}).`);
  } else {
    await send(g, `☀️ <b>Tong.</b> Bu kecha hech kim halok boʻlmadi.`);
  }
  if (!(await checkWin(g))) await startDay(g);
}

const dayText = (g) => {
  const votes = [...g.dayVotes].map(([from, to]) => {
    const target = to ? esc(g.players.get(to).name) : 'hech kim';
    return `${esc(g.players.get(from).name)} → ${target}`;
  });
  return (
    `☀️ <b>${g.round}-kun.</b> Muhokama qiling va kimni haydashga ovoz bering. ` +
    `Tirik oʻyinchilar ovoz beradi, ovozni oʻzgartirish mumkin. Vaqt — ${DAY_SEC} soniya.\n\n` +
    `Oʻyinda: ${alive(g).map((p) => esc(p.name)).join(', ')}\n\n` +
    (votes.length ? `Ovozlar:\n${votes.join('\n')}` : 'Hali ovoz yoʻq.')
  );
};

const dayKb = (g) => playersKb(g, 'dv', (kb) => kb.text('🤷 Hech kim', `m:${g.id}:dv:0`).row());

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
    await send(g, `⚖️ Shahar haydadi: <b>${esc(out.name)}</b> (${ROLE[out.role]}).`);
  } else {
    await send(g, `⚖️ Shahar kelisha olmadi — hech kim haydalmadi.`);
  }
  if (!(await checkWin(g))) await startNight(g);
}

async function checkWin(g) {
  const a = alive(g);
  const h = a.filter((p) => p.role === 'hunter').length;
  let win = null;
  if (h === 0) win = '🙂 Tinch aholi gʻalaba qildi!';
  else if (h >= a.length - h) win = '🔫 Ovchilar gʻalaba qildi!';
  if (!win) return false;
  finish(g);
  await send(g, `🏁 <b>${win}</b>\n\n${rolesList(g)}`);
  return true;
}

// ---------- регистрация ----------

export function registerMafia(bot, { isOwner }) {
  bot.command('mafia', async (ctx) => {
    if (!isGroupChat(ctx)) return ctx.reply('Mafiya guruhda oʻynaladi.');
    if (games.has(ctx.chat.id)) return ctx.reply('Bu chatda oʻyin allaqachon ketyapti. Toʻxtatish: /stopmafia');
    const g = { id: rid(), chatId: ctx.chat.id, creator: ctx.from.id, phase: 'lobby', players: new Map(), round: 0, api: ctx.api };
    g.players.set(ctx.from.id, { id: ctx.from.id, name: userName(ctx.from), role: null, alive: true });
    games.set(ctx.chat.id, g);
    const m = await ctx.reply(lobbyText(g), { parse_mode: 'HTML', reply_markup: lobbyKb(g) });
    g.lobbyMsg = m.message_id;
  });

  bot.command('stopmafia', async (ctx) => {
    const g = games.get(ctx.chat.id);
    if (!g) return ctx.reply('Bu yerda mafiya oʻyini yoʻq.');
    if (ctx.from.id !== g.creator && !isOwner(ctx.from.id)) return ctx.reply('Oʻyinni faqat uni boshlagan odam toʻxtata oladi.');
    const started = g.phase !== 'lobby';
    finish(g);
    if (!started) await dropKb(g, g.lobbyMsg);
    if (g.phaseMsg) await dropKb(g, g.phaseMsg);
    await ctx.reply('Oʻyin toʻxtatildi.' + (started ? `\n\n${rolesList(g)}` : ''), { parse_mode: 'HTML' });
  });

  bot.callbackQuery(/^m:(\w+):(\w+)(?::(\d+))?$/, async (ctx) => {
    const [, gid, action, arg] = ctx.match;
    const g = games.get(ctx.chat?.id);
    if (!g || g.id !== gid) return ctx.answerCallbackQuery({ text: 'Bu oʻyin allaqachon tugagan.' });
    const uid = ctx.from.id;
    const me = g.players.get(uid);
    const alert = (text) => ctx.answerCallbackQuery({ text, show_alert: true });

    switch (action) {
      case 'join': {
        if (g.phase !== 'lobby') return alert('Qabul allaqachon yopilgan.');
        if (me) return ctx.answerCallbackQuery({ text: 'Siz allaqachon oʻyindasiz.' });
        if (g.players.size >= MAX_PLAYERS) return alert(`Joy yoʻq: koʻpi bilan ${MAX_PLAYERS} kishi.`);
        g.players.set(uid, { id: uid, name: userName(ctx.from), role: null, alive: true });
        await safe(ctx.editMessageText(lobbyText(g), { parse_mode: 'HTML', reply_markup: lobbyKb(g) }));
        return ctx.answerCallbackQuery({ text: 'Siz oʻyindasiz!' });
      }
      case 'leave': {
        if (g.phase !== 'lobby') return alert('Oʻyin allaqachon ketyapti.');
        if (!me) return ctx.answerCallbackQuery({ text: 'Siz roʻyxatda yoʻqsiz.' });
        g.players.delete(uid);
        if (!g.players.size) {
          finish(g);
          await safe(ctx.editMessageText('🎭 Mafiya bekor qilindi.'));
        } else {
          await safe(ctx.editMessageText(lobbyText(g), { parse_mode: 'HTML', reply_markup: lobbyKb(g) }));
        }
        return ctx.answerCallbackQuery({ text: 'Siz chiqdingiz.' });
      }
      case 'start': {
        if (g.phase !== 'lobby') return ctx.answerCallbackQuery();
        if (uid !== g.creator && !isOwner(uid)) return alert('Faqat oʻyinni ochgan odam boshlaydi.');
        if (g.players.size < MIN_PLAYERS) return alert(`Kamida ${MIN_PLAYERS} oʻyinchi kerak, hozir ${g.players.size}.`);
        await ctx.answerCallbackQuery();
        return startGame(g);
      }
      case 'role': {
        if (!me) return alert('Siz bu oʻyinda qatnashmaysiz.');
        if (!me.role) return alert('Oʻyin hali boshlanmadi.');
        let text = `Siz — ${ROLE[me.role]}.`;
        if (me.role === 'hunter') {
          const mates = [...g.players.values()].filter((p) => p.role === 'hunter' && p.id !== uid);
          text += mates.length ? ` Boshqa ovchilar: ${mates.map((p) => p.name).join(', ')}.` : ' Siz yagona ovchisiz.';
          text += ' Kechasi qurbonni uning ismi yozilgan tugma bilan tanlang.';
        } else {
          text += ' Kunduzi ovchilarni aniqlang va ularga qarshi ovoz bering.';
        }
        if (!me.alive) text += ' Siz oʻyindan chiqdingiz.';
        return alert(text.slice(0, 200));
      }
      case 'nv': {
        if (g.phase !== 'night') return ctx.answerCallbackQuery({ text: 'Kecha tugadi.' });
        if (!me?.alive || me.role !== 'hunter') return alert('Kechasi faqat ovchilar tanlaydi.');
        const target = g.players.get(Number(arg));
        if (!target?.alive) return alert('Bu oʻyinchi allaqachon chiqib ketgan.');
        if (target.role === 'hunter') return alert('Bu ovchi — boshqasini tanlang.');
        g.nightVotes.set(uid, target.id);
        await alert(`Tanlovingiz: ${target.name}. Kecha tugaguncha fikringizni oʻzgartirish mumkin.`);
        const hunters = alive(g).filter((p) => p.role === 'hunter');
        if (hunters.every((p) => g.nightVotes.has(p.id))) await endNight(g, g.round);
        return;
      }
      case 'dv': {
        if (g.phase !== 'day') return ctx.answerCallbackQuery({ text: 'Ovoz berish tugadi.' });
        if (!me?.alive) return alert('Faqat tirik oʻyinchilar ovoz beradi.');
        const targetId = Number(arg);
        if (targetId && !g.players.get(targetId)?.alive) return alert('Bu oʻyinchi allaqachon chiqib ketgan.');
        g.dayVotes.set(uid, targetId);
        await safe(ctx.editMessageText(dayText(g), { parse_mode: 'HTML', reply_markup: dayKb(g) }));
        await ctx.answerCallbackQuery({ text: 'Ovoz qabul qilindi.' });
        if (alive(g).every((p) => g.dayVotes.has(p.id))) await endDay(g, g.round);
        return;
      }
      default:
        return ctx.answerCallbackQuery();
    }
  });
}
