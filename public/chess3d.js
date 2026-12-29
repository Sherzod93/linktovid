// 3D-шахматы: классические точёные фигуры (стаунтон) из металла — сталь и тёмное железо — на деревянной доске.
// Фигуры построены в коде — тела вращения по профилю, без файлов моделей (владелец, 22.12.2026: прежних
// персонажей убрать, поставить красивые фигуры). Фигура переносится на клетку дугой, побитая опрокидывается.
// Ходы считает сервер: модуль рисует пришедшую позицию и передаёт нажатия onTap('e4').
// three.js r187 собран в один файл vendor/three/three-lite.js (только то, что нужно, см. README там).

import * as T from './vendor/three/three-lite.js?v=1';

const FILES = 'abcdefgh';
// высота фигуры в клетках
const HEIGHT = { p: 0.68, n: 0.84, b: 0.92, r: 0.7, q: 1.03, k: 1.17 };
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

  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true }); // фон — королевская стена, нарисована в CSS под холстом
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width(), height());
  renderer.outputColorSpace = T.SRGBColorSpace;
  container.replaceChildren(renderer.domElement);

  const scene = new T.Scene();
  renderer.setClearColor(0x000000, 0);
  scene.fog = new T.Fog(0x2a0810, 15, 27); // край стола уходит в полумрак зала
  const camera = new T.PerspectiveCamera(44, width() / height(), 0.1, 100);

  // тёплое солнце ярче рассеянного света — у фигур и доски появляется светлая и теневая сторона
  scene.add(new T.HemisphereLight(0xfff1dc, 0x5a2a2a, 1.35));
  const sun = new T.DirectionalLight(0xfff0d2, 2.6);
  sun.position.set(-7, 10, 5.5); // ниже — тени длиннее и заметнее
  scene.add(sun);
  // мягкие тени от фигур (владелец, 29.12.2026): солнце снимает карту теней, край размывается радиусом
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false; // пересчёт — только пока что-то движется, см. цикл отрисовки
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -7.5, right: 7.5, top: 7.5, bottom: -7.5, near: 1, far: 30 });
  sun.shadow.radius = 5;
  sun.shadow.normalBias = 0.03;
  sun.shadow.intensity = 0.9;
  let shadowFrames = 2; // сколько ближайших кадров пересчитать тени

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
  // Текстуры рисуются на холсте: дерево с волокнами для доски и рамы, трава и земля с неровным цветом.
  // Случайные числа — свой генератор с зерном: доска у всех и при каждом открытии одинаковая.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const canvasTex = (size, draw) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  };
  const wood = (base, grain, edge = 0.3) =>
    canvasTex(256, (g, s) => {
      g.fillStyle = base;
      g.fillRect(0, 0, s, s);
      // волокна: много тонких чуть волнистых линий вдоль одной стороны, пара широких тёмных полос
      for (let i = 0; i < 70; i++) {
        const y = rnd() * s;
        const wave = 2 + rnd() * 5;
        const phase = rnd() * 6;
        g.strokeStyle = grain;
        g.globalAlpha = 0.06 + rnd() * 0.2;
        g.lineWidth = 0.6 + rnd() * (i < 6 ? 7 : 1.6);
        g.beginPath();
        for (let x = 0; x <= s; x += 16) g.lineTo(x, y + Math.sin(x / 50 + phase) * wave);
        g.stroke();
      }
      g.globalAlpha = 1;
      if (edge) {
        // к краям клетка темнее — видно, что доска набрана из отдельных плашек
        const e = g.createLinearGradient(0, 0, s, 0);
        const v = g.createLinearGradient(0, 0, 0, s);
        for (const k of [e, v]) {
          k.addColorStop(0, `rgba(0,0,0,${edge})`);
          k.addColorStop(0.05, 'rgba(0,0,0,0)');
          k.addColorStop(0.95, 'rgba(0,0,0,0)');
          k.addColorStop(1, `rgba(0,0,0,${edge})`);
          g.fillStyle = k;
          g.fillRect(0, 0, s, s);
        }
      }
    });
  const mottled = (base, spots, n) =>
    canvasTex(512, (g, s) => {
      g.fillStyle = base;
      g.fillRect(0, 0, s, s);
      for (let i = 0; i < n; i++) {
        g.fillStyle = spots[i % spots.length];
        g.globalAlpha = 0.1 + rnd() * 0.22;
        g.beginPath();
        g.ellipse(rnd() * s, rnd() * s, 2 + rnd() * 14, 1 + rnd() * 6, rnd() * 3, 0, Math.PI * 2);
        g.fill();
      }
    });
  const textured = (map) => new T.MeshLambertMaterial({ map });
  // доска — клён и орех; по три разных плашки каждого цвета, повёрнутые по-разному: клетки не одинаковые
  const tileGeo = new T.BoxGeometry(1, 0.14, 1);
  const lightMats = [0, 1, 2].map(() => textured(wood('#f6e7c4', '#d3b47c')));
  const darkMats = [0, 1, 2].map(() => textured(wood('#c98d5e', '#9a6038')) /* светлее: чёрные фигуры на тёмных клетках видны (владелец, 23.12.2026) */);
  const tiles = new T.Group();
  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const m = new T.Mesh(tileGeo, ((f + r) % 2 ? lightMats : darkMats)[(f * 3 + r * 5) % 3]);
      m.position.set(f - 3.5, -0.07, 3.5 - r);
      m.receiveShadow = true;
      m.rotation.y = ((f * 7 + r * 3) % 2) * Math.PI;
      tiles.add(m);
    }
  }
  scene.add(tiles);
  const frame = new T.Mesh(new T.BoxGeometry(9, 0.3, 9), textured(wood('#4a1f12', '#1c0905', 0.22)));
  frame.position.y = -0.2;
  frame.receiveShadow = true;
  scene.add(frame);
  // светлая полоска-инкрустация вокруг поля и мягкая тень доски на траве
  const inlay = new T.Mesh(new T.RingGeometry(4.03 * Math.SQRT2, 4.1 * Math.SQRT2, 4, 1), new T.MeshBasicMaterial({ color: 0xe6bf5a }));
  inlay.rotation.x = -Math.PI / 2;
  inlay.rotation.z = Math.PI / 4;
  inlay.position.y = -0.048;
  scene.add(inlay);
  const softTex = canvasTex(128, (g, s) => {
    const k = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    k.addColorStop(0, 'rgba(0,0,0,0.6)');
    k.addColorStop(0.5, 'rgba(0,0,0,0.34)');
    k.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = k;
    g.fillRect(0, 0, s, s);
  });
  const softMat = new T.MeshBasicMaterial({ map: softTex, transparent: true, depthWrite: false });
  const softGeo = new T.PlaneGeometry(1, 1);
  softGeo.rotateX(-Math.PI / 2);
  // тень-пятно: солнце слева-спереди, тень уходит вправо-назад
  const blob = (x, y, z, size, parent = scene) => {
    const m = new T.Mesh(softGeo, softMat);
    m.position.set(x + size * 0.12, y, z - size * 0.16);
    m.scale.set(size, 1, size);
    parent.add(m);
    return m;
  };
  const boardShade = canvasTex(256, (g, s) => {
    g.shadowColor = 'rgba(0,0,0,0.55)';
    g.shadowBlur = 26;
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(44, 44, s - 88, s - 88);
  });
  const boardShadow = new T.Mesh(softGeo, new T.MeshBasicMaterial({ map: boardShade, transparent: true, depthWrite: false }));
  boardShadow.position.set(0.35, -0.295, -0.45);
  boardShadow.scale.set(13.6, 1, 13.6);
  scene.add(boardShadow);
  // Королевский стол (владелец, 22.12.2026): доска красного дерева с золотой окантовкой стоит на круглом
  // столе под бордовым бархатом с золотым узором и золотым ободом; ножка стола уходит в полумрак.
  const gold = new T.MeshLambertMaterial({ color: 0xe0b54a, emissive: 0x4a3205 });
  const trim = new T.Mesh(new T.BoxGeometry(9.18, 0.09, 9.18), gold);
  trim.position.y = -0.305;
  scene.add(trim);
  const studGeo = new T.DodecahedronGeometry(0.13, 2);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const stud = new T.Mesh(studGeo, gold);
      stud.position.set(sx * 4.3, -0.05, sz * 4.3);
      stud.scale.y = 0.45;
      scene.add(stud);
    }
  }
  const velvet = canvasTex(1024, (g, s) => {
    const k = g.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2);
    k.addColorStop(0, '#7d1830');
    k.addColorStop(0.7, '#5c0f22');
    k.addColorStop(1, '#3d0915');
    g.fillStyle = k;
    g.fillRect(0, 0, s, s);
    // ворс: мелкие светлые и тёмные штрихи
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = i % 2 ? 'rgba(255,170,180,0.05)' : 'rgba(0,0,0,0.07)';
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 5);
    }
    // золотое шитьё: кольца по кругу стола и ромбы-лилии между ними
    g.strokeStyle = 'rgba(232,193,96,0.85)';
    for (const [r, w] of [[0.485, 5], [0.462, 1.5], [0.4, 1.5], [0.388, 3]]) {
      g.lineWidth = w;
      g.beginPath();
      g.arc(s / 2, s / 2, s * r, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = 'rgba(232,193,96,0.8)';
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      g.save();
      g.translate(s / 2 + Math.cos(a) * s * 0.431, s / 2 + Math.sin(a) * s * 0.431);
      g.rotate(a);
      g.beginPath();
      g.moveTo(-16, 0);
      g.quadraticCurveTo(0, -7, 16, 0);
      g.quadraticCurveTo(0, 7, -16, 0);
      g.fill();
      g.beginPath();
      g.arc(0, i % 2 ? 13 : -13, 3, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  });
  const grass = new T.Mesh(new T.CylinderGeometry(8.2, 8.2, 0.5, 64), textured(velvet)); // столешница; имя прежнее — верх на y −0.3
  grass.position.y = -0.55;
  grass.receiveShadow = true;
  scene.add(grass);
  const rim = new T.Mesh(new T.CylinderGeometry(8.3, 8.3, 0.16, 64), gold);
  rim.position.y = -0.62;
  scene.add(rim);
  const earth = new T.Mesh(new T.CylinderGeometry(7.9, 1.6, 5, 48), textured(wood('#3d190f', '#160704', 0)));
  earth.position.y = -3.3;
  scene.add(earth);
  // буквы и цифры по рамке
  const label = (text, x, z) => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#ecc66a';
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
      else mark(dotGeo, 0x2f9bff, t, 0.9);
    }
  }

  // ---------- фигуры ----------
  // Плавная кривая через опорные точки (Катмулл — Ром). Две одинаковые точки подряд — острое ребро.
  const smooth = (pts, sub = 5) => {
    const P = pts.map(([y, rx, rz = rx, cz = 0]) => [y, rx, rz, cz]);
    const same = (a, b) => a.every((v, i) => v === b[i]);
    const out = [P[0]];
    for (let i = 0; i < P.length - 1; i++) {
      const p1 = P[i];
      const p2 = P[i + 1];
      if (same(p1, p2)) {
        out.push(p2);
        continue;
      }
      const p0 = i > 0 && !same(P[i - 1], p1) ? P[i - 1] : p1;
      const p3 = i + 2 < P.length && !same(P[i + 2], p2) ? P[i + 2] : p2;
      for (let j = 1; j <= sub; j++) {
        const t = j / sub;
        out.push(p1.map((_, k) => {
          const v = 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
          return k === 1 || k === 2 ? Math.max(0, v) : v;
        }));
      }
    }
    return out;
  };
  // Тело по сечениям [высота, полуширина, полуглубина, сдвиг вперёд]: цилиндр из сборки three, вершины
  // переставлены по профилю. Круглое сечение — точёная фигура, овальное со сдвигом — шея коня.
  const loft = (pts, seg = 36) => {
    const rows = smooth(pts);
    const n = rows.length;
    const g = new T.CylinderGeometry(1, 1, 1, seg, n - 1, true);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const [y, rx, rz, cz] = rows[n - 1 - Math.floor(i / (seg + 1))]; // цилиндр идёт сверху вниз
      pos.setXYZ(i, pos.getX(i) * rx, y, pos.getZ(i) * rz + cz);
    }
    g.computeVertexNormals();
    // шов цилиндра: первая и последняя вершина ряда — одна точка, нормали усредняем, иначе видна полоска
    const nor = g.attributes.normal;
    for (let r = 0; r < n; r++) {
      const a = r * (seg + 1);
      const b = a + seg;
      const x = nor.getX(a) + nor.getX(b);
      const y = nor.getY(a) + nor.getY(b);
      const z = nor.getZ(a) + nor.getZ(b);
      const l = Math.hypot(x, y, z) || 1;
      nor.setXYZ(a, x / l, y / l, z / l);
      nor.setXYZ(b, x / l, y / l, z / l);
    }
    return g;
  };
  const K = (y, r) => [[y, r], [y, r]]; // острое ребро
  const foot = (R) => [[0, R], [0.05, R], [0.085, R * 0.84], [0.11, R * 0.88], [0.15, R * 0.72]];
  const ball = (cy, rs, a0 = 0.75) => [0, 1, 2, 3, 4, 5].map((i) => {
    const a = a0 + ((Math.PI - a0) * i) / 5;
    return [cy - rs * Math.cos(a), i === 5 ? 0 : rs * Math.sin(a)];
  });
  const PROFILE = {
    p: [...foot(0.24), [0.2, 0.12], [0.3, 0.1], [0.4, 0.085], ...K(0.425, 0.15), ...K(0.455, 0.15), [0.475, 0.085], ...ball(0.56, 0.115)],
    r: [...foot(0.27), [0.2, 0.19], [0.32, 0.165], [0.48, 0.15], ...K(0.53, 0.2), ...K(0.6, 0.225), ...K(0.6, 0)],
    b: [...foot(0.26), [0.2, 0.13], [0.32, 0.1], [0.48, 0.08], ...K(0.52, 0.16), ...K(0.55, 0.16), [0.57, 0.085], [0.62, 0.115], [0.7, 0.135], [0.79, 0.09], [0.845, 0.04], ...ball(0.877, 0.04, 0.9)],
    q: [...foot(0.29), [0.2, 0.15], [0.36, 0.115], [0.6, 0.09], ...K(0.64, 0.18), ...K(0.67, 0.18), [0.69, 0.1], [0.76, 0.12], ...K(0.89, 0.19), [0.905, 0.15], [0.935, 0.1], [0.955, 0.05], ...ball(0.985, 0.045, 1)],
    k: [...foot(0.3), [0.2, 0.16], [0.38, 0.125], [0.64, 0.1], ...K(0.68, 0.19), ...K(0.71, 0.19), [0.73, 0.11], [0.8, 0.13], ...K(0.93, 0.185), [0.95, 0.13], [0.985, 0.07], ...K(1.005, 0.045), ...K(1.005, 0)],
    n: [...foot(0.27), ...K(0.19, 0.17), ...K(0.19, 0)],
  };
  const NECK = [[0.19, 0.11, 0.15, -0.02], [0.3, 0.1, 0.14, -0.045], [0.42, 0.085, 0.125, -0.035], [0.54, 0.075, 0.12, 0], [0.64, 0.07, 0.115, 0.03], [0.72, 0.06, 0.09, 0.02], [0.77, 0.035, 0.05, 0], [0.79, 0, 0, -0.01]];
  const partGeo = {
    merlon: new T.BoxGeometry(0.105, 0.1, 0.06),
    bead: new T.DodecahedronGeometry(0.028, 2),
    crossV: new T.BoxGeometry(0.042, 0.17, 0.042),
    crossH: new T.BoxGeometry(0.125, 0.042, 0.042),
    snout: new T.CylinderGeometry(0.052, 0.082, 0.27, 18),
    nose: new T.DodecahedronGeometry(0.052, 2),
    ear: new T.ConeGeometry(0.028, 0.1, 10),
    mane: new T.BoxGeometry(0.035, 0.4, 0.05),
  };
  const bodyGeo = Object.fromEntries(Object.entries(PROFILE).map(([t, pts]) => [t, loft(pts)]));
  const neckGeo = loft(NECK, 28);
  // Тонкий контур (владелец, 23.12.2026): та же деталь, раздутая по нормалям и видимая только изнутри, — из-за фигуры
  // выглядывает ровная линия по краю. Нормали в одной точке усредняются, иначе на острых рёбрах контур рвётся.
  const LINE = 0.018;
  const shells = new Map();
  const shell = (geo) => {
    if (shells.has(geo)) return shells.get(geo);
    const out = geo.clone();
    const p = out.getAttribute('position');
    const n = out.getAttribute('normal');
    const key = (i) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    const keys = [];
    const sums = new Map();
    for (let i = 0; i < p.count; i++) {
      keys.push(key(i));
      const s = sums.get(keys[i]) ?? [0, 0, 0];
      s[0] += n.getX(i);
      s[1] += n.getY(i);
      s[2] += n.getZ(i);
      sums.set(keys[i], s);
    }
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = sums.get(keys[i]);
      const k = LINE / (Math.hypot(x, y, z) || 1);
      p.setXYZ(i, p.getX(i) + x * k, p.getY(i) + y * k, p.getZ(i) + z * k);
    }
    shells.set(geo, out);
    return out;
  };
  // подошва контура — над доской и над подсветкой клеток, иначе спереди у основания линии не видно
  const footShell = (geo) => {
    const out = shell(geo);
    const p = out.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.014) p.setY(i, 0.014);
    return out;
  };
  const edgeMat = (color) => new T.MeshBasicMaterial({ color, side: 1 /* BackSide */ });
  const edges = { w: edgeMat(0x2b3036), b: edgeMat(0xa9b1ba) };

  function sculpt(type, mat, gilt, edge) {
    const g = new T.Group();
    const add = (geo, x = 0, y = 0, z = 0, m0 = mat) => {
      const m = new T.Mesh(geo, m0);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.add(new T.Mesh(geo === bodyGeo[type] ? footShell(geo) : shell(geo), edge));
      g.add(m);
      return m;
    };
    add(bodyGeo[type]);
    if (type === 'r') {
      // зубцы башни
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        add(partGeo.merlon, Math.sin(a) * 0.19, 0.645, Math.cos(a) * 0.19).rotation.y = a;
      }
    } else if (type === 'q') {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        add(partGeo.bead, Math.sin(a) * 0.18, 0.905, Math.cos(a) * 0.18, gilt); // золотые бусины короны
      }
    } else if (type === 'k') {
      add(partGeo.crossV, 0, 1.085, 0, gilt); // золотой крест
      add(partGeo.crossH, 0, 1.1, 0, gilt);
    } else if (type === 'n') {
      // конь: шея — овальное тело с наклоном, морда — сужающийся цилиндр вперёд и вниз, уши, грива
      add(neckGeo);
      const sn = add(partGeo.snout, 0, 0.615, 0.13);
      sn.rotation.x = Math.PI / 2 + 0.5;
      add(partGeo.nose, 0, 0.555, 0.243);
      for (const sx of [-1, 1]) add(partGeo.ear, sx * 0.04, 0.8, 0.005).rotation.z = -sx * 0.18;
      const mane = add(partGeo.mane, 0, 0.52, -0.135);
      mane.rotation.x = -0.13;
    }
    return g;
  }
  // Металл (владелец, 29.12.2026): белые — полированная сталь, чёрные — тёмное железо. Металл виден только по
  // отражениям, поэтому «зал» вокруг нарисован на холсте (панорама 2:1): светлый потолок, тёмный низ и высокие окна —
  // от окон по фигуре идут вертикальные блики.
  const hall = canvasTex(512, (g, s) => {
    g.canvas.height = s / 2;
    const h = s / 2;
    const k = g.createLinearGradient(0, 0, 0, h);
    k.addColorStop(0, '#d5dbe0');
    k.addColorStop(0.3, '#a9b1b9'); // отсюда отражают плоские верхушки — без белого, иначе слепят
    k.addColorStop(0.5, '#6b737b');
    k.addColorStop(0.56, '#2c3035');
    k.addColorStop(1, '#17191c');
    g.fillStyle = k;
    g.fillRect(0, 0, s, h);
    for (let i = 0; i < 6; i++) {
      const x = ((i + 0.3) / 6) * s;
      g.fillStyle = '#ffffff';
      g.fillRect(x, h * 0.36, s * 0.06, h * 0.3);
      g.fillStyle = '#1b1e22'; // тёмный простенок рядом — блик получается резким
      g.fillRect(x + s * 0.07, h * 0.36, s * 0.035, h * 0.3);
    }
  });
  hall.mapping = 303; // EquirectangularReflectionMapping — в облегчённую сборку имя не вынесено
  // Материал со свойством металла в сборке three один — тот, что создаёт загрузчик glTF. Просим у него
  // материал по описанию из одной строки (без файлов); не получилось — фигуры отражают зал попроще.
  const proto = {}; // 'wp' → { scene }
  const ready = (async () => {
    let glossy = null;
    try {
      const loader = new T.GLTFLoader();
      const gltf = await loader.parseAsync(JSON.stringify({ asset: { version: '2.0' }, materials: [{ pbrMetallicRoughness: { metallicFactor: 1, roughnessFactor: 0.25 } }] }), '');
      glossy = await gltf.parser.getDependency('material', 0);
    } catch (e) {
      console.warn('chess3d: материал металла недоступен, фигуры проще', e);
    }
    for (const c of 'wb') {
      let mat;
      if (glossy) {
        mat = glossy.clone();
        mat.color.set(c === 'w' ? 0xeef2f6 : 0x5b646e);
        mat.metalness = 1;
        mat.roughness = c === 'w' ? 0.2 : 0.24;
        mat.envMap = hall;
        mat.envMapIntensity = c === 'w' ? 1.35 : 1.1;
        mat.needsUpdate = true;
      } else {
        mat = new T.MeshLambertMaterial({ color: c === 'w' ? 0xc4ccd4 : 0x23272c, envMap: hall, reflectivity: c === 'w' ? 0.6 : 0.3 });
      }
      for (const t of 'pnbrqk') proto[c + t] = { scene: sculpt(t, mat, mat, edges[c]) }; // крест и бусины — тем же металлом
    }
  })();

  const forward = (color) => (color === 'w' ? Math.PI : 0); // конь смотрит на +Z; белые стоят у +Z
  const still = { update() {}, stopAllAction() {}, setTime() {} }; // у точёных фигур анимаций скелета нет

  function makePiece(code, sq) {
    const root = new T.Group();
    const body = proto[code].scene.clone();
    root.add(body);
    blob(0, 0.003, 0, 0.72, root); // пятно у самого основания; тень самой фигуры — от солнца
    const pos = sqPos(sq);
    root.position.set(pos.x, 0, pos.z);
    body.rotation.y = forward(code[0]);
    scene.add(root);
    return { code, root, body, mixer: still, actions: {}, current: null };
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
    const lift = Math.min(0.42, 0.14 + dist * 0.07); // фигуру приподнимают и переносят, как рукой
    await tween((dist / WALK) * 1000 + 120, (k) => {
      const e = ease(k);
      piece.root.position.set(sx + (x - sx) * e, Math.sin(Math.PI * k) * lift, sz + (z - sz) * e);
    });
  }
  const settle = async (piece) => {
    play(piece, 'Idle', { fade: 0.25 });
    await turnTo(piece, forward(piece.code[0]));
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
  const benchMat = textured(wood('#4a1f12', '#1c0905', 0.12));
  const bench = new T.Mesh(new T.BoxGeometry(7, 0.8, 0.75), benchMat);
  bench.position.set(0, 0.1, -6.1); // верх скамьи — y 0.5; переставляется по стороне камеры
  bench.castShadow = bench.receiveShadow = true;
  scene.add(bench);
  let graveKey = '';
  function fallen(code, x, z) {
    const g = new T.Group();
    const body = proto[code].scene.clone();
    body.scale.setScalar(0.55);
    body.rotation.y = forward(code[0]) + (Math.random() - 0.5) * 0.8;
    g.add(body);
    blob(0, 0.003, 0, 0.55, g);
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
    shadowFrames = 2;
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
    controls.update();
    if (shadowFrames > 0) {
      shadowFrames--;
      renderer.shadowMap.needsUpdate = true;
    }
    renderer.render(scene, camera);
  });

  // окно выше своей ширины (доска на весь экран) — угол обзора шире, чтобы доска по-прежнему входила по ширине
  const fitFov = () => {
    const a = width() / height();
    camera.fov = a < 1 ? (2 * Math.atan(Math.tan((44 * Math.PI) / 360) / a) * 180) / Math.PI : 44;
  };
  const onResize = () => {
    renderer.setSize(width(), height());
    camera.aspect = width() / height();
    fitFov();
    camera.updateProjectionMatrix();
  };
  onResize();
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
      void color; // фон королевский и от темы Telegram не зависит
    },
    destroy() {
      alive = false;
      ro.disconnect();
      renderer.setAnimationLoop(null);
      renderer.dispose();
    },
  };
}
