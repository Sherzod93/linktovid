// Стук бильярдных шаров: короткий, громкий удар ярче слабого, отдельной «ноты» нет.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bell, clack, CUTS, cueHit, cut, isCrash, room, thud } from '../public/billiard-sound.js';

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

test('запись: каждый кусок начинается с удара, края плавные', () => {
  const wav = fs.readFileSync(new URL('../public/vendor/billiard-hit.wav', import.meta.url));
  assert.equal(wav.readUInt32LE(24), 44100);
  const at = wav.indexOf('data') + 8;
  const data = Float32Array.from({ length: (wav.length - at) / 2 }, (_, i) => wav.readInt16LE(at + i * 2) / 32768);
  for (const [name, c] of Object.entries(CUTS)) {
    const x = cut(data, 44100, c);
    const peakAt = x.findIndex((v) => Math.abs(v) > 0.5) / 44.1;
    assert.ok(peakAt < 6, `${name}: удар через ${peakAt} мс — было бы заметное опоздание`);
    assert.equal(Math.abs(x[0]), 0);
    assert.ok(Math.abs(x.at(-1)) < 0.001, `${name}: обрывается щелчком`);
  }
});

test('разбивка — сильный удар и россыпь; обычный удар — нет', () => {
  const rack = [[10, 0, 700], ...Array.from({ length: 9 }, (_, i) => [10 + (i % 5), 0, 150])];
  assert.equal(isCrash(rack, 9, 10), true);
  assert.equal(isCrash(rack, 3, 4), false, 'ещё не докатился');
  assert.equal(isCrash([[10, 0, 700], [12, 0, 100], [13, 1, 300]], 9, 10), false);
  assert.equal(isCrash(rack.map(([f, k, v]) => [f, k, v / 5]), 9, 10), false, 'слабый толчок пирамиды');
});

test('луза — большой колокол: звенит низко, долго и ясно, начинается сразу, кончается без щелчка', () => {
  const x = bell(RATE);
  const e = (a) => a.reduce((s, v) => s + v * v, 0);
  assert.ok(Math.abs(x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) - 1) < 1e-6);
  assert.ok(e(x.slice(RATE * 0.3)) / e(x) > 0.1, 'звон, а не стук');
  assert.ok(e(x.slice(0, RATE * 0.02)) > 0, 'без задержки');
  assert.ok(Math.abs(x.at(-1)) < 0.001);
  assert.ok(power(x, 415) > 20 * power(x, 150), 'не глухой удар');
  assert.ok(power(x, 415) > power(x, 1660), 'низкий — колокол большой');
  assert.ok(power(x, 830) > 0.05 * power(x, 415), 'есть призвук для динамика телефона');
});

test('борт — бас: выше 500 Гц почти ничего, но телефону слышно', () => {
  for (const [name, x] of [['борт слабо', thud(RATE, 0.1, seeded(4))], ['борт сильно', thud(RATE, 1, seeded(4))]]) {
    const sp = Array.from({ length: 200 }, (_, i) => [30 + i * 20, power(x, 30 + i * 20)]);
    const share = (a, b) => sp.filter(([f]) => f >= a && f < b).reduce((s, [, p]) => s + p, 0) / sp.reduce((s, [, p]) => s + p, 0);
    assert.ok(share(500, 9999) < 0.03, `${name}: верха ${share(500, 9999)}`);
    assert.ok(share(200, 500) > 0.03, `${name}: в телефоне ${share(200, 500)}`);
    assert.ok(Math.abs(x.at(-1)) < 0.005, name);
  }
});
