import Link from 'next/link';
import { fishMonthRows } from '@/lib/fish/month-rows';
import { kamchatkaMonth } from '@/lib/fish/kamchatka-now';
import { FishOpenGdeLovit } from '@/components/fish/FishOpenGdeLovit';

/** Короткий ответ «когда ехать на рыбалку» по месяцам; таблица по видам — ниже (#4589). */
export function FishMonths() {
  const now = kamchatkaMonth();
  return (
    <section className="ds-card mt-4 p-4" id="kogda-na-rybalku" aria-labelledby="h-months" data-fish-months="">
      <h2 id="h-months" className="ds-h2 mb-2" style={{ fontFamily: 'var(--font-playfair)' }}>
        Когда ехать на рыбалку?
      </h2>
      <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {fishMonthRows().map((r) => {
          const current = now >= r.from && now <= r.to;
          return (
            <li key={r.from} aria-current={current ? 'date' : undefined} className="text-[var(--text-secondary)]">
              <b className={current ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'}>{r.label}:</b>{' '}
              {r.fish.length === 0
                ? 'голец'
                : r.fish.map((f, i) => (
                  <span key={f.href}>
                    {i > 0 && ', '}
                    <Link href={f.href} className="underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--accent)]">{f.name}</Link>
                  </span>
                ))}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Голец — круглый год, чавыча — до 15 июля. Лососей ловят только в официальные сроки и по путёвке: в 2026 году — с 1 июня по 31 октября, на Паратунке и Аваче — с 5 июля.{' '}
        <a href="#kalendar-rybalki" className="font-medium text-[var(--accent)] hover:underline">Где и чем ловить — в таблице</a>
      </p>
      {/* Где ловить — короткий ответ наверху: раздел «Где ловить на Камчатке?» стоит ниже туров (27.12.2026). */}
      <p className="mt-2 text-sm text-[var(--text-secondary)]" data-fish-where-short="">
        <b className="text-[var(--text-primary)]">Где ловить:</b>{' '}
        Быстрая — на машине, около 160 км от Петропавловска-Камчатского; Жупанова, Колпакова и Опала — обычно вертолётом; морская рыбалка — с катера из Авачинской бухты.{' '}
        <a href="#gde-lovit" className="font-medium text-[var(--accent)] hover:underline">Подробнее о местах ловли</a>
      </p>
      <FishOpenGdeLovit />
    </section>
  );
}
