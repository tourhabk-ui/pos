// @vitest-environment jsdom
/**
 * SOS на страницах контроля выхода без общей шапки: «Я вернулся», «мы в
 * порядке», страница экстренного контакта (слово владельца 28.12).
 *
 * Судится страница целиком, на каждом её экране: кнопка внутри одного экрана
 * пропала бы на «не найден» и «готово».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const m = vi.hoisted(() => ({ push: vi.fn(), query: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: m.push, back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(m.query),
}));

import ReturnPage from '@/app/return/page';
import CheckinOkPage from '@/app/checkin-ok/page';
import WatchPage from '@/app/watch/page';

const route = (completed: boolean) => ({
  success: true,
  route: { id: 'x', name: 'Проба', leader: 'Т.', start_date: '2027-07-19', end_date: '2027-07-20', completed, mchs_informed_at: null },
});
const answer = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))));
const pending = () => vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));

function oneSos(): HTMLElement {
  const all = screen.getAllByRole('link', { name: 'SOS · 112 — экстренная помощь' });
  expect(all).toHaveLength(1);
  expect(all[0]!.getAttribute('href')).toBe('/sos');
  return all[0]!;
}

beforeEach(() => { m.push.mockReset(); m.query = 'id=x'; sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const MARKS = [
  { name: '/return', Page: ReturnPage, form: 'Отметить возврат', closed: 'Возврат уже отмечен', done: 'С возвращением!', press: 'Я вернулся' },
  { name: '/checkin-ok', Page: CheckinOkPage, form: 'Мы в порядке', closed: 'Маршрут уже закрыт', done: 'Отметка принята', press: 'Мы в порядке' },
];

describe.each(MARKS)('SOS на $name', ({ Page, form, closed, done, press }) => {
  it('пока запись загружается', () => { pending(); render(<Page />); oneSos(); });

  it('запись не найдена', async () => {
    answer({ success: false }); render(<Page />);
    await screen.findByRole('heading', { name: 'Маршрут не найден' }); oneSos();
  });

  it('контроль уже закрыт', async () => {
    answer(route(true)); render(<Page />);
    await screen.findByRole('heading', { name: closed }); oneSos();
  });

  it('форма и экран после отметки: тот открывается с начала', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    answer(route(false)); render(<Page />);
    await screen.findByRole('heading', { name: form }); oneSos();
    expect(scroll).not.toHaveBeenCalled();
    answer({ success: true, message: 'Готово' });
    fireEvent.click(screen.getByRole('button', { name: press }));
    await screen.findByRole('heading', { name: done }); oneSos();
    // Прокрутка стоит в эффекте: он исполняется после того, как заголовок уже в документе.
    await waitFor(() => expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ top: 0 })));
  });

  it('без сети ведёт на /emergency', () => {
    pending(); vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<Page />); fireEvent.click(oneSos());
    expect(m.push).toHaveBeenCalledWith('/emergency');
  });
});

describe('SOS на /watch', () => {
  it('ссылка без номера', async () => {
    m.query = ''; pending(); render(<WatchPage />);
    await screen.findByRole('heading', { name: 'Контроль не найден' }); oneSos();
  });

  it('до ввода номера руководителя', async () => {
    answer({ success: false, reason: 'phone_required' }); render(<WatchPage />);
    await screen.findByRole('heading', { name: 'Контроль выхода' }); oneSos();
  });

  it('срок прошёл', async () => {
    answer({ success: true, watch: {
      routeName: 'Проба', state: 'overdue', expectedReturnAt: '2027-07-20T08:00:00Z', closedAt: null,
      checkinConfirmedAt: null, mchsInformedAt: null, position: null,
    } });
    render(<WatchPage />);
    await screen.findByRole('heading', { name: 'Срок возвращения прошёл' }); oneSos();
  });
});
