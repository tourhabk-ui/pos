/**
 * Регистрация на настоящем PostgreSQL: POST /api/auth/register.
 *
 * Повод: 20.10 регистрация туриста на проде отвечала 500 «Ошибка
 * регистрации». Мок пула на любой SQL отвечает `{rows: []}` и такой отказ не
 * поймает — здесь INSERT пользователя, партнёрского профиля и строки сессии
 * исполняются на схеме baseline прода + всех миграций.
 *
 * Здесь же — заявка на подключение со страницы /partner (POST
 * /api/partner-applications): вторая дверь, через которую партнёр приходит
 * сам. Предел заявок к одной компании стоит условием в самом запросе, и
 * держит ли он одновременные заявки, решает сервер.
 *
 * Запуск ТРЕБУЕТ базы: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db.
 * Без неё файл пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

// Уведомление о заявке уходит в MAX; здесь судится только запись.
const pdAlert = vi.hoisted(() => ({ sent: [] as unknown[] }));
vi.mock('@/lib/notifications/pd-alert', () => ({
  sendPdAlert: async (params: unknown) => { pdAlert.sent.push(params); return { channel: 'max', delivered: true, reason: '' }; },
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[register.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'register_test';
let ipSeq = 10;

withPg('регистрация на настоящем PostgreSQL', () => {
  let POST: (req: import('next/server').NextRequest) => Promise<Response>;
  let pool: import('pg').Pool;
  let NextRequest: typeof import('next/server').NextRequest;

  beforeAll(async () => {
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    process.env.DATABASE_URL = dbUrl;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'register-pg-test-secret-0123456789abcdef';
    ({ NextRequest } = await import('next/server'));
    ({ POST } = await import('@/app/api/auth/register/route'));
    ({ pool } = await import('@/lib/database'));
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => {});
  });

  function req(body: Record<string, unknown>) {
    ipSeq += 1;
    return new NextRequest('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ipSeq}` },
      body: JSON.stringify(body),
    });
  }

  const base = { password: 'Vt-test-Passw0rd!', name: 'Тест Турист', pd_consent: true };

  it('турист с «+» в адресе регистрируется: 201, пользователь и сессия в базе', async () => {
    const res = await POST(req({ ...base, email: 'flo+tourist@example.com' }));
    const json = await res.json();
    expect(res.status, JSON.stringify(json)).toBe(201);
    expect(json.user.role).toBe('tourist');
    const u = await pool.query('SELECT id, role FROM users WHERE email = $1', ['flo+tourist@example.com']);
    expect(u.rows).toHaveLength(1);
    const s = await pool.query('SELECT 1 FROM user_sessions WHERE user_id = $1', [u.rows[0].id]);
    expect(s.rows).toHaveLength(1);
  });

  it('туристу без ролей в форме — тоже 201', async () => {
    const res = await POST(req({ ...base, email: 'plain.tourist@example.com', role: 'tourist' }));
    expect(res.status).toBe(201);
  });

  /**
   * Роль со страницы роли (план готовности 23.11, этап 3a): `/guides/join`,
   * `/stays/join`, `/transfers/join` и `/car-rental/join` ведут на общую форму с выбранной ролью,
   * а форма шлёт её сюда. Регистрация обязана завести карточку партнёра
   * нужной категории, не поставить её на витрину и привести человека в его
   * кабинет.
   */
  it.each([
    ['guide', '/hub/guide'],
    ['stay', '/hub/stay'],
    ['transfer', '/hub/carrier'],
    ['cars', '/hub/carrier/rental'],
  ])('роль %s: партнёр своей категории, не на витрине, кабинет %s', async (role, hub) => {
    const email = `join.${role}@example.com`;
    // Партнёр — сторона оферты: без отметки он не заводится (этап 5 плана готовности, 23.11).
    const res = await POST(req({ ...base, name: `Тест ${role}`, email, role, roles: [role], offer_accepted: true }));
    const json = await res.json();
    expect(res.status, JSON.stringify(json)).toBe(201);
    expect(json.user.role).toBe(role);
    const { ROLE_HUB } = await import('@/lib/auth/role-routes');
    expect(ROLE_HUB[json.user.role as string]).toBe(hub);

    const p = await pool.query<{ category: string; is_public: boolean | null; is_test: boolean; profile_status: string }>(
      `SELECT p.category, p.is_public, p.is_test, p.profile_status
         FROM partners p JOIN users u ON u.id = p.user_id WHERE u.email = $1`,
      [email],
    );
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0].category).toBe(role);
    // Новая карточка туристу не видна: на витрину её ставит администратор.
    expect(p.rows[0].is_public).not.toBe(true);
    expect(p.rows[0].is_test).toBe(false);
    expect(p.rows[0].profile_status).toBe('none');
    const { publicPartnerSql } = await import('@/lib/partners/test-profile');
    const shown = await pool.query(
      `SELECT 1 FROM partners p JOIN users u ON u.id = p.user_id WHERE u.email = $1 AND ${publicPartnerSql('p')}`,
      [email],
    );
    expect(shown.rowCount).toBe(0);
  });

  describe('оферта для партнёров: отметка и журнал акцепта (1508)', () => {
    const journal = async (email: string) => (await pool.query<{
      offer_version: string; source: string; ip: string | null; category: string; has_user: boolean; accepted_at: Date;
    }>(
      `SELECT a.offer_version, a.source, a.ip, p.category, a.user_id IS NOT NULL AS has_user, a.accepted_at
         FROM partner_offer_acceptances a
         JOIN partners p ON p.id = a.partner_id
         JOIN users u ON u.id = p.user_id
        WHERE u.email = $1
        ORDER BY a.id`, [email],
    )).rows;
    const userCount = async (email: string) => Number((await pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE email = $1`, [email])).rows[0].n);

    it.each(['operator', 'guide', 'transfer', 'stay', 'gear', 'cars'])('роль %s без отметки — 400 словами, ни аккаунта, ни карточки', async (role) => {
      const { OFFER_REQUIRED_TEXT } = await import('@/lib/legal/offer');
      const email = `offer.none.${role}@example.com`;
      for (const sent of [undefined, false]) {
        const res = await POST(req({ ...base, name: 'Тест', email, role, roles: [role], ...(sent === undefined ? {} : { offer_accepted: sent }) }));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ success: false, error: OFFER_REQUIRED_TEXT, code: 'offer_required' });
      }
      expect(await userCount(email)).toBe(0);
    });

    it('с отметкой — в журнале строка с версией оферты, источником и карточкой', async () => {
      const { OFFER_VERSION } = await import('@/lib/legal/offer');
      const email = 'offer.yes.operator@example.com';
      const res = await POST(req({ ...base, name: 'Тест', email, role: 'operator', roles: ['operator'], offer_accepted: true }));
      expect(res.status).toBe(201);
      const rows = await journal(email);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ offer_version: OFFER_VERSION, source: 'registration', category: 'operator', has_user: true });
      expect(rows[0].offer_version).toBe('2026-10-05');
      expect(rows[0].ip).toMatch(/^10\.0\.0\.\d+$/);
    });

    it('оператор: регистрация ставку не пишет — в карточке умолчания колонок, ставка денег прежняя (#3962)', async () => {
      const email = 'rate.none.operator@example.com';
      // На время сцены умолчание колонки другое: пиши регистрация своё 0.15, это было бы видно.
      await pool.query(`ALTER TABLE partners ALTER COLUMN commission_rate SET DEFAULT 0.2`);
      try {
        const res = await POST(req({ ...base, name: 'Тест ставки', email, role: 'operator', roles: ['operator'], offer_accepted: true }));
        expect(res.status).toBe(201);
        const { rows: [p] } = await pool.query<{ rate: string; current: string | null }>(
          `SELECT p.commission_rate::text AS rate, p.commission_current::text AS current
             FROM partners p JOIN users u ON u.id = p.user_id
            WHERE u.email = $1 AND p.category = 'operator'`, [email],
        );
        expect(Number(p!.rate)).toBe(0.2);
        // Ставка денег — commission_current, её умолчание 10 (миграция 811); деньги читают только её.
        expect(Number(p!.current)).toBe(10);
        const { effectiveCommissionPercent } = await import('@/lib/payments/commission');
        expect(effectiveCommissionPercent(p!.current)).toBe(10);
      } finally {
        await pool.query(`ALTER TABLE partners ALTER COLUMN commission_rate SET DEFAULT 0.15`);
      }
    });

    it('несколько ролей — по строке на каждую карточку-сторону оферты', async () => {
      const email = 'offer.multi@example.com';
      const res = await POST(req({ ...base, name: 'Тест', email, role: 'gear', roles: ['gear', 'transfer'], offer_accepted: true }));
      expect(res.status).toBe(201);
      expect((await journal(email)).map((r) => r.category).sort()).toEqual(['gear', 'transfer']);
    });

    it('роль аккаунта вне списка ролей отметку не обходит: без неё — 400, с ней — карточка и акцепт', async () => {
      const { OFFER_REQUIRED_TEXT } = await import('@/lib/legal/offer');
      const email = 'offer.split.roles@example.com';
      // Роль аккаунта — партнёрская, а в списке ролей только «турист».
      const denied = await POST(req({ ...base, name: 'Тест', email, role: 'gear', roles: ['tourist'] }));
      expect(denied.status).toBe(400);
      expect(await denied.json()).toEqual({ success: false, error: OFFER_REQUIRED_TEXT, code: 'offer_required' });
      expect(await userCount(email)).toBe(0);

      const ok = await POST(req({ ...base, name: 'Тест', email, role: 'gear', roles: ['tourist'], offer_accepted: true }));
      expect(ok.status).toBe(201);
      const account = await pool.query<{ role: string; roles: string[] }>(
        `SELECT role, ARRAY(SELECT JSONB_ARRAY_ELEMENTS_TEXT(preferences->'roles')) AS roles FROM users WHERE email = $1`, [email]);
      // Вход — прокатчик снаряжения, и карточка у него есть сразу, а не «потом из кабинета».
      expect(account.rows[0]).toEqual({ role: 'gear', roles: ['gear', 'tourist'] });
      expect((await journal(email)).map((r) => r.category)).toEqual(['gear']);
    });

    it('туристу отметка не нужна, и акцепта у него нет', async () => {
      const email = 'offer.tourist@example.com';
      const res = await POST(req({ ...base, email }));
      expect(res.status).toBe(201);
      const n = await pool.query(
        `SELECT COUNT(*)::int AS n FROM partner_offer_acceptances a JOIN users u ON u.id = a.user_id WHERE u.email = $1`, [email]);
      expect(n.rows[0].n).toBe(0);
    });

    it('повторный акцепт из кабинета историю не затирает: строк две, прежняя цела', async () => {
      const email = 'offer.yes.operator@example.com';
      const before = await journal(email);
      const ids = await pool.query<{ partner_id: string; user_id: string }>(
        `SELECT p.id::text AS partner_id, u.id::text AS user_id FROM partners p JOIN users u ON u.id = p.user_id WHERE u.email = $1`, [email]);
      const { recordOfferAcceptanceForPartner, readOfferAcceptance } = await import('@/lib/legal/offer-acceptance');
      expect(await recordOfferAcceptanceForPartner({ partnerId: ids.rows[0].partner_id, userId: ids.rows[0].user_id, ipAddress: '10.9.9.9' })).toBe('recorded');
      const after = await journal(email);
      expect(after).toHaveLength(2);
      expect(after[0]).toEqual(before[0]);
      expect(after[1]).toMatchObject({ source: 'cabinet', ip: '10.9.9.9' });
      const last = await readOfferAcceptance(ids.rows[0].partner_id);
      expect(last).toMatchObject({ version: '2026-10-05', current: true });
    });

    it('партнёр, заведённый до отметки, читается как «акцепта нет», а не как ошибка', async () => {
      const old = await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, profile_status, is_public)
         VALUES ('Старый партнёр', 'operator', '{}'::jsonb, 'approved', TRUE) RETURNING id::text AS id`);
      const { readOfferAcceptance } = await import('@/lib/legal/offer-acceptance');
      expect(await readOfferAcceptance(old.rows[0].id)).toBeNull();
      // Журнал его не блокирует: карточка остаётся на витрине.
      const still = await pool.query(`SELECT is_public FROM partners WHERE id = $1::uuid`, [old.rows[0].id]);
      expect(still.rows[0].is_public).toBe(true);
    });

    it('база не принимает акцепт без версии и с неизвестным источником', async () => {
      const ids = await pool.query<{ partner_id: string }>(
        `SELECT p.id::text AS partner_id FROM partners p JOIN users u ON u.id = p.user_id WHERE u.email = 'offer.yes.operator@example.com'`);
      const code = (sql: string, params: unknown[]) => pool.query(sql, params).then(() => 'ok', (e: { code?: string }) => e.code);
      const pid = ids.rows[0].partner_id;
      expect(await code(`INSERT INTO partner_offer_acceptances (partner_id, offer_version, source) VALUES ($1::uuid, '  ', 'cabinet')`, [pid])).toBe('23514');
      expect(await code(`INSERT INTO partner_offer_acceptances (partner_id, offer_version, source) VALUES ($1::uuid, '2026-10-05', 'телефон')`, [pid])).toBe('23514');
      expect(await code(`INSERT INTO partner_offer_acceptances (partner_id, source) VALUES ($1::uuid, 'cabinet')`, [pid])).toBe('23502');
    });
  });

  it('повтор того же адреса — 409, а не 500', async () => {
    const res = await POST(req({ ...base, email: 'plain.tourist@example.com' }));
    expect(res.status).toBe(409);
  });

  // Самоназначение администратора (находка 23.10). Список ролей человека —
  // preferences.roles, и по нему switch-role пускает в роль. PUT /api/profile
  // принимал preferences целиком: турист писал себе roles: ['admin'] и
  // следующим запросом входил администратором. Ключи, которые назначает
  // сервер, из профиля больше не пишутся — остальные настройки пишутся как раньше.
  describe('настройки профиля не назначают роли', () => {
    const authed = (url: string, method: string, token: string, body: unknown) =>
      new NextRequest(`http://localhost${url}`, {
        method,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });

    it('турист пишет себе roles: [admin] — роли прежние, войти админом нельзя; прочие настройки сохранены', async () => {
      const reg = await POST(req({ ...base, email: 'self.admin@example.com' }));
      const { token, user } = await reg.json() as { token: string; user: { id: string } };
      const { PUT } = await import('@/app/api/profile/route');
      const { POST: SWITCH } = await import('@/app/api/auth/switch-role/route');

      const put = await PUT(authed('/api/profile', 'PUT', token, {
        preferences: { roles: ['admin'], operator_level: 'L3', force_password_change: false, travelStyle: 'active' },
      }));
      expect(put.status).toBe(200);
      const after = await pool.query<{ role: string; preferences: Record<string, unknown> }>(
        'SELECT role, preferences FROM users WHERE id = $1', [user.id],
      );
      expect(after.rows[0]!.role).toBe('tourist');
      expect(after.rows[0]!.preferences.roles).toEqual(['tourist']);
      expect(after.rows[0]!.preferences).not.toHaveProperty('operator_level');
      expect(after.rows[0]!.preferences).not.toHaveProperty('force_password_change');
      expect(after.rows[0]!.preferences.travelStyle).toBe('active');

      const sw = await SWITCH(authed('/api/auth/switch-role', 'POST', token, { role: 'admin' }));
      expect(sw.status).toBe(403);
      const role = await pool.query<{ role: string }>('SELECT role FROM users WHERE id = $1', [user.id]);
      expect(role.rows[0]!.role).toBe('tourist');
    });

    it('флаг «сменить пароль», поставленный сервером, профилем не снимается', async () => {
      const reg = await POST(req({ ...base, email: 'forced.change@example.com' }));
      const { token, user } = await reg.json() as { token: string; user: { id: string } };
      await pool.query(
        `UPDATE users SET preferences = preferences || '{"force_password_change": true}'::jsonb WHERE id = $1`, [user.id],
      );
      const { PUT } = await import('@/app/api/profile/route');
      const put = await PUT(authed('/api/profile', 'PUT', token, { preferences: { theme: 'dark' } }));
      expect(put.status).toBe(200);
      const after = await pool.query<{ preferences: Record<string, unknown> }>('SELECT preferences FROM users WHERE id = $1', [user.id]);
      expect(after.rows[0]!.preferences).toEqual({ roles: ['tourist'], force_password_change: true, theme: 'dark' });
    });

    /** Пользователь прямо в базе — с ролью, собственными ролями и, если нужно, живой сессией. */
    async function seedUser(email: string, role: string, roles: string[], withSession = false): Promise<{ id: string; token: string | null }> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, role, password_hash, preferences)
         VALUES ($1, 'Тест', $2, 'x', jsonb_build_object('roles', $3::jsonb)) RETURNING id::text AS id`,
        [email, role, JSON.stringify(roles)],
      );
      const id = r.rows[0]!.id;
      if (!withSession) return { id, token: null };
      const { createToken } = await import('@/lib/auth/jwt');
      const { recordUserSession } = await import('@/lib/auth/session-record');
      const token = await createToken({ userId: id, email, role });
      await recordUserSession(pool, id, token);
      return { id, token };
    }
    const audit = (id: string, action: string, data: Record<string, unknown>, at: string) => pool.query(
      `INSERT INTO audit_log (entity_type, entity_id, action, data, created_at) VALUES ('user', $1, $2, $3::jsonb, $4::timestamptz)`,
      [id, action, JSON.stringify(data), at],
    );

    it('снятый в админке админ теряет его и в собственных ролях, его сессии отозваны, смена в журнале', async () => {
      const actor = await seedUser('actor.admin@example.com', 'admin', ['admin'], true);
      const demoted = await seedUser('demoted.admin@example.com', 'admin', ['tourist', 'admin'], true);
      const { PATCH } = await import('@/app/api/admin/users/[id]/route');
      const { POST: SWITCH } = await import('@/app/api/auth/switch-role/route');

      const res = await PATCH(authed(`/api/admin/users/${demoted.id}`, 'PATCH', actor.token!, { role: 'tourist' }),
        { params: Promise.resolve({ id: demoted.id }) });
      expect(res.status).toBe(200);
      const row = await pool.query<{ role: string; preferences: { roles: string[] } }>('SELECT role, preferences FROM users WHERE id = $1', [demoted.id]);
      expect(row.rows[0]).toMatchObject({ role: 'tourist', preferences: { roles: ['tourist'] } });
      const sessions = await pool.query('SELECT 1 FROM user_sessions WHERE user_id = $1', [demoted.id]);
      expect(sessions.rows).toHaveLength(0);
      const log = await pool.query<{ data: Record<string, unknown> }>(
        `SELECT data FROM audit_log WHERE entity_id = $1 AND action = 'role_change'`, [demoted.id],
      );
      expect(log.rows.map((r) => r.data)).toEqual([{ role: 'tourist', from: 'admin', changedBy: actor.id, sessions_revoked: 1 }]);

      // Старый токен больше не пускает никуда — вернуть себе админа нечем.
      const back = await SWITCH(authed('/api/auth/switch-role', 'POST', demoted.token!, { role: 'admin' }));
      expect(back.status).toBe(401);

      // Назначение админа кладёт его в собственные роли и пишется с автором.
      const promoted = await seedUser('promoted.admin@example.com', 'tourist', ['tourist']);
      const up = await PATCH(authed(`/api/admin/users/${promoted.id}`, 'PATCH', actor.token!, { role: 'admin' }),
        { params: Promise.resolve({ id: promoted.id }) });
      expect(up.status).toBe(200);
      const prow = await pool.query<{ role: string; preferences: { roles: string[] } }>('SELECT role, preferences FROM users WHERE id = $1', [promoted.id]);
      expect(prow.rows[0]).toMatchObject({ role: 'admin', preferences: { roles: ['tourist', 'admin'] } });
    });

    // 01.12, слово владельца: «я сменил в админке роль с Admin на Турист и все
    // не могу в Админу зайти». Снять админа с себя нельзя — вернуть его себе
    // потом нечем; снять может только другой администратор.
    it('админ не снимает админа с самого себя: 400, роль, собственные роли и сессии целы, в журнале пусто', async () => {
      const self = await seedUser('self.demote.guard@example.com', 'admin', ['tourist', 'admin'], true);
      const { PATCH } = await import('@/app/api/admin/users/[id]/route');
      for (const role of ['tourist', 'user', 'operator']) {
        const res = await PATCH(authed(`/api/admin/users/${self.id}`, 'PATCH', self.token!, { role }),
          { params: Promise.resolve({ id: self.id }) });
        expect(res.status, role).toBe(400);
        expect(((await res.json()) as { error: string }).error).toMatch(/Снять роль администратора с себя нельзя/);
      }
      // Тот же id другим написанием — верхний регистр, без дефисов: база найдёт ту же строку.
      for (const spelled of [self.id.toUpperCase(), self.id.replace(/-/g, '')]) {
        const res = await PATCH(authed(`/api/admin/users/${spelled}`, 'PATCH', self.token!, { role: 'tourist' }),
          { params: Promise.resolve({ id: spelled }) });
        expect(res.status, spelled).toBe(400);
      }
      const row = await pool.query<{ role: string; preferences: { roles: string[] } }>('SELECT role, preferences FROM users WHERE id = $1', [self.id]);
      expect(row.rows[0]).toMatchObject({ role: 'admin', preferences: { roles: ['tourist', 'admin'] } });
      expect((await pool.query('SELECT 1 FROM user_sessions WHERE user_id = $1', [self.id])).rows).toHaveLength(1);
      expect((await pool.query(`SELECT 1 FROM audit_log WHERE entity_id = $1 AND action = 'role_change'`, [self.id])).rows).toHaveLength(0);
      // Имя себе менять можно, и назначить себе admin повторно — тоже не запрет.
      const renamed = await PATCH(authed(`/api/admin/users/${self.id}`, 'PATCH', self.token!, { name: 'Новое имя' }),
        { params: Promise.resolve({ id: self.id }) });
      expect(renamed.status).toBe(200);
    });

    it('миграция 1530 возвращает админа ровно тому, кто 01.12 снял его с себя; повтор — без изменений', async () => {
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const migration = readFileSync(join(process.cwd(), 'migrations/1530_restore_self_demoted_admin.sql'), 'utf-8');
      const roleOf = async (id: string) => (await pool.query<{ role: string; preferences: { roles: string[] } }>(
        'SELECT role, preferences FROM users WHERE id = $1', [id])).rows[0];
      const restoreLog = async (id: string) => (await pool.query<{ data: Record<string, unknown> }>(
        `SELECT data FROM audit_log WHERE entity_id = $1 AND action = 'role_change' AND data->>'changedBy' = 'migration 1530'`, [id])).rows.map((r) => r.data);
      const AT = '2026-12-01T12:40:00Z';

      // Снял сам с себя 01.12 — возвращается.
      const owner = await seedUser('self.demoted@example.com', 'tourist', ['tourist']);
      await audit(owner.id, 'role_change', { role: 'tourist', from: 'admin', changedBy: owner.id, sessions_revoked: 1 }, AT);
      // Снял ДРУГОЙ админ — не трогается.
      const byOther = await seedUser('demoted.by.other@example.com', 'tourist', ['tourist']);
      await audit(byOther.id, 'role_change', { role: 'tourist', from: 'admin', changedBy: owner.id }, AT);
      // Снял сам с себя, но потом роль менял другой админ (и снова на туриста) — не трогается.
      const changedLater = await seedUser('changed.later@example.com', 'tourist', ['tourist']);
      await audit(changedLater.id, 'role_change', { role: 'tourist', from: 'admin', changedBy: changedLater.id }, '2026-12-01T09:00:00Z');
      await audit(changedLater.id, 'role_change', { role: 'tourist', from: 'tourist', changedBy: byOther.id }, '2026-12-01T10:00:00Z');
      // Снял сам с себя, а роль потом стала другой путём без записи в журнал — не трогается.
      const movedOn = await seedUser('moved.on@example.com', 'operator', ['operator']);
      await audit(movedOn.id, 'role_change', { role: 'tourist', from: 'admin', changedBy: movedOn.id }, '2026-12-01T08:00:00Z');
      // Снял сам с себя вне окна 01–02.12 — не трогается.
      const outside = await seedUser('outside.window@example.com', 'tourist', ['tourist']);
      await audit(outside.id, 'role_change', { role: 'tourist', from: 'admin', changedBy: outside.id }, '2026-11-25T10:00:00Z');

      await pool.query(migration);
      expect(await roleOf(owner.id)).toMatchObject({ role: 'admin', preferences: { roles: ['admin', 'tourist'] } });
      expect(await restoreLog(owner.id)).toEqual([{
        role: 'admin', from: 'tourist', changedBy: 'migration 1530',
        reason: 'слово владельца 01.12: роль администратора снята с себя по ошибке',
      }]);
      for (const other of [byOther, outside, changedLater]) expect((await roleOf(other.id)).role).toBe('tourist');
      expect((await roleOf(movedOn.id)).role).toBe('operator');

      // Повтор ничего не меняет: роль уже admin, вторая запись в журнал не пишется.
      await pool.query(migration);
      expect(await restoreLog(owner.id)).toHaveLength(1);
    });

    it('миграция 1530: двое сняли админа с себя в окне — не возвращает никому', async () => {
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const migration = readFileSync(join(process.cwd(), 'migrations/1530_restore_self_demoted_admin.sql'), 'utf-8');
      const a = await seedUser('twin.a@example.com', 'tourist', ['tourist']);
      const b = await seedUser('twin.b@example.com', 'operator', ['operator']);
      await audit(a.id, 'role_change', { role: 'tourist', from: 'admin', changedBy: a.id }, '2026-12-01T20:00:00Z');
      await audit(b.id, 'role_change', { role: 'operator', from: 'admin', changedBy: b.id }, '2026-12-02T01:00:00Z');
      await pool.query(migration);
      const roles = await pool.query<{ role: string }>('SELECT role FROM users WHERE id = ANY($1::uuid[]) ORDER BY email', [[a.id, b.id]]);
      expect(roles.rows.map((r) => r.role)).toEqual(['tourist', 'operator']);
    });

    it('перепись админов называет записанное до закрытия двери: признаки по журналу, итоги сходятся, без почт', async () => {
      // Записано дверью профиля и использовано: первый переход — из туриста в админа.
      const forgedSwitched = await seedUser('forged.switched@example.com', 'admin', ['tourist', 'admin']);
      await audit(forgedSwitched.id, 'role_switch', { from: 'tourist', to: 'admin' }, '2026-10-20T10:00:00Z');
      // Записано и не использовано: активная роль турист.
      const forgedIdle = await seedUser('forged.idle@example.com', 'tourist', ['tourist', 'admin']);
      // «Выдал сам себе» — запись о выдаче есть, но автор — он сам.
      const forgedSelf = await seedUser('forged.self@example.com', 'admin', ['admin']);
      await audit(forgedSelf.id, 'role_change', { role: 'admin', changedBy: forgedSelf.id }, '2026-10-20T11:00:00Z');
      // Владелец до журнала: админ ДО первого переключения.
      const owner = await seedUser('owner.seed@example.com', 'operator', ['admin', 'operator']);
      await audit(owner.id, 'role_switch', { from: 'admin', to: 'operator' }, '2026-09-01T10:00:00Z');
      await audit(owner.id, 'role_switch', { from: 'operator', to: 'admin' }, '2026-09-02T10:00:00Z');

      process.env.CRON_SECRET = process.env.CRON_SECRET || 'admin-census-test-secret';
      const { GET } = await import('@/app/api/cron/admin-owners-census/route');
      const res = await GET(new NextRequest('http://localhost/api/cron/admin-owners-census', {
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      }));
      expect(res.status).toBe(200);
      type Owner = { id: string; active_role: string; admin_in_owned: boolean; granted_on_record: boolean; granted_by_self: boolean;
        admin_before_any_switch: boolean | null; first_switch_to_admin_at: string | null };
      const body = await res.json() as { owners_total: number; without_grant_on_record: number; owners: Owner[] };
      const byId = new Map(body.owners.map((o) => [o.id, o]));

      expect(byId.get(forgedSwitched.id)).toMatchObject({
        active_role: 'admin', granted_on_record: false, granted_by_self: false, admin_before_any_switch: false,
      });
      expect(byId.get(forgedSwitched.id)!.first_switch_to_admin_at).not.toBeNull();
      expect(byId.get(forgedIdle.id)).toMatchObject({
        active_role: 'tourist', admin_in_owned: true, granted_on_record: false, admin_before_any_switch: null, first_switch_to_admin_at: null,
      });
      expect(byId.get(forgedSelf.id)).toMatchObject({ granted_on_record: false, granted_by_self: true });
      expect(byId.get(owner.id)).toMatchObject({ active_role: 'operator', admin_in_owned: true, admin_before_any_switch: true });

      // Выданный в админке (предыдущая проверка) — с записью другого автора; снятый — вне переписи.
      const promoted = await pool.query<{ id: string }>(`SELECT id::text AS id FROM users WHERE email = 'promoted.admin@example.com'`);
      expect(byId.get(promoted.rows[0]!.id)).toMatchObject({ granted_on_record: true, granted_by_self: false });
      const gone = await pool.query<{ id: string }>(
        `SELECT id::text AS id FROM users WHERE email IN ('demoted.admin@example.com', 'self.admin@example.com')`,
      );
      for (const g of gone.rows) expect(byId.has(g.id)).toBe(false);

      // Итоги — из тех же строк, что в списке.
      expect(body.owners_total).toBe(body.owners.length);
      expect(body.without_grant_on_record).toBe(body.owners.filter((o) => !o.granted_on_record).length);
      expect(JSON.stringify(body)).not.toMatch(/@example\.com|Тест/);

      const denied = await GET(new NextRequest('http://localhost/api/cron/admin-owners-census'));
      expect(denied.status).toBe(401);
    });
  });

  describe('заявка на подключение со страницы /partner: не больше 20 заявок к одной компании', () => {
    let apply: (req: import('next/server').NextRequest) => Promise<Response>;
    let applyIp = 0;
    beforeAll(async () => {
      ({ POST: apply } = await import('@/app/api/partner-applications/route'));
    });

    const send = (company: string) => {
      applyIp += 1;
      return apply(new NextRequest('http://localhost/api/partner-applications', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': `10.9.${applyIp >> 8}.${applyIp & 255}` },
        body: JSON.stringify({
          company, business_type: 'stay', contact_name: 'Тест Заявитель', contact: 'тестовый контакт', pd_consent: true,
        }),
      }));
    };

    /** Компания с уже записанными заявками — как будто их прислали раньше. */
    async function seeded(company: string, applications: unknown): Promise<void> {
      await pool.query(
        `INSERT INTO partner_prospects (name, source, details, status)
         VALUES ($1, 'Форма /partner', jsonb_build_object('applications', $2::jsonb), 'new')`,
        [company, JSON.stringify(applications)],
      );
    }

    const countOf = async (company: string): Promise<number> => (await pool.query<{ n: number }>(
      `SELECT jsonb_array_length(details->'applications')::int AS n FROM partner_prospects WHERE LOWER(name) = LOWER($1)`,
      [company],
    )).rows[0]!.n;

    it('новая компания — 201, запись с одной заявкой; повтор другим регистром дописывается к ней', async () => {
      const res = await send('База «Тестовая Новая»');
      expect(res.status).toBe(201);
      expect((await send('база «тестовая новая»')).status).toBe(201);
      expect(await countOf('База «Тестовая Новая»')).toBe(2);
    });

    it('у компании уже 20 заявок — 409 словами, ничего не дописано и уведомления нет', async () => {
      const company = 'База «Тестовая Полная»';
      await seeded(company, Array.from({ length: 20 }, (_, i) => ({ at: `seed-${i}` })));
      const before = pdAlert.sent.length;
      const res = await send(company);
      expect(res.status).toBe(409);
      const body = await res.json() as { success: boolean; error: string };
      expect(body.success).toBe(false);
      expect(body.error).toContain('не сохранена');
      expect(await countOf(company)).toBe(20);
      expect(pdAlert.sent.length).toBe(before);
    });

    it('шесть заявок разом к компании, где их 19, — записана ровно одна: предел держит сервер', async () => {
      const company = 'База «Тестовая Почти»';
      await seeded(company, Array.from({ length: 19 }, (_, i) => ({ at: `seed-${i}` })));
      const statuses = (await Promise.all(Array.from({ length: 6 }, () => send(company)))).map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
      expect(await countOf(company)).toBe(20);
    });

    it('в записи вместо списка заявок что-то другое — заявка дописывается, а не 500', async () => {
      const company = 'База «Тестовая Старая»';
      await seeded(company, { note: 'записано руками' });
      expect((await send(company)).status).toBe(201);
    });
  });

  /**
   * Кабинет оператора без карточки (#3961, пункт 4). Карточку доводит
   * getOperatorPartnerId — тем же создателем, что смена роли, и только тому,
   * чья роль в базе сейчас «оператор».
   */
  describe('кабинет оператора без карточки', () => {
    let getOperatorPartnerId: (userId: string) => Promise<string | null>;

    beforeAll(async () => {
      ({ getOperatorPartnerId } = await import('@/lib/auth/operator-helpers'));
    });

    async function userWithRole(email: string, role: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Кабинет (тест)', 'x', $2) RETURNING id`,
        [email, role],
      );
      return rows[0]!.id;
    }

    async function cardsOf(userId: string): Promise<Array<{ id: string; category: string; is_verified: boolean }>> {
      const { rows } = await pool.query<{ id: string; category: string; is_verified: boolean }>(
        `SELECT id::text, category, is_verified FROM partners WHERE user_id = $1`,
        [userId],
      );
      return rows;
    }

    it('оператору без карточки заводится одна неодобренная карточка, второй вход берёт её же', async () => {
      const userId = await userWithRole('cabinet-op@test', 'operator');
      const first = await getOperatorPartnerId(userId);
      expect(first).not.toBeNull();
      const cards = await cardsOf(userId);
      expect(cards).toEqual([{ id: first, category: 'operator', is_verified: false }]);
      expect(await getOperatorPartnerId(userId)).toBe(first);
      expect(await cardsOf(userId)).toHaveLength(1);
    });

    it('пять входов разом — одна карточка; кто получил ответ, получил её', async () => {
      const userId = await userWithRole('cabinet-op-burst@test', 'operator');
      const results = await Promise.all(Array.from({ length: 5 }, () => getOperatorPartnerId(userId)));
      const cards = await cardsOf(userId);
      expect(cards).toHaveLength(1);
      const got = results.filter((r): r is string => r !== null);
      expect(got.length).toBeGreaterThan(0);
      expect(new Set(got)).toEqual(new Set([cards[0]!.id]));
    });

    it('турист с токеном оператора (роль уже сменена) и администратор карточку не получают', async () => {
      const tourist = await userWithRole('cabinet-tourist@test', 'tourist');
      const admin = await userWithRole('cabinet-admin@test', 'admin');
      expect(await getOperatorPartnerId(tourist)).toBeNull();
      expect(await getOperatorPartnerId(admin)).toBeNull();
      expect(await cardsOf(tourist)).toEqual([]);
      expect(await cardsOf(admin)).toEqual([]);
    });
  });
});
