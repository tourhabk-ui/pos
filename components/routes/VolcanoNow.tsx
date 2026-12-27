import Link from 'next/link';
import { ACCESS_UNREAD } from '@/lib/safety/access-now';
import { ROUTES_VOLCANO_NOW } from '@/lib/seo/routes-volcano-lead';

/**
 * Обстановка у вулканов из ответа /routes — живой сводкой со временем пересчёта.
 * `now` — фраза по slug места; о вулкане ничего не прочитано — «не знаем» (§4.0),
 * а когда не прочитано ни об одном, это сказано один раз, а не трижды.
 */
export function VolcanoNow({ now }: { now: Readonly<Record<string, string>> }) {
  const unread = ROUTES_VOLCANO_NOW.every((v) => (now[v.slug] ?? ACCESS_UNREAD.own) === ACCESS_UNREAD.own);
  return (
    <div className="mt-4 text-sm leading-relaxed" data-volcano-now>
      <p className="text-[var(--text-primary)]">
        Что действует сейчас, говорит{' '}
        <Link href="/svodka" className="underline hover:text-[var(--accent)]">сводка Ведара</Link>:
      </p>
      {unread ? (
        <p className="mt-2 text-[var(--text-secondary)]">{ACCESS_UNREAD.own}</p>
      ) : (
        <ul className="mt-2 space-y-2 text-[var(--text-secondary)]">
          {ROUTES_VOLCANO_NOW.map((v) => (
            <li key={v.slug}>
              <Link href={`/places/${v.slug}`} className="underline hover:text-[var(--accent)]">{v.label}</Link>
              {'. '}{now[v.slug] ?? ACCESS_UNREAD.own}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
