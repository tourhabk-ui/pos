/**
 * Компактный блок «Ближайшие даты» на странице тура (слово владельца 05.12:
 * «Да, как в макете»). Выбор дат, честные пустые состояния, серверная
 * разметка, ленивая загрузка календаря и то, что в браузер не идут числа мест.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/tours/tour-slots', () => ({
  loadTourOpenSlots: vi.fn(async () => ({
    status: 'ok',
    slots: [
      { date: '2026-12-04', available_slots: 8, booked_slots: 0, free_slots: 8 },
      { date: '2026-12-06', available_slots: 8, booked_slots: 3, free_slots: 5 },
      { date: '2026-12-07', available_slots: 8, booked_slots: 0, free_slots: 8 },
    ],
  })),
}));

import TourDatesCompact from '@/components/tours/TourDatesCompact';
import { TourDateProvider, useTourDate } from '@/components/tours/TourDateContext';
import { chipLabel, pickCompactDates, type CompactDates } from '@/lib/tours/compact-dates';
import { loadCompactDates } from '@/lib/tours/compact-dates-load';

const TODAY = '2026-12-05';
const NEAR: CompactDates = { mode: 'near', dates: ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'] };

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, slots: [{ date: '2026-12-06', available: true }] }) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('pickCompactDates: окно 60 дней по Камчатке', () => {
  it('near / later / none и граница в ровно 60 дней', () => {
    expect(pickCompactDates(['2026-12-05'], TODAY).mode).toBe('near');
    expect(pickCompactDates(['2027-02-03'], TODAY).mode).toBe('near'); // 05.12 + 60 дней
    expect(pickCompactDates(['2027-02-04'], TODAY).mode).toBe('later');
    expect(pickCompactDates(['2027-07-26', '2027-07-27'], TODAY)).toEqual({ mode: 'later', dates: ['2027-07-26', '2027-07-27'] });
    expect(pickCompactDates([], TODAY)).toEqual({ mode: 'none', dates: [] });
  });

  it('прошедшие даты не берутся; не больше пяти; без повторов; по возрастанию', () => {
    const r = pickCompactDates(['2026-12-04', '2026-12-09', '2026-12-05', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-10'], TODAY);
    expect(r.dates).toEqual(['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']);
  });

  it('«сегодня» берётся как переданный день, а не как день по UTC: на границе суток окно сдвигается вместе с ним', () => {
    expect(pickCompactDates(['2027-02-03'], '2026-12-05').mode).toBe('near');
    expect(pickCompactDates(['2027-02-03'], '2026-12-04').mode).toBe('later');
  });

  it('подписи чипа и доступное имя', () => {
    expect(chipLabel('2026-12-05')).toMatchObject({ wd: 'сб', short: '5 дек', aria: '5 декабря 2026, суббота', long: '5 декабря 2026' });
  });
});

describe('loadCompactDates: в клиент идут только даты', () => {
  it('из строк слотов остаются даты; числа мест не выходят', async () => {
    const r = await loadCompactDates(62, Date.parse('2026-12-05T00:00:00Z'));
    expect(r).toEqual({ mode: 'near', dates: ['2026-12-06', '2026-12-07'] });
    expect(JSON.stringify(r)).not.toMatch(/free|slots|booked|available/);
  });
});

describe('серверная разметка блока', () => {
  const html = renderToStaticMarkup(<TourDatesCompact data={NEAR} basePath="/catalog/tours/gorelyy" tourId={62} tourTitle="Горелый" variant="m" />);
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');

  it('пять чипов-ссылок ?date=…#booking с rel=nofollow и доступным именем', () => {
    const chips = [...doc.querySelectorAll('a.td__chip')];
    expect(chips).toHaveLength(5);
    expect(chips[0].getAttribute('href')).toBe('/catalog/tours/gorelyy?date=2026-12-05#booking');
    expect(chips.every((a) => a.getAttribute('rel') === 'nofollow')).toBe(true);
    expect(chips[0].getAttribute('aria-label')).toBe('5 декабря 2026, суббота');
  });

  it('заголовок — абзац, а не H2/H3; дерево заголовков не растёт', () => {
    expect(doc.querySelector('h1, h2, h3, h4')).toBeNull();
    expect(doc.querySelector('p.td__title')!.textContent).toBe('Ближайшие даты');
  });

  it('«Весь календарь» — нативный <details>, закрыт; на телефоне id="dates", в колонке id="dates-d"', () => {
    const d = doc.querySelector('details.td__full')!;
    expect(d.hasAttribute('open')).toBe(false);
    expect(d.querySelector('summary')).not.toBeNull();
    expect(doc.querySelector('#dates')).not.toBeNull();
    const desk = new DOMParser().parseFromString(
      `<body>${renderToStaticMarkup(<TourDatesCompact data={NEAR} basePath="/x" tourId={1} tourTitle="x" variant="d" />)}</body>`, 'text/html');
    expect(desk.querySelector('#dates-d')).not.toBeNull();
    expect(desk.querySelector('#dates')).toBeNull();
  });

  it('ни цифр мест, ни «осталось мало», ни размера группы', () => {
    expect(html).not.toMatch(/осталось|мест[ао]?\b|свободн\w+ мест|группы|человек/i);
    expect(html).not.toMatch(/\bfree\b|free_slots|available_slots/);
  });
});

describe('честные пустые состояния', () => {
  it('later: правда про 60 дней и настоящие даты', () => {
    const html = renderToStaticMarkup(<TourDatesCompact data={{ mode: 'later', dates: ['2027-07-26', '2027-07-27'] }} basePath="/x" tourId={1} tourTitle="x" variant="m" />);
    expect(html).toContain('В ближайшие 60 дней свободных дат нет. Ближайшие — с 26 июля 2027.');
    expect(html).toContain('?date=2027-07-26#booking');
  });

  it('none: «Свободных дат пока нет», чипов нет, кнопка календаря на месте', () => {
    const html = renderToStaticMarkup(<TourDatesCompact data={{ mode: 'none', dates: [] }} basePath="/x" tourId={1} tourTitle="x" variant="m" />);
    expect(html).toContain('Свободных дат пока нет.');
    expect(html).not.toContain('td__chip');
    expect(html).toContain('<details');
  });

  it('none без расписания: слова сервера вместо отказа, пустого календаря нет', () => {
    const html = renderToStaticMarkup(<TourDatesCompact data={{ mode: 'none', dates: [] }} basePath="/x" tourId={1} tourTitle="x" variant="m" onRequest="Любая дата — места подтвердит оператор." />);
    expect(html).toContain('Любая дата — места подтвердит оператор.');
    expect(html).not.toContain('Свободных дат пока нет');
    expect(html).not.toContain('Ближайшие даты');
    expect(html).not.toContain('<details');
  });

  it('failed: не «дат нет», а «не удалось прочитать»', () => {
    const html = renderToStaticMarkup(<TourDatesCompact data={{ mode: 'failed', dates: [] }} basePath="/x" tourId={1} tourTitle="x" variant="m" />);
    expect(html).toContain('Не удалось прочитать даты');
    expect(html).not.toContain('Свободных дат пока нет');
  });
});

function Probe() {
  const t = useTourDate();
  return <output data-testid="probe">{t ? `${t.date}|${t.nonce}` : 'no-provider'}</output>;
}

describe('поведение с JS', () => {
  it('клик по чипу кладёт дату в общее состояние и подсвечивает чип; без перехода по ссылке', () => {
    render(<TourDateProvider><TourDatesCompact data={NEAR} basePath="/x" tourId={1} tourTitle="x" variant="m" /><Probe /></TourDateProvider>);
    const chip = screen.getByLabelText('7 декабря 2026, понедельник');
    const notPrevented = fireEvent.click(chip);
    expect(notPrevented).toBe(false); // preventDefault: адрес не меняется
    expect(screen.getByTestId('probe').textContent).toBe('2026-12-07|1');
    expect(chip.getAttribute('aria-current')).toBe('true');
  });

  it('без провайдера чип остаётся обычной ссылкой', () => {
    render(<TourDatesCompact data={NEAR} basePath="/x" tourId={1} tourTitle="x" variant="m" />);
    expect(fireEvent.click(screen.getByLabelText('7 декабря 2026, понедельник'))).toBe(true);
  });

  it('/slots не запрашивается, пока «Весь календарь» не открыт; после открытия — один запрос', async () => {
    const { container } = render(<TourDateProvider><TourDatesCompact data={NEAR} basePath="/x" tourId={62} tourTitle="x" variant="m" /></TourDateProvider>);
    await act(async () => { await Promise.resolve(); });
    expect(fetch).not.toHaveBeenCalled();
    const details = container.querySelector('details')!;
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    // Сетка грузится через next/dynamic: под нагрузкой набора импорт дольше
    // 50 мс. Ждём условие, а не время; второго запроса быть не должно.
    const slotsCalls = () => (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map((c) => String(c[0])).filter((u) => u.includes('/api/tours/62/slots'));
    await act(async () => { await vi.waitFor(() => expect(slotsCalls().length).toBeGreaterThan(0), { timeout: 3000 }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(slotsCalls()).toHaveLength(1);
  });
});

describe('страница тура: без кэша', () => {
  it('маршрут закреплён как динамический, ISR-таймера нет', () => {
    const src = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/page.tsx'), 'utf-8');
    expect(src).toMatch(/export const dynamic = 'force-dynamic'/);
    expect(src).not.toMatch(/export const revalidate\b/);
    expect(src).toMatch(/loadCompactDates\(tour\.id\)/);
  });
});
