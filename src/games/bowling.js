// Боулинг (владелец, 22.12.2026): 10 фреймов по правилам, 1–6 игроков по очереди.
// Бросок считает сервер — своя физика на плоскости дорожки (размеры по правилам USBC, в метрах):
//   шар катится по маслу почти прямо, после ~12 м «цепляется» за сухую дорожку и закручивается (хук);
//   кегли — диски у основания, упавшая кегля — отрезок длиной с кеглю: она сбивает соседей (кегля бьёт кеглю);
//   борта у площадки с кеглями отражают разлетевшиеся кегли обратно, за площадкой — яма.
// Клиент только проигрывает записанные кадры (frames), поэтому у всех игроков и зрителей бросок одинаковый.
// x — поперёк дорожки (минус — левее, если смотреть от игрока), z — вдоль, от линии заступа.

export const LANE_HALF = 0.527; // дорожка 41,5″
export const GUTTER = 0.235; // жёлоб 9,25″
const WALL = LANE_HALF + GUTTER; // боковые борта у площадки
export const HEAD_Z = 18.29; // от линии заступа до первой кегли — 60 футов
const DECK_Z = HEAD_Z - 0.3; // начало площадки с кеглями (борта — от неё)
export const PIT_Z = HEAD_Z + 0.95; // яма
const OIL_Z = 12.2; // масло — 40 футов
export const PIN_R = 0.06;
export const PIN_H = 0.381;
export const BALL_R = 0.109;
const BALL_M = 7;
const PIN_M = 1.55;
const ROW = 0.264; // между рядами — 12″·cos30°
const GAP = 0.3048; // между кеглями в ряду — 12″

/** Места кеглей 1–10 (индексы 0–9): 1; 2 3; 4 5 6; 7 8 9 10. */
export const SPOTS = [];
for (let k = 0; k < 4; k++) for (let j = 0; j <= k; j++) SPOTS.push({ x: (j - k / 2) * GAP, z: HEAD_Z + k * ROW });

export const fullRack = () => SPOTS.map((s, i) => ({ i, x: s.x, z: s.z }));

/** Пределы броска: x — где шар отпущен, angle — рад, speed — м/с, spin — −1…1 (плюс — закрутка вправо). */
export const LIMITS = { x: [-0.45, 0.45], angle: [-0.06, 0.06], speed: [3, 10], spin: [-1, 1] };
export function validThrow(t) {
  if (!t || typeof t !== 'object') return null;
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    const v = Number(t[k]);
    if (!Number.isFinite(v)) return null;
    out[k] = Math.min(hi, Math.max(lo, v));
  }
  return out;
}

const DT = 1 / 400;
const FPS = 20;
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

// отрезок кегли на плоскости: стоит — точка, падает — до проекции верхушки
function seg(p) {
  const len = p.state === 'up' ? 0 : PIN_H * 0.8 * Math.sin(p.tilt);
  return [p.x, p.z, p.x + Math.cos(p.dir) * len, p.z + Math.sin(p.dir) * len];
}

function closestOnSeg(ax, az, bx, bz, px, pz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  return [ax + dx * t, az + dz * t];
}

// ближайшие точки двух отрезков (перебором концов — для коротких отрезков кеглей достаточно)
function closestSegSeg(a, b) {
  let best = null;
  const tryPair = (p, q) => {
    const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
    if (!best || d < best.d) best = { d, p, q };
  };
  tryPair(closestOnSeg(a[0], a[1], a[2], a[3], b[0], b[1]), [b[0], b[1]]);
  tryPair(closestOnSeg(a[0], a[1], a[2], a[3], b[2], b[3]), [b[2], b[3]]);
  tryPair([a[0], a[1]], closestOnSeg(b[0], b[1], b[2], b[3], a[0], a[1]));
  tryPair([a[2], a[3]], closestOnSeg(b[0], b[1], b[2], b[3], a[2], a[3]));
  return best;
}

function knock(p, vx, vz, speed) {
  if (p.state !== 'up') return;
  p.state = 'fall';
  p.dir = Math.atan2(vz, vx);
  p.tilt = 0.12;
  p.w = 1.5 + speed * 1.8; // сильнее удар — быстрее падает
}

