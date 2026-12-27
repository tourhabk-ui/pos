/** Карточки без названной причины против карточек из поиска — вызовом и строками сводки. */
import { describe, expect, it } from 'vitest';
import { notInSearch, notInSearchDigest, type PageLoader } from '@/lib/seo/webmaster-excluded';
import { isCard, overlap, twinOf } from '@/lib/seo/webmaster-unnamed';

const S = 'https://vedarai.ru';
const PLACE = 'Озеро лежит у подножия хребта Тополовый на высоте 374 метра над уровнем моря';
const PAGES: Record<string, string> = {
  '/routes/ozero-marshrut': `<p>${PLACE}</p><p data-route-withdrawn>Описание убрали</p>`,
  '/routes/gora': '<p>Маршрут, скорее всего, проходит по лесу. Судя по названию, там гора.</p>',
  '/routes/horoshij': '<p>Подъём от стоянки идёт по каменной осыпи к седловине.</p>',
  '/places/ozero': `<p>${PLACE}</p>`,
};
const load: PageLoader = async (url) => {
  const body = PAGES[new URL(url).pathname];
  return { status: body ? 200 : 503, headers: { get: () => null }, text: async () => `<html><body><header>Шапка скорее всего</header><main>${body}</main></body></html>` };
};
const loaded = [
  ...Object.keys(PAGES).map((p) => ({ url: S + p, http_code: 200, access_date: '2026-12-10T00:00:00.000+0300' })),
  { url: `${S}/routes/slomana`, http_code: 200 },
  { url: `${S}/routes?activity_type=x`, http_code: 200 },
  { url: `${S}/routes/trekking`, http_code: 200 },
];
const get = async (path: string) => {
  const list = (samples: unknown[]) => ({ count: samples.length, samples });
  if (path.includes('/indexing/')) return list(loaded);
  if (path.includes('/in-search/')) return list([{ url: `${S}/routes/horoshij` }]);
  // Место-тёзка исключено с названной причиной — тёзкой оно от этого быть не перестаёт.
  return list([{ url: `${S}/places/ozero`, event: 'REMOVED_FROM_SEARCH', event_date: '2026-12-20', excluded_url_status: 'LOW_QUALITY' }]);
};

describe('карточки без названной причины', () => {
  it('признаки считаются по тексту карточки, непрочитанная — отдельно', async () => {
    const d = await notInSearch(get, '', load, { findLinks: `${S}/` });
    const routes = d.unnamed!.find((k) => k.kind === 'routes')!;
    // Шапка страницы в счёт не идёт: «скорее всего» в ней догадкой не считается.
    expect(routes.cards.map((c) => [c.path, c.no_text, c.guesses, c.twin, c.visited])).toEqual([
      ['/routes/gora', false, 2, false, '2026-12-10'], ['/routes/ozero-marshrut', true, 0, true, '2026-12-10'],
    ]);
    expect(routes.cards[1].twin_overlap).toBeGreaterThan(0.6);
    expect(routes.excluded).toMatchObject({ pages: 2, no_text: 1, guesses: 1, twin: 1 });
    expect(routes.found).toMatchObject({ pages: 1, no_text: 0, guesses: 0, twin: 0 });
    expect(routes.not_read).toBe(1);
    const text = notInSearchDigest(d).join('\n');
    expect(text).toContain('/routes/* — не открылось страниц: 1');
    expect(text).toMatch(/- \/routes\/ozero-marshrut: слов \d+, описание убрано, тёзка-место \d+%, робот 2026-12-10/);
  });

  it('визит позже последнего события поиска — решения ещё могло не быть; без дня — не известно', async () => {
    const at = (visits: Record<string, string>, event_date?: string) => async (path: string) => {
      const list = (samples: unknown[]) => ({ count: samples.length, samples });
      if (path.includes('/indexing/')) return list(Object.entries(visits).map(([p, day]) => ({ url: S + p, http_code: 200, access_date: day ? `${day}T10:00:00.000+0300` : undefined })));
      if (path.includes('/in-search/')) return list([{ url: `${S}/routes/horoshij` }]);
      return list([
        { url: `${S}/routes/horoshij`, event: 'APPEARED_IN_SEARCH', event_date },
        { url: `${S}/routes/horoshij`, event: 'APPEARED_IN_SEARCH', event_date: event_date && '2026-12-01' },
      ]);
    };
    const visits = { '/routes/gora': '2026-12-25', '/places/ozero': '2026-12-20', '/routes/slomana': '', '/routes/horoshij': '2026-12-10' };
    const d = await notInSearch(at(visits, '2026-12-20'), '', load);
    expect(d.pending).toEqual({ last_event: '2026-12-20', unnamed: { after: 1, before: 1, no_date: 1 }, in_search: { after: 0, before: 1, no_date: 0 } });
    expect(notInSearchDigest(d).join('\n')).toContain('без названной причины — 1 из 3, день не известен у 1');
    const blind = await notInSearch(at(visits), '', load);
    expect(blind.pending.unnamed).toEqual({ after: 0, before: 0, no_date: 3 });
    expect(notInSearchDigest(blind).join('\n')).toContain('ждут ли страницы решения, не известно');
  });

  it('без просьбы о ссылках карточки не открываются', async () => {
    expect((await notInSearch(get, '', load)).unnamed).toBeUndefined();
  });

  it('тёзка — по адресу без приставки маршрута; раздел с параметрами карточкой не считается', () => {
    const places = new Set(['/places/ozero']);
    expect(twinOf('/routes/ozero-marshrut', places)).toBe('/places/ozero');
    expect(twinOf('/routes/ozero-413a7499', places)).toBe('/places/ozero');
    expect(twinOf('/routes/reka', places)).toBeNull();
    expect(isCard(`${S}/routes/a?b=1`, 'routes')).toBe(false);
    expect(isCard(`${S}/routes/eco/x`, 'routes')).toBe(false);
    for (const section of ['trekking', 'tour']) expect(isCard(`${S}/routes/${section}`, 'routes')).toBe(false);
    expect(overlap('два слова', 'два слова')).toBeNull();
  });
});
