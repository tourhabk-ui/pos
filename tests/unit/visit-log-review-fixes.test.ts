/**
 * Замечания ревью PR #4448 (21.12): принадлежность строки при поправке 404 и
 * клике MAX, клик MAX на страницах тура/заявки/Кузьмича, заявка тура — не
 * карточка, окно серверного среза ИИ-краулеров не режет самый старый день.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import { targetStepForPath } from '@/lib/analytics/target-step';
import { visitorHash, ipHash, currentDay } from '@/lib/analytics/visitor-hash';
import { kamchatkaDayBounds, shiftDate } from '@/lib/analytics/kamchatka-day';
import { POST } from '@/app/api/analytics/hit/route';

const query = vi.fn();
vi.mock('@/lib/db-pool', () => ({
  pool: {
    query: (...a: unknown[]) => query(...a),
    connect: async () => ({ query: (...a: unknown[]) => query(...a), release: () => undefined }),
  },
}));

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SALT = process.env.CRON_SECRET ?? 'vedar';

async function post(body: Record<string, unknown>, ip = '203.0.113.7', ua = CHROME) {
  const headers = new Headers({ 'content-type': 'application/json', 'user-agent': ua, 'x-forwarded-for': ip });
  const res = await POST(new NextRequest('http://localhost/api/analytics/hit', {
    method: 'POST', headers, body: JSON.stringify(body),
  }));
  return res.json() as Promise<{ ok: boolean }>;
}

function updates(): Array<{ sql: string; params: unknown[] }> {
  return query.mock.calls
    .filter((c) => String(c[0]).includes('UPDATE page_views') && String(c[0]).includes('WHERE id = $1 AND path = $2'))
    .map((c) => ({ sql: String(c[0]), params: c[1] as unknown[] }));
}

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [{ id: '1' }], rowCount: 1 });
});

describe('поправка строки просмотра только своему посетителю', () => {
  it('поправка 404 требует совпадения visitor_hash или ip_hash запроса', async () => {
    await post({ path: '/no-such', notFoundFix: true, viewId: '123456' });
    const [u] = updates();
    expect(u).toBeDefined();
    expect(u.sql).toMatch(/visitor_hash = ANY\(\$3::text\[\]\) OR ip_hash = ANY\(\$4::text\[\]\)/);
    const visitors = u.params[2] as string[];
    const ips = u.params[3] as string[];
    expect(visitors).toContain(visitorHash('203.0.113.7', CHROME, currentDay(), SALT));
    expect(ips).toContain(ipHash('203.0.113.7', kamchatkaDayBounds().day, SALT));
  });

  it('чужой посетитель с подобранным viewId не совпадает ни одним хэшем', async () => {
    await post({ path: '/catalog/tours/lagexp-x', maxClick: true, viewId: '123456' }, '198.51.100.9', CHROME + ' Other');
    const [u] = updates();
    const visitors = u.params[2] as string[];
    const ips = u.params[3] as string[];
    // Хэши владельца строки (другой адрес и браузер) в условие не попадают.
    expect(visitors).not.toContain(visitorHash('203.0.113.7', CHROME, currentDay(), SALT));
    expect(ips).not.toContain(ipHash('203.0.113.7', kamchatkaDayBounds().day, SALT));
    expect(visitors).toContain(visitorHash('198.51.100.9', CHROME + ' Other', currentDay(), SALT));
  });

  it('вчерашние хэши учтены: поправка сразу после смены суток находит свою строку', async () => {
    await post({ path: '/', notFoundFix: true, viewId: 5 });
    const [u] = updates();
    const yesterdayUtc = currentDay(new Date(Date.now() - 86_400_000));
    expect(u.params[2] as string[]).toContain(visitorHash('203.0.113.7', CHROME, yesterdayUtc, SALT));
    expect(u.params[3] as string[]).toContain(ipHash('203.0.113.7', shiftDate(kamchatkaDayBounds().day, -1), SALT));
  });

  it('клик MAX тоже проверяет принадлежность строки', async () => {
    await post({ path: '/', maxClick: true, viewId: '77' });
    const [u] = updates();
    expect(u.sql).toMatch(/visitor_hash = ANY\(\$3::text\[\]\) OR ip_hash = ANY\(\$4::text\[\]\)/);
    expect(u.params[0]).toBe('77');
  });
});

describe('клик MAX на целевых страницах', () => {
  it('дописывает max к шагу тура, заявки или Кузьмича, а не теряется', async () => {
    await post({ path: '/catalog/tours/lagexp-x', maxClick: true, viewId: '10' });
    const [u] = updates();
    expect(u.sql).not.toMatch(/target_step IS NULL\s*$/m);
    expect(u.sql).toContain("ELSE target_step || '+max'");
    expect(u.sql).toContain("WHEN target_step IS NULL OR target_step = '' THEN 'max'");
    // Повторный клик не дублирует max.
    expect(u.sql).toContain("'max' = ANY(string_to_array(target_step, '+'))");
  });
});

describe('заявка тура — не карточка тура', () => {
  it('страница заявки тура даёт шаг «заявка»', () => {
    expect(targetStepForPath('/catalog/tours/lagexp-x/request')).toBe('request');
    expect(targetStepForPath('/catalog/tours/lagexp-x/request/')).toBe('request');
    expect(targetStepForPath('/catalog/tours/lagexp-x/request?utm_source=dzen')).toBe('request');
    expect(targetStepForPath('/tours/lagexp-x/request')).toBe('request');
  });
  it('карточка тура остаётся карточкой', () => {
    expect(targetStepForPath('/catalog/tours/lagexp-x')).toBe('tour');
    expect(targetStepForPath('/catalog/tours/lagexp-x/')).toBe('tour');
  });
});

describe('окно серверного среза ИИ-краулеров', () => {
  it('включает самый старый день окна целиком', () => {
    const src = readFileSync('app/api/admin/analytics/visit-log/route.ts', 'utf8');
    expect(src).not.toMatch(/day > \(NOW\(\) AT TIME ZONE 'Asia\/Kamchatka'\)::date/);
    expect(src.match(/day >= \(NOW\(\) AT TIME ZONE 'Asia\/Kamchatka'\)::date - \$1::int/g)?.length).toBe(4);
  });
  it('скрытые фильтры не сужают вкладку «ИИ-краулеры» на сервере', () => {
    const src = readFileSync('app/api/admin/analytics/visit-log/route.ts', 'utf8');
    expect(src).toContain("const utmOnly = tab !== 'ai' && sp.get('utm') === '1';");
    expect(src).toContain("const nfOnly = tab !== 'ai' && sp.get('nf') === '1';");
  });
});
