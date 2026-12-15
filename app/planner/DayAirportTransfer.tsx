'use client';

/**
 * «Трансфер аэропорт Елизово» — строка Kiwitaxi у первого и последнего дня
 * планера. Данные приходят с сервера пропом (app/planner/page.tsx):
 * null — флаг PLANNER_TRANSFER_ENABLED выключен или нет партнёрской ссылки
 * с erid / строки маркировки, тогда не рисуется ничего.
 *
 * Цены нет: партнёрского API цен Kiwitaxi нет, выдуманных цен не пишем.
 * Маркировка: метка «Реклама», строка рекламодателя и erid из ссылки.
 * В ссылке нет данных туриста.
 */

import { createContext, useContext } from 'react';
import { Car, ExternalLink } from 'lucide-react';
import {
  TRANSFER_LEG_TEXT, transferLegsForDay, type PlannerTransferOffer,
} from '@/lib/planner/planner-transfer';

export type { PlannerTransferOffer };

const TransferCtx = createContext<PlannerTransferOffer | null>(null);

export function PlannerTransferProvider({ offer, children }: { offer: PlannerTransferOffer | null; children: React.ReactNode }) {
  return <TransferCtx.Provider value={offer}>{children}</TransferCtx.Provider>;
}

export function DayAirportTransfer({ index, total }: { index: number; total: number }) {
  const offer = useContext(TransferCtx);
  if (!offer) return null;
  const legs = transferLegsForDay(index, total);
  if (legs.length === 0) return null;
  return (
    <section className="mx-3 mb-2.5 mt-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden"
      aria-label="Трансфер аэропорт Елизово" data-testid="airport-transfer">
      <ul className="divide-y divide-[var(--border)]">
        {legs.map((leg) => (
          <li key={leg} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-testid={`airport-transfer-${leg}`}>
            <Car className="w-4 h-4 shrink-0 text-[#003580]" aria-hidden="true" />
            <p className="flex-1 min-w-[160px] text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
              {TRANSFER_LEG_TEXT[leg]}
            </p>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded border border-[var(--border)] text-[var(--text-secondary)]">Реклама</span>
            <a href={offer.href} target="_blank" rel="sponsored nofollow noopener noreferrer"
              className="inline-flex items-center justify-center gap-1 min-h-[40px] rounded-md px-3 text-[13px] font-semibold whitespace-nowrap text-white bg-[#003580] hover:bg-[#002a66] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#003580]">
              Выбрать трансфер на Kiwitaxi
              <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
      <p className="px-3 pb-2 text-[11px] text-[var(--text-secondary)]">
        {offer.disclosure.replace(/\.\s*$/, '')}. erid: {offer.erid}
      </p>
    </section>
  );
}
