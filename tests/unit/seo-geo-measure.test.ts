/**
 * Рабочее место Сыщика: формат замера, счёт ответов ИИ и правила автозадач
 * (docs/agents/SEO_GEO_WORKSPACE.md §4.2–4.3). Вызовом функций, без базы.
 */
import { describe, expect, it } from 'vitest';
import { redactPII } from '@/lib/security/pii-redact';
import { aiItems, cleanAnswer, aiMissTasks, lowCtrTasks, priorityPages, recheckTask, searchItems, summarizeAi } from '@/lib/seo-geo/measure';
import { ourPage, parseMeasurement, TaskPatch, type AiMeasurement, type SearchMeasurement } from '@/lib/seo-geo/schema';
import { postMeasurement, webmasterMeasurement } from '@/lib/seo-geo/webmaster-slice';
import type { CensusResult } from '@/lib/seo/webmaster-census';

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

  it('цена и адрес источника сохраняются как есть (#5000)', () => {
    const urls = [
      'https://ria.ru/20250415/kamchatka-2011238506.html', 'https://vegatourkamchatka.ru/tproduct/980567083242-avachinskii-vulkan',
      'https://vk.com/wall-123456789_1234', 'https://www.tripadvisor.ru/Attraction_Review-g298574-d12345678',
    ];
    for (const text of ['15 000–25 000 ₽', '95 000–140 000 ₽', 'от 8 000 до 12 000 руб.', '1 250 000 рублей', ...urls]) {
      expect(cleanAnswer(`Цена: ${text} за тур`, 8000)).toBe(`Цена: ${text} за тур`);
    }
    const [a] = aiItems(ai([{ ...ANSWERS[2], sources: urls }])).answers;
    expect(a.sources).toEqual(urls);
  });

  it('телефон скрыт рядом с ценой, в ссылке-контакте и в вопросе', () => {
    for (const phone of ['+7 914 123-45-67', '8(4152)12-34-56', '8 914 123 45 67']) {
      for (const text of [`звоните ${phone}, тур 15 000–25 000 ₽`, `15 000–25 000 ₽ ${phone}`, `${phone} 95 000–140 000 ₽`, `${phone} руб`]) {
        const out = cleanAnswer(text, 8000);
        expect(out, text).toContain('[телефон]');
        expect(out.replace(/\D/g, ''), text).not.toMatch(/9141234567|4152123456/);
      }
    }
    // Конец номера, похожий на сумму, — не сумма.
    expect(cleanAnswer('8 4152 412 318 руб. за место', 8000)).not.toContain('412 318');
    for (const sep of [' \u2212 ', '\uFF0D', ' \u200B', ') ']) {
      expect(cleanAnswer(`8 4152${sep}412 318 руб. за место`, 8000), JSON.stringify(sep)).not.toContain('412 318');
    }
    for (const line of [
      'Тур (95 000–140 000 ₽) на 6 дней', '1. 95 000–140 000 ₽', '| Вулканы | 6 | 95 000–140 000 ₽ |', 'Оценка 4.8 — 95 000–140 000 ₽',
      'Скидка 10% — 95 000–140 000 ₽', 'Сезон 2026 — 95 000–140 000 ₽', '| 25 000 ₽ | 95 000–140 000 ₽ |',
      'https://example.com/photo@2x.jpg?id=2011238506', 'https://example.com/photo%402x.jpg?id=2011238506',
    ]) expect(cleanAnswer(line, 8000)).toBe(line);
    // Короткое начало номера: код в скобках, одна «8», код через точку.
    for (const text of ['(914) 1 234 567 руб', '914 1 234 567 руб', '8 914 123 456 руб', 'тел. 8 914 123 456 руб', '914 \u2014 1 234 567 руб']) {
      expect(cleanAnswer(text, 8000), text).toBe(redactPII(text));
    }
    expect(cleanAnswer('(914) 1 234 567 руб', 8000)).toContain('[телефон]');
    for (const mail of ['https://example.com/?m=ivan@2x.com', 'https://example.com/?m=ivan%402x.com']) {
      expect(cleanAnswer(mail, 8000), mail).not.toContain('ivan');
    }
    // Почта в адресе и текст после адреса источника — не адрес страницы.
    for (const mail of ['https://example.com/?mail=ivan@example.com', 'https://example.com/u/ivan%40example.com/20250415']) {
      expect(cleanAnswer(`пишите ${mail}`, 8000), mail).not.toMatch(/ivan(?:@|%40)example/);
      expect(JSON.stringify(aiItems(ai([{ ...ANSWERS[2], sources: [mail] }]))), mail).not.toMatch(/ivan(?:@|%40)example/);
    }
    const [tail] = aiItems(ai([{ ...ANSWERS[2], sources: ['https://ria.ru/20250415/kamchatka-2011238506.html тел. +7 914 123-45-67'] }])).answers;
    expect(tail.sources).toEqual(['https://ria.ru/20250415/kamchatka-2011238506.html тел. [телефон]']);
    for (const link of ['https://wa.me/79141234567', 'https://api.whatsapp.com/send?phone=79141234567', 'https://t.me/+79141234567', 'https://example.com/?tel=79141234567']) {
      expect(cleanAnswer(`пишите ${link}`, 8000), link).not.toContain('79141234567');
      expect(JSON.stringify(aiItems(ai([{ ...ANSWERS[2], sources: [link] }]))), link).not.toContain('79141234567');
    }
    const [a] = aiItems(ai([{ ...ANSWERS[2], question: 'Сколько стоит, +7 914 123-45-67?' }])).answers;
    expect(a.question).toBe('Сколько стоит, [телефон]?');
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
  it('варианты адреса складываются: показы и клики — суммой, позиция — по весу показов, неизвестное остаётся неизвестным', () => {
    const page = (url: string, impressions: number, clicks: number | null, position: number | null) => ({ url, impressions, clicks, position });
    const m = parseMeasurement({
      kind: 'search', status: 'measured', engine: 'yandex', measured_on: '2026-12-25', capture_path: 'API', source_routine: 'webmaster-census', window_days: 14,
      pages: [page('/fish', 90, 1, 5), page('https://vedarai.ru/fish/?utm=1', 10, 2, 15), page('/eco', 5, null, 3), page('/eco?x=1', 5, 1, 3),
        page('/zh', 90, 1, 5), page('/zh/', 10, 1, null)],
    });
    if (!m.ok || m.data.kind !== 'search' || m.data.status !== 'measured') throw new Error('замер не разобран');
    expect(searchItems(m.data).pages).toEqual([
      page('https://vedarai.ru/fish', 100, 3, 6), page('https://vedarai.ru/eco', 10, null, 3), page('https://vedarai.ru/zh', 100, 2, null),
    ]);
  });
});

