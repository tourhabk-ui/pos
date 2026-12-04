// @vitest-environment node
/** Посадочные под запросы туристов: уникальность, hreflang взаимен, sitemap, SQL под гейтом, без зашитых цен. */
import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUERY_LANDINGS, landingAlternates, landingByKey } from '@/lib/seo/query-landings';
import { landingMetadata } from '@/lib/seo/query-landing-meta';
import { landingToursSql, loadLandingTours, matchesTopic, type LandingTourRow } from '@/lib/seo/query-landings-data';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { orderOffersByCompanyTurns } from '@/lib/tours/offer-order';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
import { pool } from '@/lib/db-pool';
import { landingDates, landingJsonLd, landingPrice, landingSeason } from '@/lib/seo/query-landing-view';
import { ZH_PAGE_PATHS } from '@/lib/zh/pages';
import { parksForTopic } from '@/lib/seo/query-landings-parks';

const SITE = 'https://vedarai.ru';
const HAN = /[一-鿿]/;
const row = (o: Partial<LandingTourRow> = {}): LandingTourRow => ({
  id: '1', slug: 'bears-1', title: 'Медведи Курильского озера', base_price: '45000', price_unit: 'per_person',
  duration_hours: '10', operator_name: 'Оператор', operator_slug: null, operator_public: true,
  season_start: '2026-06-01', season_end: '2026-09-30', next_open_date: null, ...o,
});

describe('реестр страниц', () => {
  it('у каждой страницы есть файл маршрута', () => {
    for (const l of QUERY_LANDINGS) expect(existsSync(join(process.cwd(), 'app', l.path, 'page.tsx')), l.path).toBe(true);
  });
  it('title, description, h1 и пути уникальны; описание ≤ 160', () => {
    for (const f of ['title', 'description', 'h1', 'path'] as const) {
      expect(new Set(QUERY_LANDINGS.map((l) => l[f])).size).toBe(QUERY_LANDINGS.length);
    }
    for (const l of QUERY_LANDINGS) expect(l.description.length, l.key).toBeLessThanOrEqual(160);
  });
  it('язык текста совпадает с языком страницы', () => {
    for (const l of QUERY_LANDINGS) {
      const text = l.title + l.h1 + l.faq.map((f) => f.q).join('');
      if (l.lang === 'zh-CN') expect(text).toMatch(HAN);
      else expect(text).not.toMatch(HAN);
      if (l.lang === 'en') expect(text).not.toMatch(/[а-яё]/i);
    }
  });
  it('в статичном тексте нет цифр цен', () => {
    for (const l of QUERY_LANDINGS) {
      expect(l.title + l.description + l.intro + JSON.stringify(l.faq)).not.toMatch(/\d[\d\s,]{2,}\s?(₽|руб|RUB|卢布)/);
    }
  });
  it('страница не дублирует существующие адреса каталога и /zh', () => {
    for (const l of QUERY_LANDINGS) expect(['/catalog', '/zh', '/faq', '/mcp']).not.toContain(l.path);
  });
});

