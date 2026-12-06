/**
 * Вход в бота по ссылке тура или компании (05.12) на настоящем PostgreSQL —
 * `lib/kuzmich/start-context-entry`. Новые запросы модуля судятся сервером,
 * а не моком (CLAUDE.md §4, случай 24.08):
 *   - тур живой компании — исход «тур», строка списка с её именем;
 *   - тур приостановленной компании — «страница открыта по ссылке», а не «нет»;
 *   - компания с открытой карточкой — её туры на витрине; закрытая карточка
 *     (is_public = false) с живым туром — «туров нет», как неизвестный адрес;
 *   - запись приветствия в историю и отказ от повтора — на настоящей таблице.
 *
 * Запуск: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл
 * честно пропускается (не прогнан, а не зелёный).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[start-context-entry.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'start_context_entry_test';
const P = {
  live: { id: 'c5120000-0000-4000-8000-000000000001', slug: 'entry-test-live', status: 'active', isPublic: true },
  suspended: { id: 'c5120000-0000-4000-8000-000000000002', slug: 'entry-test-suspended', status: 'suspended', isPublic: true },
  closed: { id: 'c5120000-0000-4000-8000-000000000003', slug: 'entry-test-closed', status: 'active', isPublic: false },
} as const;
type Kind = keyof typeof P;

withPg('вход по ссылке тура и компании — запросы на настоящей базе', () => {
  let pool: import('pg').Pool;
  const tour = {} as Record<Kind, number>;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    for (const k of Object.keys(P) as Kind[]) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'operator', '{}'::jsonb, $3, $4, TRUE, $5)`,
        [P[k].id, `Вход Тест ${k}`, P[k].slug, P[k].isPublic, P[k].status],
      );
      const { rows } = await pool.query<{ id: number }>(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit,
                                     min_participants, max_participants, duration_hours, difficulty,
                                     is_active, is_published)
         VALUES ($1, $2, $3, 'jeep_safari', 4500, 'per_person', 1, 10, 8, 'easy', TRUE, TRUE)
         RETURNING id`,
        [P[k].id, `Вход тест тур ${k}`, `entry-test-tour-${k}`],
      );
      tour[k] = Number(rows[0].id);
    }
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  it('тур живой компании — исход «тур», строка списка с её именем и ценой', async () => {
    const { startContextEntry } = await import('@/lib/kuzmich/start-context-entry');
    const e = await startContextEntry({ kind: 'tour', tourId: tour.live }, 'telegram');
    expect(e.outcome).toBe('tour');
    expect(e.text).toMatch(/- Вход тест тур live — Вход Тест live — 4\s500 ₽/);
  });

  it('тур приостановленной компании — «страница открыта по ссылке», без названия тура', async () => {
    const { startContextEntry } = await import('@/lib/kuzmich/start-context-entry');
    const e = await startContextEntry({ kind: 'tour', tourId: tour.suspended }, 'max');
    expect(e.outcome).toBe('tour_by_link');
    expect(e.text).not.toContain('Вход тест тур');
    expect(e.buttons[0]).toMatchObject({ url: expect.stringContaining('/catalog/tours/entry-test-tour-suspended') });
  });

  it('номера нет вовсе — «нет»', async () => {
    const { startContextEntry } = await import('@/lib/kuzmich/start-context-entry');
    expect((await startContextEntry({ kind: 'tour', tourId: 999_999_999 }, 'telegram')).outcome).toBe('missing');
  });

  it('компания с открытой карточкой — её тур; закрытая карточка и приостановленная — «туров нет»', async () => {
    const { startContextEntry } = await import('@/lib/kuzmich/start-context-entry');
    const live = await startContextEntry({ kind: 'partner', slug: P.live.slug }, 'telegram');
    expect(live.outcome).toBe('partner');
    expect(live.text).toContain('Вход тест тур live');
    for (const k of ['closed', 'suspended'] as const) {
      const e = await startContextEntry({ kind: 'partner', slug: P[k].slug }, 'telegram');
      expect(e.outcome, k).toBe('missing');
      expect(e.text, k).not.toContain('Вход Тест');
    }
  });

  it('приветствие пишется в историю один раз: строка ассистента с id человека, без имени', async () => {
    const { rememberEntry, resetEntryLimits } = await import('@/lib/kuzmich/start-context-entry');
    resetEntryLimits();
    const chatId = 51205;
    expect(await rememberEntry({ channel: 'max', chatId, mode: 'max', userId: chatId, text: 'ПРИВЕТСТВИЕ' })).toBe('written');
    expect(await rememberEntry({ channel: 'max', chatId, mode: 'max', userId: chatId, text: 'ПРИВЕТСТВИЕ' })).toBe('duplicate');
    const { rows } = await pool.query(
      `SELECT role, content, user_id, user_name, platform FROM tg_conversations WHERE chat_id = $1`, [chatId],
    );
    expect(rows).toEqual([{ role: 'assistant', content: 'ПРИВЕТСТВИЕ', user_id: String(chatId), user_name: null, platform: 'max' }]);
  });
});
