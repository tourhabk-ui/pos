// @vitest-environment jsdom
/**
 * Билеты Авиасейлс: под табло и на карточке маршрута (владелец 24.12).
 *
 * Судит рендер: ссылка открывает поиск с городами (а не с пустой датой, на
 * которой Авиасейлс отвечает «поиск не запустился»), несёт маркер и erid,
 * рядом стоит маркировка, а рейсы — выше рекламы.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { FlightBoardView } from '@/components/flights/FlightBoardView';
import RouteAffiliateBlock from '@/components/routes/RouteAffiliateBlock';
import type { PkcBoard } from '@/lib/flights/pkc-board';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const failed = { kind: 'failed', reason: 'сеть' } as const;
const board = (read: PkcBoard['departures']): PkcBoard =>
  ({ departures: read, arrivals: read, fetchedAt: new Date().toISOString() }) as unknown as PkcBoard;

function checkLink(a: HTMLElement, params: string) {
  const u = new URL(a.getAttribute('href')!);
  expect(u.origin + u.pathname).toBe('https://www.aviasales.ru/');
  expect(u.searchParams.get('params')).toBe(params);
  expect(u.searchParams.get('marker')).toMatch(/^402896\.\w+$/);
  expect(u.searchParams.get('erid')).toBe('2VtzqvEKeT8');
  expect(a.getAttribute('rel')).toBe('sponsored nofollow noopener');
}

describe('билеты на табло', () => {
  it('две ссылки в свою сторону, маркировка и кто продаёт — рядом', () => {
    render(<FlightBoardView board={board({ kind: 'ok', flights: [] } as unknown as PkcBoard['departures'])} />);
    const box = screen.getByRole('region', { name: 'Билеты на самолёт' });
    checkLink(screen.getByRole('link', { name: 'На Камчатку' }), 'MOWPKC1');
    checkLink(screen.getByRole('link', { name: 'С Камчатки' }), 'PKCMOW1');
    expect(box).toHaveTextContent('Реклама. Go Travel Un Limited. ИНН 9909520797. erid: 2VtzqvEKeT8');
    expect(box).toHaveTextContent('билеты продаёт не Ведар');
    // Реклама — после списков рейсов.
    const arrivals = screen.getByRole('region', { name: 'Прилёт' });
    expect(arrivals.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('табло не прочиталось — билеты на месте', () => {
    render(<FlightBoardView board={board(failed as unknown as PkcBoard['departures'])} />);
    expect(screen.getByRole('link', { name: 'На Камчатку' })).toBeInTheDocument();
  });

  it('нажатие записывается с местом ссылки', () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    render(<FlightBoardView board={board(failed as unknown as PkcBoard['departures'])} />);
    fireEvent.click(screen.getByRole('link', { name: 'С Камчатки' }));
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/analytics/affiliate-clicks');
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ partner: 'aviasales', source: 'flights_from' });
  });
});

it('карточка маршрута ведёт на тот же рабочий поиск', () => {
  render(<RouteAffiliateBlock />);
  const link = screen.getByRole('link', { name: /Авиабилеты на Камчатку/ });
  checkLink(link, 'MOWPKC1');
  expect(link.parentElement).toHaveTextContent('Реклама. Go Travel Un Limited. ИНН 9909520797. erid: 2VtzqvEKeT8');
});
