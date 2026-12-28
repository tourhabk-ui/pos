/**
 * На табло рейсов туров нет (слово владельца 28.12). Сюда приходят за рейсом;
 * блок туров, поставленный по #4713, снят в тот же день. Судится рендером.
 */
import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@/components/layout/Header', () => ({ Header: () => null }));
vi.mock('@/components/shared/BottomNav', () => ({ default: () => null }));
vi.mock('@/lib/flights/metar', async (orig) => ({ ...(await orig<object>()), loadAirportMetar: async () => ({ kind: 'failed' }) }));
vi.mock('@/lib/flights/pkc-board', async (orig) => ({
  ...(await orig<object>()),
  loadPkcBoard: async () => ({ departures: { kind: 'failed' }, arrivals: { kind: 'failed' }, fetchedAt: new Date() }),
}));

it('на странице табло нет ни блока туров, ни ссылок на туры', async () => {
  const { default: Page } = await import('@/app/flights/page');
  const html = renderToStaticMarkup(await Page());
  expect(html).toContain('Табло аэропорта Елизово');
  expect(html).toContain('Трансфер из аэропорта');
  expect(html).not.toContain('data-topic-tours');
  expect(html).not.toContain('/catalog');
});
