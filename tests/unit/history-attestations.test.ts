// @vitest-environment node
/**
 * Свидетельства о месте из старых источников (1611, #4778) и хроника
 * извержений ГВП (#4780).
 *
 * Судится поведение: разбор настоящих записей ГВП, строка для человека,
 * правило «два признака разного рода», решение пачкой «всё или ничего» и
 * прогон крона с подставной базой и сетью. Записи ниже сняты 28.12 с сервера
 * ГВП (слой Smithsonian_VOTW_Holocene_Eruptions, вулкан 300260, Ключевской).
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import {
  buildGvpAttestations,
  buildGvpEruptionsUrl,
  describeGvpEruption,
  gvpDate,
  evidenceWords,
  gvpWithdrawalBlocker,
  parseGvpEruptions,
  pairSignals,
  type GvpEruptionData,
} from '@/lib/history/gvp-eruptions';
import { approvalBlocker, describeAttestation } from '@/lib/history/attestations';
import { initialStatus, parseSignals } from '@/lib/history/signals';
import { GVP_CONFIRMED_PAIRS, type GvpConfirmedPair } from '@/lib/geo/gvp-confirmed-pairs';
import { HISTORY_SOURCES } from '@/lib/history/sources';

const { requireAdmin, dbQuery, txQuery, poolQuery } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  dbQuery: vi.fn(),
  txQuery: vi.fn(),
  poolQuery: vi.fn(),
}));

vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: (...a: unknown[]) => requireAdmin(...a) }));
vi.mock('@/lib/database', () => ({
  query: (...a: unknown[]) => dbQuery(...a),
  transaction: async (cb: (c: { query: typeof txQuery }) => Promise<unknown>) => cb({ query: txQuery }),
}));
vi.mock('@/lib/db-pool', () => ({ pool: { query: (...a: unknown[]) => poolQuery(...a) } }));
vi.mock('@/lib/auth/cron', () => ({ getCronSecret: (r: Request) => r.headers.get('authorization')?.replace('Bearer ', '') ?? '' }));

const raw = (o: Partial<Record<string, unknown>>) => ({
  Volcano_Number: 300260, Volcano_Name: 'Klyuchevskoy', Activity_Type: 'Confirmed Eruption',
  ExplosivityIndexMax: null, ExplosivityIndexModifier: null, ActivityArea: null, ActivityUnit: null,
  StartEvidenceMethod: null, StartDateYearModifier: null, StartDateYear: null, StartDateYearUncertainty: null,
  StartDateDayModifier: null, StartDateMonth: null, StartDateDay: null, StartDateDayUncertainty: null,
  EndDateYearModifier: null, EndDateYear: null, EndDateYearUncertainty: null, EndDateDayModifier: null,
  EndDateMonth: null, EndDateDay: null, EndDateDayUncertainty: null,
  ...o,
});

/** Пять настоящих записей ГВП о Ключевском плюс одна неподтверждённая. */
const GVP_ANSWER = {
  type: 'FeatureCollection',
  numberReturned: 6,
  features: [
    { properties: raw({ Eruption_Number: 19393, StartEvidenceMethod: 'Isotopic: 14C (uncalibrated)', StartDateYearModifier: '?', StartDateYear: -3950, StartDateMonth: 0, StartDateDay: 0 }) },
    { properties: raw({ Eruption_Number: 19394, StartEvidenceMethod: 'Correlation: Tephrochronology', StartDateYearModifier: '?', StartDateYear: -1050, StartDateMonth: 0, StartDateDay: 0 }) },
    { properties: raw({ Eruption_Number: 19395, StartEvidenceMethod: 'Isotopic: 14C (uncalibrated)', StartDateYearModifier: '?', StartDateYear: 550, StartDateMonth: 0, StartDateDay: 0 }) },
    { properties: raw({ Eruption_Number: 22675, StartEvidenceMethod: 'Observations: Reported', StartDateYear: 2026, StartDateMonth: 8, StartDateDay: 15, EndDateYear: 2026, EndDateMonth: 8, EndDateDay: 30 }) },
    { properties: raw({ Eruption_Number: 22610, ExplosivityIndexMax: 3, StartEvidenceMethod: 'Observations: Reported', StartDateYear: 2025, StartDateMonth: 4, StartDateDay: 8, EndDateYear: 2025, EndDateMonth: 8, EndDateDay: 16 }) },
    { properties: raw({ Eruption_Number: 99999, Activity_Type: 'Uncertain Eruption', StartDateYear: 1900 }) },
  ],
};

