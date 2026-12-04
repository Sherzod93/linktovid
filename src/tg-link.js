// Ссылка на сообщение Telegram → { chatId, messageId }, иначе null.
//   https://t.me/c/1453049574/101255      — закрытая группа: chat_id = -100 + число
//   https://t.me/c/1453049574/77/101255   — то же, сообщение в теме форума
//   https://t.me/somegroup/101255         — публичная группа или канал: chat_id = @somegroup
export function parseMessageLink(text) {
  const m = String(text ?? '')
    .trim()
    .match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(c\/(\d+)|([A-Za-z]\w{3,31}))(?:\/\d+)?\/(\d+)\/?(?:\?.*)?$/);
  if (!m) return null;
  const chatId = m[2] ? Number(`-100${m[2]}`) : `@${m[3]}`;
  return { chatId, messageId: Number(m[4]) };
}
