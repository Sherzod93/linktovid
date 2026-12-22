// Бильярд, пул «восьмёрка» (владелец, 22.12.2026: «добавь бильярд, тоже реалистичный»). Двое, по правилам WPA,
// упрощённо: лузу заказывать не нужно.
// Удар считает сервер — своя физика на плоскости стола (метры, стол 9 футов):
//   шар скользит и катится: после удара в центр — скольжение, трение сукна переводит в качение (5/7 скорости);
//   накат (удар выше центра) и оттяжка (ниже) — вращение, которое после столкновения тянет биток вперёд или назад;
//   соударение шаров почти упругое (e = 0,95), борт гасит часть скорости (0,75), у луз — губки, о которые шар бьётся.
// Клиент проигрывает записанные кадры (frames) — у обоих игроков и зрителей удар один и тот же.
// x — вдоль стола (минус — сторона разбоя, «дом»), z — поперёк.

export const L = 2.54;
export const W = 1.27;
export const R = 0.028575; // шар 57,15 мм
const HX = L / 2;
const HZ = W / 2;
export const HEAD_X = -L / 4; // линия дома: до неё ставят биток на разбое
export const FOOT_X = L / 4; // точка пирамиды
const CORNER_MOUTH = 0.075; // от угла вдоль борта — проём угловой лузы
const SIDE_MOUTH = 0.06; // полпроёма средней лузы
const JAW_R = 0.012;
export const POCKETS = [
  { x: -HX - 0.012, z: -HZ - 0.012, r: 0.058 },
  { x: HX + 0.012, z: -HZ - 0.012, r: 0.058 },
  { x: -HX - 0.012, z: HZ + 0.012, r: 0.058 },
  { x: HX + 0.012, z: HZ + 0.012, r: 0.058 },
  { x: 0, z: -HZ - 0.03, r: 0.052 },
  { x: 0, z: HZ + 0.03, r: 0.052 },
];
// губки луз — концы бортов у проёмов
const JAWS = [];
for (const sx of [-1, 1]) for (const sz of [-1, 1]) JAWS.push({ x: sx * (HX - CORNER_MOUTH), z: sz * HZ }, { x: sx * HX, z: sz * (HZ - CORNER_MOUTH) }, { x: sx * SIDE_MOUTH, z: sz * HZ });

const G = 9.81;
const MU_SLIDE = 0.2;
const MU_ROLL = 0.012;
const E_BALL = 0.95;
const E_RAIL = 0.75;
const DT = 1 / 1000;
const FPS = 25;
const OUT = 9999; // в кадре: шар в лузе
export const MAX_SPEED = 7; // м/с — сильнейший удар

export const isSolid = (n) => n >= 1 && n <= 7;
export const isStripe = (n) => n >= 9 && n <= 15;
export const groupOf = (n) => (isSolid(n) ? 'solids' : isStripe(n) ? 'stripes' : null);

/** Пирамида: 8 в центре, в задних углах — полосатый и сплошной, остальные вперемешку. rnd — для тестов. */
export function rack(rnd = Math.random) {
  const spots = [];
  const dx = 2 * R * Math.cos(Math.PI / 6) + 0.0004;
  for (let row = 0; row < 5; row++) for (let k = 0; k <= row; k++) spots.push({ x: FOOT_X + row * dx, z: (k - row / 2) * (2 * R + 0.0004) });
  const rest = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const solid = rest.splice(rest.findIndex(isSolid), 1)[0];
  const stripe = rest.splice(rest.findIndex(isStripe), 1)[0];
  const order = new Array(15);
  order[4] = 8;
  const [c1, c2] = rnd() < 0.5 ? [solid, stripe] : [stripe, solid];
  order[10] = c1;
  order[14] = c2;
  for (let i = 0; i < 15; i++) if (order[i] === undefined) order[i] = rest.shift();
  const balls = [{ n: 0, x: HEAD_X, z: 0, in: false }];
  spots.forEach((s, i) => balls.push({ n: order[i], x: s.x, z: s.z, in: false }));
  return balls.sort((a, b) => a.n - b.n);
}

