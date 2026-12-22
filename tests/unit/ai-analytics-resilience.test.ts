/**
 * /api/admin/ai-analytics: отказ одного источника не гасит страницу и не
 * становится нулём. До 22.12 отказ отдавал пустые строки, а `_errors` экран не
 * читал — сломанный запрос выглядел как «никто не писал». Судится вызовом роута.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin', role: 'admin' }) }));

const call = async () => {
  const { GET } = await import('@/app/api/admin/ai-analytics/route');
  const res = await GET(new NextRequest('http://localhost/api/admin/ai-analytics'));
  return { status: res.status, body: await res.json() };
};

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => { query.mockReset(); log = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { log.mockRestore(); });

describe('ai-analytics устойчивость', () => {
  it('источники прочитались и пусты — нули, а не «не прочиталось»', async () => {
    query.mockResolvedValue({ rows: [] });
    const { body } = await call();
    expect(body.failed).toEqual([]);
    expect(body.channels.telegram).toEqual({ chats: 0, msgs: 0, last: null });
    expect(body.channels.probes).toEqual({ web: 0, a2a: 0 });
  });

  it('упала переписка мессенджеров — null только у неё, причина названа, сайт цел', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('GROUP BY 1') && sql.includes('tg_conversations')) throw Object.assign(new Error('x'), { code: '42703' });
      if (sql.includes('AS channel') && sql.includes('FROM chat_sessions') && !sql.includes('WITH d')) {
        return { rows: [{ channel: 'web', chats: 3, msgs: 5, last: '2026-12-22T10:00:00Z' }] };
      }
      return { rows: [] };
    });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body.failed).toEqual(['Telegram, MAX и WhatsApp']);
    expect(body.channels.telegram).toBeNull();
    expect(body.channels.max).toBeNull();
    expect(body.channels.web).toEqual({ chats: 3, msgs: 5, last: '2026-12-22T10:00:00Z' });
    expect(log).toHaveBeenCalledWith(expect.any(String), 'Telegram, MAX и WhatsApp', 'SQLSTATE', '42703');
  });

  it('база не отвечает совсем — ни одного нуля', async () => {
    query.mockRejectedValue(new Error('нет соединения'));
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body.failed).toHaveLength(7);
    expect(body.channels).toEqual({
      telegram: null, max: null, whatsapp: null, web: null, widget: null, a2a: null, probes: { web: null, a2a: null },
    });
    expect([body.trend, body.memory, body.topActivities, body.utmSources]).toEqual([null, null, null, null]);
  });
});
