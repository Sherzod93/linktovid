// Стук бильярдных шаров — расчёт волны, без файлов и без браузера (поэтому проверяется тестом).
// Настоящий стук фенола — не нота: импульс касания в доли миллисекунды, несколько быстро гаснущих призвуков и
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

/** Один стук: rate — частота, hard 0…1 — сила, rnd — случайные числа. Пик волны — 1. */
export const clack = (rate, hard, rnd = Math.random) =>
  strike(rate, rnd, {
    sec: 0.07,
    w: 0.00022 - hard * 0.00012, // фенол о фенол — доли миллисекунды
    modes: [
      [430, 0.17, 0.008], // плита под сукном
      [1370, 0.3, 0.0034],
      [2290, 0.44 + hard * 0.1, 0.0027],
      [3710, 0.3 + hard * 0.32, 0.0021],
      [5630, 0.1 + hard * 0.35, 0.0015],
    ],
    noise: 0.1 + hard * 0.25,
    noiseSec: 0.0011,
  });

/** Удар кия: кожаная наклейка мягче шара — касание дольше, звук ниже, следом коротко отзывается дерево кия. */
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
