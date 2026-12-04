/**
 * «Сторож не повторяет» в /hub/admin/brain (слово Фло 01.12): что стоит за
 * строкой «и ещё N без изменений» в сообщении Watchdog, читается списком.
 * Судит рендер и ответ роута: текст тревоги виден, пусто и «не загрузилось» —
 * разные состояния, а общая лента памяти (30 записей всех агентов) запись
 * сторожа больше не прячет.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import WatchdogQuiet from '@/app/hub/admin/brain/_WatchdogQuiet';

const ITEM = {
  key: 'cron_failing:abc', type: 'cron_failing',
  text: 'Крон отчитывается отказом подряд — PTWC — сверка цунами: 2 прогона подряд с отказом',
  sent_at: '2026-11-30T22:10:00.000Z', expires_at: '2026-12-01T10:10:00.000Z',
};

describe('список «Сторож не повторяет»', () => {
  it('текст тревоги виден, со временем записи и концом окна по Камчатке', () => {
    render(<WatchdogQuiet items={[ITEM]} />);
    expect(screen.getByText(ITEM.text)).toBeTruthy();
    expect(screen.getByText(/Сторож не повторяет \(1\)/)).toBeTruthy();
    expect(screen.getByText(/молчит до 01\.12, 22:10/)).toBeTruthy();
  });

  it('запись без текста (до 01.12) — так и сказано', () => {
    render(<WatchdogQuiet items={[{ ...ITEM, text: null }]} />);
    expect(screen.getByText(/Текст не записан/)).toBeTruthy();
  });

  it('пусто и «не загрузилось» — разные виды', () => {
    const { unmount } = render(<WatchdogQuiet items={[]} />);
    expect(screen.getByText('Сейчас сторож ничего не замалчивает')).toBeTruthy();
    unmount();
    render(<WatchdogQuiet items={null} />);
    expect(screen.getByText(/Не загрузилось/)).toBeTruthy();
  });
});

describe('роут /api/admin/brain', () => {
  it('отдаёт живые записи сторожа отдельным полем; отказ этого чтения — null, остальное на месте', async () => {
    vi.resetModules();
    let failQuiet = false;
    vi.doMock('@/lib/auth/middleware', () => ({ requireAdmin: vi.fn(async () => ({ userId: 'a', role: 'admin' })) }));
    vi.doMock('@/lib/db-pool', () => ({
      pool: {
        query: vi.fn(async (sql: string) => {
          if (/memory_type = 'alert_sent'/.test(sql)) {
            if (failQuiet) throw Object.assign(new Error('нет'), { code: '57014' });
            return { rows: [ITEM] };
          }
          if (/places_total/.test(sql)) return { rows: [{ memory_total: 0 }] };
          return { rows: [] };
        }),
      },
    }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { GET } = await import('@/app/api/admin/brain/route');
      const { NextRequest } = await import('next/server');
      const req = new NextRequest('http://localhost/api/admin/brain');
      const ok = await (await GET(req)).json();
      expect(ok.watchdogQuiet).toEqual([ITEM]);
      failQuiet = true;
      const down = await (await GET(req)).json();
      expect(down.watchdogQuiet).toBeNull();
      expect(down.health).toBeTruthy();
      expect(err.mock.calls.some((c) => String(c.join(' ')).includes('57014'))).toBe(true);
    } finally {
      err.mockRestore();
      vi.doUnmock('@/lib/auth/middleware');
      vi.doUnmock('@/lib/db-pool');
    }
  });
});
