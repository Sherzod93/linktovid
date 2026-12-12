// Ответы бота на сообщения людей: человек правит своё сообщение — бот правит свой ответ.
// Запись: { kind: 'ai' | 'translate', ids: [сообщения бота], ask(текст) → { question, context } }.

export class Replies {
  constructor(max = 2000) {
    this.max = max;
    this.map = new Map(); // `${чат}:${сообщение человека}` → запись
  }

  set(chatId, msgId, rec) {
    const key = `${chatId}:${msgId}`;
    this.map.delete(key);
    this.map.set(key, rec);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }

  get(chatId, msgId) {
    return this.map.get(`${chatId}:${msgId}`);
  }

  delete(chatId, msgId) {
    this.map.delete(`${chatId}:${msgId}`);
  }
}

/**
 * Отправить ответ кусками или, при правке, заменить прежние сообщения бота (old): совпадающие по
 * порядку правятся, недостающие досылаются, лишние удаляются. Удалённое сообщение не поправить —
 * тогда шлётся новое; «message is not modified» (текст тот же) — не ошибка. → ID сообщений бота.
 */
export async function deliverParts(api, chatId, parts, old = [], extra = {}) {
  const ids = [];
  for (const [i, part] of parts.entries()) {
    if (old[i]) {
      const ok = await api.editMessageText(chatId, old[i], part).then(
        () => true,
        (e) => /not modified/i.test(e.description ?? ''),
      );
      if (ok) {
        ids.push(old[i]);
        continue;
      }
    }
    ids.push((await api.sendMessage(chatId, part, extra)).message_id);
  }
  for (const id of old.slice(parts.length)) await api.deleteMessage(chatId, id).catch(() => {});
  return ids;
}
