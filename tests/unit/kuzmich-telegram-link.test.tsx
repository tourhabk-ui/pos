/**
 * На /kuzmich ссылки на ботов видны человеку, не только в JSON-LD шапки.
 * С 28.11 (слово владельца) это знаки Telegram и MAX под заголовком
 * страницы (KuzmichIntro), а не текстовая ссылка над чатом.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';

vi.mock('next/image', () => ({
  default: (props: { alt?: string }) => <span role="img" aria-label={props.alt ?? ''} />,
}));

import KuzmichClient from '@/app/kuzmich/_KuzmichClient';
import { KuzmichIntro } from '@/components/kuzmich/KuzmichAbout';
import { KUZMICH_MAX_URL, KUZMICH_TELEGRAM_URL } from '@/components/shared/KuzmichActions';

afterEach(() => {
  cleanup();
});

describe('/kuzmich', () => {
  it('показывает ссылки на ботов Telegram и MAX', () => {
    render(<KuzmichIntro />);
    const telegram = screen.getByRole('link', { name: 'Telegram' });
    const max = screen.getByRole('link', { name: 'MAX' });
    expect(telegram.getAttribute('href')).toBe(KUZMICH_TELEGRAM_URL);
    expect(max.getAttribute('href')).toBe(KUZMICH_MAX_URL);
  });

  // Слово владельца 28.11: «под чатом оставь только строку "Предпочитаете
  // живое общение? Оставьте заявку"». Хвост «— менеджер перезвонит в течение
  // часа» снят 30.11 (#3955): срок ответа код не держит.
  it('под чатом — одна строка про заявку, единственная ссылка в ней — /request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { messages: [] } }))));
    Element.prototype.scrollIntoView = () => {};
    const { container } = render(<KuzmichClient />);
    const section = container.querySelector('section[aria-label="Чат с Кузьмичем"]') as HTMLElement;
    const line = section.lastElementChild as HTMLElement;
    expect(line.tagName).toBe('P');
    expect(line.textContent?.replace(/\s+/g, ' ').trim())
      .toBe('Предпочитаете живое общение? Оставьте заявку.');
    expect([...line.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/request']);
  });

  it('Enter во время ответа не теряет следующее сообщение', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const calls: Array<{ message?: string; history?: Array<{ content: string }> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/ai/chat') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { message?: string; history?: Array<{ content: string }> };
        calls.push(body);
        if (calls.length === 1) await gate;
        const answer = calls.length === 1 ? 'Туры на вулканы.' : '180 000 ₽';
        return new Response(JSON.stringify({ data: { answer } }));
      }
      return new Response(JSON.stringify({ data: { messages: [] } }));
    }));
    Element.prototype.scrollIntoView = () => {};
    render(<KuzmichClient />);
    const input = await screen.findByPlaceholderText(/Спросите про тур/);
    fireEvent.change(input, { target: { value: 'туры на вулканы' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('туры на вулканы');
    fireEvent.change(input, { target: { value: 'Сколько стоит?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('Сообщение уйдёт, когда Кузьмич допишет ответ.')).toBeTruthy();
    release();
    await screen.findByText('180 000 ₽');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.message).toBe('Сколько стоит?');
    expect(calls[1]?.history?.map((h) => h.content)).toContain('Туры на вулканы.');
  });

  it('два Enter во время ответа — оба вопроса видны и уходят, второй не затирает первый', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const calls: Array<{ message?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/ai/chat') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { message?: string };
        calls.push(body);
        if (calls.length === 1) await gate;
        const answer = calls.length === 1 ? 'Туры на вулканы.' : 'В июле 190 000 ₽';
        return new Response(JSON.stringify({ data: { answer } }));
      }
      return new Response(JSON.stringify({ data: { messages: [] } }));
    }));
    Element.prototype.scrollIntoView = () => {};
    render(<KuzmichClient />);
    const input = await screen.findByPlaceholderText(/Спросите про тур/);
    fireEvent.change(input, { target: { value: 'туры на вулканы' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('туры на вулканы');
    fireEvent.change(input, { target: { value: 'Сколько стоит?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: 'а в июле?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const waiting = await screen.findByRole('list', { name: 'Ждут отправки' });
    expect(Array.from(waiting.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['Сколько стоит?', 'а в июле?']);
    expect(screen.getByText('Сообщения уйдут одним вопросом, когда Кузьмич допишет ответ.')).toBeTruthy();
    release();
    await screen.findByText('В июле 190 000 ₽');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.message).toBe('Сколько стоит?\nа в июле?');
    expect(screen.queryByRole('list', { name: 'Ждут отправки' })).toBeNull();
  });
});
