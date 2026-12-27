/**
 * Места, названные утверждённым маршрутом парка (#4566). Проход вызывается с
 * подставной базой: судится, какие места он находит по именам и что пишет.
 * Имена ниже — как на странице парка и в каталоге Ведара 25.12.
 */
import { describe, it, expect } from 'vitest';
import {
  bindApprovedRoutePlaces, APPROVED_ROUTE_NAMES_SQL, PLACES_FOR_BIND_SQL, WRITE_ROUTE_PLACES_SQL, type QueryFn,
} from '@/lib/parks/approved-route-places';

const PLACES = [
  { ark_id: 'a0000000-0000-4000-8000-000000000001', name: 'Озеро Галямаки' },
  { ark_id: 'a0000000-0000-4000-8000-000000000002', name: 'Гора Дыгерен-Оленгенде' },
  { ark_id: 'a0000000-0000-4000-8000-000000000003', name: 'Димшиканский кордон' },
  { ark_id: 'a0000000-0000-4000-8000-000000000004', name: 'Авачинский перевал' },
  { ark_id: 'a0000000-0000-4000-8000-000000000005', name: 'Вулкан Авачинский' },
  { ark_id: 'a0000000-0000-4000-8000-000000000006', name: 'Экструзия Верблюд' },
  { ark_id: 'a0000000-0000-4000-8000-000000000007', name: 'Озеро' },
  { ark_id: 'a0000000-0000-4000-8000-000000000008', name: 'Видовка на горе Верблюд' },
];

type Route = { id: string; park_slug: string; title: string; season: string; linked_titles: string[]; bound: string[] };

function db(routes: Route[]) {
  const writes: Array<{ id: string; arks: string[] }> = [];
  const query: QueryFn = async <T,>(sql: string, params: unknown[]) => {
    if (sql === APPROVED_ROUTE_NAMES_SQL) return { rows: routes as unknown as T[] };
    if (sql === PLACES_FOR_BIND_SQL) return { rows: PLACES as unknown as T[] };
    if (sql === WRITE_ROUTE_PLACES_SQL) {
      writes.push({ id: params[0] as string, arks: params[1] as string[] });
      return { rows: [{ id: params[0] }] as unknown as T[] };
    }
    throw new Error(`незнакомый запрос: ${sql.slice(0, 60)}`);
  };
  return { query, writes };
}

const route = (id: string, park: string, title: string, linked: string[] = [], bound: string[] = []): Route =>
  ({ id, park_slug: park, title, season: 'winter', linked_titles: linked, bound });

describe('связь утверждённого маршрута парка с местами', () => {
  it('место названо именем маршрута: «Озеро Галямаки», «Димшиканский кордон»', async () => {
    const { query, writes } = db([
      route('1', 'bystrinskiy', 'Озеро Галямаки'),
      route('2', 'bystrinskiy', 'Димшиканский кордон'),
    ]);
    const res = await bindApprovedRoutePlaces(query);
    expect(writes).toEqual([
      { id: '1', arks: [PLACES[0].ark_id] },
      { id: '2', arks: [PLACES[2].ark_id] },
    ]);
    expect(res).toMatchObject({ routes: 2, changed: 2, unbound: [] });
    expect(res.bound).toEqual(['bystrinskiy · Озеро Галямаки → Озеро Галямаки', 'bystrinskiy · Димшиканский кордон → Димшиканский кордон']);
  });

  it('парк пишет «Вулкан Дыгерен-Олегенде», каталог — «Гора Дыгерен-Оленгенде»: место находит имя сверенного маршрута', async () => {
    const alone = db([route('3', 'bystrinskiy', 'Вулкан Дыгерен-Олегенде')]);
    expect((await bindApprovedRoutePlaces(alone.query)).unbound).toEqual(['bystrinskiy · Вулкан Дыгерен-Олегенде']);
    expect(alone.writes).toEqual([]);

    const linked = db([route('3', 'bystrinskiy', 'Вулкан Дыгерен-Олегенде', ['Гора Дыгерен-Оленгенде'])]);
    await bindApprovedRoutePlaces(linked.query);
    expect(linked.writes).toEqual([{ id: '3', arks: [PLACES[1].ark_id] }]);
  });

  it('маршрут на перевал называет перевал и Верблюд, но не вулкан Авачинский и не место из одного общего слова', async () => {
    const { query, writes } = db([route('4', 'nalychevo', 'На Авачинский перевал и экструзию Верблюд: зимний на колёсной технике')]);
    await bindApprovedRoutePlaces(query);
    // Видовка на той же горе Верблюд — та же территория перевала (#4566).
    expect(writes).toEqual([{ id: '4', arks: [PLACES[3].ark_id, PLACES[5].ark_id, PLACES[7].ark_id] }]);
  });

  it('связь, записанная до правила территории без видовки, переписывается вместе с видовкой (#4566)', async () => {
    const stale = db([route('4', 'nalychevo', 'На Авачинский перевал и экструзию Верблюд', [], [PLACES[3].ark_id, PLACES[5].ark_id])]);
    expect(await bindApprovedRoutePlaces(stale.query)).toMatchObject({ changed: 1 });
    expect(stale.writes).toEqual([{ id: '4', arks: [PLACES[3].ark_id, PLACES[5].ark_id, PLACES[7].ark_id] }]);
  });

  it('записанная связь не переписывается; исчезнувшее место из неё убирается', async () => {
    const same = db([route('1', 'bystrinskiy', 'Озеро Галямаки', [], [PLACES[0].ark_id])]);
    expect(await bindApprovedRoutePlaces(same.query)).toMatchObject({ changed: 0 });
    expect(same.writes).toEqual([]);

    const gone = db([route('5', 'bystrinskiy', 'Каньон сноубордистов', [], [PLACES[0].ark_id])]);
    expect(await bindApprovedRoutePlaces(gone.query)).toMatchObject({ changed: 1, unbound: ['bystrinskiy · Каньон сноубордистов'] });
    expect(gone.writes).toEqual([{ id: '5', arks: [] }]);
  });

  it('справочник пуст — мест не читает и ничего не пишет', async () => {
    const { query, writes } = db([]);
    expect(await bindApprovedRoutePlaces(query)).toEqual({ routes: 0, changed: 0, bound: [], unbound: [] });
    expect(writes).toEqual([]);
  });
});
