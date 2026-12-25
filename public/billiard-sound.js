// Стук бильярдных шаров — расчёт волны, без файлов и без браузера (поэтому проверяется тестом).
// Стук — не нота: импульс касания в доли миллисекунды, несколько быстро гаснущих призвуков и
// глухой отклик плиты. Чем сильнее удар, тем короче касание и ярче звук.

/**
 * Волна удара: импульс касания длиной w, призвуки modes [Гц, доля, затухание с] и шум касания. Пик — 1.
 * Отношения частот не кратные — иначе слышится нота.
 */
function strike(rate, rnd, { sec, w, modes, noise, noiseSec }) {
  const out = new Float32Array(Math.round(rate * sec));
  const shift = 0.94 + rnd() * 0.12; // каждый удар чуть свой
  const set = modes.map(([f, a, d]) => [2 * Math.PI * f * shift, a * (0.8 + rnd() * 0.4), d, rnd() * 0.6]);
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const u = (t - 3 * w) / w;
    let s = -u * Math.exp(0.5 - (u * u) / 2) * 1.1; // давление от рывка шара — производная колокола
    const m = t - 2 * w;
    if (m > 0) {
      for (const [f, a, d, ph] of set) s += a * Math.exp(-m / d) * Math.sin(f * m + ph);
      s += noise * Math.exp(-m / noiseSec) * (rnd() * 2 - 1);
    }
    out[i] = s;
    peak = Math.max(peak, Math.abs(s));
  }
  for (let i = 0; i < out.length; i++) out[i] /= peak;
  return out;
}

/**
 * Шар о шар: rate — частота, hard 0…1 — сила, rnd — случайные числа. Звук камня о камень (владелец, 24.12.2026):
 * плотный треск почти без призвуков, с шероховатым шумом; через миллисекунду — второе касание, камни не гладкие.
 */
export function clack(rate, hard, rnd = Math.random) {
  const one = strike(rate, rnd, {
    sec: 0.11,
    w: 0.00022 - hard * 0.0001,
    modes: [
      [290, 0.3, 0.007], // тяжесть: низ слышен в наушниках,
      [540, 0.4, 0.0048], // а эти два — и в динамике телефона
      [870, 0.44, 0.0039],
      [1690, 0.48, 0.0032],
      [2810, 0.36 + hard * 0.24, 0.0022],
      [4470, 0.2 + hard * 0.2, 0.0014],
    ],
    noise: 0.4 + hard * 0.35,
    noiseSec: 0.0018,
  });
  const gap = Math.round(rate * (0.0009 + rnd() * 0.0012));
  const again = 0.22 + rnd() * 0.16;
  let peak = 0;
  for (let k = one.length - 1; k >= 0; k--) {
    if (k >= gap) one[k] += one[k - gap] * again;
    peak = Math.max(peak, Math.abs(one[k]));
  }
  return one.map((v) => v / peak);
}

/** Удар кия: кожаная наклейка мягче шара — касание дольше, звук мягче, следом коротко отзывается дерево кия. */
export const cueHit = (rate, hard, rnd = Math.random) =>
  strike(rate, rnd, {
    sec: 0.12,
    w: 0.00036 - hard * 0.00014,
    modes: [
      [235, 0.16, 0.014],
      [610, 0.36, 0.009],
      [985, 0.4, 0.0065],
      [1730, 0.3 + hard * 0.16, 0.004],
      [2870, 0.1 + hard * 0.17, 0.0024],
    ],
    noise: 0.12 + hard * 0.16,
    noiseSec: 0.0022, // шорох мела и кожи
  });

/**
 * Шар о борт: басовитый «бум» стола без верха (владелец, 24.12.2026). Основа — 70–180 Гц для наушников, 265 и 390 Гц
 * держат удар слышным в динамике телефона.
 */
