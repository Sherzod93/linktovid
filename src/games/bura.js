// Бура на 2–6 игроков — правила без Telegram. Игроки — любые ключи (Telegram ID), по кругу в порядке order.
// Колода 36 карт, на руках по 3, последняя карта колоды открыта и задаёт козырь.
// Ходящий кладёт 1–3 карты одной масти; остальные по кругу отвечают тем же числом карт.
// Ответ «бьёт», если каждую из сильнейших карт на столе (сначала — карты хода) бьёт своя карта ответа:
// старшая той же масти или козырь на некозырную. Тогда сильнейшими становятся карты ответа.
// Взятку (все карты круга) забирает владелец сильнейших карт, он первым добирает и ходит.
// Добор по одной карте по кругу. Очки: туз 11, десятка 10, король 4, дама 3, валет 2, всего 120.
// Колода кончилась и карты остались только у одного — они идут ему в очки. Побеждает больше всех очков.
// Три козыря на руке при своём ходе — «Бура», победа сразу.
import { shuffle } from './util.js';
import { buraBotPick } from './ai.js';

const SUITS = ['♠', '♣', '♥', '♦'];
// V — valet, D — dama, K — qirol, T — tuz
const RANKS = ['6', '7', '8', '9', 'V', 'D', 'K', '10', 'T']; // по старшинству
const POINTS = { T: 11, 10: 10, K: 4, D: 3, V: 2 };
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

export const label = (c) => c.r + c.s;
const power = (c) => RANKS.indexOf(c.r);
export const points = (cards) => cards.reduce((sum, c) => sum + (POINTS[c.r] ?? 0), 0);
const sortHand = (h) => h.sort((a, b) => SUITS.indexOf(a.s) - SUITS.indexOf(b.s) || power(a) - power(b));

/** a бьёт b: старшая той же масти или козырь на некозырную. */
export const beats = (a, b, trump) => (a.s === b.s && power(a) > power(b)) || (a.s === trump && b.s !== trump);

/** Каждую карту target бьёт своя карта answer (перебор — карт не больше трёх). */
export function beatsAll(answer, target, trump) {
  const perm = (arr) => (arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perm([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p])));
  return perm(answer).some((p) => p.every((a, i) => beats(a, target[i], trump)));
}

export const newDeck = () => shuffle(SUITS.flatMap((s) => RANKS.map((r) => ({ s, r }))));

/** Игроки по кругу, начиная с first; выбывшие (сдавшиеся) пропускаются. */
function seats(s, first) {
  const i = s.order.indexOf(first);
  return [...s.order.slice(i), ...s.order.slice(0, i)].filter((id) => !s.out.has(id));
}
/** Кто ещё в игре и с картами. */
const withCards = (s, first = s.order[0]) => seats(s, first).filter((id) => s.hands[id].length);

function draw(s, first) {
  const round = seats(s, first);
  while (s.deck.length && round.some((id) => s.hands[id].length < 3)) {
    for (const id of round) if (s.hands[id].length < 3 && s.deck.length) s.hands[id].push(s.deck.shift());
  }
  round.forEach((id) => sortHand(s.hands[id]));
}

/** Круг закончен: взятка владельцу сильнейших карт, добор, следующий ход. */
function resolve(s) {
  const t = s.table;
  const winner = t.bestBy;
  s.taken[winner].push(...t.lead, ...t.answers.flatMap((a) => a.cards));
  s.lastTrick = { winner, lead: t.lead, best: t.best, beaten: winner !== t.by };
  s.table = null;
  draw(s, winner);
  s.leader = withCards(s, winner)[0] ?? winner; // у взявшего карт нет — ходит следующий с картами
}