// удар двух тел по нормали n (от A к B); возвращает скорость, переданную B
function impulse(a, b, nx, nz, e) {
  const vn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
  if (vn >= 0) return 0;
  const j = (-(1 + e) * vn) / (1 / a.m + 1 / b.m);
  a.vx -= (j / a.m) * nx;
  a.vz -= (j / a.m) * nz;
  b.vx += (j / b.m) * nx;
  b.vz += (j / b.m) * nz;
  return j / b.m;
}

/**
 * Бросок по стоящим кеглям standing ([{ i, x, z }]). Возвращает
 * { frames: [[bx, bz, bRot, gutter, ...по кегле: x, z, tilt°, dir°]], pins: [i], knocked: [i], standing: [{ i, x, z }], gutter }.
 */
// Подруливание наклоном телефона после броска (владелец, 22.12.2026): steer — значения −1…1 по шагам 1/FPS с
// момента броска, каждое даёт шару боковое ускорение до STEER_ACC. Действует до STEER_UNTIL — дальше кегли,
// и к этому месту клиент уже прислал всё, что игрок нарулил (см. public/bowling3d.js).
export const STEER_ACC = 0.25;
export const STEER_UNTIL = HEAD_Z - 2;
export const STEP = 1 / FPS;
export function validSteer(steer) {
  if (!Array.isArray(steer)) return [];
  return steer.slice(0, 200).map((v) => (Number.isFinite(Number(v)) ? Math.round(Math.min(1, Math.max(-1, Number(v))) * 100) / 100 : 0));
}

