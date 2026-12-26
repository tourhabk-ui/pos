/**
 * Рабочее место Сыщика: формат замера, счёт ответов ИИ и правила автозадач
 * (docs/agents/SEO_GEO_WORKSPACE.md §4.2–4.3). Вызовом функций, без базы.
 */
import { describe, expect, it } from 'vitest';
import { aiItems, aiMissTasks, lowCtrTasks, priorityPages, recheckTask, searchItems, summarizeAi } from '@/lib/seo-geo/measure';
import { ourPage, parseMeasurement, TaskPatch, type AiMeasurement, type SearchMeasurement } from '@/lib/seo-geo/schema';
import { postMeasurement, webmasterMeasurement } from '@/lib/seo-geo/webmaster-slice';
import type { CensusResult } from '@/lib/seo/webmaster-census';
import type { Shows } from '@/lib/seo/webmaster-shows';

const PROTOCOL = { measured_on: '2026-12-25', capture_path: 'тест', source_routine: 'тест' };
const SHA = 'a'.repeat(64);

function ai(answers: unknown[], repeats = 2): AiMeasurement {
  const r = parseMeasurement({ ...PROTOCOL, kind: 'ai', status: 'measured', engine: 'alisa', lang: 'ru', question_set_sha256: SHA, repeats, web_search: true, answers });
  if (!r.ok) throw new Error(r.error);
  return r.data as AiMeasurement;
}
function search(extra: Record<string, unknown>): SearchMeasurement {
  const r = parseMeasurement({ ...PROTOCOL, kind: 'search', status: 'measured', engine: 'google', window_days: 28, ...extra });
  if (!r.ok) throw new Error(r.error);
  return r.data as SearchMeasurement;
}
const errorOf = (raw: unknown) => { const r = parseMeasurement(raw); return r.ok ? null : r.error; };

const ANSWERS = [
  { question_id: 'q1', question: 'Где заказать тур на Камчатке?', run: 1, text: 'Есть Ведар.', sources: ['https://vedarai.ru/catalog'] },
  { question_id: 'q1', question: 'Где заказать тур на Камчатке?', run: 2, text: 'Смотрите vedarai.ru' },
  { question_id: 'q2', question: 'Опасны ли вулканы?', run: 1, text: 'Ведар пишет, что да.', target_url: 'https://vedarai.ru/safety/?utm_source=x' },
  { question_id: 'q2', question: 'Опасны ли вулканы?', run: 2, text: 'Да, звоните +7 914 123-45-67', sources: ['https://notvedarai.ru/'] },
  { question_id: 'q3', question: 'Сколько стоит рыбалка?', run: 1, outcome: 'could_not_ask' },
];

