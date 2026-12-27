// @vitest-environment jsdom
/**
 * Билеты Авиасейлс: под табло и на карточке маршрута (владелец 24.12).
 *
 * Судит рендер: ссылка открывает поиск с городами (а не с пустой датой, на
 * которой Авиасейлс отвечает «поиск не запустился»), несёт маркер и erid,
 * рядом стоит маркировка; строка — под вкладками рейсов и ниже отказа табло.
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

function checkLink(a: HTMLElement) {
  const u = new URL(a.getAttribute('href')!);
  expect(u.origin + u.pathname).toBe('https://www.aviasales.ru/');
  expect(u.searchParams.get('params')).toBe('MOWPKC1');
  expect(u.searchParams.get('marker')).toMatch(/^402896\.\w+$/);
  expect(u.searchParams.get('erid')).toBe('2VtzqvEKeT8');
  expect(a.getAttribute('rel')).toBe('sponsored nofollow noopener');
}

describe('билеты на табло', () => {
  it('ссылка и пометка «Реклама» — под вкладками, над поиском, реквизиты — по нажатию', () => {
    render(<FlightBoardView board={board({ kind: 'ok', flights: [] } as unknown as PkcBoard['departures'])} />);
    const link = screen.getByRole('link', { name: 'Купить билеты на Авиасейлс' });
    checkLink(link);
    const tabs = screen.getByRole('navigation', { name: 'Списки табло' });
    expect(tabs.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link.compareDocumentPosition(screen.getByRole('searchbox')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const ad = screen.getByText('Реклама. Go Travel Un Limited. ИНН 9909520797. erid: 2VtzqvEKeT8');
    const mark = screen.getByRole('button', { name: 'Реклама' });
    expect(mark).toBeVisible();
    expect(ad).not.toBeVisible();
    fireEvent.click(mark);
    expect(ad).toBeVisible();
    expect(mark).toHaveAttribute('aria-expanded', 'true');
  });

  it('табло не прочиталось — сначала отказ, потом билеты', () => {
    render(<FlightBoardView board={board(failed as unknown as PkcBoard['departures'])} />);
    const said = screen.getByText('Табло аэропорта сейчас не загрузилось');
    const link = screen.getByRole('link', { name: 'Купить билеты на Авиасейлс' });
    expect(said.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('нажатие записывается с местом ссылки', () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    render(<FlightBoardView board={board(failed as unknown as PkcBoard['departures'])} />);
    fireEvent.click(screen.getByRole('link', { name: 'Купить билеты на Авиасейлс' }));
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/analytics/affiliate-clicks');
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ partner: 'aviasales', source: 'flights' });
  });
});

it('карточка маршрута ведёт на тот же рабочий поиск', () => {
  render(<RouteAffiliateBlock />);
  const link = screen.getByRole('link', { name: /Авиабилеты на Камчатку/ });
  checkLink(link);
  expect(link.parentElement).toHaveTextContent('Реклама. Go Travel Un Limited. ИНН 9909520797. erid: 2VtzqvEKeT8');
});
