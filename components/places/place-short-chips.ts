/**
 * Чипы «Коротко» на первом экране карточки места (PR 2).
 *
 * Не дублируем то, что уже стоит под названием (расстояние, высота, сложность,
 * до медпомощи — до трёх фактов в герое). Здесь — остальные короткие факты,
 * которые в данных есть: зона, рельеф, лимит, регистрация, короткий сезон,
 * записанные опасности. Нет данных — нет чипов и нет заголовка: заголовок
 * над пустотой обещал бы то, чего нет.
 *
 * «у нас не записано» в чип не ставим: это не факт о месте, а пробел в наших
 * данных; он уже назван в таблице «О месте», где у сложности и медпомощи
 * молчание читалось бы как хорошая новость.
 */
import { HAZARD_LABELS, DIFFICULTY_LABELS } from './types';
import { placeZoneLabel } from '@/lib/places/zone-labels';
import type { PlaceSafety } from './types';

const TERRAIN_LABELS: Record<string, string> = {
  mountain: 'Горы',
  thermal: 'Термальное поле',
  water: 'Водоём',
  forest: 'Лес',
};

export type ShortChip = { key: string; text: string };

export type ShortChipSource = {
  zone: string | null;
  safety: PlaceSafety;
  bestSeason?: string | null;
  /** Какие подписи герой уже вывел на первый экран — их в чипы не берём. */
  shownInHero?: ReadonlyArray<string>;
};

export function shortChipsFor(place: ShortChipSource): ShortChip[] {
  const shown = new Set(place.shownInHero ?? []);
  const chips: ShortChip[] = [];
  const safety = place.safety;

  const zone = placeZoneLabel(place.zone);
  if (zone) chips.push({ key: 'zone', text: zone });

  const terrain = safety.terrainType ? TERRAIN_LABELS[safety.terrainType] : null;
  if (terrain) chips.push({ key: 'terrain', text: terrain });

  if (safety.altitudeM != null && !shown.has('высота')) {
    chips.push({ key: 'altitude', text: `${safety.altitudeM.toLocaleString('ru-RU')} м` });
  }

  if (safety.difficultyLevel != null && !shown.has('сложность')) {
    const d = safety.difficultyLevel;
    const label = DIFFICULTY_LABELS[d];
    if (label) chips.push({ key: 'difficulty', text: label });
  }

  if (safety.nearestMedicalKm != null && !shown.has('до медпомощи')) {
    chips.push({ key: 'medical', text: `до медпомощи ${safety.nearestMedicalKm} км` });
  }

  if (safety.capacityPerDay != null) {
    chips.push({ key: 'capacity', text: `лимит ${safety.capacityPerDay} человек в сутки` });
  }

  if (safety.registrationRequired) {
    chips.push({ key: 'mchs', text: 'нужна регистрация в МЧС' });
  }

  const season = place.bestSeason?.trim() ?? '';
  // Сезон в чип — только короткая подпись, не абзац из «Что знать».
  if (season && season.length <= 40 && !/[\n\r]/.test(season)) {
    chips.push({ key: 'season', text: season });
  }

  for (const code of safety.hazardTypes) {
    const label = HAZARD_LABELS[code]?.label;
    if (label) chips.push({ key: `hazard:${code}`, text: label });
  }

  return chips;
}
