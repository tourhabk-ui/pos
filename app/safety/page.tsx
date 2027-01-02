import type { Metadata } from 'next';
import { Suspense, cache } from 'react';
import { SectionSwipeBar, SAFETY_SECTION_ITEMS } from '@/components/layout/SectionSwipeBar';
import { JsonLd } from '@/components/seo/JsonLd';
import { topicOgImage, topicOgImages } from '@/lib/seo/og-image';
import { safetyHreflang } from '@/lib/zh/pages';
import { getSafetyLiveData } from '@/app/_home/data';
import { RadarSkeleton } from '@/components/safety/RadarSkeleton';
import { SAFETY_PAGE_ALERTS_LIMIT } from '@/lib/home/radar-summary';
import { safetySnapshotMissingText } from '@/lib/safety/snapshot-missing';
import {
  SAFETY_PAGE_DESCRIPTION,
  SAFETY_PAGE_TITLE,
  safetyArticleJsonLd,
} from '@/lib/seo/safety-page';
import { pageContainer } from '@/lib/layout/page-width';
import SafetyAbout, { SafetyIntro, SafetyLiveIntro } from './SafetyAbout';
import { MaxPromoCard } from '@/components/shared/MaxPromoCard';
import SafetyClient from './_SafetyClient';
import SafetySnapshotJsonLd from './SafetySnapshotJsonLd';

export const dynamic = 'force-dynamic';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

export const metadata: Metadata = {
  title: SAFETY_PAGE_TITLE,
  description: SAFETY_PAGE_DESCRIPTION,
  alternates: { canonical: `${SITE}/safety`, languages: safetyHreflang(SITE) },
  openGraph: {
    images: topicOgImages('safety'),
    title: SAFETY_PAGE_TITLE,
    description: SAFETY_PAGE_DESCRIPTION,
    url: `${SITE}/safety`,
    siteName: 'Ведар',
    locale: 'ru_RU',
    type: 'article',
  },
  twitter: {
    card: 'summary_large_image',
    title: SAFETY_PAGE_TITLE,
    description: SAFETY_PAGE_DESCRIPTION,
    images: topicOgImages('safety').map((i) => i.url),
  },
};

// Одно чтение на запрос: его берут и сама обстановка, и разметка со временем
// снимка (React `cache` отдаёт им общий результат — база спрашивается раз).
const loadSafetyLive = cache(() =>
  getSafetyLiveData({ alertsLimit: SAFETY_PAGE_ALERTS_LIMIT }).catch(() => null),
);

/**
 * Живая обстановка — серверный снимок радара, ленты и отметок времени.
 *
 * Страница не ждёт снимок до первого байта: H1, лид и вкладки разделов уходят
 * сразу, радар приходит в том же ответе следом (<Suspense>). Fallback — скелет
 * без слов ровно по размеру радара (план Firecrawl 07.12, Эскиз): текст
 * «Загрузка обстановки…» агент без JS читал рядом с настоящими кодами KVERT.
 * Живое обновление — как было: кнопка на радаре и тихий aria-live в клиенте.
 *
 * Снимок не пришёл — нейтральная строка с камчатским временем. Никаких
 * «спокойно» и «нормально»: отсутствие данных не равно отсутствию опасности.
 */
async function SafetyLive() {
  const live = await loadSafetyLive();
  const at = new Date();
  return (
    <>
      {!live && (
        <p className="text-sm" data-safety-snapshot="missing" style={{ color: 'var(--text-secondary)', margin: '0 0 12px' }}>
          {safetySnapshotMissingText(at)}
        </p>
      )}
      <SafetyClient live={live} pushConfigured={pushConfigured()} />
    </>
  );
}

/**
 * Сервер знает, настроен ли push (ключ VAPID, публичный и приватный) — тот же
 * ответ, что у /api/push/vapid-public-key. Нет ключа — кнопки подписки нет и в
 * серверном HTML, а не «есть в SSR и пропала после гидратации». Страница
 * force-dynamic, значит читается среда выполнения, а не сборки.
 */
function pushConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_VAPID_KEY ?? '').trim() && !!(process.env.VAPID_PRIVATE_KEY ?? '').trim();
}

export default function SafetyPage() {
  return (
    <>
      {/* Шапка с SOS и таб-бар — в app/safety/layout.tsx, над скелетом перехода. */}
      <JsonLd data={safetyArticleJsonLd(SITE, topicOgImage('safety').url)} />
      {/* Время снимка данных для поисковиков: только разметка, ничего видимого. */}
      <Suspense fallback={null}>
        <SafetySnapshotJsonLd site={SITE} load={loadSafetyLive} />
      </Suspense>
      {/* H1 и прямой ответ — в серверном HTML сразу, затем живая обстановка
          (радар), затем статья и FAQ. Бот без JS читает лид в первых абзацах. */}
      <main className={`ds-page ${pageContainer('showcase')}`} style={{ paddingBottom: 96 }}>
        <SectionSwipeBar items={SAFETY_SECTION_ITEMS} label="Разделы безопасности" className="-mx-4" />
        <SafetyIntro />
        <SafetyLiveIntro />
        <Suspense fallback={<RadarSkeleton />}>
          <SafetyLive />
        </Suspense>
        <SafetyAbout />
        {/* Карточка MAX — в самом низу /safety, после статьи; радар, алерты МЧС/KVERT и SOS · 112 в шапке не тронуты. */}
        <MaxPromoCard section="safety" className="mt-8 lg:max-w-3xl" />
      </main>
    </>
  );
}
