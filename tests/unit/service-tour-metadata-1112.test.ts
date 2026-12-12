// @vitest-environment node
/**
 * Метаданные карточек служебного тура проверки оплаты — вызовом
 * generateMetadata (владелец 11.12.2026, «служебный убираем»).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const poolQuery = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));

import { SERVICE_TOUR_SLUG, SERVICE_TOUR_TITLE } from '@/lib/tours/service-tour';

const base = {
  id: 77, operator_id: 5, short_description: null, description: 'Описание тура для проверки.',
  activity_type: 'sightseeing', base_price: '1', price_unit: null, duration_hours: null,
  photos: [], tour_image: null, operator_verified: false, operator_slug: null, operator_public: false,
  min_participants: null, max_participants: null, season_start: null, season_end: null,
};
const service = { ...base, slug: SERVICE_TOUR_SLUG, title: SERVICE_TOUR_TITLE, operator_name: 'Служебный — проверка оплаты' };
const normal = { ...base, id: 78, slug: 'obychnyj-tur', title: 'Обычный тур', operator_name: 'Оператор' };

function answer(row: Record<string, unknown>) {
  poolQuery.mockImplementation(async (sql: unknown) => {
    const s = String(sql);
    if (/SELECT id FROM operator_tours WHERE slug/.test(s)) return { rows: [{ id: row.id }] };
    if (/FROM operator_tours/.test(s)) return { rows: [row] };
    return { rows: [] };
  });
}

beforeEach(() => { poolQuery.mockReset(); });

describe('русская карточка /catalog/tours/[id]', () => {
  it('служебный тур — noindex, nofollow', async () => {
    answer(service);
    const mod = await import('@/app/catalog/tours/[id]/page');
    const meta = await mod.generateMetadata({ params: Promise.resolve({ id: SERVICE_TOUR_SLUG }) });
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it('обычный тур — robots не меняется', async () => {
    answer(normal);
    const mod = await import('@/app/catalog/tours/[id]/page');
    const meta = await mod.generateMetadata({ params: Promise.resolve({ id: 'obychnyj-tur' }) });
    expect(meta.robots).toBeUndefined();
    expect(String(meta.title)).toContain('Обычный тур');
  });
});

describe('китайская карточка /zh/tours/[slug]', () => {
  it('служебный тур — noindex, nofollow', async () => {
    answer(service);
    const mod = await import('@/app/zh/tours/[slug]/page');
    const meta = await mod.generateMetadata({ params: Promise.resolve({ slug: SERVICE_TOUR_SLUG }) });
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it('обычный тур — index, follow', async () => {
    answer(normal);
    const mod = await import('@/app/zh/tours/[slug]/page');
    const meta = await mod.generateMetadata({ params: Promise.resolve({ slug: 'obychnyj-tur' }) });
    expect(meta.robots).toEqual({ index: true, follow: true });
  });
});
