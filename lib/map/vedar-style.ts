/**
 * lib/map/vedar-style.ts — стиль своей карты Ведара для MapLibre.
 *
 * ── Зачем своя карта ──────────────────────────────────────────────────────
 *
 * 28.08 владелец отключил массовую закачку тайлов: политика OSM запрещает
 * bulk download с tile.openstreetmap.org, и «Скачать регион» стало честно
 * отвечать отказом. Условие возврата записано там же, в public/sw.js:
 * «Вернётся, когда появится собственный источник (PMTiles)». Плюс 31.08
 * владелец принёс референс тёмной топоподложки и сказал, что других
 * вариантов нет. Оба требования закрываются одним: свой пакет рельефа.
 *
 * ── Почему стиль — функция, а не файл ────────────────────────────────────
 *
 * Палитра берётся из токенов §2, а не пишется числами в JSON. Причина не
 * в опрятности: hillshade считает MapLibre на клиенте ИЗ ВЫСОТ, поэтому
 * тёмная и светлая карта — это две таблицы цветов над ОДНИМ пакетом, а не
 * два пакета. Требование владельца к пробе (добавка 2): обе темы ценой
 * одного файла. Функция это гарантирует по построению — забыть обновить
 * второй JSON невозможно, второго JSON нет.
 *
 * ── Чего в пробе нет и почему ────────────────────────────────────────────
 *
 * Рек, леса и троп с референса здесь НЕТ. Не потому, что не нужны — их
 * источник (OSM) недостижим из сборочного контура: download.geofabrik.de и
 * overpass-api.de закрыты политикой прокси (403/timeout, проверено 31.08).
 * Это «не знаю, как достать», а не «решили не делать», и молчать об этом
 * нельзя: иначе следующий читатель решит, что карта такой задумана.
 * Рельеф, горизонтали, маршрут и своё положение — есть, и этого хватает,
 * чтобы вынести вердикт о виде и об офлайне.
 *
 * ── Подписи горизонталей ─────────────────────────────────────────────────
 *
 * `symbol-placement: line` с `text-field` из свойства `ele` — самая
 * капризная часть стиля (добавка 5 владельца, отдельный чекпоинт). Числа
 * приходят ИЗ ДАННЫХ: горизонталь несёт высоту атрибутом, а не нарисованной
 * цифрой. Ровно этим карта и отличается от картинки.
 */

import { PLACES_ATTRIBUTION, OVERVIEW_MAX_ZOOM, OVERVIEW_MIN_ZOOM } from '@/lib/map/pack-source';
import { calculatedCarLine } from '@/lib/map/line-standard';
import { PLACE_KIND_COLOR } from '@/lib/map/place-marker-icons';
import { landGeoJSON } from '@/lib/geo/land';

/**
 * Верхний зум СЛОЁВ обзорного яруса (гипсометрия, тень, океан) — на единицу
 * выше его последнего зума: у MapLibre `maxzoom` слоя исключающий, слой
 * виден при zoom < 8.
 *
 * Без этого (снимки 05.09, прогоны 8-9) растровый источник обзора
 * растягивался MapLibre и выше z7 — так растр устроен, overzoom не
 * запрещён, — и его НЕПРОЗРАЧНАЯ гипсометрия ложилась поверх клетки на
 * z10-12 везде, где у тайла z7 есть данные: кадр размывался прямоугольниками
 * точно по границам тайлов z7, при том что архив клетки был полон, а все её
 * тайлы — loaded. Ярусы не пересекаются по замыслу (pack-source,
 * OVERVIEW_MAX_ZOOM): на любом зуме рельеф рисует ровно один из них — и это
 * должно быть записано в слое, а не только в комментарии.
 */
export const OVERVIEW_LAYER_MAXZOOM = OVERVIEW_MAX_ZOOM + 1;

/** Предел зума слоёв рельефа по ярусу источника: обзор кончается на z8, пакеты тянутся overzoom-ом. */
function tierMaxzoom(sources: VedarStyleSources): number | undefined {
  return sources.terrainMaxZoom <= OVERVIEW_MAX_ZOOM ? OVERVIEW_LAYER_MAXZOOM : undefined;
}

/**
 * Нижний зум слоёв рельефа ПАКЕТА/КЛЕТКИ — зеркало tierMaxzoom (06.09,
 * владелец: «z8 z7 z6 много ошибок»). До этой правки был закрыт только
 * верхний край обзора (см. OVERVIEW_LAYER_MAXZOOM выше); нижний край пакета
 * не был закрыт вовсе — у reliefLayer/hillshadeLayer пакета стоял только
 * maxzoom (undefined = не ограничен), а minzoom не было НИКАКОГО.
 *
 * Пока клеток «Вся Камчатка» не было в builtRegionPacks(), это не давало о
 * себе знать: на обзоре (z4-7) соседей-районов в кадре почти не оказывалось.
 * После сетки 112 клеток на z6-z7 в видимую область обзора почти всегда
 * попадает bbox нескольких клеток — их растровый источник рельефа не
 * запрещает overzoom и в другую сторону: MapLibre тянет их САМЫЙ ГРУБЫЙ
 * тайл (архив пакета начинается с z8) поверх обзорного рельефа ВНУТРИ
 * bbox клетки — и это ровно та же болезнь, что чинилась выше, зеркально:
 * прямоугольный шов точно по границе клетки, снимок krai-overview z7,
 * прогон 16.
 */
function tierMinzoom(sources: VedarStyleSources): number | undefined {
  return sources.terrainMaxZoom <= OVERVIEW_MAX_ZOOM ? undefined : OVERVIEW_LAYER_MAXZOOM;
}

export type VedarMapTheme = 'dark' | 'light';

/**
 * Сигнальная высота «нет данных» — то же число, что `NODATA_SENTINEL_M` в
 * scripts/map-tiles/build_terrain.py (сторож — vedar-map-style.test.ts).
 *
 * Пропуск DEM (море Copernicus не покрывает целиком, дыра покрытия) раньше
 * кодировался в terrain-RGB как высота 0.0 — БАЙТ В БАЙТ то же, что настоящая
 * низкая суша на уровне моря. Клиент читает только байты пакета: ни
 * hillshade, ни color-relief не видят происхождения нуля. Жалоба с поля
 * 04.09 («не всё прорисовалось») была не про недостающие пакеты — про то,
 * что дыра в данных и подтверждённая суша красились ОДНИМ цветом.
 *
 * Ступени `relief` ниже красят именно эту высоту в СВОЙ цвет — не воду и не
 * сушу: «не знаю» не заполняется правдоподобной ложью (§4.0 CLAUDE.md).
 */
export const NODATA_SENTINEL_M = -500;
/** Ступень дыры покрытия в гипсометрии — прозрачная, см. MapPalette.nodata. */
export const NODATA_TRANSPARENT = 'rgba(0,0,0,0)';

/**
 * Палитра карты по токенам §2. Держится здесь, а не читается из CSS:
 * MapLibre считает цвета в WebGL и до каскада не достаёт, а разъезд двух
 * копий одного цвета — та же болезнь, что §12 лечит для линий.
 */
interface MapPalette {
  /** Фон под всем — там, где нет ни рельефа, ни воды. */
  background: string;
  /**
   * Суша края до прихода рельефа (03.10, владелец: «сначала прорисовывать
   * контур и потом заполнять рельеф»). Чуть отличается от «не знаю», чтобы
   * край читался формой, а берег — линией горизонталей (contourMajor).
   */
  landHint: string;
  /**
   * «Не знаю» — цвет дыры покрытия DEM. Лежит ФОНОМ карты, а не ступенью
   * гипсометрии (05.09): пакеты соседей накладываются, и тайл z8 одной
   * клетки заходит за её границу; если дыра красится непрозрачно, она
   * закрывает данные соседа полосой в полтайла (скрин владельца 06:44,
   * серая полоса на стыке клеток при z8-9). Ступень дыры прозрачна, и
   * там, где данных нет НИ У КОГО, виден этот фон.
   */
  nodata: string;
  /** Тень склона и подсветка гребня — hillshade считается из высот. */
  shadow: string;
  highlight: string;
  accentShadow: string;
  /** Горизонтали: частые молчат, редкие подписаны. */
  contourMinor: string;
  contourMajor: string;
  contourLabel: string;
  contourLabelHalo: string;
  /** Снятый трек (§12) и его подложка. */
  track: string;
  trackCasing: string;
  /** Набросок и импорт — пунктир, приглушённый (§12): не обещают ведения. */
  sketch: string;
  /** Построение — подход по азимуту, связка (§12, connectorLine). */
  connector: string;
  /** Свой след — где человек был. Не маршрут: другой цвет, тонкая линия. */
  trail: string;
  /** Рассчитанный автопуть по дорожной сети — сплошной синий (lib/map/line-standard, calculatedCarLine). */
  calculated: string;
  /** Булавка выбранной точки (тап по карте) — акцент лавы, --accent. */
  pin: string;
  /** Толчок за последние сутки (02.10) — тревожный, --danger. */
  quake: string;
  /** OSM (02.09): заливки и линии. Приглушённые — карта полевая, не городская. */
  water: string;
  waterway: string;
  wood: string;
  glacier: string;
  path: string;
  road: string;
  peak: string;
  peakLabel: string;
  /**
   * Имена (02.09, после осмотра карты владельцем). Посёлок — главный
   * ориентир обзорного вида; приют и перевал — решения «где ночевать» и
   * «где переваливать». Приют держит цвет подписи, а не свой: на бумажной
   * топокарте домик чёрный, и лишний цвет тут спорил бы с вершинами.
   */
  place: string;
  shelter: string;
  mountainPass: string;
  waterLabel: string;
  /**
   * Гипсометрия (02.09, слово владельца «нужна качественно прорисованная
   * карта»): высота читается ЦВЕТОМ, как на бумажной топокарте, а не только
   * тенью. Пары «метры → цвет»; между ступенями MapLibre интерполирует.
   * Первая ступень — море: Copernicus DEM держит 0 над водой, и берег
   * рисуется без единого байта новых данных. Цена честности: пойма или
   * дельта на нуле высоты тоже выйдет водой.
   *
   * Своя, отдельная ступень стоит на NODATA_SENTINEL_M (04.09) — дыра
   * покрытия красится в СВОЙ цвет, не в цвет воды из абзаца выше: до этой
   * правки дыра и подтверждённое море были одним и тем же нулём, и «не
   * знаю, что здесь» выглядело как уверенное «здесь море» (§4.0).
   */
  relief: ReadonlyArray<readonly [number, string]>;
  /**
   * Покрытия и опасности (02.09, «от этого зависят жизни людей»). Стланик и
   * болото — непроходимость, их заливки читаются как «тут тяжело», не как
   * декор. Обрыв — линия цвета тревоги, брод — вода, источник — вода,
   * горячий источник — акцент: там ожог.
   */
  scrub: string;
  wetland: string;
  sand: string;
  rock: string;
  residential: string;
  cliff: string;
  spring: string;
  hotSpring: string;
}

