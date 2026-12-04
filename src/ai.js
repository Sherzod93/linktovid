// Вопросы к ИИ в группе: Google Gemini API (ключ из Google AI Studio, бесплатный тариф).
// Ключ — GEMINI_API_KEY в .env; модель и лимиты — открыто в config.json, раздел ai.

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

const SYSTEM =
  'Sen Telegram guruhidagi yordamchi botsan. Savol qaysi tilda berilgan boʻlsa, oʻsha tilda javob ber ' +
  '(oʻzbekcha savolga — oʻzbek lotin yozuvida). Qisqa va aniq javob ber, odatda 2–6 gap; ' +
  'roʻyxat kerak boʻlsa — oddiy chiziqcha bilan. Markdown, jadval va ** belgilarini ishlatma: ' +
  'javob oddiy matn sifatida koʻrsatiladi. Bilmasang — bilmasligingni ayt, toʻqib chiqarma. ' +
  'Senda amallar (funksiyalar) bor: soʻrovnoma tuzish, joyni xaritada yuborish. Ularni faqat foydalanuvchi ' +
  'shuni soʻraganda yoki savoldan aniq kerakligi koʻrinib turganda chaqir; amal bilan birga 1 qisqa gap yoz.';

// retry — можно спросить другую модель (перегрузка, лимит, таймаут); иначе ошибка общая для всех
export class AiError extends Error {
  constructor(message, retry = false) {
    super(message);
    this.retry = retry;
  }
}

/**
 * Задаёт вопрос моделям по очереди: models — список; если модель перегружена (503), упёрлась
 * в лимит (429) или молчит дольше timeoutSec — вопрос уходит следующей. Бесплатные модели
 * Gemini часто отвечают 503 «high demand», а лимиты у каждой модели свои.
 * context — прошлый обмен в цепочке ответов: [{ role: 'user'|'model', text }].
 * tools — описания действий (function calling): модель может попросить, например, создать опрос.
 * Возвращает { text, calls: [{ name, args }], model }; при отказе всех бросает AiError с понятным текстом.
 */
export async function askAi(question, { models, model, ...opts }) {
  const list = models ?? [model];
  let last;
  for (const m of list) {
    try {
      return { ...(await askModel(question, { ...opts, model: m })), model: m };
    } catch (e) {
      if (!(e instanceof AiError) || !e.retry) throw e;
      console.error(new Date().toISOString(), `ИИ: ${m} — ${e.message}`);
      last = e;
    }
  }
  throw last;
}

// переписка группы за последние дни — к системной подсказке, чтобы модель отвечала по ней
const withChatLog = (chatLog) =>
  chatLog
    ? `${SYSTEM}\n\nQuyida shu guruhning soʻnggi kunlardagi yozishmasi (Toshkent vaqti bilan, har kun ` +
      '«=== sana ===» sarlavhasi bilan, «(bugun)» — bugungi kun) va soʻrovnomalar natijalari. ' +
      'Savol guruhdagi gaplar, kelishuvlar yoki soʻrovnoma haqida boʻlsa — faqat shu yozishmaga tayanib javob ber: ' +
      'kim nima degan, qaysi kuni nimaga kelishilgan, soʻrovnomada qaysi variant nechta ovoz olgan va natija qanday. ' +
      'Savolda kun aytilmagan boʻlsa — eng soʻnggi gaplarga tayan. ' +
      'Yozishmada javob boʻlmasa — shuni ayt. Boshqa savollarga oʻz bilimingdan javob ber.\n\n' +
      `--- YOZISHMA ---\n${chatLog}\n--- YOZISHMA OXIRI ---`
    : SYSTEM;

async function askModel(question, { apiKey, model, maxOutputTokens = 1024, timeoutSec = 60, context = [], chatLog = '', tools = [] }) {
  const contents = [...context, { role: 'user', text: question }].map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  let res;
  try {
    res = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: withChatLog(chatLog) }] },
        contents,
        generationConfig: { maxOutputTokens },
        ...(tools.length ? { tools: [{ functionDeclarations: tools }] } : {}),
      }),
      signal: AbortSignal.timeout(timeoutSec * 1000),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') throw new AiError('Javob juda uzoq kutildi, keyinroq urinib koʻring.', true);
    throw new AiError(`Tarmoq xatosi: ${e.message}`, true);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new AiError(httpError(res.status, body), res.status === 429 || res.status >= 500);
  const text = parseAiReply(body);
  const calls = parseAiCalls(body);
  if (!text && !calls.length) throw new AiError('Javob boʻsh keldi (savol filtrdan oʻtmagan boʻlishi mumkin). Boshqacha soʻrab koʻring.');
  return { text, calls };
}

/** Действия, которые просит модель: [{ name, args }] из частей functionCall первого варианта. */
export function parseAiCalls(body) {
  const parts = body?.candidates?.[0]?.content?.parts ?? [];
  return parts.filter((p) => p.functionCall?.name).map((p) => ({ name: p.functionCall.name, args: p.functionCall.args ?? {} }));
}

/** Текст из ответа generateContent — куски первого варианта, склеенные; нет текста — null. */
export function parseAiReply(body) {
  const parts = body?.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((p) => (p.thought ? '' : p.text ?? '')).join('').trim();
  return text || null;
}

function httpError(status, body) {
  const msg = body?.error?.message ?? '';
  if (status === 429) return 'Bugungi bepul limit tugadi yoki soʻrovlar juda koʻp. Birozdan keyin urinib koʻring.';
  if (status === 400 && /API key/i.test(msg)) return 'Gemini kaliti notoʻgʻri — bot egasiga ayting.';
  if (status === 403) return 'Gemini kalitga ruxsat bermadi — bot egasiga ayting.';
  if (status === 404) return 'Gemini modeli topilmadi (config.json → ai.model) — bot egasiga ayting.';
  if (status >= 500) return 'Gemini hozir javob bermayapti, birozdan keyin urinib koʻring.';
  return `Gemini xatosi ${status}: ${msg.slice(0, 200)}`;
}

/** Делит длинный ответ на куски под лимит сообщения Telegram (4096), по абзацам и строкам. */
export function splitMessage(text, limit = 4000) {
  const out = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(' ', limit);
    if (cut < limit / 2) cut = limit;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}
