/**
 * Брифинг «AI Спасатель — Начальник SAR» (14.12).
 *
 * Текстовый водопад при отказе всех провайдеров не кидает исключение, а
 * возвращает строку «Извините, сервис временно недоступен…». Роут проверял
 * только истинность ответа, и заглушка уходила на дашборд как сводка вместо
 * задуманного фолбэка «Синтез AI недоступен — сырые данные» с алертами и 112.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const callAIWaterfallMock = vi.fn();
vi.mock('@/lib/ai/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/providers')>();
  return { ...actual, callAIWaterfall: (...a: unknown[]) => callAIWaterfallMock(...a) };
});
vi.mock('@/lib/auth/middleware', () => ({
  requireAdmin: vi.fn(async () => ({ userId: 'admin', role: 'admin' })),
}));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: vi.fn(async () => ({ rows: [{ title: 'Штормовое предупреждение', severity: 3, description: 'Ветер' }] })) },
}));

import { GET } from '@/app/api/agents/rescue-briefing/route';

const req = (type = 'sos') => new NextRequest('http://localhost/api/agents/rescue-briefing?type=' + type);

describe('rescue-briefing: заглушка водопада — это отказ', () => {
  beforeEach(() => callAIWaterfallMock.mockReset());

  it('заглушка «Извините, сервис временно недоступен» → сырые данные + алерты + 112', async () => {
    callAIWaterfallMock.mockResolvedValue('Извините, сервис временно недоступен. Попробуйте позже.');
    const res = await GET(req());
    const json = await res.json() as { success: boolean; response: string };
    expect(json.success).toBe(true);
    expect(json.response).not.toContain('Извините, сервис временно недоступен');
    expect(json.response.startsWith('Синтез AI недоступен — сырые данные')).toBe(true);
    expect(json.response).toContain('Штормовое предупреждение');
    expect(json.response).toContain('112');
  });

  it('вторая sentinel-строка «Сервис временно недоступен» тоже отказ', async () => {
    callAIWaterfallMock.mockResolvedValue('Сервис временно недоступен.');
    const json = await (await GET(req('weather'))).json() as { response: string };
    expect(json.response.startsWith('Синтез AI недоступен — сырые данные')).toBe(true);
  });


  it('настоящий ответ модели отдаётся как есть', async () => {
    callAIWaterfallMock.mockResolvedValue('1. Активен один алерт.');
    const json = await (await GET(req())).json() as { response: string };
    expect(json.response).toBe('1. Активен один алерт.');
  });
});

