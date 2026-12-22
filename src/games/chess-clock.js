// Шахматные часы (владелец, 22.12.2026: «режимы блиц, быстрые и т. д.»). Контроль «минуты + добавка за ход», как на lichess.
// Часы идут после первого хода каждой стороны: открытая в группе партия не проигрывается по времени, пока
// второй игрок ещё не подошёл. Флаг упал — проигрыш, если у соперника есть чем поставить мат, иначе ничья.

/** Режимы: ключ → { label, min, inc }. none — без часов (как было). */
export const TIME_CONTROLS = {
  none: { label: 'Vaqtsiz', min: 0, inc: 0 },
  bullet: { label: '⚡ Bullet 1+0', min: 1, inc: 0 },
  blitz3: { label: '🔥 Blits 3+2', min: 3, inc: 2 },
  blitz5: { label: '🔥 Blits 5+0', min: 5, inc: 0 },
  rapid: { label: '🐇 Rapid 10+5', min: 10, inc: 5 },
  classic: { label: '🐢 Klassika 30+0', min: 30, inc: 0 },
};
export const validTc = (key) => (Object.hasOwn(TIME_CONTROLS, key) ? key : null);

/** Новые часы для режима tc (null — без часов). */
export function createClock(tc, now = Date.now()) {
  const t = TIME_CONTROLS[tc];
  if (!t || !t.min) return null;
  const ms = t.min * 60_000;
  return { tc, w: ms, b: ms, inc: t.inc * 1000, turn: 'w', since: now, moves: 0 };
}

/**
 * Ход сделан: теперь ходит turn, всего ходов в партии moves. Тому, кто ходил, — списать время и дать добавку.
 * Первые ходы каждой стороны (moves ≤ 2) время не тратят.
 */
export function clockMoved(clock, turn, moves, now = Date.now()) {
  if (!clock || clock.turn === turn) return;
  const mover = clock.turn;
  if (moves > 2) clock[mover] = Math.max(0, clock[mover] - (now - clock.since)) + clock.inc;
  clock.turn = turn;
  clock.since = now;
  clock.moves = moves;
}

/** Отмена хода: часы просто продолжают с того, чей теперь ход, без списания. */
export function clockReset(clock, turn, moves, now = Date.now()) {
  if (!clock) return;
  clock.turn = turn;
  clock.since = now;
  clock.moves = moves;
}

const running = (clock) => clock.moves >= 2;

/** Когда упадёт флаг (мс) или null, если часы стоят. */
export const clockDeadline = (clock) => (clock && running(clock) ? clock.since + clock[clock.turn] : null);

/** Что показать: остаток у обеих сторон на сейчас. */
export function clockView(clock, now = Date.now()) {
  if (!clock) return null;
  const left = { w: clock.w, b: clock.b };
  if (running(clock)) left[clock.turn] = Math.max(0, left[clock.turn] - (now - clock.since));
  return { ...left, turn: clock.turn, running: running(clock), label: TIME_CONTROLS[clock.tc].label };
}

/** Хватает ли у стороны side фигур, чтобы поставить мат (FEN): только король, король+слон, король+конь — нет. */
export function canMate(fen, side) {
  const board = fen.split(' ')[0];
  const mine = [...board].filter((ch) => /[a-z]/i.test(ch) && (side === 'w' ? ch === ch.toUpperCase() : ch === ch.toLowerCase())).map((ch) => ch.toLowerCase());
  const rest = mine.filter((p) => p !== 'k');
  if (rest.some((p) => p === 'q' || p === 'r' || p === 'p')) return true;
  return rest.length >= 2;
}