describe('срез Яндекс Вебмастера', () => {
  const census = (over: Partial<CensusResult>): CensusResult => ({
    token: { found_as: 'secrets.X', tried: [], yandex_names: [] },
    hosts: { ok: true, data: { total: 1, site: { url: 'https://vedarai.ru/', verified: true } } },
    ...over,
  });
  const slice = (r: CensusResult) => webmasterMeasurement(r, { today: '2026-12-25', days: 90 });
  const history = (impressions: number | null, clicks: number | null, avg_position: number | null = 7.5) =>
    ({ ok: true as const, data: { impressions, clicks, avg_position, date_from: '2026-09-27', date_to: '2026-12-25' } });
  const list = (rows: Array<{ value: string; impressions: number | null; clicks: number | null; position: number | null }>) =>
    ({ ok: true as const, data: { count: rows.length, rows, date_from: rows.length ? '2026-12-07' : null, date_to: rows.length ? '2026-12-20' : null } });
  const q1 = { value: 'туры камчатка', impressions: 30, clicks: 2, position: 8.5 };
  const p1 = { value: '/flights', impressions: 300, clicks: 4, position: 9.1 };

  it('итоги — из истории, строки — из аналитики; пустой popular на замер не влияет (прогон 8, 26.12)', () => {
    const m = slice(census({
      queries: { ok: true, data: { date_from: null, date_to: null, total: 0, top: [] } },
      history: history(15415, 234, 7.61),
      analytics_queries: list([q1]),
      analytics_pages: list([p1]),
    }));
    expect(m).toMatchObject({
      status: 'measured', impressions: 15415, clicks: 234, avg_position: 7.61, window_days: 90,
      queries: [{ query: 'туры камчатка', impressions: 30, clicks: 2, position: 8.5 }],
      pages: [{ url: 'https://vedarai.ru/flights', impressions: 300, clicks: 4, position: 9.1 }],
    });
  });

  it('способ съёма одинаков у замеров разных недель: по нему задачу закрывает следующий замер', () => {
    const week = (date_from: string, date_to: string) => slice(census({
      history: history(100, 5), analytics_pages: list([p1]),
      analytics_queries: { ok: true, data: { count: 1, rows: [q1], date_from, date_to } },
    })).capture_path;
    expect(week('2026-12-07', '2026-12-20')).toBe(week('2026-12-14', '2026-12-28'));
  });

  it('история не прочиталась — «не измерено» с причиной, а не нули', () => {
    const m = slice(census({ history: { ok: false, error: 'HTTP 404 (HOST_NOT_LOADED) на /x' }, analytics_queries: list([q1]) }));
    expect(m).toMatchObject({ status: 'not_measured', engine: 'yandex' });
    expect(m).toHaveProperty('status_reason', expect.stringContaining('HOST_NOT_LOADED'));
    expect(slice(census({}))).toMatchObject({ status: 'not_measured' });
  });

  it('нет токена и только http-версия сайта — тоже «не измерено»', () => {
    expect(slice({ token: { found_as: null, tried: [], yandex_names: [] } }).status).toBe('not_measured');
    const http = census({
      hosts: { ok: true, data: { total: 1, site: { url: 'http://vedarai.ru/', verified: true } } },
      history: history(0, 0, null),
    });
    expect(slice(http)).toMatchObject({ status: 'not_measured', status_reason: expect.stringContaining('http-версия') });
  });

  it('строки пусты, а история показывает показы — «не измерено», а не измеренный ноль', () => {
    const m = slice(census({ history: history(15415, 234), analytics_queries: list([]), analytics_pages: list([]) }));
    expect(m).toMatchObject({ status: 'not_measured', status_reason: expect.stringContaining('15415 показов') });
    const failed = slice(census({ history: history(10, 1), analytics_queries: { ok: false, error: 'HTTP 500' }, analytics_pages: list([]) }));
    expect(failed).toMatchObject({ status: 'not_measured', status_reason: expect.stringContaining('HTTP 500') });
  });

  it('история без показов и без строк — честный измеренный ноль', () => {
    expect(slice(census({ history: history(0, 0, null), analytics_queries: list([]), analytics_pages: list([]) })))
      .toMatchObject({ status: 'measured', impressions: 0, clicks: 0 });
  });

  it('строка не по формату не роняет прогон: длинная обрезана, невозможная позиция — «не измерено» с причиной', () => {
    const long = slice(census({ history: history(5, 1), analytics_queries: list([{ ...q1, value: 'я'.repeat(1500) }]) }));
    expect(long).toMatchObject({ status: 'measured', queries: [{ query: 'я'.repeat(1000) }] });
    const bad = slice(census({ history: history(5, 1), analytics_queries: list([{ ...q1, position: 5000 }]) }));
    expect(bad).toMatchObject({ status: 'not_measured', status_reason: expect.stringContaining('не разобран') });
  });

  it('срез уходит на сайт с секретом в заголовке; отказ сайта назван', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const reply = (status: number, body: unknown) => (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    const m = slice(census({ history: { ok: false, error: 'HTTP 500' } }));
    expect(await postMeasurement(m, 's3', reply(201, { data: { id: 4, outcome: 'created', status: 'not_measured' } }))).toMatchObject({ ok: true });
    expect(seen[0].url).toBe('https://vedarai.ru/api/admin/seo-geo/measurements');
    expect(new Headers(seen[0].init.headers).get('authorization')).toBe('Bearer s3');
    expect(await postMeasurement(m, 's3', reply(409, { error: 'занято' }))).toEqual({ ok: false, error: 'HTTP 409: занято' });
  });
});