const KLYUCH = GVP_CONFIRMED_PAIRS.find((p) => p.volcanoNumber === 300260)!;
const KRESTOVSKY = GVP_CONFIRMED_PAIRS.find((p) => p.confidence === 'distance-only')!;

describe('разбор ответа ГВП', () => {
  it('берёт все строки с номерами и считает, сколько пришло', () => {
    const p = parseGvpEruptions(GVP_ANSWER);
    expect(p.features).toBe(6);
    expect(p.eruptions).toHaveLength(6);
    expect(p.unparsed).toBe(0);
  });

  it('строка без номера извержения — не кандидат, но она посчитана', () => {
    const p = parseGvpEruptions({ features: [{ properties: { Volcano_Number: 300260 } }] });
    expect(p).toMatchObject({ features: 1, unparsed: 1 });
    expect(p.eruptions).toEqual([]);
  });

  it('ответ без features — ноль строк, а не исключение', () => {
    expect(parseGvpEruptions({ error: 'x' })).toEqual({ features: 0, eruptions: [], unparsed: 0, declared: null });
  });

  it('адрес просит только названные вулканы и без геометрии', () => {
    const u = new URL(buildGvpEruptionsUrl([300260, 300100, 300260]));
    expect(u.searchParams.get('typeName')).toBe('GVP-VOTW:Smithsonian_VOTW_Holocene_Eruptions');
    expect(u.searchParams.get('CQL_FILTER')).toBe('Volcano_Number IN (300100,300260)');
    expect(u.searchParams.get('propertyName')).not.toContain('GeoLocation');
  });
});

describe('строка извержения для человека — только из полей записи', () => {
  const [bce, , , , recent] = parseGvpEruptions(GVP_ANSWER).eruptions;

  it('свежее извержение: даты начала и конца, способ, сила', () => {
    expect(describeGvpEruption(recent)).toBe(
      'Извержение: началось 8 апреля 2025 г., закончилось 16 августа 2025 г., по наблюдениям, сила по шкале VEI — 3.',
    );
  });

  it('до нашей эры, год неуверенный, месяц 0 — без выдуманного января', () => {
    expect(describeGvpEruption(bce)).toBe(
      'Извержение: предположительно 3950 г. до н. э., по радиоуглеродной датировке, без калибровки.',
    );
  });

  it('месяц без дня и погрешность года', () => {
    expect(gvpDate(1737, 10, 0, null, null)).toBe('октябрь 1737 г.');
    expect(gvpDate(1700, null, null, null, 25)).toBe('1700 г. (± 25 лет)');
    expect(gvpDate(1700, null, null, null, 2)).toBe('1700 г. (± 2 года)');
    expect(gvpDate(null, 5, 5, null, null)).toBeNull();
  });

  it('незнакомый способ датировки не переводится догадкой', () => {
    expect(evidenceWords('Dendrochronology')).toBe('способ датировки в базе ГВП: «Dendrochronology»');
  });

  it('строка выписки ГВП строится из data, а не из сохранённого текста', () => {
    expect(describeAttestation({ source_key: 'gvp-votw', data: recent, translated_text: 'чужое', original_text: '{}' }))
      .toContain('8 апреля 2025');
    expect(describeAttestation({ source_key: 'gvp-votw', data: { foo: 1 }, translated_text: null, original_text: '{}' }))
      .toBeNull();
  });
});

