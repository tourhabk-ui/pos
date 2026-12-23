'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { chipLabel, dateCardLabel, NEAR_WINDOW_DAYS, type CompactDates } from '@/lib/tours/compact-dates';
import { useTourDate } from '@/components/tours/TourDateContext';
import './tour-dates-compact.css';
import { tripDatesLabel } from '@/lib/tours/trip-days';

/**
 * «Ближайшие даты» под ценой (слово владельца 05.12, «Да, как в макете»).
 *
 * Серверный HTML целиком: заголовок-абзац (дерево H2 не меняется), до пяти
 * чипов-ссылок `?date=…#booking` с rel=nofollow (без JS работают как ссылки на
 * динамический двойник с предзаполненной формой), нативный <details> «Весь
 * календарь». Сетка грузится через next/dynamic и запрашивает /slots только
 * после первого открытия. С JS клик по чипу или дню календаря кладёт дату в
 * общее состояние и больше ничего не делает: страница не прокручивается. Чисел мест здесь нет.
 * Даты, число мест на которых назвал Ведар (метка 1543), называются словами
 * сервера (`data.vedar`, lib/tours/seats-origin) — о туре и о выбранной дате.
 */
const TourDatesFull = dynamic(() => import('@/components/tours/TourDatesFull'), {
  ssr: false,
  loading: () => <p className="td__legend" aria-busy="true">Загружаем даты…</p>,
});

/** Видимый экземпляр якоря: на десктопе колонка справа, на телефоне карточка решения. */
export function scrollToDates(): void {
  const wide = typeof window !== 'undefined' && window.matchMedia?.('(min-width:1024px)').matches;
  const el = document.getElementById(wide ? 'dates-d' : 'dates');
  if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export default function TourDatesCompact({
  data, basePath, tourId, tourTitle, variant, pickDays = false,
}: {
  data: CompactDates;
  basePath: string;
  tourId: number;
  tourTitle: string;
  /** m — карточка решения на телефоне (id="dates"), d — правая колонка десктопа (id="dates-d"). */
  variant: 'm' | 'd';
  /** Срок выбирает турист: цена стоит за день (canPickDays, lib/tours/trip-days). */
  pickDays?: boolean;
}) {
  const shared = useTourDate();
  const [opened, setOpened] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const selected = shared?.date ?? '';
  const days = pickDays ? shared?.days ?? 1 : 1;
  const suf = variant === 'm' ? '' : '-d';
  const first = data.dates[0];

  // Выбор даты страницу не двигает (аудит бронирования 05.12): раньше клик
  // прокручивал к форме, которая на телефоне стоит за отзывами и вопросами, и
  // выбранный день пропадал с экрана. Календарь остаётся открытым, выбранный
  // день подсвечен в нём; куда идти дальше, говорит нижняя панель
  // «Оставить заявку на …».
  const choose = (date: string) => {
    shared?.pick(date);
  };

  // «Изменить» — у карточки выбранной даты и у строки даты в форме: открывает
  // календарь в видимом экземпляре блока (на телефоне — карточка решения, на
  // десктопе — правая колонка) и показывает его, если он вне экрана.
  const editNonce = shared?.editNonce ?? 0;
  const seenEdit = useRef(editNonce);
  useEffect(() => {
    if (editNonce === seenEdit.current) return;
    seenEdit.current = editNonce;
    const wide = typeof window !== 'undefined' && !!window.matchMedia?.('(min-width:1024px)').matches;
    if ((variant === 'd') !== wide) return;
    const det = detailsRef.current;
    if (!det) return;
    det.open = true;
    setOpened(true);
    const block = det.closest('.td');
    if (block && typeof block.scrollIntoView === 'function') {
      const r = block.getBoundingClientRect();
      const visible = r.top >= 0 && r.top < window.innerHeight * 0.6;
      if (!visible) block.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }, [editNonce, variant]);

  return (
    <div
      className={`td ${variant === 'm' ? 'td-wrap-m lg:hidden' : 'td-wrap-d hidden lg:block'}`}
      id={`dates${suf}`}
      data-testid="tour-dates"
      data-dates-mode={data.mode}
    >
      {selected && dateCardLabel(selected) && (
        <div className="td__picked" data-testid="selected-date-card" data-date={selected}>
          <div className="td__picked-text">
            <span className="td__picked-cap">{days > 1 ? 'Выбранные даты' : 'Выбранная дата'}</span>
            <time className="td__picked-date" dateTime={selected}>{days > 1 ? tripDatesLabel(selected, days) : dateCardLabel(selected)}</time>
          </div>
          <button type="button" className="td__picked-edit" onClick={() => shared?.edit()}>Изменить</button>
        </div>
      )}
      {selected && data.vedar?.dates.includes(selected) && (
        <p className="td__note" data-vedar-seats-date>{data.vedar.dateNote}</p>
      )}
      <p className="td__title" id={`td-title${suf}`}>Ближайшие даты</p>
      {data.mode === 'later' && first && (
        <p className="td__note">В ближайшие {NEAR_WINDOW_DAYS} дней свободных дат нет. Ближайшие — с {chipLabel(first).long}.</p>
      )}
      {data.mode === 'none' && <p className="td__empty">Свободных дат пока нет.</p>}
      {data.mode === 'failed' && <p className="td__empty">Не удалось прочитать даты. Откройте календарь или укажите дату в заявке.</p>}
      {data.vedar && <p className="td__note" data-vedar-seats>{data.vedar.tourNote}</p>}
      {data.dates.length > 0 && (
        <ul className="td__chips" aria-labelledby={`td-title${suf}`}>
          {data.dates.map((iso) => {
            const l = chipLabel(iso);
            return (
              <li key={iso}>
                <a
                  className="td__chip"
                  href={`${basePath}?date=${iso}#booking`}
                  rel="nofollow"
                  data-date={iso}
                  aria-label={l.aria}
                  aria-current={selected === iso ? 'true' : undefined}
                  onClick={shared ? (e) => { e.preventDefault(); choose(iso); } : undefined}
                >
                  <span className="td__chip-wd">{l.wd}</span>
                  <span className="td__chip-d">{l.short}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      <details
        ref={detailsRef}
        className="td__full"
        onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) setOpened(true); }}
      >
        <summary className="td__toggle"><span className="td__toggle-text" data-closed="Весь календарь" data-open="Свернуть" /></summary>
        <div className="td__cal">
          {opened ? (
            <TourDatesFull
              tourId={tourId}
              tourTitle={tourTitle}
              value={selected}
              days={days}
              onPick={choose}
              onRange={pickDays ? (date, n) => shared?.pick(date, n) : undefined}
              onClear={() => shared?.pick('')}
            />
          ) : (
            <p className="td__legend">Календарь откроется после загрузки страницы. Дату можно указать и в заявке ниже.</p>
          )}
        </div>
      </details>
    </div>
  );
}
