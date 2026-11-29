// @vitest-environment node
/**
 * Генерация AI-картинок мест выключена решением владельца 29.07 (#878).
 * Обе двери генератора отвечают 423 и не доходят ни до выборки мест, ни до
 * генерации: ручной запуск cron-place-images.yml и POST админа (в том числе
 * routeId + force, который мог бы затереть настоящий снимок героя).
 * В cron-роуте 401 без ключа остаётся первым — по нему workflow ждёт деплой.
 *
 * Ни сети, ни базы: генератор и админская проверка подменены.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const m = vi.hoisted(() => ({
  generateAndStoreRouteImage: vi.fn(),
  getRoutesWithoutImages: vi.fn(),
  requireAdmin: vi.fn(),
  dbQuery: vi.fn(),
}));

vi.mock('@/lib/services/ingest/ai-image-generator', async (orig) => {
  const real = await orig<typeof import('@/lib/services/ingest/ai-image-generator')>();
  return {
    PLACE_IMAGE_GENERATION_ENABLED: real.PLACE_IMAGE_GENERATION_ENABLED,
    PLACE_IMAGE_GENERATION_OFF_TEXT: real.PLACE_IMAGE_GENERATION_OFF_TEXT,
    generateAndStoreRouteImage: m.generateAndStoreRouteImage,
    getRoutesWithoutImages: m.getRoutesWithoutImages,
  };
});
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: m.requireAdmin }));
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => m.dbQuery(...a) }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));

import { PLACE_IMAGE_GENERATION_ENABLED, PLACE_IMAGE_GENERATION_OFF_TEXT } from '@/lib/services/ingest/ai-image-generator';
import { POST as cronPost } from '@/app/api/cron/backfill-place-images/route';
import { GET as adminGet, POST as adminPost } from '@/app/api/admin/generate-images/route';

const SECRET = 'cron-test';
const ROUTE = { id: 'r1', title: 'Авачинский', location_type: 'volcano', description: '' };

function req(url: string, body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`https://vedarai.ru${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', SECRET);
  for (const f of Object.values(m)) f.mockReset();
  m.requireAdmin.mockResolvedValue({ userId: '11111111-1111-4111-8111-111111111111', role: 'admin' });
  m.getRoutesWithoutImages.mockResolvedValue([ROUTE]);
  m.generateAndStoreRouteImage.mockResolvedValue({ routeId: 'r1', prompt: 'p', bytes: 1, cached: false });
  m.dbQuery.mockResolvedValue({ rows: [ROUTE], rowCount: 1 });
});
afterEach(() => vi.unstubAllEnvs());

describe('константа выключателя', () => {
  it('генерация выключена, текст называет решение 29.07 и #878', () => {
    expect(PLACE_IMAGE_GENERATION_ENABLED).toBe(false);
    expect(PLACE_IMAGE_GENERATION_OFF_TEXT).toMatch(/29\.07/);
    expect(PLACE_IMAGE_GENERATION_OFF_TEXT).toMatch(/#878/);
  });
});

describe('POST /api/cron/backfill-place-images', () => {
  it('без ключа — 401 первым (workflow ждёт деплой по 401)', async () => {
    const res = await cronPost(req('/api/cron/backfill-place-images', {}));
    expect(res.status).toBe(401);
  });

  it('с ключом — 423, disabled, выборка и генерация не вызваны', async () => {
    const res = await cronPost(req('/api/cron/backfill-place-images', { batch: 6 }, { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(423);
    const body = await res.json();
    expect(body).toMatchObject({ success: false, disabled: true, generated: 0, failed: 0, processed: 0, remaining: 0, error: PLACE_IMAGE_GENERATION_OFF_TEXT });
    expect(m.getRoutesWithoutImages).not.toHaveBeenCalled();
    expect(m.generateAndStoreRouteImage).not.toHaveBeenCalled();
  });
});

describe('POST /api/admin/generate-images', () => {
  it('не админ — ответ requireAdmin как есть', async () => {
    m.requireAdmin.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }));
    const res = await adminPost(req('/api/admin/generate-images', {}));
    expect(res.status).toBe(403);
    expect(m.generateAndStoreRouteImage).not.toHaveBeenCalled();
  });

  it('пачка — 423, disabled, выборка и генерация не вызваны', async () => {
    const res = await adminPost(req('/api/admin/generate-images', { batch: 10 }));
    expect(res.status).toBe(423);
    expect(await res.json()).toMatchObject({ success: false, disabled: true, error: PLACE_IMAGE_GENERATION_OFF_TEXT });
    expect(m.getRoutesWithoutImages).not.toHaveBeenCalled();
    expect(m.generateAndStoreRouteImage).not.toHaveBeenCalled();
  });

  it('routeId + force — 423, настоящий снимок не перезаписывается', async () => {
    const res = await adminPost(req('/api/admin/generate-images', { routeId: 'r1', force: true }));
    expect(res.status).toBe(423);
    expect(m.dbQuery).not.toHaveBeenCalled();
    expect(m.generateAndStoreRouteImage).not.toHaveBeenCalled();
  });

  it('GET (статус) работает как раньше — только чтение', async () => {
    const res = await adminGet(new NextRequest('https://vedarai.ru/api/admin/generate-images'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, missing: 1 });
    expect(m.generateAndStoreRouteImage).not.toHaveBeenCalled();
  });
});