describe('выписки по подтверждённым парам', () => {
  const eruptions = parseGvpEruptions(GVP_ANSWER).eruptions;

  it('точная пара — два признака разного рода, статус «ждёт проверки»', () => {
    const { rows, uncertainSkipped } = buildGvpAttestations(eruptions, [KLYUCH], 'v');
    expect(uncertainSkipped).toBe(1);
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r.status).toBe('pending');
      expect(new Set(r.match_signals.map((s) => s.kind))).toEqual(new Set(['distance', 'name']));
      expect(r.place_id).toBe(KLYUCH.placeId);
    }
    expect(rows.map((r) => r.locator)).toContain('300260/22610');
    expect(rows.find((r) => r.locator === '300260/19393')!.observed_year).toBe(-3950);
  });

  it('пара «только расстояние» — один признак, выписки сразу «не сопоставлено»', () => {
    const asIfKrestovsky: GvpConfirmedPair = { ...KRESTOVSKY, volcanoNumber: 300260 };
    const { rows } = buildGvpAttestations(eruptions, [asIfKrestovsky], 'v');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === 'unmatched')).toBe(true);
    expect(pairSignals(KRESTOVSKY)).toHaveLength(1);
  });

  it('вершина комплекса получает пометку, что извержение — комплекса', () => {
    const member = GVP_CONFIRMED_PAIRS.find((p) => p.confidence === 'complex-member')!;
    const name = pairSignals(member).find((s) => s.kind === 'name')!;
    expect(name.detail).toContain('не обязательно этой вершины');
  });

  it('извержения вулканов вне пар не раздаются никому', () => {
    const { rows, foreignSkipped } = buildGvpAttestations(eruptions, [], 'v');
    expect(rows).toEqual([]);
    expect(foreignSkipped).toBe(5);
  });
});

describe('правило одобрения', () => {
  const two = [{ kind: 'distance', detail: '0.1 км' }, { kind: 'name', detail: 'Klyuchevskoy' }];

  it('ГВП в реестре с проверенным правом', () => {
    expect(HISTORY_SOURCES['gvp-votw'].rights).toBe('ok');
  });

  it('два признака разного рода — можно', () => {
    expect(approvalBlocker({ status: 'pending', source_key: 'gvp-votw', match_signals: two })).toBeNull();
  });

  it('два признака одного рода — это один признак', () => {
    const same = [{ kind: 'name', detail: 'a' }, { kind: 'name', detail: 'b' }];
    expect(approvalBlocker({ status: 'pending', source_key: 'gvp-votw', match_signals: same })).toMatch(/разного рода 1/);
    expect(initialStatus(parseSignals(same))).toBe('unmatched');
  });

  it('признак без слов — не признак', () => {
    const blank = [{ kind: 'distance', detail: ' ' }, { kind: 'name', detail: 'x' }];
    expect(parseSignals(blank)).toHaveLength(1);
  });

  it('незаписанный источник и рассмотренная выписка — нельзя', () => {
    expect(approvalBlocker({ status: 'pending', source_key: 'krasheninnikov', match_signals: two })).toMatch(/не записан/);
    expect(approvalBlocker({ status: 'approved', source_key: 'gvp-votw', match_signals: two })).toMatch(/уже рассмотрена/);
  });
});

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
}

describe('решение пачкой: всё или ничего', () => {
  beforeEach(() => {
    requireAdmin.mockReset().mockResolvedValue({ userId: '11111111-2222-3333-4444-555555555555', email: 'a@b', role: 'admin' });
    txQuery.mockReset();
  });

  const good = { id: '1', status: 'pending', source_key: 'gvp-votw', match_signals: [{ kind: 'distance', detail: 'd' }, { kind: 'name', detail: 'n' }] };
  const weak = { id: '2', status: 'pending', source_key: 'gvp-votw', match_signals: [{ kind: 'distance', detail: 'd' }] };

  it('одна выписка без второго признака — 409, и ничего не обновлено', async () => {
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    txQuery.mockResolvedValueOnce({ rows: [good, weak] });
    const res = await POST(post('http://x/api/admin/history-attestations/review', { ids: [1, 2], action: 'approve' }));
    expect(res.status).toBe(409);
    const json = await res.json() as { problems: Array<{ id: string }> };
    expect(json.problems.map((p) => p.id)).toEqual(['2']);
    expect(txQuery).toHaveBeenCalledTimes(1);
  });

  it('все годятся — одобрены, проверяющий записан', async () => {
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    txQuery.mockResolvedValueOnce({ rows: [good] }).mockResolvedValueOnce({ rowCount: 1 });
    const res = await POST(post('http://x/api/admin/history-attestations/review', { ids: [1], action: 'approve' }));
    expect(res.status).toBe(200);
    const [, params] = txQuery.mock.calls[1] as [string, unknown[]];
    expect(params).toEqual([[1], 'approved', null, '11111111-2222-3333-4444-555555555555']);
  });

  it('отказ без причины не принимается', async () => {
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    const res = await POST(post('http://x/api/admin/history-attestations/review', { ids: [1], action: 'reject' }));
    expect(res.status).toBe(400);
    expect(txQuery).not.toHaveBeenCalled();
  });

  it('без прав администратора — дверь закрыта до всякого запроса', async () => {
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    requireAdmin.mockResolvedValueOnce(NextResponse.json({ error: 'no' }, { status: 403 }));
    const res = await POST(post('http://x/api/admin/history-attestations/review', { ids: [1], action: 'approve' }));
    expect(res.status).toBe(403);
    expect(txQuery).not.toHaveBeenCalled();
  });
});

