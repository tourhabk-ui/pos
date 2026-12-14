/** Посадочная Сыщика, план новых страниц 14.12 (lib/landings/texts-batch5.ts). Туры и даты — из базы. */
import { LandingPage, landingPageMetadata } from '@/components/landings/LandingPage';
import { landingBySlug } from '@/lib/landings/landings';

export const dynamic = 'force-dynamic';

const SLUG = 'kamchatka-za-3-dnya-zimoy';

export function generateMetadata() {
  return landingPageMetadata(landingBySlug(SLUG));
}

export default function Page() {
  return <LandingPage slug={SLUG} />;
}
