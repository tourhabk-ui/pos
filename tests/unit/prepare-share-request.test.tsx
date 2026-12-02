// @vitest-environment jsdom
/**
 * Экран подготовки: что уходит на сервер по кнопке «Создать ссылку» (02.12).
 *
 * Сервер ждёт время возврата моментом. Экран, пославший ввод поля как есть
 * или прочитавший его по поясу телефона, получил бы отказ или записал бы
 * другой момент — и ни один тест этого не исполнял: путь «экран → тело
 * запроса» судила только регулярка-запрет (находка читателя диффа).
 *
 * Здесь экран отрисован, время введено в поле, кнопка нажата — судится тело
 * запроса. Движок подготовки и сборщик запроса настоящие; подменены сеть,
 * полевой пакет устройства и предложение подписки.
 *
 * Эта же сцена нашла, что созданную ссылку человек не видел: она стояла в
 * карточке действия, а карточка исчезает, как только пункт отмечен готовым.
 * При несработавшем буфере обмена человек оставался и без ссылки, и с
 * отметкой «готово». Теперь ссылка стоит своим блоком — сцены ниже.
 *
 * Второй читатель диффа нашёл ещё три места. Ссылка жила только в памяти
 * вкладки: перезагрузка — и её нет, а пункт уже готов, и создать её заново
 * негде. Любой сбой назывался «нет связи», в том числе ответ сервера не по
 * форме. И время в прошлом уходило на сервер как есть.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/components/PWA/PushSafetyOffer', () => ({ PushSafetyOffer: () => null }));
vi.mock('@/lib/offline/field-pack', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/offline/field-pack')>();
  // Пакета на устройстве нет: IndexedDB в тесте не поднимается.
  return { ...real, loadFieldPack: async () => null };
});

import PrepareClient from '@/app/routes/[id]/prepare/_PrepareClient';
import { RETURN_TIME_UNREADABLE_TEXT } from '@/lib/preparation/briefing-request';
import { RETURN_TIME_PAST_TEXT } from '@/lib/preparation/briefing';

const ROUTE_ID = '11111111-2222-4333-8444-555555555555';
const ORIGINAL_TZ = process.env.TZ;
const LINK_PATH = '/briefing/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
/** Часы сцен: вечер накануне похода (на Камчатке — 08:00 14 сентября). */
const NOW = new Date('2026-09-13T20:00:00.000Z');

function routeAnswer(): Response {
  return new Response(JSON.stringify({
    success: true,
    data: {
      title: 'Авачинский перевал',
      passport: {
        grade: 'surveyed', source: 'gpx', version: 3, waypointsCount: 7, verifiedAt: null, updatedAt: null,
        access: { mchsRequired: false, mchsPhone: null, parkName: null, parkApprovalUrl: null }, officialPassportUrl: null,
      },
    },
  }), { status: 200 });
}

/** Сеть, в которой создание ссылки отвечает тем, что дала сцена. */
function networkWhereShare(answers: () => Promise<Response>): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
    const path = String(url);
    if (path === '/api/preparation/share') return answers();
    if (path === `/api/routes/${ROUTE_ID}`) return routeAnswer();
    throw new Error(`тест не ждал запроса: ${path}`);
  }));
}

interface Posted { routeId: string; routeVersion: number; returnBy: string | null; answers: unknown; snapshot: Record<string, unknown> }

function network(): Posted[] {
  const posted: Posted[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
    const path = String(url);
    if (path === '/api/preparation/share') {
      posted.push(JSON.parse(String(init?.body)) as Posted);
      return new Response(JSON.stringify({ success: true, data: { path: LINK_PATH, expiresAt: '2026-09-16T06:00:00.000Z' } }), { status: 200 });
    }
    if (path === `/api/routes/${ROUTE_ID}`) return routeAnswer();
    throw new Error(`тест не ждал запроса: ${path}`);
  }));
  return posted;
}

beforeEach(() => {
  localStorage.clear();
  // Только часы: время возврата и срок ссылки судятся относительно «сейчас».
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ;
});

