/**
 * Поиск партнёров в админке «Операторы» — на настоящем PostgreSQL (16.10).
 *
 * Владелец: «где Камчатская рыбалка?» — поиск по «Камч» находил только
 * «Местечко Камчатка». Экран брал первые 100 партнёров (по дате заявки, затем
 * заведения) и искал только среди них, а партнёров больше сотни: давняя
 * карточка за сотней новых не находилась вовсе, и об обрезке экран молчал.
 *
 * Теперь ищет роут (`q`), и счёт `meta.total` идёт тем же условием. Здесь —
 * исполнение роута против базы с той же схемой, что на проде: старая карточка
 * за сотней новых на первой странице не видна, но находится по названию и по
 * почте контакта; `%` ищется буквально; страницы складываются ровно в итог.
 * Без KERNEL_PG_TEST_URL файл честно пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireAdmin: vi.fn(async () => ({ userId: 'admin-test', role: 'admin' })),
}));
// #3958: оператор вошёл владельцем кабинета (подменён только гард), сообщение
// администратору — подменённый отправитель: судится, сколько раз его позвали.
const signup = vi.hoisted(() => ({ partnerId: '', userId: '', notify: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/operators/team-access', async (orig) => {
  const real = await orig<typeof import('@/lib/operators/team-access')>();
  const owner = async () => ({ userId: signup.userId, role: 'operator', partnerId: signup.partnerId, access: { kind: 'owner', partnerId: signup.partnerId } });
  return { ...real, requireOperatorOwner: owner, requireOperatorTeam: owner };
});
vi.mock('@/lib/telegram/admin-notify', async (orig) => ({
  ...(await orig<typeof import('@/lib/telegram/admin-notify')>()),
  notifyAdminOperatorPending: (...a: unknown[]) => signup.notify(...(a as [])),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[admin-operators-search.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'admin_operators_search_test';
const OLD_ID = 'b2160000-0000-4000-8000-000000000001';
const OLD_NAME = 'Камчатская рыбалка (тест)';
const CONTACT_EMAIL = 'anatoly-search@fishingkam.test';
const NEWER = 110;

interface Row { id: string; company_name: string }
interface Body { success: boolean; data: Row[]; meta: { total: number; limit: number; offset: number } }

async function list(params: Record<string, string>): Promise<Body> {
  const { GET } = await import('@/app/api/admin/operators/route');
  const qs = new URLSearchParams(params).toString();
  const res = await GET(new NextRequest(`https://vedarai.ru/api/admin/operators?${qs}`));
  expect(res.status).toBe(200);
  return (await res.json()) as Body;
}

withPg('админка «Операторы»: поиск по всем партнёрам, а не по первой сотне (16.10)', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    // Давняя карточка: заявки нет, заведена год назад — в конце порядка.
    const { rows: [user] } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Анатолий (тест)', 'x', 'operator') RETURNING id`,
      [CONTACT_EMAIL],
    );
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, status, user_id, created_at, applied_at)
       VALUES ($1, $2, 'operator', '{}'::jsonb, 'test-kamfishing-search', TRUE, 'active', $3,
               NOW() - INTERVAL '400 days', NULL)`,
      [OLD_ID, OLD_NAME, user.id],
    );
    // Сотня с лишним новее — как гиды, заведённые позже.
    await pool.query(
      `INSERT INTO partners (name, category, contact, slug, is_public, status, created_at, applied_at)
       SELECT 'Гид ' || g || ' (тест поиска)', 'guide', '{}'::jsonb, 'test-search-guide-' || g, TRUE, 'active',
              NOW() - make_interval(mins => g), NULL
         FROM generate_series(1, $1::int) AS g`,
      [NEWER],
    );
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  it('первая сотня давнюю карточку не содержит — то, что видел владелец', async () => {
    const page = await list({ status: 'all', limit: '100' });
    expect(page.data).toHaveLength(100);
    expect(page.meta.total).toBeGreaterThan(100);
    expect(page.data.map((r) => r.id)).not.toContain(OLD_ID);
  });

  it('поиск находит её по названию, где бы она ни стояла в порядке', async () => {
    const found = await list({ status: 'all', limit: '100', q: 'камчатская рыб' });
    expect(found.data.map((r) => r.id)).toContain(OLD_ID);
    expect(found.meta.total).toBe(found.data.length);
    for (const r of found.data) expect(r.company_name.toLowerCase()).toContain('камчатская рыб');
  });

  it('и по почте контакта', async () => {
    const found = await list({ status: 'all', q: CONTACT_EMAIL });
    expect(found.data.map((r) => r.id)).toEqual([OLD_ID]);
    expect(found.meta.total).toBe(1);
  });

  it('поиск идёт внутри группы: давняя карточка без заявки — среди потенциальных', async () => {
    const potential = await list({ status: 'all', group: 'potential', limit: '100', q: 'камчатская рыб' });
    expect(potential.data.map((r) => r.id)).toContain(OLD_ID);
    expect(potential.meta.total).toBe(potential.data.length);
    const partners = await list({ status: 'all', group: 'partners', limit: '100', q: 'камчатская рыб' });
    expect(partners.data.map((r) => r.id)).not.toContain(OLD_ID);
    expect(partners.meta.total).toBe(partners.data.length);
  });

  it('% и _ ищутся буквально, а не как «всё подряд»', async () => {
    const percent = await list({ status: 'all', limit: '100', q: '%' });
    expect(percent.meta.total).toBe(0);
    expect(percent.data).toEqual([]);
    const underscore = await list({ status: 'all', limit: '100', q: '_' });
    expect(underscore.meta.total).toBe(0);
  });

  it('страницы складываются ровно в итог, давняя карточка — на одной из них', async () => {
    const first = await list({ status: 'all', limit: '100' });
    const ids = new Set(first.data.map((r) => r.id));
    for (let offset = 100; offset < first.meta.total; offset += 100) {
      const page = await list({ status: 'all', limit: '100', offset: String(offset) });
      for (const r of page.data) ids.add(r.id);
    }
    expect(ids.size).toBe(first.meta.total);
    expect(ids.has(OLD_ID)).toBe(true);
  });
});

/**
 * #3958: онбординг → «на проверку» → очередь администратора, на настоящей базе.
 * Журнал заявок — «вставь, если нет»: одна ждущая строка на компанию; сообщение
 * администратору — одно на переход (и второй раз — после отказа и повторной
 * подачи); в очереди видно число туров в черновике.
 */
