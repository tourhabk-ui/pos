// Standalone types — no Leaflet imports, safe to use in server components and SSR context

export enum MarkerType {
  TOUR = 'tour',
  TRANSFER = 'transfer',
  ACCOMMODATION = 'accommodation',
  RESTAURANT = 'restaurant',
  POI = 'poi',
}

export interface MapMarkerGeometry {
  type: 'polyline' | 'polygon';
  coordinates: [number, number][];
  color?: string;
  weight?: number;
  /**
   * Пунктир. Нужен там, где линия — не снятый путь, а построение: подход от
   * места человека до тропы идёт по азимуту, и рисовать его сплошным значило
   * бы обещать тропу там, где её никто не снимал.
   */
  dashArray?: string;
}

export interface MapMarker {
  coords: [number, number];
  title: string;
  description?: string;
  color?: string;
  href?: string;
  type?: MarkerType;
  category?: string;
  geometry?: MapMarkerGeometry;
  id?: string;
  suppressBalloon?: boolean;
  /**
   * Подпись на самом пине — короткое число («1», «2»): пин рисуется кружком
   * с этим числом (lib/map/label-pin), крупнее обычного, поверх остальных и
   * мимо кластера. Нет подписи — обычный пин по `category`, как раньше.
   *
   * Заведено 22.10 для дней плана в планировщике: номер дня жил только во
   * всплывающей подсказке, а её выключал `suppressBalloon`.
   */
  label?: string;
  /** Пин с подписью крупнее и с ореолом — «этот день сейчас правят». Без `label` не действует. */
  emphasis?: boolean;
  /** Место отложено («Хочу сюда»): небольшая отметка у пина, сама не нажимается. */
  saved?: boolean;
  /**
   * Активные ограничения места: дорога закрыта, пропускной режим, пожар
   * (issue #836). Показываются в попапе отдельным красным блоком — в поле
   * это важнее описания. Источник — location_real_time_status; в офлайне
   * приходят из скачанного пакета.
   */
  restrictions?: string[];
  /** Когда сняты ограничения (мс). В офлайне показываем возраст данных. */
  restrictionsAt?: number | null;
  /**
   * Нарисовать ТОЛЬКО геометрию, без пина.
   *
   * Одна запись маршрута — один `geometry`, поэтому линия из нескольких
   * кусков требует нескольких маркеров, и каждый ставил пин. На превью
   * снятого трека (очередь треков в хабе) запись из трёх кусков давала пять
   * пинов подряд — они не значат ничего, а читаются как точки маршрута.
   *
   * Умолчание — прежнее поведение: пин рисуется. Флаг ставит тот, кто знает,
   * что его маркер — держатель линии, а не место.
   */
  geometryOnly?: boolean;
  /**
   * Плашка с текстом вместо пина — подпись на карте, не место: «≈ 7 ч ·
   * джип» посреди переезда между зонами плана (22.11). Не нажимается и в
   * кластер не уходит.
   */
  note?: string;
}

/**
 * Атрибуция тайлов Leaflet-подложки. Вынесена сюда (без импорта leaflet),
 * чтобы экран, показывающий её строкой вне карты (На маршруте, 24.09), брал
 * тот же текст, что и контрол, — второй копии нет.
 */
export const LEAFLET_ATTRIBUTION = '© OpenStreetMap | OpenTopoMap (CC-BY-SA)';
