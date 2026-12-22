// 3D-боулинг: дорожка по размерам USBC (метры), кегли и шар. Бросок считает сервер (src/games/bowling.js) —
// модуль проигрывает пришедшие кадры (frames, 20 в секунду) и ловит свайп игрока.
// Свайп: провести по шару влево-вправо — встать на дорожке; резко вверх — бросок.
// Сила — скорость свайпа, направление — его наклон, изгиб пальца — закрутка (хук).
// Координаты сервера: x — поперёк, z — от линии заступа вдаль. В сцене z идёт в минус.

import * as T from './vendor/three/three-lite.js?v=1';

const LANE_HALF = 0.527;
const GUTTER = 0.235;
const HEAD_Z = 18.29;
// подруливание после броска — те же числа, что в src/games/bowling.js (simulate)
const OIL_Z = 12.2;
const DECK_Z = HEAD_Z - 0.3;
const STEER_ACC = 0.25;
const STEER_UNTIL = HEAD_Z - 2;
const SIM_DT = 1 / 400;
const PIT_Z = HEAD_Z + 0.95;
const BALL_R = 0.109;
const FPS = 20;
const LIMITS = { x: [-0.45, 0.45], angle: [-0.06, 0.06], speed: [3, 10], spin: [-1, 1] };
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

// профиль кегли (высота, радиус) — по чертежу USBC; красные полосы на шейке
const PROFILE = [[0, 0.026], [0.03, 0.042], [0.07, 0.056], [0.114, 0.0605], [0.16, 0.055], [0.2, 0.04], [0.235, 0.025], [0.245, 0.0235], [0.255, 0.0225], [0.265, 0.023], [0.275, 0.025], [0.31, 0.03], [0.34, 0.032], [0.36, 0.028], [0.375, 0.018], [0.381, 0.004]];
const RED = new Set([7, 9]);

function laneTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 2048;
  const g = c.getContext('2d');
  for (let i = 0; i < 39; i++) {
    const tone = 200 + ((i * 37) % 23) - 11;
    g.fillStyle = `rgb(${tone},${Math.round(tone * 0.78)},${Math.round(tone * 0.52)})`;
    g.fillRect((i * 256) / 39, 0, 256 / 39 + 1, 2048);
    g.fillStyle = 'rgba(80,50,20,.25)';
    g.fillRect((i * 256) / 39, 0, 1, 2048);
  }
  // прицельные стрелки (15 футов) и точки (7 футов): текстура — 18,29 м на 2048 пикселей, низ — линия заступа
  const yAt = (m) => 2048 - (m / HEAD_Z) * 2048;
  g.fillStyle = '#5a2a12';
  for (let k = -3; k <= 3; k++) {
    const x = 128 + (k * 5 * 256) / 39;
    const y = yAt(4.57 + Math.abs(k) * 0.3);
    g.beginPath();
    g.moveTo(x, y - 30);
    g.lineTo(x - 5, y + 10);
    g.lineTo(x + 5, y + 10);
    g.fill();
    g.beginPath();
    g.arc(x, yAt(2.13), 3, 0, Math.PI * 2);
    g.fill();
  }
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

function makePin() {
  const pin = new T.Group();
  const white = new T.MeshLambertMaterial({ color: 0xfbfbf7 });
  const red = new T.MeshLambertMaterial({ color: 0xc8102e });
  for (let i = 0; i < PROFILE.length - 1; i++) {
    const [y0, r0] = PROFILE[i];
    const [y1, r1] = PROFILE[i + 1];
    const m = new T.Mesh(new T.CylinderGeometry(r1, r0, y1 - y0, 18), RED.has(i) ? red : white);
    m.position.y = (y0 + y1) / 2;
    pin.add(m);
  }
  return pin;
}

function makeBall(color) {
  const ball = new T.Group();
  const body = new T.Mesh(new T.DodecahedronGeometry(BALL_R, 4), new T.MeshLambertMaterial({ color }));
  ball.add(body);
  // три отверстия для пальцев — по ним видно, как шар катится и крутится
  const hole = new T.MeshBasicMaterial({ color: 0x111111 });
  for (const [a, b, r] of [[0.35, -0.18, 0.013], [0.35, 0.18, 0.013], [0.0, 0, 0.016]]) {
    const h = new T.Mesh(new T.CircleGeometry(r, 12), hole);
    const dir = new T.Vector3(Math.sin(b), Math.cos(a) * 0.3 + 0.7, Math.sin(a) + 0.4).normalize();
    h.position.copy(dir.clone().multiplyScalar(BALL_R + 0.0005));
    h.lookAt(dir.clone().multiplyScalar(2));
    ball.add(h);
  }
  return ball;
}

