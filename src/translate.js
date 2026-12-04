// Перевод сообщений группы с русского на узбекский (латиницей).
// Переводчик — Google Translate без ключа (translate.googleapis.com, client=gtx): неофициальный
// адрес, может перестать отвечать или упереться в лимит — тогда бот просто молчит, ошибку пишет в лог.

const CYR = /[А-Яа-яЁё]/g;
const LATIN = /[A-Za-z]/g;
// буквы узбекской кириллицы — такого текста русским не считаем
const UZ_CYR = /[ЎўҚқҒғҲҳ]/;
const count = (s, re) => s.match(re)?.length ?? 0;

// Узбекские слова, которые часто пишут кириллицей с русской клавиатуры (без ў қ ғ ҳ).
// Google такие короткие сообщения иногда принимает за русские — их не переводим сразу.
const UZ_WORDS = new Set(
  ('хоп хўп майли рахмат рахмет рахматт салом ассалому алайкум ака ука опа синглим акажон опажон ' +
    'яхши яхшимисиз калайсиз калесиз кандай нима нега кани кайси качон канча мен сен биз сиз улар ' +
    'бугун эртага кеча хозир хам ва лекин билан учун керак йук йўқ бор ха хаа мана шу бу ' +
    'кетяпман келяпман бораман келаман бормайман киламиз килдим ишлар иш уйга уйда')
    .split(' '),
);

// Русский текст: кириллицы не меньше 3 букв и больше, чем латиницы; ссылки, @имена и /команды не в счёт.
// Это только грубый отбор: окончательно язык определяет Google (см. translate).
export function isRussian(text) {
  const s = String(text ?? '').replace(/https?:\/\/\S+|[@/]\w+/g, ' ');
  if (UZ_CYR.test(s)) return false;
  const cyr = count(s, CYR);
  if (cyr < 3 || cyr <= count(s, LATIN)) return false;
  const words = s.toLowerCase().match(/[а-яё]+/g) ?? [];
  return !words.some((w) => UZ_WORDS.has(w));
}

// Ответ Google: [[["перевод", "оригинал", …], …], null, "ru", …] — куски перевода по
// предложениям и найденный язык.
export function parseGoogleReply(data) {
  if (!Array.isArray(data?.[0])) return null;
  const text = data[0].map((part) => (Array.isArray(part) ? part[0] ?? '' : '')).join('').trim();
  return text ? { text, lang: typeof data[2] === 'string' ? data[2] : null } : null;
}

// Перевод, только если Google узнал в тексте язык from; иначе null. Узбекский кириллицей
// Google определяет как uz, ky, tg и т. п. — но не ru, так что он сюда не проходит.
export async function translate(text, { from = 'ru', to = 'uz', timeoutMs = 10_000 } = {}) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${to}&dt=t`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ q: text }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Google Translate: HTTP ${res.status}`);
  const out = parseGoogleReply(await res.json());
  if (!out) throw new Error('Google Translate: пустой ответ');
  return out.lang === from ? out.text : null;
}