const PALETTES: Record<VedarMapTheme, MapPalette> = {
  // Тёмная — та, что на референсе владельца 31.08. Полевой контур уже
  // тёмный по решению владельца 2026-08-15 (§2, «тёмные экраны полевого
  // контура»), так что это не новая эстетика, а продолжение принятой.
  dark: {
    background: '#0D1117',   // --bg-primary dark
    nodata: '#3D3A35',
    landHint: '#5C564C',
    shadow: '#05070A',
    // Первый живой рендер 02.09 (Авачинский перевал): рельеф «почти
    // чёрный» — подсветка гребня #2A3B33 от фона #0D1117 не отличалась.
    // Поднята вместе с горизонталями; это первая правка по глазу владельца,
    // а не окончательная палитра — критерий приёмки пробы ещё впереди.
    highlight: '#4A6A57',
    accentShadow: '#0A1512',
    contourMinor: '#4F6B5B',
    contourMajor: '#93B39F',
    contourLabel: '#8B949E', // --text-secondary dark
    contourLabelHalo: '#0D1117',
    track: '#3FB950',        // --success
    trackCasing: '#0D1117',
    // Набросок — приглушённый: §12 запрещает ему выглядеть как трек.
    sketch: '#5E7A66',
    connector: '#8B949E',
    trail: '#00A8CC',       // --ocean dark; тот же голубой, что у следа на Leaflet
    calculated: calculatedCarLine().style.color,
    pin: '#E8734A',         // --accent dark
    quake: '#F85149',       // --danger dark
    // OSM: вода холодная, лес чуть теплее фона, ледник светлее гребня,
    // тропа — тёплая (как на референсе владельца 31.08), дорога — серая.
    water: '#12303F',
    waterway: '#2C6F8A',
    wood: '#15271C',
    glacier: '#2F3C46',
    path: '#B0835F',
    road: '#6E6A66',
    peak: '#E8734A',        // --accent dark
    peakLabel: '#F0F6FC',   // --text-primary dark
    place: '#F0F6FC',       // --text-primary dark
    shelter: '#F0F6FC',
    mountainPass: '#93B39F',
    waterLabel: '#7FB3C8',
    // Тёмная гипсометрия: низины уходят в глубокую зелень, склоны — в
    // тёплую землю, гребни и вулканы светлеют. Море — тот же холодный тон,
    // что у озёр (water), чтобы вода на карте была одного рода.
    relief: [
      [-10000, '#12303F'],
      [NODATA_SENTINEL_M - 0.5, '#12303F'],
      // Дыра покрытия — ПРОЗРАЧНАЯ, а «не знаю»-серый лежит фоном карты
      // (nodata). См. NODATA_TRANSPARENT: дыра одного пакета не должна
      // закрывать данные соседа.
      [NODATA_SENTINEL_M, NODATA_TRANSPARENT],
      [NODATA_SENTINEL_M + 0.5, NODATA_TRANSPARENT],
      [0.5, '#12303F'],
      [1, '#16261B'],
      [200, '#1B2E21'],
      [500, '#26332A'],
      [900, '#3A3A2C'],
      [1400, '#4A4332'],
      [2000, '#5A5040'],
      [2600, '#6B6358'],
      [3300, '#7E7C78'],
      [4800, '#A6A9AD'],
    ],
    // 06.09, владелец: «качество и детальность». Прежние тона (#2C3A22 и
    // соседи) лежали в той же полосе, что гипсометрия НИЗКИХ высот
    // (0-900 м: #16261B…#3A3A2C), да ещё под hillshade сверху — стланик и
    // болото не читались вовсе поверх собственного склона, хотя это
    // безопасность («от этого зависят жизни людей», см. LAYERS выше).
    // Сдвиг — по НАСЫЩЕННОСТИ И ОТТЕНКУ от ближайшей ступени рельефа, не
    // ярче фона платформы: стланик зеленее лесной ступени, болото —
    // холоднее в бирюзу, песок — теплее в охру, скалы — холоднее в
    // сине-серый, застройка — в тёплую терракоту.
    scrub: '#3D6B35',
    wetland: '#1F6B6E',
    sand: '#8A7A4A',
    rock: '#6B7280',
    residential: '#5A4038',
    cliff: '#D2704A',
    spring: '#5FB3D6',
    hotSpring: '#E8734A',   // --accent dark
  },
  // Светлая — не «инверсия ради галочки». Тёмная карта под прямым солнцем
  // читается хуже: запись платформы дважды говорит, что слабый сигнал на
  // солнце пропадает (прозрачность стрелки компаса, 21.08; пунктир и
  // приглушённый цвет линии, §12). Здесь тень слабее, а горизонтали и трек
  // темнее фона — контраст растёт, а не падает.
  light: {
    background: '#F5F0EB',   // --bg-primary light
    nodata: '#DAD5C9',
    landHint: '#BFB39E',
    shadow: '#6B6560',
    highlight: '#FFFFFF',
    accentShadow: '#8A7F72',
    contourMinor: '#B9AC9C',
    contourMajor: '#8A7A66',
    contourLabel: '#6B6560', // --text-secondary light
    contourLabelHalo: '#F5F0EB',
    track: '#1F7A34',
    trackCasing: '#FFFFFF',
    sketch: '#6B8A74',
    connector: '#6B6560',
    trail: '#2568B0',       // --ocean light
    calculated: calculatedCarLine().style.color,
    pin: '#D44A0C',         // --accent light
    quake: '#DC2626',       // --danger light
    water: '#BFD9E8',
    waterway: '#4F88A8',
    wood: '#D9E4CC',
    glacier: '#EEF3F7',
    path: '#8A5A3A',
    road: '#8C8781',
    peak: '#D44A0C',        // --accent light
    peakLabel: '#1A1714',   // --text-primary light
    place: '#1A1714',       // --text-primary light
    shelter: '#1A1714',
    mountainPass: '#5E7A66',
    waterLabel: '#2F6280',
    // Светлая гипсометрия — классическая бумажная: зелёные низины, охра
    // склонов, серые скалы, белый снег.
    relief: [
      [-10000, '#BFD9E8'],
      [NODATA_SENTINEL_M - 0.5, '#BFD9E8'],
      // Дыра покрытия — прозрачная, «не знаю» — фоном карты (nodata).
      [NODATA_SENTINEL_M, NODATA_TRANSPARENT],
      [NODATA_SENTINEL_M + 0.5, NODATA_TRANSPARENT],
      [0.5, '#BFD9E8'],
      [1, '#E3EBD3'],
      [200, '#D9E3C2'],
      [500, '#D6D8B0'],
      [900, '#D3C9A0'],
      [1400, '#CCB88C'],
      [2000, '#C2A47E'],
      [2600, '#B9A899'],
      [3300, '#C9C6C2'],
      [4800, '#F4F4F4'],
    ],
    // Та же правка контраста 06.09, что в тёмной палитре — см. её комментарий.
    scrub: '#8FAE5C',
    wetland: '#5FA8AE',
    sand: '#E8C468',
    rock: '#8B94A0',
    residential: '#C9A08C',
    cliff: '#9B4A26',
    spring: '#2F6F95',
    hotSpring: '#D44A0C',   // --accent light
  },
};

