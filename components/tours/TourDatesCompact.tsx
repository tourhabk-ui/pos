'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { chipLabel, dateCardLabel, NEAR_WINDOW_DAYS, type CompactDates } from '@/lib/tours/compact-dates';
import { formatDatesSummary, isPerDayPriceUnit, MAX_SELECTED_DATES, pluralRu } from '@/lib/tours/multi-dates';
import { useTourDate } from '@/components/tours/TourDateContext';
import './tour-dates-compact.css';

/**
 * «Ближайшие даты» под ценой (слово владельца 05.12, «Да, как в макете»;
 * мультивыбор дат — слово владельца 25.12).
 *
 * Серверный HTML целиком: заголовок-абзац (дерево H2 не меняется), до пяти
 * чипов-ссылок `?date=…#booking` с rel=nofollow (без JS работают как ссылки на
 * динамический двойник с предзаполненной формой), нативный <details> «Весь
 * календарь». Сетка грузится через next/dynamic и запрашивает /slots только
 * после первого открытия. С JS клик по чипу или дню календаря добавляет или
 * снимает дату в общем состоянии (мультивыбор) и больше ничего не делает:
 * страница не прокручивается. Чисел мест здесь нет.
 * Даты, число мест на которых назвал Ведар (метка 1543), называются словами
 * сервера (`data.vedar`, lib/tours/seats-origin) — о туре и о выбранной дате.
 */
const TourDatesFull = dynamic(() => import('@/components/tours/TourDatesFull'), {
  ssr: false,
  loading: () => <p className="td__legend" aria-busy="true">Загружаем даты…</p>,
});

function formatRub(n: number): string {
  return `${Math.round(n).toLocaleString('ru-RU')} ₽`;
}

