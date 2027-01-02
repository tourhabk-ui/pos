'use client';

/**
 * components/shared/VedarMap.tsx — своя карта на MapLibre (проба 31.08).
 *
 * ── Что это и чем не является ─────────────────────────────────────────────
 *
 * Проба, а не замена Leaflet. Все девять поверхностей, где сегодня стоит
 * LeafletMap, остаются на нём: решение о миграции принимается ПО ФАКТАМ этой
 * пробы, а не заранее (требование владельца, добавка 3). Две картографические
 * библиотеки в бандле — осознанная цена пробы, и она временная.
 *
 * ── Устройство эффектов — урок того же дня ───────────────────────────────
 *
 * 31.08, за несколько часов до этого файла, чинили LeafletMap: создание карты
 * и отрисовка слоёв сидели в одном useEffect с `markers` в зависимостях, и
 * карта пересобиралась целиком на каждом GPS-фиксе («она как скакала так и
 * скачет»). Здесь разделение заложено СРАЗУ:
 *
 *   - эффект жизненного цикла — создаёт карту, зависит от темы и источника;
 *   - эффект данных — обновляет geojson-источник маршрута методом setData,
 *     то есть вообще без пересоздания слоёв;
 *   - эффект своего положения — двигает маркер, не трогая камеру.
 *
 * MapLibre к этому располагает: у него есть setData и setPaintProperty, а
 * значит поводов рвать инстанс нет ни одного.
 *
 * Автоцентрирование — ровно один раз за жизнь экрана, как и в LeafletMap
 * после правки 31.08: дальше камерой распоряжается тот, кто её держит, а не
 * шумный датчик.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MLMap, GeoJSONSource, Marker } from 'maplibre-gl';
import {
  buildVedarStyle, buildRegionOverlay, vedarMapPalette, sourceUrlIndex, DETAIL_MIN_ZOOM,
  neighborLayerAnchor, PLACE_ICON_MIN_ZOOM, QUAKES_SOURCE, QUAKES_LAYER,
  type RegionTier, type VedarMapTheme, type VedarStyleSources,
} from '@/lib/map/vedar-style';
import { regionsIntersecting, type RegionPack } from '@/lib/map/field-base-map';
import { OVERVIEW_ID } from '@/lib/geo/regions';
import { OVERVIEW_MIN_ZOOM } from '@/lib/map/pack-source';
import { applyOverviewLandCover, overviewOceanId, type OverviewLandCoverMap } from '@/lib/map/overview-land-cover';
import { ON_ROUTE_FILTER } from '@/lib/places/on-route';
import { maplibreWorkerUrl } from '@/lib/map/maplibre-worker';
import { placeMarkerSvg, PLACE_MARKER_SIZE } from '@/lib/map/place-marker-icons';
import {
  SAVED_PLACE_IMAGE, SAVED_PLACE_LAYER, SAVED_PLACE_SOURCE, savedMarkSvg, savedPlaceFeatures,
  type SavedPlacePoint,
} from '@/lib/map/saved-place-mark';
import { placeLayerFilterExpr } from '@/lib/map/place-filter';
import { handMark, onHandGesture, placesOnScreen, type MapAreaSource } from '@/lib/map/places-in-view';
import { actOnCluster, readClusterCount } from '@/lib/map/cluster-sheet';
import {
  PLACE_CLUSTER_CIRCLE_LAYER,
  PLACE_CLUSTER_COUNT_LAYER,
  PLACE_CLUSTER_DOTS_LAYER,
  PLACE_CLUSTER_MAX_ZOOM,
  PLACE_CLUSTER_RADIUS,
  PLACE_CLUSTER_SOURCE,
  PLACE_CLUSTER_SPLIT_ZOOM,
  PLACE_HOVER_SOURCE,
  PLACE_HOVER_LAYER,
  filterPlaceCollection,
  isFilteredPlaceLayer,
  isPlaceCollection,
  placeClusterLayers,
  placeHoverLayers,
  type PlaceCollection,
} from '@/lib/map/place-clusters';
import {
  type MapBaseLayer,
  type MapOverlayPoint,
  SATELLITE_TILE_URL,
  SATELLITE_MAX_ZOOM,
  SATELLITE_ATTRIBUTION_HTML,
  SATELLITE_SOURCE_ID,
  SATELLITE_LAYER_ID,
  MCHS_CLOSURES_SOURCE_ID,
  MCHS_CLOSURES_LAYER_ID,
  MCHS_TOP16_SOURCE_ID,
  MCHS_TOP16_LAYER_ID,
  PROTECTED_AREAS_SOURCE_ID,
  PROTECTED_AREAS_FILL_ID,
  PROTECTED_AREAS_LINE_ID,
  PROTECTED_AREAS_COLOR,
  isNetworkOnline,
} from '@/lib/map/map-layers';
import type { ProtectedAreasData } from '@/lib/map/protected-areas';
import { placeIconColors, placeIconResolver, rasterizePlaceIcon } from '@/lib/map/place-icon-raster';
import type { MapUnavailableReason } from '@/components/map/MapFallbackNotice';
import { Minus, Plus } from 'lucide-react';
/**
 * Стили MapLibre обязательны, а не «для красоты»: именно они ставят
 * `touch-action: none` на контейнер холста. Без них браузер оставляет
 * щипок и протяжку себе (прокрутка страницы, ничего), и карта жестов не
 * видит вовсе. Скрин владельца 02.09: «масштаб не меняется» — два дня
 * своя карта была картинкой, а не картой.
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapStatusNote } from '@/components/map/MapStatusNote';
import { geolocationWatch } from '@/lib/geo/current-position';

export interface VedarMapLine {
  /** [lng, lat] — порядок GeoJSON, не Leaflet. */
  coordinates: Array<[number, number]>;
  /**
   * Род линии для стиля (§12): трек — сплошной; набросок и построение —
   * пунктиром; след — своя тонкая линия другого цвета. Если не задан,
   * выводится из connector/dashArray (совместимость).
   */
  kind?: 'track' | 'sketch' | 'connector' | 'trail' | 'calculated' | 'calculated_foot';
  /** Построение (подход, связка) против снятого пути — §12. */
  connector?: boolean;
  /** Пунктир из lib/map/line-standard: набросок и импорт не сплошные. */
  dashArray?: string;
}

/**
 * Точка на живой карте — концы рассчитанного автопути (05.09): «старт на
 * дороге» и «цель на дороге» с расстоянием привязки. Подпись — свойством,
 * рисует стиль (route-calculated-end).
 */
export interface VedarMapPoint {
  /** [lng, lat] — порядок GeoJSON. */
  coordinates: [number, number];
  kind: 'calculated_end';
  label: string;
}

/**
 * Толчок на карте (02.10). Время — момент толчка, epoch ms; глубина может
 * быть неизвестна (null), магнитуда — всегда (без неё толчок не рисуется).
 */
export interface VedarMapQuake {
  id: string;
  lat: number;
  lng: number;
  magnitude: number;
  time: number;
  depth: number | null;
}

/** Место платформы, отданное тапом — то, что уже лежит в свойствах точки слоя. */
export interface VedarMapPlaceHit {
  id: string;
  lat: number;
  lng: number;
  name: string | null;
  /** location_type — по нему решает LOCATION_TYPE_CONFIG вызывающего. */
  kind: string | null;
}

interface VedarMapProps {
  theme?: VedarMapTheme;
  /** Источники пакета. Отсутствие — законное состояние, см. `unavailableReason`. */
  sources?: VedarStyleSources | null;
  /** Почему карты нет — словами. Пустой тёмный экран неотличим от поломки. */
  unavailableReason?: string;
  center: [number, number];
  zoom?: number;
  lines?: VedarMapLine[];
  showUserLocation?: boolean;
  /** Сколько низа карты закрыто экраном вокруг, px: над ним встаёт «Своё положение не определено». */
  bottomInset?: number;
  /** Положение словами называет сам экран — своя плашка «не определено» противоречила бы ему. */
  positionNoteOutside?: boolean;
  height?: string;
  /**
   * Отчёт карты о себе — наружу, в дополнение к собственному оверлею.
   *
   * Полевой скрин владельца 01.09: строка на самой карте была, но её
   * накрывала непрозрачная карточка статуса, стоящая ВЫШЕ по z-index в
   * СОСЕДНЕМ стекинг-контексте (`fixed inset-0 z-0` у карты против `z-10` у
   * приборной колонки). Поднять z-index внутри самой карты это не лечит —
   * дочерний контекст не может перекрыть родителя соседа, только его
   * содержимое (`§12`-подобный урок, только про CSS, а не про линии).
   * Экран, знающий причину и не показывающий её, снова не отличим от
   * поломки — молчание на своём месте, а видимость на чужом.
   */
  onDiagnostic?: (message: string | null) => void;
  /**
   * Карта не создалась вовсе: 'webgl' — на устройстве нет WebGL2, 'error' —
   * другой сбой. Зовётся один раз; экран с запасной картой ставит её (#4916).
   */
  onUnavailable?: (reason: MapUnavailableReason) => void;
  /**
   * Вызывающий рисует диагностику сам и она сейчас видна — своя плашка карты
   * не нужна (иначе дубль, низ которого выглядывал над GPS, скрин 20.12).
   * Если вызывающий свою колонку спрятал (режим «Карта» на «На маршруте»),
   * передаётся false, и плашка карты снова показывает сбой (Bugbot #4425).
   */
  diagnosticOutside?: boolean;
  /**
   * Пакеты соседних районов (02.09, скрин владельца «карты нет других
   * районов»). Основной стиль описывает один район; эти подкладываются на
   * живую карту, когда попадают в видимую область. `baseRegion` — район
   * основного стиля, его второй раз не подкладываем.
   */
  packs?: readonly RegionPack[];
  baseRegion?: string;
  /**
   * Свои кнопки «+»/«−» на карте. Выключаются, когда их рисует экран
   * снаружи (приборный ряд «На маршруте»): на середине высоты карты их
   * накрывал нижний лист — скрин владельца 02.09 08:18.
   */
  showZoomButtons?: boolean;
  /**
   * Атрибуцию выводит экран снаружи, строкой `VEDAR_ATTRIBUTION` там, где её
   * реально видно (24.09, экран «На маршруте»): угол top-right на нём закрыт
   * липкой полосой вкладок и стеклянной плашкой статуса, и развёрнутый
   * контрол торчал из-под них обрезанной белой полосой «…DEM (ESA)» — скрин
   * владельца «похож на помойку». По умолчанию — false, остальные
   * поверхности получают прежний контрол в top-right. Читается при создании
   * карты: у вызывающего это не меняется за жизнь экрана.
   */
  attributionOutside?: boolean;
  /** Точки на живой карте — концы рассчитанного автопути. */
  points?: VedarMapPoint[];
  /**
   * Тап по карте — как в навигаторе (владелец 05.09, «посмотри, как у
   * референсов»): точка на карте открывает карточку места с координатами,
   * прокладкой и передачей в навигатор. Карта лишь сообщает, куда ткнули.
   *
   * Вызывается, только когда тап НЕ попал в место платформы (см.
   * `onPlaceClick`) — два коллбэка не стреляют на один тап одновременно.
   */
  onMapClick?: (p: { lat: number; lng: number }) => void;
  /**
   * Тап по своей синей точке — та же карточка для «я».
   */
  onUserClick?: () => void;
  /**
   * Тап по месту платформы — слой `vedar-places*` (lib/map/vedar-style.ts,
   * §9 CLAUDE.md: точка — факт, не тур). Владелец 06.09, «замкнуть /map на
   * VedarMap»: карта browse-режима отдаёт то, что уже несёт слой (id, имя,
   * тип, координаты самой точки — не тапа), вызывающий рисует скелет
   * карточки сразу, не дожидаясь /api/places/[id]. Проверка идёт ПЕРЕД
   * generic `onMapClick` — попадание в кружок места важнее голой точки под
   * ним.
   */
  onPlaceClick?: (place: VedarMapPlaceHit) => void;
  /**
   * Толчки за последние сутки — слой поверх мест (владелец 02.10). Пусто —
   * слоя не видно. Тап по кружку отдаёт толчок ПЕРЕД местом под ним.
   */
  quakes?: VedarMapQuake[];
  onQuakeClick?: (quake: VedarMapQuake) => void;
  /** Булавка выбранной точки; null — булавки нет. */
  pin?: { lat: number; lng: number } | null;
  /**
   * Фильтр слоя мест по `location_type` (владелец 06.09, скрин /map:
   * «нет точек мест» — фильтры-чипсы над картой считали свои числа из
   * живого списка allRoutes, а сама карта рисовала vedar-places целиком и
   * выбор фильтра никак её не касался). `null`/`undefined` — без фильтра,
   * видны все места; строка — только места с этим `kind`. Действует на
   * базовый слой и на все подложенные соседей, включая ещё не загруженные.
   */
  placesFilter?: string | null;
  /** Только эти места, по `id` слоя (#4941); складывается с `placesFilter`. Список держать стабильным (useMemo). */
  placesOnly?: readonly string[] | null;
  /**
   * Показывать ли слой мест платформы (у своего района и у соседей). По
   * умолчанию — да: прежние потребители карты этого поля не знают. Полевой
   * экран передаёт сюда тумблер «Места» (PlacesLayerButton).
   */
  placesVisible?: boolean;
  /** Ручка управления наружу — для кнопок масштаба вне карты. null при размонтировании. */
  onControls?: (handle: VedarMapHandle | null) => void;
  /**
   * Кластеры мест на обзорных зумах 4–7 (/map v2, PR 2). По умолчанию
   * выключено: полевые экраны рисуют места как раньше.
   */
  clusterPlaces?: boolean;
  /**
   * Нажатие на группу мест (#5065): номера мест этой группы, если их немного
   * или дальше приближать некуда. Крупная группа по-прежнему только приближает.
   * Нет колбэка — всегда приближение, полевые экраны не меняются.
   */
  onClusterPlaces?: (ids: string[]) => void;
  /** Место под курсором или под наведённой карточкой списка — кольцо подсветки. */
  highlightPlaceId?: string | null;
  /** Курсор вошёл на маркер места (id) или ушёл с него (null). */
  onPlaceHover?: (id: string | null) => void;
  /** Основа карты (/map v2, PR 3): схема / рельеф / спутник. По умолчанию рельеф. */
  baseLayer?: MapBaseLayer;
  /** Вызывается при офлайне или сбое загрузки спутниковых тайлов. */
  onSatelliteError?: (message: string) => void;
  /** Слой МЧС-закрытий поверх карты (не влияет на сводку и карточки мест). */
  closurePoints?: MapOverlayPoint[];
  /** Слой Топ-16 МЧС поверх карты. */
  top16Points?: MapOverlayPoint[];
  /** Границы заповедников и парков (#5038); тап мимо мест отдаёт `onMapClick`. */
  protectedAreas?: ProtectedAreasData | null;
  /**
   * Отложенные места (#5066): небольшая отметка на точке. Не слой мест —
   * тап по ней карточку не открывает. Список держать стабильным (useMemo).
   */
  savedPlacePoints?: readonly SavedPlacePoint[];
  /**
   * Только /map: за краем обзорного пакета фон цвета воды, под океаном —
   * суша без прямых краёв в кадре зума 4. На рельефе закрыта заливка тайлов
   * без высот западнее 155°, рельеф Камчатки не накрыт. Восточнее 180° — вода.
   * Полевые карты не передают.
   */
  overviewEdges?: boolean;
}

