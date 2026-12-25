/**
 * lib/routes/route-facts-grid.ts — факты карточки маршрута сеткой 2×2
 * (редизайн /routes/[slug] по макету Эскиза v2, слово владельца 12.12).
 *
 * Только записанное: пустой ячейки и «не указано» нет. Нечётное число
 * ячеек — последняя на всю ширину (длинный сезон паспорта не сжимается в
 * половину экрана 360 px). Размера группы здесь нет (правило 07.11).
 */
import { seasonLabel } from '@/lib/routes/season-label';
import { difficultyCode, difficultyIfNotContradicted } from '@/lib/routes/difficulty-scale';
import { difficultyLabel } from '@/lib/tours/labels';
import { shownElevationGainM } from '@/lib/routes/elevation-gain-display';

export interface RouteFactInput {
  distanceKm: number | null;
  distanceNote?: string | null;
  /** Длительность уже словами («1 день», «6 ч») или null. */
  durationText: string | null;
  difficulty: string | null;
  elevationGainM: number | null;
  season: string | null;
}

export interface RouteFactCell {
  key: 'distance' | 'duration' | 'difficulty' | 'gain' | 'season';
  label: string;
  value: string;
  /** Код сложности — для цвета; у прочих ячеек null. */
  difficultyCode: string | null;
  /** Ячейка на всю ширину сетки. */
  wide: boolean;
}

export function routeFactCells(r: RouteFactInput): RouteFactCell[] {
  const cells: RouteFactCell[] = [];
  const km = r.distanceKm != null && r.distanceKm > 0 ? r.distanceKm : null;
  if (km != null) {
    const note = r.distanceNote?.trim();
    cells.push({
      key: 'distance', label: 'Длина',
      value: `${km.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км${note ? ` ${note}` : ''}`,
      difficultyCode: null, wide: false,
    });
  }
  if (r.durationText) {
    cells.push({ key: 'duration', label: 'Длительность', value: r.durationText, difficultyCode: null, wide: false });
  }
  const shown = difficultyIfNotContradicted(r.difficulty, km, r.elevationGainM);
  if (shown) {
    const code = difficultyCode(shown);
    const value = difficultyLabel(code ?? shown, true);
    if (value) cells.push({ key: 'difficulty', label: 'Сложность', value, difficultyCode: code, wide: false });
  }
  const gainShown = shownElevationGainM(r.elevationGainM);
  if (gainShown != null) {
    cells.push({
      key: 'gain', label: 'Набор высоты',
      value: `+${Math.round(gainShown).toLocaleString('ru-RU')} м`,
      difficultyCode: null, wide: false,
    });
  }
  const season = seasonLabel(r.season);
  if (season) cells.push({ key: 'season', label: 'Сезон', value: season, difficultyCode: null, wide: false });
  if (cells.length % 2 === 1) cells[cells.length - 1] = { ...cells[cells.length - 1], wide: true };
  return cells;
}
