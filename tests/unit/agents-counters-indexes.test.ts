// @vitest-environment node
/**
 * 1522: индексы по времени под счётчики агентов (#3970, п. 5 ревью).
 *
 * Сторож держит не «индексы существуют», а «условия частичных индексов
 * совпадают с запросами счётчика» — иначе Postgres индекс не возьмёт, и он
 * станет мёртвым грузом (как в hot-path-indexes). Плюс правило миграций:
 * CONCURRENTLY, IF NOT EXISTS, без BEGIN и без точки с запятой в комментариях.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DELIVERY_SOURCES } from '@/lib/agents/agents-outreach-counters';

const MIG = readFileSync(join(process.cwd(), 'migrations/1522_agents_counters_time_indexes.sql'), 'utf-8');
const SQL = (key: keyof typeof DELIVERY_SOURCES) => DELIVERY_SOURCES[key].sql;
const code = MIG.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const comments = MIG.split('\n').filter((l) => l.trim().startsWith('--')).join('\n');

describe('1522: индексы совпадают с запросами счётчика', () => {
  it('ровно семь CREATE INDEX CONCURRENTLY IF NOT EXISTS, без транзакции', () => {
    expect(code.match(/CREATE INDEX CONCURRENTLY IF NOT EXISTS/g) ?? []).toHaveLength(7);
    expect(code.match(/CREATE INDEX/g) ?? []).toHaveLength(7);
    expect(code).not.toMatch(/\bBEGIN\b|\bCOMMIT\b|\bDROP\b|\bALTER\b/);
    expect(comments).not.toContain(';');
  });

  it('smart-notify: (created_at) WHERE channel = telegram', () => {
    expect(code).toMatch(/ON smart_notifications_log \(created_at\)\s+WHERE channel = 'telegram'/);
    expect(SQL('smart-notify')).toMatch(/channel = 'telegram'/);
    expect(SQL('smart-notify')).toMatch(/created_at > NOW\(\)/);
  });

  it('trip-reminders: (created_at) WHERE outcome = sent', () => {
    expect(code).toMatch(/ON trip_situation_notices \(created_at\)\s+WHERE outcome = 'sent'/);
    expect(SQL('trip-reminders')).toMatch(/outcome = 'sent'/);
  });

  it('crm-reminders: входящие по sent_at, задачи по reminded_at', () => {
    expect(code).toMatch(/ON crm_inbox_reminders \(sent_at\);/);
    expect(code).toMatch(/ON crm_tasks \(reminded_at\)\s+WHERE reminded_at IS NOT NULL/);
    expect(SQL('crm-reminders')).toMatch(/sent_at > NOW\(\)/);
    expect(SQL('crm-reminders')).toMatch(/reminded_at > NOW\(\)/);
  });

  it('checkin-watchdog: (sent_at) WHERE status = sent', () => {
    expect(code).toMatch(/ON route_registration_notifications \(sent_at\)\s+WHERE status = 'sent'/);
    expect(SQL('checkin-watchdog')).toMatch(/status = 'sent'/);
    expect(SQL('checkin-watchdog')).toMatch(/sent_at > NOW\(\)/);
  });

  it('engagement и tour-review-request: IS NOT NULL как в запросе', () => {
    expect(code).toMatch(/ON kuzmich_engagement_signals \(pushed_at\)\s+WHERE pushed_at IS NOT NULL/);
    expect(SQL('engagement')).toMatch(/pushed_at IS NOT NULL/);
    expect(code).toMatch(/ON operator_bookings \(review_requested_at\)\s+WHERE review_requested_at IS NOT NULL/);
    expect(SQL('tour-review-request')).toMatch(/review_requested_at IS NOT NULL/);
  });
});