describe('список для проверки', () => {
  beforeEach(() => {
    requireAdmin.mockReset().mockResolvedValue({ userId: 'u', email: 'a@b', role: 'admin' });
    dbQuery.mockReset();
  });

  it('каждая запись — со строкой для человека и причиной, если одобрить нельзя', async () => {
    const { GET } = await import('@/app/api/admin/history-attestations/route');
    const data = parseGvpEruptions(GVP_ANSWER).eruptions[4];
    dbQuery
      .mockResolvedValueOnce({ rows: [
        { id: '7', place_id: KLYUCH.placeId, place_name: 'Вулкан Ключевская сопка', source_key: 'gvp-votw', locator: '300260/22610',
          source_version: 'v', scan_url: null, original_text: '{}', translated_text: null, model: null, data,
          observed_year: 2025, published_year: null, name_in_source: 'Klyuchevskoy',
          match_signals: [{ kind: 'distance', detail: 'd' }], status: 'pending', reject_reason: null, reviewed_at: null },
      ] })
      .mockResolvedValueOnce({ rows: [{ n: 30 }] })
      .mockResolvedValueOnce({ rows: [{ status: 'pending', n: 1 }] });
    const res = await GET(new NextRequest('http://x/api/admin/history-attestations'));
    const json = await res.json() as { data: { items: Array<{ line: string; blocker: string | null }>; truncated: boolean; placesTotal: number } };
    expect(json.data.placesTotal).toBe(30);
    expect(json.data.truncated).toBe(true);
    expect(String(dbQuery.mock.calls[0][0])).toMatch(/GROUP BY a\.place_id[\s\S]*LIMIT 25/);
    expect(json.data.items[0].line).toContain('8 апреля 2025');
    expect(json.data.items[0].blocker).toMatch(/разного рода 1/);
  });

  it('база не ответила — 503 словами, а не пустой список', async () => {
    const { GET } = await import('@/app/api/admin/history-attestations/route');
    dbQuery.mockRejectedValueOnce(Object.assign(new Error('boom'), { code: '42P01' }));
    const res = await GET(new NextRequest('http://x/api/admin/history-attestations'));
    expect(res.status).toBe(503);
  });
});

