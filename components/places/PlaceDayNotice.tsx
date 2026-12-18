import type { ReactNode } from 'react';
import type { PlaceDayNotice as Notice } from '@/lib/places/place-status-view';

/**
 * Плашка свежего красного/жёлтого дня места (пересчёт сводок). Не «закрыто»:
 * закрытие — отдельный красный блок PlaceClosureBlock. Сплошная плита без
 * стекла; красная — для красного дня, янтарная — для жёлтого.
 *
 * Свёрнутый вид (макет Эскиза 19.12, слово владельца 19.12 «блок опасности
 * нужно компактней свернуть» … «на всех карточках»): на виду только заголовок
 * и «Подробнее» справа; причина, время пересчёта и ссылка «сводка Ведара» —
 * под нативным <details>, поэтому весь текст остаётся в серверном HTML.
 */

/** Шеврон кнопки раскрытия; поворачивается при открытом <details>. */
export function PlaceDisclosureChevron() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 transition-transform group-open/disc:rotate-180"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Кнопка раскрытия: область нажатия не меньше 32 px, видна с клавиатуры. */
export const PLACE_DISCLOSURE_SUMMARY_CLASS =
  'flex min-h-[32px] cursor-pointer list-none items-center gap-1 rounded text-[var(--ocean)] outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ocean)] [&::-webkit-details-marker]:hidden';

export function PlaceDayNoticeDetails({ notice, asOf }: { notice: Notice; asOf: string | null }): ReactNode {
  return (
    <>
      {notice.lines.map((l) => (
        <p key={l} className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{l}</p>
      ))}
      <p className="mt-2 text-[12.5px] leading-snug text-[var(--text-muted)]">
        {asOf ?? 'Время пересчёта не записано'}
        {notice.toSvodka && <> · <a href="/svodka" className="underline">сводка Ведара</a></>}
      </p>
    </>
  );
}

export default function PlaceDayNoticeBlock({ notice, asOf }: { notice: Notice; asOf: string | null }) {
  const red = notice.tone === 'red';
  return (
    <section
      role={red ? 'alert' : undefined}
      data-place-day-notice={notice.tone}
      data-place-collapsed=""
      className="rounded-xl px-[14px] py-1"
      style={{
        background: 'var(--bg-card)',
        border: '1px solid ' + (red ? '#FECACA' : 'var(--border)'),
        borderLeft: '5px solid ' + (red ? '#C8102E' : 'var(--warning)'),
      }}
    >
      <details className="group/disc">
        <summary className={PLACE_DISCLOSURE_SUMMARY_CLASS + ' justify-between gap-3 py-1'}>
          <span className="min-w-0 text-base font-bold leading-snug text-[var(--text-primary)]">{notice.title}</span>
          <span className="inline-flex min-h-[32px] shrink-0 items-center gap-1 whitespace-nowrap text-sm font-semibold">
            Подробнее
            <PlaceDisclosureChevron />
          </span>
        </summary>
        <div className="w-full pb-2" data-place-day-notice-details>
          <PlaceDayNoticeDetails notice={notice} asOf={asOf} />
        </div>
      </details>
    </section>
  );
}
