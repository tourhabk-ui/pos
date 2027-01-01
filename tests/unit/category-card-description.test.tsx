/**
 * Карточка страницы категории и её зонного среза показывает начало описания
 * (14.10) — рендером, как видит человек (правило 13.10).
 *
 * Перепись sitemap 14.10 (прогон 8) нашла тонкими четыре зонных среза:
 * /routes/eco/eastern, /routes/eco/northern, /routes/eco/western,
 * /routes/trekking/avachinsky — меньше 150 слов в серверном HTML. Срез
 * по замыслу без сочинённого текста, а карточка категории показывала одно
 * имя: три-четыре карточки давали список названий. Описание при этом
 * загружалось и до карточки не доходило. Теперь — две строки начала
 * описания, как у карточки маршрута; в HTML до 300 знаков по границе слова.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';

const poolQueryMock = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (...args: unknown[]) => poolQueryMock(...args) },
}));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/hooks/use-wishlist', () => ({
  useWishlist: () => ({ on: false, busy: false, localOnly: false, error: null, toggle: () => {} }),
  wishlistLabel: () => 'В избранное',
  WISHLIST_LOCAL_ONLY_HINT: '',
}));

import CategoryPage from '@/components/routes/CategoryPage';
import { pageContainer } from '@/lib/layout/page-width';

const LONG = 'Кальдера Узон — древний провал диаметром около десяти километров, '
  + 'где на одном пятачке собраны горячие источники, грязевые котлы, '
  + 'кислые озёра и бактериальные маты. '.repeat(6);

function row(id: string, title: string, description: string | null) {
  return {
    id, title, description, category: 'eco', lat: 54.5, lng: 160.0, kind: 'place',
    url_slug: id, price_from: null, difficulty: null, duration_days: null, source_name: null,
  };
}

const ROWS = [
  row('uzon', 'Кальдера Узон', LONG),
  row('russkaya', 'Бухта Русская',
    'Это Бухта Русская в Камчатском крае. Место, которое стоит посмотреть. Бухта глубоко врезана в берег.'),
  row('empty', 'Мыс Безымянный', null),
];

beforeEach(() => {
  poolQueryMock.mockReset();
  poolQueryMock.mockImplementation((sql: string) => {
    if (sql.includes('LIMIT 24')) return Promise.resolve({ rows: ROWS });
    if (sql.includes('GROUP BY zone')) return Promise.resolve({ rows: [{ zone: 'eastern', count: '3' }] });
    if (sql.includes('GROUP BY category')) return Promise.resolve({ rows: [{ category: 'eco', count: '3' }] });
    if (sql.includes('FROM parks')) return Promise.resolve({ rows: [] });
    if (sql.includes('COUNT(*) AS count')) return Promise.resolve({ rows: [{ count: '3' }] });
    return Promise.resolve({ rows: [] });
  });
});
afterEach(cleanup);

/** Карточка по имени — статья, в которой стоит заголовок. */
function card(title: string): HTMLElement {
  const h = screen.getByRole('heading', { level: 2, name: title });
  const article = h.closest('article');
  if (!article) throw new Error(`карточка «${title}» не найдена`);
  return article as HTMLElement;
}

describe('зонный срез: у карточки — начало описания', () => {
  it('длинное описание — до 300 знаков по границе слова, с многоточием', async () => {
    render(await CategoryPage({ category: 'eco', zone: 'eastern' }));
    const p = within(card('Кальдера Узон')).getByText(/^Кальдера Узон — древний провал/);
    const text = p.textContent ?? '';
    expect(text.length).toBeLessThanOrEqual(301);
    expect(text.endsWith('…')).toBe(true);
    // Слово не рвётся: перед многоточием — конец целого слова из описания.
    const lastWord = text.slice(0, -1).split(' ').pop() ?? '';
    expect(LONG.split(/\s+/).map((w) => w.replace(/[,.]$/, ''))).toContain(lastWord.replace(/[,.]$/, ''));
  });

  it('заглушка «Это … в Камчатском крае. Место, которое стоит посмотреть» снята', async () => {
    render(await CategoryPage({ category: 'eco', zone: 'eastern' }));
    const c = within(card('Бухта Русская'));
    expect(c.getByText('Бухта глубоко врезана в берег.')).toBeTruthy();
    expect(c.queryByText(/стоит посмотреть/)).toBeNull();
  });

  it('описания нет — нет и строки: пустое место не заполняется', async () => {
    render(await CategoryPage({ category: 'eco', zone: 'eastern' }));
    const c = card('Мыс Безымянный');
    expect(c.querySelector('p')).toBeNull();
  });

  it('на странице категории без зоны — то же', async () => {
    render(await CategoryPage({ category: 'eco' }));
    expect(within(card('Бухта Русская')).getByText('Бухта глубоко врезана в берег.')).toBeTruthy();
  });
});

/**
 * Маршрут на странице вида — с длиной, временем и сложностью (01.01). До этого
 * дня цифры читались из payload, где их почти ни у кого нет, и карточка любого
 * маршрута кончалась словом «Место».
 */
describe('страница вида: у маршрута — цифры пути', () => {
  const path = (id: string, over: Record<string, unknown>) => ({
    ...row(id, id, 'Описание пути.'), kind: 'route',
    fig_difficulty: null, fig_km: null, fig_note: null, fig_gain: null, fig_hours: null, fig_days: null, ...over,
  });

  it('сложность, длина с пометкой и время — как в каталоге; «Место» у маршрута не пишется', async () => {
    const before = ROWS.splice(0, ROWS.length,
      path('Ключевская', { fig_difficulty: 'extreme', fig_km: '45.20', fig_gain: 3000, fig_days: 3 }),
      path('Кордон', { fig_km: '37.00', fig_note: 'в одну сторону, на машине', fig_hours: '2.0', fig_difficulty: 'easy' }),
      path('Без цифр', {}),
      row('uzon', 'Кальдера Узон', LONG) as never);
    try {
      render(await CategoryPage({ category: 'eco' }));
      const text = (title: string) => (card(title).textContent ?? '').replace(/\u00a0/g, ' ');
      expect(text('Ключевская')).toContain('Экстремальный45,2 км');
      expect(text('Ключевская')).toContain('3 дня');
      expect(text('Кордон')).toContain('37 км в одну сторону, на машине');
      expect(text('Кордон')).toContain('2 ч');
      // «Лёгкий» при 37 км опровергнут длиной — слова нет.
      expect(text('Кордон')).not.toContain('Лёгкий');
      for (const t of ['Ключевская', 'Кордон', 'Без цифр']) expect(text(t)).not.toContain('Место');
      expect(text('Кальдера Узон')).toContain('Место');
    } finally {
      ROWS.splice(0, ROWS.length, ...before);
    }
  });
});

describe('страница вида: поля по краям — как у каталога', () => {
  it('заголовок и карточки стоят в общей ширине витрины, а не вплотную к краю экрана', async () => {
    render(await CategoryPage({ category: 'eco' }));
    const box = screen.getByRole('heading', { level: 1 }).closest('.ds-page');
    expect(box?.className).toContain(pageContainer('showcase'));
    expect(box?.contains(card('Кальдера Узон'))).toBe(true);
  });
});
