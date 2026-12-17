// Живые 3D-шахматы: фигуры — персонажи KayKit (CC0, Kay Lousberg). Белые — герои, чёрные — скелеты.
// Фигура идёт на клетку, при взятии бьёт, побитая получает удар, падает и уходит в землю.
// Над каждой фигурой — значок (♟♞♝♜♛♚): по нему фигуру видно сразу.
// Ходы считает сервер: модуль рисует пришедшую позицию и передаёт нажатия onTap('e4').
// three.js r187 собран в один файл vendor/three/three-lite.js (только то, что нужно, см. README там).

import * as T from './vendor/three/three-lite.js?v=1';

const MODELS = 'vendor/chess3d/models/';
// краски сторон: белые — белые, чёрные — красные (владелец, 17.12.2026: «фигуры виднее и разного цвета», затем «жёлтые — в белые»).
// color — к чему тянуть цвет модели (mix — насколько), glow — подсветка изнутри, base — круг под фигурой.
const SIDE = {
  w: { color: 0xffffff, mix: 1, glow: 0x9c9c9c, base: 0xffffff },
  b: { color: 0xd8282f, mix: 0.7, glow: 0x2a0000, base: 0xd8282f },
};
const MODEL_V = 1; // поднять при замене моделей: Telegram держит кеш
const FILES = 'abcdefgh';
// высота фигуры в клетках; значок для обеих сторон — закрашенный, цвет даёт кружок
const HEIGHT = { p: 0.86, n: 0.95, b: 0.97, r: 1, q: 1.07, k: 1.16 };
const GLYPH = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
const WALK = 2.4; // клеток в секунду
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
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
  const width = () => container.clientWidth || 300;
  const height = () => container.clientHeight || 300;

  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width(), height());
  renderer.outputColorSpace = T.SRGBColorSpace;
  container.replaceChildren(renderer.domElement);

  const scene = new T.Scene();
  scene.background = new T.Color(background);
  scene.fog = new T.Fog(background, 16, 30);
  const camera = new T.PerspectiveCamera(44, width() / height(), 0.1, 100);

  scene.add(new T.HemisphereLight(0xfff6e6, 0x5d7a4a, 1.6));
  const sun = new T.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-5, 12, 7);
  scene.add(sun);

  const controls = new T.OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = 1.2;
  controls.minDistance = 7;
  controls.maxDistance = 17;
  let orient = 'white';
  const placeCamera = () => {
    const s = orient === 'white' ? 1 : -1;
    camera.position.set(0, 8.7, 9.1 * s); // ниже, чем у обычной доски: персонажей видно сбоку
    controls.target.set(0, 0, 0.55 * s);
    labels.forEach((m) => (m.rotation.z = orient === 'white' ? 0 : Math.PI));
    controls.update();
  };

  // ---------- остров с доской ----------
  const flat = (color) => new T.MeshLambertMaterial({ color });
  const tileGeo = new T.BoxGeometry(1, 0.14, 1);
  const lightMat = flat(0xe6edc4);
  const darkMat = flat(0x79a659);
  const tiles = new T.Group();
  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const m = new T.Mesh(tileGeo, (f + r) % 2 ? lightMat : darkMat);
      m.position.set(f - 3.5, -0.07, 3.5 - r);
      tiles.add(m);
    }
  }
  scene.add(tiles);
  const frame = new T.Mesh(new T.BoxGeometry(9, 0.3, 9), flat(0x8a5a33));
  frame.position.y = -0.2;
  scene.add(frame);
  const grass = new T.Mesh(new T.CylinderGeometry(8.2, 7.6, 0.5, 10), flat(0x8fc069));
  grass.position.y = -0.55;
  scene.add(grass);
  const earth = new T.Mesh(new T.CylinderGeometry(7.6, 1.2, 5, 10), flat(0x8b6a4a));
  earth.position.y = -3.3;
  scene.add(earth);
  // деревья и камни по краю — не перед камерой
  const treeGeo = [new T.CylinderGeometry(0.12, 0.18, 0.8, 6), new T.ConeGeometry(0.75, 1.3, 7), new T.ConeGeometry(0.55, 1, 7)];
  const trunk = flat(0x7a5232);
  const leaves = [flat(0x4f8f3a), flat(0x6aa84f)];
  const tree = (x, z, s) => {
    const g = new T.Group();
    const t = new T.Mesh(treeGeo[0], trunk);
    t.position.y = 0.4;
    const a = new T.Mesh(treeGeo[1], leaves[0]);
    a.position.y = 1.2;
    const b = new T.Mesh(treeGeo[2], leaves[1]);
    b.position.y = 1.8;
    g.add(t, a, b);
    g.position.set(x, -0.3, z);
    g.scale.setScalar(s);
    scene.add(g);
  };
  [[-6.4, -3, 1.2], [6.3, -2.2, 1], [-6.6, 1.5, 0.9], [6.5, 2.4, 1.1], [-4.4, -6, 1], [4.5, -5.9, 1.3]].forEach((t) => tree(...t));
  const rockGeo = new T.DodecahedronGeometry(0.35);
  const rockMat = flat(0xa4a8ab);
  [[-5.4, 4.8], [5.6, 5], [-7, -0.5], [7.1, 0.3], [-5.6, 5.2]].forEach(([x, z], i) => {
    const r = new T.Mesh(rockGeo, rockMat);
    r.position.set(x, -0.25, z);
    r.scale.set(1 + (i % 2) * 0.5, 0.7, 1);
    scene.add(r);
  });
  // буквы и цифры по рамке
  const label = (text, x, z) => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#f3e6cf';
    g.font = 'bold 44px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 32, 34);
    const m = new T.Mesh(new T.PlaneGeometry(0.36, 0.36), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, -0.04, z);
    scene.add(m);
    return m;
  };
  const labels = [];
  for (let i = 0; i < 8; i++) {
    labels.push(label(FILES[i], i - 3.5, 4.25), label(String(i + 1), -4.25, 3.5 - i));
  }

  placeCamera();

  // ---------- подсветка ----------
  const glowGeo = new T.PlaneGeometry(0.96, 0.96);
  glowGeo.rotateX(-Math.PI / 2);
  const dotGeo = new T.CircleGeometry(0.17, 20);
  dotGeo.rotateX(-Math.PI / 2);
  const ringGeo = new T.RingGeometry(0.36, 0.46, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const marks = new T.Group();
  scene.add(marks);
  const mark = (geo, color, sq, opacity = 0.55) => {
    const m = new T.Mesh(geo, new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    const p = sqPos(sq);
    m.position.set(p.x, 0.012, p.z);
    marks.add(m);
  };
  let lastMarks = null;
  function drawMarks({ sel, targets = [], last, check }) {
    marks.clear();
    if (last) {
      mark(glowGeo, 0xffe27a, last.from, 0.4);
      mark(glowGeo, 0xffd447, last.to, 0.5);
    }
    if (check) mark(glowGeo, 0xff4d4d, check, 0.6);
    if (sel) mark(glowGeo, 0x3d9bff, sel, 0.6);
    for (const t of targets) {
      if (board.has(t)) mark(ringGeo, 0xff5a3c, t, 0.85);
      else mark(dotGeo, 0x2e7d32, t, 0.7);
    }
  }

  // ---------- фигуры ----------
  const loader = new T.GLTFLoader();
  loader.setMeshoptDecoder(T.MeshoptDecoder);
  const proto = {}; // 'wp' → { scene, clips, scale }
  const kinds = ['w', 'b'].flatMap((c) => 'pnbrqk'.split('').map((t) => c + t));
  const ready = Promise.all(
    kinds.map((k) =>
      loader.loadAsync(`${MODELS}${k}.glb?v=${MODEL_V}`).then((g) => {
        g.scene.traverse((o) => {
          if (!o.isMesh) return;
          o.frustumCulled = false; // скин двигается за пределы рамки покоя
          // своя краска стороне: модели одинаково пёстрые, и белых от чёрных было не отличить
          const tint = SIDE[k[0]];
          o.material = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => {
            const c = m.clone();
            c.color?.lerp(new T.Color(tint.color), tint.mix);
            if (c.emissive) {
              c.emissive.set(tint.glow);
              c.emissiveIntensity = 1;
            }
            return c;
          });
          if (o.material.length === 1) o.material = o.material[0];
        });
        const box = new T.Box3().setFromObject(g.scene);
        const scale = HEIGHT[k[1]] / (box.max.y - box.min.y);
        addOutline(g.scene);
        proto[k] = { scene: g.scene, clips: g.animations, scale };
      }),
    ),
  );

  // Чёрный контур фигуры (владелец, 17.12.2026): у каждой части модели — копия с чёрной изнанкой,
  // раздутая по нормалям («inverted hull»). Раздуваем в пространстве камеры — толщина одинакова у всех
  // частей, какой бы ни был масштаб внутри модели (у оружия и тела он разный). Копия — того же класса
  // и на том же скелете, поэтому контур идёт за анимацией; SkeletonUtils.clone перепривязывает её с телом.
  const OUTLINE = 0.035; // толщина контура в единицах сцены (клетка — 1)
  const outlineMat = new T.MeshBasicMaterial({ color: 0x000000, side: 1 /* BackSide */ });
  outlineMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      #if defined( USE_ENVMAP ) || defined( USE_SKINNING )
        vec3 outlineN = objectNormal;
      #else
        vec3 outlineN = normal;
      #endif
      mvPosition.xyz += normalize( normalMatrix * outlineN ) * ${OUTLINE.toFixed(4)};
      gl_Position = projectionMatrix * mvPosition;`,
    );
  };
  outlineMat.customProgramCacheKey = () => 'piece-outline';
  function addOutline(scene) {
    const meshes = [];
    scene.traverse((o) => o.isMesh && meshes.push(o));
    for (const o of meshes) {
      const hull = o.clone(); // SkinnedMesh.clone делит скелет с телом
      hull.material = outlineMat;
      hull.frustumCulled = false;
      o.parent.add(hull);
    }
  }

  const badge = (code) => {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d');
    const white = code[0] === 'w';
    g.beginPath();
    g.arc(48, 48, 40, 0, Math.PI * 2);
    g.fillStyle = white ? '#ffffff' : '#b3141b';
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = white ? '#9aa3ad' : '#ff8a8a';
    g.stroke();
    g.fillStyle = white ? '#3a2a12' : '#ffffff';
    g.font = '56px "Segoe UI Symbol", "Noto Sans Symbols 2", "Apple Symbols", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(GLYPH[code[1]], 48, 52);
    const s = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), depthTest: false, transparent: true }));
    s.scale.setScalar(0.3);
    s.renderOrder = 10;
    return s;
  };
  const baseGeo = new T.CircleGeometry(0.3, 28);
  baseGeo.rotateX(-Math.PI / 2);
  const baseMat = {
    w: new T.MeshBasicMaterial({ color: SIDE.w.base, transparent: true, opacity: 0.85, depthWrite: false }),
    b: new T.MeshBasicMaterial({ color: SIDE.b.base, transparent: true, opacity: 0.85, depthWrite: false }),
  };

  const forward = (color) => (color === 'w' ? Math.PI : 0); // модели смотрят на +Z; белые стоят у +Z

  function makePiece(code, sq) {
    const p = proto[code];
    const root = new T.Group();
    const body = T.SkeletonUtils.clone(p.scene);
    body.scale.setScalar(p.scale);
    root.add(body);
    const base = new T.Mesh(baseGeo, baseMat[code[0]]);
    base.position.y = 0.006;
    root.add(base);
    const b = badge(code);
    b.position.y = HEIGHT[code[1]] + 0.16;
    root.add(b);
    const pos = sqPos(sq);
    root.position.set(pos.x, 0, pos.z);
    body.rotation.y = forward(code[0]);
    scene.add(root);
    const mixer = new T.AnimationMixer(body);
    const actions = Object.fromEntries(p.clips.map((c) => [c.name, mixer.clipAction(c)]));
    const piece = { code, root, body, mixer, actions, current: null, badge: b };
    play(piece, 'Idle');
    mixer.setTime(Math.random() * 2); // не все в такт
    return piece;
  }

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
    await tween((dist / WALK) * 1000, (k) => piece.root.position.set(sx + (x - sx) * k, 0, sz + (z - sz) * k)); // ровный шаг
  }
  const settle = async (piece) => {
    play(piece, 'Idle', { fade: 0.25 });
    await turnTo(piece, forward(piece.code[0]));
  };
  const dying = new Set(); // убранные со стола ещё доигрывают падение
  async function vanish(piece) {
    dying.add(piece);
    const r = piece.root;
    await tween(700, (k) => {
      r.position.y = -0.9 * ease(k);
      r.scale.setScalar(1 - 0.4 * k);
    });
    scene.remove(r);
    piece.mixer.stopAllAction();
    dying.delete(piece);
  }
  async function appear(piece, delay = 0) {
    piece.root.scale.setScalar(0.001);
    if (delay) await wait(delay);
    await tween(420, (k) => piece.root.scale.setScalar(0.001 + ease(k) * 0.999));
  }

  // ---------- побитые: за доской у той стороны, что их взяла (ближний ряд — на траве, дальний — на скамье) ----------
  // Белые взяли — ряд за белыми (z > 0), чёрные — за чёрными. Считается по позиции, поэтому верно и после отката.
  const START = { q: 1, r: 2, b: 2, n: 2, p: 8 };
  const graveyard = new T.Group();
  scene.add(graveyard);
  // скамья за дальним краем поднимает побитых над головами последней горизонтали
  const benchMat = flat(0x9b6b3f);
  const bench = new T.Mesh(new T.BoxGeometry(7, 0.8, 0.75), benchMat);
  bench.position.set(0, 0.1, -6.1); // верх скамьи — y 0.5; переставляется по стороне камеры
  scene.add(bench);
  let graveKey = '';
  function fallen(code, x, z) {
    const p = proto[code];
    const g = new T.Group();
    const body = T.SkeletonUtils.clone(p.scene);
    body.scale.setScalar(p.scale * 0.55);
    body.rotation.y = forward(code[0]) + (Math.random() - 0.5) * 0.8;
    g.add(body);
    const clip = p.clips.find((c) => c.name === 'Death_A');
    if (clip) {
      // поза «упал» — конец анимации смерти, один раз; дальше фигура неподвижна
      const mixer = new T.AnimationMixer(body);
      const a = mixer.clipAction(clip);
      a.setLoop(T.LoopOnce, 1);
      a.clampWhenFinished = true;
      a.play();
      mixer.update(clip.duration);
    }
    const base = new T.Mesh(baseGeo, baseMat[code[0]]);
    base.scale.setScalar(0.6);
    base.position.y = 0.006;
    g.add(base);
    const b = badge(code);
    b.scale.setScalar(0.22);
    b.position.y = 0.42;
    g.add(b);
    g.position.set(x, -0.3, z); // верх травы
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
    graveyard.clear();
    bench.position.z = orient === 'white' ? -6.1 : 6.1;
    for (const c of 'wb') {
      const row = lost[c];
      const taker = c === 'b' ? 'w' : 'b'; // чёрные побитые — у белых
      const near = (taker === 'w') === (orient === 'white');
      // ближний ряд — у края кадра, дальний — подальше, чтобы его было видно поверх голов последней горизонтали
      const z = (taker === 'w' ? 1 : -1) * (near ? 4.95 : 6.1);
      row.forEach((code, i) => {
        const g = fallen(code, (i - (row.length - 1) / 2) * (near ? 0.5 : 0.42), z);
        if (!near) {
          for (const ch of g.children) ch.scale.multiplyScalar(1.25), (ch.position.y *= 1.25); // дальние мельче на экране; appear() крутит масштаб группы
          g.position.y = 0.5; // на скамье
        }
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
          await turnTo(p, angleTo(p, v.x, v.z));
          await turnTo(victim, Math.atan2(p.root.position.x - v.x, p.root.position.z - v.z));
          const atk = play(p, 'Attack', { once: true, fade: 0.12 });
          await wait(clipMs(p, 'Attack') * 0.45);
          tg('impactOccurred', 'medium');
          await play(victim, 'Hit_A', { once: true, fade: 0.08 });
          const death = play(victim, 'Death_A', { once: true, fade: 0.1 });
          await atk;
          await death;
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
          await play(q, 'Cheer', { once: true });
          play(q, 'Idle');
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
    // сначала по фигурам (палец часто попадает в туловище, а не в клетку под ним)
    let best = null;
    for (const [sq, p] of board) {
      const c = p.root.position.clone();
      c.y = HEIGHT[p.code[1]] * 0.5;
      const d = ray.ray.distanceSqToPoint(c);
      if (d < 0.38 * 0.38 && (!best || d < best.d)) best = { sq, d };
    }
    if (best) return best.sq;
    const hit = ray.ray.intersectPlane(plane, new T.Vector3());
    if (!hit) return null;
    const f = Math.floor(hit.x + 4);
    const rk = Math.floor(4 - hit.z) + 1;
    return f >= 0 && f < 8 && rk >= 1 && rk <= 8 ? FILES[f] + rk : null;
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
    controls.update();
    renderer.render(scene, camera);
  });

  const onResize = () => {
    renderer.setSize(width(), height());
    camera.aspect = width() / height();
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(onResize);
  ro.observe(container);

  let wasCheck = false;
  return {
    ready: ready.then(() => onReady?.()),
    /** Новая позиция с сервера: fen, кто снизу, последний ход, шах. */
    update(view, { sel = null, targets = [] } = {}) {
      const o = view.you?.color === 'b' ? 'black' : 'white';
      if (o !== orient) {
        orient = o;
        placeCamera();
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
              // мат: король падает, победители радуются
              play(king, 'Death_A', { once: true });
              for (const p of board.values()) if (p.code[0] !== king.code[0]) play(p, 'Cheer', { once: true }).then(() => play(p, 'Idle'));
            } else {
              play(king, 'Hit_A', { once: true }).then(() => play(king, 'Idle'));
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
      if (p) play(p, 'Cheer', { once: true, fade: 0.15 }).then(() => p.current === p.actions.Cheer && play(p, 'Idle'));
    },
    setBackground(color) {
      scene.background.set(color);
      scene.fog.color.set(color);
    },
    destroy() {
      alive = false;
      ro.disconnect();
      renderer.setAnimationLoop(null);
      renderer.dispose();
    },
  };
}