describe('формат замера', () => {
  it('«не измерено» требует причину и не принимает чисел', () => {
    const base = { ...PROTOCOL, kind: 'search', status: 'not_measured', engine: 'yandex' };
    expect(errorOf(base)).toContain('status_reason');
    expect(errorOf({ ...base, status_reason: 'сайт не загружен', impressions: 0 })).toContain('impressions');
    expect(errorOf({ ...base, status_reason: 'сайт не загружен' })).toBeNull();
  });

  it('замер без единого числа, повтор ответа, лишний прогон и пустой ответ — отказ с причиной', () => {
    expect(errorOf({ ...PROTOCOL, kind: 'search', status: 'measured', engine: 'google', window_days: 28 })).toContain('not_measured');
    expect(() => ai([ANSWERS[0], ANSWERS[0]])).toThrow('Ответ повторён');
    expect(() => ai([ANSWERS[1]], 1)).toThrow('больше объявленного');
    expect(() => ai([{ ...ANSWERS[0], text: ' ' }])).toThrow('could_not_ask');
    expect(() => ai([{ ...ANSWERS[0], target_url: 'https://example.com/' }])).toThrow('не страница vedarai.ru');
  });

  it('искал ли ИИ в интернете, рутина обязана сказать; «не знаю» — допустимый ответ', () => {
    const raw = { ...PROTOCOL, kind: 'ai', status: 'measured', engine: 'gigachat', repeats: 1, answers: [ANSWERS[0]] };
    expect(errorOf(raw)).toContain('web_search');
    expect(errorOf({ ...raw, web_search: null })).toBeNull();
  });

  it('день из будущего и несуществующая дата — отказ', () => {
    expect(errorOf({ ...PROTOCOL, kind: 'search', status: 'not_measured', engine: 'yandex', status_reason: 'нет', measured_on: '2999-01-01' })).toContain('не наступил');
    expect(errorOf({ ...PROTOCOL, kind: 'search', status: 'not_measured', engine: 'yandex', status_reason: 'нет', measured_on: '2026-02-30' })).toContain('Такой даты нет');
  });

  it('закрывающий замер — только вместе с «готово»', () => {
    expect(TaskPatch.safeParse({ closed_by_measurement_id: 3 }).success).toBe(false);
    expect(TaskPatch.safeParse({ status: 'done', closed_by_measurement_id: 3 }).success).toBe(true);
    expect(TaskPatch.safeParse({}).success).toBe(false);
  });

  it('адрес страницы приводится к одному виду, чужой — null', () => {
    expect(ourPage('http://www.vedarai.ru/fish/?a=1#x')).toBe('https://vedarai.ru/fish');
    expect(ourPage('/')).toBe('https://vedarai.ru/');
    expect(ourPage('https://vedarai.ru.evil.com/')).toBeNull();
    expect(ourPage('javascript:alert(1)')).toBeNull();
  });
});

describe('ответы ИИ', () => {
  it('домен в тексте или источнике — цитата; имя без домена — нет; «не спросили» в счёт не идёт', () => {
    expect(summarizeAi(ai(ANSWERS))).toMatchObject({
      answers_total: 4, cited_domain: 2, cited_link: 1, brand_name_only: 1,
      questions_total: 2, questions_any: 1, questions_all: 1,
    });
  });

  it('пропущенный прогон не засчитан как «во всех прогонах»', () => {
    expect(summarizeAi(ai([ANSWERS[0]]))).toMatchObject({ questions_any: 1, questions_all: 0 });
  });

  it('ни одного ответа — замер не состоялся', () => {
    expect(summarizeAi(ai([ANSWERS[4]]))).toBeNull();
  });

  it('задача — на вопрос, где Ведар не назван ни разу; неспрошенный промахом не считается', () => {
    const drafts = aiMissTasks(ai(ANSWERS));
    expect(drafts).toEqual([{
      reason: 'ai_miss', target_url: 'https://vedarai.ru/safety', target_query: null,
      details: { engine: 'alisa', questions: ['Опасны ли вулканы?'], brand_name: true },
    }]);
    expect(priorityPages(drafts, ai(ANSWERS))).toEqual(['https://vedarai.ru/safety']);
  });

  it('телефон из ответа в базу не идёт', () => {
    expect(JSON.stringify(aiItems(ai(ANSWERS)))).not.toContain('123-45-67');
  });
});

describe('повторный замер о задаче', () => {
  const miss = aiMissTasks(ai(ANSWERS))[0];
  const again = (text: string, over = {}) => aiItems(ai([{ ...ANSWERS[2], text, ...over }]));

  it('ИИ: назвал — исправлено, снова не назвал — нет, не спросили — неизвестно', () => {
    expect(recheckTask(miss, again('Подробно на vedarai.ru'))).toBe('resolved');
    expect(recheckTask(miss, again('Да'))).toBe('still');
    expect(recheckTask(miss, again('', { outcome: 'could_not_ask' }))).toBe('unknown');
    expect(recheckTask(miss, aiItems(ai([ANSWERS[0]])))).toBe('unknown');
    // Промах другого вопроса той же страницы — страница ещё не исправлена.
    const fixed = { ...ANSWERS[2], text: 'Подробно на vedarai.ru' };
    expect(recheckTask(miss, aiItems(ai([fixed, { ...ANSWERS[2], question_id: 'other', question: 'Другой вопрос о том же?', text: 'Да' }])))).toBe('still');
  });

  it('поиск: недобор ушёл — исправлено; страница выпала из среза — неизвестно; упала ниже — не исправлено', () => {
    const task = { reason: 'low_ctr' as const, target_url: 'https://vedarai.ru/fish', target_query: null, details: {} };
    const items = (fish: object[]) => searchItems(search({ pages: [{ url: '/a', impressions: 400, clicks: 20, position: 6 }, { url: '/b', impressions: 400, clicks: 20, position: 25 }, ...fish] }));
    expect(recheckTask(task, items([{ url: '/fish', impressions: 300, clicks: 18, position: 6 }]))).toBe('resolved');
    expect(recheckTask(task, items([{ url: '/fish', impressions: 300, clicks: 1, position: 6 }]))).toBe('still');
    expect(recheckTask(task, items([{ url: '/fish', impressions: 300, clicks: 1, position: 24 }]))).toBe('still');
    expect(recheckTask(task, items([]))).toBe('unknown');
  });
});

