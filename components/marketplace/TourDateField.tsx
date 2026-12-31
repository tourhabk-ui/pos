'use client';

import React, { useState, useMemo, useCallback } from 'react';
import AvailabilityCalendar, { type CalendarLoadState } from '@/components/routes/AvailabilityCalendar';

/**
 * Поле выбора даты заезда.
 *
 * Календарь свободных дат — основной путь; ручной ввод остаётся запасным:
 * заполнять tour_availability оператор не обязан, и отсутствие строк означает
 * «дату согласуем», а не «мест нет».
 *
 * Один запрос вместо двух. Раньше это поле само спрашивало /api/tours/[id]/slots,
 * чтобы решить, рисовать ли календарь, — а календарь внутри спрашивал тот же
 * эндпоинт второй раз. Теперь слоты грузит только календарь, а о пустоте
 * сообщает наверх через onEmpty.
 *
 * Выбор даты живёт в ОДНОМ месте — в `value` владельца. Календарь получает его
 * и управляется им: повторный тап по дате зовёт `onChange('')`, и форма
 * снимает дату вместе с календарём (аудит 24.09, П2: раньше календарь снимал
 * выделение, а форма молча держала прежний день и отправляла его).
 */

/** Минимальная дата ручного ввода — завтра: сегодняшний выезд уже не собрать. */
function minDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().split('T')[0];
}

interface TourDateFieldProps {
  tourId: number;
  tourTitle?: string;
  value: string;
  onChange: (date: string) => void;
  /** name для ручного input (совместимость с формами) */
  inputName?: string;
  /** id ручного input — чтобы подпись поля владельца была с ним связана. */
  inputId?: string;
  /** Поле отмечено сервером/проверкой как ошибочное — подсветить ручной ввод. */
  invalid?: boolean;
  /**
   * Сезон тура (lib/tours/request-window): дата без календаря — только в нём,
   * поэтому ручной ввод ограничен его границами.
   */
  seasonWindow?: { from: string; to: string } | null;
  /**
   * Состояние поля — владельцу формы (#3990): исход загрузки календаря или
   * «manual», когда турист сам перешёл на ручной ввод. Пока даты грузятся,
   * подпись у кнопки заявки говорит об этом, а не «выберите дату выше».
   */
  onCalendarState?: (state: DateFieldState) => void;
  /**
   * false — календаря в поле нет (даты выбираются в блоке «Ближайшие даты» на
   * странице тура): остаётся подсказка «Выбрать дату выше» и ручной ввод по
   * кнопке. По умолчанию true — корзина и кабинет агента как раньше.
   */
  calendar?: boolean;
  /**
   * У тура нет расписания: ни календаря, ни ссылки на блок дат — сразу поле
   * ввода. Отсылать к пустому календарю незачем (31.12).
   */
  inputOnly?: boolean;
  /** Без даты форма не отправляется. У короткой заявки гостя дата по желанию. */
  required?: boolean;
}

/** Исход загрузки календаря или ручной ввод, выбранный туристом. */
export type DateFieldState = CalendarLoadState | 'manual';

