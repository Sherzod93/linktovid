// Викторина «Millioner»: 15 вопросов от простого к сложному, у каждого 4 варианта.
// Играет один или несколько человек сразу: вопрос общий, каждый отвечает сам за себя.
// Ошибка — игрок выбывает с последней несгораемой суммой; можно забрать деньги и уйти.
// Подсказки у каждого свои, по одному разу: 50:50, помощь зала, совет друга. Деньги — игровые.
// Вдвоём и больше на ответ даётся время, после ответа все видят верный вариант несколько секунд.
// Вопросы приходят готовыми (их пишет ИИ, quiz-ai.js); здесь только правила.

export const PRIZES = [1000, 2000, 3000, 5000, 10000, 15000, 25000, 40000, 60000, 100000, 150000, 250000, 400000, 600000, 1000000];
export const SAFE = new Set([4, 9]); // несгораемые: 5-й и 10-й вопрос
export const COUNT = PRIZES.length;
export const LETTERS = ['A', 'B', 'C', 'D'];
export const MAX_PLAYERS = 20;
export const REVEAL_SEC = 8; // сколько видно верный ответ (и окно поздравления) до следующего вопроса

/** Сколько секунд на ответ (только когда игроков больше одного): трудным — дольше. */
export const askSec = (idx) => (idx < 5 ? 40 : idx < 10 ? 50 : 60);

