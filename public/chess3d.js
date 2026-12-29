// 3D-шахматы: классические точёные фигуры (стаунтон), светло-серые и угольные, на полированном каменном столе.
// Фигуры построены в коде — тела вращения по профилю, без файлов моделей (владелец, 22.12.2026: прежних
// персонажей убрать, поставить красивые фигуры). Фигура переносится на клетку дугой, побитая опрокидывается.
// Ходы считает сервер: модуль рисует пришедшую позицию и передаёт нажатия onTap('e4').
// three.js r187 собран в один файл vendor/three/three-lite.js (только то, что нужно, см. README там).

import * as T from './vendor/three/three-lite.js?v=1';
import { createStone3d, ease } from './stone3d.js?v=1'; // ?v= — одинаковый здесь и в checkers3d.js

const FILES = 'abcdefgh';
// высота фигуры в клетках
const HEIGHT = { p: 0.95, n: 1.18, b: 1.24, r: 0.98, q: 1.43, k: 1.61 };
// Фигуры выше образца (владелец, 29.12.2026): всё тело в TALL раз, а остальное добирает ствол — головы не становятся овальными.
// ствол: [низ, верх, сколько добавить]
const TALL = 1.15;
const STEM = { p: [0.3, 0.41, 0.12], r: [0.38, 0.49, 0.12], b: [0.38, 0.5, 0.16], q: [0.42, 0.6, 0.2], k: [0.44, 0.64, 0.22] };
const lift = (type, y) => {
  if (type === 'n') return y * 1.3; // у коня ствола нет — он вытянут целиком
  const [a, b, add] = STEM[type];
  return (y + add * Math.min(1, Math.max(0, (y - a) / (b - a)))) * TALL;
};
const WALK = 2.4; // клеток в секунду
const sqPos = (sq) => ({ x: FILES.indexOf(sq[0]) - 3.5, z: 4.5 - Number(sq[1]) });

function parseFen(fen) {
  const map = new Map();
  fen.split(' ')[0].split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else {
        map.set(FILES[f] + (8 - i), (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toLowerCase());
        f++;
      }
    }
  });
  return map;
}

