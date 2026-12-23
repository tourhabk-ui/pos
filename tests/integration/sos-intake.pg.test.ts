/**
 * Приём SOS пишет сигнал в настоящую базу — и с предельными значениями.
 *
 * Мок принял бы любое число в любую колонку. Здесь судит сервер: точность в
 * границах numeric(10,2), источник — под CHECK, нулевой байт, который PostgreSQL
 * не хранит, и адрес, который не адрес. Отказ записи по любому из них — это SOS
 * без строки в sos_events, то есть невидимый для Watchdog.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

const holder = vi.hoisted(() => ({ pool: null as null | Pool }));
vi.mock('@/lib/database', () => ({ query: (sql: string, params?: unknown[]) => holder.pool!.query(sql, params) }));
vi.mock('@/lib/auth', () => ({ verifyAuth: async () => ({ isAuthenticated: false, userId: null, role: null, email: null }) }));

import { POST as sos } from '@/app/api/safety/sos/route';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
const TEST_DB = 'sos_intake_test';

if (!PG_URL) {
  console.warn('[sos-intake] KERNEL_PG_TEST_URL не задан — тест ПРОПУЩЕН (не прогнан, а не зелёный)');
}

withPg('приём SOS на настоящем PostgreSQL', () => {
  const tokens = { bot: process.env.TELEGRAM_BOT_TOKEN };

  beforeAll(async () => {
    delete process.env.TELEGRAM_BOT_TOKEN; // тревога здесь не судится и никуда не уходит
    holder.pool = new Pool({ connectionString: await createTestDatabase(PG_URL, TEST_DB) });
  }, 300_000);

  afterAll(async () => {
    if (tokens.bot !== undefined) process.env.TELEGRAM_BOT_TOKEN = tokens.bot;
    await holder.pool?.end();
    await dropTestDatabase(PG_URL, TEST_DB);
  });

  let ip = 0;
  async function record(body: unknown, xff = `203.0.113.${ip += 1}`) {
    const res = await sos(new NextRequest('https://vedarai.ru/api/safety/sos', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': xff }, body: JSON.stringify(body),
    }));
    const json = await res.json() as { success: boolean; event_id?: string };
    expect(json, JSON.stringify(body).slice(0, 120)).toMatchObject({ success: true });
    const { rows } = await holder.pool!.query('SELECT * FROM sos_events WHERE id = $1', [json.event_id]);
    return rows[0] as Record<string, unknown>;
  }

  it('два номера, предельные значения и нулевой байт ложатся строкой', async () => {
    const phone = '+7 (914) 000-00-00, +7 (962) 111-11-11';
    const row = await record({
      lat: -90, lng: 180, accuracy: 99_999_999, tourist_phone: phone, tourist_name: 'я'.repeat(6000),
      message: `помо\0гите ${'😀'.repeat(6000)}`, emergency_type: '\0', sessionId: 'с\0'.repeat(600), relayed_by: 'у'.repeat(600),
    });
    expect(row).toMatchObject({ lat: '-90.0000000', lng: '180.0000000', accuracy: '99999999.00', tourist_phone: phone, source: 'direct', notes: null, status: 'sent' });
    expect(String(row.message)).toMatch(/^помогите 😀/);
  });

  it('негодные значения всех полей — строка есть, в notes названы поля', async () => {
    const row = await record({ lat: 91, lng: '158', accuracy: 1e30, source: 'bluetooth', tourist_phone: ['+79990001122'], message: {} }, 'unknown');
    expect(row).toMatchObject({ lat: null, lng: null, accuracy: null, source: 'direct', tourist_phone: null, ip_address: null, status: 'sent' });
    expect(row.notes).toBe('Не разобрано в сигнале: широта, долгота, точность, сообщение, телефон, источник');
  });
});
