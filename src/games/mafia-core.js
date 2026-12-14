// Мафия: охотники против мирных — правила без Telegram, для Mini App (src/web/adapters.js). Ночью живые охотники выбирают жертву (ничья — случайный
// из лидеров), днём все живые голосуют, кого изгнать (ничья или «никого» — никто не изгнан).
// Мирные побеждают, когда охотников не осталось; охотники — когда их не меньше, чем мирных.
import { shuffle } from './util.js';

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 20;
export const NIGHT_SEC = 30;
export const DAY_SEC = 30;
export const EXTEND_SEC = 30; // кнопка «+30 s»: любой в комнате, и зритель, без ограничений
export const ROLE = { hunter: '🔫 ovchi', citizen: '🙂 oddiy oʻyinchi' };
export const huntersCount = (n) => Math.max(1, Math.floor(n / 4)); // 4–7 → 1, 8–11 → 2, …

/** Победитель голосования: при равенстве — случайный из лидеров (allowTie) или никто. 0 — «никого». */
export function top(votes, allowTie) {
  const tally = new Map();
  for (const t of votes.values()) tally.set(t, (tally.get(t) ?? 0) + 1);
  if (!tally.size) return null;
  const max = Math.max(...tally.values());
  const leaders = [...tally].filter(([, n]) => n === max).map(([id]) => id);
  if (leaders.length > 1 && !allowTie) return null;
  return leaders[Math.floor(Math.random() * leaders.length)];
}

/** Кто победил: 'citizen', 'hunter' или null — игра идёт. alive — роли живых. */
export function winnerOf(aliveRoles) {
  const h = aliveRoles.filter((r) => r === 'hunter').length;
  if (h === 0) return 'citizen';
  if (h >= aliveRoles.length - h) return 'hunter';
  return null;
}
export const WIN_TEXT = { citizen: '🙂 Oddiy oʻyinchilar gʻalaba qildi!', hunter: '🔫 Ovchilar gʻalaba qildi!' };

/** Раздать роли: { id → 'hunter' | 'citizen' }. */
export function dealRoles(ids) {
  const order = shuffle([...ids]);
  const h = huntersCount(ids.length);
  return Object.fromEntries(order.map((id, i) => [id, i < h ? 'hunter' : 'citizen']));
}

// ---------- партия целиком (Mini App): фазы с дедлайнами, голоса, журнал ----------

