import React from 'react';
import Link from 'next/link';
import { parseTextChunks } from '@/components/shared/DescriptionWithFishLinks';
import { SUMMARY_MAX_CHARS, splitDescription, splitUrls } from '@/lib/routes/description-view';

/**
 * Описание маршрута для телефона (13.12, замечания Эскиза к /routes/[slug]):
 *   - выжимка 3–5 строк видна сразу;
 *   - остаток (выписка из PDF-паспорта) — под нативным <details>: текст в
 *     первом HTML и работает без JS, но экран не душит;
 *   - голый длинный адрес — короткой подписью («Паспорт маршрута (PDF)»), и
 *     [overflow-wrap:anywhere] на колонке: ничто не распирает её шире экрана.
 * Названия рыб по-прежнему ссылками на /fish/… (как в DescriptionWithFishLinks).
 */

function Plain({ text }: { text: string }) {
  const chunks = parseTextChunks(text);
  return (
    <>
      {chunks.map((c, i) =>
        c.species ? (
          <Link
            key={i}
            href={`/fish/${c.species.id}`}
            className="font-medium underline decoration-dotted underline-offset-2 transition-colors hover:no-underline"
            style={{ color: c.species.color, textDecorationColor: `${c.species.color}70` }}
            title={`${c.species.name} — ${c.species.nameLatin}`}
          >
            {c.text}
          </Link>
        ) : (
          <React.Fragment key={i}>{c.text}</React.Fragment>
        ),
      )}
    </>
  );
}

function Paragraph({ text }: { text: string }) {
  return (
    <p className="min-w-0 [overflow-wrap:anywhere]">
      {splitUrls(text).map((piece, i) =>
        piece.kind === 'link' ? (
          <a
            key={i}
            href={piece.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--ocean)] underline underline-offset-2"
          >
            {piece.label}
          </a>
        ) : (
          <Plain key={i} text={piece.text} />
        ),
      )}
    </p>
  );
}

export default function RouteDescription({ paragraphs, fromPassport = false, summaryMax = SUMMARY_MAX_CHARS }: {
  paragraphs: readonly string[];
  /** У маршрута есть паспорт (PDF): остаток — «Полное описание из паспорта». */
  fromPassport?: boolean;
  /** Сколько знаков видно до раскрытия. */
  summaryMax?: number;
}) {
  const { summary, rest } = splitDescription(paragraphs, summaryMax);
  if (summary.length === 0) return null;
  return (
    <section className="min-w-0 [overflow-wrap:anywhere]" data-testid="route-description">
      <div className="min-w-0 space-y-3 text-sm leading-relaxed text-[var(--text-secondary)] md:text-base">
        {summary.map((p, i) => <Paragraph key={i} text={p} />)}
      </div>
      {rest.length > 0 && (
        <details className="group mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)]" data-testid="route-description-more">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-sm font-semibold text-[var(--ocean)]">
            <span>{fromPassport ? 'Полное описание из паспорта' : 'Полное описание'}</span>
            <span aria-hidden="true" className="transition-transform group-open:rotate-180">▾</span>
          </summary>
          <div className="min-w-0 space-y-3 border-t border-[var(--border)] px-3.5 py-3 text-sm leading-relaxed text-[var(--text-secondary)]">
            {rest.map((p, i) => <Paragraph key={i} text={p} />)}
          </div>
        </details>
      )}
    </section>
  );
}
