/**
 * Брифинг похода на настоящем PostgreSQL (проверка пишущих маршрутов 02.12,
 * lib/preparation/briefing-compose).
 *
 * Мок ответил бы на любой SQL. Здесь сервер решает то, чего мок решить не
 * может:
 *  - выполняются ли запросы вообще: чтение ссылки соединяет три таблицы и
 *    приводит номер ссылки к uuid, запись берёт название и территорию
 *    маршрута колонками, которых раньше не спрашивала;
 *  - в каком виде база отдаёт дату выхода и время создания ссылки — из них
 *    собирается то, что видит контакт;
 *  - что остаётся от ссылки, когда маршрут скрыт, переименован или удалён.
 *
 * Правило вызовом с подменённой базой — tests/unit/briefing-share-server-snapshot.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[briefing-share.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'briefing_share_test';
/** Чужой текст, которому на странице не место. */
const SPAM = 'Срочно позвоните по номеру 8-900-000-00-00 для подтверждения';

withPg('брифинг похода на настоящем PostgreSQL', () => {
  let pool: import('pg').Pool;
  let write: typeof import('@/app/api/preparation/share/route');
  let read: typeof import('@/app/api/preparation/share/[token]/route');

  let ipSeq = 0;
  /** Свой адрес у каждого запроса: предел ссылок с адреса здесь не судится. */
  const freshIp = (): string => `10.4.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

  async function newRoute(over: { title?: string; parkName?: string | null; visible?: boolean; arkId?: string | null } = {}): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO kamchatka_routes (category, title, park_name, is_visible, ark_id)
       VALUES ('hiking', $1, $2, $3, $4::uuid) RETURNING id::text AS id`,
      [over.title ?? `Авачинский перевал ${randomUUID().slice(0, 8)}`, over.parkName ?? null, over.visible ?? true, over.arkId ?? null],
    );
    return rows[0]!.id;
  }

  const titleOf = async (routeId: string): Promise<string> =>
    (await pool.query<{ title: string }>('SELECT title FROM kamchatka_routes WHERE id = $1::uuid', [routeId])).rows[0]!.title;

  function body(routeId: string, over: { snapshot?: Record<string, unknown> } & Record<string, unknown> = {}) {
    const { snapshot, ...rest } = over;
    return {
      routeId,
      returnBy: '2026-09-14T06:00:00.000Z',
      answers: { duration: 'day', party: 'group' },
      snapshot: {
        routeTitle: 'название с устройства', routeVersion: 1, routeGrade: 'Трек', waypointsCount: 7,
        departureAt: null, returnBy: '2026-09-14T18:00', duration: 'day', party: 'group',
        packReadiness: 'ready', preparedDomains: 3, totalDomains: 7,
        openActions: ['План по воде'], takenAt: '2020-01-01T00:00:00.000Z',
        ...snapshot,
      },
      ...rest,
    };
  }

  async function share(payload: unknown) {
    const res = await write.POST(new NextRequest('http://localhost/api/preparation/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': freshIp() },
      body: JSON.stringify(payload),
    }));
    return { status: res.status, body: await res.json() as { success: boolean; error?: string; data?: { token: string; path: string; expiresAt: string } } };
  }

  async function open(token: string) {
    const res = await read.GET(new NextRequest(`http://localhost/api/preparation/share/${token}`), { params: Promise.resolve({ token }) });
    return {
      status: res.status,
      body: await res.json() as { success: boolean; error?: string; reason?: string; data?: { snapshot: Record<string, unknown>; sharedAt: string; expiresAt: string } },
    };
  }

  /** Ссылка прежней формы: снимок записан в базу как его прислало устройство. */
  async function oldLink(routeId: string, snapshot: Record<string, unknown>, plan: { duration?: string | null; party?: string | null; departure?: string | null } = {}): Promise<string> {
    const planId = (await pool.query<{ id: string }>(
      `INSERT INTO trip_preparation_plans (route_id, route_version, departure_at, duration_type, party_size)
       VALUES ($1::uuid, 4, $2::date, $3, $4) RETURNING id::text AS id`,
      [routeId, plan.departure ?? null, plan.duration ?? null, plan.party ?? null],
    )).rows[0]!.id;
    return (await pool.query<{ token: string }>(
      `INSERT INTO trip_preparation_shares (plan_id, snapshot, scope, expires_at)
       VALUES ($1::uuid, $2::jsonb, 'briefing', NOW() + INTERVAL '5 days') RETURNING token::text AS token`,
      [planId, JSON.stringify(snapshot)],
    )).rows[0]!.token;
  }

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    write = await import('@/app/api/preparation/share/route');
    read = await import('@/app/api/preparation/share/[token]/route');
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('ссылка создаётся и читается: название — из записи маршрута, в базе нет текста устройства', async () => {
    const routeId = await newRoute({ parkName: 'Природный парк «Налычево»' });
    const title = await titleOf(routeId);
    const created = await share(body(routeId, {
      departureAt: '2026-09-14',
      snapshot: { routeTitle: SPAM, openActions: [SPAM, 'План по воде', 'Согласование: Природный парк «Налычево»'] },
    }));
    expect(created.status).toBe(200);
    const token = created.body.data!.token;
    expect(created.body.data!.path).toBe(`/briefing/${token}`);

    const stored = await pool.query<{ snapshot: Record<string, unknown>; text: string }>(
      'SELECT snapshot, snapshot::text AS text FROM trip_preparation_shares WHERE token = $1::uuid', [token],
    );
    expect(stored.rows[0]!.text).not.toContain('8-900');
    expect(stored.rows[0]!.snapshot.routeTitle).toBe(title);

    const opened = await open(token);
    expect(opened.status).toBe(200);
    const { snapshot, sharedAt } = opened.body.data!;
    expect(snapshot).toMatchObject({
      routeTitle: title, routeVersion: 1, routeGrade: 'Трек', waypointsCount: 7,
      departureAt: '2026-09-14', returnBy: '2026-09-14T06:00:00.000Z', duration: 'day', party: 'group',
      packReadiness: 'ready', preparedDomains: 3, totalDomains: 7,
      openActions: ['План по воде', 'Согласование: Природный парк «Налычево»'],
    });
    // Время снимка — время создания ссылки по часам базы, а не то, что назвало устройство.
    expect(snapshot.takenAt).toBe(new Date(sharedAt).toISOString());
    expect(Math.abs(Date.parse(String(snapshot.takenAt)) - Date.now())).toBeLessThan(60_000);
  });

  it('план записан с редакцией маршрута из базы и проверенными ответами', async () => {
    const routeId = await newRoute();
    await pool.query('UPDATE kamchatka_routes SET route_version = 5 WHERE id = $1::uuid', [routeId]);
    const created = await share(body(routeId, { routeVersion: 99, departureAt: '2026-09-14', snapshot: { routeVersion: 77 } }));
    expect(created.status).toBe(200);
    const plan = await pool.query(
      `SELECT p.route_version, p.departure_at::text AS departure_at, p.duration_type, p.party_size
         FROM trip_preparation_plans p JOIN trip_preparation_shares s ON s.plan_id = p.id
        WHERE s.token = $1::uuid`, [created.body.data!.token],
    );
    expect(plan.rows[0]).toEqual({ route_version: 5, departure_at: '2026-09-14', duration_type: 'day', party_size: 'group' });
    expect((await open(created.body.data!.token)).body.data!.snapshot.routeVersion).toBe(5);
  });

  it('номер маршрута из каталога (ark_id) находит тот же маршрут', async () => {
    const arkId = randomUUID();
    const routeId = await newRoute({ arkId });
    const created = await share(body(arkId));
    expect(created.status).toBe(200);
    expect((await open(created.body.data!.token)).body.data!.snapshot.routeTitle).toBe(await titleOf(routeId));
  });

  it('скрытый маршрут и маршрут, которого нет, — 404, в базу ничего не пишется', async () => {
    const hidden = await newRoute({ visible: false });
    const before = (await pool.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM trip_preparation_plans')).rows[0]!.n;
    expect((await share(body(hidden))).status).toBe(404);
    expect((await share(body(randomUUID()))).status).toBe(404);
    expect((await pool.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM trip_preparation_plans')).rows[0]!.n).toBe(before);
  });

  it('ссылка, созданная до правки: чужой текст из базы на страницу не идёт, время без пояса — камчатское', async () => {
    const routeId = await newRoute();
    const token = await oldLink(routeId, {
      routeTitle: SPAM, routeVersion: 99, routeGrade: SPAM, waypointsCount: 4,
      departureAt: 'когда-нибудь', returnBy: '2026-09-14T18:00', duration: 'я'.repeat(50_000), party: 'толпа',
      packReadiness: 'partial', preparedDomains: 2, totalDomains: 7,
      openActions: [SPAM, 'Сохранить полевой пакет'], takenAt: 'вчера',
    }, { duration: 'overnight', party: 'solo', departure: '2026-09-13' });

    const opened = await open(token);
    expect(opened.status).toBe(200);
    expect(opened.body.data!.snapshot).toEqual({
      routeTitle: await titleOf(routeId), routeVersion: 4, routeGrade: 'Линия не проверена', waypointsCount: 4,
      departureAt: '2026-09-13', returnBy: '2026-09-14T06:00:00.000Z', duration: 'overnight', party: 'solo',
      packReadiness: 'partial', preparedDomains: 2, totalDomains: 7,
      openActions: ['Сохранить полевой пакет'],
      takenAt: new Date(opened.body.data!.sharedAt).toISOString(),
    });
    expect(JSON.stringify(opened.body)).not.toContain('8-900');
    expect(JSON.stringify(opened.body).length).toBeLessThan(2000);
  });

  it('номер ссылки заглавными буквами — та же ссылка; не номер — 400', async () => {
    const created = await share(body(await newRoute()));
    const token = created.body.data!.token;
    expect((await open(token.toUpperCase())).status).toBe(200);
    expect((await open('-'.repeat(36))).status).toBe(400);
    expect((await open(randomUUID())).status).toBe(404);
  });

  it('отозванная и просроченная ссылки отвечают 410 с разными причинами', async () => {
    const routeId = await newRoute();
    const revoked = (await share(body(routeId))).body.data!.token;
    await pool.query('UPDATE trip_preparation_shares SET revoked_at = NOW() WHERE token = $1::uuid', [revoked]);
    expect((await open(revoked)).body).toMatchObject({ success: false, reason: 'revoked' });

    const expired = (await share(body(routeId))).body.data!.token;
    await pool.query(`UPDATE trip_preparation_shares SET expires_at = NOW() - INTERVAL '1 minute' WHERE token = $1::uuid`, [expired]);
    const res = await open(expired);
    expect(res.status).toBe(410);
    expect(res.body.reason).toBe('expired');
  });

  it('маршрут переименовали или скрыли после создания ссылки — брифинг жив и называет маршрут так, как он записан сейчас', async () => {
    const routeId = await newRoute();
    const token = (await share(body(routeId))).body.data!.token;
    await pool.query(`UPDATE kamchatka_routes SET title = 'Перевал Авачинский (новое имя)', is_visible = FALSE WHERE id = $1::uuid`, [routeId]);
    const opened = await open(token);
    expect(opened.status).toBe(200);
    expect(opened.body.data!.snapshot.routeTitle).toBe('Перевал Авачинский (новое имя)');
  });

  it('маршрут удалён — ссылки больше нет: 404, а не сбой', async () => {
    const routeId = await newRoute();
    const token = (await share(body(routeId))).body.data!.token;
    await pool.query('DELETE FROM kamchatka_routes WHERE id = $1::uuid', [routeId]);
    expect((await open(token)).status).toBe(404);
  });
});
