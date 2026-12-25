// 3D-бильярд «восьмёрка»: стол 9 футов (метры), шары 57,15 мм. Удар считает сервер (src/games/billiards.js) —
// модуль проигрывает пришедшие кадры (25 в секунду) и даёт игроку прицелиться.
// Управление: провести пальцем по столу — кий поворачивается за пальцем (◀ ▶ — точная доводка);
// полоса силы справа — потянуть вниз и отпустить, это удар; кружок слева внизу — куда бить по битку
// (выше центра — накат, ниже — оттяжка). Шар в руке — перетащить биток пальцем.
// Сцена: стол лежит длинной стороной вдоль экрана — x стола (к пирамиде) уходит вдаль (−Z сцены), z стола — вправо (X).

import { bell, clack, CUTS, cueHit, cut, isCrash, room, thud } from './billiard-sound.js?v=8';
import * as T from './vendor/three/three-lite.js?v=1';

const L = 2.54;
const W = 1.27;
const R = 0.028575;
const HX = L / 2;
const HZ = W / 2;
const HEAD_X = -L / 4;
const FPS = 25;
const OUT = 9999;
const RAIL = 0.05; // ширина резинового борта
const WOOD = 0.11;
// цвета настоящего набора для пула: жёлтый, синий, красный, фиолетовый, оранжевый, зелёный, бордовый, чёрный
const COLORS = [0xf6f1e1, 0xf5c518, 0x1a47b8, 0xd3261d, 0x4e2a84, 0xee6f12, 0x0f7a45, 0x7d1a22, 0x0d0d0f];
const colorOf = (n) => COLORS[n > 8 ? n - 8 : n];
// стол → сцена
const S = (x, z) => new T.Vector3(z, R, -x);

