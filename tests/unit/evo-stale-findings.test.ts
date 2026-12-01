/**
 * Скан устаревших находок Evo — только счёт (задание 2026-11-29-evo-queue-stale-cleanup).
 *
 * Чистые правила судятся вызовом на граничных данных; скан и подключение к
 * Evolution Loop — с подменённым пулом: видно, какие запросы ушли и в каком
 * порядке. Записи нет ни при каком значении env — это держит и тест здесь, и
 * сцена на настоящем PostgreSQL (tests/integration/evo-stale-cleanup.pg.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const queries: string[] = [];
const queryMock = vi.fn(async (sql: string) => {
  queries.push(sql);
  return { rows: [] as unknown[] };
});
/** Следующий запрос вернёт эти строки; текст запроса всё равно записывается. */
function nextRows(rows: unknown[]) {
  queryMock.mockImplementationOnce(async (sql: string) => {
    queries.push(sql);
    return { rows };
  });
}
vi.mock('@/lib/db-pool', () => ({ pool: { query: (sql: string, params?: unknown[]) => queryMock(sql, params as never) } }));
vi.mock('@/lib/ai/providers', () => ({ callAIDecision: vi.fn(async () => 'план') }));

import {
  judgeFinding, normalizeFindingPath, parseStaleManifest, loadStaleManifest, readStaleConfig,
  scanStaleFindings, STALE_CANARY_FILES, STALE_CREATED_AFTER, STALE_SAMPLE,
  type StaleManifest, type StaleRow, type StaleConfig,
} from '@/lib/agents/evo/stale-findings';
import { STALE_RESERVED_NAMES, STALE_FILE_EXTS } from '@/lib/agents/evo/stale-reserved-names';
import { runEvolutionLoop } from '@/lib/agents/evo/evolution-loop';

const GENERATED_AT = '2026-11-28T12:00:00.000Z';
const FILLER = Array.from({ length: 1000 }, (_, i) => `lib/filler/f${i}.ts`);
const DRY: StaleConfig = { cleanup: 'dry', symbols: 'dry' };

function rawManifest(over: Record<string, unknown> = {}, files: string[] = [], symbols?: Record<string, string[]>) {
  return {
    generated_at: GENERATED_AT,
    files: [...FILLER, ...STALE_CANARY_FILES, ...files],
    commit_sha: 'abcdef1234567',
    commit_sha_reason: 'ok',
    walk_ok: true,
    walk_errors: 0,
    ...(symbols ? { symbols_v: 1, symbols } : {}),
    ...over,
  };
}

function manifest(files: string[] = [], symbols?: Record<string, string[]>): StaleManifest {
  const m = parseStaleManifest(rawManifest({}, files, symbols));
  if (!m.ok) throw new Error(`фикстура манифеста не прошла: ${m.reason}`);
  return m;
}

function row(over: Partial<StaleRow> = {}): StaleRow {
  return {
    id: 'r1', category: 'bug', title: 'Находка', description: null,
    file_path: 'lib/gone/unique-thing.ts', created_at: '2026-10-01T00:00:00Z', ...over,
  };
}

describe('путь находки: что судится', () => {
  it.each([
    [null], [''], ['middleware.ts'], ['docs/x.md'], ['tests/unit/a.test.ts'], ['.github/workflows/a.yml'],
    ['lib/x/*.ts'], ['/abs/lib/a.ts'], ['/lib/a.ts'], ['`/lib/a.ts`'], ['lib/../a.ts'],
    ['app/catalog/(list)/page.tsx'], ['app/blog/[...slug]/page.tsx'], ['app/tours/new/page.tsx'],
    ['lib/new-thing.ts (новый)'], ['lib/new-thing.ts (new)'], ['lib/x.ts нов.'], ['lib/x.ts новый файл'],
    ['lib/a b.ts'], ['lib/a.json'],
  ])('%s не судится', (raw) => {
    expect(normalizeFindingPath(raw)).toBeNull();
  });

  it('./lib/a.ts нормализуется и судится', () => {
    expect(normalizeFindingPath('./lib/a.ts')).toBe('lib/a.ts');
  });

  it('new как подстрока имени пометкой не считается', () => {
    expect(normalizeFindingPath('lib/news-feed.ts')).toBe('lib/news-feed.ts');
    expect(normalizeFindingPath('lib/renewal.ts')).toBe('lib/renewal.ts');
    expect(normalizeFindingPath('components/Newsfeed.tsx')).toBe('components/Newsfeed.tsx');
    expect(normalizeFindingPath('lib/novosti.ts')).toBe('lib/novosti.ts');
  });

  it('путь с пометкой «новый» не кандидат, даже если файла нет', () => {
    const m = manifest();
    expect(judgeFinding(row({ file_path: 'lib/new-thing.ts (новый)' }), m, DRY).kind).toBe('undecided');
    expect(judgeFinding(row({ file_path: 'lib/news-feed.ts' }), m, DRY).kind).toBe('stale_file');
    expect(judgeFinding(row({ file_path: 'lib/renewal.ts' }), m, DRY).kind).toBe('stale_file');
  });
});

