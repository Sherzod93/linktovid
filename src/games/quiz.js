// Викторина «Millioner»: 15 вопросов от простого к сложному, у каждого 4 варианта.
// Ошибка — выигрыш падает до последней несгораемой суммы; можно забрать деньги и уйти.
// Подсказки по одному разу: 50:50, помощь зала, совет друга. Деньги — игровые.
// Вопросы приходят готовыми (их пишет ИИ, quiz-ai.js); здесь только правила.

export const PRIZES = [100, 200, 300, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000, 125000, 250000, 500000, 1000000];
export const SAFE = new Set([4, 9]); // несгораемые: 5-й и 10-й вопрос
export const COUNT = PRIZES.length;
export const LETTERS = ['A', 'B', 'C', 'D'];

export const money = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} soʻm`;

/** Несгораемая сумма до вопроса idx (если на нём ошибиться). */
export function safePrize(idx) {
  for (let i = idx - 1; i >= 0; i--) if (SAFE.has(i)) return PRIZES[i];
  return 0;
}

/** Пустая игра: вопросы ещё пишутся (loading). */
export const create = () => ({
  loading: true, error: null, questions: [], idx: 0, phase: 'ask', chosen: null,
  used: { fifty: false, hall: false, friend: false }, hidden: [], hall: null, friend: null, result: null,
});

/** Вопросы готовы: игра начинается с первого. */
export function ready(s, questions) {
  s.questions = questions;
  s.loading = false;
  s.error = null;
}

export const current = (s) => s.questions[s.idx] ?? null;

/** Ответ i (0–3): верно — дальше (после «Keyingi savol»), неверно — конец с несгораемой суммой. */
export function answer(s, i) {
  if (s.loading || s.error) return 'Savollar hali tayyor emas.';
  if (s.result) return 'Oʻyin tugagan.';
  if (s.phase !== 'ask') return 'Javob allaqachon berilgan.';
  if (!Number.isInteger(i) || i < 0 || i > 3 || s.hidden.includes(i)) return 'Variantni tanlang.';
  const q = current(s);
  s.chosen = i;
  s.phase = 'reveal';
  if (i !== q.correct) s.result = { kind: 'lose', prize: safePrize(s.idx) };
  else if (s.idx === COUNT - 1) s.result = { kind: 'win', prize: PRIZES[COUNT - 1] };
  return null;
}

/** После верного ответа — следующий вопрос. */
export function next(s) {
  if (s.result) return 'Oʻyin tugagan.';
  if (s.phase !== 'reveal') return 'Avval javob bering.';
  s.idx++;
  s.phase = 'ask';
  s.chosen = null;
  s.hidden = [];
  s.hall = null;
  s.friend = null;
  return null;
}

/** Забрать деньги (или выйти, пока вопросы не готовы): выигрыш за последний верный ответ. */
export function walk(s) {
  if (s.result) return 'Oʻyin tugagan.';
  // после верного ответа (reveal) уже выиграна сумма этого вопроса
  const won = s.phase === 'reveal' ? s.idx + 1 : s.idx;
  s.result = { kind: 'walk', prize: won && s.questions.length ? PRIZES[won - 1] : 0 };
  return null;
}

const visible = (s) => [0, 1, 2, 3].filter((i) => !s.hidden.includes(i));
const pickFrom = (a, rnd) => a[Math.floor(rnd() * a.length)];

/** Подсказка: 'fifty' — убрать два неверных, 'hall' — голоса зала, 'friend' — совет друга. */
export function help(s, kind, rnd = Math.random) {
  if (s.loading || s.error || s.result || s.phase !== 'ask') return 'Hozir yordam olib boʻlmaydi.';
  if (!(kind in s.used)) return 'Bunday yordam yoʻq.';
  if (s.used[kind]) return 'Bu yordamdan allaqachon foydalangansiz.';
  const q = current(s);
  const hard = s.idx / (COUNT - 1); // 0 — первый вопрос, 1 — последний
  s.used[kind] = true;
  if (kind === 'fifty') {
    const wrong = visible(s).filter((i) => i !== q.correct);
    while (wrong.length > 1) s.hidden.push(...wrong.splice(Math.floor(rnd() * wrong.length), 1));
    s.hall = null;
    return null;
  }
  if (kind === 'hall') {
    // зал чаще прав на простых вопросах: верному варианту — прибавка, тающая к концу
    const opts = visible(s);
    const w = opts.map((i) => 5 + rnd() * 25 + (i === q.correct ? (25 + rnd() * 45) * (1 - hard * 0.75) : 0));
    const sum = w.reduce((a, b) => a + b, 0);
    const pct = [0, 0, 0, 0];
    opts.forEach((i, k) => (pct[i] = Math.round((w[k] / sum) * 100)));
    pct[opts.reduce((a, b) => (pct[b] > pct[a] ? b : a))] += 100 - pct.reduce((a, b) => a + b, 0);
    s.hall = pct;
    return null;
  }
  // друг: на простых почти всегда прав, на последних — как повезёт
  const right = rnd() < 0.92 - hard * 0.5;
  const pick = right ? q.correct : pickFrom(visible(s).filter((i) => i !== q.correct), rnd);
  const sure = rnd() < 0.85 - hard * 0.5;
  s.friend = { pick, sure };
  return null;
}

export const status = (s) => {
  if (!s.result) return { over: false };
  const r = s.result;
  const n = s.idx + 1;
  const text = r.kind === 'win' ? `Barcha ${COUNT} savolga toʻgʻri javob! Yutuq — ${money(r.prize)}.`
    : r.kind === 'lose' ? `${n}-savolda xato. Yutuq — ${money(r.prize)}.`
    : `Pulni olib ketdi: ${money(r.prize)}.`;
  return { over: true, text, prize: r.prize, kind: r.kind };
};
