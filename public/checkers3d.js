// 3D-шашки: светло-серые и угольные точёные шашки на том же каменном столе, что и шахматы (stone3d.js).
// Дамка — две шашки и золотая корона. Нажатие на клетку или шашку — onTap(номер клетки 0…63, как в view.board);
// провести пальцем — повернуть доску. Ходы считает сервер: страница рисует то, что пришло, и передаёт нажатия.

import * as T from './vendor/three/three-lite.js?v=1';
import { createStone3d, ease } from './stone3d.js?v=1'; // ?v= — одинаковый здесь и в chess3d.js

const H = 0.16; // толщина шашки
const LIFT = 0.18; // выбранная приподнята
const at = (i, y = 0) => new T.Vector3((i % 8) - 3.5, y, Math.floor(i / 8) - 3.5);

export function createCheckers3d(container, { onTap }) {
  const stone = createStone3d(container);
  const { renderer, scene, camera, controls, blob, marks, loft, K, reflect } = stone;

  // ---------- шашка: валик по краю, наверху кольцевые канавки ----------
  const discGeo = loft([
    ...K(0, 0), ...K(0, 0.375), [0.018, 0.395], [0.045, 0.4], [0.075, 0.392], ...K(0.085, 0.38), [0.1, 0.392], [0.125, 0.392], [0.15, 0.375],
    ...K(H, 0.35), ...K(H, 0.315), ...K(H - 0.022, 0.3), ...K(H - 0.022, 0.25), ...K(H - 0.004, 0.235), ...K(H - 0.004, 0.15), ...K(H - 0.02, 0.138), ...K(H - 0.02, 0),
  ], 48);
  // корона дамки: расходящийся обруч и бусины по верху
  const hoopGeo = loft([...K(0, 0.15), ...K(0, 0.19), ...K(0.1, 0.215), ...K(0.1, 0.185), ...K(0, 0.15)], 32);
  const beadGeo = new T.DodecahedronGeometry(0.036, 2);

  const proto = {}; // 'w', 'b' — шашка; 'wk', 'bk' — дамка; с «-» — побитая, ждёт конца серии
  let ready = false;
  stone.materials.then((mats) => {
    for (const c of 'wb') {
      const gone = mats[c].clone();
      Object.assign(gone, { transparent: true, opacity: 0.35 });
      for (const [suffix, mat] of [['', mats[c]], ['-', gone]]) {
        const add = (g, geo, m, x, y, z) => {
          const mesh = new T.Mesh(geo, m);
          mesh.position.set(x, y, z);
          mesh.castShadow = !suffix;
          g.add(mesh);
        };
        const man = new T.Group();
        add(man, discGeo, mat, 0, 0, 0);
        const king = new T.Group();
        add(king, discGeo, mat, 0, 0, 0);
        add(king, discGeo, mat, 0, H, 0);
        const gilt = suffix ? mat : mats.gold;
        add(king, hoopGeo, gilt, 0, H * 2 - 0.022, 0);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          add(king, beadGeo, gilt, Math.sin(a) * 0.2, H * 2 + 0.1, Math.cos(a) * 0.2);
        }
        proto[c + suffix] = man;
        proto[c + 'k' + suffix] = king;
      }
    }
    ready = true;
    if (waiting) draw(waiting);
  }).catch((e) => console.error(e));

  /** Шашка с пятном тени у основания; отражение — отдельный двойник, его положение ведёт цикл отрисовки. */
  function makeDisc(p, gone = false) {
    const root = new T.Group();
    const body = proto[p.c + (p.k ? 'k' : '') + (gone ? '-' : '')].clone();
    root.add(body);
    if (!gone) blob(0, 0.01, 0, 0.98, root);
    root.userData = { body, mirror: gone ? null : stone.mirrorOf(body) };
    return root;
  }

  const pieces = new T.Group();
  const mirrors = new T.Group();
  const ghosts = new T.Group(); // исчезающие побитые шашки
  const taken = new T.Group(); // съеденные — на раме по бокам доски: белые слева, чёрные справа
  scene.add(pieces, mirrors, ghosts, taken);

  // ---------- движение: ход летит дугой, побитые тают ----------
  let anims = [];
  function animate(obj, to, { ms = 420, arc = 0, scaleTo = null, done = null } = {}) {
    anims.push({ obj, from: obj.position.clone(), to, ms, start: performance.now(), arc, scaleTo, done });
  }
  function stepAnims(now) {
    anims = anims.filter((a) => {
      const t = Math.min(1, Math.max(0, now - a.start) / a.ms);
      const k = ease(t);
      a.obj.position.lerpVectors(a.from, a.to, k);
      a.obj.position.y += Math.sin(Math.PI * k) * a.arc;
      if (a.scaleTo !== null) a.obj.scale.setScalar(1 + (a.scaleTo - 1) * k);
      if (t < 1) return true;
      a.done?.();
      return false;
    });
  }

  // кадр рисуется, только когда что-то изменилось; размер и поворот камеры меняют холст сами — следим за ними
  let shadowFrames = 2;
  let seen = '';
  renderer.setAnimationLoop(() => {
    if (!container.isConnected || container.hidden) return;
    controls.update();
    if (anims.length) {
      stepAnims(performance.now());
      shadowFrames = 2;
    }
    const p = camera.position;
    const look = `${p.x.toFixed(3)} ${p.y.toFixed(3)} ${p.z.toFixed(3)} ${camera.fov} ${renderer.domElement.width} ${renderer.domElement.height}`;
    if (look === seen && !shadowFrames) return;
    seen = look;
    if (shadowFrames > 0) {
      shadowFrames--;
      renderer.shadowMap.needsUpdate = true;
      for (const g of pieces.children) if (g.userData.mirror) reflect(g.userData.body, g.userData.mirror);
    }
    renderer.render(scene, camera);
  });

  // ---------- нажатие (а не поворот): палец почти не сдвинулся — ищем клетку под ним ----------
  const ray = new T.Raycaster();
  const plane = new T.Plane(new T.Vector3(0, 1, 0), -H / 2); // середина толщины шашки
  let down = null;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
  el.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return (down = null);
    down = null;
    const r = el.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
    const hit = ray.ray.intersectPlane(plane, new T.Vector3());
    if (!hit) return;
    const c = Math.floor(hit.x + 4);
    const row = Math.floor(hit.z + 4);
    if (c >= 0 && c < 8 && row >= 0 && row < 8) onTap(row * 8 + c);
  });

  let side = 'white';
  let takenKey = '';
  function drawTaken(board, gone) {
    const left = { w: 0, b: 0 };
    board.forEach((p, i) => p && !gone.includes(i) && left[p.c]++);
    const key = `${left.w}|${left.b}|${side}`;
    if (key === takenKey) return;
    takenKey = key;
    taken.clear();
    const s = side === 'white' ? 1 : -1; // «слева» — для того, кто смотрит
    for (const c of 'wb') {
      const n = Math.max(0, 12 - left[c]);
      const from = Math.max(-3.9, -1 - ((n - 1) / 2) * 0.62); // ряд сдвинут к дальнему краю: ближние углы рамы уходят за кадр
      for (let k = 0; k < n; k++) {
        const d = makeDisc({ c });
        d.scale.setScalar(0.66);
        d.position.set((c === 'w' ? -4.6 : 4.6) * s, 0, (from + k * 0.62) * s);
        taken.add(d);
      }
    }
  }

  let prev = null; // прошлая доска и выбор — чтобы понять, что сдвинулось
  let prevSel = null;
  let waiting = null; // позиция пришла раньше, чем готов материал
  function draw(v) {
    waiting = null;
    const o = v.you.color === 'b' ? 'black' : 'white';
    if (o !== side) stone.turn((side = o));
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
    anims = anims.filter((a) => a.obj.parent === ghosts); // старые фигуры заменяются новыми
    for (const i of vanished) {
      const g = makeDisc(prev[i]);
      g.position.copy(at(i));
      ghosts.add(g);
      animate(g, at(i), { ms: 380, scaleTo: 0.05, done: () => ghosts.remove(g) });
    }

    pieces.clear();
    mirrors.clear();
    v.board.forEach((p, i) => {
      if (!p) return;
      const d = makeDisc(p, v.captured.includes(i));
      const y = v.sel === i ? LIFT : 0;
      const mv = moves.find((m) => m.to === i);
      if (mv) {
        // ход: дугой с прежней клетки, через несколько клеток (взятие) — выше
        d.position.copy(at(mv.from, prevSel === mv.from ? LIFT : 0));
        const far = Math.max(Math.abs((mv.to % 8) - (mv.from % 8)), 1);
        animate(d, at(i, y), { ms: 300 + far * 70, arc: 0.35 + far * 0.12 });
      } else if ((prevSel === i) !== (v.sel === i)) {
        d.position.copy(at(i, prevSel === i ? LIFT : 0));
        animate(d, at(i, y), { ms: 160 });
      } else d.position.copy(at(i, y));
      pieces.add(d);
      if (d.userData.mirror) mirrors.add(d.userData.mirror);
    });
    drawTaken(v.board, v.captured ?? []);
    prev = v.board.map((p) => p && { ...p });
    prevSel = v.sel;

    marks.clear();
    const mark = (kind, i) => stone.mark(kind, at(i).x, at(i).z);
    // последний ход: уголки — откуда и через какие клетки, рамка — куда
    const path = v.last ? v.last.split(/[–:]/).map((n) => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0])) : [];
    path.forEach((i, k) => i !== v.sel && mark(k === path.length - 1 ? 'to' : 'from', i));
    if (v.sel === null) for (const i of v.movable) mark('can', i);
    for (const i of v.targets) mark('go', i);
    if (v.sel !== null) mark('sel', v.sel);
    shadowFrames = 2;
  }

  return {
    update(v) {
      if (ready) draw(v);
      else waiting = v;
    },
    destroy() {
      stone.destroy();
      container.replaceChildren();
    },
  };
}