export interface VedarStyleSources {
  /** PMTiles с terrain-RGB. Адрес вида `pmtiles://https://.../avacha.terrain.pmtiles`. */
  terrainUrl: string;
  /** GeoJSON горизонталей — свойства `ele` (метры) и `kind` (major/minor). */
  contoursUrl: string;
  /** Родное разрешение источника высот, в зумах. Выше — сглаживание, не детализация. */
  terrainMaxZoom: number;
  /** Строка правообладателя. Лицензия Copernicus требует её на экране. */
  attribution: string;
  /**
   * Адрес шрифтовых глифов (PBF). Пусто — подписей высот НЕ БУДЕТ.
   *
   * 01.09, полевой прогон: карта рисовала чёрный прямоугольник. Причина —
   * здесь: слой `contour-label` просит `text-field`, а `glyphs` не был задан
   * вовсе. MapLibre без глифов не может отрисовать текст и отвергает стиль
   * ЦЕЛИКОМ — не «подписи пропали», а не загрузилось ничего, включая рельеф.
   * Снаружи это неотличимо от «карта не работает».
   *
   * Глифы намеренно не берутся с чужого CDN: тогда «карта сохранена» стало бы
   * ложью — тайлы в пакете, а числа на них приезжают из интернета. Пока свои
   * глифы не выложены в хранилище, слой подписей просто не создаётся: карта
   * без чисел честнее карты, которой нет.
   */
  glyphsUrl?: string | null;
  /**
   * Имя шрифта (fontstack) в хранилище глифов. Без него MapLibre просил бы
   * свой умолчальный «Open Sans Regular», которого в нашем хранилище нет,
   * и подписи молча не появились бы.
   */
  glyphsFont?: string;
  /**
   * OSM-слои района (02.09): GeoJSON по слоям. Отсутствие — законно (район
   * без OSM-выписки): слои просто не создаются, рельеф и маршрут остаются.
   */
  osmUrls?: Partial<Record<OsmLayer, string>>;
  /**
   * Векторный пакет района (02.09): горизонтали 20/100/500 м и все
   * OSM-слои одним PMTiles, нарезанным по зумам. Когда он есть, стиль
   * читает ВСЕ линии и площади из него (source-layer), а GeoJSON-адреса
   * выше не трогает: тайл берётся кусками по видимой области, GeoJSON —
   * целиком. Нет — прежний путь по GeoJSON. Два пути живут ради перехода.
   */
  vectorUrl?: string | null;
  /**
   * Места платформы (05.09): `places` + профиль безопасности одним GeoJSON
   * на пакет (`<region>.places.geojson`, реестр PLACES_BUILT). Свой слой, не
   * OSM: у корякских клеток OSM-слои пусты, а наши места есть и там. null —
   * файла нет, слоя нет; рисовать «по умолчанию» было бы обещанием.
   */
  placesUrl?: string | null;
  /**
   * Океан обзорного яруса (05.09): bbox минус полигоны суши OSM, поверх
   * гипсометрии. Дыра покрытия DEM посреди моря иначе красится «не знаю»-
   * серым и читается сушей. null — слоя нет; клеткам он не нужен.
   */
  oceanUrl?: string | null;
}

export type OsmLayer =
  | 'water' | 'waterways' | 'wood' | 'glacier' | 'paths' | 'roads' | 'peaks'
  | 'places' | 'shelters' | 'passes'
  | 'scrub' | 'wetland' | 'sand' | 'rock' | 'residential' | 'cliffs' | 'fords' | 'springs';
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

/** Куда слой смотрит: geojson-источник по слою или source-layer векторного пакета. */
type SourceRef = { source: string; 'source-layer'?: string };

/**
 * Разрешение «слой → источник» для обоих путей. Сборщики слоёв не знают,
 * откуда данные: они спрашивают `r.osm('wood')` и получают либо ссылку, либо
 * null («слоя у района нет — не создавать»). Правила вида остаются одни на
 * оба пути — ровно ради этого resolver, а не два набора сборщиков.
 */
interface LayerRefs {
  vector: boolean;
  /** Источники стиля этого пути (без terrain и route — они общие). */
  sources(): Record<string, unknown>;
  osm(layer: OsmLayer): SourceRef | null;
  contours(): SourceRef;
  /** Частые горизонтали (20 м) — только у векторного пакета. */
  fine(): SourceRef | null;
}

function layerRefs(s: VedarStyleSources, ns: string): LayerRefs {
  if (s.vectorUrl) {
    const id = `vector${ns}`;
    return {
      vector: true,
      sources: () => ({
        [id]: {
          type: 'vector',
          url: s.vectorUrl,
          attribution: `${OSM_ATTRIBUTION} · ${s.attribution}`,
        },
      }),
      osm: (layer) => ({ source: id, 'source-layer': layer }),
      contours: () => ({ source: id, 'source-layer': 'contours' }),
      fine: () => ({ source: id, 'source-layer': 'contours_fine' }),
    };
  }
  return {
    vector: false,
    sources: () => ({ ...contoursSource(s, ns), ...osmSources(s.osmUrls, ns) }),
    // Слой из OSM_LAYERS_NOT_DRAWN не имеет источника (см. osmSources), и
    // ссылка на него дала бы висячий `source` — стиль не прошёл бы валидацию.
    // Отказ здесь, а не «надо помнить»: одно множество решает и наличие
    // источника, и возможность на него сослаться.
    osm: (layer) => (s.osmUrls?.[layer] && !OSM_LAYERS_NOT_DRAWN.has(layer) ? { source: `osm-${layer}${ns}` } : null),
    contours: () => ({ source: `contours${ns}` }),
    fine: () => null,
  };
}

/**
 * Собирает style JSON MapLibre. Чистая функция: ни DOM, ни сети — поэтому
 * проверяется тестом целиком, а не «посмотрели глазами один раз».
 *
 * Стиль описывает ОДИН район — тот, что накрывает точку человека. Соседние
 * районы карта подкладывает на ходу через `buildRegionOverlay` (ниже): те же
 * слои с суффиксом района в идентификаторах.
 */
