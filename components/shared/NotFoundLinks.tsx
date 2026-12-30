'use client';

/**
 * Ссылки экрана 404. Клиентский файл ради веса, а не поведения (30.12): экран 404
 * вшит в ответ каждой страницы, и Link из серверного файла Next записывал за
 * кодом главной — его грузили все страницы без своих серверных ссылок (/places).
 */
import Link from 'next/link';

const LINKS = [
  { href: '/', label: 'На главную' },
  { href: '/catalog', label: 'Туры операторов' },
  { href: '/map', label: 'Карта Камчатки' },
  { href: '/sos', label: 'SOS и безопасность' },
] as const;

export function NotFoundLinks() {
  return (
    <nav aria-label="Куда перейти" className="flex flex-wrap justify-center gap-3">
      {LINKS.map((link, i) => (
        <Link
          key={link.href}
          href={link.href}
          className={
            i === 0
              ? 'inline-flex items-center justify-center px-6 py-3 min-h-[44px] text-sm bg-[var(--accent)] text-[var(--bg-card)] font-bold rounded-xl hover:bg-[var(--accent)]/90 transition-colors'
              : 'inline-flex items-center justify-center px-6 py-3 min-h-[44px] text-sm border border-[var(--border)] text-[var(--text-primary)] font-semibold rounded-xl hover:bg-[var(--bg-hover)] transition-colors'
          }
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
