'use client';

/** Публикации Гло: итог реестра PR-студии. «Не прочитано» и «нет» — разные слова (§4.0). */
import type { PublicationsSummary } from '@/lib/seo-geo/types';
import { plural, publicationsWord, visitsWord } from '../pr-studio/_words';
import { dayRu, num } from './_words';

export default function Publications({ data: p }: { data: PublicationsSummary }) {
  if (p.published + p.waiting + p.other === 0) {
    return <p className="ds-card p-4 text-sm text-[var(--text-secondary)]">В реестре публикаций записей пока нет.</p>;
  }
  return (
    <>
      <div className="ds-card space-y-1 p-4 text-sm tabular-nums">
        <p className="font-semibold">Вышло: {publicationsWord(p.published)}</p>
        {p.waiting > 0 && <p>Ждут одобрения, выхода или модерации: {num(p.waiting)}</p>}
        {p.untagged > 0 && <p>Без меток: {num(p.untagged)}. Переходы с них посчитать нечем.</p>}
        {p.other > 0 && <p>Черновики, идеи и архив: {num(p.other)}</p>}
        {p.published > 0 && <p>
          {/* Нет меток — причина известна и без чтения визитов: сбой её не заслоняет. */}
          {p.tagged === 0
            ? 'Меток нет ни у одной вышедшей публикации, поэтому переходы неизвестны.'
            : p.with_visits === null
              ? 'Переходы не прочитались. Это сбой чтения, а не ноль.'
              : p.with_visits === 0
                ? `За ${p.window_days} дней переходов с публикаций нет.`
                : `Привели людей за ${p.window_days} дней: ${publicationsWord(p.with_visits)}`}
        </p>}
      </div>
      {p.top.length > 0 && (
        <ul aria-label="Публикации с переходами" className="space-y-2">
          {p.top.map((r) => (
            <li key={r.id} className="ds-card p-4 text-sm">
              {r.url
                ? <a href={r.url} target="_blank" rel="noopener noreferrer" className="break-words font-semibold text-[var(--ocean)] underline">{r.title ?? r.url}</a>
                : <span className="break-words font-semibold">{r.title ?? 'Заголовок не записан'}</span>}
              <span className="block tabular-nums text-[var(--text-secondary)]">
                {r.platform} · {r.date ? dayRu(r.date) : 'дата не записана'} · {visitsWord(r.visits)}{r.shared && ' (метки общие с другой публикацией)'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {p.with_visits !== null && p.with_visits > p.top.length && (
        <p className="text-sm text-[var(--text-secondary)]">
          Показаны первые {num(p.top.length)}, ещё {num(p.with_visits - p.top.length)} {plural(p.with_visits - p.top.length, 'публикация', 'публикации', 'публикаций')} — в реестре.
        </p>
      )}
    </>
  );
}
