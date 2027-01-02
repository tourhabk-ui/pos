/**
 * Повтор заявки ИИ-агента по idempotency_key и перепроверка перед записью —
 * на настоящем PostgreSQL (#4466). Путь целиком: вызов MCP → черновик →
 * «Отправить» на /confirm → заявка в базе.
 *
 * Судится:
 *  - тот же ключ и те же данные — одна ссылка, один черновик, одна заявка: и
 *    подряд, и двумя вызовами разом, и после отправки, когда мест уже нет;
 *  - новый ключ с тем же текстом — вторая заявка; без ключа — как прежде;
 *  - тот же ключ с другими данными — отказ кодом; у другого человека — своя
 *    заявка, чужой ссылки он не получает;
 *  - маршрут закрыли до вызова или между черновиком и отправкой — заявки нет,
 *    причина кодом; ключ после отказа свободен;
 *  - исход отправки неизвестен — так и сказано, второй заявки нет (§4.0);
 *  - отправленная заявка помнится сутки, а не час ссылки: её не удаляет ни
 *    уборка при следующем черновике, ни уборка сроков хранения, и в строке
 *    при этом нет ни имени, ни телефона, ни текста черновика;
 *  - код вулкана подняли или объявили лавины, пока черновик ждал, — заявка
 *    уходит только после отметки человека под этим предупреждением (#5111);
 *  - заявка, вернувшаяся в ожидание из-за лимита, ждёт с прежним текстом и
 *    прежним сроком — час от первого вызова.
 *
 * Своя база `mcp_idempotency_test`; без KERNEL_PG_TEST_URL файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';
import { shownHashOf } from '../helpers/mcp-two-step';

// Отказ одного чтения — опасности дня: остальная база отвечает как есть.
const risk = vi.hoisted(() => ({ down: false }));
vi.mock('@/lib/mcp/tour-risk', async (orig) => {
  const real = await orig<typeof import('@/lib/mcp/tour-risk')>();
  return { ...real, loadTourRisks: async (id: number, date: string) => { if (risk.down) throw new Error('down'); return real.loadTourRisks(id, date); } };
});
vi.mock('@/lib/notifications/telegram-channel', () => ({ notifyAdminNewLead: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: vi.fn(async () => ({ channel: 'max', delivered: true, reason: 'подставной' })) }));
vi.mock('@/lib/notifications/tg-send', () => ({ tgSend: vi.fn(async () => ({ ok: true })) }));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

const OPERATOR = 'b4466000-0000-4000-8000-000000000001';
const ARKS = [1, 2, 3].map((n) => `c5111000-0000-4000-8000-00000000000${n}`);
const KEY_A = '0b1f7f0e-6a51-4c53-9f8e-5b6d2f4a4466';
const KEY_B = '7c2d8a1f-1111-4d2e-8a3b-9c4d5e6f4466';
const DATE = new Date(Date.now() + 12 * 3_600_000 + 20 * 86_400_000).toISOString().slice(0, 10);
const DATE_OUT = new Date(Date.parse(DATE) + 2 * 86_400_000).toISOString().slice(0, 10);

interface Reply { text: string; isError: boolean; sc: { accepted: number; error?: { code: string; message: string }; confirmation?: { url: string; state?: string; expires_in_min: number; draft_hash?: string } } }

withPg('повтор заявки агента по ключу', () => {
  let pool: Pool;
  let POST: (r: NextRequest) => Promise<Response>;
  let sendPending: typeof import('@/lib/mcp/pending-confirm').sendPendingRequest;
  // Модули приложения грузятся после DATABASE_URL: пул читает адрес базы при загрузке.
  let retention: typeof import('@/lib/legal/retention-purge');
  let censusOf: typeof import('@/lib/legal/retention-census');
  let tour = '';
  let parkTour = '';
  let volcanoTour = '';
  let ip = 0;

  const base = () => ({ tour, date: DATE, participants: 2, name: 'Анна Тестова', phone: '+7 914 555-44-66', comment: 'хотим на вулкан', consent: true });
  const nextIp = () => { ip += 1; return `10.44.${Math.floor(ip / 250)}.${(ip % 250) + 1}`; };

  async function call(args: Record<string, unknown>, tool = 'create_booking_request'): Promise<Reply> {
    const res = await POST(new NextRequest('http://localhost/api/mcp', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': nextIp(), 'x-forwarded-for': nextIp() },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    }));
    const { result } = await res.json() as { result: { content: Array<{ text: string }>; isError?: boolean; structuredContent: Reply['sc'] } };
    return { text: result.content[0]!.text, isError: result.isError === true, sc: result.structuredContent };
  }
  const tokenOf = (r: Reply) => r.sc.confirmation!.url.split('#')[1]!;
  /** Человек открыл страницу, подождал и нажал «Отправить». */
  async function press(r: Reply, more: { draftHash?: string; riskAck?: string[] } = {}) {
    await pool.query(`UPDATE mcp_pending_requests SET opened_at = NOW() - INTERVAL '10 seconds' WHERE sent_at IS NULL`);
    return sendPending(tokenOf(r), { ip: nextIp(), consentIp: '203.0.113.7', userAgent: 'Mozilla', proof: 'browser', draftHash: await shownHashOf(tokenOf(r)), ...more });
  }
  /** То же нажатие с названного адреса: лимит заявок с адреса считается по нему. */
  async function pressFrom(r: Reply, ip: string) {
    await pool.query(`UPDATE mcp_pending_requests SET opened_at = NOW() - INTERVAL '10 seconds' WHERE sent_at IS NULL`);
    return sendPending(tokenOf(r), { ip, consentIp: '203.0.113.7', userAgent: 'Mozilla', proof: 'browser', draftHash: await shownHashOf(tokenOf(r)) });
  }
  /** Прошло время: каждая отметка строки сдвинута назад на этот срок. */
  const age = (span: string) => pool.query(
    `UPDATE mcp_pending_requests
        SET created_at = created_at - $1::interval, expires_at = expires_at - $1::interval,
            opened_at = opened_at - $1::interval, sent_at = sent_at - $1::interval`, [span]);
  const query = (sql: string, params: unknown[]) => pool.query(sql, params);
  /** Обе уборки, что удаляют отжившие черновики: уборка сроков хранения зовёт и уборку писателя. */
  const purge = () => retention.runRetentionPurge(query, { apply: true, steps: retention.PURGE_STEPS.filter((st) => st.table === 'mcp_pending_requests') });
  const count = async (table: 'leads' | 'mcp_pending_requests') => Number((await pool.query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
  const setSeats = (id: string, n: number) => pool.query('UPDATE tour_availability SET available_slots = $2::int WHERE operator_tour_id = $1::bigint', [id, n]);
  const closePark = () => pool.query(
    `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks, created_at, expires_at, source_url, external_id)
     VALUES ('park_closure', 2, 'Маршруты парка «Налычево» закрыты из-за циклона (тест 4466)', '', '{}', ARRAY['nalychevo'],
             NOW() AT TIME ZONE 'UTC', (NOW() AT TIME ZONE 'UTC') + INTERVAL '40 days', 'https://example.test', 'test/4466')`);

  beforeAll(async () => {
    process.env.MCP_HASH_SALT = 'соль-для-теста-4466';
    const { Pool: PgPool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'mcp_idempotency_test');
    pool = new PgPool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
       VALUES ($1, 'Тест Повтор', 'operator', '{}'::jsonb, 'test-idem-operator', TRUE, TRUE, 'active')`, [OPERATOR]);
    // Справочник парков пуст: baseline — схема без строк.
    await pool.query(
      `INSERT INTO parks (slug, display_name, search_term) VALUES ('nalychevo', 'Природный парк «Налычево»', 'Налычево') ON CONFLICT (slug) DO NOTHING`);
    await pool.query(
      `INSERT INTO places (id, slug, name, location_type, lat, lng, ark_id, is_visible)
       VALUES ('t4466-nal', 't4466-nal', 'Природный парк «Налычево» (тест)', 'nature_park', 53.5, 158.8, 'c4466000-0000-4000-8000-000000000001', TRUE)`);
    const mk = async (title: string, slug: string, placeId: string | null) => {
      const id = (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit, min_participants, max_participants,
                                     duration_hours, difficulty, is_active, is_published, main_place_id)
         VALUES ($1, $2, $3, 'trekking', 9000, 'per_person', 1, 10, 8, 'easy', TRUE, TRUE, $4) RETURNING id::text`,
        [OPERATOR, title, slug, placeId])).rows[0]!.id;
      await pool.query('INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled) VALUES ($1, $2::date, 8, FALSE)', [id, DATE]);
      return id;
    };
    tour = await mk('Повторный выезд 4466', 't4466-tour', null);
    parkTour = await mk('Парковый выезд 4466', 't4466-park-tour', 't4466-nal');
    // Главное место — база под вулканом: код берётся у записанного за ней вулкана.
    await pool.query(
      `INSERT INTO places (id, slug, name, location_type, lat, lng, ark_id, is_visible)
       VALUES ('t5111-base', 't5111-base', 'База у Тестовой сопки', 'viewpoint', 53.4, 158.9, $1, TRUE),
              ('t5111-vol', 't5111-vol', 'Тестовая сопка 5111', 'volcano', 53.41, 158.91, $2, TRUE),
              ('t5111-far', 't5111-far', 'Дальняя сопка 5111', 'volcano', 56.1, 160.6, $3, TRUE)`, ARKS);
    await pool.query(`INSERT INTO place_volcano_links (place_id, volcano_place_id, reason) VALUES ('t5111-base', 't5111-vol', 'тест')`);
    await pool.query(`INSERT INTO location_real_time_status (agent_route_id, active_alerts, updated_at) VALUES ($1, '{}', NOW())`, [ARKS[0]]);
    volcanoTour = await mk('Вулканный выезд 5111', 't5111-tour', 't5111-base');
    ({ POST } = await import('@/app/api/mcp/route'));
    ({ sendPendingRequest: sendPending } = await import('@/lib/mcp/pending-confirm'));
    retention = await import('@/lib/legal/retention-purge');
    censusOf = await import('@/lib/legal/retention-census');
  }, 300_000);

  beforeEach(async () => {
    await pool.query('TRUNCATE mcp_pending_requests, mcp_write_attempts');
    await pool.query('TRUNCATE leads CASCADE');
    await pool.query(`DELETE FROM external_alerts WHERE external_id = 'test/4466'`);
    await setSeats(tour, 8);
    await setSeats(parkTour, 8);
    risk.down = false;
    await pool.query(`DELETE FROM volcano_status WHERE place_ark_id = ANY($1::uuid[])`, [ARKS]);
    await pool.query(`DELETE FROM external_alerts WHERE external_id = 'test/5111'`);
    await pool.query(`UPDATE location_real_time_status SET active_alerts = '{}' WHERE agent_route_id = $1`, [ARKS[0]]);
  });

  /** KVERT поставил вулкану код: прежний заменён. */
  const kvert = async (ark: string, code: string) => {
    await pool.query('DELETE FROM volcano_status WHERE place_ark_id = $1', [ark]);
    await pool.query(
      `INSERT INTO volcano_status (place_ark_id, volcano_name, name_normalized, aviation_color_code, observed_at)
       VALUES ($1::uuid, 'Тестовая', $1::uuid::text, $2, NOW())`, [ark, code]);
  };
  const volcano = () => ({ ...base(), tour: volcanoTour });
  const waiting = async () => (await pool.query<{ waits: boolean }>('SELECT sent_at IS NULL AS waits FROM mcp_pending_requests')).rows;

  describe('опасность дня между черновиком и «Отправить» (#5111)', () => {
    it('код вулкана стал красным: заявка ждёт, а с отметкой человека уходит; сменился код — отметка нужна новая', async () => {
      const draft = await call(volcano());
      expect(draft.text).not.toMatch(/KVERT/);
      await kvert(ARKS[1]!, 'orange');
      const orange = await press(draft);
      if (orange.kind !== 'risk') throw new Error(JSON.stringify(orange));
      expect(orange.risks.map((x) => x.text)).toEqual([expect.stringMatching(/^Тестовая сопка 5111: оранжевый код KVERT \(наблюдение .+ по Камчатке\)\.$/)]);
      const ack = orange.risks.map((x) => x.key);
      await kvert(ARKS[1]!, 'red');
      const red = await press(draft, { riskAck: ack });
      expect(red).toMatchObject({ kind: 'risk', risks: [{ text: expect.stringContaining('красный код KVERT') }] });
      expect([await count('leads'), (await waiting())[0]!.waits]).toEqual([0, true]);
      expect(await press(draft, { riskAck: red.kind === 'risk' ? red.risks.map((x) => x.key) : [] })).toMatchObject({ kind: 'sent', created: true });
      const { rows } = await pool.query<{ src: string }>('SELECT pd_consent_source AS src FROM leads');
      expect(rows).toEqual([{ src: 'request-page' }]);
    });

    it('спокойный код и чужой вулкан заявку не держат', async () => {
      await kvert(ARKS[1]!, 'yellow');
      await kvert(ARKS[2]!, 'red');
      expect(await press(await call(volcano()))).toMatchObject({ kind: 'sent', created: true });
    });

    it('черновик под красным кодом говорит о нём агенту', async () => {
      await kvert(ARKS[1]!, 'red');
      expect((await call(volcano())).text).toMatch(/Тестовая сопка 5111: красный код KVERT.*Скажите об этом человеку/);
    });

    it('лавины: объявление у места тура держит заявку, если действует на её дату', async () => {
      const title = 'О лавинной опасности на территории Камчатского края (тест 5111)';
      const announce = async (until: string) => {
        await pool.query(`DELETE FROM external_alerts WHERE external_id = 'test/5111'`);
        await pool.query(
          `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, source_url, external_id)
           VALUES ('avalanche', 2, $1, '', '{}', NOW() AT TIME ZONE 'UTC', $2::timestamp, 'https://example.test', 'test/5111')`, [title, until]);
      };
      const draft = await call(volcano());
      await announce('2098-12-31');
      // Сводка места объявление ещё не получила — к туру оно не относится.
      expect(await press(draft, { draftHash: 'f'.repeat(64) })).toEqual({ kind: 'draft_changed' });
      await pool.query('UPDATE location_real_time_status SET active_alerts = $2::text[] WHERE agent_route_id = $1', [ARKS[0], [`${title}: сход лавин возможен`]]);
      expect(await press(draft)).toMatchObject({ kind: 'risk', risks: [{ text: `${title}.` }] });
      // До даты тура объявление кончится — отметка не нужна.
      const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      await announce(day);
      expect(await press(draft)).toMatchObject({ kind: 'sent', created: true });
    });

    it('опасность не прочиталась: агенту сказано, человеку — «ещё ждёт», заявки нет', async () => {
      risk.down = true;
      const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const draft = await call(volcano());
      expect(draft.text).toMatch(/прочитать не удалось — не говорите человеку, что их нет/);
      expect(await press(draft)).toMatchObject({ kind: 'retry', text: expect.stringContaining('вулканов') });
      spy.mockRestore();
      risk.down = false;
      expect([await count('leads'), (await waiting())[0]!.waits]).toEqual([0, true]);
      expect(await press(draft)).toMatchObject({ kind: 'sent', created: true });
    });

    it('поездка целиком останавливается до первой части: подбор жилья без решения человека не уходит', async () => {
      const draft = await call({
        tour: volcanoTour, tour_date: DATE, participants: 2, stay_wanted: true, check_in: DATE, check_out: DATE_OUT,
        name: 'Анна Тестова', phone: '+7 914 555-44-66', consent: true,
      }, 'create_trip_request');
      await kvert(ARKS[1]!, 'red');
      const held = await press(draft);
      expect(held.kind).toBe('risk');
      expect(await count('leads')).toBe(0);
      expect(await press(draft, { riskAck: held.kind === 'risk' ? held.risks.map((x) => x.key) : [] })).toMatchObject({ kind: 'sent', created: true });
      expect(await count('leads')).toBe(2);
    });

    it('повтор агента сменил текст под открытой страницей — отправка просит прочитать заново', async () => {
      const first = await call({ ...volcano(), idempotency_key: KEY_A });
      const shown = await shownHashOf(tokenOf(first));
      expect(first.sc.confirmation!.draft_hash).toBe(shown);
      await kvert(ARKS[1]!, 'red');
      // Тот же ключ, телефон в другом виде: в строке остаются данные первого вызова.
      const again = await call({ ...volcano(), phone: '89145554466', idempotency_key: KEY_A });
      expect(again.sc.confirmation!.draft_hash).toBe(await shownHashOf(tokenOf(first)));
      expect(again.sc.confirmation!.draft_hash).not.toBe(shown);
      expect(await press(first, { draftHash: shown, riskAck: ['kvert:Тестовая сопка 5111:red'] })).toEqual({ kind: 'draft_changed' });
      expect([await count('leads'), (await waiting())[0]!.waits]).toEqual([0, true]);
    });
  });

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('тот же ключ: одна ссылка, один черновик, одна заявка — и после отправки, когда мест уже нет', async () => {
    const first = await call({ ...base(), idempotency_key: KEY_A });
    expect(first.isError).toBe(false);
    expect(first.sc.confirmation).toMatchObject({ state: 'waiting', expires_in_min: 60 });

    // Повтор с теми же данными: число строкой и номер в другом виде — не другая заявка.
    const again = await call({ ...base(), participants: '2', phone: '89145554466', idempotency_key: KEY_A });
    expect(again.sc.confirmation!.url).toBe(first.sc.confirmation!.url);
    expect(again.text).toMatch(/повтор по idempotency_key/);
    expect(await count('mcp_pending_requests')).toBe(1);

    const sent = await press(first);
    expect(sent).toMatchObject({ kind: 'sent', created: true });
    expect(await count('leads')).toBe(1);

    // Мест на двоих уже нет — повтор всё равно говорит об отправленной заявке, а не «мест нет».
    await setSeats(tour, 1);
    const late = await call({ ...base(), idempotency_key: KEY_A });
    expect(late.isError).toBe(false);
    expect(late.sc.confirmation).toMatchObject({ url: first.sc.confirmation!.url, state: 'sent' });
    expect(late.sc.accepted).toBe(0);
    expect(late.text).toMatch(/уже отправил эту заявку, вторая не создана/);
    expect([await count('leads'), await count('mcp_pending_requests')]).toEqual([1, 1]);
    // Отправить второй раз по той же ссылке нельзя.
    expect(await press(late)).toEqual({ kind: 'gone' });
    expect(await count('leads')).toBe(1);
  });

  it('два повтора разом — один черновик и одна ссылка', async () => {
    const replies = await Promise.all([1, 2, 3].map(() => call({ ...base(), idempotency_key: KEY_A })));
    expect(new Set(replies.map((r) => r.sc.confirmation!.url)).size).toBe(1);
    expect(await count('mcp_pending_requests')).toBe(1);
  });

  it('повтор срок не продлевает: имя и телефон живут час от первого вызова, и ответ говорит, сколько осталось', async () => {
    const first = await call({ ...base(), idempotency_key: KEY_A });
    await pool.query(`UPDATE mcp_pending_requests SET expires_at = NOW() + INTERVAL '150 seconds', opened_at = NOW() - INTERVAL '1 minute'`);
    for (let i = 0; i < 3; i += 1) {
      const again = await call({ ...base(), idempotency_key: KEY_A });
      expect(again.sc.confirmation).toMatchObject({ url: first.sc.confirmation!.url, state: 'waiting', expires_in_min: 2 });
      expect(again.text).toContain('(ссылка действует 2 мин)');
      expect(again.text).toContain('срок ссылки — от первого вызова');
    }
    const { rows } = await pool.query<{ kept: boolean; opened: boolean }>(
      `SELECT expires_at < NOW() + INTERVAL '3 minutes' AS kept, opened_at IS NOT NULL AS opened FROM mcp_pending_requests`);
    expect(rows).toEqual([{ kept: true, opened: true }]);

    // Последняя минута — не «0 мин».
    await pool.query(`UPDATE mcp_pending_requests SET expires_at = NOW() + INTERVAL '20 seconds'`);
    const last = await call({ ...base(), idempotency_key: KEY_A });
    expect(last.text).toContain('(ссылка действует меньше минуты)');
    expect(last.sc.confirmation!.expires_in_min).toBe(0);

    // Срок вышел — прежний черновик удалён, повтор собирает новый на полный час.
    await pool.query(`UPDATE mcp_pending_requests SET expires_at = NOW() - INTERVAL '1 second'`);
    const fresh = await call({ ...base(), idempotency_key: KEY_A });
    expect(fresh.sc.confirmation).toMatchObject({ state: 'waiting', expires_in_min: 60 });
    expect(fresh.text).not.toContain('Это повтор');
    expect(await count('mcp_pending_requests')).toBe(1);
  });

  it('ключи не обходят порог номера: на один телефон за сутки — не больше шести заявок', async () => {
    const outcomes: boolean[] = [];
    for (let i = 0; i < 7; i += 1) {
      const sent = await press(await call({ ...base(), idempotency_key: `${KEY_A}-${i}` }));
      outcomes.push(sent.kind === 'sent' && sent.created);
    }
    expect(outcomes).toEqual([true, true, true, true, true, true, false]);
    expect(await count('leads')).toBe(6);
  });

  it('новый ключ и тот же текст — вторая заявка с другим id', async () => {
    const a = await call({ ...base(), idempotency_key: KEY_A });
    const b = await call({ ...base(), idempotency_key: KEY_B });
    expect(b.sc.confirmation!.url).not.toBe(a.sc.confirmation!.url);
    expect(await press(a)).toMatchObject({ created: true });
    expect(await press(b)).toMatchObject({ created: true });
    const { rows } = await pool.query<{ id: string; comment: string }>('SELECT id::text, comment FROM leads');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.comment).toBe(rows[1]!.comment);
  });

  it('без ключа: один текст у двух людей — две заявки; тот же человек, тур и дата — прежняя', async () => {
    const mine = await call(base());
    expect(mine.sc.confirmation!.state).toBeUndefined();
    await press(mine);
    await press(await call({ ...base(), name: 'Борис Другой', phone: '+79145557788' }));
    expect(await count('leads')).toBe(2);
    await press(await call(base()));
    expect(await count('leads')).toBe(2);
  });

  it('тот же ключ, другие данные — отказ кодом; другой человек — своя ссылка', async () => {
    const mine = await call({ ...base(), idempotency_key: KEY_A });
    const changed = await call({ ...base(), participants: 3, idempotency_key: KEY_A });
    expect(changed.isError).toBe(true);
    expect(changed.sc.error!.code).toBe('idempotency_key_reused');
    expect(changed.sc.confirmation).toBeUndefined();
    const other = await call({ ...base(), name: 'Борис Другой', phone: '+79145557788', idempotency_key: KEY_A });
    expect(other.isError).toBe(false);
    expect(other.sc.confirmation!.url).not.toBe(mine.sc.confirmation!.url);
    expect(await count('mcp_pending_requests')).toBe(2);
  });

  it('маршрут закрыт — черновика нет, причина кодом', async () => {
    await closePark();
    const r = await call({ ...base(), tour: parkTour, idempotency_key: KEY_A });
    expect(r.isError).toBe(true);
    expect(r.sc).toMatchObject({ accepted: 0, error: { code: 'route_closed' } });
    expect(r.sc.error!.message).toMatch(/закрыт на .* — заявка не создана.*«Маршруты парка «Налычево» закрыты из-за циклона/);
    expect([await count('leads'), await count('mcp_pending_requests')]).toEqual([0, 0]);
    // Тур не в этом парке закрытие не трогает.
    expect((await call(base())).isError).toBe(false);
  });

  it('закрыли между черновиком и отправкой — заявка не записана, ключ свободен', async () => {
    const draft = await call({ ...base(), tour: parkTour, idempotency_key: KEY_A });
    await closePark();
    const out = await press(draft);
    expect(out).toMatchObject({ kind: 'sent', created: false });
    expect((out as { text: string }).text).toMatch(/закрыт на/);
    expect(await count('leads')).toBe(0);
    // Повтор агента слышит о закрытии, а не «уже отправлена».
    expect((await call({ ...base(), tour: parkTour, idempotency_key: KEY_A })).sc.error!.code).toBe('route_closed');
    // Открыли — тот же ключ собирает заявку заново, и она уходит.
    await pool.query(`DELETE FROM external_alerts WHERE external_id = 'test/4466'`);
    const retry = await call({ ...base(), tour: parkTour, idempotency_key: KEY_A });
    expect(retry.sc.confirmation!.state).toBe('waiting');
    expect(await press(retry)).toMatchObject({ created: true });
    expect(await count('leads')).toBe(1);
  });

  it('места кончились — отказ с кодом no_seats, черновика нет', async () => {
    await setSeats(tour, 1);
    const r = await call({ ...base(), idempotency_key: KEY_A });
    expect(r.sc).toMatchObject({ accepted: 0, error: { code: 'no_seats' } });
    expect(await count('mcp_pending_requests')).toBe(0);
  });

  it('нажали «Отправить», а исход неизвестен — «не подтверждено», второй заявки нет', async () => {
    const r = await call({ ...base(), idempotency_key: KEY_A });
    await pool.query(`UPDATE mcp_pending_requests SET sent_at = NOW(), args = '{}'::jsonb`);
    const again = await call({ ...base(), idempotency_key: KEY_A });
    expect(again.sc.confirmation).toMatchObject({ url: r.sc.confirmation!.url, state: 'unconfirmed' });
    expect(again.text).toMatch(/пока не подтверждено/);
    // Исход может не подтвердиться вовсе, а ключ занят сутки: агенту сказано, что делать дальше.
    expect(again.text).toMatch(/ключ занят около суток после нажатия\. Новая заявка — с новым idempotency_key; прежняя могла дойти до адресата/);
    expect(again.text).toMatch(/held for about a day after the press: use a new idempotency_key/);
    expect(await count('mcp_pending_requests')).toBe(1);
  });

  it('истёкший черновик ключ не держит; ключа и телефона в базе открыто нет вне черновика', async () => {
    const r = await call({ ...base(), idempotency_key: KEY_A });
    await pool.query(`UPDATE mcp_pending_requests SET expires_at = NOW() - INTERVAL '1 minute'`);
    // Данные другие, но прежний черновик уже истёк — это новая заявка, а не конфликт.
    const next = await call({ ...base(), participants: 3, idempotency_key: KEY_A });
    expect(next.sc.confirmation).toMatchObject({ state: 'waiting' });
    expect(await press(next)).toMatchObject({ created: true });
    const { rows } = await pool.query('SELECT * FROM mcp_pending_requests');
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/9145554466|Анна/);
    expect(JSON.stringify(rows)).not.toContain(KEY_A);
    expect(JSON.stringify(rows)).not.toContain(tokenOf(r));
  });

  it('отправленная заявка помнится сутки, а не час ссылки: обе уборки её не трогают, через сутки ключ свободен', async () => {
    const first = await call({ ...base(), idempotency_key: KEY_A });
    expect(await press(first)).toMatchObject({ kind: 'sent', created: true });

    // Два часа спустя: срок ссылки (60 минут) давно вышел. Черновик другого
    // человека запускает уборку писателя, следом идёт уборка сроков хранения.
    await age('2 hours');
    await call({ ...base(), name: 'Пётр Другой', phone: '+7 914 555-44-77', idempotency_key: KEY_B });
    expect((await purge()).rows).toEqual([{ table: 'mcp_pending_requests', action: 'delete', state: 'ok', rows: 0, more: false }]);
    const census = await censusOf.runRetentionCensus(query, censusOf.RETENTION_TARGETS.filter((t) => t.table === 'mcp_pending_requests'));
    expect(census.rows).toEqual([expect.objectContaining({ state: 'ok', total: 2, over_term: 0 })]);

    const late = await call({ ...base(), idempotency_key: KEY_A });
    expect(late.isError).toBe(false);
    expect(late.sc.confirmation).toMatchObject({ url: first.sc.confirmation!.url, state: 'sent' });
    expect(late.text).toMatch(/уже отправил эту заявку, вторая не создана/);
    expect(await press(late)).toEqual({ kind: 'gone' });
    expect(await count('leads')).toBe(1);

    // Последний час суток — заявка ещё помнится.
    await age('21 hours 59 minutes');
    await purge();
    expect((await call({ ...base(), idempotency_key: KEY_A })).sc.confirmation).toMatchObject({ state: 'sent' });

    // Сутки после отправки прошли: строку убирает уборка, тот же ключ — новая заявка.
    await age('2 minutes');
    expect((await purge()).rows[0]).toMatchObject({ state: 'ok', rows: 1 });
    expect(await count('mcp_pending_requests')).toBe(0);
    const next = await call({ ...base(), idempotency_key: KEY_A });
    expect(next.sc.confirmation).toMatchObject({ state: 'waiting', expires_in_min: 60 });
  });

  it('после отправки в строке нет ни имени, ни телефона, ни текста черновика, ни слов человека', async () => {
    const first = await call({ ...base(), comment: 'едем с бабушкой Зинаидой', idempotency_key: KEY_A });
    const waiting = (await pool.query('SELECT args, draft_text FROM mcp_pending_requests')).rows[0];
    expect(JSON.stringify(waiting)).toMatch(/Анна Тестова/);
    expect(waiting.draft_text).toContain('Повторный выезд 4466');
    expect(await press(first)).toMatchObject({ kind: 'sent', created: true });

    const { rows } = await pool.query(
      `SELECT args, draft_text, (expires_at - sent_at) = INTERVAL '1 day' AS day_after_send FROM mcp_pending_requests`);
    expect(rows).toEqual([{ args: {}, draft_text: '', day_after_send: true }]);
    const whole = JSON.stringify((await pool.query('SELECT * FROM mcp_pending_requests')).rows);
    expect(whole).not.toMatch(/9145554466|Анна|Зинаид|Повторный выезд/);
  });

  it('лимит заявок с адреса: заявка снова ждёт с прежним текстом, данными и сроком — и уходит со второго нажатия', async () => {
    const ip = '10.99.44.66';
    // Пять заявок с одного адреса за час проходят, шестая упирается в лимит.
    for (const [i, guest] of ['Вера', 'Олег', 'Нина', 'Игорь', 'Лада'].entries()) {
      const d = await call({ ...base(), name: `${guest} Гостева`, phone: `+7 914 555-10-0${i}` });
      expect(await pressFrom(d, ip)).toMatchObject({ kind: 'sent', created: true });
    }
    const sixth = await call({ ...base(), idempotency_key: KEY_A });
    const row = () => pool.query(
      `SELECT args, draft_text, expires_at::text AS until, sent_at FROM mcp_pending_requests WHERE args_fingerprint IS NOT NULL`);
    const before = (await row()).rows;
    expect(before).toHaveLength(1);
    expect(before[0].draft_text).toContain('Повторный выезд 4466');

    expect(await pressFrom(sixth, ip)).toMatchObject({ kind: 'retry' });
    expect((await row()).rows).toEqual(before);
    // Повтор агента видит ту же ждущую заявку, человек — тот же черновик на странице.
    expect((await call({ ...base(), idempotency_key: KEY_A })).sc.confirmation).toMatchObject({ url: sixth.sc.confirmation!.url, state: 'waiting' });
    // С другого адреса та же ссылка отправляет заявку: шесть заявок, не семь.
    expect(await press(sixth)).toMatchObject({ kind: 'sent', created: true });
    expect(await count('leads')).toBe(6);
  });

  it('срок ссылки вышел, пока заявка была забрана: в ожидание она не возвращается, а ключ свободен', async () => {
    const { claimPendingRequest, releasePendingRequest, markPendingRecorded } = await import('@/lib/mcp/pending-request');
    const first = await call({ ...base(), idempotency_key: KEY_A });
    await pool.query(`UPDATE mcp_pending_requests SET opened_at = NOW() - INTERVAL '10 seconds', expires_at = NOW() + INTERVAL '1 second'`);
    const claim = await claimPendingRequest(tokenOf(first));
    expect(claim.kind).toBe('claimed');
    if (claim.kind !== 'claimed') return;
    await new Promise((r) => setTimeout(r, 1200));
    expect(await releasePendingRequest(tokenOf(first), claim)).toBe(false);
    const { rows } = await pool.query('SELECT args, draft_text, sent_at IS NOT NULL AS sent FROM mcp_pending_requests');
    expect(rows).toEqual([{ args: {}, draft_text: '', sent: true }]);
    // Отправка до записи не дошла — так и отмечено: тот же ключ собирает заявку заново.
    await markPendingRecorded(tokenOf(first), false);
    const again = await call({ ...base(), idempotency_key: KEY_A });
    expect(again.sc.confirmation).toMatchObject({ state: 'waiting', expires_in_min: 60 });
    expect(await count('leads')).toBe(0);
  });
});
