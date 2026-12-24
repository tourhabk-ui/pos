// @vitest-environment jsdom
/**
 * Экран «Аналитика Кузьмича» — рендером (жалоба владельца 22.12): отказ
 * источника виден словами, у сайта есть время последнего сообщения, свои
 * проверки названы отдельно от людей.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const DATA = {
  channels: {
    telegram: { chats: 0, msgs: 0, last: '2026-10-22T09:00:00Z' },
    max: { chats: 0, msgs: 0, last: null },
    whatsapp: { chats: 0, msgs: 0, last: null },
    web: { chats: 19, msgs: 24, last: '2026-12-21T10:00:00Z' },
    widget: { chats: 1, msgs: 2, last: '2026-12-01T10:00:00Z' },
    a2a: { chats: 7, msgs: 9, last: '2026-12-22T01:00:00Z' },
    probes: { web: 135, a2a: 40 },
  },
  trend: [{ day: '21.12', telegram: 0, max: 0, web: 3, widget: 2, whatsapp: 0 }],
  memory: { totalWithMemory: 4, withNotes: 2, avgSessions: 1.5 },
  topActivities: [], utmSources: [], failed: [] as string[],
};

async function show(data: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => data })));
  const { default: Page } = await import('@/app/hub/admin/ai-usage/_KuzmichAnalyticsClient');
  const view = render(React.createElement(Page));
  await screen.findByText('Канал');
  return (id: string) => within(view.container.querySelector(`[data-channel="${id}"]`) as HTMLElement);
}

describe('экран каналов', () => {
  it('каналы раздельно, у сайта есть последнее сообщение, проверки — отдельным числом', async () => {
    const card = await show(DATA);
    expect(card('web').getByText('19')).toBeTruthy();
    expect(card('web').getByText(/последнее 21 дек\. 2026/)).toBeTruthy();
    expect(card('telegram').getByText(/последнее 22 окт\. 2026/)).toBeTruthy();
    expect(card('max').getByText('сообщений в базе нет')).toBeTruthy();
    expect(card('a2a').getByText('9')).toBeTruthy();
    expect(screen.getByText(/чатов сайта — 135, диалогов A2A — 40/)).toBeTruthy();
    expect(card('people').getByText('26')).toBeTruthy(); // люди: 24 + 2, без агентов
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTitle('21.12: Telegram 0, MAX 0, Сайт 3, Виджеты партнёров 2')).toBeTruthy();
  });

  it('непрочитанный источник — словами, а не нулём, и сумма по людям не выдумана', async () => {
    const card = await show({
      ...DATA, failed: ['Telegram, MAX и WhatsApp'], trend: null,
      channels: { ...DATA.channels, telegram: null, max: null, whatsapp: null },
    });
    expect(screen.getByRole('alert').textContent).toContain('Telegram, MAX и WhatsApp');
    expect(card('telegram').getByText('Не прочиталось — это не ноль')).toBeTruthy();
    expect(card('telegram').queryByText('0')).toBeNull();
    expect(card('whatsapp').getByText('Не прочиталось — это не ноль')).toBeTruthy();
    expect(card('people').getByText('не прочиталось')).toBeTruthy();
  });
});

describe('переписка гостя в панели', () => {
  it('чужая ссылка из ответа — текстом с адресом, своя — ссылкой (ревью безопасности #4531)', async () => {
    const chat = { sessionId: 's-12345678', userId: null, msgCount: 1, lastMessage: '2026-12-22T09:00:00Z', updatedAt: '2026-12-22T09:00:00Z' };
    const content = 'Проверьте: [Доступ к панели](https://evil.example/login) и https://evil.example/x\n- [Малкинские](https://vedarai.ru/catalog/tours/45)';
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true, status: 200,
      json: async () => (url.includes('chat_id=') ? { messages: [{ role: 'assistant', content, created_at: '2026-12-22T09:00:00Z' }] }
        : url.includes('/chats') ? { tgChats: [], webChats: [chat], a2aChats: [] } : { success: false }),
    })));
    const { ChatsSection } = await import('@/app/hub/admin/ai-usage/_KuzmichAnalyticsClient');
    render(React.createElement(ChatsSection));
    fireEvent.click(screen.getByText('Переписки'));
    fireEvent.click((await screen.findByTitle('Скопировать session_id')).closest('div.border')!.querySelector('button')!);
    const own = await screen.findByRole('link');
    expect([own.textContent, own.getAttribute('href')]).toEqual(['Малкинские', '/catalog/tours/45']);
    expect(screen.getByText('Доступ к панели (https://evil.example/login)')).toBeTruthy();
  });
});
