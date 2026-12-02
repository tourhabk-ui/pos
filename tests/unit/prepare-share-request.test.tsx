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

const ROUTE_ID = '11111111-2222-4333-8444-555555555555';
const ORIGINAL_TZ = process.env.TZ;

interface Posted { routeId: string; routeVersion: number; returnBy: string | null; answers: unknown; snapshot: Record<string, unknown> }

function network(): Posted[] {
  const posted: Posted[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
    const path = String(url);
    if (path === '/api/preparation/share') {
      posted.push(JSON.parse(String(init?.body)) as Posted);
      return new Response(JSON.stringify({ success: true, data: { path: '/briefing/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', expiresAt: '2026-09-16T06:00:00.000Z' } }), { status: 200 });
    }
    if (path === `/api/routes/${ROUTE_ID}`) {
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
    throw new Error(`тест не ждал запроса: ${path}`);
  }));
  return posted;
}

beforeEach(() => { localStorage.clear(); });

afterEach(() => {
  cleanup();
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
});
