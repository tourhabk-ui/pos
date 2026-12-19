/**
 * Ссылка со старой страницы на посадочную по той же теме (каннибализация,
 * Сыщик 20.11; карта адресов — LANDING_CROSS_LINKS в lib/landings). Адреса
 * в карте нет — ничего не рисуется.
 */
import Link from 'next/link';
import { pageContainer } from '@/lib/layout/page-width';
import { LANDING_CROSS_LINKS, LANDING_CROSS_LINKS_EXTRA } from '@/lib/landings/landings';

export function LandingCrossLink({ path }: { path: string }) {
  const link = LANDING_CROSS_LINKS[path];
  const extra = LANDING_CROSS_LINKS_EXTRA[path] ?? [];
  const items = link ? [link, ...extra] : extra;
  if (items.length === 0) return null;
  return (
    <nav className={`${pageContainer('reading')} py-4`} aria-label="Подробнее по теме" data-landing-cross-link>
      <p className="ds-card p-4 text-sm">
        Подробнее:{' '}
        {items.map((it, i) => (
          <span key={it.href}>
            {i > 0 && ' · '}
            <Link className="underline font-semibold" style={{ color: 'var(--ocean)' }} href={it.href}>{it.label}</Link>
          </span>
        ))}
      </p>
    </nav>
  );
}
