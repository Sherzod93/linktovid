// Праздники и памятные даты для утреннего выпуска: «Bugun» — что сегодня, «Yaqinda» — что в
// ближайшую неделю, иначе — ближайший выходной праздник. Даты по Ташкенту.
//
// Светские даты — постоянные, по григорианскому календарю (выходные — по Трудовому кодексу).
// Исламские — по хиджре (Intl, календарь islamic-umalqura, без сети); в Узбекистане день
// хайита объявляет Управление мусульман, и он может сдвинуться на день — поэтому
// «taxminan» у будущих исламских дат.

const TZ_MS = 5 * 3600 * 1000;

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

/** [месяц, день, название, выходной] */
export const FIXED = [
  [1, 1, 'Yangi yil', true],
  [1, 14, 'Vatan himoyachilari kuni', false],
  [2, 9, 'Alisher Navoiy tavallud topgan kun', false],
  [2, 14, 'Zahiriddin Muhammad Bobur tavallud topgan kun', false],
  [3, 8, 'Xalqaro xotin-qizlar kuni', true],
  [3, 21, 'Navroʻz bayrami', true],
  [5, 9, 'Xotira va qadrlash kuni', true],
  [6, 1, 'Xalqaro bolalarni himoya qilish kuni', false],
  [6, 27, 'Matbuot va ommaviy axborot vositalari xodimlari kuni', false],
  [6, 30, 'Yoshlar kuni', false],
  [8, 31, 'Qatagʻon qurbonlarini yod etish kuni', false],
  [9, 1, 'Mustaqillik kuni', true],
  [10, 1, 'Oʻqituvchi va murabbiylar kuni', true],
  [10, 21, 'Oʻzbek tili bayrami kuni', false],
  [11, 18, 'Davlat bayrogʻi qabul qilingan kun', false],
  [12, 8, 'Konstitutsiya kuni', true],
  [12, 10, 'Xalqaro inson huquqlari kuni', false],
];

/** [месяц хиджры, день, название, выходной] */
export const HIJRI = [
  [1, 1, 'Hijriy yangi yil', false],
  [3, 12, 'Mavlud kuni', false],
  [9, 1, 'Ramazon oyi boshlanishi', false],
  [9, 27, 'Qadr kechasi', false],
  [10, 1, 'Ramazon hayiti', true],
  [12, 9, 'Arafa kuni', false],
  [12, 10, 'Qurbon hayiti', true],
];

const hijriFmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });

/** Даты на день (полдень по Ташкенту, ms): [{ name, off, hijri }]. */
export function datesOn(ms) {
  const d = new Date(ms + TZ_MS);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const out = FIXED.filter(([fm, fd]) => fm === m && fd === day).map(([, , name, off]) => ({ name, off, hijri: false }));
  const parts = Object.fromEntries(hijriFmt.formatToParts(new Date(ms + TZ_MS)).map((p) => [p.type, Number(p.value)]));
  for (const [hm, hd, name, off] of HIJRI) if (hm === parts.month && hd === parts.day) out.push({ name, off, hijri: true });
  return out;
}

const dayMs = 864e5;
const label = (x) => `${x.name}${x.off ? ' (dam olish kuni)' : ''}`;
const when = (ms) => {
  const d = new Date(ms + TZ_MS);
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}`;
};

/**
 * Блок для подписи или null, если показывать нечего:
 * 📅 <b>Bugun:</b> Xalqaro inson huquqlari kuni
 * 🗓 <b>Yaqinda:</b> 1-yanvar — Yangi yil (dam olish kuni), 3 kundan keyin
 */
export function formatDates(now = Date.now(), { esc = (s) => s, aheadDays = 7, offAheadDays = 45 } = {}) {
  const lines = [];
  const today = datesOn(now);
  if (today.length) lines.push(`📅 <b>Bugun:</b> ${today.map((x) => esc(label(x))).join('; ')}`);
  const soon = [];
  for (let k = 1; k <= offAheadDays; k++) {
    const ms = now + k * dayMs;
    for (const x of datesOn(ms)) if (k <= aheadDays || (x.off && !soon.length)) soon.push({ ...x, k, ms });
    if (k >= aheadDays && soon.length) break;
  }
  if (soon.length) {
    const list = soon.slice(0, 2).map((x) => `${when(x.ms)} — ${esc(label(x))}${x.hijri ? ' (taxminan)' : ''}, ${x.k === 1 ? 'ertaga' : `${x.k} kundan keyin`}`);
    lines.push(`🗓 <b>Yaqinda:</b> ${list.join('; ')}`);
  }
  return lines.length ? lines.join('\n') : null;
}
