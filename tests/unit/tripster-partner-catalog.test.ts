import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  buildTripsterPartnerLink,
  fetchKamchatkaTripsterExcursions,
  normalizeTripsterExperience,
  normalizeTripsterPhotoUrl,
  readTripsterAffiliateConfig,
  resetTripsterAffiliateCache,
  tripsterAffiliatePublicGate,
  tripsterDisclosure,
} from '@/lib/integrations/tripster-partner-catalog';

// Выдуманные значения: настоящий ключ в репозиторий не попадает.
const FAKE_SECRET = 'a'.repeat(64);
const FAKE_TOKEN = 'b'.repeat(40);
const ERID = 'TestErid123';
const ENV = { TRIPSTER_AFFILIATE_SECRET: FAKE_SECRET, TRIPSTER_AFFILIATE_PARTNER: 'vedarai' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const exp = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  title: 'Экскурсия ' + id,
  tagline: 'Коротко',
  url: 'https://experience.tripster.ru/experience/' + id + '/',
  type: 'group',
  format: 'experience',
  status: 'active',
  is_visible: true,
  duration: 6,
  price: { value: 10000, currency: 'RUB', price_from: false, value_string: '10 000 ₽ за одного' },
  rating: 4.9,
  review_count: 12,
  city: { id: 647, name_ru: 'Петропавловск-Камчатский' },
  guide: { id: 1, first_name: 'ИмяГида', avatar: { small: 'https://cdn.tripster.ru/a.jpg' } },
  ...over,
});

function mockApi(opts: { pages?: unknown[][]; authStatus?: number; marking?: unknown } = {}) {
  const calls: { url: string; auth: string | null; method: string }[] = [];
  const pages = opts.pages ?? [[exp(1), exp(2)]];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, auth: headers.get('authorization'), method: init?.method ?? 'GET' });
    if (url.endsWith('/api/auth/obtain_token/partner/')) {
      if (opts.authStatus && opts.authStatus !== 200) return json({ detail: 'bad' }, opts.authStatus);
      return json({ token: FAKE_TOKEN });
    }
    if (/\/api\/partners\/vedarai\/$/.test(url)) {
      return json(opts.marking ?? { name: 'vedarai', ad_info: { erir_token: ERID, about: 'Рекламодатель Тест. ИНН 0000000000' } });
    }
    if (url.includes('/search/experiences/')) {
      const m = url.match(/[?&]page=(\d+)/);
      const idx = m ? Number(m[1]) - 1 : 0;
      const next = idx + 1 < pages.length
        ? 'http://experience.tripster.ru/api/partners/vedarai/search/experiences/?region=27&page=' + (idx + 2)
        : null;
      return json({ count: pages.flat().length, next, previous: null, results: pages[idx] ?? [] });
    }
    return json({}, 404);
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

beforeEach(() => resetTripsterAffiliateCache());

describe('настройка', () => {
  it('без ключа не настроено; ключ канала оператора TRIPSTER_TOKEN не используется', () => {
    expect(readTripsterAffiliateConfig({})).toBeNull();
    expect(readTripsterAffiliateConfig({ TRIPSTER_TOKEN: FAKE_SECRET, TRIPSTER_PARTNER_NAME: 'vedarai' })).toBeNull();
    expect(readTripsterAffiliateConfig(ENV)).toEqual({ partner: 'vedarai', secret: FAKE_SECRET });
  });

  it('публичный показ выключен по умолчанию', () => {
    expect(tripsterAffiliatePublicGate(ENV)).toBe(false);
    expect(tripsterAffiliatePublicGate({ ...ENV, TRIPSTER_AFFILIATE_PUBLIC_ENABLED: 'false' })).toBe(false);
    expect(tripsterAffiliatePublicGate({ TRIPSTER_AFFILIATE_PUBLIC_ENABLED: 'true' })).toBe(false);
    expect(tripsterAffiliatePublicGate({ ...ENV, TRIPSTER_AFFILIATE_PUBLIC_ENABLED: 'true' })).toBe(true);
  });
});