export const mafia = {
  create(ids, now = Date.now()) {
    const s = { ids: [...ids], roles: dealRoles(ids), alive: new Set(ids), phase: null, round: 0, votes: new Map(), deadline: 0, log: [], winner: null };
    s.log.push(`🎭 Oʻyin boshlandi. Oʻyinchilar: ${ids.length}, ovchilar: ${huntersCount(ids.length)}.`);
    startNight(s, now);
    return s;
  },

  /** Кто сейчас голосует: ночью — живые охотники, днём — все живые. */
  voters(s) {
    if (s.winner) return [];
    const alive = [...s.alive];
    return s.phase === 'night' ? alive.filter((id) => s.roles[id] === 'hunter') : alive;
  },

  /** За кого можно голосовать этому игроку сейчас (0 — «никого», только днём). */
  targets(s, uid) {
    if (!this.voters(s).includes(uid)) return [];
    const alive = [...s.alive];
    if (s.phase === 'night') return alive.filter((id) => s.roles[id] !== 'hunter');
    return [...alive.filter((id) => id !== uid), 0];
  },

  /** Снять свой голос, пока фаза идёт; null — снят, иначе текст отказа. */
  unvote(s, uid) {
    if (s.winner) return 'Oʻyin tugagan.';
    if (!s.votes.has(uid)) return 'Siz hali ovoz bermagansiz.';
    s.votes.delete(uid);
    return null;
  },

  /** Голос; null — принят, иначе текст отказа. Все проголосовали — фаза кончается сразу. */
  vote(s, uid, target, names, now = Date.now()) {
    if (s.winner) return 'Oʻyin tugagan.';
    if (!s.alive.has(uid)) return 'Siz oʻyindan chiqqansiz.';
    if (!this.voters(s).includes(uid)) return 'Kechasi faqat ovchilar tanlaydi.';
    if (!this.targets(s, uid).includes(target)) {
      if (s.phase === 'night' && s.roles[target] === 'hunter') return 'Bu ovchi — boshqasini tanlang.';
      return 'Bu oʻyinchini tanlab boʻlmaydi.';
    }
    s.votes.set(uid, target);
    if (this.voters(s).every((id) => s.votes.has(id))) this.resolve(s, names, now);
    return null;
  },

  /**
   * Может ли человек продлить фазу: любой, кто в комнате, — игрок, выбывший или зритель,
   * сколько угодно раз. Кого пускать в комнату, решает сервер (группа или владелец).
   */
  canExtend(s) {
    return !s.winner;
  },

  /** «+30 s»: продлить фазу; null — принято, иначе текст отказа. */
  extend(s, uid, names) {
    if (s.winner) return 'Oʻyin tugagan.';
    s.deadline += EXTEND_SEC * 1000;
    if (s.phase === 'day') s.log.push(`⏳ ${names(uid) ?? 'Tomoshabin'} ovoz berish vaqtini ${EXTEND_SEC} soniyaga uzaytirdi.`);
    return null;
  },

  /** Фаза кончилась (время вышло или все проголосовали): итог, проверка победы, следующая фаза. */
  resolve(s, names, now = Date.now()) {
    if (s.winner) return;
    const name = (id) => names(id) ?? '?';
    if (s.phase === 'night') {
      const victim = top(s.votes, true);
      if (victim) {
        s.alive.delete(victim);
        s.log.push(`☀️ ${s.round}-tong. Ovchilar oʻldirdi: ${name(victim)} (${ROLE[s.roles[victim]]}).`);
      } else s.log.push(`☀️ ${s.round}-tong. Bu kecha hech kim halok boʻlmadi.`);
      if (!finished(s)) startDay(s, now);
    } else {
      const out = top(s.votes, false);
      if (out) {
        s.alive.delete(out);
        s.log.push(`⚖️ Shahar haydadi: ${name(out)} (${ROLE[s.roles[out]]}).`);
      } else s.log.push('⚖️ Shahar kelisha olmadi — hech kim haydalmadi.');
      if (!finished(s)) startNight(s, now);
    }
  },

  /** Игрок вышел из игры: выбывает, его голос снимается. */
  leave(s, uid, names, now = Date.now()) {
    if (s.winner || !s.alive.has(uid)) return 'Siz oʻyinda emassiz.';
    s.alive.delete(uid);
    s.votes.delete(uid);
    for (const [from, to] of s.votes) if (to === uid) s.votes.delete(from);
    s.log.push(`🚪 ${names(uid)} oʻyindan chiqdi (${ROLE[s.roles[uid]]}).`);
    if (finished(s)) return null;
    const voters = this.voters(s);
    if (voters.length && voters.every((id) => s.votes.has(id))) this.resolve(s, names, now);
    return null;
  },

  status(s) {
    if (!s.winner) return { over: false, text: '' };
    return { over: true, winner: s.winner, text: WIN_TEXT[s.winner] };
  },
};

function finished(s) {
  const w = winnerOf([...s.alive].map((id) => s.roles[id]));
  if (!w) return false;
  s.winner = w;
  s.phase = 'over';
  s.deadline = 0;
  s.log.push(`🏁 ${WIN_TEXT[w]}`);
  return true;
}

function startNight(s, now) {
  s.phase = 'night';
  s.round++;
  s.votes = new Map();
  s.deadline = now + NIGHT_SEC * 1000;
  s.log.push(`🌙 ${s.round}-kecha. Shahar uxlaydi, ovchilar qurbon tanlaydi.`);
}

function startDay(s, now) {
  s.phase = 'day';
  s.votes = new Map();
  s.deadline = now + DAY_SEC * 1000;
}
