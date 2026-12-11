/**
 * Форма заявки без входа — просьба войти вместо полей (слово владельца 11.12:
 * «человек без регистрации не может запрашивать лид потому что возможен
 * спам», «на всех страницах»).
 *
 * Судится рендером: проверка сессии подложена (lib/auth/session-state), форма
 * настоящая. Не вошёл — спокойная просьба с кнопками «Войти» и
 * «Зарегистрироваться», ссылки возвращают на эту же страницу; полей имени и
 * телефона нет. Вошёл — форма. Не смогли проверить — «не смогли проверить
 * вход», а не «вы не вошли» (§4.0). Дверь ответила 401 — форма сменяется
 * просьбой войти.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { session } = vi.hoisted(() => ({ session: { v: false as boolean | null } }));
vi.mock('@/lib/auth/session-state', () => ({
  sessionState: vi.fn(async () => session.v),
  resetSessionState: vi.fn(),
}));

import ContactClient from '@/app/contact/_ContactClient';
import LeadModal from '@/components/routes/LeadModal';
import { LeadSignInGate } from '@/components/leads/LeadSignInGate';
import { LEAD_SIGN_IN_CODE, LEAD_SIGN_IN_ERROR } from '@/lib/leads/sign-in-gate';

beforeEach(() => {
  session.v = false;
  window.history.pushState({}, '', '/contact?from=menu');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('страница /contact', () => {
  it('не вошёл — просьба войти с возвратом сюда же; полей заявки нет', async () => {
    render(<ContactClient />);
    expect(await screen.findByText('Заявку можно оставить после входа')).toBeTruthy();
    expect(screen.getByText(/защищаем операторов и вас от спама/)).toBeTruthy();
    const login = screen.getByRole('link', { name: 'Войти' });
    expect(login.getAttribute('href')).toBe('/auth/login?next=%2Fcontact%3Ffrom%3Dmenu');
    expect(login.getAttribute('target')).toBeNull();
    expect(screen.getByRole('link', { name: 'Зарегистрироваться' }).getAttribute('href'))
      .toBe('/auth/login?mode=register&next=%2Fcontact%3Ffrom%3Dmenu');
    expect(screen.queryByPlaceholderText('Иван Иванов')).toBeNull();
    // Заголовок страницы и ссылка на главную на месте — просьба стоит только вместо полей.
    expect(screen.getByRole('heading', { level: 1, name: 'Оставить заявку' })).toBeTruthy();
  });

  it('вошёл — форма заявки', async () => {
    session.v = true;
    render(<ContactClient />);
    expect(await screen.findByPlaceholderText('Иван Иванов')).toBeTruthy();
    expect(screen.queryByText('Заявку можно оставить после входа')).toBeNull();
  });

  it('не смогли проверить вход — так и сказано, кнопки входа нет', async () => {
    session.v = null;
    render(<ContactClient />);
    expect(await screen.findByText('Не смогли проверить вход')).toBeTruthy();
    expect(screen.getByText(/Это не значит, что вы не вошли/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Войти' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Обновить' })).toBeTruthy();
  });

  it('сессия кончилась до отправки: дверь ответила 401 — вместо формы просьба войти', async () => {
    session.v = true;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ success: false, error: LEAD_SIGN_IN_ERROR, code: LEAD_SIGN_IN_CODE }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    )));
    render(<ContactClient />);
    fireEvent.change(await screen.findByPlaceholderText('Иван Иванов'), { target: { value: 'Иван Иванов' } });
    fireEvent.change(screen.getByPlaceholderText('+7 900 000 00 00'), { target: { value: '+79001234567' } });
    fireEvent.click(document.getElementById('pd-consent-contact') as HTMLInputElement);
    fireEvent.click(screen.getByRole('button', { name: /Отправить заявку/ }));
    await waitFor(() => expect(screen.getByText('Заявку можно оставить после входа')).toBeTruthy());
    expect(screen.queryByPlaceholderText('Иван Иванов')).toBeNull();
  });
});

describe('модалка заявки с маршрута', () => {
  it('не вошёл — просьба войти вместо полей, без обещания «без регистрации»', async () => {
    window.history.pushState({}, '', '/routes/avacha');
    render(<LeadModal open onClose={() => {}} routeTitle="Авачинский вулкан" />);
    expect(await screen.findByText('Заявку можно оставить после входа')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Войти' }).getAttribute('href')).toBe('/auth/login?next=%2Froutes%2Favacha');
    expect(screen.queryByLabelText(/Ваше имя/)).toBeNull();
    expect(screen.queryByText(/без регистрации/)).toBeNull();
  });
});

describe('LeadSignInGate', () => {
  it('окно виджета и сайт партнёра: вход на Ведаре в новой вкладке с возвратом к форме компании', () => {
    render(<LeadSignInGate state="sign_in" base="https://vedarai.ru" returnPath="/widget/lead-form/kam" newTab />);
    const login = screen.getByRole('link', { name: 'Войти' });
    expect(login.getAttribute('href')).toBe('https://vedarai.ru/auth/login?next=%2Fwidget%2Flead-form%2Fkam');
    expect(login.getAttribute('target')).toBe('_blank');
    expect(login.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('вошёл — ничего не рисует; пока проверяем — короткое «Проверяем вход…»', () => {
    const { container, rerender } = render(<LeadSignInGate state="signed_in" />);
    expect(container.textContent).toBe('');
    rerender(<LeadSignInGate state="checking" />);
    expect(screen.getByRole('status').textContent).toBe('Проверяем вход…');
  });
});
