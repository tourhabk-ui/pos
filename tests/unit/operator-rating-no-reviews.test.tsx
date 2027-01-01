// @vitest-environment jsdom
/**
 * Отзывов нет — нет и оценки (§0). На /operators у каждой компании без отзывов
 * стояли пять пустых звёзд и прочерк: на телефоне это читается как «ноль из пяти».
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { OperatorRating } from '@/components/operator/OperatorRating';

afterEach(cleanup);

describe('рейтинг компании', () => {
  it('без отзывов — словами, без звёзд и прочерка, даже если число оценки записано', () => {
    for (const rating of [0, 4.8]) {
      const { container } = render(<OperatorRating rating={rating} reviewCount={0} size="sm" />);
      expect(container.textContent).toBe('Отзывов пока нет');
      expect(container.querySelector('svg')).toBeNull();
      cleanup();
    }
  });

  it('с отзывами — звёзды, число и верное склонение', () => {
    const { container } = render(<OperatorRating rating={4.5} reviewCount={21} size="lg" />);
    expect(container.querySelectorAll('svg')).toHaveLength(5);
    expect(container.textContent).toContain('4.5');
    expect(container.textContent).toContain('21 отзыв');
    expect(container.textContent).not.toContain('отзывов');
  });
});
