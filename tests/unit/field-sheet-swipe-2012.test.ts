import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sheetSwipeDecision, SHEET_SWIPE_MIN_PX } from '@/lib/field/sheet-swipe';

const SRC = readFileSync(join(process.cwd(), 'app/planning/_PlanningClient.tsx'), 'utf-8');

describe('нижний лист «На маршруте» сворачивается и разворачивается (20.12)', () => {
  it('свайп вниз сворачивает развёрнутый лист, вверх — разворачивает свёрнутый', () => {
    expect(sheetSwipeDecision(120, true)).toBe('collapse');
    expect(sheetSwipeDecision(-120, false)).toBe('expand');
  });
  it('лишний жест и дрожание пальца ничего не меняют', () => {
    expect(sheetSwipeDecision(120, false)).toBeNull();
    expect(sheetSwipeDecision(-120, true)).toBeNull();
    expect(sheetSwipeDecision(SHEET_SWIPE_MIN_PX - 1, true)).toBeNull();
    expect(sheetSwipeDecision(Number.NaN, true)).toBeNull();
  });
  it('ручка слушает касание и не даёт браузеру съесть жест', () => {
    const at = SRC.indexOf('onClick={onSheetHandleClick}');
    expect(at).toBeGreaterThan(0);
    const handle = SRC.slice(at - 400, at + 600);
    expect(handle).toContain('onPointerDown={onSheetPointerDown}');
    expect(handle).toContain('onPointerUp={onSheetPointerUp}');
    expect(handle).toContain("touchAction: 'none'");
  });
  it('тело листа сворачивает лист свайпом вниз, когда прокрутка в начале', () => {
    expect(SRC).toMatch(/onTouchStart=\{onSheetBodyTouchStart\}/);
    expect(SRC).toMatch(/onTouchEnd=\{onSheetBodyTouchEnd\}/);
    expect(SRC).toMatch(/scrollTop > 0/);
  });
  it('тап после свайпа не переключает лист второй раз', () => {
    expect(SRC).toMatch(/st\?\.moved\) return/);
  });
  it('высота листа зависит от состояния: развёрнут — пол 330 px, свёрнут — без пола', () => {
    expect(SRC).toMatch(/sheetOpen && hasRoute \? \{ minHeight: `min\(\$\{SHEET_OPEN_MIN_PX\}px, 92dvh\)` \} : \{\}/);
    expect(SRC).toMatch(/sheetOpen \? 'max-h-\[60vh\]' : 'max-h-\[32vh\]'/);
  });
});
