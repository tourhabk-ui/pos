/**
 * Указатель мест под картой /map — все видимые места, по типам (14.10).
 *
 * Перепись sitemap 12 (14.10): у /map в серверном HTML 12 слов — сама карта
 * рисуется в браузере, и поисковику на странице под запрос «карта Камчатки»
 * читать было нечего. Здесь те же места, что на карте, списком: у каждого —
 * ссылка на карточку.
 *
 * Условие видимости — то же, что у sitemap (lib/seo/sitemap-entries): ссылка
 * ведёт только на адрес, который отвечает 200 и сам стоит в sitemap. Слитое
 * место отвечает 308 на основное — его в указателе нет.
 */
import { pool } from '@/lib/db-pool';
import { NOT_MERGED } from '@/lib/places/aliases';
import { OTHER_PLACES, placeGroupOf } from '@/lib/map/place-filter';
import { byPlaceName } from '@/lib/map/place-search';

export interface MapIndexPlace {
  name: string;
  href: string;
}

export interface MapIndexGroup {
  type: string;
  label: string;
  places: MapIndexPlace[];
}

export interface MapPlacesIndex {
  total: number;
  groups: MapIndexGroup[];
}

export interface MapIndexRow {
  ark_id: string;
  slug: string | null;
  name: string;
  location_type: string | null;
}

/** Группы — те же, что в фильтре карты (lib/map/place-filter): больше мест — выше, «Другие места» — в конце; внутри — по алфавиту имени без родового слова. */
export function groupPlaces(rows: readonly MapIndexRow[]): MapPlacesIndex {
  const byGroup = new Map<string, MapIndexGroup>();
  for (const r of rows) {
    const name = r.name.trim();
    if (!name) continue;
    const { id, label } = placeGroupOf(r.location_type);
    const group = byGroup.get(id) ?? { type: id, label, places: [] };
    group.places.push({ name, href: `/places/${r.slug ?? r.ark_id}` });
    byGroup.set(id, group);
  }
  const groups = [...byGroup.values()];
  for (const g of groups) g.places = byPlaceName(g.places, (p) => p.name);
  groups.sort((a, b) => {
    if ((a.type === OTHER_PLACES) !== (b.type === OTHER_PLACES)) return a.type === OTHER_PLACES ? 1 : -1;
    return b.places.length - a.places.length || a.label.localeCompare(b.label, 'ru');
  });
  return { total: groups.reduce((s, g) => s + g.places.length, 0), groups };
}

/** null — не смогли прочитать (§4.0): это не «мест нет», и отказ в логе. */
export async function loadMapPlacesIndex(): Promise<MapPlacesIndex | null> {
  try {
    const { rows } = await pool.query<MapIndexRow>(`
      SELECT ark_id, slug, name, location_type
      FROM places
      WHERE is_visible = TRUE
        AND ${NOT_MERGED('places')}
      LIMIT 2000
    `);
    return groupPlaces(rows);
  } catch (e) {
    console.error('[map] указатель мест не прочитан', {
      code: (e as { code?: string })?.code,
      message: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}
