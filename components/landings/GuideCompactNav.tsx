/**
 * Короткий «Гид по Камчатке» для подвала: ссылки из lib/landings/guide-links.
 * Отдельно от KamchatkaGuide — тот читает реестр посадочных с их текстами, а
 * подвал попадает в браузерный код (30.12).
 */
import Link from 'next/link';
import { FEATURED_GUIDE_LINKS } from '@/lib/landings/guide-links';

export function GuideCompactNav({ omitPaths, hideHeading = false }: { omitPaths?: readonly string[]; hideHeading?: boolean }) {
  const omit = new Set(omitPaths ?? []);
  return (
    <nav aria-label="Гид по Камчатке" data-kamchatka-guide="compact">
      {!hideHeading && (
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)] mb-3">
          Гид по Камчатке
        </p>
      )}
      <ul className="flex flex-wrap gap-x-3 gap-y-1.5">
        {FEATURED_GUIDE_LINKS.filter((l) => !omit.has(l.path)).map((l) => (
          <li key={l.path}>
            <Link href={l.path} className="text-sm text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
