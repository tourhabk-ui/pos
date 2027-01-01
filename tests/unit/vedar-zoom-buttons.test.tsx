// @vitest-environment jsdom
/**
 * Масштаб своей карты есть и кнопками: нажатие доходит до самой карты. Прежде
 * правило сверяло строки исходника (last-fix.test.ts) и краснело, когда кнопка
 * стала помечать движение как сделанное человеком (#5020).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { handleFor, VedarZoomButtons } from '@/components/shared/VedarMap';

afterEach(cleanup);

describe('кнопки масштаба своей карты', () => {
  it('«Приблизить» и «Отдалить» меняют масштаб карты', () => {
    const map = { zoomIn: vi.fn(), zoomOut: vi.fn(), getZoom: () => 9, on: vi.fn(), off: vi.fn() };
    render(<VedarZoomButtons handle={handleFor(map as unknown as Parameters<typeof handleFor>[0])} keepVisible />);
    fireEvent.click(screen.getByRole('button', { name: 'Приблизить' }));
    expect(map.zoomIn).toHaveBeenCalledTimes(1);
    expect(map.zoomOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Отдалить' }));
    expect(map.zoomOut).toHaveBeenCalledTimes(1);
  });

  it('карты ещё нет — кнопки неактивны', () => {
    render(<VedarZoomButtons handle={null} keepVisible />);
    expect((screen.getByRole('button', { name: 'Приблизить' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
