/**
 * SOS с пустыми полями (null) принимается, а не отбивается 400.
 *
 * /sos при отказе GPS и незаполненных имени/телефоне шлёт
 * { lat: null, lng: null, accuracy: null, tourist_name: null, tourist_phone: null }.
 * Схема роута держала поля как .optional(), и Zod отвечал 400
 * «expected string, received null»: сигнал не писался в sos_events и не уходил
 * в Telegram, а турист видел «Сохранено — отправим при появлении сети».
 * Досыл офлайн-очереди (pending-queue requestFor и зеркало в public/sw.js)
 * шлёт то же тело — уже сохранённые на телефонах сигналы должны дойти.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/database', () => ({
  query: vi.fn(async () => ({ rows: [{ id: 'sos-null-1' }] })),
}));
vi.mock('@/lib/auth', () => ({
  verifyAuth: vi.fn(async () => ({ isAuthenticated: false, userId: null, role: null, email: null })),
}));

import { POST } from '@/app/api/safety/sos/route';
import { query } from '@/lib/database';
import { requestFor, type PendingSOS } from '@/lib/offline/pending-queue';

const envBefore = { ...process.env };
let tgTexts: string[] = [];

function sos(ip: string, body: unknown) {
  return POST(new NextRequest('https://vedarai.ru/api/safety/sos', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  tgTexts = [];
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_CHAT_ID = '-100';
  delete process.env.TELEGRAM_ADMIN_CHAT_ID;
  delete process.env.TELEGRAM_API_BASE;
  vi.mocked(query).mockClear();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    tgTexts.push((JSON.parse(String(init.body)) as { text: string }).text);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
  }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env = { ...envBefore };
});

describe('POST /api/safety/sos принимает null в необязательных полях', () => {
  it('тело /sos без GPS, имени и телефона — 200, запись в БД и тревога в Telegram', async () => {
    const res = await sos('203.0.113.21', {
      lat: null, lng: null, accuracy: null, tourist_name: null, tourist_phone: null,
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);

    const insert = vi.mocked(query).mock.calls.find(([sql]) => String(sql).includes('INSERT INTO sos_events'));
    expect(insert).toBeDefined();
    const params = insert![1] as unknown[];
    // lat, lng, accuracy, tourist_name, tourist_phone — пустые, но строка пишется
    expect(params[2] ?? null).toBeNull();
    expect(params[3] ?? null).toBeNull();
    expect(params[4] ?? null).toBeNull();
    expect(params[9] ?? null).toBeNull();
    expect(params[10] ?? null).toBeNull();

    const tg = tgTexts.join('\n');
    expect(tg).toContain('Имя: не указано');
    expect(tg).toContain('нет координат');
  });

  it('все необязательные поля null разом (включая latitude/longitude и поля меша) — не 400', async () => {
    const res = await sos('203.0.113.22', {
      latitude: null, longitude: null, lat: null, lng: null, accuracy: null,
      message: null, emergency_type: null, sessionId: null,
      tourist_name: null, tourist_phone: null, source: null, relayed_by: null,
    });
    expect(res.status).not.toBe(400);
    expect(res.status).toBe(200);
  });

  it('досыл офлайн-очереди с null — тело из requestFor принимается', async () => {
    const item: PendingSOS = {
      id: 'sos_1_abc', queuedAt: Date.now(),
      lat: null, lng: null, accuracy: null,
      tourist_name: null, tourist_phone: null, message: null,
    };
    const { url, body } = requestFor(item);
    expect(url).toBe('/api/safety/sos');
    const res = await sos('203.0.113.23', JSON.parse(body));
    expect(res.status).toBe(200);
  });

  it('null — «не указано», а не «не разобрано»: дежурному о нём не говорят', async () => {
    await sos('203.0.113.24', { lat: null, tourist_phone: null });
    expect(tgTexts.join('\n')).not.toContain('Не разобрано');
    // Негодное значение — другое дело: сигнал принят, поле названо
    // (tests/unit/sos-intake-never-rejects.test.ts). До 23.12 здесь было 400.
    expect((await sos('203.0.113.25', { lat: 'abc', tourist_phone: null })).status).toBe(200);
    expect(tgTexts.at(-1)).toContain('Не разобрано в сигнале: широта');
  });
});
