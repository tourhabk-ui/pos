// @vitest-environment jsdom
/** Экран «Календарь занятости» в /m (#5013): туры → дни → причина → заявки → закрыто. Сеть — мок, судит рендер. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
vi.mock('next/navigation', () => ({ usePathname: () => '/m/cabinet/operator/calendar', useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock('@/components/miniapp/app/partner-roles', async (original) => ({
  ...(await original<typeof import('@/components/miniapp/app/partner-roles')>()), ensureSession: async () => null,
}));
import { BusyCalendarScreen } from '@/components/miniapp/app/busy-calendar';

const MARK = 'a'.repeat(32);
const item = (over: object = {}) => ({ who: 'Вера', tour: 'Вулкан', tourId: '1', date: '2027-01-13', endDate: '2027-01-13', status: 'Ждёт ответа', waiting: true, move: true, ...over });
const VIEW = {
  outcome: 'ok', today: '2027-01-02', month: '2027-01', owner: true, tours: [{ id: '1', title: 'Вулкан', lastStart: '2027-01-31' }, { id: '2', title: 'Бухта', lastStart: null }],
  closed: [{ date: '2027-01-09', by: 'partner', reason: 'no_seats', words: 'Нет мест', tours: 'all' }, { date: '2027-01-20', by: 'vedar', reason: null, words: 'закрыто Ведаром', tours: 'all' }],
  requests: [{ date: '2027-01-13', tours: ['1'] }], trips: [],
  closures: [{ id: '11111111-1111-4111-8111-111111111111', mode: 'day', from: '2027-01-09', to: '2027-01-09', weekdays: [], reason: 'no_seats', all: true, tours: ['1', '2'] }],
};
let sent: Array<Record<string, unknown>>;
let answer: (b: Record<string, unknown>) => object | Promise<never>;
let view: object;

beforeEach(() => {
  cleanup();
  sent = [];
  view = VIEW;
  window.history.replaceState(null, '', '/m/cabinet/operator/calendar');
  window.scrollTo = (() => undefined) as never;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const b = JSON.parse(String(init.body)) as Record<string, unknown>;
      sent.push(b);
      return new Response(JSON.stringify(await answer(b)));
    }
    return new Response(JSON.stringify(u.includes('part=warnings') ? { outcome: 'ok', month: '2027-01', warnings: [{ date: '2027-01-14', tours: ['1'] }], unchecked: false } : view));
  }));
});

const cell = (d: string): HTMLButtonElement => document.querySelector(`[data-date="${d}"]`)!;
const press = (name: RegExp | string): void => { fireEvent.click(screen.getByRole('button', { name })); };
async function open(): Promise<void> {
  render(<BusyCalendarScreen role="operator" />);
  await waitFor(() => expect(cell('2027-01-12')).not.toBeNull());
  await waitFor(() => expect(cell('2027-01-12').disabled).toBe(false));
}
const closedAnswer = (items: object[] = []) => ({ outcome: 'closed', id: 'x', reason: 'not_working', items, total: items.length, left: items.length ? '1 заявка на 13 января осталась у вас и ждёт ответа.' : '', waiting: items.length, waitingDates: '13 января' });

describe('календарь занятости на экране', () => {
  it('знаки дня сказаны словами; людей и мест нет', async () => {
    await open();
    expect(cell('2027-01-09').getAttribute('aria-label')).toMatch(/закрыт, нет мест/);
    expect(cell('2027-01-13').getAttribute('aria-label')).toMatch(/есть заявки/);
    await waitFor(() => expect(cell('2027-01-14').getAttribute('aria-label')).toMatch(/предупреждение/));
    expect(cell('2027-01-01').disabled).toBe(true);
    expect(document.body.textContent).not.toMatch(/\d+\s*(?:чел|мест[ао]?(?![а-я]))|бесплатно/i);
  });

  it('период без заявок: до причины закрыть нельзя, потом показ и закрытие одним нажатием', async () => {
    answer = (b) => (b.action === 'preview' ? { outcome: 'preview', days: 4, mark: 'none', total: 0, items: [], more: false } : closedAnswer());
    await open();
    press('Период');
    fireEvent.click(cell('2027-01-15'));
    expect(screen.getByText(/Теперь нажмите последний/)).toBeTruthy();
    fireEvent.click(cell('2027-01-12'));
    expect((screen.getByRole('button', { name: 'Закрыть 4 дня' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /Не работаю/ }));
    press('Закрыть 4 дня');
    await screen.findByText(/12–15 января закрыты/);
    expect(sent.map((s) => s.action)).toEqual(['preview', 'apply']);
    expect(sent[1]).toMatchObject({ tours: 'all', mode: 'period', from: '2027-01-12', to: '2027-01-15', reason: 'not_working', seen: 'none' });
  });

  it('повтор по дням недели: конец сезона — только когда он записан у всех выбранных туров', async () => {
    await open();
    press('Повтор по дням');
    press('Сб');
    expect((screen.getByLabelText('По') as HTMLInputElement).value).toBe('');
    press('Выбранные');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Вулкан' }));
    expect((screen.getByLabelText('По') as HTMLInputElement).value).toBe('2027-01-31');
    press('Дальше: причина закрытия');
    expect(screen.getByText(/Закрыть по субботам с 2 января по 31 января · тур «Вулкан»/)).toBeTruthy();
  });

  it('есть заявки: сначала список; «Не закрывать» ничего не пишет; «оставить» закрывает увиденное', async () => {
    answer = (b) => (b.action === 'preview' ? { outcome: 'preview', days: 1, mark: MARK, total: 1, items: [item()], more: false } : closedAnswer([item()]));
    await open();
    fireEvent.click(cell('2027-01-13'));
    fireEvent.click(screen.getByRole('radio', { name: /Не работаю/ }));
    press('Закрыть 1 день');
    await screen.findByText('На 13 января уже есть заявки');
    expect(screen.getByText('Вера')).toBeTruthy();
    press('Не закрывать');
    expect(sent.map((s) => s.action)).toEqual(['preview']);
    press('Закрыть 1 день');
    await screen.findByText('На 13 января уже есть заявки');
    press(/Закрыть даты, заявки оставить/);
    await screen.findByText(/осталась у вас и ждёт ответа/);
    expect(sent.at(-1)).toMatchObject({ action: 'apply', seen: MARK });
    expect(document.querySelector('[data-moves]')).toBeNull();
  });

  it('«Закрыть и предложить перенос» ведёт на экран переноса; менеджеру его не предлагают', async () => {
    answer = (b) => (b.action === 'preview' ? { outcome: 'preview', days: 1, mark: MARK, total: 1, items: [item()], more: false } : closedAnswer([item()]));
    const go = async (): Promise<void> => {
      await open();
      fireEvent.click(cell('2027-01-13'));
      fireEvent.click(screen.getByRole('radio', { name: /Погода/ }));
      press('Закрыть 1 день');
      await screen.findByText('На 13 января уже есть заявки');
    };
    await go();
    press(/предложить перенос/);
    await waitFor(() => expect(document.querySelector('[data-moves] a')?.getAttribute('href')).toBe('/m/cabinet/operator/move/1_20270113'));
    cleanup();
    view = { ...VIEW, owner: false };
    await go();
    expect(document.querySelector('[data-move]')).toBeNull();
  });

  it('список сменился, пока выбирали: не закрыто, показан новый', async () => {
    answer = (b) => (b.action === 'preview' ? { outcome: 'preview', days: 1, mark: 'none', total: 0, items: [], more: false } : { outcome: 'changed', days: 1, mark: MARK, total: 1, items: [item({ who: 'Борис' })], more: false });
    await open();
    fireEvent.click(cell('2027-01-13'));
    fireEvent.click(screen.getByRole('radio', { name: /Нет мест/ }));
    press('Закрыть 1 день');
    await screen.findByText(/Ничего не закрыто — проверьте список/);
    expect(screen.getByText('Борис')).toBeTruthy();
  });

  it('связь пропала: выбор цел, успеха нет; повтор идёт с тем же номером', async () => {
    let down = true;
    answer = (b) => (b.action === 'preview' ? { outcome: 'preview', days: 1, mark: 'none', total: 0, items: [], more: false } : down ? Promise.reject(new TypeError('Failed to fetch')) : closedAnswer());
    await open();
    fireEvent.click(cell('2027-01-12'));
    fireEvent.click(screen.getByRole('radio', { name: /Не работаю/ }));
    press('Закрыть 1 день');
    await screen.findByRole('alert');
    expect(document.body.textContent).not.toMatch(/закрыто ·/);
    expect(cell('2027-01-12').getAttribute('aria-pressed')).toBe('true');
    down = false;
    await waitFor(() => expect((screen.getByRole('button', { name: 'Закрыть 1 день' }) as HTMLButtonElement).disabled).toBe(false));
    press('Закрыть 1 день');
    await screen.findByText(/12 января закрыто/);
    const ids = sent.filter((s) => s.action === 'apply').map((s) => s.id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it('двойное нажатие — одна запись', async () => {
    answer = (b) => (b.action === 'preview' ? { outcome: 'preview', days: 1, mark: 'none', total: 0, items: [], more: false } : closedAnswer());
    await open();
    fireEvent.click(cell('2027-01-12'));
    fireEvent.click(screen.getByRole('radio', { name: /Не работаю/ }));
    const b = screen.getByRole('button', { name: 'Закрыть 1 день' });
    fireEvent.click(b);
    fireEvent.click(b);
    await screen.findByText(/12 января закрыто/);
    expect(sent.map((s) => s.action)).toEqual(['preview', 'apply']);
  });

  it('закрытый день открывают снова; закрытый Ведаром — нет', async () => {
    answer = () => ({ outcome: 'opened', stillClosed: [] });
    await open();
    fireEvent.click(cell('2027-01-20'));
    expect(screen.getByText(/закрыл Ведар, здесь её не открыть/)).toBeTruthy();
    expect(document.querySelector('[data-reopen]')).toBeNull();
    fireEvent.click(cell('2027-01-20'));
    fireEvent.click(cell('2027-01-09'));
    press(/Открыть 9 января снова/);
    await screen.findByText(/закрытие снято/);
    expect(sent).toEqual([{ role: 'operator', action: 'reopen', id: VIEW.closures[0]!.id }]);
  });

  it('из «Нет мест»: тур, дата и причина подставлены, сама дата не закрыта', async () => {
    window.history.replaceState(null, '', '/m/cabinet/operator/calendar?date=2027-01-13&tour=1&reason=no_seats');
    await open();
    await screen.findByText(/Закрыть 13 января · тур «Вулкан»/);
    expect((screen.getByRole('radio', { name: /Нет мест/ }) as HTMLInputElement).checked).toBe(true);
    expect(sent).toEqual([]);
  });

  it('без сессии — причина и вход через чат, а не пустой календарь', async () => {
    view = { outcome: 'guest' };
    render(<BusyCalendarScreen role="guide" />);
    await screen.findByText('Календарь не открылся');
    expect(document.querySelector('[data-busy-calendar]')).toBeNull();
  });
});
