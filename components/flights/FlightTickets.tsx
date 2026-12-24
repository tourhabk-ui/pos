'use client';

/**
 * «Билеты на самолёт» под табло (владелец 24.12): две ссылки на Авиасейлс.
 *
 * Стоит после списков рейсов: сюда приходят за задержками, и реклама их не
 * отодвигает. Цен не называем — их знает только Авиасейлс; кто продаёт билет,
 * сказано словами. Маркировка — рядом со ссылками.
 */
import { AVIASALES_DISCLOSURE, aviasalesLink, type AviasalesDirection } from '@/lib/flights/aviasales';
import { trackAffiliateClick } from '@/components/shared/affiliate-click';

const LINKS: Array<{ direction: AviasalesDirection; label: string; place: string }> = [
  { direction: 'to_kamchatka', label: 'На Камчатку', place: 'flights_to' },
  { direction: 'from_kamchatka', label: 'С Камчатки', place: 'flights_from' },
];

export function FlightTickets() {
  return (
    <section className="tickets" aria-labelledby="flight-tickets-title">
      <div>
        <h2 id="flight-tickets-title">Билеты на самолёт</h2>
        <p>Поиск и покупка — на сайте Авиасейлс, билеты продаёт не Ведар.</p>
      </div>
      <div className="tickets-links">
        {LINKS.map((l) => (
          <a
            key={l.direction}
            href={aviasalesLink(l.direction, l.place)}
            target="_blank"
            rel="sponsored nofollow noopener"
            onClick={() => trackAffiliateClick({ partner: 'aviasales', label: `Авиабилеты: ${l.label}`, source: l.place })}
          >
            {l.label}
          </a>
        ))}
      </div>
      <p className="ad">{AVIASALES_DISCLOSURE}</p>
    </section>
  );
}
