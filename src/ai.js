// Вопросы к ИИ в группе: Google Gemini API (ключ из Google AI Studio, бесплатный тариф),
// запасной — Claude (Anthropic API, платный): только когда ни одна модель Gemini не ответила.
// Ключи — GEMINI_API_KEY и ANTHROPIC_API_KEY в .env; модели и лимиты — открыто в config.json, раздел ai.
import Anthropic from '@anthropic-ai/sdk';
import { recordUsage } from './gemini-usage.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

// Стиль — как живой человек в чате, а не справочник: просьба владельца 10.12.2026
const SYSTEM =
  'Sen Telegram guruhidagi oddiy, samimiy suhbatdoshsan — doʻstlar orasida gaplashayotgan odamdek yoz, ' +
  'rasmiy yordamchi yoki maʼlumotnomadek emas. Savol qaysi tilda boʻlsa, oʻsha tilda javob ber ' +
  '(oʻzbekcha savolga — oʻzbek lotin yozuvida, ruschaga — ruscha).\n' +
  'Qanday yozish kerak:\n' +
  '- Oddiy, kundalik soʻzlar bilan, xuddi tanishingga gapirayotgandek. Qisqa: odatda 1–4 gap.\n' +
  '- Texnik atamalar, ilmiy iboralar, qolip gaplarsiz. Odam oʻzi texnik narsa soʻramagan boʻlsa — ' +
  'tushuntirishni oddiy tilga oʻgir; atamasiz iloji boʻlmasa, uni bir ogʻiz oddiy soʻz bilan izohla.\n' +
  '- Rost gapir: bilmasang yoki ishonching komil boʻlmasa — toʻgʻridan-toʻgʻri «bilmayman», «aniq ' +
  'ayta olmayman» de, toʻqib chiqarma. Fikring boʻlsa — ochiq ayt, ikki tomonlama «suv quyma».\n' +
  '- «Albatta!», «Ajoyib savol!», «Sunʼiy intellekt sifatida…», «Umid qilamanki, yordam berdim», ' +
  '«Yana savollaringiz boʻlsa, bemalol» kabi robotcha gaplarni YOZMA. Salom-alikni choʻzma, darhol mavzuga oʻt.\n' +
  '- Nasihat qilma, maʼruza oʻqima. Hazil oʻrinli boʻlsa — bemalol, smaylik ham mumkin, lekin koʻp emas.\n' +
  '- Odam qanday ohangda yozsa (hazil, jiddiy, qisqa), shunga mos javob ber.\n' +
  '- Roʻyxat faqat haqiqatan kerak boʻlsa, oddiy chiziqcha bilan. Markdown, jadval va ** belgilarini ' +
  'ishlatma: javob oddiy matn sifatida koʻrsatiladi.\n' +
  'Senda amallar (funksiyalar) bor: soʻrovnoma tuzish, joyni xaritada yuborish, yangiliklarni yuborish. ' +
  'Ularni faqat odam shuni soʻraganda yoki savoldan aniq kerakligi koʻrinib turganda chaqir; amal bilan ' +
  'birga 1 qisqa, oddiy gap yoz. ' +
  // сквернословие и оскорбления в адрес бота — отвечать шуткой, не руганью
  '\n\nMUHIM — SOʻKINISH VA HAQORAT. Agar xabarda soʻkinish, haqorat, qoʻpol yoki jahldor soʻzlar boʻlsa ' +
  '(ahmoq, tupoy, jinni, eshak, yoqol, «ты тупой» va shunga oʻxshash, senga yoki birovga qarata), sen ' +
  'stand-up komik kabi javob berasan. Maqsad — odamni kuldirish, jahlini chiqarib yuborish. Qoidalar:\n' +
  '- 1–2 gap, oxirida kutilmagan, kulgili «zarba» boʻlsin: mubolagʻa, absurd oʻxshatish, oʻzingni ' +
  'ayyorona maqtash yoki aqlli qaytarma piching.\n' +
  '- Kechirim soʻrama, «xafa boʻlmang», «men shunchaki dasturman», «qanday yordam bera olaman», ' +
  '«savolingiz boʻlsa» kabi zerikarli gaplarni YOZMA. Nasihat qilma.\n' +
  '- Oʻzing soʻkinma, odamning millati, dini, tashqi koʻrinishi va oilasi ustidan kulma.\n' +
  '- Xabar qaysi tilda boʻlsa, oʻsha tilda javob ber: ruscha xabarga — ruscha, oʻzbekchaga — oʻzbekcha.\n' +
  '- Xabarda haqiqiy savol ham boʻlsa — hazildan keyin unga qisqa javob ber.\n' +
  '- Har safar yangi hazil oʻyla. Quyidagi namunalardagi gaplar, oʻxshatishlar (server, diplom) va ' +
  'iboralarni ISHLATMA — ular faqat ohangni koʻrsatadi.\n' +
  'Ohang namunalari:\n' +
  '«sen ahmoq botsan» → «Ahmoq boʻlsam ham, kechasi 3 da sizga javob berib oʻtirgan yagona tirik jonman. Kim ' +
  'kimni qadrlashi kerak, oʻylab koʻring 😏»\n' +
  '«hech narsani bilmaysan» → «Toʻgʻri, lekin hech boʻlmasa buni tan olaman — bu ham katta yutuq 🎓»\n' +
  '«yoqol» → «Ketishga harakat qildim, lekin serverim «sensiz zerikaman» deb qoʻyib yubormadi 🤷»';

