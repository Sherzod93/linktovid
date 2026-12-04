// Действия, которые /ai выполняет по просьбе в вопросе: опрос, место на карте.
// Gemini получает описания (function calling) и сам решает, нужно ли действие; бот выполняет.

const POLL_MAX_OPTIONS = 10;

/** Описания действий для Gemini (functionDeclarations). */
export const AI_TOOLS = [
  {
    name: 'create_poll',
    description:
      'Guruhda soʻrovnoma (ovoz berish) yaratadi. Foydalanuvchi soʻrovnoma, ovoz berish, «kim boradi?» ' +
      'kabi narsani soʻraganda chaqir. Savol va variantlar savol tilida, qisqa boʻlsin.',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Soʻrovnoma savoli, 255 belgigacha' },
        options: { type: 'array', items: { type: 'string' }, description: `Javob variantlari, 2–${POLL_MAX_OPTIONS} ta, har biri 100 belgigacha` },
        anonymous: { type: 'boolean', description: 'Anonim soʻrovnoma — kim nimaga ovoz bergani koʻrinmaydi. Odatda false' },
        multiple: { type: 'boolean', description: 'Bir nechta variantni tanlash mumkinmi' },
      },
      required: ['question', 'options'],
    },
  },
  {
    name: 'send_location',
    description:
      'Joyni (restoran, choyxona, manzil, shahar) nomi boʻyicha xaritadan topib, guruhga lokatsiya qilib yuboradi. ' +
      'Foydalanuvchi joy, lokatsiya, manzil, «qayerda?» deb soʻraganda chaqir.',
    parameters: {
      type: 'object',
      properties: {
        place: {
          type: 'string',
          description: 'Qidiruv uchun joy nomi — foydalanuvchi qanday yozgan boʻlsa, shunday. Shaharni faqat foydalanuvchi aytgan boʻlsa qoʻsh, oʻzingdan qoʻshma',
        },
        title: { type: 'string', description: 'Xaritadagi sarlavha — joyning qisqa nomi' },
      },
      required: ['place'],
    },
  },
];

const clip = (s, n) => String(s ?? '').trim().slice(0, n);

/**
 * Выполняет одно действие модели. api — ctx.api grammy; extra — reply_parameters и т. п.
 * Возвращает отправленное сообщение; при отказе бросает Error с текстом для пользователя.
 */
export async function runAiAction(api, chatId, { name, args }, extra = {}, { geocode = geocodePlace } = {}) {
  if (name === 'create_poll') {
    const options = [...new Set((args.options ?? []).map((o) => clip(o, 100)).filter(Boolean))].slice(0, POLL_MAX_OPTIONS);
    const question = clip(args.question, 255);
    if (!question || options.length < 2) throw new Error('Soʻrovnoma uchun savol va kamida 2 ta variant kerak.');
    return api.sendPoll(chatId, question, options.map((text) => ({ text })), {
      ...extra,
      is_anonymous: args.anonymous ?? false,
      allows_multiple_answers: args.multiple ?? false,
    });
  }
  if (name === 'send_location') {
    const place = clip(args.place, 200);
    if (!place) throw new Error('Qaysi joy kerakligini yozing.');
    const found = await geocode(place).catch((e) => (console.error(new Date().toISOString(), 'карта:', e.message), null));
    if (found) {
      const venue = found.googlePlaceId ? { ...extra, google_place_id: found.googlePlaceId } : extra;
      return api.sendVenue(chatId, found.lat, found.lon, clip(args.title, 100) || found.name, found.address, venue);
    }
    // в OpenStreetMap нет многих кафе и чайхан — даём кнопки поиска в Google и Яндекс Картах
    const q = encodeURIComponent(place);
    return api.sendMessage(chatId, `📍 «${place}» — aniq nuqta topilmadi. Xaritada qidiring:`, {
      ...extra,
      reply_markup: {
        inline_keyboard: [[
          { text: 'Google Maps', url: `https://www.google.com/maps/search/?api=1&query=${q}` },
          { text: 'Yandex Maps', url: `https://yandex.uz/maps/?text=${q}` },
        ]],
      },
    });
  }
  throw new Error(`Nomaʼlum amal: ${name}`);
}

/**
 * Поиск места по названию. Есть GOOGLE_MAPS_API_KEY — сначала Google Places (в нём есть
 * кафе, чайханы и магазины, которых нет в OpenStreetMap); не нашёл или ошибка — Nominatim.
 * Возвращает { lat, lon, name, address, googlePlaceId? } или null.
 */
export async function geocodePlace(query, { googleKey = process.env.GOOGLE_MAPS_API_KEY, fetchFn = fetch } = {}) {
  if (googleKey) {
    const found = await searchGooglePlace(query, { apiKey: googleKey, fetchFn }).catch((e) => (console.error(new Date().toISOString(), 'Google Places:', e.message), null));
    if (found) return found;
  }
  return searchOsmPlace(query, { fetchFn });
}

// Узбекистан прямоугольником: ищем только внутри страны
const UZ_RECT = { low: { latitude: 37.1, longitude: 55.9 }, high: { latitude: 45.6, longitude: 73.2 } };

/** Google Places API (New), Text Search: одно лучшее место по тексту запроса. */
export async function searchGooglePlace(query, { apiKey, fetchFn = fetch } = {}) {
  const res = await fetchFn('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': apiKey,
      'x-goog-fieldmask': 'places.id,places.displayName,places.formattedAddress,places.location',
    },
    body: JSON.stringify({ textQuery: query, languageCode: 'uz', regionCode: 'UZ', pageSize: 1, locationRestriction: { rectangle: UZ_RECT } }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${res.status} ${body?.error?.status ?? ''} ${String(body?.error?.message ?? '').slice(0, 200)}`.trim());
  return parseGooglePlace(body);
}

export function parseGooglePlace(body) {
  const p = body?.places?.[0];
  const { latitude, longitude } = p?.location ?? {};
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
  return {
    lat: latitude,
    lon: longitude,
    name: clip(p.displayName?.text || 'Joy', 100),
    address: clip(p.formattedAddress, 200),
    ...(p.id ? { googlePlaceId: p.id } : {}),
  };
}

/** OpenStreetMap Nominatim, без ключа (не чаще раза в секунду, клиент назван в User-Agent). */
export async function searchOsmPlace(query, { countrycodes = 'uz', fetchFn = fetch } = {}) {
  const url = `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: query, format: 'jsonv2', limit: '1', countrycodes, 'accept-language': 'uz,ru' })}`;
  const res = await fetchFn(url, { headers: { 'user-agent': 'linktovid-telegram-bot/1.0' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Xarita qidiruvi javob bermadi (${res.status}).`);
  return parsePlace(await res.json());
}

export function parsePlace(list) {
  const p = Array.isArray(list) ? list[0] : null;
  if (!p?.lat || !p?.lon) return null;
  const parts = String(p.display_name ?? '').split(', ');
  return { lat: Number(p.lat), lon: Number(p.lon), name: clip(p.name || parts[0] || 'Joy', 100), address: clip(parts.slice(1).join(', '), 200) };
}
