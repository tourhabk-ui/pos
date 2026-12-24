/**
 * Место по ссылке на карту (`/map?place=…`, `lib/map/map-focus.ts`) на
 * настоящем PostgreSQL из миграций: id, ark_id и slug находят одно место;
 * скрытое, слитое и без координаты — «не найдено», точку «на глаз» карта не
 * ставит; id для листа места — в пространстве `/api/places/[id]` (ark_id).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { Pool } from 'pg';
import { createTestDatabase } from '../helpers/pg-schema';

// Настоящую модель тест не зовёт: проверяется только запрос к базе.
vi.mock('@/lib/ai/embeddings', () => ({ semanticSearch: async () => [] }));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

if (!PG_URL) {
  console.warn('[map-focus] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');
}

const TEST_DB = 'map_focus_test';
const ARK = '11111111-2222-4333-8444-555555555555';

withPg('место по ссылке на карту', () => {
  let pool: Pool;
  let loadMapFocus: typeof import('@/lib/map/map-focus').loadMapFocus;

  beforeAll(async () => {
    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new PgPool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    ({ loadMapFocus } = await import('@/lib/map/map-focus'));

    await pool.query('TRUNCATE route_waypoints, kamchatka_routes, places CASCADE');
    // Тип slug и name у колонок разный — явное приведение (урок 42P08).
    await pool.query(
      `INSERT INTO places (id, ark_id, slug, name, lat, lng, location_type, is_visible)
       VALUES ('place-mutnovsky', $1::uuid, 'mutnovsky', 'Вулкан Мутновский', 52.4497, 158.1956, 'volcano', true)`,
      [ARK],
    );
    await pool.query(
      `INSERT INTO places (id, ark_id, slug, name, lat, lng, location_type, is_visible)
       VALUES ('place-no-ark', NULL, 'no-ark', 'Озеро без ark', 53.1, 158.4, 'lake', true)`,
    );
    await pool.query(
      `INSERT INTO places (id, ark_id, slug, name, lat, lng, location_type, is_visible)
       VALUES ('place-hidden', gen_random_uuid(), 'hidden', 'Скрытое', 53.0, 158.0, 'lake', false)`,
    );
    await pool.query(
      `INSERT INTO places (id, ark_id, slug, name, lat, lng, location_type, is_visible, merged_into_id)
       VALUES ('place-merged', gen_random_uuid(), 'merged', 'Слитое', 53.0, 158.0, 'lake', true, gen_random_uuid())`,
    );
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('по slug, id и ark_id — одно и то же место с записанной координатой; id — ark_id', async () => {
    for (const ref of ['mutnovsky', 'place-mutnovsky', ARK]) {
      expect(await loadMapFocus(ref)).toEqual({
        state: 'place',
        place: { id: ARK, title: 'Вулкан Мутновский', locationType: 'volcano', lat: 52.4497, lng: 158.1956 },
      });
    }
  });

  it('без ark_id — id места, тот, что принимает /api/places/[id]', async () => {
    const r = await loadMapFocus('no-ark');
    expect(r).toMatchObject({ state: 'place', place: { id: 'place-no-ark', locationType: 'lake' } });
  });

  it('скрытое, слитое и неизвестное — «не найдено»', async () => {
    for (const ref of ['hidden', 'merged', 'net-takogo']) expect(await loadMapFocus(ref)).toEqual({ state: 'not_found' });
  });

  it('маршрут по id — его точка; скрытый и неизвестный — «не найдено»', async () => {
    const { loadMapRouteFocus } = await import('@/lib/map/map-focus');
    const { rows } = await pool.query<{ id: string; is_visible: boolean }>(
      `INSERT INTO kamchatka_routes (category, title, lat, lng, is_visible)
       VALUES ('volcano', 'Вулкан Горелый', 52.5588, 158.0369, true), ('volcano', 'Скрытый', 52, 158, false)
       RETURNING id::text, is_visible`,
    );
    const open = rows.find((r) => r.is_visible)!.id;
    expect(await loadMapRouteFocus(open)).toEqual({ state: 'route', route: { id: open, title: 'Вулкан Горелый', lat: 52.5588, lng: 158.0369 } });
    // Поиск маршрутов отдаёт ark_id, когда он есть, — ссылка на карту должна открыться и с ним.
    const ark = '11111111-2222-4333-8444-555555555555';
    await pool.query('UPDATE kamchatka_routes SET ark_id = $1 WHERE id::text = $2', [ark, open]);
    expect((await loadMapRouteFocus(ark)).state).toBe('route');
    for (const id of [rows.find((r) => !r.is_visible)!.id, '00000000-0000-4000-8000-000000000000']) {
      expect(await loadMapRouteFocus(id)).toEqual({ state: 'not_found', of: 'route' });
    }
  });

  it('поиск маршрутов исполняется и отдаёт длину и сложность общими правилами', async () => {
    await pool.query(`INSERT INTO kamchatka_routes (category, title, lat, lng, is_visible, distance_km, difficulty)
       VALUES ('volcano', 'Поисковый маршрут', 52.5, 158, true, 6.1, 'medium')`);
    const { GET } = await import('@/app/api/routes/search/route');
    const { NextRequest } = await import('next/server');
    const res = await GET(new NextRequest(`http://x/api/routes/search?q=${encodeURIComponent('поисковый')}`));
    const body = await res.json() as { failed?: boolean; routes: Array<{ title: string; brief: unknown }> };
    expect(body.failed).toBeUndefined();
    expect(body.routes[0]).toMatchObject({ title: 'Поисковый маршрут', brief: { distanceKm: 6.1, difficulty: 'medium' } });
  });

  // 24.12: до этого дня искалась только вся строка подряд. Слова обязаны
  // сойтись ВСЕ и в одном имени: на «Дикие озерки» нельзя отдавать трек
  // «Зеленовские озерки» (владелец 07.09).
  describe('выбор маршрута по словам запроса (routePickMatch)', () => {
    async function pick(q: string): Promise<string[]> {
      const { GET } = await import('@/app/api/routes/search/route');
      const { NextRequest } = await import('next/server');
      const res = await GET(new NextRequest(`http://x/api/routes/search?q=${encodeURIComponent(q)}`));
      const body = await res.json() as { failed?: boolean; routes: Array<{ title: string }> };
      expect(body.failed, `запрос «${q}» не исполнился`).toBeUndefined();
      return body.routes.map((r) => r.title);
    }

    async function addRoute(title: string, points: Array<[string, string]> = []): Promise<void> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, is_visible) VALUES ('trekking', $1, true) RETURNING id::text`, [title]);
      for (const [i, [place, kind]] of points.entries()) {
        await pool.query(
          'INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, $3, $4)',
          [rows[0]!.id, place, i, kind]);
      }
    }

    beforeAll(async () => {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, location_type, is_visible) VALUES
           ('pick-wild', 'Дикие озерки', 52.9, 158.1, 'lake', true),
           ('pick-a', 'Дикий ручей', 52.9, 158.1, 'river', true),
           ('pick-b', 'Тёплые озерки', 52.9, 158.1, 'lake', true)`);
      await addRoute('Горный массив Вачкажец');
      await addRoute('Зеленовские озерки', [['pick-wild', 'nearby']]);
      await addRoute('Прогулка к воде', [['pick-wild', 'waypoint']]);
      await addRoute('Обход двух мест', [['pick-a', 'waypoint'], ['pick-b', 'waypoint']]);
      await addRoute('Подъём в ёлках');
      await addRoute('Гора Замок');
      await addRoute('Город Замок');
      await addRoute('Зимовье Вадима и Конева');
      await addRoute('Тропа у Дикого мыса к Лисьему ручью');
      await addRoute('Река Быстрая');
      await addRoute('Рекомендуемый Быстринский переход');
      await addRoute('А вокруг Вачкажца, массив горный');
    });

    it('другой порядок, падеж и слово «маршрут» не мешают найти', async () => {
      for (const q of ['Вачкажец массив', 'маршрут на Вачкажец', 'горного массива Вачкажца', 'к горному массиву', 'Вачкажец']) {
        expect(await pick(q), q).toContain('Горный массив Вачкажец');
      }
    });

    it('вся строка в названии — выше, чем те же слова вразброс', async () => {
      expect(await pick('горный массив Вачкажец')).toEqual(['Горный массив Вачкажец', 'А вокруг Вачкажца, массив горный']);
    });

    it('«озерки Дикие» — только маршрут через это место: ни соседний, ни из слов двух точек', async () => {
      expect(await pick('озерки Дикие')).toEqual(['Прогулка к воде']);
    });

    it('короткие слова — в любом падеже, но не внутри чужого слова (ревью #4559)', async () => {
      for (const q of ['к горе Замок', 'горой Замок', 'Замок гора']) expect(await pick(q), q).toEqual(['Гора Замок']);
      for (const q of ['Быстрая река', 'по реке Быстрой', 'bystraya river']) expect(await pick(q), q).toEqual(['Река Быстрая']);
    });

    it('короткое слово стоит в косвенном падеже в самом названии', async () => {
      for (const q of ['ручей тропа', 'на ручье тропа', 'ручьями тропа', 'дикий мыс', 'дикими мысами тропа']) {
        expect(await pick(q), q).toEqual(['Тропа у Дикого мыса к Лисьему ручью']);
      }
    });

    it('имя, похожее на корень с окончанием, находится и в косвенном падеже', async () => {
      for (const q of ['Вадим зимовье', 'Конев зимовье']) expect(await pick(q), q).toEqual(['Зимовье Вадима и Конева']);
    });

    it('последнее слово можно не дописать — поля ищут по мере набора', async () => {
      for (const q of ['массив Ва', 'массив Вач', 'массив Вачка', 'горный Вач']) expect(await pick(q), q).toContain('Горный массив Вачкажец');
    });

    it('«ё» и «е» — одна буква', async () => {
      expect(await pick('елках подъем')).toEqual(['Подъём в ёлках']);
    });

    it('«%» — буква, а не «всё подряд»; одно слово «маршрут» каталог не вываливает', async () => {
      expect(await pick('%')).toEqual([]);
      expect(await pick('маршрут на')).toEqual([]);
    });
  });

  it('место без координаты — «не найдено»: точку на глаз не ставим', async () => {
    // Колонки координат у прода NOT NULL по CLAUDE.md, у тестовой схемы — нет:
    // правило в запросе, а не в надежде на ограничение.
    const nullable = await pool.query<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'places' AND column_name = 'lat'`,
    );
    if (nullable.rows[0]?.is_nullable === 'YES') {
      await pool.query(
        `INSERT INTO places (id, ark_id, slug, name, lat, lng, location_type, is_visible)
         VALUES ('place-nocoord', gen_random_uuid(), 'nocoord', 'Без координаты', NULL, NULL, 'lake', true)`,
      );
      expect(await loadMapFocus('nocoord')).toEqual({ state: 'not_found' });
    } else {
      expect(nullable.rows[0]?.is_nullable).toBe('NO');
    }
  });
});
