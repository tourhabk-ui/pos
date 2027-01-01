/**
 * Вопрос о месте с карточки (#5035): чат читает ?context=place&id=…, имя
 * берёт с сервера, готовые вопросы — только те, на которые есть ответ в
 * карточке, и первый вопрос уходит Кузьмичу с именем места.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { detectEmergency } from '@/lib/safety/sos-detector';
import { offlineKuzmichReply } from '@/lib/kuzmich/offline-answer';
import {
  parsePlaceContext, placeCardFromResponse, placeQuestionChips, placeQuestionHref, placeQuestionMessage, withoutPlaceLead,
  Q_ACCESS, Q_PERMIT, Q_TOURS, Q_WEATHER,
} from '@/lib/kuzmich/place-question';

vi.mock('next/image', () => ({ default: (p: { alt: string }) => <img alt={p.alt} /> }));
import KuzmichClient from '@/app/kuzmich/_KuzmichClient';
import PlaceKuzmich from '@/components/places/PlaceKuzmich';

const ID = '3f2a9c1e-7b4d-4e21-9a0b-1c2d3e4f5a6b';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

describe('адрес', () => {
  it('читается только context=place с похожим на id значением', () => {
    expect(parsePlaceContext(new URLSearchParams(`context=place&id=${ID}`))).toBe(ID);
    expect(parsePlaceContext(new URLSearchParams(`context=tour&id=${ID}`))).toBeNull();
    expect(parsePlaceContext(new URLSearchParams('context=place&id=short'))).toBeNull();
    expect(parsePlaceContext(new URLSearchParams('context=place&id=../../etc/passwd-x'))).toBeNull();
  });

  it('карточка места ведёт в чат без имени в адресе', () => {
    render(<PlaceKuzmich placeId={ID} placeName="Узон" kuzmichReview={null} advisory={null} />);
    const href = screen.getByText(/Спросить Кузьмича про Узон/).closest('a')?.getAttribute('href');
    expect(href).toBe(placeQuestionHref(ID));
    expect(href).toBe(`/kuzmich?context=place&id=${ID}`);
  });
});

describe('готовые вопросы — только при ответе в данных', () => {
  it('текст маршрута без записанного пути — вопроса «как добраться» нет (ревью #5047)', () => {
    expect(placeQuestionChips({ name: 'X', routeText: { text: 'маршрут' } })).toEqual([]);
  });

  it('всё известно — четыре вопроса', () => {
    expect(placeQuestionChips({ name: 'Узон', eco: { permitRequired: true }, accessInfo: 'вертолёт', lat: 54.5, lng: 160, tours: [1] }))
      .toEqual([Q_PERMIT, Q_ACCESS, Q_WEATHER, Q_TOURS]);
  });

  it('разрешение не записано — вопроса о разрешении нет; «нет» — тоже ответ', () => {
    expect(placeQuestionChips({ name: 'X', eco: { permitRequired: null } })).toEqual([]);
    expect(placeQuestionChips({ name: 'X', eco: { permitRequired: false } })).toEqual([Q_PERMIT]);
    expect(placeQuestionChips({ name: 'X', accessInfo: '   ', lat: Number.NaN, lng: 1, tours: [] })).toEqual([]);
  });

  it('ответ сервера без места — null, а не пустое имя', () => {
    expect(placeCardFromResponse({ success: false, error: 'Место не найдено' })).toBeNull();
    expect(placeCardFromResponse({ success: true, data: { name: '  ' } })).toBeNull();
  });
});

describe('крик о помощи после перехода с карточки места (ревью безопасности PR 5047)', () => {
  it.each(['Помогите!', 'help', 'please help me', 'Нужна помощь', 'Помогите, пожалуйста'])('«%s» с вводной и местом видно детектору', (cry) => {
    expect(placeQuestionMessage('Узон', cry)).toBe(`О месте «Узон»: ${cry}`);
    expect(detectEmergency(placeQuestionMessage('Узон', cry)).detected).toBe(true);
  });

  it('детектор видит крик и за вводной, если её прислал старый клиент', () => {
    expect(detectEmergency('О месте «Узон»: Помогите!').detected).toBe(true);
    expect(detectEmergency('О месте «Узон»: help').detected).toBe(true);
    expect(detectEmergency(`О месте «Узон»: ${Q_PERMIT}`).detected).toBe(false);
  });
});

describe('ответ без связи выбирается по вопросу, а не по названию места (ревью безопасности PR 5047)', () => {
  it.each([
    ['Вулкан Горелый', 'У друга перелом, что делать?'],
    ['Река Хакыцын — сезон медведей', 'У друга перелом, что делать?'],
    ['Узон', 'я потерял паспорт'],
  ])('место «%s», вопрос «%s» — та же памятка, что без вводной', (place, q) => {
    const sent = `О месте «${place}»: ${q}`;
    expect(withoutPlaceLead(sent)).toBe(q);
    expect(offlineKuzmichReply(withoutPlaceLead(sent)).text).toBe(offlineKuzmichReply(q).text);
  });

  it('название со своими кавычками и длинное — вводная снимается целиком (ревью #5047)', () => {
    const q = 'У друга перелом, что делать?';
    expect(withoutPlaceLead(placeQuestionMessage('Природный парк «Налычево»', q))).toBe(q);
    expect(withoutPlaceLead(placeQuestionMessage('Вулкан '.repeat(30).trim(), q))).toBe(q);
  });

  it('без вводной текст не меняется', () => {
    expect(withoutPlaceLead('Погода на Горелом?')).toBe('Погода на Горелом?');
  });
});

describe('текст вопроса', () => {
  it('впереди имя места; если турист сам назвал место — как есть', () => {
    expect(placeQuestionMessage('Узон', Q_PERMIT)).toBe(`О месте «Узон»: ${Q_PERMIT}`);
    expect(placeQuestionMessage('Узон', 'Сколько идти до узона?')).toBe('Сколько идти до узона?');
  });
});

describe('страница /kuzmich с контекстом места', () => {
  function stubFetch(place: unknown, history: Array<{ role: string; content: string }> = []) {
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (String(url).startsWith('/api/ai/chat?sessionId=')) return Promise.resolve(new Response(JSON.stringify({ data: { messages: history } })));
      if (String(url).startsWith('/api/places/')) return Promise.resolve(new Response(JSON.stringify(place)));
      if (init?.method === 'POST' && String(url).startsWith('/api/ai/chat')) {
        posts.push(JSON.parse(String(init.body)).message);
        return Promise.resolve(new Response(JSON.stringify({ success: true, data: { answer: 'Да, нужен пропуск.' } })));
      }
      // Прочие запросы страницы (история, маячки воронки) — пустой ответ.
      return Promise.resolve(new Response(JSON.stringify({ data: { messages: [] } })));
    }));
    return posts;
  }

  it('имя с сервера, вопрос из данных, уходит с именем места', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    window.history.replaceState(null, '', `/kuzmich?context=place&id=${ID}&name=Подделка`);
    const posts = stubFetch({ success: true, data: { name: 'Узон', eco: { zone: 'z', permitRequired: true }, lat: 54.5, lng: 160, tours: [] } });
    render(<KuzmichClient />);
    expect(await screen.findByText('Вопрос о месте: Узон')).toBeTruthy();
    expect(screen.queryByText(/Подделка/)).toBeNull();
    expect(screen.queryByText(Q_TOURS)).toBeNull();
    fireEvent.click(screen.getByText(Q_PERMIT));
    await waitFor(() => expect(posts).toEqual([`О месте «Узон»: ${Q_PERMIT}`]));
    expect(await screen.findByText('Да, нужен пропуск.')).toBeTruthy();
    expect(screen.queryByText('Вопрос о месте: Узон')).toBeNull();
    // Обновление страницы не вернёт строку места: адрес очищен.
    expect(window.location.search).not.toMatch(/context=place/);
  });

  it('«Спросить о другом» снимает место и чистит адрес', async () => {
    window.history.replaceState(null, '', `/kuzmich?context=place&id=${ID}`);
    stubFetch({ success: true, data: { name: 'Узон', lat: 54.5, lng: 160 } });
    render(<KuzmichClient />);
    fireEvent.click(await screen.findByText('Спросить о другом'));
    expect(screen.queryByText('Вопрос о месте: Узон')).toBeNull();
    expect(window.location.search).not.toMatch(/context=place/);
    expect(await screen.findByText('Быстрые запросы:')).toBeTruthy();
  });

  it('сохранённая история разговора не прячет место: свой вопрос уходит с именем', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    window.history.replaceState(null, '', `/kuzmich?context=place&id=${ID}`);
    const posts = stubFetch(
      { success: true, data: { name: 'Узон', eco: null, lat: 54.5, lng: 160, tours: [] } },
      [{ role: 'user', content: 'Прошлый вопрос' }, { role: 'assistant', content: 'Прошлый ответ' }],
    );
    render(<KuzmichClient />);
    expect(await screen.findByText('Прошлый ответ')).toBeTruthy();
    expect(await screen.findByText('Вопрос о месте: Узон')).toBeTruthy();
    const box = screen.getByPlaceholderText(/Спросите про тур/);
    fireEvent.change(box, { target: { value: 'Как туда добраться?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(posts).toEqual(['О месте «Узон»: Как туда добраться?']));
  });

  it('место не найдено — обычный чат с быстрыми запросами', async () => {
    window.history.replaceState(null, '', `/kuzmich?context=place&id=${ID}`);
    stubFetch({ success: false, error: 'Место не найдено' });
    render(<KuzmichClient />);
    expect(await screen.findByText('Быстрые запросы:')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(/Вопрос о месте/)).toBeNull();
  });
});
