/**
 * Экран «Evo — очередь проблем» (/hub/admin/volcano?tab=agents): рендер с
 * подменённым fetch, проверяется то, что видит владелец.
 *
 * - вкладка называет настоящее число («3 из 10»), а не длину списка;
 * - пока грузится — ни устаревшего числа, ни «счёт недоступен»;
 * - «всё чисто» — только при счёте 0; без счёта — «Счёт недоступен.»;
 * - неудачное «Обновить» не обнуляет последний снимок;
 * - «Игнор» убирает строку и меняет счёт, только если сервер сохранил.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { EvoIssuesSection } from '@/app/hub/admin/volcano/_AgentsClient';

const issue = (id: string, status: string, severity: string) => ({
  id, category: 'bug', severity, file_path: `lib/${id}.ts`, title: `Находка ${id}`,
  description: null, suggestion: null, status, created_at: '2026-10-01T00:00:00Z',
});
const ISSUES = [issue('a', 'open', 'critical'), issue('b', 'suggested', 'high'), issue('c', 'open', 'low')];
const COUNTS = {
  total: 10, open: 7, suggested: 3, shown: 3, limit: 100,
  by_severity: { critical: 1, high: 2, medium: 3, low: 4, other: 0 },
};

type Reply = { ok: boolean; body?: unknown } | Error | 'never';
let replies: Reply[] = [];
const fetchMock = vi.fn(async () => {
  const r = replies.shift() ?? { ok: true, body: {} };
  if (r === 'never') return new Promise<Response>(() => {});
  if (r instanceof Error) throw r;
  return { ok: r.ok, status: r.ok ? 200 : 500, json: async () => r.body } as Response;
});

beforeEach(() => {
  replies = [];
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tab = () => screen.getByRole('button', { name: /Проблемы/ }).textContent?.replace(/\s+/g, ' ').trim();
const list = (issues = ISSUES, counts: unknown = COUNTS) => ({ ok: true, body: { issues, log: [], counts } });

describe('вкладка и строка разбивки', () => {
  it('настоящее число и разбивка по severity', async () => {
    replies = [list()];
    render(<EvoIssuesSection />);
    await screen.findByText('Находка a');
    expect(tab()).toBe('Проблемы (3 из 10)');
    expect(screen.getByText(
      'Показаны самые тяжёлые 3 из 10: сначала severity, внутри — старые первыми. critical 1, high 2, medium 3, low 4.',
    )).toBeTruthy();
  });

  it('пока грузится — ни числа, ни «счёт недоступен», ни «всё чисто»', () => {
    replies = ['never'];
    render(<EvoIssuesSection />);
    expect(tab()).toBe('Проблемы');
    expect(screen.queryByText(/счёт недоступен/i)).toBeNull();
    expect(screen.queryByText(/всё чисто/)).toBeNull();
  });

  it('первый ответ не удался — «счёт недоступен», не «всё чисто»', async () => {
    replies = [{ ok: false }];
    render(<EvoIssuesSection />);
    await screen.findByText('Счёт недоступен.');
    expect(tab()).toBe('Проблемы (счёт недоступен)');
    expect(screen.queryByText(/всё чисто/)).toBeNull();
  });

  it('старый API без counts — счёт недоступен при показанном списке', async () => {
    replies = [{ ok: true, body: { issues: ISSUES, log: [] } }];
    render(<EvoIssuesSection />);
    await screen.findByText('Находка a');
    expect(tab()).toBe('Проблемы (3, счёт недоступен)');
  });

  it('счёт 0 и пустой список — «всё чисто»', async () => {
    replies = [list([], { ...COUNTS, total: 0, open: 0, suggested: 0, shown: 0 })];
    render(<EvoIssuesSection />);
    await screen.findByText('Нет открытых проблем — всё чисто.');
    expect(tab()).toBe('Проблемы');
  });

  it('неудачное «Обновить» оставляет последний снимок', async () => {
    replies = [list(), { ok: false }];
    render(<EvoIssuesSection />);
    await screen.findByText('Находка a');
    fireEvent.click(screen.getByRole('button', { name: /Обновить/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await screen.findByText('Находка a');
    expect(tab()).toBe('Проблемы (3 из 10)');
  });
});

describe('Игнор / Отклонить', () => {
  const ignoreB = () => fireEvent.click(screen.getAllByRole('button', { name: /Игнор/ })[1]!);

  it('сервер сохранил — строка ушла, счёт и разбивка уменьшились', async () => {
    replies = [list(), { ok: true, body: { ok: true } }];
    render(<EvoIssuesSection />);
    await screen.findByText('Находка b');
    ignoreB();
    await waitFor(() => expect(screen.queryByText('Находка b')).toBeNull());
    expect(tab()).toBe('Проблемы (2 из 9)');
    expect(screen.getByText(/critical 1, high 1, medium 3, low 4\./)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('сервер не сохранил — строка на месте, счёт тот же, сказано вслух', async () => {
    replies = [list(), { ok: false }];
    render(<EvoIssuesSection />);
    await screen.findByText('Находка b');
    ignoreB();
    expect((await screen.findByRole('alert')).textContent).toBe('Не удалось сохранить, список не изменён.');
    expect(screen.getByText('Находка b')).toBeTruthy();
    expect(tab()).toBe('Проблемы (3 из 10)');
  });

  it('сеть не дошла — то же', async () => {
    replies = [list(), new Error('offline')];
    render(<EvoIssuesSection />);
    await screen.findByText('Находка b');
    ignoreB();
    await screen.findByRole('alert');
    expect(screen.getByText('Находка b')).toBeTruthy();
    expect(tab()).toBe('Проблемы (3 из 10)');
  });
});
