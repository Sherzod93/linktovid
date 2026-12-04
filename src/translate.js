// Перевод сообщений группы с русского на узбекский (латиницей).
// Переводчик — Google Translate без ключа (translate.googleapis.com, client=gtx): неофициальный
// адрес, может перестать отвечать или упереться в лимит — тогда бот просто молчит, ошибку пишет в лог.

const CYR = /[А-Яа-яЁё]/g;
const LATIN = /[A-Za-z]/g;
// буквы узбекской кириллицы — такого текста русским не считаем
const UZ_CYR = /[ЎўҚқҒғҲҳ]/;
const count = (s, re) => s.match(re)?.length ?? 0;

// Русский текст: кириллицы не меньше 3 букв и больше, чем латиницы; ссылки, @имена и /команды не в счёт.
export function isRussian(text) {
  const s = String(text ?? '').replace(/https?:\/\/\S+|[@/]\w+/g, ' ');
  if (UZ_CYR.test(s)) return false;
  const cyr = count(s, CYR);
  return cyr >= 3 && cyr > count(s, LATIN);
}

// Ответ Google: [[["перевод", "оригинал", …], …], …] — куски перевода по предложениям.
export function parseGoogleReply(data) {
  if (!Array.isArray(data?.[0])) return null;
  const text = data[0].map((part) => (Array.isArray(part) ? part[0] ?? '' : '')).join('').trim();
  return text || null;
}

export async function translate(text, { from = 'ru', to = 'uz', timeoutMs = 10_000 } = {}) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ q: text }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Google Translate: HTTP ${res.status}`);
  const out = parseGoogleReply(await res.json());
  if (!out) throw new Error('Google Translate: пустой ответ');
  return out;
}
