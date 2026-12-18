// Переписка группы за последние дни (по Ташкенту) — для вопросов /ai вида «идём в ресторан или нет?»
// и «что решили во вторник?». Хранится в памяти и в data/history.json (переживает перезапуск);
// старше days дней удаляется само.
// Опросы: Telegram не присылает боту голоса в чужих опросах, поэтому перед ответом бот
// пересылает опрос в служебный чат — у пересланной копии видны текущие итоги — и сразу удаляет копию.
import fs from 'node:fs/promises';

const TZ = 'Asia/Tashkent';
const dayOf = (unix) => new Date(unix * 1000).toLocaleDateString('en-CA', { timeZone: TZ });
const timeOf = (unix) => new Date(unix * 1000).toLocaleTimeString('ru-RU', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const today = () => dayOf(Date.now() / 1000);
// первый хранимый день: сегодня и ещё days − 1 дней назад
const firstDay = (days) => dayOf(Date.now() / 1000 - (days - 1) * 86400);

const nameOf = (u) => (u ? [u.first_name, u.last_name].filter(Boolean).join(' ') || u.title || u.username || '?' : '?');
const originName = (o) => (o ? (o.sender_user ? nameOf(o.sender_user) : o.sender_user_name ?? o.chat?.title ?? o.sender_chat?.title ?? '?') : null);

export class ChatHistory {
  /** maxChars — сколько последних знаков переписки отдавать модели. */
  constructor({ file = null, days = 7, maxChars = 120000, maxMessages = 10000, maxRows = 5 } = {}) {
    this.file = file;
    this.days = days;
    this.maxRows = maxRows;
    this.maxChars = maxChars;
    this.maxMessages = maxMessages;
    this.chats = {}; // chatId → [{ id, date, from, text, reply?, fwd?, poll?, media?, said? }]
    this.saveTimer = null;
  }

  async load() {
    if (!this.file) return;
    this.chats = await fs.readFile(this.file, 'utf8').then(JSON.parse, () => ({}));
    this.prune();
  }

  /** Записывает сообщение группы (новое или исправленное). Команды и пустое не пишутся. */
  record(msg) {
    const entry = toEntry(msg);
    const list = (this.chats[msg.chat.id] ??= []);
    const i = list.findIndex((m) => m.id === msg.message_id);
    // длинное (пересланный пост, статья) в анализ не берём; исправили на длинное — убираем
    if (entry?.text && rowsOf(entry.text) > this.maxRows && !entry.poll) {
      if (i >= 0) list.splice(i, 1);
      return;
    }
    if (!entry) return;
    if (i >= 0) list[i] = { ...list[i], ...entry, poll: entry.poll ?? list[i].poll };
    else list.push(entry);
    if (list.length > this.maxMessages) list.splice(0, list.length - this.maxMessages);
    this.prune();
    this.scheduleSave();
  }

  /** Расшифровка голосового, аудио или видео (src/transcribe.js) — в переписку для модели, вместо пометки «[ovozli xabar]». */
  setSaid(chatId, messageId, text) {
    const m = (this.chats[chatId] ?? []).find((x) => x.id === messageId);
    if (!m) return false;
    m.said = String(text).slice(0, SAID_CHARS);
    this.scheduleSave();
    return true;
  }

  said(chatId, messageId) {
    return (this.chats[chatId] ?? []).find((x) => x.id === messageId)?.said ?? null;
  }

  /** Незакрытые опросы чата, последние limit штук: [{ id }] — для обновления итогов. */
  polls(chatId, limit = 10) {
    return (this.chats[chatId] ?? []).filter((m) => m.poll && !m.poll.closed).slice(-limit);
  }

  updatePoll(chatId, messageId, poll) {
    const m = (this.chats[chatId] ?? []).find((x) => x.id === messageId);
    if (!m) return;
    m.poll = pollOf(poll);
    this.scheduleSave();
  }

  /** Переписка за хранимые дни текстом для модели, с заголовком на каждый день; длинная — последние maxChars знаков. */
  recentText(chatId) {
    const lines = [];
    let day = null;
    for (const m of this.chats[chatId] ?? []) {
      const d = dayOf(m.date);
      if (d !== day) lines.push(`=== ${d}${d === today() ? ' (bugun)' : ''} ===`);
      day = d;
      lines.push(lineOf(m));
    }
    let out = '';
    for (let i = lines.length - 1; i >= 0; i--) {
      if (out.length + lines[i].length > this.maxChars) return `[…oldingi xabarlar qisqartirildi]\n${out}`.trim();
      out = `${lines[i]}\n${out}`;
    }
    return out.trim();
  }

  prune() {
    const from = firstDay(this.days);
    for (const [id, list] of Object.entries(this.chats)) {
      const keep = list.filter((m) => dayOf(m.date) >= from && m.from !== 'Bot (siz)' && (m.poll || !m.text || rowsOf(m.text) <= this.maxRows));
      if (keep.length) this.chats[id] = keep;
      else delete this.chats[id];
    }
  }

  /** Порядок по времени — после загрузки старых сообщений из выгрузки. */
  sort(chatId) {
    this.chats[chatId]?.sort((a, b) => a.date - b.date || a.id - b.id);
  }

  async save() {
    if (this.file) await fs.writeFile(this.file, JSON.stringify(this.chats));
  }

  scheduleSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      fs.writeFile(this.file, JSON.stringify(this.chats)).catch((e) => console.error('history:', e.message));
    }, 5000);
    this.saveTimer.unref?.();
  }
}

