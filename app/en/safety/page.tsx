import type { Metadata } from 'next';
import Link from 'next/link';
import { Phone } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import BottomNav from '@/components/shared/BottomNav';
import { EnSafetyLive } from '@/components/en/EnSafetyLive';
import { BreadcrumbJsonLd, JsonLd } from '@/components/seo/JsonLd';
import { pageContainer } from '@/lib/layout/page-width';
import { loadEnSafetyLive } from '@/lib/safety/en-safety-live';
import { defaultOgImages } from '@/lib/seo/og-image';
import { liveWebPageJsonLd } from '@/lib/seo/live-page-jsonld';
import {
  EN_EMERGENCY_LANGUAGE_NOTE, EN_EMERGENCY_NUMBER, EN_EMERGENCY_TEXT, EN_RUSSIAN_WORDS, EN_SAFETY_CONTACTS,
  EN_SAFETY_DATE, EN_SAFETY_DESCRIPTION, EN_SAFETY_H1, EN_SAFETY_LEAD, EN_SAFETY_SECTIONS, EN_SAFETY_SOURCES,
  EN_SAFETY_TITLE, EN_SAFETY_URL, enSafetyArticleJsonLd,
} from '@/lib/seo/en-safety-page';
import { safetyHreflang } from '@/lib/zh/pages';

/** /en/safety — безопасность для англоязычного гостя (владелец 24.12). Текст — lib/seo/en-safety-page. */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: EN_SAFETY_TITLE },
  description: EN_SAFETY_DESCRIPTION,
  alternates: { canonical: EN_SAFETY_URL, languages: safetyHreflang('https://vedarai.ru') },
  openGraph: {
    images: defaultOgImages(),
    title: EN_SAFETY_TITLE,
    description: EN_SAFETY_DESCRIPTION,
    url: EN_SAFETY_URL,
    siteName: 'Vedar',
    locale: 'en_US',
    type: 'article',
  },
};

const LINK = 'underline text-[var(--ocean)]';
const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;
const checked = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${EN_SAFETY_DATE}T00:00:00Z`));

export default async function EnSafetyPage() {
  const live = await loadEnSafetyLive();
  const snapshot = liveWebPageJsonLd({ url: EN_SAFETY_URL, name: EN_SAFETY_H1, snapshotAt: live.snapshotAt });

  return (
    <>
      <JsonLd data={enSafetyArticleJsonLd()} />
      {snapshot && <JsonLd data={{ ...snapshot, inLanguage: 'en' }} />}
      <BreadcrumbJsonLd items={[{ name: 'Vedar', url: 'https://vedarai.ru/' }, { name: EN_SAFETY_H1, url: EN_SAFETY_URL }]} />
      <Header />
      <main className="ds-page pt-20 pb-24" lang="en">
        <article className={`${pageContainer('reading')} flex flex-col gap-10`}>
          <header className="flex flex-col gap-3">
            <h1 className="ds-h1">{EN_SAFETY_H1}</h1>
            <p className="text-[var(--text-secondary)]">{EN_SAFETY_LEAD}</p>
          </header>

          <section className="ds-card p-5 flex flex-col gap-3" aria-labelledby="emergency">
            <h2 id="emergency" className="ds-h2">In an emergency</h2>
            <p>
              <a
                href={`tel:${EN_EMERGENCY_NUMBER}`}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-lg border-2 border-[var(--danger)] px-5 font-semibold text-[var(--danger)]"
              >
                <Phone size={18} aria-hidden />
                Call {EN_EMERGENCY_NUMBER}
              </a>
            </p>
            <p className="text-sm">{EN_EMERGENCY_TEXT}</p>
          </section>

          <EnSafetyLive live={live} />

          {EN_SAFETY_SECTIONS.map((s) => (
            <section key={s.id} className="flex flex-col gap-3" aria-labelledby={s.id}>
              <h2 id={s.id} className="ds-h2 scroll-mt-24">{s.heading}</h2>
              {s.paragraphs.map((p) => <p key={p.slice(0, 40)}>{p}</p>)}
            </section>
          ))}

          <section className="flex flex-col gap-3" aria-labelledby="contacts">
            <h2 id="contacts" className="ds-h2">Local rescue contacts</h2>
            <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
              {EN_SAFETY_CONTACTS.map((c) => (
                <li key={c.phone} className="flex flex-wrap items-center justify-between gap-x-4 py-2 text-sm">
                  <span>{c.label}</span>
                  <a className="inline-flex min-h-[44px] items-center font-semibold text-[var(--ocean)] underline" href={tel(c.phone)}>{c.phone}</a>
                </li>
              ))}
            </ul>
            <p className="text-sm text-[var(--text-secondary)]">{EN_EMERGENCY_LANGUAGE_NOTE}</p>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {EN_RUSSIAN_WORDS.map((w) => (
                <div key={w.en}>
                  <dt className="text-[var(--text-secondary)]">{w.en}</dt>
                  <dd><span lang="ru" className="font-semibold">{w.ru}</span> ({w.say})</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="flex flex-col gap-3" aria-labelledby="sources">
            <h2 id="sources" className="ds-h2">Sources</h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Rules and phone numbers checked on <time dateTime={EN_SAFETY_DATE}>{checked}</time>. The official pages are in Russian.
            </p>
            <ul className="flex flex-col gap-2 text-sm">
              {EN_SAFETY_SOURCES.map((s) => (
                <li key={s.label}>
                  {s.href ? <a className={LINK} href={s.href} target="_blank" rel="noopener noreferrer">{s.label}</a> : s.label}
                </li>
              ))}
            </ul>
          </section>

          <nav className="text-sm" aria-label="More in English">
            More in English:{' '}
            <Link className={LINK} href="/en/kamchatka-tours">Kamchatka tours</Link>,{' '}
            <Link className={LINK} href="/en/bear-watching">bear watching</Link>.
          </nav>
        </article>
      </main>
      <BottomNav activePath="/en/safety" />
    </>
  );
}
