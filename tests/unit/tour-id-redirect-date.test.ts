/**
 * Тур открыли по числу (ссылка из избранного, #5137), а у него есть адрес:
 * 308 на адрес несёт дату и людей, иначе форма заявки открылась бы пустой.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('notFound'); },
  permanentRedirect: (to: string) => { throw new Error(`308 ${to}`); },
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/tours/tour-detail-query', () => ({ loadTourCard: load, getTourReviews: vi.fn() }));

import TourPage from '@/app/catalog/tours/[id]/page';
import TourRequestPage from '@/app/catalog/tours/[id]/request/page';

describe('тур по числу → на адрес', () => {
  beforeEach(() => { load.mockResolvedValue({ byId: true, tour: { id: 62, slug: 'avachinskiy-pereval' } }); });
  const request = (searchParams: Record<string, string>) =>
    TourRequestPage({ params: Promise.resolve({ id: '62' }), searchParams: Promise.resolve(searchParams) });

  it('дата и люди доезжают', async () => {
    await expect(request({ date: '2027-07-11' })).rejects.toThrow(/^308 \/catalog\/tours\/avachinskiy-pereval\?date=2027-07-11$/);
    await expect(request({ date: '2027-07-11', guests: '3' })).rejects.toThrow(/\?date=2027-07-11&guests=3$/);
    expect(load).toHaveBeenCalledWith('62');
  });
  it('мусор из адреса не переносится; без даты — голый адрес', async () => {
    await expect(request({ date: 'x', next: 'https://example.com' })).rejects.toThrow(/^308 \/catalog\/tours\/avachinskiy-pereval$/);
    await expect(TourPage({ params: Promise.resolve({ id: '62' }) })).rejects.toThrow(/^308 \/catalog\/tours\/avachinskiy-pereval$/);
  });
});
