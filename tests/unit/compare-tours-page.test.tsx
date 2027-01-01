// @vitest-environment jsdom
/**
 * Сравнение туров для людей: /catalog/compare, кнопка и плашка (#5021).
 * Держит поведение: незаписанное названо, а не подменено нулём; порядок —
 * человека; слов, обращённых к агенту, и оценок на странице нет; снятый тур
 * назван; выбор живёт на устройстве и не больше четырёх.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => undefined, push: () => undefined }) }));
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CompareTourFacts } from '@/lib/tours/compare-render';

const { poolQuery, total, slot } = vi.hoisted(() => ({ poolQuery: vi.fn(), total: vi.fn(), slot: vi.fn() }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: poolQuery } }));
vi.mock('@/lib/seat-requests/core', async (orig) => ({
  ...(await orig<typeof import('@/lib/seat-requests/core')>()), kamchatkaToday: () => '2027-01-01',
}));
vi.mock('@/lib/kuzmich/tour-availability-tool', async (orig) => ({
  ...(await orig<typeof import('@/lib/kuzmich/tour-availability-tool')>()), groupTotalOn: total, nearestSlotFor: slot,
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));

import CompareToursPage, { metadata } from '@/app/catalog/compare/page';
import { CompareToggle } from '@/components/tours/CompareToggle';
import { CompareBar } from '@/components/tours/CompareBar';
import { clearCompareTours, compareSelection, toggleCompareTour } from '@/lib/tours/compare-selection';
import { compareToursForKuzmich } from '@/lib/kuzmich/tour-compare-tool';

const FULL: CompareTourFacts = {
  id: 61, title: 'Мутновский на джипе', slug: 'mutnovskij', base_price: 15000, price_unit: 'per_person',
  duration_type: null, multi_day_count: null, duration_hours: 10, difficulty: 'easy',
  season_start: '2027-07-15', season_end: '2027-10-15', max_participants: 8, group_size_unlimited: false,
  program: [{ title: 'Дорога', text: 'x' }, { title: 'Кратер', text: 'y' }], included: ['обед', 'гид'], not_included: ['страховка'],
  cancellation_policy: 'Бесплатно за 3 дня.', cancellation_free_days: 3, cancellation_late_refund_percent: 50,
  pickup_type: 'hotel_pickup', pickup_details: null, meeting_point: null, operator_id: 'a', operator_name: 'Альфа',
  operator_verified: true, operator_slug: 'alfa', operator_public: true, operator_legal_name: 'ООО «Альфа»',
  operator_inn: '41', operator_ogrn: null, nearest_free_date: '2027-07-19', keeps_schedule: true,
};
/** Записано только имя: всё остальное обязано назваться незаписанным. */
const BARE: CompareTourFacts = {
  ...(Object.fromEntries(Object.keys(FULL).map((k) => [k, null])) as unknown as CompareTourFacts),
  id: 70, title: 'Мутновский пешком', keeps_schedule: false,
};

let facts: CompareTourFacts[] = [];
beforeEach(() => {
  facts = [FULL, BARE];
  poolQuery.mockReset().mockImplementation(async (sql: string, [ids]: [number[]]) => ({
    rows: facts.filter((f) => ids.includes(f.id)).map((f) => (sql.includes('AS photo') ? { id: String(f.id), photo: null } : f)),
  }));
  total.mockReset().mockResolvedValue({ kind: 'total', total: 30000 });
  slot.mockReset().mockResolvedValue({ state: 'found', date: '2027-07-20', remaining: 4 });
  clearCompareTours();
});
afterEach(cleanup);

const open = async (q: Record<string, string>) => render(await CompareToursPage({ searchParams: Promise.resolve(q) }));
describe('пустое сравнение и недавние просмотры', () => {
  it('пустая страница показывает ранее просмотренный тур с устройства', async () => {
    window.localStorage.setItem('vedar_recent_views', JSON.stringify([{
      kind: 'tour', id: '61', tourId: 61, href: '/catalog/tours/mutnovskij', title: 'Мутновский на джипе',
      photo: null, meta: null, at: '2027-01-01T00:00:00.000Z',
    }]));
    try {
      await open({});
      const feed = await screen.findByTestId('recent-views');
      expect(within(feed).getByRole('heading', { name: 'Недавно смотрели' })).toBeTruthy();
      expect(within(feed).getByRole('link', { name: /Мутновский на джипе/ }).getAttribute('href')).toBe('/catalog/tours/mutnovskij');
      cleanup();
      await open({ ids: '61,70' });
      expect(screen.queryByTestId('recent-views')).toBeNull();
    } finally {
      window.localStorage.removeItem('vedar_recent_views');
    }
  });
});

