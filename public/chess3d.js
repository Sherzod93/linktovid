// 3D-шахматы: классические точёные фигуры (стаунтон), светло-серые и угольные, на полированном каменном столе.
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

  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true }); // фон нарисован в CSS под холстом
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width(), height());
  renderer.outputColorSpace = T.SRGBColorSpace;
  container.replaceChildren(renderer.domElement);

  // Вид — каменный стол на размытом цветном фоне (образец владельца, 29.12.2026: «как Chess Titans»). Всё нарисовано
  // здесь же, на холстах: файлов той игры в проекте нет и быть не должно.
  const FOV = 32; // узкий угол — перспектива спокойная, стол не разъезжается к краям
  const scene = new T.Scene();
  renderer.setClearColor(0x000000, 0);
  const camera = new T.PerspectiveCamera(FOV, width() / height(), 0.1, 100);

  scene.add(new T.HemisphereLight(0xf4f8ff, 0x7c8084, 1.5));
  const sun = new T.DirectionalLight(0xffffff, 2.1);
  sun.position.set(-5, 11, 5);
  scene.add(sun);
  // мягкие тени от фигур (владелец, 29.12.2026): солнце снимает карту теней, край размывается радиусом
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false; // пересчёт — только пока что-то движется, см. цикл отрисовки
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -7.5, right: 7.5, top: 7.5, bottom: -7.5, near: 1, far: 30 });
  sun.shadow.radius = 5;
  sun.shadow.normalBias = 0.03;
  sun.shadow.intensity = 0.62;
  let shadowFrames = 2; // сколько ближайших кадров пересчитать тени

  const controls = new T.OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = 1; // ниже видно, что отражения стоят под плитой
  controls.minDistance = 10;
  controls.maxDistance = 25;
  let orient = 'white';
  const tall = () => width() / height() < 0.9;
  let wasTall = tall();
  const placeCamera = () => {
    const s = orient === 'white' ? 1 : -1;
    // узкий экран телефона: смотрим круче и дальше — рама с побитыми по бокам входит в кадр
    if (tall()) camera.position.set(0, 14.1, 10.7 * s);
    else camera.position.set(0, 11.4, 12.4 * s);
    controls.target.set(0, 0, 0.35 * s);
    labels.forEach((m) => (m.rotation.z = orient === 'white' ? 0 : Math.PI));
    controls.update();
  };

  // ---------- каменный стол с доской ----------
  // Случайные числа — свой генератор с зерном: камень у всех и при каждом открытии одинаковый.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const canvasTex = (size, draw) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); // дальние клетки не мылятся
    return t;
  };
  // Мрамор: шум из четырёх сеток разной частоты, между двумя цветами. sharp меньше — пятна резче.
  const STONE = 512;
  const marble = (a, b, cells, sharp) => {
    const c = document.createElement('canvas');
    c.width = c.height = STONE;
    const g = c.getContext('2d');
    const img = g.createImageData(STONE, STONE);
    const sum = new Float32Array(STONE * STONE);
    for (let o = 0, n = cells, amp = 0.5; o < 4; o++, n *= 2, amp /= 2) {
      const grid = Float32Array.from({ length: n * n }, rnd);
      for (let y = 0; y < STONE; y++) {
        const v = (y / STONE) * n;
        const y0 = Math.floor(v);
        const fy = ease(v - y0);
        const r0 = y0 * n;
        const r1 = ((y0 + 1) % n) * n;
        for (let x = 0; x < STONE; x++) {
          const u = (x / STONE) * n;
          const x0 = Math.floor(u);
          const fx = ease(u - x0);
          const x1 = (x0 + 1) % n;
          const top = grid[r0 + x0] * (1 - fx) + grid[r0 + x1] * fx;
          const low = grid[r1 + x0] * (1 - fx) + grid[r1 + x1] * fx;
          sum[y * STONE + x] += (top * (1 - fy) + low * fy) * amp;
        }
      }
    }
    for (let i = 0; i < sum.length; i++) {
      const k = ease(Math.min(1, Math.max(0, (sum[i] - 0.47) / sharp + 0.5)));
      for (let j = 0; j < 3; j++) img.data[i * 4 + j] = a[j] + (b[j] - a[j]) * k;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  };
  const SIDE = 10; // сторона стола в клетках: поле 8 и рама по 1
  const slabTex = canvasTex(2048, (g, s) => {
    const u = s / SIDE;
    const frameStone = marble([168, 163, 153], [193, 188, 177], 5, 0.5);
    const light = marble([190, 188, 175], [222, 220, 208], 8, 0.42);
    const dark = marble([118, 118, 106], [146, 145, 131], 9, 0.42);
    g.drawImage(frameStone, 0, 0, s, s);
    // край стола скошен: светлая и тёмная кромка
    g.lineWidth = u * 0.07;
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, s - g.lineWidth, s - g.lineWidth);
    // желобок вдоль края и резьба по углам
    const cut = (draw) => {
      for (const [d, color] of [[u * 0.022, 'rgba(255,255,255,0.45)'], [0, '#6d6a62']]) {
        g.save();
        g.translate(d, d);
        g.strokeStyle = g.fillStyle = color;
        draw();
        g.restore();
      }
    };
    cut(() => {
      g.lineWidth = u * 0.085;
      const e = u * 0.27;
      for (let i = 0; i < 4; i++) {
        g.save();
        g.translate(s / 2, s / 2);
        g.rotate((i * Math.PI) / 2);
        g.translate(-s / 2, -s / 2);
        g.beginPath();
        g.moveTo(u * 1.05, e);
        g.lineTo(s - u * 1.05, e);
        g.stroke();
        // три лепестка, расходящиеся из угла
        for (const [a, len] of [[0.12, 0.74], [Math.PI / 4, 0.5], [Math.PI / 2 - 0.12, 0.74]]) {
          g.save();
          g.translate(u * 0.2, u * 0.2);
          g.rotate(a);
          g.beginPath();
          g.moveTo(u * 0.06, 0);
          g.quadraticCurveTo(u * len * 0.55, -u * 0.085, u * len, 0);
          g.quadraticCurveTo(u * len * 0.55, u * 0.045, u * 0.06, 0);
          g.fill();
          g.restore();
        }
        g.restore();
      }
    });
    // светлая кайма вокруг поля
    g.fillStyle = '#77746a';
    g.fillRect(u * 0.86, u * 0.86, u * 8.28, u * 8.28);
    g.fillStyle = '#d9d6c3';
    g.fillRect(u * 0.89, u * 0.89, u * 8.22, u * 8.22);
    g.fillStyle = '#5f5d55';
    g.fillRect(u * 0.98, u * 0.98, u * 8.04, u * 8.04);
    // клетки: каждая — свой кусок камня
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cutSize = 150;
        const x = u * (1 + f);
        const y = u * (1 + r);
        g.drawImage((f + r) % 2 ? dark : light, rnd() * (STONE - cutSize), rnd() * (STONE - cutSize), cutSize, cutSize, x, y, u, u);
        g.lineWidth = 2;
        g.strokeStyle = 'rgba(40,40,34,0.28)';
        g.strokeRect(x + 1, y + 1, u - 2, u - 2);
      }
    }
  });
  // Полировка: под плитой стоят перевёрнутые двойники фигур, верх плиты чуть прозрачен — получается отражение.
  // Дно рисуется первым и глубину не пишет, поэтому двойники видны поверх него.
  const slabGeo = new T.PlaneGeometry(SIDE, SIDE);
  slabGeo.rotateX(-Math.PI / 2);
  const under = new T.Mesh(slabGeo, new T.MeshBasicMaterial({ color: 0xa9a79c, depthWrite: false }));
  under.position.y = -0.004;
  under.renderOrder = -2;
  scene.add(under);
  const slab = new T.Mesh(slabGeo, new T.MeshLambertMaterial({ map: slabTex, transparent: true, opacity: 0.84 }));
  slab.renderOrder = -1;
  slab.receiveShadow = true;
  scene.add(slab);
  // бока стола; верхней грани нет — её место занимает полированная плита
  const wall = new T.MeshLambertMaterial({ color: 0x8d897f });
  const body = new T.Mesh(new T.BoxGeometry(SIDE, 0.42, SIDE), [wall, wall, new T.MeshBasicMaterial({ visible: false }), wall, wall, wall]);
  body.position.y = -0.212;
  scene.add(body);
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
  // пятно у основания: солнце слева-спереди, тень уходит вправо-назад
  const blob = (x, y, z, size, parent = scene) => {
    const m = new T.Mesh(softGeo, softMat);
    m.position.set(x + size * 0.07, y, z - size * 0.07);
    m.scale.set(size, 1, size);
    m.renderOrder = 1;
    parent.add(m);
    return m;
  };
  // буквы и цифры — неброско, как выбитые в камне
  const label = (text, x, z) => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.font = 'bold 44px Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.fillText(text, 33.5, 35.5);
    g.fillStyle = '#57544c';
    g.fillText(text, 32, 34);
    const m = new T.Mesh(new T.PlaneGeometry(0.27, 0.27), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.002, z);
    scene.add(m);
    return m;
  };
  const labels = [];
  for (let i = 0; i < 8; i++) {
    labels.push(label(FILES[i], i - 3.5, 4.3), label(String(i + 1), -4.27, 3.5 - i));
  }

  placeCamera();

  // ---------- подсветка ----------
  // Светящиеся плитки: голубая — сюда можно пойти, красная — можно взять; золотая рама — выбранная фигура;
  // золотые уголки — откуда был последний ход, тонкая золотая рамка — куда.
  const glow = (mid, out, line) => canvasTex(128, (g, s) => {
    const k = g.createRadialGradient(s / 2, s / 2, s * 0.05, s / 2, s / 2, s * 0.68);
    k.addColorStop(0, mid);
    k.addColorStop(1, out);
    g.fillStyle = k;
    g.fillRect(0, 0, s, s);
    g.strokeStyle = line;
    g.lineWidth = 6;
    g.strokeRect(5, 5, s - 10, s - 10);
  });
  const corners = (g, s, len, w, color) => {
    g.fillStyle = color;
    for (let i = 0; i < 4; i++) {
      g.save();
      g.translate(s / 2, s / 2);
      g.rotate((i * Math.PI) / 2);
      g.translate(-s / 2, -s / 2);
      g.beginPath(); // уголок сужается к концам
      g.moveTo(s * 0.1, s * 0.1);
      g.quadraticCurveTo(s * (0.1 + len * 0.6), s * 0.1, s * (0.1 + len), s * 0.15);
      g.quadraticCurveTo(s * (0.1 + w * 1.6), s * (0.1 + w), s * (0.1 + w), s * (0.1 + w));
      g.quadraticCurveTo(s * (0.1 + w), s * (0.1 + w * 1.6), s * 0.15, s * (0.1 + len));
      g.quadraticCurveTo(s * 0.1, s * (0.1 + len * 0.6), s * 0.1, s * 0.1);
      g.fill();
      g.restore();
    }
  };
  const MARK = {
    go: { size: 0.97, tex: glow('#f4faff', '#9cc6f4', '#e9f5ff') },
    take: { size: 0.97, tex: glow('#ffd9cf', '#e2513a', '#ffc3b5') },
    check: { size: 0.97, tex: glow('#ff8a78', '#c92a1c', '#ff9b8c') },
    from: { size: 1, tex: canvasTex(128, (g, s) => corners(g, s, 0.27, 0.07, '#b5852f')) },
    to: {
      size: 1,
      tex: canvasTex(128, (g, s) => {
        g.strokeStyle = '#b5852f';
        g.lineWidth = 3.5;
        g.strokeRect(9, 9, s - 18, s - 18);
        corners(g, s, 0.27, 0.075, '#c9972f');
      }),
    },
    sel: {
      size: 1.14,
      tex: canvasTex(256, (g, s) => {
        const plate = (m, fill) => {
          g.fillStyle = fill;
          g.fillRect(m, m, s - m * 2, s - m * 2);
        };
        plate(12, '#4d3a10');
        const gold = g.createLinearGradient(0, 0, s, s);
        for (const [k, c] of [[0, '#fbe9a0'], [0.3, '#b98a26'], [0.5, '#f3d670'], [0.75, '#8d6516'], [1, '#e6c257']]) gold.addColorStop(k, c);
        plate(16, gold);
        plate(29, '#5b4310');
        const k = g.createRadialGradient(s / 2, s / 2, 10, s / 2, s / 2, s * 0.6);
        k.addColorStop(0, '#fffbd0');
        k.addColorStop(0.6, '#f5dc54');
        k.addColorStop(1, '#cf9c1f');
        plate(33, k);
        // накладки на углах и посередине сторон
        for (const a of [22, s / 2, s - 22]) {
          for (const b of [22, s / 2, s - 22]) {
            if (a === s / 2 && b === s / 2) continue;
            const r = a === s / 2 || b === s / 2 ? 10 : 17;
            g.fillStyle = '#4d3a10';
            g.beginPath();
            g.arc(a, b, r + 3, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = gold;
            g.beginPath();
            g.arc(a, b, r, 0, Math.PI * 2);
            g.fill();
          }
        }
      }),
    },
  };
  for (const m of Object.values(MARK)) m.mat = new T.MeshBasicMaterial({ map: m.tex, transparent: true, depthWrite: false });
  const marks = new T.Group();
  scene.add(marks);
  const mark = (kind, sq) => {
    const { size, mat } = MARK[kind];
    const m = new T.Mesh(softGeo, mat);
    const p = sqPos(sq);
    m.position.set(p.x, kind === 'sel' ? 0.008 : 0.006, p.z);
    m.scale.set(size, 1, size);
    marks.add(m);
  };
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
  // подставка в два яруса: широкое кольцо, желобок, валик
  const foot = (R) => [...K(0, R * 0.97), [0.03, R], [0.075, R * 0.98], ...K(0.095, R * 0.86), [0.125, R * 0.88], [0.16, R * 0.76], [0.19, R * 0.6]];
  const ball = (cy, rs, a0 = 0.75) => [0, 1, 2, 3, 4, 5].map((i) => {
    const a = a0 + ((Math.PI - a0) * i) / 5;
    return [cy - rs * Math.cos(a), i === 5 ? 0 : rs * Math.sin(a)];
  });
  const PROFILE = {
    p: [...foot(0.29), [0.27, 0.12], [0.36, 0.095], [0.42, 0.09], ...K(0.435, 0.16), ...K(0.465, 0.16), [0.485, 0.09], ...ball(0.575, 0.13)],
    r: [...foot(0.32), [0.27, 0.185], [0.38, 0.165], [0.5, 0.16], ...K(0.54, 0.215), ...K(0.62, 0.235), ...K(0.62, 0.165), ...K(0.575, 0.16), ...K(0.575, 0)],
    b: [...foot(0.31), [0.27, 0.14], [0.38, 0.105], [0.5, 0.09], ...K(0.53, 0.175), ...K(0.56, 0.175), [0.58, 0.1], [0.63, 0.135], [0.7, 0.15], [0.79, 0.1], [0.85, 0.045], ...ball(0.885, 0.045, 0.9)],
    q: [...foot(0.34), [0.28, 0.16], [0.42, 0.115], [0.6, 0.1], ...K(0.64, 0.195), ...K(0.67, 0.195), [0.69, 0.115], [0.77, 0.135], ...K(0.9, 0.205), [0.905, 0.165], [0.94, 0.12], [0.965, 0.06], ...ball(1.0, 0.055, 1)],
    k: [...foot(0.35), [0.28, 0.17], [0.44, 0.125], [0.64, 0.11], ...K(0.68, 0.205), ...K(0.71, 0.205), [0.73, 0.125], [0.81, 0.145], ...K(0.94, 0.2), [0.96, 0.14], [0.995, 0.08], ...K(1.015, 0.05), ...K(1.015, 0)],
    n: [...foot(0.32), ...K(0.2, 0.19), ...K(0.2, 0)],
  };
  // Конь — одно резное тело: сечения [высота, полуширина, полуглубина, сдвиг вперёд]. Грудь, подбородок, морда вперёд, лоб.
  const NECK = [
    [0.19, 0.14, 0.17, 0], [0.27, 0.125, 0.165, -0.015], [0.36, 0.105, 0.145, -0.03], [0.42, 0.092, 0.126, -0.034], [0.455, 0.086, 0.13, -0.025],
    [0.475, 0.08, 0.1825, 0.0325], [0.5, 0.078, 0.209, 0.059], [0.55, 0.078, 0.216, 0.069], [0.59, 0.08, 0.2035, 0.0585], [0.64, 0.084, 0.175, 0.033],
    [0.7, 0.084, 0.146, 0.006], [0.76, 0.074, 0.1215, -0.0135], [0.81, 0.05, 0.085, -0.04], [0.83, 0.03, 0.055, -0.055], [0.838, 0, 0, -0.055],
  ];
  // грива — тонкий гребень вдоль затылка
  const MANE = [[0.24, 0, 0, -0.17], [0.3, 0.022, 0.035, -0.165], [0.44, 0.026, 0.045, -0.15], [0.6, 0.028, 0.05, -0.135], [0.74, 0.026, 0.05, -0.125], [0.84, 0.018, 0.04, -0.105], [0.88, 0, 0, -0.095]];
  const partGeo = {
    merlon: new T.BoxGeometry(0.115, 0.1, 0.065),
    bead: new T.DodecahedronGeometry(0.03, 2),
    crossV: new T.BoxGeometry(0.046, 0.17, 0.046),
    crossH: new T.BoxGeometry(0.13, 0.046, 0.046),
    eye: new T.DodecahedronGeometry(0.02, 1),
    ear: new T.ConeGeometry(0.03, 0.12, 10),
  };
  const bodyGeo = Object.fromEntries(Object.entries(PROFILE).map(([t, pts]) => [t, loft(pts)]));
  const neckGeo = loft(NECK, 32);
  // морда тупая, а не клювом: у головы передняя половина овала расширена
  {
    const p = neckGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      if (p.getY(i) < 0.46 || z < 0.05 || !x) continue;
      p.setX(i, Math.sign(x) * Math.max(Math.abs(x), Math.min(0.056, Math.abs(x) * 2.2)));
    }
    neckGeo.computeVertexNormals();
  }
  const maneGeo = loft(MANE, 14);

  function sculpt(type, mat) {
    const g = new T.Group();
    const add = (geo, x = 0, y = 0, z = 0) => {
      const m = new T.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      g.add(m);
      return m;
    };
    add(bodyGeo[type]);
    if (type === 'r') {
      // зубцы башни
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        add(partGeo.merlon, Math.sin(a) * 0.198, 0.665, Math.cos(a) * 0.198).rotation.y = a;
      }
    } else if (type === 'q') {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        add(partGeo.bead, Math.sin(a) * 0.19, 0.915, Math.cos(a) * 0.19); // бусины короны
      }
    } else if (type === 'k') {
      add(partGeo.crossV, 0, 1.095, 0);
      add(partGeo.crossH, 0, 1.11, 0);
    } else if (type === 'n') {
      add(neckGeo);
      add(maneGeo);
      for (const sx of [-1, 1]) {
        add(partGeo.ear, sx * 0.042, 0.855, -0.035).rotation.z = -sx * 0.15;
        add(partGeo.eye, sx * 0.076, 0.685, 0.07);
      }
    }
    return g;
  }
  // Фигуры — светло-серый и угольный камень-металл с мягким блеском, без контура (образец владельца, 29.12.2026).
  // Отражают «зал», нарисованный на холсте (панорама 2:1): светлый потолок, окна у горизонта, серый низ.
  const hall = canvasTex(512, (g, s) => {
    g.canvas.height = s / 2;
    const h = s / 2;
    const k = g.createLinearGradient(0, 0, 0, h);
    k.addColorStop(0, '#e4e9ef');
    k.addColorStop(0.35, '#b4bbc4');
    k.addColorStop(0.55, '#5d646c');
    k.addColorStop(1, '#3a3d41');
    g.fillStyle = k;
    g.fillRect(0, 0, s, h);
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) g.fillRect(((i + 0.3) / 4) * s, h * 0.3, s * 0.08, h * 0.3);
  });
  hall.mapping = 303; // EquirectangularReflectionMapping — в облегчённую сборку имя не вынесено
  // Материал с металличностью и шероховатостью в сборке three один — тот, что создаёт загрузчик glTF. Просим у него
  // материал по описанию из одной строки (без файлов); не получилось — фигуры отражают зал попроще.
  const proto = {}; // 'wp' → { scene }
  const ready = (async () => {
    let glossy = null;
    try {
      const loader = new T.GLTFLoader();
      const gltf = await loader.parseAsync(JSON.stringify({ asset: { version: '2.0' }, materials: [{ pbrMetallicRoughness: { metallicFactor: 1, roughnessFactor: 0.25 } }] }), '');
      glossy = await gltf.parser.getDependency('material', 0);
    } catch (e) {
      console.warn('chess3d: материал с блеском недоступен, фигуры проще', e);
    }
    for (const c of 'wb') {
      let mat;
      if (glossy) {
        mat = glossy.clone();
        mat.color.set(c === 'w' ? 0xb3b4bb : 0x2b2c2f);
        mat.metalness = 0.35;
        mat.roughness = c === 'w' ? 0.36 : 0.33;
        mat.envMap = hall;
        mat.envMapIntensity = c === 'w' ? 0.75 : 0.8;
        mat.needsUpdate = true;
      } else {
        mat = new T.MeshLambertMaterial({ color: c === 'w' ? 0xc4c8d2 : 0x26272a, envMap: hall, reflectivity: 0.15 });
      }
      for (const t of 'pnbrqk') proto[c + t] = { scene: sculpt(t, mat) };
    }
  })();

  // конь смотрит на +Z; белые стоят у +Z. Конь развёрнут вполоборота — с места игрока виден его профиль
  const forward = (code) => (code[0] === 'w' ? Math.PI : 0) + (code[1] === 'n' ? 0.95 : 0);
  const still = { update() {}, stopAllAction() {}, setTime() {} }; // у точёных фигур анимаций скелета нет

  const flip = new T.Group().matrix.clone().makeScale(1, -1, 1);
  function makePiece(code, sq) {
    const root = new T.Group();
    const body = proto[code].scene.clone();
    root.add(body);
    blob(0, 0.01, 0, 0.8, root); // пятно у самого основания; тень самой фигуры — от солнца
    const pos = sqPos(sq);
    root.position.set(pos.x, 0, pos.z);
    body.rotation.y = forward(code);
    scene.add(root);
    // двойник под полировкой — отражение; положение повторяет в цикле отрисовки
    const mirror = proto[code].scene.clone();
    mirror.traverse((m) => (m.castShadow = false));
    mirror.matrixAutoUpdate = false;
    scene.add(mirror);
    return { code, root, body, mirror, mixer: still, actions: {}, current: null };
  }
  const reflect = (p) => {
    p.mirror.visible = p.root.position.y > -0.001; // убранная фигура уходит под плиту — отражать нечего
    if (!p.mirror.visible) return;
    p.body.updateWorldMatrix(true, false);
    p.mirror.matrix.copy(p.body.matrixWorld).premultiply(flip);
    p.mirror.matrixWorldNeedsUpdate = true;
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
    const lift = Math.min(0.42, 0.14 + dist * 0.07); // фигуру приподнимают и переносят, как рукой
    await tween((dist / WALK) * 1000 + 120, (k) => {
      const e = ease(k);
      piece.root.position.set(sx + (x - sx) * e, Math.sin(Math.PI * k) * lift, sz + (z - sz) * e);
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
    body.scale.setScalar(0.8);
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
        const g = fallen(code, (c === 'w' ? -4.62 : 4.62) * s, (from + i * step) * s);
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
    for (const p of board.values()) reflect(p);
    for (const p of dying) reflect(p);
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
    camera.fov = a < 1 ? (2 * Math.atan(Math.tan((FOV * Math.PI) / 360) / a) * 180) / Math.PI : FOV;
  };
  const onResize = () => {
    renderer.setSize(width(), height());
    camera.aspect = width() / height();
    fitFov();
    camera.updateProjectionMatrix();
    if (tall() !== wasTall) {
      wasTall = tall();
      placeCamera();
    }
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
      void color; // фон нарисован в CSS и от темы Telegram не зависит
    },
    destroy() {
      alive = false;
      ro.disconnect();
      renderer.setAnimationLoop(null);
      renderer.dispose();
    },
  };
}