describe('правило файла (только метка кандидата)', () => {
  it('файл на месте — не кандидат', () => {
    const m = manifest(['lib/present.ts']);
    expect(judgeFinding(row({ file_path: 'lib/present.ts' }), m, DRY).kind).toBe('keep');
  });

  it('уникальный basename пропал — кандидат stale_file', () => {
    expect(judgeFinding(row(), manifest(), DRY).kind).toBe('stale_file');
  });

  it('перенос с тем же basename — undecided (один и два раза)', () => {
    expect(judgeFinding(row({ file_path: 'lib/a/foo.ts' }), manifest(['lib/b/foo.ts']), DRY))
      .toEqual({ kind: 'undecided', why: 'moved' });
    expect(judgeFinding(row({ file_path: 'lib/a/foo.ts' }), manifest(['lib/b/foo.ts', 'lib/c/foo.ts']), DRY))
      .toEqual({ kind: 'undecided', why: 'moved' });
    expect(judgeFinding(row({ file_path: 'app/operators/_OperatorsClient.tsx' }),
      manifest(['app/hub/admin/operators/_OperatorsClient.tsx']), DRY).kind).toBe('undecided');
  });

  it('спец-имена Next — undecided, даже если такого имени нет нигде', () => {
    const m = manifest();
    for (const p of [
      'app/api/x/route.ts', 'app/x/page.tsx', 'app/x/loading.tsx', 'app/x/error.tsx', 'app/x/not-found.tsx',
      'app/x/layout.tsx', 'lib/x/index.ts', 'app/x/template.tsx', 'app/x/default.tsx', 'app/global-error.tsx',
      'app/x/opengraph-image.tsx', 'app/x/twitter-image.tsx', 'app/icon.tsx', 'app/apple-icon.tsx',
      'app/robots.ts', 'app/manifest.ts', 'app/sitemap.ts',
    ]) {
      expect(judgeFinding(row({ file_path: p }), m, DRY), p).toEqual({ kind: 'undecided', why: 'special_name' });
    }
  });

  it('app/sitemap.ts при живом lib/seo/sitemap-entries.ts — undecided', () => {
    expect(judgeFinding(row({ file_path: 'app/sitemap.ts' }), manifest(['lib/seo/sitemap-entries.ts']), DRY).kind)
      .toBe('undecided');
  });

  it('page.tsx в группе маршрутов и с другим [param] — undecided из-за спец-имени', () => {
    expect(judgeFinding(row({ file_path: 'app/catalog/page.tsx' }), manifest(['app/catalog/(list)/page.tsx']), DRY))
      .toEqual({ kind: 'undecided', why: 'special_name' });
    expect(judgeFinding(row({ file_path: 'app/partner-site/[slug]/page.tsx' }),
      manifest(['app/partner-site/[key]/page.tsx']), DRY)).toEqual({ kind: 'undecided', why: 'special_name' });
  });

  it('путь с (, .. или /new/ — undecided', () => {
    const m = manifest();
    for (const p of ['app/catalog/(list)/x.tsx', 'app/blog/[...slug]/x.tsx', 'app/tours/new/x.tsx']) {
      expect(judgeFinding(row({ file_path: p }), m, DRY).kind, p).toBe('undecided');
    }
  });

  it('перенумерованная миграция — undecided, пропавший хвост — кандидат', () => {
    const m = manifest(['migrations/1100_safety_profile_source.sql']);
    expect(judgeFinding(row({ file_path: 'migrations/1042_safety_profile_source.sql' }), m, DRY))
      .toEqual({ kind: 'undecided', why: 'migration_renumbered' });
    expect(judgeFinding(row({ file_path: 'migrations/1042_gone_unique.sql' }), m, DRY).kind).toBe('stale_file');
  });

  it('смена basename выглядит как удаление — кандидат (остаточный риск, поэтому закрытия нет)', () => {
    expect(judgeFinding(row({ file_path: 'components/StayChat.tsx' }), manifest(['components/RequestChat.tsx']), DRY).kind)
      .toBe('stale_file');
  });

  it('пример из жизни: lib/payments/transfer-payments.ts удалён — кандидат', () => {
    expect(judgeFinding(row({ file_path: 'lib/payments/transfer-payments.ts', category: 'security' }), manifest(), DRY).kind)
      .toBe('stale_file');
  });
});

