# three.js r187 (MIT) — облегчённая сборка

`three-lite.js` — three.js 0.187.0 (npm `three`, лицензия MIT, см. LICENSE) с GLTFLoader,
OrbitControls, SkeletonUtils и MeshoptDecoder, собранные esbuild в один ES-модуль, только то, что
нужно `public/chess3d.js`. Входной файл — `tools/chess3d/three-lite-entry.js`:

    npm pack three && tar xzf three-*.tgz
    npx esbuild three-lite-entry.js --bundle --format=esm --minify --legal-comments=none --outfile=three-lite.js

(entry импортирует из пакета `three`: собирать в папке, где он установлен). Нужен новый класс three — добавить в entry,
пересобрать и поднять `?v=` в импорте `chess3d.js`.

Шашки 3D пока на старом three r80 (`vendor/chessboard3`).
