/**
 * Границы охраняемых территорий на карте (#5038): где начинается заповедник,
 * нужен ли туда пропуск и где его берут.
 *
 * Контуры — OpenStreetMap, упрощённые (scripts/oopt-map-layer.ts), файл
 * `public/map-data/protected-areas.json`; он лежит в прекэше воркера, и без
 * сети границы видны. Контур OSM нарисован людьми: граница на экране —
 * ориентир, а не межевой знак, и карточка говорит это словами.
 *
 * Что написать о посещении, решает не этот файл, а общее правило
 * `permitRuleFor` (lib/safety/park-permit) — то же, что на карточке маршрута.
 * Здесь только связка «контур OSM — страница парка». Контур без записи
 * показывается со своим именем из OSM и словами «условия не записаны» (§4.0).
 */
import { containingAreas, geometryArea, type AreaGeometry } from '@/lib/geo/point-in-area';
import { permitRuleFor } from '@/lib/safety/park-permit';

export const PROTECTED_AREAS_URL = '/map-data/protected-areas.json';

export interface ProtectedAreaFeature {
  type: 'Feature';
  properties: { osm: string; name: string | null };
  geometry: AreaGeometry;
}

export interface ProtectedAreasData {
  type: 'FeatureCollection';
  /** Дата выгрузки OpenStreetMap, ГГГГ-ММ-ДД. */
  asOf: string;
  features: ProtectedAreaFeature[];
}

interface AreaRecord {
  title: string;
  /** Страница территории на Ведаре: `/park/<slug>`. */
  slug: string | null;
  /** Условия посещения, когда общее правило их не называет; источник — страница парка. */
  visit?: string;
  /** Контур OSM неполный: чего в нём нет. */
  partial?: string;
}

/** Коротко, для карточки на карте; полностью — на странице парка (те же правила park-permit). */
const KRONOKI_VISIT = 'Вход — по заявке и разрешению Кроноцкого заповедника.';
const FEDERAL_VISIT = 'Посещение сейчас ограничено: национальный парк ещё не начал приём посетителей.';
const KGBU_VISIT = 'Посещение — по разрешению природного парка «Вулканы Камчатки».';

/** Контур OSM → территория. Ключ — объект OSM, как его печатает выгрузка. */
export const AREA_RECORDS: Readonly<Record<string, AreaRecord>> = {
  'relation 2800189': { title: 'Кроноцкий заповедник', slug: 'kronotsky' },
  'relation 5615010': { title: 'Южно-Камчатский федеральный заказник', slug: 'yuzhno-kamchatsky-zakaznik' },
  'relation 5576455': { title: 'Корякский заповедник', slug: null },
  'relation 5576397': {
    title: 'Национальный парк «Командорские острова»',
    slug: 'komandorskiy',
    visit: 'Вход — по разрешению отдела охраны парка в Никольском. Для поездки на Медный и выхода в море нужен ещё пограничный пропуск.',
  },
  'relation 21624151': { title: 'Национальный парк «Вулканы Камчатки» — «Ключевской»', slug: 'klyuchevskoy' },
  'relation 21624150': {
    title: 'Национальный парк «Вулканы Камчатки» — «Южно-Камчатский»',
    slug: 'yuzhno-kamchatsky',
    partial: 'Отмечена только северная часть парка: Ходутка и Ксудач тоже в нём.',
  },
  'relation 3978019': {
    title: 'Природный парк «Налычево»',
    slug: 'nalychevo',
    visit: `${KGBU_VISIT} На Авачинском перевале посещение свободное.`,
  },
  'relation 21624152': { title: 'Природный парк «Быстринский»', slug: 'bystrinskiy', visit: KGBU_VISIT },
  'way 1445902160': { title: 'Природный парк «Вилючинский»', slug: 'vilyuchinsky', visit: KGBU_VISIT },
};

/** Чего на слое нет — словами в меню «Слои»: пустое место там не значит «пропуск не нужен». */
export const AREAS_GAPS_RU =
  'Границы примерные. Не отмечены юг парка «Южно-Камчатский», заказник «Река Коль» и памятники природы.';

export interface ProtectedAreaInfo {
  osm: string;
  title: string;
  visit: string;
  href: string | null;
  partial: string | null;
}

export const VISIT_NOT_RECORDED = 'Условия посещения у нас не записаны. Уточните их у охраны территории до выезда.';

/** Что показать о территории. */
export function protectedAreaInfo(osm: string, osmName: string | null): ProtectedAreaInfo {
  const rec = AREA_RECORDS[osm];
  const title = rec?.title ?? osmName ?? 'Охраняемая территория';
  const href = rec?.slug ? `/park/${rec.slug}` : null;
  const partial = rec?.partial ?? null;
  if (rec?.visit) return { osm, title, visit: rec.visit, href, partial };
  const rule = permitRuleFor({ title, parkName: title });
  const visit = rule.kind === 'kronoki' ? KRONOKI_VISIT
    : rule.kind === 'park' && rule.federal ? FEDERAL_VISIT
      : VISIT_NOT_RECORDED;
  return { osm, title, visit, href, partial };
}

/** Самая тесная территория, внутри которой лежит точка; вне всех — null. */
export function protectedAreaAt(data: ProtectedAreasData, lng: number, lat: number): ProtectedAreaInfo | null {
  const areas = data.features.map((f) => ({ geometry: f.geometry, info: f.properties }));
  const hit = containingAreas(lng, lat, areas)[0];
  return hit ? protectedAreaInfo(hit.osm, hit.name) : null;
}

/** Ответ файла — границы? Чужой JSON слоем не рисуется. */
export function isProtectedAreas(x: unknown): x is ProtectedAreasData {
  const d = x as Partial<ProtectedAreasData> | null;
  return d?.type === 'FeatureCollection' && typeof d.asOf === 'string' && Array.isArray(d.features) && d.features.length > 0
    && d.features.every((f) => typeof f?.properties?.osm === 'string' && geometryArea(f.geometry) > 0);
}
