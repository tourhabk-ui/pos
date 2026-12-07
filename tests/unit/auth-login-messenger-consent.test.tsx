/**
 * /auth/login: согласие на ПД для нового аккаунта через Telegram / MAX —
 * отдельная галочка, по умолчанию не отмечена (07.12, зона auth-doors).
 *
 * Сторож на настоящем DOM: текст «создаётся автоматически» ушёл, галочка не
 * отмечена, ссылка ведёт на /legal/privacy, формулировка — та же, что у
 * регистрации по почте, а запрос Telegram несёт СОСТОЯНИЕ галочки, не литерал.
 * Без сети: fetch подменён, виджеты Telegram и MAX — заглушки.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ signIn: vi.fn(), completeMfaSignIn: vi.fn() }),
  MfaRequiredError: class MfaRequiredError extends Error {
    mfaPendingToken = 'tok';
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const TG_USER = { id: 940_001, first_name: 'Гость', auth_date: 1_800_000_000, hash: 'h'.repeat(64) };
vi.mock('@/app/auth/login/_TelegramLoginButton', () => ({
  default: ({ onAuth }: { onAuth: (u: typeof TG_USER) => void }) =>
    React.createElement('button', { type: 'button', 'data-testid': 'tg', onClick: () => onAuth(TG_USER) }, 'tg'),
}));
const maxProps: { current: { consent?: boolean; onConsentRequired?: (m: string) => void } } = { current: {} };
vi.mock('@/app/auth/login/_MaxLoginButton', () => ({
  default: (p: { consent?: boolean; onConsentRequired?: (m: string) => void }) => {
    maxProps.current = p;
    return React.createElement('div', { 'data-testid': 'max' });
  },
}));

import AuthPageClient from '@/app/auth/login/_AuthPageClient';

const fetchMock = vi.fn();
const assign = vi.fn();
const ROOT = process.cwd();

beforeEach(() => {
  fetchMock.mockReset();
  assign.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(window, 'location', { configurable: true, value: { search: '', assign, href: 'https://vedarai.ru/auth/login' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const checkbox = () => screen.getByTestId('messenger-pd-consent') as HTMLInputElement;
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

describe('/auth/login: галочка согласия у входа через мессенджер', () => {
  it('галочка не отмечена по умолчанию; «автоматически» не обещано', () => {
    render(<AuthPageClient />);
    expect(checkbox().checked).toBe(false);
    expect(document.body.textContent).not.toMatch(/создаётся автоматически/);
    expect(document.body.textContent).toContain('Аккаунт создаётся после вашего согласия');
  });

  it('формулировка — как у регистрации по почте; ссылка на политику', () => {
    render(<AuthPageClient />);
    const label = checkbox().closest('label')!;
    expect(label.textContent?.replace(/\s+/g, ' ').trim())
      .toBe('Даю согласие на обработку персональных данных в соответствии с 152-ФЗ');
    const link = label.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/legal/privacy');
    // Строка у регистрации по почте — та же (копия, а не новый юридический текст).
    const src = readFileSync(join(ROOT, 'app/auth/login/_AuthPageClient.tsx'), 'utf8');
    expect(src.match(/Даю согласие на\{' '\}/g)).toHaveLength(2);
    expect(src.match(/в соответствии с 152-ФЗ/g)).toHaveLength(2);
  });

  it('строка с галочкой не ниже 44 px', () => {
    render(<AuthPageClient />);
    expect(checkbox().closest('label')!.className).toMatch(/min-h-\[44px\]/);
  });

  it('галочка связана с подписью через id и htmlFor', () => {
    render(<AuthPageClient />);
    const box = checkbox();
    expect(box.id).toBe('messenger-pd-consent');
    expect(box.closest('label')!.getAttribute('for')).toBe('messenger-pd-consent');
    expect(box.getAttribute('aria-invalid')).toBeNull();
    expect(box.getAttribute('aria-describedby')).toBeNull();
  });

  it('ссылка на политику: площадь нажатия ≥44 px, размер текста не меняется', () => {
    render(<AuthPageClient />);
    const link = checkbox().closest('label')!.querySelector('a')!;
    expect(link.className).toMatch(/min-h-\[44px\]/);
    expect(link.className).toMatch(/-my-3/);
    expect(link.className).toMatch(/text-\[var\(--ocean\)\]/);
    expect(link.className).not.toMatch(/text-(sm|base|lg|xl)/);
  });

  it('галочка доходит до MAX-кнопки состоянием', () => {
    render(<AuthPageClient />);
    expect(maxProps.current.consent).toBe(false);
    fireEvent.click(checkbox());
    expect(maxProps.current.consent).toBe(true);
  });

  it('Telegram без галочки: запрос без pd_consent, сервер просит согласие, вход не происходит', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { success: false, code: 'consent_required', error: 'Чтобы создать аккаунт, отметьте согласие на обработку персональных данных.' }));
    render(<AuthPageClient />);
    fireEvent.click(screen.getByTestId('tg'));
    const alert = await screen.findByTestId('messenger-pd-consent-error');
    expect(alert.textContent).toMatch(/отметьте согласие/);
    expect(alert.id).toBe('messenger-pd-consent-error');
    expect(alert.getAttribute('role')).toBe('alert');
    // Красный зарезервирован за МЧС и закрытиями: плашка — warning, текст обычный.
    expect(alert.className).toMatch(/color-mix\(in_srgb,var\(--warning\)_10%,transparent\)/);
    expect(alert.className).toMatch(/border-\[var\(--warning\)\]/);
    expect(alert.className).toMatch(/text-\[var\(--text-primary\)\]/);
    expect(alert.className).not.toMatch(/--danger/);
    expect(alert.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(checkbox().getAttribute('aria-invalid')).toBe('true');
    expect(checkbox().getAttribute('aria-describedby')).toBe('messenger-pd-consent-error');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body).toEqual(TG_USER);
    expect(body).not.toHaveProperty('pd_consent');
    expect(assign).not.toHaveBeenCalled();
  });

  it('после галочки вход Telegram продолжается с pd_consent: true без нового окна Telegram', async () => {
    fetchMock
      .mockResolvedValueOnce(json(403, { success: false, code: 'consent_required', error: 'нужно согласие' }))
      .mockResolvedValueOnce(json(200, { success: true, data: { id: 'u1', email: 'e', name: 'Гость', role: 'tourist', token: 't' } }));
    render(<AuthPageClient />);
    fireEvent.click(screen.getByTestId('tg'));
    await screen.findByTestId('messenger-pd-consent-error');
    fireEvent.click(checkbox());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({ ...TG_USER, pd_consent: true });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/hub/tourist'));
    expect(screen.queryByTestId('messenger-pd-consent-error')).toBeNull();
    expect(checkbox().getAttribute('aria-invalid')).toBeNull();
    expect(checkbox().getAttribute('aria-describedby')).toBeNull();
  });

  it('Telegram с отмеченной галочкой сразу шлёт pd_consent: true', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { success: true, data: { id: 'u1', email: 'e', name: 'Гость', role: 'tourist', token: 't' } }));
    render(<AuthPageClient />);
    fireEvent.click(checkbox());
    fireEvent.click(screen.getByTestId('tg'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ ...TG_USER, pd_consent: true });
  });

  it('просьба MAX о согласии показывается у галочки', async () => {
    render(<AuthPageClient />);
    React.act(() => maxProps.current.onConsentRequired?.('Чтобы создать аккаунт, отметьте согласие на обработку персональных данных.'));
    const alert = await screen.findByTestId('messenger-pd-consent-error');
    expect(alert.textContent).toMatch(/отметьте согласие/);
    expect(alert.id).toBe('messenger-pd-consent-error');
    expect(alert.className).not.toMatch(/--danger/);
    expect(checkbox().getAttribute('aria-invalid')).toBe('true');
    expect(checkbox().getAttribute('aria-describedby')).toBe('messenger-pd-consent-error');
  });
});

describe('_MaxLoginButton: опрос несёт состояние галочки', () => {
  it('pd_consent=1 уходит только при отмеченной галочке; consent_required не обрывает опрос', () => {
    const src = readFileSync(join(ROOT, 'app/auth/login/_MaxLoginButton.tsx'), 'utf8');
    expect(src).toContain("consentRef.current ? '&pd_consent=1' : ''");
    const branch = src.slice(src.indexOf("'consent_required'"), src.indexOf("result.status === 'expired'"));
    expect(branch).not.toMatch(/stop\(\)/);
    expect(branch).toMatch(/onConsentRequired/);
  });
});