async function openScreen(): Promise<{ button: HTMLElement; input: HTMLInputElement }> {
  render(<PrepareClient routeId={ROUTE_ID} />);
  const button = await screen.findByRole('button', { name: 'Создать ссылку' });
  // Паспорт маршрута подгрузился: редакция в запросе — его, а не запасная.
  await waitFor(() => expect(document.body.textContent).toContain('Авачинский перевал'));
  const input = document.querySelector<HTMLInputElement>('input[type="datetime-local"]');
  expect(input, 'поле «когда ждать обратно»').not.toBeNull();
  return { button, input: input! };
}

describe('экран подготовки → запрос на создание ссылки-брифинга', () => {
  it('поле времени подписано поясом, и ввод уходит моментом по Камчатке — телефон стоит на московском времени', async () => {
    process.env.TZ = 'Europe/Moscow';
    const posted = network();
    const { button, input } = await openScreen();
    expect(document.body.textContent).toContain('Когда ждать обратно — по времени Камчатки');

    fireEvent.change(input, { target: { value: '2026-09-14T18:00' } });
    fireEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));

    const body = posted[0]!;
    expect(body.routeId).toBe(ROUTE_ID);
    expect(body.routeVersion).toBe(3);
    // 18:00 на Камчатке — 06:00 UTC; по поясу телефона вышло бы 15:00 UTC.
    expect(body.returnBy).toBe('2026-09-14T06:00:00.000Z');
    expect(body.snapshot.returnBy).toBe('2026-09-14T06:00:00.000Z');
    expect(body.snapshot.routeGrade).toBe('Трек');
    expect(body.snapshot.waypointsCount).toBe(7);
    // «Не закрыто» — то, что экран показывает в «Нужно решить до выхода».
    const open = body.snapshot.openActions as string[];
    expect(open.length).toBeGreaterThan(0);
    for (const title of open) expect(document.body.textContent, title).toContain(title);

    // Буфера обмена в этой сцене нет вовсе — ссылка всё равно на экране.
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту'));
    expect(document.body.textContent).toContain('/briefing/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    expect(document.body.textContent).not.toContain('Ссылка скопирована');
    // Пункт ушёл в «Уже готово», кнопки создания больше нет — а ссылка осталась.
    expect(screen.queryByRole('button', { name: 'Создать ссылку' })).toBeNull();
  });

  it('буфер обмена сработал — сказано «скопирована»; кнопка копирует ту же ссылку ещё раз', async () => {
    const posted = network();
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { button } = await openScreen();
    fireEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка скопирована — отправьте её контакту'));
    const url = `${window.location.origin}/briefing/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee`;
    expect(writeText).toHaveBeenCalledWith(url);
    expect(document.body.textContent).toContain(url);

    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText).toHaveBeenLastCalledWith(url);
  });

  it('буфер обмена отказал — «скопирована» не говорится, ссылка на экране и её можно скопировать кнопкой позже', async () => {
    const posted = network();
    const writeText = vi.fn(async (_text: string) => { throw new Error('NotAllowedError'); });
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { button } = await openScreen();
    fireEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту'));
    expect(document.body.textContent).not.toContain('Ссылка скопирована');
    expect(document.body.textContent).toContain('/briefing/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');

    writeText.mockImplementation(async () => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку' }));
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка скопирована — отправьте её контакту'));
  });

  it('браузер без поля даты и времени отдаёт то, что человек напечатал: не время — ссылка не создаётся, сказано почему', async () => {
    const posted = network();
    const { button, input } = await openScreen();
    // Старые браузеры рисуют такое поле обычной строкой: в ней может быть что угодно.
    input.type = 'text';
    fireEvent.change(input, { target: { value: 'завтра к шести вечера' } });
    fireEvent.click(button);
    await waitFor(() => expect(document.body.textContent).toContain(RETURN_TIME_UNREADABLE_TEXT));
    expect(posted).toHaveLength(0);
    expect(document.body.textContent).not.toContain('Ссылка готова');
    // Пункт не отмечен готовым: кнопка на месте, можно исправить и повторить.
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).not.toBeNull();

    fireEvent.change(input, { target: { value: '2026-09-14T18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.returnBy).toBe('2026-09-14T06:00:00.000Z');
  });

  it('сервер отказал — ссылки нет, пункт не отмечен готовым, отказ назван', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      if (String(url) === '/api/preparation/share') {
        return new Response(JSON.stringify({ success: false, error: 'Слишком много ссылок — попробуйте через час' }), { status: 429 });
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    }));
    render(<PrepareClient routeId={ROUTE_ID} />);
    const button = await screen.findByRole('button', { name: 'Создать ссылку' });
    fireEvent.click(button);
    await waitFor(() => expect(document.body.textContent).toContain('Слишком много ссылок — попробуйте через час'));
    expect(document.body.textContent).not.toContain('Ссылка готова');
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).not.toBeNull();
  });

  it('телефон на камчатском времени — тот же момент', async () => {
    process.env.TZ = 'Asia/Kamchatka';
    const posted = network();
    const { button, input } = await openScreen();
    fireEvent.change(input, { target: { value: '2026-09-14T18:00' } });
    fireEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.returnBy).toBe('2026-09-14T06:00:00.000Z');
  });

  it('время не введено — ссылка создаётся без времени возврата', async () => {
    const posted = network();
    const { button } = await openScreen();
    fireEvent.click(button);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.returnBy).toBeNull();
    expect(posted[0]!.snapshot.returnBy).toBeNull();
  });

  it('прошедшее по часам телефона время экран не судит сам: запрос уходит, отказ сервера назван его словами; исправил — ссылка создана', async () => {
    const posted: Posted[] = [];
    let refuse = true;
    networkWhereShare(async () => {
      if (refuse) return new Response(JSON.stringify({ success: false, error: RETURN_TIME_PAST_TEXT }), { status: 400 });
      return new Response(JSON.stringify({ success: true, data: { path: LINK_PATH, expiresAt: '2026-09-16T06:00:00.000Z' } }), { status: 200 });
    });
    const fetchMock = vi.mocked(fetch);
    const { button, input } = await openScreen();
    // На Камчатке сейчас 08:00 14 сентября: по часам телефона 07:00 уже прошло.
    fireEvent.change(input, { target: { value: '2026-09-14T07:00' } });
    fireEvent.click(button);
    await waitFor(() => expect(document.body.textContent).toContain(RETURN_TIME_PAST_TEXT));
    for (const call of fetchMock.mock.calls) {
      if (String(call[0]) === '/api/preparation/share') posted.push(JSON.parse(String(call[1]?.body)) as Posted);
    }
    // Запрос ушёл: судил сервер, а не часы телефона.
    expect(posted).toHaveLength(1);
    expect(posted[0]!.returnBy).toBe('2026-09-13T19:00:00.000Z');
    expect(document.body.textContent).not.toContain('Ссылка готова');
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).not.toBeNull();

    refuse = false;
    fireEvent.change(input, { target: { value: '2026-09-14T18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту'));
    expect(document.body.textContent).not.toContain(RETURN_TIME_PAST_TEXT);
  });
});