export function simulate(throwIn, standing = fullRack(), steerIn = []) {
  const t = validThrow(throwIn);
  const steer = validSteer(steerIn);
  const ball = { x: t.x, z: 0, vx: t.speed * Math.sin(t.angle), vz: t.speed * Math.cos(t.angle), m: BALL_M, rot: 0, gutter: false, gone: false };
  const pins = standing.map((s) => ({ i: s.i, x: s.x, z: s.z, vx: 0, vz: 0, m: PIN_M, tilt: 0, w: 0, dir: 0, state: 'up' }));
  const frames = [];
  let quiet = 0;
  let wasGutter = false;
  const record = () =>
    frames.push([r2(ball.x), r2(ball.z), r2(ball.rot % (2 * Math.PI)), ball.gutter ? 1 : 0, ...pins.flatMap((p) => [r3(p.x), r3(p.z), Math.round((p.tilt * 180) / Math.PI), Math.round((p.dir * 180) / Math.PI)])]);
  record();
  const steps = Math.round(1 / FPS / DT);
  for (let n = 1; n <= 8 / DT; n++) {
    // шар
    if (!ball.gone) {
      if (!ball.gutter) {
        const oil = ball.z < OIL_Z;
        const speed = Math.hypot(ball.vx, ball.vz);
        // хук: на сухой части боковое ускорение от закрутки, по маслу — едва заметное
        ball.vx += t.spin * (oil ? 0.12 : 1.7) * DT;
        if (ball.z < STEER_UNTIL) ball.vx += (steer[Math.floor(n * DT * FPS)] ?? 0) * STEER_ACC * DT;
        const k = 1 - (oil ? 0.012 : 0.06) * DT;
        ball.vx *= k;
        ball.vz *= k;
        ball.rot += (speed / BALL_R) * DT;
        if (Math.abs(ball.x) > LANE_HALF && ball.z < DECK_Z) {
          // в жёлоб до кеглей: катится по его середине до ямы, кегли не трогает
          ball.gutter = wasGutter = true;
          ball.x = Math.sign(ball.x) * (LANE_HALF + GUTTER / 2);
          ball.vx = 0;
        }
      } else ball.rot += (ball.vz / BALL_R) * DT;
      ball.x += ball.vx * DT;
      ball.z += ball.vz * DT;
      // на площадке шар, отскочивший от кеглей, отражается от бортов
      if (!ball.gutter && ball.z > DECK_Z && Math.abs(ball.x) > WALL - BALL_R) {
        ball.x = Math.sign(ball.x) * (WALL - BALL_R);
        ball.vx *= -0.4;
      }
      if (ball.z > PIT_Z + 0.4 || ball.vz <= 0.05) ball.gone = true;
    }
    // кегли
    for (const p of pins) {
      if (p.state === 'out') continue;
      if (p.state === 'fall') {
        p.w += (9.81 / 0.22) * Math.sin(Math.max(p.tilt, 0.05)) * DT;
        p.tilt += p.w * DT;
        if (p.tilt >= Math.PI / 2) {
          p.tilt = Math.PI / 2;
          p.state = 'down';
        }
      }
      const sp = Math.hypot(p.vx, p.vz);
      if (sp > 0) {
        const dec = (p.state === 'up' ? 4 : 2.2) * DT;
        const f = sp > dec ? (sp - dec) / sp : 0;
        p.vx *= f;
        p.vz *= f;
      }
      p.x += p.vx * DT;
      p.z += p.vz * DT;
      // борта площадки
      if (p.z > DECK_Z && Math.abs(p.x) > WALL - PIN_R) {
        p.x = Math.sign(p.x) * (WALL - PIN_R);
        p.vx *= -0.5;
      }
      if (p.z > PIT_Z) p.state = 'out';
      else if (Math.abs(p.x) > LANE_HALF + 0.02 && p.state === 'up') knock(p, p.vx, p.vz, sp); // съехала в жёлоб — падает
    }
    // шар бьёт кегли
    if (!ball.gone && !ball.gutter && ball.z > HEAD_Z - 1) {
      for (const p of pins) {
        if (p.state === 'out') continue;
        const s = seg(p);
        const [cx, cz] = closestOnSeg(s[0], s[1], s[2], s[3], ball.x, ball.z);
        const dx = cx - ball.x;
        const dz = cz - ball.z;
        const d = Math.hypot(dx, dz);
        const min = BALL_R + PIN_R * (p.state === 'up' ? 1 : 0.7);
        if (d >= min || d === 0) continue;
        const nx = dx / d;
        const nz = dz / d;
        const dv = impulse(ball, p, nx, nz, 0.55);
        p.x += nx * (min - d);
        p.z += nz * (min - d);
        if (dv > 0.3) knock(p, p.vx, p.vz, dv);
      }
    }
    // кегли бьют кегли
    for (let a = 0; a < pins.length; a++) {
      const A = pins[a];
      if (A.state === 'out') continue;
      for (let b = a + 1; b < pins.length; b++) {
        const B = pins[b];
        if (B.state === 'out') continue;
        if (A.state === 'up' && B.state === 'up' && Math.hypot(A.x - B.x, A.z - B.z) > 2 * PIN_R + 0.01) continue;
        const c = closestSegSeg(seg(A), seg(B));
        const d = Math.sqrt(c.d);
        const min = 2 * PIN_R * 0.8;
        if (d >= min || d === 0) continue;
        const nx = (c.q[0] - c.p[0]) / d;
        const nz = (c.q[1] - c.p[1]) / d;
        const dv = impulse(A, B, nx, nz, 0.5);
        const push = (min - d) / 2;
        A.x -= nx * push;
        A.z -= nz * push;
        B.x += nx * push;
        B.z += nz * push;
        // падающая кегля валит стоящую даже слабым касанием
        if (A.state !== 'up' && B.state === 'up' && (dv > 0.12 || A.state === 'fall')) knock(B, nx, nz, Math.max(dv, 0.5));
        else if (B.state !== 'up' && A.state === 'up' && (dv > 0.12 || B.state === 'fall')) knock(A, -nx, -nz, Math.max(dv, 0.5));
        else if (dv > 0.6) knock(B, B.vx, B.vz, dv);
      }
    }
    if (n % steps === 0) record();
    const still = pins.every((p) => p.state !== 'fall' && (p.state === 'out' || Math.hypot(p.vx, p.vz) < 0.02));
    if (ball.gone && still) {
      quiet += DT;
      if (quiet > 0.4) break;
    } else quiet = 0;
  }
  record();
  const knocked = pins.filter((p) => p.state !== 'up').map((p) => p.i);
  return {
    frames,
    pins: pins.map((p) => p.i),
    knocked,
    standing: pins.filter((p) => p.state === 'up').map((p) => ({ i: p.i, x: r3(p.x), z: r3(p.z) })),
    gutter: wasGutter,
  };
}

// ---------- счёт ----------

