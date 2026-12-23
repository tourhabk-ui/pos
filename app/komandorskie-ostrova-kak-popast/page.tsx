/** Посадочная «командорские острова как попасть» (Сыщик, третья партия 21.11; апгрейд топ-3/GEO 20.12). */
import { LandingPage, landingPageMetadata } from '@/components/landings/LandingPage';
import {
  KomandoryContext,
  KOMANDORY_CHECKED,
  komandoryDestinationJsonLd,
  komandoryHowToJsonLd,
} from '@/components/landings/KomandoryContext';
import { JsonLd } from '@/components/seo/JsonLd';
import { landingBySlug } from '@/lib/landings/landings';

export const dynamic = 'force-dynamic';

const SLUG = 'komandorskie-ostrova-kak-popast';

export function generateMetadata() {
  return landingPageMetadata(landingBySlug(SLUG));
}

export default function Page() {
  return (
    <>
      <JsonLd data={komandoryHowToJsonLd()} />
      <JsonLd data={komandoryDestinationJsonLd()} />
      <LandingPage slug={SLUG} afterLead={<KomandoryContext />} liveModifiedAt={KOMANDORY_CHECKED} factsCheckedAt={KOMANDORY_CHECKED} />
    </>
  );
}
