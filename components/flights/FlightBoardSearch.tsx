'use client';

/**
 * Поиск по уже отданному HTML табло: номер рейса или город.
 * Без JS поле есть, фильтр не работает — списки на месте.
 */
import { useCallback, useRef, type ChangeEvent } from 'react';
import { funnelBeacon } from '@/lib/funnel/beacon';

const PANELS: Array<[string, string, string]> = [
  ['delays', 'p-delays', 'Задержки'],
  ['departures', 'p-departures', 'Вылет'],
  ['arrivals', 'p-arrivals', 'Прилёт'],
];

export function FlightBoardSearch() {
  const counted = useRef(false);
  const onInput = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value.trim().toLowerCase().replace(/ё/g, 'е').replace(/[\u2010\u2011]/g, '-');
    // Один раз на открытие табло, без текста поиска; одна буква — ещё не поиск.
    if (v.length >= 2 && !counted.current) {
      counted.current = true;
      funnelBeacon('tool_flights', 'search');
    }
    document.querySelectorAll<HTMLTableRowElement>('tr[data-f]').forEach((row) => {
      row.hidden = Boolean(v) && (row.getAttribute('data-f') ?? '').indexOf(v) < 0;
    });
    const SEARCH_EMPTY = 'Здесь ничего не нашлось: на снимке табло таких рейсов нет или они не подходят под поиск.';
    document.querySelectorAll<HTMLElement>('[data-search-empty]').forEach((el) => {
      const panel = el.closest('.panel');
      const total = panel ? panel.querySelectorAll('tr[data-f]').length : 0;
      const visible = panel ? panel.querySelectorAll('tr[data-f]:not([hidden])').length : 0;
      el.textContent = v && total > 0 && visible === 0 ? SEARCH_EMPTY : '';
    });
    const status = document.getElementById('qs');
    if (!status) return;
    if (!v) {
      status.textContent = '';
      return;
    }
    status.innerHTML = 'Найдено: ' + PANELS.map(([hash, id, label]) => {
      const n = document.querySelectorAll(`#${id} tr[data-f]:not([hidden])`).length;
      return `<a href="#${hash}">${label} ${n}</a>`;
    }).join(' · ');
  }, []);

  return (
    <div className="search">
      <label htmlFor="q">Поиск по номеру рейса или городу</label>
      <input
        className="q"
        id="q"
        type="search"
        placeholder="Например PTK-139 или Палана"
        autoComplete="off"
        onChange={onInput}
      />
      <p className="qs" id="qs" role="status" />
    </div>
  );
}