/** Броски игрока → { frames: [{ rolls, marks: ['X','/','-',N], total|null }], total } по правилам 10 фреймов. */
export function score(rolls) {
  const frames = [];
  let i = 0;
  let total = 0;
  for (let f = 0; f < 10; f++) {
    const r = rolls.slice(i);
    if (!r.length) break;
    if (f < 9) {
      if (r[0] === 10) {
        const bonus = r.length >= 3 ? 10 + r[1] + r[2] : null;
        if (bonus !== null) total += bonus;
        frames.push({ rolls: [10], marks: ['X'], total: bonus === null ? null : total });
        i += 1;
      } else {
        const two = r.length >= 2 ? [r[0], r[1]] : [r[0]];
        const spare = two.length === 2 && two[0] + two[1] === 10;
        const val = two.length < 2 ? null : spare ? (r.length >= 3 ? 10 + r[2] : null) : two[0] + two[1];
        if (val !== null) total += val;
        frames.push({ rolls: two, marks: two.map((v, k) => (k === 1 && spare ? '/' : v === 0 ? '-' : String(v))), total: val === null ? null : total });
        i += two.length;
      }
    } else {
      const last = r.slice(0, 3);
      const marks = last.map((v, k) => {
        if (v === 10 && (k === 0 || last[k - 1] === 10 || (k === 2 && last[0] + last[1] === 10 && last[1] !== 10))) return 'X';
        if (k > 0 && last[k - 1] !== 10 && !(k === 2 && last[0] + last[1] === 10) && last[k - 1] + v === 10) return '/';
        return v === 0 ? '-' : String(v);
      });
      const done = tenthDone(last);
      if (done) total += last.reduce((s, v) => s + v, 0);
      frames.push({ rolls: last, marks, total: done ? total : null });
      i += last.length;
    }
  }
  return { frames, total };
}

// десятый фрейм закончен? strike или spare дают третий бросок
function tenthDone(r) {
  if (r.length === 3) return true;
  if (r.length < 2) return false;
  return r[0] !== 10 && r[0] + r[1] < 10;
}

/** Закончен ли текущий фрейм после бросков rolls этого игрока (номер фрейма frame — 0…9). */
export function frameDone(rolls, frame) {
  // броски текущего фрейма — с конца, по уже закрытым фреймам
  const done = score(rolls).frames;
  if (frame < 9) return done.length > frame && (done[frame].rolls[0] === 10 || done[frame].rolls.length === 2);
  return done.length === 10 && tenthDone(done[9].rolls);
}

/** Нужна ли новая стойка перед следующим броском в 10-м фрейме (после страйка или спэра). */
export function tenthReset(r) {
  if (r.length === 1) return r[0] === 10;
  if (r.length === 2) return r[1] === 10 || (r[0] !== 10 && r[0] + r[1] === 10) || (r[0] === 10 && r[1] === 10);
  return false;
}

// ---------- партия: игроки по очереди, фрейм за фреймом ----------

export const MAX_PLAYERS = 6;
export const TURN_SEC = 60; // на бросок, когда игроков больше одного; не успел — бросок за него

export function create(ids, now = Date.now()) {
  const s = { order: [...ids], cur: 0, frame: 0, rolls: Object.fromEntries(ids.map((id) => [id, []])), rack: fullRack(), n: 0, last: null, done: false, out: [], deadline: null };
  setDeadline(s, now);
  return s;
}

const active = (s) => s.order.filter((id) => !s.out.includes(id));
// таймер — только когда людей (id > 0) больше одного: против бота и одному спешить некуда
const setDeadline = (s, now) => (s.deadline = !s.done && active(s).filter((id) => id > 0).length > 1 ? now + TURN_SEC * 1000 : null);
export const current = (s) => (s.done ? null : s.order[s.cur]);

// какой это бросок во фрейме (1…3)
export function ballNo(s) {
  const id = current(s);
  if (!id) return 0;
  const f = score(s.rolls[id]).frames[s.frame];
  return f && !frameDone(s.rolls[id], s.frame) ? f.rolls.length + 1 : 1;
}

function advance(s, now) {
  s.rack = fullRack();
  if (!active(s).length) {
    s.done = true;
    s.deadline = null;
    return;
  }
  do {
    s.cur++;
    if (s.cur >= s.order.length) {
      s.cur = 0;
      s.frame++;
    }
  } while (s.frame < 10 && s.out.includes(s.order[s.cur]));
  if (s.frame >= 10) s.done = true;
  setDeadline(s, now);
}

