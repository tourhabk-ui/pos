import { describe, expect, it } from 'vitest';
import { shownElevationGainM } from '@/lib/routes/elevation-gain-display';
import { routeCardFacts } from '@/components/routes/RoutePathCard';
import { routeFactCells } from '@/lib/routes/route-facts-grid';
import {
  isRouteKidsFriendly,
  isRouteSelfGuided,
  parseRoutePartyFilter,
  routeMatchesParty,
  routePartyCounts,
} from '@/lib/search/routes-party';
import { isPlaceKidsFriendly } from '@/lib/search/places-facets';

describe('#4592 выброс набора высоты 16 142 м', () => {
  it('16 142 м не показывается, обычные значения остаются', () => {
    expect(shownElevationGainM(16142)).toBeNull();
    expect(shownElevationGainM(8398)).toBe(8398);
    expect(shownElevationGainM(791)).toBe(791);
    expect(shownElevationGainM(null)).toBeNull();
    expect(shownElevationGainM(0)).toBeNull();
  });

  it('карточка списка не пишет 16 142 м', () => {
    const facts = routeCardFacts({ distanceKm: 274.5, distanceNote: null, elevationGainM: 16142, durationHours: null, durationDays: null });
    expect(facts.map((f) => f.text).join(' ')).not.toMatch(/16\s?142/);
    expect(facts.some((f) => f.key === 'km')).toBe(true);
  });

  it('сетка фактов маршрута не пишет 16 142 м, сложность не трогает', () => {
    const cells = routeFactCells({ distanceKm: 274.5, distanceNote: null, durationText: null, difficulty: 'extreme', elevationGainM: 16142, season: null });
    expect(cells.some((c) => c.key === 'gain')).toBe(false);
    expect(cells.some((c) => c.key === 'difficulty')).toBe(true);
    const ok = routeFactCells({ distanceKm: 12.2, distanceNote: null, durationText: null, difficulty: 'medium', elevationGainM: 791, season: null });
    expect(ok.find((c) => c.key === 'gain')?.value).toContain('791');
  });
});

describe('#4592 «Кто и как едет» на /routes', () => {
  it('разбирает адрес и отбрасывает verified_only и чужие значения', () => {
    const f = parseRoutePartyFilter(new URLSearchParams('self_guided=1&kids=1&access=walk,verified_only,car&verified_only=1'));
    expect(f).toEqual({ selfGuided: true, kids: true, access: ['walk', 'car'] });
  });

  it('«Сам, без тура» — маршрут, кроме закрытого и «только с гидом»', () => {
    expect(isRouteSelfGuided({ description: 'Тропа вдоль реки', difficulty: 'medium' })).toBe(true);
    expect(isRouteSelfGuided({ description: 'Посещение только с гидом', difficulty: 'easy' })).toBe(false);
    expect(isRouteSelfGuided({ description: '', isOpen: false })).toBe(false);
  });

  it('«С детьми» — лёгкий маршрут без запретов, не сложный', () => {
    expect(isRouteKidsFriendly({ description: '', difficulty: 'easy' })).toBe(true);
    expect(isRouteKidsFriendly({ description: '', difficulty: 'hard' })).toBe(false);
    expect(isRouteKidsFriendly({ description: 'Маршрут без детей', difficulty: 'easy' })).toBe(false);
  });

  it('отбор и счётчики', () => {
    const items = [
      { description: 'Пешком по тропе', difficulty: 'easy' },
      { description: 'Траверс хребта', difficulty: 'extreme' },
      { description: 'Только на вертолёте', difficulty: 'easy' },
    ];
    const counts = routePartyCounts(items);
    expect(counts.selfGuided).toBe(1);
    expect(counts.kids).toBe(2);
    expect(items.filter((it) => routeMatchesParty(it, { selfGuided: false, kids: true, access: [] }))).toHaveLength(2);
  });
});

describe('ошибки отбора «Кто и как едет» (25.12)', () => {
  it('«Сам, без тура»: экстремальный, 4–6 категория и маршрут без описания — нет', () => {
    const d = 'Поход по северу Камчатки';
    expect(isRouteSelfGuided({ description: d, difficulty: 'extreme' })).toBe(false);
    expect(isRouteSelfGuided({ title: 'Пешеходный поход 5 категории по северу Камчатки', description: d, difficulty: null })).toBe(false);
    expect(isRouteSelfGuided({ description: 'Маршрут категории сложности 4', difficulty: 'hard' })).toBe(false);
    expect(isRouteSelfGuided({ description: null, difficulty: 'easy' })).toBe(false);
    expect(isRouteSelfGuided({ description: 'Тропа 1 категории, 15 км', difficulty: 'hard' })).toBe(true);
  });

  it('категория 4–6 узнаётся в любой записи, другие числа — не категория', () => {
    const open = (description: string) => isRouteSelfGuided({ description, difficulty: 'hard' });
    for (const t of ['Поход 5 категории', 'Поход 5-й категории', 'Поход 5Б категории сложности', 'Поход V категории', 'Поход IV к.с.', 'Поход 4 к.с.', 'Поход 5 к/с', 'Поход пятой категории', 'Категория сложности: 6', 'Категория сложности VI', 'к.с. 5', 'Поход категории 3–4', 'Поход 3–4 категории', 'Категория III-IV']) expect([t, open(t)]).toEqual([t, false]);
    for (const t of ['Поход 1 категории', 'Поход III категории', 'Поход 2Б к.с.', 'Поход категории 1–2', 'Машина категории 4х4', 'Тропа 14 км, 5 км к сопке', 'Прошли 15 категорий камней']) expect([t, open(t)]).toEqual([t, true]);
  });

  it('«С детьми»: «увидеть» и «сидеть» — не слова о детях, у маршрута и у места', () => {
    const kids = (description: string) => [
      isRouteKidsFriendly({ description, difficulty: 'medium' }),
      isPlaceKidsFriendly({ description, difficulty: 'medium', accessInfo: null, isOpen: true, zone: null, locationType: 'volcano' }),
    ];
    for (const t of ['С гребня можно увидеть кратер', 'Можно посидеть у костра', 'Медведица с детёнышами']) expect(kids(t)).toEqual([false, false]);
    for (const t of ['Дети справятся', 'Подходит для детей', 'Можно с детьми', 'Для всей семьи', 'Ребёнок от 6 лет', 'Семейный маршрут']) expect(kids(t)).toEqual([true, true]);
  });
});