describe('что не судится вовсе', () => {
  it('«Прод 500» — по заголовку, путь собран из адреса', () => {
    const m = manifest();
    expect(judgeFinding(row({ title: 'Прод 500: /api/tours/123', file_path: 'app/api/tours/123/route.ts' }), m, DRY))
      .toEqual({ kind: 'undecided', why: 'prod_500' });
    // Тот же путь с обычным заголовком судится — и попадает под спец-имя.
    expect(judgeFinding(row({ title: 'Ошибка в роуте', file_path: 'app/api/tours/123/route.ts' }), m, DRY))
      .toEqual({ kind: 'undecided', why: 'special_name' });
    expect(judgeFinding(row({ title: 'Прод 500: /x', file_path: 'lib/gone/prod.ts' }), m, DRY).kind).toBe('undecided');
    expect(judgeFinding(row({ title: 'Обычная', file_path: 'lib/gone/prod.ts' }), m, DRY).kind).toBe('stale_file');
  });

  it('с github_issue_url — вердикт за человеком', () => {
    expect(judgeFinding(row({ github_issue_url: 'https://github.com/x/y/issues/1' }), manifest(), DRY).kind)
      .toBe('undecided');
  });

  it('порог 26.07: на секунду раньше — undecided, ровно порог — судится', () => {
    const m = manifest();
    expect(judgeFinding(row({ created_at: '2026-07-26T18:33:18+03:00' }), m, DRY))
      .toEqual({ kind: 'undecided', why: 'before_filter' });
    expect(judgeFinding(row({ created_at: STALE_CREATED_AFTER }), m, DRY).kind).toBe('stale_file');
  });

  it('запас 24 часа до generated_at', () => {
    const m = manifest();
    const at = (h: number) => new Date(Date.parse(GENERATED_AT) - h * 3600_000).toISOString();
    expect(judgeFinding(row({ created_at: at(23) }), m, DRY)).toEqual({ kind: 'undecided', why: 'too_fresh' });
    expect(judgeFinding(row({ created_at: at(25) }), m, DRY).kind).toBe('stale_file');
  });
});