// ---------- звук: синтез Web Audio, без файлов ----------
// Гул катящегося шара (шум через фильтр, громче и выше на скорости, глуше в жёлобе), удар шара по кеглям,
// стук падающих кеглей, звон на страйк и спэр. Браузер даёт играть звук только после касания экрана.
const MUTE_KEY = 'bowlingMuted';
function createSound() {
  let ctx = null;
  let master = null;
  let noise = null;
  let roll = null;
  let muted = localStorage.getItem(MUTE_KEY) === '1';
  const init = () => {
    if (ctx) return ctx.state === 'suspended' ? ctx.resume() : null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(ctx.destination);
    // 2 секунды «коричневого» шума — основа гула и стука
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
  };
  addEventListener('pointerdown', init, { passive: true });
  const ready = () => ctx && ctx.state === 'running';
  const burst = (dur, freq, q, vol, type = 'bandpass', white = false) => {
    const src = ctx.createBufferSource();
    if (white) {
      const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
      const ch = b.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
      src.buffer = b;
    } else src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  };
  const tone = (freq, at, dur, vol, type = 'sine') => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime + at;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  };
  return {
    unlock: init,
    get muted() {
      return muted;
    },
    setMuted(m) {
      muted = m;
      localStorage.setItem(MUTE_KEY, m ? '1' : '0');
      if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.05);
    },
    // гул шара: speed — м/с (0 — тишина), gutter — глухой металлический жёлоб
    roll(speed, gutter) {
      if (!ready()) return;
      if (!roll && speed > 0.2) {
        const src = ctx.createBufferSource();
        src.buffer = noise;
        src.loop = true;
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(f).connect(g).connect(master);
        src.start();
        roll = { src, f, g };
      }
      if (!roll) return;
      const t = ctx.currentTime;
      roll.g.gain.setTargetAtTime(Math.min(0.9, speed / 9) * (gutter ? 0.6 : 1), t, 0.05);
      roll.f.frequency.setTargetAtTime(gutter ? 260 : 140 + speed * 45, t, 0.05);
      if (speed <= 0.2) {
        const r = roll;
        roll = null;
        r.g.gain.setTargetAtTime(0, t, 0.08);
        r.src.stop(t + 0.5);
      }
    },
    // шар врезался в кегли: глухой удар и треск дерева
    crash(power) {
      if (!ready()) return;
      tone(90, 0, 0.25, 0.6 * power, 'triangle');
      burst(0.35, 1800, 0.8, 0.9 * power, 'bandpass', true);
      burst(0.5, 600, 0.7, 0.6 * power);
    },
    // кегли падают и стучат друг о друга: n — сколько сразу
    clatter(n) {
      if (!ready() || !n) return;
      for (let i = 0; i < Math.min(n, 4); i++) {
        setTimeout(() => ready() && burst(0.09, 2200 + Math.random() * 1800, 4, 0.35, 'bandpass', true), i * 35 + Math.random() * 25);
      }
    },
    thud() {
      if (!ready()) return;
      tone(55, 0, 0.3, 0.4, 'sine');
    },
    // итог броска: страйк — фанфара, спэр — два звона, жёлоб — грустная нота
    result(mark) {
      if (!ready()) return;
      if (mark === 'strike') [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.5, 0.25, 'triangle'));
      else if (mark === 'spare') [659, 988].forEach((f, i) => tone(f, i * 0.13, 0.45, 0.22, 'triangle'));
      else if (mark === 'gutter') [330, 247].forEach((f, i) => tone(f, i * 0.22, 0.4, 0.18, 'sine'));
    },
    stop() {
      if (roll) this.roll(0);
    },
  };
}

