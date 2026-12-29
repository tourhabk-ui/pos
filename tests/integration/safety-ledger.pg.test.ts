/**
 * Safety Decision Ledger (925) на настоящем PostgreSQL.
 *
 * Regex-сторож (safety-ledger.test.ts) держит форму кода и точки врезки;
 * здесь — append-only на уровне БД (мокать нельзя, прецедент 42P08 из
 * CLAUDE.md: вывод типов/констрейнтов повторяет только настоящий сервер) и
 * fail-soft appendSafetyEvent на реальном нарушении констрейнта.
 *
 * Запуск ТРЕБУЕТ базы: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db.
 * Без неё файл честно пропускается (третье состояние §4.0 — «не прогнано»,
 * а не «прошло»).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

if (!PG_URL) {
  console.warn('[safety-ledger.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

if (PG_URL) {
  process.env.DATABASE_URL = PG_URL;
  process.env.DATABASE_SSL = 'false';
}

type Ledger = typeof import('@/lib/safety/ledger');

withPg('Safety Decision Ledger на настоящем PostgreSQL', () => {
  let ledger: Ledger;
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    pool = new Pool({ connectionString: PG_URL, max: 4 });
    await pool.query(readFileSync(join(process.cwd(), 'migrations', '925_safety_decision_events.sql'), 'utf-8'));
    await pool.query(readFileSync(join(process.cwd(), 'migrations', '1633_safety_ledger_prune.sql'), 'utf-8'));
    ledger = await import('@/lib/safety/ledger');
  });

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await pool.end().catch(() => undefined);
  });

  it('appendSafetyEvent пишет строку и возвращает id', async () => {
    const res = await ledger.appendSafetyEvent({
      entityId: null,
      eventType: 'source_observed',
      actorType: 'source',
      actorId: 'pg-test',
      details: { note: 'first' },
    });
    expect(res.ok).toBe(true);
    expect(res.id).toBeTypeOf('number');

    const { rows } = await pool.query('SELECT event_type, actor_type, actor_id FROM safety_decision_events WHERE id = $1', [res.id]);
    expect(rows[0]).toMatchObject({ event_type: 'source_observed', actor_type: 'source', actor_id: 'pg-test' });
  });

  it('append-only: UPDATE и DELETE отклоняет сама БД', async () => {
    const res = await ledger.appendSafetyEvent({ entityId: null, eventType: 'fetch_failed', actorType: 'source', actorId: 'pg-test' });
    expect(res.ok).toBe(true);

    await expect(pool.query(`UPDATE safety_decision_events SET decision_reason = 'tamper' WHERE id = $1`, [res.id]))
      .rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM safety_decision_events WHERE id = $1`, [res.id]))
      .rejects.toThrow(/append-only/);
  });

  it('fail-soft: реальное нарушение констрейнта не бросает исключение, возвращает {ok:false}', async () => {
    // prior_event_id ссылается на несуществующую строку — настоящее нарушение
    // FK, не мок. appendSafetyEvent обязан поймать это сам и не уронить
    // вызывающий safety-критичный конвейер.
    const res = await ledger.appendSafetyEvent({
      entityId: null,
      eventType: 'risk_classified',
      actorType: 'system',
      priorEventId: 999_999_999,
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toBeTruthy();
  });

  it('hashPayload детерминирован независимо от порядка ключей', () => {
    const a = ledger.hashPayload({ title: 'X', alert_type: 'fire_danger' });
    const b = ledger.hashPayload({ alert_type: 'fire_danger', title: 'X' });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('1633: уходят только пульс и дословные повторы старше 90 дней, прочее база не отдаёт', async () => {
    const hash = `prune-${Date.now()}`;
    // Журнал пополняется и между прогонами: судим только свои строки.
    const mine: string[] = [];
    const add = async (label: string, r: { type: string; days: number; entity?: string; hash?: string | null; prior?: string; actor?: string; reason?: string; details?: object }) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO safety_decision_events (entity_id, event_type, actor_type, actor_id, payload_hash, prior_event_id, decision_reason, details, created_at, source_url)
         VALUES ($1, $2, 'system', $3, $4, $5, $6, $7, NOW() - make_interval(days => $8::int), $9) RETURNING id::text`,
        [r.entity ?? null, r.type, r.actor ?? 'prune', r.hash === undefined ? hash : r.hash, r.prior ?? null, r.reason ?? null, JSON.stringify(r.details ?? {}), r.days, label]);
      mine.push(rows[0]!.id);
      return rows[0]!.id;
    };
    // Первая цепочка поста и два её перечитывания.
    const n1 = await add('keep-n1', { type: 'signal_normalized', days: 120, details: { title: 'Циклон' } });
    await add('keep-r1', { type: 'risk_classified', days: 120, prior: n1, details: { severity: 2 } });
    await add('keep-pub', { type: 'published', days: 120, prior: n1, entity: '77' });
    const n2 = await add('drop-n2', { type: 'signal_normalized', days: 119, details: { title: 'Циклон' } });
    await add('drop-r2', { type: 'risk_classified', days: 119, prior: n2, details: { severity: 2 } });
    await add('keep-d1', { type: 'dedup_skipped', days: 119, entity: '77', reason: 'срок продлён', details: { extended_expires_at: '1' } });
    await add('drop-d2', { type: 'dedup_skipped', days: 118, entity: '77', reason: 'срок продлён', details: { extended_expires_at: '2' } });
    await add('keep-other-alert', { type: 'dedup_skipped', days: 118, entity: '79', reason: 'срок продлён', details: { extended_expires_at: '2' } });
    // Перемены — история, а не повтор.
    await add('keep-regrade', { type: 'dedup_skipped', days: 118, entity: '77', reason: 'разряд поднят', details: { extended_expires_at: '2', regraded_to_severity: 3 } });
    await add('keep-r3', { type: 'risk_classified', days: 118, details: { severity: 3 } });
    // Разряд вернулся к прежнему: это третья перемена, а не повтор первой записи.
    await add('keep-r4-back', { type: 'risk_classified', days: 117, details: { severity: 2 } });
    await add('drop-r5', { type: 'risk_classified', days: 116, details: { severity: 2 } });
    // Повтор, на который ссылается «опубликовано», остаётся вместе с ним.
    const n3 = await add('keep-n3', { type: 'signal_normalized', days: 117, details: { title: 'Циклон' } });
    await add('keep-pub3', { type: 'published', days: 117, prior: n3, entity: '78' });
    // Пульс, запись PTWC с отпечатком, рассылка людям, свежие строки.
    // Первая отметка источника остаётся: по ней видно, что звено записывалось.
    const actor = `src-${hash}`;
    await add('keep-first-pulse', { type: 'source_observed', days: 101, hash: null, actor });
    await add('drop-pulse', { type: 'source_observed', days: 100, hash: null, actor });
    await add('keep-first-fail', { type: 'fetch_failed', days: 101, hash: null, actor });
    await add('drop-fail', { type: 'fetch_failed', days: 100, hash: null, actor });
    await add('keep-ptwc', { type: 'source_observed', days: 100, hash: `${hash}-ptwc` });
    await add('keep-told', { type: 'traveller_notified', days: 100, hash: null, entity: '77' });
    await add('keep-suppressed', { type: 'dedup_skipped', days: 100, hash: null, entity: '77' });
    await add('keep-fresh', { type: 'source_observed', days: 80, hash: null });
    await add('keep-fresh-repeat', { type: 'signal_normalized', days: 80, details: { title: 'Циклон' } });

    await expect(pool.query(`DELETE FROM safety_decision_events WHERE id::text = ANY($1::text[]) AND source_url = 'keep-pub'`, [mine])).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM safety_decision_events WHERE id::text = ANY($1::text[]) AND source_url = 'keep-fresh'`, [mine])).rejects.toThrow(/append-only/);
    await expect(pool.query(`UPDATE safety_decision_events SET decision_reason = 'x' WHERE id::text = ANY($1::text[]) AND source_url = 'drop-pulse'`, [mine])).rejects.toThrow(/append-only/);

    const { PURGE_STEPS, runRetentionPurge } = await import('@/lib/legal/retention-purge');
    const steps = PURGE_STEPS.filter((x) => x.table === 'safety_decision_events');
    const query = (sql: string, params: unknown[]) => (sql.startsWith('INSERT INTO retention_purge_log')
      ? Promise.resolve({ rows: [], rowCount: 1 }) : pool.query(sql, params));
    // Два прогона: повтор-родитель уходит после своих потомков.
    for (let i = 0; i < 2; i++) expect((await runRetentionPurge(query, { apply: true, steps })).failed).toBe(0);
    const { rows } = await pool.query<{ a: string }>(`SELECT source_url AS a FROM safety_decision_events WHERE id::text = ANY($1::text[])`, [mine]);
    const left = rows.map((r) => r.a);
    expect(left.filter((x) => x.startsWith('drop'))).toEqual([]);
    expect(left.sort()).toEqual(['keep-d1', 'keep-first-fail', 'keep-first-pulse', 'keep-fresh', 'keep-fresh-repeat', 'keep-n1', 'keep-n3', 'keep-other-alert', 'keep-ptwc', 'keep-pub', 'keep-pub3',
      'keep-r1', 'keep-r3', 'keep-r4-back', 'keep-regrade', 'keep-suppressed', 'keep-told']);
    expect((await runRetentionPurge(query, { apply: true, steps })).total).toBe(0);
  });
});
