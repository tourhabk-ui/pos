// @vitest-environment node
/**
 * Утверждённые маршруты парков (20.11): одни слова на карточке, у Кузьмича и в
 * MCP; «не нашли» — не «запрещён»; статус без свежего чтения — «не проверен»;
 * отказ чтения — молчание, а не «не значится».
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

import { ParkApprovedRoute } from '@/components/routes/ParkApprovedRoute';
import {
  APPROVED_ROUTES_SOURCE, PARK_RULE_QUOTE, PASSPORT_BROKEN_WORDS, approvedRouteCaseFor, approvedRouteLines, variantWords, type ApprovedVariant,
} from '@/lib/parks/approved-routes';

const v = (o: Partial<ApprovedVariant>): ApprovedVariant => ({
  parkName: 'Природный парк «Вилючинский»', title: 'Вилючинский водопад', season: 'summer', period: 'июнь-октябрь',
  movement: 'Пешком', passportUrls: ['https://www.vulcanikamchatki.ru/files/p1.pdf'], passportBroken: false, trackUrl: 'https://www.vulcanikamchatki.ru/files/t1.zip',
  sourceUrl: APPROVED_ROUTES_SOURCE, readOn: '2026-11-20', status: null, statusReadOn: null, ...o,
});
const row = (o: Partial<ApprovedVariant>) => {
  const x = v(o);
  return { park_name: x.parkName, title: x.title, season: x.season, period: x.period, movement: x.movement, passport_urls: x.passportUrls, track_url: x.trackUrl, source_url: x.sourceUrl, read_on: x.readOn, status: x.status, status_read_on: x.statusReadOn };
};

beforeEach(() => query.mockReset());

describe('случай маршрута', () => {
  it('связан — варианты из базы', async () => {
    query.mockResolvedValueOnce({ rows: [row({}), row({ season: 'winter', period: 'декабрь-май', movement: 'На лыжах, пешком, на снегоходе' })] });
    const c = await approvedRouteCaseFor('r1', 'vilyuchinsky', 'Природный парк «Вилючинский»');
    expect(c).toMatchObject({ kind: 'linked' });
    expect(c!.kind === 'linked' && c!.variants.map((x) => x.season)).toEqual(['summer', 'winter']);
  });
  it('в парке из трёх, связи нет — «не нашли», не «запрещён»', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    const c = await approvedRouteCaseFor('r2', 'nalychevo', 'Природный парк «Налычево»');
    expect(c).toEqual({ kind: 'not_listed', parkName: 'Природный парк «Налычево»', sourceUrl: APPROVED_ROUTES_SOURCE });
    const line = approvedRouteLines(c).join(' ');
    expect(line).toContain('мы этот маршрут не нашли');
    expect(line).not.toMatch(/запрещ/);
    expect(line).toContain(PARK_RULE_QUOTE);
  });
  it('вне трёх парков — ничего; отказ базы — ничего (молчание, а не «не значится»)', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await approvedRouteCaseFor('r3', 'yuzhno-kamchatsky', 'Южно-Камчатский')).toBeNull();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    query.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: '57014' }));
    expect(await approvedRouteCaseFor('r4', 'nalychevo', 'Налычево')).toBeNull();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('[approved-routes]'), 'SQLSTATE=57014', 'boom');
    err.mockRestore();
  });
});

describe('слова', () => {
  it('вариант: сезон, период, способ; пустое — «не указан»', () => {
    expect(variantWords(v({}))).toBe('летом (июнь-октябрь): Пешком');
    expect(variantWords(v({ season: 'winter', period: null, movement: null }))).toBe('зимой: способ передвижения на странице парка не указан');
  });
  it('связан: маршрут парка, варианты, источник с датой; без свежего чтения статус «не проверен»', () => {
    const lines = approvedRouteLines({ kind: 'linked', variants: [v({}), v({ season: 'winter', period: 'декабрь-май', movement: 'На лыжах' })] });
    expect(lines[0]).toBe('Утверждённый маршрут парка (Природный парк «Вилючинский»): «Вилючинский водопад» — летом (июнь-октябрь): Пешком, статус на странице парка не проверен; зимой (декабрь-май): На лыжах, статус на странице парка не проверен.');
    expect(lines[1]).toContain('прочитано 20.11.2026');
    expect(lines.join(' ')).not.toMatch(/открыт|закрыт/);
  });
});

describe('блок на карточке', () => {
  it('связан: паспорт и трек ссылками, источник и оговорка про статус', () => {
    const html = renderToStaticMarkup(<ParkApprovedRoute approved={{ kind: 'linked', variants: [v({})] }} />);
    expect(html).toContain('Утверждённый маршрут парка</h2>');
    expect(html).toContain('href="https://www.vulcanikamchatki.ru/files/p1.pdf"');
    expect(html).toContain('href="https://www.vulcanikamchatki.ru/files/t1.zip"');
    expect(html).toContain('список прочитан 20.11.2026');
    expect(html).toContain('Статус парк меняет — перед выходом сверьтесь с его страницей.');
  });
  it('паспорт, который у парка отвечает ошибкой: ссылки нет, сказано словами (30.12)', async () => {
    const dead = 'https://www.vulcanikamchatki.ru/images/2024/pasporta_zima_2025/pasport_1_pinachevo-central_nyj.pdf';
    query.mockResolvedValueOnce({ rows: [row({}), row({ season: 'winter', passportUrls: [dead] })] });
    const html = renderToStaticMarkup(<ParkApprovedRoute approved={await approvedRouteCaseFor('r5', 'nalychevo', 'Налычево')} />);
    expect(html).not.toContain(dead);
    expect(html).toContain('href="https://www.vulcanikamchatki.ru/files/p1.pdf"');
    expect(html.split(PASSPORT_BROKEN_WORDS)).toHaveLength(2);
  });
  it('Кузьмич и MCP говорят о нём то же: летний паспорт есть, зимний не открывается (ревью #4857)', () => {
    const winter = v({ season: 'winter', passportUrls: [], passportBroken: true });
    const both = approvedRouteLines({ kind: 'linked', variants: [v({}), winter] });
    expect(both[0]!.split(PASSPORT_BROKEN_WORDS)).toHaveLength(2);
    expect(both[0]!.indexOf(PASSPORT_BROKEN_WORDS)).toBeGreaterThan(both[0]!.indexOf('зимой'));
    expect(both[1]).toContain('Паспорт маршрута и GPS-трек — на сайте парка');
    expect(approvedRouteLines({ kind: 'linked', variants: [winter] })[1]).toMatch(/^GPS-трек — на сайте парка/);
    expect(both[0]).not.toContain('ещё один паспорт');
  });
  it('один паспорт открывается, другой нет — сказано «ещё один», рабочая ссылка на месте (ревью #4857)', async () => {
    query.mockResolvedValueOnce({ rows: [row({ season: 'winter', passportUrls: ['https://www.vulcanikamchatki.ru/images/2024/pasporta_zima_2025/pasport_7.pdf', 'https://www.vulcanikamchatki.ru/files/p2.pdf'] })] });
    const c = await approvedRouteCaseFor('r6', 'nalychevo', 'Налычево');
    const html = renderToStaticMarkup(<ParkApprovedRoute approved={c} />);
    expect(html).toContain('href="https://www.vulcanikamchatki.ru/files/p2.pdf"');
    expect(html).toContain(`ещё один ${PASSPORT_BROKEN_WORDS}`);
    expect(approvedRouteLines(c)[0]).toContain(`ещё один ${PASSPORT_BROKEN_WORDS}`);
  });
  it('не нашли — так и сказано; нет случая — блока нет', () => {
    const html = renderToStaticMarkup(<ParkApprovedRoute approved={{ kind: 'not_listed', parkName: 'Природный парк «Налычево»', sourceUrl: APPROVED_ROUTES_SOURCE }} />);
    expect(html).toContain('мы этот маршрут не нашли');
    expect(renderToStaticMarkup(<ParkApprovedRoute approved={null} />)).toBe('');
  });
});
