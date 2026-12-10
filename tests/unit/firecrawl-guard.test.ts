// @vitest-environment node
/**
 * Firecrawl — решение владельца 06.12 (через Фло, вариант 1).
 *
 * Облако Firecrawl (США) получает адрес страницы и отдаёт её текст. Правила:
 * 1. потребителей два — проверка фактов Scout и импорт законов, новых нет;
 * 2. отказы не молчат и не сливаются: нет ключа, адрес не отправлен, ошибка
 *    облака, страница с ошибкой, пустая страница — разные исходы со своей
 *    строкой в логе; ключа в логе нет;
 * 3. в облако уходит только запрос текста страницы (`/v1/scrape`, markdown);
 *    адрес с параметрами, адрес сайта Ведара и адрес кабинета не уходит.
 *
 * Поведение судится вызовом с подменённым `fetch`; регулярки по исходнику —
 * только для запретов (кто ещё зовёт обёртку и облако).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock('@/lib/ai/providers', () => ({ callAIWaterfall: vi.fn(async () => '') }));

import {
  firecrawlScrape,
  urlRefusal,
  FIRECRAWL_SCRAPE_ENDPOINT,
  MIN_TEXT_CHARS,
} from '@/lib/services/ingest/firecrawl';
import { importLegislation } from '@/lib/services/ingest/legislation-importer';
import { fetchArticleText } from '@/lib/agents/scout-digest';
import { pool } from '@/lib/db-pool';
import { callAIWaterfall } from '@/lib/ai/providers';
import { PAGE_FETCH_ENDPOINTS, extractLLMHosts } from '@/lib/agents/compliance/provider-registry';
import { GET as legislationGET } from '@/app/api/cron/legislation-sync/route';

const ROOT = process.cwd();
const KEY = 'fc-sentinel-KEY-7f3a9c2e51d0';
const LONG_TEXT = 'Текст страницы. '.repeat(20);
const realFetch = globalThis.fetch;
const realKey = process.env.FIRECRAWL_API_KEY;
const realUrls = process.env.LEGISLATION_SOURCE_URLS;
const realCron = process.env.CRON_SECRET;

type FetchCall = { url: string; init: RequestInit | undefined };
let calls: FetchCall[] = [];
let logs: string[] = [];
let cloud: (pageUrl: string) => Response | Promise<Response> = () => new Response('{}', { status: 500 });

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function okPage(markdown: string, statusCode = 200): Response {
  return json({ success: true, data: { markdown, metadata: { title: 'Заголовок', statusCode } } });
}

function cloudCalls(): FetchCall[] {
  return calls.filter((c) => c.url === FIRECRAWL_SCRAPE_ENDPOINT);
}

beforeEach(() => {
  calls = [];
  logs = [];
  process.env.FIRECRAWL_API_KEY = KEY;
  delete process.env.LEGISLATION_SOURCE_URLS;
  vi.mocked(pool.query).mockClear();
  vi.mocked(callAIWaterfall).mockClear();
  const keep = (...args: unknown[]) => {
    logs.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(' '));
  };
  vi.spyOn(console, 'warn').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  vi.spyOn(console, 'info').mockImplementation(keep);
  globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, init });
    if (url === FIRECRAWL_SCRAPE_ENDPOINT) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { url?: string };
      return cloud(body.url ?? '');
    }
    if (url.startsWith('https://news.example.com/')) return new Response('<p>статья напрямую</p>', { status: 200 });
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
  if (realKey === undefined) delete process.env.FIRECRAWL_API_KEY;
  else process.env.FIRECRAWL_API_KEY = realKey;
  if (realUrls === undefined) delete process.env.LEGISLATION_SOURCE_URLS;
  else process.env.LEGISLATION_SOURCE_URLS = realUrls;
  if (realCron === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = realCron;
});

describe('в облако уходит только запрос текста страницы', () => {
  it('один POST на /v1/scrape: адрес без якоря, только markdown, ключ в заголовке', async () => {
    cloud = () => okPage(LONG_TEXT);
    const r = await firecrawlScrape('https://example.org/news/item#comments');
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.url).toBe('https://api.firecrawl.dev/v1/scrape');
    expect(call.init?.method).toBe('POST');
    expect(new Headers(call.init?.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(call.init?.body))).toEqual({
      url: 'https://example.org/news/item',
      formats: ['markdown'],
      onlyMainContent: true,
      waitFor: 1000,
    });
  });

  it.each([
    ['параметры запроса', 'https://example.org/news?id=5'],
    ['пустые параметры', 'https://example.org/news?'],
    ['токен в параметре', 'https://example.org/page?token=abc&phone=79990000000'],
    ['логин в адресе', 'https://user:pass@example.org/news'],
    ['не http(s)', 'ftp://example.org/news'],
    ['javascript', 'javascript:alert(1)'],
    ['не адрес', 'просто текст'],
    ['сайт Ведара', 'https://vedarai.ru/tours/123'],
    ['www Ведара', 'https://www.vedarai.ru/places/avacha'],
    ['поддомен Ведара', 'https://api.vedarai.ru/x'],
    ['кабинет', 'https://example.org/hub/operator/bookings'],
    ['админка', 'https://example.org/admin'],
    ['админка, закодированная', 'https://example.org/%61dmin/users'],
    ['личный кабинет', 'https://example.org/LK/orders'],
    ['поездка по ссылке', 'https://example.org/trip/9f8e7d6c'],
    ['заявка', 'https://example.org/requests/42'],
    ['подтверждение', 'https://example.org/confirm/change'],
    ['вход', 'https://example.org/auth/login'],
    ['профиль', 'https://example.org/profile'],
    ['сайт Ведара с точкой в конце', 'https://vedarai.ru./tours/1'],
    ['вход с расширением', 'https://example.org/login.php'],
    ['кабинет с параметром сессии', 'https://example.org/account;jsessionid=abc'],
    ['закодированный слэш', 'https://example.org/x%2Fadmin'],
    ['закодированная админка рядом с битой последовательностью', 'https://example.org/%61dmin/%ZZ'],
    ['битая последовательность в конце', 'https://example.org/%6Cogin/x%'],
    ['админка и битая последовательность в одном отрезке', 'https://example.org/%61dmin%ZZ'],
    ['битая последовательность без личного слова', 'https://example.org/news%ZZ/item'],
    ['прежний домен Ведара', 'https://tourhab.ru/trip-group/abc123'],
    ['www прежнего домена', 'https://www.tourhab.ru/api/x'],
    // Ревью безопасности #4265: личные страницы под другими словами.
    ['сброс пароля', 'https://example.org/reset/abc'],
    ['подтверждение почты', 'https://example.org/verify/abc'],
    ['активация', 'https://example.org/activate/abc'],
    ['приглашение через дефис', 'https://example.org/invite-7f3a'],
    ['мои поездки через дефис', 'https://example.org/my-trips/123'],
    ['оплата', 'https://example.org/pay/123'],
    ['счёт', 'https://example.org/invoice/123'],
    ['квитанция', 'https://example.org/receipt/123'],
    ['ваучер', 'https://example.org/voucher/123'],
    ['личный кабинет транслитом', 'https://example.org/lichnyy-kabinet/'],
    ['заявка транслитом', 'https://example.org/zayavka/42'],
    ['кабинет кириллицей', 'https://example.org/%D0%BB%D0%B8%D1%87%D0%BD%D1%8B%D0%B9-%D0%BA%D0%B0%D0%B1%D0%B8%D0%BD%D0%B5%D1%82'],
    ['слово через подчёркивание', 'https://example.org/user_profile/7'],
    ['ключ внутри слага', 'https://example.org/page-aB3dE5fG7hJ9kL1mN3'],
    ['UUID в пути', 'https://example.org/t/550e8400-e29b-41d4-a716-446655440000'],
    ['сайт партнёра на приложении Ведара', 'https://fishingkam.ru/trip/abc'],
    ['www сайта партнёра', 'https://www.fishingkam.ru/'],
    ['сайт партнёра с точкой в конце', 'https://fishingkam.ru./x'],
    // Третий круг проверки #4265.
    ['параметр сессии после ;', 'https://example.org/doc;jsessionid=A1B2C3D4'],
    ['токен после ;', 'https://example.org/news/item;token=abc'],
    ['закодированная ;', 'https://example.org/news%3Bjsessionid=A1B2C3D4'],
    ['UUID с расширением', 'https://example.org/f/550e8400-e29b-41d4-a716-446655440000.pdf'],
    ['UUID с приставкой', 'https://example.org/report-550e8400-e29b-41d4-a716-446655440000'],
    ['UUID в скобках', 'https://example.org/%7B550e8400-e29b-41d4-a716-446655440000%7D'],
    ['ключ base64url с дефисом', 'https://example.org/s/QrBV8ysf3-MNVBTSGB675Q'],
    ['ключ base64url с подчёркиванием', 'https://example.org/v/xK9_mPq2Lw7_ZtR4nB'],
    ['технический хост Timeweb', 'https://pospkam-pospktry-c1f3.twc1.net/trip/abc'],
    ['технический хост Timeweb без пути', 'https://twc1.net/'],
    ['технический хост Timeweb с точкой в конце', 'https://pospkam-pospktry-c1f3.twc1.net./news'],
    ['сброс пароля по-русски', 'https://example.org/%D1%81%D0%B1%D1%80%D0%BE%D1%81/abc'],
    ['оплата транслитом', 'https://example.org/oplata/123'],
    ['бронь по-английски', 'https://example.org/reservation/123'],
    // Bugbot #4265: закодированный запрос и слово, отделённое пробелом.
    ['закодированный ? с токеном', 'https://example.org/news%3Ftoken=abc'],
    ['закодированный ? с телефоном', 'https://example.org/page%3F79990000000'],
    ['закодированный #', 'https://example.org/page%23access'],
    ['закодированные = и &', 'https://example.org/p/a%3D1%26b%3D2'],
    ['дважды закодированный ?', 'https://example.org/news%253Ftoken%253Dabc'],
    ['дважды закодированная админка', 'https://example.org/%2561dmin/'],
    ['админка с пробелом в конце отрезка', 'https://example.org/admin%20/users'],
    ['админка с пробелом, поданным как есть', 'https://example.org/admin /users'],
    ['мой кабинет через пробел', 'https://example.org/my%20account'],
    ['админка через запятую', 'https://example.org/news,admin'],
    ['кабинет в скобках', 'https://example.org/(cabinet)'],
    ['личный кабинет кириллицей через пробел', 'https://example.org/личный%20кабинет'],
    // Четвёртый круг поиска обходов: ключ base64 с закодированной косой чертой
    // внутри — одним отрезком, а не двумя короткими кусками.
    ['ключ с закодированной косой чертой', 'https://example.org/s/QrBV8ysf%2F3MNVBTSGB675Q'],
    ['ключ base64 с закодированной косой чертой', 'https://example.org/share/Zm9vYmFy%2FQmF6UXV4MTIz'],
    ['ключ с закодированной обратной косой чертой', 'https://example.org/s/QrBV8ysf%5C3MNVBTSGB675Q'],
    // Пятый круг: смена регистра у ключа стоит ровно на слэше — строчная
    // буква перед `/`, заглавная после.
    ['ключ, сменивший регистр на закодированной косой черте', 'https://example.org/s/zq81vn40xk7m%2FRT5WJ93KPLA'],
    ['ключ, сменивший регистр на закодированной обратной косой черте', 'https://example.org/s/zq81vn40xk7m%5CRT5WJ93KPLA'],
    // Порог в 16 букв и цифр включительный, UUID узнаётся в любом регистре.
    ['ключ ровно из 16 букв и цифр', 'https://example.org/s/aB3dE5fG7hJ9kL1m'],
    ['UUID заглавными', 'https://example.org/t/550E8400-E29B-41D4-A716-446655440000'],
  ])('%s — облако не зовётся, исход refused_url', async (_name, url) => {
    cloud = () => okPage(LONG_TEXT);
    expect(urlRefusal(url)).not.toBeNull();
    const r = await firecrawlScrape(url);
    expect(r).toMatchObject({ ok: false, reason: 'refused_url' });
    expect(calls).toHaveLength(0);
    expect(logs.some((l) => l.includes('[firecrawl] refused_url'))).toBe(true);
  });

  it.each([
    'https://russia.travel/help/rules/',
    'https://news.example.com/2026/12/10/kamchatka-volcano',
    'http://www.consultant.ru/document/cons_doc_LAW_12345/',
    'https://example.org/administration/news',
    'http://publication.pravo.gov.ru/document/0001202412280012',
    'https://arxiv.org/abs/2412.01234',
    'https://example.org/blog/how-agents-work-3f9a8c2b1d4e',
    'https://example.org/2026/12/10/1869012345678901234',
    'https://example.org/guide/dostoprimechatelnosti',
    'https://example.org/news/internationalization',
    'https://fishingkam-tour.example.org/news',
    // Статьи законов: номер содержания — шестнадцатеричный хеш, не ключ
    // (адреса из docs/LEGAL.md). Импорт законов не должен считать их отказом.
    'https://www.consultant.ru/document/cons_doc_LAW_305/758e2cfdf136a621c8f66dcb3372b772c7b5e6e8/',
    'https://www.consultant.ru/document/cons_doc_LAW_12462/a053d0b4e6a1d8ff09ec8618c30dab25c5c2b3e7/',
    'https://www.consultant.ru/document/cons_doc_LAW_500460/65d52b911eb5ec162bd4b0d56d97a4e33f822167/',
    'https://base.garant.ru/10106035/b3975f01ce8b0eb0c9b11526d9b4c7bf/',
    'https://publication.pravo.gov.ru/Document/View/4100201811120003',
    'https://www.garant.ru/products/ipo/prime/doc/406745004/',
    'https://github.com/vercel/next.js/commit/3f9a8c2b1d4e5f60718293a4b5c6d7e8f9012345',
    'https://example.org/blog/KamchatkaPeninsulaVolcanoes',
    'https://huggingface.co/Qwen/Qwen2.5-Coder-32B-Instruct',
    // Пробел и запятая делят слова, но слово без личного смысла адрес не запирает.
    'https://example.org/news/kamchatka%20volcano%20report',
    'https://example.org/guide/volcanoes,geysers',
    'https://ru.wikipedia.org/wiki/%D0%9A%D0%BB%D1%8E%D1%87%D0%B5%D0%B2%D1%81%D0%BA%D0%B0%D1%8F_%D1%81%D0%BE%D0%BF%D0%BA%D0%B0',
    // Закодированная косая черта без ключа адрес не запирает.
    'https://en.wikipedia.org/wiki/AC%2FDC',
    'https://example.org/news/2026%2F12%2F10%2Fkamchatka-volcano',
    // Номер consultant.ru от 100000: без `_` это 16 букв и цифр и пара `cL`.
    // Правило не сшивает регистр через `_` и `-` ради этих адресов — иначе
    // импорт законов пропускал бы каждый такой документ.
    'https://www.consultant.ru/document/cons_doc_LAW_544706/',
    'https://www.consultant.ru/document/cons_doc_LAW_418287/',
    'https://en.wikipedia.org/wiki/1952_Severo-Kurilsk_earthquake',
    'https://en.wikipedia.org/wiki/2025_Kamchatka_earthquake',
  ])('%s — отправляется', (url) => {
    expect(urlRefusal(url)).toBeNull();
  });

  // Названные ограничения правила ключа (докстрока `looksLikeKey`, проверка
  // 10.12): такие отрезки правило ключом не считает, и докстрока говорит это
  // словами. Ужесточат правило — тест покраснеет, и докстроку правят в том же
  // PR, а не оставляют обещать то, чего код уже не делает.
  it.each([
    ['ключ короче 16 букв и цифр', 'https://example.org/s/aB3dE5fG7hJ9kL1'],
    ['дефис оставил 15 букв и цифр', 'https://example.org/s/aB3dE5fG7h-J9kL1'],
    ['ключ без цифры', 'https://example.org/s/QrBVysfxMNVBTSGBqwZtLp'],
    ['ключ без строчных букв', 'https://example.org/s/01HQ3K8ZP4X7N2V6M9R5T1W8YB'],
    ['регистр меняется только через знак или цифру', 'https://example.org/s/X49SZE7CUV9Gig8s_He8Sw'],
  ])('ограничение: %s — правило ключа не узнаёт', (_name, url) => {
    expect(urlRefusal(url)).toBeNull();
  });

  it('ключ из пути не попадает ни в причину, ни в строку лога', async () => {
    const secret = 'QrBV8ysf3-MNVBTSGB675Q'; // allow-secret: выдуманная приманка теста, не ключ
    const r = await firecrawlScrape(`https://example.org/s/${secret}`);
    expect(r).toMatchObject({ ok: false, reason: 'refused_url' });
    expect(JSON.stringify(r)).not.toContain(secret);
    expect(logs.join('\n')).not.toContain(secret);
    expect(calls).toHaveLength(0);
  });
});

describe('отказы различаются, у каждого своя строка в логе', () => {
  it('нет ключа — no_key, облако не зовётся', async () => {
    delete process.env.FIRECRAWL_API_KEY;
    const r = await firecrawlScrape('https://example.org/news/item');
    expect(r).toMatchObject({ ok: false, reason: 'no_key' });
    expect(calls).toHaveLength(0);
    expect(logs.filter((l) => l.includes('[firecrawl] no_key'))).toHaveLength(1);
  });

  it('ключ из пробелов — тоже no_key', async () => {
    process.env.FIRECRAWL_API_KEY = '   ';
    const r = await firecrawlScrape('https://example.org/news/item');
    expect(r).toMatchObject({ ok: false, reason: 'no_key' });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['HTTP 500 с ошибкой', () => json({ success: false, error: 'Internal' }, 500)],
    ['HTTP 402 (кончились кредиты)', () => json({ success: false, error: 'Payment required' }, 402)],
    ['HTTP 200, success=false', () => json({ success: false, error: 'blocked' })],
    ['HTTP 200 без data', () => json({ success: true })],
    ['ответ не JSON', () => new Response('<html>gateway</html>', { status: 502 })],
    ['сеть оборвалась', () => { throw new TypeError('fetch failed'); }],
  ])('%s — cloud_error в console.error', async (_name, make) => {
    cloud = make;
    const r = await firecrawlScrape('https://example.org/news/item');
    expect(r).toMatchObject({ ok: false, reason: 'cloud_error' });
    const line = logs.find((l) => l.includes('[firecrawl] cloud_error'));
    expect(line).toBeDefined();
    expect(line).toContain('example.org');
    expect(vi.mocked(console.error)).toHaveBeenCalled();
  });

  it('сайт ответил 404 — page_error, текст страницы ошибки не отдаётся', async () => {
    cloud = () => okPage(`404 Страница не найдена. ${LONG_TEXT}`, 404);
    const r = await firecrawlScrape('https://example.org/law/old');
    expect(r).toMatchObject({ ok: false, reason: 'page_error' });
    expect(logs.some((l) => l.includes('[firecrawl] page_error') && l.includes('404'))).toBe(true);
  });

  it.each([
    ['пустая строка', ''],
    ['одни пробелы', '   \n\n  '],
    ['меньше порога', 'x'.repeat(MIN_TEXT_CHARS - 1)],
  ])('%s — empty', async (_name, markdown) => {
    cloud = () => okPage(markdown);
    const r = await firecrawlScrape('https://example.org/news/item');
    expect(r).toMatchObject({ ok: false, reason: 'empty' });
    expect(logs.some((l) => l.includes('[firecrawl] empty'))).toBe(true);
  });

  it('текст есть — ok со страницей', async () => {
    cloud = () => okPage(LONG_TEXT);
    const r = await firecrawlScrape('https://example.org/news/item');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.page.markdown).toBe(LONG_TEXT);
      expect(r.page.metadata.title).toBe('Заголовок');
    }
    expect(logs).toHaveLength(0);
  });
});

describe('ключ не попадает ни в лог, ни в исход', () => {
  it('ключ в тексте ошибки сети и в ответе облака вырезается', async () => {
    const seen: string[] = [];
    cloud = () => { throw new Error(`connect failed, auth=${KEY}`); };
    const a = await firecrawlScrape('https://example.org/a');
    cloud = () => json({ success: false, error: `bad key ${KEY}` }, 401);
    const b = await firecrawlScrape('https://example.org/b');
    cloud = () => json({ success: false, error: `echo ${KEY}` });
    const c = await firecrawlScrape('https://example.org/c');
    for (const r of [a, b, c]) {
      expect(r.ok).toBe(false);
      if (!r.ok) seen.push(r.detail);
    }
    expect(logs.length).toBeGreaterThanOrEqual(3);
    for (const line of [...logs, ...seen]) expect(line).not.toContain(KEY);
    expect(logs.join('\n')).toContain('[ключ]');
  });

  it('ключ с переводом строки по краям вырезается так же — и из ошибки заголовка', async () => {
    process.env.FIRECRAWL_API_KEY = `  ${KEY}\n`;
    cloud = () => json({ success: false, error: `bad key ${KEY}` }, 401);
    const a = await firecrawlScrape('https://example.org/a');
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    // Перевод строки ВНУТРИ ключа: настоящий fetch бросает ошибку заголовка
    // и цитирует в ней ключ. Подменённый fetch бросает ту же фразу.
    process.env.FIRECRAWL_API_KEY = `${KEY}\n${KEY}\n`;
    cloud = () => { throw new TypeError(`Headers.append: "Bearer ${KEY}\n${KEY}" is an invalid header value.`); };
    const b = await firecrawlScrape('https://example.org/b');
    for (const r of [a, b]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.detail).not.toContain(KEY);
    }
    for (const line of logs) expect(line).not.toContain(KEY);
  });

  it('полный адрес страницы в лог не идёт — только хост', async () => {
    cloud = () => json({ success: false }, 500);
    await firecrawlScrape('https://example.org/private-ish/path-123');
    expect(logs.join('\n')).not.toContain('/private-ish/path-123');
  });
});

describe('импорт законов: отказы по родам, ошибка облака — не пропуск', () => {
  it('ошибка облака, пустая страница, адрес с параметром и 404 — четыре разных счёта', async () => {
    cloud = (u) => {
      if (u.endsWith('/broken')) return json({ success: false, error: 'Internal' }, 500);
      if (u.endsWith('/empty')) return okPage('');
      if (u.endsWith('/gone')) return okPage(LONG_TEXT, 404);
      return okPage(LONG_TEXT);
    };
    const r = await importLegislation([
      'https://law.example.ru/broken',
      'https://law.example.ru/empty',
      'https://law.example.ru/page?id=1',
      'https://law.example.ru/gone',
    ]);
    expect(r.refused).toEqual({ cloud_error: 1, empty: 1, refused_url: 1, page_error: 1 });
    expect(r.skipped).toBe(4);
    expect(r.imported).toBe(0);
    expect(r.errors).toHaveLength(3);
    expect(r.errors.some((e) => e.startsWith('cloud_error:'))).toBe(true);
    expect(r.errors.some((e) => e.startsWith('refused_url:'))).toBe(true);
    expect(r.errors.some((e) => e.startsWith('page_error:'))).toBe(true);
    expect(r.errors.some((e) => e.startsWith('empty:'))).toBe(false);
    expect(cloudCalls()).toHaveLength(3);
    expect(vi.mocked(callAIWaterfall)).not.toHaveBeenCalled();
    expect(vi.mocked(pool.query)).not.toHaveBeenCalled();
  });

  it('без ключа — reason firecrawl_not_configured и строка в логе, облака нет', async () => {
    delete process.env.FIRECRAWL_API_KEY;
    const r = await importLegislation(['https://law.example.ru/a']);
    expect(r.reason).toBe('firecrawl_not_configured');
    expect(calls).toHaveLength(0);
    expect(logs.some((l) => l.includes('[legislation]') && l.includes('ключа нет'))).toBe(true);
  });

  it('крон без ключа отвечает ok: false — ноль записей без входа не успех', async () => {
    delete process.env.FIRECRAWL_API_KEY;
    process.env.CRON_SECRET = 'test-cron-secret';
    const { NextRequest } = await import('next/server');
    const res = await legislationGET(new NextRequest('https://vedarai.ru/api/cron/legislation-sync', {
      headers: { authorization: 'Bearer test-cron-secret' },
    }));
    const body = await res.json() as { ok: boolean; reason?: string };
    expect(body.reason).toBe('firecrawl_not_configured');
    expect(body.ok).toBe(false);
  });
});

describe('проверка фактов Scout: отказ облака — чтение напрямую', () => {
  it('адрес статьи с параметрами в облако не уходит, текст читается напрямую', async () => {
    cloud = () => okPage(`ИЗ ОБЛАКА ${LONG_TEXT}`);
    const text = await fetchArticleText('https://news.example.com/a?utm_source=feed');
    expect(cloudCalls()).toHaveLength(0);
    expect(text).toContain('статья напрямую');
  });

  it('ошибка облака не глушится: строка в логе и чтение напрямую', async () => {
    cloud = () => json({ success: false, error: 'Internal' }, 500);
    const text = await fetchArticleText('https://news.example.com/b');
    expect(cloudCalls()).toHaveLength(1);
    expect(logs.some((l) => l.includes('[firecrawl] cloud_error'))).toBe(true);
    expect(text).toContain('статья напрямую');
  });

  it('текст из облака есть — он и берётся', async () => {
    cloud = () => okPage(`ИЗ ОБЛАКА ${LONG_TEXT}`);
    const text = await fetchArticleText('https://news.example.com/c');
    expect(text.startsWith('ИЗ ОБЛАКА')).toBe(true);
    expect(calls.filter((c) => c.url.startsWith('https://news.example.com/'))).toHaveLength(0);
  });
});

describe('реестр внешних получателей (PAGE_FETCH_ENDPOINTS)', () => {
  it('каждый хост, в который стучится обёртка, записан с юрисдикцией', () => {
    const src = readFileSync(join(ROOT, 'lib/services/ingest/firecrawl.ts'), 'utf-8');
    const hosts = extractLLMHosts(src);
    expect(hosts).toEqual(['api.firecrawl.dev']);
    const registered = new Map(PAGE_FETCH_ENDPOINTS.map((e) => [e.host, e]));
    for (const h of hosts) {
      const entry = registered.get(h);
      expect(entry, `хост ${h} не в PAGE_FETCH_ENDPOINTS`).toBeDefined();
      expect(entry?.jurisdiction).toBe('USA');
      expect(entry?.domestic).toBe(false);
    }
  });
});

// Поиск по всему репозиторию (`git grep --untracked`) обычно занимает доли
// секунды, но первый вызов читает файлы с холодного диска: 10.12 в общем
// прогоне 85 файлов он шёл 21 с при пределе 5 с по умолчанию. Предел — сверху,
// как у хуков в vitest.config.ts: зависший поиск по-прежнему краснеет.
describe('запреты: новых мест вызова и обходов нет', { timeout: 60_000 }, () => {
  // Весь репозиторий, а не список папок: корневые instrumentation.ts и
  // middleware.ts, infra/, integrations/, contexts/, workflow-файлы и ещё не
  // добавленные в git файлы. Вне проверки только тесты (они называют
  // запрещённое, чтобы его проверить) и тексты .md.
  function grepFiles(pattern: string): string[] {
    return execSync(
      `git grep --untracked -lE ${JSON.stringify(pattern)} -- . ':!tests' ':!*.md' || true`,
      { cwd: ROOT, encoding: 'utf-8' },
    ).trim().split('\n').filter(Boolean).sort();
  }

  it('обёртку зовут ровно два потребителя', () => {
    // Импорт по алиасу, относительный импорт соседа и require — любым способом.
    const IMPORT = `(from|import\\(|require\\()[[:space:]]*['"]([^'"]*ingest/firecrawl|\\./firecrawl|\\.\\./ingest/firecrawl)['"]`;
    expect(grepFiles(IMPORT)).toEqual([
      'lib/agents/scout-digest.ts',
      'lib/services/ingest/legislation-importer.ts',
    ]);
  });

  it('к облаку Firecrawl мимо обёртки никто не обращается', () => {
    expect(grepFiles('firecrawl\\.dev')).toEqual([
      'lib/agents/compliance/provider-registry.ts',
      'lib/services/ingest/firecrawl.ts',
    ]);
    expect(grepFiles('@mendable/firecrawl|firecrawl-js')).toEqual([]);
    const pkg = readFileSync(join(ROOT, 'package.json'), 'utf-8');
    expect(pkg).not.toMatch(/firecrawl/i);
  });

  it('в обёртке нет других адресов облака: extract, agent, crawl, map, search, batch', () => {
    const src = readFileSync(join(ROOT, 'lib/services/ingest/firecrawl.ts'), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/[^\n]*/gm, '$1');
    const urls = src.match(/https?:\/\/[^\s'"`]+/g) ?? [];
    expect(urls).toEqual([FIRECRAWL_SCRAPE_ENDPOINT]);
    expect(src).not.toMatch(/\/v[0-9]+\/(extract|agent|crawl|map|search|batch|deep-research|llmstxt)/);
    expect(src).not.toMatch(/['"](json|extract|screenshot|rawHtml|html|links|changeTracking)['"]/);
  });
});
