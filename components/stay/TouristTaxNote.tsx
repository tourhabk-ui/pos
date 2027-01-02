/**
 * Справка о туристическом налоге под витриной жилья (/accommodations).
 * Серверный компонент без состояния: факт виден в HTML без JS. Текст и
 * источник — из lib/stay/tourist-tax.ts, чтобы страница, FAQ и ответы
 * агентов не разошлись.
 */
import { pageContainer } from '@/lib/layout/page-width';
import { TOURIST_TAX_PKGO } from '@/lib/stay/tourist-tax';

export function TouristTaxNote() {
  const t = TOURIST_TAX_PKGO;
  return (
    <aside className={`${pageContainer('reading')} py-2`} aria-label="Туристический налог" data-tourist-tax-note>
      <p className="ds-card p-4 text-sm leading-relaxed">
        <span className="font-semibold">Туристический налог. </span>
        {t.sentence} {t.othersSentence}{' '}
        <span className="text-[var(--text-secondary)]">
          Источник:{' '}
          <a className="underline" style={{ color: 'var(--ocean)' }} href={t.sourceUrl} target="_blank" rel="noopener noreferrer">
            {t.sourceTitle}
          </a>
          , проверено {t.checkedAt}.
        </span>
      </p>
    </aside>
  );
}
