/**
 * Полезные действия инструмента (#4946): каждый шаг уходит с настоящего
 * действия, а не с открытия страницы. Судит рендер и нажатие.
 *
 * Отдельно держится безопасность: счёт не отменяет и не задерживает звонок 112,
 * координаты из SMS в маяк не попадают, сбой маяка звонку не мешает.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const beacon = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ path: '/' }));
const wish = vi.hoisted(() => ({ answer: { ok: true } as Record<string, unknown> }));
vi.mock('@/lib/funnel/beacon', () => ({ funnelBeacon: beacon }));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn() } }));
vi.mock('@/lib/wishlist/client', () => ({
  setWishlisted: async () => wish.answer, isLocallyWishlisted: () => false, flushPendingWishlist: async () => ({ left: 0 }),
  localWishlistIds: () => [], pendingReason: () => null, waitingReason: () => null, WISHLIST_CHANGED: 'vedar-wishlist-changed',
}));
vi.mock('next/image', () => ({ default: (p: { alt: string }) => <span role="img" aria-label={p.alt} /> }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import ToolActionTracker from '@/components/shared/ToolActionTracker';
import { EMERGENCY_NUMBERS } from '@/lib/safety/emergency-numbers';
import { sosSmsHref } from '@/lib/safety/sos-sms';
import { FlightBoardSearch } from '@/components/flights/FlightBoardSearch';
import { useWishlist } from '@/hooks/use-wishlist';
import { EXECUTION_STEPS, FUNNEL_STEPS, TOOL_STEPS, TOOL_STEP_RU } from '@/lib/funnel/steps';
import { loadToolActions } from '@/lib/analytics/tool-actions';
import { resolveFunnelWindow, type FunnelExecutor } from '@/lib/analytics/funnel-window';
import { ToolActionsLine } from '@/app/hub/admin/traffic/_FunnelWindow';

let online = true;
beforeEach(() => {
  beacon.mockReset();
  localStorage.clear();
  online = true;
  nav.path = '/';
  wish.answer = { ok: true };
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  window.history.replaceState(null, '', '/');
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const calls = () => beacon.mock.calls.map((c) => c as unknown[]);

describe('112: счёт не мешает звонку', () => {
  const page = (href: string, onClick?: React.MouseEventHandler) => {
    nav.path = '/sos-test';
    render(<><ToolActionTracker /><a href={href} onClick={onClick}>кнопка</a></>);
    return fireEvent.click(screen.getByText('кнопка'));
  };

  it('номер 112 из единого источника узнаётся, переход не отменён', () => {
    const number = EMERGENCY_NUMBERS[0]!.phone;
    expect(number).toBe('112');
    expect(page(`tel:${number}`)).toBe(true);
    expect(calls()).toEqual([['tool_sos_call', 'call_112']]);
  });

  it('SMS с координатами: уходит вид кнопки, координат нет', () => {
    expect(page(sosSmsHref({ lat: 53.0195, lng: 158.6505 }))).toBe(true);
    expect(calls()).toEqual([['tool_sos_call', 'sms_112']]);
  });

  it('маяк упал — переход всё равно не отменён, своя обработка кнопки работает', () => {
    beacon.mockImplementation(() => { throw new Error('маяк'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const own = vi.fn();
    expect(page('tel:112', own)).toBe(true);
    expect(own).toHaveBeenCalledTimes(1);
  });

  it('другой номер — не 112', () => {
    page('tel:+74152112112');
    cleanup();
    page('tel:1121');
    expect(calls()).toEqual([]);
  });
});

describe('окно виджета на чужом сайте', () => {
  it('нажатия, экран SOS и офлайн не считаются, звонок работает', () => {
    nav.path = '/widget/primer';
    render(<><ToolActionTracker /><a href="tel:112">кнопка</a></>);
    expect(fireEvent.click(screen.getByText('кнопка'))).toBe(true);
    online = false;
    cleanup();
    render(<ToolActionTracker />);
    online = true;
    window.dispatchEvent(new Event('online'));
    expect(calls()).toEqual([]);
  });
});

describe('погода: выбранное место, а не открытая страница', () => {
  const click = (href: string, at: string) => {
    window.history.replaceState(null, '', at);
    nav.path = at;
    const { unmount } = render(<><ToolActionTracker /><a href={href} onClick={(e) => e.preventDefault()}>место</a></>);
    fireEvent.click(screen.getByText('место'));
    unmount();
  };
  it('ссылка на место считается откуда угодно, общий прогноз — только внутри погоды', () => {
    click('/weather/esso', '/weather');
    click('/weather', '/weather/esso');
    click('/weather', '/');
    click('/weathervane', '/');
    expect(calls()).toEqual([['tool_weather', 'esso'], ['tool_weather', 'home']]);
  });
});

describe('экран SOS и страница без сети', () => {
  it('SOS открыт человеком — шаг; показан вместо страницы без сети — нет', () => {
    nav.path = '/sos';
    window.history.replaceState(null, '', '/sos');
    const a = render(<ToolActionTracker />);
    expect(calls()).toEqual([['tool_sos_open']]);
    a.unmount();
    beacon.mockReset();
    window.history.replaceState(null, '', '/sos#from=%2Froutes%2F1');
    render(<ToolActionTracker />);
    expect(calls()).toEqual([]);
  });

  it('страница открыта без сети: шаг уходит один раз, когда сеть вернулась', () => {
    online = false;
    nav.path = '/places/1';
    const { rerender } = render(<ToolActionTracker />);
    nav.path = '/places/2';
    rerender(<ToolActionTracker />);
    expect(calls()).toEqual([]);
    online = true;
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
    expect(calls()).toEqual([['tool_offline_open']]);
  });

  it('вкладку закрыли без сети — шаг уйдёт при следующем открытии; SOS вместо страницы не считается', () => {
    online = false;
    nav.path = '/sos';
    window.history.replaceState(null, '', '/sos#from=%2Froutes%2F1');
    render(<ToolActionTracker />).unmount();
    online = true;
    nav.path = '/';
    window.history.replaceState(null, '', '/');
    render(<ToolActionTracker />).unmount();
    expect(calls()).toEqual([]);

    online = false;
    render(<ToolActionTracker />).unmount();
    online = true;
    render(<ToolActionTracker />);
    expect(calls()).toEqual([['tool_offline_open']]);
  });
});

describe('SOS без сети', () => {
  const back = () => { online = true; window.dispatchEvent(new Event('online')); };

  it('экран SOS открыт без сети: со связью уходят оба шага, по одному разу', () => {
    online = false;
    nav.path = '/sos';
    const { rerender } = render(<ToolActionTracker />);
    nav.path = '/places/1';
    rerender(<ToolActionTracker />);
    back();
    back();
    expect(calls()).toEqual([['tool_offline_open'], ['tool_sos_open']]);
  });

  it('кнопка SOS нажата без сети: счёт есть, переход кнопке не мешает', () => {
    nav.path = '/map';
    const own = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(<><ToolActionTracker /><a href="/sos" onClick={own}>SOS</a></>);
    fireEvent.click(screen.getByText('SOS'));
    expect(calls()).toEqual([]);
    online = false;
    fireEvent.click(screen.getByText('SOS'));
    expect(own).toHaveBeenCalledTimes(2);
    back();
    expect(calls()).toEqual([['tool_offline_open'], ['tool_sos_open']]);
  });

  it('мини-приложение без сети показывает «Нет связи», а не SOS, — SOS не считается', () => {
    online = false;
    nav.path = '/m/sos';
    render(<><ToolActionTracker /><a href="/m/sos" onClick={(e) => e.preventDefault()}>координаты</a></>);
    fireEvent.click(screen.getByText('координаты'));
    back();
    expect(calls()).toEqual([['tool_offline_open']]);
  });

  it('вернулся со связью на тот же экран SOS — открытие одно, а не два', () => {
    online = false;
    nav.path = '/sos';
    render(<ToolActionTracker />).unmount();
    online = true;
    render(<ToolActionTracker />);
    expect(calls()).toEqual([['tool_offline_open'], ['tool_sos_open']]);
  });
});

describe('табло рейсов', () => {
  it('поиск — один раз за открытие и без текста', () => {
    render(<FlightBoardSearch />);
    const q = screen.getByRole('searchbox');
    for (const value of ['П', 'Па', 'Палана', '']) fireEvent.change(q, { target: { value } });
    expect(calls()).toEqual([['tool_flights', 'search']]);
  });
});

describe('избранное', () => {
  function Heart() {
    const fav = useWishlist('place', 'p-1');
    return <button onClick={fav.toggle}>{fav.on ? 'убрать' : 'добавить'}</button>;
  }
  it('добавили — шаг с видом; убрали — нет', async () => {
    render(<Heart />);
    fireEvent.click(screen.getByText('добавить'));
    fireEvent.click(await screen.findByText('убрать'));
    await screen.findByText('добавить');
    expect(calls()).toEqual([['tool_favorite', 'place']]);
  });
  it('сервер отказал — в избранном ничего нет, шага тоже', async () => {
    wish.answer = { ok: false, error: 'нет' };
    render(<Heart />);
    fireEvent.click(screen.getByText('добавить'));
    await waitFor(() => expect(screen.getByText('добавить')).toBeTruthy());
    expect(calls()).toEqual([]);
  });
});

describe('вопрос Кузьмичу', () => {
  const server = () => vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => new Response(
    JSON.stringify(init?.method === 'POST' ? { success: true, data: { answer: 'Ответ.' } } : { data: { messages: [] } }),
  )));
  const ask = async (placeholder: RegExp) => {
    const box = await screen.findByPlaceholderText(placeholder);
    fireEvent.change(box, { target: { value: 'мой телефон 89000000000' } });
    const form = box.closest('form');
    if (form) fireEvent.submit(form); else fireEvent.keyDown(box, { key: 'Enter' });
  };
  it.each([
    ['page', async () => { const { default: C } = await import('@/app/kuzmich/_KuzmichClient'); render(<C />); await ask(/Спросите про тур/); }],
    ['assistant', async () => { const { default: C } = await import('@/app/ai-assistant/_AIAssistantClient'); render(<C />); await ask(/Спросите Кузьмича/); }],
    ['button', async () => {
      const { AssistantButton } = await import('@/components/shared/AssistantButton');
      render(<AssistantButton />);
      fireEvent.click(screen.getByRole('button', { name: 'Открыть помощника' }));
      await ask(/Спроси что угодно/);
    }],
  ] as Array<[string, () => Promise<void>]>)('%s: шаг с местом вопроса, без текста', async (where, open) => {
    server();
    await open();
    await waitFor(() => expect(calls()).toEqual([['tool_kuzmich_ask', where]]));
  }, 20_000);
});

describe('словарь и строка воронки', () => {
  const win = () => {
    const r = resolveFunnelWindow({ range: '7d' }, new Date('2027-01-01T05:00:00Z'));
    if (!r.ok) throw new Error(r.error);
    return r.window;
  };
  it('шаги приняты приёмником, названы словами и не входят в «активированные поездки»', () => {
    for (const s of TOOL_STEPS) {
      expect(FUNNEL_STEPS).toContain(s);
      expect(EXECUTION_STEPS).not.toContain(s);
      expect(TOOL_STEP_RU[s].length).toBeGreaterThan(3);
    }
  });
  it('человеко-дни — из общего итога, а не суммой шагов; отказ — «не сосчитано»', async () => {
    const tools = await loadToolActions(win(), { query: async () => ({ rows: [
      { step: 'tool_weather', visitor_days: 3, events: 5 }, { step: 'tool_sos_call', visitor_days: 1, events: 1 },
      { step: null, visitor_days: 3, events: 6 },
    ] }) } as unknown as FunnelExecutor);
    expect(tools?.visitor_days).toBe(3);
    expect(tools?.by_step).toHaveLength(TOOL_STEPS.length);
    const { unmount } = render(<ToolActionsLine tools={tools} visits={40} />);
    expect(document.body.textContent).toContain('человеко-дней: 3 при 40 визитах (выбрали место в погоде — 3, нажали 112 — 1)');
    unmount();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await loadToolActions(win(), { query: async () => { throw new Error('x'); } } as unknown as FunnelExecutor);
    expect(failed).toBeNull();
    render(<ToolActionsLine tools={failed} visits={40} />);
    expect(document.body.textContent).toContain('не сосчитано');
  });
});

describe('маяк: браузер не взял событие', () => {
  it('sendBeacon ответил false — уходит обычный запрос; взял — второго нет', async () => {
    const { funnelBeacon } = await vi.importActual<typeof import('@/lib/funnel/beacon')>('@/lib/funnel/beacon');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('navigator', { ...navigator, sendBeacon });
    funnelBeacon('tool_sos_open');
    expect(fetchMock).not.toHaveBeenCalled();
    sendBeacon.mockReturnValue(false);
    funnelBeacon('tool_sos_open');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(['/api/funnel', expect.objectContaining({ method: 'POST', keepalive: true, body: JSON.stringify({ step: 'tool_sos_open', entity_id: null }) })]);
  });
});
