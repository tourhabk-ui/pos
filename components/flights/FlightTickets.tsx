'use client';

/**
 * «Купить билеты на Авиасейлс» над табло (владелец 24.12: «аккуратней и сверху»).
 *
 * Одна строка: предупреждения табло стоят выше неё, вкладки рейсов — сразу под
 * ней. Цен не называем — их знает только Авиасейлс. Пометка «Реклама» видна
 * всегда; нажатие на неё открывает рекламодателя, ИНН и erid.
 */
import { useState } from 'react';
import { ExternalLink, Ticket } from 'lucide-react';
import { AVIASALES_DISCLOSURE, aviasalesLink } from '@/lib/flights/aviasales';
import { trackAffiliateClick } from '@/components/shared/affiliate-click';

export function FlightTickets() {
  const [open, setOpen] = useState(false);
  return (
    <aside className="tickets" aria-label="Билеты на самолёт">
      <div className="tickets-row">
        <a
          href={aviasalesLink('flights')}
          target="_blank"
          rel="sponsored nofollow noopener"
          onClick={() => trackAffiliateClick({ partner: 'aviasales', label: 'Авиабилеты на табло', source: 'flights' })}
        >
          <Ticket size={18} aria-hidden="true" />
          <span>Купить билеты на Авиасейлс</span>
          <ExternalLink size={14} aria-hidden="true" />
        </a>
        <button type="button" aria-expanded={open} aria-controls="tickets-ad" onClick={() => setOpen((v) => !v)}>
          Реклама
        </button>
      </div>
      <p id="tickets-ad" className="ad" hidden={!open}>{AVIASALES_DISCLOSURE}</p>
    </aside>
  );
}
