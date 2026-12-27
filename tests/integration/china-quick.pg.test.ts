/**
 * Китайский контур на настоящем PostgreSQL (аудит 15.10, CN-quick).
 *
 * Мок ответил бы на любой SQL, поэтому здесь — схема baseline прода плюс все
 * миграции (tests/helpers/pg-schema.ts). Судится то, что текстом запроса не
 * проверить:
 *
 *   - /zh берёт ВСЕ живые туры под шлюзом витрины (publicTourSql) — больше
 *     прежнего среза в 40, — с вывеской, адресом и открытостью карточки
 *     компании; удалённый и снятый тур в список не входят; порядок — правило
 *     1в (слово владельца 29.10): тур со свободной датой первым, остальные —
 *     жребий дня, а не дата правки и не алфавит компаний;
 *   - счётчик пишет /zh, /zh/* и /sitemap.xml в agent_entry_hits по
 *     семейству и не пишет человека;
 *   - перепись A2A выполняется на схеме прода: окно отсекает старое, регион и
 *     род размечены, ничего не пишется;
 *   - китайские конспекты (CN-pages, миграция 1283): таблица переводов держит
 *     «пустой строки как перевода нет» и один перевод на поле; крон перевода
 *     берёт только живые туры и места по правилу (маршрут живого тура, связь
 *     не «рядом», место видимо); перевод с подменённой моделью пишется, страница,
 *     sitemap и hreflang видят его свежим, а после правки исходника — устаревшим;
 *     китайское имя места — только из источника OSM name:zh.
 *
 * Своя база `china_quick_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

// Модель подменена: перевод — детерминированный и сохраняет числа и латиницу,
// чтобы сверка (lib/zh/translate) его принимала. Остальной модуль — настоящий.
vi.mock('@/lib/ai/providers', async (orig) => {
  const real = await orig<typeof import('@/lib/ai/providers')>();
  const fake = async (messages: Array<{ content: string }>) => {
    const { segments } = JSON.parse(messages[1].content) as { segments: string[] };
    return JSON.stringify({ segments: segments.map((x) => `译文 ${(x.match(/[0-9]+|[A-Za-z][A-Za-z0-9]+/g) ?? []).join(' ')}`.trim()) });
  };
  return { ...real, callAIQualityOrNull: vi.fn(fake), callAIFastOrNull: vi.fn(fake) };
});

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[china-quick.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'china_quick_test';
const OPS = {
  ya: { id: 'c1500000-0000-4000-8000-000000000001', slug: 'test-zh-ya', name: 'Ясный Тест', pub: true },
  al: { id: 'c1500000-0000-4000-8000-000000000002', slug: 'test-zh-al', name: 'Альфа Тест', pub: false },
} as const;
const LIVE_PER_OPERATOR = 21; // 42 живых — больше прежнего среза в 40

const BAIDU = 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)';
const ZH = {
  routeLive: '', routeDead: '',
  placeOn: 'zh-test-place-on', placeNearby: 'zh-test-place-nearby',
  placeDead: 'zh-test-place-dead', placeHidden: 'zh-test-place-hidden',
};
const HUMAN = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

withPg('китайский контур на схеме прода (CN-quick)', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    process.env.CRON_SECRET = 'test-secret';

    // Сцена своя: туры, заведённые миграциями, с витрины убираются.
    await pool.query(`UPDATE operator_tours SET is_active = FALSE`);
    for (const p of Object.values(OPS)) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'operator', '{}'::jsonb, $3, $4, TRUE, 'active')`,
        [p.id, p.name, p.slug, p.pub],
      );
    }
    let n = 0;
    for (const p of Object.values(OPS)) {
      for (let i = 0; i < LIVE_PER_OPERATOR; i++) {
        n++;
        // Ясный правил туры позже — при прежнем ORDER BY updated_at DESC он стоял бы первым.
        await pool.query(
          `INSERT INTO operator_tours (operator_id, title, slug, base_price, max_participants, is_active, is_published, updated_at)
           VALUES ($1, $2, $3, 1000, 10, TRUE, TRUE, NOW() - ($4::int * INTERVAL '1 hour'))`,
          [p.id, `Тур ${String(i).padStart(2, '0')}`, `test-zh-tour-${n}`, p === OPS.ya ? 0 : 100 + i],
        );
      }
    }
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, slug, base_price, max_participants, is_active, is_published, deleted_at)
       VALUES ($1, 'Удалённый', 'test-zh-deleted', 1000, 10, TRUE, TRUE, NOW()),
              ($1, 'Снятый',    'test-zh-inactive', 1000, 10, FALSE, TRUE, NULL)`,
      [OPS.ya.id],
    );

    // Журнал A2A: КНР внешний, КНР проба, РФ, реестр, и старая строка вне окна.
    const rows: Array<[string, string, number, string]> = [
      ['Qwen-Agent', 'other', 3, '1 hour'],
      ['deepseek-audit', 'other', 2, '2 hours'],
      ['GigaChat', 'other', 1, '3 hours'],
      ['A2A-Registry-TaskProbe', 'other', 4, '1 day'],
      ['Kimi-Old', 'other', 5, '40 days'],
    ];
    for (const [agent, family, count, ago] of rows) {
      for (let i = 0; i < count; i++) {
        await pool.query(
          `INSERT INTO a2a_requests (created_at, binding, op, version, ok, input, state, agent, ua_family, caller_hash)
           VALUES (NOW() - $1::interval, 'jsonrpc', 'SendMessage', '1.0', TRUE, 'text', 'completed', $2, $3, $4)`,
          [ago, agent, family, `hash-${agent}`],
        );
      }
    }
    // Вызовы инструментов через A2A (перепись 12.11): внешний читает и оставляет заявку,
    // своя проверка зовёт тоже — в счёт внешних она не идёт; одна строка вне окна.
    const toolCall = async (agent: string, tool: string | null, state: string, count = 1, ago = '1 hour') => {
      for (let i = 0; i < count; i++) {
        await pool.query(
          `INSERT INTO a2a_requests (created_at, binding, op, version, ok, input, tool, state, agent, ua_family, caller_hash)
           VALUES (NOW() - $1::interval, 'jsonrpc', 'SendMessage', '1.0', TRUE, 'tool', $2, $3, $4, 'other', $5)`,
          [ago, tool, state, agent, `hash-${agent}`],
        );
      }
    };
    await toolCall('Qwen-Agent', 'get_tours', 'completed', 2);
    await toolCall('Qwen-Agent', 'create_lead', 'rejected');
    await toolCall('GigaChat', null, 'failed');
    await toolCall('vedar-eval', 'get_tours', 'completed', 3);
    await toolCall('vedar-research', 'safety_status', 'completed');
    await toolCall('Qwen-Agent', 'get_weather', 'completed', 1, '40 days');
    // Наши отказы клиенту (#4488): закрытый по имени агент — три строки 403 и ни одного сообщения;
    // живой внешний упёрся в предел дважды — до тела (op invalid) и на пределе текста (op SendMessage,
    // как пишет роут) — и раз ошибся версией: это и есть ошибка протокола.
    const refused = async (agent: string, code: string, count = 1, op = 'invalid') => {
      for (let i = 0; i < count; i++) {
        await pool.query(
          `INSERT INTO a2a_requests (created_at, binding, op, version, ok, error_code, agent, ua_family, caller_hash)
           VALUES (NOW() - '30 minutes'::interval, 'jsonrpc', $4, '1.0', FALSE, $1, $2, 'other', $3)`,
          [code, agent, `hash-${agent}`, op],
        );
      }
    };
    await refused('Oliver-World-Agent-Network', 'ClientBlocked', 3);
    await refused('Qwen-Agent', 'ClientRateLimited');
    await refused('Qwen-Agent', 'ClientRateLimited', 1, 'SendMessage');
    await refused('Qwen-Agent', 'VersionNotSupported');

    // Китайские конспекты: маршрут живого тура и маршрут снятого тура, четыре
    // места с разной связью и видимостью, имена места из двух источников.
    const r = await pool.query<{ id: string }>(
      `INSERT INTO kamchatka_routes (category, title) VALUES ('hiking', 'ZH маршрут живого тура'), ('hiking', 'ZH маршрут снятого тура') RETURNING id`,
    );
    [ZH.routeLive, ZH.routeDead] = r.rows.map((x) => x.id);
    await pool.query(`UPDATE operator_tours SET route_id = $1 WHERE slug = 'test-zh-tour-1'`, [ZH.routeLive]);
    await pool.query(`UPDATE operator_tours SET route_id = $1 WHERE slug = 'test-zh-inactive'`, [ZH.routeDead]);
    for (const [id, slug, visible] of [
      [ZH.placeOn, 'test-zh-place-on', true],
      [ZH.placeNearby, 'test-zh-place-nearby', true],
      [ZH.placeDead, 'test-zh-place-dead', true],
      [ZH.placeHidden, 'test-zh-place-hidden', false],
    ] as const) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, description, slug, is_visible, ark_id, location_type)
         VALUES ($1, $2, 54.5, 158.5, 'Место у тропы, 2 км от стоянки.', $3, $4, gen_random_uuid(), 'lake')`,
        [id, `ZH место ${slug}`, slug, visible],
      );
    }
    for (const [route, place, kind] of [
      [ZH.routeLive, ZH.placeOn, 'waypoint'],
      [ZH.routeLive, ZH.placeNearby, 'nearby'],
      [ZH.routeDead, ZH.placeDead, 'waypoint'],
      [ZH.routeLive, ZH.placeHidden, 'waypoint'],
    ] as const) {
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1, $2, 0, $3)`,
        [route, place, kind],
      );
    }
    await pool.query(
      `INSERT INTO place_aliases (place_id, alias, source_name)
       VALUES ($1, '测试别名', 'Википедия'), ($1, '测试地点', 'OpenStreetMap name:zh')`,
      [ZH.placeOn],
    );
  }, 600_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  it('/zh: все живые туры без среза, с компанией; порядок — правило 1в (29.10)', async () => {
    // Один тур «Ясного» (последнего по алфавиту) ведёт календарь со свободной
    // датой: по алфавиту он стоял бы в хвосте, по правилу 1в — первым.
    const dated = await pool.query<{ id: string }>(
      `SELECT id::text AS id FROM operator_tours WHERE operator_id = $1 AND slug LIKE 'test-zh-tour-%' ORDER BY id DESC LIMIT 1`,
      [OPS.ya.id],
    );
    await pool.query(
      `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled)
       VALUES ($1, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + 20, 6, FALSE)`,
      [dated.rows[0].id],
    );
    const { loadZhTours } = await import('@/lib/zh/entry');
    const { offerOrderDay, tourLot } = await import('@/lib/tours/offer-order');
    const tours = await loadZhTours();
    const day = offerOrderDay();
    expect(tours).not.toBeNull();
    const mine = (tours ?? []).filter((t) => t.slug?.startsWith('test-zh-'));
    expect(mine).toHaveLength(LIVE_PER_OPERATOR * 2);
    expect(mine.map((t) => t.slug)).not.toContain('test-zh-deleted');
    expect(mine.map((t) => t.slug)).not.toContain('test-zh-inactive');
    // Тур со свободной датой — первым, дата пришла из базы.
    expect(mine[0].id).toBe(dated.rows[0].id);
    expect(mine[0].operator_name).toBe('Ясный Тест');
    expect(mine[0].nearest_free_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Остальные — жребий дня (FNV-1a с fmix32 от даты по Камчатке и id), не алфавит и не дата правки.
    const rest = mine.slice(1);
    expect(rest.every((t) => t.nearest_free_date == null)).toBe(true);
    expect(rest.map((t) => t.id)).toEqual([...rest].sort((a, b) => tourLot(day, a.id) - tourLot(day, b.id)).map((t) => t.id));
    // Адрес и открытость карточки компании приходят из базы — ссылкой станет только открытая.
    expect(mine.find((t) => t.operator_name === 'Ясный Тест')).toMatchObject({ operator_slug: 'test-zh-ya', operator_public: true });
    expect(mine.find((t) => t.operator_name === 'Альфа Тест')).toMatchObject({ operator_public: false });
  });

  it('счётчик: /zh, /zh/* и /sitemap.xml пишутся по семейству, человек на /zh — нет', async () => {
    const { recordAgentEntryHit, recordZhEntryHit } = await import('@/lib/analytics/agent-entry-hits');
    recordZhEntryHit('/zh', BAIDU);
    recordZhEntryHit('/zh', BAIDU);
    recordZhEntryHit('/zh', HUMAN);
    recordZhEntryHit('/zh/tours/x', BAIDU);
    recordAgentEntryHit('/sitemap.xml', BAIDU);
    // Запись не ждётся вызывающим — ждём её здесь.
    let got: Array<{ path: string; family: string; hits: number }> = [];
    for (let i = 0; i < 50; i++) {
      got = (await pool.query(`SELECT path, family, hits FROM agent_entry_hits WHERE day = CURRENT_DATE ORDER BY path, family`)).rows;
      if (got.reduce((s, r) => s + r.hits, 0) >= 4) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(got).toEqual([
      { path: '/sitemap.xml', family: 'baidu', hits: 1 },
      { path: '/zh', family: 'baidu', hits: 2 },
      { path: '/zh/*', family: 'baidu', hits: 1 },
    ]);
  });

  it('перепись A2A: окно отсекает старое, регион и род размечены, журнал не меняется', async () => {
    const before = (await pool.query(`SELECT COUNT(*)::int AS n FROM a2a_requests`)).rows[0].n;
    const { GET } = await import('@/app/api/cron/a2a-census/route');
    const res = await GET(new NextRequest('http://localhost/api/cron/a2a-census?days=30', { headers: { authorization: 'Bearer test-secret' } }));
    expect(res.status).toBe(200);
    const body = await res.json() as {
      window_total: number; journal_total_all_time: number;
      china: { external: { agents: number; requests: number }; own_and_probes: { agents: number; requests: number } };
      ru: { external: { requests: number } };
      by_kind: { registry: { requests: number }; probe: { agents: number; requests: number } };
      by_agent: Array<{ agent: string; protocol_errors: number; client_blocked: number }>;
      external: Record<string, number>;
      external_tools: { tools: Array<Record<string, unknown>>; total_sends: number; write_sends: number; write_completed: number };
      named_like_ours: { names: string[]; agents: number; sends: number };
      external_without_named_like_ours: { agents: number; sends: number };
      external_refused: Record<string, unknown>;
      external_without_refused: Record<string, unknown>;
    };
    expect(body.window_total).toBe(24);
    expect(body.journal_total_all_time).toBe(30);
    expect(body.by_agent.map((a) => a.agent)).not.toContain('Kimi-Old');
    expect(body.china.external).toEqual({ agents: 1, requests: 9 });
    expect(body.china.own_and_probes).toEqual({ agents: 1, requests: 2 });
    expect(body.ru.external.requests).toBe(2);
    expect(body.by_kind.registry.requests).toBe(4);
    // Своя проверка по имени (vedar-eval) — среди проб, не среди внешних.
    expect(body.by_kind.probe).toEqual({ agents: 2, requests: 5 });
    // Сырые числа внешних — как в журнале, с закрытым агентом; наши отказы (403/429) — не ошибки протокола
    // и не сообщения: отказанный на пределе текста SendMessage в sends не попал (sends 9, не 10).
    expect(body.external).toEqual({
      agents: 4, requests: 15, card_reads: 0, protocol_errors: 1, client_blocked: 3, client_rate_limited: 2,
      sends: 9, text_sends: 4, tool_sends: 5, completed: 7, rejected: 1, failed: 1,
    });
    expect(body.external_refused).toEqual({
      agents: 2, requests: 5, client_blocked: 3, client_rate_limited: 2,
      // Порядок — как у строк агентов: по числу запросов.
      names: ['Qwen-Agent (закрыт 0, предел 2)', 'Oliver-World-Agent-Network (закрыт 3, предел 0)'],
    });
    // Спрос без наших «нет»: закрытый агент выпал, живой остался без одного отказанного запроса.
    expect(body.external_without_refused).toMatchObject({ agents: 3, requests: 10, protocol_errors: 1, client_blocked: 0, client_rate_limited: 0, sends: 9 });
    expect(body.by_agent.find((a) => a.agent === 'Oliver-World-Agent-Network')).toMatchObject({ protocol_errors: 0, client_blocked: 3 });
    // Инструменты — только внешних и только в окне; пишущий отмечен; сумма сходится со сводкой.
    expect(body.external_tools.tools).toEqual([
      { tool: 'get_tours', write: false, sends: 2, completed: 2, rejected: 0, failed: 0, agents: 1, agent_names: ['Qwen-Agent'] },
      { tool: 'create_lead', write: true, sends: 1, completed: 0, rejected: 1, failed: 0, agents: 1, agent_names: ['Qwen-Agent'] },
      { tool: 'safety_status', write: false, sends: 1, completed: 1, rejected: 0, failed: 0, agents: 1, agent_names: ['vedar-research'] },
      { tool: null, write: false, sends: 1, completed: 0, rejected: 0, failed: 1, agents: 1, agent_names: ['GigaChat'] },
    ]);
    expect(body.external_tools).toMatchObject({ total_sends: body.external.tool_sends, write_sends: 1, write_completed: 0 });
    // Имя «как у наших» вне списка проверок: названо, род не подменён.
    expect(body.named_like_ours).toMatchObject({ names: ['vedar-research (1, сообщений 1)'], agents: 1, sends: 1 });
    expect(body.external_without_named_like_ours).toMatchObject({ agents: 3, sends: 8 });
    const after = (await pool.query(`SELECT COUNT(*)::int AS n FROM a2a_requests`)).rows[0].n;
    expect(after).toBe(before);
  });

  it('миграция 1283: пустого перевода и чужого языка нет, один перевод на поле', async () => {
    const hash = 'a'.repeat(64);
    const ins = (text: string, lang = 'zh-CN') => pool.query(
      `INSERT INTO content_translations (entity_type, entity_id, field, lang, source_hash, text, model)
       VALUES ('tour', 'mig-check', 'title', $1, $2, $3, 'ai-quality')`,
      [lang, hash, text],
    );
    await expect(ins('   ')).rejects.toMatchObject({ code: '23514' });
    await expect(ins('标题', 'en')).rejects.toMatchObject({ code: '23514' });
    await ins('标题');
    await expect(ins('标题二')).rejects.toMatchObject({ code: '23505' });
    await pool.query(`DELETE FROM content_translations WHERE entity_id = 'mig-check'`);
  });

  it('отбор: только живые туры; места — на маршруте живого тура, связь не «рядом», место видимо', async () => {
    const { loadZhTourSources, loadZhPlaceSources } = await import('@/lib/zh/content');
    const tours = await loadZhTourSources();
    const slugs = tours.map((t) => t.slug);
    expect(slugs.filter((x) => x?.startsWith('test-zh-tour-'))).toHaveLength(LIVE_PER_OPERATOR * 2);
    expect(slugs).not.toContain('test-zh-deleted');
    expect(slugs).not.toContain('test-zh-inactive');
    const places = (await loadZhPlaceSources()).map((p) => p.id);
    expect(places).toContain(ZH.placeOn);
    expect(places).not.toContain(ZH.placeNearby);
    expect(places).not.toContain(ZH.placeDead);
    expect(places).not.toContain(ZH.placeHidden);
  });

  it('место из программы живого тура (operator_tour_places, 1578) — тоже по правилу; снятого тура — нет', async () => {
    const { loadZhPlaceSources } = await import('@/lib/zh/content');
    const link = (slug: string, place: string) => pool.query(
      `INSERT INTO operator_tour_places (tour_id, place_id, reason) SELECT id, $2, 'сцена' FROM operator_tours WHERE slug = $1`,
      [slug, place],
    );
    await link('test-zh-tour-2', ZH.placeNearby);
    await link('test-zh-inactive', ZH.placeDead);
    await link('test-zh-tour-2', ZH.placeHidden);
    try {
      const places = (await loadZhPlaceSources()).map((p) => p.id);
      expect(places).toContain(ZH.placeNearby);
      expect(places).not.toContain(ZH.placeDead);
      expect(places).not.toContain(ZH.placeHidden);
    } finally {
      await pool.query(`DELETE FROM operator_tour_places WHERE reason = 'сцена'`);
    }
  });

  it('крон: перевод пишется; страница, sitemap и hreflang видят его свежим, а после правки исходника — устаревшим', async () => {
    const { GET } = await import('@/app/api/cron/zh-translate/route');
    const call = (qs: string) => GET(new NextRequest(`http://localhost/api/cron/zh-translate${qs}`, { headers: { authorization: 'Bearer test-secret' } }));

    const dry = await (await call('?kind=place')).json() as { mode: string; entities: { places: number }; pending: number };
    expect(dry.mode).toBe('dry');
    expect(dry.entities.places).toBe(1);
    expect(dry.pending).toBe(1);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM content_translations`)).rows[0].n).toBe(0);

    const placeRun = await call('?kind=place&apply=1');
    expect(placeRun.status).toBe(200);
    expect((await placeRun.json()).translated).toEqual([{ entity_type: 'place', entity_id: ZH.placeOn, field: 'description' }]);
    const tourRun = await call('?kind=tour&apply=1&limit=2');
    expect(tourRun.status).toBe(200);
    expect((await tourRun.json()).translated).toHaveLength(2);

    const stored = (await pool.query(
      `SELECT text, back_translation, model, reviewed_at FROM content_translations WHERE entity_type = 'place' AND entity_id = $1`, [ZH.placeOn],
    )).rows[0];
    expect(stored).toMatchObject({ text: '译文 2', model: 'ai-quality', reviewed_at: null });
    expect(stored.back_translation).toBeTruthy();

    const { loadZhPlacePage, zhPlaceAlternatePath, loadZhDetailEntries } = await import('@/lib/zh/content');
    const page = await loadZhPlacePage('test-zh-place-on');
    expect(page?.zhName).toEqual({ name: '测试地点', source: 'OpenStreetMap name:zh' });
    expect(page?.translations?.get('description')?.text).toBe('译文 2');
    // Страница места вне правила не открывается.
    expect(await loadZhPlacePage('test-zh-place-nearby')).toBeNull();

    const placeRow = { id: ZH.placeOn, slug: 'test-zh-place-on', description: 'Место у тропы, 2 км от стоянки.' };
    expect(await zhPlaceAlternatePath(placeRow)).toBe('/zh/places/test-zh-place-on');
    const entries = await loadZhDetailEntries();
    const detail = entries.map((d) => d.path);
    // У каждого китайского тура есть дата для lastmod — и у непереведённого
    // (аудит 16.11, #3463): дата правки или создания тура из базы.
    const zhTourDates = entries.filter((d) => d.path.startsWith('/zh/tours/')).map((d) => d.lastModified);
    expect(zhTourDates.length).toBeGreaterThan(0);
    expect(zhTourDates.every((d) => d instanceof Date && !Number.isNaN(d.getTime()))).toBe(true);
    expect(detail).toContain('/zh/places/test-zh-place-on');
    // Крон перевёл только limit=2, а в sitemap — все живые: страница фактов
    // не ждёт прозы. Удалённый и снятый не входят.
    expect(detail.filter((x) => x.startsWith('/zh/tours/'))).toHaveLength(LIVE_PER_OPERATOR * Object.keys(OPS).length);
    expect(detail).not.toContain('/zh/tours/test-zh-deleted');
    expect(detail).not.toContain('/zh/tours/test-zh-inactive');

    // Исходник правят — перевод устарел: пары и sitemap нет, крон видит stale.
    await pool.query(`UPDATE places SET description = 'Новое описание.' WHERE id = $1`, [ZH.placeOn]);
    expect(await zhPlaceAlternatePath({ ...placeRow, description: 'Новое описание.' })).toBeNull();
    expect((await loadZhDetailEntries()).map((d) => d.path)).not.toContain('/zh/places/test-zh-place-on');
    const stale = await (await call('?kind=place')).json() as { pending_stale: number };
    expect(stale.pending_stale).toBe(1);
  });
});
