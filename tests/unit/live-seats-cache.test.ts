import { beforeEach, describe, expect, it, vi } from 'vitest';
const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
import { liveFreeSeats, forgetLiveSeats, LIVE_SEATS_TTL_MS } from '@/lib/operators/live-seats';

describe('живые места: кэш ≤30 с', () => {
  beforeEach(() => { query.mockReset(); forgetLiveSeats(); });
  it('TTL не больше 30 секунд', () => expect(LIVE_SEATS_TTL_MS).toBeLessThanOrEqual(30_000));
  it('в пределах 30 с — из кэша, после — снова база', async () => {
    query.mockResolvedValue({ rows: [{ free: 5, vedar_seats: true, slots: 7 }] });
    expect(await liveFreeSeats(1, '2026-11-05', 0)).toEqual({ free: 5, vedar: true, slots: 7 });
    expect(await liveFreeSeats(1, '2026-11-05', 29_000)).toEqual({ free: 5, vedar: true, slots: 7 });
    expect(query).toHaveBeenCalledTimes(1);
    // Оператор переписал число — метка снята, и через 30 с это видно.
    query.mockResolvedValue({ rows: [{ free: 3, vedar_seats: false, slots: 4 }] });
    expect(await liveFreeSeats(1, '2026-11-05', 30_000)).toEqual({ free: 3, vedar: false, slots: 4 });
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('отказ базы — failed и не кэшируется', async () => {
    query.mockRejectedValueOnce(Object.assign(new Error('x'), { code: '57P01' }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await liveFreeSeats(2, '2026-11-05', 0)).toBe('failed');
    query.mockResolvedValue({ rows: [{ free: 1, vedar_seats: null }] });
    expect(await liveFreeSeats(2, '2026-11-05', 1)).toEqual({ free: 1, vedar: false, slots: null });
  });
  it('даты в календаре нет — null, не «мест 0» и не метка', async () => {
    query.mockResolvedValue({ rows: [{ free: null, vedar_seats: null }] });
    expect(await liveFreeSeats(3, '2026-11-05', 0)).toBeNull();
  });
});
