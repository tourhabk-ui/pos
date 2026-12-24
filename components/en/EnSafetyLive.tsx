/** Живой блок /en/safety: предупреждения и вулканы. Серверный. Данные — lib/safety/en-safety-live. */
import Link from 'next/link';
import type { EnSafetyLive as Live, EnScaleColor, EnScaleState, EnVolcano } from '@/lib/safety/en-safety-live';

const DOT: Record<EnScaleColor, string> = {
  green: 'var(--success)', yellow: 'var(--warning)', orange: 'var(--level-high)', red: 'var(--danger)',
};
const RADAR = 'underline font-semibold text-[var(--ocean)]';

export function enStamp(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kamchatka',
  }).format(new Date(iso)).replace(' at ', ', ');
}

function Scale({ value, none }: { value: EnScaleColor | null; none: string }) {
  if (!value) return <span className="text-[var(--text-secondary)]">{none}</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DOT[value] }} />
      {value}
    </span>
  );
}

function VolcanoTable({ items, kvertState, surveyState }: { items: EnVolcano[]; kvertState: EnScaleState; surveyState: EnScaleState }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-[var(--text-secondary)]">
        <tr>
          <th scope="col" className="py-2 pr-3 font-normal">Volcano</th>
          <th scope="col" className="py-2 pr-3 font-normal">KVERT (ash)</th>
          <th scope="col" className="py-2 font-normal">Geophysical Survey</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
        {items.map((v) => (
          <tr key={v.name}>
            <th scope="row" className="py-2.5 pr-3 font-semibold">{v.name}</th>
            <td className="py-2.5 pr-3">
              <Scale value={v.kvert} none={kvertState === 'ok' ? 'no code' : 'unknown'} />
              {v.ashKm ? <span className="text-[var(--text-secondary)]">, ash up to {v.ashKm} km</span> : null}
            </td>
            <td className="py-2.5"><Scale value={v.survey} none={surveyState === 'ok' ? 'not listed' : 'unknown'} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Чего о вулканах не знаем — словами, а не пустыми клетками таблицы. */
function volcanoNote({ kvertState, surveyState }: { kvertState: EnScaleState; surveyState: EnScaleState }): string {
  return [
    kvertState === 'stale' && 'KVERT codes here are out of date and may not be current.',
    kvertState === 'unread' && 'We could not load the KVERT codes.',
    surveyState === 'stale' && 'The latest Geophysical Survey report is out of date, so its colours are not shown.',
    surveyState === 'unread' && 'We could not load the Geophysical Survey report.',
    kvertState === 'ok' && surveyState === 'ok' && 'We could not check the latest KVERT bulletins, so a code may have changed.',
    'This list may be incomplete.',
  ].filter(Boolean).join(' ');
}

export function EnSafetyLive({ live }: { live: Live }) {
  const bans = (live.alerts ?? []).filter((a) => a.en);
  const rest = (live.alerts ?? []).filter((a) => !a.en);
  return (
    <section className="flex flex-col gap-6" aria-labelledby="now">
      <div className="flex flex-col gap-1">
        <h2 id="now" className="ds-h2">What is happening now</h2>
        <p className="text-sm text-[var(--text-secondary)]">
          {live.snapshotAt
            ? <>Data collected <time dateTime={live.snapshotAt}>{enStamp(live.snapshotAt)}</time>, Kamchatka time (UTC+12).</>
            : 'We could not tell when this data was collected.'}
        </p>
      </div>

      <div className="flex flex-col gap-2" data-en-alerts="">
        <h3 className="text-base font-semibold">Alerts</h3>
        {live.alerts === null ? (
          <p>We could not load the alerts. This does not mean all is calm: check the official warnings listed under Sources.</p>
        ) : live.alerts.length === 0 ? (
          <p>There are no current alerts that change travel plans.</p>
        ) : (
          <>
            {bans.length > 0 && (
              <ul className="flex flex-col gap-2">
                {bans.map((a) => <li key={a.ru} className="border-l-2 border-[var(--danger)] pl-3 font-semibold">{a.en}</li>)}
              </ul>
            )}
            {rest.length > 0 && (
              <>
                <p className="text-sm text-[var(--text-secondary)]">
                  {bans.length > 0 ? `${rest.length} more, shown` : 'Shown'} in Russian, as the sources published them. Your browser can translate this page.
                </p>
                <ul className="flex flex-col gap-2 text-sm" lang="ru">
                  {rest.map((a) => <li key={a.ru} className="border-l-2 border-[var(--warning)] pl-3">{a.ru}</li>)}
                </ul>
              </>
            )}
            {live.alertsMore > 0 && (
              <p data-en-alerts-more="">
                {live.alertsMore} more {live.alertsMore === 1 ? 'alert is' : 'alerts are'} in force and not shown here.{' '}
                <Link className={RADAR} href="/safety/incidents" hrefLang="ru">See the full list (in Russian)</Link>.
              </p>
            )}
          </>
        )}
      </div>

      <div className="flex flex-col gap-2" data-en-volcanoes="">
        <h3 className="text-base font-semibold">Volcanoes above normal</h3>
        {!live.volcanoes ? (
          <p>We could not load the volcano codes. This does not mean the volcanoes are quiet.</p>
        ) : (
          <>
            {live.volcanoes.items.length > 0
              ? <VolcanoTable {...live.volcanoes} />
              : <p>{live.volcanoes.complete ? 'No volcano is above normal on either scale.' : 'No raised codes in the data we have.'}</p>}
            {!live.volcanoes.complete && (
              <p className="border-l-2 border-[var(--warning)] pl-3 text-sm" data-en-volcano-note="">{volcanoNote(live.volcanoes)}</p>
            )}
          </>
        )}
      </div>

      <p className="text-sm">
        More detail in Russian: <Link className={RADAR} href="/safety" hrefLang="ru">live safety radar</Link>.
      </p>
    </section>
  );
}