export function buildVedarStyle(
  theme: VedarMapTheme,
  sources: VedarStyleSources,
): Record<string, unknown> {
  const p = PALETTES[theme];
  const glyphs = sources.glyphsUrl || null;
  const font = sources.glyphsFont ?? 'Noto Sans Regular';
  const r = layerRefs(sources, '');
  return {
    version: 8,
    name: `Ведар — ${theme === 'dark' ? 'тёмная' : 'светлая'} топооснова`,
    // Есть глифы — есть подписи; нет — нет и слоя подписей (см. glyphsUrl).
    // Ключ вообще не выставляется, когда его нет: `glyphs: undefined` в
    // объекте стиля MapLibre трактует не как отсутствие, а как значение.
    ...(glyphs ? { glyphs } : {}),
    sources: {
      ...terrainSource(sources, ''),
      // Маршрут и след кладёт компонент: их геометрия приходит из БД и
      // меняется на ходу, стилю о ней знать нечего, кроме вида линии.
      route: { type: 'geojson', data: emptyFeatureCollection() },
      // Толчки за сутки кладёт компонент (VedarMap `quakes`), как и маршрут.
      [QUAKES_SOURCE]: { type: 'geojson', data: emptyFeatureCollection() },
      // Линии и площади: один векторный пакет либо GeoJSON по слоям.
      ...r.sources(),
      ...vedarOceanSource(sources, ''),
      ...vedarPlacesSource(sources, ''),
      // Контур края — данными в самом стиле, не адресом: рисуется сразу и
      // без сети, пока рельеф и море едут из хранилища (см. landOutlineLayers).
      [LAND_OUTLINE_SOURCE]: { type: 'geojson', data: landGeoJSON() },
    },
    layers: [
      // Фон — «не знаю»: сквозь прозрачные дыры покрытия и за краем пакетов
      // виден он, а не цвет страницы.
      { id: 'bg', type: 'background', paint: { 'background-color': p.nodata } },
      // Вода с z8 — под всем рельефом: проступает только в дырах DEM над
      // морем (см. vedarOceanUnderLayers). Сразу над фоном — туда же карта
      // ставит такую подложку соседа (oceanUnderAnchor).
      ...vedarOceanUnderLayers(sources, p, ''),
      // Контур края — следом, под всем остальным: первое, что видно, и первое,
      // что закрывает пришедший рельеф. С подложкой воды не спорит: она в
      // море, контур на суше.
      ...landOutlineLayers(p),
      // Гипсометрия — под всем: цвет высоты, поверх него заливки и тень.
      reliefLayer(p, '', tierMaxzoom(sources), tierMinzoom(sources)),
      // Заливки ПОД тенью: лес и ледник получают рельеф, вода плоская и так.
      ...osmFillLayers(r, p, ''),
      hillshadeLayer(theme, p, '', tierMaxzoom(sources), tierMinzoom(sources)),
      // Океан — НАД тенью: море там, где берег OSM, а не там, где DEM дал
      // ноль или промолчал. Над тенью, а не под ней: на стыках клеток DEM
      // граница «ноль моря / нет данных» — обрыв в 500 м, и тень рисует его
      // швом через всё море (кадры 05.09, z5).
      ...vedarOceanLayers(sources, p, ''),
      ...contourLayers(r, p, glyphs, font, ''),
      // Реки, дороги, тропы — над горизонталями, под линией маршрута: путь
      // человека читается поверх карты, а не сквозь неё.
      ...osmLineLayers(r, p, ''),
      {
        // Свой след — ПОД маршрутом: маршрут — обещание, след — история.
        // Тонкий, голубой, сплошной (это запись, а не обещание пути), без
        // casing. 02.09 без своего слоя он лёг толстым зелёным треком.
        id: 'route-trail',
        type: 'line',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'trail'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.trail,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 14, 2.5],
          'line-opacity': 0.85,
        },
      },
      // ── Линии маршрута. Вид — по §12, род приходит свойством `kind` от
      // компонента (track / sketch / connector), который сам берёт его из
      // lib/map/line-standard. Стиль НЕ решает род: он его читает, ровно как
      // это устроено на Leaflet-поверхностях.
      //
      // Три СЛОЯ, а не один с выражениями: `line-dasharray` в MapLibre не
      // умеет зависеть от свойства feature (только от зума), и первый живой
      // рендер 02.09 это показал — набросок подборки «Авачинский перевал
      // (база Три вулкана)» (8 точек на 28 км) лёг веером толстых сплошных
      // зелёных линий, то есть предъявил себя как путь, по которому идут.
      // Ровно то, что §12 запрещает. Каждому роду — свой слой со своим
      // пунктиром; подложка (casing) — только у настоящего трека: у пунктира
      // она залила бы просветы и вернула вид трека.
      {
        id: 'route-casing',
        type: 'line',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'track'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.trackCasing,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 9],
          'line-opacity': 0.55,
        },
      },
      {
        id: 'route-line',
        type: 'line',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'track'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.track,
          // Зумовое выражение — верхним уровнем: MapLibre не принимает
          // interpolate(['zoom']) внутри case и отвергает стиль целиком
          // (полевой прогон 01.09, «requires a "step" or "interpolate"»).
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 5],
          'line-opacity': 0.95,
        },
      },
      {
        // Набросок и импорт: пунктир, приглушённый, 2px (§12). Без casing.
        id: 'route-sketch',
        type: 'line',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'sketch'],
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': p.sketch,
          'line-width': 2,
          'line-dasharray': [4, 3],
          'line-opacity': 0.9,
        },
      },
      {
        // Построение — подход по азимуту, связка: пунктир, серый, 2px (§12).
        // Не путь вовсе, и «Маршрутом» не называется.
        id: 'route-connector',
        type: 'line',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'connector'],
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': p.connector,
          'line-width': 2,
          'line-dasharray': [3, 3],
          'line-opacity': 0.8,
        },
      },
      {
        // Рассчитанный автопуть (05.09, «маршруты не прокладываются на
        // карте»): до этого дня он жил на Leaflet-карточке в 220 пикселей
        // рядом с большой картой. Вид — из line-standard (calculatedCarLine):
        // сплошной синий, 4px — не зелёный трека и не серый построения; он
        // идёт по дорожному графу, это не догадка и не прямая.
        id: 'route-calculated',
        type: 'line',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'calculated'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': p.calculated,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 5],
          'line-opacity': 0.9,
        },
      },
      {
        // Пеший путь по тропам OSM (03.10) — тот же синий, но ПУНКТИРОМ
        // (calculatedFootLine): посчитан маршрутизатором, на месте никем не
        // проверен. Сплошная обещала бы больше, чем мы знаем (§12).
        id: 'route-calculated-foot',
        type: 'line',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'calculated_foot'],
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': p.calculated,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 5],
          'line-dasharray': [2, 1.5],
          'line-opacity': 0.95,
        },
      },
      {
        // Концы автопути — «старт на дороге» и «цель на дороге»: точка
        // привязки к графу, не сама цель. Кольцо цвета линии на фоне карты.
        id: 'route-calculated-end',
        type: 'circle',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'calculated_end'],
        paint: {
          'circle-radius': 6,
          'circle-color': p.contourLabelHalo,
          'circle-stroke-color': p.calculated,
          'circle-stroke-width': 3,
        },
      },
      {
        // Булавка точки, по которой ткнули (05.09, по образцу навигатора):
        // кольцо акцента с белой каймой — над всеми линиями, под подписями.
        id: 'route-pin',
        type: 'circle',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'pin'],
        paint: {
          'circle-radius': 8,
          'circle-color': p.pin,
          'circle-stroke-color': p.contourLabelHalo,
          'circle-stroke-width': 3,
        },
      },
      ...(glyphs ? [{
        id: 'route-calculated-end-label',
        type: 'symbol',
        source: 'route',
        filter: ['==', ['get', 'kind'], 'calculated_end'],
        layout: {
          'text-field': ['get', 'label'],
          'text-font': [font],
          'text-size': 13,
          'text-offset': [0, 1.2],
          'text-anchor': 'top',
        },
        // Цвет текста — цвет подписи места, а не синий линии (03.10, владелец:
        // «надпись цель на дороге не читается»): синий по тёмно-зелёному
        // рельефу сливался, и тонкий ореол его не спасал. Принадлежность к
        // автопути и так видна — кольцо этого цвета прямо над подписью.
        paint: { 'text-color': p.place, 'text-halo-color': p.contourLabelHalo, 'text-halo-width': 2 },
      }] : []),
      // Имя реки — под символами: подписывается вдоль русла и уступает
      // место ориентирам.
      ...osmWaterLabelLayers(r, p, glyphs, font, ''),
      // Приюты, перевалы, броды, источники — над линиями, под местами.
      ...osmShelterPassLayers(r, p, ''),
      // Места платформы — над всем: ради них карту и открывают, а профиль
      // безопасности точки — то, о чём человек в поле спрашивает первым.
      // Вершины и посёлки OSM отсюда убраны 13.09 — см. OSM_LAYERS_NOT_DRAWN.
      ...vedarPlaceLayers(sources, p, '', glyphs, font),
      // Толчки — поверх мест: это не география, а тревога последних суток.
      quakeLayer(p),
    ],
  };
}

/**
 * Ярус подкладки соседнего района (02.09, скрин владельца «карты нет
 * других районов»: при отдалении виден один пакет, остальные девять —
 * чёрные).
 *
 *  - `base`   — рельеф и вершины. Рельеф читается из PMTiles кусками, по
 *               видимым тайлам, и стоит дёшево на любом зуме; вершин в
 *               районе десятки, файл — килобайты.
 *  - `detail` — горизонтали и остальные OSM-слои. Это GeoJSON, и MapLibre
 *               скачивает его ЦЕЛИКОМ: у Эссо 16 МБ горизонталей, у
 *               Кроноцкого 8.6. Десять районов разом на обзорном зуме — это
 *               десятки мегабайт мобильного трафика ради линий, которых на
 *               том зуме всё равно не видно (contour-minor начинается с z11).
 *               Поэтому ярус подкладывается только вблизи (см.
 *               DETAIL_MIN_ZOOM в VedarMap).
 */
/**
 * Адрес файла у каждого источника стиля — чтобы отказ можно было назвать
 * ИМЕНЕМ ФАЙЛА, а не только текстом исключения.
 *
 * Скрин владельца 02.09 из поля: «Своя карта не отрисовалась: Expected ','
 * or ']' after array element in JSON at position 387966». Сообщение верное и
 * бесполезное: под точкой лежит район, а вокруг подкладываются соседние — у
 * каждого горизонтали и семь слоёв OSM, восемьдесят с лишним файлов, и
 * который из них оборвался, из этой строки не следует никак.
 *
 * MapLibre при этом ЗНАЕТ: в событии ошибки едет `sourceId` — его
 * подставляет Style (setEventedParent у менеджера тайлов). Перевод
 * идентификатора в имя файла берётся из самого объекта стиля, а не разбором
 * строки: `osm-paths-south-kamchatka` на дефисы однозначно не делится, и
 * такой разбор врал бы ровно на districts с дефисом в имени.
 */
export function sourceUrlIndex(sources: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, src] of Object.entries(sources ?? {})) {
    if (!src || typeof src !== 'object') continue;
    const s = src as { data?: unknown; url?: unknown };
    // `data` у geojson, `url` у raster-dem поверх pmtiles. Встроенный
    // GeoJSON (источник `route`) — объект, а не адрес: файла у него нет.
    const url = typeof s.data === 'string' ? s.data : typeof s.url === 'string' ? s.url : null;
    if (url) out[id] = url;
  }
  return out;
}

export type RegionTier = 'base' | 'detail';

/**
 * Ярус `detail` (горизонтали, OSM-заливки и линии) подкладывается соседям
 * только с этого зума: ниже contour-minor всё равно не рисуется (minzoom 11),
 * а обзорному виду хватает рельефа и вершин. Живёт здесь, а не в VedarMap:
 * снимки на раннере (snapshot-packs) собирают подкладки тем же правилом, а
 * компонент с CSS-импортом в tsx не грузится.
 */
export const DETAIL_MIN_ZOOM = 10;

export interface RegionOverlay {
  sources: Record<string, unknown>;
  layers: Array<Record<string, unknown>>;
}

/**
 * Те же источники и слои, что в основном стиле, но с суффиксом района в
 * идентификаторах — чтобы их можно было добавить на живую карту рядом с
 * уже стоящими. Одни и те же сборщики на оба случая: второй набор правил
 * вида разошёлся бы с первым при следующей правке палитры (§12, тот же
 * урок про три экрана и три правила).
 */
