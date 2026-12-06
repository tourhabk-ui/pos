import type { Metadata } from 'next';
import { SectionSwipeBar, SAFETY_SECTION_ITEMS } from '@/components/layout/SectionSwipeBar';
import { JsonLd } from '@/components/seo/JsonLd';
import { defaultOgImages } from '@/lib/seo/og-image';
import { safetyHreflang } from '@/lib/zh/pages';
import { getSafetyLiveData, type SafetyLiveData } from '@/app/_home/data';
import { SAFETY_PAGE_ALERTS_LIMIT } from '@/lib/home/radar-summary';
import { safetySnapshotMissingText } from '@/lib/safety/snapshot-missing';
import {
  SAFETY_PAGE_DESCRIPTION,
  SAFETY_PAGE_TITLE,
  safetyArticleJsonLd,
} from '@/lib/seo/safety-page';
import SafetyAbout, { SafetyIntro, SafetyLiveIntro } from './SafetyAbout';
import SafetyClient from './_SafetyClient';

export const dynamic = 'force-dynamic';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

export const metadata: Metadata = {
  title: SAFETY_PAGE_TITLE,
  description: SAFETY_PAGE_DESCRIPTION,
  alternates: { canonical: `${SITE}/safety`, languages: safetyHreflang(SITE) },
  openGraph: {
    images: defaultOgImages(),
    title: SAFETY_PAGE_TITLE,
    description: SAFETY_PAGE_DESCRIPTION,
    url: `${SITE}/safety`,
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'article',
  },
};

/**
 * Живая обстановка — серверный снимок прямо в разметке (план Firecrawl, 07.12).
 *
 * До 07.12 блок стоял в границе ожидания с текстовой заглушкой, и этот
 * текст оставался в HTML рядом с настоящими кодами KVERT: агент без JS читал
 * «идёт загрузка» и оранжевый Шивелуч одновременно. Теперь страница ждёт
 * снимок getSafetyLiveData и сразу отдаёт радар, ленту и отметки времени.
 * Живое обновление — как было: кнопка на радаре и тихий aria-live в клиенте.
 *
 * Снимок не пришёл — нейтральная строка с камчатским временем. Никаких
 * «спокойно» и «нормально»: отсутствие данных не равно отсутствию опасности.
 */
function SafetyLive({ live, at }: { live: SafetyLiveData | null; at: Date }) {
  return (
    <>
      {!live && (
        <p className="text-sm" data-safety-snapshot="missing" style={{ color: 'var(--text-secondary)', margin: '0 0 12px' }}>
          {safetySnapshotMissingText(at)}
        </p>
      )}
      <SafetyClient live={live} />
    </>
  );
}

export default async function SafetyPage() {
  const live = await getSafetyLiveData({ alertsLimit: SAFETY_PAGE_ALERTS_LIMIT }).catch(() => null);
  const at = new Date();
  return (
    <>
      {/* Шапка с SOS и таб-бар — в app/safety/layout.tsx, над скелетом перехода. */}
      <JsonLd data={safetyArticleJsonLd(SITE)} />
      {/* H1 и прямой ответ — в серверном HTML сразу, затем живая обстановка
          (радар), затем статья и FAQ. Бот без JS читает лид в первых абзацах. */}
      <main className="ds-page px-4" style={{ maxWidth: 680, margin: '0 auto', paddingBottom: 96 }}>
        <SectionSwipeBar items={SAFETY_SECTION_ITEMS} label="Разделы безопасности" className="-mx-4" />
        <SafetyIntro />
        <SafetyLiveIntro />
        <SafetyLive live={live} at={at} />
        <SafetyAbout />
      </main>
    </>
  );
}