/** Удар: angle — направление (рад), power 0…1, spin −1…1 (плюс — накат, минус — оттяжка). */
export function validShot(s) {
  if (!s || typeof s !== 'object') return null;
  const angle = Number(s.angle);
  const power = Number(s.power);
  const spin = Number(s.spin ?? 0);
  if (![angle, power, spin].every(Number.isFinite)) return null;
  return { angle: Math.atan2(Math.sin(angle), Math.cos(angle)), power: Math.min(1, Math.max(0.02, power)), spin: Math.min(1, Math.max(-1, spin)) };
}
export const speedOf = (power) => 0.3 + power * (MAX_SPEED - 0.3);

const inCornerMouth = (x, z) => Math.abs(x) > HX - CORNER_MOUTH && Math.abs(z) > HZ - CORNER_MOUTH;

/**
 * Удар по шарам balls ([{ n, x, z, in }], n = 0 — биток). Возвращает
 * { frames: [[x мм, z мм] × 16 по номерам], balls, first, pocketed: [n], rail: bool, cueIn }.
 */
export function simulate(ballsIn, shotIn) {
  const shot = validShot(shotIn);
  const balls = ballsIn.map((b) => ({ n: b.n, x: b.x, z: b.z, in: b.in, vx: 0, vz: 0, wx: 0, wz: 0, moving: false }));
  const byN = new Map(balls.map((b) => [b.n, b]));
  const cue = byN.get(0);
  const v = speedOf(shot.power);
  const ux = Math.cos(shot.angle);
  const uz = Math.sin(shot.angle);
  cue.vx = v * ux;
  cue.vz = v * uz;
  // кий бьёт на высоте h = spin·R/2 от центра: вращение ωR = 5/2·v·h/R
  cue.wx = 1.25 * v * shot.spin * ux;
  cue.wz = 1.25 * v * shot.spin * uz;
  cue.moving = true;
  const ev = { first: null, pocketed: [], rail: false, cueIn: false };
  // звуки удара для клиента: [кадр, вид (0 — шар о шар, 1 — борт, 2 — луза), сила в см/с]
  const sounds = [];
  const noise = (kind, v) => {
    if (v > 0.04 && sounds.length < 400) sounds.push([frames.length, kind, Math.round(v * 100)]);
  };
  const frames = [];
  const record = () => {
    const f = [];
    for (let n = 0; n < 16; n++) {
      const b = byN.get(n);
      if (!b || b.in) f.push(OUT, OUT);
      else f.push(Math.round(b.x * 1000), Math.round(b.z * 1000));
    }
    frames.push(f);
  };
  record();
  const perFrame = Math.round(1 / FPS / DT);
  const live = balls.filter((b) => !b.in);
  for (let step = 1; step <= 25 / DT; step++) {
    let anyMoving = false;
    for (const b of live) {
      if (b.in || !b.moving) continue;
      anyMoving = true;
      // трение о сукно: скольжение (точка касания проскальзывает) или качение
      const sx = b.vx - b.wx;
      const sz = b.vz - b.wz;
      const slip = Math.hypot(sx, sz);
      if (slip > (7 / 2) * MU_SLIDE * G * DT) {
        const k = (MU_SLIDE * G * DT) / slip;
        b.vx -= sx * k;
        b.vz -= sz * k;
        b.wx += 2.5 * sx * k;
        b.wz += 2.5 * sz * k;
      } else {
        // покатился: скорость и вращение совпадают
        const sp = Math.hypot(b.vx, b.vz);
        const dec = MU_ROLL * G * DT;
        if (sp <= dec + 0.003) {
          b.vx = b.vz = b.wx = b.wz = 0;
          b.moving = false;
          continue;
        }
        const f = (sp - dec) / sp;
        b.vx *= f;
        b.vz *= f;
        b.wx = b.vx;
        b.wz = b.vz;
      }
      b.x += b.vx * DT;
      b.z += b.vz * DT;
      // борта — кроме проёмов луз
      const sideGap = Math.abs(b.x) < SIDE_MOUTH;
      if (!inCornerMouth(b.x, b.z)) {
        if (Math.abs(b.x) > HX - R && Math.abs(b.z) < HZ - CORNER_MOUTH) {
          b.x = Math.sign(b.x) * (HX - R);
          if (b.vx * Math.sign(b.x) > 0) rail(b, 'x');
        }
        if (Math.abs(b.z) > HZ - R && !sideGap && Math.abs(b.x) < HX - CORNER_MOUTH) {
          b.z = Math.sign(b.z) * (HZ - R);
          if (b.vz * Math.sign(b.z) > 0) rail(b, 'z');
        }
      }
      // губки луз
      for (const j of JAWS) {
        const dx = b.x - j.x;
        const dz = b.z - j.z;
        const d = Math.hypot(dx, dz);
        if (d < R + JAW_R && d > 0) {
          const nx = dx / d;
          const nz = dz / d;
          const vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            b.vx -= (1 + 0.6) * vn * nx;
            b.vz -= (1 + 0.6) * vn * nz;
            b.wx = b.vx * 0.5;
            b.wz = b.vz * 0.5;
          }
          b.x = j.x + nx * (R + JAW_R);
          b.z = j.z + nz * (R + JAW_R);
        }
      }
      // в лузу
      for (const p of POCKETS) {
        if (Math.hypot(b.x - p.x, b.z - p.z) < p.r || Math.abs(b.x) > HX + 0.08 || Math.abs(b.z) > HZ + 0.08) {
          b.in = true;
          b.moving = false;
          ev.pocketed.push(b.n);
          noise(2, Math.max(0.5, Math.hypot(b.vx, b.vz)));
          if (b.n === 0) ev.cueIn = true;
          break;
        }
      }
    }
    // соударения шаров
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      if (a.in) continue;
      for (let k = i + 1; k < live.length; k++) {
        const c = live[k];
        if (c.in || (!a.moving && !c.moving)) continue;
        const dx = c.x - a.x;
        const dz = c.z - a.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= 4 * R * R || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const vn = (a.vx - c.vx) * nx + (a.vz - c.vz) * nz;
        if (vn > 0) {
          const j = ((1 + E_BALL) / 2) * vn;
          a.vx -= j * nx;
          a.vz -= j * nz;
          c.vx += j * nx;
          c.vz += j * nz;
          a.moving = c.moving = true;
          if (ev.first === null && (a.n === 0 || c.n === 0)) ev.first = a.n === 0 ? c.n : a.n;
          noise(0, vn);
        }
        const push = (2 * R - d) / 2;
        a.x -= nx * push;
        a.z -= nz * push;
        c.x += nx * push;
        c.z += nz * push;
      }
    }
    if (step % perFrame === 0) record();
    if (!anyMoving) break;
  }
  record();

  function rail(b, axis) {
    // борт: нормальная скорость отражается с потерей, вдоль борта — немного трения, вращение гасится
    noise(1, Math.abs(axis === 'x' ? b.vx : b.vz));
    if (axis === 'x') {
      b.vx = -b.vx * E_RAIL;
      b.vz *= 0.95;
    } else {
      b.vz = -b.vz * E_RAIL;
      b.vx *= 0.95;
    }
    b.wx = b.vx * 0.6;
    b.wz = b.vz * 0.6;
    if (ev.first !== null) ev.rail = true;
  }

  return { frames, balls: balls.map((b) => ({ n: b.n, x: Math.round(b.x * 10000) / 10000, z: Math.round(b.z * 10000) / 10000, in: b.in })), sounds, ...ev };
}