export function buildRegionOverlay(
  theme: VedarMapTheme,
  sources: VedarStyleSources,
  regionId: string,
  tier: RegionTier,
): RegionOverlay {
  const p = PALETTES[theme];
  const glyphs = sources.glyphsUrl || null;
  const ns = `-${regionId}`;
  const font = sources.glyphsFont ?? 'Noto Sans Regular';
  if (tier === 'base') {
    // Базовый ярус соседа — рельеф, океан и НАШИ места. Вершины и посёлки
    // OSM стояли здесь как «два слоя-ориентира, ради которых обзорный вид и
    // нужен»; 13.09 владелец убрал их с карты совсем (безымянный кружок
    // после снятия подписей ничего не сообщал), и ярус остался на рельефе
    // и собственных точках — за ориентир теперь отвечают они.
    //
    // OSM-источников у базового яруса больше нет вовсе: единственные два,
    // что он подкладывал, — как раз peaks и places. Всё остальное OSM живёт
    // в ярусе detail, с z10.
    return {
      sources: {
        ...terrainSource(sources, ns),
        ...vedarOceanSource(sources, ns),
        ...vedarPlacesSource(sources, ns),
      },
      layers: [
        // Подложку воды карта переставит под весь рельеф (oceanUnderAnchor).
        ...vedarOceanUnderLayers(sources, p, ns),
        reliefLayer(p, ns, tierMaxzoom(sources), tierMinzoom(sources)),
        hillshadeLayer(theme, p, ns, tierMaxzoom(sources), tierMinzoom(sources)),
        ...vedarOceanLayers(sources, p, ns),
        ...vedarPlaceLayers(sources, p, ns, glyphs, font),
      ] as Array<Record<string, unknown>>,
    };
  }
  // Ярус detail берёт источники как есть: вершины и посёлки отсеивает
  // OSM_LAYERS_NOT_DRAWN внутри osmSources, а не список исключений здесь.
  // До 13.09 они вычитались тут вручную — чтобы не продублировать базовый
  // ярус, который их подкладывал; теперь их не рисует никто.
  const r = layerRefs(sources, ns);
  return {
    // Векторный источник района заводится ЗДЕСЬ: с 13.09 базовый ярус не
    // рисует из пакета ни одного слоя (вершины и посёлки убраны), и держать
    // источник ради ничего значило бы качать тайлы впустую. Карта всё равно
    // не добавляет источник дважды (см. VedarMap), так что порядок ярусов
    // этому не мешает.
    sources: r.sources(),
    layers: [
      ...osmFillLayers(r, p, ns),
      ...contourLayers(r, p, glyphs, font, ns),
      ...osmLineLayers(r, p, ns),
      ...osmWaterLabelLayers(r, p, glyphs, font, ns),
      ...osmShelterPassLayers(r, p, ns),
    ] as Array<Record<string, unknown>>,
  };
}

function terrainSource(sources: VedarStyleSources, ns: string): Record<string, unknown> {
  return {
    [`terrain${ns}`]: {
      type: 'raster-dem',
      url: sources.terrainUrl,
      tileSize: 256,
      // Mapbox terrain-RGB: height = -10000 + (R*65536 + G*256 + B) * 0.1
      encoding: 'mapbox',
      maxzoom: sources.terrainMaxZoom,
      attribution: sources.attribution,
    },
  };
}

function contoursSource(sources: VedarStyleSources, ns: string): Record<string, unknown> {
  return {
    [`contours${ns}`]: {
      type: 'geojson',
      data: sources.contoursUrl,
      attribution: sources.attribution,
    },
  };
}

/**
 * Гипсометрическая окраска — слой `color-relief` MapLibre (есть с 5.7, у нас
 * 6.6): цвет считается на клиенте ИЗ ВЫСОТ того же terrain-RGB, что и тень.
 * Ни нового файла, ни пересборки пакета — те же байты, второе прочтение.
 * Ступени — из палитры темы (см. MapPalette.relief).
 */
function reliefLayer(p: MapPalette, ns: string, maxzoom?: number, minzoom?: number): Record<string, unknown> {
  const stops: Array<number | string> = [];
  for (const [m, color] of p.relief) stops.push(m, color);
  return {
    id: `relief${ns}`,
    type: 'color-relief',
    source: `terrain${ns}`,
    ...(maxzoom !== undefined ? { maxzoom } : {}),
    ...(minzoom !== undefined ? { minzoom } : {}),
    paint: {
      'color-relief-color': ['interpolate', ['linear'], ['elevation'], ...stops],
      'color-relief-opacity': 1,
    },
  };
}

function hillshadeLayer(theme: VedarMapTheme, p: MapPalette, ns: string, maxzoom?: number, minzoom?: number): Record<string, unknown> {
  return {
    id: `hillshade${ns}`,
    type: 'hillshade',
    source: `terrain${ns}`,
    ...(maxzoom !== undefined ? { maxzoom } : {}),
    ...(minzoom !== undefined ? { minzoom } : {}),
    paint: {
      'hillshade-shadow-color': p.shadow,
      'hillshade-highlight-color': p.highlight,
      'hillshade-accent-color': p.accentShadow,
      // Поверх гипсометрии тень нужна слабее, чем поверх плоского фона:
      // цвет уже несёт высоту, тени остаётся форма склона. На обзорных
      // зумах ещё слабее — там 30-метровый рельеф даёт не форму, а шум.
      'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'],
        8, theme === 'dark' ? 0.35 : 0.2,
        11, theme === 'dark' ? 0.6 : 0.4,
        14, theme === 'dark' ? 0.72 : 0.45],
      'hillshade-illumination-anchor': 'viewport',
      'hillshade-illumination-direction': 315,
    },
  };
}

function contourLayers(
  r: LayerRefs, p: MapPalette, glyphs: string | null, font: string, ns: string,
): unknown[] {
  const c = r.contours();
  const fine = r.fine();
  return [
    // Частые (20 м) — только из векторного пакета и только вблизи: тоньше и
    // бледнее сотенных, чтобы форма склона читалась, а лист не серел.
    ...(fine ? [{
      id: `contour-fine${ns}`,
      type: 'line',
      ...fine,
      filter: ['==', ['get', 'kind'], 'fine'],
      minzoom: 13,
      paint: {
        'line-color': p.contourMinor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.3, 15, 0.6],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.25, 15, 0.5],
      },
    }] : []),
    {
      id: `contour-minor${ns}`,
      type: 'line',
      ...c,
      filter: ['==', ['get', 'kind'], 'minor'],
      // Частые линии на мелком зуме сливаются в кашу — там их нет вовсе.
      minzoom: 11,
      paint: {
        'line-color': p.contourMinor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 0.8],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.35, 13, 0.7],
      },
    },
    {
      id: `contour-major${ns}`,
      type: 'line',
      ...c,
      filter: ['==', ['get', 'kind'], 'major'],
      paint: {
        'line-color': p.contourMajor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 1.4],
        'line-opacity': 0.85,
      },
    },
    // Слой подписей создаётся ТОЛЬКО при наличии глифов. Иначе MapLibre
    // отвергает весь стиль, и человек получает чёрный экран вместо карты.
    ...(glyphs ? [{
      id: `contour-label${ns}`,
      type: 'symbol',
      ...c,
      filter: ['==', ['get', 'kind'], 'major'],
      minzoom: 11,
      layout: {
        'symbol-placement': 'line',
        // Шрифт — тот, что лежит в нашем хранилище (pack-source, PACK_GLYPHS).
        'text-font': [font],
        // Число берётся ИЗ ДАННЫХ. Это и есть разница между картой и
        // картинкой: подпись нельзя «нарисовать похоже».
        'text-field': ['to-string', ['get', 'ele']],
        'text-size': 10,
        'text-max-angle': 25,
        'text-padding': 6,
        'symbol-spacing': 320,
        'text-allow-overlap': false,
        'text-ignore-placement': false,
      },
      paint: {
        'text-color': p.contourLabel,
        'text-halo-color': p.contourLabelHalo,
        'text-halo-width': 1.4,
      },
    }] : []),
  ];
}

/**
 * Слои пакета, которые карта больше не рисует (решение владельца 13.09:
 * «белые точки и рыжие не понятны, удалим их» — после снятия подписей
 * кружок вершины и посёлка перестал что-либо сообщать).
 *
 * Источник тоже не создаётся, а не только слой: geojson-источник MapLibre
 * ЗАГРУЖАЕТ файл сразу, как его добавили, даже если на него не смотрит ни
 * один слой. Оставить источник значило бы качать два файла на каждый район
 * ради ничего — на телефоне в поле это чужой трафик за наш счёт.
 *
 * Файлы в пакетах остаются: конвейер их собирает, и вернуть слой — одна
 * строка. Удалять их из `build_osm.py` значило бы пересобирать пакеты ради
 * решения о виде карты.
 */
const OSM_LAYERS_NOT_DRAWN: ReadonlySet<string> = new Set(['peaks', 'places']);

/**
 * Источники OSM — только для слоёв, чьи адреса есть И которые карта рисует.
 * Атрибуция ODbL у каждого.
 */
function osmSources(urls: VedarStyleSources['osmUrls'], ns: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [layer, url] of Object.entries(urls ?? {})) {
    if (!url || OSM_LAYERS_NOT_DRAWN.has(layer)) continue;
    out[`osm-${layer}${ns}`] = { type: 'geojson', data: url, attribution: OSM_ATTRIBUTION };
  }
  return out;
}

