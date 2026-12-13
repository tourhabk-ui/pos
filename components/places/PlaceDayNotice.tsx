import type { PlaceDayNotice as Notice } from '@/lib/places/place-status-view';

/**
 * Плашка свежего красного/жёлтого дня места (пересчёт сводок). Не «закрыто»:
 * закрытие — отдельный красный блок PlaceClosureBlock. Сплошная плита без
 * стекла; красная — для красного дня, янтарная — для жёлтого.
 */
export default function PlaceDayNoticeBlock({ notice, asOf }: { notice: Notice; asOf: string | null }) {
  const red = notice.tone === 'red';
  return (
    <section
      role={red ? 'alert' : undefined}
      data-place-day-notice={notice.tone}
      className="rounded-xl px-[14px] py-3"
      style={{
        background: 'var(--bg-card)',
        border: '1px solid ' + (red ? '#FECACA' : 'var(--border)'),
        borderLeft: '5px solid ' + (red ? '#C8102E' : 'var(--warning)'),
      }}
    >
      <p className="text-base font-bold leading-snug text-[var(--text-primary)]">{notice.title}</p>
      {notice.lines.map((l) => (
        <p key={l} className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{l}</p>
      ))}
      <p className="mt-2 text-[12.5px] leading-snug text-[var(--text-muted)]">
        {asOf ?? 'Время пересчёта не записано'}
        {notice.toSvodka && <> · <a href="/svodka" className="underline">сводка Ведара</a></>}
      </p>
    </section>
  );
}
