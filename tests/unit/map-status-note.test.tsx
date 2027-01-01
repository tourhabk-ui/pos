// @vitest-environment jsdom
/**
 * Сбой карты — словами для человека, причина — под «Подробности» (01.01.2027).
 * На /map посетитель читал адрес хранилища и «AJAXError: Failed to fetch (0)».
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MapStatusNote } from '@/components/map/MapStatusNote';
import { mapErrorText } from '@/components/shared/VedarMap';
import { mapStatusWords, OFFLINE_PARTIAL_MAP_WORDS } from '@/lib/map/offline-map-words';

afterEach(cleanup);

const err = (mapLoaded: boolean, retrying = false) => mapErrorText({
  message: 'AJAXError: Failed to fetch (0): https://storage.example/krai.geojson', sourceId: 'places',
  file: 'https://storage.example/krai.geojson', mapLoaded, retrying,
});

describe('сообщение карты о сбое', () => {
  it('на экране — слова, адрес и код ошибки только внутри закрытых «Подробностей»', () => {
    const { container } = render(<MapStatusNote diag={err(false)} isOffline={false} />);
    const details = container.querySelector<HTMLDetailsElement>('[data-map-status-details]');
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain('AJAXError');
    const outside = container.cloneNode(true) as HTMLElement;
    outside.querySelector('details')?.remove();
    expect(outside.textContent).toBe('Карта загрузилась не полностью.');
  });

  it('не пришёл один слой и идёт повтор — это сказано', () => {
    expect(mapStatusWords(err(true), false).words).toBe('Часть карты не загрузилась.');
    expect(mapStatusWords(err(true, true), false).words).toBe('Часть карты не загрузилась. Загружаем ещё раз.');
    expect(mapStatusWords('сбой кадра: shader compile error', false)).toEqual({
      words: 'Карта показывается с ошибкой.', details: 'сбой кадра: shader compile error',
    });
  });

  it('без связи и строки, написанные для человека, — без «Подробностей»', () => {
    expect(mapStatusWords(err(true), true)).toEqual({ words: OFFLINE_PARTIAL_MAP_WORDS, details: null });
    const human = 'вид вне всех районов реестра (зум 12) — здесь пакета карты нет';
    const { container } = render(<MapStatusNote diag={human} isOffline={false} />);
    expect(container.textContent).toBe(human);
    expect(container.querySelector('details')).toBeNull();
  });
});