describe('крон хроники извержений', () => {
  const OLD_SECRET = process.env.CRON_SECRET;
  afterAll(() => { process.env.CRON_SECRET = OLD_SECRET; });
  beforeEach(() => {
    process.env.CRON_SECRET = 'sekret';
    poolQuery.mockReset();
    vi.unstubAllGlobals();
  });

  function cronPost(qs = ''): NextRequest {
    return new NextRequest(`http://x/api/cron/history-gvp-eruptions${qs}`, { method: 'POST', headers: { authorization: 'Bearer sekret' } });
  }

  it('без секрета — 401, сеть не тронута', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const res = await POST(new NextRequest('http://x/api/cron/history-gvp-eruptions', { method: 'POST' }));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('пробный прогон считает и ничего не пишет', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(GVP_ANSWER), { status: 200 })));
    poolQuery.mockResolvedValueOnce({ rows: [] });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const res = await POST(cronPost());
    const json = await res.json() as { dryRun: boolean; inserted: number; uncertainSkipped: number; byStatus: Record<string, number> };
    expect(res.status).toBe(200);
    expect(json.dryRun).toBe(true);
    expect(json.uncertainSkipped).toBe(1);
    expect(json.inserted).toBe(5);
    expect(json.byStatus.pending).toBe(5);
    expect(poolQuery).toHaveBeenCalledTimes(1);
    expect(String(poolQuery.mock.calls[0][0])).not.toMatch(/INSERT/);
  });

  it('запись кладёт новое и не трогает рассмотренное человеком', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(GVP_ANSWER), { status: 200 })));
    const rows = buildGvpAttestations(parseGvpEruptions(GVP_ANSWER).eruptions, GVP_CONFIRMED_PAIRS, 'v').rows;
    const approvedChanged = rows[0];
    poolQuery
      .mockResolvedValueOnce({ rows: [{ place_id: approvedChanged.place_id, locator: approvedChanged.locator, status: 'approved', original_text: '{"old":1}', signals: JSON.stringify(approvedChanged.match_signals), reviewed: true }] })
      .mockResolvedValueOnce({ rowCount: rows.length - 1 });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const res = await POST(cronPost('?dry_run=false'));
    const json = await res.json() as { inserted: number; changedAfterReview: Array<{ locator: string }> };
    expect(json.inserted).toBe(rows.length - 1);
    expect(json.changedAfterReview.map((c) => c.locator)).toEqual([approvedChanged.locator]);
    const [sql, params] = poolQuery.mock.calls[1] as [string, unknown[][]];
    expect(sql).toMatch(/WHERE place_history_attestations\.reviewed_at IS NULL/);
    expect(params[1]).not.toContain(approvedChanged.locator);
  });

  it('ГВП вернул ноль строк — отказ, а не «извержений не было»', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ features: [] }), { status: 200 })));
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const res = await POST(cronPost('?dry_run=false'));
    expect(res.status).toBe(502);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('ГВП ответил ошибкой — 502 с причиной', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('down', { status: 503 })));
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const res = await POST(cronPost());
    expect(res.status).toBe(502);
  });

});