// ---------- правила «восьмёрки» ----------

export const TURN_SEC = 60;
const other = (c) => (c === 'w' ? 'b' : 'w');

/** Новая партия: w разбивает. */
export function create(rnd = Math.random, now = Date.now()) {
  const s = { balls: rack(rnd), turn: 'w', groups: { w: null, b: null }, breakShot: true, inHand: 'kitchen', last: null, n: 0, winner: null, done: false, text: '', deadline: null };
  s.deadline = now + TURN_SEC * 1000;
  return s;
}

/** Какие шары сейчас «свои» для стороны c (по ним надо попасть первым). */
export function targets(s, c) {
  const g = s.groups[c];
  const on = s.balls.filter((b) => !b.in && b.n !== 0);
  if (!g) return on.filter((b) => b.n !== 8).map((b) => b.n);
  const mine = on.filter((b) => groupOf(b.n) === g).map((b) => b.n);
  return mine.length ? mine : [8];
}

/** Можно ли поставить биток в (x, z): на столе, не на шар, на разбое — в доме. */
export function canPlace(s, x, z) {
  if (![x, z].every(Number.isFinite)) return false;
  if (Math.abs(x) > HX - R || Math.abs(z) > HZ - R) return false;
  if (s.inHand === 'kitchen' && x > HEAD_X) return false;
  return s.balls.every((b) => b.in || b.n === 0 || Math.hypot(b.x - x, b.z - z) >= 2 * R + 0.001);
}

