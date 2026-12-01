/**
 * #3961, шаг 4: квоты кабинета оператора до одобрения профиля.
 *
 * Судит поведением, без базы и без хранилища:
 *   - предел туров и счёт загрузок — на подменённом клиенте, который отвечает
 *     ровно на SQL модуля (сам SQL — на PostgreSQL,
 *     tests/integration/cabinet-quotas.pg.test.ts);
 *   - ворота загрузки: кому считать, отказ доступа, 429 словами;
 *   - форма тура и CSV-импорт отвечают словами предела, а не 500;
 *   - агент оператора не создаёт черновик сверх предела.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  ACCOUNT_UPLOADS_PER_DAY, PROFILE_STATUS_SQL, TOUR_QUOTA_COUNT_SQL, TOUR_QUOTA_LOCK_SQL, TOURS_BEFORE_APPROVAL,
  UPLOAD_QUOTA_LOCK_SQL, UPLOAD_QUOTA_TAKE_SQL, UPLOAD_QUOTA_USED_SQL, UPLOADS_PER_DAY,
  TourQuotaReached, assertTourQuota, takeUploadOn, uploadQuotaRefusal,
} from '@/lib/operators/cabinet-quotas';

function fakeClient(state: { status?: string; tours?: number }) {
  const uploads = new Map<string, number>();
  const sqls: string[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      sqls.push(sql);
      if (sql === TOUR_QUOTA_LOCK_SQL || sql === UPLOAD_QUOTA_LOCK_SQL) return { rows: [], rowCount: 1 };
      if (sql === PROFILE_STATUS_SQL) return { rows: state.status === undefined ? [] : [{ profile_status: state.status }], rowCount: 1 };
      if (sql === TOUR_QUOTA_COUNT_SQL) return { rows: [{ n: state.tours ?? 0 }], rowCount: 1 };
      if (sql === UPLOAD_QUOTA_USED_SQL) {
        const n = uploads.get(`${params[0]}|${params[1]}`);
        return { rows: n === undefined ? [] : [{ n }], rowCount: n === undefined ? 0 : 1 };
      }
      if (sql === UPLOAD_QUOTA_TAKE_SQL) {
        const k = `${params[0]}|${params[1]}`;
        uploads.set(k, (uploads.get(k) ?? 0) + Number(params[2]));
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`неожиданный SQL: ${sql}`);
    }),
  };
  return { client, sqls, uploads };
}

describe('предел туров до одобрения профиля', () => {
  it('не одобрен: девятый и десятый проходят, одиннадцатый — отказ словами', async () => {
    expect(TOURS_BEFORE_APPROVAL).toBe(10);
    for (const status of ['pending', 'none', 'rejected', undefined]) {
      await expect(assertTourQuota(fakeClient({ status, tours: 9 }).client, 'p')).resolves.toBeUndefined();
      const err = await assertTourQuota(fakeClient({ status, tours: 10 }).client, 'p').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(TourQuotaReached);
      expect((err as Error).message).toMatch(/^Пока профиль не одобрен, можно завести не больше 10 туров/);
    }
  });

  it('одобрен — предела нет, туры не считаются', async () => {
    const { client, sqls } = fakeClient({ status: 'approved', tours: 500 });
    await expect(assertTourQuota(client, 'p')).resolves.toBeUndefined();
    expect(sqls).toEqual([TOUR_QUOTA_LOCK_SQL, PROFILE_STATUS_SQL]);
  });

  it('блокировка по компании берётся первой', async () => {
    const { client, sqls } = fakeClient({ status: 'pending', tours: 0 });
    await assertTourQuota(client, 'p-7');
    expect(sqls).toEqual([TOUR_QUOTA_LOCK_SQL, PROFILE_STATUS_SQL, TOUR_QUOTA_COUNT_SQL]);
    expect(client.query.mock.calls[0]![1]).toEqual(['p-7']);
  });
});

const P = { kind: 'partner', id: '00000000-0000-4000-8000-0000000000aa' } as const;
const U = { kind: 'user', id: '00000000-0000-4000-8000-0000000000bb' } as const;

describe('предел загрузок снимков за сутки', () => {
  it('компания до одобрения — 30, после — 300, аккаунт без компании — 30; отказ не засчитан; новые сутки — заново', async () => {
    expect(UPLOADS_PER_DAY).toEqual({ approved: 300, notApproved: 30 });
    expect(ACCOUNT_UPLOADS_PER_DAY).toBe(30);
    const pending = fakeClient({ status: 'pending' });
    const out = [];
    for (let i = 0; i < 32; i++) out.push(await takeUploadOn(pending.client, P, 1, '2026-12-01'));
    expect(out.filter((o) => o.ok)).toHaveLength(30);
    expect(out[30]).toEqual({ ok: false, reason: 'daily_limit', limit: 30, scope: 'company_pending' });
    expect(pending.uploads.get(`2026-12-01|partner:${P.id}`)).toBe(30);
    expect((await takeUploadOn(pending.client, P, 1, '2026-12-02')).ok).toBe(true);

    const approved = fakeClient({ status: 'approved' });
    let ok = 0;
    for (let i = 0; i < 301; i++) if ((await takeUploadOn(approved.client, P, 1, '2026-12-01')).ok) ok++;
    expect(ok).toBe(300);

    const account = fakeClient({});
    for (let i = 0; i < 30; i++) expect((await takeUploadOn(account.client, U, 1, '2026-12-01')).ok).toBe(true);
    expect(await takeUploadOn(account.client, U, 1, '2026-12-01')).toEqual({ ok: false, reason: 'daily_limit', limit: 30, scope: 'account' });
    // Аккаунт без компании статус профиля не спрашивает.
    expect(account.sqls).not.toContain(PROFILE_STATUS_SQL);
  });

  it('пачка файлов считается целиком: не влезает вся — не засчитан ни один', async () => {
    const { client, uploads } = fakeClient({});
    expect(await takeUploadOn(client, U, 28, '2026-12-01')).toEqual({ ok: true, used: 28, limit: 30 });
    expect(await takeUploadOn(client, U, 5, '2026-12-01')).toMatchObject({ ok: false, reason: 'daily_limit' });
    expect(uploads.get(`2026-12-01|user:${U.id}`)).toBe(28);
    expect(await takeUploadOn(client, U, 2, '2026-12-01')).toEqual({ ok: true, used: 30, limit: 30 });
  });

  it('слова отказа: компания до и после одобрения и аккаунт — разные; «не смогли проверить» — 503', () => {
    expect(uploadQuotaRefusal({ ok: false, reason: 'daily_limit', limit: 30, scope: 'company_pending' }))
      .toEqual({ status: 429, error: expect.stringMatching(/^Пока профиль не одобрен, можно загружать 30 снимков в сутки/) });
    expect(uploadQuotaRefusal({ ok: false, reason: 'daily_limit', limit: 300, scope: 'company_approved' }).error)
      .toMatch(/^Предел компании — 300 снимков в сутки/);
    expect(uploadQuotaRefusal({ ok: false, reason: 'daily_limit', limit: 30, scope: 'account' }).error)
      .toMatch(/^Предел аккаунта — 30 снимков в сутки/);
    const failed = uploadQuotaRefusal({ ok: false, reason: 'check_failed' });
    expect(failed.status).toBe(503);
    expect(failed.error).not.toMatch(/исчерпан/);
  });
});

// ── Входы ───────────────────────────────────────────────────────────────────

const h = vi.hoisted(() => ({
  access: { kind: 'owner', partnerId: 'p-1' } as unknown,
  guide: 'g-1' as string | null,
  upload: { ok: true, used: 1, limit: 30 } as unknown,
}));

describe('ворота загрузки снимка', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.doMock('@/lib/operators/team-access', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/lib/operators/team-access')>()),
      operatorAccess: vi.fn(async () => h.access),
    }));
    vi.doMock('@/lib/auth/guide-helpers', () => ({ getGuidePartnerId: vi.fn(async () => h.guide) }));
    vi.doMock('@/lib/database', () => ({ transaction: vi.fn(async () => h.upload) }));
    h.access = { kind: 'owner', partnerId: 'p-1' };
    h.guide = 'g-1';
    h.upload = { ok: true, used: 1, limit: 30 };
  });
  afterEach(() => {
    for (const m of ['@/lib/operators/team-access', '@/lib/auth/guide-helpers', '@/lib/database']) vi.doUnmock(m);
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('на кого считать: оператор — компания, гид — карточка гида, без компании и прочие роли — аккаунт; администратор — вне счёта', async () => {
    const { uploadSubjectFor } = await import('@/lib/operators/cabinet-quotas');
    expect(await uploadSubjectFor({ userId: 'u', role: 'operator' })).toEqual({ kind: 'partner', id: 'p-1' });
    h.access = { kind: 'manager', partnerId: 'p-2', memberId: 'm', perms: {} };
    expect(await uploadSubjectFor({ userId: 'u', role: 'operator' })).toEqual({ kind: 'partner', id: 'p-2' });
    h.access = { kind: 'none', reason: 'no_profile' };
    expect(await uploadSubjectFor({ userId: 'u', role: 'operator' })).toEqual({ kind: 'user', id: 'u' });
    h.access = { kind: 'unavailable', reason: 'db' };
    expect(await uploadSubjectFor({ userId: 'u', role: 'operator' })).toBe('unavailable');
    expect(await uploadSubjectFor({ userId: 'u', role: 'guide' })).toEqual({ kind: 'partner', id: 'g-1' });
    h.guide = null;
    expect(await uploadSubjectFor({ userId: 'u', role: 'guide' })).toEqual({ kind: 'user', id: 'u' });
    for (const role of ['tourist', 'stay', 'agent', 'transfer']) {
      expect(await uploadSubjectFor({ userId: 'u', role })).toEqual({ kind: 'user', id: 'u' });
    }
    expect(await uploadSubjectFor({ userId: 'u', role: 'admin' })).toBe('exempt');
  });

  it('гид считается всегда (проверка безопасности #4027): предел — 429 словами', async () => {
    const { uploadGate } = await import('@/lib/operators/cabinet-quotas');
    const db = await import('@/lib/database');
    h.upload = { ok: false, reason: 'daily_limit', limit: 30, scope: 'company_pending' };
    const res = await uploadGate({ userId: 'u', role: 'guide' });
    expect(res!.status).toBe(429);
    expect((await res!.json()).error).toMatch(/30 снимков в сутки/);
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('администратор — без счёта; место есть — null; кабинет не проверен — 503 без счёта', async () => {
    const { uploadGate } = await import('@/lib/operators/cabinet-quotas');
    const db = await import('@/lib/database');
    expect(await uploadGate({ userId: 'u', role: 'admin' })).toBeNull();
    expect(db.transaction).not.toHaveBeenCalled();
    expect(await uploadGate({ userId: 'u', role: 'tourist' }, 3)).toBeNull();
    expect(db.transaction).toHaveBeenCalledTimes(1);
    h.access = { kind: 'unavailable', reason: 'db' };
    const res = await uploadGate({ userId: 'u', role: 'operator' });
    expect(res!.status).toBe(503);
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('база отказала при счёте — 503 «не удалось проверить», а не загрузка', async () => {
    const db = await import('@/lib/database');
    vi.mocked(db.transaction).mockRejectedValueOnce(Object.assign(new Error('нет таблицы'), { code: '42P01' }));
    const { uploadGate } = await import('@/lib/operators/cabinet-quotas');
    const res = await uploadGate({ userId: 'u', role: 'operator' });
    expect(res!.status).toBe(503);
    expect(console.error).toHaveBeenCalledWith('[cabinet-quotas] предел загрузок не проверен', '42P01');
  });
});

describe('форма тура, CSV-импорт и агент при исчерпанном пределе туров', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.doMock('@/lib/auth/middleware', () => {
      const who = vi.fn(async () => ({ userId: '00000000-0000-4000-8000-000000000001', role: 'operator' }));
      return { requireOperator: who, requireRole: who, requireAuth: who };
    });
    vi.doMock('@/lib/auth/guide-helpers', () => ({ getGuidePartnerId: vi.fn(async () => 'g-1') }));
    vi.doMock('@/lib/auth/operator-helpers', () => ({ getOperatorPartnerId: vi.fn(async () => 'p-1') }));
    vi.doMock('@/lib/operators/team-access', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/lib/operators/team-access')>()),
      requireTeamPermission: vi.fn(async () => null),
      operatorAccess: vi.fn(async () => ({ kind: 'owner', partnerId: 'p-1' })),
    }));
    vi.doMock('@/lib/db/column-types', () => ({ getColumnTypes: vi.fn(async () => new Map()), valueForColumn: (v: unknown) => v }));
    // Транзакция с клиентом, у которого профиль на проверке и уже 10 туров.
    vi.doMock('@/lib/database', () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      transaction: vi.fn(async (fn: (c: unknown) => unknown) => fn(fakeClient({ status: 'pending', tours: 10 }).client)),
    }));
  });
  afterEach(() => {
    for (const m of ['@/lib/auth/middleware', '@/lib/auth/operator-helpers', '@/lib/operators/team-access',
      '@/lib/db/column-types', '@/lib/database', '@/lib/agents/kernel', '@/lib/auth/guide-helpers']) vi.doUnmock(m);
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('форма тура: 429 и слова предела, а не 500', async () => {
    const { POST } = await import('@/app/api/hub/operator/tours/route');
    const res = await POST(new NextRequest('http://localhost/api/hub/operator/tours', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Вулкан Горелый — восхождение', location_type: 'volcano', activity_type: 'trekking', location_name: 'Вулкан Горелый', base_price: 15000, max_participants: 8 }),
    }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/^Пока профиль не одобрен, можно завести/);
  });

  it('CSV-импорт: первая же строка упирается в предел — все строки названы «не создан», без 200 запросов', async () => {
    const { POST } = await import('@/app/api/hub/operator/tours/import/route');
    const db = await import('@/lib/database');
    const header = 'title,activity_type,location_type,location_name,latitude,longitude,base_price,max_participants';
    const lines = Array.from({ length: 5 }, (_, i) => `Вулкан Горелый ${i + 1},trekking,volcano,Вулкан Горелый,52.56,158.03,15000,8`);
    const form = new FormData();
    form.append('file', new File([[header, ...lines].join('\n')], 'tours.csv', { type: 'text/csv' }));
    const res = await POST(new NextRequest('http://localhost/api/hub/operator/tours/import', { method: 'POST', body: form }));
    const body = await res.json();
    expect(body.summary).toMatchObject({ total: 5, created: 0, failed: 5 });
    expect(body.results.map((r: { reason: string }) => r.reason)).toEqual(Array(5).fill(expect.stringMatching(/^не создан: Пока профиль не одобрен/)));
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('свои туры гида: 429 и слова предела, а не «тур не создан — попробуйте позже» (проверка безопасности #4027)', async () => {
    const { POST } = await import('@/app/api/guide/own/tours/route');
    const res = await POST(new NextRequest('http://localhost/api/guide/own/tours', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Прогулка к водопаду', base_price: 5000, price_unit: 'per_person', max_participants: 6, description: 'Короткая прогулка к водопаду' }),
    }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/^Пока профиль не одобрен, можно завести не больше 10 туров/);
  });

  it('агент оператора: черновик сверх предела не создаётся, отказ словами предела', async () => {
    vi.doMock('@/lib/agents/kernel', () => ({
      hashInput: () => 'h',
      // Как ядро: исключение эффекта — ok:false с его сообщением.
      executeGovernedAction: vi.fn(async (input: { execute: () => Promise<unknown> }) => {
        try { return { ok: true, result: await input.execute() }; }
        catch (err) { return { ok: false, reason: (err as Error).message }; }
      }),
    }));
    const inserts: string[] = [];
    const db = await import('@/lib/database');
    vi.mocked(db.transaction).mockImplementation(async (fn: (c: never) => unknown) => {
      const { client } = fakeClient({ status: 'pending', tours: 10 });
      const q = client.query;
      return fn({ query: vi.fn(async (sql: string, p?: unknown[]) => { if (/INSERT INTO operator_tours/.test(sql)) inserts.push(sql); return q(sql, p); }) } as never);
    });
    const { OperatorAgency } = await import('@/lib/agents/agencies/operator-agency');
    const ctx = {
      user: { userId: '00000000-0000-4000-8000-000000000001', role: 'operator' },
      task: {}, platform: { routesCount: 0, activeOperators: 0, toursCount: 0 },
      execution: { agentName: 't', startedAt: new Date() },
    } as unknown as Parameters<InstanceType<typeof OperatorAgency>['createTour']>[0];
    const r = await new OperatorAgency().createTour(ctx, 'создай тур Халактырский пляж');
    expect(r.response).toMatch(/Пока профиль не одобрен, можно завести не больше 10 туров/);
    expect(inserts).toEqual([]);
  });
});
