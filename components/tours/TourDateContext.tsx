'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * Выбранная дата заезда страницы тура — одна на два экземпляра блока дат
 * (телефон / десктоп) и форму заявки (#booking).
 *
 *  - `pick(date)` зовут чипы и календарь: ставит дату и поднимает `nonce`;
 *    форма по смене `nonce` кладёт дату в своё поле;
 *  - `report(date)` зовёт форма, когда дату изменили в ней (ручной ввод):
 *    чипы подсвечивают её, но `nonce` не меняется — по кругу ничего не ходит.
 * Числа мест и размер группы сюда не попадают: только строка даты.
 */
export interface TourDateValue {
  date: string;
  nonce: number;
  pick: (date: string) => void;
  report: (date: string) => void;
}

const Ctx = createContext<TourDateValue | null>(null);

export function TourDateProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState({ date: '', nonce: 0 });
  const pick = useCallback((date: string) => setState((s) => ({ date, nonce: s.nonce + 1 })), []);
  const report = useCallback((date: string) => setState((s) => (s.date === date ? s : { date, nonce: s.nonce })), []);
  const value = useMemo(() => ({ ...state, pick, report }), [state, pick, report]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** null — страница без провайдера (корзина, кабинет агента): блок дат там не используется. */
export function useTourDate(): TourDateValue | null {
  return useContext(Ctx);
}
