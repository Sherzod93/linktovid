# chessboard3.js 0.1.3 — 3D-доска для шахмат в Mini App

Источник: https://github.com/jtiscione/chessboard3js (ветка gh-pages), лицензия MIT — файл LICENSE.
three.js r80 и OrbitControls — оттуда же. Фигуры — набор classic (pieces/), шрифт подписей — helvetiker.

Правка в chessboard3.js одна: `RENDERER.setPixelRatio(...)` после создания WebGLRenderer
(помечена комментарием linktovid) — без неё на телефонах доска размыта.
Вторая правка, следствие первой: в расчёте луча под пальцем (`pickingRayCaster`, им же пользуется `projectOntoPlane`)
`domElement.width/height` заменены на `clientWidth/clientHeight` — иначе при pixelRatio 2 нажатие
попадает не в ту клетку.
Третья правка: метод `widget.squareAt(x, y)` (рядом с `greySquare`, помечен linktovid) — клетка под
точкой холста: сначала фигура (raycast), иначе плоскость доски. Им сделан ход нажатиями (фигура → клетка),
перетаскивание выключено (`draggable: false`). Меняя файлы здесь, поднимите `?v=` в `loadLib()` (public/app.js).
Четвёртая правка: анимации ходов (помечены linktovid) — `animateSquareToSquare` с разгоном/торможением и
подъёмом фигуры (конь — прыжком), побитая уменьшается и уходит в доску, новая (превращение) вырастает;
скорости задаёт public/app.js (`moveSpeed: 450` и др.).
