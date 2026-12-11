import Link from 'next/link';
import type { RelatedTourItem } from '@/lib/tours/related-tours';
import { RELATED_MIN } from '@/lib/tours/related-pick';

/**
 * «Похожие туры» под сеткой карточки тура (спецификация Эскиза 07.12):
 * H2 тем же стилем, что «Отзывы» (`SectionTitle` карточки), четыре обычные
 * ссылки без миниатюр. Название — ссылка `--accent` (#006CE4), ниже строка
 * «оператор · вид · длительность». Без цен и без сравнений. 1440 — сетка 2×2,
 * телефон — один столбец, строка не ниже 44 px. Меньше двух — блока нет.
 *
 * Стоит после всей сетки «рассказ + форма #booking», поэтому на телефоне идёт
 * ниже «Оставить заявку»; отступ сверху — чтобы липкая форма на 1440 не
 * наезжала в момент, когда отлипает. Серверный компонент: ссылки в HTML.
 */
export function RelatedTours({ items }: { items: readonly RelatedTourItem[] | null | undefined }) {
  if (!items || items.length < RELATED_MIN) return null;
  return (
    <section className="mt-16 lg:mt-24" aria-labelledby="related-tours-title" data-testid="related-tours">
      <h2
        id="related-tours-title"
        className="mb-4 flex items-center gap-2.5 text-[var(--text-primary)]"
        style={{ fontFamily: 'var(--font-playfair)', fontWeight: 700, fontSize: 'clamp(20px,2.6vw,26px)', letterSpacing: '-0.02em' }}
      >
        Похожие туры
      </h2>
      <ul className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-14 border-t border-[var(--border)]">
        {items.map((t) => (
          <li key={t.id} className="border-b border-[var(--border)]">
            <Link
              href={t.href}
              className="group flex min-h-[44px] flex-col justify-center gap-0.5 py-3 no-underline hover:no-underline"
            >
              <span className="text-[17px] font-semibold leading-snug text-[var(--accent)] group-hover:underline">{t.title}</span>
              {t.meta && <span className="text-sm text-[var(--text-secondary)]">{t.meta}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
