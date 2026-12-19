/**
 * Блок реальных туров к Ключевской на сезон 2027 (UX-спецификация Эскиза 19.12.2026).
 * Ставится после «Как увидеть вулкан, если к нему нельзя подходить?» и перед FAQ.
 * Только реальные факты каталога, без размера группы и без слова «бесплатно».
 */
import Link from 'next/link';
import type { KlyuchevskayaTourCard } from '@/lib/landings/klyuchevskaya-status';

export function KlyuchevskayaToursBlock({ tours }: { tours: readonly KlyuchevskayaTourCard[] }) {
  if (tours.length === 0) return null;
  return (
    <section
      aria-labelledby="klyuchevskaya-tours-heading"
      data-klyuchevskaya-tours=""
      className="space-y-3"
    >
      <div className="space-y-1">
        <h2
          id="klyuchevskaya-tours-heading"
          className="font-playfair text-2xl font-bold"
          style={{ color: 'var(--text-primary)' }}
        >
          Туры к Ключевской на сезон 2027
        </h2>
        <p className="text-sm text-[var(--text-secondary)]">
          Туры идут в летний сезон и зависят от фактической обстановки на вулкане и допусков парка.
        </p>
      </div>

      <ul className="flex flex-col gap-2.5">
        {tours.map((t) => (
          <li
            key={t.slug}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-3"
          >
            <Link
              href={t.href}
              className="block text-[15px] font-semibold leading-snug text-[var(--ocean)] underline"
            >
              {t.title}
            </Link>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{t.operatorName}</p>
            <p className="mt-1 text-sm font-medium text-[var(--text-primary)] tabular-nums">
              {[t.daysLabel, t.difficultyLabel, t.seasonLabel, t.priceLabel].join(' · ')}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