function ballTexture(n) {
  // холст вдвое крупнее прежнего — номера и края полос чёткие и вблизи, и при приближении стола
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d');
  g.scale(2, 2);
  const col = `#${colorOf(n).toString(16).padStart(6, '0')}`;
  const ivory = '#f6f1e1';
  g.fillStyle = n === 0 || n > 8 ? ivory : col;
  g.fillRect(0, 0, 256, 128);
  if (n > 8) {
    // полоса — широкий пояс, как у настоящих шаров (чуть больше половины высоты)
    g.fillStyle = col;
    g.fillRect(0, 30, 256, 68);
  }
  // цвет шара не плоский: к полюсам чуть темнее — пластик кажется глубже
  const deep = g.createLinearGradient(0, 0, 0, 128);
  deep.addColorStop(0, 'rgba(0,0,0,0.16)');
  deep.addColorStop(0.3, 'rgba(0,0,0,0)');
  deep.addColorStop(0.7, 'rgba(0,0,0,0)');
  deep.addColorStop(1, 'rgba(0,0,0,0.16)');
  g.fillStyle = deep;
  // биток — обычный белый шар, без точек и оттенков (владелец, 24.12.2026)
  if (n > 0) g.fillRect(0, 0, 256, 128);
  if (n > 0) {
    // номер — на двух сторонах шара, в белом кружке с тонкой каймой
    for (const cx of [64, 192]) {
      g.fillStyle = ivory;
      g.beginPath();
      g.ellipse(cx, 64, 15, 22, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.28)';
      g.lineWidth = 0.8;
      g.stroke();
      g.fillStyle = '#111';
      g.font = `bold ${n > 9 ? 19 : 24}px Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.save();
      g.translate(cx, 65);
      g.scale(n > 9 ? 0.8 : 0.85, 1.2); // цифры вытянуты под развёртку шара — на шаре выглядят ровными
      g.fillText(String(n), 0, 0);
      if (n === 6 || n === 9) g.fillRect(-6, 10, 12, 1.6); // черта: шестёрку не спутать с девяткой
      g.restore();
    }
  }
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

// Верх стола одной картинкой: деревянная рама со скруглёнными углами, выемки под лузы, резиновые борта со
// скруглёнными концами, лузы с глубиной и кожаной обкладкой, ромбики-метки. Середина прозрачная — там сукно.
// Всё рисуется кривыми на холсте, поэтому ни одного острого угла: грани брусков остаются под картинкой.
const FRAME_W = W + 2 * (RAIL + WOOD);
const FRAME_L = L + 2 * (RAIL + WOOD);
const FRAME_R = 0.12; // радиус внешнего угла рамы
const CM = 0.075; // от угла вдоль борта — проём угловой лузы
const SM = 0.06; // полпроёма средней лузы
// лузы в координатах сцены (X — поперёк стола, Z — вдоль): центр и радиус отверстия
const HOLES = [];
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) HOLES.push({ x: sx * (HZ + 0.014), z: sz * (HX + 0.014), r: 0.06 });
  HOLES.push({ x: sx * (HZ + 0.03), z: 0, r: 0.05 });
}
// луза — настоящее отверстие (владелец, 23.12.2026): вырез в сукне и раме, под ним стакан с глубиной.
// back — направление от стола (угол цилиндра three: 0 — ось Z), arc — полуразмах кожаной стенки над сукном
for (const h of HOLES) {
  h.back = h.z ? Math.atan2(Math.sign(h.x), Math.sign(h.z)) : (Math.sign(h.x) * Math.PI) / 2;
  h.arc = h.z ? 2.15 : 1.75;
}
const CUP = 0.17; // глубина стакана лузы под сукном
// Борта (владелец, 23.12.2026: «края луз реалистичнее»): концы у луз срезаны наискось, как у настоящего стола, —
// у носа проём шире, у дерева уже; срез не заходит в отверстие. Прежние полукруглые концы торчали внутрь луз.
// Каждый борт — четырёхугольник: нос a, нос b, задняя кромка b, задняя кромка a; g0→g1 — поперёк борта, от носа.
const SB = 0.047; // полпроёма средней лузы у задней кромки борта
const CB = 0.04; // проём угловой лузы у задней кромки
const CUSHIONS = [];
for (const s of [-1, 1]) {
  for (const k of [-1, 1]) {
    CUSHIONS.push({ pts: [[s * HZ, k * SM], [s * HZ, k * (HX - CM)], [s * (HZ + RAIL), k * (HX - CB)], [s * (HZ + RAIL), k * SB]], g0: [s * HZ, 0], g1: [s * (HZ + RAIL), 0] });
  }
  CUSHIONS.push({ pts: [[-(HZ - CM), s * HX], [HZ - CM, s * HX], [HZ - CB, s * (HX + RAIL)], [-(HZ - CB), s * (HX + RAIL)]], g0: [0, s * HX], g1: [0, s * (HX + RAIL)] });
}
function frameTexture() {
  const K = 700; // точек на метр
  const c = document.createElement('canvas');
  c.width = Math.round(FRAME_W * K);
  c.height = Math.round(FRAME_L * K);
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2);
  g.scale(K, K);
  const rr = (w, h, r) => {
    g.beginPath();
    g.moveTo(-w / 2 + r, -h / 2);
    g.arcTo(w / 2, -h / 2, w / 2, h / 2, r);
    g.arcTo(w / 2, h / 2, -w / 2, h / 2, r);
    g.arcTo(-w / 2, h / 2, -w / 2, -h / 2, r);
    g.arcTo(-w / 2, -h / 2, w / 2, -h / 2, r);
    g.closePath();
  };
  // дерево: красное дерево (королевский вид, владелец 22.12.2026), волокна вдоль бортов, по краям темнее — фаска
  rr(FRAME_W, FRAME_L, FRAME_R);
  g.save();
  g.clip();
  g.fillStyle = '#5c2416';
  g.fillRect(-FRAME_W / 2, -FRAME_L / 2, FRAME_W, FRAME_L);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    const along = rnd() < 0.62; // длинные борта — волокна вдоль стола
    g.strokeStyle = rnd() < 0.5 ? `rgba(40,20,6,${0.05 + rnd() * 0.12})` : `rgba(200,110,70,${0.04 + rnd() * 0.1})`;
    g.lineWidth = 0.0008 + rnd() * 0.0022;
    g.beginPath();
    if (along) {
      const x = (rnd() < 0.5 ? -1 : 1) * (HZ + RAIL + rnd() * WOOD);
      const z = (rnd() - 0.5) * FRAME_L;
      g.moveTo(x, z);
      g.lineTo(x + (rnd() - 0.5) * 0.006, z + 0.1 + rnd() * 0.5);
    } else {
      const z = (rnd() < 0.5 ? -1 : 1) * (HX + RAIL + rnd() * WOOD);
      const x = (rnd() - 0.5) * FRAME_W;
      g.moveTo(x, z);
      g.lineTo(x + 0.1 + rnd() * 0.4, z + (rnd() - 0.5) * 0.006);
    }
    g.stroke();
  }
  g.restore();
  rr(FRAME_W - 0.006, FRAME_L - 0.006, FRAME_R - 0.003);
  g.strokeStyle = 'rgba(30,14,4,0.55)';
  g.lineWidth = 0.008;
  g.stroke();
  rr(FRAME_W - 0.026, FRAME_L - 0.026, FRAME_R - 0.013);
  g.strokeStyle = 'rgba(236,196,100,0.95)'; // золотая инкрустация по раме
  g.lineWidth = 0.006;
  g.stroke();
  rr(FRAME_W - 0.05, FRAME_L - 0.05, FRAME_R - 0.025);
  g.strokeStyle = 'rgba(236,196,100,0.55)';
  g.lineWidth = 0.002;
  g.stroke();
  // ромбики-метки на раме: по три между лузами
  g.fillStyle = '#f2cc6a'; // метки золотые
  const dot = (x, z) => {
    g.beginPath();
    g.arc(x, z, 0.0065, 0, Math.PI * 2);
    g.fill();
  };
  for (const s of [-1, 1]) {
    for (let i = 1; i <= 3; i++) {
      dot(s * (HZ + RAIL + WOOD * 0.5), (i * HX) / 4);
      dot(s * (HZ + RAIL + WOOD * 0.5), (-i * HX) / 4);
      dot(((i - 2) * W) / 4, s * (HX + RAIL + WOOD * 0.5));
    }
  }
  // вырез под игровое поле с бортами и выемки под лузы — дерево плавно обходит каждую лузу
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  rr(W + 2 * RAIL, L + 2 * RAIL, 0.05);
  g.fill();
  for (const h of HOLES) {
    g.beginPath();
    g.arc(h.x, h.z, h.r + 0.001, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  // лузы: обкладка из тёмной кожи дугой позади отверстия — валик с бликом по гребню, строчка, латунный кант;
  // со стороны стола луза открыта, концы обкладки уходят под срезы бортов
  for (const h of HOLES) {
    const LIP = 0.019;
    const mid = Math.PI / 2 - h.back; // тот же угол в осях холста
    const ring = (r, w, style, dash) => {
      g.lineCap = 'butt';
      g.setLineDash(dash ?? []);
      g.strokeStyle = style;
      g.lineWidth = w;
      g.beginPath();
      g.arc(h.x, h.z, r, mid - h.arc, mid + h.arc);
      g.stroke();
      g.setLineDash([]);
    };
    ring(h.r + LIP + 0.004, 0.008, 'rgba(20,8,2,0.45)'); // тень обкладки на дереве
    const grad = g.createRadialGradient(h.x, h.z, h.r, h.x, h.z, h.r + LIP);
    grad.addColorStop(0, '#050302'); // край уходит вниз, в тень
    grad.addColorStop(0.22, '#2a1a12');
    grad.addColorStop(0.48, '#6b4632'); // гребень валика
    grad.addColorStop(0.7, '#3a2419');
    grad.addColorStop(1, '#140b07');
    ring(h.r + LIP / 2, LIP, grad);
    ring(h.r + LIP * 0.46, 0.0016, 'rgba(255,226,190,0.28)'); // блик по гребню
    ring(h.r + LIP * 0.8, 0.0013, 'rgba(236,208,160,0.6)', [0.0045, 0.0035]); // строчка
    ring(h.r + LIP + 0.0012, 0.0026, '#c9a24b');
  }
  // борта: сукно на резине — светлее у носа, темнее под рамой; срезы у луз темнее
  for (const cu of CUSHIONS) {
    const path = () => {
      g.beginPath();
      cu.pts.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.closePath();
    };
    const grad = g.createLinearGradient(cu.g0[0], cu.g0[1], cu.g1[0], cu.g1[1]);
    grad.addColorStop(0, '#178a52');
    grad.addColorStop(0.14, '#30cc7c');
    grad.addColorStop(0.55, '#25b06a');
    grad.addColorStop(1, '#127245');
    g.fillStyle = grad;
    path();
    g.fill();
    g.strokeStyle = 'rgba(0,45,22,0.7)';
    g.lineWidth = 0.0035;
    g.lineCap = 'round';
    for (const [a, b] of [[1, 2], [3, 0]]) {
      g.beginPath();
      g.moveTo(...cu.pts[a]);
      g.lineTo(...cu.pts[b]);
      g.stroke();
    }
  }
  // отверстия — поверх всего: внутри лузы не остаётся ни обкладки, ни борта
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  for (const h of HOLES) {
    g.beginPath();
    g.arc(h.x, h.z, h.r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const CLOTH_W = W + 2 * RAIL + 0.06;
const CLOTH_L = L + 2 * RAIL + 0.06;
function clothTexture() {
  const c = document.createElement('canvas');
  // холст крупный: по нему вырезаны отверстия луз, края должны быть ровными; рисуем в прежних координатах 128×256
  c.width = 1024;
  c.height = 2048;
  const g = c.getContext('2d');
  g.scale(8, 8);
  g.fillStyle = '#35dc7a'; // яркое сукно (владелец: «стол ярче», 23.12.2026 — ещё ярче)
  g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.05})`;
    g.fillRect(Math.random() * 128, Math.random() * 256, 1, 1);
  }
  // линия дома и точка пирамиды (текстура: верх — сторона пирамиды)
  g.fillStyle = 'rgba(255,255,255,.35)';
  g.fillRect(0, 192 - 0.5, 128, 1);
  g.beginPath();
  g.arc(64, 64, 1.5, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.arc(64, 192, 1.5, 0, Math.PI * 2);
  g.fill();
  // лузы: сукно у края заворачивается вниз — темнеет, дальше отверстие
  g.setTransform(1024 / CLOTH_W, 0, 0, 2048 / CLOTH_L, 512, 1024);
  for (const h of HOLES) {
    const roll = g.createRadialGradient(h.x, h.z, h.r, h.x, h.z, h.r + 0.022);
    roll.addColorStop(0, 'rgba(0,30,12,0.75)');
    roll.addColorStop(0.4, 'rgba(0,40,16,0.3)');
    roll.addColorStop(1, 'rgba(0,40,16,0)');
    g.fillStyle = roll;
    g.beginPath();
    g.arc(h.x, h.z, h.r + 0.022, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    g.beginPath();
    g.arc(h.x, h.z, h.r, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
  }
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- звук: запись настоящих ударов; не загрузилась — синтез Web Audio ----------
// Удар кия (кожа по шару и отклик дерева), стук шаров (камень о камень, волна — billiard-sound.js),
// глухой удар о резиновый борт, звон колокола за шар в лузе. Катятся шары беззвучно (владелец, 24.12.2026).
// Когда что звучит — пишет сервер (last.sounds: кадр, вид, сила). Браузер играет звук только после касания экрана.
const MUTE_KEY = 'billiardsMuted';
function createSound() {
  let ctx = null;
  let master = null;
  let hall = null; // сюда — всё, что должно отзываться в зале
  const clacks = []; // заготовки стуков: сила × варианты
  const cues = []; // то же для кия
  const thuds = []; // борт
  let bellBuf = null; // луза
  const LOW = 22050; // басу хватает, а готовится вдвое быстрее: иначе телефон дёргается на первом касании
  let crashBuf = null; // вся разбивка из записи
  // качаем заранее, а разбираем, когда звук включится
  const record = fetch('vendor/billiard-hit.wav')
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .catch(() => null);
  let muted = localStorage.getItem(MUTE_KEY) === '1';
  const init = () => {
    if (ctx) return ctx.state === 'suspended' ? ctx.resume() : null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    const comp = ctx.createDynamicsCompressor(); // разбой — десятки ударов разом, не хрипеть
    // удары громкие (владелец, 24.12.2026): что выше потолка — мягко скругляем, а не режем с хрипом
    const soft = ctx.createWaveShaper();
    soft.curve = Float32Array.from({ length: 2049 }, (_, i) => {
      const x = i / 1024 - 1;
      const a = Math.abs(x) * 2;
      return Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38));
    });
    const half = ctx.createGain(); // кривая принимает −1…1, а сумма ударов бывает до 2
    half.gain.value = 0.5;
    master.connect(comp).connect(half).connect(soft).connect(ctx.destination);
    const wave = (data, rate = ctx.sampleRate) => {
      const b = ctx.createBuffer(1, data.length, rate);
      b.getChannelData(0).set(data);
      return b;
    };
    for (const hard of [0.1, 0.5, 1]) {
      clacks.push(Array.from({ length: 5 }, () => wave(clack(ctx.sampleRate, hard))));
      cues.push(Array.from({ length: 3 }, () => wave(cueHit(ctx.sampleRate, hard))));
      thuds.push([wave(thud(LOW, hard), LOW)]);
    }
    bellBuf = wave(bell(LOW), LOW);
    record
      .then((bytes) => bytes && ctx.decodeAudioData(bytes))
      .then((rec) => {
        if (!rec) return;
        const part = (name) => wave(cut(rec.getChannelData(0), ctx.sampleRate, CUTS[name]));
        const [crack, long, click] = [part('crack'), part('crackLong'), part('click')];
        clacks.splice(0, 3, [click], [click, crack], [crack, long]);
        cues.splice(0, 3, ...Array(3).fill([part('cue')]));
        crashBuf = part('crash');
      })
      .catch((e) => console.warn('запись ударов не разобрана:', e.message)); // остаётся синтез
    const conv = ctx.createConvolver();
    conv.buffer = wave(room(ctx.sampleRate));
    hall = ctx.createGain();
    hall.gain.value = 0.12;
    hall.connect(conv).connect(master);
  };
  // в фазе захвата: полоса силы и кружок винта останавливают всплытие касания — без этого звук не включался,
  // если первым делом тянули силу. iPhone разрешает звук и на отпускании пальца
  for (const ev of ['pointerdown', 'touchend', 'click']) addEventListener(ev, init, { passive: true, capture: true });
  const ready = () => {
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx && ctx.state === 'running';
  };
  // удар: a — громкость, cutoff — приглушить (борт), from — чей звук, hard — сила 0…1
  const knock = (t, a, cutoff = 0, from = clacks, hard = a) => {
    const set = from[hard < 0.3 ? 0 : hard < 0.65 ? 1 : 2];
    const src = ctx.createBufferSource();
    src.buffer = set[Math.floor(Math.random() * set.length)];
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = ctx.createGain();
    g.gain.value = a;
    if (cutoff) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff;
      src.connect(f).connect(g);
    } else src.connect(g);
    g.connect(master);
    g.connect(hall);
    src.start(t);
  };
  const lvl = (v, full) => Math.min(1, v / full);
  return {
    get muted() {
      return muted;
    },
    setMuted(m) {
      muted = m;
      localStorage.setItem(MUTE_KEY, m ? '1' : '0');
      if (master) master.gain.value = m ? 0 : 1;
    },
    unlock: init,
    // удар кия, power 0…1
    cue(power) {
      const hit = () => knock(ctx.currentTime, 0.2 + power * 0.7, 0, cues);
      if (ready()) return hit();
      // первое касание — сразу удар: звук ещё включается, играем, как только включился, но не с опозданием
      const at = performance.now();
      ctx?.resume().then(() => performance.now() - at < 400 && hit(), () => {});
    },
    // шар о шар, v — скорость сближения, м/с
    ball(v, delay = 0, vol = 1) {
      if (!ready()) return;
      const hard = lvl(v, 4);
      knock(ctx.currentTime + delay, Math.max(0.12, hard ** 0.5 * 1.5) * vol, 0, clacks, hard ** 0.75);
    },
    // разбивка: v — скорость битка. false — записи нет, пусть стучат отдельные шары
    crash(v) {
      if (!ready() || !crashBuf) return false;
      const src = ctx.createBufferSource();
      src.buffer = crashBuf;
      const g = ctx.createGain();
      g.gain.value = 0.6 + 0.6 * lvl(v, 8);
      src.connect(g).connect(master);
      src.start();
      return true;
    },
    // о борт: басовитый удар стола
    rail(v, delay = 0) {
      if (!ready()) return;
      const hard = lvl(v, 4);
      knock(ctx.currentTime + delay, Math.max(0.12, hard ** 0.6 * 1.2), 700, thuds, hard);
    },
    // в лузу: большой колокол, всегда одной высоты
    pocket(delay = 0) {
      if (!ready()) return;
      const src = ctx.createBufferSource();
      src.buffer = bellBuf;
      const g = ctx.createGain();
      g.gain.value = 0.9;
      src.connect(g);
      g.connect(master);
      g.connect(hall);
      src.start(ctx.currentTime + delay);
    },
  };
}

export function createBilliards3d(container, { background, onShot, onAim }) {
  const sound = createSound();
  // стол — в своей рамке (.bl-stage), управление — панелью под ним, чтобы ничего не закрывало борта и лузы
  const stageEl = document.createElement('div');
  stageEl.className = 'bl-stage';
  container.replaceChildren(stageEl);
  const width = () => stageEl.clientWidth || 300;
  const height = () => stageEl.clientHeight || 500;
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width(), height());
  renderer.outputColorSpace = T.SRGBColorSpace;
  stageEl.append(renderer.domElement);

  const scene = new T.Scene();
  void background;
  scene.background = new T.Color(0x2a0810); // королевский зал: бордовый полумрак
  const camera = new T.PerspectiveCamera(28, width() / height(), 0.05, 120);
  // вид: '3d' — с наклона от игрока (по умолчанию, владелец 22.12.2026), '2d' — строго сверху, почти без перспективы
  let viewMode = localStorage.getItem('billiardsView') === '2d' ? '2d' : '3d';
  // free — игрок сам повернул стол: камера больше не подгоняет расстояние, а держит его (base.d)
  const view3d = { yaw: 0, tilt: null, shown: 0, free: false, base: null, side: 0 };
  // Общий вид в 3D — глазами зрителя у стола (владелец, 24.12.2026): камера стоит у короткого борта, с которого били
  // (side: 0 или π), и смотрит под наклоном, а не сверху
  const VISITOR = { tilt: 0.85, fov: 42 };
  const eye = { on: false, t: 0, pos: new T.Vector3(), look: new T.Vector3(), blend: null }; // вид от кия — cueCamera()
  scene.add(new T.HemisphereLight(0xffffff, 0x446644, 2.2));
  const lamp = new T.DirectionalLight(0xfff6e0, 2.2);
  lamp.position.set(0.3, 4, 0.5);
  scene.add(lamp);
  const lampDir = lamp.position.clone().normalize();

  // ---------- стол ----------
  // сукно — под бортами и выемками луз тоже: в проёмах оно видно до самой лузы
  const cloth = new T.Mesh(new T.PlaneGeometry(CLOTH_W, CLOTH_L), new T.MeshLambertMaterial({ map: clothTexture(), alphaTest: 0.5 }));
  cloth.rotation.x = -Math.PI / 2;
  scene.add(cloth);
  const pocketPts = HOLES.map((h) => new T.Vector3(h.x, 0, h.z));
  const woodMat = new T.MeshLambertMaterial({ color: 0x4f1d12 });
  const TOP = 0.042; // верх бортов и рамы
  const add = (geo, mat, x, y, z) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    scene.add(m);
    return m;
  };
  // борта: призмы по тем же четырёхугольникам, что нарисованы на верхней картинке, — со срезами у луз
  const cushionMat = new T.MeshLambertMaterial({ color: 0x1fa55f, side: 2 /* DoubleSide: обход граней не важен */ });
  // сборка three урезана и базовых классов геометрии наружу не отдаёт — берём их у готовой плоскости
  const Geo = Object.getPrototypeOf(T.PlaneGeometry.prototype).constructor;
  const Attr = new T.PlaneGeometry(1, 1).getAttribute('position').constructor;
  for (const cu of CUSHIONS) {
    const v = [];
    const P = ([x, z], y) => [x, y, z];
    const quad = (a, b, c, d) => v.push(...a, ...b, ...c, ...a, ...c, ...d);
    quad(...cu.pts.map((p) => P(p, TOP)));
    cu.pts.forEach((a, i) => {
      const b = cu.pts[(i + 1) % 4];
      quad(P(a, 0), P(b, 0), P(b, TOP), P(a, TOP));
    });
    const geo = new Geo();
    geo.setAttribute('position', new Attr(v, 3));
    geo.computeVertexNormals();
    add(geo, cushionMat, 0, 0, 0);
  }
  // стаканы луз: стенка под сукном — полный круг, над сукном — только сзади, чтобы со стороны стола луза была
  // открыта. Видна внутренняя сторона (BackSide), ближняя к игроку стенка не рисуется и не загораживает.
  const cupTex = (stops) => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 128);
    for (const [at, color] of stops) grad.addColorStop(at, color);
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 128);
    const side = g.createLinearGradient(0, 0, 256, 0); // бока темнее середины — видно, что стенка вогнутая
    side.addColorStop(0, 'rgba(0,0,0,0.55)');
    side.addColorStop(0.5, 'rgba(0,0,0,0)');
    side.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = side;
    g.fillRect(0, 0, 256, 128);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  };
  const inside = (map) => new T.MeshBasicMaterial({ map, side: 1 /* BackSide */ });
  const leatherMat = inside(cupTex([[0, '#4a3024'], [0.5, '#33201a'], [1, '#1d110c']]));
  const cupMat = inside(cupTex([[0, '#1d110c'], [0.35, '#0d0705'], [1, '#000000']]));
  const pitMat = new T.MeshBasicMaterial({ color: 0x000000 });
  for (const h of HOLES) {
    add(new T.CylinderGeometry(h.r, h.r, TOP, 32, 1, true, h.back - h.arc, 2 * h.arc), leatherMat, h.x, TOP / 2, h.z);
    add(new T.CylinderGeometry(h.r, h.r * 0.86, CUP, 32, 1, true, h.back - Math.PI, 2 * Math.PI), cupMat, h.x, -CUP / 2, h.z);
    add(new T.CircleGeometry(h.r, 32), pitMat, h.x, -CUP + 0.001, h.z).rotation.x = -Math.PI / 2;
  }
  // рама: прямые стенки и четверти цилиндра на углах — внешний контур без единого острого угла
  const SKIRT = 0.215; // высота стенки рамы вниз от верха: закрывает стаканы луз (CUP) целиком
  const SIDE = 0.02;
  const wy = TOP - SKIRT / 2;
  for (const s of [-1, 1]) {
    // стенки тонкие: сплошной брус заходил бы внутрь луз; верх рамы закрывает картинка
    add(new T.BoxGeometry(SIDE, SKIRT, FRAME_L - 2 * FRAME_R), woodMat, s * (FRAME_W / 2 - SIDE / 2), wy, 0);
    add(new T.BoxGeometry(FRAME_W - 2 * FRAME_R, SKIRT, SIDE), woodMat, 0, wy, s * (FRAME_L / 2 - SIDE / 2));
  }
  [[1, 1, 0], [1, -1, Math.PI / 2], [-1, -1, Math.PI], [-1, 1, 1.5 * Math.PI]].forEach(([sx, sz, a]) => {
    add(new T.CylinderGeometry(FRAME_R, FRAME_R, SKIRT, 24, 1, true, a, Math.PI / 2), woodMat, sx * (FRAME_W / 2 - FRAME_R), wy, sz * (FRAME_L / 2 - FRAME_R));
  });
  // верх стола — нарисованная картинка (дерево, борта, лузы): лежит чуть выше брусков и закрывает их грани
  const top = new T.Mesh(new T.PlaneGeometry(FRAME_W, FRAME_L), new T.MeshBasicMaterial({ map: frameTexture(), transparent: true, depthWrite: false }));
  top.rotation.x = -Math.PI / 2;
  top.position.y = TOP + 0.0008;
  top.renderOrder = 3;
  scene.add(top);
  // Ножки (владелец, 24.12.2026): шесть точёных, как у старинного стола, — по углам и посередине длинных сторон.
  // Начинаются под стаканами луз, иначе дерево видно в лузе. Точёной формы (Lathe) в урезанной сборке нет — строим сами.
  const FLOOR = -0.75;
  const legTop = TOP - SKIRT;
  const lathe = (profile, seg = 20) => {
    // нормаль в точке профиля — поперёк направления на соседей: бока гладкие
    const pts = profile.map(([r, y], i) => {
      const [r0, y0] = profile[Math.max(0, i - 1)];
      const [r1, y1] = profile[Math.min(profile.length - 1, i + 1)];
      const l = Math.hypot(r1 - r0, y1 - y0) || 1;
      return { r, y, nr: (y0 - y1) / l, ny: (r1 - r0) / l };
    });
    const pos = [];
    const nor = [];
    const put = (p, a) => {
      pos.push(p.r * Math.cos(a), p.y, p.r * Math.sin(a));
      nor.push(p.nr * Math.cos(a), p.ny, p.nr * Math.sin(a));
    };
    for (let i = 0; i + 1 < pts.length; i++)
      for (let k = 0; k < seg; k++) {
        const a = (k / seg) * 2 * Math.PI;
        const b = ((k + 1) / seg) * 2 * Math.PI;
        const [u, d] = [pts[i], pts[i + 1]];
        put(u, a), put(u, b), put(d, b), put(u, a), put(d, b), put(d, a);
      }
    const geo = new Geo();
    geo.setAttribute('position', new Attr(pos, 3));
    geo.setAttribute('normal', new Attr(nor, 3));
    return geo;
  };
  const legMat = new T.MeshLambertMaterial({ color: 0x6a2a1a });
  const goldMat = new T.MeshLambertMaterial({ color: 0xd9ae4c });
  const legBlock = new T.BoxGeometry(0.135, 0.07, 0.135);
  const legGeo = lathe([[0.046, -0.24], [0.046, -0.27], [0.06, -0.3], [0.069, -0.34], [0.07, -0.38], [0.063, -0.43], [0.05, -0.49], [0.039, -0.55], [0.034, -0.6], [0.034, -0.64], [0.05, -0.66], [0.06, -0.69], [0.058, -0.72], [0.045, FLOOR]]);
  const ring = (r, y) => lathe([[r - 0.012, y + 0.012], [r, y + 0.006], [r, y - 0.006], [r - 0.012, y - 0.012]]);
  const legRings = [ring(0.06, -0.255), ring(0.047, -0.625)];
  for (const sx of [-1, 1])
    for (const sz of [-1, 0, 1]) {
      const x = sx * (FRAME_W / 2 - 0.085);
      const z = sz * (FRAME_L / 2 - 0.085);
      add(legBlock, woodMat, x, legTop - 0.035, z);
      add(legGeo, legMat, x, 0, z);
      for (const g of legRings) add(g, goldMat, x, 0, z);
    }
  // мягкая тень стола на ковре — ножки стоят на полу, а не висят над ним
  const shade = (() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 224;
    const g = c.getContext('2d');
    for (let i = 0; i < 24; i++) {
      g.fillStyle = 'rgba(0,0,0,0.035)';
      g.fillRect(i, i, 128 - 2 * i, 224 - 2 * i);
    }
    return new T.CanvasTexture(c);
  })();
  const shadow = add(new T.PlaneGeometry(FRAME_W + 0.35, FRAME_L + 0.35), new T.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false }), 0, FLOOR + 0.004, 0);
  shadow.rotation.x = -Math.PI / 2;
  // пол под столом, чтобы не висел в пустоте
  // пол — бордовый ковёр с золотым ромбом
  const carpet = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#5a1022';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = i % 2 ? 'rgba(255,160,175,0.05)' : 'rgba(0,0,0,0.09)';
      g.fillRect((i * 97) % 256, (i * 57 + ((i * i) % 31)) % 256, 2, 4);
    }
    // узор бледный (владелец, 22.12.2026): ковёр не должен отвлекать от стола
    g.strokeStyle = 'rgba(232,193,96,0.2)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(128, 0);
    g.lineTo(256, 128);
    g.lineTo(128, 256);
    g.lineTo(0, 128);
    g.closePath();
    g.stroke();
    g.fillStyle = 'rgba(232,193,96,0.26)';
    for (const [x, y] of [[128, 128], [0, 0], [256, 0], [0, 256], [256, 256]]) {
      g.beginPath();
      g.moveTo(x, y - 14);
      g.quadraticCurveTo(x + 4, y - 4, x + 14, y);
      g.quadraticCurveTo(x + 4, y + 4, x, y + 14);
      g.quadraticCurveTo(x - 4, y + 4, x - 14, y);
      g.quadraticCurveTo(x - 4, y - 4, x, y - 14);
      g.fill();
    }
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = 1000; // RepeatWrapping
    t.repeat.set(14, 14);
    return t;
  })();
  const floor = new T.Mesh(new T.PlaneGeometry(8, 8), new T.MeshLambertMaterial({ map: carpet }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR;
  scene.add(floor);

  // ---------- шары ----------
  const balls = [];
  for (let n = 0; n < 16; n++) {
    const m = new T.Mesh(new T.DodecahedronGeometry(R, 5), new T.MeshLambertMaterial({ map: ballTexture(n) }));
    m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    scene.add(m);
    balls.push(m);
  }
  // блик лампы на каждом шаре — шары фенольные, блестят; материал без зеркального отражения, поэтому блик — спрайт
  const glossTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    // яркое маленькое ядро и широкий слабый ореол — так блестит полированный пластик под лампой
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.1, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.22, 'rgba(255,255,255,0.42)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new T.CanvasTexture(c);
  })();
  const glossMat = new T.SpriteMaterial({ map: glossTex, transparent: true, depthWrite: false });
  // объём: к краю шар темнеет, снизу на нём зелёный отсвет сукна, сверху — слабое отражение лампы.
  // Материал шара матовый (другого в сборке three нет), поэтому объём дорисован кружком поверх шара.
  const rimTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.beginPath();
    g.arc(64, 64, 62, 0, Math.PI * 2);
    g.clip();
    const dark = g.createRadialGradient(64, 58, 20, 64, 64, 64);
    dark.addColorStop(0, 'rgba(0,0,0,0)');
    dark.addColorStop(0.55, 'rgba(0,0,0,0.05)');
    dark.addColorStop(0.85, 'rgba(0,0,0,0.26)');
    dark.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = dark;
    g.fillRect(0, 0, 128, 128);
    const bounce = g.createRadialGradient(64, 132, 4, 64, 132, 58);
    bounce.addColorStop(0, 'rgba(70,220,130,0.34)');
    bounce.addColorStop(1, 'rgba(70,220,130,0)');
    g.fillStyle = bounce;
    g.fillRect(0, 0, 128, 128);
    const sky = g.createRadialGradient(64, 22, 2, 64, 22, 46);
    sky.addColorStop(0, 'rgba(255,255,255,0.2)');
    sky.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sky;
    g.fillRect(0, 0, 128, 128);
    return new T.CanvasTexture(c);
  })();
  const rimMat = new T.SpriteMaterial({ map: rimTex, transparent: true, depthWrite: false });
  // тень под шаром: лампа висит над столом, тень мягкая и лежит почти под шаром (карты теней в сборке three не работают)
  const shadeTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    // плотное пятно там, где шар касается сукна, и мягкая полутень вокруг
    grad.addColorStop(0, 'rgba(0,0,0,0.78)');
    grad.addColorStop(0.4, 'rgba(0,0,0,0.55)');
    grad.addColorStop(0.7, 'rgba(0,0,0,0.2)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new T.CanvasTexture(c);
  })();
  const shadeMat = new T.MeshBasicMaterial({ map: shadeTex, transparent: true, depthWrite: false });
  const shades = balls.map(() => {
    const s = new T.Mesh(new T.PlaneGeometry(2, 2), shadeMat);
    s.rotation.x = -Math.PI / 2;
    scene.add(s);
    return s;
  });
  const gloss = balls.map(() => {
    const s = new T.Sprite(glossMat);
    scene.add(s);
    return s;
  });
  const rims = balls.map(() => {
    const s = new T.Sprite(rimMat);
    s.renderOrder = 1;
    scene.add(s);
    return s;
  });
  for (const s of gloss) s.renderOrder = 2;
  const half = new T.Vector3();
  function shine() {
    for (let n = 0; n < 16; n++) {
      const m = balls[n];
      const s = gloss[n];
      const sh = shades[n];
      const rim = rims[n];
      s.visible = sh.visible = rim.visible = m.visible && m.position.y > 0;
      if (!s.visible) continue;
      const r = R * m.scale.x;
      sh.position.set(m.position.x - r * 0.22, 0.0012, m.position.z + r * 0.3);
      sh.scale.setScalar(r * 1.7);
      half.copy(camera.position).sub(m.position).normalize();
      rim.position.copy(m.position).addScaledVector(half, r * 1.01);
      rim.scale.setScalar(r * 2.02);
      half.add(lampDir).normalize();
      s.position.copy(m.position).addScaledVector(half, r * 1.03);
      s.scale.setScalar(r * 0.95);
    }
  }
  const axis = new T.Vector3();
  function place(n, x, z, roll = true) {
    const m = balls[n];
    if (x === null) {
      m.visible = false;
      return;
    }
    const v = S(x, z);
    if (roll && m.visible) {
      const dx = v.x - m.position.x;
      const dz = v.z - m.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-5 && d < 0.5) {
        axis.set(dz, 0, -dx).normalize();
        m.rotateOnWorldAxis(axis, d / (R * m.scale.x));
      }
    }
    m.visible = true;
    m.position.copy(v);
    m.position.y = R * m.scale.x; // в 2D шар крупнее — стоит на сукне, а не утоплен
  }

  // ---------- кий и прицел ----------
  const cue = new T.Group();
  const stick = new T.Mesh(new T.CylinderGeometry(0.0065, 0.014, 1.45, 12), new T.MeshLambertMaterial({ color: 0xd9b27a }));
  stick.rotation.x = Math.PI / 2;
  stick.position.z = 0.725;
  const tip = new T.Mesh(new T.CylinderGeometry(0.0066, 0.0066, 0.012, 12), new T.MeshLambertMaterial({ color: 0x2c6fd6 }));
  tip.rotation.x = Math.PI / 2;
  tip.position.z = 0.006;
  const butt = new T.Mesh(new T.CylinderGeometry(0.0142, 0.0146, 0.35, 12), new T.MeshLambertMaterial({ color: 0x5a1022 })); // турняк кия — бордовый
  butt.rotation.x = Math.PI / 2;
  butt.position.z = 1.28;
  cue.add(stick, tip, butt);
  scene.add(cue);
  const lineMat = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 });
  const mkLine = () => {
    const m = new T.Mesh(new T.PlaneGeometry(0.004, 1), lineMat);
    m.rotation.x = -Math.PI / 2;
    scene.add(m);
    return m;
  };
  const aimLine = mkLine();
  const objLine = mkLine();
  const cueLine = mkLine();
  const bankLine = mkLine(); // отскок битка от борта — с учётом бокового винта
  cueLine.material = new T.MeshBasicMaterial({ color: 0x9ad0ff, transparent: true, opacity: 0.55 });
  const ghost = new T.Mesh(new T.RingGeometry(R - 0.003, R, 32), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
  ghost.rotation.x = -Math.PI / 2;
  scene.add(ghost);
  const bad = new T.Mesh(new T.RingGeometry(R + 0.004, R + 0.009, 32), new T.MeshBasicMaterial({ color: 0xff4d4d }));
  bad.rotation.x = -Math.PI / 2;
  scene.add(bad);

  // положить отрезок a→b (в координатах стола) на сукно
  function segment(mesh, ax, az, bx, bz) {
    const a = S(ax, az);
    const b = S(bx, bz);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    mesh.visible = len > 0.002;
    mesh.scale.y = Math.max(0.001, len);
    mesh.position.set((a.x + b.x) / 2, 0.0015, (a.z + b.z) / 2);
    // плоскость вытянута по своей Y; после поворота на −90° по X её Y смотрит в (−sinθ, 0, −cosθ) — это и есть a→b
    mesh.rotation.set(-Math.PI / 2, 0, Math.atan2(-(b.x - a.x), -(b.z - a.z)));
  }

  // ---------- DOM: сила, винт, доводка ----------
  const ui = document.createElement('div');
  ui.className = 'bl-ui';
  ui.innerHTML =
    // крупные кнопки под столом: точка удара, доводка прицела, поворот стола; сила — полосой на самом столе
    '<div class="bl-row2">' +
    '<div class="bl-spin" title="Sharning qayeriga urish"><div class="bl-spin-dot"></div></div>' +
    '<div class="bl-fine"><button type="button" data-d="-1" aria-label="Moʻljal chapga">◀</button><button type="button" data-d="1" aria-label="Moʻljal oʻngga">▶</button></div>' +
    '</div>';
  const POWER_HINT = 'Kuch';
  container.append(ui);
  // сила — вертикальная полоса у правого края стола, как в образцах владельца (23.12.2026): тянуть вниз, отпустить — удар
  const powerEl = document.createElement('div');
  powerEl.className = 'bl-power';
  powerEl.innerHTML = '<div class="bl-power-fill"></div><div class="bl-power-n"></div><div class="bl-power-arrow" aria-hidden="true"></div>';
  stageEl.append(powerEl);
  const fill = powerEl.querySelector('.bl-power-fill');
  const powerN = powerEl.querySelector('.bl-power-n');
  const spinEl = ui.querySelector('.bl-spin');
  const spinDot = ui.querySelector('.bl-spin-dot');
  powerN.textContent = POWER_HINT;

  const state = {
    pos: null, // [{n,x,z,in}] — что сейчас на столе
    targets: [],
    canShoot: false,
    inHand: null,
    angle: 0,
    power: 0,
    spin: 0,
    side: 0,
    anim: null,
    lastN: undefined,
    shooting: false,
    onDone: null,
    live: false, // ходит другой — показывать его кий
    watch: null, // его прицел: to — последний присланный, остальное — плавно догоняет
    sent: '', // какой свой прицел уже отправлен
  };
  const live = () => (state.pos ?? []).filter((b) => !b.in);
  const cueBall = () => state.pos?.find((b) => b.n === 0);

  // точка удара по битку: вверх-вниз — накат и оттяжка, влево-вправо — боковой винт; за край шара не выходит
  function setSpin(v, s = state.side) {
    const off = Math.hypot(v, s);
    const k = off > 1 ? 1 / off : 1;
    state.spin = v * k;
    state.side = s * k;
    spinDot.style.top = `${50 - state.spin * 38}%`;
    spinDot.style.left = `${50 + state.side * 38}%`;
  }
  setSpin(0, 0);
  spinEl.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    const r = spinEl.getBoundingClientRect();
    const set = (ev) => {
      const v = -((ev.clientY - r.top) / r.height - 0.5) * 2.6;
      const s = ((ev.clientX - r.left) / r.width - 0.5) * 2.6;
      // у самого центра — ровно центр: случайный боковой винт от неточного касания не нужен
      setSpin(Math.abs(v) < 0.15 ? 0 : v, Math.abs(s) < 0.15 ? 0 : s);
    };
    set(e);
    const mv = (ev) => set(ev);
    const up = () => (removeEventListener('pointermove', mv), removeEventListener('pointerup', up));
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
  });
  // кнопка с удержанием: шаг сразу, потом повтор; чем дольше держат — тем крупнее шаг
  const hold = (b, step) => {
    let timer = null;
    b.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const t0 = performance.now();
      step(1);
      clearInterval(timer);
      timer = setInterval(() => step(performance.now() - t0 > 700 ? 4 : 1), 60);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearInterval(timer));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  };
  for (const b of ui.querySelectorAll('.bl-fine button')) hold(b, (k) => (state.angle += Number(b.dataset.d) * 0.0025 * k));
  // вернуть вид от кия после поворота стола двумя пальцами: само — к следующему своему удару, сразу — двойным
  // нажатием на стол. Кнопок ↺ ⌂ ↻ больше нет (владелец, 23.12.2026)
  let backToCue = false;
  const resetView = () => {
    Object.assign(view3d, { yaw: 0, tilt: null, free: false });
    backToCue = false;
    if (!state.canShoot || state.anim) placeCamera(); // в свой ход камеру плавно подведёт cueCamera
  };
  // сила: тянуть вниз по полосе, отпустить — удар; вернуть палец наверх — отмена
  powerEl.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (!state.canShoot) return;
    const r = powerEl.getBoundingClientRect();
    const y0 = e.clientY;
    const set = (ev) => {
      // тянуть вниз — сильнее, вернуть палец назад — отмена. Ход пальца — до 220 точек и не дальше края экрана:
      // полная сила достижима, откуда бы ни начали; палец может уходить за полосу
      const reach = Math.max(70, Math.min(220, r.height * 0.85, innerHeight - 14 - y0));
      state.power = Math.max(0, Math.min(1, (ev.clientY - y0) / reach));
      fill.style.height = `${state.power * 100}%`;
      fill.style.background = `hsl(${120 - state.power * 120},85%,50%)`;
      powerEl.classList.toggle('drag', state.power > 0.01); // тянут — стрелка-подсказка не нужна
      powerN.textContent = state.power > 0.01 ? `${Math.round(state.power * 100)}%` : POWER_HINT;
    };
    const mv = (ev) => set(ev);
    const up = () => {
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      powerEl.classList.remove('drag');
      if (state.power > 0.02) shoot();
      state.power = 0;
      fill.style.height = '0%';
      powerN.textContent = POWER_HINT;
    };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });

  // палец на столе: точка на сукне
  const ray = new T.Raycaster();
  const plane = new T.Plane(new T.Vector3(0, 1, 0), -R);
  const hit = new T.Vector3();
  function tablePoint(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    return { x: -hit.z, z: hit.x };
  }
  const canPlace = (x, z) =>
    Math.abs(x) <= HX - R && Math.abs(z) <= HZ - R && !(state.inHand === 'kitchen' && x > HEAD_X) && live().every((b) => b.n === 0 || Math.hypot(b.x - x, b.z - z) >= 2 * R + 0.001);
  let drag = null;
  let turnX = 0;
  renderer.domElement.style.touchAction = 'none';
  // два пальца на столе (3D): вести вбок — поворот, вверх-вниз — наклон камеры. Масштаба нет (владелец, 24.12.2026)
  const touches = new Map();
  let twist = null;
  let angleBefore = 0;
  let tap = { t: -1e4, x: 0, y: 0, angle: 0 }; // прошлое нажатие — для двойного
  const centre = () => {
    let x = 0;
    let y = 0;
    for (const t of touches.values()) {
      x += t.x;
      y += t.y;
    }
    return { x: x / touches.size, y: y / touches.size };
  };
  renderer.domElement.addEventListener('pointerdown', (e) => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 1) {
      const near = Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 30;
      if (view3d.free && viewMode === '3d' && near && e.timeStamp - tap.t < 320) {
        // первое из двух нажатий успело навести кий на палец — возвращаем прицел, второе не наводит вовсе
        state.angle = tap.angle;
        drag = null;
        tap.t = -1e4;
        resetView();
        return e.stopImmediatePropagation();
      }
      angleBefore = state.angle;
      tap = { t: e.timeStamp, x: e.clientX, y: e.clientY, angle: state.angle };
    } else tap.t = -1e4; // два пальца — это поворот, не нажатие
    if (touches.size === 2 && viewMode === '3d') {
      // первый палец успел повернуть кий — возвращаем прицел
      state.angle = angleBefore;
      drag = null;
      view3d.free = true;
      twist = { ...centre(), yaw: view3d.yaw, tilt: view3d.shown };
    }
  });
  addEventListener('pointermove', (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!twist || touches.size < 2) return;
    const c = centre();
    view3d.yaw = twist.yaw - (c.x - twist.x) * 0.008;
    view3d.tilt = Math.max(0.12, Math.min(1.15, twist.tilt - (c.y - twist.y) * 0.005));
    placeCamera();
  });
  for (const ev of ['pointerup', 'pointercancel']) {
    addEventListener(ev, (e) => {
      touches.delete(e.pointerId);
      if (touches.size < 2) twist = null;
    });
  }
  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (!state.canShoot || touches.size > 1) return;
    const p = tablePoint(e);
    const c = cueBall();
    if (state.inHand && p && c && Math.hypot(p.x - c.x, p.z - c.z) < 0.09) drag = 'place';
    else if (eye.on) {
      // вид от кия: палец ведут вбок — прицел поворачивается следом, камера идёт за ним
      drag = 'turn';
      turnX = e.clientX;
      return;
    } else if (p) drag = 'aim';
    else return;
    move(p);
  });
  addEventListener('pointermove', (e) => {
    if (!drag || twist) return;
    if (drag === 'turn') {
      state.angle += (e.clientX - turnX) * 0.004;
      turnX = e.clientX;
      return;
    }
    const p = tablePoint(e);
    if (p) move(p);
  });
  addEventListener('pointerup', () => (drag = null));
  function move(p) {
    const c = cueBall();
    if (drag === 'place') {
      const x = Math.max(-HX + R, Math.min(state.inHand === 'kitchen' ? HEAD_X : HX - R, p.x));
      const z = Math.max(-HZ + R, Math.min(HZ - R, p.z));
      if (canPlace(x, z)) {
        c.x = x;
        c.z = z;
        c.in = false;
        place(0, x, z, false);
      }
    } else if (Math.hypot(p.x - c.x, p.z - c.z) > 0.02) {
      // игрок держит кий: палец — на кие позади битка, удар идёт от пальца через биток (владелец, 22.12.2026)
      state.angle = Math.atan2(c.z - p.z, c.x - p.x);
    }
  }

  function shoot() {
    backToCue = view3d.free;
    const c = cueBall();
    if (!state.canShoot || !c) return;
    state.canShoot = false;
    view3d.side = Math.cos(state.angle) < 0 ? Math.PI : 0; // смотреть остаёмся с той же стороны
    state.shooting = { t: 0, power: state.power };
    sound.cue(state.power);
    const body = { shot: { angle: state.angle, power: state.power, spin: state.spin, side: state.side } };
    if (state.inHand) body.cue = { x: c.x, z: c.z };
    setSpin(0, 0); // точка удара — снова в центр: винт выбирают на каждый удар заново (владелец, 24.12.2026)
    onShot(body); // сразу: пока кий бьёт на экране, ответ сервера уже в пути
  }

  // ---------- прицел вживую: свой — остальным, чужой — на стол ----------
  const watching = () => (state.live && !state.canShoot && !state.anim && !state.shooting && state.watch?.to.n === (state.lastN ?? 0) ? state.watch : null);
  function watch(to) {
    // новый удар — кий встаёт сразу, дальше поворачивается плавно
    if (state.watch?.to.n === to.n) state.watch.to = to;
    else state.watch = { ...to, to };
  }
  function liveAim(dt) {
    if (state.canShoot && !state.anim) {
      const c = cueBall();
      if (!c || !onAim) return;
      const round = (v) => Math.round(v * 1000) / 1000;
      const a = { angle: Math.round(state.angle * 1e4) / 1e4, power: Math.round(state.power * 100) / 100, side: round(state.side) };
      if (state.inHand) Object.assign(a, { x: round(c.x), z: round(c.z) });
      const key = `${state.lastN}|${Object.values(a).join()}`;
      if (key === state.sent) return;
      state.sent = key;
      onAim(a);
      return;
    }
    state.sent = '';
    const w = watching();
    if (!w) return;
    const k = 1 - Math.exp(-dt * 14);
    const d = w.to.angle - w.angle;
    w.angle += Math.atan2(Math.sin(d), Math.cos(d)) * k; // короткой стороной
    w.power += (w.to.power - w.power) * k;
    w.side = w.to.side;
    const c = cueBall();
    if (c && w.to.x !== undefined) {
      c.x += (w.to.x - c.x) * k;
      c.z += (w.to.z - c.z) * k;
      place(0, c.x, c.z, false);
    }
  }

  // ---------- прицел: первый шар на пути, «призрачный шар», куда пойдут оба ----------
  function guide() {
    // чужой кий: пока соперник целится — как свой, в миг удара — бьёт по битку там, где тот стоял
    const strike = state.anim?.t < 0 ? state.anim.strike : null;
    const aim = strike ?? watching() ?? state;
    const c = strike ?? cueBall();
    const show = !strike && (state.canShoot || aim !== state) && c && !c.in;
    for (const m of [aimLine, objLine, cueLine, bankLine, ghost, bad]) m.visible = false;
    cue.visible = Boolean(show || state.shooting || strike);
    if (!c || c.in) return;
    const ux = Math.cos(aim.angle);
    const uz = Math.sin(aim.angle);
    // кий: позади битка, отходит назад, пока тянут силу
    const pull = state.shooting ? Math.max(0, 0.02 + state.shooting.power * 0.25 - state.shooting.t * 3) : 0.02 + (strike ? -state.anim.t * 3 : aim.power * 0.25);
    const back = S(c.x - ux * (R + pull), c.z - uz * (R + pull));
    cue.position.set(back.x, R + 0.012, back.z);
    cue.rotation.set(0, Math.atan2(-uz, ux), 0); // локальная +z группы — назад от битка
    cue.rotateX(-0.08);
    if (!show) return;
    let best = Infinity;
    let target = null;
    for (const b of live()) {
      if (b.n === 0) continue;
      const fx = b.x - c.x;
      const fz = b.z - c.z;
      const along = fx * ux + fz * uz;
      if (along <= 0) continue;
      const perp2 = fx * fx + fz * fz - along * along;
      if (perp2 > 4 * R * R) continue;
      const t = along - Math.sqrt(4 * R * R - perp2);
      if (t < best) {
        best = t;
        target = b;
      }
    }
    // до борта
    const tx = ux > 0 ? (HX - R - c.x) / ux : ux < 0 ? (-HX + R - c.x) / ux : Infinity;
    const tz = uz > 0 ? (HZ - R - c.z) / uz : uz < 0 ? (-HZ + R - c.z) / uz : Infinity;
    const wall = Math.min(tx, tz);
    if (!target || best > wall) {
      const wx = c.x + ux * wall;
      const wz = c.z + uz * wall;
      segment(aimLine, c.x, c.z, wx, wz);
      // куда биток пойдёт от борта: те же числа, что у сервера (rail в src/games/billiards.js). Скорость к борту
      // берём примерно — после проскальзывания остаётся около 3/4, боковое вращение гаснет на 1 м/с за секунду
      const v0 = 0.3 + (aim.power || 0.5) * 6.7;
      const v = v0 * 0.75;
      let ws = 1.25 * v0 * aim.side;
      ws -= Math.sign(ws) * Math.min(Math.abs(ws), wall / v);
      let rx = ux * v;
      let rz = uz * v;
      if (tx <= tz) {
        rx = -rx * 0.75;
        rz = rz * 0.95 + 0.22 * ws * Math.sign(wx);
      } else {
        rz = -rz * 0.75;
        rx = rx * 0.95 - 0.22 * ws * Math.sign(wz);
      }
      const rl = Math.hypot(rx, rz);
      // в проёме лузы отскока нет
      const inMouth = (Math.abs(wx) > HX - 0.09 && Math.abs(wz) > HZ - 0.09) || (tz < tx && Math.abs(wx) < 0.06);
      if (rl > 0.01 && !inMouth) {
        let len = 0.45;
        // не рисуем за пределами стола
        if (rx > 0) len = Math.min(len, (HX - R - wx) / (rx / rl));
        if (rx < 0) len = Math.min(len, (-HX + R - wx) / (rx / rl));
        if (rz > 0) len = Math.min(len, (HZ - R - wz) / (rz / rl));
        if (rz < 0) len = Math.min(len, (-HZ + R - wz) / (rz / rl));
        if (len > 0.02) segment(bankLine, wx, wz, wx + (rx / rl) * len, wz + (rz / rl) * len);
      }
      return;
    }
    const gx = c.x + ux * best;
    const gz = c.z + uz * best;
    segment(aimLine, c.x, c.z, gx, gz);
    const g = S(gx, gz);
    ghost.position.set(g.x, 0.002, g.z);
    ghost.visible = true;
    if (!state.targets.includes(target.n)) {
      const t = S(target.x, target.z);
      bad.position.set(t.x, 0.002, t.z);
      bad.visible = true;
    }
    // прицельный шар уходит по линии центров, биток — по касательной
    const nx = (target.x - gx) / (2 * R);
    const nz = (target.z - gz) / (2 * R);
    const cut = ux * nx + uz * nz;
    // трение шара о шар — те же числа, что у сервера (src/games/billiards.js): на резке и от бокового винта
    // прицельный шар уводит в сторону от линии центров («отброс»), биток — в обратную
    const v0 = 0.3 + (aim.power || 0.5) * 6.7;
    const v = v0 * 0.75;
    let ws = 1.25 * v0 * aim.side;
    ws -= Math.sign(ws) * Math.min(Math.abs(ws), best / v);
    const px = -nz;
    const pz = nx;
    const j = 0.975 * v * cut;
    const slide = v * (ux * px + uz * pz) - ws;
    const jt = Math.sign(slide) * Math.min(0.06 * j, Math.abs(slide) / 7);
    const ox = j * nx + jt * px;
    const oz = j * nz + jt * pz;
    const ol = Math.hypot(ox, oz) || 1;
    const len = 0.12 + cut * 0.35;
    segment(objLine, target.x, target.z, target.x + (ox / ol) * len, target.z + (oz / ol) * len);
    const tx2 = v * ux - j * nx - jt * px;
    const tz2 = v * uz - j * nz - jt * pz;
    const tl = Math.hypot(tx2, tz2) / v;
    if (tl > 0.05) segment(cueLine, gx, gz, gx + (tx2 / v / tl) * 0.18 * tl, gz + (tz2 / v / tl) * 0.18 * tl);
  }

  // ---------- камера: над столом, чуть со стороны игрока ----------
  function fitCamera() {
    // 2D: шары рисуются в 1,25 раза крупнее (владелец: «шары больше в 2D»); физика та же — у сервера R не меняется
    const bs = viewMode === '2d' ? 1.25 : 1;
    for (const m of balls) {
      m.scale.setScalar(bs);
      m.position.y = R * bs;
    }
    ghost.scale.setScalar(bs);
    // кий в 2D — тонкий, насколько ещё виден на телефоне (владелец: «как можно тоньше»)
    const ct = 0.4; // в обоих видах
    cue.scale.set(ct, ct, 1);
    bad.scale.setScalar(bs);
    // Расстояние камеры — минимальное, при котором все углы стола с бортами (и лузами) в кадре.
    // 2D: рамка выше (класс bl-2d), поля вокруг сукна с бортами — минимальные: стол как можно шире
    container.classList.toggle('bl-2d', viewMode === '2d');
    renderer.setSize(width(), height()); // высота рамки зависит от вида
    camera.aspect = width() / height();
    placeCamera();
  }
  // Поворот стола в 3D (владелец, 22.12.2026): yaw — вокруг стола, tiltUser — наклон камеры (null — сам по экрану).
  // Камера каждый раз встаёт на минимальное расстояние, с которого видна вся рама.
  function placeCamera() {
    eye.blend = null;
    const flat = viewMode === '2d';
    const yaw = flat ? 0 : view3d.yaw + view3d.side;
    const cy = Math.abs(Math.cos(yaw));
    const sy = Math.abs(Math.sin(yaw));
    const ex = FRAME_W / 2 + (flat ? 0.004 : 0.01);
    const ez = FRAME_L / 2 + (flat ? 0.006 : 0.012);
    const corners = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) corners.push(new T.Vector3(sx * ex, 0.05, sz * ez));
    const span = ez * cy + ex * sy; // полудлина стола вдоль взгляда
    camera.fov = flat ? 8 : VISITOR.fov; // 2D — узкий угол издалека, как плоская схема
    const tilt = flat ? 0 : (view3d.tilt ?? VISITOR.tilt);
    view3d.shown = tilt;
    const hx = Math.sin(yaw);
    const hz = Math.cos(yaw);
    if (!flat && view3d.free && view3d.base) {
      // свободный вид: вращение вокруг стола на одном расстоянии — без подгонки, иначе стол «дышит» при повороте
      const b = view3d.base;
      const t = view3d.tilt ?? b.tilt;
      const d = b.d;
      view3d.shown = t;
      camera.position.set(hx * (b.tz + d * Math.sin(t)), d * Math.cos(t), hz * (b.tz + d * Math.sin(t)));
      camera.lookAt(hx * b.tz, 0, hz * b.tz);
      view3d.look = new T.Vector3(hx * b.tz, 0, hz * b.tz);
      camera.updateProjectionMatrix();
      return;
    }
    // стол во весь экран: сверху и снизу поверх сцены лежат полосы (статус, счёт, кнопки) — стол встаёт между ними;
    // их высота задана в CSS переменными --bl-top и --bl-bottom
    const css = getComputedStyle(container);
    const yTop = 0.98 - (2 * (parseFloat(css.getPropertyValue('--bl-top')) || 0)) / height();
    const yBot = -0.98 + (2 * (parseFloat(css.getPropertyValue('--bl-bottom')) || 0)) / height();
    let tz = 0; // куда смотрит камера вдоль взгляда — подбирается, чтобы поля сверху и снизу были равны
    const fits = (d) => {
      camera.position.set(hx * (tz + d * Math.sin(tilt)), d * Math.cos(tilt), hz * (tz + d * Math.sin(tilt)));
      camera.lookAt(hx * tz, 0, hz * tz);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      return corners.every((c) => {
        const p = c.clone().project(camera);
        return Math.abs(p.x) <= 0.98 && p.y <= yTop && p.y >= yBot && p.z < 1;
      });
    };
    let hi = 100;
    for (let round = 0; round < 5; round++) {
      let lo = 0.5;
      hi = 100;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) hi = mid;
        else lo = mid;
      }
      fits(hi);
      const ys = corners.map((c) => c.clone().project(camera).y);
      const mid = (Math.max(...ys) + Math.min(...ys)) / 2 - (yTop + yBot) / 2;
      if (Math.abs(mid) < 0.01) break;
      tz -= mid * span * 0.6; // стол ниже центра кадра (mid < 0) — смотреть ближе к игроку
    }
    if (!flat) view3d.base = { d: hi, tz, tilt };
    view3d.look = new T.Vector3(hx * tz, 0, hz * tz);
  }

  // ---------- вид от кия (владелец, 23.12.2026: «3D — как на картинке») ----------
  // Пока игрок целится, камера стоит низко позади битка и смотрит вдоль удара; палец влево-вправо поворачивает
  // прицел, и взгляд идёт за ним. После удара и в чужой ход камера плавно уходит на общий вид стола. Повернул
  // стол сам (два пальца) — вид свободный, возвращает его resetView().
  function cueCamera(dt) {
    const c = cueBall();
    if (backToCue && state.canShoot && !state.anim && !state.shooting) resetView();
    if (viewMode === '3d' && !view3d.free && state.canShoot && !state.anim && c && !c.in) {
      if (drag === 'place' && eye.on) return; // биток несут рукой — камера ждёт, иначе точка под пальцем уезжает
      const b = S(c.x, c.z);
      const fx = Math.sin(state.angle);
      const fz = -Math.cos(state.angle);
      if (!eye.on) {
        eye.on = true;
        eye.blend = null;
        eye.t = 0;
        eye.pos.copy(camera.position);
        // откуда камера смотрит на самом деле: прошлый переход мог не кончиться — иначе взгляд дёрнется
        const far = camera.position.distanceTo(view3d.look ?? b);
        eye.look.set(0, 0, -1).applyQuaternion(camera.quaternion).multiplyScalar(far).add(camera.position);
      }
      // к кию камера трогается мягко и разгоняется за полторы секунды, дальше идёт за прицелом без отставания
      eye.t += dt;
      const k = 1 - Math.exp(-dt * (1.2 + 7.8 * Math.min(1, eye.t / 1.5) ** 2));
      eye.pos.lerp(new T.Vector3(b.x - fx * 0.85, 0.62, b.z - fz * 0.85), k);
      eye.look.lerp(new T.Vector3(b.x + fx * 0.42, 0, b.z + fz * 0.42), k);
      camera.fov += (50 - camera.fov) * k;
      camera.position.copy(eye.pos);
      camera.lookAt(eye.look);
      camera.updateProjectionMatrix();
      return;
    }
    if (eye.on) {
      eye.on = false;
      if (viewMode === '3d') {
        const from = { pos: camera.position.clone(), turn: camera.quaternion.clone(), fov: camera.fov };
        placeCamera();
        eye.blend = { t: 0, from, to: { pos: camera.position.clone(), turn: camera.quaternion.clone(), fov: camera.fov } };
      }
    }
    if (eye.blend) {
      const { from, to } = eye.blend;
      eye.blend.t = Math.min(1, eye.blend.t + dt / 2.2); // 2,2 с: плавно, без рывка (владелец, 24.12.2026)
      const t = eye.blend.t;
      const e = t * t * t * (t * (6 * t - 15) + 10); // мягкий старт и мягкая остановка
      camera.position.copy(from.pos).lerp(to.pos, e);
      // между готовыми поворотами, а не lookAt: над столом камера смотрит отвесно, «верх» там не определён, и от
      // ошибки округления стол вставал перевёрнутым на 180°
      camera.quaternion.slerpQuaternions(from.turn, to.turn, e);
      camera.fov = from.fov + (to.fov - from.fov) * e;
      camera.updateProjectionMatrix();
      if (t >= 1) eye.blend = null;
    }
  }
  fitCamera();

  // ---------- проигрывание удара ----------
  function setAll(list) {
    for (let n = 0; n < 16; n++) {
      const b = list.find((q) => q.n === n);
      place(n, b && !b.in ? b.x : null, b?.z, false);
    }
  }
  function frameAt(frames, i) {
    return frames[Math.min(frames.length - 1, i)];
  }
  function playStep(dt) {
    const a = state.anim;
    a.t += dt;
    if (a.t < 0) return; // кий соперника ещё идёт к битку
    if (a.knock) sound.cue(a.knock); // удар соперника или бота — свой уже прозвучал
    a.knock = 0;
    const f = a.t * FPS;
    const i = Math.floor(f);
    const k = f - i;
    const A = frameAt(a.frames, i);
    const B = frameAt(a.frames, i + 1);
    for (let n = 0; n < 16; n++) {
      const ax = A[2 * n];
      if (ax === OUT) {
        if (balls[n].visible && a.seen[n] && !a.last.sounds) sound.pocket();
        // шар не исчезает, а скатывается в лузу: к её центру и вниз
        if (a.seen[n] && balls[n].visible) {
          const m = balls[n];
          let best = pocketPts[0];
          for (const p of pocketPts) if (Math.hypot(p.x - m.position.x, p.z - m.position.z) < Math.hypot(best.x - m.position.x, best.z - m.position.z)) best = p;
          a.sink[n] = { t: 0, x: m.position.x, z: m.position.z, px: best.x, pz: best.z };
        }
        a.seen[n] = false;
        const s = a.sink[n];
        if (s) {
          s.t += dt;
          const q = Math.min(1, s.t / 0.32);
          const m = balls[n];
          const to = Math.min(1, q * 1.8); // сначала докатывается до середины лузы, дальше падает на дно стакана
          const fall = Math.max(0, q - 0.25) / 0.75;
          m.position.set(s.x + (s.px - s.x) * to, R * m.scale.x - (CUP - 0.01) * fall * fall, s.z + (s.pz - s.z) * to);
          if (q >= 1) {
            m.visible = false;
            a.sink[n] = null;
          }
        } else place(n, null);
        continue;
      }
      a.seen[n] = true;
      const bx = B[2 * n] === OUT ? ax : B[2 * n];
      const bz = B[2 * n] === OUT ? A[2 * n + 1] : B[2 * n + 1];
      place(n, (ax + (bx - ax) * k) / 1000, (A[2 * n + 1] + (bz - A[2 * n + 1]) * k) / 1000);
    }
    // звуки удара: сервер записал, на каком кадре что стукнуло. За кадр — не больше 4 стуков, остальное
    // разносим на несколько миллисекунд, чтобы разбой звучал россыпью, а не одним щелчком
    if (i !== a.i) {
      if (a.last.sounds) {
        const now = a.last.sounds.filter(([fr]) => fr > a.i && fr <= i);
        now.sort((p, q) => q[2] - p[2]);
        if (a.crash === undefined && isCrash(a.last.sounds, a.i, i) && sound.crash(now.find(([, kind]) => kind === 0)[2] / 100)) a.crash = i;
        // пока звучит запись разбивки, её шары уже слышны — свои стуки тише
        const vol = a.crash !== undefined && i - a.crash < FPS * 0.7 ? 0.25 : 1;
        now.slice(0, 6).forEach(([, kind, v], k) => {
          const delay = k * 0.006 + Math.random() * 0.004;
          if (kind === 0) sound.ball(v / 100, delay, vol);
          else if (kind === 1) sound.rail(v / 100, delay);
          else sound.pocket(delay);
        });
      } else if (i < a.frames.length - 1) sounds(a.frames, i);
      a.i = i;
    }
    if (i >= a.frames.length - 1) {
      state.anim = null;
      const done = state.onDone;
      state.onDone = null;
      setAll(state.pos);
      done?.(a.last);
    }
  }
  function sounds(frames, i) {
    if (i < 1) return;
    const P = frames[i - 1];
    const C = frames[i];
    const N = frames[i + 1];
    const vel = (F, G, n) => [(G[2 * n] - F[2 * n]) / 1000 * FPS, (G[2 * n + 1] - F[2 * n + 1]) / 1000 * FPS];
    let ballHit = 0;
    let railHit = 0;
    for (let n = 0; n < 16; n++) {
      if (C[2 * n] === OUT || N[2 * n] === OUT || P[2 * n] === OUT) continue;
      const [vx0, vz0] = vel(P, C, n);
      const [vx1, vz1] = vel(C, N, n);
      const dv = Math.hypot(vx1 - vx0, vz1 - vz0);
      if (dv < 0.25) continue;
      const x = C[2 * n] / 1000;
      const z = C[2 * n + 1] / 1000;
      const nearRail = Math.abs(x) > HX - R - 0.05 || Math.abs(z) > HZ - R - 0.05;
      if (nearRail && (Math.sign(vx1) !== Math.sign(vx0) || Math.sign(vz1) !== Math.sign(vz0))) railHit = Math.max(railHit, dv);
      else ballHit = Math.max(ballHit, dv);
    }
    if (ballHit) sound.ball(ballHit);
    if (railHit) sound.rail(railHit);
  }

  /** Новое состояние. Вернёт true, если начался показ удара; onDone(last) — когда он кончится. */
  function update({ balls: list, last, canShoot, inHand, targets, live: theirs }, onDone) {
    const seen = watching();
    const from = cueBall();
    state.targets = targets ?? [];
    state.inHand = inHand;
    const first = state.lastN === undefined;
    const fresh = last && last.n !== state.lastN;
    state.lastN = last ? last.n : null;
    state.live = Boolean(theirs);
    state.pos = structuredClone(list);
    if (!first && fresh) {
      // прицел соперника был на экране — его кий доходит до битка (до 0,08 с), потом едут шары
      const strike = seen && from ? { x: from.x, z: from.z, angle: last.angle ?? seen.angle, power: last.power } : null;
      state.anim = { frames: last.frames, t: strike ? (-last.power * 0.25) / 3 : 0, i: -1, last, strike, knock: state.shooting ? 0 : last.power, seen: Array(16).fill(true), sink: [] };
      state.onDone = onDone;
      state.shooting = false;
      state.canShoot = false;
      return true;
    }
    if (!state.anim) {
      setAll(state.pos);
      // биток в руке ещё на столе не стоит (упал в лузу) — ставим в дом
      const c = cueBall();
      if (c && inHand && canShoot && !canPlace(c.x, c.z)) {
        for (let dz = 0; dz < 0.6; dz += 0.03) {
          if (canPlace(HEAD_X - 0.15, dz)) {
            c.x = HEAD_X - 0.15;
            c.z = dz;
            break;
          }
        }
        c.in = false;
        place(0, c.x, c.z, false);
      }
      if (canShoot && !state.canShoot) {
        // кий — на ближайший «свой» шар
        const own = live().filter((b) => state.targets.includes(b.n));
        if (c && own.length) {
          own.sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z));
          state.angle = Math.atan2(own[0].z - c.z, own[0].x - c.x);
        }
      }
      state.canShoot = Boolean(canShoot);
      if (!canShoot) state.shooting = false;
    }
    ui.classList.toggle('on', state.canShoot);
    return false;
  }

  let alive = true;
  let prev = performance.now();
  function frame(now) {
    if (!alive) return;
    const raw = (now - prev) / 1000;
    const dt = Math.min(0.05, raw);
    prev = now;
    if (state.shooting) state.shooting.t += dt;
    cueCamera(Math.min(0.25, raw)); // по настоящим часам: на слабом телефоне камера не должна тянуться дольше
    // удар идёт по настоящим часам: свернули приложение или кадры редкие — показ не отстаёт от соперника
    if (state.anim) playStep(Math.min(1, raw));
    liveAim(dt);
    guide();
    shine();
    ui.classList.toggle('on', state.canShoot);
    powerEl.classList.toggle('off', !state.canShoot);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function resize() {
    renderer.setSize(width(), height());
    camera.aspect = width() / height();
    camera.updateProjectionMatrix();
    fitCamera();
  }
  addEventListener('resize', resize);

  return {
    update,
    watch,
    resize,
    busy: () => Boolean(state.anim),
    get view() {
      return viewMode;
    },
    setView(m) {
      viewMode = m === '2d' ? '2d' : '3d';
      localStorage.setItem('billiardsView', viewMode);
      fitCamera();
    },
    sound,
    setBackground() {}, // фон королевский и от темы Telegram не зависит
    destroy() {
      alive = false;
      removeEventListener('resize', resize);
      renderer.dispose();
      container.replaceChildren();
    },
  };
}