describe('метаданные и hreflang', () => {
  it('canonical — свой адрес, title без шаблона', () => {
    for (const l of QUERY_LANDINGS) {
      const m = landingMetadata(l, SITE);
      expect(m.alternates?.canonical).toBe(`${SITE}${l.path}`);
      expect(m.title).toEqual({ absolute: l.title });
      expect(m.robots).toEqual({ index: true, follow: true });
    }
  });
  it('hreflang взаимен и ведёт только на страницы реестра', () => {
    const known = new Set(QUERY_LANDINGS.map((l) => `${SITE}${l.path}`));
    const siteRoot = `${SITE.replace(/\/+$/, '')}/`;
    for (const l of QUERY_LANDINGS) {
      const alt = landingAlternates(l, SITE);
      for (const [lang, url] of Object.entries(alt)) {
        if (lang === 'x-default' && url === siteRoot) {
          expect(l.pair).toBeNull();
          expect(l.lang).toBe('zh-CN');
          continue;
        }
        expect(known.has(url), url).toBe(true);
        if (lang === 'x-default') continue;
        const other = QUERY_LANDINGS.find((x) => `${SITE}${x.path}` === url)!;
        expect(other.lang).toBe(lang);
        expect(Object.values(landingAlternates(other, SITE))).toContain(`${SITE}${l.path}`);
      }
      if (Object.keys(alt).length) expect(alt[l.lang]).toBe(`${SITE}${l.path}`);
    }
  });
  it('китайская посадочная без русской пары: zh-CN и x-default на главную, ru не выдуман', () => {
    const alt = landingAlternates(landingByKey('zh-volcano'), SITE);
    expect(alt).toEqual({
      'zh-CN': `${SITE}/zh/volcano-tours`,
      'x-default': `${SITE}/`,
    });
    expect(alt).not.toHaveProperty('ru');
    expect(landingMetadata(landingByKey('zh-volcano'), SITE).alternates?.languages).toEqual(alt);
  });
  it('русская посадочная без двойника hreflang не получает', () => {
    expect(landingMetadata(landingByKey('ru-avacha'), SITE).alternates).not.toHaveProperty('languages');
  });
});

describe('sitemap и хабы', () => {
  it('китайские — в ZH_PAGE_PATHS, остальные — в сборщике sitemap', () => {
    for (const l of QUERY_LANDINGS.filter((x) => x.lang === 'zh-CN')) expect(ZH_PAGE_PATHS).toContain(l.path);
    expect(readFileSync(join(process.cwd(), 'lib/seo/sitemap-entries.ts'), 'utf-8')).toContain('QUERY_LANDINGS');
  });
  it('/zh и реестр меню ссылаются на посадочные', () => {
    const zh = readFileSync(join(process.cwd(), 'app/zh/page.tsx'), 'utf-8');
    const nav = readFileSync(join(process.cwd(), 'lib/navigation/platform-links.ts'), 'utf-8');
    expect(zh).toContain('/zh/booking');
    expect(zh).toContain('/zh/volcano-tours');
    expect(nav).toContain('/bronirovanie-turov-kamchatka');
    expect(nav).toContain('/tury-medvedi-kamchatka');
    expect(nav).toContain('/en/kamchatka-tours');
    for (const l of QUERY_LANDINGS.filter((x) => x.lang === 'ru')) expect(nav, l.path).toContain(l.path);
  });
});

