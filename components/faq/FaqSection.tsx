/**
 * Блок «Вопросы и ответы» на карточке (слово владельца 17.11 «2 да но
 * аккуратно»). Видимые вопросы и разметка FAQPage — из одного массива: в
 * разметке нет ничего, чего человек не видит на странице. Вопросов нет —
 * блока и разметки нет.
 *
 * Ответы собирает модуль своей сущности (`lib/tours/tour-faq`,
 * `lib/places/place-faq`), а не этот компонент: он только рисует.
 */
import React from 'react';
import { FAQJsonLd } from '@/components/seo/JsonLd';
import type { FaqItem } from '@/lib/seo/faq';

export default function FaqSection({ items, heading, collapsible = false }: {
  items: readonly FaqItem[];
  heading: React.ReactNode;
  /**
   * Свёрнутый список на нативном `<details>` (макет Эскиза v2, карточка тура):
   * ответы лежат в серверном HTML и без скрипта, разметка FAQPage — из того же
   * массива, что и видимый список.
   */
  collapsible?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <section data-testid="faq-section">
      {heading}
      {collapsible ? (
        <div className="ds-card px-5 divide-y divide-[var(--border)]" data-faq-collapsible>
          {items.map((it) => (
            <details key={it.question} className="group">
              <summary className="flex min-h-[46px] cursor-pointer list-none items-center justify-between gap-3 py-2 font-semibold text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
                <span>{it.question}</span>
                <span aria-hidden className="shrink-0 text-xl text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
              </summary>
              <p className="pb-3 text-sm leading-relaxed text-[var(--text-secondary)]">{it.answer}</p>
            </details>
          ))}
        </div>
      ) : (
        <dl className="ds-card p-5 divide-y divide-[var(--border)]">
          {items.map((it) => (
            <div key={it.question} className="py-3 first:pt-0 last:pb-0">
              <dt className="font-semibold text-[var(--text-primary)]">{it.question}</dt>
              <dd className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{it.answer}</dd>
            </div>
          ))}
        </dl>
      )}
      <FAQJsonLd questions={items.map(({ question, answer }) => ({ question, answer }))} />
    </section>
  );
}
