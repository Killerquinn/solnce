# ЗВЁЗДЫ — синематик

[English version below ↓](#zvezdy--a-cinematic)

Визуальная интерпретация песни «Звёзды» группы Молчат Дома: трёхмерный фильм в браузере, который идёт вместе с треком.

Снежная улица спального района с панельками и старыми машинами. Перекрёсток с мигающими светофорами. Подъём сквозь облака к звёздам, гиперпрыжок и финальное затмение: луна проходит перед солнцем. Картинка стилизована под плёночную камеру: низкое разрешение, зерно, виньетка, VHS-полоса. К финалу кадр постепенно «проясняется».

Всё процедурное: модели, город, небо и эффекты собраны из примитивов и шейдеров. Текстур и 3D-файлов нет.

## Запуск

Проект лежит в папке `solnce/`.

```bash
cd solnce
npm install
npm run dev       # разработка, с панелью настроек
npm run build     # продакшен-сборка в dist/
npm run preview   # посмотреть сборку локально
npm run lint
```

Нужен браузер с WebGL 2: любой современный, на компьютере или телефоне.

## Трек и текст

- **Трек** берётся из `solnce/public/zvezdy.mp3`. Сейчас это ссылка на `audio/Звезды.mp3` в корне репозитория. Если файла нет, сайт предложит выбрать трек с диска.
- **Синхронизированный текст** (LRC) загружается в браузере. Сначала ищется `solnce/public/zvezdy.lrc`, если его нет — запрос к [LRCLIB](https://lrclib.net). Свой `.lrc` можно загрузить и на заставке. Сам текст в репозитории не хранится.

## Как смотреть

На заставке можно выставить громкость, нажав «проверить звук»: тестовый звук по громкости совпадает с треком. Дальше два режима:

- **со звуком (кино-режим).** Камеру ведёт музыка, ничего листать не нужно. Прокрутка колесом или пальцем переводит в ручной режим.
- **без звука.** Фильм листается прокруткой страницы.

В финале луну можно покрутить мышью или пальцем — на обороте кое-что есть.

### Клавиши

| Клавиша | Что делает |
|---|---|
| `[` / `]` | сдвинуть текст песни на ±0.1 с относительно музыки |
| `H` | показать / спрятать панель настроек (только в `npm run dev`) |
| `P` | счётчик FPS (только в `npm run dev`) |

## События по ходу трека

Часть событий привязана к словам песни: время берётся из LRC и сдвигается вместе с `[`/`]`. Другие привязаны к самой музыке: их моменты найдены анализом трека.

| Время | Событие |
|---|---|
| 0:54 | «Ты больше чем Солнце…» — камера поднимает взгляд к луне, затем к солнцу |
| ~1:07 | «рана» — одно окно загорается тёплым красным |
| 1:46–1:50 | перекрёсток; «…на мне — запрет» — светофоры загораются красным |
| ~2:00 | «Мир потушит свет» — гаснут окна и на несколько секунд звёзды |
| 2:05 | «…кричи — не кричи» — подъём над крышами, облака |
| 2:37.6 | стягивание в точку и взрыв лучей: гиперпрыжок |
| 3:42.1 | последний аккорд: белая вспышка, затем чистый кадр |

## Настройки

В режиме разработки (`npm run dev`) справа сверху есть панель [leva]: зерно, цвет, оптика, резкость, фонари, снег, машины, облака, гиперпрыжок, события по тексту и другое. Значения по умолчанию в коде — те, что идут в продакшен.

В продакшен-сборке `leva` и `r3f-perf` подменяются заглушками из `src/dev/` (см. `vite.config.ts`). Панели нет, библиотеки не попадают в бандл, а сцена использует значения по умолчанию.

## Структура

```
solnce/src/
  App.tsx            сцена, постобработка, оверлей
  Overlay.tsx        заставка, титры, текст песни, нижняя панель
  audio.ts           воспроизведение, громкость, анализ баса и ударов
  lyrics.ts          загрузка и разбор LRC
  timeline.ts        «время фильма» и привязка событий
  shared.ts          общее состояние, ключевые моменты трека
  scene/
    Rig.tsx          камера: маршрут по ключевым кадрам, взгляды, вход в прыжок
    City.tsx         панельки и окна, антенны, телебашня, снег
    Street.tsx       дорога и колеи, снег, светофоры, отражения
    StreetLamps.tsx  фонари: шары, кронштейны, тросы, конусы света
    Cars.tsx         машины с литовскими номерами
    Clouds.tsx       облачный слой
    Sky.tsx          звёзды, гиперпрыжок, солнце, луна на орбите
    Effects.tsx      Bloom, GodRays, тонмаппинг, «прояснение» кадра
    FearEffect.ts    эффект старой камеры (зерно, цвет, виньетка, VHS…)
    layout.ts        положение перекрёстка (посчитано по сплайну камеры)
  dev/               заглушки leva и r3f-perf для продакшена
```

Если двигать ключевые кадры камеры в `Rig.tsx`, нужно пересчитать `CROSS_Z` в `layout.ts`, иначе перекрёсток разойдётся с 1:48.

## Стек

React 19, TypeScript, Vite, three.js, React Three Fiber, drei, @react-three/postprocessing, leva и r3f-perf (только в разработке).

## Ссылки

[github](https://github.com/killerquinn) · [otta.fans](https://otta.fans/adm) · [telegram](https://t.me/whileimhere)

---

# ZVEZDY — a cinematic

A visual interpretation of the song «Звёзды» («Stars») by Molchat Doma: a 3D film in the browser that plays along with the track.

A snowy street in a Soviet-era housing estate with panel blocks and old cars. A crossroads with blinking traffic lights. A rise through the clouds to the stars, a hyperjump and a final eclipse as the moon passes in front of the sun. The image is styled like a film camera: low resolution, grain, vignette, a VHS band. Towards the end the frame gradually "clears up".

Everything is procedural: models, the city, the sky and the effects are built from primitives and shaders. There are no textures or 3D files.

## Running

The app lives in the `solnce/` folder.

```bash
cd solnce
npm install
npm run dev       # development, with the settings panel
npm run build     # production build into dist/
npm run preview   # preview the build locally
npm run lint
```

You need a browser with WebGL 2: any modern one, on desktop or mobile.

## Track and lyrics

- **The track** is loaded from `solnce/public/zvezdy.mp3`. Right now it is a link to `audio/Звезды.mp3` at the repository root. If the file is missing, the site offers to pick a track from disk.
- **Synced lyrics** (LRC) are loaded in the browser. First it looks for `solnce/public/zvezdy.lrc`, otherwise it queries [LRCLIB](https://lrclib.net). You can also load your own `.lrc` on the start screen. The lyrics themselves are not stored in the repository.

## How to watch

On the start screen you can set the volume by pressing «проверить звук» (test sound): the test sound matches the track's loudness. Then there are two modes:

- **with sound (cinema mode).** The music drives the camera, no scrolling needed. Scrolling with the wheel or a finger switches to manual mode.
- **without sound.** You scroll the page to play the film.

In the finale you can spin the moon with the mouse or a finger — there is something on its far side.

### Keys

| Key | What it does |
|---|---|
| `[` / `]` | shift the lyrics by ±0.1 s relative to the music |
| `H` | show / hide the settings panel (only in `npm run dev`) |
| `P` | FPS counter (only in `npm run dev`) |

## Events along the track

Some events are tied to the words of the song: their timing comes from the LRC and moves together with `[`/`]`. Others are tied to the music itself: their moments were found by analysing the track.

| Time | Event |
|---|---|
| 0:54 | «Ты больше чем Солнце…» — the camera looks up at the moon, then at the sun |
| ~1:07 | «рана» (wound) — one window lights up warm red |
| 1:46–1:50 | the crossroads; «…на мне — запрет» (forbidden) — the traffic lights turn red |
| ~2:00 | «Мир потушит свет» (the world turns out the light) — the windows go dark, and the stars for a few seconds |
| 2:05 | «…кричи — не кричи» — rising above the roofs, the clouds |
| 2:37.6 | the frame collapses to a point and the rays burst: the hyperjump |
| 3:42.1 | the last chord: a white flash, then a clean frame |

## Settings

In development mode (`npm run dev`) there is a [leva] panel in the top right: grain, colour, optics, sharpness, street lamps, snow, cars, clouds, hyperjump, lyric events and more. The default values in the code are what ships to production.

In the production build `leva` and `r3f-perf` are replaced with stubs from `src/dev/` (see `vite.config.ts`). There is no panel, the libraries do not end up in the bundle, and the scene uses the default values.

## Structure

```
solnce/src/
  App.tsx            scene, post-processing, overlay
  Overlay.tsx        start screen, captions, lyrics, bottom bar
  audio.ts           playback, volume, bass and beat analysis
  lyrics.ts          LRC loading and parsing
  timeline.ts        "film time" and event timing
  shared.ts          shared state, key moments of the track
  scene/
    Rig.tsx          camera: keyframe path, glances, hyperjump entry
    City.tsx         panel blocks and windows, antennas, TV tower, snow
    Street.tsx       road and ruts, snow, traffic lights, reflections
    StreetLamps.tsx  street lamps: globes, arms, wires, light cones
    Cars.tsx         cars with Lithuanian number plates
    Clouds.tsx       cloud layer
    Sky.tsx          stars, hyperjump, sun, moon on its orbit
    Effects.tsx      Bloom, GodRays, tone mapping, the frame "clearing up"
    FearEffect.ts    old-camera effect (grain, colour, vignette, VHS…)
    layout.ts        crossroads position (computed from the camera spline)
  dev/               leva and r3f-perf stubs for production
```

If you move the camera keyframes in `Rig.tsx`, recompute `CROSS_Z` in `layout.ts`, otherwise the crossroads will drift away from 1:48.

## Stack

React 19, TypeScript, Vite, three.js, React Three Fiber, drei, @react-three/postprocessing, leva and r3f-perf (development only).

## Links

[github](https://github.com/killerquinn) · [otta.fans](https://otta.fans/adm) · [telegram](https://t.me/whileimhere) [this-site](https://solnce-8re.pages.dev)

[leva]: https://github.com/pmndrs/leva
