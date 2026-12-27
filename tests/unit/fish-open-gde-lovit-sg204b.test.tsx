// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { FishOpenGdeLovit } from '@/components/fish/FishOpenGdeLovit';

function markup() {
  return (
    <>
      <a href="#gde-lovit" id="more">Подробнее о местах ловли</a>
      <section id="gde-lovit">
        <details className="fish-fold"><summary><h2>Где ловить на Камчатке?</h2></summary><div className="fish-body">Рыбачить можно на многих реках края</div></details>
      </section>
      <section id="gid">
        <details className="fish-fold"><summary><h2>Ехать с гидом?</h2></summary></details>
      </section>
      <FishOpenGdeLovit />
    </>
  );
}

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });

describe('FishOpenGdeLovit', () => {
  beforeEach(() => {
    window.location.hash = '';
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => cleanup());

  it('при прямом заходе с #gde-lovit открывает только этот раздел', async () => {
    window.location.hash = '#gde-lovit';
    const { container } = render(markup());
    await tick();
    expect(container.querySelector<HTMLDetailsElement>('#gde-lovit details')?.open).toBe(true);
    expect(container.querySelector<HTMLDetailsElement>('#gid details')?.open).toBe(false);
    expect(container.querySelector('#gde-lovit .fish-body')?.textContent).toContain('Рыбачить можно');
  });

  it('без хэша раздел остаётся свёрнутым', async () => {
    const { container } = render(markup());
    await tick();
    expect(container.querySelector<HTMLDetailsElement>('#gde-lovit details')?.open).toBe(false);
  });

  it('повторный клик по ссылке снова открывает закрытый раздел', async () => {
    window.location.hash = '#gde-lovit';
    const { container } = render(markup());
    await tick();
    const d = container.querySelector<HTMLDetailsElement>('#gde-lovit details')!;
    d.open = false;
    await act(async () => { container.querySelector<HTMLAnchorElement>('#more')!.click(); });
    await tick();
    expect(d.open).toBe(true);
    expect(container.querySelector<HTMLDetailsElement>('#gid details')?.open).toBe(false);
  });
});
