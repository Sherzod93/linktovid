// Учёт расхода Gemini: запросы и токены по моделям за сутки Google. Остатка лимита Gemini API не
// отдаёт (в ответе 200 заголовков квоты нет), сам лимит приходит только в ответе 429
// (QuotaFailure → quotaValue) — его и запоминаем. Сутки бесплатного лимита Google сбрасывает
// в полночь по Тихоокеанскому времени. Файл общий для бота и cron (новости, утреннее пожелание).
import fs from 'node:fs/promises';

// под node --test в data/ не пишем
let FILE = process.env.NODE_TEST_CONTEXT ? null : new URL('../data/gemini-usage.json', import.meta.url);
export const setUsageFile = (f) => (FILE = f);

const PT = 'America/Los_Angeles';
const ptParts = (ms) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: PT, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  );

/** Сутки Google (Тихоокеанское время): '2026-12-10'. */
export function quotaDay(ms = Date.now()) {
  const p = ptParts(ms);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Момент следующего сброса суточного лимита (полночь по Тихоокеанскому времени), мс. */
export function nextReset(ms = Date.now()) {
  const p = ptParts(ms);
  return ms + (86400 - (+p.hour * 3600 + +p.minute * 60 + +p.second)) * 1000 - (ms % 1000);
}

/** Лимиты из тела ответа 429: { day, minute } — сколько запросов Google разрешает. */
export function quotaFromError(body) {
  const out = {};
  for (const d of body?.error?.details ?? []) {
    for (const v of d.violations ?? []) {
      const n = Number(v.quotaValue);
      if (!n) continue;
      if (/PerDay/i.test(v.quotaId ?? '')) out.day = n;
      else if (/PerMinute/i.test(v.quotaId ?? '')) out.minute = n;
    }
  }
  return out;
}

/** Прибавить один ответ Gemini к учёту в data (чистая функция). */
export function addUsage(data, model, { status, body, now = Date.now() }) {
  const day = quotaDay(now);
  const out = data?.day === day ? structuredClone(data) : { day, models: {}, limits: data?.limits ?? {} };
  const m = (out.models[model] ??= { requests: 0, ok: 0, limited: 0, input: 0, output: 0, thoughts: 0 });
  m.requests++;
  if (status === 200) m.ok++;
  if (status === 429) {
    m.limited++;
    m.limitedAt = now;
    const q = quotaFromError(body);
    if (q.day || q.minute) out.limits[model] = { ...out.limits[model], ...q };
    // отказ по суточному лимиту — на сегодня всё, даже если бот насчитал меньше (запросы до учёта)
    if (q.day) m.dayLimited = true;
  }
  const u = body?.usageMetadata;
  if (u) {
    m.input += u.promptTokenCount ?? 0;
    m.output += u.candidatesTokenCount ?? 0;
    m.thoughts += u.thoughtsTokenCount ?? 0;
  }
  return out;
}

export async function loadUsage(file = FILE) {
  if (!file) return null;
  return JSON.parse(await fs.readFile(file, 'utf8').catch(() => 'null'));
}

// записи одного процесса — по очереди; бот и cron пишут редко, перекрытие между процессами допустимо
let queue = Promise.resolve();
export function recordUsage(model, res) {
  if (!FILE) return queue;
  const file = FILE;
  queue = queue
    .then(async () => fs.writeFile(file, JSON.stringify(addUsage(await loadUsage(file), model, res))))
    .catch((e) => console.error('gemini-usage:', e.message));
  return queue;
}

const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const tashkentTime = (ms) => new Date(ms + 5 * 3600e3).toISOString().slice(11, 16);

/** Текст для /limit: по каждой модели из списка — запросы за сутки, лимит (если известен), токены. */
export function formatUsage(data, models, now = Date.now()) {
  const today = data?.day === quotaDay(now) ? data.models : {};
  const limits = data?.limits ?? {};
  const lines = ['📊 Gemini — bugungi sarf (Google sutkasi)'];
  for (const model of [...new Set([...models, ...Object.keys(today)])]) {
    const m = today[model] ?? { requests: 0, ok: 0, limited: 0, input: 0, output: 0, thoughts: 0 };
    const lim = limits[model]?.day;
    const left = m.dayLimited ? 0 : lim ? Math.max(0, lim - m.ok) : null;
    const state = m.dayLimited ? ' ⛔ bugungi limit tugagan' : left === 0 ? ' ⚠️ limitga yetdi' : '';
    lines.push(
      '',
      `🤖 ${model}${state}`,
      `   soʻrovlar: ${m.ok}${lim ? ` / ${lim} (qoldi ~${left})` : ' (limit nomaʼlum — hali 429 kelmagan)'}${m.limited ? `, rad etilgan: ${m.limited}` : ''}`,
      `   tokenlar: kirish ${num(m.input)}, javob ${num(m.output)}${m.thoughts ? `, fikrlash ${num(m.thoughts)}` : ''}`,
      ...(limits[model]?.minute ? [`   daqiqasiga: ${limits[model].minute} soʻrov`] : []),
    );
  }
  lines.push('', `🔄 Limit yangilanadi: ${tashkentTime(nextReset(now))} da (Toshkent vaqti)`, 'Hisobni bot oʻzi yuritadi: Google qoldiqni koʻrsatmaydi, limitni faqat rad etganda aytadi.');
  return lines.join('\n');
}