export interface VedarMapHandle extends MapAreaSource {
  zoomIn(): void;
  zoomOut(): void;
  /** Текущий зум карты — для числа рядом с кнопками (владелец 05.09). */
  getZoom(): number;
  /** Подписка на смену зума; возвращает отписку. */
  onZoom(cb: (zoom: number) => void): () => void;
  /** Центр карты — для строки «Центр карты» в чипе координат (владелец 05.09). */
  getCenter(): { lat: number; lng: number };
  /** Подписка на конец сдвига карты (moveend); возвращает отписку. */
  onMove(cb: (center: { lat: number; lng: number }) => void): () => void;
  /** Подогнать вид под линию ([lng, lat]) — рассчитанный автопуть целиком в кадре. */
  fitLine(coordinates: Array<[number, number]>): void;
  /** Плавно вернуть центр карты на координаты (кнопка «Моё местоположение»). */
  centerOn?(lat: number, lng: number, minZoom?: number): void;
  /** Повернуть карту на заданный азимут в градусах (0 — север сверху). */
  setBearing?(bearing: number): void;
}

/**
 * Фильтр слоя мест — на базовый и на каждого подложенного соседа сразу:
 * каждый несёт собственный ns в id (`vedar-places${ns}`), списка id нигде
 * не хранится, поэтому ищем по стилю целиком. Подстрока 'vedar-place', а
 * не префикс 'vedar-places', — исторически ловила ещё и текстовую подпись
 * (`vedar-place-labels${ns}`); подпись убрана решением владельца 13.09
 * (закрывала маркер на плотном зуме), но подстрока безопасна и без нужды
 * менять её на префикс.
 */
function applyPlacesFilter(map: MLMap, filter: string | null | undefined, only: readonly string[] | null): void {
  const layers = map.getStyle()?.layers ?? [];
  const onRoute = filter === ON_ROUTE_FILTER;
  // «С маршрутом» (29.09) — не род места, а признак из слоя: `on_route`
  // (lib/places/on-route). Таких мест немного, и владелец просил видеть их
  // «с формой места» уже на первом экране — поэтому в этом режиме значки
  // идут с самого нижнего зума, а обзорные точки не рисуются вовсе.
  // Чип — набор родов (lib/map/place-filter): «Леса и парки» — это и
  // природные парки, и заповедники, а не только `forest` (14.10).
  const expr = placeLayerFilterExpr(filter, only);
  for (const l of layers) {
    if (!isFilteredPlaceLayer(l.id)) continue;
    const isDots = l.id.startsWith('vedar-places-dots');
    try {
      map.setFilter(l.id, (isDots && onRoute ? ['boolean', false] : expr) as never);
      if (!isDots && l.id.startsWith('vedar-places')) {
        map.setLayerZoomRange(l.id, onRoute ? OVERVIEW_MIN_ZOOM : PLACE_ICON_MIN_ZOOM, 24);
      }
    } catch { /* слоя ещё нет в эту миллисекунду — следующий вызов подхватит */ }
  }
}

/**
 * Видимость слоя мест — у ВСЕХ районов разом (26.09).
 *
 * Владелец на экране «На маршруте»: «кнопка места не работает». Кнопка меняла
 * адрес слоя мест у своего района, а карта пересоздаётся только при смене
 * темы и рельефа — новый адрес она не замечала. Соседние районы и обзор,
 * подложенные при отдалении, брали слой мест прямо из пакета и кнопку не
 * спрашивали вовсе. Теперь слой грузится всегда, а кнопка переключает его
 * видимость — мгновенно, без перезагрузки карты и у каждого района.
 */
function applyPlacesVisibility(map: MLMap, visible: boolean): void {
  const layers = map.getStyle()?.layers ?? [];
  for (const l of layers) {
    if (!l.id.includes('vedar-place')) continue;
    try { map.setLayoutProperty(l.id, 'visibility', visible ? 'visible' : 'none'); } catch { /* слоя ещё нет в эту миллисекунду — следующий вызов подхватит */ }
  }
}

/** Пометка движения, которое человек заказал кнопкой или нажатием: у жеста её ставит сама MapLibre (`originalEvent`). */
const BY_HAND = { byHand: true } as const;

/**
 * Одна ручка на оба места, где стоят кнопки: на самой карте и в приборном
 * ряду снаружи. Второй объект с теми же методами разошёлся бы при следующей
 * правке (§12 — про три экрана и три правила).
 */
export function handleFor(map: MLMap): VedarMapHandle {
  return {
    zoomIn: () => map.zoomIn(undefined, BY_HAND),
    zoomOut: () => map.zoomOut(undefined, BY_HAND),
    getZoom: () => map.getZoom(),
    onZoom: (cb) => {
      const tick = () => cb(map.getZoom());
      map.on('zoom', tick);
      return () => { map.off('zoom', tick); };
    },
    getCenter: () => {
      const c = map.getCenter();
      return { lat: c.lat, lng: c.lng };
    },
    onMove: (cb) => {
      // moveend, не move: по кадру при перетаскивании чип пересчитывал бы
      // строку на каждый пиксель, а читать её человек будет, когда отпустит.
      const tick = () => { const c = map.getCenter(); cb({ lat: c.lat, lng: c.lng }); };
      map.on('moveend', tick);
      return () => { map.off('moveend', tick); };
    },
    onHandMove: (cb) => {
      const hand = handMark();
      const stopGestures = onHandGesture(map.getContainer(), hand.mark);
      const tick = (e: { originalEvent?: unknown; byHand?: boolean }) => {
        if (hand.ended() || Boolean(e.originalEvent) || e.byHand === true) cb();
      };
      map.on('movestart', hand.started);
      map.on('moveend', tick);
      return () => { stopGestures(); map.off('movestart', hand.started); map.off('moveend', tick); };
    },
    placesInView: (places, cover) => placesOnScreen(places, (lat, lng) => map.project([lng, lat]), map.getContainer(), cover),
    fitLine: (coordinates) => {
      if (coordinates.length < 2) return;
      let west = Infinity; let south = Infinity; let east = -Infinity; let north = -Infinity;
      for (const [lng, lat] of coordinates) {
        if (lng < west) west = lng; if (lng > east) east = lng;
        if (lat < south) south = lat; if (lat > north) north = lat;
      }
      // Отступ снизу больше: нижний лист приборов накрывает треть экрана.
      map.fitBounds([[west, south], [east, north]], { padding: { top: 80, left: 40, right: 40, bottom: 260 }, duration: 600, maxZoom: 14 });
    },
    centerOn: (lat, lng, minZoom) => {
      const z = minZoom !== undefined ? Math.max(map.getZoom(), minZoom) : map.getZoom();
      map.easeTo({ center: [lng, lat], zoom: z, duration: 500 });
    },
    setBearing: (bearing) => {
      map.easeTo({ bearing, duration: 300 });
    },
  };
}

/**
 * Ярус `detail` (горизонтали, OSM-заливки и линии) подкладывается соседям
 * только с этого зума: ниже contour-minor всё равно не рисуется (minzoom 11),
 * а обзорному виду хватает рельефа и вершин — платить мегабайты GeoJSON за
 * него не за что. Основной район это не касается: его стиль грузит всё
 * сразу, как и прежде.
 */
export { DETAIL_MIN_ZOOM } from '@/lib/map/vedar-style';
/**
 * Нижний зум пакета: рельеф (build_terrain.py MINZOOM) и векторные тайлы
 * (build_vector.sh --minimum-zoom) печатаются с 8. Мельче — тайлов нет по
 * построению, и карта обязана сказать это словами, а не чёрным полем.
 */
export const PACK_MIN_ZOOM = 8;

/**
 * Масштаб «вот вы» — до него камера приближается при включении своего
 * положения (владелец 02.10, «хотя бы 7.5»). Ближе не отдаляет.
 */
export const USER_FOCUS_ZOOM = 7.5;

/**
 * Атрибуция своей карты словами — для экранов, которые выводят её сами
 * (`attributionOutside`). Строка живёт в lib/map/attribution: /map берёт её
 * оттуда, не затягивая код карты в первый чанк страницы.
 */
export { VEDAR_ATTRIBUTION } from '@/lib/map/attribution';

/**
 * Кнопки масштаба — одна реализация на карту и на приборный ряд снаружи.
 * В перчатке и на морозе щипок не всегда выходит, а «+»/«−» есть у любого
 * навигатора. Действие — непрозрачное (§2).
 */
