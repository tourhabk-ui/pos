// @vitest-environment jsdom
/** Список не просит сервер о самом себе и без сети не перезагружает страницу (28.12). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceListUrl } from '@/lib/offline/replace-list-url';

const network = (onLine: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, value: onLine });

describe('адрес списка', () => {
  const router = { replace: vi.fn() };
  beforeEach(() => { router.replace.mockClear(); network(true); window.history.replaceState(null, '', '/catalog?page=2'); });

  it('адрес тот же — роутер не зовётся: ни лишнего запроса, ни перезагрузки', () => {
    expect(replaceListUrl(router, '/catalog?page=2')).toBe('same');
    network(false);
    expect(replaceListUrl(router, '/catalog?page=2')).toBe('same');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('фильтр сменился при связи — переход роутером без прокрутки', () => {
    expect(replaceListUrl(router, '/catalog?q=рыба')).toBe('router');
    expect(router.replace).toHaveBeenCalledWith('/catalog?q=рыба', { scroll: false });
  });

  it('выбрал и тут же снял, сервер ещё не ответил — в адресе последнее', () => {
    replaceListUrl(router, '/catalog?q=a');
    replaceListUrl(router, '/catalog?page=2');
    expect(router.replace.mock.calls.map((c) => c[0])).toEqual(['/catalog?q=a', '/catalog?page=2']);
    expect(window.location.search).toBe('?page=2');
  });

  it('фильтр сменился без сети — меняется адрес, страница остаётся', () => {
    network(false);
    expect(replaceListUrl(router, '/catalog')).toBe('address-only');
    expect(window.location.pathname + window.location.search).toBe('/catalog');
    expect(router.replace).not.toHaveBeenCalled();
  });
});