/** Видимый экземпляр якоря: на десктопе колонка справа, на телефоне карточка решения. */
export function scrollToDates(): void {
  const wide = typeof window !== 'undefined' && window.matchMedia?.('(min-width:1024px)').matches;
  const el = document.getElementById(wide ? 'dates-d' : 'dates');
  if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export default function TourDatesCompact({
  data, basePath, tourId, tourTitle, variant, priceUnit, basePrice, onRequest = null,
}: {
  data: CompactDates;
  basePath: string;
  tourId: number;
  tourTitle: string;
  /** m — карточка решения на телефоне (id="dates"), d — правая колонка десктопа (id="dates-d"). */
  variant: 'm' | 'd';
  /** Единица цены тура: per_day_per_person суммирует выбранные дни, остальные — альтернативы оператору. */
  priceUnit?: string | null;
  /** Базовая цена тура (₽) — для ориентировочной подсказки при мультивыборе per_day_per_person. */
  basePrice?: number | null;
  /**
   * У тура нет расписания (`datesOnRequestLine`): вместо «свободных дат нет» —
   * эти слова. Календаря нет, показывать в нём нечего; дату называют в форме.
   */
  onRequest?: string | null;
}) {
  const shared = useTourDate();
  const [opened, setOpened] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const selectedDates = shared?.dates ?? [];
  const selected = selectedDates[0] ?? '';
  const selectedSet = new Set(selectedDates);
  const perDay = isPerDayPriceUnit(priceUnit);
  const suf = variant === 'm' ? '' : '-d';
  const first = data.dates[0];

  // Выбор даты страницу не двигает (аудит бронирования 05.12): раньше клик
  // прокручивал к форме, которая на телефоне стоит за отзывами и вопросами, и
  // выбранный день пропадал с экрана. Календарь остаётся открытым, выбранные
  // дни подсвечены в нём; куда идти дальше, говорит нижняя панель
  // «Оставить заявку на …».
  const toggleDate = (date: string) => {
    shared?.toggle(date);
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

  const multiCount = selectedDates.length;
  const summaryLabel = multiCount === 1
    ? dateCardLabel(selected)
    : multiCount > 1
    ? formatDatesSummary(selectedDates, undefined, perDay)
    : '';

  const multiHint = multiCount > 1
    ? perDay
      ? (basePrice && basePrice > 0
          ? `Выбрано ${multiCount} ${pluralRu(multiCount, 'день', 'дня', 'дней')} — ориентировочно ${formatRub(basePrice * multiCount)} за чел. (итог пересчитан в заявке).`
          : `Выбрано ${multiCount} ${pluralRu(multiCount, 'день', 'дня', 'дней')} — стоимость суммируется по дням.`)
      : `Выбрано ${multiCount} ${pluralRu(multiCount, 'дата', 'даты', 'дат')} — оператор подтвердит одну подходящую в ответ на заявку.`
    : null;

  const calendarSelectionHint = multiCount > 1
    ? perDay
      ? ' — стоимость суммируется за выбранные дни.'
      : ' — оператор подтвердит одну подходящую в ответ на заявку.'
    : null;

  const hasVedarSelected = data.vedar ? selectedDates.some((d) => data.vedar!.dates.includes(d)) : false;

  return (
    <div
      className={`td ${variant === 'm' ? 'td-wrap-m lg:hidden' : 'td-wrap-d hidden lg:block'}`}
      id={`dates${suf}`}
      data-testid="tour-dates"
      data-dates-mode={data.mode}
    >
      {summaryLabel && (
        <div
          className="td__picked"
          data-testid="selected-date-card"
          data-date={selected}
          data-dates={selectedDates.join(',')}
        >
          <div className="td__picked-text">
            <span className="td__picked-cap">{multiCount > 1 ? 'Выбранные даты' : 'Выбранная дата'}</span>
            {multiCount === 1 ? (
              <time className="td__picked-date" dateTime={selected}>{summaryLabel}</time>
            ) : (
              <span className="td__picked-date">{summaryLabel}</span>
            )}
          </div>
          <div className="td__picked-actions">
            {multiCount > 1 && (
              <button
                type="button"
                className="td__picked-clear"
                onClick={() => shared?.clear()}
              >
                Сбросить
              </button>
            )}
            {onRequest
              ? <a className="td__picked-edit inline-flex items-center" href="#booking">Изменить</a>
              : <button type="button" className="td__picked-edit" onClick={() => shared?.edit()}>Изменить</button>}
          </div>
        </div>
      )}
      {multiHint && (
        <p className="td__note" data-testid="multi-date-hint">{multiHint}</p>
      )}
      {multiCount >= MAX_SELECTED_DATES && (
        <p className="td__note" data-testid="multi-date-limit">
          Можно выбрать до {MAX_SELECTED_DATES} дат за одну заявку.
        </p>
      )}
      {hasVedarSelected && data.vedar && (
        <p className="td__note" data-vedar-seats-date>{data.vedar.dateNote}</p>
      )}
      <p className="td__title" id={`td-title${suf}`}>{onRequest ? 'Даты' : 'Ближайшие даты'}</p>
      {data.mode === 'later' && first && (
        <p className="td__note">В ближайшие {NEAR_WINDOW_DAYS} дней свободных дат нет. Ближайшие — с {chipLabel(first).long}.</p>
      )}
      {data.mode === 'none' && <p className="td__empty" data-dates-on-request={onRequest ? '' : undefined}>{onRequest ?? 'Свободных дат пока нет.'}</p>}
      {data.mode === 'failed' && <p className="td__empty">Не удалось прочитать даты. Откройте календарь или укажите дату в заявке.</p>}
      {data.vedar && <p className="td__note" data-vedar-seats>{data.vedar.tourNote}</p>}
      {data.dates.length > 0 && (
        <ul className="td__chips" aria-labelledby={`td-title${suf}`}>
          {data.dates.map((iso) => {
            const l = chipLabel(iso);
            const isPicked = selectedSet.has(iso);
            return (
              <li key={iso}>
                <a
                  className="td__chip"
                  href={`${basePath}?date=${iso}#booking`}
                  rel="nofollow"
                  data-date={iso}
                  aria-label={l.aria}
                  aria-current={isPicked ? 'true' : undefined}
                  onClick={shared ? (e) => { e.preventDefault(); toggleDate(iso); } : undefined}
                >
                  <span className="td__chip-wd">{l.wd}</span>
                  <span className="td__chip-d">{l.short}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {!onRequest && <details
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
              values={selectedDates}
              onToggle={toggleDate}
              onClear={() => shared?.clear()}
              perDay={perDay}
              selectionHint={calendarSelectionHint}
            />
          ) : (
            <p className="td__legend">Календарь откроется после загрузки страницы. Дату можно указать и в заявке ниже.</p>
          )}
        </div>
      </details>}
    </div>
  );
}
