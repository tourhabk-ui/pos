/**
 * Источник описания маршрута (слово владельца 28.12 «да, начни со списка
 * маршрутов»): правило — вызовом, перепись — вызовом роута.
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));

import { GET } from '@/app/api/cron/route-text-source-census/route';
import { linksInFacts, routeTextSource } from '@/lib/routes/description-source';
import { MANUAL_ENDPOINTS } from '@/lib/agents/cron-schedulers';

const PDF = 'https://visitkamchatka.ru/upload/route_passports/uzon_land.pdf';

describe('записан ли источник текста', () => {
  it('ссылка в журнале и та же длина — источник записан', () => {
    expect(routeTextSource({ by: 'fact-correction', chars: 500, facts: [PDF] }, 500)).toBe('sourced');
    expect(routeTextSource({ by: 'owner-decision', chars: 500, facts: [`лыжный радиальный (паспорт, п. 1.2, ${PDF})`] }, 500)).toBe('sourced');
  });
  it('текст правили после записи — прежняя ссылка к нему не относится', () => {
    expect(routeTextSource({ by: 'fact-correction', chars: 500, facts: [PDF] }, 501)).toBe('edited_after');
    expect(routeTextSource({ by: 'fact-correction', chars: null, facts: [PDF] }, 500)).toBe('edited_after');
  });
  it('модель — модель, даже если в фактах есть адрес', () => {
    expect(routeTextSource({ by: 'editor-ai', chars: 300, facts: ['зона: юг'] }, 300)).toBe('model');
    expect(routeTextSource({ by: 'editor-ai-runner:x', chars: 300, facts: [PDF] }, 300)).toBe('model');
  });
  it('автор без ссылки и отсутствие журнала — разные исходы', () => {
    expect(routeTextSource({ by: 'owner-decision', chars: 300, facts: ['диаметр снят'] }, 300)).toBe('named_without_link');
    expect(routeTextSource({ by: 'migration:1038', chars: 300, facts: [] }, 300)).toBe('named_without_link');
    expect(routeTextSource(null, 300)).toBe('no_journal');
  });
  it('адрес внутри фразы — без скобки и точки, повтор считается один раз', () => {
    expect(linksInFacts([`по паспорту (${PDF}).`, PDF])).toEqual([PDF]);
    expect(linksInFacts(null)).toEqual([]);
    // Скобка внутри адреса — его часть: без неё ссылка ведёт на несуществующую страницу Википедии.
    const WIKI = 'https://ru.wikipedia.org/wiki/Горелый_(вулкан)';
    const LAKE = 'https://ru.wikipedia.org/wiki/Нерпичье_(озеро,_Камчатский_край)';
    expect(linksInFacts([WIKI, LAKE])).toEqual([WIKI, LAKE]);
    expect(linksInFacts([`Википедия (${WIKI}), паспорт (${PDF}); «Озеро» — ${LAKE}.`])).toEqual([WIKI, PDF, LAKE]);
    expect(linksInFacts([`(${WIKI})(${PDF}),(${LAKE})`])).toEqual([WIKI, PDF, LAKE]);
  });
});

describe('перепись', () => {
  const row = (o: Record<string, unknown>) => ({
    slug: 's', title: 'Т', chars: 300, starts: 'Маршрут ведёт', source_name: 'сторонний источник', has_pdf: false, last_write: null, ...o,
  });
  const call = (secret: string, qs = '') => GET(new NextRequest(`https://vedarai.ru/api/cron/route-text-source-census${qs}`, {
    headers: { authorization: `Bearer ${secret}` },
  }));
  beforeEach(() => { vi.stubEnv('CRON_SECRET', 'sekret-src'); query.mockReset(); });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it('в списке — только маршруты без записанной ссылки, текст модели первым; пустые описания сосчитаны отдельно', async () => {
    query.mockResolvedValue({ rows: [
      row({ slug: 'bez-zhurnala', has_pdf: true }),
      row({ slug: 'po-pasportu', last_write: { by: 'fact-correction', chars: 300, facts: [PDF] } }),
      row({ slug: 'model', last_write: { by: 'editor-ai', chars: 300, facts: [] } }),
      row({ slug: 'pusto', chars: 0, starts: null }),
    ] });
    const body = await (await call('sekret-src')).json();
    expect(body.items.map((i: { slug: string }) => i.slug)).toEqual(['model', 'bez-zhurnala']);
    expect(body).toMatchObject({ routes_total: 4, without_text: 1, by_source: { model: 1, no_journal: 1, sourced: 1, edited_after: 0, named_without_link: 0 } });
    expect(body.items[1]).toMatchObject({ official_pdf: true, written_by: null, links: 0 });
  });
  it('список идёт страницами, итог — по всем', async () => {
    query.mockResolvedValue({ rows: Array.from({ length: 152 }, (_, i) => row({ slug: `r${i}` })) });
    const body = await (await call('sekret-src', '?from=150')).json();
    expect(body.items.map((i: { slug: string }) => i.slug)).toEqual(['r150', 'r151']);
    expect(body).toMatchObject({ items_total: 152, from: 150, by_source: { no_journal: 152 } });
    expect((await call('sekret-src', '?from=-1')).status).toBe(400);
  });
  it('ни одного видимого маршрута — отказ, а не пустой список', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    query.mockResolvedValue({ rows: [] });
    expect((await call('sekret-src')).status).toBe(500);
  });
  it('без ключа — 401 и ни одного запроса; отказ базы — 500, а не пустой список', async () => {
    expect((await call('chuzhoy')).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    query.mockRejectedValue(Object.assign(new Error('нет колонки'), { code: '42703' }));
    const res = await call('sekret-src');
    expect(res.status).toBe(500);
    expect((await res.json()).items).toBeUndefined();
    expect(log.mock.calls[0]).toContain('42703');
  });
  it('объявлена ручной и только читающей', () => {
    expect(MANUAL_ENDPOINTS['route-text-source-census']?.writes).toBe(false);
  });
});