describe('экран подготовки: ссылка переживает перезагрузку', () => {
  const url = () => `${window.location.origin}${LINK_PATH}`;

  async function createLink(): Promise<void> {
    network();
    const { button } = await openScreen();
    fireEvent.click(button);
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту'));
  }

  /** Закрыть экран и открыть заново: состояние вкладки пропало, хранилище устройства осталось. */
  async function reload(): Promise<void> {
    cleanup();
    render(<PrepareClient routeId={ROUTE_ID} />);
    await waitFor(() => expect(document.body.textContent).toContain('Авачинский перевал'));
    await waitFor(() => expect(document.body.textContent).toContain('Уже готово'));
  }

  it('после перезагрузки ссылка на месте со сроком, и её можно скопировать — хотя пункт готов и кнопки создания уже нет', async () => {
    await createLink();
    await reload();
    expect(screen.queryByRole('button', { name: 'Создать ссылку' })).toBeNull();
    expect(document.body.textContent).toContain(url());
    expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту');
    // Срок назван так, как его назвал сервер, по времени Камчатки.
    expect(document.body.textContent).toMatch(/Открывается до 16 сентября в 18:00 по времени Камчатки/);

    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(url()));
  });

  it('ответ на вопрос плана после создания ссылки её не стирает', async () => {
    await createLink();
    // Любая правка плана пишет его в хранилище заново — ссылка обязана остаться в записи.
    // Первый заход: уточнения открыты, ответ даётся одной кнопкой.
    fireEvent.click(screen.getByRole('button', { name: 'Один день' }));
    await reload();
    expect(document.body.textContent).toContain(url());
    // И сам ответ сохранён: строка под названием маршрута называет длительность.
    expect(document.body.textContent).toContain('Один день');
  });

  it('срок ссылки вышел — после перезагрузки её на экране нет, а пункт снова предлагает создать ссылку: не «готово» без ссылки', async () => {
    await createLink();
    vi.setSystemTime(new Date('2026-09-16T06:00:00.000Z'));
    cleanup();
    network();
    render(<PrepareClient routeId={ROUTE_ID} />);
    // Просроченная ссылка открыла бы контакту «срок действия истёк».
    const button = await screen.findByRole('button', { name: 'Создать ссылку' });
    expect(document.body.textContent).not.toContain(LINK_PATH);
    expect(document.body.textContent).not.toContain('отправьте её контакту');
    // И новую создать можно.
    fireEvent.click(button);
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту'));
  });

  it('план записан, когда ссылку ещё не хранили: «готово» без ссылки снимается, пункт снова предлагает её создать', async () => {
    localStorage.setItem(`trip_prep_${ROUTE_ID}`, JSON.stringify({
      routeId: ROUTE_ID, routeVersion: 3, answers: {}, userStates: { return_plan: 'ready' }, updatedAt: NOW.getTime(),
    }));
    network();
    render(<PrepareClient routeId={ROUTE_ID} />);
    expect(await screen.findByRole('button', { name: 'Создать ссылку' })).not.toBeNull();
  });

  it('часы телефона спешат на неделю — только что созданная ссылка всё равно на экране: её срок по часам телефона не судится', async () => {
    // По этим часам срок ссылки из ответа сервера (16 сентября) уже «вышел».
    vi.setSystemTime(new Date('2026-09-20T20:00:00.000Z'));
    await createLink();
    expect(document.body.textContent).toContain(url());
    expect(screen.queryByRole('button', { name: 'Создать ссылку' })).toBeNull();
  });

  it('экран сменил маршрут без перемонтажа — ссылка прежнего маршрута не показывается и не пишется в план нового', async () => {
    const OTHER = '99999999-8888-4777-8666-555555555555';
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const path = String(input);
      if (path === '/api/preparation/share') {
        return new Response(JSON.stringify({ success: true, data: { path: LINK_PATH, expiresAt: '2026-09-16T06:00:00.000Z' } }), { status: 200 });
      }
      if (path === `/api/routes/${ROUTE_ID}` || path === `/api/routes/${OTHER}`) return routeAnswer();
      throw new Error(`тест не ждал запроса: ${path}`);
    }));
    const view = render(<PrepareClient routeId={ROUTE_ID} />);
    const create = await screen.findByRole('button', { name: 'Создать ссылку' });
    // Ответ на прежнем маршруте: «Группа».
    fireEvent.click(screen.getByRole('button', { name: 'Группа' }));
    fireEvent.click(create);
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту'));

    view.rerender(<PrepareClient routeId={OTHER} />);
    await screen.findByRole('button', { name: 'Создать ссылку' });
    expect(document.body.textContent).not.toContain(LINK_PATH);
    // Ответ на вопрос пишет план нового маршрута — без чужой ссылки.
    fireEvent.click(screen.getByRole('button', { name: 'Один день' }));
    const saved = JSON.parse(localStorage.getItem(`trip_prep_${OTHER}`) ?? '{}') as { briefing?: unknown; answers?: Record<string, string> };
    expect(saved.briefing ?? null).toBeNull();
    // И ответы прежнего маршрута в план нового не переехали.
    expect(saved.answers).toEqual({ duration: 'day' });
    // План прежнего маршрута свою ссылку сохранил.
    const first = JSON.parse(localStorage.getItem(`trip_prep_${ROUTE_ID}`) ?? '{}') as { briefing?: { path?: string } };
    expect(first.briefing?.path).toBe(LINK_PATH);
  });

  it('смена маршрута без перемонтажа сбрасывает и строку «скопирована», и ошибку, и введённое время', async () => {
    const OTHER = '99999999-8888-4777-8666-555555555555';
    const OTHER_LINK = '/briefing/bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
    // У другого маршрута своя живая ссылка — её блок будет на экране.
    localStorage.setItem(`trip_prep_${OTHER}`, JSON.stringify({
      routeId: OTHER, routeVersion: 3, answers: {}, userStates: { return_plan: 'ready' }, updatedAt: NOW.getTime(),
      briefing: { path: OTHER_LINK, expiresAt: '2026-09-20T06:00:00.000Z' },
    }));
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const path = String(input);
      if (path === '/api/preparation/share') {
        return new Response(JSON.stringify({ success: true, data: { path: LINK_PATH, expiresAt: '2026-09-16T06:00:00.000Z' } }), { status: 200 });
      }
      if (path === `/api/routes/${ROUTE_ID}` || path === `/api/routes/${OTHER}`) return routeAnswer();
      throw new Error(`тест не ждал запроса: ${path}`);
    }));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => undefined) } });
    const view = render(<PrepareClient routeId={ROUTE_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Создать ссылку' }));
    await waitFor(() => expect(document.body.textContent).toContain('Ссылка скопирована — отправьте её контакту'));

    view.rerender(<PrepareClient routeId={OTHER} />);
    await waitFor(() => expect(document.body.textContent).toContain(OTHER_LINK));
    // Ссылку этого маршрута никто не копировал — «скопирована» про неё не говорится.
    expect(document.body.textContent).toContain('Ссылка готова — отправьте её контакту');
    expect(document.body.textContent).not.toContain('Ссылка скопирована');

    // Ошибка и введённое время тоже остаются у своего маршрута.
    view.rerender(<PrepareClient routeId={ROUTE_ID} />);
    cleanup();
    localStorage.removeItem(`trip_prep_${ROUTE_ID}`);
    const second = render(<PrepareClient routeId={ROUTE_ID} />);
    const input = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('input[type="datetime-local"]');
      expect(el).not.toBeNull();
      return el!;
    });
    input.type = 'text';
    fireEvent.change(input, { target: { value: 'завтра' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    await waitFor(() => expect(document.body.textContent).toContain(RETURN_TIME_UNREADABLE_TEXT));
    // Человек исправил время, но ещё не нажал кнопку — и ушёл к другому маршруту.
    input.type = 'datetime-local';
    fireEvent.change(input, { target: { value: '2026-09-14T18:00' } });
    expect(input.value).toBe('2026-09-14T18:00');
    localStorage.removeItem(`trip_prep_${OTHER}`);
    second.rerender(<PrepareClient routeId={OTHER} />);
    await waitFor(() => expect(document.body.textContent).not.toContain(RETURN_TIME_UNREADABLE_TEXT));
    const field = await waitFor(() => {
      const el = document.querySelector<HTMLInputElement>('input[type="text"], input[type="datetime-local"]');
      expect(el, 'поле «когда ждать обратно» на экране нового маршрута').not.toBeNull();
      return el!;
    });
    expect(field.value).toBe('');
  });

  it('ответ сервера пришёл, когда экран уже у другого маршрута: ссылка пишется в план прежнего, а на экране нового её нет', async () => {
    const OTHER = '99999999-8888-4777-8666-555555555555';
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const path = String(input);
      if (path === '/api/preparation/share') {
        await gate;
        return new Response(JSON.stringify({ success: true, data: { path: LINK_PATH, expiresAt: '2026-09-16T06:00:00.000Z' } }), { status: 200 });
      }
      if (path === `/api/routes/${ROUTE_ID}` || path === `/api/routes/${OTHER}`) return routeAnswer();
      throw new Error(`тест не ждал запроса: ${path}`);
    }));
    const view = render(<PrepareClient routeId={ROUTE_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Создать ссылку' }));
    view.rerender(<PrepareClient routeId={OTHER} />);
    await screen.findByRole('button', { name: 'Создать ссылку' });
    release();
    // Запрос прежнего маршрута завершился: его ссылка — в его плане.
    await waitFor(() => {
      const first = JSON.parse(localStorage.getItem(`trip_prep_${ROUTE_ID}`) ?? '{}') as { briefing?: { path?: string }; userStates?: Record<string, string> };
      expect(first.briefing?.path).toBe(LINK_PATH);
      expect(first.userStates?.return_plan).toBe('ready');
    });
    // А экран нового маршрута её не показывает и в свой план не пишет.
    expect(document.body.textContent).not.toContain(LINK_PATH);
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Один день' }));
    const saved = JSON.parse(localStorage.getItem(`trip_prep_${OTHER}`) ?? '{}') as { briefing?: unknown };
    expect(saved.briefing ?? null).toBeNull();
  });

  it('в хранилище устройства вместо ссылки что-то другое — блока нет: адрес на экран идёт только своего вида', async () => {
    const plan = (briefing: unknown) => localStorage.setItem(`trip_prep_${ROUTE_ID}`, JSON.stringify({
      routeId: ROUTE_ID, routeVersion: 3, answers: {}, userStates: { return_plan: 'ready' }, updatedAt: NOW.getTime(), briefing,
    }));
    const live = '2026-09-16T06:00:00.000Z';
    for (const bad of [
      { path: '//чужой.сайт/briefing/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', expiresAt: live },
      { path: `${LINK_PATH}/../../admin`, expiresAt: live },
      { path: `${LINK_PATH}?next=//чужой.сайт`, expiresAt: live },
      { path: LINK_PATH, expiresAt: 'когда-нибудь' },
      { path: LINK_PATH },
      { path: 42, expiresAt: live },
      'строка', 7, [],
    ]) {
      network();
      plan(bad);
      await reload();
      expect(document.body.textContent, JSON.stringify(bad)).not.toContain('отправьте её контакту');
      expect(document.body.textContent, JSON.stringify(bad)).not.toContain('чужой.сайт');
    }
    // Ссылка своего вида с живым сроком — показана.
    network();
    plan({ path: LINK_PATH, expiresAt: live });
    await reload();
    expect(document.body.textContent).toContain(url());
  });
});

