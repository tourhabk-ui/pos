import type { Metadata } from 'next';
import { brandedTitle, fitTitle, PARK_TITLE_TAILS } from '@/lib/seo/title-fit';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { Header } from '@/components/layout/Header';
import { loadParkPage, type ParkPageData } from '@/lib/parks/park-page';
import { defaultOgImages } from '@/lib/seo/og-image';
import { chronicleForPark } from '@/lib/chronicle/articles';
import ParkClient from './_ParkClient';
import { JsonLd, BreadcrumbJsonLd } from '@/components/seo/JsonLd';
import { parkJsonLd } from '@/lib/parks/park-jsonld';
import { webPageModifiedJsonLd } from '@/lib/seo/record-modified';
import { parkMetaDescription } from '@/lib/parks/park-meta';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

// Карточка парка собирается на сервере (аудит 01.10): прежде страница была
// оболочкой, а содержимое клиент тянул из API в браузере — поисковик видел
// 12–13 слов без заголовка. Рендер на запросе: справочник и маршруты живые.
export const dynamic = 'force-dynamic';

/**
 * Один поход в базу на рендер: метаданные и страница зовут загрузчик
 * независимо. 'failed' — база не ответила; null — парка нет.
 */
const getPark = cache(async (slug: string): Promise<ParkPageData | null | 'failed'> => {
  try {
    return await loadParkPage(slug);
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error('[park] парк не прочитан:', slug, `sqlstate=${err?.code ?? 'нет'}`, err?.message ?? String(e));
    return 'failed';
  }
});

export async function generateMetadata(
  { params }: { params: Promise<{ slug: string }> },
): Promise<Metadata> {
  const { slug } = await params;
  const park = await getPark(slug);
  if (park === null) return { title: 'Парк не найден', robots: { index: false, follow: false } };
  const name = park === 'failed' ? 'Природный парк Камчатки' : park.displayName;
  // Полный хвост давал 70–78 знаков с « | Ведар» — выдача резала (аудит 01.10).
  const title = fitTitle(name, PARK_TITLE_TAILS);
  // Название — первым словом (прежнее «для ${name}» ломало падеж), дальше только
  // то, что парк показывает на странице (lib/parks/park-meta, 12.12).
  const description = parkMetaDescription({ name, needsPermit: park !== 'failed' && Boolean(park.permit_url), slug: park !== 'failed' ? park.slug : slug });
  return {
    title: brandedTitle(title),
    description,
    alternates: { canonical: `/park/${slug}` },
    openGraph: {
      title,
      description,
      url: `/park/${slug}`,
      siteName: 'Ведар',
      locale: 'ru_RU',
      type: 'website',
      images: defaultOgImages(),
    },
  };
}

export default async function ParkPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const park = await getPark(slug);
  if (park === null) notFound();

  return (
    <>
      <Header />
      {park === 'failed' ? (
        <main className="ds-page pt-24 pb-10 text-center">
          <p className="text-[var(--text-secondary)]">Не удалось загрузить карточку парка. Обновите страницу.</p>
        </main>
      ) : (
        <>
        {/* Ориентир <main> страницы парка (Сыщик 14.12). display: contents — коробки нет, вёрстка прежняя. */}
        <main id="park-main" className="contents">
        <JsonLd data={parkJsonLd(park, SITE)} />
        {/* Хлебные крошки (seomator 20.11: у места, маршрута и тура были, у парка нет). */}
        <BreadcrumbJsonLd items={[
          { name: 'Главная', url: SITE },
          { name: 'Парки, заповедники и заказники Камчатки', url: `${SITE}/park` },
          { name: park.displayName, url: `${SITE}/park/${park.slug}` },
        ]} />
        {/* Дата правки записи парка — узлом WebPage: у Park нет dateModified
            (lib/seo/record-modified). Поля нет — узла нет. */}
        {(() => {
          const ld = webPageModifiedJsonLd({
            url: `${SITE}/park/${park.slug}`,
            name: park.displayName,
            dateModified: park.updatedAt,
            mainEntityId: `${SITE}/park/${park.slug}#park`,
          });
          return ld ? <JsonLd data={ld} /> : null;
        })()}
        {/* В карточку уходят только заголовок, годы и лид: тексты статей
            летописи в клиентский бандл не нужны. */}
        <ParkClient
          park={park}
          chronicle={chronicleForPark(slug).map(({ slug: s, title, period, lead }) => ({ slug: s, title, period, lead }))}
        />
        {/* Посадочная по теме парка (Сыщик, 21.11: пропуск «Устой-М» у «Вилючинского»). */}
        <LandingCrossLink path={`/park/${park.slug}`} />
        </main>
        </>
      )}
    </>
  );
}