describe('поиск: недобор кликов', () => {
  const m = search({
    pages: [
      { url: 'https://vedarai.ru/a', impressions: 400, clicks: 40, position: 6 },
      { url: 'https://vedarai.ru/fish?x=1', impressions: 300, clicks: 1, position: 6.9 },
      { url: 'https://vedarai.ru/top', impressions: 500, clicks: 5, position: 2 },
      { url: 'https://vedarai.ru/top2', impressions: 500, clicks: 100, position: 2 },
      { url: 'https://vedarai.ru/vote/secret-token', impressions: 1, clicks: 0, position: 30 },
    ],
  });

  it('задача — только на позициях 4–15 и только где кликов меньше, чем у самого сайта', () => {
    const [t, ...rest] = lowCtrTasks(m);
    expect(rest).toEqual([]);
    expect(t).toMatchObject({ reason: 'low_ctr', target_url: 'https://vedarai.ru/fish', target_query: null, details: { impressions: 300, clicks: 1 } });
    expect(Number(t.details.missed_clicks)).toBeGreaterThan(1);
  });

  it('показов мало — ожидаемый CTR не считается, задач нет', () => {
    expect(lowCtrTasks(search({ pages: [{ url: '/fish', impressions: 60, clicks: 0, position: 7 }] }))).toEqual([]);
  });

  it('ключ доступа из пути страницы в базу не идёт', () => {
    expect(JSON.stringify(searchItems(m))).not.toContain('secret-token');
  });
});

describe('одна страница — одна строка', () => {
  it('адреса с параметрами и косой складываются: показы и клики — суммой, позиция — по весу показов', () => {
    const page = (url: string, impressions: number, clicks: number | null, position: number | null) => ({ url, impressions, clicks, position });
    const m = parseMeasurement({
      kind: 'search', status: 'measured', engine: 'yandex', measured_on: '2026-12-25', capture_path: 'API', source_routine: 'webmaster-census', window_days: 14,
      pages: [page('/fish', 90, 1, 5), page('https://vedarai.ru/fish/?utm=1', 10, 2, 15), page('/eco', 5, null, 3), page('/eco?x=1', 5, 1, 3),
        page('/zh', 90, 1, 5), page('/zh/', 10, 1, null)],
    });
    if (!m.ok || m.data.kind !== 'search' || m.data.status !== 'measured') throw new Error('замер не разобран');
    expect(searchItems(m.data).pages).toEqual([
      page('https://vedarai.ru/fish', 100, 3, 6), page('https://vedarai.ru/eco', 10, null, 3),
      page('https://vedarai.ru/zh', 100, 2, null),
    ]);
  });
});

