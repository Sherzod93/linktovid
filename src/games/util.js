// Общие мелочи для игр

export const esc = (s) =>
  String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

export const userName = (u) =>
  [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || String(u.id);

export const rid = () => Math.random().toString(36).slice(2, 8);

export const isGroupChat = (ctx) => ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Правка сообщения; «message is not modified» — не ошибка. */
export async function safe(promise) {
  try {
    return await promise;
  } catch (e) {
    const d = e?.description ?? e?.message ?? '';
    if (!/not modified/i.test(d)) console.error('Telegram:', d);
  }
}

// Пустые клетки доски — эмодзи-квадраты: фон кнопки Telegram задать нельзя, а квадраты
// крупные и дают шахматную раскраску. TARGET — клетка, куда можно сходить.
export const LIGHT = '⬜';
export const DARK = '⬛';
export const TARGET = '🟩';