describe('манифест: отказ — третий исход, не «всё устарело»', () => {
  it('нормальный манифест принимается', () => {
    const m = parseStaleManifest(rawManifest());
    expect(m.ok).toBe(true);
    if (m.ok) expect(m.commitSha).toBe('abcdef1234567');
  });

  it.each([
    ['битая форма', 'x', 'bad_manifest'],
    ['files не массив', { ...rawManifest(), files: 'a' }, 'bad_manifest'],
    ['walk_ok: false', rawManifest({ walk_ok: false }), 'walk_failed'],
    ['walk_errors > 0', rawManifest({ walk_errors: 2 }), 'walk_failed'],
    ['нет walk_ok (старый писатель)', rawManifest({ walk_ok: undefined }), 'walk_failed'],
    ['меньше 1000 путей', { ...rawManifest(), files: [...STALE_CANARY_FILES] }, 'too_small'],
    ['нет generated_at', rawManifest({ generated_at: undefined }), 'no_generated_at'],
    ['мусор в generated_at', rawManifest({ generated_at: 'вчера' }), 'no_generated_at'],
  ])('%s', (_name, raw, reason) => {
    expect(parseStaleManifest(raw)).toEqual({ ok: false, reason });
  });

  it.each(STALE_CANARY_FILES.map((c) => [c]))('нет canary %s — canary_missing', (canary) => {
    const raw = rawManifest();
    raw.files = (raw.files as string[]).filter((f) => f !== canary);
    expect(parseStaleManifest(raw)).toEqual({ ok: false, reason: 'canary_missing' });
  });

  it('файла нет и битый JSON — с диска', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'evo-stale-'));
    try {
      expect(await loadStaleManifest(dir)).toEqual({ ok: false, reason: 'no_manifest' });
      writeFileSync(join(dir, 'repo-manifest.json'), '{"files": [');
      expect(await loadStaleManifest(dir)).toEqual({ ok: false, reason: 'bad_manifest' });
      writeFileSync(join(dir, 'repo-manifest.json'), JSON.stringify(rawManifest()));
      expect((await loadStaleManifest(dir)).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('символы с неверной формой не принимаются, правило файла остаётся', () => {
    const m = parseStaleManifest(rawManifest({ symbols_v: 1, symbols: { 'lib/a.ts': [1, 2] } }));
    expect(m.ok && m.symbols).toBeNull();
  });
});

describe('режимы: записи нет ни при каком значении', () => {
  it.each([
    [{}, 'dry', 'dry'],
    [{ EVO_STALE_CLEANUP: 'dry' }, 'dry', 'dry'],
    [{ EVO_STALE_CLEANUP: 'on' }, 'dry', 'dry'],
    [{ EVO_STALE_SYMBOLS: 'on' }, 'dry', 'dry'],
    [{ EVO_STALE_CLEANUP: 'ON', EVO_STALE_SYMBOLS: 'on' }, 'dry', 'dry'],
    [{ EVO_STALE_CLEANUP: 'onn' }, 'dry', 'dry'],
    [{ EVO_STALE_CLEANUP: ' off ' }, 'off', 'off'],
    [{ EVO_STALE_CLEANUP: 'off', EVO_STALE_SYMBOLS: 'dry' }, 'off', 'off'],
    [{ EVO_STALE_SYMBOLS: 'off' }, 'dry', 'off'],
    [{ EVO_STALE_SYMBOLS: 'мусор' }, 'dry', 'dry'],
  ])('%j → cleanup %s, symbols %s', (env, cleanup, symbols) => {
    expect(readStaleConfig(env as Record<string, string>)).toEqual({ cleanup, symbols });
  });
});

describe('правило символа (только счёт)', () => {
  const FILE = 'lib/transfers/service.ts';
  const SYMS = {
    [FILE]: ['createTransfer', 'rowCount'],
    'lib/other/place.ts': ['movedFn', 'nextUrl'],
  };
  const m = () => manifest([FILE, 'lib/other/place.ts'], SYMS);
  const on = (title: string, description: string | null = null, over: Partial<StaleRow> = {}) =>
    judgeFinding(row({ file_path: FILE, title, description, ...over }), m(), DRY);

  it('пример из жизни: createBookingWithLock нет ни в файле, ни в репозитории — кандидат с cited', () => {
    expect(on('Гонка в `createBookingWithLock()`: лок снимается до записи брони'))
      .toEqual({ kind: 'stale_symbol', cited: ['createBookingWithLock'] });
  });

  it('имя есть в файле — не кандидат', () => {
    expect(on('Гонка в `createTransfer()` и `goneFn()`').kind).toBe('keep');
  });

  it('имя есть только в другом файле (перенос) — не кандидат', () => {
    expect(on('Гонка в `movedFn()`').kind).toBe('keep');
  });

  it('чтение свойства из индекса — не кандидат', () => {
    expect(on('Сравнение `result.rowCount` с нулём').kind).toBe('keep');
    expect(on('Опора на `req.nextUrl` в обработчике').kind).toBe('keep');
  });

  it('голое слово — undecided', () => {
    expect(on('Ошибка в createBookingWithLock', null)).toEqual({ kind: 'undecided', why: 'nothing_cited' });
  });

  it.each([
    ['ответ `fetch` не проверяется через `res.ok`'],
    ['`x.id` сравнивается строкой'],
    ['`route.ts` отдаёт 200'],
    ['`promise.catch()` глотает ошибку'],
    ['`.finally()` не снимает лок'],
    ['`headers.get()` читает заголовок дважды'],
  ])('слабое имя: «%s» — undecided, не кандидат', (title) => {
    expect(on(title)).toEqual({ kind: 'undecided', why: 'weak_name' });
  });

  it.each([
    ['нет функции `sanitizeX()`'],
    ['добавить `sanitizeX()` перед записью'],
    ['создать `sanitizeX()`'],
    ['missing helper `sanitizeX()`'],
    ['используйте `AbortSignal.timeout()`'],
    ['`innerHTML` без `DOMPurify.sanitize()`'],
    ['Без `DOMPurify.sanitize()` текст идёт в разметку'],
  ])('маркер намерения: «%s» — undecided', (title) => {
    expect(on(title)).toEqual({ kind: 'undecided', why: 'intent' });
  });

  it('совет (suggestion) не читается', () => {
    const r = { ...row({ file_path: FILE, title: 'Гонка в `goneFn()`' }), suggestion: 'добавить `sanitizeX()`' };
    expect(judgeFinding(r, m(), DRY)).toEqual({ kind: 'stale_symbol', cited: ['goneFn'] });
  });

  it('разведка (intel) символом не судится', () => {
    expect(on('Гонка в `goneFn()`', null, { category: 'intel' }).kind).toBe('keep');
  });

  it('символы off или их нет в манифесте — правило молчит', () => {
    const r = row({ file_path: FILE, title: 'Гонка в `goneFn()`' });
    expect(judgeFinding(r, m(), { cleanup: 'dry', symbols: 'off' }).kind).toBe('keep');
    expect(judgeFinding(r, manifest([FILE]), DRY).kind).toBe('keep');
  });
});

describe('писатель и проверяльщик — один список', () => {
  it('скрипт манифеста резолвит тот же набор, что модуль', () => {
    const req = createRequire(import.meta.url);
    const script = req('../../scripts/write-repo-manifest.js') as {
      loadNameFilters: () => { reserved: Set<string>; exts: Set<string> };
    };
    const { reserved, exts } = script.loadNameFilters();
    expect(reserved.size).toBe(STALE_RESERVED_NAMES.length);
    expect(exts.size).toBe(STALE_FILE_EXTS.length);
    for (const n of STALE_RESERVED_NAMES) expect(reserved.has(n.toLowerCase()), n).toBe(true);
    for (const n of STALE_FILE_EXTS) expect(exts.has(n.toLowerCase()), n).toBe(true);
  });

  it('список закрытый: состав замерзает здесь', () => {
    expect(STALE_RESERVED_NAMES.length).toBe(116);
    expect(Object.isFrozen(STALE_RESERVED_NAMES)).toBe(true);
    expect(STALE_RESERVED_NAMES).toContain('catch');
    expect(STALE_RESERVED_NAMES).toContain('finally');
    expect(STALE_RESERVED_NAMES).toContain('get');
  });
});

describe('скан: считает, ничего не пишет', () => {
  let dir: string;
  beforeEach(() => {
    queries.length = 0;
    queryMock.mockClear();
    dir = mkdtempSync(join(tmpdir(), 'evo-stale-scan-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const putManifest = (files: string[] = [], symbols?: Record<string, string[]>) =>
    writeFileSync(join(dir, 'repo-manifest.json'), JSON.stringify(rawManifest({}, files, symbols)));

  it('off — ни запроса, ни сводки', async () => {
    putManifest();
    expect(await scanStaleFindings({ env: { EVO_STALE_CLEANUP: 'off' }, root: dir })).toEqual({ mode: 'off' });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('отказ манифеста — причина названа, без запроса к базе', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await scanStaleFindings({ env: {}, root: dir });
    expect(s).toMatchObject({ mode: 'dry', skipped_reason: 'no_manifest', examined: 0, closed: 0 });
    expect(queryMock).not.toHaveBeenCalled();
    expect(err.mock.calls.some((c) => String(c[0]).startsWith('[evo-stale] манифест сборки'))).toBe(true);
    err.mockRestore();
  });

  it('запас 24 часа уходит в SELECT той же границей', async () => {
    putManifest();
    await scanStaleFindings({ env: {}, root: dir });
    const params = queryMock.mock.calls[0]?.[1] as unknown as unknown[];
    expect(params[1]).toBe(new Date(Date.parse(GENERATED_AT) - 24 * 3600_000).toISOString());
  });

  it('dry и on: один SELECT, sample не больше 20, closed 0', async () => {
    putManifest(['lib/transfers/service.ts'], { 'lib/transfers/service.ts': ['createTransfer'] });
    const rows = [
      ...Array.from({ length: 25 }, (_, i) => row({ id: `f${i}`, file_path: `lib/gone/u${i}.ts` })),
      row({ id: 's1', file_path: 'lib/transfers/service.ts', title: 'Гонка в `createBookingWithLock()`' }),
    ];
    for (const env of [{}, { EVO_STALE_CLEANUP: 'on' }, { EVO_STALE_SYMBOLS: 'on' }, { EVO_STALE_CLEANUP: 'on', EVO_STALE_SYMBOLS: 'on' }]) {
      queryMock.mockClear();
      queries.length = 0;
      nextRows(rows);
      const s = await scanStaleFindings({ env, root: dir });
      expect(s).toMatchObject({ mode: 'dry', examined: 26, stale_file: 25, stale_symbol: 1, closed: 0, commit_sha: 'abcdef1234567' });
      if (s.mode !== 'dry') throw new Error('ожидался dry');
      expect(s.sample).toHaveLength(STALE_SAMPLE);
      expect(s.sample[0]).toEqual({
        id: 'f0', file_path: 'lib/gone/u0.ts', reason: 'stale_file', category: 'bug', created_at: '2026-10-01T00:00:00.000Z',
      });
      expect(queries).toHaveLength(1);
      expect(queries[0]).toMatch(/^\s*SELECT/);
      expect(queries.join('\n')).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/);
    }
  });

  it('символьный кандидат в sample несёт cited', async () => {
    putManifest(['lib/transfers/service.ts'], { 'lib/transfers/service.ts': ['createTransfer'] });
    nextRows([row({ id: 's1', file_path: 'lib/transfers/service.ts', title: 'Гонка в `createBookingWithLock()`' })]);
    const s = await scanStaleFindings({ env: {}, root: dir });
    expect(s.mode === 'dry' && s.sample[0]).toMatchObject({ id: 's1', reason: 'stale_symbol', cited: ['createBookingWithLock'] });
  });

  it('нет символов в манифесте — no_symbols, правило файла считает', async () => {
    putManifest();
    nextRows([row()]);
    const s = await scanStaleFindings({ env: {}, root: dir });
    expect(s).toMatchObject({ mode: 'dry', skipped_reason: 'no_symbols', stale_file: 1 });
  });

  it('отказ базы — scan_failed, не бросает', async () => {
    putManifest();
    queryMock.mockRejectedValueOnce(Object.assign(new Error('нет связи'), { code: '57P01' }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = await scanStaleFindings({ env: {}, root: dir });
    expect(s).toMatchObject({ mode: 'dry', skipped_reason: 'scan_failed', closed: 0 });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('подключение к Evolution Loop: только путь крона', () => {
  let dir: string;
  beforeEach(() => {
    queries.length = 0;
    queryMock.mockClear();
    dir = mkdtempSync(join(tmpdir(), 'evo-stale-loop-'));
    writeFileSync(join(dir, 'repo-manifest.json'), JSON.stringify(rawManifest()));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('путь крона: скан идёт ДО выборки open и до раннего выхода', async () => {
    const r = await runEvolutionLoop({ staleCleanup: true, root: dir });
    expect(r.stale).toMatchObject({ mode: 'dry', closed: 0 });
    expect(r.processed).toBe(0);
    expect(queries[0]).toMatch(/github_issue_url IS NULL/);
    expect(queries[1]).toMatch(/WHERE status = 'open'/);
  });

  it('путь крона при off: { mode: "off" }', async () => {
    vi.stubEnv('EVO_STALE_CLEANUP', 'off');
    try {
      const r = await runEvolutionLoop({ staleCleanup: true, root: dir });
      expect(r.stale).toEqual({ mode: 'off' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('без параметра (кнопка в админке) — скана нет, поля нет, даже при on', async () => {
    vi.stubEnv('EVO_STALE_CLEANUP', 'on');
    try {
      const r = await runEvolutionLoop();
      expect(r).not.toHaveProperty('stale');
      expect(queries.some((q) => /github_issue_url IS NULL/.test(q))).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('кто зовёт скан: только оркестратор крона', () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
  const calls = (text: string) => [...text.matchAll(/runEvolutionLoop\(([^)]*)\)/g)].map((m) => m[1]!.trim());

  it('оркестратор зовёт со staleCleanup: true', () => {
    expect(calls(src('lib/agents/orchestrator.ts'))).toEqual(['{ staleCleanup: true }']);
  });

  it('кнопка в админке зовёт без параметра — скан там не идёт', () => {
    expect(calls(src('app/api/admin/agents/trigger/route.ts'))).toEqual(['']);
  });
});