describe('замечания Bugbot к #4785', () => {
  const OLD_SECRET = process.env.CRON_SECRET;
  afterAll(() => { process.env.CRON_SECRET = OLD_SECRET; });
  beforeEach(() => {
    process.env.CRON_SECRET = 'sekret';
    poolQuery.mockReset();
    txQuery.mockReset();
    requireAdmin.mockReset().mockResolvedValue({ userId: '[REDACTED-PAN]', email: 'a@b', role: 'admin' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(GVP_ANSWER), { status: 200 })));
  });
  const cronPost = (qs = '?dry_run=false') =>
    new NextRequest(`http://x/api/cron/history-gvp-eruptions${qs}`, { method: 'POST', headers: { authorization: 'Bearer sekret' } });
  const fresh = () => buildGvpAttestations(parseGvpEruptions(GVP_ANSWER).eruptions, GVP_CONFIRMED_PAIRS, 'v').rows;

  it('«не наше место» человека повторный прогон не возвращает в очередь', async () => {
    const r = fresh()[0];
    poolQuery
      .mockResolvedValueOnce({ rows: [{ place_id: r.place_id, locator: r.locator, status: 'unmatched', original_text: '{"old":1}', signals: '[]', reviewed: true }] })
      .mockResolvedValue({ rowCount: 0 });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { changedAfterReview: Array<{ locator: string }>; updatedPending: number };
    expect(json.changedAfterReview.map((c) => c.locator)).toEqual([r.locator]);
    expect(json.updatedPending).toBe(0);
    const params = poolQuery.mock.calls[1][1] as unknown[][];
    const written = (params[0] as string[]).map((p, i) => `${p}|${(params[1] as string[])[i]}`);
    expect(written).not.toContain(`${r.place_id}|${r.locator}`);
  });

  it('машинное «не сопоставлено» прогон обновляет', async () => {
    const r = fresh()[0];
    poolQuery
      .mockResolvedValueOnce({ rows: [{ place_id: r.place_id, locator: r.locator, status: 'unmatched', original_text: '{"old":1}', signals: '[]', reviewed: false }] })
      .mockResolvedValue({ rowCount: 1 });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { updatedPending: number };
    expect(json.updatedPending).toBe(1);
  });

  it('извержение, которого ГВП больше не отдаёт, уходит из очереди с причиной; рассмотренное — в расхождения', async () => {
    poolQuery
      .mockResolvedValueOnce({ rows: [
        { place_id: KLYUCH.placeId, locator: '300260/1', status: 'pending', original_text: '{}', signals: '[]', reviewed: false },
        { place_id: KLYUCH.placeId, locator: '300260/2', status: 'approved', original_text: '{}', signals: '[]', reviewed: true },
        { place_id: 'not-a-pair-place', locator: '300260/3', status: 'pending', original_text: '{}', signals: '[]', reviewed: false },
      ] })
      .mockResolvedValue({ rowCount: 1 });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { withdrawn: number; changedAfterReview: Array<{ locator: string; gone?: boolean }> };
    expect(json.withdrawn).toBe(1);
    expect(json.changedAfterReview).toEqual([{ placeId: KLYUCH.placeId, locator: '300260/2', status: 'approved', gone: true }]);
    const upd = poolQuery.mock.calls.find((c) => /SET status = 'rejected'/.test(String(c[0])))!;
    expect(String(upd[0])).toMatch(/reviewed_at IS NULL/);
    expect(upd[1]).toEqual([[KLYUCH.placeId], ['300260/1'], expect.stringContaining('нет')]);
  });

  it('пробный прогон ничего не снимает', async () => {
    poolQuery.mockResolvedValueOnce({ rows: [
      { place_id: KLYUCH.placeId, locator: '300260/1', status: 'pending', original_text: '{}', signals: '[]', reviewed: false },
    ] });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost(''))).json() as { withdrawn: number };
    expect(json.withdrawn).toBe(1);
    expect(poolQuery).toHaveBeenCalledTimes(1);
  });

  it('решение по месту берёт все его ждущие выписки из базы, а не с экрана', async () => {
    const two = [{ kind: 'distance', detail: 'd' }, { kind: 'name', detail: 'n' }];
    txQuery
      .mockResolvedValueOnce({ rows: [
        { id: '11', status: 'pending', source_key: 'gvp-votw', match_signals: two },
        { id: '12', status: 'pending', source_key: 'gvp-votw', match_signals: two },
      ] })
      .mockResolvedValueOnce({ rowCount: 2 });
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    const res = await POST(post('http://x/api/admin/history-attestations/review', { placeId: KLYUCH.placeId, action: 'approve' }));
    expect(res.status).toBe(200);
    expect(String(txQuery.mock.calls[0][0])).toMatch(/WHERE place_id = \$1 AND status = 'pending'/);
    expect(txQuery.mock.calls[0][1]).toEqual([KLYUCH.placeId, null]);
    expect((txQuery.mock.calls[1][1] as unknown[])[0]).toEqual([11, 12]);
  });

  it('место без ждущих выписок — 409, а не «готово»', async () => {
    txQuery.mockResolvedValueOnce({ rows: [] });
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    const res = await POST(post('http://x/api/admin/history-attestations/review', { placeId: 'x', action: 'unmatched' }));
    expect(res.status).toBe(409);
  });

  it('нужно назвать ровно одно: выписки или место', async () => {
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    expect((await POST(post('http://x/r', { action: 'approve' }))).status).toBe(400);
    expect((await POST(post('http://x/r', { ids: [1], placeId: 'x', action: 'approve' }))).status).toBe(400);
    expect((await POST(post('http://x/r', { ids: [1], sourceKey: 'gvp-votw', action: 'approve' }))).status).toBe(400);
    expect(txQuery).not.toHaveBeenCalled();
  });
});

