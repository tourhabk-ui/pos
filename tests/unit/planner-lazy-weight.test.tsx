/**
 * Планер не грузит того, что человеку не показывает (01.01).
 *
 * Гость на /planner видит экран входа, а качал весь планер; вошедший качал
 * библиотеку перетаскивания до того, как у него появился план. Сторож держит
 * обе половины: тяжёлое просится отдельно, а не приехало — план всё равно на
 * экране, только без ручки перетаскивания.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import React from 'react';
import type { DayPlan } from '@/app/planner/planner-types';

const DAY = { day: 1, title: 'Авачинский перевал' } as unknown as DayPlan;

beforeEach(() => { vi.resetModules(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.doUnmock('@/components/planner/DayDrag'); vi.restoreAllMocks(); });

async function list(needed = true, shown = needed) {
  const { useDayDragKit, DaysWaiting } = await import('@/components/planner/day-drag-kit');
  function Probe() {
    const kit = useDayDragKit(needed, shown);
    if (!kit) return <><p>ещё грузится</p>{shown && <DaysWaiting days={[DAY]} />}</>;
    return (
      <kit.List values={[DAY]} onReorder={() => undefined}>
        <kit.Item value={DAY}>{(start) => <>{DAY.title}{start && <button>переставить</button>}</>}</kit.Item>
      </kit.List>
    );
  }
  render(<Probe />);
}

describe('перетаскивание дней грузится отдельно', () => {
  it('приехало — у дня есть ручка', async () => {
    await list();
    expect(await screen.findByRole('button', { name: 'переставить' }, { timeout: 2500 })).toBeTruthy();
    expect(screen.getByText('Авачинский перевал')).toBeTruthy();
  });

  it('не приехало — день на экране без ручки, отказ в логе', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.doMock('@/components/planner/DayDrag', () => { throw new Error('нет сети'); });
    await list();
    expect(await screen.findByText('Авачинский перевал')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(log.mock.calls.flat().join(' ')).toContain('planner-day-drag');
  });

  it('тянется дольше срока — план показан без ручки', async () => {
    vi.useFakeTimers();
    vi.doMock('@/components/planner/DayDrag', () => new Promise(() => undefined));
    await list();
    expect(screen.getByTestId('days-waiting').textContent).toBe('День 1: Авачинский перевал');
    await act(async () => { await vi.advanceTimersByTimeAsync(1501); });
    expect(screen.queryByTestId('days-waiting')).toBeNull();
    expect(screen.getByText('Авачинский перевал')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('план ещё собирается — срок ожидания не идёт, перетаскивание не теряется', async () => {
    vi.useFakeTimers();
    vi.doMock('@/components/planner/DayDrag', () => new Promise(() => undefined));
    await list(true, false);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(screen.getByText('ещё грузится')).toBeTruthy();
  });

  it('плана нет — не просится', async () => {
    const asked = vi.fn();
    vi.doMock('@/components/planner/DayDrag', () => { asked(); return { DRAG_DAY_KIT: {} }; });
    await list(false);
    await act(async () => { await Promise.resolve(); });
    expect(asked).not.toHaveBeenCalled();
    expect(screen.getByText('ещё грузится')).toBeTruthy();
  });

  it('прямого импорта тяжёлого нет: ни у страницы, ни у планера', () => {
    expect(readFileSync('app/planner/page.tsx', 'utf8')).not.toMatch(/from '\.\/_PlannerClient'/);
    for (const f of ['app/planner/_PlannerClient.tsx', 'components/planner/day-drag-kit.tsx']) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/from '(framer-motion|(@\/components\/planner|\.)\/DayDrag)'/);
    }
  });
});