describe('экран подготовки: три разных сбоя — три разных слова', () => {
  async function press(): Promise<void> {
    const { button } = await openScreen();
    fireEvent.click(button);
  }

  function stillOpen(): void {
    expect(document.body.textContent).not.toContain('отправьте её контакту');
    // Пункт не отмечен готовым: кнопка на месте, можно повторить.
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).not.toBeNull();
  }

  it('связи нет — так и сказано', async () => {
    networkWhereShare(async () => { throw new TypeError('Failed to fetch'); });
    await press();
    await waitFor(() => expect(document.body.textContent).toContain('Нет связи'));
    stillOpen();
  });

  it('сервер ответил не по форме (страница ошибки прокси) — «нет связи» не говорится: названы код и то, что ссылка не получена', async () => {
    networkWhereShare(async () => new Response('<html><body>502 Bad Gateway</body></html>', { status: 502 }));
    await press();
    await waitFor(() => expect(document.body.textContent).toContain('Сервер ответил непонятно (код 502) — ссылка не получена'));
    expect(document.body.textContent).not.toContain('Нет связи');
    stillOpen();
  });

  it('сервер ответил «успех», а ссылки в ответе нет или она не того вида — пункт готовым не отмечается', async () => {
    for (const data of [
      undefined, null, {},
      { path: 'https://чужой.сайт/x', expiresAt: '2026-09-16T06:00:00.000Z' },
      { path: LINK_PATH },
      { path: LINK_PATH, expiresAt: 'когда-нибудь' },
    ]) {
      networkWhereShare(async () => new Response(JSON.stringify({ success: true, data }), { status: 200 }));
      await press();
      await waitFor(() => expect(document.body.textContent, JSON.stringify(data)).toContain('Сервер ответил непонятно (код 200)'));
      stillOpen();
      expect(document.body.textContent).not.toContain('чужой.сайт');
      cleanup();
    }
  });

  it('сервер отказал без слов — назван код, а не «нет связи»', async () => {
    networkWhereShare(async () => new Response(JSON.stringify({ success: false }), { status: 500 }));
    await press();
    await waitFor(() => expect(document.body.textContent).toContain('Не удалось создать ссылку (код 500)'));
    expect(document.body.textContent).not.toContain('Нет связи');
    stillOpen();
  });
});