withPg('онбординг оператора: журнал заявки, одно сообщение администратору, черновики в очереди (#3958)', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'operator_signup_queue_test');
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    // Пул приложения прошлая сцена закрыла — модули заново, пул на этой базе.
    vi.resetModules();
    const { rows: [user] } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('signup-op@test', 'Оператор (тест)', 'x', 'operator') RETURNING id`,
    );
    const { rows: [partner] } = await pool.query<{ id: string }>(
      `INSERT INTO partners (name, category, contact, slug, user_id, profile_status)
       VALUES ('Новая компания (тест)', 'operator', '{}'::jsonb, 'test-signup-op', $1, 'none') RETURNING id`,
      [user.id],
    );
    signup.userId = user.id;
    signup.partnerId = partner.id;
    signup.notify.mockClear();
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
  });

  const patch = async (body: unknown) => {
    const { PATCH } = await import('@/app/api/hub/operator/profile/route');
    return PATCH(new NextRequest('https://vedarai.ru/api/hub/operator/profile', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
  };
  const applications = async () => (await pool.query<{ status: string; company_name: string | null; user_id: string }>(
    `SELECT status, company_name, user_id::text AS user_id FROM operator_applications WHERE partner_id = $1 ORDER BY created_at`, [signup.partnerId],
  )).rows;
  const status = async () => (await pool.query<{ profile_status: string }>(
    `SELECT profile_status FROM partners WHERE id = $1`, [signup.partnerId])).rows[0]!.profile_status;

  it('завершение онбординга: «на проверке», одна строка журнала, одно сообщение; второе завершение — ни строки, ни сообщения', async () => {
    expect((await patch({ complete_onboarding: true })).status).toBe(200);
    expect((await patch({ complete_onboarding: true })).status).toBe(200);
    expect(await status()).toBe('pending');
    expect(await applications()).toEqual([{ status: 'pending', company_name: 'Новая компания (тест)', user_id: signup.userId }]);
    expect(signup.notify).toHaveBeenCalledTimes(1);
    expect(signup.notify).toHaveBeenCalledWith({ companyName: 'Новая компания (тест)', resubmitted: false });
  });

  it('отказ и повторная подача: та же строка снова ждёт, одно сообщение — «снова подал»', async () => {
    await pool.query(`UPDATE partners SET profile_status = 'rejected' WHERE id = $1`, [signup.partnerId]);
    await pool.query(`UPDATE operator_applications SET status = 'rejected' WHERE partner_id = $1`, [signup.partnerId]);
    const res = await patch({ submit_for_review: true });
    expect(res.status).toBe(200);
    expect(await status()).toBe('pending');
    expect((await applications()).map((a) => a.status)).toEqual(['pending']);
    // Счётчик подмен сбрасывается между проверками (настройка vitest): здесь —
    // ровно один вызов этой подачи.
    expect(signup.notify).toHaveBeenCalledTimes(1);
    expect(signup.notify).toHaveBeenCalledWith({ companyName: 'Новая компания (тест)', resubmitted: true });
  });

  it('в очереди у заявки — число туров в черновике: опубликованный и удалённый не в счёте', async () => {
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, base_price, is_published, is_active, activity_type, difficulty, deleted_at) VALUES
         ($1, 'Черновик один', 10000, FALSE, TRUE, 'hiking', 'easy', NULL),
         ($1, 'Черновик два', 10000, FALSE, TRUE, 'hiking', 'easy', NULL),
         ($1, 'На витрине', 10000, TRUE, TRUE, 'hiking', 'easy', NULL),
         ($1, 'Удалённый', 10000, FALSE, TRUE, 'hiking', 'easy', NOW())`,
      [signup.partnerId],
    );
    const body = await list({ status: 'pending', q: 'Новая компания' });
    const row = body.data.find((r) => r.id === signup.partnerId) as (Row & { draft_tours?: number }) | undefined;
    expect(row?.draft_tours).toBe(2);
  });
});

