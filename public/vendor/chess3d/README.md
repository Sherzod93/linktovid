# Фигуры живых 3D-шахмат

Персонажи — **KayKit Character Pack: Adventurers 1.0** и **KayKit Character Pack: Skeletons 1.0**,
автор Kay Lousberg (www.kaylousberg.com), лицензия **CC0** (общественное достояние,
http://creativecommons.org/publicdomain/zero/1.0/). Источник:
https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0 и
https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0 (скачано 12.12.2026).

Белые — герои, чёрные — скелеты: пешка — рыцарь со щитом / скелет-миньон, конь — разбойник с
кинжалами / скелет-разбойник, слон — разбойник в капюшоне с арбалетом / скелет с арбалетом,
ладья — варвар с секирой / скелет-воин с топором, ферзь — маг с посохом / скелет-маг,
король — рыцарь с двуручным мечом / скелет-воин с мечом и щитом.

`models/*.glb` собраны скриптом `tools/chess3d/build-models.mjs` (gltf-transform): лишнее оружие
убрано, оружие скелетов прикреплено к кистям, из ~76 анимаций оставлены 6 (Idle, Walking_A,
Attack, Hit_A, Death_A, Cheer), сжатие EXT_meshopt_compression. Заменили модели — поднять
`MODEL_V` в `public/chess3d.js`.
