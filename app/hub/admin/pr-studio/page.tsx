import type { Metadata } from 'next';
import PrStudioClient, { type StudioTab } from './_PrStudioClient';

export const metadata: Metadata = {
  title: 'PR-студия | Админ',
  description: 'Очередь одобрения публикаций, черновик с проверкой правил, реестр публикаций с UTM и аналитика',
  robots: 'noindex, nofollow',
};

const TABS: readonly StudioTab[] = ['queue', 'draft', 'registry', 'analytics'];

export default async function AdminPrStudioPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const initial = TABS.find((t) => t === tab) ?? 'queue';
  return <PrStudioClient initialTab={initial} />;
}