describe('ссылки и маркировка', () => {
  it('партнёрская ссылка с метками учёта и erid, без данных туриста', () => {
    const link = buildTripsterPartnerLink('https://experience.tripster.ru/experience/66506/?utm_source=x', 'vedarai', ERID, 'place_page');
    const u = new URL(link!);
    expect(u.origin + u.pathname).toBe('https://experience.tripster.ru/experience/66506/');
    expect(u.searchParams.get('exp_partner')).toBe('vedarai');
    expect(u.searchParams.get('utm_source')).toBe('vedarai');
    expect(u.searchParams.get('utm_campaign')).toBe('affiliates');
    expect(u.searchParams.get('utm_medium')).toBe('api');
    expect(u.searchParams.get('utm_term')).toBe('place_page');
    expect(u.searchParams.get('erid')).toBe(ERID);
  });

  it('чужой хост или http не превращаются в ссылку', () => {
    expect(buildTripsterPartnerLink('https://evil.example/experience/1/', 'vedarai', ERID)).toBeNull();
    expect(buildTripsterPartnerLink('http://experience.tripster.ru/experience/1/', 'vedarai', ERID)).toBeNull();
    expect(buildTripsterPartnerLink('https://experience.tripster.ru/experience/1/', 'vedarai', '<x>')).toBeNull();
  });

  it('подпись «Реклама» с рекламодателем и erid', () => {
    expect(tripsterDisclosure({ erid: ERID, about: 'Рекламодатель Тест. ИНН 0000000000' }))
      .toBe('Реклама. Рекламодатель Тест. ИНН 0000000000. erid: ' + ERID);
  });

  it('из ответа берётся белый список: гид не переносится, снятое с публикации отбрасывается', () => {
    const item = normalizeTripsterExperience(exp(5), 'vedarai', ERID)!;
    expect(JSON.stringify(item)).not.toContain('ИмяГида');
    expect(Object.keys(item)).not.toContain('guide');
    expect(item.priceText).toBe('10 000 ₽ за одного');
    expect(normalizeTripsterExperience(exp(6, { status: 'paused' }), 'vedarai', ERID)).toBeNull();
    expect(normalizeTripsterExperience(exp(7, { is_visible: false }), 'vedarai', ERID)).toBeNull();
    // Аватар гида не используется вместо фото экскурсии
    expect(item.photoUrl).toBeNull();
  });

  it('безопасная нормализация URL превью-фото экскурсии', () => {
    expect(normalizeTripsterPhotoUrl('https://resize.tripster.ru/abc/800x600.jpg')).toBe('https://resize.tripster.ru/abc/800x600.jpg');
    expect(normalizeTripsterPhotoUrl('https://cdn.tripster.ru/thumbs2/x.jpg')).toBe('https://cdn.tripster.ru/thumbs2/x.jpg');
    expect(normalizeTripsterPhotoUrl('https://554a875a-71dc-4f5f-b6bf-ae8967f137d5.selcdn.net/thumbs2/x.384x289.jpeg'))
      .toBe('https://554a875a-71dc-4f5f-b6bf-ae8967f137d5.selcdn.net/thumbs2/x.384x289.jpeg');
    expect(normalizeTripsterPhotoUrl('https://experience-ireland.s3.amazonaws.com/thumbs2/x.384x289.jpg'))
      .toBe('https://experience-ireland.s3.amazonaws.com/thumbs2/x.384x289.jpg');
    expect(normalizeTripsterPhotoUrl('http://resize.tripster.ru/abc.jpg')).toBeNull();
    expect(normalizeTripsterPhotoUrl('https://evil.example/photo.jpg')).toBeNull();
    expect(normalizeTripsterPhotoUrl('https://user:pass@cdn.tripster.ru/a.jpg')).toBeNull();
    expect(normalizeTripsterPhotoUrl('javascript:alert(1)')).toBeNull();

    const withPhotos = normalizeTripsterExperience(exp(8, {
      photos: [{ thumbnail: 'https://resize.tripster.ru/t.jpg', medium: 'https://resize.tripster.ru/m.jpg' }],
    }), 'vedarai', ERID)!;
    expect(withPhotos.photoUrl).toBe('https://resize.tripster.ru/t.jpg');

    const withCover = normalizeTripsterExperience(exp(9, {
      photos: [],
      cover_image: 'https://cdn.tripster.ru/cover.jpg',
    }), 'vedarai', ERID)!;
    expect(withCover.photoUrl).toBe('https://cdn.tripster.ru/cover.jpg');

    const withBadPhoto = normalizeTripsterExperience(exp(10, {
      photos: [{ thumbnail: 'https://evil.example/x.jpg' }],
    }), 'vedarai', ERID)!;
    expect(withBadPhoto.photoUrl).toBeNull();
  });
});