describe('данные', () => {
  it('SQL под гейтом витрины', () => {
    const sql = landingToursSql();
    expect(sql).toContain('is_published = true');
    expect(sql).toContain('tour_availability');
    expect(sql).toContain('activity_type');
  });
  it('ближайшая дата — то самое одно условие (правило 1в, 29.10), без своей копии по CURRENT_DATE', () => {
    const sql = landingToursSql();
    expect(sql).toContain(`${nearestFreeDateSql('ot')} AS next_open_date`);
    expect(sql).not.toMatch(/CURRENT_DATE/);
    expect(sql.replace(nearestFreeDateSql('ot'), '')).not.toMatch(/\bORDER BY\b|\bLIMIT\b/);
  });
  it('порядок — правило 1в: с датой по ближайшему выезду, остальные — жребий дня; не по названию компании', async () => {
    const rows: LandingTourRow[] = [
      row({ id: '11', operator_id: 'p11', operator_name: 'Аэротур', next_open_date: null, activity_type: 'bears' }),
      row({ id: '12', operator_id: 'p12', operator_name: 'Шатун', next_open_date: '2027-07-01', activity_type: 'bears' }),
      row({ id: '13', operator_id: 'p13', operator_name: 'Бета', next_open_date: null, activity_type: 'bears' }),
      row({ id: '14', operator_id: 'p14', operator_name: 'Яхонт', next_open_date: '2026-11-20', activity_type: 'bears' }),
      row({ id: '15', operator_id: 'p15', operator_name: 'Гамма', next_open_date: null, activity_type: 'bears' }),
    ];
    vi.mocked(pool.query).mockResolvedValueOnce({ rows } as never);
    const got = await loadLandingTours('bears', false);
    expect(got?.slice(0, 2).map((t) => t.id)).toEqual(['14', '12']);
    expect(got?.map((t) => t.id)).toEqual(orderOffersByCompanyTurns(rows, (r) => ({ id: r.id, nearestFreeDate: r.next_open_date, anyDayOpen: null, partnerId: r.operator_id })).map((t) => t.id));
  });
  // #3988: у одной компании много туров с местами на ближайший день — она не
  // занимает верх подряд; по одному туру от компании за круг, ступени не смешаны.
  it('круг компаний: три тура одной компании на ближайший день не идут подряд, пока у других есть туры этой ступени', async () => {
    const rows: LandingTourRow[] = [
      row({ id: '21', operator_id: 'lag', next_open_date: '2026-12-02', activity_type: 'bears' }),
      row({ id: '22', operator_id: 'lag', next_open_date: '2026-12-02', activity_type: 'bears' }),
      row({ id: '23', operator_id: 'lag', next_open_date: '2026-12-02', activity_type: 'bears' }),
      row({ id: '24', operator_id: 'sha', next_open_date: '2026-12-10', activity_type: 'bears' }),
      row({ id: '25', operator_id: 'yah', next_open_date: '2026-12-20', activity_type: 'bears' }),
      row({ id: '26', operator_id: 'gam', next_open_date: null, activity_type: 'bears' }),
    ];
    vi.mocked(pool.query).mockResolvedValueOnce({ rows } as never);
    const got = (await loadLandingTours('bears', false)) ?? [];
    const firm = (id: string) => rows.find((r) => r.id === id)?.operator_id;
    expect(got.slice(0, 3).map((t) => firm(t.id))).toEqual(['lag', 'sha', 'yah']);
    expect(got.slice(3, 5).map((t) => firm(t.id))).toEqual(['lag', 'lag']);
    expect(got.at(-1)?.id).toBe('26');
  });
  const t = (title: string, activity_type: string | null = 'jeep_safari', location_name: string | null = null) => ({ title, activity_type, location_name });
  it('медведи: тип и слово целиком; «Медвежья чаша» и сплав — нет', () => {
    expect(matchesTopic(t('Медведи Камчатки', 'bears'), 'bears')).toBe(true); // ID47
    expect(matchesTopic(t('Курильское озеро на вертолёте', 'helicopter'), 'bears')).toBe(true); // ID67
    expect(matchesTopic(t('Озеро Толмачёва', 'jeep_safari', 'маар Медвежья чаша'), 'bears')).toBe(false); // ID60
    expect(matchesTopic(t('Сплав по реке Быстрая', 'rafting'), 'bears')).toBe(false); // ID27
    expect(matchesTopic(t('Тур к медведю'), 'bears')).toBe(true);
  });
  it('вулканы: тип, слово «вулкан», именованный вулкан; «вулканический песок» — нет', () => {
    expect(matchesTopic(t('Восхождение', 'volcano'), 'volcano')).toBe(true); // ID46
    expect(matchesTopic(t('Вулкан Горелый'), 'volcano')).toBe(true); // ID61
    expect(matchesTopic(t('Авачинский перевал'), 'volcano')).toBe(true); // ID62
    expect(matchesTopic(t('Халактырский пляж', 'jeep_safari', 'чёрный вулканический песок'), 'volcano')).toBe(false); // ID53
    expect(matchesTopic(t('Снегоходный тур по лесу', 'snowmobile'), 'volcano')).toBe(false);
    // ID52: то же место, что ID62, — правило одно для обоих (у подножия Авачинского и Корякского).
    expect(matchesTopic(t('Авачинский перевал (снегоход)', 'snowmobile', 'Авачинский перевал'), 'volcano')).toBe(true);
    expect(matchesTopic(t('Дачные источники (Малая Долина гейзеров)', 'jeep_safari', 'Дачные горячие источники, вулкан Мутновский'), 'volcano')).toBe(true); // ID57
    expect(matchesTopic(t('Долина гейзеров', 'helicopter'), 'all')).toBe(true);
  });
  it('Авачинский: вулкан и перевал — да, Авачинская бухта и губа — нет', () => {
    expect(matchesTopic(t('Восхождение на Авачинский вулкан', 'trekking'), 'avacha')).toBe(true);
    expect(matchesTopic(t('Авачинский перевал (снегоход)', 'snowmobile', 'Авачинский перевал'), 'avacha')).toBe(true);
    expect(matchesTopic(t('Морская прогулка', 'boat_trip', 'Авачинская бухта'), 'avacha')).toBe(false);
    expect(matchesTopic(t('Выход в Авачинскую губу', 'boat_trip'), 'avacha')).toBe(false);
    expect(matchesTopic(t('Вулкан Горелый'), 'avacha')).toBe(false);
  });
  it('Долина гейзеров: Кроноцкая — да, «Малая Долина гейзеров» у Мутновского — нет', () => {
    expect(matchesTopic(t('Долина гейзеров (вертолёт)', 'helicopter'), 'geysers')).toBe(true);
    expect(matchesTopic(t('Экскурсия в Долину гейзеров и кальдеру вулкана Узон', 'helicopter'), 'geysers')).toBe(true);
    expect(matchesTopic(t('Дачные источники (Малая Долина гейзеров)', 'jeep_safari', 'Дачные горячие источники'), 'geysers')).toBe(false);
    expect(matchesTopic(t('Гейзер у дороги'), 'geysers')).toBe(false);
  });
  it('рыбалка: тип или слово целиком; «рыбалов» и чужие слова — нет', () => {
    expect(matchesTopic(t('Сплав с ночёвкой', 'fishing'), 'fishing')).toBe(true);
    expect(matchesTopic(t('Рыбалка на реке Опала', 'rafting'), 'fishing')).toBe(true);
    expect(matchesTopic(t('Сплав по реке Быстрая', 'rafting'), 'fishing')).toBe(false);
  });
  it('Курильское озеро: название или место; кальдера и медведи без озера — нет (туры 79, 81, 47, 67, 40)', () => {
    expect(matchesTopic(t('Курильское озеро на внедорожнике, 3 дня'), 'kurile')).toBe(true);
    expect(matchesTopic(t('Курильское озеро (вертолёт)', 'helicopter'), 'kurile')).toBe(true);
    expect(matchesTopic(t('Автомобильный тур на Курильское озеро'), 'kurile')).toBe(true);
    expect(matchesTopic(t('Курильское озеро, Долина гейзеров, вулканы Горелый и Авача', 'helicopter'), 'kurile')).toBe(true);
    expect(matchesTopic(t('Медведи Камчатки', 'bears'), 'kurile')).toBe(false);
  });
  it('Мутновский: имя вулкана в названии или месте; Дачные без имени и Горелый — нет (57, 50, 98 да; 77 нет)', () => {
    expect(matchesTopic(t('Дачные источники (Малая Долина гейзеров)', 'jeep_safari', 'Дачные горячие источники, вулкан Мутновский'), 'mutnovsky')).toBe(true);
    expect(matchesTopic(t('Облёт вулканов Вилючинский, Мутновский и Горелый', 'helicopter'), 'mutnovsky')).toBe(true);
    expect(matchesTopic(t('Каньон Опасный и Дачные горячие источники', 'thermal', 'Дачные горячие источники'), 'mutnovsky')).toBe(false);
    expect(matchesTopic(t('Вулкан Горелый'), 'mutnovsky')).toBe(false);
  });
  it('Халактырский пляж: в названии или месте; Халактырское озеро — нет (53, 84, 86, 89)', () => {
    expect(matchesTopic(t('Халактырский пляж'), 'khalaktyr')).toBe(true);
    expect(matchesTopic(t('Первый рассвет', 'sightseeing', 'Халактырский пляж'), 'khalaktyr')).toBe(true);
    expect(matchesTopic(t('Сити «Туда, где встает солнце»', 'sightseeing', 'Петропавловск-Камчатский и Халактырский пляж'), 'khalaktyr')).toBe(true);
    expect(matchesTopic(t('Прогулка', 'trekking', 'Халактырское озеро'), 'khalaktyr')).toBe(false);
  });
  it('Толбачик: имя в названии или месте; Ключевская без имени — нет (73, 41, 43, 65, 51 да; 42 нет)', () => {
    expect(matchesTopic(t('Толбачик: по следам извержений, 4 дня', 'volcano', 'Вулкан Плоский Толбачик'), 'tolbachik')).toBe(true);
    expect(matchesTopic(t('Вулкан Толбачик (вертолёт)', 'helicopter', 'Вулкан Толбачик, Северный прорыв'), 'tolbachik')).toBe(true);
    expect(matchesTopic(t('Трекинг вокруг вулкана Плоский Толбачик', 'trekking'), 'tolbachik')).toBe(true);
    expect(matchesTopic(t('Трекинг к подножию вулкана Ключевская Сопка', 'trekking', 'Вулкан Ключевская Сопка'), 'tolbachik')).toBe(false);
    expect(matchesTopic(t('Толбачинский дол', 'trekking'), 'tolbachik')).toBe(false);
  });
  it('вертолёт: тип или слово целиком; «облёт» без вертолёта и чужое — нет (54, 67, 110 да)', () => {
    expect(matchesTopic(t('Облёт Авачинской бухты и Авачинского вулкана', 'helicopter'), 'helicopter')).toBe(true);
    expect(matchesTopic(t('Курильское озеро (вертолёт)', 'sightseeing'), 'helicopter')).toBe(true);
    expect(matchesTopic(t('На вертолете к гейзерам', 'sightseeing'), 'helicopter')).toBe(true);
    expect(matchesTopic(t('Облёт вулканов на самолёте', 'sightseeing'), 'helicopter')).toBe(false);
    expect(matchesTopic(t('Вертолетная площадка Елизово', 'transfer'), 'helicopter')).toBe(false);
  });
  it('снегоход: тип или слово в названии и месте; зимняя рыбалка с «снегоходом» в описании — нет (52, 63, 90, 107 да; 36 нет)', () => {
    expect(matchesTopic(t('Авачинский перевал (снегоход)', 'snowmobile', 'Авачинский перевал'), 'snowmobile')).toBe(true);
    expect(matchesTopic(t('За снегоходом на Мыс Маячный', 'snowmobile', 'Мыс Маячный'), 'snowmobile')).toBe(true);
    expect(matchesTopic(t('Снегоходная экскурсия к вулканам', 'sightseeing'), 'snowmobile')).toBe(true);
    expect(matchesTopic(t('Зимняя рыбалка: ноябрь — январь', 'fishing', 'Рыболовная база «Камчатская Рыбалка»'), 'snowmobile')).toBe(false);
  });
  it('вертолёт и снегоход — вид поездки, а не место: парков по ним нет, даже если слово есть в описании', () => {
    const parks = [{ slug: 'nalychevo', displayName: 'Налычево', description: 'Передвижение на снегоходах и посадка вертолёта — по согласованию.' }] as unknown as Parameters<typeof parksForTopic>[1];
    expect(parksForTopic('helicopter', parks)).toEqual([]);
    expect(parksForTopic('snowmobile', parks)).toEqual([]);
  });
  it('трансфер: туров нет по построению, база не спрашивается', async () => {
    expect(matchesTopic(t('Трансфер из аэропорта', 'transfer'), 'transfer')).toBe(false);
    vi.mocked(pool.query).mockClear();
    expect(await loadLandingTours('transfer', false)).toEqual([]);
    expect(pool.query).not.toHaveBeenCalled();
  });
  it('ссылки «по теме» — на страницы Ведара, не наружу', () => {
    for (const l of QUERY_LANDINGS) for (const r of l.related ?? []) expect(r.href, l.key).toMatch(/^\/[a-z]/);
    expect(landingByKey('ru-avacha').related?.map((r) => r.href)).toContain('/places/vulkan-avachinskij');
    expect(landingByKey('ru-geysers').related?.map((r) => r.href)).toContain('/places/dolina-gejzerov');
    expect(landingByKey('ru-kurile').related?.map((r) => r.href)).toContain('/places/kurilskoe-ozero');
    expect(landingByKey('ru-mutnovsky').related?.map((r) => r.href)).toContain('/places/vulkan-mutnovskij');
    expect(landingByKey('ru-khalaktyr').related?.map((r) => r.href)).toContain('/places/halaktyrskij-plyazh');
    expect(landingByKey('ru-tolbachik').related?.map((r) => r.href)).toContain('/places/vulkan-ploskij-tolbachik');
    expect(landingByKey('ru-snowmobile').related?.map((r) => r.href)).toEqual(['/places/avachinskij-pereval', '/places/mys-mayachnyj']);
  });
  it('цены из базы; нет цены — null, а не 0', () => {
    expect(landingPrice(row(), 'ru')).toMatch(/^45\s000 ₽ за человека$/);
    expect(landingPrice(row(), 'en')).toBe('from 45,000 RUB per person');
    expect(landingPrice(row(), 'zh-CN')).toContain('45,000 卢布');
    expect(landingPrice(row({ base_price: null }), 'en')).toBeNull();
    expect(landingPrice(row({ price_unit: null }), 'en')).toContain('not specified');
  });
  it('нет открытой даты — «по запросу», есть — дата', () => {
    expect(landingDates(row(), 'ru')).toBe('даты по запросу');
    expect(landingDates(row({ next_open_date: '2027-06-15' }), 'ru')).toBe('ближайшая открытая дата: 15.06.2027');
    expect(landingDates(row({ next_open_date: '2027-06-15' }), 'en')).toBe('next open date: 2027-06-15');
    expect(landingSeason(row(), 'en')).toBe('season: Jun–Sep');
  });
  it('JSON-LD: FAQPage всегда, ItemList из TouristTrip только с турами; без цены — без Offer', () => {
    const l = landingByKey('ru-bears');
    const none = landingJsonLd(l, null, SITE)['@graph'] as Array<Record<string, unknown>>;
    expect(none.map((g) => g['@type'])).toEqual(['FAQPage']);
    const g = landingJsonLd(l, [row(), row({ id: '2', slug: null, base_price: null })], SITE)['@graph'] as Array<Record<string, any>>;
    const list = g.find((x) => x['@type'] === 'ItemList')!;
    expect(list.numberOfItems).toBe(2);
    expect(list.itemListElement[0].item['@type']).toBe('TouristTrip');
    expect(list.itemListElement[0].item.url).toBe(`${SITE}/catalog/tours/bears-1`);
    expect(list.itemListElement[0].item.offers.price).toBe('45000');
    expect(list.itemListElement[1].item).not.toHaveProperty('offers');
  });
});

describe('английская страница туров не обещает бронь (#3394, п. 5)', () => {
  // Ведар не бронирует: человек отправляет заявку, оператор подтверждает.
  // Заголовок и H1 — то, что человек видит в выдаче первым, — не говорят
  // «booking». Описание и FAQ отвечают на запрос честно: «not an instant booking».
  it('в title и h1 нет «book»; описание называет заявку и что это не бронь', () => {
    const l = landingByKey('en-booking');
    expect(l.title).not.toMatch(/\bbook/i);
    expect(l.h1).not.toMatch(/\bbook/i);
    expect(l.description).toMatch(/request/i);
    expect(l.description).toMatch(/not an instant booking/i);
    expect(l.faq[0]!.a).toMatch(/^Vedar does not book tours itself/);
  });
});
