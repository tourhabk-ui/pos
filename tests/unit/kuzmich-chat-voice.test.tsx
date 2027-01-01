/**
 * Микрофон в чате Кузьмича (#5037): рендер страницы /kuzmich с подставным
 * распознаванием браузера. Сказанное встаёт в поле и само не уходит.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { voiceProblem } from '@/hooks/use-voice-input';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <img alt={p.alt} /> }));
vi.mock('@/lib/funnel/beacon', () => ({ funnelBeacon: () => {} }));
import KuzmichClient from '@/app/kuzmich/_KuzmichClient';

interface Rec { onresult?: ((e: unknown) => void) | null; onerror?: (e?: { error?: string }) => void; onend?: () => void }
let rec: Rec = {};
let posts = 0;
let online = true;

const withSpeech = () => Object.assign(window, {
  SpeechRecognition: class { start() { rec = this as Rec; } stop() {} },
});
const mic = () => screen.queryByRole('button', { name: 'Сказать вопрос голосом' });
const field = () => screen.getByPlaceholderText(/Спросите про тур|Говорите/) as HTMLInputElement;
const say = (text: string) => act(() => { rec.onresult?.({ results: [[{ transcript: text }]] }); });

beforeEach(() => {
  rec = {}; posts = 0; online = true;
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.stubGlobal('fetch', vi.fn((_: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts += 1;
    return Promise.resolve(new Response(JSON.stringify({ data: { messages: [], answer: 'Ветер 12 м/с.' } })));
  }));
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'SpeechRecognition');
});

describe('микрофон в чате Кузьмича', () => {
  it('браузер не распознаёт речь — кнопки нет', async () => {
    await act(async () => { render(<KuzmichClient />); });
    expect(field()).toBeTruthy();
    expect(mic()).toBeNull();
  });

  it('сказанное встаёт в поле, не отправляется само, уходит по кнопке', async () => {
    withSpeech();
    await act(async () => { render(<KuzmichClient />); });
    fireEvent.click(mic()!);
    expect(field().placeholder).toBe('Говорите…');
    expect(screen.getByRole('button', { name: 'Остановить запись' }).getAttribute('aria-pressed')).toBe('true');
    say('погода на Авачинском завтра');
    expect(field().value).toBe('погода на Авачинском завтра');
    expect(posts).toBe(0);
    // Слова в поле — место кнопки у текста.
    expect(mic()).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Отправить' })); });
    expect(posts).toBe(1);
  });

  it('пока шла запись, человек начал печатать — сказанное дописывается, набранное цело', async () => {
    withSpeech();
    await act(async () => { render(<KuzmichClient />); });
    fireEvent.click(mic()!);
    fireEvent.change(field(), { target: { value: 'Мутновский:' } });
    expect(screen.getByRole('button', { name: 'Остановить запись' })).toBeTruthy();
    say('какая погода');
    expect(field().value).toBe('Мутновский: какая погода');
  });

  it('не вышло — сказано почему; новая запись и текст строку убирают; остановил сам — молчим', async () => {
    withSpeech();
    await act(async () => { render(<KuzmichClient />); });
    fireEvent.click(mic()!);
    act(() => { rec.onerror?.({ error: 'not-allowed' }); });
    expect(screen.getByText(/Браузер не дал доступ к микрофону/)).toBeTruthy();
    fireEvent.click(mic()!);
    act(() => { rec.onend?.(); });
    expect(screen.queryByText(/Браузер не дал доступ/)).toBeNull();
    fireEvent.click(mic()!);
    act(() => { rec.onerror?.({ error: 'aborted' }); });
    expect(screen.queryByText(/Голос не распознан/)).toBeNull();
    fireEvent.click(mic()!);
    act(() => { rec.onerror?.(); });
    expect(screen.getByText(/Голос не распознан/)).toBeTruthy();
    fireEvent.change(field(), { target: { value: 'п' } });
    expect(screen.queryByText(/Голос не распознан/)).toBeNull();
  });

  it('вопрос ушёл во время записи — сказанное позже не становится черновиком', async () => {
    withSpeech();
    await act(async () => { render(<KuzmichClient />); });
    fireEvent.click(mic()!);
    fireEvent.change(field(), { target: { value: 'Погода?' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Отправить' })); });
    expect(posts).toBe(1);
    expect(rec.onresult).toBeNull();
    expect(field().value).toBe('');
    expect(field().placeholder).not.toBe('Говорите…');
  });

  it('причина стоит в самом поле ввода и после отправки не возвращается', async () => {
    withSpeech();
    await act(async () => { render(<KuzmichClient />); });
    fireEvent.click(mic()!);
    act(() => { rec.onerror?.({ error: 'network' }); });
    expect(screen.getByText(/нет связи с сервисом/).closest('[data-kuzmich-input]')).toBeTruthy();
    fireEvent.change(field(), { target: { value: 'Погода?' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Отправить' })); });
    expect(field().value).toBe('');
    expect(screen.queryByText(/нет связи с сервисом/)).toBeNull();
  });

  it('связи нет — кнопки нет, связь вернулась — есть', async () => {
    withSpeech();
    online = false;
    await act(async () => { render(<KuzmichClient />); });
    expect(mic()).toBeNull();
    online = true;
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(mic()).toBeTruthy();
  });

  it('у каждой названной браузером причины свои слова', () => {
    const codes = ['not-allowed', 'audio-capture', 'network', 'no-speech', undefined];
    expect(new Set(codes.map(voiceProblem)).size).toBe(codes.length);
  });
});
