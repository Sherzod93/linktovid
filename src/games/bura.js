// Бура на двоих. Колода 36 карт, на руках по 3, последняя карта колоды открыта и задаёт козырь.
// Ходят 1–3 картами одной масти, отвечают тем же числом карт. Отвечающий забирает взятку,
// только если побил каждую карту хода (старшей той же масти или козырем на некозырную),
// иначе взятка ходившего, а карты ответа уходят закрытыми. Взявший добирает первым и ходит.
// Очки: туз 11, десятка 10, король 4, дама 3, валет 2, остальные 0; всего 120.
// Выиграл тот, у кого больше 60; 60 на 60 — ничья. Три козыря на руке при своём ходе — «Бура», победа сразу.
import { shuffle } from './util.js';

const SUITS = ['♠', '♣', '♥', '♦'];
const RANKS = ['6', '7', '8', '9', 'В', 'Д', 'К', '10', 'Т']; // по старшинству
const POINTS = { Т: 11, 10: 10, К: 4, Д: 3, В: 2 };

export const label = (c) => c.r + c.s;
const power = (c) => RANKS.indexOf(c.r);
export const points = (cards) => cards.reduce((sum, c) => sum + (POINTS[c.r] ?? 0), 0);
const other = (c) => (c === 'w' ? 'b' : 'w');
const sortHand = (h) => h.sort((a, b) => SUITS.indexOf(a.s) - SUITS.indexOf(b.s) || power(a) - power(b));

/** a бьёт b: старшая той же масти или козырь на некозырную. */
export const beats = (a, b, trump) => (a.s === b.s && power(a) > power(b)) || (a.s === trump && b.s !== trump);

/** Каждую карту хода бьёт своя карта ответа (перебор — карт не больше трёх). */
export function beatsAll(answer, lead, trump) {
  const perm = (arr) => (arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perm([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p])));
  return perm(answer).some((p) => p.every((a, i) => beats(a, lead[i], trump)));
}

/** Добор по одной карте по очереди, взявший первым: при короткой колоде карт поровну. */
function draw(s, first) {
  const order = [first, other(first)];
  while (s.deck.length && order.some((who) => s.hands[who].length < 3)) {
    for (const who of order) if (s.hands[who].length < 3 && s.deck.length) s.hands[who].push(s.deck.shift());
  }
  order.forEach((who) => sortHand(s.hands[who]));
}

export function newDeck() {
  return shuffle(SUITS.flatMap((s) => RANKS.map((r) => ({ s, r }))));
}

export const bura = {
  title: '🃏 Бура',
  icons: { w: '🔹 Первый', b: '🔸 Второй' },

  create(deck = newDeck()) {
    const s = { deck, trumpCard: deck[deck.length - 1], hands: { w: [], b: [] }, taken: { w: [], b: [] }, leader: 'w', table: null, sel: [], last: '' };
    s.trump = s.trumpCard.s;
    draw(s, 'w');
    return s;
  },

  turn: (s) => (s.table ? other(s.leader) : s.leader),

  peek(s, color) {
    const hand = s.hands[color];
    const sel = this.turn(s) === color ? s.sel : []; // выбор есть только у того, кто сейчас ходит
    const cards = hand.map((c, i) => `${i + 1}) ${label(c)}${sel.includes(i) ? '✅' : ''}`);
    return `Ваши карты: ${cards.join('  ') || 'нет'}\nКозырь: ${s.trump}. Взято очков: ${points(s.taken[color])}.`;
  },

  info(s) {
    let t = `Козырь: ${label(s.trumpCard)} · в колоде ${s.deck.length}`;
    if (s.table) t += `\nНа столе: ${s.table.map(label).join(' ')} — нужно ответить ${s.table.length} карт(ами)`;
    return t;
  },

  buttons(s, kb, st) {
    if (st.over) return;
    kb.add('🃏 Мои карты', 'h');
    kb.row();
    const hand = s.hands[this.turn(s)];
    hand.forEach((_, i) => kb.add(`${s.sel.includes(i) ? '✅ ' : ''}Карта ${i + 1}`, `s${i}`));
    kb.row();
    kb.add(s.table ? '⚔ Ответить' : '▶ Сходить', 'p');
  },

  tap(s, action) {
    const who = this.turn(s);
    const hand = s.hands[who];
    const m = /^s([0-2])$/.exec(action);
    if (m) {
      const i = Number(m[1]);
      if (i >= hand.length) return { alert: 'Такой карты нет.' };
      s.sel = s.sel.includes(i) ? s.sel.filter((x) => x !== i) : [...s.sel, i];
      return {};
    }
    if (action !== 'p') return { alert: 'Неизвестное действие.' };
    if (!s.sel.length) return { alert: 'Сначала выберите карты кнопками «Карта N» (свои карты — «🃏 Мои карты»).' };
    const cards = s.sel.map((i) => hand[i]);

    if (!s.table) {
      if (new Set(cards.map((c) => c.s)).size > 1) return { alert: 'Ходить можно только картами одной масти.' };
      s.table = cards;
      s.hands[who] = hand.filter((_, i) => !s.sel.includes(i));
      s.sel = [];
      return {};
    }

    if (cards.length !== s.table.length) return { alert: `Нужно положить столько же карт: ${s.table.length}.` };
    const lead = s.table;
    s.hands[who] = hand.filter((_, i) => !s.sel.includes(i));
    s.sel = [];
    const won = beatsAll(cards, lead, s.trump);
    const winner = won ? who : s.leader;
    s.taken[winner].push(...lead, ...cards);
    s.last = won
      ? `${lead.map(label).join(' ')} побиты: ${cards.map(label).join(' ')}`
      : `${lead.map(label).join(' ')} не побиты — взятка ходившего`;
    s.table = null;
    s.leader = winner;
    draw(s, winner);
    return {};
  },

  status(s) {
    if (!s.table) {
      const hand = s.hands[s.leader];
      if (hand.length === 3 && hand.every((c) => c.s === s.trump)) {
        return { over: true, winner: s.leader, text: `Бура — три козыря: ${hand.map(label).join(' ')}!` };
      }
    }
    if (s.table || s.hands.w.length || s.hands.b.length) return { over: false, text: '' };
    const w = points(s.taken.w);
    const b = points(s.taken.b);
    const text = `Очки: ${this.icons.w} — ${w}, ${this.icons.b} — ${b}.`;
    if (w === b) return { over: true, winner: null, text: `${text} Ничья.` };
    return { over: true, winner: w > b ? 'w' : 'b', text };
  },
};
