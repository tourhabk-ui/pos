/** Посадочная Сыщика, четвёртая партия (21.11; усиление 19.12 — живой статус KVERT и реальные туры).
 *  27.12: ответ «можно ли сейчас приближаться» сверен со сводкой дня Ведара; datePublished остаётся 21.11. */
import { LandingPage, landingPageMetadata } from '@/components/landings/LandingPage';
import { KlyuchevskayaStatusBlock } from '@/components/landings/KlyuchevskayaStatusBlock';
import { KlyuchevskayaToursBlock } from '@/components/landings/KlyuchevskayaToursBlock';
import { landingBySlug } from '@/lib/landings/landings';
import { loadPublicTours } from '@/lib/landings/tours';
import { loadKlyuchevskayaStatus, resolveKlyuchevskayaTours } from '@/lib/landings/klyuchevskaya-status';

export const dynamic = 'force-dynamic';

const SLUG = 'klyuchevskaya-sopka-izverzhenie';

export function generateMetadata() {
  return landingPageMetadata(landingBySlug(SLUG));
}

export default async function Page() {
  const [status, liveTours] = await Promise.all([
    loadKlyuchevskayaStatus(),
    loadPublicTours(),
  ]);
  const tours = resolveKlyuchevskayaTours(liveTours);

  return (
    <LandingPage
      slug={SLUG}
      beforeLead={<KlyuchevskayaStatusBlock status={status} />}
      middle={<KlyuchevskayaToursBlock tours={tours} />}
      liveModifiedAt={status.dateModified}
      factsCheckedAt="2026-12-27"
      liveData={status.liveData}
    />
  );
}
