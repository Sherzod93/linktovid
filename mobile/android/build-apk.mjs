// Собирает APK без Gradle — инструментами Android SDK по очереди:
//   node mobile/android/build-apk.mjs   → mobile/build/oyinlar.apk
// Нужны JAVA_HOME и ANDROID_HOME. Ключ подписи — вне репозитория: файл APK_KEY_FILE, пароль APK_KEY_PASSWORD (.env).
// Ключ терять нельзя: обновление, подписанное другим ключом, телефон не поставит.
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../build.mjs';

const VERSION = { code: 2, name: '0.2' };
const [PLATFORM, TOOLS] = ['android-37.2', '37.0.0'];
const [MIN, TARGET] = ['26', '37'];

const here = path.dirname(fileURLToPath(import.meta.url));
const need = (name) => process.env[name] || (console.error(`Не задано ${name}`), process.exit(1));
const java = (tool) => path.join(need('JAVA_HOME'), 'bin', tool);
const sdk = path.join(need('ANDROID_HOME'), 'build-tools', TOOLS);
const androidJar = path.join(need('ANDROID_HOME'), 'platforms', PLATFORM, 'android.jar');
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });

const out = path.resolve(here, '../build');
const work = path.join(out, 'apk');
fs.rmSync(work, { recursive: true, force: true });
for (const d of ['assets', 'gen', 'classes', 'dex']) fs.mkdirSync(path.join(work, d), { recursive: true });
const at = (...p) => path.join(work, ...p);
build(at('assets', 'www'));

run(path.join(sdk, 'aapt2'), 'compile', '--dir', path.join(here, 'res'), '-o', at('res.zip'));
run(path.join(sdk, 'aapt2'), 'link', '-o', at('app.apk'), '-I', androidJar, '--manifest', path.join(here, 'AndroidManifest.xml'), '--java', at('gen'),
  '--min-sdk-version', MIN, '--target-sdk-version', TARGET, '--version-code', String(VERSION.code), '--version-name', VERSION.name, at('res.zip'));

const files = (dir, ext) => fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
run(java('javac'), '-encoding', 'UTF-8', '-Xlint:all,-options', '--release', '17', '-cp', androidJar, '-d', at('classes'), ...files(path.join(here, 'java'), '.java'), ...files(at('gen'), '.java'));
run(java('java'), '-cp', path.join(sdk, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', MIN, '--lib', androidJar, '--output', at('dex'), ...files(at('classes'), '.class'));
// страницы кладёт jar, а не aapt2 -A: тот в Windows пишет пути через «\\», и телефон их не находит
run(java('jar'), '-u', '-M', '-f', at('app.apk'), '-C', at('dex'), 'classes.dex', '-C', work, 'assets');
const names = execFileSync(java('jar'), ['-t', '-f', at('app.apk')], { encoding: 'utf8' }).split(/\r?\n/);
if (!names.includes('assets/www/index.html') || names.some((n) => n.includes('\\'))) throw new Error('страницы легли в APK не по тем путям');
run(path.join(sdk, 'zipalign'), '-f', '-P', '16', '4', at('app.apk'), at('aligned.apk'));

need('APK_KEY_PASSWORD');
const apk = path.join(out, 'oyinlar.apk');
const signer = ['--enable-native-access=ALL-UNNAMED', '-jar', path.join(sdk, 'lib', 'apksigner.jar')];
run(java('java'), ...signer, 'sign', '--ks', need('APK_KEY_FILE'), '--ks-pass', 'env:APK_KEY_PASSWORD', '--out', apk, at('aligned.apk'));
run(java('java'), ...signer, 'verify', '--print-certs', apk);
console.log(`Готово: ${apk}, ${(fs.statSync(apk).size / 1e6).toFixed(1)} МБ`);
