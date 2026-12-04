/**
 * Перепись «маршрут назван по вулкану — доходит ли запрет вулкана» (#4087).
 * Судит правило на данных: какой путь найден, где его нет, что «рядом» —
 * не путь, и что вулкан, не названный в названии, в перепись не попадает.
 */
import { describe, it, expect } from 'vitest';
import { routeVolcanoRows } from '@/lib/routes/route-volcano-census';

const MUTNOVSKY = { id: 'v-mut', name: 'Вулкан Мутновский', lat: 52.45, lng: 158.19 };
const GORELY = { id: 'v-gor', name: 'Вулкан Горелый', lat: 52.56, lng: 158.03 };
const route = (id: string, title: string, visible = true) =>
  ({ id, cardId: `card-${id}`, title, visible, lat: 52.5, lng: 158.2 });

describe('перепись маршрутов, названных по вулкану', () => {
  it('без пути запрета — reaches null, первым в списке; «рядом» отмечено, но путём не считается', () => {
    const rows = routeVolcanoRows(
      [route('r1', 'Скитур на Мутновский вулкан'), route('r2', 'Восхождение на Мутновский')],
      [MUTNOVSKY, GORELY],
      [
        { routeId: 'r1', placeId: 'v-mut', linkKind: 'nearby' },
        { routeId: 'r2', placeId: 'v-mut', linkKind: 'waypoint' },
      ],
      [],
      [],
    );
    expect(rows.map((r) => [r.title, r.volcano, r.reaches, r.nearby_link])).toEqual([
      ['Скитур на Мутновский вулкан', 'Вулкан Мутновский', null, true],
      ['Восхождение на Мутновский', 'Вулкан Мутновский', 'waypoint_volcano', false],
    ]);
    expect(rows[0]!.km).not.toBeNull();
  });

  it('путь через место, привязанное к вулкану, и привязка самого маршрута', () => {
    const rows = routeVolcanoRows(
      [route('r1', 'Каньон у Мутновского'), route('r2', 'Скитур на Мутновский вулкан')],
      [MUTNOVSKY],
      [{ routeId: 'r1', placeId: 'p-canyon', linkKind: 'unknown' }],
      [{ placeId: 'p-canyon', volcanoPlaceId: 'v-mut' }],
      [{ routeId: 'r2', volcanoPlaceId: 'v-mut' }],
    );
    const by = new Map(rows.map((r) => [r.route_id, r.reaches]));
    expect(by.get('r1')).toBe('waypoint_linked_place');
    expect(by.get('r2')).toBe('route_link');
  });

  it('вулкан не назван в названии — маршрута в переписи нет; привязка к другому вулкану — не путь', () => {
    const rows = routeVolcanoRows(
      [route('r1', 'Долина гейзеров'), route('r2', 'Пещеры вулкана Горелый')],
      [MUTNOVSKY, GORELY],
      [],
      [],
      [{ routeId: 'r2', volcanoPlaceId: 'v-mut' }],
    );
    expect(rows.map((r) => [r.route_id, r.volcano, r.reaches])).toEqual([['r2', 'Вулкан Горелый', null]]);
  });

  it('невидимые маршруты без пути — после видимых', () => {
    const rows = routeVolcanoRows(
      [route('r1', 'Мутновский (скрытый)', false), route('r2', 'Мутновский открытый')],
      [MUTNOVSKY], [], [], [],
    );
    expect(rows.map((r) => r.route_id)).toEqual(['r2', 'r1']);
  });
});