export function createChess3d(container, { onTap, background, onReady }) {
  const stone = createStone3d(container); // стол, свет, камера, подсветка, материал
  const { renderer, scene, camera, controls, blob, marks, loft, K, reflect } = stone;
  const mark = (kind, sq) => stone.mark(kind, sqPos(sq).x, sqPos(sq).z);
  let orient = 'white';
  let shadowFrames = 2; // сколько ближайших кадров пересчитать тени

  let lastMarks = null;
  function drawMarks({ sel, targets = [], last, check }) {
    marks.clear();
    if (last) {
      mark('from', last.from);
      if (last.to !== sel) mark('to', last.to);
    }
    if (check) mark('check', check);
    for (const t of targets) mark(board.has(t) ? 'take' : 'go', t);
    if (sel) mark('sel', sel);
  }

  // ---------- фигуры ----------
  // Формы — по второму образцу владельца (29.12.2026): плоское кольцо, широкий купол, поясок, узкий ствол, стопка колец.
  // подставка: R — радиус кольца, s — высота относительно обычной
  const foot = (R, s = 1) => [
    ...K(0, R * 0.98), ...K(0.05 * s, R), ...K(0.062 * s, R * 0.96), ...K(0.062 * s, R * 0.9), [0.095 * s, R * 0.89], [0.15 * s, R * 0.81], [0.2 * s, R * 0.67],
    ...K(0.235 * s, R * 0.5), ...K(0.235 * s, R * 0.55), ...K(0.262 * s, R * 0.55), ...K(0.262 * s, R * 0.46),
  ];
  // три кольца под головой, между ними канавки
  const rings = (y, r) => [
    ...K(y, r), ...K(y + 0.022, r), ...K(y + 0.022, r * 0.76), ...K(y + 0.034, r * 0.76), ...K(y + 0.034, r * 0.9), ...K(y + 0.054, r * 0.9),
    ...K(y + 0.054, r * 0.68), ...K(y + 0.066, r * 0.68), ...K(y + 0.066, r * 0.78), ...K(y + 0.084, r * 0.78),
  ];
  const ball = (cy, rs, a0 = 0.75) => [0, 1, 2, 3, 4, 5].map((i) => {
    const a = a0 + ((Math.PI - a0) * i) / 5;
    return [cy - rs * Math.cos(a), i === 5 ? 0 : rs * Math.sin(a)];
  });
  const PROFILE = {
    p: [...foot(0.3, 0.85), [0.3, 0.115], [0.41, 0.105], ...K(0.415, 0.145), [0.44, 0.158], ...K(0.475, 0.15), ...K(0.475, 0.1), ...ball(0.575, 0.135)],
    r: [...foot(0.355), [0.38, 0.15], [0.49, 0.15], [0.54, 0.175], ...K(0.57, 0.215), ...K(0.65, 0.23), ...K(0.65, 0.18), ...K(0.6, 0.175), ...K(0.6, 0)],
    b: [...foot(0.355), [0.38, 0.12], [0.5, 0.11], ...rings(0.5, 0.17), [0.6, 0.11], [0.65, 0.145], [0.7, 0.148], [0.78, 0.105], [0.85, 0.045], ...ball(0.88, 0.04, 0.9)],
    q: [...foot(0.38), [0.42, 0.135], [0.6, 0.125], ...rings(0.6, 0.205), [0.7, 0.12], [0.78, 0.145], ...K(0.9, 0.21), ...K(0.915, 0.21), ...K(0.915, 0.18), ...K(0.875, 0.165), ...K(0.875, 0.125), [0.92, 0.12], [0.96, 0.085], [0.985, 0.035], ...ball(1.01, 0.035, 0.9)],
    k: [...foot(0.4), [0.44, 0.145], [0.64, 0.135], ...rings(0.64, 0.215), [0.74, 0.125], [0.83, 0.155], ...K(0.96, 0.22), ...K(0.98, 0.22), [0.995, 0.17], ...K(1.01, 0.06), ...K(1.01, 0)],
    n: [...foot(0.355).slice(0, 11), ...K(0.215, 0.23), ...K(0.215, 0)],
  };
  // Конь — одно резное тело: сечения [высота, полуширина, полуглубина, сдвиг вперёд]. Грудь, подбородок, морда вперёд, лоб.
  const NECK = [
    [0.21, 0.165, 0.2, 0], [0.28, 0.15, 0.185, -0.01], [0.36, 0.12, 0.155, -0.025], [0.42, 0.092, 0.126, -0.034], [0.455, 0.086, 0.13, -0.025],
    [0.475, 0.08, 0.1825, 0.0325], [0.5, 0.078, 0.209, 0.059], [0.55, 0.078, 0.216, 0.069], [0.59, 0.08, 0.2035, 0.0585], [0.64, 0.084, 0.175, 0.033],
    [0.7, 0.084, 0.146, 0.006], [0.76, 0.074, 0.1215, -0.0135], [0.81, 0.05, 0.085, -0.04], [0.83, 0.03, 0.055, -0.055], [0.838, 0, 0, -0.055],
  ];
  // грива — коса вдоль затылка: перехваты через равные промежутки
  const MANE = Array.from({ length: 23 }, (_, i) => {
    const k = i / 22;
    const w = i === 0 || i === 22 ? 0 : i % 2 ? 0.036 : 0.022;
    return [0.25 + k * 0.63, w, w * 1.15, -0.175 + 0.035 * k + 0.05 * k * k];
  });
  const partGeo = {
    merlon: new T.BoxGeometry(0.125, 0.09, 0.05),
    crossV: new T.BoxGeometry(0.06, 0.18, 0.05),
    crossH: new T.BoxGeometry(0.17, 0.06, 0.05),
    eye: new T.DodecahedronGeometry(0.02, 1),
    ear: new T.ConeGeometry(0.03, 0.12, 10),
  };
  const bodyGeo = Object.fromEntries(Object.entries(PROFILE).map(([t, pts]) => [t, loft(pts.map(([y, ...rest]) => [lift(t, y), ...rest]))]));
  const neckGeo = loft(NECK.map(([y, ...rest]) => [lift('n', y), ...rest]), 32);
  // морда тупая, а не клювом: у головы передняя половина овала расширена
  {
    const p = neckGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      if (p.getY(i) < lift('n', 0.46) || z < 0.05 || !x) continue;
      p.setX(i, Math.sign(x) * Math.max(Math.abs(x), Math.min(0.056, Math.abs(x) * 2.2)));
    }
    neckGeo.computeVertexNormals();
  }
  const maneGeo = loft(MANE.map(([y, ...rest]) => [lift('n', y), ...rest]), 14);

  function sculpt(type, mat) {
    const g = new T.Group();
    const add = (geo, x = 0, y = 0, z = 0) => {
      const m = new T.Mesh(geo, mat);
      m.position.set(x, y && lift(type, y), z);
      m.castShadow = true;
      g.add(m);
      return m;
    };
    add(bodyGeo[type]);
    if (type === 'r') {
      // зубцы башни
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        add(partGeo.merlon, Math.sin(a) * 0.205, 0.69, Math.cos(a) * 0.205).rotation.y = a;
      }
    } else if (type === 'k') {
      add(partGeo.crossV, 0, 1.1, 0);
      add(partGeo.crossH, 0, 1.11, 0);
    } else if (type === 'n') {
      add(neckGeo).scale.x = 1.35; // конь плотный, как остальные фигуры
      add(maneGeo);
      for (const sx of [-1, 1]) {
        add(partGeo.ear, sx * 0.056, 0.85, -0.035).rotation.z = -sx * 0.15;
        add(partGeo.eye, sx * 0.104, 0.685, 0.07);
      }
    }
    return g;
  }
  const proto = {}; // 'wp' → { scene }
  const ready = (async () => {
    const mats = await stone.materials;
    for (const c of 'wb') {
      for (const t of 'pnbrqk') proto[c + t] = { scene: sculpt(t, mats[c]) };
    }
  })();

  // конь смотрит на +Z; белые стоят у +Z. Конь чуть повёрнут — видны и коса, и морда
  const forward = (code) => (code[0] === 'w' ? Math.PI : 0) + (code[1] === 'n' ? 0.35 : 0);
  const still = { update() {}, stopAllAction() {}, setTime() {} }; // у точёных фигур анимаций скелета нет

  function makePiece(code, sq) {
    const root = new T.Group();
    const body = proto[code].scene.clone();
    root.add(body);
    blob(0, 0.01, 0, 0.98, root); // пятно у самого основания; тень самой фигуры — от солнца
    const pos = sqPos(sq);
    root.position.set(pos.x, 0, pos.z);
    body.rotation.y = forward(code);
    scene.add(root);
    // двойник под полировкой — отражение; положение повторяет в цикле отрисовки
    const mirror = stone.mirrorOf(body);
    scene.add(mirror);
    return { code, root, body, mirror, mixer: still, actions: {}, current: null };
  }
  const reflectPiece = (p) => {
    p.mirror.visible = p.root.position.y > -0.001; // убранная фигура уходит под плиту — отражать нечего
    if (p.mirror.visible) reflect(p.body, p.mirror);
  };

  function play(piece, name, { once = false, fade = 0.2 } = {}) {
    const next = piece.actions[name];
    if (!next) return Promise.resolve();
    const prev = piece.current;
    next.reset();
    next.setLoop(once ? T.LoopOnce : T.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.enabled = true;
    next.setEffectiveWeight(1);
    if (prev && prev !== next) next.crossFadeFrom(prev, fade, false);
    next.play();
    piece.current = next;
    if (!once) return Promise.resolve();
    const ms = (next.getClip().duration / Math.max(next.timeScale, 0.01)) * 1000;
    return new Promise((ok) => setTimeout(ok, ms));
  }
  const clipMs = (piece, name) => (piece.actions[name]?.getClip().duration ?? 0.8) * 1000 / speed;

  // ---------- плавные изменения во времени ----------
  const tweens = new Set();
  let speed = 1; // догоняем, если ходы приходят быстрее анимаций
  const tween = (ms, step) =>
    new Promise((done) => tweens.add({ t0: performance.now(), ms: Math.max(ms / speed, 1), step, done }));
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms / speed));
  const angleTo = (piece, x, z) => Math.atan2(x - piece.root.position.x, z - piece.root.position.z);
  const turnTo = (piece, target) => {
    const from = piece.body.rotation.y;
    let d = ((target - from + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (Math.abs(d) < 0.01) return Promise.resolve();
    return tween(160 + Math.abs(d) * 90, (k) => (piece.body.rotation.y = from + d * ease(k)));
  };
  async function walk(piece, x, z) {
    const sx = piece.root.position.x;
    const sz = piece.root.position.z;
    const dist = Math.hypot(x - sx, z - sz);
    if (dist < 0.01) return;
    await turnTo(piece, angleTo(piece, x, z));
    play(piece, 'Walking_A');
    piece.actions.Walking_A && (piece.actions.Walking_A.timeScale = speed);
    const up = Math.min(0.42, 0.14 + dist * 0.07); // фигуру приподнимают и переносят, как рукой
    await tween((dist / WALK) * 1000 + 120, (k) => {
      const e = ease(k);
      piece.root.position.set(sx + (x - sx) * e, Math.sin(Math.PI * k) * up, sz + (z - sz) * e);
    });
  }
  const settle = async (piece) => {
    play(piece, 'Idle', { fade: 0.25 });
    await turnTo(piece, forward(piece.code));
  };
  /** Побитая фигура опрокидывается в сторону удара. */
  const topple = (piece, dx, dz) => {
    const l = Math.hypot(dx, dz) || 1;
    return tween(420, (k) => {
      const a = 1.45 * ease(k);
      piece.root.rotation.set((a * dz) / l, 0, (-a * dx) / l);
    });
  };
  /** Шах: король вздрагивает. Выбор фигуры: она чуть подпрыгивает. */
  const wobble = (piece) => tween(520, (k) => (piece.root.rotation.z = Math.sin(k * Math.PI * 4) * 0.16 * (1 - k)));
  const hop = (piece) => tween(240, (k) => (piece.root.position.y = Math.sin(Math.PI * k) * 0.13));
  const dying = new Set(); // убранные со стола ещё доигрывают падение
  async function vanish(piece) {
    dying.add(piece);
    const r = piece.root;
    await tween(700, (k) => {
      r.position.y = -0.9 * ease(k);
      r.scale.setScalar(1 - 0.4 * k);
    });
    scene.remove(r);
    scene.remove(piece.mirror);
    piece.mixer.stopAllAction();
    dying.delete(piece);
  }
  async function appear(piece, delay = 0) {
    piece.root.scale.setScalar(0.001);
    if (delay) await wait(delay);
    await tween(420, (k) => piece.root.scale.setScalar(0.001 + ease(k) * 0.999));
  }

  // ---------- побитые: на раме по бокам доски — белые слева, чёрные справа ----------
  // Считается по позиции, поэтому верно и после отката.
  const START = { q: 1, r: 2, b: 2, n: 2, p: 8 };
  const graveyard = new T.Group();
  scene.add(graveyard);
  let graveKey = '';
  function fallen(code, x, z) {
    const g = new T.Group();
    const body = proto[code].scene.clone();
    body.scale.setScalar(0.74);
    body.rotation.y = forward(code);
    g.add(body);
    blob(0, 0.01, 0, 0.64, g);
    g.position.set(x, 0, z);
    return g;
  }
  function drawGraveyard(pos) {
    const have = {};
    for (const code of pos.values()) have[code] = (have[code] ?? 0) + 1;
    const lost = { w: [], b: [] };
    for (const c of 'wb') for (const t of Object.keys(START)) for (let i = (have[c + t] ?? 0); i < START[t]; i++) lost[c].push(c + t);
    const key = lost.w.join() + '|' + lost.b.join() + orient;
    if (key === graveKey) return;
    const before = new Set(graveyard.children.map((g) => g.userData.id));
    graveKey = key;
    shadowFrames = 2;
    graveyard.clear();
    const s = orient === 'white' ? 1 : -1; // «слева» — для того, кто смотрит
    for (const c of 'wb') {
      const row = lost[c];
      const step = Math.min(0.72, 8.2 / Math.max(1, row.length - 1));
      const from = Math.max(-4.1, -1 - ((row.length - 1) / 2) * step); // ряд сдвинут к дальнему краю — ближние углы рамы уходят за кадр
      row.forEach((code, i) => {
        const g = fallen(code, (c === 'w' ? -4.56 : 4.56) * s, (from + i * step) * s);
        g.userData.id = `${code}${i}`;
        graveyard.add(g);
        if (!before.has(g.userData.id)) appear({ root: g });
      });
    }
  }

  // ---------- ход: разбор разницы позиций ----------
  let board = new Map(); // клетка → фигура
  let shownFen = null;
  let shownPlies = 0;
  let queue = Promise.resolve();
  let pending = 0;

  async function animateMove(next, last) {
    const moves = []; // [фигура, откуда, куда]
    const gone = new Map(); // клетка → побитая
    const mover = last && board.get(last.from);
    if (mover && next.get(last.to)?.[0] === mover.code[0]) {
      moves.push([mover, last.from, last.to]);
      // рокировка: король на две вертикали — ладья тоже
      if (mover.code[1] === 'k' && Math.abs(FILES.indexOf(last.to[0]) - FILES.indexOf(last.from[0])) === 2) {
        const r = last.to[1];
        const [rf, rt] = last.to[0] === 'g' ? ['h', 'f'] : ['a', 'd'];
        const rook = board.get(rf + r);
        if (rook) moves.push([rook, rf + r, rt + r]);
      }
    }
    const moved = new Set(moves.map((m) => m[1]));
    const landed = new Set(moves.map((m) => m[2]));
    // кто исчез: стоял, а теперь на его клетке пусто или чужой (и его не увели ходом)
    for (const [sq, p] of board) {
      if (moved.has(sq)) continue;
      const now = next.get(sq);
      if (!now || now !== p.code || landed.has(sq)) gone.set(sq, p);
    }
    const [m0] = moves;
    const victim = m0 && [...gone.values()].find((p) => p.code[0] !== m0[0].code[0]);
    const victimSq = victim && [...gone].find(([, p]) => p === victim)[0];

    const nb = new Map(board);
    for (const [sq] of gone) nb.delete(sq);
    for (const [, from] of moves) nb.delete(from);
    for (const [p, , to] of moves) nb.set(to, p);
    board = nb;

    const steps = [];
    if (m0) {
      const [p, from, to] = m0;
      const run = (async () => {
        const end = sqPos(to);
        if (victim) {
          // подойти почти вплотную, ударить; побитый получает удар и падает
          const v = sqPos(victimSq);
          const s = sqPos(from);
          const d = Math.hypot(v.x - s.x, v.z - s.z);
          const k = Math.max(0, (d - 0.62) / d);
          await walk(p, s.x + (v.x - s.x) * k, s.z + (v.z - s.z) * k);
          tg('impactOccurred', 'medium');
          await topple(victim, v.x - s.x, v.z - s.z);
          await wait(120);
          vanish(victim);
          await walk(p, end.x, end.z);
        } else if (p.code[1] === 'n') {
          // конь — буквой «Г»: сначала длинная сторона
          const s = sqPos(from);
          const corner = Math.abs(end.x - s.x) > Math.abs(end.z - s.z) ? { x: end.x, z: s.z } : { x: s.x, z: end.z };
          await walk(p, corner.x, corner.z);
          await walk(p, end.x, end.z);
        } else {
          await walk(p, end.x, end.z);
        }
        // превращение: пешка дошла — на её месте вырастает новая фигура
        const became = next.get(to);
        if (became && became !== p.code) {
          await vanish(p);
          const q = makePiece(became, to);
          board.set(to, q);
          await appear(q);
          return;
        }
        await settle(p);
      })();
      steps.push(run);
      // ладья при рокировке идёт вместе с королём
      for (const [r, , rto] of moves.slice(1)) {
        steps.push((async () => {
          await wait(250);
          const e = sqPos(rto);
          await walk(r, e.x, e.z);
          await settle(r);
        })());
      }
    }
    // всё прочее (сдача, новая партия, рассинхрон) — без хореографии
    for (const [sq, p] of gone) if (p !== victim) vanish(p);
    await Promise.all(steps);
    reconcile(next);
  }

  /** Отмена хода: фигуры возвращаются пешком на прежние клетки, побитые встают из земли. */
  async function animateBack(next) {
    const removed = [...board].filter(([sq, p]) => next.get(sq) !== p.code);
    const added = [...next].filter(([sq, code]) => board.get(sq)?.code !== code);
    const walks = [];
    for (const [sq, p] of removed) {
      const from = sqPos(sq);
      let best = -1;
      added.forEach(([to, code], i) => {
        if (code !== p.code) return;
        const d = Math.hypot(sqPos(to).x - from.x, sqPos(to).z - from.z);
        if (best < 0 || d < best.d) best = { i, d };
      });
      if (best === -1) continue;
      const [to] = added.splice(best.i, 1)[0];
      board.delete(sq);
      walks.push([p, to]);
    }
    for (const [p, to] of walks) board.set(to, p);
    await Promise.all(walks.map(async ([p, to]) => {
      const e = sqPos(to);
      await walk(p, e.x, e.z);
      await settle(p);
    }));
    reconcile(next);
  }

  /** Привести сцену точно к позиции: лишних убрать, недостающих поставить. */
  function reconcile(next, stagger = false) {
    let i = 0;
    for (const [sq, p] of [...board]) {
      p.root.rotation.set(0, 0, 0); // опрокинутый матом король встаёт в новой партии
      if (next.get(sq) !== p.code) {
        board.delete(sq);
        vanish(p);
      }
    }
    for (const [sq, code] of next) {
      if (board.has(sq)) continue;
      const p = makePiece(code, sq);
      board.set(sq, p);
      appear(p, stagger ? 40 * i++ : 0);
    }
  }

  // ---------- нажатия ----------
  const ray = new T.Raycaster();
  const plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  function squareAt(cx, cy) {
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.ray.intersectPlane(plane, new T.Vector3());
    const f = hit ? Math.floor(hit.x + 4) : -1;
    const rk = hit ? Math.floor(4 - hit.z) + 1 : 0;
    const ground = f >= 0 && f < 8 && rk >= 1 && rk <= 8 ? FILES[f] + rk : null;
    // клетка, куда можно пойти, важнее: её часто закрывает голова фигуры, стоящей ближе
    if (ground && lastMarks?.sel && lastMarks.targets?.includes(ground)) return ground;
    // затем по фигурам (палец часто попадает в туловище, а не в клетку под ним)
    let best = null;
    for (const [sq, p] of board) {
      const a = p.root.position;
      const h = HEIGHT[p.code[1]];
      const d = ray.ray.distanceSqToSegment(new T.Vector3(a.x, h * 0.2, a.z), new T.Vector3(a.x, h * 0.85, a.z));
      if (d < 0.32 * 0.32 && (!best || d < best.d)) best = { sq, d };
    }
    return best ? best.sq : ground;
  }
  let down = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
  el.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return (down = null);
    down = null;
    const sq = squareAt(e.clientX, e.clientY);
    if (sq) onTap(sq);
  });
  const tg = (kind, arg) => window.Telegram?.WebApp?.HapticFeedback?.[kind]?.(arg);

  // ---------- цикл отрисовки ----------
  const clock = new T.Clock();
  let alive = true;
  renderer.setAnimationLoop(() => {
    if (!alive || !container.isConnected || container.hidden) return;
    const dt = Math.min(clock.getDelta(), 0.1);
    const now = performance.now();
    if (tweens.size) shadowFrames = 2; // фигура движется; ещё кадр после — тень встаёт на место
    for (const t of tweens) {
      const k = Math.min((now - t.t0) / t.ms, 1);
      t.step(k);
      if (k >= 1) {
        tweens.delete(t);
        t.done();
      }
    }
    for (const p of board.values()) p.mixer.update(dt * speed);
    for (const p of dying) p.mixer.update(dt * speed);
    for (const p of board.values()) reflectPiece(p);
    for (const p of dying) reflectPiece(p);
    controls.update();
    if (shadowFrames > 0) {
      shadowFrames--;
      renderer.shadowMap.needsUpdate = true;
    }
    renderer.render(scene, camera);
  });

  let wasCheck = false;
  return {
    ready: ready.then(() => onReady?.()),
    /** Новая позиция с сервера: fen, кто снизу, последний ход, шах. */
    update(view, { sel = null, targets = [] } = {}) {
      const o = view.you?.color === 'b' ? 'black' : 'white';
      if (o !== orient) {
        orient = o;
        stone.turn(o);
      }
      const fen = view.fen.split(' ')[0];
      const checkSq = view.check
        ? [...parseFen(fen)].find(([, c]) => c === view.turn + 'k')?.[0]
        : null;
      lastMarks = { sel, targets, last: view.last, check: checkSq };
      if (fen === shownFen) {
        drawMarks(lastMarks);
        return;
      }
      const first = shownFen === null;
      const plies = view.history?.length ?? 0;
      const back = plies < shownPlies; // «Qaytarish»: ходы отменены
      shownPlies = plies;
      shownFen = fen;
      const next = parseFen(fen);
      const last = view.last;
      const over = view.status?.over;
      const check = Boolean(view.check);
      pending++;
      speed = pending > 1 ? 2.2 : 1;
      queue = queue
        .then(() => ready)
        .then(async () => {
          if (first) reconcile(next, true);
          else if (back) await animateBack(next);
          else await animateMove(next, last);
          drawMarks(lastMarks);
          drawGraveyard(next);
          const king = checkSq && board.get(checkSq);
          if (king && check && !wasCheck) {
            if (over) {
              topple(king, 1, 0.3); // мат: король падает
            } else {
              wobble(king);
            }
          }
          wasCheck = check;
        })
        .catch((e) => console.error(e))
        .finally(() => {
          pending--;
          if (!pending) speed = 1;
        });
      drawMarks({ ...lastMarks, last: null }); // выбор/цели — сразу, след хода — после анимации
    },
    /** Только подсветка (выбор фигуры), без смены позиции. */
    mark(sel, targets) {
      lastMarks = { ...(lastMarks ?? {}), sel, targets };
      drawMarks(lastMarks);
      const p = sel && board.get(sel);
      if (p && p.root.position.y < 0.001) hop(p);
    },
    setBackground(color) {
      void color; // фон нарисован в CSS и от темы Telegram не зависит
    },
    destroy() {
      alive = false;
      stone.destroy();
    },
  };
}