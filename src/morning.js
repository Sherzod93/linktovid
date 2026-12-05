// Утреннее пожелание: каждый день в заданное время (по Ташкенту) бот шлёт в группы тёплое
// пожелание в исламском духе, написанное ИИ по-узбекски — хорошего дня, баракат в делах,
// халяльный достаток. Настройка morning в config.json (null выключает).
import fs from 'node:fs/promises';

const TZ_OFFSET_MIN = 5 * 60; // Ташкент — UTC+5 круглый год, без перехода на летнее время
const WEEKDAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];
const HIJRI_MONTHS = ['Muharram', 'Safar', 'Rabiul avval', 'Rabiul oxir', 'Jumodul avval', 'Jumodul oxir',
  'Rajab', 'Shaʼbon', 'Ramazon', 'Shavvol', 'Zulqaʼda', 'Zulhijja'];

/** Дата по Ташкенту: { y, m, d, weekday, key: 'YYYY-MM-DD' }. */
export function tashkentDate(now = new Date()) {
  const t = new Date(now.getTime() + TZ_OFFSET_MIN * 60_000);
  const [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  const key = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { y, m, d, weekday: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes(), key };
}

/** Миллисекунды до ближайшего «HH:MM» по Ташкенту (строго в будущем). */
export function msUntil(time, now = new Date()) {
  const [h, min] = time.split(':').map(Number);
  const target = h * 60 + min;
  const { minutes } = tashkentDate(now);
  const secOfMin = now.getUTCSeconds() * 1000 + now.getUTCMilliseconds();
  let diff = (target - minutes) * 60_000 - secOfMin;
  if (diff <= 0) diff += 24 * 60 * 60_000;
  return diff;
}

/** Хиджра по календарю Умм аль-Кура: { day, month (1–12), name }, или null, если Intl не умеет. */
export function hijriDate(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'numeric', timeZone: 'Asia/Tashkent' })
      .formatToParts(now);
    const day = Number(parts.find((p) => p.type === 'day')?.value);
    const month = Number(parts.find((p) => p.type === 'month')?.value);
    if (!day || !month) return null;
    return { day, month, name: HIJRI_MONTHS[month - 1] };
  } catch {
    return null;
  }
}

// эмодзи — каждый день свой набор, иначе модель ставит одни и те же четыре в конце
const EMOJIS = ['☀️', '🌅', '🌤', '🤲', '🌸', '🌷', '🌹', '💐', '🍀', '🌿', '💰', '💵', '✨', '🌟', '🕌', '📿', '🤍', '💚', '🙏', '☕️', '🏡', '🌾'];
function pickEmojis(now) {
  const n = Math.floor(now.getTime() / 86_400_000);
  return Array.from({ length: 6 }, (_, i) => EMOJIS[(n * 7 + i * 5) % EMOJIS.length]).join(' ');
}

/** Задание для ИИ: какой сегодня день и каким должно быть пожелание. */
export function morningPrompt(now = new Date()) {
  const { weekday } = tashkentDate(now);
  const hijri = hijriDate(now);
  const day = WEEKDAYS[weekday];
  const notes = [];
  if (weekday === 5) notes.push('Bugun juma — «Juma muborak» deb boshla, juma kunining fazilatini eslat.');
  if (hijri?.month === 9) notes.push('Hozir Ramazon oyi — roʻza, sahar va iftor barakasini ham tilab qoʻy.');
  if (hijri?.month === 10 && hijri.day <= 3) notes.push('Bugun Ramazon hayiti kunlari — hayit bilan tabrikla.');
  if (hijri?.month === 12 && hijri.day >= 10 && hijri.day <= 13) notes.push('Bugun Qurbon hayiti kunlari — hayit bilan tabrikla.');
  return [
    `Bugun ${day}${hijri ? `, hijriy ${hijri.day}-${hijri.name}` : ''}.`,
    'Guruh aʼzolari uchun ertalabki tilak yoz — oʻzbek tilida, lotin yozuvida.',
    'Mazmuni: xayrli tong, xayrli kun; ishlarga baraka, halol va keng rizq, pul-mablagʻ, sogʻliq, oilaga tinchlik, ' +
      'Allohning rahmati — iliq, samimiy, islomiy ruhda, hammaga birdek.',
    ...notes,
    `Shakli: 3–5 gap, 2–4 ta mos emoji — matn ichida, gap boshida yoki oxirida tarqatib qoʻy, hammasini oxiriga yigʻma. ` +
      `Bugun mana bulardan tanla: ${pickEmojis(now)}. Har kuni boshqacha soʻzlar bilan yoz, andoza gaplardan qoch.`,
    'Oyat yoki hadisni manba va raqami bilan keltirma (xato boʻlishi mumkin) — umumiy duo va tilak yetarli.',
    'Faqat tilakning oʻzini yoz: sarlavha, izoh, qoʻshtirnoq va savol qoʻshma.',
  ].join('\n');
}

