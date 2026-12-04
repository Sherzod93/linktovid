// Вопросы к ИИ в группе: Google Gemini API (ключ из Google AI Studio, бесплатный тариф).
// Ключ — GEMINI_API_KEY в .env; модель и лимиты — открыто в config.json, раздел ai.

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

const SYSTEM =
  'Sen Telegram guruhidagi yordamchi botsan. Savol qaysi tilda berilgan boʻlsa, oʻsha tilda javob ber ' +
  '(oʻzbekcha savolga — oʻzbek lotin yozuvida). Qisqa va aniq javob ber, odatda 2–6 gap; ' +
  'roʻyxat kerak boʻlsa — oddiy chiziqcha bilan. Markdown, jadval va ** belgilarini ishlatma: ' +
  'javob oddiy matn sifatida koʻrsatiladi. Bilmasang — bilmasligingni ayt, toʻqib chiqarma.';

export class AiError extends Error {}

/**
 * Задаёт вопрос модели. context — прошлый обмен в цепочке ответов: [{ role: 'user'|'model', text }].
 * Возвращает текст ответа; при отказе бросает AiError с понятным пользователю текстом.
 */
export async function askAi(question, { apiKey, model, maxOutputTokens = 1024, timeoutSec = 60, context = [] }) {
  const contents = [...context, { role: 'user', text: question }].map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  let res;
  try {
    res = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents,
        generationConfig: { maxOutputTokens },
      }),
      signal: AbortSignal.timeout(timeoutSec * 1000),
    });
  } catch (e) {
    throw new AiError(e.name === 'TimeoutError' ? 'Javob juda uzoq kutildi, keyinroq urinib koʻring.' : `Tarmoq xatosi: ${e.message}`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new AiError(httpError(res.status, body));
  const text = parseAiReply(body);
  if (!text) throw new AiError('Javob boʻsh keldi (savol filtrdan oʻtmagan boʻlishi mumkin). Boshqacha soʻrab koʻring.');
  return text;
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