describe('замечания Bugbot к #4791', () => {
  const OLD_SECRET = process.env.CRON_SECRET;
  afterAll(() => { process.env.CRON_SECRET = OLD_SECRET; });
  beforeEach(() => {
    process.env.CRON_SECRET = 'sekret';
    poolQuery.mockReset();
    txQuery.mockReset();
    dbQuery.mockReset();
    requireAdmin.mockReset().mockResolvedValue({ userId: '11111111-2222-3333-4444-555555555555', email: 'a@b', role: 'admin' });
  });
  const cronPost = () =>
    new NextRequest('http://x/api/cron/history-gvp-eruptions?dry_run=false', { method: 'POST', headers: { authorization: 'Bearer sekret' } });
  const answer = (extra: Record<string, unknown>) =>
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...GVP_ANSWER, ...extra }), { status: 200 })));
  const onePendingGone = () => poolQuery
    .mockResolvedValueOnce({ rows: [
      { place_id: KLYUCH.placeId, locator: '300260/1', status: 'pending', original_text: '{}', signals: '[]', reviewed: false },
    ] })
    .mockResolvedValue({ rowCount: 1 });
  const rejectCalls = () => poolQuery.mock.calls.filter((c) => /SET status = 'rejected'/.test(String(c[0])));

  it('ответ с неразобранной строкой выписки не снимает и называет причину', async () => {
    answer({ features: [...GVP_ANSWER.features, { properties: { Volcano_Number: 300260 } }] });
    onePendingGone();
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { withdrawn: number; withdrawSkipped: { reason: string; wouldWithdraw: number } | null };
    expect(json.withdrawn).toBe(0);
    expect(json.withdrawSkipped).toEqual({ reason: expect.stringContaining('неразобранных'), wouldWithdraw: 1 });
    expect(rejectCalls()).toHaveLength(0);
  });

  it('обрезанный ответ (сервер объявил больше строк, чем прислал) выписки не снимает', async () => {
    answer({ numberMatched: 900 });
    onePendingGone();
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { withdrawn: number; withdrawSkipped: { reason: string } | null };
    expect(json.withdrawn).toBe(0);
    expect(json.withdrawSkipped?.reason).toMatch(/объявил 900/);
    expect(rejectCalls()).toHaveLength(0);
  });

  it('полный ответ с объявленным числом строк снимает как прежде', async () => {
    answer({ numberMatched: GVP_ANSWER.features.length });
    onePendingGone();
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { withdrawn: number; withdrawSkipped: unknown };
    expect(json.withdrawn).toBe(1);
    expect(json.withdrawSkipped).toBeNull();
    expect(rejectCalls()).toHaveLength(1);
  });

  it('правило полноты: каждая причина отказа и пределы', () => {
    const ok = { features: 10, unparsed: 0, declared: 10, unknownActivity: 0, gone: 1, pendingBefore: 800 };
    expect(gvpWithdrawalBlocker(ok)).toBeNull();
    expect(gvpWithdrawalBlocker({ ...ok, declared: null })).toBeNull();
    expect(gvpWithdrawalBlocker({ ...ok, unparsed: 1 })).toMatch(/неразобранных/);
    expect(gvpWithdrawalBlocker({ ...ok, declared: 11 })).toMatch(/объявил 11/);
    expect(gvpWithdrawalBlocker({ ...ok, unknownActivity: 2 })).toMatch(/незнакомый вид/);
    expect(gvpWithdrawalBlocker({ ...ok, gone: 80 })).toBeNull();
    expect(gvpWithdrawalBlocker({ ...ok, gone: 81 })).toMatch(/больше предела 80/);
    expect(gvpWithdrawalBlocker({ ...ok, gone: 5, pendingBefore: 6 })).toBeNull();
    expect(gvpWithdrawalBlocker({ ...ok, gone: 6, pendingBefore: 6 })).toMatch(/больше предела 5/);
  });

  it('незнакомый вид активности у извержения выписки не снимает', async () => {
    answer({ features: [...GVP_ANSWER.features, { properties: raw({ Eruption_Number: 77777, Activity_Type: 'Discredited Eruption' }) }] });
    onePendingGone();
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { withdrawn: number; withdrawSkipped: { reason: string } | null };
    expect(json.withdrawn).toBe(0);
    expect(json.withdrawSkipped?.reason).toMatch(/незнакомый вид/);
  });

  it('«одобрить место» с единственным отрывком книги — 409: книгу одобряют только отдельно', async () => {
    const two = [{ kind: 'distance', detail: 'd' }, { kind: 'name', detail: 'n' }];
    txQuery.mockResolvedValueOnce({ rows: [{ id: '21', status: 'pending', source_key: 'krasheninnikov-1755', match_signals: two }] });
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    const res = await POST(post('http://x/api/admin/history-attestations/review', { placeId: KLYUCH.placeId, action: 'approve' }));
    expect(res.status).toBe(409);
    expect(txQuery).toHaveBeenCalledTimes(1);
  });

  it('тот же отрывок, названный по номеру, одобряется', async () => {
    const two = [{ kind: 'distance', detail: 'd' }, { kind: 'name', detail: 'n' }];
    txQuery
      .mockResolvedValueOnce({ rows: [{ id: '21', status: 'pending', source_key: 'krasheninnikov-1755', match_signals: two }] })
      .mockResolvedValueOnce({ rowCount: 1 });
    const { POST } = await import('@/app/api/admin/history-attestations/review/route');
    const res = await POST(post('http://x/api/admin/history-attestations/review', { ids: [21], action: 'approve' }));
    expect(res.status).toBe(200);
  });

  it('список листается по местам, и места с ждущими выписками идут первыми', async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: 60 }] }).mockResolvedValueOnce({ rows: [] });
    const { GET } = await import('@/app/api/admin/history-attestations/route');
    const res = await GET(new NextRequest('http://x/api/admin/history-attestations?status=all&page=2'));
    const json = await res.json() as { data: { page: number; truncated: boolean } };
    expect(dbQuery.mock.calls[0][1]).toEqual([true, 50]);
    expect(String(dbQuery.mock.calls[0][0])).toMatch(/ORDER BY BOOL_OR\(a\.status = 'pending'\) DESC[\s\S]*OFFSET \$2::int/);
    expect(json.data.page).toBe(2);
    expect(json.data.truncated).toBe(false);
  });

  it('предел массового снятия считается только по выпискам мест из пар (Bugbot к #5147)', async () => {
    answer({});
    const gonePair = Array.from({ length: 6 }, (_, i) => (
      { place_id: KLYUCH.placeId, locator: `300260/${i + 1}`, status: 'pending', original_text: '{}', signals: '[]', reviewed: false }
    ));
    const offPairs = Array.from({ length: 100 }, (_, i) => (
      { place_id: `gone-from-pairs-${i}`, locator: `1/${i}`, status: 'pending', original_text: '{}', signals: '[]', reviewed: false }
    ));
    poolQuery.mockResolvedValueOnce({ rows: [...gonePair, ...offPairs] }).mockResolvedValue({ rowCount: 1 });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { withdrawn: number; withdrawSkipped: { reason: string; wouldWithdraw: number } | null };
    expect(json.withdrawn).toBe(0);
    expect(json.withdrawSkipped).toEqual({ reason: expect.stringContaining('из 6 нерассмотренных'), wouldWithdraw: 6 });
    expect(rejectCalls()).toHaveLength(0);
  });

  it('неполный ответ назван в отчёте, даже когда снимать нечего (Bugbot к #5147)', async () => {
    answer({ numberMatched: 900 });
    poolQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValue({ rowCount: 1 });
    const { POST } = await import('@/app/api/cron/history-gvp-eruptions/route');
    const json = await (await POST(cronPost())).json() as { withdrawn: number; withdrawSkipped: { reason: string; wouldWithdraw: number } | null };
    expect(json.withdrawn).toBe(0);
    expect(json.withdrawSkipped).toEqual({ reason: expect.stringMatching(/объявил 900/), wouldWithdraw: 0 });
  });

  it('номер страницы не числом — первая страница, а не ошибка', async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ n: 0 }] }).mockResolvedValueOnce({ rows: [] });
    const { GET } = await import('@/app/api/admin/history-attestations/route');
    await GET(new NextRequest('http://x/api/admin/history-attestations?page=-3'));
    expect(dbQuery.mock.calls[0][1]).toEqual([false, 0]);
  });
});

describe('данные из подтверждённых пар', () => {
  it('у каждой пары не меньше одного признака, у точной — два', () => {
    for (const p of GVP_CONFIRMED_PAIRS) {
      const s = pairSignals(p);
      expect(s.length).toBeGreaterThanOrEqual(1);
      if (p.confidence === 'exact') expect(initialStatus(s)).toBe('pending');
      if (p.confidence === 'distance-only') expect(initialStatus(s)).toBe('unmatched');
    }
  });

  it('запись с пустыми полями всё равно даёт строку', () => {
    const empty = { ...raw({ Eruption_Number: 1 }) } as unknown as GvpEruptionData;
    expect(describeGvpEruption(empty)).toBe('Извержение: год в базе ГВП не указан.');
  });
});
