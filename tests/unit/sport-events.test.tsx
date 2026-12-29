// @vitest-environment jsdom
/**
 * Спортивные события /events по открытым данным sport41.ru (владелец 24.12).
 * Судит вызовом и рендером: прошедшее уходит по камчатскому времени, отказ
 * источника не выдаётся за «событий нет», контакты людей не попадают на страницу.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, within } from '@testing-library/react';
import {
  loadSportEvents, parseSport41, peekSportEventsFetchedAt, resetSportEventsCache, tidyTitle, upcomingByDay,
} from '@/lib/calendar/sport41';
import { SportEventsView } from '@/components/events/SportEventsView';
import { sportEventsJsonLd } from '@/lib/seo/sport-events-jsonld';

const row = (o: Record<string, unknown> = {}) => ({
  id: 10, title: 'Массовые катания', event_date: '2027-01-02', start_time: '11:30', end_time: '17:00', sport: 'Коньки',
  fee: 'paid', audience_svo: 0, status: 'approved', facility_name: 'Ледовая арена «Вулкан»', other_venue: '', ...o,
});
const feed = (...results: unknown[]) => ({ timezone: 'Asia/Kamchatka', period: { from: '2026-12-14', to: '2027-01-31' }, results });
const AT = '2027-01-01T00:00:00.000Z';
const NOW = new Date(AT);
const read = (...rows: unknown[]) => parseSport41(feed(...rows), AT);
const okEvents = (...rows: unknown[]) => { const r = read(...rows); if (r.kind !== 'ok') throw new Error(r.reason); return r.events; };
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

beforeEach(() => { resetSportEventsCache(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('разбор', () => {
  it('по порядку дней и времени, ссылка — на карточку события у источника', () => {
    const e = okEvents(row({ id: 2, event_date: '2027-01-03' }), row({ id: 1, start_time: '18:00', end_time: '20:00' }), row());
    expect(e.map((x) => x.id)).toEqual([10, 1, 2]);
    expect(e[0].url).toBe('https://sport41.ru/events?day=2027-01-02#event-10');
  });

  it('набор названия приводится к виду сайта, слова те же', () => {
    expect(tidyTitle('КАТАНИЕ НА СОБАЧЬИХ УПРЯЖКАХ')).toBe('Катание на собачьих упряжках');
    expect(tidyTitle('Обзорная, ознакомительная экскурсия.')).toBe('Обзорная, ознакомительная экскурсия');
    expect(tidyTitle('"ЛЫЖНЯ РОССИИ"')).toBe('«Лыжня россии»');
    expect(tidyTitle('5-й забег')).toBe('5-й забег');
    expect(tidyTitle('Акция "Вставай на лыжи"')).toBe('Акция «Вставай на лыжи»');
  });

  it('непроверенное порталом и кривое не показывается; незнакомое условие оплаты — «не знаем»', () => {
    const e = okEvents(row(), row({ id: 11, status: 'pending' }), row({ id: 12, event_date: 'завтра' }), row({ id: 13, fee: 'donation' }));
    expect(e.map((x) => [x.id, x.fee])).toEqual([[10, 'paid'], [13, null]]);
  });

  it('формат сменился — отказ, а не пустая афиша', () => {
    expect(parseSport41({ items: [] }, AT).kind).toBe('failed');
    expect(read({ id: 1, name: 'x' }).kind).toBe('failed');
    expect(read().kind).toBe('ok');
  });

  it('прошедшее уходит по камчатскому времени, идущее остаётся', () => {
    const e = okEvents(row());
    expect(upcomingByDay(e, new Date('2027-01-02T04:59:00Z'))).toHaveLength(1); // 16:59 на Камчатке
    expect(upcomingByDay(e, new Date('2027-01-02T05:01:00Z'))).toHaveLength(0); // 17:01
  });
});

describe('чтение источника', () => {
  it('удачный снимок помнится: второй заход источник не дёргает', async () => {
    const f = answer(feed(row()));
    await loadSportEvents(NOW, f);
    await loadSportEvents(new Date(NOW.getTime() + 30 * 60_000), f);
    expect(f).toHaveBeenCalledTimes(1);
    expect(peekSportEventsFetchedAt()).toBe(AT);
  });

  it('источник упал после удачи — прежний снимок со своим временем и пометкой', async () => {
    await loadSportEvents(NOW, answer(feed(row())));
    const later = await loadSportEvents(new Date(NOW.getTime() + 2 * 3600_000), answer({}, 502));
    expect(later).toMatchObject({ kind: 'ok', stale: true, fetchedAt: AT });
  });

  it('источник молчит, а прежний список весь прошёл — отказ, а не «событий нет»', async () => {
    await loadSportEvents(NOW, answer(feed(row())));
    const feb = new Date('2027-02-10T00:00:00Z');
    expect((await loadSportEvents(feb, answer({}, 502))).kind).toBe('failed');
    // и из памяти, без нового запроса, — тот же ответ
    expect((await loadSportEvents(new Date(feb.getTime() + 1000), answer(feed(row())))).kind).toBe('failed');
  });

  it('обрыв — вторая попытка; обе неудачны — отказ', async () => {
    const flaky = vi.fn().mockRejectedValueOnce(new Error('reset')).mockResolvedValueOnce(new Response(JSON.stringify(feed(row()))));
    expect((await loadSportEvents(NOW, flaky as unknown as typeof fetch)).kind).toBe('ok');
    resetSportEventsCache();
    expect((await loadSportEvents(NOW, answer({}, 503))).kind).toBe('failed');
    expect(peekSportEventsFetchedAt()).toBeNull();
  });
});

describe('страница', () => {
  it('день, время, площадка, цена и метка — словами источника', () => {
    render(<SportEventsView now={NOW} freeOnly={false} read={read(row({ id: 18, title: 'Снежный переполох', event_date: '2027-01-04', start_time: '18:00', end_time: '20:00', fee: 'mixed', audience_svo: 1, facility_name: 'Стадион «Спартак»' }))} />);
    const day = screen.getByRole('region', { name: '4 января, понедельник' });
    expect(day).toHaveTextContent('18:00–20:00');
    expect(day).toHaveTextContent('Стадион «Спартак»');
    expect(day).toHaveTextContent('Частично платно');
    expect(day).toHaveTextContent('Детям из семей СВО');
    expect(within(day).getByRole('link', { name: 'Снежный переполох' })).toHaveAttribute('href', 'https://sport41.ru/events?day=2027-01-04#event-18');
  });

  it('«Только бесплатные» оставляет бесплатные', () => {
    render(<SportEventsView now={NOW} freeOnly read={read(row(), row({ id: 42, title: 'Лыжный забег', fee: 'free' }))} />);
    expect(screen.getByRole('link', { name: 'Лыжный забег' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Массовые катания' })).toBeNull();
  });

  it('отказ источника и пустая афиша — разные слова', () => {
    const { unmount } = render(<SportEventsView now={NOW} freeOnly={false} read={{ kind: 'failed', reason: 'сеть' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Это не значит, что событий нет');
    unmount();
    render(<SportEventsView now={new Date('2027-02-10T00:00:00Z')} freeOnly={false} read={read(row())} />);
    expect(screen.getByRole('status')).toHaveTextContent('Предстоящих событий sport41.ru сейчас не называет');
  });

  it('разметка — только предстоящее; событий нет — узла нет', () => {
    const e = okEvents(row({ event_date: '2026-12-20' }), row({ id: 42, fee: 'free' }));
    const ld = sportEventsJsonLd(e, NOW) as { itemListElement: Array<{ item: Record<string, unknown> }> };
    expect(ld.itemListElement).toHaveLength(1);
    expect(ld.itemListElement[0].item).toMatchObject({ startDate: '2027-01-02T11:30:00+12:00', isAccessibleForFree: true });
    expect(sportEventsJsonLd(e, new Date('2027-03-01T00:00:00Z'))).toBeNull();
  });

  it('описание в разметке — слова афиши; неназванное источником не дописано', () => {
    const e = okEvents(
      row({ end_time: '20:00', fee: 'mixed', audience_svo: 1, other_venue: 'стартовая поляна' }),
      row({ id: 11, title: 'Забег', start_time: '12:00', end_time: '', fee: 'donation', facility_name: '' }),
    );
    const [full, bare] = (sportEventsJsonLd(e, NOW) as { itemListElement: Array<{ item: Record<string, unknown> }> }).itemListElement.map((x) => x.item);
    expect(full).toMatchObject({
      endDate: '2027-01-02T20:00:00+12:00',
      description: 'Коньки. Ледовая арена «Вулкан», стартовая поляна. Частично платно. Детям из семей СВО.',
    });
    render(<SportEventsView now={NOW} freeOnly={false} read={read(row({ end_time: '20:00', fee: 'mixed', audience_svo: 1, other_venue: 'стартовая поляна' }))} />);
    const shown = screen.getByRole('region', { name: '2 января, суббота' }).textContent ?? '';
    for (const fact of String(full.description).replace(/\.$/, '').split('. ')) expect(shown).toContain(fact);

    expect(bare.description).toBe('Коньки.');
    for (const key of ['endDate', 'organizer', 'performer', 'image']) expect(bare).not.toHaveProperty(key);
  });
});