/** Удар стороны c. body: { shot, cue? } — cue: куда поставить биток, если «шар в руке». Ошибка или null. */
export function shoot(s, c, body, now = Date.now()) {
  if (s.done) return 'Oʻyin tugagan.';
  if (s.turn !== c) return 'Hozir sizning navbatingiz emas.';
  const shot = validShot(body?.shot);
  if (!shot) return 'Notoʻgʻri zarba.';
  const cue = s.balls.find((b) => b.n === 0);
  if (s.inHand) {
    const p = body?.cue;
    if (p && canPlace(s, Number(p.x), Number(p.z))) {
      cue.x = Number(p.x);
      cue.z = Number(p.z);
      cue.in = false;
    } else if (cue.in || !canPlace(s, cue.x, cue.z)) return 'Biltani stolga qoʻying.';
  }
  const mineBefore = targets(s, c);
  const groupClearedBefore = mineBefore.length === 1 && mineBefore[0] === 8 && s.groups[c];
  const res = simulate(s.balls, shot);
  s.balls = res.balls;
  s.n++;
  const pocketed = res.pocketed.filter((n) => n !== 0);
  const eight = pocketed.includes(8);
  // нарушения
  let foul = '';
  if (res.cueIn) foul = 'Biltta luzaga tushdi';
  else if (res.first === null) foul = 'Biltta hech bir sharga tegmadi';
  else if (!s.breakShot && !mineBefore.includes(res.first)) foul = `Avval oʻz sharingizga tegish kerak edi (${res.first}-shar)`;
  else if (!s.breakShot && !pocketed.length && !res.rail) foul = 'Zarbadan keyin hech bir shar bortga tegmadi';
  const wasBreak = s.breakShot;
  s.breakShot = false;
  s.inHand = null;
  let keep = false;
  let text = '';
  if (eight) {
    if (wasBreak) {
      // восьмёрка на разбое — ставится обратно на точку, игра идёт
      const b8 = s.balls.find((b) => b.n === 8);
      b8.in = false;
      spot(s, b8);
      text = '8-shar razbivkada tushdi — joyiga qoʻyildi.';
      keep = !foul;
    } else if (groupClearedBefore && !foul) {
      s.done = true;
      s.winner = c;
      text = '8-shar tushirildi — gʻalaba!';
    } else {
      s.done = true;
      s.winner = other(c);
      text = foul ? `8-shar tushdi, lekin qoida buzildi: ${foul}.` : '8-shar vaqtidan oldin tushdi.';
    }
  }
  if (!s.done) {
    // кому какие шары: первый забитый после разбоя на открытом столе
    if (!s.groups[c] && !wasBreak && !foul) {
      const firstIn = pocketed.find((n) => n !== 8);
      if (firstIn) {
        s.groups[c] = groupOf(firstIn);
        s.groups[other(c)] = s.groups[c] === 'solids' ? 'stripes' : 'solids';
        text = `Sizniki — ${s.groups[c] === 'solids' ? 'toʻliq rangli (1–7)' : 'chiziqli (9–15)'}.`;
      }
    }
    const own = s.groups[c] ? pocketed.filter((n) => groupOf(n) === s.groups[c]) : pocketed.filter((n) => n !== 8);
    if (wasBreak && !foul && pocketed.length) keep = true;
    if (!wasBreak && !foul && own.length) keep = true;
    if (foul) {
      text = `${foul}. Raqib biltani istalgan joyga qoʻyadi.`;
      s.inHand = 'any';
      if (res.cueIn) {
        const cueBall = s.balls.find((b) => b.n === 0);
        cueBall.in = false;
        cueBall.x = HEAD_X;
        cueBall.z = 0;
        spot(s, cueBall, HEAD_X);
      }
    }
    if (!keep) s.turn = other(c);
  }
  s.text = text;
  s.last = { n: s.n, by: c, frames: res.frames, sounds: res.sounds, power: shot.power, pocketed, foul, first: res.first };
  s.deadline = s.done ? null : now + TURN_SEC * 1000;
  return null;
}

