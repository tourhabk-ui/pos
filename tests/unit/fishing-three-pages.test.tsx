// @vitest-environment node
/**
 * Три рыболовные страницы по намерению: /hub/fishing — витрина,
 * /fish — справочник, /rybalka-na-kamchatke-tury — посадочная.
 * Canonical у каждой на себя. Строка даты только на посадочной,
 * числа из сводки. Проверка «₽» — только редакционный текст, title,
 * description и строка даты; карточки туров с живыми ценами не проверяем
 * и не трогаем.
 */
import { describe, it, expect } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryLandingView } from '@/components/seo/QueryLanding';
import { landingByKey } from '@/lib/seo/query-landings';
import { landingMetadata } from '@/lib/seo/query-landing-meta';
import {
  fishingCalendarLine,
  fishingLead,
  landingMetaDescription,
  landingSummary,
  landingTitle,
  type LandingSummary,
} from '@/lib/seo/query-landing-view';
import type { LandingTourRow } from '@/lib/seo/query-landings-data';
import { landingBySlug } from '@/lib/landings/landings';
import { FishingGuide } from '@/app/hub/fishing/_FishingGuide';
import { generateMetadata as fishGenerateMetadata } from '@/app/fish/page';
import {
  FISH_FAQ,
  FISH_LEAD,
  FISH_PAGE_DESCRIPTION,
  FISH_PAGE_TITLE,
  FISH_RELATED_LINKS,
  FISH_SECTIONS,
  FISH_TEXT_LINKS,
} from '@/lib/seo/fish-page';

const SITE = 'https://vedarai.ru';

const base: LandingTourRow = {
  id: '1', slug: 'a', title: 'Тур', base_price: '45000', price_unit: 'per_person',
  duration_hours: '10', operator_name: 'Альфа', operator_slug: 'alfa', operator_public: true,
  season_start: null, season_end: null, next_open_date: null, title_zh: null, any_day_open: null,
};

const tours: LandingTourRow[] = [
  { ...base, next_open_date: '2026-12-05' },
  { ...base, id: '2', slug: 'b', title: 'Группа', base_price: '80000', price_unit: 'per_tour', operator_name: 'Бета', operator_slug: 'beta', next_open_date: '2026-12-20' },
  { ...base, id: '3', slug: 'c', title: 'Горбуша', base_price: '60000', operator_name: 'Бета', operator_slug: 'beta', next_open_date: null },
];

function attr(html: string, name: string): string {
  const m = html.match(new RegExp(`data-${name}(?:="[^"]*")?[^>]*>([\\s\\S]*?)</p>`));
  if (!m) throw new Error(`нет data-${name}`);
  return m[1].replace(/<[^>]+>/g, '');
}

