/**
 * Когда на карточке тура показывать блок «Безопасность маршрута сегодня»
 * (ревью Эскиза PR #4319, 13.12.2026).
 *
 * Прежнее условие `fold.tone !== 'nodata' || fold.alerts.length > 0` прятало
 * блок, если тур не привязан к парку или статус неизвестен (`nodata`), а по
 * месту было действующее предупреждение без слов о закрытии (шторм, лавины,
 * пепел) или записан код вулкана KVERT: в `fold.alerts` попадают только
 * предупреждения под «запрет/закрыт/ограничен».
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildClosureRow, buildVolcanoRow, buildWarningRow, buildWeatherRow, safetyFoldSummary, shouldShowSafetyToday,
  type ParkAlertRow, type TourSafetyToday as Data, type VolcanoRow,
} from '@/lib/tours/tour-safety-today';

const NOW = Date.parse('2026-12-13T00:00:00Z');
const RS = '2026-12-12T23:30:00Z';

const noPlace = () => buildWarningRow(null, [], [], NOW);
const calmPlace = () => buildWarningRow({ active_alerts: [], rs_at: RS }, [], [], NOW);
const stormPlace = () => buildWarningRow(
  { active_alerts: ['Штормовое предупреждение: усиление ветра до 25 м/с', 'Лавинная опасность в горных районах'], rs_at: RS },
  [], [], NOW,
);
const volcano = (code: string): VolcanoRow => ({
  place_name: 'Авачинский', volcano_name: 'Авачинский', aviation_color_code: code,
  observed_at: '2026-12-12T20:00:00.000Z', source_url: null, source_name: null,
});
const unknownPark: ParkAlertRow = {
  park_slug: 'p', park_name: 'Природный парк «Налычево»', alert_type: 'park_status_unknown',
  title: 'Сведений о статусе нет', external_id: null, source_url: null, basis_title: null, basis_url: null,
  at_iso: '2026-12-12T00:00:00.000Z',
};

const data = (rows: Data['rows']): Data => ({ checkedAt: '2026-12-13T00:00:00.000Z', rows });

describe('shouldShowSafetyToday', () => {
  it('nodata (тур не привязан к парку) + предупреждение без слов о закрытии (шторм, лавины) → блок показан', () => {
    const d = data([stormPlace(), buildVolcanoRow([], NOW), buildWeatherRow(null, true)]);
    const fold = safetyFoldSummary(d);
    expect(fold.tone).toBe('nodata');
    expect(fold.alerts).toHaveLength(0); // прежнее условие давало бы false
    expect(stormPlace().tone).toBe('warning');
    expect(shouldShowSafetyToday(d)).toBe(true);
    expect(shouldShowSafetyToday(d, fold)).toBe(true);
  });

  it('nodata + пепловый выброс по месту без слов о закрытии → блок показан', () => {
    const d = data([buildWarningRow({ active_alerts: ['Пепловый выброс вулкана, пеплопад в районе'], rs_at: RS }, [], [], NOW), buildVolcanoRow([], NOW), buildWeatherRow(null, true)]);
    expect(safetyFoldSummary(d).tone).toBe('nodata');
    expect(shouldShowSafetyToday(d)).toBe(true);
  });

  it('nodata (статус парка не известен) + предупреждение без слов о закрытии → блок показан', () => {
    const d = data([buildClosureRow([unknownPark], null)!, stormPlace(), buildVolcanoRow([], NOW), buildWeatherRow(null, true)]);
    expect(safetyFoldSummary(d).tone).toBe('nodata');
    expect(shouldShowSafetyToday(d)).toBe(true);
  });

  it('nodata + записанный код вулкана KVERT → блок показан', () => {
    for (const code of ['green', 'yellow', 'orange', 'red']) {
      const d = data([noPlace(), buildVolcanoRow([volcano(code)], NOW), buildWeatherRow(null, true)]);
      expect(safetyFoldSummary(d).tone).toBe('nodata');
      expect(shouldShowSafetyToday(d), code).toBe(true);
    }
  });

  it('nodata без предупреждений, без warning/closed строк и без кода вулкана → блок скрыт (спокойная строка «Перед выездом»)', () => {
    const cases: Data[] = [
      data([noPlace(), buildVolcanoRow([], NOW), buildWeatherRow(null, true)]),
      data([calmPlace(), buildVolcanoRow([], NOW), buildWeatherRow(null, true)]),
      // «Код не присвоен» — не записанный код.
      data([calmPlace(), buildVolcanoRow([volcano('unassigned')], NOW), buildWeatherRow(null, true)]),
    ];
    for (const d of cases) {
      expect(safetyFoldSummary(d).tone).toBe('nodata');
      expect(shouldShowSafetyToday(d)).toBe(false);
    }
  });

  it('прежние случаи не сломаны: закрытие и спокойный прочитанный статус парка — блок показан', () => {
    const closed = buildClosureRow([{ ...unknownPark, alert_type: 'park_closure', title: 'Маршруты закрыты' }], null)!;
    const calm = buildClosureRow([{ ...unknownPark, alert_type: null, title: null }], '2026-12-13T00:00:00.000Z')!;
    expect(shouldShowSafetyToday(data([closed, noPlace(), buildVolcanoRow([], NOW), buildWeatherRow(null, true)]))).toBe(true);
    expect(shouldShowSafetyToday(data([calm, noPlace(), buildVolcanoRow([], NOW), buildWeatherRow(null, true)]))).toBe(true);
  });

  it('страница тура решает через shouldShowSafetyToday, а строка «Перед выездом» остаётся', () => {
    const page = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/page.tsx'), 'utf8');
    expect(page).toContain('shouldShowSafetyToday(safetyToday, safetyFold)');
    expect(page).toContain('safetyToday={showSafetyToday ? <TourSafetyToday data={safetyToday} /> : null}');
    const client = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/_TourDetailClient.tsx'), 'utf8');
    expect(client).toContain('data-testid="tour-pre-trip"');
  });
});