// поставить шар на точку (x0, 0); занято — сдвигаем вдоль стола, пока не свободно
function spot(s, ball, x0 = FOOT_X) {
  for (let k = 0; k < 200; k++) {
    const x = x0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 2 * R;
    if (Math.abs(x) > HX - R) continue;
    if (s.balls.every((b) => b === ball || b.in || Math.hypot(b.x - x, b.z) >= 2 * R + 0.001)) {
      ball.x = x;
      ball.z = 0;
      return;
    }
  }
}

export const status = (s) => (s.done ? { over: true, winner: s.winner, text: s.text } : { over: false });

// ---------- бот ----------
// Ищет «шар — луза»: куда ударить биток (точка прицела — призрачный шар), свободен ли путь, острый ли срез.
// Лучшие варианты проверяет симуляцией; сила — разброс рук: слабый целится грубо и не проверяет.
export const BOT_LEVELS = ['Oson', 'Oʻrtacha', 'Kuchli', 'Professional'];
const BOT = [
  { noise: 0.03, check: 0 },
  { noise: 0.014, check: 2 },
  { noise: 0.006, check: 5 },
  { noise: 0.0025, check: 8 },
];
const gauss = (rnd) => {
  let u = 0;
  while (!u) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
};
function pathClear(balls, ax, az, bx, bz, skip) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  return balls.every((b) => {
    if (b.in || skip.includes(b.n)) return true;
    const t = Math.max(0, Math.min(1, ((b.x - ax) * dx + (b.z - az) * dz) / l2));
    return Math.hypot(ax + dx * t - b.x, az + dz * t - b.z) >= 2 * R - 0.002;
  });
}
// точка в лузе, куда целиться: чуть внутрь стола от центра лузы
const aimPoint = (p) => ({ x: Math.sign(p.x) * Math.min(Math.abs(p.x), HX - 0.01), z: Math.sign(p.z) * (HZ - 0.01) });

