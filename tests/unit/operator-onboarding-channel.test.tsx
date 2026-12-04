/**
 * #3958: шаг онбординга «Куда присылать заявки».
 *
 * Судит рендером: шаг есть в онбординге; без канала — код привязки (MAX
 * первым и основной кнопкой) и явная строка «заявки к вам не дойдут»;
 * закончить без канала можно, но кнопка так и названа; после привязки и
 * проверки строка уходит.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

import OnboardingClient, { NO_CHANNEL_NOTE, StepChannel } from '@/app/hub/operator/onboarding/_OnboardingClient';

let channel: 'connected' | 'not_connected' | 'unknown' = 'not_connected';
const fetchMock = vi.fn(async (url: string) => {
  if (url === '/api/hub/operator/messenger-code') {
    return { ok: true, json: async () => ({ success: true, code: '123456', telegramUrl: 'https://t.me/bot?start=123456', maxUrl: 'https://max.ru/bot?start=123456', telegramQr: null, maxQr: null }) };
  }
  if (url === '/api/hub/operator/profile') {
    return { ok: true, json: async () => ({ success: true, data: {
      id: 'p-1', company_name: 'Оператор', category: 'operator', description: null, short_description: null,
      profile_status: 'none', onboarding_completed: false, contacts: null, payout_method: null, payout_verified: false,
      telegram_notifications: { status: channel },
    } }) };
  }
  throw new Error(`неожиданный адрес ${url}`);
});

beforeEach(() => {
  channel = 'not_connected';
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('шаг «Куда присылать заявки»', () => {
  it('в онбординге второй шаг — «Куда присылать заявки»', async () => {
    render(<OnboardingClient />);
    expect(await screen.findByText('Куда присылать заявки')).toBeTruthy();
  });

  it('без канала: код, MAX первым и основной кнопкой, строка о недоставке, «Завершить без канала»', async () => {
    const onNext = vi.fn();
    render(<StepChannel initialStatus="not_connected" finalStep onNext={onNext} />);
    expect(await screen.findByText('/start 123456')).toBeTruthy();
    expect(screen.getByText(NO_CHANNEL_NOTE)).toBeTruthy();
    const links = screen.getAllByRole('link').map((a) => [a.textContent?.trim(), a.className.includes('ds-btn-primary')]);
    expect(links).toEqual([['Открыть MAX', true], ['Открыть Telegram', false]]);
    const finish = screen.getByRole('button', { name: /Завершить без канала/ });
    fireEvent.click(finish);
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1));
  });

  it('привязал и проверил — строка о недоставке уходит, кнопка «Завершить настройку»', async () => {
    render(<StepChannel initialStatus="not_connected" finalStep onNext={vi.fn()} />);
    await screen.findByText('/start 123456');
    channel = 'connected';
    fireEvent.click(screen.getByRole('button', { name: /Я отправил код — проверить/ }));
    expect(await screen.findByRole('button', { name: /Завершить настройку/ })).toBeTruthy();
    expect(screen.queryByText(NO_CHANNEL_NOTE)).toBeNull();
  });

  it('канал уже привязан — кода не просим, строки нет; не последний шаг — «Продолжить»', async () => {
    render(<StepChannel initialStatus="connected" finalStep={false} onNext={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Продолжить/ })).toBeTruthy();
    expect(screen.queryByText(NO_CHANNEL_NOTE)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('статус не прочитался — «не знаю», не «привязан»: строка о недоставке видна', async () => {
    render(<StepChannel initialStatus="unknown" finalStep onNext={vi.fn()} />);
    expect(screen.getByText(NO_CHANNEL_NOTE)).toBeTruthy();
    expect(screen.getByText('Статус неизвестен — не удалось проверить')).toBeTruthy();
  });
});