export const bura = {
  create(ids, deck = newDeck()) {
    const s = {
      order: [...ids], deck, trumpCard: deck[deck.length - 1], hands: {}, taken: {}, out: new Set(),
      leader: ids[0], table: null, sel: [], lastTrick: null,
    };
    s.trump = s.trumpCard.s;
    for (const id of ids) {
      s.hands[id] = [];
      s.taken[id] = [];
    }
    draw(s, ids[0]);
    return s;
  },

  /** Чьё сейчас действие. */
  turn: (s) => (s.table ? s.table.need[0] : s.leader),

  peek(s, id) {
    const sel = this.turn(s) === id ? s.sel : [];
    const cards = s.hands[id].map((c, i) => `${i + 1}) ${label(c)}${sel.includes(i) ? '✅' : ''}`);
    return `Kartalaringiz: ${cards.join('  ') || 'yoʻq'}\nKozir: ${s.trump}. Ochkolaringiz: ${points(s.taken[id])}.`;
  },

  /** Бот делает своё действие (ход или ответ) за того, чья сейчас очередь. */
  botPlay(s) {
    const who = this.turn(s);
    s.sel = buraBotPick(s, who, { beatsAll, maxLead: s.table ? 0 : this.maxLead(s) });
    return this.tap(s, 'p');
  },

  /** Сколько карт можно положить ходом: не больше, чем есть у каждого, кто будет отвечать. */
  maxLead(s) {
    const others = withCards(s, s.leader).filter((id) => id !== s.leader);
    return Math.min(s.hands[s.leader].length, ...others.map((id) => s.hands[id].length));
  },

  tap(s, action) {
    const who = this.turn(s);
    const hand = s.hands[who];
    const m = /^s([0-2])$/.exec(action);
    if (m) {
      const i = Number(m[1]);
      if (i >= hand.length) return { alert: 'Bunday karta yoʻq.' };
      s.sel = s.sel.includes(i) ? s.sel.filter((x) => x !== i) : [...s.sel, i];
      return {};
    }
    if (action !== 'p') return { alert: 'Nomaʼlum amal.' };
    if (!s.sel.length) return { alert: 'Avval «Karta N» tugmalari bilan karta tanlang (oʻz kartalaringiz — «🃏 Kartalarim»).' };
    const cards = s.sel.map((i) => hand[i]);

    if (!s.table) {
      if (new Set(cards.map((c) => c.s)).size > 1) return { alert: 'Faqat bir xil mastli kartalar bilan yurish mumkin.' };
      const max = this.maxLead(s);
      if (cards.length > max) return { alert: `Hozir ${max} tadan koʻp tashlab boʻlmaydi: raqiblarda shuncha karta bor.` };
      s.hands[who] = hand.filter((_, i) => !s.sel.includes(i));
      s.sel = [];
      const need = withCards(s, who).filter((id) => id !== who);
      s.table = { by: who, lead: cards, best: cards, bestBy: who, answers: [], need };
      if (!need.length) resolve(s);
      return {};
    }

    const t = s.table;
    if (cards.length !== t.lead.length) return { alert: `Shuncha karta tashlash kerak: ${t.lead.length}.` };
    s.hands[who] = hand.filter((_, i) => !s.sel.includes(i));
    s.sel = [];
    const beat = beatsAll(cards, t.best, s.trump);
    t.answers.push({ by: who, cards, beat });
    if (beat) {
      t.best = cards;
      t.bestBy = who;
    }
    t.need.shift();
    if (!t.need.length) resolve(s);
    return {};
  },

  /** Игрок сдаётся: его карты уходят из игры, взятые остаются, победить он уже не может. */
  resign(s, id) {
    s.out.add(id);
    s.hands[id] = [];
    if (this.turn(s) === id) s.sel = [];
    if (s.table) {
      s.table.need = s.table.need.filter((x) => x !== id);
      if (!s.table.need.length) resolve(s);
    } else if (s.leader === id) {
      s.leader = withCards(s, id)[0] ?? id;
    }
  },

  status(s) {
    const scores = () => s.order.map((id) => ({ id, pts: points(s.taken[id]), out: s.out.has(id) }));
    const inGame = s.order.filter((id) => !s.out.has(id));
    if (inGame.length < 2) return { over: true, winners: inGame, scores: scores(), text: 'Qolganlar taslim boʻldi.' };
    if (!s.table) {
      const hand = s.hands[s.leader];
      if (hand.length === 3 && hand.every((c) => c.s === s.trump)) {
        return { over: true, winners: [s.leader], scores: scores(), text: `Bura — uchta kozir: ${hand.map(label).join(' ')}!` };
      }
      if (!s.deck.length && withCards(s).length < 2) {
        for (const id of s.order) {
          s.taken[id].push(...s.hands[id]); // оставшиеся у одного игрока карты идут ему в очки
          s.hands[id] = [];
        }
        const sc = scores().filter((x) => !x.out);
        const best = Math.max(...sc.map((x) => x.pts));
        return { over: true, winners: sc.filter((x) => x.pts === best).map((x) => x.id), scores: scores(), text: 'Kartalar tugadi.' };
      }
    }
    return { over: false };
  },
};
