// Стук бильярдных шаров — расчёт волны, без файлов и без браузера (поэтому проверяется тестом).
// Настоящий стук фенола — не нота: импульс касания в доли миллисекунды, несколько быстро гаснущих призвуков и
// глухой отклик плиты. Чем сильнее удар, тем короче касание и ярче звук.

/** Один стук: rate — частота, hard 0…1 — сила, rnd — случайные числа. Пик волны — 1. */
export function clack(rate, hard, rnd = Math.random) {
  const out = new Float32Array(Math.round(rate * 0.07));
  const w = 0.00022 - hard * 0.00012; // длительность касания, с
  const shift = 0.94 + rnd() * 0.12; // шары не близнецы: каждый стук чуть свой
  // [Гц, доля, затухание с]: отношения не кратные — иначе слышится нота
  const modes = [
    [1370, 0.3, 0.0034],
    [2290, 0.44 + hard * 0.1, 0.0027],
    [3710, 0.3 + hard * 0.32, 0.0021],
    [5630, 0.1 + hard * 0.35, 0.0015],
  ].map(([f, a, d]) => [2 * Math.PI * f * shift, a * (0.8 + rnd() * 0.4), d, rnd() * 0.6]);
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    const u = (t - 3 * w) / w;
    let s = -u * Math.exp(0.5 - (u * u) / 2) * 1.1; // давление от рывка шара — производная колокола
    const m = t - 2 * w;
    if (m > 0) {
      for (const [f, a, d, ph] of modes) s += a * Math.exp(-m / d) * Math.sin(f * m + ph);
      s += 0.17 * Math.exp(-m / 0.008) * Math.sin(2 * Math.PI * 430 * shift * m); // плита под сукном
      s += (0.1 + hard * 0.25) * Math.exp(-m / 0.0011) * (rnd() * 2 - 1);
    }
    out[i] = s;
    peak = Math.max(peak, Math.abs(s));
  }
  for (let i = 0; i < out.length; i++) out[i] /= peak;
  return out;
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
