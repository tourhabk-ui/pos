'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * Выбранная дата заезда страницы тура — одна на два экземпляра блока дат
 * (телефон / десктоп) и форму заявки (#booking).
 *
 *  - `pick(date)` зовут чипы и календарь: ставит дату и поднимает `nonce`;
 *    форма по смене `nonce` кладёт дату в своё поле;
 *  - `report(date)` зовёт форма, когда дату изменили в ней (ручной ввод):
 *    чипы подсвечивают её, но `nonce` не меняется — по кругу ничего не ходит;
 *  - `edit()` — «Изменить» у выбранной даты (карточка дат и форма): блок дат
 *    открывает календарь, поднимает `editNonce`.
 * Числа мест и размер группы сюда не попадают: только строка даты.
 */
export interface TourDateValue {
  date: string;
  /** Срок в днях от `date`; больше одного — только у туров с ценой «за день» (lib/tours/trip-days). */
  days: number;
  nonce: number;
  editNonce: number;
  pick: (date: string, days?: number) => void;
  report: (date: string, days?: number) => void;
  edit: () => void;
}

const Ctx = createContext<TourDateValue | null>(null);

export function TourDateProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState({ date: '', days: 1, nonce: 0, editNonce: 0 });
  const pick = useCallback((date: string, days = 1) => setState((s) => ({ ...s, date, days, nonce: s.nonce + 1 })), []);
  const report = useCallback((date: string, days = 1) => setState((s) => (s.date === date && s.days === days ? s : { ...s, date, days })), []);
  const edit = useCallback(() => setState((s) => ({ ...s, editNonce: s.editNonce + 1 })), []);
  const value = useMemo(() => ({ ...state, pick, report, edit }), [state, pick, report, edit]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** null — страница без провайдера (корзина, кабинет агента): блок дат там не используется. */
export function useTourDate(): TourDateValue | null {
  return useContext(Ctx);
}
