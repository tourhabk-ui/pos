// @vitest-environment jsdom
/** Блок «Публикации Гло»: итог реестра вызовом и экран рендером. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Registry, RegistryRow } from '@/lib/pr-studio/registry';
import type { PublicationsSummary } from '@/lib/seo-geo/types';
import Publications from '@/app/hub/admin/seo-geo/_Publications';

vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
import { summarizePublications } from '@/lib/seo-geo/publications';

afterEach(cleanup);

const SET = { source: 'vk', medium: 'social', campaign: 'z' };
const row = (id: number, over: Partial<RegistryRow> = {}): RegistryRow => ({
  id, title: `Запись ${id}`, platform: 'vk', platformLabel: null, status: 'published', date: '2026-12-10', url: `https://vk.com/w${id}`,
  utmSets: [SET], utmKeys: [], ...over,
});
const reg = (rows: RegistryRow[], over: Partial<Registry> = {}): Registry => ({
  rows: { ok: true, data: rows }, utmRead: true, utmWindowDays: 30, today: '2026-12-27', aiCitation: { ok: false },
  visits: [
    { key: 'a', owner: 'vk', days: [{ day: '2026-12-20', visits: 2 }, { day: '2026-12-21', visits: 1 }] },
    { key: 'b', owner: 'vk', days: [{ day: '2026-12-21', visits: 7 }] },
  ],
  ...over,
});
const data = (r: Registry): PublicationsSummary => {
  const b = summarizePublications(r);
  if (!b.ok) throw new Error('блок не прочитался');
  return b.data;
};

describe('итог реестра', () => {
  it('вышло, ждут, без меток, привели людей; общие метки помечены', () => {
    const d = data(reg([
      row(1, { utmKeys: ['a'] }), row(2, { utmKeys: ['a', 'b'] }), row(3),
      row(4, { utmSets: [], utmKeys: null }), row(5, { platform: 'articles', utmSets: [], utmKeys: null }),
      row(6, { status: 'moderation', utmKeys: ['b'] }), row(7, { status: 'archived' }), row(8, { status: 'draft' }),
    ]));
    // Статья на самом сайте меток не требует: «без меток» — только чужие площадки.
    expect(d).toMatchObject({ window_days: 30, published: 5, waiting: 1, other: 2, tagged: 3, untagged: 1, with_visits: 2 });
    expect(d.top.map((t) => [t.id, t.visits, t.shared, t.platform])).toEqual([[2, 10, true, 'ВКонтакте'], [1, 3, true, 'ВКонтакте']]);
  });

  it('переходы не прочитались — null, а не ноль; реестр не прочитался — сбой блока', () => {
    expect(data(reg([row(1, { utmKeys: null })], { utmRead: false, visits: [] })).with_visits).toBeNull();
    expect(summarizePublications(reg([], { rows: { ok: false } }))).toEqual({ ok: false });
  });
});

describe('экран', () => {
  const D: PublicationsSummary = { window_days: 30, published: 9, waiting: 0, other: 0, tagged: 9, untagged: 0, with_visits: 0, top: [] };

  it('публикация — ссылкой на площадку, с датой и переходами; остальные отправлены в реестр', () => {
    render(<Publications data={{ ...D, waiting: 2, untagged: 3, with_visits: 3, top: [{ id: 1, title: 'Пост', platform: 'Дзен', date: '2026-12-20', url: 'https://dzen.ru/a/1', visits: 4, shared: true }] }} />);
    const link = screen.getByRole('link', { name: 'Пост' });
    expect(link.getAttribute('href')).toBe('https://dzen.ru/a/1');
    expect(link.closest('li')!.textContent).toContain('Дзен · 20.12.2026 · 4 перехода (метки общие с другой публикацией)');
    const text = document.body.textContent!;
    expect(text).toContain('Вышло: 9 публикаций');
    expect(text).toContain('Без меток: 3');
    expect(text).toContain('ещё 2 публикации — в реестре');
  });

  it('ноль переходов, сбой чтения и пустой реестр — три разных ответа', () => {
    const { rerender } = render(<Publications data={D} />);
    expect(document.body.textContent).toContain('За 30 дней переходов с публикаций нет');
    rerender(<Publications data={{ ...D, with_visits: null }} />);
    expect(document.body.textContent).toContain('Переходы не прочитались');
    expect(document.body.textContent).not.toContain('переходов с публикаций нет');
    rerender(<Publications data={{ ...D, published: 0 }} />);
    expect(document.body.textContent).toContain('записей пока нет');
  });

  it('одни черновики — не пустой реестр; без меток переходы неизвестны, а не ноль', () => {
    const { rerender } = render(<Publications data={data(reg([row(1, { status: 'draft' }), row(2, { status: 'archived' })]))} />);
    expect(document.body.textContent).toContain('Черновики, идеи и архив: 2');
    expect(document.body.textContent).not.toMatch(/записей пока нет|переход/i);
    for (const utmRead of [true, false]) {
      rerender(<Publications data={data(reg([row(1, { utmSets: [], utmKeys: [] })], { utmRead }))} />);
      expect(document.body.textContent).toContain('переходы неизвестны');
      expect(document.body.textContent).not.toMatch(/переходов с публикаций нет|не прочитались/);
    }
  });
});
