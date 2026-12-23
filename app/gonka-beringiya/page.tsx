/** Посадочная Сыщика, четвёртая партия (21.11; lib/landings/texts-batch4.ts). Туры и даты — из базы. Апгрейд 2027 — 20.12. */
import { LandingPage, landingPageMetadata } from '@/components/landings/LandingPage';
import { BeringiyaStatus, BERINGIYA_2027_CHECKED, beringiyaEventJsonLd } from '@/components/landings/BeringiyaStatus';
import { JsonLd } from '@/components/seo/JsonLd';
import { landingBySlug } from '@/lib/landings/landings';

export const dynamic = 'force-dynamic';

const SLUG = 'gonka-beringiya';

export function generateMetadata() {
  return landingPageMetadata(landingBySlug(SLUG));
}

export default function Page() {
  return (
    <>
      <JsonLd data={beringiyaEventJsonLd()} />
      <LandingPage slug={SLUG} afterLead={<BeringiyaStatus />} liveModifiedAt={BERINGIYA_2027_CHECKED} factsCheckedAt={BERINGIYA_2027_CHECKED} />
    </>
  );
}
