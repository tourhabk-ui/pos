/**
 * После consent_required кнопка MAX не держит «подтвердите вход / нажмите Старт»:
 * пока ждут галочку — «Отметьте согласие, вход продолжится»; опрос не обрывается,
 * после галочки возвращается обычный текст ожидания (07.12, замечание Эскиза).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import MaxLoginButton from '@/app/auth/login/_MaxLoginButton';

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

const START = {
  success: true,
  nonce: 'n'.repeat(24),
  deepLink: 'https://max.ru/id4101147649_bot?start=login-n',
  expiresIn: 300,
};

describe('кнопка MAX: текст после просьбы о согласии', () => {
  const fetchMock = vi.fn();
  const open = vi.fn();
  const onAuth = vi.fn();
  const onError = vi.fn();
  const onConsentRequired = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    open.mockReset();
    onAuth.mockReset();
    onError.mockReset();
    onConsentRequired.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('open', open);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function startLogin() {
    fetchMock.mockResolvedValueOnce(json(200, START));
    render(
      <MaxLoginButton onAuth={onAuth} onError={onError} consent={false} onConsentRequired={onConsentRequired} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /войти через max/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/auth/max/start', { method: 'POST' }));
    expect(screen.getByRole('button').textContent).toContain('Подтвердите вход в MAX');
    expect(screen.getByText(/нажмите «Старт»/)).toBeTruthy();
  }

  it('consent_required: кнопка просит отметить согласие, опрос не обрывается, «Старт» скрыт', async () => {
    await startLogin();
    fetchMock.mockResolvedValue(json(200, { success: false, status: 'consent_required', error: 'Чтобы создать аккаунт, отметьте согласие на обработку персональных данных.' }));
    await act(async () => { vi.advanceTimersByTime(2500); });
    await waitFor(() => expect(onConsentRequired).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button').textContent).toContain('Отметьте согласие, вход продолжится');
    expect(screen.queryByText(/Подтвердите вход в MAX/)).toBeNull();
    expect(screen.queryByText(/нажмите «Старт»/)).toBeNull();

    // Второй опрос всё ещё идёт (сессия не гасится, кнопка ждёт галочку).
    const polls = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/auth/max/status'));
    expect(polls.length).toBeGreaterThanOrEqual(1);
    expect(String(polls[0][0])).not.toContain('pd_consent=1');
    await act(async () => { vi.advanceTimersByTime(2500); });
    const polls2 = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/auth/max/status'));
    expect(polls2.length).toBeGreaterThan(polls.length);
    expect(onConsentRequired).toHaveBeenCalledTimes(1);
  });

  it('после галочки возвращается обычное ожидание, опрос уже с pd_consent=1', async () => {
    fetchMock.mockResolvedValueOnce(json(200, START));
    const view = render(
      <MaxLoginButton onAuth={onAuth} onError={onError} consent={false} onConsentRequired={onConsentRequired} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /войти через max/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/auth/max/start', { method: 'POST' }));
    fetchMock.mockResolvedValue(json(200, { success: false, status: 'consent_required', error: 'нужно согласие' }));
    await act(async () => { vi.advanceTimersByTime(2500); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('Отметьте согласие, вход продолжится'));

    view.rerender(
      <MaxLoginButton onAuth={onAuth} onError={onError} consent={true} onConsentRequired={onConsentRequired} />,
    );
    expect(screen.getByRole('button').textContent).toContain('Подтвердите вход в MAX');
    expect(screen.getByText(/нажмите «Старт»/)).toBeTruthy();
    expect(screen.queryByText(/Отметьте согласие/)).toBeNull();

    await act(async () => { vi.advanceTimersByTime(2500); });
    const withConsent = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes('/api/auth/max/status') && u.includes('pd_consent=1'));
    expect(withConsent.length).toBeGreaterThanOrEqual(1);
  });
});