// Кнопкам нужна только эта часть ручки — её же отдаёт запасной Leaflet
// (LeafletMap onZoomHandle), чтобы у экрана была одна плашка масштаба.
export function VedarZoomButtons({ handle, keepVisible = false }: { handle: Pick<VedarMapHandle, 'zoomIn' | 'zoomOut' | 'getZoom' | 'onZoom'> | null; keepVisible?: boolean }) {
  // Число зума под кнопками — просьба владельца 05.09 («чтоб отражался зум
  // для инфы, рядом с + и −»). Читается с карты через ту же ручку, что и
  // кнопки, — одно число на карте и в приборном ряду снаружи, второго
  // хранилища нет. Событие zoom идёт покадрово при щипке; перерисовка —
  // только когда меняется первый знак после запятой, ради тысячных незачем.
  const [zoom, setZoom] = useState<number | null>(null);
  useEffect(() => {
    if (!handle) { setZoom(null); return; }
    setZoom(handle.getZoom());
    return handle.onZoom((z) => {
      setZoom((prev) => (prev !== null && Math.round(prev * 10) === Math.round(z * 10) ? prev : z));
    });
  }, [handle]);
  // Без ручки кнопок не было вовсе. Ручка живёт от 'load' карты: пока своя
  // карта не поднялась или не отрисовалась (скрин владельца 20.12, «Скалы
  // Три Брата»: «где + - масштаб карты»), слева оставалась одна «Места», и
  // человек не понимал, где масштаб. keepVisible оставляет плашку на месте,
  // кнопки неактивны, пока карте нечем ответить.
  if (!handle && !keepVisible) return null;
  // Одна плашка вместо трёх отдельных (24.09, скрин владельца «похож на
  // помойку»): «+», число и «−» стопкой в общем корпусе, как у навигаторов.
  // Три коробки с зазорами были на 26 px выше, и колонка вместе с «Все
  // места» уходила под нижний лист, закрывая главную цифру.
  const box = {
    width: 44, borderRadius: 12,
    background: 'var(--bg-card)', color: 'var(--text-primary)',
    border: '1px solid var(--border)',
    boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
    overflow: 'hidden',
  } as const;
  const btn = { width: '100%', height: 44, display: 'grid', placeItems: 'center' } as const;
  return (
    <div style={{ ...box, display: 'flex', flexDirection: 'column' }}>
      <button type="button" aria-label="Приблизить" disabled={!handle} onClick={() => handle?.zoomIn()} style={{ ...btn, opacity: handle ? 1 : 0.45 }}>
        <Plus className="w-5 h-5" />
      </button>
      {/* Показание, не действие: непрозрачное, как и кнопки (§2). */}
      {zoom !== null && (
        <div aria-label={`Зум ${zoom.toFixed(1)}`}
          style={{ padding: '3px 0', textAlign: 'center', lineHeight: 1.05,
            borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
          <div style={{ fontSize: 9, color: 'var(--text-muted)', letterSpacing: 0.3 }}>зум</div>
          <div className="tabular-nums" style={{ fontSize: 12, fontWeight: 700 }}>{zoom.toFixed(1)}</div>
        </div>
      )}
      <button type="button" aria-label="Отдалить" disabled={!handle} onClick={() => handle?.zoomOut()} style={{ ...btn, opacity: handle ? 1 : 0.45 }}>
        <Minus className="w-5 h-5" />
      </button>
    </div>
  );
}

/**
 * Имя файла пакета из его адреса — без хоста и без ключей запроса.
 *
 * Адрес хранилища длинный и в строку на телефоне не влезает, а полезная
 * часть в нём одна: какой именно пакет карта не смогла прочитать.
 */
export function packFileName(url: string): string {
  const noScheme = url.replace(/^pmtiles:\/\//, '');
  const path = noScheme.split('?')[0];
  const last = path.split('/').filter(Boolean).pop();
  return last && last.length > 0 ? last : path;
}

/**
 * Строка об отказе карты — целиком, вместе с тем, ЧТО именно отказало.
 *
 * Скрин владельца 02.09 из поля: «Своя карта не отрисовалась: Expected ','
 * or ']' after array element in JSON at position 387966». Обе половины
 * сообщения были неверны по сути:
 *
 *   - «карта не отрисовалась» — карта в тот момент рисовала: рельеф,
 *     горизонтали, свой след. Не пришёл ОДИН слой из восьмидесяти;
 *   - текст исключения без имени файла не даёт даже направления: у десяти
 *     районов по восемь GeoJSON, и который оборвался — неизвестно.
 *
 * Отсюда три разных исхода вместо одного (§4.0): «карта не поднялась»,
 * «слой не пришёл» и «не смог назвать источник» — у каждого свои слова.
 * Плюс отдельная пометка о повторе: «качаем заново» — это не тот же исход,
 * что «не пришло и не придёт», и ждать человек в этих случаях будет разное.
 */
/**
 * Повтор источника: у geojson это `setData(url)`, у тайловых поверх PMTiles
 * (рельеф raster-dem, вектор) — `setUrl(url)`: тот же адрес заново, MapLibre
 * снимает висящий запрос TileJSON и грузит его снова (setSourceProperty →
 * load(true)). Проверка по форме, а не по классу: у карты источники нескольких
 * классов, а вопрос один — «умеет ли он заказать себя заново».
 */
function hasSetData(src: unknown): src is { setData: (data: string) => unknown } {
  return !!src && typeof (src as { setData?: unknown }).setData === 'function';
}
function hasSetUrl(src: unknown): src is { setUrl: (url: string) => unknown } {
  return !!src && typeof (src as { setUrl?: unknown }).setUrl === 'function';
}

export function mapErrorText(input: {
  message?: string;
  sourceId?: string;
  file?: string;
  mapLoaded: boolean;
  retrying?: boolean;
}): string {
  if (input.message && /worker failed to load|failed to fetch dynamically imported module.*worker/i.test(input.message)) {
    return 'Карта не загрузилась офлайн — сохраните пакет карты заранее';
  }
  const detail = input.message ? input.message.slice(0, 160) : 'неизвестная ошибка';
  // Имя источника — запасной ответ, когда адрес файла не нашёлся: он всё
  // равно называет слой («osm-paths»), а «не знаю» здесь было бы шагом
  // назад к безымянной строке из поля.
  const where = input.file ? packFileName(input.file) : input.sourceId;
  const tail = input.retrying ? ' — качаем заново' : '';
  if (input.mapLoaded && where) return `Слой карты не пришёл — ${where}: ${detail}${tail}`;
  if (where) return `Своя карта не отрисовалась — ${where}: ${detail}${tail}`;
  return `Своя карта не отрисовалась: ${detail}${tail}`;
}

/**
 * Прямой запрос к файлу пакета — тем же способом, что читатель PMTiles:
 * Range-GET через CORS. Ответ — словами для экрана: HTTP-код и время либо
 * имя исключения.
 *
 * Исключение здесь и есть диагноз. Отказ preflight (заголовок Range не в
 * safelist — браузер сперва шлёт OPTIONS), отсутствие CORS и обрыв сети
 * браузер отдаёт одним `TypeError: Failed to fetch`; 403/404 бакета —
 * кодом. Эти два класса лечатся в разных местах: первый — в настройках
 * CORS хранилища, второй — в самом файле. Снаружи, с раннера, их не
 * различить: у него другая сеть и другой клиент.
 */
export async function probeFetch(
  url: string,
  range: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10000,
): Promise<string> {
  const started = Date.now();
  const secs = () => ((Date.now() - started) / 1000).toFixed(1);
  // Висящий запрос — третий исход рядом с «ответил» и «упал» (§4.0). Скрин
  // владельца 03.10 12:58: строка сторожа так и осталась первой половиной —
  // самопроверка ждала ответа хранилища без срока и не сказала ничего.
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const hang = new Promise<string>((resolve) => {
    timer = setTimeout(() => { ctrl?.abort(); resolve(`нет ответа за ${secs()} с`); }, timeoutMs);
  });
  const ask = (async () => {
    try {
      const res = await fetchImpl(url, { headers: { range }, cache: 'no-store', mode: 'cors', signal: ctrl?.signal });
      return `HTTP ${res.status} за ${secs()} с`;
    } catch (err) {
      const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return `${name.slice(0, 80)} через ${secs()} с`;
    }
  })();
  try {
    return await Promise.race([ask, hang]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Обслуживает ли страницу офлайн-кэш (service worker) — и значит, идут ли
 * файлы карты через него. Самопроверка выше ходит МИМО него (no-store), а
 * карта — через него: разные ответы двух путей указывают на кэш телефона.
 */
export function swReport(): string {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return 'офлайн-кэш: нет в браузере';
  return navigator.serviceWorker.controller ? 'офлайн-кэш: обслуживает страницу' : 'офлайн-кэш: не обслуживает';
}

/**
 * Жив ли воркер из blob: — ровно тот способ, которым MapLibre поднимает свой.
 *
 * Утро 02.09 (Камчатка): телефон достаёт оба файла пакета за 0.2 с, а стиль,
 * рельеф и горизонтали молчат разом. Общее у трёх — воркер: геоджсон
 * режется в нём, тайлы рельефа декодируются в нём, и без него `load` не
 * наступает никогда, а `error` не звучит. Проверка не через MapLibre, а
 * напрямую: крошечный воркер обязан ответить за секунды. Исход называется
 * словами — «отвечает», «молчит», «упал», «не создался» — четыре разные
 * беды с четырьмя разными лекарствами.
 */
export function probeWorker(
  timeoutMs = 2000,
  makeWorker: () => Worker = () =>
    new Worker(URL.createObjectURL(new Blob(['postMessage("ok")'], { type: 'text/javascript' }))),
): Promise<string> {
  const started = Date.now();
  const secs = () => ((Date.now() - started) / 1000).toFixed(1);
  return new Promise((resolve) => {
    let w: Worker | null = null;
    let settled = false;
    const done = (s: string) => {
      if (settled) return;
      settled = true;
      w?.terminate();
      resolve(s);
    };
    const timer = setTimeout(() => done(`воркер молчит ${secs()} с`), timeoutMs);
    try {
      w = makeWorker();
      w.onmessage = () => { clearTimeout(timer); done(`воркер отвечает за ${secs()} с`); };
      w.onerror = (e) => {
        clearTimeout(timer);
        const msg = (e as { message?: string }).message;
        done(`воркер упал: ${(msg || 'без текста').slice(0, 80)}`);
      };
    } catch (err) {
      clearTimeout(timer);
      const name = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      done(`воркер не создался: ${name.slice(0, 80)}`);
    }
  });
}

/**
 * WebGL2 на этом устройстве. MapLibre с пятой версии без него не рисует
 * вовсе, а отказ контекста наружу может не дойти: карта создаётся, слои
 * молчат. Имя рендерера — чтобы отличить «блокирован драйвер» от
 * «программный fallback», это разные разговоры с владельцем телефона.
 */
export function webglReport(
  makeCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
): string {
  try {
    const gl = makeCanvas().getContext('webgl2');
    if (!gl) return 'WebGL2 недоступен';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number } | null;
    const renderer = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    return `WebGL2 есть (${renderer.slice(0, 60)})`;
  } catch (err) {
    const name = err instanceof Error ? err.name : String(err);
    return `WebGL2: исключение ${name}`.slice(0, 80);
  }
}

export default function VedarMap({
  theme = 'dark',
  sources,
  unavailableReason,
  center,
  zoom = 11,
  lines = [],
  points = [],
  showUserLocation = false,
  bottomInset = 0,
  positionNoteOutside = false,
  height = '100%',
  onDiagnostic,
  onUnavailable,
  diagnosticOutside = false,
  packs = [],
  baseRegion,
  showZoomButtons = true,
  attributionOutside = false,
  onMapClick,
  onUserClick,
  onPlaceClick,
  quakes,
  onQuakeClick,
  pin = null,
  placesFilter = null,
  placesOnly = null,
  placesVisible = true,
  onControls,
  clusterPlaces = false,
  onClusterPlaces,
  highlightPlaceId = null,
  onPlaceHover,
  baseLayer = 'relief',
  onSatelliteError,
  closurePoints,
  top16Points,
  protectedAreas,
  savedPlacePoints,
  overviewEdges = false,
}: VedarMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  const onUserClickRef = useRef(onUserClick);
  onUserClickRef.current = onUserClick;
  const onPlaceClickRef = useRef(onPlaceClick);
  onPlaceClickRef.current = onPlaceClick;
  const onQuakeClickRef = useRef(onQuakeClick);
  onQuakeClickRef.current = onQuakeClick;
  const quakesRef = useRef(quakes);
  quakesRef.current = quakes;
  const placesFilterRef = useRef(placesFilter);
  placesFilterRef.current = placesFilter;
  const placesOnlyRef = useRef(placesOnly);
  placesOnlyRef.current = placesOnly;
  const placesVisibleRef = useRef(placesVisible);
  placesVisibleRef.current = placesVisible;
  const placesFilterNowRef = useRef(placesFilter);
  placesFilterNowRef.current = placesFilter;
  const clusterPlacesRef = useRef(clusterPlaces);
  clusterPlacesRef.current = clusterPlaces;
  const onClusterPlacesRef = useRef(onClusterPlaces);
  onClusterPlacesRef.current = onClusterPlaces;
  const onPlaceHoverRef = useRef(onPlaceHover);
  useEffect(() => { onPlaceHoverRef.current = onPlaceHover; }, [onPlaceHover]);
  const onSatelliteErrorRef = useRef(onSatelliteError);
  onSatelliteErrorRef.current = onSatelliteError;
  const baseLayerRef = useRef(baseLayer);
  baseLayerRef.current = baseLayer;
  const highlightPlaceIdRef = useRef(highlightPlaceId);
  highlightPlaceIdRef.current = highlightPlaceId;
  /** Данные слоя мест обзора — для кластеров и кольца подсветки. */
  const placesDataRef = useRef<PlaceCollection | null>(null);
  const placesUrl = sources?.placesUrl ?? null;
  const glyphsFontName = sources?.glyphsUrl ? (sources.glyphsFont ?? 'Noto Sans Regular') : null;
  const mapRef = useRef<MLMap | null>(null);
  const userMarkerRef = useRef<Marker | null>(null);
  const autoCenterDoneRef = useRef(false);
  // Ref, не проп напрямую в зависимостях: инлайновая стрелка у вызывающего
  // меняет identity на каждый рендер — тот же приём, что onMapClickRef у
  // LeafletMap, чтобы не дёргать жизненный цикл карты чужой identity.
  const onDiagnosticRef = useRef(onDiagnostic);
  onDiagnosticRef.current = onDiagnostic;
  const onUnavailableRef = useRef(onUnavailable);
  useEffect(() => { onUnavailableRef.current = onUnavailable; }, [onUnavailable]);
  const onControlsRef = useRef(onControls);
  useEffect(() => { onControlsRef.current = onControls; }, [onControls]);
  /**
   * Идентификатор источника MapLibre -> адрес его файла. Заполняется из
   * самого стиля и из подложенных соседей (см. sourceUrlIndex): отказ
   * источника обязан называть ФАЙЛ, а не только текст исключения.
   */
  const fileBySourceRef = useRef<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [geoDenied, setGeoDenied] = useState(false);
  /** Что именно сказала карта, когда не смогла. Видно человеку, не только в консоли. */
  const [mapError, setMapError] = useState<string | null>(null);
  /**
   * Гипсометрия отключена НА ЭТОМ устройстве (03.09, скрин владельца из
   * Петропавловска: чёрное поле, сторож молчит, след у точки нарисован).
   *
   * Механизм — по коду MapLibre 6.6: «Could not compile fragment shader»
   * бросается из `_render`, а `triggerRepaint` пробрасывает всё, кроме
   * отмены, как НЕОБРАБОТАННОЕ исключение кадра. События `error` нет,
   * холст замирает на последнем кадре, а сторож молчания доволен: тайлы
   * рельефа пришли. Третий исход — «пришло, но нарисовать не смог» — не
   * существовал (§4.0).
   *
   * Слой `color-relief` — единственный новый шейдер мержа 02.09, всё
   * остальное на этом телефоне рисовалось. Поэтому при сбое кадра слои
   * гипсометрии снимаются со стиля, кадр перезапрашивается, а рельеф
   * остаётся тенью — как работало до мержа. Причина — на экран.
   */
  const reliefOffRef = useRef(false);
  const [reliefNote, setReliefNote] = useState<string | null>(null);
  /**
   * Пустой вид по построению: масштаб мельче нижнего зума пакета (8) или
   * вид вне bbox всех собранных районов. В обоих случаях карта честно
   * рисует ничего — и обязана это назвать, иначе неотличимо от поломки.
   */
  const [viewNote, setViewNote] = useState<string | null>(null);
  /**
   * Отчёт карты о себе, когда она НЕ упала и всё-таки ничего не нарисовала.
   *
   * Полевой прогон 01.09, скрин владельца: чёрное поле между компасом и
   * карточкой расстояния. Ни рельефа, ни трека, ни строки ошибки, ни строки
   * про подложку OSM. То есть у карты было ровно два исхода — «рисую» и
   * «сказала ошибку», — а случившийся третий («смонтировалась, не упала,
   * тайлы не пришли») выглядел точно как фон страницы того же цвета.
   *
   * Это ровно тот дефект, который §4.0 запрещает: у проверки обязан быть
   * исход «не смог», и он обязан отличаться от «хорошо». Здесь он называется
   * словами и поимённо: стиль, рельеф, горизонтали — каждый сам за себя.
   */
  const [diag, setDiag] = useState<string | null>(null);

  // ── Жизненный цикл карты ────────────────────────────────────────────────
  // Зависимости — тема и адреса пакета. Ни линий, ни своего положения: они
  // обновляются на живой карте (см. эффекты ниже).
  useEffect(() => {
    if (!containerRef.current || !sources) return;
    // Новая карта — новое «вот вы». Смена темы или района пересоздаёт
    // карту в стартовой точке, а флаг от прежней оставался поднятым, и
    // первый фикс её уже не центрировал (26.09: «открывает вулкан
    // Авачинский» вместо места человека).
    autoCenterDoneRef.current = false;
    let cancelled = false;
    /**
     * Счётчики держатся в ref, а не в state: событий `data` у карты сотни, и
     * перерисовка на каждом — это та же болезнь, что чинили в LeafletMap
     * этим же утром. Наружу они выходят один раз, по таймеру.
     */
    const seen = { terrain: 0, contours: 0, terrainRequested: 0, styledata: 0 };
    let loaded = false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    let onWindowError: ((ev: ErrorEvent) => void) | null = null;
    /**
     * Нарушения CSP — от самого браузера, поимённо. Вечер 01.09 стиль
     * молчал из-за запрета воркера из blob:, и узнали это по коду
     * next.config.js, а не по телефону: браузер ЗНАЛ, какую директиву и
     * какой адрес он заблокировал, и никто его не спрашивал.
     */
    const cspHits: string[] = [];
    const onCsp = (e: Event) => {
      const v = e as { violatedDirective?: string; blockedURI?: string };
      if (cspHits.length < 3) {
        cspHits.push(`${v.violatedDirective ?? '?'} → ${(v.blockedURI || '?').slice(0, 60)}`);
      }
    };
    document.addEventListener('securitypolicyviolation', onCsp);

    (async () => {
      try {
        const maplibre = await import('maplibre-gl');
        const { Protocol } = await import('pmtiles');
        if (cancelled || !containerRef.current) return;

        // PMTiles-протокол: читатель берёт куски архива Range-запросами.
        // Регистрируется один раз на страницу — повторный вызов у MapLibre
        // просто перезапишет обработчик, но лишней работы не делаем.
        const protocol = new Protocol();
        maplibre.addProtocol('pmtiles', protocol.tile);

        // Воркер — свой, с нашего домена и абсолютным адресом. Без этого
        // MapLibre под webpack получает пустой адрес и поднимает мёртвый
        // воркер: два дня полевых прогонов 01-02.09 карта молчала именно
        // так. Разбор — lib/map/maplibre-worker.ts.
        maplibre.setWorkerUrl(maplibreWorkerUrl(window.location.origin));

        const style = buildVedarStyle(theme, sources);
        // Индекс «источник -> файл» строится ДО карты и из того же объекта
        // стиля, которым карта создаётся: иначе он рассказывал бы о другом
        // наборе источников, чем тот, что реально просят с сети.
        fileBySourceRef.current = sourceUrlIndex(style.sources as Record<string, unknown>);
        // Палитра ДЛЯ ЭТОГО инстанса карты — эффект пересоздаёт карту целиком
        // при смене темы (зависимость [theme, ...] ниже), поэтому захват в
        // замыкании не устаревает за жизнь инстанса.
        const palette = vedarMapPalette(theme);

        const map = new maplibre.Map({
          container: containerRef.current,
          style: style as never,
          center: [center[1], center[0]], // [lng, lat] — порядок MapLibre
          zoom,
          // Ниже обзорного яруса тайлов нет ни у кого: z3 на телефоне владельца
          // (05.09) был растянутым z4 с полосами за краем пакета. Край (14°
          // широты) целиком помещается на экран и на z4.
          minZoom: OVERVIEW_MIN_ZOOM,
          // Дефолтный угол (bottom-right) здесь МЁРТВ: нижний лист приборов
          // (_PlanningClient, fixed inset-x-0 bottom-0, минимум 32vh,
          // непрозрачный) закрывает его НАВСЕГДА, при любой высоте листа.
          // Атрибуция OSM/Copernicus лежала в источниках стиля честно, но
          // человек её не видел ни разу (04.09, проверка владельца).
          // Свой контрол — в top-right, тем же углом, что и зум-кнопки
          // top-left (см. ниже): тот угол уже доказанно свободен в режиме
          // «Карта» (showZoomButtons) — комментарий на кнопках объясняет,
          // почему верх пуст именно там.
          attributionControl: false,
          // Жестов вращения нет намеренно: на маршруте карта — прибор, а
          // случайно повёрнутый север сбивает сверку с компасом.
          pitchWithRotate: false,
          dragRotate: false,
          touchZoomRotate: true,
        });
        if (!attributionOutside) {
          map.addControl(new maplibre.AttributionControl({ compact: true }), 'top-right');
        }
        map.touchZoomRotate.disableRotation();
        mapRef.current = map;
        // Тап по карте — наружу, через ref: инлайновая стрелка вызывающего
        // меняет identity каждый рендер, а карту пересоздавать из-за этого нельзя.
        // Место платформы — первым: круг `vedar-places*` (базовый стиль и
        // подложенные соседи несут разные ns) важнее голой точки под ним.
        map.on('click', (e) => {
          const under = map.queryRenderedFeatures(e.point);
          // Толчок — поверх мест и тапом раньше них: кружок тревоги лежит над
          // точкой места, и палец попал именно в него.
          const quakeHit = under.find(f => f.layer?.id === QUAKES_LAYER);
          const quakeId = quakeHit?.properties?.id;
          if (typeof quakeId === 'string' && onQuakeClickRef.current) {
            const q = quakesRef.current?.find(x => x.id === quakeId);
            if (q) { onQuakeClickRef.current(q); return; }
          }
          // Группа мест: немного или дальше некуда — список в шторке, иначе зум (#5065).
          const clusterHit = under.find(f => f.layer?.id === PLACE_CLUSTER_CIRCLE_LAYER || f.layer?.id === PLACE_CLUSTER_COUNT_LAYER);
          const clusterId = clusterHit?.properties?.cluster_id;
          if (clusterHit && typeof clusterId === 'number' && clusterHit.geometry.type === 'Point') {
            const clusterSrc = map.getSource(PLACE_CLUSTER_SOURCE) as (GeoJSONSource & {
              getClusterExpansionZoom(id: number): Promise<number>;
              getClusterLeaves(id: number, limit: number, offset: number): Promise<Array<{ properties?: Record<string, unknown> | null }>>;
            }) | undefined;
            const [clng, clat] = clusterHit.geometry.coordinates as [number, number];
            const count = readClusterCount(clusterHit.properties?.point_count);
            const zoomTo = (z: number) => {
              if (mapRef.current === map) map.easeTo({ center: [clng, clat], zoom: Math.max(z, map.getZoom() + 1), duration: 500 }, BY_HAND);
            };
            if (!clusterSrc) return;
            clusterSrc.getClusterExpansionZoom(clusterId)
              .then((z) => {
                if (mapRef.current !== map) return;
                if (!onClusterPlacesRef.current) { zoomTo(z); return; }
                return actOnCluster(
                  { count, expansionZoom: z, currentZoom: map.getZoom(), maxZoom: map.getMaxZoom() },
                  {
                    leaves: () => clusterSrc.getClusterLeaves(clusterId, count ?? 0, 0),
                    zoom: () => zoomTo(z),
                    open: (ids) => {
                      if (mapRef.current !== map) return;
                      const open = onClusterPlacesRef.current;
                      if (open) open(ids);
                      else zoomTo(z);
                    },
                  },
                );
              })
              .catch((err: unknown) => {
                console.error('[VedarMap] зум раскрытия кластера не получен:', err instanceof Error ? err.message : String(err));
              });
            return;
          }
          // Отметка избранного лежит на точке, но сама местом не является:
          // тап только по ней карточку не открывает и карту не двигает.
          const savedHit = under.some(f => f.layer?.id === SAVED_PLACE_LAYER);
          const hit = under
            .find(f => typeof f.layer?.id === 'string' && (f.layer.id.startsWith('vedar-places') || f.layer.id === PLACE_CLUSTER_DOTS_LAYER));
          if (savedHit && !hit) return;
          const placeId = hit?.properties?.id;
          const coords = hit?.geometry?.type === 'Point' ? hit.geometry.coordinates : null;
          if (typeof placeId === 'string' && placeId && coords && onPlaceClickRef.current) {
            onPlaceClickRef.current({
              id: placeId,
              lng: coords[0],
              lat: coords[1],
              name: typeof hit.properties?.name === 'string' ? hit.properties.name : null,
              kind: typeof hit.properties?.kind === 'string' ? hit.properties.kind : null,
            });
            return;
          }
          onMapClickRef.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
        });

        // Формы маркеров мест рисуются ПО ЗАПРОСУ, не впрок. Стиль называет
        // иконку строкой (`place-icon-<hazard|normal>-<kind>`), сам растр не
        // может собрать — он строится без DOM/canvas. Когда MapLibre впервые
        // просит эту строку, резолвер её рисует; растеризуется РОВНО столько
        // форм×цветов, сколько реально видно на экране, а не все формы на 2
        // цвета сразу (владелец 07.09, «геоточки были все со своими маркерами»).
        // Резолвер, а не событие styleimagemissing (14.10): под MapLibre 6
        // событие приходит, когда тайл уже разложен без значка, — 40
        // предупреждений и вторая раскладка мест на каждом открытии /map
        // (разбор — lib/map/place-icon-raster, placeIconResolver).
        map.setMissingStyleImageResolver(placeIconResolver(
          map,
          (icon) => {
            const { fill, halo } = placeIconColors(icon, palette);
            return rasterizePlaceIcon(placeMarkerSvg(fill, icon.kind, halo), PLACE_MARKER_SIZE.width, PLACE_MARKER_SIZE.height);
          },
          {
            isCancelled: () => cancelled,
            onError: (id, err) => console.error('[VedarMap] иконка места не собралась', id, err),
          },
        ));

        // Наведение на маркер места (десктоп): наружу id, курсор — указатель.
        let hoveredPlace: string | null = null;
        map.on('mousemove', (e) => {
          if (!onPlaceHoverRef.current && !clusterPlacesRef.current) return;
          const layers = (map.getStyle()?.layers ?? [])
            .map((l) => l.id)
            .filter((id) => id.startsWith('vedar-places') || id === PLACE_CLUSTER_DOTS_LAYER || id === PLACE_CLUSTER_CIRCLE_LAYER || id === PLACE_CLUSTER_COUNT_LAYER);
          const feats = layers.length > 0 ? map.queryRenderedFeatures(e.point, { layers }) : [];
          const top = feats[0];
          const pid = top && typeof top.properties?.id === 'string' ? top.properties.id : null;
          map.getCanvas().style.cursor = top ? 'pointer' : '';
          if (pid !== hoveredPlace) {
            hoveredPlace = pid;
            onPlaceHoverRef.current?.(pid);
          }
        });
        map.on('mouseout', () => {
          if (hoveredPlace !== null) {
            hoveredPlace = null;
            onPlaceHoverRef.current?.(null);
          }
        });

        map.on('load', () => { loaded = true; if (!cancelled) setReady(true); });

        // Пришёл ли хоть один кусок каждого источника. Не «есть ли ошибка»:
        // при чтении PMTiles через свой протокол отказ может не дойти до
        // события `error` вовсе — 01.09 карта молчала именно так.
        let diagShown = false;
        map.on('data', (e) => {
          const ev = e as { sourceId?: string; tile?: unknown; isSourceLoaded?: boolean };
          if (ev.sourceId === 'terrain' && ev.tile) {
            seen.terrain += 1;
            // Поздний приход — не отказ. На слабом канале в горах пакет
            // может ехать дольше сторожа; сообщение, пережившее рельеф,
            // врало бы про карту, которая уже рисует.
            if (diagShown) { diagShown = false; setDiag(null); }
          }
          if (ev.sourceId === 'contours' && ev.isSourceLoaded) seen.contours += 1;
        });

        /**
         * Источник, оборвавшийся на полпути, — и повтор ровно один раз.
         *
         * Перепись хранилища 02.09 с раннера: все 90 файлов пакетов целы,
         * 118 МБ скачаны и разобраны за 26 секунд. Значит GeoJSON рвался НЕ
         * в бакете, а по дороге на телефон: мобильный канал обрывает тело, и
         * MapLibre получает половину массива — отсюда «Expected ',' or ']'»
         * на позиции, равной длине пришедшего текста.
         *
         * Своего повтора у geojson-источника нет: один отказ — и слой мёртв
         * до пересоздания карты. `setData(url)` заказывает файл заново.
         * Повтор строго ОДИН на источник за жизнь карты: на глухом канале
         * бесконечные попытки съедали бы батарею и трафик там, где их
         * меньше всего можно тратить.
         */
        const retriedSources = new Set<string>();
        let awaitingRetry: string | null = null;
        map.on('sourcedata', (e) => {
          const ev = e as { sourceId?: string; isSourceLoaded?: boolean };
          // Слой, о котором мы сказали «не пришёл», всё-таки пришёл —
          // сообщение снимается: жалоба на живой слой хуже молчания.
          if (awaitingRetry && ev.sourceId === awaitingRetry && ev.isSourceLoaded) {
            awaitingRetry = null;
            if (!cancelled) setMapError(null);
          }
        });
        // Запрошено — отдельно от пришло. Ноль запросов значит, что источник
        // не получил TileJSON (протокол PMTiles не ответил); запросы есть, а
        // пришедших нет — тайлы не декодируются (воркер). Две разные беды.
        map.on('dataloading', (e) => {
          const ev = e as { sourceId?: string; tile?: unknown };
          if (ev.sourceId === 'terrain' && ev.tile) seen.terrainRequested += 1;
        });
        map.on('styledata', () => { seen.styledata += 1; });

        /**
         * Сторож молчания. Восемь секунд — с запасом на мобильную сеть и на
         * первый Range-запрос к архиву; меньше давало бы ложную тревогу на
         * медленном канале, больше — человек в поле успевает решить, что
         * приложение сломалось.
         *
         * Молчит, когда всё хорошо: сообщение без повода читается как шум и
         * через неделю его перестают замечать.
         *
         * Второй этап — самопроверка. Полевой прогон 01.09 (вечер): сторож
         * назвал «стиль не загрузился · рельеф не пришёл · горизонтали не
         * пришли», но ПОЧЕМУ — знал только браузер телефона: CORS, preflight
         * на заголовок Range, 403 бакета, обрыв сети снаружи неотличимы, а
         * раннер GitHub ходит из другой сети и другим клиентом. Поэтому карта
         * сама спрашивает оба файла тем же способом, что читатель PMTiles
         * (Range + CORS), и печатает ответ: HTTP-код или имя исключения.
         */
        watchdog = setTimeout(async () => {
          if (cancelled) return;
          // Источник готов: архив прочитан, ждать от него нечего. Отсутствие
          // события при этом — не отказ (03.10, скрин владельца на «На
          // маршруте»: «рельеф не пришёл — HTTP 206 за 0.4 с · тайлов
          // запрошено 0» на кадре, где рельеф через минуту был). Ноль
          // запросов при НЕготовом источнике — по-прежнему тревога: это
          // TileJSON, который не дошёл.
          const sourceReady = (id: string): boolean => {
            try { return map.getSource(id) != null && map.isSourceLoaded(id); } catch { return false; }
          };
          const terrainIdle = loaded && seen.terrainRequested === 0 && sourceReady('terrain');
          const contoursOk = seen.contours > 0 || sourceReady('contours');
          if (loaded && (seen.terrain > 0 || terrainIdle)) return;
          const parts: string[] = [];
          if (!loaded) parts.push('стиль не загрузился');
          if (seen.terrain === 0 && !terrainIdle) parts.push('рельеф не пришёл');
          if (!contoursOk) parts.push('горизонтали не пришли');
          // Приговор целиком собирается здесь, а не у того, кто его рисует:
          // строку показывают ДВА места (сама карта и приборная колонка), и
          // разъехавшиеся формулировки — та же беда, что три реализации
          // одного правила линий (§12).
          const head = `Своя карта не отрисовалась: ${parts.join(' · ')}`;
          diagShown = true;
          setDiag(head);

          const rawTerrain = sources.terrainUrl.replace(/^pmtiles:\/\//, '');
          const [t, c, w] = await Promise.all([
            // Тот же первый запрос, что делает читатель: заголовок архива.
            probeFetch(rawTerrain, 'bytes=0-16383'),
            probeFetch(sources.contoursUrl, 'bytes=0-1023'),
            probeWorker(),
          ]);
          if (cancelled || !diagShown) return;
          // Третий этап (утро 02.09): сеть отвечала 206 за 0.2 с, а карта
          // молчала — значит беда не снаружи. Печатается то, что знает только
          // этот браузер: жив ли воркер, есть ли WebGL2, что запретил CSP,
          // дошёл ли стиль и сколько тайлов запрошено против пришедших.
          const state = [
            `стиль: ${map.isStyleLoaded() ? 'загружен' : 'нет'}${seen.styledata ? '' : ', styledata не было'}`,
            // Адрес, который MapLibre считает своим воркером. Пустой или
            // file:// — тот самый дефект сборки (lib/map/maplibre-worker.ts).
            `воркер MapLibre: ${maplibre.getWorkerUrl() || 'адрес пуст'}`,
            `тайлов рельефа запрошено ${seen.terrainRequested}, пришло ${seen.terrain}`,
            w,
            swReport(),
            webglReport(),
            cspHits.length ? `CSP: ${cspHits.join('; ')}` : 'CSP: нарушений нет',
          ].join(' · ');
          setDiag(`${head} — ${packFileName(rawTerrain)}: ${t}; ${packFileName(sources.contoursUrl)}: ${c} · ${state}`);
        }, 8000);

        map.on('error', (e) => {
          // Молчаливый сбой карты неотличим от «приложение умерло» — тот же
          // урок, что у LeafletMap (владелец 09.08, чёрный экран).
          console.error('[VedarMap] ошибка карты', e?.error);
          // 01.09: карта рисовала чёрный прямоугольник, а причина (стиль
          // отвергнут из-за подписей без глифов) лежала в консоли телефона,
          // куда в поле не заглянешь. Ошибка обязана быть НА ЭКРАНЕ — иначе
          // разбор снова идёт перепиской.
          if (cancelled) return;
          const msg = (e?.error as Error | undefined)?.message;
          const sourceId = (e as { sourceId?: string } | undefined)?.sourceId;
          const file = sourceId ? fileBySourceRef.current[sourceId] : undefined;

          // Первый обрыв — заказываем файл заново и говорим об этом. Молча
          // повторять нельзя: человек в поле должен понимать, почему часть
          // карты пуста прямо сейчас.
          let retrying = false;
          // Весь повтор — под try целиком, а не только setData. Этот
          // обработчик стоит на экране, по которому идут в поле: исключение
          // отсюда улетело бы внутрь MapLibre (fire), и строка об ошибке,
          // ради которой всё это писалось, до человека бы не дошла. Отказ
          // самой диагностики не должен стоить диагностики.
          try {
            if (sourceId && file && !retriedSources.has(sourceId)) {
              const src: unknown = map.getSource(sourceId);
              if (hasSetData(src)) {
                retriedSources.add(sourceId);
                awaitingRetry = sourceId;
                retrying = true;
                src.setData(file);
              } else if (hasSetUrl(src)) {
                // 05.09: рельеф и вектор лежат в PMTiles, у их источников нет
                // setData — и повтора у них не было ВОВСЕ. Первый скрин с
                // поля («cell-53n158e.terrain.pmtiles: Failed to fetch») бил
                // ровно сюда: файл в бакете цел (проверка 1882/1882), связь
                // моргнула, а слой оставался мёртвым до пересоздания карты,
                // хотя GeoJSON рядом заказывался заново. setUrl тем же адресом
                // — тот же повтор, тот же бюджет: один на источник.
                retriedSources.add(sourceId);
                awaitingRetry = sourceId;
                retrying = true;
                src.setUrl(file);
              }
            }
          } catch (err) {
            retrying = false;
            awaitingRetry = null;
            console.error('[VedarMap] повтор источника не удался', sourceId, err);
          }

          setMapError(mapErrorText({
            message: msg,
            sourceId,
            file,
            // Карта уже поднялась — значит упал ОДИН слой, а не карта.
            // Скрин 02.09 говорил «карта не отрисовалась» ровно тогда,
            // когда рельеф был на месте: это разные беды и разные слова.
            mapLoaded: loaded,
            retrying,
          }));
        });

        // Сбой КАДРА — не событие карты, а необработанное исключение окна
        // (см. reliefOffRef). Ловится у окна, фильтруется по следу MapLibre
        // или WebGL: чужие ошибки страницы сюда не относятся.
        onWindowError = (ev: ErrorEvent) => {
          if (cancelled) return;
          const text = `${ev.message ?? ''} ${(ev.error as Error | undefined)?.stack ?? ''}`;
          if (!/shader|program|webgl|maplibre/i.test(text)) return;
          const short = (ev.message || 'ошибка кадра').replace(/^Uncaught\s+(Error:\s*)?/, '').slice(0, 140);
          const m = mapRef.current;
          const relief = m
            ? (m.getStyle()?.layers ?? []).filter(l => l.type === 'color-relief').map(l => l.id)
            : [];
          if (m && relief.length > 0 && !reliefOffRef.current) {
            reliefOffRef.current = true;
            for (const id of relief) {
              try { m.removeLayer(id); } catch { /* слоя уже нет — снимать нечего */ }
            }
            m.triggerRepaint();
            console.error('[VedarMap] гипсометрия отключена после сбоя кадра', ev.error ?? ev.message);
            setReliefNote(`гипсометрия отключена, рельеф тенью — GPU не собрал шейдер: ${short}`);
            return;
          }
          setMapError(`сбой кадра: ${short}`);
        };
        window.addEventListener('error', onWindowError);
      } catch (err) {
        if (cancelled) return;
        console.error('[VedarMap] карта не завелась', err);
        // MapLibre без WebGL2 бросает из конструктора. Причина — на экране, а
        // тот, кто держит запасную карту, узнаёт о ней сразу (#4916).
        const noWebgl = !webglReport().startsWith('WebGL2 есть');
        setFailed(noWebgl
          ? 'Карта не загрузилась: браузер не поддерживает WebGL2.'
          : mapErrorText({ message: err instanceof Error ? err.message : undefined, mapLoaded: false }));
        onUnavailableRef.current?.(noWebgl ? 'webgl' : 'error');
      }
    })();

    return () => {
      cancelled = true;
      if (watchdog) clearTimeout(watchdog);
      if (onWindowError) window.removeEventListener('error', onWindowError);
      setReliefNote(null);
      setViewNote(null);
      document.removeEventListener('securitypolicyviolation', onCsp);
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      setReady(false);
      setDiag(null);
    };
    // center/zoom намеренно вне зависимостей: они задают НАЧАЛЬНЫЙ вид.
    // Держи их здесь — и карта пересоздавалась бы на каждом изменении
    // центра, ровно та болезнь, что чинили в LeafletMap этим же утром.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, sources?.terrainUrl, sources?.contoursUrl]);

  // ── Ручка управления наружу ─────────────────────────────────────────────
  // Живёт от `load` до размонтирования; кнопки снаружи без неё не рисуются.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) { onControlsRef.current?.(null); return; }
    onControlsRef.current?.(handleFor(map));
    return () => onControlsRef.current?.(null);
  }, [ready]);
  // Та же ручка для своих кнопок на карте (showZoomButtons): один объект на
  // жизнь карты, иначе число зума переподписывалось бы каждый кадр.
  const inlineHandle = useMemo(
    () => (ready && mapRef.current ? handleFor(mapRef.current) : null),
    [ready],
  );

  // ── Фильтр мест ──────────────────────────────────────────────────────────
  // Отдельный эффект — не завязан на packs/эффект соседей: смена фильтра
  // не должна ждать moveend и не должна перезаходить в перебор соседей.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    applyPlacesFilter(map, placesFilter, placesOnly);
  }, [ready, placesFilter, placesOnly]);

  // Видимость мест — отдельным эффектом по той же причине: тумблер «Места»
  // обязан сработать сразу, а не со следующим перемещением карты.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    applyPlacesVisibility(map, placesVisible);
  }, [ready, placesVisible]);

  // ── Кластеры мест на зумах 4–7 (/map v2, PR 2) ──────────────────────────
  // Отдельный источник с теми же данными и cluster: true. Пока его данные не
  // пришли, обзорные точки стиля остаются как были — пустой карты не будет.
  const [clusterDataReady, setClusterDataReady] = useState(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!clusterPlaces || !map || !ready || !placesUrl) return;
    let cancelled = false;
    const install = (data: PlaceCollection) => {
      if (cancelled || !mapRef.current) return;
      placesDataRef.current = data;
      const filtered = filterPlaceCollection(data, placesFilterNowRef.current, placesOnlyRef.current);
      try {
        const existing = map.getSource(PLACE_CLUSTER_SOURCE) as GeoJSONSource | undefined;
        if (existing) {
          existing.setData(filtered as never);
        } else {
          map.addSource(PLACE_CLUSTER_SOURCE, {
            type: 'geojson',
            data: filtered as never,
            cluster: true,
            clusterMaxZoom: PLACE_CLUSTER_MAX_ZOOM,
            clusterRadius: PLACE_CLUSTER_RADIUS,
          });
          for (const layer of placeClusterLayers(glyphsFontName)) {
            if (!map.getLayer(String(layer.id))) map.addLayer(layer as unknown as Parameters<MLMap['addLayer']>[0]);
          }
        }
        if (map.getLayer(PLACE_HOVER_LAYER)) {
          try { map.moveLayer(PLACE_HOVER_LAYER); } catch { /* ignore */ }
        }
        if (typeof window !== 'undefined' && window.innerWidth < 640) {
          for (const l of map.getStyle()?.layers ?? []) {
            if (l.id.startsWith('vedar-places-dots')) {
              try {
                map.setPaintProperty(l.id, 'circle-radius', [
                  'interpolate', ['linear'], ['zoom'],
                  OVERVIEW_MIN_ZOOM, 2.6, 7, 3.6, 8, 6.8, PLACE_ICON_MIN_ZOOM, 7.2,
                ]);
              } catch { /* ignore */ }
            }
          }
        }
        setClusterDataReady(true);
      } catch (err) {
        console.error('[VedarMap] кластеры мест не собрались:', err instanceof Error ? err.message : String(err));
      }
    };
    if (placesDataRef.current) {
      install(placesDataRef.current);
    } else {
      fetch(placesUrl)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json() as Promise<unknown>;
        })
        .then((j) => {
          if (!isPlaceCollection(j)) throw new Error('слой мест — не FeatureCollection');
          install(j);
        })
        .catch((err: unknown) => {
          if (!cancelled) console.error('[VedarMap] слой мест для кластеров не прочитан:', err instanceof Error ? err.message : String(err));
        });
    }
    return () => { cancelled = true; };
  }, [clusterPlaces, ready, placesUrl, glyphsFontName]);

  // Фильтр и видимость кластеров — вместе с фильтром слоя мест.
  useEffect(() => {
    const map = mapRef.current;
    if (!clusterPlaces || !map || !ready || !clusterDataReady) return;
    const data = placesDataRef.current;
    const src = map.getSource(PLACE_CLUSTER_SOURCE) as GeoJSONSource | undefined;
    if (data && src) src.setData(filterPlaceCollection(data, placesFilter, placesOnly) as never);
    // Ниже зума 8 места рисует источник кластеров: обзорные точки и значки
    // стиля (значки «С маршрутом» идут с нижнего зума) там прячем.
    for (const l of map.getStyle()?.layers ?? []) {
      if (!l.id.includes('vedar-place')) continue;
      try {
        const isDots = l.id.startsWith('vedar-places-dots');
        const isIcons = l.id.startsWith('vedar-places') && !isDots;
        if (!isDots && !isIcons) continue;
        const base = isIcons && placesFilter !== ON_ROUTE_FILTER ? PLACE_ICON_MIN_ZOOM : OVERVIEW_MIN_ZOOM;
        map.setLayerZoomRange(l.id, Math.max(base, PLACE_CLUSTER_SPLIT_ZOOM), 24);
      } catch { /* слоя ещё нет */ }
    }
    for (const id of [PLACE_CLUSTER_DOTS_LAYER, PLACE_CLUSTER_CIRCLE_LAYER, PLACE_CLUSTER_COUNT_LAYER]) {
      if (!map.getLayer(id)) continue;
      try { map.setLayoutProperty(id, 'visibility', placesVisible ? 'visible' : 'none'); } catch { /* слоя ещё нет */ }
    }
    // Соседний район, подложенный на moveend, приносит свой слой мест и
    // заново ставит ему диапазон зумов — после этого прячем его ниже 8 снова.
    const reapply = () => {
      for (const l of map.getStyle()?.layers ?? []) {
        if (!l.id.includes('vedar-place')) continue;
        const isDots = l.id.startsWith('vedar-places-dots');
        const isIcons = l.id.startsWith('vedar-places') && !isDots;
        if (!isDots && !isIcons) continue;
        const min = (l as { minzoom?: number }).minzoom ?? 0;
        if (min >= PLACE_CLUSTER_SPLIT_ZOOM) continue;
        const base = isIcons && placesFilterNowRef.current !== ON_ROUTE_FILTER ? PLACE_ICON_MIN_ZOOM : OVERVIEW_MIN_ZOOM;
        try { map.setLayerZoomRange(l.id, Math.max(base, PLACE_CLUSTER_SPLIT_ZOOM), 24); } catch { /* слоя ещё нет */ }
        if (isDots && typeof window !== 'undefined' && window.innerWidth < 640) {
          try {
            map.setPaintProperty(l.id, 'circle-radius', [
              'interpolate', ['linear'], ['zoom'],
              OVERVIEW_MIN_ZOOM, 2.6, 7, 3.6, 8, 6.8, PLACE_ICON_MIN_ZOOM, 7.2,
            ]);
          } catch { /* слоя ещё нет */ }
        }
      }
    };
    map.on('moveend', reapply);
    map.on('sourcedata', reapply);
    return () => {
      map.off('moveend', reapply);
      map.off('sourcedata', reapply);
    };
  }, [clusterPlaces, ready, clusterDataReady, placesFilter, placesOnly, placesVisible]);

  // ── Подсветка места при наведении (десктоп) ─────────────────────────────
  // Кольцо — отдельный источник из одной точки: карта не перерисовывает
  // слои мест и не пересоздаётся.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let cancelled = false;
    const ensureHover = () => {
      if (!map.getSource(PLACE_HOVER_SOURCE)) {
        map.addSource(PLACE_HOVER_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        for (const layer of placeHoverLayers()) map.addLayer(layer as unknown as Parameters<MLMap['addLayer']>[0]);
      } else if (map.getLayer(PLACE_HOVER_LAYER)) {
        // Всегда поверх кластеров (правка PR 2 для 1440 px)
        try { map.moveLayer(PLACE_HOVER_LAYER); } catch { /* ignore */ }
      }
      return map.getSource(PLACE_HOVER_SOURCE) as GeoJSONSource | undefined;
    };
    const show = (coords: [number, number] | null) => {
      if (cancelled || !mapRef.current) return;
      try {
        const src = ensureHover();
        src?.setData(coords
          ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: coords }, properties: {} }] }
          : { type: 'FeatureCollection', features: [] });
      } catch { /* стиль ещё не готов */ }
    };
    if (!highlightPlaceId) { show(null); return; }
    const fromData = placesDataRef.current?.features.find((f) => f.properties?.id === highlightPlaceId);
    if (fromData && fromData.geometry.type === 'Point') {
      show([fromData.geometry.coordinates[0], fromData.geometry.coordinates[1]]);
      return;
    }
    const layers = (map.getStyle()?.layers ?? []).filter((l) => l.id.startsWith('vedar-places')).map((l) => l.id);
    const rendered = layers.length > 0
      ? map.queryRenderedFeatures(undefined, { layers }).find((f) => f.properties?.id === highlightPlaceId)
      : undefined;
    if (rendered && rendered.geometry.type === 'Point') {
      show([rendered.geometry.coordinates[0], rendered.geometry.coordinates[1]]);
      return;
    }
    if (placesUrl && !placesDataRef.current) {
      fetch(placesUrl)
        .then((r) => (r.ok ? r.json() as Promise<unknown> : null))
        .then((j) => {
          if (!isPlaceCollection(j)) return;
          placesDataRef.current = j;
          const f = j.features.find((x) => x.properties?.id === highlightPlaceId);
          if (f && f.geometry.type === 'Point') show([f.geometry.coordinates[0], f.geometry.coordinates[1]]);
        })
        .catch(() => { /* подсветка — украшение, отказ карты не ломает */ });
    }
    return () => { cancelled = true; };
  }, [ready, highlightPlaceId, placesUrl, clusterDataReady]);


  // /map, обзор: фон — вода, суша — подложкой, берег вырезает океан. Поэтому
  // подложка ждёт сами данные океана: слой без них закрасил бы море сушей.
  // У карты, открытой на районе, обзор с океаном подкладывается позже.
  useEffect(() => {
    if (!overviewEdges) return;
    let cancelled = false;
    let waiting = false;
    let tries = 0;
    let timer: number | undefined;
    let watched: MLMap | null = null;
    const apply = () => {
      const map = mapRef.current;
      if (cancelled || waiting) return;
      if (!map || !map.getLayer('bg')) {
        if (tries++ < 40) timer = window.setTimeout(apply, 250);
        return;
      }
      if (!watched) {
        watched = map;
        map.on('sourcedata', onSource);
        map.setPaintProperty('bg', 'background-color', vedarMapPalette(theme).water);
      }
      const ocean = overviewOceanId(map.getLayersOrder());
      const source = ocean ? (map.getSource(ocean) as GeoJSONSource | undefined) : undefined;
      if (!source) return;
      waiting = true;
      // Ответа нет, пока файл океана не пришёл; не пришёл вовсе — подложки нет.
      source.getData().then(() => {
        waiting = false;
        if (cancelled || mapRef.current !== map) return;
        if (applyOverviewLandCover(map as unknown as OverviewLandCoverMap, theme, baseLayer)) map.off('sourcedata', onSource);
      }).catch((err: unknown) => {
        waiting = false;
        console.error('[map] данные океана не прочитаны:', err instanceof Error ? err.message : String(err));
      });
    };
    const onSource = (e: { sourceId?: string }) => { if (e.sourceId?.startsWith('vedar-ocean')) apply(); };
    apply();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      watched?.off('sourcedata', onSource);
    };
  }, [overviewEdges, ready, theme, baseLayer]);

  // ── Основа карты: Схема / Рельеф / Спутник (/map v2, PR 3) ───────────────
  // Спутниковые тайлы грузятся лениво: источник создаётся ТОЛЬКО при выборе
  // «Спутник». Центр, зум и кластеры сохраняются.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const setTerrainVisibility = (visible: boolean) => {
      for (const l of map.getStyle()?.layers ?? []) {
        const isTerrain =
          l.type === 'color-relief' ||
          l.type === 'hillshade' ||
          l.id.startsWith('contour-');
        if (!isTerrain) continue;
        if (visible && l.type === 'color-relief' && reliefOffRef.current) continue;
        try {
          map.setLayoutProperty(l.id, 'visibility', visible ? 'visible' : 'none');
        } catch { /* слоя уже нет */ }
      }
    };

    const hideSatellite = () => {
      if (map.getLayer(SATELLITE_LAYER_ID)) {
        try { map.setLayoutProperty(SATELLITE_LAYER_ID, 'visibility', 'none'); } catch { /* ignore */ }
      }
    };

    if (baseLayer === 'relief') {
      hideSatellite();
      setTerrainVisibility(true);
      return;
    }

    if (baseLayer === 'scheme') {
      hideSatellite();
      setTerrainVisibility(false);
      const keepHidden = () => {
        if (baseLayerRef.current === 'scheme') setTerrainVisibility(false);
      };
      map.on('moveend', keepHidden);
      map.on('sourcedata', keepHidden);
      return () => {
        map.off('moveend', keepHidden);
        map.off('sourcedata', keepHidden);
      };
    }

    // baseLayer === 'satellite'
    if (!isNetworkOnline()) {
      hideSatellite();
      setTerrainVisibility(true);
      onSatelliteErrorRef.current?.('Нет сети: спутниковые снимки недоступны — возвращена рабочая основа.');
      return;
    }

    let cancelled = false;
    let satLoaded = false;
    let satErrors = 0;

    const failSatellite = () => {
      if (cancelled || baseLayerRef.current !== 'satellite') return;
      hideSatellite();
      setTerrainVisibility(true);
      onSatelliteErrorRef.current?.('Спутниковые снимки не загрузились — возвращена рабочая основа.');
    };

    const onError = (ev: { sourceId?: string; error?: { message?: string } }) => {
      const msg = ev?.error?.message ?? '';
      if (ev?.sourceId === SATELLITE_SOURCE_ID || msg.includes('tiles.maps.eox.at')) {
        satErrors += 1;
        if (!satLoaded && satErrors >= 3) failSatellite();
      }
    };

    const onData = (ev: { sourceId?: string; tile?: unknown }) => {
      if (ev?.sourceId === SATELLITE_SOURCE_ID && ev?.tile) {
        satLoaded = true;
      }
    };

    map.on('error', onError as never);
    map.on('data', onData as never);

    try {
      if (!map.getSource(SATELLITE_SOURCE_ID)) {
        map.addSource(SATELLITE_SOURCE_ID, {
          type: 'raster',
          tiles: [SATELLITE_TILE_URL],
          tileSize: 256,
          maxzoom: SATELLITE_MAX_ZOOM,
          attribution: SATELLITE_ATTRIBUTION_HTML,
        });
      }
      if (!map.getLayer(SATELLITE_LAYER_ID)) {
        const layers = map.getStyle()?.layers ?? [];
        const beforeLayer = layers.find(
          (l) =>
            l.id.startsWith('osm-roads') ||
            l.id.startsWith('vedar-places') ||
            l.id.startsWith('vedar-cluster') ||
            l.id === QUAKES_LAYER ||
            l.id === PROTECTED_AREAS_FILL_ID ||
            l.id === MCHS_CLOSURES_LAYER_ID ||
            l.id === MCHS_TOP16_LAYER_ID ||
            l.id === PLACE_HOVER_LAYER,
        )?.id;
        map.addLayer(
          {
            id: SATELLITE_LAYER_ID,
            type: 'raster',
            source: SATELLITE_SOURCE_ID,
            paint: { 'raster-opacity': 1 },
          } as unknown as Parameters<MLMap['addLayer']>[0],
          beforeLayer,
        );
      } else {
        map.setLayoutProperty(SATELLITE_LAYER_ID, 'visibility', 'visible');
      }
      setTerrainVisibility(false);
    } catch {
      failSatellite();
    }

    const timeout = setTimeout(() => {
      if (!satLoaded && satErrors > 0) failSatellite();
    }, 9000);

    const keepSatClean = () => {
      if (baseLayerRef.current === 'satellite') setTerrainVisibility(false);
    };
    map.on('moveend', keepSatClean);
    map.on('sourcedata', keepSatClean);

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      map.off('error', onError as never);
      map.off('data', onData as never);
      map.off('moveend', keepSatClean);
      map.off('sourcedata', keepSatClean);
    };
  }, [ready, baseLayer]);

  // ── Границы заповедников и парков (#5038) ───────────────────────────────
  // Под местами и подписями: граница — фон решения «куда идти», а не метка.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    try {
      const src = map.getSource(PROTECTED_AREAS_SOURCE_ID) as GeoJSONSource | undefined;
      const fc = protectedAreas ?? { type: 'FeatureCollection', features: [] };
      if (src) { src.setData(fc as never); return; }
      if (!protectedAreas) return;
      map.addSource(PROTECTED_AREAS_SOURCE_ID, { type: 'geojson', data: fc as never });
      const before = (map.getStyle()?.layers ?? []).find((l) =>
        l.type === 'symbol' || l.id.startsWith('vedar-places') || l.id.startsWith('vedar-cluster')
        || l.id === MCHS_CLOSURES_LAYER_ID || l.id === MCHS_TOP16_LAYER_ID || l.id === QUAKES_LAYER)?.id;
      map.addLayer({
        id: PROTECTED_AREAS_FILL_ID, type: 'fill', source: PROTECTED_AREAS_SOURCE_ID,
        paint: { 'fill-color': PROTECTED_AREAS_COLOR, 'fill-opacity': 0.08 },
      }, before);
      map.addLayer({
        id: PROTECTED_AREAS_LINE_ID, type: 'line', source: PROTECTED_AREAS_SOURCE_ID,
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': PROTECTED_AREAS_COLOR,
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1, 9, 2],
          'line-dasharray': [3, 2],
          'line-opacity': 0.9,
        },
      }, before);
    } catch { /* стиль ещё не готов */ }
  }, [ready, protectedAreas]);

  // ── Оверлеи поверх карты: МЧС-закрытия и Топ-16 МЧС (/map v2, PR 3) ─────
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const fc = {
      type: 'FeatureCollection' as const,
      features: (closurePoints ?? []).map((pt) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [pt.lng, pt.lat] },
        properties: { id: pt.id, title: pt.title, reason: pt.reason ?? '', closure: pt.closure ?? 'place' },
      })),
    };
    try {
      const src = map.getSource(MCHS_CLOSURES_SOURCE_ID) as GeoJSONSource | undefined;
      if (src) {
        src.setData(fc as never);
      } else if (fc.features.length > 0) {
        map.addSource(MCHS_CLOSURES_SOURCE_ID, { type: 'geojson', data: fc as never });
        map.addLayer({
          id: MCHS_CLOSURES_LAYER_ID,
          type: 'circle',
          source: MCHS_CLOSURES_SOURCE_ID,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 5, 8, 8, 12, 11],
            // Закрытый парк — янтарное кольцо: мест в нём десятки, и сплошной
            // круг закрыл бы их знаки. Закрытое место — красный круг.
            'circle-color': '#B91C1C',
            'circle-opacity': ['case', ['==', ['get', 'closure'], 'park'], 0, 0.92],
            'circle-stroke-color': ['case', ['==', ['get', 'closure'], 'park'], '#D29922', '#FFFFFF'],
            'circle-stroke-width': 2.5,
          },
        } as unknown as Parameters<MLMap['addLayer']>[0]);
      }
      if (map.getLayer(MCHS_CLOSURES_LAYER_ID)) {
        map.setLayoutProperty(
          MCHS_CLOSURES_LAYER_ID,
          'visibility',
          fc.features.length > 0 ? 'visible' : 'none',
        );
      }
      if (map.getLayer(PLACE_HOVER_LAYER)) map.moveLayer(PLACE_HOVER_LAYER);
    } catch { /* стиль ещё не готов */ }
  }, [ready, closurePoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const fc = {
      type: 'FeatureCollection' as const,
      features: (top16Points ?? []).map((pt) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [pt.lng, pt.lat] },
        properties: { id: pt.id, title: pt.title },
      })),
    };
    try {
      const src = map.getSource(MCHS_TOP16_SOURCE_ID) as GeoJSONSource | undefined;
      if (src) {
        src.setData(fc as never);
      } else if (fc.features.length > 0) {
        map.addSource(MCHS_TOP16_SOURCE_ID, { type: 'geojson', data: fc as never });
        map.addLayer({
          id: MCHS_TOP16_LAYER_ID,
          type: 'circle',
          source: MCHS_TOP16_SOURCE_ID,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 5, 8, 8, 12, 11],
            'circle-color': 'rgba(160, 94, 47, 0.25)',
            'circle-stroke-color': '#A05E2F',
            'circle-stroke-width': 2.5,
          },
        } as unknown as Parameters<MLMap['addLayer']>[0]);
      }
      if (map.getLayer(MCHS_TOP16_LAYER_ID)) {
        map.setLayoutProperty(
          MCHS_TOP16_LAYER_ID,
          'visibility',
          fc.features.length > 0 ? 'visible' : 'none',
        );
      }
      if (map.getLayer(PLACE_HOVER_LAYER)) map.moveLayer(PLACE_HOVER_LAYER);
    } catch { /* стиль ещё не готов */ }
  }, [ready, top16Points]);

  // Отложенные места — маленькое сердечко на точке (#5066). Слой не называется
  // `vedar-places*`: иначе тап по отметке открыл бы карточку.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let cancelled = false;
    const points = savedPlacePoints ?? [];
    const fc = { type: 'FeatureCollection' as const, features: savedPlaceFeatures(points) };
    const paint = () => {
      if (cancelled || mapRef.current !== map) return;
      try {
        const src = map.getSource(SAVED_PLACE_SOURCE) as GeoJSONSource | undefined;
        if (src) {
          src.setData(fc as never);
        } else if (fc.features.length > 0) {
          map.addSource(SAVED_PLACE_SOURCE, { type: 'geojson', data: fc as never });
          map.addLayer({
            id: SAVED_PLACE_LAYER,
            type: 'symbol',
            source: SAVED_PLACE_SOURCE,
            layout: {
              'icon-image': SAVED_PLACE_IMAGE,
              'icon-size': 0.85,
              'icon-anchor': 'bottom-left',
              'icon-offset': [2, -6],
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          } as unknown as Parameters<MLMap['addLayer']>[0]);
        }
        if (map.getLayer(SAVED_PLACE_LAYER)) {
          map.setLayoutProperty(SAVED_PLACE_LAYER, 'visibility', fc.features.length > 0 && placesVisible ? 'visible' : 'none');
          if (map.getLayer(PLACE_HOVER_LAYER)) map.moveLayer(PLACE_HOVER_LAYER);
        }
      } catch (err) {
        console.error('[VedarMap] отметка избранного не встала', err instanceof Error ? err.message : String(err));
      }
    };
    if (map.hasImage(SAVED_PLACE_IMAGE)) {
      paint();
      return () => { cancelled = true; };
    }
    rasterizePlaceIcon(savedMarkSvg(), 16, 16).then((img) => {
      if (cancelled || mapRef.current !== map) return;
      if (!map.hasImage(SAVED_PLACE_IMAGE)) map.addImage(SAVED_PLACE_IMAGE, img, { pixelRatio: 2 });
      paint();
    }).catch((err: unknown) => {
      console.error('[VedarMap] сердечко избранного не собралось', err instanceof Error ? err.message : String(err));
    });
    return () => { cancelled = true; };
  }, [ready, savedPlacePoints, placesVisible]);

  // ── Соседние районы — по видимой области ────────────────────────────────
  // Скрин владельца 02.09 08:21: при отдалении виден один пакет, остальные
  // девять — чёрное поле. Стиль описывает район точки; соседей карта
  // подкладывает сама, когда их bbox входит в видимую область, ярусами
  // (см. buildRegionOverlay): рельеф, океан и наши места — сразу, горизонтали
  // и OSM — с DETAIL_MIN_ZOOM. Вершины и посёлки OSM шли в базовом ярусе до
  // 13.09, пока владелец не убрал их с карты совсем.
  // Добавленное не снимается: MapLibre держит источники
  // без запросов, пока их тайлы не в кадре, а GeoJSON уже скачан.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || packs.length === 0) return;
    const added = new Set<string>();
    const ensure = () => {
      const b = map.getBounds();
      const view = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
      const zoom = map.getZoom();
      const hit = regionsIntersecting(packs, view);
      // Пустой вид по построению называется словами (см. viewNote).
      // PACK_MIN_ZOOM — нижний зум рельефа и векторных тайлов пакета
      // (build_terrain.py MINZOOM, build_vector.sh --minimum-zoom).
      //
      // Зум и число пакетов в кадре стоят в надписи ЦИФРАМИ намеренно
      // (скрин владельца 04.09 07:42): на нём надпись говорила «масштаб
      // мельче пакета», а рельеф двумя кусками всё-таки рисовался — а так
      // быть не может, ниже зума 8 тайлов нет вовсе. Одно из двух неверно,
      // и по словам без чисел не отличить, какое именно: надпись о чужом
      // зуме или рельеф не из пакета. Число решает это со следующего
      // скрина, не заставляя человека лезть в отладчик.
      const z = zoom.toFixed(1);
      // Обзорный ярус (зумы 4-7) закрывает мелкий масштаб целиком, поэтому
      // жаловаться на него больше не на что: под обзором карта есть везде,
      // где есть край. Жалоба остаётся ровно на случай, когда обзора нет —
      // пакет не собран или хранилище не настроено.
      const hasOverview = packs.some(p => p.region === OVERVIEW_ID);
      if (zoom < PACK_MIN_ZOOM && !hasOverview) {
        setViewNote(`масштаб мельче пакета (зум ${z} < ${PACK_MIN_ZOOM}) — карта района рисуется от зума ${PACK_MIN_ZOOM}, приблизьте`);
      } else if (hit.length === 0) {
        setViewNote(`вид вне всех районов реестра (зум ${z}) — здесь пакета карты нет`);
      } else {
        setViewNote(null);
      }
      for (const region of hit) {
        if (region === baseRegion) continue;
        // Мельче PACK_MIN_ZOOM району и клетке рисовать нечего, кроме слоя
        // мест, а все места края уже несёт обзор. Скрин владельца 01.10:
        // /map на мобильной сети стоял без единой точки — на открытии обзора
        // страница тянула слой мест у всех 123 пакетов разом (проверка
        // map-page-check, прогон 2). Район подложится сам на moveend, когда
        // человек приблизится: `added` его ещё не знает.
        if (hasOverview && region !== OVERVIEW_ID && zoom < PACK_MIN_ZOOM) continue;
        const pack = packs.find(p => p.region === region);
        if (!pack) continue;
        // У обзора нет ни горизонталей, ни OSM — подробного яруса у него не
        // бывает по замыслу, и просить его значило бы качать пустой файл.
        const tiers: RegionTier[] = region === OVERVIEW_ID
          ? ['base']
          : zoom >= DETAIL_MIN_ZOOM ? ['base', 'detail'] : ['base'];
        for (const tier of tiers) {
          const key = `${region}:${tier}`;
          if (added.has(key)) continue;
          added.add(key);
          const overlay = buildRegionOverlay(theme, {
            terrainUrl: pack.source.terrainUrl,
            contoursUrl: pack.source.contoursUrl,
            terrainMaxZoom: pack.source.terrainMaxZoom,
            attribution: '© Copernicus DEM (ESA)',
            glyphsUrl: pack.source.glyphsUrl,
            glyphsFont: pack.source.glyphsFont,
            osmUrls: pack.source.osmUrls,
            vectorUrl: pack.source.vectorUrl,
            placesUrl: pack.source.placesUrl,
            oceanUrl: pack.source.oceanUrl,
          }, region, tier);
          try {
            // Соседи попадают в индекс имён вместе со своими источниками:
            // именно их файлы (восемь на район) чаще всего и не приходят, а
            // безымянный отказ соседа неотличим от отказа своего района.
            Object.assign(fileBySourceRef.current, sourceUrlIndex(overlay.sources));
            for (const [id, src] of Object.entries(overlay.sources)) {
              if (!map.getSource(id)) map.addSource(id, src as never);
            }
            for (const layer of overlay.layers) {
              const id = String(layer.id);
              if (map.getLayer(id)) continue;
              // Гипсометрия снята после сбоя кадра — соседу её тоже не дать.
              if (reliefOffRef.current && layer.type === 'color-relief') continue;
              // Место слоя — по одному правилу с снимками (neighborLayerAnchor):
              // подложка воды под весь рельеф, рельеф под заливку квадратов
              // без DEM, заливки под свою тень, остальное под маршрут.
              const before = neighborLayerAnchor(layer, region, map.getLayersOrder());
              map.addLayer(layer as never, before && map.getLayer(before) ? before : undefined);
            }
            // Сосед мог принести свой слой мест — фильтр действующий на
            // экране применяется сразу, а не только со следующей сменой
            // фильтра (владелец 06.09, «нет точек мест»).
            applyPlacesFilter(map, placesFilterRef.current, placesOnlyRef.current);
            applyPlacesVisibility(map, placesVisibleRef.current);
          } catch (err) {
            // Не молчим: район, который не подложился, — это «не смог», а не
            // «соседей нет» (§4.0). Карта основного района при этом цела.
            console.error(`[VedarMap] район ${region} (${tier}) не подложился`, err);
          }
        }
      }
    };
    ensure();
    map.on('moveend', ensure);
    return () => { map.off('moveend', ensure); };
  }, [ready, packs, baseRegion, theme]);

  // ── Линии на живой карте ────────────────────────────────────────────────
  // setData вместо пересоздания слоя: набор меняется на каждом GPS-фиксе.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource('route') as GeoJSONSource | undefined;
    if (!src) return;
    src.setData({
      type: 'FeatureCollection',
      features: [
        ...lines
          .filter(l => l.coordinates.length >= 2)
          .map(l => ({
            type: 'Feature' as const,
            properties: {
              // Род линии — свойством, стиль его читает слоями (§12). Пунктир
              // от line-standard означает «не снятый трек»: набросок или импорт.
              // Первый живой рендер 02.09: без этого набросок подборки лёг
              // веером толстых сплошных зелёных линий.
              kind: l.kind ?? (l.connector ? 'connector' : l.dashArray ? 'sketch' : 'track'),
              connector: Boolean(l.connector),
              dash: l.dashArray ?? null,
            },
            geometry: { type: 'LineString' as const, coordinates: l.coordinates },
          })),
        // Точки — в том же источнике: концы автопути живут вместе с его линией
        // и снимаются с карты вместе с ней, одним setData.
        ...points.map(pt => ({
          type: 'Feature' as const,
          properties: { kind: pt.kind, label: pt.label },
          geometry: { type: 'Point' as const, coordinates: pt.coordinates },
        })),
        // Булавка выбранной точки — тоже в источнике маршрута: один setData,
        // стиль рисует её слоем route-pin.
        ...(pin ? [{
          type: 'Feature' as const,
          properties: { kind: 'pin' },
          geometry: { type: 'Point' as const, coordinates: [pin.lng, pin.lat] },
        }] : []),
      ],
    });
  }, [lines, points, pin, ready]);

  // ── Толчки за сутки ─────────────────────────────────────────────────────
  // setData, как у маршрута: набор меняется при каждом опросе ленты, а слой и
  // его вид живут в стиле (lib/map/vedar-style, quakeLayer). Давность в
  // часах считается здесь — стиль по ней гасит вчерашний толчок.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const src = map.getSource(QUAKES_SOURCE) as GeoJSONSource | undefined;
    if (!src) return;
    const now = Date.now();
    src.setData({
      type: 'FeatureCollection',
      features: (quakes ?? []).map(q => ({
        type: 'Feature' as const,
        properties: {
          id: q.id,
          mag: q.magnitude,
          age_h: Math.max(0, (now - q.time) / 3_600_000),
        },
        geometry: { type: 'Point' as const, coordinates: [q.lng, q.lat] },
      })),
    });
  }, [quakes, ready]);

  // ── Своё положение ──────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !showUserLocation) return;
    const geo = geolocationWatch();
    if (!geo) return;
    // Каждое включение кнопки «моё место» — снова «вот вы»: повторное нажатие
    // обязано вернуть камеру к человеку, а не молчать.
    autoCenterDoneRef.current = false;

    let marker: Marker | null = null;
    const watchId = geo.watchPosition(
      async (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        setGeoDenied(false);
        if (!marker) {
          const maplibre = await import('maplibre-gl');
          const el = document.createElement('div');
          el.className = 'kh-vedar-user';
          // Точка «я» крупнее любого значка места и с ореолом (владелец 02.10:
          // «моя геолокация плохо различима на карте»): 18 px без ореола
          // терялась среди кружков мест того же размера. Ореол 44 px — цвет
          // ссылок (--ocean), точка 22 px с белой кромкой; цвета — токены.
          el.style.cssText =
            'width:44px;height:44px;border-radius:50%;display:grid;place-items:center;' +
            'background:color-mix(in srgb, var(--ocean) 22%, transparent);' +
            'border:2px solid color-mix(in srgb, var(--ocean) 55%, transparent);' +
            // Плавный проезд между фиксами вместо телепорта — та же правка,
            // что для синей точки Leaflet (владелец 31.08, GPS ±46 м).
            'transition:transform 0.6s ease-out;cursor:pointer;';
          const dot = document.createElement('div');
          dot.style.cssText =
            'width:22px;height:22px;border-radius:50%;background:var(--ocean);' +
            'border:3px solid white;box-shadow:0 1px 6px rgba(0,0,0,0.45);';
          el.appendChild(dot);
          // Тап по своей точке — карточка «я» с координатами (как тап по
          // стрелке положения в навигаторе). stopPropagation — иначе тот же
          // тап дошёл бы до карты и поставил булавку под ногами.
          el.addEventListener('click', (ev) => { ev.stopPropagation(); onUserClickRef.current?.(); });
          marker = new maplibre.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
          userMarkerRef.current = marker;
          // Центрируем РОВНО ОДИН раз на включение — «вот вы». Дальше камера
          // человека. С обзора края приближаем до USER_FOCUS_ZOOM (владелец
          // 02.10: «при нажатии приближать масштаб хотя бы 7.5 с центром моя
          // локация»): на зуме 4 точка терялась на полуострове. Ближе, чем
          // человек уже стоит, не отдаляем.
          if (!autoCenterDoneRef.current) {
            autoCenterDoneRef.current = true;
            map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), USER_FOCUS_ZOOM), duration: 700 });
          }
        } else {
          marker.setLngLat([lng, lat]);
        }
      },
      // Отказ геолокации называется словами: «нет фикса» и «вот вы» не
      // должны выглядеть на экране одинаково.
      () => setGeoDenied(true),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );
    return () => {
      geo.clearWatch(watchId);
      marker?.remove();
      userMarkerRef.current = null;
    };
  }, [ready, showUserLocation]);

  // Сообщение наружу — вызывающий решает, где ему видно (см. onDiagnostic).
  // Один эффект на оба источника: `failed` сюда не входит — тот случай уже
  // рисует свой полноэкранный текст вместо карты, дублировать некуда.
  useEffect(() => {
    onDiagnosticRef.current?.(mapError ?? diag ?? reliefNote ?? viewNote ?? null);
  }, [mapError, diag, reliefNote, viewNote]);
  // Очистка — отдельным эффектом с []: срабатывает только на размонтирование
  // компонента, а не на каждую смену диагноза (в отличие от возврата из
  // эффекта выше, который выполнялся бы на каждой смене mapError/diag).
  useEffect(() => () => onDiagnosticRef.current?.(null), []);

  const palette = vedarMapPalette(theme);

  // Пакета нет — говорим причину. Пустой тёмный прямоугольник читается как
  // поломка приложения, и отличить его от неё человеку нечем (§4.0).
  if (!sources || failed) {
    return (
      <div style={{ height, background: palette.background }}
        className="w-full flex items-center justify-center p-6">
        <p className="text-center text-[13px] leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}>
          {failed ?? unavailableReason ?? 'Карта района недоступна.'}
        </p>
      </div>
    );
  }

  return (
    <div style={{ height, position: 'relative', background: palette.background }}>
      <div ref={containerRef} style={{ height: '100%', width: '100%', touchAction: 'none' }} />
      {/* Масштаб кнопками — в дополнение к щипку, не вместо него. Свои
          кнопки карта рисует, только когда снаружи их никто не рисует
          (showZoomButtons): 02.09 на середине высоты их накрыл нижний лист
          приборов, и экран «На маршруте» теперь ставит их сам, в приборный
          ряд рядом с компасом, где ничто не накрывает. Слева сверху, а не на
          середине: угадывать высоту листа пикселями — та же fixed-угадайка,
          что уже ловили с компасом (29.08). */}
      {ready && showZoomButtons && (
        <div style={{ position: 'absolute', left: 12, top: 12, zIndex: 5 }}>
          <VedarZoomButtons handle={inlineHandle} />
        </div>
      )}
      {/* Когда вызывающий забирает сообщение через onDiagnostic и рисует его
          сам (приборная колонка «На маршруте», /map), своя плашка карты —
          дубль. На «На маршруте» она лежит под шапкой, и её низ выглядывал
          обрезанной строкой над GPS (скрин владельца 20.12). */}
      {(mapError || diag) && !diagnosticOutside && (
        <div role="status"
          style={{
            position: 'absolute', left: 12, right: 12, top: 12, zIndex: 5,
            padding: '8px 12px', borderRadius: 10,
            background: 'rgba(13,17,23,0.9)', color: '#fff', fontSize: 12,
            lineHeight: 1.4,
          }}>
          <MapStatusNote diag={mapError ?? diag ?? ''} isOffline={false} />
          {/* Имя файла пакета — чтобы отчёт из поля называл, ЧТО не пришло,
              а не только что «не пришло». Один взгляд вместо переписки. */}
          {!mapError && diag && (
            <span style={{ display: 'block', opacity: 0.7, marginTop: 2 }}>
              искала: {packFileName(sources.terrainUrl)}
            </span>
          )}
        </div>
      )}
      {showUserLocation && geoDenied && !positionNoteOutside && (
        <div role="status"
          style={{
            position: 'absolute', left: 12, right: 12, bottom: 12 + bottomInset, zIndex: 5, pointerEvents: 'none',
            padding: '8px 12px', borderRadius: 10, textAlign: 'center',
            background: 'rgba(13,17,23,0.85)', color: '#fff', fontSize: 12,
          }}>
          Своё положение не определено
        </div>
      )}
    </div>
  );
}
