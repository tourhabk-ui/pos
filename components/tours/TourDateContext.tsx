'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { normalizeSelectedDates, toggleDateInList } from '@/lib/tours/multi-dates';

/**
 * Выбранные даты заезда страницы тура — общие на два экземпляра блока дат
 * (телефон / десктоп) и форму заявки (#booking).
 *
 *  - `toggle(date)` зовут чипы и календарь: добавляет или снимает дату
 *    (мультивыбор, слово владельца 25.12) и поднимает `nonce`;
 *  - `pick(date)` ставит одну дату (или очищает при '') — для обратной
 *    совместимости; `setDates(dates)` и `clear()` управляют списком целиком;
 *  - `report(date)` зовёт форма при ручном вводе: если `date` уже совпадает с
 *    первой выбранной датой (`dates[0]`), список не трогаем, чтобы не затереть
 *    остальные выбранные дни;
 *  - `edit()` — «Изменить» у выбранной даты (карточка дат и форма): блок дат
 *    открывает календарь, поднимает `editNonce`.
 * Числа мест и размер группы сюда не попадают: только строки дат.
 */
export interface TourDateValue {
  /** Первая выбранная дата (dates[0] ?? '') — для обратной совместимости. */
  date: string;
  /** Все выбранные даты YYYY-MM-DD по возрастанию. */
  dates: string[];
  nonce: number;
  editNonce: number;
  toggle: (date: string) => void;
  setDates: (dates: readonly string[]) => void;
  clear: () => void;
  pick: (date: string) => void;
  report: (date: string) => void;
  edit: () => void;
}

const Ctx = createContext<TourDateValue | null>(null);

export function TourDateProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ dates: string[]; nonce: number; editNonce: number }>({
    dates: [],
    nonce: 0,
    editNonce: 0,
  });

  const toggle = useCallback((date: string) => {
    setState((s) => ({
      ...s,
      dates: toggleDateInList(s.dates, date),
      nonce: s.nonce + 1,
    }));
  }, []);

  const setDates = useCallback((dates: readonly string[]) => {
    setState((s) => ({
      ...s,
      dates: normalizeSelectedDates(dates),
      nonce: s.nonce + 1,
    }));
  }, []);

  const clear = useCallback(() => {
    setState((s) => ({
      ...s,
      dates: [],
      nonce: s.nonce + 1,
    }));
  }, []);

  const pick = useCallback((date: string) => {
    setState((s) => ({
      ...s,
      dates: date ? normalizeSelectedDates([date]) : [],
      nonce: s.nonce + 1,
    }));
  }, []);

  const report = useCallback((date: string) => {
    setState((s) => {
      const current = s.dates[0] ?? '';
      if (!date) {
        return s.dates.length === 0 ? s : { ...s, dates: [] };
      }
      if (current === date) return s;
      const next = normalizeSelectedDates([date]);
      return { ...s, dates: next };
    });
  }, []);

  const edit = useCallback(() => setState((s) => ({ ...s, editNonce: s.editNonce + 1 })), []);

  const value = useMemo<TourDateValue>(
    () => ({
      date: state.dates[0] ?? '',
      dates: state.dates,
      nonce: state.nonce,
      editNonce: state.editNonce,
      toggle,
      setDates,
      clear,
      pick,
      report,
      edit,
    }),
    [state, toggle, setDates, clear, pick, report, edit],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTourDate(): TourDateValue | null {
  return useContext(Ctx);
}