export function createBowling3d(container, { background, onThrow, onAim }) {
  const sound = createSound();
  const width = () => container.clientWidth || 300;
  const height = () => container.clientHeight || 400;
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width(), height());
  renderer.outputColorSpace = T.SRGBColorSpace;
  container.replaceChildren(renderer.domElement);

  const scene = new T.Scene();
  // королевский зал (владелец, 22.12.2026): бордовый полумрак, золото, красное дерево
  void background;
  scene.background = new T.Color(0x2a0810);
  scene.fog = new T.Fog(0x2a0810, 24, 40);
  const camera = new T.PerspectiveCamera(42, width() / height(), 0.05, 60);
  scene.add(new T.HemisphereLight(0xfff4e0, 0x3a2a1a, 1.5));
  const sun = new T.DirectionalLight(0xffffff, 1.6);
  sun.position.set(0.5, 6, 2);
  scene.add(sun);
  const pinLight = new T.DirectionalLight(0xffffff, 1.4);
  pinLight.position.set(0, 3, -HEAD_Z + 3);
  pinLight.target.position.set(0, 0, -HEAD_Z - 0.5);
  scene.add(pinLight, pinLight.target);
  const sunDir = sun.position.clone().normalize();

  // ---------- дорожка ----------
  // дорожка покрыта лаком и маслом — в ней отражаются кегли и шар: дорожка полупрозрачная, под ней — зеркальные копии
  const lane = new T.Mesh(new T.PlaneGeometry(LANE_HALF * 2, HEAD_Z + 1.2), new T.MeshLambertMaterial({ map: laneTexture(), transparent: true, opacity: 0.84 }));
  const under = new T.Mesh(new T.PlaneGeometry(9, HEAD_Z + 1.2), new T.MeshBasicMaterial({ color: 0x3a0a16 })); // бордовый пол; он же виден сквозь лак дорожки
  under.rotation.x = -Math.PI / 2;
  under.position.set(0, -0.6, -(HEAD_Z + 1.2) / 2);
  scene.add(under);
  lane.rotation.x = -Math.PI / 2;
  lane.position.set(0, 0, -(HEAD_Z + 1.2) / 2 + 0.0);
  scene.add(lane);
  const approach = new T.Mesh(new T.PlaneGeometry(3, 4.6), new T.MeshLambertMaterial({ color: 0xc9a26b }));
  approach.rotation.x = -Math.PI / 2;
  approach.position.set(0, -0.001, 2.3);
  scene.add(approach);
  const foul = new T.Mesh(new T.PlaneGeometry(LANE_HALF * 2 + GUTTER * 2, 0.02), new T.MeshBasicMaterial({ color: 0xd9ae4a })); // линия заступа золотая
  foul.rotation.x = -Math.PI / 2;
  foul.position.set(0, 0.001, 0);
  scene.add(foul);
  const dark = new T.MeshLambertMaterial({ color: 0x4f1d12 }); // разделители красного дерева
  for (const s of [-1, 1]) {
    // жёлоб — ниже дорожки, за ним разделитель
    const gutter = new T.Mesh(new T.BoxGeometry(GUTTER, 0.02, HEAD_Z + 1.2), new T.MeshLambertMaterial({ color: 0xc9a24b, emissive: 0x2a1c04 })); // жёлоб под золото
    gutter.position.set(s * (LANE_HALF + GUTTER / 2), -0.06, -(HEAD_Z + 1.2) / 2);
    const cap = new T.Mesh(new T.BoxGeometry(0.12, 0.06, HEAD_Z + 1.2), dark);
    cap.position.set(s * (LANE_HALF + GUTTER + 0.06), 0.0, -(HEAD_Z + 1.2) / 2);
    const kick = new T.Mesh(new T.BoxGeometry(0.03, 0.55, 2.6), new T.MeshLambertMaterial({ color: 0x5a1022 }));
    kick.position.set(s * (LANE_HALF + GUTTER + 0.015), 0.27, -HEAD_Z - 0.6);
    scene.add(gutter, cap, kick);
  }
  const pit = new T.Mesh(new T.BoxGeometry(2, 1.2, 0.05), new T.MeshBasicMaterial({ color: 0x050505 }));
  pit.position.set(0, 0.5, -PIT_Z - 0.6);
  // щит над кеглями: бордовый с золотой рамой и короной
  const maskTex = (() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const g = c.getContext('2d');
    const k = g.createLinearGradient(0, 0, 0, 128);
    k.addColorStop(0, '#7d1830');
    k.addColorStop(1, '#4a0c1b');
    g.fillStyle = k;
    g.fillRect(0, 0, 512, 128);
    g.strokeStyle = '#e8c160';
    g.lineWidth = 6;
    g.strokeRect(6, 6, 500, 116);
    g.lineWidth = 1.5;
    g.strokeRect(16, 16, 480, 96);
    g.fillStyle = '#f0cc6a';
    g.font = '64px "Segoe UI Symbol", "Noto Sans Symbols 2", "Apple Symbols", serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('♛', 256, 68);
    for (const x of [150, 362]) {
      g.beginPath();
      g.moveTo(x - 60, 64);
      g.quadraticCurveTo(x, 52, x + 60, 64);
      g.quadraticCurveTo(x, 76, x - 60, 64);
      g.fill();
    }
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  })();
  const mask = new T.Mesh(new T.BoxGeometry(2, 0.5, 0.05), new T.MeshLambertMaterial({ map: maskTex }));
  mask.position.set(0, 0.95, -HEAD_Z - 0.3);
  scene.add(pit, mask);
  // соседние дорожки по бокам — алле не пустое
  for (const s of [-1, 1]) {
    const other = new T.Mesh(new T.PlaneGeometry(LANE_HALF * 2, HEAD_Z + 1.2), lane.material);
    other.rotation.x = -Math.PI / 2;
    other.position.set(s * (LANE_HALF * 2 + GUTTER * 2 + 0.24), -0.002, lane.position.z);
    scene.add(other);
  }

  // ---------- кегли и шар ----------
  const pins = Array.from({ length: 10 }, () => {
    const p = makePin();
    scene.add(p);
    return p;
  });
  const ball = makeBall(0x1f5fbf);
  scene.add(ball);
  // мягкая тень под каждой кеглей
  const pinShadeMat = new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false });
  const pinShades = pins.map(() => {
    const s = new T.Mesh(new T.CircleGeometry(0.075, 20), pinShadeMat);
    s.rotation.x = -Math.PI / 2;
    s.renderOrder = 2;
    scene.add(s);
    return s;
  });
  // отражение в дорожке: копии кеглей и шара, перевёрнутые под её плоскость
  const mirror = new T.Group();
  mirror.scale.y = -1;
  scene.add(mirror);
  const pinsM = pins.map(() => {
    const p = makePin();
    mirror.add(p);
    return p;
  });
  const ballM = makeBall(0x1f5fbf);
  mirror.add(ballM);
  // блик ламп на шаре — шар полированный
  const glossCanvas = document.createElement('canvas');
  glossCanvas.width = glossCanvas.height = 64;
  {
    const g = glossCanvas.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  const gloss = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(glossCanvas), transparent: true, depthWrite: false }));
  gloss.scale.setScalar(BALL_R * 0.9);
  scene.add(gloss);
  const half = new T.Vector3();
  function reflect() {
    pins.forEach((p, i) => {
      const m = pinsM[i];
      m.visible = p.visible;
      m.position.copy(p.position);
      m.quaternion.copy(p.quaternion);
      const s = pinShades[i];
      s.visible = p.visible && Math.abs(p.position.x) < LANE_HALF && -p.position.z < HEAD_Z + 1.1;
      s.position.set(p.position.x + 0.02, 0.0025, p.position.z + 0.02);
    });
    // в жёлобе шар ниже дорожки — отражения нет
    ballM.visible = ball.visible && ball.position.y > BALL_R - 0.01 && ball.position.z < 0;
    ballM.position.copy(ball.position);
    ballM.quaternion.copy(ball.quaternion);
    gloss.visible = ball.visible;
    half.copy(camera.position).sub(ball.position).normalize().add(sunDir).normalize();
    gloss.position.copy(ball.position).addScaledVector(half, BALL_R * 1.03);
  }
  const shadow = new T.Mesh(new T.CircleGeometry(BALL_R * 0.95, 20), new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 2;
  scene.add(shadow);
  const aim = new T.Mesh(new T.PlaneGeometry(0.02, 6), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }));
  aim.rotation.x = -Math.PI / 2;
  aim.renderOrder = 2;
  scene.add(aim);

  const Y = new T.Vector3(0, 1, 0);
  const axis = new T.Vector3();
  function placePin(p, x, z, tilt, dir, visible = true) {
    p.visible = visible;
    p.position.set(x, 0, -z);
    p.quaternion.set(0, 0, 0, 1);
    if (tilt) {
      const D = new T.Vector3(Math.cos(dir), 0, -Math.sin(dir));
      axis.crossVectors(Y, D).normalize();
      p.rotateOnAxis(axis, tilt);
    }
  }
  function placeBall(x, z, rot, gutter) {
    ball.position.set(x, gutter ? BALL_R - 0.05 : BALL_R, -z);
    ball.rotation.set(-rot, 0, 0);
    shadow.position.set(x, gutter ? -0.048 : 0.002, -z);
    ball.visible = shadow.visible = z < PIT_Z + 0.3;
  }

  // ---------- камера ----------
  const cam = { z: -2.2, y: 1.1, lookZ: 10, x: 0 };
  function setCamera(target, k = 1) {
    for (const key of Object.keys(target)) cam[key] += (target[key] - cam[key]) * k;
    camera.position.set(cam.x, cam.y, -cam.z);
    camera.lookAt(cam.x * 0.3, 0.05, -cam.lookZ);
  }
  const aimCam = () => ({ z: -2.3, y: 1.15, lookZ: 11, x: state.x * 0.6 });

  // ---------- состояние ----------
  // tiltX — куда ставит шар наклон телефона (null — наклон выключен)
  // tilt — наклон телефона в градусах (null — выключен); local — шар катится у бросившего, пока сервер не ответил
  const state = { x: 0, rack: [], canThrow: false, anim: null, onDone: null, lastN: null, hold: 0, tilt: null, local: null };
  function showRack(rack) {
    const up = new Map(rack.map((p) => [p.i, p]));
    pins.forEach((p, i) => {
      const s = up.get(i);
      if (s) placePin(p, s.x, s.z, 0, 0);
      else p.visible = false;
    });
  }
  function showAim() {
    placeBall(state.x, 0.4, 0, false);
    aim.visible = state.canThrow;
    aim.position.set(state.x, 0.003, -3.4);
  }

  /** Новое состояние: rack — стоящие кегли, last — последний бросок (проиграть, если ещё не видели). */
  function update({ rack, last, canThrow }, onDone) {
    state.rack = rack;
    state.canThrow = canThrow;
    // первое состояние после открытия — броски до него не проигрываем
    if (state.lastN === null) state.lastN = last?.n ?? 0;
    else if (last && last.n !== state.lastN) {
      state.lastN = last.n;
      if (last.frames?.length) {
        // у бросившего шар уже катится сам — продолжаем с того же мгновения, а не с начала
        const from = state.local && last.by !== undefined ? state.local.t : 0;
        state.local = null;
        state.anim = { last, t: from, hit: false, gutter: false, tilt: new Map(), pit: false };
        state.onDone = onDone;
        aim.visible = false;
        return true;
      }
    }
    if (canThrow) state.local = null; // бросок не принят — снова ход
    if (!state.anim && !state.hold && !state.local) {
      showRack(rack);
      showAim();
    }
    return false;
  }

  // ---------- шкала силы: растёт вместе со скоростью свайпа, после броска показывает итог ----------
  const meter = document.createElement('div');
  meter.className = 'bw-power';
  meter.innerHTML = '<div class="bw-power-bar"><div class="bw-power-fill"></div></div><div class="bw-power-n"></div><div class="bw-power-spin"></div>';
  container.append(meter);
  const fill = meter.querySelector('.bw-power-fill');
  const num = meter.querySelector('.bw-power-n');
  const spinTag = meter.querySelector('.bw-power-spin');
  let meterHide = null;
  function showMeter(speed, spin, final = false) {
    const pct = Math.round(((speed - LIMITS.speed[0]) / (LIMITS.speed[1] - LIMITS.speed[0])) * 100);
    fill.style.height = `${Math.max(3, pct)}%`;
    fill.style.background = `hsl(${120 - pct * 1.2}, 85%, 50%)`; // зелёный → жёлтый → красный
    num.textContent = `${pct}%`;
    spinTag.textContent = Math.abs(spin) > 0.15 ? (spin > 0 ? 'aylanish ↷' : '↶ aylanish') : '';
    meter.classList.add('on');
    clearTimeout(meterHide);
    if (final) meterHide = setTimeout(() => meter.classList.remove('on'), 1600);
  }
  // сила и закрутка по пути свайпа — одна формула для шкалы и для броска
  function measure(path) {
    const a = path[0];
    const b = path.at(-1);
    const dy = Math.max(1, a.y - b.y);
    const tail = path.filter((p) => p.t >= b.t - 120);
    const t0 = tail[0];
    const pxms = (t0.y - b.y) / Math.max(16, b.t - t0.t);
    const speed = clamp(3 + ((pxms - 0.3) / 2.4) * 7, LIMITS.speed);
    const angle = clamp(((b.x - a.x) / dy) * 0.045, LIMITS.angle);
    const mid = path[Math.floor(path.length / 2)];
    const lineX = a.x + ((b.x - a.x) * (a.y - mid.y)) / dy;
    const spin = clamp(((lineX - mid.x) / dy) * 4, LIMITS.spin);
    return { speed, angle, spin, dy: a.y - b.y };
  }

  // ---------- свайп ----------
  let pts = null;
  let throwing = false;
  const el = renderer.domElement;
  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => {
    if (!state.canThrow || state.anim) return;
    pts = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
    throwing = false;
    el.setPointerCapture?.(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!pts) return;
    const p = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    const prev = pts.at(-1);
    pts.push(p);
    if (!throwing && pts[0].y - p.y > 35) {
      throwing = true;
      pts = pts.slice(-3); // бросок начинается здесь
    }
    if (throwing && pts.length >= 2) {
      const m = measure(pts);
      showMeter(m.speed, m.spin);
    }
    if (!throwing) {
      // перемещение по линии заступа
      state.x = clamp(state.x + ((p.x - prev.x) / width()) * 1.1, LIMITS.x);
      showAim();
      onAim?.();
    }
  });
  const finish = () => {
    const path = pts;
    pts = null;
    if (!throwing || !path || path.length < 3) return;
    throwing = false;
    // скорость — по последним 120 мс свайпа, закрутка — изгиб пути от прямой
    const { speed, angle, spin, dy } = measure(path);
    if (dy < 40) return meter.classList.remove('on');
    showMeter(speed, spin, true);
    state.canThrow = false;
    aim.visible = false;
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.('medium');
    const t = { x: Math.round(state.x * 1000) / 1000, angle: Math.round(angle * 10000) / 10000, speed: Math.round(speed * 100) / 100, spin: Math.round(spin * 100) / 100 };
    // шар катится сразу, наклон телефона подруливает; на подходе к кеглям бросок с подруливанием уходит на сервер
    state.local = { th: t, t: 0, acc: 0, n: 0, x: t.x, z: 0, vx: t.speed * Math.sin(t.angle), vz: t.speed * Math.cos(t.angle), rot: 0, gutter: false, steer: [], sent: false };
  };
  // шаг шара у бросившего — те же формулы и шаг, что на сервере, поэтому ответ сервера продолжает тот же путь
  function stepLocal(L, dt) {
    L.acc += dt;
    while (L.acc >= SIM_DT) {
      L.acc -= SIM_DT;
      L.t += SIM_DT;
      L.n++;
      const idx = Math.floor(L.n * SIM_DT * FPS);
      if (L.steer.length <= idx && L.z < STEER_UNTIL) L.steer.push(state.tilt === null ? 0 : Math.round(clamp(state.tilt / 25, [-1, 1]) * 100) / 100);
      if (!L.gutter) {
        const oil = L.z < OIL_Z;
        const speed = Math.hypot(L.vx, L.vz);
        L.vx += L.th.spin * (oil ? 0.12 : 1.7) * SIM_DT;
        if (L.z < STEER_UNTIL) L.vx += (L.steer[idx] ?? 0) * STEER_ACC * SIM_DT;
        const k = 1 - (oil ? 0.012 : 0.06) * SIM_DT;
        L.vx *= k;
        L.vz *= k;
        L.rot += (speed / BALL_R) * SIM_DT;
        if (Math.abs(L.x) > LANE_HALF && L.z < DECK_Z) {
          L.gutter = true;
          L.x = Math.sign(L.x) * (LANE_HALF + GUTTER / 2);
          L.vx = 0;
        }
      } else L.rot += (L.vz / BALL_R) * SIM_DT;
      L.x += L.vx * SIM_DT;
      L.z += L.vz * SIM_DT;
    }
    if (!L.sent && (L.z >= STEER_UNTIL || L.gutter || L.vz <= 0.05)) {
      L.sent = true;
      onThrow(L.th, L.steer);
    }
  }
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', () => {
    pts = null;
    meter.classList.remove('on');
  });

  // ---------- цикл ----------
  let last = performance.now();
  let alive = true;
  setCamera(aimCam(), 1);
  function frame(now) {
    if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state.anim) {
      const A = state.anim;
      A.t += dt;
      const fr = A.last.frames;
      const f = Math.min(fr.length - 1, A.t * FPS);
      const i = Math.floor(f);
      const k = f - i;
      const a = fr[i];
      const b = fr[Math.min(fr.length - 1, i + 1)];
      const lerp = (j) => a[j] + (b[j] - a[j]) * k;
      placeBall(lerp(0), lerp(1), a[2] + (b[2] - a[2] >= 0 ? (b[2] - a[2]) * k : 0), a[3] === 1);
      const shown = new Set(A.last.pins);
      pins.forEach((p, n) => {
        const j = A.last.pins.indexOf(n);
        if (j < 0) return (p.visible = false);
        const o = 4 + j * 4;
        placePin(p, lerp(o), lerp(o + 1), (lerp(o + 2) * Math.PI) / 180, (a[o + 3] * Math.PI) / 180, shown.has(n) && lerp(o + 1) < PIT_Z);
      });
      // звук: гул по скорости шара, удар о кегли, стук падающих
      const bz = lerp(1);
      const gutter = a[3] === 1;
      const speed = bz < PIT_Z ? (Math.hypot(b[0] - a[0], b[1] - a[1]) * FPS) : 0;
      sound.roll(speed, gutter);
      if (gutter && !A.gutter) {
        A.gutter = true;
        sound.thud();
      }
      let fell = 0;
      A.last.pins.forEach((n, j) => {
        const tilt = a[4 + j * 4 + 2];
        const was = A.tilt.get(n) ?? 0;
        if (tilt > 4 && was <= 4) fell++;
        A.tilt.set(n, tilt);
      });
      if (fell && !A.hit && !gutter) {
        A.hit = true;
        sound.crash(Math.min(1, 0.4 + speed / 12 + fell / 10));
      } else if (fell) sound.clatter(fell);
      if (bz > PIT_Z && !A.pit) {
        A.pit = true;
        sound.thud();
      }
      // камера идёт за шаром, у кеглей останавливается
      const near = bz > HEAD_Z - 6;
      setCamera(near ? { z: HEAD_Z - 4.4, y: 0.85, lookZ: HEAD_Z + 0.4, x: 0 } : { z: bz - 2.6, y: 0.9, lookZ: bz + 8, x: lerp(0) * 0.5 }, Math.min(1, dt * 3));
      if (f >= fr.length - 1) {
        state.anim = null;
        sound.stop();
        sound.result(A.last.mark);
        state.hold = 1.3; // посмотреть, что осталось стоять
        const done = state.onDone;
        state.onDone = null;
        done?.(A.last);
      }
    } else if (state.hold > 0) {
      state.hold -= dt;
      if (state.hold <= 0) {
        state.hold = 0;
        showRack(state.rack);
        showAim();
      }
    } else {
      if (state.local) {
        // шар катится у бросившего, пока сервер считает удар по кеглям
        const L = state.local;
        stepLocal(L, dt);
        placeBall(L.x, L.z, L.rot, L.gutter);
        sound.roll(Math.hypot(L.vx, L.vz), L.gutter);
        setCamera({ z: L.z - 2.6, y: 0.9, lookZ: L.z + 8, x: L.x * 0.5 }, Math.min(1, dt * 3));
      } else setCamera(aimCam(), Math.min(1, dt * 2.5));
    }
    reflect();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function resize() {
    renderer.setSize(width(), height());
    camera.aspect = width() / height();
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);

  return {
    update,
    resize,
    busy: () => Boolean(state.anim || state.hold),
    sound,
    // наклон телефона влево-вправо в градусах (null — выключить): ±25° — от края до края дорожки
    // наклон телефона влево-вправо в градусах (null — выключить): ±25° — полное подруливание катящегося шара
    tilt(deg) {
      state.tilt = deg === null || !Number.isFinite(deg) ? null : deg;
    },
    setBackground() {}, // фон королевский и от темы Telegram не зависит
    destroy() {
      alive = false;
      removeEventListener('resize', resize);
      renderer.dispose();
      container.replaceChildren();
    },
  };
}