export const thud = (rate, hard, rnd = Math.random) =>
  strike(rate, rnd, {
    sec: 0.3,
    w: 0.0021 - hard * 0.0006,
    modes: [
      [72, 0.8, 0.05],
      [116, 1, 0.04],
      [178, 0.85, 0.03],
      [265, 0.75, 0.022],
      [390, 0.3 + hard * 0.15, 0.013],
    ],
    noise: 0,
    noiseSec: 1,
  });

/**
 * Шар в лузу: звон большого колокола (владелец, 25.12.2026). Призвуки как у настоящего колокола — не кратные основе,
 * верхние гаснут раньше; пары чуть расстроены, отсюда живое дрожание звука.
 */
export function bell(rate) {
  const out = new Float32Array(Math.round(rate * 3));
  const base = 415; // низкий, но верхние призвуки держат звон слышным и в динамике телефона
  const parts = [
    [0.5, 0.6, 1], // гул — по нему и слышно, что колокол большой
    [1, 1, 0.75],
    [1.003, 0.5, 0.7],
    [1.19, 0.55, 0.55],
    [1.5, 0.3, 0.4],
    [2, 0.8, 0.45],
    [2.005, 0.4, 0.42],
    [2.74, 0.4, 0.25],
    [4.07, 0.28, 0.13],
    [5.4, 0.18, 0.07],
    [7.1, 0.12, 0.035], // удар языка
  ];
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    for (const [k, a, d] of parts) out[i] += a * Math.exp(-t / d) * Math.sin(2 * Math.PI * base * k * t);
    out[i] *= Math.min(1, t / 0.0012) * Math.min(1, (out.length - 1 - i) / (rate * 0.4));
    peak = Math.max(peak, Math.abs(out[i]));
  }
  return out.map((v) => v / peak);
}

/** Отзвук зала: затухающий шум, глуше к концу. */
export function room(rate, sec = 0.45, rnd = Math.random) {
  const out = new Float32Array(Math.round(rate * sec));
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    const k = i / out.length;
    low += (rnd() * 2 - 1 - low) * (0.45 - 0.35 * k);
    out[i] = i < rate * 0.006 ? 0 : low * Math.exp(-6 * k);
  }
  return out;
}

// ---------- запись настоящей партии (владелец, 24.12.2026): vendor/billiard-hit.wav, 44,1 кГц ----------
// Одна разбивка: удар кия, треск пирамиды, в конце — одиночный стук шара. [начало мс, длина мс, затухание мс]
export const CUTS = {
  cue: [10.1, 78, 30],
  crack: [89.6, 110, 14], // начало треска: дальше в записи уже другие шары, поэтому гасим быстро
  crackLong: [89.6, 140, 24],
  click: [765.8, 60, 14],
  crash: [89.6, 1050, 0], // вся разбивка, без затухания
};

/** Кусок записи: с плавными краями, пик 1. */
export function cut(data, rate, [from, len, fade]) {
  const start = Math.round((from * rate) / 1000);
  const out = Float32Array.from(data.subarray(start, start + Math.round((len * rate) / 1000)));
  const rise = rate * 0.0004;
  const tail = out.length * 0.2;
  let peak = 1e-9;
  for (let i = 0; i < out.length; i++) {
    out[i] *= Math.min(1, i / rise) * Math.min(1, (out.length - 1 - i) / tail) * (fade ? Math.exp((-i / rate) * (1000 / fade)) : 1);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  return out.map((v) => v / peak);
}

/**
 * Разбита ли пирамида: сильный удар, за которым на ближайших кадрах сразу россыпь стуков.
 * sounds — [кадр, вид, см/с] от сервера, вид 0 — шар о шар; from…to — кадры, которые показываются сейчас.
 */
export function isCrash(sounds, from, to) {
  const near = sounds.filter(([fr, kind]) => kind === 0 && fr > from && fr <= to + 5);
  return near.length >= 8 && near.some(([fr, , v]) => fr <= to && v >= 250);
}