function osmFillLayers(r: LayerRefs, p: MapPalette, ns: string): unknown[] {
  const out: unknown[] = [];
  // Покрытия — под лесом: лес в OSM часто лежит поверх стланика тем же
  // контуром, и лес честнее. Застройка — ниже всех: она самая грубая.
  //
  // Непрозрачность поднята 06.09 (владелец: «качество и детальность») вместе
  // с цветом выше: слой рисуется РАНЬШЕ hillshade (см. порядок в
  // buildVedarStyle/buildRegionOverlay) и тень поверх ещё гасит контраст —
  // на снимках прогона 14 покрытия при 0.45-0.5 не читались вовсе поверх
  // своего же склона, хотя опасность (стланик, болото) для того и рисуется.
  const fills: Array<[OsmLayer, string, number]> = [
    ['residential', p.residential, 0.55],
    ['rock', p.rock, 0.55],
    ['sand', p.sand, 0.6],
    ['scrub', p.scrub, 0.6],
    ['wetland', p.wetland, 0.6],
  ];
  for (const [layer, color, opacity] of fills) {
    const ref = r.osm(layer);
    if (!ref) continue;
    out.push({
      id: `osm-${layer}${ns}`, type: 'fill', ...ref,
      paint: { 'fill-color': color, 'fill-opacity': opacity },
    });
  }
  const wood = r.osm('wood');
  if (wood) {
    out.push({
      id: `osm-wood${ns}`, type: 'fill', ...wood,
      paint: { 'fill-color': p.wood, 'fill-opacity': 0.55 },
    });
  }
  const glacier = r.osm('glacier');
  if (glacier) {
    out.push({
      id: `osm-glacier${ns}`, type: 'fill', ...glacier,
      paint: { 'fill-color': p.glacier, 'fill-opacity': 0.7 },
    });
  }
  const water = r.osm('water');
  if (water) {
    out.push({
      id: `osm-water${ns}`, type: 'fill', ...water,
      paint: { 'fill-color': p.water, 'fill-opacity': 0.9 },
    });
  }
  return out;
}

function osmLineLayers(r: LayerRefs, p: MapPalette, ns: string): unknown[] {
  const out: unknown[] = [];
  const waterways = r.osm('waterways');
  const roads = r.osm('roads');
  const paths = r.osm('paths');
  if (waterways) {
    out.push({
      id: `osm-waterways${ns}`, type: 'line', ...waterways,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.waterway,
        // Река шире ручья — по тегу, не по догадке.
        'line-width': ['interpolate', ['linear'], ['zoom'],
          10, ['case', ['==', ['get', 'kind'], 'river'], 1.2, 0.6],
          14, ['case', ['==', ['get', 'kind'], 'river'], 2.6, 1.2]],
        'line-opacity': 0.9,
      },
    });
  }
  if (roads) {
    // Обводка (casing) под дорогой — то, чем дорога на карте отличается от
    // ручья того же цвета: у неё есть край. Ширина — по классу дороги.
    const width = ['interpolate', ['linear'], ['zoom'],
      8, ['match', ['get', 'kind'], ['primary', 'trunk'], 1.2, ['secondary', 'tertiary'], 0.9, 0.5],
      14, ['match', ['get', 'kind'], ['primary', 'trunk'], 4, ['secondary', 'tertiary'], 3, 2]];
    out.push({
      id: `osm-roads-casing${ns}`, type: 'line', ...roads,
      minzoom: 10,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.background,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 14, 6],
        'line-opacity': 0.6,
      },
    });
    out.push({
      id: `osm-roads${ns}`, type: 'line', ...roads,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.road,
        'line-width': width,
        'line-opacity': 0.9,
      },
    });
  }
  if (paths) {
    out.push({
      id: `osm-paths${ns}`, type: 'line', ...paths,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': p.path,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 14, 1.8],
        // Тропа с OSM — не наш снятый трек: пунктир, как у всего, что не
        // обещает ведения (§12). Сплошная тёплая линия читалась бы как путь.
        'line-dasharray': [3, 2],
        'line-opacity': 0.9,
      },
    });
  }
  const cliffs = r.osm('cliffs');
  if (cliffs) {
    // Обрыв — линия цвета тревоги, ПОВЕРХ троп: подойти к нему по тропе
    // можно, и линия обязана быть видна раньше, чем край под ногами.
    out.push({
      id: `osm-cliffs${ns}`, type: 'line', ...cliffs,
      minzoom: 11,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': p.cliff,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 14, 2.4],
        'line-opacity': 0.95,
      },
    });
  }
  return out;
}

/*
 * ВЕРШИНЫ И ПОСЁЛКИ OSM: ПОЧЕМУ ИХ НЕТ НА КАРТЕ
 *
 * Слои `osm-peaks` и `osm-places` удалены 13.09 (решение владельца, два шага
 * за один день). Сюда ссылаются остальные упоминания решения в файле.
 *
 * Сначала с карты ушли точечные подписи: у иконки места стоит
 * `icon-ignore-placement: true` (иначе 383 точки прятались бы друг за друга
 * на обзоре), а значит текст рядом не видел маркер как препятствие и
 * ложился прямо на него — при зуме ≥8.5 «Синичкина 279» закрывала точку, и
 * тапнуть её было нечем.
 *
 * Без подписи остался безымянный кружок: «белые точки и рыжие не понятны»
 * (владелец, скрин зума 9.1). Кружок вершины не отвечал ни на один вопрос
 * поля — ни имени, ни высоты, ни принадлежности к нашим 117 точкам, —
 * а от НАШИХ маркеров отличался только формой. Удалён вместе с посёлками:
 * у обоих слоёв и источники не создаются — см. OSM_LAYERS_NOT_DRAWN.
 *
 * Приюты, перевалы, броды и источники ОСТАВЛЕНЫ намеренно (см.
 * `osmShelterPassLayers`): они видны только с z9-z10, то есть в поле, и
 * отвечают на вопросы «где ночевать», «где переваливать», «где перейти
 * реку» — кружок там сообщает факт местности даже без подписи.
 */

/**
 * Океан обзорного яруса — один GeoJSON, производный от OSM (полигоны суши),
 * потому и атрибуция OSM. Нет адреса — нет ни источника, ни слоя.
 */
function vedarOceanSource(sources: VedarStyleSources, ns: string): Record<string, unknown> {
  if (!sources.oceanUrl) return {};
  return {
    [`vedar-ocean${ns}`]: { type: 'geojson', data: sources.oceanUrl, attribution: OSM_ATTRIBUTION },
  };
}

/**
 * Заливка океана — цветом воды палитры, тем же, что у первой ступени
 * гипсометрии: на стыке ярусов (z7 → z8, где океана уже нет и море красит
 * DEM) цвет не меняется. Непрозрачная: под ней гипсометрия «не знаю»-серого
 * и нулевой высоты, и обе должны уступить берегу OSM.
 */
function vedarOceanLayers(sources: VedarStyleSources, p: MapPalette, ns: string): unknown[] {
  if (!sources.oceanUrl) return [];
  return [{
    id: `vedar-ocean${ns}`, type: 'fill', source: `vedar-ocean${ns}`,
    // Только на обзорных зумах: с z8 клетка читает DEM на полной сетке, и
    // берег в 200 м упрощения лёг бы поверх честного берега по высоте.
    maxzoom: OVERVIEW_LAYER_MAXZOOM,
    filter: ['==', ['get', 'kind'], 'ocean'],
    paint: { 'fill-color': p.water, 'fill-opacity': 1, 'fill-antialias': true },
  }, {
    // Квадраты, для которых Copernicus тайла не публикует (build_ocean.py,
    // kind=void): суши там нет по списку самого Copernicus. Внутри клетка
    // пишет «нет данных» (-500 м) рядом с морем 0 м, и тень рисовала по
    // краю квадрата обрыв — тонкую рамку посреди моря (кадры 24.09 после
    // подложки воды). Эта заливка — ПОВЕРХ тени и только с z8: ниже шов
    // закрывает обзорная заливка океана.
    id: `${OCEAN_VOID_PREFIX}${ns}`, type: 'fill', source: `vedar-ocean${ns}`,
    minzoom: OVERVIEW_LAYER_MAXZOOM,
    filter: ['==', ['get', 'kind'], 'void'],
    paint: { 'fill-color': p.water, 'fill-opacity': 1, 'fill-antialias': true },
  }];
}

/** Префикс заливки квадратов без DEM — её не перекрывает ничья тень. */
/**
 * Контур края раньше рельефа (03.10, скрин владельца с 4G: пустой бежевый
 * прямоугольник, пока подложка не пришла — «сначала прорисовывать контур и
 * потом заполнять рельеф»). Суша — заливкой чуть темнее «не знаю», берег —
 * линией. Данные — кольца lib/geo/land (Natural Earth 10m, упрощение ~1 км),
 * то есть настоящий берег, а не рисунок: ни форм, ни подробностей сверх
 * источника. Рельеф непрозрачен на суше и закрывает контур целиком, океан
 * ложится поверх моря — заглушка уходит сама, по мере прихода данных.
 */
export const LAND_OUTLINE_SOURCE = 'land-outline';
export function landOutlineLayers(p: MapPalette): Array<Record<string, unknown>> {
  return [
    {
      id: 'land-outline-fill', type: 'fill', source: LAND_OUTLINE_SOURCE,
      filter: ['==', ['get', 'kind'], 'land'],
      paint: { 'fill-color': p.landHint, 'fill-opacity': 1, 'fill-antialias': true },
    },
    {
      id: 'land-outline-coast', type: 'line', source: LAND_OUTLINE_SOURCE,
      filter: ['==', ['get', 'kind'], 'coast'],
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': p.contourMajor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.8, 8, 1.4],
        'line-opacity': 0.9,
      },
    },
  ];
}

