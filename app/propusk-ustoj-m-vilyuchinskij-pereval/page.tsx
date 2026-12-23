/**
 * Посадочная «Пропуск «Устой-М» на Вилючинский перевал» — топ-3 SEO + GEO + UX
 * апгрейд (19.12.2026, объединённый бриф Сыщика и Эскиза):
 *  - живая полоса статуса и 4 факт-чипа выше сгиба (beforeLead);
 *  - открытая SSR HTML-таблица и чек-лист бланков ustoym.ru (afterLead);
 *  - HowTo JSON-LD (4 шага), 3-уровневый BreadcrumbList, ItemList TouristTrip+Offer;
 *  - свежая дата обновления (liveModifiedAt).
 */
import { JsonLd } from '@/components/seo/JsonLd';
import { LandingPage, landingPageMetadata } from '@/components/landings/LandingPage';
import {
  PropuskAccessTable,
  PropuskFactChips,
  PropuskLiveStatus,
} from '@/components/landings/PropuskHeroBlocks';
import { loadPropuskStatus, propuskHowToJsonLd } from '@/lib/landings/propusk-status';
import { landingBySlug } from '@/lib/landings/landings';

export const dynamic = 'force-dynamic';

const SLUG = 'propusk-ustoj-m-vilyuchinskij-pereval';

export function generateMetadata() {
  return landingPageMetadata(landingBySlug(SLUG));
}

export default async function Page() {
  const status = await loadPropuskStatus();

  return (
    <>
      <JsonLd data={propuskHowToJsonLd()} />
      <LandingPage
        slug={SLUG}
        beforeLead={(
          <>
            <PropuskLiveStatus status={status} />
            <PropuskFactChips />
          </>
        )}
        afterLead={<PropuskAccessTable />}
        liveModifiedAt={status.dateModified}
      liveData={status.liveData}
      />
    </>
  );
}
