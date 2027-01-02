import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { trailObservationZone, TRAIL_OBSERVATION_RADIUS_M, TRAIL_HAZARD_REPORT_TYPES } from '@/lib/safety/trail-observation-zones';
import { TRAIL_CONDITION_GROUPS, optionsOf } from '@/lib/safety/report-type-labels';
import { checkZone } from '@/lib/safety/geofence';
import { SIGHTING_WINDOW_MS } from '@/lib/safety/bear-sightings';

// 03.10: брод, завал, камнепад из наблюдений туристов — зонами геофенса.
const NOW = Date.parse('2026-10-03T08:00:00Z');

describe('зона из наблюдения о тропе', () => {
  const z = trailObservationZone({ id: '7', type: 'trail', lat: 53.2, lng: 158.8, text: 'Брод по пояс после дождя', hoursAgo: 5 }, NOW);

  it('слова туриста, возраст и отметка модерации', () => {
    expect(z.hazard).toBe('trail');
    expect(z.message).toContain('Брод по пояс после дождя');
    expect(z.message).toContain('5 ч назад');
    expect(z.message).toContain('прошло модерацию');
  });

  it('срок — от времени наблюдения, а не ответа', () => {
    expect(z.expiresAt).toBe(NOW - 5 * 3_600_000 + SIGHTING_WINDOW_MS);
  });

  it('пустой текст не подменяется выдумкой', () => {
    const e = trailObservationZone({ id: '8', type: 'rockfall', lat: 53.2, lng: 158.8, text: '  ', hoursAgo: 30 }, NOW);
    expect(e.message).toContain('Камнепад — отметка без описания');
  });

  it('предупреждает на подходе: за ~400 м — «рядом», дальше 450 м — молчит', () => {
    const dLat = (m: number) => m / 111_320;
    expect(checkZone(53.2 + dLat(400), 158.8, 10, z)?.state).toBe('near');
    expect(checkZone(53.2 + dLat(100), 158.8, 10, z)?.state).toBe('inside');
    expect(checkZone(53.2 + dLat(TRAIL_OBSERVATION_RADIUS_M * 1.6), 158.8, 10, z)).toBeNull();
  });
});

describe('отметки состояния пути (#5040)', () => {
  it('зону дают ровно опасные ступени снега, брода и дороги; «всё в порядке» — нет', () => {
    const hazardous = TRAIL_CONDITION_GROUPS.flatMap((g) => optionsOf(g).filter((o) => o.hazard).map((o) => o.value));
    const clear = TRAIL_CONDITION_GROUPS.flatMap((g) => optionsOf(g).filter((o) => !o.hazard).map((o) => o.value));
    const types = TRAIL_HAZARD_REPORT_TYPES as readonly string[];
    for (const t of hazardous) expect(types, t).toContain(t);
    for (const t of clear) expect(types, t).not.toContain(t);
  });

  it('«Брод: не перейти» без описания — название один раз и пометка «без описания»', () => {
    const z = trailObservationZone({ id: '9', type: 'ford_no', lat: 53.2, lng: 158.8, text: 'Брод: не перейти', hoursAgo: 2 }, NOW);
    expect(z.name).toBe('Брод: не перейти');
    expect(z.message.startsWith('Брод: не перейти — отметка без описания')).toBe(true);
  });

  it('с описанием — название и слова туриста', () => {
    const z = trailObservationZone({ id: '10', type: 'ford_knee', lat: 53.2, lng: 158.8, text: 'после дождя выше', hoursAgo: 2 }, NOW);
    expect(z.message).toContain('Брод: по колено: после дождя выше');
  });
});

describe('производитель подключён', () => {
  it('geofence-zones берёт одобренные свежие наблюдения о тропе', () => {
    const src = readFileSync('app/api/safety/geofence-zones/route.ts', 'utf8');
    expect(src).toMatch(/report_type = ANY\(\$2::text\[\]\)/);
    expect(src).toMatch(/AND \$\{FRESH_APPROVED_SQL\}[\s\S]*TRAIL_HAZARD_REPORT_TYPES/);
    expect(src).toMatch(/trailObservationZone\(/);
  });
});