// Строк в сообщении так, как их видно в Telegram на телефоне: длинная строка переносится
// примерно по 45 знаков, и каждый перенос — тоже строка.
const ROW_CHARS = 45;
// расшифровка в истории — не длиннее (минут 5 речи); целиком она остаётся в ответе на /ai
const SAID_CHARS = 4000;
export const rowsOf = (text) => text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / ROW_CHARS)), 0);

function toEntry(msg) {
  const poll = msg.poll ? pollOf(msg.poll) : null;
  let text = msg.text ?? msg.caption ?? '';
  if (text.startsWith('/')) return null;
  const media = msg.photo ? 'foto' : msg.video ? 'video' : msg.voice ? 'ovozli xabar' : msg.video_note ? 'video xabar' : msg.audio ? 'audio'
    : msg.sticker ? `stiker ${msg.sticker.emoji ?? ''}`.trim() : msg.document ? 'fayl' : msg.location ? 'joylashuv' : msg.contact ? 'kontakt' : null;
  if (msg.location) text = `${text} (${msg.location.latitude}, ${msg.location.longitude})`.trim();
  if (!text && !media && !poll) return null;
  const e = { id: msg.message_id, date: msg.date, from: nameOf(msg.from ?? msg.sender_chat), text };
  if (media) e.media = media;
  if (poll) e.poll = poll;
  const fwd = originName(msg.forward_origin);
  if (fwd) e.fwd = fwd;
  if (msg.reply_to_message) e.reply = nameOf(msg.reply_to_message.from);
  return e;
}

function pollOf(p) {
  return {
    question: p.question,
    options: p.options.map((o) => ({ text: o.text, votes: o.voter_count })),
    total: p.total_voter_count,
    closed: p.is_closed,
    anonymous: p.is_anonymous,
  };
}

function lineOf(m) {
  const head = `[${timeOf(m.date)}] ${m.from}${m.fwd ? ` (${m.fwd} dan uzatilgan)` : ''}${m.reply ? ` → ${m.reply} ga javob` : ''}:`;
  const parts = [];
  if (m.media) parts.push(m.said ? `[${m.media}, aytilgani:] «${m.said}»` : `[${m.media}]`);
  if (m.text) parts.push(m.text);
  if (m.poll) {
    const p = m.poll;
    const opts = p.options.map((o) => `${o.text} — ${o.votes} ovoz`).join('; ');
    parts.push(`[SOʻROVNOMA${p.closed ? ', yopilgan' : ''}] «${p.question}»: ${opts}; jami ${p.total} kishi ovoz berdi`);
  }
  return `${head} ${parts.join(' ')}`;
}

/**
 * Обновляет итоги незакрытых опросов чата: пересылает каждый в служебный чат peekChatId
 * (личка владельца с ботом), берёт итоги у копии и удаляет её. Не вышло — остаются прежние итоги.
 */
export async function refreshPolls(api, history, chatId, peekChatId) {
  if (!peekChatId) return;
  for (const m of history.polls(chatId)) {
    try {
      const copy = await api.forwardMessage(peekChatId, chatId, m.id, { disable_notification: true });
      if (copy.poll) history.updatePoll(chatId, m.id, copy.poll);
      await api.deleteMessage(peekChatId, copy.message_id).catch(() => {});
    } catch (e) {
      console.error(new Date().toISOString(), `опрос ${chatId}/${m.id}: ${e.description ?? e.message}`);
    }
  }
}
