/**
 * Даты и число людей из формы «Связаться» доходят до того, кто отвечает
 * человеку, а неподтверждённый контакт виден в списке администратора (22.12).
 *
 * До этого дня форма писала `desired_dates` и `trip_group_size` в
 * `source_data`, и не читал их никто: ни экран, ни сообщение. Судится весь
 * путь: форма отправляет — экран и сообщения показывают то, что отправлено.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock('@/lib/notifications/pd-alert', () => ({ sendPdAlert: h.alert }));
vi.mock('@/lib/database', () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) }));

import ContactClient from '@/app/contact/_ContactClient';
import { LeadsClient } from '@/app/hub/admin/leads/_LeadsClient';
import { LeadTripFacts } from '@/components/requests/LeadTripFacts';
import { operatorQueueNotice } from '@/lib/leads/followup-notice';
import { notifyAdminNewLead } from '@/lib/notifications/telegram-channel';
import { takeLeadDraft } from '@/lib/leads/lead-draft';
import { tripFactsOf, tripRequestLines } from '@/lib/planner/trip-request-lines';

const SD = { source: 'website', interests: ['bears'], desired_dates: 'середина июля', trip_group_size: 4 };
const LEAD = {
  id: 'l-1', name: 'Анна', phone: '+79140000000', comment: null, route_title: null, source_url: null, source_data: SD,
  status: 'new', notes: null, ai_score: null, ai_summary: null,
  created_at: '2026-12-22T00:00:00Z', updated_at: '2026-12-22T00:00:00Z',
};

function stubLeads(over: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ leads: [{ ...LEAD, ...over }], total: 1 }) }) as Response));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.alert.mockReset().mockResolvedValue({ delivered: true, channel: 'max', reason: 'ok' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('форма «Связаться»', () => {
  it('отправляет даты и группу; без входа они ждут в черновике вместе с интересами', async () => {
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
      if (init?.body) sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return { ok: false, status: 401, json: async () => ({}) } as Response;
    }));
    const { container } = render(<ContactClient />);
    fireEvent.change(container.querySelector('input[type="tel"]')!, { target: { value: '+79141234567' } });
    fireEvent.change(container.querySelector('input[autocomplete="name"], input[type="text"]')!, { target: { value: 'Анна' } });
    fireEvent.click(screen.getByRole('button', { name: 'Рыбалка' }));
    fireEvent.change(screen.getByPlaceholderText(/^Июль/), { target: { value: 'середина июля' } });
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '4' } });
    fireEvent.click(container.querySelector('input[type="checkbox"]')!);
    fireEvent.submit(container.querySelector('form')!);

    await waitFor(() => expect(sent.length).toBe(1));
    expect(tripRequestLines(tripFactsOf(sent[0]!.source_data))).toEqual([
      'Даты со слов туриста: середина июля', 'Группа: 4 чел.',
    ]);
    await waitFor(() => expect(sessionStorage.length).toBe(1));
    expect(takeLeadDraft('contact')).toMatchObject({ dates: 'середина июля', groupSize: '4', interests: 'fishing' });
  });
});

describe('кто отвечает человеку, видит даты и группу', () => {
  it('карточка заявки у компании', () => {
    render(<LeadTripFacts sourceData={SD} />);
    expect(screen.getByText('Даты со слов туриста: середина июля')).toBeTruthy();
    expect(screen.getByText('Группа: 4 чел.')).toBeTruthy();
  });

  it('сообщение компании из очереди: телефон, вписанный в даты, скрыт', () => {
    const text = operatorQueueNotice({ ...LEAD, source_data: { ...SD, desired_dates: 'июль, звоните +7 914 123-45-67' } } as never);
    expect(text).toContain('Даты со слов туриста: июль');
    expect(text).toContain('Группа: 4 чел.');
    expect(text.replace(/\D/g, '')).not.toContain('9141234567');
  });

  it('уведомление менеджеру: даты — в MAX, в заглушке Telegram их нет', async () => {
    await notifyAdminNewLead({ id: 'l-1', name: 'Анна', phone: '+79140000000', sourceData: SD });
    const sent = h.alert.mock.calls[0]![0] as { text: string; stub: string };
    expect(sent.text).toContain('середина июля');
    expect(sent.text).toContain('4 чел.');
    expect(sent.text).toContain('медвед');
    expect(sent.stub).not.toContain('середина июля');
    expect(sent.stub).toContain('4 чел.');
  });

  it('не число и пустая строка фактами не становятся', () => {
    expect(tripRequestLines(tripFactsOf({ desired_dates: '  ', trip_group_size: '+79141234567' }))).toEqual([]);
    expect(tripRequestLines(tripFactsOf({ trip_group_size: 0 }))).toEqual([]);
  });
});

describe('список администратора', () => {
  it('неподтверждённый контакт помечен, даты и группа видны в раскрытой карточке', async () => {
    stubLeads({ awaiting_contact: true });
    render(<LeadsClient />);
    expect((await screen.findByTestId('lead-awaiting-contact')).textContent).toBe('Контакт не подтверждён');
    fireEvent.click(screen.getByText('Анна'));
    expect(screen.getByText(/Компаниям заявка не уходит/)).toBeTruthy();
    expect(screen.getByText('Даты со слов туриста: середина июля')).toBeTruthy();
    expect(screen.getByText('Группа: 4 чел.')).toBeTruthy();
  });

  it('подтверждённый — без отметки', async () => {
    stubLeads({ awaiting_contact: false });
    render(<LeadsClient />);
    await screen.findByText('Анна');
    expect(screen.queryByTestId('lead-awaiting-contact')).toBeNull();
  });
});