export const money = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} soʻm`;

/** Несгораемая сумма до вопроса idx (если на нём ошибиться). */
export function safePrize(idx) {
  for (let i = idx - 1; i >= 0; i--) if (SAFE.has(i)) return PRIZES[i];
  return 0;
}

const fresh = () => ({ chosen: null, used: { fifty: false, hall: false, friend: false }, hidden: [], hall: null, friend: null, prize: 0, out: null, at: null });

/** Пустая игра для игроков ids: вопросы ещё пишутся (loading). */
export const create = (ids) => ({
  loading: true, error: null, questions: [], idx: 0, phase: 'ask', deadline: null, done: false,
  order: ids.map(String), ps: Object.fromEntries(ids.map((id) => [String(id), fresh()])),
});

export const multi = (s) => s.order.length > 1;
export const player = (s, uid) => s.ps[String(uid)] ?? null;
export const alive = (s) => s.order.filter((id) => !s.ps[id].out);
export const current = (s) => s.questions[s.idx] ?? null;

function startQuestion(s, now) {
  s.phase = 'ask';
  for (const id of alive(s)) Object.assign(s.ps[id], { chosen: null, hidden: [], hall: null, friend: null });
  s.deadline = multi(s) ? now + askSec(s.idx) * 1000 : null;
}

/** Вопросы готовы: игра начинается с первого. */
export function ready(s, questions, now = Date.now()) {
  s.questions = questions;
  s.loading = false;
  s.error = null;
  startQuestion(s, now);
}

function finish(s) {
  s.done = true;
  s.deadline = null;
}

const out = (p, kind, prize, idx) => Object.assign(p, { out: kind, prize, at: idx });

/** Все живые ответили (или вышло время): разбор — верно ли, кто выбыл. */
function reveal(s, now) {
  const q = current(s);
  for (const id of alive(s)) {
    const p = s.ps[id];
    if (p.chosen === null) out(p, 'time', safePrize(s.idx), s.idx);
    else if (p.chosen !== q.correct) out(p, 'lose', safePrize(s.idx), s.idx);
    else {
      p.prize = PRIZES[s.idx];
      if (s.idx === COUNT - 1) out(p, 'win', p.prize, s.idx);
    }
  }
  s.phase = 'reveal';
  // в разборе остаются и выбывшие на этом вопросе: им видно, где ошиблись
  if (!alive(s).length) finish(s);
  else s.deadline = now + REVEAL_SEC * 1000; // и одному: после верного ответа — сам к следующему вопросу
}

const answered = (s) => alive(s).every((id) => s.ps[id].chosen !== null);

/** Ответ игрока uid — i (0–3). Ответили все живые — разбор. */
export function answer(s, uid, i, now = Date.now()) {
  if (s.loading || s.error) return 'Savollar hali tayyor emas.';
  if (s.done) return 'Oʻyin tugagan.';
  const p = player(s, uid);
  if (!p) return 'Siz bu oʻyinda qatnashmaysiz.';
  if (p.out) return 'Siz oʻyindan chiqdingiz.';
  if (s.phase !== 'ask' || p.chosen !== null) return 'Javob allaqachon berilgan.';
  if (!Number.isInteger(i) || i < 0 || i > 3 || p.hidden.includes(i)) return 'Variantni tanlang.';
  p.chosen = i;
  if (answered(s)) reveal(s, now);
  return null;
}

/** После разбора — следующий вопрос (кнопкой или по времени). */
export function next(s, now = Date.now()) {
  if (s.done) return 'Oʻyin tugagan.';
  if (s.phase !== 'reveal') return 'Avval javob bering.';
  s.idx++;
  startQuestion(s, now);
  return null;
}

/** Время фазы вышло: не ответившие выбывают, после разбора — следующий вопрос. */
export function timeout(s, now = Date.now()) {
  if (s.done || s.loading || s.error) return;
  if (s.phase === 'ask') reveal(s, now);
  else next(s, now);
}

/**
 * Забрать деньги (или выйти, пока вопросы не готовы): выигрыш за последний верный ответ.
 * Остальные играют дальше; ушли все — конец.
 */
export function walk(s, uid, now = Date.now()) {
  if (s.done) return 'Oʻyin tugagan.';
  const p = player(s, uid);
  if (!p) return 'Siz bu oʻyinda qatnashmaysiz.';
  if (p.out) return 'Siz oʻyindan chiqdingiz.';
  if (s.phase === 'ask' && p.chosen !== null) return 'Javob berilgan — natijani kuting.';
  // в разборе живой — значит, ответил верно: сумма этого вопроса уже его
  out(p, 'walk', s.phase === 'reveal' ? p.prize : s.idx && s.questions.length ? PRIZES[s.idx - 1] : 0, s.idx);
  if (!alive(s).length) finish(s);
  else if (s.phase === 'ask' && !s.loading && !s.error && answered(s)) reveal(s, now);
  return null;
}

const visible = (p) => [0, 1, 2, 3].filter((i) => !p.hidden.includes(i));
const pickFrom = (a, rnd) => a[Math.floor(rnd() * a.length)];

/** Подсказка игроку uid: 'fifty' — убрать два неверных, 'hall' — голоса зала, 'friend' — совет друга. */
export function help(s, uid, kind, rnd = Math.random) {
  const p = player(s, uid);
  if (s.loading || s.error || s.done || s.phase !== 'ask' || !p || p.out || p.chosen !== null) return 'Hozir yordam olib boʻlmaydi.';
  if (!(kind in p.used)) return 'Bunday yordam yoʻq.';
  if (p.used[kind]) return 'Bu yordamdan allaqachon foydalangansiz.';
  const q = current(s);
  const hard = s.idx / (COUNT - 1); // 0 — первый вопрос, 1 — последний
  p.used[kind] = true;
  if (kind === 'fifty') {
    const wrong = visible(p).filter((i) => i !== q.correct);
    while (wrong.length > 1) p.hidden.push(...wrong.splice(Math.floor(rnd() * wrong.length), 1));
    p.hall = null;
    return null;
  }
  if (kind === 'hall') {
    // зал чаще прав на простых вопросах: верному варианту — прибавка, тающая к концу
    const opts = visible(p);
    const w = opts.map((i) => 5 + rnd() * 25 + (i === q.correct ? (25 + rnd() * 45) * (1 - hard * 0.75) : 0));
    const sum = w.reduce((a, b) => a + b, 0);
    const pct = [0, 0, 0, 0];
    opts.forEach((i, k) => (pct[i] = Math.round((w[k] / sum) * 100)));
    pct[opts.reduce((a, b) => (pct[b] > pct[a] ? b : a))] += 100 - pct.reduce((a, b) => a + b, 0);
    p.hall = pct;
    return null;
  }
  // друг: на простых почти всегда прав, на последних — как повезёт
  const right = rnd() < 0.92 - hard * 0.5;
  const pick = right ? q.correct : pickFrom(visible(p).filter((i) => i !== q.correct), rnd);
  const sure = rnd() < 0.85 - hard * 0.5;
  p.friend = { pick, sure };
  return null;
}

/** Места: больше денег — выше; при равенстве — кто дольше продержался, потом порядок входа. */
export const ranking = (s) =>
  [...s.order].sort((a, b) => s.ps[b].prize - s.ps[a].prize || (s.ps[b].at ?? COUNT) - (s.ps[a].at ?? COUNT) || s.order.indexOf(a) - s.order.indexOf(b));

/** Итог одного игрока словами. */
export function outcome(p) {
  if (p.out === 'win') return `Barcha ${COUNT} savolga toʻgʻri javob! Yutuq — ${money(p.prize)}.`;
  if (p.out === 'walk') return `Pulni olib ketdi: ${money(p.prize)}.`;
  if (p.out === 'time') return `${p.at + 1}-savolda vaqt tugadi. Yutuq — ${money(p.prize)}.`;
  if (p.out === 'lose') return `${p.at + 1}-savolda xato. Yutuq — ${money(p.prize)}.`;
  return `Yutuq — ${money(p.prize)}.`;
}

/** Конец игры: { over, kind, text }; одному — его итог, нескольким — kind 'multi' (текст — у адаптера с именами). */
export const status = (s) => {
  if (!s.done) return { over: false };
  if (multi(s)) return { over: true, kind: 'multi', text: '' };
  const p = s.ps[s.order[0]];
  return { over: true, text: outcome(p), prize: p.prize, kind: p.out === 'time' ? 'lose' : p.out };
};