const row = (key: string) => document.querySelector(`[data-row="${key}"]`) as HTMLElement;
const cells = (key: string) => within(row(key)).getAllByRole('cell').map((c) => c.textContent ?? '');

describe('страница сравнения', () => {
  it('туры стоят в порядке человека, у незаписанного — слова, а не ноль и не «1 день»', async () => {
    await open({ ids: '70,61' });
    const names = screen.getAllByRole('columnheader').slice(1).map((h) => h.textContent ?? '');
    expect(names[0]).toContain('Мутновский пешком');
    expect(names[1]).toContain('Мутновский на джипе');
    expect(cells('price')[0]).toBe('—не записано');
    expect(cells('price')[1]).toMatch(/15\s000 ₽/);
    expect(cells('duration')[0]).toBe('—не записано');
    fireEvent.click(screen.getByRole('button', { name: /Как попасть, программа и условия отмены/ }));
    expect(cells('cancellation')[0]).toBe('—не записано');
    expect(cells('cancellation')[1]).toBe('Бесплатно за 3 дня.');
    for (const t of document.querySelectorAll('[role="cell"]')) expect(t.textContent).not.toMatch(/(^|[^\d\s])\s?0 ₽|^1 день$|null/);
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it('ни слов для агента, ни оценок, ни размера группы', async () => {
    await open({ ids: '61,70', people: '2' });
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/get_tour|create_booking|не называй|не обещай|не говори|ID\d|people/);
    expect(text).not.toMatch(/лучш|рекоменд|выгодн|рейтинг/i);
    expect(row('group')).toBeNull();
  });

  it('числа людей на странице нет: ни «Сколько вас?», ни «Цена за N чел.», ни «мест хватит», даже с ?people=', async () => {
    await open({ ids: '61,70', people: '2' });
    const text = document.body.textContent ?? '';
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(text).not.toMatch(/Сколько вас|Посчитать цену|Цена за \d+ чел|мест хватит|\d+ чел\.|на всех/);
    expect(cells('price')[0]).toMatch(/15\s000 ₽/);
    expect(total).not.toHaveBeenCalled();
    expect(slot).not.toHaveBeenCalled();
  });

  it('оператор — только имя: без «проверен платформой», ООО и ИНН', async () => {
    await open({ ids: '61,70' });
    expect(cells('operator')[0]).toBe('Альфа');
    expect(document.body.textContent).not.toMatch(/проверен платформой|ООО|ИНН|исполнитель/);
    // Снимок для сравнения без сети тоже без реквизитов и отметки проверки.
    await new Promise((r) => setTimeout(r, 0));
    const saved = window.localStorage.getItem('vedar_compare_snapshots') ?? '';
    expect(saved).toContain('Мутновский на джипе');
    expect(saved).not.toMatch(/проверен платформой|ООО|ИНН|чел\./);
  });

  it('«Только отличия» прячет совпавшее, но не то, чего у кого-то нет', async () => {
    facts = [FULL, { ...FULL, id: 70, title: 'Второй', base_price: 9000, cancellation_policy: null }];
    await open({ ids: '61,70' });
    expect(row('duration').textContent).toContain('одинаково');
    fireEvent.click(screen.getByLabelText('Только отличия'));
    expect(row('duration')).toBeNull();
    expect(row('price').textContent).toContain('отличается');
    // Условия отмены — под раскрытием.
    fireEvent.click(screen.getByRole('button', { name: /Как попасть, программа и условия отмены/ }));
    expect(row('cancellation')).not.toBeNull();
  });

  it('разная цена — отличие: строка не прячется под «Только отличия»', async () => {
    facts = [FULL, { ...FULL, id: 70, base_price: 9000 }];
    await open({ ids: '61,70', people: '2' });
    const text = cells('price');
    expect(text[0]).not.toBe(text[1]);
    expect(row('price').textContent).toContain('отличается');
    fireEvent.click(screen.getByLabelText('Только отличия'));
    expect(row('price')).not.toBeNull();
  });

  it('строка даты мест не обещает: у тура без календаря их никто не считал', async () => {
    facts = [{ ...FULL, keeps_schedule: false }, BARE];
    await open({ ids: '61,70', people: '3' });
    expect(row('nearest_date').textContent).not.toMatch(/мест хватит|\d+ чел/);
  });

  it('компания без имени названа незаписанной', async () => {
    await open({ ids: '61,70' });
    expect(cells('operator')[1]).toContain('компания не записана');
    expect(cells('operator')[0]).not.toContain('не записана;');
  });

  it('цены за человека и за группу не объявляются ни одинаковыми, ни разными', async () => {
    facts = [FULL, { ...FULL, id: 70, price_unit: 'per_tour' }];
    await open({ ids: '61,70' });
    expect(row('price').textContent).toContain('цена назначена за разное');
  });

  it('тура на витрине нет — назван, столбца нет, из выбора на устройстве ушёл', async () => {
    toggleCompareTour(61); toggleCompareTour(70); toggleCompareTour(99);
    await open({ ids: '61,70,99' });
    expect(screen.getByRole('status').textContent).toContain('Тура № 99 на витрине нет');
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
    expect(compareSelection()).toEqual([61, 70]);
    for (const [sql] of poolQuery.mock.calls) expect(sql).toMatch(/is_published/);
  });

  it('один тур, ни одного и отказ базы — разные слова', async () => {
    await open({ ids: '61' });
    expect(document.body.textContent).toContain('Пока выбран один тур');
    expect(document.body.textContent).toContain('Место для второго тура');
    expect(document.body.textContent).toContain('Мутновский на джипе');
    cleanup();
    await open({ ids: 'abc,-5' });
    expect(document.body.textContent).toContain('Пока нечего сравнивать');
    cleanup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    poolQuery.mockRejectedValue(Object.assign(new Error('нет связи'), { code: '57P01' }));
    await open({ ids: '61,70' });
    expect(document.body.textContent).toContain('Это сбой у нас');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('снимки не прочитались — сравнение всё равно открыто', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const base = poolQuery.getMockImplementation();
    poolQuery.mockImplementation(async (sql: string, args: unknown) => {
      if (sql.includes('AS photo')) throw new Error('x');
      return base?.(sql, args);
    });
    await open({ ids: '61,70' });
    expect(screen.getByRole('table')).toBeTruthy();
    log.mockRestore();
  });
});

describe('выбор туров', () => {
  it('две кнопки — плашка со ссылкой в порядке выбора; выбор лежит на устройстве', () => {
    render(<><CompareToggle tourId={70} /><CompareToggle tourId={61} /><CompareBar /></>);
    expect(screen.queryByRole('region')).toBeNull();
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(screen.getByRole('region').textContent).toContain('В сравнении 1 тур');
    expect(within(screen.getByRole('region')).queryByRole('link')).toBeNull();
    fireEvent.click(screen.getAllByRole('button')[1]);
    expect(within(screen.getByRole('region')).getByRole('link').getAttribute('href')).toBe('/catalog/compare?ids=70,61');
    expect(window.localStorage.getItem('vedar_compare_tours')).toBe('70,61');
    fireEvent.click(screen.getByRole('button', { name: 'Очистить сравнение' }));
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('четвёртый тур не вытесняет первый: кнопка закрыта и говорит почему', () => {
    [1, 2, 3].forEach(toggleCompareTour);
    render(<CompareToggle tourId={4} />);
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain('В сравнении уже 3 тура');
    toggleCompareTour(4);
    expect(compareSelection()).toEqual([1, 2, 3]);
  });
});

describe('ссылка в ответе Кузьмича', () => {
  const resolve = async (pageLink: boolean) => {
    poolQuery.mockImplementation(async () => ({ rows: facts.map((f) => ({ ...f })) }));
    const mod = await import('@/lib/kuzmich/tour-availability-tool');
    const spy = vi.spyOn(mod, 'resolveTourChoice').mockImplementation(async (ref: string) => ({
      kind: 'one', tour: { id: Number(ref), title: 'т', operator_name: 'о' },
    }) as never);
    const text = await compareToursForKuzmich({ tours: '70, 61', people: '2', pageLink });
    spy.mockRestore();
    return text;
  };
  it('в чате — адрес той же таблицы, агенту по MCP строки нет', async () => {
    expect(await resolve(true)).toContain('/catalog/compare?ids=70,61');
    expect(await resolve(true)).not.toContain('people=');
    expect(await resolve(false)).not.toContain('/catalog/compare');
  });
});