export const OCEAN_VOID_PREFIX = 'vedar-ocean-void';

/** Суша обзора /map на схеме — сразу над фоном, под водой (lib/map/overview-land-cover). */
export const SCHEME_LAND_LAYER_ID = 'vedar-map-mainland-continue';

/** Префикс подложки воды — по нему карта и снимки кладут её под весь рельеф. */
export const OCEAN_UNDER_PREFIX = 'vedar-ocean-under';

/**
 * Подложка воды с z8 (24.09, скрин владельца «закрась море», зум 8.8): тот
 * же океан, но ПОД всем рельефом, сразу над фоном «не знаю».
 *
 * С z8 обзорная заливка кончается, и море красит только DEM клетки. Над
 * открытым морем у Copernicus тайлов нет — клетка там прозрачна, и сквозь
 * неё проступал серый фон: прямоугольник «не знаю» посреди океана, хотя
 * берег OSM знает, что там вода. Снизу подложка не спорит с высотой: где
 * DEM есть, берег рисует он, а вода проступает только в дырах покрытия.
 * Суша в полигон океана не входит, поэтому дыра DEM на суше остаётся
 * серой — там «не знаю» честное.
 */
function vedarOceanUnderLayers(sources: VedarStyleSources, p: MapPalette, ns: string): unknown[] {
  if (!sources.oceanUrl) return [];
  return [{
    id: `${OCEAN_UNDER_PREFIX}${ns}`, type: 'fill', source: `vedar-ocean${ns}`,
    // Встык с обзорной заливкой: та кончается на z8 (исключающий maxzoom).
    minzoom: OVERVIEW_LAYER_MAXZOOM,
    filter: ['==', ['get', 'kind'], 'ocean'],
    paint: { 'fill-color': p.water, 'fill-opacity': 1, 'fill-antialias': true },
  }];
}

/**
 * Куда вставить подложку воды в уже собранный список слоёв: перед первым
 * слоем над фоном. Подложки соседей приходят позже основного стиля, и без
 * явного места они легли бы поверх рельефа клеток.
 */
export function oceanUnderAnchor(layerIds: readonly string[]): string | undefined {
  // Подложка суши обзора (overview-land-cover) лежит ниже воды: вода соседа,
  // пришедшая позже, не должна оказаться под сушей.
  return layerIds.slice(layerIds.indexOf('bg') + 1).find((id) => id !== SCHEME_LAND_LAYER_ID);
}

/**
 * Перед каким слоем карта ставит слой соседа (VedarMap и снимки на раннере —
 * одно правило на оба места, иначе снимок показал бы не то, что телефон).
 *
 *   - подложка воды — под весь рельеф, сразу над фоном;
 *   - гипсометрия и тень — под заливку квадратов без DEM, если она уже
 *     стоит: иначе тень клетки, подложенной позже обзора, снова нарисовала
 *     бы рамку поверх воды;
 *   - прочие заливки — под тень своего района (лес получает рельеф);
 *   - остальное — под линию маршрута: путь читается поверх карты.
 */
export function neighborLayerAnchor(
  layer: { id?: unknown; type?: unknown },
  regionId: string,
  layerIds: readonly string[],
): string | undefined {
  const id = String(layer.id);
  const has = (x: string) => layerIds.includes(x);
  if (id.startsWith(OCEAN_UNDER_PREFIX)) return oceanUnderAnchor(layerIds);
  if (layer.type === 'color-relief' || layer.type === 'hillshade') {
    const voidId = layerIds.find((x) => x.startsWith(OCEAN_VOID_PREFIX));
    if (voidId) return voidId;
  } else if (layer.type === 'fill' && !id.startsWith(OCEAN_VOID_PREFIX) && has(`hillshade-${regionId}`)) {
    return `hillshade-${regionId}`;
  }
  return has('route-trail') ? 'route-trail' : undefined;
}

/**
 * Источник слоя мест платформы — один GeoJSON на пакет, со своей атрибуцией
 * (наши данные, не OpenStreetMap). Нет адреса — нет источника: слой без
 * файла MapLibre честно не нарисует, но и просить файл, которого нет
 * (PLACES_BUILT), карта не должна.
 */
function vedarPlacesSource(sources: VedarStyleSources, ns: string): Record<string, unknown> {
  if (!sources.placesUrl) return {};
  return {
    [`vedar-places${ns}`]: { type: 'geojson', data: sources.placesUrl, attribution: PLACES_ATTRIBUTION },
  };
}

/**
 * Места платформы (05.09, форма — 07.09, цвет заливки по категории — 10.09).
 * Точка — факт географии (§9 CLAUDE.md), и на карте она отвечает на два
 * вопроса разом: «что здесь» и «чем опасно». Форма и заливка несут первый
 * ответ, кромка — второй:
 *
 *   - ФОРМА И ЗАЛИВКА — по типу места (`kind`, тот же столбец, что и
 *     фильтр-чипсы): вулкан — силуэт горы своего оранжевого, источник —
 *     кружок с паром своего красного, гейзер — фонтаном своего цвета, и так
 *     у каждого типа (lib/map/place-marker-icons.ts, PLACE_KIND_COLOR — тот
 *     же набор форм и цветов, что у старой Leaflet-карты divIcon-маркерами,
 *     единый источник на обе карты). Заливку выбирает VedarMap
 *     (`styleimagemissing`), не этот файл — здесь только имя иконки;
 *   - КРОМКА — из ДАННЫХ профиля безопасности: место с записанными
 *     опасностями (`hazard_types` не пуст) — кромка цвета тревоги, тот же,
 *     что у обрыва; иначе — кромка фона карты (контраст с любой ступенью
 *     гипсометрии). До 10.09 опасность красила ЗАЛИВКУ (два цвета на все
 *     ~20 типов), и вулкан с записанным профилем терял свой «вулканический»
 *     оранжевый — становился неотличим от источника. Опасность красится по
 *     данным, не по типу: вулкан без профиля не тревожный «на всякий
 *     случай» — это выдумка (§4.0).
 *
 * Подпись (текст рядом с иконкой, ниже) красится отдельно — по опасности,
 * не по категории: список из 383 имён на карте читается быстрее, если
 * тревожный текст всегда одного цвета, а не пятнадцати.
 *
 * До правки 07.09 была только кромка: все места — один кружок двух цветов.
 * Владелец 07.09, после переезда `/map` на VedarMap: «геоточки были все со
 * своими маркерами» — разница типов читалась с одного взгляда на старой
 * карте и терялась на новой не по решению, а по недосмотру миграции.
 *
 * Стиль не может нарисовать растр сам (строится без DOM/canvas) — он лишь
 * называет иконку строковым выражением `icon-image`, дальше её растеризует
 * по требованию сам VedarMap (`styleimagemissing` → lib/map/place-icon-raster.ts).
 * Имя иконки кодирует ОБА ответа разом: `place-icon-<hazard|normal>-<kind>`.
 *
 * `hazard_types` в свойствах — массив (эндпоинт отдаёт `?? []`); MapLibre
 * держит вложенные значения GeoJSON как есть, и `length` по ним считается.
 * `coalesce` с пустым литералом — на случай объекта без поля вовсе; `kind`
 * тем же способом падает на `other`, если у места нет типа или он неизвестен
 * набору форм (растеризатор сам подставляет форму `other`, а не пустоту).
 *
 * Место видно с самого нижнего зума карты (OVERVIEW_MIN_ZOOM, сейчас z4; с
 * 29.09 — точкой, значок вблизи, см. ниже) —
 * на /map это первый экран, который видит человек, и «Точек: 383» под ним
 * не должно врать пустой картой (владелец 06.09, скрин: «точек мест нет»,
 * зум 4.4). `icon-allow-overlap` — тем же способом, каким кружок раньше
 * рисовался ВСЕГДА независимо от тесноты: без него MapLibre скрывал бы
 * иконки при столкновении на обзоре, где 383 точки густо стоят на крае —
 * это была бы новая, никем не просимая потеря точек.
 *
 * Текстовую подпись имени 13.09 снимали (вместе со всеми точечными
 * подписями карты): `icon-ignore-placement: true` выводил иконку из
 * вытеснения MapLibre, и подпись рисовалась поверх СОСЕДНЕЙ точки без
 * проверки коллизии — на зуме ≥8.5 текст «Синичкина 279» закрывал маркер, и
 * тапнуть по нему было нечем. 03.10 подпись вернулась по слову владельца
 * («пропали надписи мест») — с z11 и так, что маркер она закрыть не может:
 * см. слой `vedar-place-labels` в vedarPlaceLayers. Второй шаг 13.09 —
 * снятие самих кружков вершин и посёлков, см. OSM_LAYERS_NOT_DRAWN.
 *
 * ── Обзор — точками, значки — вблизи (решение владельца 29.09) ────────────
 *
 * «Значки мест мне не нравятся — слишком большая рябь в глазах»: на обзоре
 * (z4, /map открывается им) 379 значков разных форм и цветов с кромками
 * сливались в пёструю кашу. Из трёх вариантов владелец выбрал этот: ниже
 * PLACE_ICON_MIN_ZOOM место — маленькая точка в цвет типа, без кромки и
 * символа (тот же PLACE_KIND_COLOR, что у значка: вулкан остаётся
 * оранжевым); с него — прежний значок. Место при этом видно с самого
 * нижнего зума, как требует решение 06.09, — точкой, а не значком. Опасность
 * на обзоре не рисуется: она читается кромкой значка вблизи и в карточке.
 *
 * Слой точек зовётся `vedar-places-dots<ns>` — с префиксом `vedar-places`,
 * чтобы тап (startsWith), фильтр-чипы и кнопка видимости (includes
 * 'vedar-place') в VedarMap ловили его без правки.
 */