describe('canonical трёх рыболовных страниц — на себя', () => {
  it('/fish, /hub/fishing и посадочная не канонизируют друг друга', async () => {
    const fishMetadata = await fishGenerateMetadata();
    expect(fishMetadata.alternates?.canonical).toBe(`${SITE}/fish`);

    const landing = landingByKey('ru-fishing');
    const meta = landingMetadata(landing, SITE, landingSummary(tours, [2026]));
    expect(meta.alternates?.canonical).toBe(`${SITE}/rybalka-na-kamchatke-tury`);

    const hub = readFileSync(join(__dirname, '../../app/hub/fishing/page.tsx'), 'utf8');
    expect(hub).toMatch(/alternates:\s*\{\s*canonical:\s*'\/hub\/fishing'/);
    expect(hub).not.toMatch(/canonical:\s*['"`]\/fish['"`]/);
    expect(hub).not.toMatch(/canonical:\s*['"`][^'"`]*rybalka-na-kamchatke-tury/);

    const header = readFileSync(join(__dirname, '../../components/layout/Header.tsx'), 'utf8');
    expect(header).toContain("href: '/hub/fishing'");
  });
});

describe('строка ближайшего выезда на /rybalka-na-kamchatke-tury', () => {
  const landing = landingByKey('ru-fishing');

  it('дата и N из сводки, без захардкоженных чисел и без свободных мест', () => {
    const s = landingSummary(tours, [2026])!;
    expect(s.nearest).toBe('2026-12-05');
    expect(s.onRequest).toBe(1);
    expect(fishingCalendarLine(s)).toBe('Ближайший выезд в календаре — 05.12.2026; у 1 тура даты по запросу');
    const src = readFileSync(join(__dirname, '../../lib/seo/query-landing-view.ts'), 'utf8');
    const fn = src.slice(src.indexOf('export function fishingCalendarLine'), src.indexOf('export function fishingLead'));
    expect(fn).not.toMatch(/\d{2}\.\d{2}\.\d{4}/);
    expect(fn).not.toMatch(/свободн/i);
  });

  it('нет ближайшей даты — только «даты по запросу»', () => {
    const s = landingSummary([{ ...base, next_open_date: null }], null)!;
    expect(s.nearest).toBeNull();
    expect(s.onRequest).toBe(1);
    expect(fishingCalendarLine(s)).toBe('даты по запросу');
  });

  it('N=0 — вторую часть фразы не показываем; склонение тура/туров', () => {
    const dated = (id: string, date: string): LandingTourRow => ({ ...base, id, next_open_date: date });
    expect(fishingCalendarLine(landingSummary([dated('1', '2026-12-05')], null)!))
      .toBe('Ближайший выезд в календаре — 05.12.2026');
    const two: LandingSummary = { ...landingSummary([dated('1', '2026-12-05')], null)!, onRequest: 2 };
    const five: LandingSummary = { ...landingSummary([dated('1', '2026-12-05')], null)!, onRequest: 5 };
    const twentyOne: LandingSummary = { ...landingSummary([dated('1', '2026-12-05')], null)!, onRequest: 21 };
    expect(fishingCalendarLine(two)).toBe('Ближайший выезд в календаре — 05.12.2026; у 2 туров даты по запросу');
    expect(fishingCalendarLine(five)).toBe('Ближайший выезд в календаре — 05.12.2026; у 5 туров даты по запросу');
    expect(fishingCalendarLine(twentyOne)).toBe('Ближайший выезд в календаре — 05.12.2026; у 21 тура даты по запросу');
  });

  it('строка видна в разметке посадочной, лид без цены', () => {
    const s = landingSummary(tours, [2026])!;
    const html = renderToStaticMarkup(<QueryLandingView landing={landing} tours={tours} summary={s} />);
    expect(attr(html, 'landing-calendar')).toBe(fishingCalendarLine(s));
    expect(attr(html, 'landing-lead')).toBe(fishingLead(landing, s));
    expect(attr(html, 'landing-lead')).not.toMatch(/₽|цен/i);
    expect(html).toContain('data-fishing-see-also');
  });
});

describe('проверка ₽ только в редакционном тексте, title, description и строке даты — не в карточках туров', () => {
  it('title, description, лид, строка даты и перекрёстные тексты без ₽', () => {
    const landing = landingByKey('ru-fishing');
    const s = landingSummary(tours, [2026])!;
    const guide = landingBySlug('rybalka-na-kamchatke-gde-i-kogda-lovit');
    const hubSrc = readFileSync(join(__dirname, '../../app/hub/fishing/page.tsx'), 'utf8');
    const hubTitle = hubSrc.match(/const title = '([^']+)'/)?.[1] ?? '';
    const hubDesc = hubSrc.match(/description: '([^']+)',/)?.[1] ?? '';
    const editorial = [
      landingTitle(landing, s),
      landingMetaDescription(landing, s) ?? '',
      fishingLead(landing, s) ?? '',
      fishingCalendarLine(s),
      landing.intro,
      ...(landing.related ?? []).map((r) => r.label),
      ...landing.faq.map((f) => `${f.q}\n${f.a}`),
      guide.title,
      guide.description,
      guide.before,
      guide.after,
      FISH_PAGE_TITLE,
      FISH_PAGE_DESCRIPTION,
      FISH_LEAD,
      ...FISH_SECTIONS.flatMap((sec) => [sec.heading, ...sec.paragraphs]),
      ...FISH_FAQ.map((f) => `${f.question}\n${f.answer}`),
      ...FISH_RELATED_LINKS.map((l) => l.label),
      hubTitle,
      hubDesc,
      renderToStaticMarkup(<FishingGuide />).replace(/<[^>]+>/g, ''),
    ].join('\n');
    expect(editorial).not.toMatch(/₽/);
    // Карточки туров в этом тесте намеренно не входят: на /hub/fishing
    // (и на посадочной, и в блоке туров /fish) живые цены в ₽ должны остаться.
    const html = renderToStaticMarkup(<QueryLandingView landing={landing} tours={tours} summary={s} />);
    expect(html).toContain('₽'); // цена в карточке тура, это ожидаемо
    expect(attr(html, 'landing-lead')).not.toMatch(/₽/);
    expect(attr(html, 'landing-calendar')).not.toMatch(/₽/);
  });
});

describe('взаимные ссылки трёх страниц', () => {
  it('/fish: в тексте и в «Читайте также» — витрина и посадочная', () => {
    const related = FISH_RELATED_LINKS.map((l) => `${l.href}|${l.label}`);
    expect(related).toContain('/hub/fishing|Рыболовные туры с датами');
    expect(related).toContain('/rybalka-na-kamchatke-tury|Подборка туров на рыбалку');
    const hrefOf = (text: string) => FISH_TEXT_LINKS.find((l) => l.text === text)?.href;
    expect(hrefOf('рыболовных турах с датами')).toBe('/hub/fishing');
    expect(hrefOf('подборке туров на рыбалку')).toBe('/rybalka-na-kamchatke-tury');
  });

  it('/hub/fishing: текстовые ссылки внизу справочного блока, без сдвига витрины', () => {
    const html = renderToStaticMarkup(<FishingGuide />);
    expect(html).toContain('Смотрите также');
    expect(html).toMatch(/href="\/fish"[^>]*>Виды рыбы, сезоны и правила/);
    expect(html).toMatch(/href="\/rybalka-na-kamchatke-tury"[^>]*>Подборка туров на рыбалку/);
    const client = readFileSync(join(__dirname, '../../app/hub/fishing/_FishingPageClient.tsx'), 'utf8');
    expect(client).toContain('Кузьмич');
    const page = readFileSync(join(__dirname, '../../app/hub/fishing/page.tsx'), 'utf8');
    const clientAt = page.indexOf('<FishingPageClient');
    const guideAt = page.indexOf('<FishingGuide');
    expect(clientAt).toBeGreaterThan(0);
    expect(guideAt).toBeGreaterThan(clientAt);
  });

  it('посадочная: в тексте, «По теме» и «Смотрите также» — витрина и справочник', () => {
    const landing = landingByKey('ru-fishing');
    const s = landingSummary(tours, [2026])!;
    const html = renderToStaticMarkup(<QueryLandingView landing={landing} tours={tours} summary={s} />);
    expect(html).toMatch(/href="\/hub\/fishing"[^>]*>рыболовные туры с датами/);
    expect(html).toMatch(/href="\/fish"[^>]*>виды рыбы, сезоны и правила/);
    expect(html).toContain('data-landing-related');
    expect(html).toContain('Рыболовные туры с датами');
    expect(html).toContain('Виды рыбы, сезоны и правила');
    expect(html).toContain('data-fishing-see-also');
    const hrefs = (landing.related ?? []).map((r) => r.href);
    expect(hrefs).toEqual(['/hub/fishing', '/fish']);
  });
});
