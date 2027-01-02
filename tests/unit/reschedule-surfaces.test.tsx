// @vitest-environment jsdom
/**
 * Перенос выезда на экранах и в кнопках (#5013): судится поведение — что
 * отрисовано и что ушло на сервер, а не текст исходника.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

vi.hoisted(() => { process.env.JWT_SECRET = 'y'.repeat(48); process.env.CALLBACK_SIGNING_SECRET = 'k'.repeat(32); process.env.CALLBACK_LEGACY_UNTIL_MS = '1'; });
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ usePathname: () => '/m/cabinet/operator', useRouter: () => ({ replace: () => {}, push }) }));
vi.mock('@/components/miniapp/app/me', () => ({ loadMe: async () => ({}) }));
vi.mock('@/lib/miniapp/bridge', async (orig) => ({ ...(await orig<typeof import('@/lib/miniapp/bridge')>()), miniAppLaunch: () => ({ platform: 'max' }) }));

import { MoveScreen, startOf } from '@/components/miniapp/app/reschedule';
import { OperatorToday } from '@/components/miniapp/app/operator-today';
import { RequestReschedule } from '@/components/requests/RequestReschedule';
import { cabinetPayload, parseCabinetPress } from '@/lib/chat-cabinet/payload';
import { unwrapPress } from '@/lib/chat-cabinet/signed-payload';
import { maxCabinetRows, telegramCabinetKeyboard } from '@/lib/chat-cabinet/render';
import { pressActionOf } from '@/lib/max/verified-press';
import { miniAppScreenForStartParam } from '@/lib/miniapp/start-param';
import { reschedulePayload } from '@/lib/requests/reschedule/rules';
import { reviewView, sentView } from '@/lib/requests/reschedule/views';
import { SEND_TIMEOUT_MS, type Offer } from '@/lib/requests/reschedule/offers';
import { PARTNER_TIMEOUT_MS, RESCHEDULE_START_BUDGET_MS } from '@/lib/requests/reschedule/requests';
import { maxDuration } from '@/app/api/cron/answer-notices/route';

const ID = '4132a418-d6ec-4ccc-b762-241005023cf8';
const day = (n: number, over: Record<string, unknown> = {}) => ({ date: `2027-01-${String(n).padStart(2, '0')}`, block: null, warning: false, unchecked: false, requests: false, ...over });
const head = { id: ID, title: 'Два вулкана', head: 'Выезд 2 января, суббота. Причина: ветер.', date: '2027-01-02', only: false };
const dates = {
  outcome: 'ok', step: 'dates', offer: head, today: '2027-01-01', month: '2027-01', chosen: [], choice: '',
  days: [day(1), day(2, { block: 'original' }), day(3, { warning: true }), day(4, { block: 'closed' }), ...[5, 6, 7, 8, 9].map((n) => day(n, { requests: n === 9 }))],
};
const review = {
  outcome: 'ok', step: 'review', offer: head, names: true,
  review: { happens: [{ label: 'Выезд', text: 'Два вулкана, 2 января' }], previewTitle: 'Предложение перенести выезд', preview: ['Текст'], previewButtons: ['5 января (вт)'], withoutMax: ['Анна: нет MAX.'], kept: 'Уже полученные заявки на 2 января не отменяются.' },
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const bodies = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => (c[1]?.body ? JSON.parse(String(c[1].body)) as Record<string, unknown> : null)).filter(Boolean) as Array<Record<string, unknown>>;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); push.mockClear(); });

describe('/m: выбор дат', () => {
  const open = async (after: () => Promise<Response>) => {
    const fetch = vi.fn(async (_u: string, init?: RequestInit) => (JSON.parse(String(init?.body)).action === 'start' ? json(dates) : after()));
    vi.stubGlobal('fetch', fetch);
    const view = render(<MoveScreen moveKey="12_20270102" />);
    await waitFor(() => expect(view.container.querySelector('[data-pick-calendar]')).not.toBeNull(), { timeout: 5000 });
    const tap = (n: number) => fireEvent.click(view.container.querySelector(`[data-date="2027-01-0${n}"]`)!);
    const next = () => view.getByRole('button', { name: 'Дальше: проверить сообщение' }) as HTMLButtonElement;
    return { ...view, fetch, tap, next };
  };

  it('две–три даты; четвёртая, исходная и закрытая не выбираются и названы словами', async () => {
    const v = await open(async () => json(review));
    expect(v.next().disabled).toBe(true);
    v.tap(2);
    expect(v.container.textContent).toContain('2 января предложить нельзя');
    v.tap(4);
    expect(v.container.textContent).toContain('4 января предложить нельзя');
    v.tap(5);
    expect(v.next().disabled).toBe(true);
    v.tap(3);
    v.tap(7);
    v.tap(9);
    expect(v.container.textContent).toContain('Выбрано 3 из 3: 3, 5 и 7 января.');
    expect(v.getByRole('alert').textContent).toMatch(/снимите одну/);
    fireEvent.click(v.next());
    fireEvent.click(v.next());
    await waitFor(() => expect(v.container.textContent).toContain('Что произойдёт'));
    expect(bodies(v.fetch).filter((b) => b.action === 'dates')).toEqual([{ action: 'dates', offer: ID, dates: ['2027-01-03', '2027-01-05', '2027-01-07'] }]);
    expect(v.container.textContent).toContain('Анна: нет MAX.');
  });

  it('связь пропала: выбор на месте, успеха нет', async () => {
    const v = await open(async () => { throw new TypeError('offline'); });
    v.tap(5); v.tap(6);
    fireEvent.click(v.next());
    await waitFor(() => expect(v.getByRole('alert').textContent).toMatch(/Нет связи. Ничего не отправлено/));
    expect(v.container.textContent).toContain('Выбрано 2 из 3: 5 и 6 января.');
    expect(v.container.textContent).not.toContain('Предложение отправлено');
  });

  it('состояние дня — словами для диктора, знаком для глаз', async () => {
    const v = await open(async () => json(review));
    const label = (n: number) => v.container.querySelector(`[data-date="2027-01-0${n}"]`)!.getAttribute('aria-label');
    expect(label(3)).toContain('день под предупреждением');
    expect(label(9)).toContain('есть заявки');
    expect(v.container.querySelector('[data-date="2027-01-02"]')!.textContent).toContain('перенос');
    expect(v.container.querySelector('[data-date="2027-01-04"]')!.textContent).toContain('×');
  });

  it('адрес экрана: выезд, одна заявка, номер предложения', () => {
    expect(startOf('12_20270102')).toEqual({ action: 'start', tour: '12', date: '2027-01-02' });
    expect(startOf(`other-${ID}`)).toEqual({ action: 'other', request: ID });
    expect(startOf(ID)).toEqual({ action: 'read', offer: ID });
  });
});

describe('/m: «Сегодня у оператора»', () => {
  const dep = (over: Record<string, unknown> = {}) => ({ key: '12_20270102', title: 'Два вулкана', state: 'есть заявки', warned: true, line: 'Под предупреждением: юг Елизовского округа. Ехать или переносить — решаете вы.', offerId: null, ...over });
  const today = (departures: unknown[], over: Record<string, unknown> = {}) => ({
    outcome: 'ok', owner: true, requests: [], requestsFailed: false, warnings: [],
    days: [{ title: 'Завтра, 2 января', today: false, departures }], ...over,
  });
  const show = async (body: unknown) => {
    vi.stubGlobal('fetch', vi.fn(async () => json(body)));
    const v = render(<OperatorToday />);
    await waitFor(() => expect(v.container.querySelector('[data-skeleton]')).toBeNull());
    return v;
  };

  it('главная кнопка — у первого выезда под предупреждением, у следующих вторичная, без предупреждения кнопки нет', async () => {
    const v = await show(today([dep(), dep({ key: '13_20270102', title: 'Рыбалка' }), dep({ key: '14_20270102', title: 'Морская', warned: false, line: 'Предупреждений нет.' })]));
    const moves = [...v.container.querySelectorAll('[data-move]')];
    expect(moves.map((m) => m.getAttribute('href'))).toEqual(['/m/cabinet/operator/move/12_20270102', '/m/cabinet/operator/move/13_20270102']);
    expect(moves.map((m) => m.classList.contains('p'))).toEqual([true, false]);
    expect(moves[0]!.textContent).toContain('предложить туристам 2–3 другие даты');
  });

  it('менеджеру кнопки переноса нет; отказ чтения — не «спокойно»', async () => {
    expect((await show(today([dep()], { owner: false }))).container.querySelector('[data-move]')).toBeNull();
    cleanup();
    expect((await show({ outcome: 'failed' })).container.textContent).toContain('это не „спокойно“');
    cleanup();
    expect((await show({ outcome: 'ok' })).container.textContent).toContain('не прочитались');
    cleanup();
    expect((await show({ outcome: 'ok', days: [{ date: '2027-01-02', state: 'closed' }] })).container.textContent).toContain('не прочитались');
  });

  it('менеджер видит заявку «перенос», но без кнопок ответа', async () => {
    const request = { id: ID, own: false, name: null, title: 'Новая заявка на перенос', answer: 'выбирает 6 января', tour: 'Два вулкана', was: 'было 2 января', answeredAt: 'Ответ: 1 января', note: 'Это заявка, не бронь.', warnings: [], confirm: null };
    const v = await show(today([], { owner: false, requests: [request] }));
    const card = v.container.querySelector('[data-move-request]')!;
    expect(card.textContent).toContain('Отвечает на заявку владелец кабинета');
    expect(card.querySelectorAll('a, button')).toHaveLength(0);
  });

  it('сообщение партнёру крон успевает закончить до срока шага', () => {
    expect(RESCHEDULE_START_BUDGET_MS + Math.max(SEND_TIMEOUT_MS, PARTNER_TIMEOUT_MS)).toBeLessThan(maxDuration * 1000);
  });

  it('предупреждение на новую дату подтверждают вторым нажатием', async () => {
    const request = { id: ID, own: true, name: 'Анна', title: 'Новая заявка на перенос', answer: 'выбирает 6 января', tour: 'Два вулкана', was: 'было 2 января', answeredAt: 'Ответ: 1 января', note: 'Это заявка, не бронь.', warnings: [], confirm: 'Подтвердить 6 января' };
    const fetch = vi.fn(async (_u: string, init?: RequestInit) => {
      if (!init?.body) return json(today([], { requests: [request] }));
      return json(JSON.parse(String(init.body)).despite
        ? { outcome: 'confirmed', text: 'Готово: новая дата выезда — 6 января.' }
        : { outcome: 'warned', warned: { title: 'На 6 января тоже есть предупреждение', lines: ['Ветер.'], note: 'Дата пока не изменена.', confirm: 'Всё равно подтвердить 6 января' } });
    });
    vi.stubGlobal('fetch', fetch);
    const v = render(<OperatorToday />);
    fireEvent.click(await v.findByRole('button', { name: 'Подтвердить 6 января' }));
    fireEvent.click(await v.findByRole('button', { name: 'Всё равно подтвердить 6 января' }));
    await v.findByText('Готово: новая дата выезда — 6 января.');
    expect(bodies(fetch)).toEqual([{ action: 'confirm', request: ID }, { action: 'confirm', request: ID, despite: true }]);
  });
});

describe('страница заявки', () => {
  it('предложение с датами, ответ уходит телом, отказ чтения назван', async () => {
    const offer = { paragraphs: ['Выезд 2 января предлагают перенести.'], dates: [{ date: '2027-01-06', label: '6 января', warning: true }], open: true, result: null };
    const fetch = vi.fn(async (_u: string, init?: RequestInit) => json({ success: true, data: JSON.parse(String(init?.body)).answer
      ? { offer: { ...offer, open: false }, text: 'Записали: вам подходит 6 января.' } : { offer, text: null } }));
    vi.stubGlobal('fetch', fetch);
    const v = render(<RequestReschedule requestKey="k" />);
    fireEvent.click(await v.findByRole('button', { name: /6 января — день под предупреждением/ }));
    await v.findByText('Записали: вам подходит 6 января.');
    expect(bodies(fetch)[1]).toEqual({ key: 'k', answer: '2027-01-06' });
    expect(v.queryByRole('button')).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async () => json({ success: false, error: 'Предложение о переносе не прочиталось.' }, 503)));
    const bad = render(<RequestReschedule requestKey="k" />);
    await bad.findByText('Предложение о переносе не прочиталось.');
  });
});

describe('кнопки', () => {
  it('каждая кнопка переноса влезает в 64 байта и разбирается обратно; запись наружу подписана', () => {
    const p = cabinetPayload;
    const all: Array<[string, Record<string, unknown>, boolean]> = [
      [p.rescheduleStart('123456789', '2027-01-02'), { kind: 'reschedule_start', tourId: '123456789', date: '2027-01-02' }, false],
      [p.rescheduleToggle(ID, '2027-01-06'), { kind: 'reschedule_toggle', offerId: ID, date: '2027-01-06' }, false],
      [p.rescheduleDates(ID), { kind: 'reschedule_dates', offerId: ID }, false],
      [p.rescheduleReview(ID), { kind: 'reschedule_review', offerId: ID }, false],
      [p.rescheduleCancel(ID), { kind: 'reschedule_cancel', offerId: ID }, false],
      [p.rescheduleAnswers(ID), { kind: 'reschedule_answers', offerId: ID }, false],
      [p.rescheduleSend(ID), { kind: 'reschedule_send', offerId: ID }, true],
      [p.rescheduleConfirm(ID), { kind: 'reschedule_confirm', requestId: ID, despite: false }, true],
      [p.rescheduleConfirm(ID, true), { kind: 'reschedule_confirm', requestId: ID, despite: true }, true],
      [p.rescheduleOther(ID), { kind: 'reschedule_other', requestId: ID }, false],
      [p.item('reschedule_request', ID), { kind: 'item', item: 'reschedule_request', id: ID }, false],
    ];
    for (const [payload, press, signed] of all) {
      expect(Buffer.byteLength(payload), payload).toBeLessThanOrEqual(64);
      const u = unwrapPress(payload);
      expect(u.ok && parseCabinetPress(u.payload), payload).toEqual(press);
      // Подделка без подписи для записи не проходит.
      if (signed && u.ok) expect(unwrapPress(u.payload).ok, payload).toBe(false);
    }
  });

  it('ответ туриста идёт дверью переписки; «Открыть календарь» — только в MAX и ведёт на выезд', () => {
    expect(pressActionOf(reschedulePayload(ID, { kind: 'date', date: '2027-01-06' }))).toBe('request_chat');
    const rows = [[{ text: 'Открыть календарь', app: 'mv_12_20270102' }]];
    expect(maxCabinetRows(rows)).toEqual([[expect.objectContaining({ type: 'open_app', payload: 'mv_12_20270102' })]]);
    expect(telegramCabinetKeyboard(rows).inline_keyboard.flat()).toEqual([]);
    expect(miniAppScreenForStartParam('mv_12_20270102')).toBe('/m/cabinet/operator/move/12_20270102');
  });
});

describe('слова шагов', () => {
  const offer: Offer = {
    id: ID, partnerId: 'p', tourId: 1, tourTitle: 'Два вулкана', originalDate: '2027-01-02', only: null, reason: 'ветер',
    altDates: ['2027-01-06', '2027-01-07'], altWarned: ['2027-01-07'], status: 'sent', sentAt: null, durationDays: 1,
  };
  const source = (channel: 'max' | 'telegram' | null) => ({ kind: 'lead' as const, id: '1', name: 'Анна', confirmed: false, leadId: '1', channel, chatId: channel ? '7' : null });

  it('до отправки названы туристы без MAX; имя — только когда можно', () => {
    const v = reviewView(offer, [source('max'), source('telegram'), source(null)], true);
    expect(v.withoutMax).toHaveLength(2);
    expect(v.withoutMax[1]).toContain('не дойдёт');
    expect(v.previewButtons[1]).toContain('предупреждение');
    expect(v.previewButtons).toContain('Написать организатору');
    expect(reviewView(offer, [{ ...source('max'), leadId: null }], true).previewButtons).not.toContain('Написать организатору');
    expect(JSON.stringify(reviewView(offer, [source(null)], false))).not.toContain('Анна');
  });

  it('«отправлено» — только когда дошло всем', () => {
    const r = (state: 'waiting' | 'undelivered') => ({ name: 'Анна', kind: 'lead' as const, state, answerDate: null, requestId: null, confirmed: false });
    expect(sentView(offer, [r('waiting')], true).title).toBe('Предложение отправлено');
    expect(sentView(offer, [r('waiting'), r('undelivered')], true).title).toBe('Предложение отправлено не всем');
    expect(sentView(offer, [r('undelivered')], true).title).toBe('Предложение не дошло');
  });
});
