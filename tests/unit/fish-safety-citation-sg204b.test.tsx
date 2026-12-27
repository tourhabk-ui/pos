import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { FishMonths } from '@/components/fish/FishMonths';
import { SafetyRiskTable } from '@/app/safety/SafetyAbout';

describe('/fish: где ловить — короткий ответ наверху', () => {
  it('показывает места ловли и ссылку на раздел', () => {
    const { container } = render(<FishMonths />);
    const p = container.querySelector('[data-fish-where-short]');
    expect(p?.textContent).toContain('Быстрая — на машине, около 160 км от Петропавловска-Камчатского');
    expect(p?.textContent).toContain('Жупанова, Колпакова и Опала');
    expect(p?.textContent).toContain('Авачинской бухты');
    expect(p?.querySelector('a')?.getAttribute('href')).toBe('#gde-lovit');
  });
});

describe('/safety: сводка рисков', () => {
  it('показывает таблицу рисков со ссылками на разделы страницы', () => {
    const { container } = render(<SafetyRiskTable />);
    expect(container.querySelector('h2')?.textContent).toBe('Какие риски учитывать на Камчатке?');
    const rows = container.querySelectorAll('tbody tr');
    expect(rows.length).toBe(6);
    expect(container.querySelector('a[href="#mchs"]')).not.toBeNull();
    expect(container.textContent).toContain('за 10 рабочих дней');
  });
});