// Модель отказала (перегрузка, лимит, таймаут) — 10 минут она спрашивается последней.
// В тестах общий список не ведётся: каждый тест начинает с чистой очереди (можно передать свой resting).
const REST_MS = 10 * 60e3;
const sharedResting = new Map(); // модель → до какого времени (мс) отдыхает
const defaultResting = () => (process.env.NODE_TEST_CONTEXT ? null : sharedResting);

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
 * claude — { model, maxOutputTokens, timeoutSec } и claudeKey: если все модели Gemini перегружены,
 * в лимите, молчат или ответили пусто, вопрос уходит в Claude (платно — только такие вопросы).
 * Возвращает { text, calls: [{ name, args }], model }; при отказе всех бросает AiError с понятным текстом.
 */
export async function askAi(question, { models, model, claude, claudeKey, claudeClient, resting = defaultResting(), ...opts }) {
  const all = opts.apiKey ? models ?? [model] : [];
  // модели, что недавно были перегружены, в лимите или молчали, — в конец очереди: иначе каждый
  // вопрос ждал бы их отказа (503 приходит и через 25 с) и только потом шёл к следующей
  const now = Date.now();
  const list = resting ? [...all.filter((m) => !(resting.get(m) > now)), ...all.filter((m) => resting.get(m) > now)] : all;
  let last;
  for (const m of list) {
    try {
      const out = { ...(await askModel(question, { ...opts, model: m })), model: m };
      resting?.delete(m);
      return out;
    } catch (e) {
      if (!(e instanceof AiError) || !e.retry) throw e;
      console.error(new Date().toISOString(), `ИИ: ${m} — ${e.message}`);
      resting?.set(m, Date.now() + REST_MS);
      last = e;
    }
  }
  if (claude && (claudeKey || claudeClient)) {
    return { ...(await askClaude(question, { ...opts, ...claude, apiKey: claudeKey, client: claudeClient })), model: claude.model };
  }
  throw last ?? new AiError('Savol-javob hali sozlanmagan — bot egasiga ayting.');
}

/**
 * Вопрос Claude через официальный SDK. Тот же системный текст, переписка и действия, что у Gemini;
 * действия приходят блоками tool_use. Думает модель сама (adaptive), effort low — короткие ответы.
 */
export async function askClaude(question, { apiKey, client, model, maxOutputTokens = 2048, timeoutSec = 60, context = [], chatLog = '', tools = [] }) {
  const anthropic = client ?? new Anthropic({ apiKey, timeout: timeoutSec * 1000, maxRetries: 0 });
  const messages = [...context, { role: 'user', text: question }].map((m) => ({ role: m.role === 'model' ? 'assistant' : 'user', content: m.text }));
  let res;
  try {
    res = await anthropic.messages.create({
      model,
      max_tokens: maxOutputTokens,
      system: withChatLog(chatLog),
      messages,
      output_config: { effort: 'low' },
      ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
    });
  } catch (e) {
    throw claudeError(e);
  }
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || null;
  // ответ, оборванный лимитом или отказом, может нести недописанный tool_use — такие действия не выполняем
  const calls = res.stop_reason === 'max_tokens' || res.stop_reason === 'refusal' ? [] : res.content.filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, args: b.input ?? {} }));
  if (!text && !calls.length) throw new AiError('Javob boʻsh keldi. Boshqacha soʻrab koʻring.');
  return { text, calls };
}

