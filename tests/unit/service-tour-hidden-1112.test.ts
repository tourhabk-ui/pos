/**
 * Служебный тур проверки оплаты скрыт с витрины и из поиска
 * (владелец 11.12.2026, «служебный убираем»).
 *
 * 11.12.2026 /catalog/tours/sluzhebnaya-proverka-oplaty-ne-pokupat стоял в
 * /catalog, /zh/catalog, sitemap.xml (RU и ZH) и llms.txt, а Google его
 * проиндексировал. Здесь проверяется:
 *  - шлюз витрины publicTourSql отсекает служебный тур (его зовут каталог,
 *    sitemap, llms.txt, zh-списки);
 *  - прямая ссылка tourOpenByLinkSql служебный тур не закрывает;
 *  - китайская карточка по прямой ссылке открывает служебный тур;
 *  - метаданные русской и китайской карточек отдают noindex, nofollow,
 *    обычный тур — нет.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const poolQuery = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));

import { publicTourSql, tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import {
  serviceTourSql, isServiceTour, SERVICE_TOUR_SLUG, SERVICE_TOUR_TITLE, SERVICE_PARTNER_SOURCE,
} from '@/lib/tours/service-tour';

const ROOT = join(__dirname, '..', '..');
const src = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('признак служебного тура', () => {
  it('узнаёт по slug, по title и по имени служебного партнёра', () => {
    expect(isServiceTour({ slug: SERVICE_TOUR_SLUG })).toBe(true);
    expect(isServiceTour({ slug: null, title: SERVICE_TOUR_TITLE })).toBe(true);
    expect(isServiceTour({ slug: 'x', title: 'Другой', operator_name: 'Служебный — проверка оплаты' })).toBe(true);
  });

  it('обычный тур служебным не считает', () => {
    expect(isServiceTour({ slug: 'zimnyaya-rybalka-noyabr-yanvar', title: 'Зимняя рыбалка: ноябрь — январь', operator_name: 'Камчатская рыбалка' })).toBe(false);
    expect(isServiceTour(null)).toBe(false);
  });

  it('совпадает с опознавательными строками обвязки payment-test-setup', () => {
    const setup = src('app/api/cron/payment-test-setup/route.ts');
    expect(setup).toContain(`const TOUR_TITLE = '${SERVICE_TOUR_TITLE}'`);
    expect(setup).toContain(`'${SERVICE_PARTNER_SOURCE}'`);
  });

  it('алиас проверяется, как у остальных условий шлюза', () => {
    expect(() => serviceTourSql("ot; DROP TABLE operator_tours --")).toThrow();
    expect(serviceTourSql('')).toContain('operator_tours.slug');
    expect(serviceTourSql('')).not.toContain('.operator_tours');
  });
});

describe('шлюз витрины и прямая ссылка', () => {
  it('publicTourSql отсекает служебный тур', () => {
    expect(publicTourSql('ot')).toContain(`NOT ${serviceTourSql('ot')}`);
    expect(publicTourSql('')).toContain(`NOT ${serviceTourSql('')}`);
  });

  it('tourOpenByLinkSql служебный тур не закрывает: прямая ссылка работает', () => {
    expect(tourOpenByLinkSql('ot')).not.toContain('svc_gate');
    expect(tourOpenByLinkSql('ot')).not.toContain(SERVICE_TOUR_SLUG);
  });

  it('каталог, sitemap и llms.txt читают туры через publicTourSql', () => {
    for (const f of ['lib/landings/tours.ts', 'lib/seo/sitemap-entries.ts', 'app/llms.txt/route.ts', 'lib/zh/content.ts', 'lib/zh/entry.ts']) {
      expect(src(f), f).toContain('publicTourSql(');
    }
  });

  it('китайская карточка по прямой ссылке пускает служебный тур, списки — нет', () => {
    const zh = src('lib/zh/content.ts');
    expect(zh).toContain('const TOUR_PAGE_SELECT = TOUR_SELECT.replace(');
    expect(zh).toMatch(/loadZhTourPage[\s\S]*TOUR_PAGE_SELECT/);
    expect(zh).toMatch(/loadZhTourSources[\s\S]*?\$\{TOUR_SELECT\} ORDER BY/);
  });
});

describe('метаданные карточек', () => {
  beforeEach(() => { poolQuery.mockReset(); });

  it('исходники обеих карточек ставят noindex, nofollow служебному туру', () => {
    const ru = src('app/catalog/tours/[id]/page.tsx');
    expect(ru).toContain('isServiceTour(tour) ? { robots: { index: false, follow: false } } : {}');
    const zh = src('app/zh/tours/[slug]/page.tsx');
    expect(zh).toContain('const serviceTour = isServiceTour(tour);');
    expect(zh).toContain('robots: { index: indexable, follow: !serviceTour }');
  });
});

describe('запросы китайской карточки и списков (мок базы)', () => {
  beforeEach(() => { poolQuery.mockReset(); poolQuery.mockResolvedValue({ rows: [] }); });

  it('loadZhTourPage ищет и среди служебных туров, loadZhTourSources — только по шлюзу витрины', async () => {
    const zh = await import('@/lib/zh/content');
    await zh.loadZhTourPage(SERVICE_TOUR_SLUG);
    const pageSql = String(poolQuery.mock.calls[0]?.[0] ?? '');
    expect(pageSql).toContain(`OR (${tourOpenByLinkSql('ot')} AND ${serviceTourSql('ot')})`);
    poolQuery.mockClear();
    await zh.loadZhTourSources();
    const listSql = String(poolQuery.mock.calls[0]?.[0] ?? '');
    expect(listSql).toContain(publicTourSql('ot'));
    expect(listSql).not.toContain('svc_gate WHERE svc_gate.id = ot.operator_id AND svc_gate.external_source = \'service-payment-test\')) OR');
    expect(listSql).not.toContain('tourOpenByLinkSql');
    expect(listSql).not.toMatch(/OR \(ot\.is_active/);
  });
});
