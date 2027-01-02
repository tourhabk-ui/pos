/**
 * «Восхождение на Авачинский вулкан» — топ-3 SEO + GEO + UX апгрейд (19.12.2026,
 * объединённый бриф Сыщика и Эскиза):
 *  - живой статус KVERT, погоды (/weather/avachinsky) и МЧС (/svodka) в первом экране;
 *  - сетка 7 проверенных параметров маршрута сразу после лида;
 *  - закреплённая витрина туров (сначала профильное восхождение 18 000 ₽, затем
 *    многодневные и альтернативы по перевалу/облёту) + TouristTrip/Offer JSON-LD;
 *  - свежая дата обновления (liveModifiedAt).
 * Высота — 2751 м по KVERT, как во всём сайте (1479).
 */
import { LandingPage, landingPageMetadata } from '@/components/landings/LandingPage';
import { AvachinskyLiveStatus, AvachinskyParamsGrid } from '@/components/landings/AvachinskyHeroBlocks';
import { AvachinskyDryRiverLink } from '@/components/landings/AvachinskyDryRiverLink';
import { loadAvachinskyStatus } from '@/lib/landings/avachinsky-status';
import { landingBySlug } from '@/lib/landings/landings';
import { loadToursFor } from '@/lib/landings/tours';
import { landingPrice } from '@/lib/seo/query-landing-view';

export const dynamic = 'force-dynamic';

const SLUG = 'voshozhdenie-na-avachinskij-vulkan';

export function generateMetadata() {
  return landingPageMetadata(landingBySlug(SLUG));
}

export default async function Page() {
  const base = landingBySlug(SLUG);
  const [status, tours] = await Promise.all([
    loadAvachinskyStatus(),
    loadToursFor(base),
  ]);
  const summitTour = tours?.find((t) => t.slug === 'zaporozhets-avacha-voskhozhdenie') ?? null;
  const summitPrice = summitTour ? landingPrice(summitTour, 'ru') : null;

  return (
    <LandingPage
      slug={SLUG}
      beforeLead={(
        <>
          <AvachinskyLiveStatus status={status} />
          <AvachinskyDryRiverLink />
        </>
      )}
      afterLead={<AvachinskyParamsGrid tourPriceLabel={summitPrice} />}
      liveModifiedAt={status.dateModified}
      liveData={status.liveData}
    />
  );
}