export const PLACE_ICON_MIN_ZOOM = 9;

/**
 * Толчки за последние сутки на карте (владелец 02.10: «не все толчки попадают
 * на карту, нужно показывать за последние сутки»). Кружок — размер по
 * магнитуде, прозрачность — по давности: свежий толчок ярче вчерашнего.
 * Свойства точки кладёт VedarMap (`mag`, `age_h`); стиль их только читает.
 */
export const QUAKES_SOURCE = 'quakes';
export const QUAKES_LAYER = 'vedar-quakes';

function quakeLayer(p: MapPalette): unknown {
  return {
    id: QUAKES_LAYER, type: 'circle', source: QUAKES_SOURCE,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['get', 'mag'], 2, 4, 4, 6.5, 5, 9, 6, 13, 7, 17],
      'circle-color': p.quake,
      'circle-opacity': ['interpolate', ['linear'], ['get', 'age_h'], 0, 0.9, 24, 0.4],
      'circle-stroke-color': p.contourLabelHalo,
      'circle-stroke-width': 1.5,
    },
  };
}

function placeKindColor(): unknown {
  const pairs: unknown[] = [];
  for (const [kind, hex] of Object.entries(PLACE_KIND_COLOR)) {
    if (kind === 'other') continue;
    pairs.push(kind, hex);
  }
  return ['match', ['coalesce', ['get', 'kind'], 'other'], ...pairs, PLACE_KIND_COLOR.other];
}

/**
 * С какого зума у места подпись (03.10). Ниже — значок без имени: на z9-10
 * в кадре десятки мест, и имена там — каша, а не ответ.
 */
export const PLACE_LABEL_MIN_ZOOM = 11;

function vedarPlaceLayers(
  sources: VedarStyleSources, p: MapPalette, ns: string,
  glyphs: string | null, font: string,
): unknown[] {
  if (!sources.placesUrl) return [];
  const source = `vedar-places${ns}`;
  const hazardous: unknown = ['>', ['length', ['coalesce', ['get', 'hazard_types'], ['literal', []]]], 0];
  const iconImage: unknown = [
    'concat', 'place-icon-',
    ['case', hazardous, 'hazard-', 'normal-'],
    ['coalesce', ['get', 'kind'], 'other'],
  ];
  return [{
    id: `vedar-places-dots${ns}`, type: 'circle', source,
    minzoom: OVERVIEW_MIN_ZOOM,
    maxzoom: PLACE_ICON_MIN_ZOOM,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], OVERVIEW_MIN_ZOOM, 2.4, 7, 3.2, 8, 5.8, PLACE_ICON_MIN_ZOOM, 6.4],
      'circle-color': placeKindColor(),
      'circle-opacity': 0.9,
    },
  },
  // Имя места — ПОД значками (03.10, владелец на экране «На маршруте»:
  // «пропали надписи мест»). 13.09 подписи сняли, потому что текст ложился
  // на соседний маркер: значок стоял с `icon-ignore-placement: true` и
  // препятствием для текста не был. Теперь наоборот: значок занимает место
  // в раскладке (`icon-ignore-placement: false`) и рисуется всегда
  // (`icon-allow-overlap: true`), а подпись слоем НИЖЕ раскладывается после
  // значков и уступает им. Не влезла — не рисуется; маркер не закрывается
  // никогда, имя по-прежнему узнаётся тапом. Тап ловит только префикс
  // `vedar-places`, подпись под него не попадает.
  ...(glyphs ? [{
    id: `vedar-place-labels${ns}`, type: 'symbol', source,
    minzoom: PLACE_LABEL_MIN_ZOOM,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': [font],
      'text-size': ['interpolate', ['linear'], ['zoom'], PLACE_LABEL_MIN_ZOOM, 11, 14, 13],
      // Значок стоит НАД точкой (icon-anchor bottom) — имя под ней.
      'text-anchor': 'top',
      'text-offset': [0, 0.3],
      'text-max-width': 9,
      'text-padding': 2,
      'text-allow-overlap': false,
      'text-ignore-placement': false,
    },
    paint: {
      'text-color': p.place,
      'text-halo-color': p.contourLabelHalo,
      'text-halo-width': 1.6,
    },
  }] : []),
  {
    id: `vedar-places${ns}`, type: 'symbol', source,
    minzoom: PLACE_ICON_MIN_ZOOM,
    layout: {
      'icon-image': iconImage,
      'icon-size': ['interpolate', ['linear'], ['zoom'], PLACE_ICON_MIN_ZOOM, 0.6, 13, 0.9],
      'icon-anchor': 'bottom',
      'icon-allow-overlap': true,
      // Препятствие для подписей (03.10): рисуется всегда, но текст, свой и
      // чужой, обходит значок, а не ложится на него.
      'icon-ignore-placement': false,
    },
  }];
}

/**
 * Приют и перевал — два ответа, за которыми в поле лезут в карту: где
 * ночевать и где переваливать. Оба видны только вблизи (z10): на обзоре
 * они не решение, а сор.
 *
 * Текстовых подписей (имя, высота перевала) больше нет — решение владельца
 * 13.09 вместе со всеми точечными подписями карты. Сами точки ОСТАВЛЕНЫ,
 * в отличие от вершин и посёлков (см. OSM_LAYERS_NOT_DRAWN): эти четыре
 * рода видны только вблизи и отвечают на вопрос поля даже без имени.
 */
function osmShelterPassLayers(
  r: LayerRefs, p: MapPalette, ns: string,
): unknown[] {
  const out: unknown[] = [];
  const passes = r.osm('passes');
  const shelters = r.osm('shelters');
  const fords = r.osm('fords');
  const springs = r.osm('springs');
  if (fords) {
    // Брод — точка цвета воды с широкой кромкой: на реке она читается как
    // «здесь переходят», не как ещё один изгиб русла.
    out.push({
      id: `osm-fords${ns}`, type: 'circle', ...fords,
      minzoom: 10,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 4.5],
        'circle-color': p.waterway,
        'circle-stroke-color': p.background,
        'circle-stroke-width': 2,
      },
    });
  }
  if (springs) {
    // Горячий источник — акцентом: рядом с ним ожог, и он же ориентир.
    out.push({
      id: `osm-springs${ns}`, type: 'circle', ...springs,
      minzoom: 10,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 4.5],
        'circle-color': ['case', ['==', ['get', 'kind'], 'hot_spring'], p.hotSpring, p.spring],
        'circle-stroke-color': p.background,
        'circle-stroke-width': 1.5,
      },
    });
  }
  if (passes) {
    out.push({
      id: `osm-passes${ns}`, type: 'circle', ...passes,
      minzoom: 9,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 4],
        'circle-color': p.mountainPass,
        'circle-stroke-color': p.background,
        'circle-stroke-width': 1,
      },
    });
  }
  if (shelters) {
    out.push({
      id: `osm-shelters${ns}`, type: 'circle', ...shelters,
      minzoom: 9,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 5],
        'circle-color': p.shelter,
        'circle-stroke-color': p.background,
        'circle-stroke-width': 1.5,
      },
    });
  }
  return out;
}

/**
 * Имя реки. Новых данных не нужно: `name` уже лежит в слое `waterways` —
 * его писал конвейер с самого начала, а карта не читала. Подпись идёт
 * ВДОЛЬ русла (symbol-placement: line) — в отличие от точечных подписей
 * (вершины, посёлки, места платформы и т.д.), она не садится поверх
 * маркера, а тянется по линии реки, поэтому решение владельца 13.09
 * убрать точечные подписи её не касается.
 *
 * Имя озера убрано вместе с прочими точечными подписями (было
 * `osm-water-labels`, `symbol-placement` по умолчанию — точка в пятне
 * озера, тот же эффект перекрытия маркера, что у вершин).
 */
function osmWaterLabelLayers(
  r: LayerRefs, p: MapPalette, glyphs: string | null, font: string, ns: string,
): unknown[] {
  if (!glyphs) return [];
  const waterways = r.osm('waterways');
  if (!waterways) return [];
  return [{
    id: `osm-waterway-labels${ns}`, type: 'symbol', ...waterways,
    minzoom: 11,
    filter: ['has', 'name'],
    layout: {
      'symbol-placement': 'line',
      'text-font': [font],
      'text-field': ['get', 'name'],
      'text-size': 10,
      'text-max-angle': 30,
      'text-padding': 4,
      'symbol-spacing': 400,
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': p.waterLabel,
      'text-halo-color': p.background,
      'text-halo-width': 1.2,
    },
  }];
}

function emptyFeatureCollection() {
  return { type: 'FeatureCollection', features: [] };
}

/** Палитра наружу — для подписей и элементов UI поверх карты. */
export function vedarMapPalette(theme: VedarMapTheme): Readonly<MapPalette> {
  return PALETTES[theme];
}