describe('получение каталога Камчатки', () => {
  it('без ключа в сеть не ходит', async () => {
    const api = mockApi();
    const r = await fetchKamchatkaTripsterExcursions({ env: {}, fetchImpl: api.fn });
    expect(r).toMatchObject({ ok: false, reason: 'not_configured', items: [] });
    expect(api.calls).toHaveLength(0);
  });

  it('получает токен, маркировку и все страницы региона Камчатка', async () => {
    const api = mockApi({ pages: [[exp(1), exp(2)], [exp(3), exp(2)]] });
    const r = await fetchKamchatkaTripsterExcursions({ env: ENV, fetchImpl: api.fn, term: 'place' });
    expect(r.ok).toBe(true);
    expect(r.items.map(i => i.id)).toEqual([1, 2, 3]);
    expect(r.marking).toEqual({ erid: ERID, about: 'Рекламодатель Тест. ИНН 0000000000' });
    expect(r.disclosure).toContain('erid: ' + ERID);
    for (const i of r.items) expect(i.url).toContain('erid=' + ERID);
    const search = api.calls.filter(c => c.url.includes('/search/experiences/'));
    expect(search[0].url).toContain('region=27');
    expect(search).toHaveLength(2);
    expect(search.every(c => c.url.startsWith('https://'))).toBe(true);
    expect(search.every(c => c.auth === 'Bearer ' + FAKE_TOKEN)).toBe(true);
    expect(api.calls.filter(c => c.url.endsWith('/obtain_token/partner/'))).toHaveLength(1);
  });

  it('повторный вызов берёт каталог из кэша', async () => {
    const api = mockApi();
    await fetchKamchatkaTripsterExcursions({ env: ENV, fetchImpl: api.fn, now: 1000 });
    const n = api.calls.length;
    await fetchKamchatkaTripsterExcursions({ env: ENV, fetchImpl: api.fn, now: 2000 });
    expect(api.calls.length).toBe(n);
  });

  it('отказ авторизации — auth_failed, ключ и токен не попадают в результат', async () => {
    const api = mockApi({ authStatus: 401 });
    const r = await fetchKamchatkaTripsterExcursions({ env: ENV, fetchImpl: api.fn });
    expect(r).toMatchObject({ ok: false, reason: 'auth_failed', items: [] });
    expect(JSON.stringify(r)).not.toContain(FAKE_SECRET);
  });

  it('без данных маркировки каталог не отдаётся', async () => {
    const api = mockApi({ marking: { name: 'vedarai' } });
    const r = await fetchKamchatkaTripsterExcursions({ env: ENV, fetchImpl: api.fn });
    expect(r).toMatchObject({ ok: false, reason: 'marking_missing', items: [] });
  });
});

describe('модуль не подключён к публичным страницам', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
    return out;
  }
  it('ни app, ни components не импортируют каталог Tripster', () => {
    const root = path.resolve(__dirname, '../..');
    const users = [...walk(path.join(root, 'app')), ...walk(path.join(root, 'components'))]
      .filter(f => readFileSync(f, 'utf8').includes('tripster-partner-catalog'));
    expect(users).toEqual([]);
  });
});
