// Каменный стол для 3D-досок: шахматы (chess3d.js) и шашки (checkers3d.js) — одна плита, свет, камера, подсветка
// и материал фигур (владелец, 29.12.2026: шашки в том же виде, что шахматы).
// three.js r187 собран в один файл vendor/three/three-lite.js (только то, что нужно, см. README там).

import * as T from './vendor/three/three-lite.js?v=1';

const FILES = 'abcdefgh';
export const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export function createStone3d(container) {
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
    can: {
      size: 0.97, // этой фигурой можно ходить
      tex: canvasTex(128, (g, s) => {
        for (const [w, c] of [[16, 'rgba(156,214,255,0.35)'], [6, '#d8f0ff']]) {
          g.strokeStyle = c;
          g.lineWidth = w;
          g.strokeRect(9, 9, s - 18, s - 18);
        }
      }),
    },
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
  /** Подсветить клетку с центром в (x, z). */
  const mark = (kind, x, z) => {
    const { size, mat } = MARK[kind];
    const m = new T.Mesh(softGeo, mat);
    m.position.set(x, kind === 'sel' ? 0.008 : 0.006, z);
    m.scale.set(size, 1, size);
    marks.add(m);
  };

  // ---------- тела вращения ----------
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
  const material = (async () => {
    try {
      const loader = new T.GLTFLoader();
      const gltf = await loader.parseAsync(JSON.stringify({ asset: { version: '2.0' }, materials: [{ pbrMetallicRoughness: { metallicFactor: 1, roughnessFactor: 0.25 } }] }), '');
      return await gltf.parser.getDependency('material', 0);
    } catch (e) {
      console.warn('stone3d: материал с блеском недоступен, фигуры проще', e);
      return null;
    }
  })();
  /** Материалы фигур: w — светло-серый, b — угольный, gold — золото короны дамки. */
  const materials = material.then((glossy) => {
    const make = (color, metalness, roughness, env, plain) => {
      if (!glossy) return new T.MeshLambertMaterial({ color: plain, envMap: hall, reflectivity: 0.15 });
      const mat = glossy.clone();
      mat.color.set(color);
      Object.assign(mat, { metalness, roughness, envMap: hall, envMapIntensity: env, needsUpdate: true });
      return mat;
    };
    return {
      w: make(0xa7a8b1, 0.2, 0.46, 0.7, 0xc4c8d2),
      b: make(0x2b2c2f, 0.25, 0.4, 0.75, 0x26272a),
      gold: make(0xf0bd45, 0.8, 0.28, 1.2, 0xe8b830),
    };
  });

  // отражение: двойник стоит под плитой вверх ногами и повторяет положение фигуры
  const flip = new T.Group().matrix.clone().makeScale(1, -1, 1);
  const mirrorOf = (body) => {
    const mirror = body.clone();
    mirror.traverse((m) => (m.castShadow = false));
    mirror.matrixAutoUpdate = false;
    return mirror;
  };
  const reflect = (body, mirror) => {
    body.updateWorldMatrix(true, false);
    mirror.matrix.copy(body.matrixWorld).premultiply(flip);
    mirror.matrixWorldNeedsUpdate = true;
  };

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

  return {
    T, renderer, scene, camera, controls, blob, marks, mark, loft, K, materials, mirrorOf, reflect,
    /** Кто снизу: 'white' или 'black' — камера переходит на его сторону. */
    turn(o) {
      orient = o;
      placeCamera();
    },
    destroy() {
      ro.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      renderer.dispose();
    },
  };
}