// ИИ не ответил — запасные пожелания, по дню недели
const FALLBACK = [
  '☀️ Assalomu alaykum, xayrli tong! Alloh bugungi kuningizni barakali, ishlaringizni rivojli, rizqingizni halol va keng qilsin. Oilangizga tinchlik, xonadoningizga fayz tilayman 🤲',
  '🌸 Xayrli tong, azizlar! Yangi kun muborak boʻlsin. Alloh har bir qadamingizga baraka bersin, mehnatingiz samarasini koʻring, dasturxoningiz toʻkin boʻlsin 🤲',
  '☀️ Assalomu alaykum! Bugungi kun hammamizga xayrli ishlar, halol daromad va sogʻliq olib kelsin. Alloh rizqimizni keng, qalbimizni xotirjam qilsin 💰🤲',
];

export function fallbackWish(now = new Date()) {
  const { weekday } = tashkentDate(now);
  if (weekday === 5) return '🕌 Juma muborak! Assalomu alaykum, xayrli tong! Alloh bu muborak kunda duolaringizni ijobat qilsin, ishlaringizga baraka, rizqingizga kenglik, oilangizga tinchlik bersin 🤲';
  return FALLBACK[weekday % FALLBACK.length];
}

/**
 * Каждый день в cfg.time (Ташкент) шлёт пожелание во все группы из getChats().
 * Дата последней рассылки — в stateFile: после перезапуска бот не шлёт второй раз за день,
 * а если в момент cfg.time был выключен — догоняет, пока не прошло cfg.catchUpMinutes.
 * write(text) — сгенерировать текст (ИИ); упал или пусто — запасной текст.
 */
export function startMorning({ cfg, getChats, send, write, stateFile, log = console }) {
  let timer;
  const readState = () => fs.readFile(stateFile, 'utf8').then(JSON.parse, () => ({}));
  const saveState = (s) => fs.writeFile(stateFile, JSON.stringify(s));

  async function runOnce() {
    const today = tashkentDate().key;
    const state = await readState();
    if (state.lastSent === today) return;
    await saveState({ lastSent: today }); // сразу — чтобы перезапуск посреди рассылки не задвоил
    for (const chatId of getChats()) {
      let text;
      try {
        text = (await write(morningPrompt()))?.trim();
      } catch (e) {
        log.error(new Date().toISOString(), 'ertalabki tilak — ИИ:', e.message);
      }
      try {
        await send(chatId, text || fallbackWish());
        log.log(`${new Date().toISOString()} ertalabki tilak → ${chatId}${text ? '' : ' (запасной текст)'}`);
      } catch (e) {
        log.error(new Date().toISOString(), `ertalabki tilak ${chatId}:`, e.description ?? e.message);
      }
    }
  }

  function schedule() {
    timer = setTimeout(async () => {
      await runOnce().catch((e) => log.error('ertalabki tilak:', e.message));
      schedule();
    }, msUntil(cfg.time));
  }

  // догнать пропущенное: бот был выключен в cfg.time, но окно ещё не закрылось
  const [h, m] = cfg.time.split(':').map(Number);
  const late = tashkentDate().minutes - (h * 60 + m);
  if (late >= 0 && late <= (cfg.catchUpMinutes ?? 120)) runOnce().catch((e) => log.error('ertalabki tilak:', e.message));
  schedule();
  return () => clearTimeout(timer);
}
