// @vitest-environment jsdom
/**
 * Хотфикс после Пакета 1 и #4618, вторая часть (PR #4627, ТЗ на 5 пунктов 25.12):
 *  - description статьи про SOS не длиннее 155 знаков;
 *  - на /ai-assistant ровно один <h1> «Кузьмич AI»;
 *  - на /guides нет нулевых и пустых показателей «С аттестатами 0 гидов» и «Средний рейтинг —»;
 *  - в <h1> /operators/join есть пробел перед <br />, робот не читает «турына».
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), cache: <T,>(fn: T) => fn }));
vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  usePathname: () => '/ai-assistant',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));
vi.mock('@/components/layout/Header', () => ({ Header: () => null }));

import { SOS_OFFLINE_GUIDE } from '@/lib/articles/static-articles';
import AIAssistantRoute from '@/app/ai-assistant/page';
import GuidesPage from '@/app/guides/(list)/page';
import JoinClient from '@/app/operators/join/_JoinClient';

beforeEach(() => {
  query.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe('статья про SOS: description', () => {
  it('не длиннее 155 знаков и говорит про GPS без сети, координаты и 112', () => {
    const d = SOS_OFFLINE_GUIDE.metaDescription ?? '';
    expect(d.length).toBeGreaterThan(0);
    expect(d.length).toBeLessThanOrEqual(155);
    expect(d).toMatch(/GPS/);
    expect(d).toMatch(/без сети/);
    expect(d).toMatch(/координаты/);
    expect(d).toMatch(/112/);
  });
});

describe('/ai-assistant: один h1', () => {
  it('на странице ровно один <h1>, текст «Кузьмич AI»', () => {
    const { container } = render(<AIAssistantRoute />);
    const h1s = container.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent).toBe('Кузьмич AI');
  });
});

type GuideRow = { id: string; certs: string | null; rating: string | null; review_count: number };
function guidesDb(rows: GuideRow[] | 'down') {
  query.mockImplementation((sql: string) => {
    const s = String(sql);
    if (rows === 'down') return Promise.reject(Object.assign(new Error('connection refused'), { code: '08006' }));
    if (s.includes('guide_reg_kind')) return Promise.resolve({ rows: [] });
    if (s.includes('FROM partners p')) {
      return Promise.resolve({
        rows: rows.map((r) => ({
          id: r.id, name: `Гид ${r.id}`, company_name: null, description: null,
          rating: r.rating, review_count: r.review_count, is_verified: true, certs: r.certs,
        })),
      });
    }
    return Promise.resolve({ rows: [] });
  });
}

describe('/guides: нулевые показатели в шапке скрыты', () => {
  it('гид без аттестатов и оценок — ни «С аттестатами 0 гидов», ни «Средний рейтинг —»', async () => {
    guidesDb([{ id: 'g1', certs: null, rating: null, review_count: 0 }]);
    const { container } = render(await GuidesPage());
    const text = container.textContent ?? '';
    expect(text).toContain('Гид g1');
    expect(text).not.toContain('С аттестатами');
    expect(text).not.toContain('Средний рейтинг');
    expect(text).not.toContain('0 гидов');
  });

  it('реестр не прочитался — показатель аттестатов («—») тоже скрыт', async () => {
    guidesDb('down');
    const { container } = render(await GuidesPage());
    const text = container.textContent ?? '';
    expect(text).not.toContain('С аттестатами');
    expect(text).not.toContain('Средний рейтинг');
  });

  it('есть аттестаты и оценки — оба показателя на месте', async () => {
    guidesDb([
      { id: 'g1', certs: 'Аттестат', rating: '4.5', review_count: 3 },
      { id: 'g2', certs: null, rating: '5.0', review_count: 1 },
    ]);
    const { container } = render(await GuidesPage());
    const text = container.textContent ?? '';
    expect(text).toContain('С аттестатами');
    expect(text).toContain('1 гидов');
    expect(text).toContain('Средний рейтинг');
    expect(text).toContain('4.8');
  });

  it('аттестаты есть, оценок нет — показан только счётчик аттестатов', async () => {
    guidesDb([{ id: 'g1', certs: 'Аттестат', rating: null, review_count: 0 }]);
    const { container } = render(await GuidesPage());
    const text = container.textContent ?? '';
    expect(text).toContain('С аттестатами');
    expect(text).not.toContain('Средний рейтинг');
  });
});

describe('/operators/join: h1 без склейки', () => {
  it('текст h1 читается как «Разместите туры на Камчатке»', () => {
    const { container } = render(<JoinClient routesLine={null} />);
    const h1 = container.querySelector('h1');
    expect(h1).toBeTruthy();
    expect((h1!.textContent ?? '').replace(/\s+/g, ' ').trim()).toBe('Разместите туры на Камчатке');
    expect(h1!.textContent).not.toContain('турына');
  });
});
