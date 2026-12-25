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
import { ROUTE_TOUR_COUNTS_SQL } from '@/lib/routes/route-tour-counts';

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
      { description: '', difficulty: 'extreme' },
      { description: 'Только на вертолёте', difficulty: 'easy' },
    ];
    const counts = routePartyCounts(items);
    expect(counts.selfGuided).toBe(2);
    expect(counts.kids).toBe(2);
    expect(items.filter((it) => routeMatchesParty(it, { selfGuided: false, kids: true, access: [] }))).toHaveLength(2);
  });
});

describe('#4592 плашка цены маршрута', () => {
  it('считает туры по записанным связям и витрине', () => {
    expect(ROUTE_TOUR_COUNTS_SQL).toContain('operator_tours');
    expect(ROUTE_TOUR_COUNTS_SQL).toContain('route_waypoints');
    expect(ROUTE_TOUR_COUNTS_SQL).not.toContain('max_participants');
  });
});
