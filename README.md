# NY-splats — прототип персональных страниц шариков

Новогодний сайт-подарок с гауссовыми сплатами. В текущей версии
фокус на персональной странице шарика с поддержкой HDR в браузере;
ёлка в текущей версии не планируется.

## Стек

- Vite 8 + Three.js 0.188 + `@sparkjsdev/spark` 2.4 (WebGL2 + опциональный
  WebGPU HDR-презентер, Safari/iOS).
- Сжатые сплаты: SOG v2 (`--sog-version 2`), конвертация через
  `@playcanvas/splat-transform@3.13.1`. **SOG v3 не использовать:** Spark 2.4.0
  рисует его с «призраками» и просвечиванием блёсток (см. ниже).
- Без бэкенда; статика для GitHub Pages.

## Запуск

```bash
npm install
npm run dev            # http://localhost:5173
npm run build          # сборка в dist/
npm run preview -- --port 4173
```

В dev-режиме без `?k=` открывается демо-шарик. В production-сборке без
валидного токена показывается «Ссылка не найдена».

Демо-токен текущего шарика (`splat_F.ply` → `demo.sog`): `zw9FxdieGsJctFad`.

- Локально: `http://localhost:4173/?k=zw9FxdieGsJctFad`
- Репозиторий: https://github.com/alaxenovv-jpg/NY-splats
- Опубликовано на GitHub Pages: https://alaxenovv-jpg.github.io/NY-splats/?k=zw9FxdieGsJctFad

Параметры URL для проверки и настройки HDR:

- `?hdr=1` / `?hdr=0` — принудительно включить HDR-конвейер или SDR-фолбек
  (по умолчанию `auto`: HDR включается при `(dynamic-range: high)` и доступном
  WebGPU `toneMapping: { mode: 'extended' }`).
- `?hdrBoost=1.5` — множитель яркости только для значений выше SDR white (`1.0`),
  в линейном свете (по умолчанию `1.0`).
- `?exposure=1.0` — общая экспозиция перед контрастом/насыщенностью.

Секретные ссылки — это обфускация, а не защита: репозиторий публичный, токены
попадают в JS-бандл. Не кладите имена друзей в URL и в имена файлов ассетов.

## Бенчмарк сжатия

Текущий демо-файл: `../splat_F.ply` — 374 000 гауссиан, SH3, 62 float32,
92,8 МБ (92 753 531 байт). Сжат с `--sog-version 2` до `2 982 707` байт
(~2,84 МБ) командой:

```bash
npx -y @playcanvas/splat-transform@3.13.1 ../splat_F.ply \
  public/assets/ornaments/demo.sog --sog-version 2 -w
```

Проверка HDR-гармоник в `demo.sog` (`splat_F.ply`, 14 направлений):
9,45% вершин (35 341 шт.) имеют SH-цвет > `1.0` sRGB, 354 вершины > `1.5`,
пик `1.599` sRGB (в исходном PLY: 9,79% > `1.0`, пик `1.904`).

Предыдущий бенчмарк проводился на эталонном `../splat.ply` (364 000 гауссиан,
SH3, 62 float32, 90,3 МБ):

| Формат | Размер | Примечание |
| --- | --- | --- |
| PLY (raw) | 90,3 МБ | не коммитить |
| gzip -6 / zstd -10 | ~37,2 МБ | слишком много |
| SPZ | 5,0 МБ | SH3 сохраняются, ок |
| SOG v3 (по умолчанию) | 2,7 МБ | **не использовать в Spark 2.4.0** |
| SOG v2 (`--sog-version 2`) | 2,9 МБ | выбрано, визуально как raw |

Проверка в Spark 2.4.0 на одном ракурсе (средняя абсолютная разница с raw по
каналам): SOG v2 ~0,7; SPZ ~1,0; SOG v3 — ~3,5–5,1 с RMS до 18,8 (заметные
«призраки» и просвечивание блёсток, похожее на проблески задней стороны).
Поэтому все шарики (и будущую ёлку) конвертировать с `--sog-version 2`.
SH-гармоники не убирать (`--filter-harmonics` не использовать).

Модель в Spark открывается в правильной ориентации без поворота: центр шара
в (0,0,0), радиус ~1,0, колпачок/петля сверху до y≈1,40.

## Как добавить шарик

1. Сконвертировать PLY в SOG с непрозрачным именем файла (не по имени друга),
   например `public/assets/ornaments/7f3a9c2e.sog`.
2. Сгенерировать случайный токен: `python3 -c "import secrets; print(secrets.token_urlsafe(12))"`.
3. Добавить запись в `src/ornaments.js`:

