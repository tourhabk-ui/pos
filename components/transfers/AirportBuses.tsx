/**
 * Блок «Автобусы от аэропорта Елизово» на /transfers (владелец 06.12.2026:
 * «делать и постоянно сверять»). Данные — lib/transport/airport-buses.ts:
 * статичные, с датой проверки и ссылкой на источник у каждого маршрута.
 * Компонент без хуков, рисуется на сервере. Времена не считаются и не
 * кэшируются: что записано в файле — то и показано.
 */

import {
  AIRPORT_BUS_ROUTES,
  AIRPORT_BUSES_CHECKED_AT,
  MINTRANS_PHONE_DISPLAY,
  MINTRANS_PHONE_TEL,
  formatRuDate,
  type AirportBusRoute,
  type BusDirection,
} from '@/lib/transport/airport-buses';

const DAY_LABEL = { weekday: 'Будни', weekend: 'Выходные' } as const;

function Times({ day, times }: { day: 'weekday' | 'weekend'; times: readonly string[] }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:gap-3 sm:items-baseline">
      <span className="text-xs font-semibold text-[var(--text-secondary)] sm:w-24 shrink-0">{DAY_LABEL[day]}</span>
      {times.length > 0 ? (
        <span className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-[var(--text-primary)] tabular-nums" data-bus-times={day}>
          {times.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </span>
      ) : (
        <span className="text-sm text-[var(--text-muted)]">рейс через аэропорт в сообщении не назван</span>
      )}
    </div>
  );
}

function Direction({ d }: { d: BusDirection }) {
  return (
    <div className="mt-3" data-bus-direction={d.id}>
      <h4 className="text-sm font-semibold text-[var(--text-primary)] mb-1">
        Из {d.from} — {d.to}
      </h4>
      <div className="space-y-2">
        <Times day="weekday" times={d.times.weekday} />
        <Times day="weekend" times={d.times.weekend} />
      </div>
      {d.note && <p className="text-xs text-[var(--text-muted)] mt-1">{d.note}</p>}
    </div>
  );
}

function Route({ r, open }: { r: AirportBusRoute; open: boolean }) {
  return (
    <details className="ds-card p-4" open={open} data-bus-route={r.id}>
      <summary className="cursor-pointer min-h-[44px] flex flex-col justify-center">
        <span className="text-base font-semibold text-[var(--text-primary)]">
          №{r.number} · {r.title}
        </span>
        <span className="text-xs text-[var(--text-muted)]">
          {r.kind === 'timetable' ? 'расписание' : 'только время в пути'}
          {r.valid_from ? `, действует с ${formatRuDate(r.valid_from)}` : ''}
        </span>
      </summary>

      <p className="text-sm text-[var(--text-secondary)] mt-2">{r.airport_note}</p>

      {r.kind === 'timetable' ? (
        r.directions.map((d) => <Direction key={d.id} d={d} />)
      ) : (
        <p className="text-sm text-[var(--text-secondary)] mt-3">Расписание уточняйте в Минтрансе.</p>
      )}

      {r.travel && r.travel.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-[var(--text-secondary)] mb-1">Время в пути от аэропорта</p>
          <p className="text-sm text-[var(--text-primary)]">
            {r.travel.map((t) => `${t.to} — ${t.duration}`).join('; ')}
          </p>
          {r.travel_note && <p className="text-xs text-[var(--text-muted)] mt-1">{r.travel_note}</p>}
        </div>
      )}

      <p className="text-xs text-[var(--text-muted)] mt-3">
        Источник:{' '}
        <a href={r.source.url} rel="noopener" target="_blank" className="underline underline-offset-2">
          {r.source.label}
        </a>
        . Проверено {formatRuDate(r.checked_at)}.
      </p>
    </details>
  );
}

export function AirportBuses() {
  return (
    <section id="airport-buses" aria-labelledby="airport-buses-title" className="mb-10 scroll-mt-20">
      <div className="max-w-2xl">
        <h2 id="airport-buses-title" className="ds-h2 mb-2">Автобусы от аэропорта Елизово</h2>
        <p className="text-sm text-[var(--text-secondary)] mb-1">
          Общественные автобусы, которые заезжают в аэропорт. По данным Минтранса Камчатского края, проверено{' '}
          {formatRuDate(AIRPORT_BUSES_CHECKED_AT)}.
        </p>
        <p className="text-sm text-[var(--text-secondary)] mb-3">
          Расписание может измениться — перед поездкой уточните у диспетчера Минтранса:{' '}
          <a href={`tel:${MINTRANS_PHONE_TEL}`} className="underline underline-offset-2 whitespace-nowrap">
            {MINTRANS_PHONE_DISPLAY}
          </a>
          .
        </p>
      </div>
      <div className="grid gap-3 max-w-2xl" data-airport-buses>
        {AIRPORT_BUS_ROUTES.map((r, i) => (
          <Route key={r.id} r={r} open={i === 0} />
        ))}
      </div>
    </section>
  );
}