/** Тач-цель 44px у текстовых переключателей режима (DS: минимум 44). */
/** Ссылка #dates ведёт на видимый экземпляр блока дат (телефон или колонка десктопа). */
function scrollToDatesLink(e: React.MouseEvent<HTMLAnchorElement>) {
  const wide = window.matchMedia?.('(min-width:1024px)').matches;
  const el = document.getElementById(wide ? 'dates-d' : 'dates');
  if (el && typeof el.scrollIntoView === 'function') {
    e.preventDefault();
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}

const MODE_BTN = 'inline-flex items-center min-h-[44px] text-sm text-[var(--ocean)] hover:underline';

export default function TourDateField({ tourId, tourTitle, value, onChange, inputName = 'booking_date', inputId, invalid, seasonWindow = null, onCalendarState, calendar = true, inputOnly = false, required = true }: TourDateFieldProps) {
  /**
   * calendar — календарь может показать даты; empty — их нет; failed — не
   * смогли загрузить (#3990); manual — так решил турист. При empty и failed
   * ручной ввод стоит сразу: заявку можно оставить и без календаря.
   */
  // Режим принадлежит туру: сменили тур (кабинет агента) — режим прошлого
  // тура («дат нет», «не смогли») к новому не переходит, календарь заново.
  type Mode = 'calendar' | 'empty' | 'failed' | 'manual';
  const [modeOf, setModeOf] = useState<{ tourId: number; mode: Mode }>({ tourId, mode: 'calendar' });
  const mode: Mode = modeOf.tourId === tourId ? modeOf.mode : 'calendar';
  const setMode = useCallback((next: Mode | ((m: Mode) => Mode)) => {
    setModeOf(prev => {
      const cur: Mode = prev.tourId === tourId ? prev.mode : 'calendar';
      return { tourId, mode: typeof next === 'function' ? next(cur) : next };
    });
  }, [tourId]);

  // offers — в зависимостях эффекта календаря: новый массив на каждый рендер
  // зациклил бы перезапрос слотов.
  const calendarOffers = useMemo(
    () => [{ tourId, tourName: tourTitle ?? '', nextDeparture: null, nextSlots: null }],
    [tourId, tourTitle],
  );

  const handleEmpty = useCallback(() => setMode(m => (m === 'manual' ? m : 'empty')), [setMode]);
  const handleLoadState = useCallback((state: CalendarLoadState) => {
    if (state === 'failed') setMode(m => (m === 'manual' ? m : 'failed'));
    onCalendarState?.(state);
  }, [onCalendarState, setMode]);
  const toManual = useCallback(() => {
    setMode('manual');
    onCalendarState?.('manual');
  }, [onCalendarState, setMode]);

  const manualInput = (
    <input
      type="date"
      id={inputId}
      name={inputName}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      min={seasonWindow && seasonWindow.from > minDate() ? seasonWindow.from : minDate()}
      max={seasonWindow?.to}
      className="ds-input w-full"
      aria-invalid={invalid || undefined}
      style={invalid ? { borderColor: 'var(--danger)' } : undefined}
      required={required}
    />
  );

  if (inputOnly) return <div data-testid="date-field-input">{manualInput}</div>;

  if (!calendar) {
    return (
      <div className="space-y-2" data-testid="date-field-compact">
        {!value && mode !== 'manual' && (
          <p className="text-sm text-[var(--text-primary)]">
            Дата не выбрана · <a href="#dates" data-dates-link className="underline text-[var(--ocean)]" onClick={scrollToDatesLink}>Выбрать дату выше</a>
          </p>
        )}
        {mode === 'manual' ? (
          <>
            {manualInput}
            <button type="button" onClick={() => setMode('calendar')} className={MODE_BTN}>Скрыть ручной ввод</button>
          </>
        ) : (
          <button type="button" onClick={toManual} className={MODE_BTN}>Ввести дату вручную</button>
        )}
      </div>
    );
  }

  if (mode === 'manual') {
    return (
      <div className="space-y-2">
        {manualInput}
        <button
          type="button"
          onClick={() => setMode('calendar')}
          className={MODE_BTN}
        >
          Показать календарь свободных дат
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <AvailabilityCalendar
        offers={calendarOffers}
        onEmpty={handleEmpty}
        value={value}
        onDateSelect={(date) => onChange(date)}
        onDateClear={() => onChange('')}
        onLoadState={handleLoadState}
      />
      {/* Дат нет — календарь уже сказал об этом словами, показываем поле ввода.
          Даты есть — оставляем ручной ввод доступным одной кнопкой: у оператора
          бывают договорные выезды вне сетки. */}
      {mode === 'empty' || mode === 'failed' ? manualInput : (
        <button
          type="button"
          onClick={toManual}
          className={MODE_BTN}
        >
          Ввести дату вручную
        </button>
      )}
    </div>
  );
}