function candidates(s, c, cue) {
  const out = [];
  for (const n of targets(s, c)) {
    const t = s.balls.find((b) => b.n === n);
    for (const p of POCKETS) {
      const a = aimPoint(p);
      const tp = Math.hypot(a.x - t.x, a.z - t.z);
      const ux = (a.x - t.x) / tp;
      const uz = (a.z - t.z) / tp;
      const gx = t.x - ux * 2 * R;
      const gz = t.z - uz * 2 * R;
      const cg = Math.hypot(gx - cue.x, gz - cue.z);
      if (cg < 1e-6) continue;
      const cos = ((gx - cue.x) * ux + (gz - cue.z) * uz) / cg;
      if (cos < 0.25) continue; // срез круче ~75°
      if (!pathClear(s.balls, cue.x, cue.z, gx, gz, [0, n]) || !pathClear(s.balls, t.x, t.z, a.x, a.z, [0, n])) continue;
      const angle = Math.atan2(gz - cue.z, gx - cue.x);
      const power = Math.min(1, 0.12 + (cg + tp * 1.4) / (cos * 4.2));
      out.push({ n, angle, power, score: (cos * cos) / (1 + cg + tp * 0.7), gx, gz, ux, uz });
    }
  }
  return out.sort((x, y) => y.score - x.score);
}

// оценка исхода удара для бота
function grade(s, c, shot, cuePos) {
  const copy = structuredClone({ ...s, last: null });
  const err = shoot(copy, c, { shot, cue: cuePos }, 0);
  if (err) return -1000;
  if (copy.done) return copy.winner === c ? 1000 : -1000;
  let g = copy.turn === c ? 50 : 0;
  if (copy.last.foul) g -= 60;
  return g + (copy.groups[c] ? 7 - targets(copy, c).length : 0);
}

/** Удар бота уровня level: { shot, cue? }. */
export function botShot(s, c, level = 1, rnd = Math.random) {
  const L2 = BOT[level] ?? BOT[1];
  const cueBall = s.balls.find((b) => b.n === 0);
  let cue = s.inHand && !cueBall.in && canPlace(s, cueBall.x, cueBall.z) ? { x: cueBall.x, z: cueBall.z } : null;
  if (s.breakShot) {
    const pos = { x: HEAD_X, z: (rnd() - 0.5) * 0.2 };
    return { shot: { angle: Math.atan2(-pos.z, FOOT_X - pos.x) + gauss(rnd) * L2.noise * 0.5, power: 0.95, spin: 0 }, cue: pos };
  }
  let cands;
  if (s.inHand) {
    // шар в руке: поставить биток прямо за призрачным шаром лучшего варианта
    const probe = { x: s.inHand === 'kitchen' ? HEAD_X - 0.2 : 0, z: 0 };
    const all = candidates(s, c, cueBall.in ? probe : cueBall);
    for (const k of all.length ? all : candidates(s, c, probe)) {
      for (const back of [0.35, 0.25, 0.5, 0.18]) {
        const x = k.gx - k.ux * back;
        const z = k.gz - k.uz * back;
        if (canPlace(s, x, z)) {
          cue = { x, z };
          break;
        }
      }
      if (cue) break;
    }
    if (!cue) cue = { x: HEAD_X, z: 0 };
    cands = candidates(s, c, cue);
  } else cands = candidates(s, c, cueBall);
  const from = cue ?? cueBall;
  if (!cands.length) {
    // нет чистого удара: несильно в ближайший свой шар
    const own = targets(s, c).map((n) => s.balls.find((b) => b.n === n));
    own.sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z));
    const t = own[0];
    return { shot: { angle: Math.atan2(t.z - from.z, t.x - from.x) + gauss(rnd) * L2.noise, power: 0.35, spin: 0 }, cue };
  }
  let best = cands[0];
  if (L2.check) {
    let bestG = -Infinity;
    for (const k of cands.slice(0, L2.check)) {
      for (const pw of [k.power, Math.min(1, k.power * 1.35)]) {
        const g = grade(s, c, { angle: k.angle, power: pw, spin: 0 }, cue);
        if (g > bestG) {
          bestG = g;
          best = { ...k, power: pw };
        }
      }
    }
  }
  return { shot: { angle: best.angle + gauss(rnd) * L2.noise, power: best.power, spin: 0 }, cue };
}
