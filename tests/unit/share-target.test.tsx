/**
 * «Поделиться в Ведар» (#5023): пост из другого приложения становится
 * вопросом Кузьмичу. Судится разбор присланного, страница /share и чат.
 */
import React from 'react';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readShared, SHARED_POST_MAX, sharedPostWaiting, takeSharedPost } from '@/lib/kuzmich/shared-post';
import { shouldTrackPath } from '@/lib/analytics/metrika';
import SharedPost from '@/app/share/_SharedPost';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <img alt={p.alt} /> }));
import KuzmichClient from '@/app/kuzmich/_KuzmichClient';

const read = (q: Record<string, string>) => readShared(new URLSearchParams(q));
const went: string[] = [];
const realLocation = window.location;

/** Адрес страницы; переход документом записывается, а не выполняется. */
function at(path: string) {
  window.history.replaceState(null, '', path);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { get search() { return realLocation.search; }, get href() { return realLocation.href; }, get pathname() { return realLocation.pathname; }, origin: realLocation.origin, replace: (u: string) => { went.push(u); } },
  });
}
beforeEach(() => { went.length = 0; window.sessionStorage.clear(); });
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
});

describe('манифест', () => {
  it('share_target ведёт на существующую страницу и шлёт те поля, которые она читает', () => {
    const t = (JSON.parse(readFileSync(join(process.cwd(), 'public/manifest.json'), 'utf-8')) as {
      share_target: { action: string; method: string; params: Record<string, string> };
    }).share_target;
    expect(t.method).toBe('GET');
    expect(existsSync(join(process.cwd(), 'app', t.action, 'page.tsx'))).toBe(true);
    for (const field of ['title', 'text', 'url']) {
      expect(read({ [t.params[field]]: 'https://example.com/x Халактырский пляж' }).kind, field).not.toBe('empty');
    }
  });
});

describe('что прислали', () => {
  it('слова поста — в вопросе, чужие ссылки из него убраны', () => {
    const s = read({ title: 'Дзен', text: 'Халактырский пляж зимой\nhttps://dzen.ru/a/abc?x=1', url: 'https://dzen.ru/a/abc' });
    expect(s).toMatchObject({ kind: 'ask' });
    const q = s.kind === 'ask' ? s.question : '';
    expect(q).toContain('«Дзен. Халактырский пляж зимой»');
    expect(q).not.toContain('http');
  });
  it('заголовок, повторённый в тексте, не удваивается', () => {
    const s = read({ title: 'Голубые озёра', text: 'Голубые озёра. Как мы ездили' });
    expect(s.kind === 'ask' && s.question.match(/Голубые озёра/g)).toHaveLength(1);
  });
  it('длинный пост режется и влезает в сообщение чата', () => {
    const s = read({ text: 'Вулкан '.repeat(2000) });
    expect(s.kind === 'ask' && s.question.length).toBeLessThan(SHARED_POST_MAX + 200);
  });
  it('одна ссылка — не вопрос; ничего — пусто', () => {
    expect(read({ text: 'https://vk.com/wall-1_2' })).toEqual({ kind: 'link_only' });
    expect(read({ url: 'https://vk.com/wall-1_2' })).toEqual({ kind: 'link_only' });
    expect(read({})).toEqual({ kind: 'empty' });
  });
  it('ссылка на Ведар открывает свою страницу, похожий чужой адрес — нет', () => {
    expect(read({ text: 'Смотри https://vedarai.ru/places/gorelyj?from=x' })).toEqual({ kind: 'page', path: '/places/gorelyj?from=x' });
    for (const end of ['.', ',', ')', '!', '…', ').']) {
      expect(read({ text: `Смотри (https://vedarai.ru/places/gorelyj${end} Красиво` }), end).toEqual({ kind: 'page', path: '/places/gorelyj' });
    }
    expect(read({ url: 'https://vedarai.ru.evil.com/places/x' }).kind).toBe('link_only');
    expect(read({ url: 'https://vedarai.ru/share?text=a' }).kind).toBe('link_only');
  });
});

describe('страница /share', () => {
  it('пост уходит Кузьмичу через память вкладки, а из адреса стирается; наружу запросов нет', () => {
    const net = vi.fn();
    vi.stubGlobal('fetch', net);
    at('/share?title=&text=' + encodeURIComponent('Бухта Русская https://vk.com/x'));
    render(<SharedPost />);
    expect(went).toEqual([`${realLocation.origin}/kuzmich`]);
    expect(realLocation.search).toBe('');
    expect(takeSharedPost()).toContain('«Бухта Русская»');
    expect(sharedPostWaiting()).toBe(false);
    expect(net).not.toHaveBeenCalled();
  });
  it('двойной слэш в ссылке на Ведар не уводит на чужой сайт', () => {
    at('/share?url=' + encodeURIComponent('https://vedarai.ru//evil.com/x'));
    render(<SharedPost />);
    expect(new URL(went[0]!).origin).toBe(realLocation.origin);
  });
  it('одна ссылка — сказано, что чужое не открываем; дописал слова — ушло', () => {
    at('/share?url=' + encodeURIComponent('https://vk.com/wall-1_2'));
    render(<SharedPost />);
    expect(screen.getByText(/Чужие страницы Ведар не открывает/)).toBeTruthy();
    const send = screen.getByRole('button', { name: 'Спросить Кузьмича' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Мыс Маячный' } });
    fireEvent.click(send);
    expect(went).toHaveLength(1);
    expect(takeSharedPost()).toContain('«Мыс Маячный»');
  });
  it('память вкладки закрыта — текст остаётся на экране, а не пропадает', () => {
    at('/share?text=' + encodeURIComponent('Мыс Маячный'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('закрыто'); });
    render(<SharedPost />);
    expect(went).toEqual([]);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toContain('Мыс Маячный');
    expect(screen.getByRole('link', { name: 'Открыть Кузьмича' })).toBeTruthy();
  });
  it('счётчик на /share не грузится: в адресе бывает чужая переписка', () => {
    expect(shouldTrackPath('/share')).toBe(false);
  });
});

describe('чат Кузьмича', () => {
  it('забирает пост один раз и отправляет его сам', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return new Response(JSON.stringify({ data: { messages: [] } }));
      const body = JSON.parse(String(init.body)) as { message?: string };
      if (body.message) asked.push(body.message);
      return new Response(JSON.stringify({ success: true, data: { answer: 'Это бухта.' } }));
    }));
    window.history.replaceState(null, '', '/kuzmich');
    window.sessionStorage.setItem('vedar_shared_post', 'Вопрос по посту');
    render(<React.StrictMode><KuzmichClient /></React.StrictMode>);
    await waitFor(() => expect(asked).toEqual(['Вопрос по посту']));
    expect(sharedPostWaiting()).toBe(false);
  });
});