```js
[
  '<token>',
  {
    id: 'ornament-01',
    title: 'Название шарика',
    author: 'Имя автора',          // можно оставить пустым
    file: './assets/ornaments/7f3a9c2e.sog',
    bytes: 2983918,                // точный размер файла для прогресса
    model: { radius: 1, center: [0, 0, 0], rotation: [0, 0, 0] },
  },
],
```

4. Пересобрать `npm run build`.

## Что реализовано

- **HDR-просмотр в браузере (`src/hdr.js`)**:
  - `SparkRenderer` с `accumExtSplats: true` — отключает обрезку SH-цветов в
    uint8 `[0, 1]` и хранит цвет сплатов в float16 (`packSplatExt`).
  - Рендер сцены в `RGBA16F` (`LinearSRGBColorSpace`), без CPU-readback:
    упаковка в `RGB9E5 + A16` в непрозрачный `RGBA8` (`W × 2H`, `alpha = 255`)
    и перенос на GPU через `queue.copyExternalImageToTexture`.
  - Вывод через WebGPU canvas (`format: 'rgba16float'`, `colorSpace: 'srgb'`,
    `alphaMode: 'premultiplied'`, `toneMapping: { mode: 'extended' }`) и CSS
    `dynamic-range-limit: no-limit`.
  - `contrast`/`saturate` из CSS-переменных `--gl-contrast` / `--gl-saturate`
    применяются внутри WGSL-шейдера в extended sRGB (без обрезки пиков > 1.0
    и без CSS `filter`), результат отдаётся в extended sRGB (без двойной гаммы).
  - Автоматический SDR-фолбек (обычный WebGL2 canvas), если экран не HDR или
    WebGPU HDR недоступен; при потере/ошибке контекста выполняется чистая замена
    `<canvas>`.
  - Отладочный объект `window.__NY27__.hdr` (`active`, `reason`,
    `displaySupportsHdr`, `getTuning`, `setTuning`, `readStats`).
- Загрузка SOG через Spark с прогрессом; ошибка загрузки и неверный токен.
- Экран-приглашение, запрос разрешения на датчики по нажатию.
- Гиро-эффект: орбита камеры вокруг шарика по `gamma`/`beta` с калибровкой,
  ограничением ±35°, сглаживанием, кнопкой «Сбросить».
- Стартовый ракурс камеры: из квадранта +X / −Z в сторону −X / +Z (yaw 45°
  в координатах Houdini/PLY, `DEFAULT_YAW_DEG` в `src/main.js`).
- Fallback: вращение пальцем/мышью, если датчики недоступны или запрещены.
- Рамка полноэкранная (`screen-frame`): градиентный бортик `--frame-t`
  (clamp 22–32px) прилипает к краям экрана, лежит поверх canvas и gate
  (z-index 11), не двигается. Весь интерфейс — верхняя панель, gate, подсказка,
  кнопка — расположен внутри её окна. Шарик находится за рамкой и чуть шире
  окна (96% ширины), его края уходят под планки; при наклоне камера облетает
  шарик и меняются блики.
- Снег на canvas, уважает `prefers-reduced-motion`; кнопка «К ёлке» пока
  отключена (заглушка).
- Адаптив под iPhone (390×844) и десктоп; база `./` для GitHub Pages.

## Проверка на реальном iPhone

Локально проверено в Chrome/встроенном браузере (pointer-fallback, рендер,
сборка, подпапка `/repo/`).

Проверено автором на iPhone 17e в Safari по HTTPS-ссылке GitHub Pages:

- запрос `DeviceOrientationEvent.requestPermission()` работает;
- гироскоп работает: обе оси (`deltaGamma` → yaw, `deltaBeta` → pitch)
  с исходными знаками, инверсия не требуется;
- для локальной проверки с телефона по `http://192.168.x.x:5173` Safari
  блокирует и WebGPU (HDR), и гироскоп (нужен HTTPS или `localhost`); оба API
  проверяются на HTTPS-ссылке GitHub Pages.
- в `demo.sog` (`splat_F.ply`) — 374k SH3 гауссиан; осталось проверить
  плавность на iPhone 13 при DPR 2 и яркость HDR-бликов на iPhone 17e.

Рендер: `SparkRenderer` со штатным `blurAmount: 0.3` (мягкие гауссианы),
`contrast 1.15` / `saturate 1.04` задаются через `--gl-contrast` /
`--gl-saturate` в `src/style.css` (в SDR — CSS `filter`, в HDR — внутри
WGSL-шейдера в extended sRGB).

## Деплой

Публичный репозиторий: https://github.com/alaxenovv-jpg/NY-splats.
Инициализирован в папке `site/` (только сайт, без сырых `.ply` и Houdini-файлов).
Сайт опубликован: https://alaxenovv-jpg.github.io/NY-splats/.
Workflow `.github/workflows/deploy.yml`: push в `main` → сборка → GitHub Pages
(Source: GitHub Actions).
