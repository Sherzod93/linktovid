// Сжатие видео под лимит Telegram: расчёт битрейта и настоящий прогон ffmpeg на выдуманном ролике.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { parseDuration, shrink, shrinkPlan } from '../src/shrink.js';

test('битрейт: файл вместе со звуком укладывается в лимит при любой длине', () => {
  for (const sec of [30, 177, 600, 1200]) {
    const p = shrinkPlan(sec, 50);
    assert.ok(((p.kbps + 96) * 1000 * sec) / 8 / 1024 / 1024 < 50, `${sec} с`);
  }
  assert.equal(shrinkPlan(177, 50).small, false, 'ролик 3 минуты остаётся 720p');
  assert.equal(shrinkPlan(600, 50).small, true, 'длинный — 480p');
  assert.equal(shrinkPlan(7200, 50), null, 'два часа в 50 МБ не влезут');
  assert.equal(shrinkPlan(0, 50), null);
});

test('длительность из вывода ffmpeg', () => {
  assert.equal(parseDuration('  Duration: 00:02:57.12, start: 0.0'), 177.12);
  assert.equal(parseDuration('нет'), 0);
});

test('видео больше лимита сжимается до лимита', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrink-'));
  try {
    const src = path.join(dir, 'v.mp4');
    execFileSync(ffmpegPath, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=25:duration=8', '-f', 'lavfi', '-i', 'sine=duration=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '6000k', '-minrate', '6000k', '-maxrate', '6000k', '-bufsize', '6000k', '-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', src]);
    assert.ok(fs.statSync(src).size > 1024 * 1024, 'исходник больше лимита');
    const out = await shrink(src, 1);
    assert.ok(fs.statSync(out).size <= 1024 * 1024, `вышло ${fs.statSync(out).size}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
