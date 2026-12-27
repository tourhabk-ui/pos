/** Посадочная Сыщика, четвёртая партия (21.11; усиление 19.12 — живой статус KVERT и реальные туры). */
import { LandingPage, landingPageMetadata } from '@/components/landings/LandingPage';
import { KlyuchevskayaStatusBlock } from '@/components/landings/KlyuchevskayaStatusBlock';
import { KlyuchevskayaToursBlock } from '@/components/landings/KlyuchevskayaToursBlock';
import { landingBySlug } from '@/lib/landings/landings';
import { liveDataNote } from '@/lib/landings/live-data-note';
import { latestSnapshotIso } from '@/lib/seo/live-page-jsonld';
import { ACCESS_UNREAD } from '@/lib/safety/access-now';
import { loadAccessNow } from '@/lib/safety/access-now-load';
import { loadPublicTours } from '@/lib/landings/tours';
import { loadKlyuchevskayaStatus, resolveKlyuchevskayaTours } from '@/lib/landings/klyuchevskaya-status';

export const dynamic = 'force-dynamic';

const SLUG = 'klyuchevskaya-sopka-izverzhenie';
const PLACE = 'vulkan-klyuchevskaya-sopka';

export function generateMetadata() {
  return landingPageMetadata(landingBySlug(SLUG));
}

export default async function Page() {
  const [status, liveTours, accessBySlug] = await Promise.all([
    loadKlyuchevskayaStatus(),
    loadPublicTours(),
    loadAccessNow([PLACE]),
  ]);
  const access = accessBySlug.get(PLACE) ?? ACCESS_UNREAD;
  const tours = resolveKlyuchevskayaTours(liveTours);

  return (
    <LandingPage
      slug={SLUG}
      beforeLead={<KlyuchevskayaStatusBlock status={status} access={access} />}
      middle={<KlyuchevskayaToursBlock tours={tours} />}
      liveModifiedAt={latestSnapshotIso(status.dateModified, access.at) ?? status.dateModified}
      liveData={liveDataNote([{ name: 'код KVERT', at: status.polledAtIso }, { name: 'сводка Ведара', at: access.at }])}
    />
  );
}
