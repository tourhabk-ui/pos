/**
 * «Еду сам» показывает Топ-16 МЧС со сложностью (#4467; слово владельца 22.12:
 * «будем тут показывать только места с маршрутом пока популярные 16 из сводки
 * мчс и то посмотрим по сложности»).
 *
 * Роут /api/routes?top16=1 — вызовом с подставной базой, экран — рендером.
 * Сам отбор маршрута к месту исполняется на настоящем PostgreSQL:
 * tests/integration/catalog-routes-polish.pg.test.ts.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextRequest } from 'next/server';

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/database', () => ({ query: db.query }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => '/m/solo', useSearchParams: () => new URLSearchParams(),
}));

import { GET } from '@/app/api/routes/route';
import { PlacesScreen, top16Line } from '@/components/miniapp/app/tourist';
import { TOP16_ROUTES_SQL, type Top16Route } from '@/lib/routes/top16-routes';
import { MCHS_TOP16_SLUGS } from '@/lib/mchs-top16';

const ID = '55cb0779-4e54-4a2b-9f8d-d84828274a0f';
const row = (place_slug: string, over: Record<string, unknown> = {}) => ({
  place_slug, id: ID, slug: 'r', title: 'Маршрут', difficulty: 'medium', distance_km: '12.20', distance_note: null,
  elevation_gain_m: 700, link_kind: 'waypoint', route_lat: null, route_lng: null, line_coords: null, ...over,
});
const get = async (qs: string) => {
  const res = await GET(new NextRequest(`https://vedarai.ru/api/routes?${qs}`));
  return { status: res.status, body: (await res.json()) as { success: boolean; data?: Top16Route[]; meta?: Record<string, number> } };
};

beforeEach(() => { db.query.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('GET /api/routes?top16=1', () => {
  it('строка на место, порядок — отчёта МЧС; места без маршрута нет', async () => {
    db.query.mockResolvedValue({ rows: [row('vulkan-tolbachik'), row('vachkazhets'), row('vulkan-gorelyj')] });
    const { status, body } = await get('top16=1&kind=place&limit=1');
    expect(status).toBe(200);
    expect(db.query).toHaveBeenCalledWith(TOP16_ROUTES_SQL, [[...MCHS_TOP16_SLUGS]]);
    expect(body.data!.map((r) => r.place.label)).toEqual(['Вулкан Горелый', 'Вачкажец', 'Вулкан Толбачик']);
    expect(body.data![0]).toMatchObject({ id: ID, distanceKm: 12.2, difficulty: 'medium' });
    expect(body.meta).toEqual({ total: 3, places: 17 });
  });

  it('«лёгкий» при 37 км не назван лёгким; пустая и нулевая длина — null, а не «0 км»', async () => {
    db.query.mockResolvedValue({ rows: [
      row('vulkan-gorelyj', { difficulty: 'easy', distance_km: '37' }),
      row('vachkazhets', { difficulty: null, distance_km: null, elevation_gain_m: null }),
      row('vulkan-tolbachik', { distance_km: '0' }),
    ] });
    const { body } = await get('top16=1');
    expect(body.data!.map((r) => [r.distanceKm, r.difficulty])).toEqual([[37, null], [null, null], [null, 'medium']]);
  });

  it('база не ответила — 503 словами, а не пустой список (§4.0)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.query.mockRejectedValue(Object.assign(new Error('нет связи'), { code: '08006' }));
    const { status, body } = await get('top16=1');
    expect(status).toBe(503);
    expect(body.success).toBe(false);
    expect(JSON.stringify(err.mock.calls)).toContain('08006');
    err.mockRestore();
  });

  it('без top16=1 каталог прежний: список Топ-16 не зовётся', async () => {
    db.query.mockResolvedValue({ rows: [] });
    for (const qs of ['kind=route&limit=1', 'top16=0&kind=route&limit=1']) await get(qs);
    expect(db.query).toHaveBeenCalled();
    expect(db.query.mock.calls.some((c) => c[0] === TOP16_ROUTES_SQL)).toBe(false);
  });
});

const item = (label: string, over: Partial<Top16Route> = {}): Top16Route => ({
  id: ID, title: label, distanceKm: 12.2, distanceNote: null, distanceWithApproachKm: null, difficulty: 'medium',
  place: { slug: label, label }, ...over,
});

describe('строка места', () => {
  it('километраж и сложность рядом', () => {
    expect(top16Line(item('Вулкан Горелый'))).toBe('12,2\u00A0км · средняя');
    expect(top16Line(item('Вулкан Горелый', { distanceKm: 4, distanceNote: 'в одну сторону', difficulty: 'easy' }))).toBe('4\u00A0км в одну сторону · лёгкая');
    expect(top16Line(item('Вулкан Толбачик', { difficulty: 'extreme' }))).toMatch(/экстремальная$/);
  });
  it('маршрут зовётся не как место — он назван; ё и е не различаются', () => {
    expect(top16Line(item('Дачные горячие источники', { title: 'Кальдера Мутновского' }))).toBe('«Кальдера Мутновского» · 12,2\u00A0км · средняя');
    expect(top16Line(item('Вулкан Авачинский', { title: 'Восхождение на Авачинский вулкан', distanceKm: 14 }))).toBe('14\u00A0км · средняя');
    expect(top16Line(item('Вулкан Горелый', { title: 'Вулкан Горелый — Вулкан Мутновский' }))).toBe('«Вулкан Горелый — Вулкан Мутновский» · 12,2\u00A0км · средняя');
    expect(top16Line(item('Голубые озёра', { title: 'Голубые озера: подъём' }))).toMatch(/^12,2/);
  });
  it('сложности в базе нет — её не называем; длины нет — сказано; длина с дорогой — не длина тропы', () => {
    expect(top16Line(item('Вачкажец', { distanceKm: null, difficulty: null }))).toBe('длина не записана');
    expect(top16Line(item('Каньон Опасный', { distanceKm: 13.5, difficulty: null }))).toBe('13,5\u00A0км');
    expect(top16Line(item('Вачкажец', { distanceKm: null, distanceWithApproachKm: 242.5 }))).toBe('242,5\u00A0км с дорогой · средняя');
  });
});

describe('экран «Еду сам»', () => {
  const show = (routes: unknown, status = 200) => {
    const f = vi.fn(async (url: string) => url.startsWith('/api/routes')
      ? new Response(JSON.stringify(routes), { status })
      : new Response(JSON.stringify({ data: { hasAlert: false, topTitle: null, source: null, dataUpdatedAt: null } })));
    vi.stubGlobal('fetch', f);
    return { f, ...render(<PlacesScreen />) };
  };

  it('спрашивает Топ-16, показывает место, сложность и ведёт на маршрут', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { f, container } = show({ data: [item('Вулкан Горелый'), item('Вачкажец', { difficulty: 'hard' })] });
    await screen.findByText('Вачкажец');
    expect(f.mock.calls.map((c) => c[0])).toContain('/api/routes?top16=1');
    const rows = [...container.querySelectorAll('a.rl')];
    expect(rows.map((a) => a.textContent)).toEqual([
      expect.stringContaining('12,2\u00A0км · средняя'), expect.stringContaining('12,2\u00A0км · сложная'),
    ]);
    // Один маршрут на два места — обе строки на экране, и ключи у них разные.
    expect(JSON.stringify(err.mock.calls)).not.toMatch(/same key/);
    err.mockRestore();
    expect(rows.map((a) => a.getAttribute('href'))).toEqual([`/m/route/${ID}`, `/m/route/${ID}`]);
    expect(container.textContent).toMatch(/по сводке МЧС/);
  });

  it('не загрузилось и пусто — разные слова', async () => {
    show({ success: false }, 503);
    expect(await screen.findByText('Маршруты сейчас не загрузились')).toBeTruthy();
    cleanup();
    show({ data: [] });
    expect(await screen.findByText(/Маршрутов к популярным местам сейчас нет/)).toBeTruthy();
  });

  describe('поиск маршрута (23.12)', () => {
    const search = async (answer: () => Response, text = 'горелый') => {
      const f = vi.fn(async (url: string) => url.startsWith('/api/routes/search') ? answer()
        : new Response(JSON.stringify({ data: [item('Вачкажец')] })));
      vi.stubGlobal('fetch', f);
      const r = render(<PlacesScreen />);
      await screen.findByText('Вачкажец');
      fireEvent.change(screen.getByRole('searchbox', { name: 'Поиск маршрута' }), { target: { value: text } });
      return { f, ...r };
    };
    it('нашёл — строки ведут в карточку маршрута, популярные места скрыты; сложности нет — не названа', async () => {
      const { f, container } = await search(() => new Response(JSON.stringify({ routes: [{ id: ID, title: 'Вулкан Горелый', brief: { distanceKm: 6.1, distanceNote: null, distanceWithApproachKm: null, difficulty: null } }] })));
      await screen.findByText('Вулкан Горелый');
      expect(f.mock.calls.map((c) => c[0])).toContain(`/api/routes/search?q=${encodeURIComponent('горелый')}`);
      const rows = [...container.querySelectorAll('a.rl')];
      expect(rows.map((a) => a.getAttribute('href'))).toEqual([`/m/route/${ID}`]);
      expect(rows[0]!.textContent).toMatch(/6,1\u00A0км$/);
    });
    it('пусто и сбой — разные слова', async () => {
      await search(() => new Response(JSON.stringify({ routes: [] })));
      expect(await screen.findByText(/маршрутов не нашёл/)).toBeTruthy();
      cleanup();
      await search(() => new Response(JSON.stringify({ routes: [], failed: true })));
      expect(await screen.findByText('Поиск сейчас не ответил')).toBeTruthy();
    });
    it('одна буква — поиска нет, популярные места на месте', async () => {
      const { f } = await search(() => new Response('{}'), 'г');
      await new Promise((r) => setTimeout(r, 450));
      expect(f.mock.calls.some((c) => c[0].startsWith('/api/routes/search'))).toBe(false);
      expect(screen.getByText('Вачкажец')).toBeTruthy();
    });
  });
});
