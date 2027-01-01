/**
 * Фильтр мест на своей карте (владелец 06.09, /map: «нет точек мест» —
 * фильтр-чипсы над картой выбирали категорию, а VedarMap рисовала
 * vedar-places целиком, никак не реагируя). Сторож держит:
 *   - applyPlacesFilter находит слои по подстроке 'vedar-place' — так
 *     захватываются и круг (vedar-places<ns>), и подпись
 *     (vedar-place-labels<ns>), у обоих родов разный хвост id;
 *   - фильтр применяется сразу при смене пропа И когда сосед подкладывает
 *     свой слой мест (иначе выбор фильтра «слетал» бы при переезде камеры);
 *   - /map передаёt в VedarMap ровно то, что выбрано в activeFilter,
 *     кроме activity:* (у слоя нет такого поля).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isFilteredPlaceLayer, PLACE_HOVER_LAYER } from '@/lib/map/place-clusters';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf-8');
const MAP = read('components/shared/VedarMap.tsx');

describe('applyPlacesFilter — VedarMap', () => {
  it('отбор — слоям мест своего района и соседей; кольцу под курсором — нет', () => {
    expect(['vedar-places', 'vedar-places-dots', 'vedar-places-k12', 'vedar-place-labels-k12'].every(isFilteredPlaceLayer)).toBe(true);
    expect([PLACE_HOVER_LAYER, 'vedar-route', 'vedar-cluster-dots'].some(isFilteredPlaceLayer)).toBe(false);
  });

  it('ставит слою выражение отбора, обзорные точки в режиме «с маршрутом» выключает', () => {
    // Само выражение судит map-list-and-points вычислением MapLibre.
    expect(MAP).toMatch(/map\.setFilter\(l\.id, \(isDots && onRoute \? \['boolean', false\] : expr\) as never\)/);
  });

  it('применяется отдельным эффектом на смену placesFilter', () => {
    expect(MAP).toMatch(/useEffect\(\(\) => \{\s*const map = mapRef\.current;\s*if \(!map \|\| !ready\) return;\s*applyPlacesFilter\(map, placesFilter, placesOnly\);\s*\}, \[ready, placesFilter, placesOnly\]\)/);
  });

  it('применяется и когда сосед подкладывает свой слой мест', () => {
    const at = MAP.indexOf('map.addLayer(layer as never');
    const block = MAP.slice(at, MAP.indexOf('} catch (err) {', at));
    expect(block).toContain('applyPlacesFilter(map, placesFilterRef.current, placesOnlyRef.current)');
  });
});
