// Шашки в 3D на three.js (тот же r80, что у шахматной доски, — public/vendor/chessboard3).
// Доска, точёные шашки, дамка — две шашки и золотое кольцо. Нажатие на клетку или шашку —
// onTap(номер клетки 0…63, как в view.board); провести пальцем — повернуть доску.
// Ходы считает сервер: страница только рисует то, что пришло, и передаёт нажатия.

const T = () => window.THREE;

const COLORS = {
  light: 0xe8cfa2,
  dark: 0xb07d52, // светлее обычного ореха — чёрные шашки на нём видны
  frame: 0x5a3418,
  white: 0xf4e9d2,
  black: 0x3b2f2a,
  gold: 0xe8b830,
  sel: 0x3d9bff,
  target: 0x2fbf5f,
  can: 0x4fc3ff,
};

export function createCheckers3d(container, { onTap, background }) {
  const THREE = T();
  const width = () => container.clientWidth;
  const height = () => container.clientHeight;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width(), height());
  renderer.setClearColor(background, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.replaceChildren(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, width() / height(), 0.1, 100);
  camera.position.set(0, 9.2, 7);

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

  // шашка: цилиндр с фаской и бороздкой сверху
  const discGeo = new THREE.CylinderGeometry(0.38, 0.4, 0.16, 48);
  const grooveGeo = new THREE.TorusGeometry(0.25, 0.018, 8, 48);
  const crownGeo = new THREE.TorusGeometry(0.2, 0.045, 12, 40);
  const mats = {
    w: new THREE.MeshPhongMaterial({ color: COLORS.white, specular: 0x555555, shininess: 70 }),
    b: new THREE.MeshPhongMaterial({ color: COLORS.black, specular: 0x8a8a8a, shininess: 90 }),
    wGone: new THREE.MeshPhongMaterial({ color: COLORS.white, transparent: true, opacity: 0.35 }),
    bGone: new THREE.MeshPhongMaterial({ color: COLORS.black, transparent: true, opacity: 0.35 }),
    gold: new THREE.MeshPhongMaterial({ color: COLORS.gold, specular: 0xffffff, shininess: 120 }),
  };
  const grooveMat = {
    w: new THREE.MeshPhongMaterial({ color: 0xc9b48f }),
    b: new THREE.MeshPhongMaterial({ color: 0x6a5a52 }),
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
    }
    const top = 0.16 + (layers - 1) * 0.17 + 0.002;
    const groove = new THREE.Mesh(grooveGeo, grooveMat[p.c]);
    groove.rotation.x = Math.PI / 2;
    groove.position.y = top;
    g.add(groove);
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
  const marks = { sel: markMat(COLORS.sel, 0.55), target: markMat(COLORS.target, 0.85), can: markMat(COLORS.can, 0.9) };

  let pieces = new THREE.Group();
  let overlay = new THREE.Group();
  world.add(pieces, overlay);

  const at = (i, y = 0) => new THREE.Vector3((i % 8) - 3.5, y, Math.floor(i / 8) - 3.5);

  // поворот камеры пальцем; приближение и сдвиг выключены — доска всегда целиком
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = Math.PI / 2 * 0.82;
  controls.target.set(0, 0, 0.5);
  controls.update();

  let dirty = true;
  controls.addEventListener('change', () => (dirty = true));
  let alive = true;
  (function loop() {
    if (!alive) return;
    requestAnimationFrame(loop);
    controls.update();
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
    camera.aspect = width() / height();
    camera.updateProjectionMatrix();
    dirty = true;
  };
  window.addEventListener('resize', onResize);

  let flipped = null;
  return {
    update(v) {
      const flip = v.you.color === 'b';
      if (flip !== flipped) {
        world.rotation.y = flip ? Math.PI : 0;
        flipped = flip;
      }
      world.remove(pieces, overlay);
      pieces = new THREE.Group();
      overlay = new THREE.Group();
      v.board.forEach((p, i) => {
        if (!p) return;
        const d = makeDisc(p, v.captured.includes(i), i);
        d.position.copy(at(i, v.sel === i ? 0.18 : 0)); // выбранная приподнята
        pieces.add(d);
      });
      const mark = (i, geo, mat, y) => {
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.copy(at(i, y));
        overlay.add(m);
      };
      if (v.sel !== null) mark(v.sel, markGeo.fill, marks.sel, 0.006);
      for (const i of v.targets) mark(i, markGeo.dot, marks.target, 0.008);
      if (v.sel === null) for (const i of v.movable) mark(i, markGeo.ring, marks.can, 0.007);
      world.add(pieces, overlay);
      dirty = true;
    },
    setBackground(color) {
      renderer.setClearColor(color, 1);
      dirty = true;
    },
    destroy() {
      alive = false;
      window.removeEventListener('resize', onResize);
      controls.dispose?.();
      container.replaceChildren();
    },
  };
}