/** Бросок игрока uid: ошибка (строка) или null. */
export function roll(s, uid, t, now = Date.now(), steer = []) {
  if (s.done) return 'Oʻyin tugagan.';
  if (current(s) !== uid) return 'Hozir sizning navbatingiz emas.';
  const th = validThrow(t);
  if (!th) return 'Notoʻgʻri otish.';
  const res = simulate(th, s.rack, steer);
  const count = res.knocked.length;
  const rolls = s.rolls[uid];
  rolls.push(count);
  s.n++;
  const fr = score(rolls).frames[s.frame];
  const mark = fr.marks.at(-1);
  s.last = {
    n: s.n,
    by: uid,
    frame: s.frame,
    frames: res.frames,
    pins: res.pins,
    count,
    mark: mark === 'X' ? 'strike' : mark === '/' ? 'spare' : res.gutter ? 'gutter' : null,
  };
  if (frameDone(rolls, s.frame)) advance(s, now);
  else {
    s.rack = s.frame === 9 && tenthReset(fr.rolls) ? fullRack() : res.standing;
    setDeadline(s, now);
  }
  return null;
}

/** Время вышло — бросок за игрока: прямо по центру, средняя сила, с небольшой неточностью. */
export function autoRoll(s, now = Date.now()) {
  const id = current(s);
  if (id === null) return;
  roll(s, id, { x: (Math.random() - 0.5) * 0.2, angle: (Math.random() - 0.5) * 0.01, speed: 6.5, spin: 0 }, now);
}

/** Игрок вышел: его фреймы больше не бросаются. */
export function leave(s, uid, now = Date.now()) {
  if (s.done || !s.order.includes(uid) || s.out.includes(uid)) return 'Siz bu oʻyinda qatnashmaysiz.';
  s.out.push(uid);
  if (current(s) === uid) advance(s, now);
  else if (!active(s).length) s.done = true;
  setDeadline(s, now);
  return null;
}

/** Итоги: [{ id, total, frames }], лучший первым (вышедшие — в конце). */
export const ranking = (s) =>
  s.order
    .map((id) => ({ id, ...score(s.rolls[id]), out: s.out.includes(id) }))
    .sort((a, b) => a.out - b.out || b.total - a.total);

// ---------- бот ----------
// Сила — разброс рук: куда целится (карман или середина оставшихся кеглей), насколько промахивается.
// Сильные бросают хуком; чемпион из двух бросков «в голове» выбирает лучший. Средний счёт (симуляция, 22.12.2026):
// Oson ~110, Oʻrtacha ~140, Kuchli ~165, Chempion ~210.
export const BOT_LEVELS = ['Oson', 'Oʻrtacha', 'Kuchli', 'Chempion'];
const BOT_HANDS = [
  { x: 0.16, a: 0.008, s: 1.6, hook: false, tries: 1 },
  { x: 0.09, a: 0.004, s: 1, hook: false, tries: 1 },
  { x: 0.05, a: 0.002, s: 0.6, hook: true, tries: 1 },
  { x: 0.03, a: 0.001, s: 0.4, hook: true, tries: 2 },
];
const gauss = (rnd) => {
  let u = 0;
  while (!u) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
};

/** Бросок бота уровня level по стоящим кеглям rack. */
export function botThrow(rack, level = 1, rnd = Math.random) {
  const L = BOT_HANDS[level] ?? BOT_HANDS[1];
  let t = { x: 0.06, angle: 0, speed: 7.8, spin: 0 };
  if (rack.length === 10 && L.hook) t = { x: 0.3, angle: 0, speed: 8, spin: -0.3 };
  if (rack.length < 10 && rack.length) {
    const xs = rack.map((p) => p.x);
    t.x = (Math.min(...xs) + Math.max(...xs)) / 2;
  }
  let best = null;
  for (let k = 0; k < L.tries; k++) {
    const c = validThrow({ x: t.x + gauss(rnd) * L.x, angle: t.angle + gauss(rnd) * L.a, speed: t.speed + gauss(rnd) * L.s, spin: t.spin });
    const n = L.tries > 1 ? simulate(c, rack).knocked.length : 0;
    if (!best || n > best.n) best = { c, n };
  }
  return best.c;
}
