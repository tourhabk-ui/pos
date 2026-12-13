import React from 'react';
import { publicExternalHref } from '@/lib/seo/public-external-href';

/**
 * Блок закрытия места (макет Эскиза v2 04-place-stalo, слово владельца 12.12).
 *
 * Сплошной, без стекла и прозрачности: белая (`--bg-card`) плита, красная
 * полоса слева. Рисуется только при закрытии КОНКРЕТНО этого места:
 *  - проверенное закрытие из lib/routes/closures (`closed: true`) — с датой
 *    сверки и первоисточниками;
 *  - закрытие, которое поставил человек в статусе места (`is_open = false`),
 *    — с временем пересчёта и ссылкой на сводку.
 * Метка — строчными, без капса (сторож place-card-speaks-human: капс читается
 * как прибор); её вес — жирность и цвет.
 * Статус без запрета (`tone="notice"`) — та же раскладка, но без красного:
 * красный цвет здесь значит «закрыто», и ничего больше.
 */
export interface PlaceClosureSource { label: string; url: string }

export default function PlaceClosureBlock({
  label,
  title,
  text,
  asOf,
  sources,
  tone = 'closed',
}: {
  label: string;
  title: string;
  text: string;
  /** Подпись даты: «Проверено на 21.11.2026» / «Сводки пересчитаны 13.12, 11:18». */
  asOf: string;
  sources: ReadonlyArray<PlaceClosureSource>;
  tone?: 'closed' | 'notice';
}) {
  const closed = tone === 'closed';
  return (
    <section
      role={closed ? 'alert' : undefined}
      data-place-closure={tone}
      className="rounded-xl px-[14px] py-3"
      style={{
        background: 'var(--bg-card)',
        border: `1px solid ${closed ? '#FECACA' : 'var(--border)'}`,
        borderLeft: `5px solid ${closed ? '#C8102E' : 'var(--warning)'}`,
      }}
    >
      <p className="text-[13px] font-bold" style={{ color: closed ? '#B91C1C' : 'var(--text-secondary)' }}>
        {label}
      </p>
      <p className="mt-1 text-base font-bold leading-snug text-[var(--text-primary)]">{title}</p>
      <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{text}</p>
      <p className="mt-2 text-[12.5px] leading-snug text-[var(--text-muted)]">
        {asOf}
        {sources.length > 0 && <> · Источники:{' '}</>}
        {sources.map((s, i) => {
          const ext = /^https?:/.test(s.url) ? publicExternalHref(s.url) : null;
          return (
            <React.Fragment key={s.url + i}>
              {i > 0 && ', '}
              {ext ? (
                <a href={ext} target="_blank" rel="noopener noreferrer" className="underline">{s.label}</a>
              ) : s.url.startsWith('/') ? (
                <a href={s.url} className="underline">{s.label}</a>
              ) : s.label}
            </React.Fragment>
          );
        })}
      </p>
    </section>
  );
}
