// Шашки в 3D на three.js (тот же r80, что у шахматной доски, — public/vendor/chessboard3).
// Доска, точёные шашки, дамка — две шашки и золотое кольцо. Нажатие на клетку или шашку —
// onTap(номер клетки 0…63, как в view.board); провести пальцем — повернуть доску.
// Ходы считает сервер: страница только рисует то, что пришло, и передаёт нажатия.

const T = () => window.THREE;

const COLORS = {
  light: 0xf0dcb0,
  dark: 0xa55a34, // красное дерево, но светлое — чёрные шашки на нём видны
  frame: 0x4a1f12,
  white: 0xfff6e2,
  black: 0x1e222b, // холодный эбен — не сливается с красным деревом клеток
  gold: 0xe8b830,
  sel: 0x3d9bff,
  target: 0x2f9bff,
  can: 0x4fc3ff,
};

export function createCheckers3d(container, { onTap, background }) {
  const THREE = T();
  const width = () => container.clientWidth;
  const height = () => container.clientHeight;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // фон — королевская стена, нарисована в CSS под холстом
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width(), height());
  renderer.setClearColor(0x000000, 0);
  void background;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.replaceChildren(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, width() / height(), 0.1, 100);
  camera.position.set(0, 11.2, 7.4); // окно квадратное — доска крупнее, целиком с рамкой

  scene.add(new THREE.AmbientLight(0x5e5e5e));
  const sun = new THREE.DirectionalLight(0xffffff, 0.75);
  sun.position.set(-4, 12, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xfff2dd, 0.3); // мягкий свет спереди — чёрные не тонут в тени
  fill.position.set(2, 5, 10);
  scene.add(fill);

  // всё, что на доске, — в группе: для чёрных она повёрнута на 180°
  const world = new THREE.Group();
  scene.add(world);

  const frame = new THREE.Mesh(new THREE.BoxGeometry(9.1, 0.4, 9.1), new THREE.MeshPhongMaterial({ color: COLORS.frame, shininess: 40 }));
  frame.position.y = -0.21;
  frame.receiveShadow = true;
  world.add(frame);

  // Королевский вид (владелец, 22.12.2026): золотая окантовка и уголки доски, круглый стол под бордовым
  // бархатом с золотым шитьём и золотым ободом.
  const gold = new THREE.MeshPhongMaterial({ color: COLORS.gold, specular: 0xffffff, shininess: 110 });
  const trim = new THREE.Mesh(new THREE.BoxGeometry(9.28, 0.1, 9.28), gold);
  trim.position.y = -0.37;
  trim.receiveShadow = true;
  world.add(trim);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(8.16, 0.02, 8.16), gold); // тонкая золотая рамка вокруг поля
  edge.position.y = -0.018;
  world.add(edge);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const stud = new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 12), gold);
      stud.position.set(sx * 4.32, -0.02, sz * 4.32);
      stud.scale.y = 0.45;
      world.add(stud);
    }
  }
  const velvet = (() => {
    const c = document.createElement('canvas');
    const s = (c.width = c.height = 1024);
    const g = c.getContext('2d');
    const k = g.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2);
    k.addColorStop(0, '#7d1830');
    k.addColorStop(0.7, '#5c0f22');
    k.addColorStop(1, '#3d0915');
    g.fillStyle = k;
    g.fillRect(0, 0, s, s);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = i % 2 ? 'rgba(255,170,180,0.05)' : 'rgba(0,0,0,0.07)';
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 5);
    }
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
      g.restore();
    }
    return new THREE.CanvasTexture(c);
  })();
  const table = new THREE.Mesh(new THREE.CylinderGeometry(8, 8, 0.4, 64), new THREE.MeshPhongMaterial({ map: velvet, shininess: 6 }));
  table.position.y = -0.62;
  table.receiveShadow = true;
  scene.add(table);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(8.1, 8.1, 0.14, 64), gold);
  rim.position.y = -0.66;
  scene.add(rim);

  const squares = [];
  const sqGeo = new THREE.BoxGeometry(1, 0.1, 1);
  const lightMat = new THREE.MeshPhongMaterial({ color: COLORS.light, shininess: 25 });
  const darkMat = new THREE.MeshPhongMaterial({ color: COLORS.dark, shininess: 25 });
  for (let i = 0; i < 64; i++) {
    const r = Math.floor(i / 8);
    const c = i % 8;
    const sq = new THREE.Mesh(sqGeo, (r + c) % 2 ? darkMat : lightMat);
    sq.position.set(c - 3.5, -0.05, r - 3.5);
    sq.receiveShadow = true;
    sq.userData.cell = i;
    world.add(sq);
    squares.push(sq);
  }

  // шашка — точёный металл (владелец, 29.12.2026): белые из полированной стали, чёрные из тёмного железа.
  // Тело с фаской отражает нарисованный «зал» (envMap), на верхней грани — круговые блики и следы резца.
  const TOP = 0.33; // радиус верхней грани, дальше фаска
  const discGeo = new THREE.LatheGeometry(
    // точки парами — чтобы рёбра были чёткими, а не сглаженными
    [[0, -0.08], [0.38, -0.08], [0.38, -0.08], [0.4, -0.06], [0.4, -0.06], [0.4, 0.045], [0.4, 0.045], [TOP, 0.08], [TOP, 0.08], [0, 0.08]].map(([x, y]) => new THREE.Vector2(x, y)),
    64,
  );
  const topGeo = new THREE.CircleGeometry(TOP, 64);
  const hall = (() => {
    const face = (paint) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      paint(c.getContext('2d'));
      return c;
    };
    const wall = (x) =>
      face((g) => {
        const k = g.createLinearGradient(0, 0, 0, 64);
        k.addColorStop(0, '#ffffff');
        k.addColorStop(0.42, '#aeb6be');
        k.addColorStop(0.52, '#4a4f55');
        k.addColorStop(1, '#1d1f22');
        g.fillStyle = k;
        g.fillRect(0, 0, 64, 64);
        g.fillStyle = 'rgba(255,255,255,0.85)'; // светлое окно — блик на боку
        g.fillRect(x, 6, 9, 40);
      });
    const flat = (color) => face((g) => ((g.fillStyle = color), g.fillRect(0, 0, 64, 64)));
    const t = new THREE.CubeTexture([wall(12), wall(40), flat('#e9edf1'), flat('#1d1f22'), wall(26), wall(4)]);
    t.needsUpdate = true;
    return t;
  })();
  /** Верхняя грань: блики по кругу (яркость в точках shades, по кругу) и тонкие следы резца. */
  function turned(shades, line) {
    const c = document.createElement('canvas');
    const s = (c.width = c.height = 256);
    const g = c.getContext('2d');
    const n = shades.length;
    for (let i = 0; i < 360; i++) {
      const p = (i / 360) * n;
      const k = p % 1;
      const v = Math.round(shades[Math.floor(p)] * (1 - k) + shades[(Math.floor(p) + 1) % n] * k);
      g.fillStyle = `rgb(${v},${v + 4},${v + 9})`; // сталь чуть холоднее серого
      g.beginPath();
      g.moveTo(s / 2, s / 2);
      g.arc(s / 2, s / 2, s, ((i - 0.6) * Math.PI) / 180, ((i + 1.2) * Math.PI) / 180);
      g.fill();
    }
    g.strokeStyle = line;
    for (let r = 3; r < s / 2; r += 4) {
      g.beginPath();
      g.arc(s / 2, s / 2, r, 0, Math.PI * 2);
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 8;
    return t;
  }
  const topMats = {
    w: new THREE.MeshPhongMaterial({ map: turned([222, 146, 200, 128, 216, 140, 204, 124], 'rgba(40,48,56,0.28)'), specular: 0x333333, shininess: 60 }),
    b: new THREE.MeshPhongMaterial({ map: turned([112, 34, 74, 24, 106, 32, 78, 22], 'rgba(255,255,255,0.09)'), specular: 0x444444, shininess: 60 }),
  };
  const crownGeo = new THREE.TorusGeometry(0.2, 0.045, 12, 40);
  const mats = {
    w: new THREE.MeshPhongMaterial({ color: 0xb8c0c8, specular: 0xffffff, shininess: 120, envMap: hall, combine: THREE.MixOperation, reflectivity: 0.55, side: THREE.DoubleSide }),
    b: new THREE.MeshPhongMaterial({ color: 0x24282d, specular: 0xaab2ba, shininess: 90, envMap: hall, combine: THREE.MixOperation, reflectivity: 0.22, side: THREE.DoubleSide }),
    wGone: new THREE.MeshPhongMaterial({ color: COLORS.white, transparent: true, opacity: 0.35 }),
    bGone: new THREE.MeshPhongMaterial({ color: COLORS.black, transparent: true, opacity: 0.35 }),
    gold: new THREE.MeshPhongMaterial({ color: COLORS.gold, specular: 0xffffff, shininess: 120 }),
  };

  // тонкий контур (владелец, 23.12.2026): цилиндр чуть больше шашки, видимый только изнутри, — линия по краю.
  // Низ приподнят над доской и подсветкой клеток, иначе спереди линии не видно.
  const edgeGeo = new THREE.CylinderGeometry(0.4, 0.42, 0.165, 48);
  const edgeMats = {
    w: new THREE.MeshBasicMaterial({ color: 0x1c1c1c, side: THREE.BackSide }),
    b: new THREE.MeshBasicMaterial({ color: 0xe9e4d6, side: THREE.BackSide }),
  };

  function makeDisc(p, gone, cell) {
    const g = new THREE.Group();
    const layers = p.k ? 2 : 1;
    for (let l = 0; l < layers; l++) {
      const d = new THREE.Mesh(discGeo, gone ? mats[p.c + 'Gone'] : mats[p.c]);
      d.position.y = 0.08 + l * 0.17;
      d.castShadow = !gone;
      d.userData.cell = cell;
      g.add(d);
      if (!gone) {
        const face = new THREE.Mesh(topGeo, topMats[p.c]);
        face.rotation.x = -Math.PI / 2;
        face.position.y = d.position.y + 0.081;
        face.userData.cell = cell;
        g.add(face);
        const edge = new THREE.Mesh(edgeGeo, edgeMats[p.c]);
        edge.position.y = 0.0935 + l * 0.17;
        g.add(edge);
      }
    }
    const top = 0.16 + (layers - 1) * 0.17 + 0.002;
    if (p.k) {
      const crown = new THREE.Mesh(crownGeo, mats.gold);
      crown.rotation.x = Math.PI / 2;
      crown.position.y = top + 0.03;
      g.add(crown);
    }
    return g;
  }

  // подсветка клеток: выбранная, куда можно, какие шашки могут ходить
  const markGeo = { fill: new THREE.PlaneGeometry(0.96, 0.96), dot: new THREE.CircleGeometry(0.2, 28), ring: new THREE.RingGeometry(0.42, 0.48, 40) };
  const markMat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  const marks = { last: markMat(0xf6eb5a, 0.42), lastTo: markMat(0xffe21f, 0.85), sel: markMat(COLORS.sel, 0.55), target: markMat(COLORS.target, 0.85), can: markMat(COLORS.can, 0.9) };

  let pieces = new THREE.Group();
  let overlay = new THREE.Group();
  world.add(pieces, overlay);

  const at = (i, y = 0) => new THREE.Vector3((i % 8) - 3.5, y, Math.floor(i / 8) - 3.5);

  // поворот камеры пальцем, приближение двумя пальцами (в пределах); сдвиг выключен
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableZoom = true;
  controls.minDistance = 6;
  controls.maxDistance = 16;
  controls.enablePan = false;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = Math.PI / 2 * 0.82;
  controls.target.set(0, 0, 0.5);
  controls.update();

  // анимации: { obj, from, to, ms, start, arc, scaleTo, done } — ход летит дугой, побитые тают
  let anims = [];
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  function animate(obj, to, { ms = 420, arc = 0, scaleTo = null, done = null } = {}) {
    anims = anims.filter((a) => a.obj !== obj);
    anims.push({ obj, from: obj.position.clone(), to, ms, start: performance.now(), arc, scaleTo, done });
  }
  function stepAnims(now) {
    anims = anims.filter((a) => {
      const t = Math.min(1, (now - a.start) / a.ms);
      const k = ease(t);
      a.obj.position.lerpVectors(a.from, a.to, k);
      a.obj.position.y += Math.sin(Math.PI * k) * a.arc;
      if (a.scaleTo !== null) a.obj.scale.setScalar(1 + (a.scaleTo - 1) * k);
      if (t < 1) return true;
      a.done?.();
      return false;
    });
  }

  let dirty = true;
  controls.addEventListener('change', () => (dirty = true));
  let alive = true;
  (function loop(now) {
    if (!alive) return;
    requestAnimationFrame(loop);
    controls.update();
    if (anims.length) {
      stepAnims(now ?? performance.now());
      dirty = true;
    }
    if (dirty) {
      renderer.render(scene, camera);
      dirty = false;
    }
  })();

  // нажатие (а не поворот): палец почти не сдвинулся — ищем клетку под ним
  let down = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
  el.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return (down = null);
    down = null;
    const rect = el.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2), camera);
    const hit = ray.intersectObjects([...squares, ...pieces.children.flatMap((g) => g.children)], false).find((h) => h.object.userData.cell !== undefined);
    if (hit) onTap(hit.object.userData.cell);
  });

  const onResize = () => {
    renderer.setSize(width(), height());
    const a = width() / height();
    camera.aspect = a;
    // окно выше своей ширины (доска на весь экран) — угол обзора шире, чтобы доска входила по ширине
    camera.fov = a < 1 ? (2 * Math.atan(Math.tan((42 * Math.PI) / 360) / a) * 180) / Math.PI : 42;
    camera.updateProjectionMatrix();
    dirty = true;
  };
  window.addEventListener('resize', onResize);
  if (width() && height()) onResize();
  const sizeWatch = new ResizeObserver(() => width() && height() && onResize());
  sizeWatch.observe(container);

  let flipped = null;
  let prev = null; // прошлая доска и выбор — чтобы понять, что сдвинулось
  let prevSel = null;
  const ghosts = new THREE.Group(); // исчезающие побитые шашки
  world.add(ghosts);
  // съеденные: рядом за доской, у той стороны, что их взяла (белые внизу, z > 0; для чёрных мир повёрнут)
  const taken = new THREE.Group();
  world.add(taken);
  let takenKey = '';
  function drawTaken(board, gone) {
    const left = { w: 0, b: 0 };
    board.forEach((p, i) => p && !gone.includes(i) && left[p.c]++);
    const key = `${left.w}|${left.b}`;
    if (key === takenKey) return;
    takenKey = key;
    world.remove(taken);
    taken.children.length = 0;
    world.add(taken);
    for (const c of ['w', 'b']) {
      const n = Math.max(0, 12 - left[c]);
      const z = c === 'b' ? 4.85 : -4.85; // чёрные съедены — лежат у белых; вплотную к рамке, иначе край кадра режет
      for (let k = 0; k < n; k++) {
        const d = makeDisc({ c }, false, undefined);
        d.scale.set(0.6, 0.6, 0.6);
        d.position.set((k - (n - 1) / 2) * 0.5, -0.4, z);
        taken.add(d);
      }
    }
  }
  return {
    update(v) {
      const flip = v.you.color === 'b';
      if (flip !== flipped) {
        world.rotation.y = flip ? Math.PI : 0;
        flipped = flip;
      }
      // что изменилось: освободившиеся и занятые клетки; ход — шашка того же цвета ушла с одной и встала на другую
      const moves = [];
      const vanished = [];
      if (prev) {
        const left = prev.map((p, i) => (p && !v.board[i] ? i : -1)).filter((i) => i >= 0);
        const came = v.board.map((p, i) => (p && !prev[i] ? i : -1)).filter((i) => i >= 0);
        for (const to of came) {
          const k = left.findIndex((i) => prev[i].c === v.board[to].c);
          if (k >= 0) moves.push({ from: left.splice(k, 1)[0], to });
        }
        vanished.push(...left); // остались — побитые, сняты с доски
      }
      for (const i of vanished) {
        const g = makeDisc(prev[i], false, undefined);
        g.position.copy(at(i));
        ghosts.add(g);
        animate(g, at(i, -0.2), { ms: 380, scaleTo: 0.2, done: () => ghosts.remove(g) });
      }

      anims = anims.filter((a) => a.obj.parent === ghosts); // старые фигуры заменяются новыми
      world.remove(pieces, overlay);
      pieces = new THREE.Group();
      overlay = new THREE.Group();
      v.board.forEach((p, i) => {
        if (!p) return;
        const d = makeDisc(p, v.captured.includes(i), i);
        const lift = v.sel === i ? 0.18 : 0; // выбранная приподнята
        const mv = moves.find((m) => m.to === i);
        if (mv) {
          // ход: дугой с прежней клетки, через несколько клеток (взятие) — выше
          d.position.copy(at(mv.from, prevSel === mv.from ? 0.18 : 0));
          const far = Math.max(Math.abs((mv.to % 8) - (mv.from % 8)), 1);
          animate(d, at(i, lift), { ms: 300 + far * 70, arc: 0.35 + far * 0.12 });
        } else if ((prevSel === i) !== (v.sel === i)) {
          d.position.copy(at(i, prevSel === i ? 0.18 : 0));
          animate(d, at(i, lift), { ms: 160 });
        } else d.position.copy(at(i, lift));
        pieces.add(d);
      });
      drawTaken(v.board, v.captured ?? []);
      prev = v.board.map((p) => p && { ...p });
      prevSel = v.sel;
      const mark = (i, geo, mat, y) => {
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.copy(at(i, y));
        overlay.add(m);
      };
      // последний ход — жёлтые клетки пути, как в шахматах (владелец, 23.12.2026)
      // клетка «куда» плотнее: под шашкой от неё видны только углы
      const path = v.last ? v.last.split(/[–:]/) : [];
      path.forEach((n, k) => mark((8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0]), markGeo.fill, k === path.length - 1 ? marks.lastTo : marks.last, 0.005 + k * 0.00005));
      if (v.sel !== null) mark(v.sel, markGeo.fill, marks.sel, 0.006);
      for (const i of v.targets) mark(i, markGeo.dot, marks.target, 0.008);
      if (v.sel === null) for (const i of v.movable) mark(i, markGeo.ring, marks.can, 0.007);
      world.add(pieces, overlay);
      dirty = true;
    },
    setBackground(color) {
      void color; // фон королевский и от темы Telegram не зависит
    },
    destroy() {
      alive = false;
      window.removeEventListener('resize', onResize);
      controls.dispose?.();
      container.replaceChildren();
    },
  };
}
