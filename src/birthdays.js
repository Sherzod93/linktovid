// Поздравления с днём рождения в группах (владелец, 22.12.2026).
// Откуда дата: команда /birthday 15.03 (человек сам, или владелец ответом на сообщение человека) или
// профиль Telegram (getChat → birthdate) — но её Telegram отдаёт, только если человек открыл дату всем:
// на 22.12.2026 из 15 знакомых боту людей — у одного. Кого поздравлять в группе — тех, кто в ней писал
// (бот не может получить список участников группы).
// data/birthdays.json: { users: { id: { name, day, month } }, members: { chatId: { id: имя } }, sent: { 'ГГГГ-ММ-ДД': ['чат:id'] } }
import fs from 'node:fs/promises';

/** «15.03», «15.03.1990», «15/3», «15-03» → { day, month } или null. */
export function parseBirthday(text) {
  const m = /^\s*(\d{1,2})[./\-\s](\d{1,2})(?:[./\-\s](\d{2}|\d{4}))?\s*$/.exec(String(text ?? ''));
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return max && day >= 1 && day <= max ? { day, month } : null;
}

const pad = (n) => String(n).padStart(2, '0');
export const formatBirthday = ({ day, month }) => `${pad(day)}.${pad(month)}`;

/** Сегодня ли день рождения: 29 февраля в невисокосный год празднуем 28-го. date — { y, day, month } */
export function isToday(b, { y, day, month }) {
  if (!b) return false;
  if (b.day === day && b.month === month) return true;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return b.day === 29 && b.month === 2 && !leap && day === 28 && month === 2;
}

export class Birthdays {
  constructor({ file = null } = {}) {
    this.file = file;
    this.data = { users: {}, members: {}, sent: {} };
    this.timer = null;
  }

  async load() {
    if (!this.file) return;
    try {
      const d = JSON.parse(await fs.readFile(this.file, 'utf8'));
      this.data = { users: d.users ?? {}, members: d.members ?? {}, sent: d.sent ?? {} };
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(new Date().toISOString(), 'дни рождения не прочитаны —', e.message);
    }
  }

  save() {
    if (!this.file) return Promise.resolve();
    return fs.writeFile(`${this.file}.tmp`, JSON.stringify(this.data)).then(() => fs.rename(`${this.file}.tmp`, this.file));
  }

  // запись участников пишется не чаще раза в минуту
  saveSoon() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save().catch((e) => console.error(new Date().toISOString(), 'дни рождения не сохранены —', e.message));
    }, 60_000);
    this.timer.unref?.();
  }

  /** Человек написал в группе — запомнить, что он там есть. */
  seen(chatId, id, name) {
    const m = (this.data.members[chatId] ??= {});
    if (m[id] === name) return;
    m[id] = name;
    this.saveSoon();
  }

  get(id) {
    return this.data.users[id] ?? null;
  }

  async set(id, name, b) {
    this.data.users[id] = { name, day: b.day, month: b.month };
    await this.save();
  }

  async remove(id) {
    const had = Boolean(this.data.users[id]);
    delete this.data.users[id];
    await this.save();
    return had;
  }

  /** Группы и их участники: [[chatId, [[id, имя]]]]. */
  groups() {
    return Object.entries(this.data.members).map(([chat, m]) => [Number(chat), Object.entries(m).map(([id, name]) => [Number(id), name])]);
  }

  wasSent(dayKey, chatId, id) {
    return this.data.sent[dayKey]?.includes(`${chatId}:${id}`) ?? false;
  }

  async markSent(dayKey, chatId, id) {
    // хранить только сегодняшний день
    this.data.sent = { [dayKey]: [...(this.data.sent[dayKey] ?? []), `${chatId}:${id}`] };
    await this.save();
  }
}

/**
 * Поздравить всех, у кого сегодня день рождения. date — { y, day, month, key: 'ГГГГ-ММ-ДД' }.
 * birthdayOf(id) → { day, month } | null (своя запись или профиль Telegram); chatOn(chatId) — можно ли в эту группу;
 * send(chatId, id, имя) — отправить поздравление. Возвращает сколько поздравили.
 */
export async function congratulate(store, { date, birthdayOf, chatOn, send, log = console.error }) {
  let n = 0;
  const cache = new Map();
  for (const [chatId, members] of store.groups()) {
    if (!chatOn(chatId)) continue;
    for (const [id, name] of members) {
      if (store.wasSent(date.key, chatId, id)) continue;
      if (!cache.has(id)) cache.set(id, await birthdayOf(id).catch(() => null));
      if (!isToday(cache.get(id), date)) continue;
      try {
        await send(chatId, id, name);
        await store.markSent(date.key, chatId, id);
        n++;
      } catch (e) {
        log(new Date().toISOString(), `день рождения ${chatId}/${id}: не отправлено —`, e.description ?? e.message);
      }
    }
  }
  return n;
}

export const birthdayPrompt = (name) =>
  `Bugun ${name}ning tugʻilgan kuni. Uni oilaviy Telegram guruhida tabriklab, 2–3 jumlali samimiy, iliq tabrik yoz ` +
  "oʻzbek tilida (lotin yozuvida). Ismini qayta yozma — u xabar boshida bor. Bir-ikki mos emoji qoʻsh. Faqat tabrik matnini yoz.";

const FALLBACK = [
  'Sizga mustahkam sogʻliq, uzoq umr va oilangiz bilan baxtli kunlar tilaymiz! Barcha orzularingiz roʻyobga chiqsin 🎂🌷',
  'Yangi yoshingiz quvonch, omad va barakaga toʻla boʻlsin! Doimo sogʻ-salomat va xursand yuring 🎉',
  'Hayotingiz nurga, uyingiz baxtga toʻlsin! Yaqinlaringiz bilan birga koʻp yillar yashang 🎈',
];
export const fallbackBirthday = () => FALLBACK[Math.floor(Math.random() * FALLBACK.length)];
