/**
 * Числа, сезоны и обстановка в статьях — на сегодня, а не «по страницам туров
 * на 20.11.2026» (владелец 28.12: «исправь старые даты и в остальных статьях»).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';

const { query, publicTours } = vi.hoisted(() => ({ query: vi.fn(), publicTours: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query } }));
vi.mock('@/lib/landings/tours', async (orig) => ({
  ...(await orig<typeof import('@/lib/landings/tours')>()),
  loadToursFor: async () => null,
  loadPublicTours: publicTours,
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

vi.mock('@/lib/seo/query-landings-data', async (orig) => ({
  ...(await orig<typeof import('@/lib/seo/query-landings-data')>()),
  loadLandingPage: async () => ({ tours: [], openYears: null }),
}));
vi.mock('@/lib/seo/query-landings-parks', () => ({ loadLandingParks: async () => [] }));
vi.mock('@/components/seo/QueryLanding', () => ({ QueryLandingView: ({ guide }: { guide: React.ReactNode }) => <main>{guide}</main> }));

import FishingPage from '@/app/rybalka-na-kamchatke-tury/page';
import { LandingPage } from '@/components/landings/LandingPage';
import { filledLanding } from '@/lib/landings/filled';
import { LANDINGS, landingByPath, landingBySlug } from '@/lib/landings/landings';
import { fillLiveText, landingWithLiveText, monthLine, type LiveTourRow } from '@/lib/landings/live-text';
import { AvachHowAndWhen } from '@/components/places/PlaceFirstSample';

afterEach(cleanup);

const tour = (slug: string, title: string, activity_type: string, season_start: string | null, season_end: string | null, over: Partial<LiveTourRow> = {}): LiveTourRow =>
  ({ slug, title, activity_type, season_start, season_end, next_open_date: null, location_name: null, ...over });

const ROWS: LiveTourRow[] = [
  tour('lagexp-mys-mayachnyj', 'За снегоходом на Мыс Маячный', 'snowmobile', '2026-11-13', '2027-04-10'),
  tour('lagexp-dva-vulkana-avachinskij-pereval', 'Два вулкана в снегоходном туре', 'snowmobile', '2026-11-13', '2027-04-10'),
  tour('zimnyaya-rybalka-fevral-aprel', 'Зимняя рыбалка: февраль — апрель', 'fishing', '2027-02-20', '2027-04-18'),
  tour('zaporozhets-bukhta-russkaya', 'Морская прогулка в бухту Русскую', 'boat_trip', '2027-06-01', '2027-09-30'),
  tour('splav-bystraya', 'Сплав по реке Быстрая', 'rafting', '2027-07-01', '2027-10-01', { difficulty: 'easy', duration_hours: '12' }),
];
/** Метки сводки заполняет другой слой — lib/safety/access-now-load. */
const leftMarks = (s: string) => [...s.matchAll(/\{\{[^}]+\}\}/g)].map((m) => m[0]).filter((m) => !/^\{\{(access_|region_now)/.test(m));

describe('строка месяца', () => {
  it('число и виды — только туры этого месяца, частые первыми', () => {
    expect(monthLine(ROWS, 4)).toBe('В апреле в каталоге Ведара 3 тура; чаще всего — снегоходный тур, рыбалка');
    expect(monthLine(ROWS, 8)).toBe('В августе в каталоге Ведара 2 тура; чаще всего — морская прогулка, сплав');
  });
  it('пусто и «не ответила» — разные слова', () => {
    expect(monthLine(ROWS, 5)).toBe('Туров с сезоном в мае в каталоге Ведара сейчас нет');
    expect(monthLine(null, 5)).toBe('Сколько туров идёт в мае, каталог сейчас не ответил: сезон указан в карточке каждого тура');
  });
});

describe('«сейчас в каталоге»', () => {
  const now = (mark: string, rows: LiveTourRow[] | null, slug?: string) => fillLiveText(mark, rows, slug ? { block: landingBySlug(slug).tours } : {});
  it('block — тот же отбор, что у блока туров страницы', () => {
    expect(now('{{tours_now:block|Морских туров}}', ROWS, 'morskie-progulki-kamchatka')).toBe('Морских туров в каталоге Ведара сейчас — 1');
    expect(now('{{tours_now:block|Лёгких туров до суток}}', ROWS, 'kamchatka-s-detmi')).toBe('Лёгких туров до суток в каталоге Ведара сейчас — 1');
    expect(now('{{tours_now:block|Хели-ски-туров}}', ROWS, 'heli-ski-kamchatka')).toBe('Хели-ски-туров в каталоге Ведара сейчас нет');
  });
  it('рыбалка месяца и семейные туры', () => {
    expect(now('{{tours_now:fishing-3|Рыболовных туров}}', ROWS)).toBe('Рыболовных туров в каталоге Ведара сейчас — 1');
    expect(now('{{tours_now:fishing-10|Рыболовных туров}}', ROWS)).toBe('Рыболовных туров в каталоге Ведара сейчас нет');
    expect(now('{{tours_now:family|Семейных туров}}', [...ROWS, tour('s', 'Семейный недельный тур', 'eco', null, null)])).toBe('Семейных туров в каталоге Ведара сейчас — 1');
  });
  it('база не ответила — «прочитать не удалось», а не «нет»', () => {
    expect(now('{{tours_now:family|Семейных туров}}', null)).toBe('Сколько семейных туров сейчас в каталоге Ведара, прочитать не удалось');
  });
  it('незнакомый отбор и страница без блока — метка остаётся видна, число не выдумано', () => {
    expect(now('{{tours_now:whatever|Туров}}', ROWS)).toBe('{{tours_now:whatever|Туров}}');
    expect(now('{{tours_now:fishing-13|Туров}}', ROWS)).toBe('{{tours_now:fishing-13|Туров}}');
    expect(now('{{tours_now:block|Туров}}', ROWS, 'gonka-beringiya')).not.toContain('{{');
    expect(now('{{tours_now:block|Туров}}', ROWS, 'kamchatka-samostoyatelno')).toContain('{{');
  });
});

describe('статьи', () => {
  it('ни одной незаполненной метки — при ответе базы, пустом каталоге и отказе', () => {
    for (const l of LANDINGS) {
      for (const rows of [ROWS, [], null]) {
        const t = landingWithLiveText(l, rows);
        expect(leftMarks(t.before + t.after), l.slug).toEqual([]);
      }
    }
  });

  it('карточка места подставляет и обстановку, и каталог: у Курильского озера сезоны туров, а не метки', async () => {
    publicTours.mockResolvedValue([...ROWS, tour('zaporozhets-kurilskoe-ozero-3-dnya', 'Курильское озеро, 3 дня', 'bears', '2027-07-19', '2027-09-29')]);
    const base = landingByPath('/places/kurilskoe-ozero')!;
    const { landing } = await filledLanding(base);
    expect(landing.after).toContain('Автотур гида на 3 дня: 19 июля — 29 сентября');
    expect(landing.before + landing.after).not.toContain('{{');
    // Все страницы с адресом карточки места идут этим же путём.
    for (const l of LANDINGS.filter((x) => x.path.startsWith('/places/'))) {
      const t = (await filledLanding(l)).landing;
      expect(t.before + t.after, l.slug).not.toContain('{{');
    }
    expect(readFileSync('app/places/[id]/page.tsx', 'utf8')).not.toMatch(/landingWithAccessNow|landingWithLiveText/);
  });

  it('снимок каталога и чужое «на эту дату» в текст не возвращаются', () => {
    const STALE = /на эту дату|страниц(ах)? туров на \d|в каталоге на \d|(^|[^а-яё])на \d{1,2}\.\d{2}\.20\d\d/i;
    for (const l of LANDINGS) {
      const lines = `${l.before}\n${l.after}`.split('\n').filter((p) => !/^\d+\. .*https?:/.test(p));
      expect(lines.filter((p) => STALE.test(p)), l.slug).toEqual([]);
    }
  });

  it('гид на странице рыболовных туров: сезоны из каталога, сырых меток нет', async () => {
    publicTours.mockResolvedValue(ROWS);
    const { container } = render(await FishingPage());
    expect(container.textContent).toContain('20 февраля — 18 апреля');
    expect(container.innerHTML).not.toContain('{{');
  });

  it('текст посадочной выводят только страницы, которые его заполняют', () => {
    // Новая страница с LandingContent заполняет метки (filledLanding) и называется здесь.
    const files = ['app', 'components'].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).map((f) => `${d}/${f}`))
      .filter((f) => f.endsWith('.tsx') && readFileSync(f, 'utf-8').includes('<LandingContent')).sort();
    expect(files).toEqual([
      'app/catalog/(list)/page.tsx', 'app/places/[id]/page.tsx', 'app/plans/[slug]/page.tsx',
      'app/rybalka-na-kamchatke-tury/page.tsx', 'components/landings/LandingPage.tsx',
    ]);
  });

  it('сезон тура словами не вписан: его несёт метка карточки', () => {
    const MONTH = '(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)';
    const HAND = new RegExp(`сезон(ом)?( —)?( с)? \\d{1,2} ${MONTH}|(в каталоге|(^|[^а-яё])(тур|выезд|восхожден|прогулк)[а-я]*)[^.|{\\n]{0,90} (с|до|по) \\d{1,2}([–-]\\d{1,2})? ${MONTH}`, 'i');
    for (const l of LANDINGS) {
      const hits = `${l.before}\n${l.after}`.split('\n').filter((p) => !/^\d+\. .*https?:/.test(p)).flatMap((p) => p.match(HAND)?.[0] ?? []);
      expect(hits, l.slug).toEqual([]);
    }
  });

  // 30.12: ярмарки 19–20 и 25–27 декабря стояли на двух страницах как будущие («предварительно», «место объявят позднее»).
  it.each(['kamchatka-v-dekabre', 'novyj-god-na-kamchatke'])('%s: праздники декабря названы с годом, а не как предстоящие', (slug) => {
    const l = LANDINGS.find((x) => x.slug === slug)!;
    const events = `${l.before}\n${l.after}`.split('\n').filter((p) => /^- \*\*(«|Ярмарки|Новогодняя ярмарка)/.test(p));
    expect(events.length).toBeGreaterThanOrEqual(3);
    for (const p of events) {
      expect(p).toContain('в 2026 году');
      expect(p).not.toMatch(/предварительно|уточняется|объявят|анонсир|будет|пройд[её]т/i);
    }
    expect(`${l.description}\n${l.before}\n${l.after}`).not.toMatch(/портал анонсирует|будут в декабре 2026|праздники декабря 2026/);
  });

  it('апрель на странице: число, виды и сезоны туров из каталога', async () => {
    publicTours.mockResolvedValue(ROWS);
    const { container } = render(await LandingPage({ slug: 'kamchatka-v-aprele' }));
    expect(container.textContent).toContain('В апреле в каталоге Ведара 3 тура; чаще всего — снегоходный тур, рыбалка');
    const row = [...container.querySelectorAll('tr')].find((r) => r.textContent?.includes('Мыс Маячный'));
    expect(row?.textContent).toContain('13 ноября — 10 апреля');
    // Снятый с витрины тур: сезона нет, ссылка ведёт в каталог, а не на мёртвую карточку.
    const gone = [...container.querySelectorAll('tr')].find((r) => r.textContent?.includes('Вулканы Камчатки (4 дня)'));
    expect(gone?.textContent).toContain('тур сейчас не опубликован');
    expect(gone?.querySelector('a')?.getAttribute('href')).toBe('/catalog');
    expect(container.innerHTML).not.toContain('{{');
  });

  it('Авачинский перевал: ноябрьская дорога — история, «сейчас» ведёт в сводку', () => {
    const { container } = render(<AvachHowAndWhen />);
    expect(container.textContent).toContain('19 ноября 2026 года Минтуризм края сообщал');
    expect(container.textContent).toContain('Что закрыто и о чём предупреждают сейчас — в сводке Ведара.');
    expect(container.querySelector('a[href="/svodka"]')).not.toBeNull();
    expect(container.textContent).not.toContain('не упомянут');
  });
});
