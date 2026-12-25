// Запросы игры, одинаковые для веб-сервера бота (server.js) и для приложения без интернета (mobile/core/host.js):
// партия с ботом и действия в комнате. Кто пришёл и пускать ли его — решает вызывающий. Ответ — { code, body }.
import { view, setTimeControl, setCategory, join, act, resign, undo, rematch, setAuto, suggest, addBot, start, createRoom, GAMES, gameList } from './rooms.js';

const no = (code, error) => ({ code, body: { error } });

/** Новая партия с ботом: { game, level | bots, tc, cat }. */
export function soloGame(user, body) {
  const game = body.game ?? 'chess';
  if (!GAMES[game]) return no(400, 'Bunday oʻyin yoʻq.');
  const info = gameList().find((g) => g.key === game);
  const range = info.soloBots; // бура, мафия: сколько ботов за столом
  const bots = range ? body.bots : null;
  if (bots !== null && !(Number.isInteger(bots) && bots >= range[0] && bots <= range[1])) return no(409, `Botlar sonini tanlang: ${range[0]}–${range[1]}.`);
  const room = createRoom({ game, chatId: null });
  join(room, user);
  if (info.tcs?.some((t) => t.key === body.tc)) room.tc = body.tc;
  if (info.cats?.some((c) => c.key === body.cat)) room.cat = body.cat;
  let error = null;
  if (info.noBots) error = start(room, user.id, true); // викторина: играет один, без ботов
  else if (bots === null) error = addBot(room, user.id, body.level, true);
  else {
    for (let i = 0; i < bots; i++) addBot(room, user.id, body.level ?? null, true);
    error = start(room, user.id, true);
  }
  return error ? no(409, error) : { code: 200, body: view(room, user.id) };
}

/** Действие в комнате; boss — владелец бота: кнопки создателя, автопилот и подсказка. */
export async function roomAction(room, user, action, body, boss = false) {
  const uid = user.id;
  let error = null;
  if (action === 'join') join(room, user);
  if (action === 'move') error = act(room, uid, body);
  if (action === 'resign') error = resign(room, uid);
  if (action === 'undo') error = undo(room, uid, body.answer);
  if (action === 'rematch') error = rematch(room, uid);
  if (action === 'auto') error = boss ? setAuto(room, uid, body.on === true, body.level) : 'Ruxsat yoʻq.';
  if (action === 'hint') error = boss ? await suggest(room, uid) : 'Ruxsat yoʻq.'; // подсказка — только владельцу
  if (action === 'bot') error = addBot(room, uid, body.level, boss);
  if (action === 'start') error = start(room, uid, boss);
  if (action === 'tc') error = setTimeControl(room, uid, body.tc, boss);
  if (action === 'cat') error = setCategory(room, uid, body.cat, boss);
  return error ? no(409, error) : { code: 200, body: view(room, uid) };
}