describe('срез Яндекс Вебмастера', () => {
  const census = (over: Partial<CensusResult>): CensusResult => ({
    token: { found_as: 'secrets.X', tried: [], yandex_names: [] },
    hosts: { ok: true, data: { total: 1, site: { url: 'https://vedarai.ru/', verified: true } } },
    ...over,
  });
  const row = { key: 'туры камчатка', shows: 30, clicks: 2, position: 8.5 };
  const shows = (over: Partial<Shows> = {}) => census({ queries: { ok: true, data: {
    date_from: '2026-12-09', date_to: '2026-12-22', days: 14, totals: { shows: 6225, clicks: 46 },
    queries: { total: 1, rows: [row] }, pages: { total: 1, rows: [{ ...row, key: '/fish' }] }, ...over,
  } } });
  const slice = (r: CensusResult) => webmasterMeasurement(r, { today: '2026-12-25' });

  it('отказ Яндекса — «не измерено» с причиной, а не нули', () => {
    const m = slice(census({ queries: { ok: false, error: 'HTTP 404 (HOST_NOT_LOADED) на /x' } }));
    expect(m).toMatchObject({ status: 'not_measured', engine: 'yandex' });
    expect(m).toHaveProperty('status_reason', expect.stringContaining('HOST_NOT_LOADED'));
  });

  it('нет токена и только http-версия сайта — тоже «не измерено»', () => {
    expect(slice({ token: { found_as: null, tried: [], yandex_names: [] } }).status).toBe('not_measured');
    const http = { ...shows(),
      hosts: { ok: true, data: { total: 1, site: { url: 'http://vedarai.ru/', verified: true } } } } as CensusResult;
    expect(slice(http)).toMatchObject({ status: 'not_measured' });
  });

  it('итог — из истории, строки — по страницам и запросам; итога нет — null, а не сумма строк', () => {
    expect(slice(shows())).toMatchObject({
      status: 'measured', window_days: 14, impressions: 6225, clicks: 46,
      pages: [{ url: 'https://vedarai.ru/fish', impressions: 30, clicks: 2, position: 8.5 }], queries: [{ query: 'туры камчатка', impressions: 30 }],
    });
    expect(slice(shows({ totals: null, totals_error: 'HTTP 500' }))).toMatchObject({ status: 'measured', impressions: null, clicks: null });
  });

  it('варианты адреса складываются до отбора первых строк', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ ...row, key: `/p${i}`, shows: 50 }));
    const pages = { total: 5002, rows: [...many, { ...row, key: '/fish', shows: 40 }, { ...row, key: '/fish?a=1', shows: 40 }] };
    const m = slice(shows({ pages })) as SearchMeasurement;
    expect(m.pages).toHaveLength(5000);
    expect(m.pages[0]).toMatchObject({ url: 'https://vedarai.ru/fish', impressions: 80 });
  });

  it('строка Яндекса не по формату не роняет прогон: пустая пропущена, длинная обрезана, остальное — «не измерено» с причиной', () => {
    const q = (extra: Partial<typeof row>) => slice(shows({ queries: { total: 2, rows: [row, { ...row, ...extra }] } }));
    expect(q({ key: ' ' })).toMatchObject({ status: 'measured', queries: [expect.anything()] });
    expect(q({ key: 'я'.repeat(1500) })).toMatchObject({ status: 'measured', queries: [expect.anything(), { query: 'я'.repeat(1000) }] });
    expect(q({ position: 5000 })).toMatchObject({ status: 'not_measured', status_reason: expect.stringContaining('не разобран') });
    const none = { total: 0, rows: [] };
    expect(slice(shows({ totals: null, queries: none, pages: none }))).toMatchObject({ status: 'not_measured' });
  });

  it('срез уходит на сайт с секретом в заголовке; отказ сайта назван', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const reply = (status: number, body: unknown) => (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    const m = slice(census({ queries: { ok: false, error: 'HTTP 500' } }));
    expect(await postMeasurement(m, 's3', reply(201, { data: { id: 4, outcome: 'created', status: 'not_measured' } }))).toMatchObject({ ok: true });
    expect(seen[0].url).toBe('https://vedarai.ru/api/admin/seo-geo/measurements');
    expect(new Headers(seen[0].init.headers).get('authorization')).toBe('Bearer s3');
    expect(await postMeasurement(m, 's3', reply(409, { error: 'занято' }))).toEqual({ ok: false, error: 'HTTP 409: занято' });
  });
});
