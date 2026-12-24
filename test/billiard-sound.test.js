// Стук бильярдных шаров: короткий, громкий удар ярче слабого, отдельной «ноты» нет.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clack, cueHit, room } from '../public/billiard-sound.js';

const RATE = 48000;
const seeded = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
const power = (x, f) => {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos((2 * Math.PI * f * i) / RATE);
    im += x[i] * Math.sin((2 * Math.PI * f * i) / RATE);
  }
  return re * re + im * im;
};
const spectrum = (x) => Array.from({ length: 100 }, (_, i) => [200 + i * 100, power(x, 200 + i * 100)]);
const centre = (sp) => sp.reduce((s, [f, p]) => s + f * p, 0) / sp.reduce((s, [, p]) => s + p, 0);

test('стук короткий: 95 % энергии — в первых 25 мс, пик 1', () => {
  for (const hard of [0.1, 0.5, 1]) {
    const x = clack(RATE, hard, seeded(7));
    const e = (a) => a.reduce((s, v) => s + v * v, 0);
    assert.ok(e(x.slice(0, RATE * 0.025)) / e(x) > 0.95);
    assert.ok(Math.abs(Math.max(...x.map(Math.abs)) - 1) < 1e-6);
    assert.ok(Math.abs(x.at(-1)) < 0.001, 'в конце тишина — без щелчка обрыва');
  }
});

test('сильный удар ярче слабого, и ни одна частота не забирает звук себе', () => {
  const [soft, loud] = [0.1, 1].map((h) => spectrum(clack(RATE, h, seeded(3))));
  assert.ok(centre(loud) > centre(soft) * 1.15, `${centre(soft)} → ${centre(loud)}`);
  for (const sp of [soft, loud]) assert.ok(Math.max(...sp.map(([, p]) => p)) / sp.reduce((s, [, p]) => s + p, 0) < 0.35); // у самого первого звука было 0,61 — писк
});

test('удар кия глуше стука шаров, короткий и без ноты', () => {
  for (const hard of [0.1, 0.5, 1]) {
    const cue = cueHit(RATE, hard, seeded(9));
    const sp = spectrum(cue);
    assert.ok(centre(sp) < centre(spectrum(clack(RATE, hard, seeded(9)))) * 0.8, `сила ${hard}`);
    assert.ok(Math.max(...sp.map(([, p]) => p)) / sp.reduce((s, [, p]) => s + p, 0) < 0.35);
    assert.ok(Math.abs(cue.at(-1)) < 0.001);
  }
});

test('отзвук зала затухает', () => {
  const r = room(RATE, 0.45, seeded(5));
  const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  assert.ok(rms(r.slice(-2000)) < rms(r.slice(500, 2500)) * 0.05);
});
