// @vitest-environment node
/**
 * Поиск находит туры (аудит П7, находки #1/#97/#106/#111, 24.09).
 *
 * До этого дня поиск в шапке (`/api/search`) не знал `operator_tours` вовсе:
 * на «рыбалка» при семи рыболовных турах в продаже модалка отвечала «Ничего
 * не найдено», а отказ API (`success:false`) глотала тем же текстом. Поиск
 * героя главной вёл на /routes?q=…, где туров не было тоже.
 *
 * Сторож держит связку целиком:
 *   1. строка запроса → вид активности единого словаря (без нового движка);
 *   2. /api/search отдаёт туры ПЕРВЫМИ, с ценой «от N ₽» и ссылкой на
 *      /catalog/tours/{id}; отказ туров назван в ответе, а не пуст;
 *   3. модалка знает тип `tour`, «Туры» — первый быстрый переход, отказ API
 *      показан как «Поиск сейчас не работает», Enter открывает первый;
 *   4. /routes при непустом q рисует блок «Туры по запросу» через lib/search.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NextRequest } from 'next/server';

const queryMock = vi.fn();
vi.mock('@/lib/database', () => ({ query: (...a: unknown[]) => queryMock(...a) }));
vi.mock('@/lib/ai/embeddings', () => ({ semanticSearch: vi.fn().mockResolvedValue([]) }));

const toursMock = vi.fn();
vi.mock('@/lib/search/tour-search', async () => {
  const { z } = await import('zod');
  return {
    MarketplaceToursQuerySchema: z.object({
      search: z.string().optional(),
      activity_type: z.string().optional(),
      sort: z.string().default('recommended'),
      limit: z.number().default(50),
    }),
    queryMarketplaceTours: (...a: unknown[]) => toursMock(...a),
  };
});

import { activityTypesForQuery, findToursForQuery, findToursForQueryCounted, tourPriceFrom } from '@/lib/search/tour-query-match';
import { GET } from '@/app/api/search/route';
import { semanticSearch } from '@/lib/ai/embeddings';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

function tour(id: number, title: string, activity_type: string, base_price: string | null = '25000.00') {
  return { id, title, activity_type, base_price, operator_name: 'Оператор', price_unit: 'per_person' };
}

const FISHING = [4, 6, 5, 9, 11, 10, 7].map(id => tour(id, `Рыбалка ${id}`, 'fishing'));

beforeEach(() => {
  vi.clearAllMocks();
  queryMock.mockResolvedValue({ rows: [] });
});

describe('строка запроса → вид активности', () => {
  it('рыбалка в любом падеже → fishing, сплав → rafting', () => {
    expect(activityTypesForQuery('рыбалка')).toEqual(['fishing']);
    expect(activityTypesForQuery('Рыбалку на Камчатке')).toEqual(['fishing']);
    expect(activityTypesForQuery('сплав')).toEqual(['rafting']);
  });
  it('название реки и короткие слова вид активности не называют', () => {
    expect(activityTypesForQuery('Быстрая')).toEqual([]);
    expect(activityTypesForQuery('тур на')).toEqual([]);
  });
});

describe('findToursForQuery', () => {
  it('текст первым, вид активности следом, без повторов', async () => {
    toursMock.mockImplementation((f: { search?: string; activity_type?: string }) =>
      Promise.resolve({ tours: f.search ? FISHING.slice(0, 3) : FISHING, total: 0 }),
    );
    const got = await findToursForQuery('рыбалка', 10);
    expect(got.map(t => t.id)).toEqual([4, 6, 5, 9, 11, 10, 7]);
  });
  it('названное запросом — раньше упомянутого в описании, порядок внутри группы прежний (#4937)', async () => {
    const rows = [
      { ...tour(1, 'На край света (мыс Маячный)', 'jeep'), description: 'Едем вдоль Авачинской бухты.', main_place_name: 'Мыс Маячный' },
      { ...tour(2, 'Два вулкана (Авачинский перевал)', 'snowmobile'), description: null, main_place_name: null },
      { ...tour(3, 'Первый рассвет', 'jeep'), description: 'Авачинский — на рассвете.', main_place_name: 'Вулкан Авачинский' },
      { ...tour(4, 'Восхождение на Авачу', 'hiking'), description: 'Авача за день.' },
    ];
    toursMock.mockImplementation((f: { search?: string }) => Promise.resolve({ tours: f.search ? rows : [], total: f.search ? 4 : 0 }));
    const found = await findToursForQueryCounted('авач', 10);
    expect(found.tours.map((t) => t.id)).toEqual([2, 3, 4, 1]);
    expect(found.total).toBe(4);
  });
  it('тур, найденный по опечатке в названии, вниз не уходит', async () => {
    const rows = [{ ...tour(1, 'Вулкан Мутновский', 'hiking'), description: null }, { ...tour(2, 'Мутновкий', 'hiking'), description: null }];
    toursMock.mockImplementation((f: { search?: string }) => Promise.resolve({ tours: f.search ? rows : [], total: f.search ? 2 : 0 }));
    expect((await findToursForQuery('мутновкий', 10)).map((t) => t.id)).toEqual([1, 2]);
  });
  it('сколько совпало всего — без повторов текста и вида; выдача упёрлась в потолок — «не знаем», а не меньше', async () => {
    toursMock.mockImplementation((f: { search?: string; activity_type?: string }) =>
      Promise.resolve({ tours: f.search ? FISHING.slice(0, 3) : FISHING, total: f.search ? 3 : FISHING.length }),
    );
    const got = await findToursForQueryCounted('рыбалка', 2);
    expect(got.tours.map(t => t.id)).toEqual([4, 6]);
    expect(got.total).toBe(7);
    toursMock.mockImplementation(() => Promise.resolve({ tours: FISHING, total: 500 }));
    expect((await findToursForQueryCounted('рыбалка', 2)).total).toBeNull();
  });
  it('отказ БД не глушится', async () => {
    toursMock.mockRejectedValue(new Error('db down'));
    await expect(findToursForQuery('рыбалка', 10)).rejects.toThrow('db down');
  });
});

describe('tourPriceFrom', () => {
  it('цена из данных, пустая и нулевая — null, не «от 0 ₽»', () => {
    expect(tourPriceFrom('25000.00')?.replace(/\s/g, ' ')).toBe('от 25 000 ₽');
    expect(tourPriceFrom(null)).toBeNull();
    expect(tourPriceFrom('0')).toBeNull();
  });
});

function req(q: string): NextRequest {
  return new Request(`http://localhost/api/search?q=${encodeURIComponent(q)}&limit=10`) as unknown as NextRequest;
}

describe('GET /api/search — туры', () => {
  it('туры первыми, с ценой и ссылкой на карточку каталога', async () => {
    toursMock.mockResolvedValue({ tours: FISHING, total: 7 });
    queryMock.mockImplementation((sql: string) =>
      Promise.resolve({ rows: String(sql).includes('FROM places') ? [{ id: 'p1', title: 'Рыбное место', location_type: 'lake' }] : [] }),
    );
    const res = await GET(req('рыбалка'));
    const json = await res.json();
    expect(res.status).toBe(200);
    const types = json.data.map((r: { type: string }) => r.type);
    expect(types.slice(0, 7)).toEqual(Array(7).fill('tour'));
    expect(types[7]).toBe('place');
    expect(json.data[0].href).toBe('/catalog/tours/4');
    expect(json.data[0].subtitle.replace(/\s/g, ' ')).toContain('от 25 000 ₽');
  });

  it('отказ туров назван в ответе, места всё равно отдаются', async () => {
    toursMock.mockRejectedValue(new Error('operator_tours down'));
    queryMock.mockImplementation((sql: string) =>
      Promise.resolve({ rows: String(sql).includes('FROM places') ? [{ id: 'p1', title: 'Озеро', location_type: 'lake' }] : [] }),
    );
    const res = await GET(req('озеро'));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.unavailable).toEqual(['tours']);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('отказ мест и маршрутов не прячет туры', async () => {
    toursMock.mockResolvedValue({ tours: FISHING.slice(0, 1), total: 1 });
    queryMock.mockRejectedValue(new Error('column "location_type" does not exist'));
    const res = await GET(req('рыбалка'));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.data[0].type).toBe('tour');
    expect(json.unavailable).toEqual(['geo']);
  });

  it('отказ всего — 500, а не пустой успех', async () => {
    toursMock.mockRejectedValue(new Error('down'));
    queryMock.mockRejectedValue(new Error('down'));
    const res = await GET(req('рыбалка'));
    expect(res.status).toBe(500);
  });

  it('роут не пишет свой SQL по operator_tours — только через lib/search', () => {
    const route = read('app/api/search/route.ts');
    expect(route).not.toMatch(/FROM\s+operator_tours/i);
    expect(route).toMatch(/from '@\/lib\/search\/tour-query-match'/);
  });
});

describe('GlobalSearchModal', () => {
  const MODAL = read('components/search/GlobalSearchModal.tsx');

  it('знает тип tour и ставит «Туры» первым быстрым переходом', () => {
    expect(MODAL).toMatch(/\n\s+tour:\s+\{ label: 'Тур'/);
    const quick = MODAL.slice(MODAL.indexOf('const QUICK_LINKS'));
    expect(quick).toMatch(/^const QUICK_LINKS[^\n]*\n\s+\{ title: 'Туры',\s+href: '\/catalog'/);
  });

  it('отказ API — «Поиск сейчас не работает» и лог, а не «Ничего не найдено»', () => {
    expect(MODAL).not.toMatch(/catch\s*\{\s*\/\*\s*silent/);
    expect(MODAL).toMatch(/Поиск сейчас не работает/);
    expect(MODAL).toMatch(/console\.error\('\[search-modal\]/);
    expect(MODAL).toMatch(/!res\.ok \|\| !json \|\| !json\.success/);
    // «Ничего не найдено» показывается только при исходе ok
    expect(MODAL).toMatch(/status === 'ok' && allItems\.length === 0/);
  });

  it('Enter без выделения открывает первый результат', () => {
    expect(MODAL).toMatch(/activeIndex >= 0 \? allItems\[activeIndex\] : allItems\[0\]/);
  });

  it('телефон: поле 16px, крестик 44px, легенда клавиш только с md', () => {
    expect(MODAL).toMatch(/text-base md:text-sm outline-none/);
    expect(MODAL).toMatch(/aria-label="Закрыть поиск"[^>]*w-11 h-11/);
    expect(MODAL).toMatch(/hidden md:flex items-center justify-between/);
  });
});

describe('/routes — блок «Туры по запросу»', () => {
  const PAGE = read('app/routes/(list)/page.tsx');
  it('при непустом q страница спрашивает туры через lib/search и отдаёт блок клиенту', () => {
    expect(PAGE).toMatch(/findToursForQueryCounted\(q, /);
    expect(PAGE).toMatch(/<ToursForQuery q=\{q\} state=\{toursState\}/);
    expect(PAGE).toMatch(/toursSlot=\{/);
    expect(PAGE).not.toMatch(/FROM\s+operator_tours/i);
  });
  it('отказ туров — состояние unavailable, не пустой список', () => {
    expect(PAGE).toMatch(/\{ status: 'unavailable' \}/);
    expect(PAGE).toMatch(/console\.error\('\[routes\] туры по запросу/);
  });
  it('карточка тура в блоке не распирает экран 390 (min-w-0 у элемента сетки)', () => {
    // Снимок 24.09: без min-w-0 элемент сетки брал ширину содержимого, и цена
    // «от 13 000 ₽» уезжала за правый край телефона.
    const BLOCK = read('components/search/ToursForQuery.tsx');
    expect(BLOCK).toMatch(/<li key=\{String\(t\.id\)\} className="min-w-0">/);
  });
  it('клиент рисует слот под строкой поиска (вкладки — выше, 30.10)', () => {
    const CLIENT = read('app/routes/_RoutesPageClient.tsx');
    const slot = CLIENT.indexOf('{toursSlot}');
    const search = CLIENT.indexOf('placeholder={searchPlaceholder}');
    expect(slot).toBeGreaterThan(0);
    expect(search).toBeLessThan(slot);
  });
});

describe('запрос в чужой раскладке и латиницей (#4932)', () => {
  const ask = async (q: string, extra = '') => {
    const res = await GET(new Request(`http://x/api/search?q=${encodeURIComponent(q)}${extra}`) as NextRequest);
    return (await res.json()) as { data: Array<{ type: string }>; reading?: { kind: string; text: string }; unavailable?: string[] };
  };
  const onlyFor = (word: string) => toursMock.mockImplementation((f: { search?: string }) =>
    Promise.resolve({ tours: f.search === word ? FISHING.slice(0, 1) : [], total: 0 }));

  it('как набрано ничего нет — ищет в другой раскладке и говорит об этом', async () => {
    onlyFor('рыбалка');
    const got = await ask('hs,fkrf');
    expect(got.reading).toEqual({ kind: 'layout', typed: 'en', text: 'рыбалка' });
    expect(got.data.map((d) => d.type)).toEqual(['tour']);
    onlyFor('жупановский');
    expect((await ask('zhupanovsky')).reading).toEqual({ kind: 'translit', text: 'жупановский' });
  });

  it('as_typed и отказ источника замену выключают', async () => {
    onlyFor('рыбалка');
    const typed = await ask('hs,fkrf', '&as_typed=1');
    expect(typed.reading).toBeUndefined();
    expect(typed.data).toEqual([]);
    toursMock.mockImplementation((f: { search?: string; activity_type?: string }) => (f.search === 'рыбалка' || f.activity_type
      ? Promise.resolve({ tours: FISHING.slice(0, 1), total: 0 }) : Promise.reject(new Error('нет базы'))));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const down = await ask('hs,fkrf');
    expect(down.reading).toBeUndefined();
    expect(down.unavailable).toEqual(['tours']);
  });

  it('страница сайта по запросу — находка: на другое прочтение её не меняют', async () => {
    // «карта» в английской раскладке — «rfhnf»; пусть по ней что-то нашлось бы.
    onlyFor('rfhnf');
    const got = await ask('карта');
    expect(got.reading).toBeUndefined();
    expect(got.data.map((d) => d.type)).toEqual(['page']);
  });

  describe('поиск по смыслу включён', () => {
    beforeEach(() => { vi.stubEnv('SEMANTIC_SEARCH', '1'); });
    afterEach(() => { vi.unstubAllEnvs(); vi.mocked(semanticSearch).mockReset().mockResolvedValue([]); });
    const bySense = () => {
      vi.mocked(semanticSearch).mockResolvedValue([{ id: 'r1', similarity: 0.31 }] as never);
      queryMock.mockImplementation(async (sql: string) => ({ rows: /ANY\(\$1::uuid\[\]\)/.test(sql) ? [{ id: 'r1', title: 'Похожий маршрут', category: null, kind: 'route' }] : [] }));
    };

    it('«похожее по смыслу» не мешает прочитать другую раскладку и само её не выбирает', async () => {
      bySense();
      onlyFor('рыбалка');
      expect((await ask('hs,fkrf')).reading?.text).toBe('рыбалка');
      onlyFor('такого нет');
      const kept = await ask('где увидеть медведей');
      expect(kept.reading).toBeUndefined();
      expect(kept.data.map((d) => d.type)).toEqual(['route']);
    });

    it('маршрут, названный как набрано, остаётся: чужое прочтение его не вытесняет', async () => {
      bySense();
      const senseOnly = queryMock.getMockImplementation()!;
      queryMock.mockImplementation(async (sql: string, params: unknown[]) =>
        (/FROM kamchatka_routes/.test(sql) && JSON.stringify(params).includes('зимник') ? { rows: [{ id: 'r1', title: 'Зимник', category: null }] } : senseOnly(sql, params)));
      onlyFor('pbvybr');
      const got = await ask('зимник');
      expect(got.reading).toBeUndefined();
      expect(got.data.map((d) => d.type)).toEqual(['route']);
    });

    it('смысл отказал как набрано, а в другой раскладке ответил — отказа в ответе нет', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(semanticSearch).mockRejectedValueOnce(new Error('/srv/model.onnx'));
      onlyFor('рыбалка');
      const got = await ask('hs,fkrf') as { reading?: unknown; degraded?: unknown };
      expect(got.reading).toBeDefined();
      expect(got.degraded).toBeUndefined();
    });

    it('отказ смысла назван общими словами, внутренний текст — только в лог, ответ не кэшируется', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(semanticSearch).mockRejectedValue(new Error('/srv/model.onnx'));
      onlyFor('рыбалка');
      const res = await GET(new Request(`http://x/api/search?q=${encodeURIComponent('рыбалка')}`) as NextRequest);
      const text = await res.text();
      expect(JSON.parse(text).degraded.semantic).toBe('unavailable');
      expect(text).not.toContain('/srv/model.onnx');
      expect(JSON.stringify(log.mock.calls)).toContain('/srv/model.onnx');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    });
  });
});
