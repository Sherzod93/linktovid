// Проверка initData Telegram Mini App: подпись токеном бота и срок.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
import crypto from 'node:crypto';

const MAX_AGE_SEC = 24 * 3600;

/** Подписать данные как Telegram — для тестов и локальной проверки страницы. */
export function signInitData(fields, botToken) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) params.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  params.set('hash', hashOf(params, botToken));
  return params.toString();
}

function hashOf(params, botToken) {
  const check = [...params.entries()]
    .filter(([k]) => k !== 'hash')
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  return crypto.createHmac('sha256', secret).update(check).digest('hex');
}

/**
 * Возвращает { user, startParam } или null, если подпись неверна или данные старше суток.
 */
export function verifyInitData(initData, botToken, now = Date.now()) {
  if (!initData || typeof initData !== 'string') return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  const expected = hashOf(params, botToken);
  if (!crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expected, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!authDate || now / 1000 - authDate > MAX_AGE_SEC) return null;
  try {
    const user = JSON.parse(params.get('user'));
    if (!Number.isInteger(user?.id)) return null;
    return { user, startParam: params.get('start_param') ?? null };
  } catch {
    return null;
  }
}