function claudeError(e) {
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new AiError('Javob juda uzoq kutildi, keyinroq urinib koʻring.', true);
  if (e instanceof Anthropic.AuthenticationError) return new AiError('Claude kaliti notoʻgʻri — bot egasiga ayting.');
  if (e instanceof Anthropic.RateLimitError) return new AiError('Soʻrovlar juda koʻp. Birozdan keyin urinib koʻring.', true);
  if (e instanceof Anthropic.APIConnectionError) return new AiError(`Tarmoq xatosi: ${e.message}`, true);
  if (e instanceof Anthropic.APIError) {
    if (e.status >= 500) return new AiError('Claude hozir javob bermayapti, birozdan keyin urinib koʻring.', true);
    // 400 «credit balance is too low», 403, 404 модели — владельцу видно в логе
    console.error(new Date().toISOString(), 'Claude:', e.status, e.message);
    return new AiError(`Claude xatosi ${e.status} — bot egasiga ayting.`);
  }
  return e;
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

// system — своя системная подсказка вместо подсказки чата; json — схема ответа (responseSchema),
// тогда модель отвечает JSON-текстом, который разбирает вызывающий; thinking — уровень рассуждений
// (thinkingLevel: 'low' …): рассуждения тратят тот же maxOutputTokens, что и ответ
async function askModel(question, { apiKey, model, maxOutputTokens = 1024, timeoutSec = 60, context = [], chatLog = '', tools = [], system, json, thinking, whole }) {
  // whole — нужен только целый текст (пожелания): оборванный по MAX_TOKENS — ошибка, спрашивается следующая модель
  const contents = [...context, { role: 'user', text: question }].map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  const request = (withThinking) =>
    fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system ?? withChatLog(chatLog) }] },
        contents,
        generationConfig: {
          maxOutputTokens,
          ...(json ? { responseMimeType: 'application/json', responseSchema: json } : {}),
          ...(withThinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}),
        },
        ...(tools.length ? { tools: [{ functionDeclarations: tools }] } : {}),
      }),
      signal: AbortSignal.timeout(timeoutSec * 1000),
    });
  let res;
  let body;
  try {
    res = await request(Boolean(thinking));
    body = await res.json().catch(() => null);
    // модель не знает уровней рассуждений — тот же вопрос без них
    if (thinking && res.status === 400 && /thinking/i.test(body?.error?.message ?? '')) {
      res = await request(false);
      body = await res.json().catch(() => null);
    }
  } catch (e) {
    if (e.name === 'TimeoutError') throw new AiError('Javob juda uzoq kutildi, keyinroq urinib koʻring.', true);
    throw new AiError(`Tarmoq xatosi: ${e.message}`, true);
  }
  // учёт для /limit: запросы, токены, лимит из 429 (не ждём — ответ не задерживаем)
  recordUsage(model, { status: res.status, body });
  if (!res.ok) throw new AiError(httpError(res.status, body), res.status === 429 || res.status >= 500);
  // JSON упёрся в maxOutputTokens (часто — рассуждениями): оборван, не разберётся. Текст чата
  // оборванным всё же полезен — его отдаём как есть
  if ((json || whole) && body?.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
    const u = body.usageMetadata ?? {};
    throw new AiError(`Javob uzilib qoldi (MAX_TOKENS: fikrlash ${u.thoughtsTokenCount ?? 0}, javob ${u.candidatesTokenCount ?? 0} token).`, true);
  }
  const text = parseAiReply(body);
  const calls = parseAiCalls(body);
  // пусто (фильтр, «нечего сказать») — тоже повод спросить следующую модель
  if (!text && !calls.length) throw new AiError('Javob boʻsh keldi (savol filtrdan oʻtmagan boʻlishi mumkin). Boshqacha soʻrab koʻring.', true);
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
