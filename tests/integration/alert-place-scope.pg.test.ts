/**
 * Кого накрывает предупреждение — на настоящем PostgreSQL.
 *
 * ── Почему этот файл существует ─────────────────────────────────────────
 *
 * Замер владельца с прода (дайджест 27.09, MCP платформы):
 *
 *   Ключевская сопка [КРАСНЫЙ]
 *   активный алерт: «Извержение вулкана Шивелуч — высота 5.0 км»
 *   KVERT по Ключевскому при этом ЖЁЛТЫЙ, сейсмичность фоновая
 *
 *   «Вилючинский перевал: проезд по пропускам» — на Курильском озере,
 *   в Быстринском парке, на Безымянном, в Налычево, на Голубых озёрах
 *
 * Механизм у обоих один: предикат сопоставления спрашивал координату ТОЛЬКО
 * у двух родов события (пожар, перекрытая дорога), а всё остальное — включая
 * извержение — раскладывал ЗОНОЙ. Северная зона это Шивелуч, Ключевской,
 * Безымянный и Толбачик разом. Дорожный алерт, чьё имя не разрешилось в точку
 * каталога, оставался без координаты и падал в ту же зональную ветку.
 *
 * Предикат жил внутри крон-роута, и проверить его можно было только вместе с
 * походами за сводками — поэтому его не проверял никто. Теперь он в
 * `lib/services/safety/alert-place-scope.ts` и ИСПОЛНЯЕТСЯ здесь: форму SQL
 * судит сервер, а не чтение (§4.0, «судить статикой запрещено»).
 *
 * Схема — тот же путь, что у деплоя: baseline прода плюс все миграции новее.
 * Своя база `alert_scope_test`. Без KERNEL_PG_TEST_URL файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { join } from 'node:path';
import { ALERT_MATCH_SQL, ALERT_ZONAL_ONLY_SQL, VOLCANO_ANCHOR_PENDING_SQL } from '@/lib/services/safety/alert-place-scope';
import { MOUNTAIN_BAN_PLACE_SQL, TOURIST_BAN_SQL, BAN_AUDIENCE, BAN_VERB } from '@/lib/services/safety/tourist-ban';
import { collectRouteSignals, type QueryFn } from '@/lib/routes/collect-signals';
import { goVerdict } from '@/lib/routes/go-verdict';
import { ACTIVE_ZONE_ALERTS_SQL, UNDATED_ALERT_HORIZON_DAYS } from '@/lib/safety/alerts';
import { KRAI_COMMANDER_ZONE, KRAI_KORYAK_ZONE } from '@/lib/safety/krai-far';
import { KURIL_NORTH_ZONE } from '@/lib/safety/kuril-north';
import { MARINE_ALERT_SQL, isMarineAlert } from '@/lib/safety/marine-alert';
import { inlandPointSql, isInlandPoint } from '@/lib/safety/marine-inland';
import { isOnshoreEpicentre, onshoreEpicentreSql } from '@/lib/safety/quake-onshore';
import { classifyMchsItem, classifyMessage, mchs_zones } from '@/lib/services/safety/seismic-parser';
import { meteoalertEvents } from '@/lib/services/safety/meteoalert';
import { ZONE_CENSUS_SQL, summarizeZoneCensus, zoneProbes, type ZoneCensusRow } from '@/lib/places/zone-census';
import { readFileSync } from 'node:fs';
import { holdParkClosures } from '@/lib/services/safety/park-closure-hold';
import { OFFLINE_BUNDLE_ROUTE_SQL, OFFLINE_BUNDLE_WAYPOINTS_SQL, ROUTE_BY_CARD_ID_WHERE_SQL, offlineBundleWaypoints } from '@/lib/offline/bundle-sql';
import { applyParkReopenings, markParkStatusUnknown, rejectParkReopening } from '@/lib/services/safety/park-reopening';
import { bindParkRouteOpenings, rejectParkRouteOpening } from '@/lib/services/safety/park-route-opening';
import { bindApprovedRoutePlaces } from '@/lib/parks/approved-route-places';
import { parkRouteOpeningTitle } from '@/lib/safety/park-closure';
import { PARK_STATUS_UNKNOWN_SQL } from '@/lib/services/safety/alert-place-scope';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { VOLCANO_STALE_DAYS } from '@/lib/services/safety/kvert-vona';
import { loadMeteoWarnings } from '@/lib/weather/weather-page';
import { KFEGS_MAX_AGE_DAYS } from '@/lib/services/safety/volcano-scales';
import { sameParksParam, sameParksSql } from '@/lib/services/safety/push-same-kind';
import { PARK_CLOSURE_HOLD_HOURS } from '@/lib/safety/park-closure';
import { parkClosureKinds } from '@/lib/services/safety/park-season';
import { kraiAvalancheKeys } from '@/lib/services/safety/avalanche-notices';
import { alertLineIsTitleSql } from '@/lib/safety/alert-line';
import {
  ALERT_LINE_WITH_QUAKE_DEPTH_SQL, alertLineWithQuakeDepth, alertLineWithQuakeDepthSql, quakeDepthPhrase, quakeDepthPhraseSql,
} from '@/lib/safety/quake-depth';
import { PARK_SEASON_ANSWER, PARK_SEASON_NOTE } from '@/lib/safety/place-day-status';
import { createTestDatabase } from '../helpers/pg-schema';
import { pruneRejectedGenres } from '@/lib/services/safety/alert-prune';
import { applyPlanParkStatus, loadPlanParkAlerts, PARK_STATUS_UNREAD_NOTE } from '@/lib/planner/park-status';
import { getGuardianContextDetailed, routesNamedBy, routesSimilarTo } from '@/lib/kuzmich/guardian-context';
import { loadParkLookup, routePermitCaseFor, PERMIT_NOT_MCHS_RU } from '@/lib/parks/route-permit';
import { runRoutePermitCensus } from '@/lib/parks/route-permit-census';
import { permitCardCase, permitCardWording } from '@/lib/parks/route-permit-card';
import { PARK_PERMIT_SOURCE, GREEN_BUTTON } from '@/lib/safety/park-permit';
import { ACTIVE_MCHS_WARNINGS_SQL } from '@/lib/safety/active-warnings';
import { warningsFromRows, type AlertWarningRow } from '@/lib/safety/mchs-bulletin';

/**
 * Страж (#3302) ходит в базу общим пулом приложения, а не переданным запросом,
 * как сборщик сигналов выше. В этом файле общий пул — пул теста: остальные
 * сцены передают запрос явно и подмены не замечают.
 */
const appDb = vi.hoisted(() => ({
  pool: null as null | { query: (sql: string, params?: unknown[]) => Promise<unknown> },
}));
vi.mock('@/lib/db-pool', () => ({
  pool: { query: (sql: string, params?: unknown[]) => appDb.pool!.query(sql, params) },
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[alert-place-scope.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'alert_scope_test';

/** Настоящие координаты: между конусами ~75 км, то есть больше порога 25. */
const SHIVELUCH = { id: 'place-shiveluch-test', ark: 'b0000000-0000-4000-8000-000000000001', lat: 56.653, lng: 161.360 };
const KLYUCHEVSKOY = { id: 'place-klyuchevskoy-test', ark: 'b0000000-0000-4000-8000-000000000002', lat: 56.056, lng: 160.642 };
/** Место у подножия Шивелуча: ближе 25 км, привязки в таблице нет. */
const NEAR_SHIVELUCH = { id: 'place-near-shiveluch-test', ark: 'b0000000-0000-4000-8000-000000000003', lat: 56.700, lng: 161.300 };
/** Место в той же зоне, но далеко и без связи с вулканом. */
const FAR_NORTH = { id: 'place-far-north-test', ark: 'b0000000-0000-4000-8000-000000000004', lat: 57.800, lng: 160.000 };
/** Привязанное к Шивелучу поимённо (place_volcano_links), но за 120 км. */
const LINKED_FAR = { id: 'place-linked-far-test', ark: 'b0000000-0000-4000-8000-000000000005', lat: 55.600, lng: 161.900 };

/**
 * Закрытие парка (#2133). Все — в зоне avachinsky: зона не должна решать,
 * решает парк. Город в той же зоне — контроль «зона ≠ парк».
 */
const PARK_NAMED = { id: 'Природный парк Налычево (тест)', ark: 'c0000000-0000-4000-8000-000000000001', lat: 53.400, lng: 158.900 };
const ON_PARK_ROUTE = { id: 'Таловские источники (тест)', ark: 'c0000000-0000-4000-8000-000000000002', lat: 53.350, lng: 158.950 };
const NEAR_PARK_ROUTE = { id: 'Музей у тропы (тест)', ark: 'c0000000-0000-4000-8000-000000000003', lat: 53.100, lng: 158.700 };
const CITY = { id: 'Городская набережная (тест)', ark: 'c0000000-0000-4000-8000-000000000004', lat: 53.020, lng: 158.650 };
/**
 * Остров Беринга (#2293). Зона NULL: место накрывает только метка Командоров,
 * зональные счёты северной зоны выше от неё не меняются.
 */
const COMMANDER = { id: 'Никольское (тест)', ark: 'c0000000-0000-4000-8000-000000000005', lat: 55.200, lng: 165.990 };
const PARK_ROUTE_ID = 'd0000000-0000-4000-8000-000000000001';

withPg('кого накрывает предупреждение', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    appDb.pool = pool;
    // Мир теста — только его места. Миграции заводят и настоящие (Кроноцкий
    // заповедник, Каньон на Шивелуче…), а 1293 даёт строку реалтайма каждому
    // видимому месту — без чистки они попадали бы в счёт охвата.
    await pool.query(`DELETE FROM location_real_time_status`);

    for (const [p, type, zone] of [
      [SHIVELUCH, 'volcano', 'northern'],
      [KLYUCHEVSKOY, 'volcano', 'northern'],
      [NEAR_SHIVELUCH, 'mountain', 'northern'],
      [FAR_NORTH, 'lake', 'northern'],
      [LINKED_FAR, 'mountain', 'northern'],
    ] as Array<[typeof SHIVELUCH, string, string]>) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, $2, $3, $4, $5, $6, TRUE)`,
        [p.id, p.lat, p.lng, p.ark, type, zone],
      );
      await pool.query(
        `INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`,
        [p.ark],
      );
    }
    await pool.query(
      `INSERT INTO place_volcano_links (place_id, volcano_place_id, reason)
       VALUES ($1, $2, 'тест: маршрут поимённо привязан к вулкану')`,
      [LINKED_FAR.id, SHIVELUCH.id],
    );

    // Парк: baseline — схема без строк справочника, а 712 старше baseline.
    await pool.query(
      `INSERT INTO parks (slug, display_name, search_term)
       VALUES ('nalychevo', 'Природный парк «Налычево»', 'Налычево')
       ON CONFLICT (slug) DO NOTHING`,
    );
    for (const p of [PARK_NAMED, ON_PARK_ROUTE, NEAR_PARK_ROUTE, CITY]) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, $2, $3, $4, 'hot_spring', 'avachinsky', TRUE)`,
        [p.id, p.lat, p.lng, p.ark],
      );
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
    }
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
       VALUES ($1, $1, $2, $3, $4, 'settlement', NULL, TRUE)`,
      [COMMANDER.id, COMMANDER.lat, COMMANDER.lng, COMMANDER.ark],
    );
    await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [COMMANDER.ark]);
    // park_name — свободным текстом, как его записал импорт (миграция 712).
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, park_name, zone, is_visible)
       VALUES ($1, 'trekking', 'Тропа к Таловским источникам (тест)', 'Природный парк "Налычево"', 'avachinsky', TRUE)`,
      [PARK_ROUTE_ID],
    );
    await pool.query(
      `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES
         ($1, $2, 0, 'waypoint'),
         ($1, $3, 1, 'nearby')`,
      [PARK_ROUTE_ID, ON_PARK_ROUTE.id, NEAR_PARK_ROUTE.id],
    );
  }, 300_000);

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    const { Pool } = await import('pg');
    const bootstrap = new Pool({ connectionString: PG_URL, max: 1 });
    await bootstrap.query(`DROP DATABASE IF EXISTS ${TEST_DB}`).catch(() => undefined);
    await bootstrap.end();
  });

  /** Кого накрыл алерт — тем же предикатом, каким это делает крон. */
  async function coveredBy(alertId: string): Promise<string[]> {
    const { rows } = await pool.query<{ name: string }>(
      `SELECT p.name
         FROM location_real_time_status lrs
         JOIN places p ON p.ark_id = lrs.agent_route_id
         LEFT JOIN agent_route_knowledge ark ON ark.id = lrs.agent_route_id
         JOIN external_alerts ea
           ON (ea.expires_at IS NULL OR ea.expires_at > NOW())
          AND (${ALERT_MATCH_SQL})
        WHERE ea.id::text = $1
        ORDER BY p.name`,
      [alertId],
    );
    return rows.map((r) => r.name);
  }

  async function insertAlert(fields: {
    type: string; title: string; zones: string[];
    lat?: number; lng?: number; volcanoName?: string; volcanoArk?: string;
    parks?: string[] | null; magnitude?: number;
    /** Охват вулканической тревоги (1301); не задан — по умолчанию колонки, ring. */
    volcanoScope?: 'ring' | 'named';
    /** Лента записи узнаётся по нему (lib/safety/alert-origin); не задан — случайный, «источник не записан». */
    externalId?: string;
    /** Глубина очага (1517); не задана — NULL, «неизвестна». */
    depthKm?: number;
    /** Сколько часов назад записано (окно окраски, #3904); не задано — сейчас. */
    createdAgoHours?: number;
  }): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      // external_id отдельным параметром, а не `$2 || '-' || ...`: у параметра
      // в конкатенации нет якоря типа, и Postgres отвечает 42P08
      // «inconsistent types deduced» — первая редакция этого теста на нём и
      // упала, ровно как описано в CLAUDE.md про запрос, который не
      // выполнялся никогда.
      // Время — стенным UTC, как пишет прод (UTC_WALL_NOW_SQL): окно окраски
      // землетрясения сравнивает created_at именно с ним, и в сессии с другим
      // поясом голый NOW() сдвинул бы запись на часы.
      `INSERT INTO external_alerts
         (alert_type, severity, title, description, affected_zones, created_at, expires_at,
          source_url, external_id, lat, lng, volcano_name, volcano_ark_id, affected_parks, magnitude,
          volcano_scope, depth_km)
       VALUES ($1, 2, $2, $9, $3,
               (NOW() AT TIME ZONE 'UTC') - ($13::float8 * INTERVAL '1 hour'),
               (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day',
               'https://example.test', $8, $4, $5, $6, $7, $10, $11,
               COALESCE($12::text, 'ring'), $14::numeric)
       RETURNING id::text AS id`,
      [fields.type, fields.title, fields.zones, fields.lat ?? null, fields.lng ?? null,
        fields.volcanoName ?? null, fields.volcanoArk ?? null,
        fields.externalId ?? `${fields.type}-${Math.random().toString(36).slice(2)}`,
        // Заголовок и описание — РАЗНЫМИ параметрами: title это varchar, а
        // description text, и один $2 на оба даёт тот же 42P08.
        fields.title,
        fields.parks ?? null,
        fields.magnitude ?? null,
        fields.volcanoScope ?? null,
        fields.createdAgoHours ?? 0,
        fields.depthKm ?? null],
    );
    return rows[0].id;
  }

  /** Пришёл ли алерт к месту только по зоне — тем же предикатом, что крон красит. */
  async function zonalFor(alertId: string, placeId: string): Promise<boolean | null> {
    const { rows } = await pool.query<{ zonal: boolean }>(
      `SELECT COALESCE(${ALERT_ZONAL_ONLY_SQL}, false) AS zonal
         FROM location_real_time_status lrs
         JOIN places p ON p.ark_id = lrs.agent_route_id
         LEFT JOIN agent_route_knowledge ark ON ark.id = lrs.agent_route_id
         JOIN external_alerts ea
           ON (ea.expires_at IS NULL OR ea.expires_at > NOW())
          AND (${ALERT_MATCH_SQL})
        WHERE ea.id::text = $1 AND p.id = $2`,
      [alertId, placeId],
    );
    return rows[0]?.zonal ?? null;
  }

  // ── Зональный уровень 2 — жёлтый, а не красный (решение владельца 03.10, #2195) ──
  it('экстренное о дожде по зоне пришло к месту зоной — крон даст жёлтый', async () => {
    const id = await insertAlert({ type: 'weather', title: 'Экстренное предупреждение (сильный дождь, тест)', zones: ['avachinsky'] });
    expect(await coveredBy(id)).toContain(CITY.id);
    expect(await zonalFor(id, CITY.id)).toBe(true);
  });

  it('сильный близкий толчок привязан силой сотрясения — не зональный, красный остаётся', async () => {
    const id = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.5 — 20 км (тест зональности)', zones: ['avachinsky'],
      lat: 52.9, lng: 158.85, magnitude: 6.5,
    });
    expect(await zonalFor(id, CITY.id)).toBe(false);
  });

  it('толчок без координаты пришёл зоной — зональный', async () => {
    const id = await insertAlert({ type: 'earthquake', title: 'Землетрясение ML 5 (тест зональности, без координат)', zones: ['avachinsky'], magnitude: 5 });
    expect(await zonalFor(id, CITY.id)).toBe(true);
  });

  // ── Прямой запрет туристам не понижается до жёлтого (поправка 03.10) ──────
  it('сервер признаёт запретом то же, что классификатор, — на формулировках МЧС', async () => {
    const texts = [
      'Тургруппам и охотникам воздержаться от выхода на маршруты',
      'Экстренное предупреждение на 3 октября 2026 г. (сильный дождь)',
      'Выход тургрупп не рекомендуется',
      'Сплавы на рафтах по рекам зоны предупреждения необходимо исключить',
      'Не исключается сход лавин; туристам быть внимательнее',
      'Просьба к тургруппам зарегистрироваться в МЧС',
    ];
    for (const t of texts) {
      const { rows } = await pool.query<{ ban: boolean }>(
        `SELECT ${TOURIST_BAN_SQL} AS ban FROM (SELECT $1::text AS title, NULL::text AS description) ea`,
        [t],
      );
      const js = BAN_AUDIENCE.test(t.toLowerCase()) && BAN_VERB.test(t.toLowerCase());
      expect(rows[0].ban, t).toBe(js);
    }
  });

  it('зональный запрет туристам — не зональный для цвета: место остаётся красным', async () => {
    const id = await insertAlert({ type: 'weather', title: 'Тургруппам воздержаться от выхода на маршруты (тест)', zones: ['avachinsky'] });
    const { rows } = await pool.query<{ zonal: boolean }>(
      `SELECT COALESCE(${ALERT_ZONAL_ONLY_SQL} AND NOT ${TOURIST_BAN_SQL}, false) AS zonal
         FROM location_real_time_status lrs
         JOIN places p ON p.ark_id = lrs.agent_route_id
         LEFT JOIN agent_route_knowledge ark ON ark.id = lrs.agent_route_id
         JOIN external_alerts ea ON (${ALERT_MATCH_SQL})
        WHERE ea.id::text = $1 AND p.id = $2`,
      [id, CITY.id],
    );
    expect(rows[0]?.zonal).toBe(false);
  });

  // ── Землетрясение: сила сотрясения, а не зона (03.10, #2195) ──────────────
  it('ML 6.2 в океане за 182 км город не красит (было: «Сегодня сюда — нет» на Никольской сопке)', async () => {
    // Эпицентр 51.566/159.674 — второй толчок поста МЧС 03.10, 182 км от ПК.
    const id = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.2 — 182 км (тест)', zones: ['avachinsky'],
      lat: 51.566, lng: 159.674, magnitude: 6.2,
    });
    expect(await coveredBy(id)).not.toContain(CITY.id);
  });

  it('сильный близкий толчок город красит — сигнал не погашен', async () => {
    const id = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.5 — 20 км (тест)', zones: ['avachinsky'],
      lat: 52.9, lng: 158.85, magnitude: 6.5,
    });
    expect(await coveredBy(id)).toContain(CITY.id);
  });

  it('толчок без координаты судится зоной, как раньше — «не измерили» ≠ «далеко»', async () => {
    const id = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 5 (тест, без координат)', zones: ['avachinsky'], magnitude: 5,
    });
    expect(await coveredBy(id)).toContain(CITY.id);
  });

  // ── Глубина очага и окно окраски (28.11, #3904) ────────────────────────────
  // ML 6.2 на 189 км, эпицентр на суше в 72 км от Петропавловска: КФ ЕГС — до
  // 3 баллов в городе. Ведар красил перевал, кордон и Налычево красным.
  const NORTH_60 = { lat: 53.56, lng: 158.65 };
  const NEAR_20 = { lat: 52.9, lng: 158.85 };

  it('глубокий толчок ML 6.2, глубина 189 км, рядом с эпицентром не красит место (28.11)', async () => {
    for (const at of [NORTH_60, NEAR_20]) {
      const id = await insertAlert({
        type: 'earthquake', title: `Землетрясение ML 6.2 — глубина 189 км (тест ${at.lat})`, zones: ['avachinsky'],
        ...at, magnitude: 6.2, depthKm: 189.1,
      });
      expect(await coveredBy(id), String(at.lat)).not.toContain(CITY.id);
    }
  });

  it('тот же толчок на глубине 10 км красит — сигнал не погашен', async () => {
    for (const at of [NORTH_60, NEAR_20]) {
      const id = await insertAlert({
        type: 'earthquake', title: `Землетрясение ML 6.2 — глубина 10 км (тест ${at.lat})`, zones: ['avachinsky'],
        ...at, magnitude: 6.2, depthKm: 10,
      });
      expect(await coveredBy(id), String(at.lat)).toContain(CITY.id);
    }
  });

  it('глубина неизвестна или глубже 700 км — красит, как до правки', async () => {
    for (const depthKm of [undefined, 900]) {
      const id = await insertAlert({
        type: 'earthquake', title: `Землетрясение ML 6.2 — глубина ${String(depthKm)} (тест)`, zones: ['avachinsky'],
        ...NORTH_60, magnitude: 6.2, depthKm,
      });
      expect(await coveredBy(id), String(depthKm)).toContain(CITY.id);
    }
  });

  // Окно — решение владельца 28.11 по #3908: «3 ч при ML<6.5, 6 ч при 6.5–7,
  // 12 ч при ML≥7»; в зональной ветке earthquake — то же. Каждая ступень — за
  // час до края окна и через час после. Толчок — в Авачинском заливе (NEAR_20,
  // море): с 01.12 эпицентр на суше держит три часа при любой магнитуде.
  const WINDOWS = [
    { magnitude: 6.2, inside: 2, outside: 4 },
    { magnitude: 6.5, inside: 5, outside: 7 },
    { magnitude: 7.0, inside: 11, outside: 13 },
  ] as const;

  for (const w of WINDOWS) {
    it(`окно у толчка с координатой в море: ML ${w.magnitude} — ${w.inside} ч назад красит, ${w.outside} ч — никого`, async () => {
      const fresh = await insertAlert({
        type: 'earthquake', title: `Землетрясение ML ${w.magnitude} — ${w.inside} ч назад (тест окна)`, zones: ['avachinsky'],
        ...NEAR_20, magnitude: w.magnitude, depthKm: 10, createdAgoHours: w.inside,
      });
      expect(await coveredBy(fresh)).toContain(CITY.id);
      const old = await insertAlert({
        type: 'earthquake', title: `Землетрясение ML ${w.magnitude} — ${w.outside} ч назад (тест окна)`, zones: ['avachinsky'],
        ...NEAR_20, magnitude: w.magnitude, depthKm: 10, createdAgoHours: w.outside,
      });
      expect(await coveredBy(old)).toEqual([]);
    });

    it(`окно зональной копии КБГС: ML ${w.magnitude} — ${w.inside} ч красит зоной, ${w.outside} ч — никого`, async () => {
      const e = classifyMessage(`t.me/kbgsras/test-window-${w.magnitude}`, `Землетрясение ML=${w.magnitude.toFixed(1)}. Угроза цунами не ожидается.`, new Date().toISOString());
      expect(e?.alert_type).toBe('earthquake');
      expect(e?.lat).toBeUndefined();
      expect(e?.magnitude).toBe(w.magnitude);
      const fresh = await insertAlert({
        type: e!.alert_type, title: `${e!.title} (тест окна КБГС, ${w.inside} ч)`, zones: [...e!.affected_zones],
        magnitude: e!.magnitude, createdAgoHours: w.inside,
      });
      expect(await coveredBy(fresh)).toContain(CITY.id);
      expect(await zonalFor(fresh, CITY.id)).toBe(true);
      const old = await insertAlert({
        type: e!.alert_type, title: `${e!.title} (тест окна КБГС, ${w.outside} ч)`, zones: [...e!.affected_zones],
        magnitude: e!.magnitude, createdAgoHours: w.outside,
      });
      expect(await coveredBy(old)).toEqual([]);
    });
  }

  // ── Эпицентр на суше без тревоги цунами — три часа (слово владельца 01.12) ──
  // «Землетресение согласен 3 часа»: толчок не в океане и без угрозы цунами
  // долго места не красит (#3904). NORTH_60 — на суше, в 55 км от берега.
  it('на суше без тревоги цунами: ML 6.8 и ML 7.1 — 2 ч назад красят, 4 ч — никого', async () => {
    expect(isOnshoreEpicentre(NORTH_60.lat, NORTH_60.lng)).toBe(true);
    for (const magnitude of [6.8, 7.1]) {
      const fresh = await insertAlert({
        type: 'earthquake', title: `Землетрясение ML ${magnitude} на суше — 2 ч назад (тест)`, zones: ['avachinsky'],
        ...NORTH_60, magnitude, depthKm: 10, createdAgoHours: 2,
      });
      expect(await coveredBy(fresh), String(magnitude)).toContain(CITY.id);
      const old = await insertAlert({
        type: 'earthquake', title: `Землетрясение ML ${magnitude} на суше — 4 ч назад (тест)`, zones: ['avachinsky'],
        ...NORTH_60, magnitude, depthKm: 10, createdAgoHours: 4,
      });
      expect(await coveredBy(old), String(magnitude)).toEqual([]);
    }
  });

  it('тот же толчок в море держит лестницу: ML 6.8 — 4 ч назад красит', async () => {
    expect(isOnshoreEpicentre(NEAR_20.lat, NEAR_20.lng)).toBe(false);
    const id = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.8 в заливе — 4 ч назад (тест)', zones: ['avachinsky'],
      ...NEAR_20, magnitude: 6.8, depthKm: 10, createdAgoHours: 4,
    });
    expect(await coveredBy(id)).toContain(CITY.id);
  });

  it('на суше, но в ленте действует тревога цунами — лестница: ML 6.8 — 4 ч назад красит; срок тревоги вышел — снова три часа', async () => {
    const quake = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.8 на суше при тревоге цунами — 4 ч назад (тест)', zones: ['avachinsky'],
      ...NORTH_60, magnitude: 6.8, depthKm: 10, createdAgoHours: 4,
    });
    expect(await coveredBy(quake)).toEqual([]);
    const tsunami = await insertAlert({ type: 'tsunami_warning', title: 'Угроза цунами (тест окна на суше)', zones: ['avachinsky'] });
    try {
      expect(await coveredBy(quake)).toContain(CITY.id);
      // Срок не записан — тревога считается действующей.
      await pool.query(`UPDATE external_alerts SET expires_at = NULL WHERE id::text = $1`, [tsunami]);
      expect(await coveredBy(quake)).toContain(CITY.id);
      await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 minute' WHERE id::text = $1`, [tsunami]);
      expect(await coveredBy(quake)).toEqual([]);
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = $1`, [tsunami]);
    }
  });

  it('у самого берега — «не знаем», лестница: ML 6.8 в городе на набережной — 4 ч назад красит', async () => {
    expect(isOnshoreEpicentre(CITY.lat, CITY.lng)).toBe(false);
    const id = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.8 у берега — 4 ч назад (тест)', zones: ['avachinsky'],
      lat: CITY.lat, lng: CITY.lng, magnitude: 6.8, depthKm: 10, createdAgoHours: 4,
    });
    expect(await coveredBy(id)).toContain(CITY.id);
  });

  it('сервер судит «эпицентр на суше» так же, как isOnshoreEpicentre', async () => {
    const pts: Array<[number | null, number | null]> = [
      [NORTH_60.lat, NORTH_60.lng], [NEAR_20.lat, NEAR_20.lng], [CITY.lat, CITY.lng], [53.905, 158.07],
      [52.5, 160.5], [54.3, 161.0], [56.06, 160.64], [null, null], [53.9, null],
      // Края клеток: целые пятые доли градуса.
      [53.8, 158.0], [54.0, 158.2], [56.2, 160.4],
    ];
    for (const [lat, lng] of pts) {
      const { rows } = await pool.query<{ v: boolean }>(
        `SELECT ${onshoreEpicentreSql('$1::numeric(10,7)', '$2::numeric(11,7)')} AS v`, [lat, lng],
      );
      expect(rows[0].v, `${lat},${lng}`).toBe(isOnshoreEpicentre(lat, lng));
    }
  });

  it('толчок с координатой за окном не падает в зональную ветку', async () => {
    const id = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.5 — 20 км, 7 ч назад (тест окна)', zones: ['avachinsky'],
      ...NEAR_20, magnitude: 6.5, createdAgoHours: 7,
    });
    expect(await coveredBy(id)).toEqual([]);
  });

  it('цунами не затронуто: двадцать часов спустя красит, рядом с глубоким и просроченным толчком', async () => {
    const t = classifyMessage('t.me/kbgsras/test-tsunami-window', 'Объявлена угроза цунами для восточного побережья Камчатки.', new Date().toISOString());
    expect(t?.alert_type).toBe('tsunami_warning');
    const deep = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.2 — глубина 189 км (тест рядом с цунами)', zones: ['avachinsky'],
      ...NORTH_60, magnitude: 6.2, depthKm: 189.1, createdAgoHours: 1,
    });
    const stale = await insertAlert({
      type: 'earthquake', title: 'Землетрясение ML 6.2 без точки (тест рядом с цунами)', zones: ['avachinsky'],
      magnitude: 6.2, createdAgoHours: 20,
    });
    const tsunami = await insertAlert({
      type: 'tsunami_warning', title: `${t!.title} (тест окна)`, zones: [...t!.affected_zones], createdAgoHours: 20,
    });
    const covered = await coveredBy(tsunami);
    for (const p of [COMMANDER, FAR_NORTH, CITY, SHIVELUCH]) expect(covered, p.id).toContain(p.id);
    expect(await coveredBy(deep)).not.toContain(CITY.id);
    expect(await coveredBy(stale)).toEqual([]);
  });

  it('бэкфилл 1518: глубина из двух живых форм описания; мусор, 0 и глубже 700 — NULL; цунами не трогается; повтор — без изменений', async () => {
    const { rows: col } = await pool.query(
      `SELECT data_type, numeric_precision, numeric_scale FROM information_schema.columns
        WHERE table_name = 'external_alerts' AND column_name = 'depth_km'`);
    expect(col).toEqual([{ data_type: 'numeric', numeric_precision: 5, numeric_scale: 1 }]);

    const ins = async (type: string, description: string, depthKm: number | null = null): Promise<string> => (await pool.query<{ id: string }>(
      `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, source_url, external_id, depth_km)
       VALUES ($1, 1, $2, $4, ARRAY['avachinsky'], (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day', 'https://example.test', $3, $5::numeric)
       RETURNING id::text AS id`,
      // Заголовок (varchar) и описание (text) — разными параметрами: один $2
      // на оба даёт 42P08, как в insertAlert выше.
      [type, `Землетрясение (тест бэкфилла ${type})`, `backfill-${Math.random().toString(36).slice(2)}`, description, depthKm],
    )).rows[0].id;
    // emsd.ru — по шаблону приёма таблицы (seismic-parser, ingestEmsdQuakes).
    const emsd = await ins('earthquake', 'Ml 6.2, глубина 189.1 км, эпицентр 53.6, 158.4 — 72 км от Петропавловска-Камчатского. Время очага 2026-11-28 10:47:00 UTC. Источник: КФ ФИЦ ЕГС РАН (emsd.ru).');
    // EQKam — живые строки (tests/unit/eqkam-origin-time.test.ts, фикстура emsd-home).
    const eqkam = await ins('earthquake', [
      'Время UTC: 30 SEP 2026  18:36:18',
      'Координаты: 52.2028, 160.6734',
      'Расстояние от ПК: 169',
      'Глубина (КМ): 15.8',
      'Магнитуда (Ml): 5.0',
      'Ощутили землетрясение? Сообщите о нем здесь!',
    ].join('\n'));
    const eqkam2 = await ins('earthquake', 'Глубина (КМ): 41.6');
    const comma = await ins('earthquake', 'Землетрясение, глубина 127,8 км');
    const tooDeep = await ins('earthquake', 'Ml 5.0, глубина 900 км');
    const zero = await ins('earthquake', 'Глубина (КМ): 0');
    const none = await ins('earthquake', 'Землетрясение ML 6.2. Угроза цунами не ожидается.');
    const tsunami = await ins('tsunami_warning', 'Угроза цунами, глубина 10 км');
    // Глубина уже записана парсером — текст её не перезаписывает.
    const known = await ins('earthquake', 'Ml 6.2, глубина 189.1 км, эпицентр 53.6, 158.4.', 150);

    const backfill = readFileSync(join(process.cwd(), 'migrations/1518_external_alerts_depth_km_backfill.sql'), 'utf8');
    const depths = async () => Object.fromEntries((await pool.query<{ id: string; depth_km: string | null }>(
      `SELECT id::text AS id, depth_km::text AS depth_km FROM external_alerts WHERE id::text = ANY($1::text[])`,
      [[emsd, eqkam, eqkam2, comma, tooDeep, zero, none, tsunami, known]],
    )).rows.map((r) => [r.id, r.depth_km]));

    await pool.query(backfill);
    const first = await depths();
    expect(first[emsd]).toBe('189.1');
    expect(first[eqkam]).toBe('15.8');
    expect(first[eqkam2]).toBe('41.6');
    expect(first[comma]).toBe('127.8');
    for (const id of [tooDeep, zero, none, tsunami]) expect(first[id], id).toBeNull();
    expect(first[known]).toBe('150.0');

    await pool.query(backfill);
    expect(await depths()).toEqual(first);
  });

  it('извержение без привязки к вулкану не красит НИКОГО (было: всю северную зону)', async () => {
    const id = await insertAlert({
      type: 'volcanic_eruption',
      title: 'Извержение вулкана Шивелуч — высота 5.0 км',
      zones: ['northern'],
      volcanoName: 'Шивелуч',
    });
    // Ровно этот случай давал Ключевскому красный: имя вулкана было, привязки
    // не было, и зона накрывала весь север.
    expect(await coveredBy(id)).toEqual([]);
  });

  it('привязанное извержение накрывает свой вулкан и то, что с ним связано, — но не соседний вулкан', async () => {
    const id = await insertAlert({
      type: 'volcanic_eruption',
      title: 'Извержение вулкана Шивелуч — высота 5.0 км',
      zones: ['northern'],
      volcanoName: 'Шивелуч',
      volcanoArk: SHIVELUCH.ark,
    });
    const covered = await coveredBy(id);
    // Сам вулкан; место ближе 25 км; место, привязанное поимённо (1029).
    expect(covered).toContain(SHIVELUCH.id);
    expect(covered).toContain(NEAR_SHIVELUCH.id);
    expect(covered).toContain(LINKED_FAR.id);
    // Ключевской — другой вулкан в 75 км: он и был ложным красным.
    expect(covered).not.toContain(KLYUCHEVSKOY.id);
    // Дальнее место той же зоны без связи с вулканом.
    expect(covered).not.toContain(FAR_NORTH.id);
  });

  /**
   * Смена авиационного кода KVERT (#4127, 07.12): пишется видом ash_cloud
   * (оранжевый, красный) или info (жёлтый, зелёный) с именем вулкана и
   * охватом named (lib/services/safety/kvert-color-alerts). До 07.12 вулканом
   * судилось только извержение, и «KVERT: Шивелуч — красный» шёл зоной на
   * Безымянный, Ключевскую сопку и Толбачик за 70–120 км.
   */
  describe('смена кода KVERT — тревога о вулкане, а не о зоне (#4127)', () => {
    it('привязанная: свой вулкан и привязанное поимённо — да; соседний вулкан, кольцо 25 км и дальнее место зоны — нет', async () => {
      for (const type of ['ash_cloud', 'info']) {
        const id = await insertAlert({
          type,
          title: 'KVERT: Шивелуч — авиационный код красный (было: оранжевый)',
          zones: ['northern'],
          volcanoName: 'Шивелуч',
          volcanoArk: SHIVELUCH.ark,
          volcanoScope: 'named',
        });
        const covered = await coveredBy(id);
        expect(covered, type).toContain(SHIVELUCH.id);
        expect(covered, type).toContain(LINKED_FAR.id);
        // KVERT — шкала вулкана: кольцо 25 км ей не охват (named).
        expect(covered, type).not.toContain(NEAR_SHIVELUCH.id);
        expect(covered, type).not.toContain(KLYUCHEVSKOY.id);
        expect(covered, type).not.toContain(FAR_NORTH.id);
        // Пришла вулканом, а не зоной: цвет не понижается до жёлтого.
        expect(await zonalFor(id, SHIVELUCH.id), type).toBe(false);
      }
    });

    it('без привязки к каталогу не красит никого — как извержение (было: всю северную зону)', async () => {
      const id = await insertAlert({
        type: 'ash_cloud',
        title: 'KVERT: Шивелуч — авиационный код красный (было: оранжевый)',
        zones: ['northern'],
        volcanoName: 'Шивелуч',
        volcanoScope: 'named',
      });
      expect(await coveredBy(id)).toEqual([]);
    });

    it('приём ленты привязывает к вулкану любую тревогу с его именем, не только извержение', async () => {
      const kvert = await insertAlert({
        type: 'ash_cloud', title: 'KVERT: Шивелуч — авиационный код оранжевый (тест привязки)',
        zones: ['northern'], volcanoName: 'Шивелуч', volcanoScope: 'named',
      });
      const kvertInfo = await insertAlert({
        type: 'info', title: 'KVERT: Шивелуч — авиационный код жёлтый (тест привязки)',
        zones: ['northern'], volcanoName: 'Шивелуч', volcanoScope: 'named',
      });
      const anchored = await insertAlert({
        type: 'ash_cloud', title: 'KVERT: уже привязан (тест привязки)',
        zones: ['northern'], volcanoName: 'Шивелуч', volcanoArk: SHIVELUCH.ark, volcanoScope: 'named',
      });
      const noVolcano = await insertAlert({ type: 'ash_cloud', title: 'Пепел без вулкана (тест привязки)', zones: ['northern'] });
      const pending = (await pool.query<{ id: string }>(VOLCANO_ANCHOR_PENDING_SQL)).rows.map((r) => r.id);
      expect(pending).toContain(kvert);
      expect(pending).toContain(kvertInfo);
      expect(pending).not.toContain(anchored);
      expect(pending).not.toContain(noVolcano);
    });

    it('пепел без имени вулкана судится зоной, как прежде', async () => {
      const id = await insertAlert({ type: 'ash_cloud', title: 'Пеплопад в северной зоне (тест)', zones: ['northern'] });
      const covered = await coveredBy(id);
      expect(covered).toContain(KLYUCHEVSKOY.id);
      expect(covered).toContain(FAR_NORTH.id);
    });
  });

  /**
   * Запрет подходить к вулкану — только сам вулкан и места, привязанные к нему
   * поимённо (слово владельца 16.10, миграция 1301). Кольцо 25 км остаётся
   * извержению: проба 144 — кольцо запрета Мутновского дошло до мыса на берегу
   * в 24,6 км, кольцо Крашенинникова — до Долины гейзеров в 19,8 км.
   */
  describe('запрет подходить к вулкану: охват named (16.10)', () => {
    const ROUTE_THROUGH = 'd0000000-0000-4000-8000-0000000000b1';
    const ROUTE_LINKED = 'd0000000-0000-4000-8000-0000000000b2';
    const ROUTE_NEAR = 'd0000000-0000-4000-8000-0000000000b3';
    const ROUTE_NEARBY_LINK = 'd0000000-0000-4000-8000-0000000000b4';
    const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
    const titlesOf = async (routeId: string): Promise<string[]> => {
      const s = await collectRouteSignals(routeId, { query: q, month: 10 });
      expect(s.alerts, 'запрос предупреждений маршрута не выполнился').not.toBeNull();
      return s.alerts!.map((a) => a.title);
    };

    beforeAll(async () => {
      // Без своей координаты: опора маршрута — только путевая точка.
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible) VALUES
           ($1, 'trekking', 'Восхождение к подножию Шивелуча (тест)', 'northern', TRUE),
           ($2, 'trekking', 'Тропа через привязанное место (тест)', 'northern', TRUE)`,
        [ROUTE_THROUGH, ROUTE_LINKED],
      );
      // Своя координата в 6 км от вулкана, путевой точки у вулкана нет.
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, lat, lng, is_visible)
         VALUES ($1, 'trekking', 'Маршрут рядом с Шивелучем (тест)', 'northern', $2, $3, TRUE)`,
        [ROUTE_NEAR, NEAR_SHIVELUCH.lat, NEAR_SHIVELUCH.lng],
      );
      // Вулкан у маршрута — связью «рядом», опора маршрута за 150 км.
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, lat, lng, is_visible)
         VALUES ($1, 'trekking', 'Маршрут с вулканом «рядом» (тест)', 'northern', $2, $3, TRUE)`,
        [ROUTE_NEARBY_LINK, FAR_NORTH.lat, FAR_NORTH.lng],
      );
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES
           ($1, $4, 0, 'waypoint'),
           ($2, $5, 0, 'waypoint'),
           ($3, $4, 0, 'nearby')`,
        [ROUTE_THROUGH, ROUTE_LINKED, ROUTE_NEARBY_LINK, SHIVELUCH.id, LINKED_FAR.id],
      );
    });

    it('место: сам вулкан и привязанное поимённо — да; ближе 25 км без связи — нет', async () => {
      const id = await insertAlert({
        type: 'volcanic_eruption',
        title: 'Вулкан Шивелуч: не ближе 10 км к вершине (тест)',
        zones: ['northern'],
        volcanoName: 'Шивелуч',
        volcanoArk: SHIVELUCH.ark,
        volcanoScope: 'named',
      });
      const covered = await coveredBy(id);
      expect(covered).toContain(SHIVELUCH.id);
      // Привязано к Шивелучу поимённо (1029), хотя лежит за 120 км.
      expect(covered).toContain(LINKED_FAR.id);
      // Ближе 25 км, но связи нет: кольцо — правило извержения, не запрета.
      expect(covered).not.toContain(NEAR_SHIVELUCH.id);
      expect(covered).not.toContain(KLYUCHEVSKOY.id);
      expect(covered).not.toContain(FAR_NORTH.id);
    });

    it('маршрут: через вулкан или привязанное место — да; рядом или связью «рядом» — нет', async () => {
      const t = 'Вулкан Шивелуч: приближаться не рекомендуется (тест маршрута)';
      await insertAlert({
        type: 'volcanic_eruption', title: t, zones: ['northern'],
        volcanoName: 'Шивелуч', volcanoArk: SHIVELUCH.ark, volcanoScope: 'named',
      });
      expect(await titlesOf(ROUTE_THROUGH)).toContain(t);
      expect(await titlesOf(ROUTE_LINKED)).toContain(t);
      expect(await titlesOf(ROUTE_NEAR)).not.toContain(t);
      expect(await titlesOf(ROUTE_NEARBY_LINK)).not.toContain(t);
    });

    describe('маршрут, привязанный к вулкану поимённо (1538, #4087)', () => {
      // Случай «Скитур на Мутновский вулкан»: путевой точки у вулкана нет,
      // опора далеко — до привязки запрет «не приближаться» его не касался.
      const ROUTE_NAMED = 'd0000000-0000-4000-8000-0000000000b5';

      beforeAll(async () => {
        await pool.query(
          `INSERT INTO kamchatka_routes (id, category, title, zone, lat, lng, is_visible)
           VALUES ($1, 'trekking', 'Скитур на Шивелуч (тест)', 'northern', $2, $3, TRUE)`,
          [ROUTE_NAMED, FAR_NORTH.lat, FAR_NORTH.lng],
        );
        await pool.query(
          `INSERT INTO route_volcano_links (route_id, volcano_place_id, reason)
           VALUES ($1, $2, 'вулкан назван в названии маршрута (тест)')`,
          [ROUTE_NAMED, SHIVELUCH.id],
        );
        await pool.query(
          `INSERT INTO volcano_status (place_ark_id, volcano_name, name_normalized, aviation_color_code)
           VALUES ($1::uuid, 'Шивелуч (тест)', 'шивелуч-тест-4087', 'orange')
           ON CONFLICT DO NOTHING`,
          [SHIVELUCH.ark],
        );
      });

      it('запрет подходить к вулкану доходит до маршрута; маршрут без привязки — нет', async () => {
        const t = 'Вулкан Шивелуч: не приближаться (тест привязанного маршрута)';
        await insertAlert({
          type: 'volcanic_eruption', title: t, zones: ['northern'],
          volcanoName: 'Шивелуч', volcanoArk: SHIVELUCH.ark, volcanoScope: 'named',
        });
        expect(await titlesOf(ROUTE_NAMED)).toContain(t);
        expect(await titlesOf(ROUTE_NEARBY_LINK)).not.toContain(t);
      });

      it('запрет другого вулкана привязанный маршрут не получает', async () => {
        const t = 'Вулкан Ключевская сопка: не приближаться (тест привязанного маршрута)';
        await insertAlert({
          type: 'volcanic_eruption', title: t, zones: ['northern'],
          volcanoName: 'Ключевская сопка', volcanoArk: KLYUCHEVSKOY.ark, volcanoScope: 'named',
        });
        expect(await titlesOf(ROUTE_NAMED)).not.toContain(t);
      });

      it('извержение (кольцо) тоже доходит, хотя опора маршрута за 25 км', async () => {
        const t = 'Извержение вулкана Шивелуч (тест привязанного маршрута)';
        await insertAlert({
          type: 'volcanic_eruption', title: t, zones: ['northern'],
          volcanoName: 'Шивелуч', volcanoArk: SHIVELUCH.ark,
        });
        expect(await titlesOf(ROUTE_NAMED)).toContain(t);
      });

      it('перепись маршрутов, названных по вулкану, выполняется на сервере и видит привязку', async () => {
        // Вулкан с настоящим именем — у сцены имена мест служебные, а перепись
        // судит упоминание имени в названии маршрута. Без ark_id: тревоги
        // сцены его не касаются.
        const VOLCANO_NAMED = 'place-shiveluch-named-census-test';
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, location_type, zone, is_visible)
           VALUES ($1, 'Вулкан Шивелуч', $2, $3, 'volcano', 'northern', TRUE)`,
          [VOLCANO_NAMED, SHIVELUCH.lat, SHIVELUCH.lng],
        );
        const { runRouteVolcanoCensus } = await import('@/lib/routes/route-volcano-census');
        const before = await runRouteVolcanoCensus(q);
        const row = () => before.rows.find((r) => r.route_id === ROUTE_NAMED && r.volcano === 'Вулкан Шивелуч');
        expect(row(), 'маршрут «Скитур на Шивелуч» не попал в перепись').toBeDefined();
        expect(row()!.reaches).toBeNull();
        await pool.query(
          `INSERT INTO route_volcano_links (route_id, volcano_place_id, reason) VALUES ($1, $2, 'перепись (тест)')`,
          [ROUTE_NAMED, VOLCANO_NAMED],
        );
        const after = await runRouteVolcanoCensus(q);
        expect(after.rows.find((r) => r.route_id === ROUTE_NAMED && r.volcano === 'Вулкан Шивелуч')?.reaches).toBe('route_link');
        expect(after.without_path).toBe(before.without_path - 1);
      });

      it('код вулкана — на коридоре привязанного маршрута, у маршрута без привязки — нет', async () => {
        const named = await collectRouteSignals(ROUTE_NAMED, { query: q, month: 10 });
        expect(named.volcanoes, 'коды вулканов не прочитаны').not.toBeNull();
        expect(named.volcanoes!.map((v) => v.acc)).toContain('orange');
        const far = await collectRouteSignals(ROUTE_NEARBY_LINK, { query: q, month: 10 });
        expect(far.volcanoes, 'коды вулканов не прочитаны').not.toBeNull();
        expect(far.volcanoes!.map((v) => v.acc)).not.toContain('orange');
      });

      it('вторая шкала — последняя сводка КФ ЕГС, вулкан одной строкой; старое наблюдение KVERT помечено (#5107)', async () => {
        const read = async () => (await collectRouteSignals(ROUTE_NAMED, { query: q, month: 10 })).volcanoes!
          .filter((v) => v.acc === 'orange');
        const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
        try {
          for (const [ago, color] of [[2, 'green'], [1, 'yellow']] as const) {
            await pool.query(
              `INSERT INTO volcano_bulletin_kfegs (observed_date, volcano_name, place_ark_id, color, color_raw)
               VALUES ($1::date, 'Шивелуч (тест 5107)', $2::uuid, $3, 'тест')`, [day(ago), SHIVELUCH.ark, color]);
          }
          await pool.query(`UPDATE volcano_status SET observed_at = NOW() WHERE name_normalized = 'шивелуч-тест-4087'`);
          const fresh = await read();
          expect(fresh).toHaveLength(1);
          expect(fresh[0]).toMatchObject({ kfegs: { color: 'yellow', date: day(1) } });
          expect(fresh[0].accStale).toBeUndefined();
          await pool.query(`UPDATE volcano_status SET observed_at = NOW() - INTERVAL '20 days' WHERE name_normalized = 'шивелуч-тест-4087'`);
          expect((await read())[0].accStale).toBe(true);
        } finally {
          await pool.query(`DELETE FROM volcano_bulletin_kfegs WHERE volcano_name = 'Шивелуч (тест 5107)'`);
        }
      });
    });

    it('извержение (охват по умолчанию) маршрут рядом по-прежнему накрывает кольцом', async () => {
      const t = 'Извержение вулкана Шивелуч — высота 6.0 км (тест маршрута)';
      await insertAlert({
        type: 'volcanic_eruption', title: t, zones: ['northern'],
        volcanoName: 'Шивелуч', volcanoArk: SHIVELUCH.ark,
      });
      expect(await titlesOf(ROUTE_NEAR)).toContain(t);
      expect(await titlesOf(ROUTE_THROUGH)).toContain(t);
    });

    it('охват — только ring или named: опечатку база не примет', async () => {
      await expect(pool.query(
        `INSERT INTO external_alerts (alert_type, title, volcano_scope) VALUES ('volcanic_eruption', 'тест охвата', 'radius')`,
      )).rejects.toMatchObject({ code: '23514' });
    });

    it('1301: вулканические записи сводки 1298 — named, Крашенинникова — уровень 2, прочие — ring', async () => {
      const { rows } = await pool.query<{ external_id: string; severity: number; volcano_scope: string }>(
        `SELECT external_id, severity::int AS severity, volcano_scope
           FROM external_alerts
          WHERE external_id LIKE 'manual-mintur-2026-10-16-%'
          ORDER BY external_id`,
      );
      const by = new Map(rows.map((r) => [r.external_id.replace('manual-mintur-2026-10-16-', ''), r]));
      for (const v of ['mutnovsky', 'bezymianny', 'klyuchevskoy', 'krasheninnikov', 'shiveluch']) {
        expect(by.get(v)?.volcano_scope, v).toBe('named');
      }
      expect(by.get('krasheninnikov')?.severity).toBe(2);
      expect(by.get('shiveluch')?.severity).toBe(1);
      // Дороги и парк — не вулканы: их охват не тронут.
      expect(by.get('klyuchevskoy-park')?.volcano_scope).toBe('ring');
      expect(by.get('levashov-cape')?.volcano_scope).toBe('ring');
    });

    /**
     * 1470 (20.11): строки сводки Минтура 20.11 в том виде, в каком их записал
     * разбор до правки, — к тексту сводки. Повтор миграции ничего не меняет.
     */
    it('1470: Шивелуч — граница 10 км и named, запреты — named без чужих слов, КПП и Палана — как в сводке', async () => {
      const BANS = 'Природный парк Не рекомендуется приближаться к вулканам Мутновский, Безымянный, Ключевской, Крашенинникова. '
        + 'Шивелуч — разрешено приближение радиусе не более, чем на 10 км от вершины.';
      const row = async (id: string, f: {
        type: string; severity: number; title: string; description: string; volcano?: string; ark?: string;
        sourceUrl?: string; expired?: boolean;
      }) => (await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones,
                                      created_at, last_published_at, expires_at, source_url, external_id,
                                      volcano_name, volcano_ark_id)
         VALUES ($1, $2, $3, $4, '{}',
                 (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'),
                 (NOW() AT TIME ZONE 'UTC') + CASE WHEN $8::boolean THEN INTERVAL '-1 hour' ELSE INTERVAL '7 days' END,
                 $5, $9, $6, $7)
         RETURNING id::text AS id`,
        [f.type, f.severity, f.title, f.description, f.sourceUrl ?? 'https://t.me/visitkamchatka41/5010',
          f.volcano ?? null, f.ark ?? null, f.expired === true, `test-1470-${id}`],
      )).rows[0]!.id;

      const shiv = await row('shiv', { type: 'volcanic_eruption', severity: 2, title: 'Вулкан Шивелуч: не приближаться', description: BANS, volcano: 'Шивелуч', ark: SHIVELUCH.ark });
      const mut = await row('mut', { type: 'volcanic_eruption', severity: 2, title: 'Вулкан Мутновский: не приближаться', description: BANS, volcano: 'Мутновский' });
      // Запрет МЧС о Шивелуче другими словами — граница не та фраза, заголовок не трогается.
      const mchs = await row('mchs', { type: 'volcanic_eruption', severity: 2, title: 'Вулкан Шивелуч: не приближаться', description: 'Туристам не приближаться к вулкану Шивелуч.', volcano: 'Шивелуч', sourceUrl: 'https://vk.com/wall-1_1' });
      const ash = await row('ash', { type: 'volcanic_eruption', severity: 2, title: 'Произошёл пепловый выброс из вулкана Шивелуч', description: 'Выброс пепла до 8 км.', volcano: 'Шивелуч' });
      const gone = await row('gone', { type: 'volcanic_eruption', severity: 2, title: 'Вулкан Шивелуч: не приближаться', description: BANS, volcano: 'Шивелуч', expired: true });
      const pass = await row('pass', { type: 'road_closure', severity: 1, title: 'Проезд «п. Термальный — Вилючинский перевал»: строго по пропускам.', description: 'Проезд «п. Термальный — Вилючинский перевал»: строго по пропускам.' });
      const palana = await row('palana', { type: 'road_closure', severity: 1, title: 'Автодорога «Палана — аэропорт»: подмыв у моста через р', description: 'Автодорога «Палана — аэропорт»: подмыв у моста через р. Палана, ведутся восстановительные работы (введен режим повышенной готовности).' });

      // До миграции Шивелуч накрывает место у подножия без связи — кольцом.
      expect(await coveredBy(shiv)).toContain(NEAR_SHIVELUCH.id);

      const sql = readFileSync(join(process.cwd(), 'migrations', '1470_mintur_bulletin_2026_11_20_fix.sql'), 'utf8');
      await pool.query(sql);
      await pool.query(sql); // повтор — без изменений

      const get = async (id: string) => (await pool.query<{ title: string; severity: number; description: string; volcano_scope: string }>(
        `SELECT title, severity::int AS severity, description, volcano_scope FROM external_alerts WHERE id::text = $1`, [id],
      )).rows[0]!;
      expect(await get(shiv)).toEqual({
        title: 'Вулкан Шивелуч: не ближе 10 км к вершине', severity: 1, volcano_scope: 'named',
        description: 'Шивелуч — разрешено приближение радиусе не более, чем на 10 км от вершины.',
      });
      // Граница красит вулкан и привязанное поимённо, но не место у подножия без связи.
      expect(await coveredBy(shiv)).toContain(SHIVELUCH.id);
      expect(await coveredBy(shiv)).toContain(LINKED_FAR.id);
      expect(await coveredBy(shiv)).not.toContain(NEAR_SHIVELUCH.id);

      expect(await get(mut)).toEqual({
        title: 'Вулкан Мутновский: не приближаться', severity: 2, volcano_scope: 'named',
        description: 'Не рекомендуется приближаться к вулканам Мутновский, Безымянный, Ключевской, Крашенинникова.',
      });
      expect(await get(mchs)).toMatchObject({ title: 'Вулкан Шивелуч: не приближаться', severity: 2, volcano_scope: 'named' });
      expect(await get(ash)).toMatchObject({ title: 'Произошёл пепловый выброс из вулкана Шивелуч', volcano_scope: 'ring' });
      expect(await get(gone)).toMatchObject({ title: 'Вулкан Шивелуч: не приближаться', volcano_scope: 'ring', description: BANS });
      expect(await get(pass)).toMatchObject({
        title: 'Проезд «п. Термальный — Вилючинский перевал»: строго по пропускам',
        description: 'Проезд «п. Термальный — Вилючинский перевал»: строго по пропускам. График работы КПП: 07:00–08:00, 13:00–14:00, 19:00–20:00',
      });
      expect((await get(palana)).title).toBe('Автодорога «Палана — аэропорт»: подмыв у моста через р. Палана, ведутся восстановительные работы (введен режим повышенной готовности)');
      await pool.query(`DELETE FROM external_alerts WHERE external_id LIKE 'test-1470-%'`);
    });
  });

  it('дорожный алерт без координаты не красит места (решение владельца 27.09)', async () => {
    const id = await insertAlert({
      type: 'road_closure',
      title: 'Вилючинский перевал: проезд по пропускам',
      zones: ['northern'],
    });
    expect(await coveredBy(id)).toEqual([]);
  });

  it('дорожный алерт с координатой накрывает только то, что ближе 30 км', async () => {
    const id = await insertAlert({
      type: 'road_closure',
      title: 'Дорога к подножию: движение закрыто',
      zones: ['northern'],
      lat: NEAR_SHIVELUCH.lat,
      lng: NEAR_SHIVELUCH.lng,
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(NEAR_SHIVELUCH.id);
    expect(covered).toContain(SHIVELUCH.id);
    expect(covered).not.toContain(KLYUCHEVSKOY.id);
    expect(covered).not.toContain(FAR_NORTH.id);
  });

  it('землетрясение по-прежнему судится зоной: сузить его нечем, и гадать опаснее', async () => {
    // Осознанное НЕсужение (§4.0): расстояние, на котором землетрясение
    // перестаёт иметь значение, зависит от магнитуды и глубины, и такого
    // числа у нас нет. Придуманный радиус здесь ГАСИЛ БЫ настоящий сигнал.
    const id = await insertAlert({
      type: 'earthquake',
      title: 'Землетрясение M5.4, глубина 60 км',
      zones: ['northern'],
      lat: 56.0,
      lng: 161.0,
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(FAR_NORTH.id);
    expect(covered.length).toBe(5);
  });

  it('пожелание в заголовке: пустое снимается, предупреждение под ним получает свой заголовок (#4625)', async () => {
    const wish = 'Личный состав Главного управления МЧС России по Камчатскому краю желают тебе #БезопасныхВыходных';
    const ins = async (extId: string, description: string): Promise<string> => (await pool.query<{ id: string }>(
      `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, external_id, push_sent_at)
       VALUES ('avalanche', 2, $1, $2, '{}', NOW() - INTERVAL '1 hour', NOW() + INTERVAL '1 day', $3, NOW()) RETURNING id::text`,
      [wish, description, extId],
    )).rows[0].id;
    const empty = await ins('wish-empty-test', wish);
    const real = await ins('wish-real-test', `${wish}\n\nВ горах края лавинная опасность до 29 декабря`);
    await pool.query(`UPDATE location_real_time_status SET active_alerts = ARRAY[$2]::text[] WHERE agent_route_id = $1`, [CITY.ark, wish]);
    try {
      const r = await pruneRejectedGenres(async <T,>(sql: string, params: unknown[]) => {
        const res = await pool.query(sql, params);
        return { rows: res.rows as T[] };
      });
      expect(r.retitled).toBe(1);
      expect(r.by_genre.well_wish).toBe(1);
      const left = await pool.query<{ id: string; title: string; pushed: boolean }>(
        `SELECT id::text, title, push_sent_at IS NOT NULL AS pushed FROM external_alerts WHERE id::text = ANY($1::text[])`, [[empty, real]],
      );
      // Та же запись, а не новая: второго пуша по ней не будет.
      expect(left.rows).toEqual([{ id: real, title: 'В горах края лавинная опасность до 29 декабря', pushed: true }]);
      const city = await pool.query<{ active_alerts: string[] }>(
        `SELECT active_alerts FROM location_real_time_status WHERE agent_route_id = $1`, [CITY.ark],
      );
      expect(city.rows[0].active_alerts).toEqual([]);
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [[empty, real]]);
      await pool.query(`UPDATE location_real_time_status SET active_alerts = '{}' WHERE agent_route_id = $1`, [CITY.ark]);
    }
  });

  it('событие без зон не красит никого — правило 17.09 не сломано', async () => {
    const id = await insertAlert({
      type: 'flood',
      title: 'Подтопление придомовых территорий',
      zones: [],
    });
    expect(await coveredBy(id)).toEqual([]);
  });

  it('«южная половина края» — места южнее северной окраины Петропавловска, не север и не Налычево (04.10)', async () => {
    const id = await insertAlert({
      type: 'flood',
      title: 'Прогнозируется подъем уровней воды на реках южной половины края',
      zones: ['krai_south'],
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(CITY.id);            // 53.02 — город
    expect(covered).toContain(NEAR_PARK_ROUTE.id); // 53.10 — граница включительно
    expect(covered).not.toContain(PARK_NAMED.id);  // 53.40 — Налычево
    expect(covered).not.toContain(ON_PARK_ROUTE.id);
    expect(covered).not.toContain(SHIVELUCH.id);
    expect(covered).not.toContain(KLYUCHEVSKOY.id);
  });

  // ── Дальние округа — по координатам места (решение владельца 09.10, #2293) ──
  it('Корякский округ — места севернее 57°, не Шивелуч и не Ключевская', async () => {
    const id = await insertAlert({
      type: 'flood', title: 'Подъём воды на реках Пенжинского и Олюторского районов (тест)', zones: [KRAI_KORYAK_ZONE],
    });
    expect(await coveredBy(id)).toEqual([FAR_NORTH.id]);
  });

  it('Командоры — только острова, не материк и не северная зона', async () => {
    const id = await insertAlert({ type: 'weather', title: 'Сильный ветер в Алеутском округе (тест)', zones: [KRAI_COMMANDER_ZONE] });
    expect(await coveredBy(id)).toEqual([COMMANDER.id]);
  });

  // 15.10: район места не решает, дойдёт ли тревога до острова. У Арки
  // Стеллера с районом «commander» после 1288 — ни одной тревоги, у Бакланьих
  // камней в 15 км с районом «avachinsky» — ветер и волнение (проба 968).
  // Зоны — из настоящего разбора, не переписанной копией.
  it('«юг края» Росгидромета доходит до Командор по координате, без района места', async () => {
    const [e] = meteoalertEvents(
      [{ regionId: '96', key: '21', level: 2, phenomenon: 'Ветер', text: 'местами 15-20 м/с', startUnix: Math.floor(Date.now() / 1000) - 60, minutes: 600 }],
      Date.now(),
    );
    const id = await insertAlert({ type: 'weather', title: `${e.title} (тест юга)`, zones: [...e.affected_zones] });
    const covered = await coveredBy(id);
    expect(covered).toContain(COMMANDER.id);
    expect(covered).toContain(CITY.id);
    // 29.10 (#2769, решение владельца «сузить»): «юг края» не доходит до
    // северной зоны — Шивелуча и Ключевской группы.
    expect(covered).not.toContain(SHIVELUCH.id);
  });

  it('одно явление в «севере» и «юге» края доходит и до севера, и до города', async () => {
    const start = Math.floor(Date.now() / 1000) - 60;
    const [e] = meteoalertEvents(
      [
        { regionId: '95', key: '21', level: 2, phenomenon: 'Ветер', text: 'местами 15-20 м/с', startUnix: start, minutes: 600 },
        { regionId: '96', key: '21', level: 2, phenomenon: 'Ветер', text: 'местами 15-20 м/с', startUnix: start, minutes: 600 },
      ],
      Date.now(),
    );
    const id = await insertAlert({ type: 'weather', title: `${e.title} (тест севера и юга)`, zones: [...e.affected_zones] });
    const covered = await coveredBy(id);
    expect(covered).toContain(SHIVELUCH.id);
    expect(covered).toContain(CITY.id);
  });

  // 16.10: угроза цунами КБГС несла четыре зоны буквами, и Командоры с
  // районом «commander» (Арка Стеллера с 1288) её не получали. Зоны — из
  // настоящего разбора.
  it('угроза цунами КБГС доходит до Командор, Корякского округа и города', async () => {
    const e = classifyMessage('t.me/kbgsras/test', 'Объявлена угроза цунами для восточного побережья Камчатки.', new Date().toISOString());
    expect(e?.alert_type).toBe('tsunami_warning');
    const id = await insertAlert({ type: 'tsunami_warning', title: `${e!.title} (тест)`, zones: [...e!.affected_zones] });
    const covered = await coveredBy(id);
    for (const p of [COMMANDER, FAR_NORTH, CITY, SHIVELUCH]) expect(covered, p.id).toContain(p.id);
  });

  // 16.10: угроза цунами МЧС без округа шла с пустыми зонами — пуш всем
  // подписчикам, а карточки «предупреждений по месту нет».
  it('угроза цунами МЧС без округа доходит до карточек всего края', async () => {
    const e = classifyMchsItem('mchs/test-tsunami', 'Угроза цунами', 'Объявлена угроза цунами на побережье.',
      new Date().toISOString(), 'https://example.test');
    expect(e?.alert_type).toBe('tsunami_warning');
    const id = await insertAlert({ type: 'tsunami_warning', title: `${e!.title} (тест МЧС)`, zones: [...e!.affected_zones] });
    const covered = await coveredBy(id);
    for (const p of [COMMANDER, FAR_NORTH, CITY, SHIVELUCH]) expect(covered, p.id).toContain(p.id);
  });

  // 16.10, карт-бланш владельца: Северные Курилы — Сахалинская область.
  // Камчатская погода и «юг края» по широте их не касаются, угроза цунами —
  // касается, тревога об Эбеко — их метка (lib/safety/kuril-north.ts).
  // Место заводится и убирается здесь же: соседние проверки сверяют охват
  // точным списком.
  it('Северные Курилы: «юг края» по широте — нет, цунами КБГС — да, Эбеко — их метка', async () => {
    const KURIL = { id: 'Северо-Курильск (тест)', ark: 'c0000000-0000-4000-8000-000000000021', lat: 50.678, lng: 156.125 };
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
       VALUES ($1, $1, $2, $3, $4, 'settlement', $5, TRUE)`,
      [KURIL.id, KURIL.lat, KURIL.lng, KURIL.ark, KURIL_NORTH_ZONE],
    );
    await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [KURIL.ark]);
    try {
      const south = await insertAlert({ type: 'flood', title: 'Паводок в южной половине края (тест Курил)', zones: mchs_zones('паводок в южной половине края') });
      const southCovered = await coveredBy(south);
      expect(southCovered).toContain(CITY.id);
      expect(southCovered).not.toContain(KURIL.id);

      const [e96] = meteoalertEvents(
        [{ regionId: '96', key: '31', level: 2, phenomenon: 'Ветер', text: 'местами 15-20 м/с', startUnix: Math.floor(Date.now() / 1000) - 60, minutes: 600 }],
        Date.now(),
      );
      const meteo = await insertAlert({ type: 'weather', title: `${e96.title} (тест Курил)`, zones: [...e96.affected_zones] });
      expect(await coveredBy(meteo)).not.toContain(KURIL.id);

      const t = classifyMessage('t.me/kbgsras/test-kuril', 'Объявлена угроза цунами для восточного побережья Камчатки.', new Date().toISOString());
      const tsunami = await insertAlert({ type: 'tsunami_warning', title: `${t!.title} (тест Курил)`, zones: [...t!.affected_zones] });
      expect(await coveredBy(tsunami)).toContain(KURIL.id);

      const ebeko = await insertAlert({ type: 'weather', title: 'Пепловый шлейф вулкана Эбеко (тест)', zones: mchs_zones('пепловые выбросы вулкана Эбеко') });
      const ebekoCovered = await coveredBy(ebeko);
      expect(ebekoCovered).toContain(KURIL.id);
      for (const p of [SHIVELUCH, KLYUCHEVSKOY, FAR_NORTH]) expect(ebekoCovered, p.id).not.toContain(p.id);
    } finally {
      await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = $1`, [KURIL.ark]);
      await pool.query(`DELETE FROM places WHERE id = $1`, [KURIL.id]);
    }
  });

  // 16.10, карт-бланш владельца: район корякских мест — метка округа, а не
  // «северная». Место южнее широтной черты 57° доходит по метке; сводка об
  // Усть-Камчатском округе — нет.
  it('Корякский округ меткой района: южнее 57° — тоже; Усть-Камчатский — нет; север края — да', async () => {
    const KYTEPANA = { id: 'Большая Кытэпана (тест)', ark: 'c0000000-0000-4000-8000-000000000022', lat: 56.929, lng: 158.258 };
    await pool.query(
      `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
       VALUES ($1, $1, $2, $3, $4, 'volcano', $5, TRUE)`,
      [KYTEPANA.id, KYTEPANA.lat, KYTEPANA.lng, KYTEPANA.ark, KRAI_KORYAK_ZONE],
    );
    await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [KYTEPANA.ark]);
    try {
      const koryak = await insertAlert({ type: 'flood', title: 'Подъём воды на реках Тигильского района (тест)', zones: mchs_zones('подъём воды на реках Тигильского района') });
      expect(await coveredBy(koryak)).toContain(KYTEPANA.id);

      const uk = await insertAlert({ type: 'flood', title: 'Паводок в Усть-Камчатском районе (тест Корякского)', zones: mchs_zones('паводок в Усть-Камчатском районе') });
      expect(await coveredBy(uk)).not.toContain(KYTEPANA.id);

      const [e95] = meteoalertEvents(
        [{ regionId: '95', key: '41', level: 2, phenomenon: 'Метель', text: 'местами', startUnix: Math.floor(Date.now() / 1000) - 60, minutes: 600 }],
        Date.now(),
      );
      const north = await insertAlert({ type: 'weather', title: `${e95.title} (тест Корякского)`, zones: [...e95.affected_zones] });
      expect(await coveredBy(north)).toContain(KYTEPANA.id);
    } finally {
      await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = $1`, [KYTEPANA.ark]);
      await pool.query(`DELETE FROM places WHERE id = $1`, [KYTEPANA.id]);
    }
  });

  it('«по всему краю» МЧС доходит до Командор и до Корякского округа', async () => {
    const id = await insertAlert({
      type: 'weather', title: 'Штормовое предупреждение по всему краю (тест)',
      zones: mchs_zones('Штормовое предупреждение по всему краю: ветер до 30 м/с'),
    });
    const covered = await coveredBy(id);
    for (const p of [COMMANDER, FAR_NORTH, CITY, SHIVELUCH]) expect(covered, p.id).toContain(p.id);
  });

  it('гидро-тревога 7–12.10 с разбором приёма: юг и Корякский округ, Ключевская группа — нет', async () => {
    const text =
      'На реках Елизовского муниципального округа ожидается подъём уровня воды интенсивностью до 20 сантиметров в сутки, '
      + 'на реках Усть-Большерецкого, Соболевского и Тигильского муниципальных округов — до 40 сантиметров в сутки, '
      + 'на реках Пенжинского и Олюторского муниципальных районов— до 50 сантиметров в сутки.';
    const id = await insertAlert({
      type: 'flood', title: 'Экстренное предупреждение на 7 - 12 октября (тест)', zones: mchs_zones(text),
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(CITY.id);
    expect(covered).toContain(FAR_NORTH.id);
    for (const p of [SHIVELUCH, KLYUCHEVSKOY, NEAR_SHIVELUCH, LINKED_FAR, COMMANDER]) {
      expect(covered, p.id).not.toContain(p.id);
    }
  });

  // ── Морская тревога не висит на горных местах (решение владельца 09.10, #2293) ──
  it('ветер вместе с волнением моря — не морская: вулкан её получает', async () => {
    const id = await insertAlert({
      type: 'weather', title: 'Экстренное предупреждение (сильный ветер, опасное волнение моря, тест)', zones: ['northern'],
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(SHIVELUCH.id);
    expect(covered.length).toBe(5);
  });

  /**
   * С 26.11 (слово владельца «2в», #3859) морская тревога не висит и на
   * внутренних местах: озеро, горячий источник, смотровая, историческое место.
   * Перелив кос 27.11 лёг на источники и Шаманскую поляну Эссо и на Курильское
   * озеро. Свои места сцена кладёт и убирает сама: общий мир теста меряет охват
   * счётом.
   */
  describe('морская тревога: берег — да, горы и внутренние места — нет', () => {
    const SHORE_NORTH = { id: 'Пляж северного берега (тест 2в)', ark: 'c0000000-0000-4000-8000-000000000071', lat: 57.900, lng: 159.900, type: 'beach', zone: 'northern' };
    const SHORE_SOUTH = { id: 'Бухта южного берега (тест 2в)', ark: 'c0000000-0000-4000-8000-000000000072', lat: 53.000, lng: 158.600, type: 'bay', zone: 'avachinsky' };
    const SPRING = { id: 'Горячие источники в глубине края (тест 2в)', ark: 'c0000000-0000-4000-8000-000000000073', lat: 55.927, lng: 158.679, type: 'hot_spring', zone: 'northern' };
    const HISTORICAL = { id: 'Историческая поляна в глубине края (тест 2в)', ark: 'c0000000-0000-4000-8000-000000000074', lat: 55.930, lng: 158.690, type: 'historical', zone: 'northern' };
    const VIEW = { id: 'Смотровая в глубине края (тест 2в)', ark: 'c0000000-0000-4000-8000-000000000075', lat: 55.935, lng: 158.700, type: 'viewpoint', zone: 'northern' };
    const OWN = [SHORE_NORTH, SHORE_SOUTH, SPRING, HISTORICAL, VIEW];

    beforeAll(async () => {
      for (const p of OWN) {
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
           VALUES ($1, $1, $2, $3, $4, $5, $6, TRUE)`,
          [p.id, p.lat, p.lng, p.ark, p.type, p.zone],
        );
        await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
      }
    });

    afterAll(async () => {
      for (const p of OWN) {
        await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = $1`, [p.ark]);
        await pool.query(`DELETE FROM places WHERE id = $1`, [p.id]);
      }
    });

    it('волнение моря по северной зоне: пляж — да; озеро, источник, поляна, смотровая, вулканы и горы — нет', async () => {
      const id = await insertAlert({
        type: 'weather', title: 'Экстренное предупреждение на 8-9 октября 2026 г. (опасное волнение моря)', zones: ['northern'],
      });
      expect(await coveredBy(id)).toEqual([SHORE_NORTH.id]);
    });

    it('перелив кос морской водой по северной зоне: тот же охват (#3859)', async () => {
      const id = await insertAlert({
        type: 'weather', title: 'Экстренное предупреждение на 27 ноября 2026 г. (переливание песчаных кос морской водой)', zones: ['northern'],
      });
      expect(await coveredBy(id)).toEqual([SHORE_NORTH.id]);
    });

    it('«прибрежные события» Росгидромета на весь край: оба берега — да; озеро, источники, вулканы — нет', async () => {
      const id = await insertAlert({
        type: 'weather', title: 'Росгидромет: прибрежные события — жёлтый уровень (юг края)',
        zones: ['avachinsky', 'eastern', 'western', 'northern'],
      });
      const covered = await coveredBy(id);
      expect(covered).toContain(SHORE_NORTH.id);
      expect(covered).toContain(SHORE_SOUTH.id);
      for (const p of [FAR_NORTH, SPRING, HISTORICAL, VIEW, SHIVELUCH, KLYUCHEVSKOY]) expect(covered, p.id).not.toContain(p.id);
    });

    it('та же тревога с ветром — не морская: внутренние места её получают', async () => {
      const id = await insertAlert({
        type: 'weather', title: 'Экстренное предупреждение (сильный ветер, переливание кос морской водой, тест 2в)', zones: ['northern'],
      });
      const covered = await coveredBy(id);
      for (const p of [SPRING, HISTORICAL, VIEW, FAR_NORTH, SHORE_NORTH]) expect(covered, p.id).toContain(p.id);
    });
  });

  /**
   * #3932, шаг 2: морская тревога не висит на парке и маршруте, далёких от
   * моря, — по координатам и контуру берега (lib/safety/marine-inland). Прод
   * 30.11: «район 11280 (Олюторский район)» и «штормовой ветер на акваториях»
   * на «Парк «Ключевской»» и маршрутах к Шивелучу и Толбачику. Прибрежный
   * парк, парк без координаты и маршрут, хоть одной точкой выходящий к морю,
   * тревогу получают, как раньше.
   */
  describe('морская тревога: парки и маршруты далеко от моря — нет, у моря — да (#3932)', () => {
    const OLYUTORSKY = 'Так, в районе 11280 (Олюторский район) ожидается ветер скоростью до 25–30 метров в секунду, порывами — до 40–45 метров в секунду';
    const SEAS = 'Экстренное предупреждение на 30 ноября - 2 декабря 2026 г. (штормовой ветер на акваториях и опасное волнение моря)';
    const SNOW = 'Росгидромет: снег — жёлтый уровень (север края, тест 3932)';
    const KL_PARK = { id: 'Парк «Ключевской» (тест 3932)', ark: 'c0000000-0000-4000-8000-000000003901', lat: 55.9142783, lng: 160.5652711, type: 'national_park' };
    const BYSTR_PARK = { id: 'Природный парк «Быстринский» (тест 3932)', ark: 'c0000000-0000-4000-8000-000000003902', lat: 56.058389, lng: 158.2561944, type: 'park' };
    // У Усть-Камчатска, в паре километров от берега Камчатского залива.
    const COAST_PARK = { id: 'Прибрежный парк (тест 3932)', ark: 'c0000000-0000-4000-8000-000000003903', lat: 56.2, lng: 162.45, type: 'national_park' };
    const OWN = [KL_PARK, BYSTR_PARK, COAST_PARK];

    const R_INLAND = 'd0000000-0000-4000-8000-000000003901';
    const R_TRACK_TO_SEA = 'd0000000-0000-4000-8000-000000003902';
    const R_COAST = 'd0000000-0000-4000-8000-000000003903';
    const R_NOCOORD = 'd0000000-0000-4000-8000-000000003904';
    const R_NO_TRACK = 'd0000000-0000-4000-8000-000000003905';
    const ROUTES = [R_INLAND, R_TRACK_TO_SEA, R_COAST, R_NOCOORD, R_NO_TRACK];
    const line = (pts: Array<[number, number]>) => JSON.stringify({ type: 'LineString', coordinates: pts.map(([lat, lng]) => [lng, lat]) });
    const alertIds: string[] = [];

    beforeAll(async () => {
      for (const p of OWN) {
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
           VALUES ($1, $1, $2, $3, $4, $5, 'northern', TRUE)`,
          [p.id, p.lat, p.lng, p.ark, p.type],
        );
        await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
      }
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible, lat, lng, geometry) VALUES
           ($1, 'volcano', 'Вулкан Шивелуч (тест 3932)', 'northern', TRUE, 56.63814, 161.31534, $5::jsonb),
           ($2, 'trekking', 'Сплав к морю (тест 3932)', 'northern', TRUE, 56.63814, 161.31534, $6::jsonb),
           ($3, 'trekking', 'Берег Камчатского залива (тест 3932)', 'northern', TRUE, 56.2, 162.45, NULL),
           ($4, 'trekking', 'Маршрут без координат (тест 3932)', 'northern', TRUE, NULL, NULL, NULL),
           ($7, 'trekking', 'Опоры у Шивелуча, трека нет (тест 3932)', 'northern', TRUE, 56.63814, 161.31534, NULL)`,
        [R_INLAND, R_TRACK_TO_SEA, R_COAST, R_NOCOORD,
          line([[56.63814, 161.31534], [56.66, 161.25], [56.653, 161.36]]),
          line([[56.63814, 161.31534], [56.4, 161.9], [56.2, 162.45]]), R_NO_TRACK],
      );
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1, $4, 0, 'waypoint'), ($2, $4, 0, 'waypoint'), ($3, $4, 0, 'waypoint')`,
        [R_INLAND, R_TRACK_TO_SEA, R_NO_TRACK, SHIVELUCH.id],
      );
      for (const title of [OLYUTORSKY, SEAS, SNOW]) {
        alertIds.push(await insertAlert({ type: 'weather', title, zones: ['northern'] }));
      }
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [alertIds]);
      await pool.query(`DELETE FROM route_waypoints WHERE route_id = ANY($1::uuid[])`, [ROUTES]);
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = ANY($1::uuid[])`, [ROUTES]);
      for (const p of OWN) {
        await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = $1`, [p.ark]);
        await pool.query(`DELETE FROM places WHERE id = $1`, [p.id]);
      }
    });

    it('координаты сцены — по ту сторону порога, что задумано', () => {
      expect(isInlandPoint(KL_PARK.lat, KL_PARK.lng)).toBe(true);
      expect(isInlandPoint(BYSTR_PARK.lat, BYSTR_PARK.lng)).toBe(true);
      expect(isInlandPoint(SHIVELUCH.lat, SHIVELUCH.lng)).toBe(true);
      expect(isInlandPoint(COAST_PARK.lat, COAST_PARK.lng)).toBe(false);
    });

    it('олюторская морская строка не накрывает Шивелуч, Ключевскую и парки в глубине края; прибрежный парк — накрывает', async () => {
      const covered = await coveredBy(alertIds[0]);
      for (const p of [SHIVELUCH, KLYUCHEVSKOY, KL_PARK, BYSTR_PARK]) expect(covered, p.id).not.toContain(p.id);
      expect(covered).toContain(COAST_PARK.id);
    });

    it('парк или маршрут без координаты морскую тревогу получает: NULL внутри NOT(...) её бы выбросил', async () => {
      // У places координата обязательна, у псевдо-места маршрута — нет; судится сам предикат.
      for (const type of ['national_park', 'park', 'route']) {
        const { rows } = await pool.query<{ m: boolean | null }>(
          `SELECT (${ALERT_MATCH_SQL}) AS m
             FROM (SELECT $1::text AS title, 'weather'::text AS alert_type, ARRAY['northern']::text[] AS affected_zones,
                          NULL::float8 AS lat, NULL::float8 AS lng, NULL::uuid AS volcano_ark_id, NULL::text AS volcano_scope,
                          NULL::text AS volcano_name,
                          NULL::text[] AS affected_parks, NULL::numeric AS magnitude, NULL::numeric AS depth_km,
                          (NOW() AT TIME ZONE 'UTC') AS created_at, NULL::text AS id,
                          NULL::text AS external_id, NULL::timestamp AS last_published_at) ea,
                  (SELECT NULL::uuid AS id, 'т'::text AS title, 'northern'::text AS zone,
                          NULL::float8 AS lat, NULL::float8 AS lng, $2::text AS location_type) ark`,
          [OLYUTORSKY, type],
        );
        expect(rows[0].m, type).toBe(true);
      }
    });

    it('«штормовой ветер на акваториях»: тот же охват', async () => {
      const covered = await coveredBy(alertIds[1]);
      for (const p of [SHIVELUCH, KLYUCHEVSKOY, KL_PARK, BYSTR_PARK]) expect(covered, p.id).not.toContain(p.id);
      expect(covered).toContain(COAST_PARK.id);
    });

    it('экстренное предупреждение МЧС: маршрут своей зоны несёт его заголовок, чужая зона и чужой источник — нет (02.01.2027)', async () => {
      const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
      const MINE = 'Экстренное предупреждение на 2-4 января 2027 г. (комплекс метеорологических явлений, тест)';
      const OTHER_ZONE = 'Экстренное предупреждение на 7 января 2027 г. (очень сильный снег, тест)';
      const MEDIA = 'Экстренное предупреждение на 8 января 2027 г. (метель, тест)';
      const { rows } = await pool.query<{ zone: string }>('SELECT zone FROM kamchatka_routes WHERE id = $1', [R_INLAND]);
      const own = rows[0].zone;
      const foreign = ['avachinsky', 'northern', 'western'].find((z) => z !== own)!;
      const ids = [
        await insertAlert({ type: 'weather', title: MINE, zones: [own], externalId: 'mchs/ttest1' }),
        await insertAlert({ type: 'weather', title: OTHER_ZONE, zones: [foreign], externalId: 'mchs/ttest2' }),
        await insertAlert({ type: 'weather', title: MEDIA, zones: [own], externalId: 'kamtoday/ttest3' }),
      ];
      try {
        const s = await collectRouteSignals(R_INLAND, { query: q, month: 1 });
        expect(s.alerts!.filter((a) => a.emergency).map((a) => a.emergency)).toEqual([MINE]);
        expect(s.alerts!.map((a) => a.title)).toContain(MEDIA);
        expect(s.alerts!.map((a) => a.title)).not.toContain(OTHER_ZONE);
      } finally {
        await pool.query('DELETE FROM external_alerts WHERE id::text = ANY($1)', [ids]);
      }
    });

    it('сухопутная тревога по той же зоне парк «Ключевской» по-прежнему получает', async () => {
      const covered = await coveredBy(alertIds[2]);
      for (const p of [KL_PARK, BYSTR_PARK, COAST_PARK, SHIVELUCH]) expect(covered, p.id).toContain(p.id);
    });

    it('маршрут к Шивелучу целиком в глубине края — морских строк нет, снег есть; трек к морю, нет трека, берег и маршрут без координат — морские есть', async () => {
      const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
      const titles = async (routeId: string) => {
        const s = await collectRouteSignals(routeId, { query: q, month: 11 });
        expect(s.alerts, 'запрос предупреждений маршрута не выполнился').not.toBeNull();
        return s.alerts!.map((a) => a.title);
      };
      const inland = await titles(R_INLAND);
      expect(inland).not.toContain(OLYUTORSKY);
      expect(inland).not.toContain(SEAS);
      expect(inland).toContain(SNOW);
      for (const r of [R_TRACK_TO_SEA, R_NO_TRACK, R_COAST, R_NOCOORD]) {
        const t = await titles(r);
        expect(t, r).toContain(OLYUTORSKY);
        expect(t, r).toContain(SEAS);
        expect(t, r).toContain(SNOW);
      }
      // Пять сборок сигналов маршрута подряд на настоящей базе: на раннере CI сцена шла от 0,6 до 4,9 с
      // и 26.12 не уложилась в общие 5 с (прогон kernel-pg на main). Срок — как у соседних сцен файла.
    }, 30_000);

    it('сервер судит «далеко от моря» так же, как isInlandPoint', async () => {
      const pts: Array<[number | null, number | null]> = [
        [KL_PARK.lat, KL_PARK.lng], [BYSTR_PARK.lat, BYSTR_PARK.lng], [SHIVELUCH.lat, SHIVELUCH.lng],
        [COAST_PARK.lat, COAST_PARK.lng], [53.4571927, 158.8887989], [52.99476, 158.85724],
        [55.0215754, 166.2712426], [54.0, 163.8], [null, null], [56.0, null],
        // Края клеток: целые десятые и пятые доли градуса.
        [56.2, 160.4], [56.0, 160.0], [55.8, 159.6],
      ];
      for (const [lat, lng] of pts) {
        const { rows } = await pool.query<{ v: boolean }>(
          `SELECT ${inlandPointSql('$1::numeric(10,7)', '$2::numeric(11,7)')} AS v`, [lat, lng],
        );
        expect(rows[0].v, `${lat},${lng}`).toBe(isInlandPoint(lat, lng));
      }
    });
  });

  it('сервер узнаёт морскую тревогу так же, как isMarineAlert', async () => {
    const cases: Array<[string, string]> = [
      ['weather', 'Экстренное предупреждение на 8-9 октября 2026 г. (опасное волнение моря)'],
      ['weather', 'Росгидромет: прибрежные события — жёлтый уровень (юг края)'],
      ['weather', 'Экстренное предупреждение (сильный ветер, опасное волнение моря)'],
      ['weather', 'Экстренное предупреждение на 3 октября 2026 г. (сильный дождь)'],
      ['tsunami_warning', 'Угроза цунами: волнение моря у побережья'],
      ['weather', 'ОПАСНОЕ ВОЛНЕНИЕ МОРЯ'],
      // #3859: перелив кос — с «морской водой» и без неё.
      ['weather', 'Экстренное предупреждение на 27 ноября 2026 г. (переливание песчаных кос морской водой)'],
      ['weather', 'Переливание кос на побережье'],
      ['weather', 'Переливание через дамбу'],
      // #3932: ветер на акватории / в морском подрайоне — морской.
      ['weather', 'Так, в районе 11280 (Олюторский район) ожидается ветер скоростью до 25–30 метров в секунду'],
      ['weather', 'Экстренное предупреждение на 30 ноября - 2 декабря 2026 г. (штормовой ветер на акваториях и опасное волнение моря)'],
      ['weather', 'Сильный ветер на акваториях и метель на побережье'],
      // #5106: «ураганный» — ветер, сам «ураган» и названная суша — нет.
      ['weather', 'Экстренное предупреждение на 2 января 2027 г. (ураганный ветер на акваториях)'],
      ['weather', 'Ветер ураганной силы на акваториях'],
      ['weather', 'Ураган на акваториях'],
      ['weather', 'Ураганный ветер на акваториях и побережье'],
      ['weather', 'Экстренное предупреждение (ураганный ветер на акваториях и опасное волнение моря)'],
      ['weather', 'Ураганный ветер на акваториях и горных перевалах'],
      ['weather', 'Экстренное предупреждение на 2 января 2027 г. (очень сильный ветер, ураганный ветер на акваториях)'],
      ['weather', 'Сильный ветер и ураганный ветер на акваториях'],
      ['weather', 'На акватории у побережья Елизовского округа ожидается сильный ветер'],
      ['weather', 'Сильный ветер на акваториях и побережье'],
      ['weather', 'Экстренное предупреждение на 30 ноября - 2 декабря 2026 г. (ураганный ветер на акваториях)'],
      ['weather', 'В районах 11220 (акватория у побережья Усть-Большерецкого округа) и 11250 (акватория у побережья Вилючинского городского округа) прогнозируется ветер…'],
      ['weather', 'Сильный ветер в районе Ключей'],
    ];
    for (const [type, title] of cases) {
      const { rows } = await pool.query<{ m: boolean }>(
        `SELECT ${MARINE_ALERT_SQL} AS m FROM (SELECT $1::text AS alert_type, $2::text AS title) ea`,
        [type, title],
      );
      expect(rows[0].m, title).toBe(isMarineAlert(type, title));
    }
  });

  it('закрытие парка накрывает место парка и место на его маршруте — не «рядом» и не город той же зоны (#2133)', async () => {
    const id = await insertAlert({
      type: 'park_closure',
      title: 'До 1 октября приостановлено посещение маршрутов в природных парках «Налычево» и «Южно-Камчатский»',
      zones: [],
      parks: ['nalychevo', 'yuzhno-kamchatsky'],
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(PARK_NAMED.id);
    expect(covered).toContain(ON_PARK_ROUTE.id);
    // «Рядом, загляните» в парке не лежит (§4.1).
    expect(covered).not.toContain(NEAR_PARK_ROUTE.id);
    // Та же зона avachinsky, но не парк: зона здесь не решает.
    expect(covered).not.toContain(CITY.id);
    // Ни один северный объект.
    expect(covered).not.toContain(SHIVELUCH.id);
  });

  // Открытие маршрута парка (слово владельца 10.12 «1», #4266): 10.12 открыт
  // маршрут «На Авачинский перевал и экструзию Верблюд», а перевал и Верблюд
  // стояли жёлтыми по сводке о закрытии от 20.11. Правило «место в парке» и
  // проход привязки — тем SQL, что красит места крон.
  describe('открытие маршрута парка снимает более раннее закрытие с мест маршрута (#4266)', () => {
    const q = async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params)) as unknown as { rows: T[] };
    const made: string[] = [];
    const ledger: Array<{ actorId?: string; details?: unknown }> = [];
    const record = async (e: { actorId?: string; details?: unknown }) => { ledger.push(e); };
    const ROUTE = 'К Таловским источникам (тест)';
    let openingId = '';

    afterAll(async () => {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [made]);
    });

    /** Закрытие парка «Налычево» `agoHours` часов назад; external_id задаёт, из ленты оно или ручное. */
    async function closure(agoHours: number, externalId: string, type = 'park_closure'): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                      created_at, expires_at, source_url, external_id)
         VALUES ($1, 2, 'Маршруты парка «Налычево» закрыты на межсезонье (тест 4266)', '', '{}', ARRAY['nalychevo'],
                 (NOW() AT TIME ZONE 'UTC') - ($2::float8 * INTERVAL '1 hour'),
                 (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day', 'https://example.test', $3)
         RETURNING id::text AS id`,
        [type, agoHours, externalId],
      );
      made.push(rows[0].id);
      return rows[0].id;
    }

    /** Открытие маршрута `agoHours` часов назад — как пишет классификатор: истёкшим, без мест. */
    async function opening(agoHours: number, route: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at,
                                      source_url, external_id)
         VALUES ('park_route_opening', 0, $1, $2, '{}',
                 (NOW() AT TIME ZONE 'UTC') - ($3::float8 * INTERVAL '1 hour'),
                 (NOW() AT TIME ZONE 'UTC') - ($3::float8 * INTERVAL '1 hour'),
                 'https://t.me/pravonarul/1', $4)
         RETURNING id::text AS id`,
        [parkRouteOpeningTitle([route]), `Природный парк «Налычево» открыл маршрут «${route}».`, agoHours,
          `t.me/pravonarul/${Math.random().toString(36).slice(2)}/route-opening`],
      );
      made.push(rows[0].id);
      return rows[0].id;
    }

    it('до привязки закрытие накрывает место маршрута; проход находит место по имени — и только его', async () => {
      const old = await closure(480, 'visitkamchatka/2026-11-20/t4266a');
      openingId = await opening(1, ROUTE);
      expect(await coveredBy(old)).toContain(ON_PARK_ROUTE.id);

      const res = await bindParkRouteOpenings(q, record);
      expect(res).toMatchObject({ bound: 1, bound_ids: [openingId], bound_places: [ON_PARK_ROUTE.id] });
      const { rows } = await pool.query<{ locations: string[] }>(
        `SELECT affected_locations::text[] AS locations FROM external_alerts WHERE id::text = $1`, [openingId],
      );
      expect(rows[0].locations).toEqual([ON_PARK_ROUTE.ark]);
      expect(ledger.at(-1)).toMatchObject({
        actorId: 'safety-ingest.bindParkRouteOpenings',
        details: { routes: [ROUTE], ark_ids: [ON_PARK_ROUTE.ark], places: [ON_PARK_ROUTE.id] },
      });
    });

    it('после привязки более раннее закрытие из ленты место маршрута не накрывает, остальной парк — накрывает', async () => {
      const old = await closure(480, 'kamtoday/t4266b');
      const covered = await coveredBy(old);
      expect(covered).not.toContain(ON_PARK_ROUTE.id);
      expect(covered).toContain(PARK_NAMED.id);
    });

    it('«статус парка не известен» из той же старой сводки место маршрута тоже не накрывает', async () => {
      const unknown = await closure(480, `park-unknown/test4266-${Math.random().toString(36).slice(2)}`, 'park_status_unknown');
      const covered = await coveredBy(unknown);
      expect(covered).not.toContain(ON_PARK_ROUTE.id);
      expect(covered).toContain(PARK_NAMED.id);
    });

    it('закрытие, опубликованное ПОСЛЕ открытия, накрывает место маршрута: новая сводка сильнее', async () => {
      const fresh = await closure(0.1, 'kamtoday/t4266c');
      expect(await coveredBy(fresh)).toContain(ON_PARK_ROUTE.id);
      // Старое закрытие, повторённое сводкой после открытия, — тоже.
      const repeated = await closure(480, 'kamtoday/t4266d');
      await pool.query(`UPDATE external_alerts SET last_published_at = (NOW() AT TIME ZONE 'UTC') WHERE id::text = $1`, [repeated]);
      expect(await coveredBy(repeated)).toContain(ON_PARK_ROUTE.id);
    });

    it('ручную запись администратора, строку чужой формы id и строку без id открытие из ленты не снимает', async () => {
      expect(await coveredBy(await closure(480, 'manual-4266'))).toContain(ON_PARK_ROUTE.id);
      expect(await coveredBy(await closure(480, 'park_closure-чужой-4266'))).toContain(ON_PARK_ROUTE.id);
      // Bugbot #4268: NULL ~ шаблон — NULL, и без COALESCE строка выпадала целиком.
      const noId = await closure(480, 'x');
      await pool.query(`UPDATE external_alerts SET external_id = NULL WHERE id::text = $1`, [noId]);
      const covered = await coveredBy(noId);
      expect(covered).toContain(ON_PARK_ROUTE.id);
      expect(covered).toContain(PARK_NAMED.id);
    });

    it('повторный проход привязанное не трогает; маршрут без названного места — назван в ответе, мест нет', async () => {
      const lonely = await opening(1, 'К Безымянной долине (тест)');
      const res = await bindParkRouteOpenings(q, record);
      expect(res).toMatchObject({ openings: 1, bound: 0, unmatched: ['К Безымянной долине (тест)'] });
      const { rows } = await pool.query<{ n: number }>(
        `SELECT cardinality(affected_locations)::int AS n FROM external_alerts WHERE id::text = $1`, [lonely],
      );
      expect(rows[0].n).toBe(0);
    });

    it('отклонённое администратором открытие правило больше не читает: закрытие снова накрывает место', async () => {
      const old = await closure(480, 'kamtoday/t4266e');
      expect(await coveredBy(old)).not.toContain(ON_PARK_ROUTE.id);
      expect(await rejectParkRouteOpening(q, openingId, record)).toBe(true);
      expect(await coveredBy(old)).toContain(ON_PARK_ROUTE.id);
      expect(ledger.at(-1)).toMatchObject({ actorId: 'admin.rejectParkRouteOpening', details: { ark_ids: [ON_PARK_ROUTE.ark] } });
      // Второй раз и чужую строку — не отклоняет.
      expect(await rejectParkRouteOpening(q, openingId, record)).toBe(false);
      expect(await rejectParkRouteOpening(q, old, record)).toBe(false);
    });
  });

  // Страница парка (#4566, слово владельца 25.12 «значит должен читать»):
  // 24.12 парк открыл зимний маршрут «Озеро Галямаки», страница маршрутов это
  // сказала, а место и маршрут стояли жёлтыми «статус парка не известен».
  describe('открытый по странице парка маршрут снимает «не знаю» с названного места и со своего маршрута (#4566)', () => {
    const q = async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params)) as unknown as { rows: T[] };
    const made: string[] = [];
    const TITLE = 'К Таловским источникам (тест 4566)';
    let approvedId = '';

    beforeAll(async () => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO park_approved_routes (park_slug, title, season, source_url, read_on, status, status_read_at)
         VALUES ('nalychevo', $1, 'winter', 'https://example.test/routes', CURRENT_DATE, 'open', NOW())
         RETURNING id::text AS id`, [TITLE],
      );
      approvedId = rows[0].id;
    });
    afterAll(async () => {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [made]);
      await pool.query(`DELETE FROM park_approved_routes WHERE id = $1::bigint`, [approvedId]);
    });

    /** Строка парка «Налычево» `agoHours` часов назад: закрытие, «не знаю» или сводка об открытии. */
    async function parkRow(type: string, externalId: string, agoHours = 480, title = 'Закрыты природные парки: «Налычево» (тест 4566)'): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                      created_at, expires_at, source_url, external_id)
         VALUES ($1, 2, $4, '', '{}', ARRAY['nalychevo'],
                 (NOW() AT TIME ZONE 'UTC') - ($2::float8 * INTERVAL '1 hour'),
                 (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day', 'https://example.test', $3)
         RETURNING id::text AS id`,
        [type, agoHours, externalId, title],
      );
      made.push(rows[0].id);
      return rows[0].id;
    }
    /** Сводка «открыта часть маршрутов» того же поста, что строка `sameAs`: время публикации одно. */
    async function partialOf(sameAs: string): Promise<string> {
      const id = await parkRow('park_reopening', `visitkamchatka/2026-12-24/o${Math.random().toString(36).slice(2)}`, 480,
        'Открыта часть маршрутов в природных парках: «Налычево»');
      await pool.query(
        `UPDATE external_alerts o SET created_at = c.created_at, last_published_at = c.last_published_at, expires_at = c.created_at
           FROM external_alerts c WHERE o.id::text = $1 AND c.id::text = $2`, [id, sameAs],
      );
      return id;
    }
    const setStatus = (status: string | null, ageHours: number) => pool.query(
      `UPDATE park_approved_routes SET status = $2, status_read_at = NOW() - ($3::float8 * INTERVAL '1 hour') WHERE id = $1::bigint`,
      [approvedId, status, ageHours],
    );
    const unknownId = () => `park-unknown/test4566-${Math.random().toString(36).slice(2)}`;

    it('пока связь с местами не записана, «не знаю» накрывает место; проход находит место по имени маршрута', async () => {
      const unknown = await parkRow('park_status_unknown', unknownId());
      expect(await coveredBy(unknown)).toContain(ON_PARK_ROUTE.id);

      const res = await bindApprovedRoutePlaces(q);
      expect(res.bound).toContain(`nalychevo · ${TITLE} → ${ON_PARK_ROUTE.id}`);
      const { rows } = await pool.query<{ arks: string[] }>(
        `SELECT place_ark_ids::text[] AS arks FROM park_approved_routes WHERE id = $1::bigint`, [approvedId],
      );
      expect(rows[0].arks).toEqual([ON_PARK_ROUTE.ark]);
      // Повтор ничего не меняет.
      expect((await bindApprovedRoutePlaces(q)).changed).toBe(0);

      const covered = await coveredBy(unknown);
      expect(covered).not.toContain(ON_PARK_ROUTE.id);
      expect(covered).toContain(PARK_NAMED.id);
    });

    it('статус «закрыт», устаревший или не прочитанный — место снова накрыто', async () => {
      const unknown = await parkRow('park_status_unknown', unknownId());
      await setStatus('closed', 0);
      expect(await coveredBy(unknown)).toContain(ON_PARK_ROUTE.id);
      await setStatus('open', 73);
      expect(await coveredBy(unknown)).toContain(ON_PARK_ROUTE.id);
      await pool.query(`UPDATE park_approved_routes SET status = NULL, status_read_at = NULL WHERE id = $1::bigint`, [approvedId]);
      expect(await coveredBy(unknown)).toContain(ON_PARK_ROUTE.id);
      await setStatus('open', 71);
      expect(await coveredBy(unknown)).not.toContain(ON_PARK_ROUTE.id);
      await setStatus('open', 0);
    });

    it('закрытие из ленты страница парка сама не снимает; снимает, когда тот же пост говорит «открыта часть маршрутов»', async () => {
      const closure = await parkRow('park_closure', 'visitkamchatka/2026-12-24/t4566a');
      expect(await coveredBy(closure)).toContain(ON_PARK_ROUTE.id);

      const partial = await partialOf(closure);
      const covered = await coveredBy(closure);
      expect(covered).not.toContain(ON_PARK_ROUTE.id);
      expect(covered).toContain(PARK_NAMED.id);

      // Сводку об открытии отклонил администратор — правило её больше не читает.
      await pool.query(`UPDATE external_alerts SET ended_by = 'admin' WHERE id::text = $1`, [partial]);
      expect(await coveredBy(closure)).toContain(ON_PARK_ROUTE.id);
    });

    it('закрытие новее сводки об открытии (циклон после неё) и ручная запись администратора остаются на месте', async () => {
      const closure = await parkRow('park_closure', 'kamtoday/t4566b');
      await partialOf(closure);
      expect(await coveredBy(closure)).not.toContain(ON_PARK_ROUTE.id);
      // То же закрытие повторено более поздней сводкой: открытие теперь старше.
      await pool.query(`UPDATE external_alerts SET last_published_at = (NOW() AT TIME ZONE 'UTC') WHERE id::text = $1`, [closure]);
      expect(await coveredBy(closure)).toContain(ON_PARK_ROUTE.id);

      const manual = await parkRow('park_closure', 'manual-4566');
      await partialOf(manual);
      expect(await coveredBy(manual)).toContain(ON_PARK_ROUTE.id);
    });

    it('закрытие двух парков одной строкой: сводка об открытии в другом парке место этого парка не открывает', async () => {
      const both = await parkRow('park_closure', 'visitkamchatka/2026-12-24/t4566c');
      await pool.query(`UPDATE external_alerts SET affected_parks = ARRAY['nalychevo', 'yuzhno-kamchatsky'] WHERE id::text = $1`, [both]);
      // «Открыта часть маршрутов» того же поста — только про Южно-Камчатский.
      const other = await partialOf(both);
      await pool.query(`UPDATE external_alerts SET affected_parks = ARRAY['yuzhno-kamchatsky'] WHERE id::text = $1`, [other]);
      expect(await coveredBy(both)).toContain(ON_PARK_ROUTE.id);
      // Та же сводка назвала и «Налычево» — место открытого маршрута снято.
      await pool.query(`UPDATE external_alerts SET affected_parks = ARRAY['yuzhno-kamchatsky', 'nalychevo'] WHERE id::text = $1`, [other]);
      const covered = await coveredBy(both);
      expect(covered).not.toContain(ON_PARK_ROUTE.id);
      expect(covered).toContain(PARK_NAMED.id);
    });

    it('открытый маршрут другого парка той же строки место-тёзку этого парка не освобождает (Bugbot #4570)', async () => {
      const both = await parkRow('park_status_unknown', unknownId(), 480, 'Статус парков не известен (тест 4566, два парка)');
      await pool.query(`UPDATE external_alerts SET affected_parks = ARRAY['nalychevo', 'yuzhno-kamchatsky'] WHERE id::text = $1`, [both]);
      await pool.query(`UPDATE park_approved_routes SET place_ark_ids = ARRAY[$2::uuid] WHERE id = $1::bigint`, [approvedId, ON_PARK_ROUTE.ark]);
      try {
        expect(await coveredBy(both)).not.toContain(ON_PARK_ROUTE.id);
        // Тот же открытый маршрут — но Южно-Камчатского парка: место лежит в «Налычево».
        await pool.query(`UPDATE park_approved_routes SET park_slug = 'yuzhno-kamchatsky' WHERE id = $1::bigint`, [approvedId]);
        expect(await coveredBy(both)).toContain(ON_PARK_ROUTE.id);
      } finally {
        await pool.query(`UPDATE park_approved_routes SET park_slug = 'nalychevo' WHERE id = $1::bigint`, [approvedId]);
      }
    });

    it('наш маршрут, сверенный с открытым маршрутом парка, «не знаю» не получает; с закрытым — получает', async () => {
      const title = 'Статус парка «Налычево» не известен (тест 4566, маршрут)';
      await parkRow('park_status_unknown', unknownId(), 480, title);
      const signalsQ: QueryFn = (sql, params) => pool.query(sql, params) as never;
      const titles = async () => (await collectRouteSignals(PARK_ROUTE_ID, { query: signalsQ, month: 12 })).alerts!.map((a) => a.title);
      expect(await titles()).toContain(title);

      await pool.query(
        `INSERT INTO park_approved_route_links (approved_route_id, route_id, checked_note)
         VALUES ($1::bigint, $2::uuid, 'тест 4566: тот же маршрут')`, [approvedId, PARK_ROUTE_ID],
      );
      expect(await titles()).not.toContain(title);
      await setStatus('closed', 0);
      expect(await titles()).toContain(title);
      await setStatus('open', 0);
    });
  });

  it('закрытие Южно-Камчатского доходит до Мутновского через маршрут с записанной территорией (разбор 03.11)', async () => {
    const MUT = { id: 'Вулкан Мутновский (тест)', ark: 'c0000000-0000-4000-8000-000000000031' };
    const GOR = { id: 'Вулкан Горелый (тест)', ark: 'c0000000-0000-4000-8000-000000000032' };
    for (const p of [MUT, GOR]) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, 52.45, 158.19, $2, 'volcano', 'southern', TRUE)`,
        [p.id, p.ark],
      );
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
    }
    // Путевых точек нет — только территория и имя места в названии.
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, park_name, zone, is_visible)
       VALUES ('d0000000-0000-4000-8000-000000000011', 'trekking', 'К подножию вулкана Мутновский (тест)', 'Южно-Камчатский', 'southern', TRUE)`,
    );
    const id = await insertAlert({
      type: 'park_closure',
      title: 'Приостановлено посещение маршрутов в природном парке «Южно-Камчатский»',
      zones: [],
      parks: ['yuzhno-kamchatsky'],
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(MUT.id);
    // Маршрута с его именем нет — парк его не красит.
    expect(covered).not.toContain(GOR.id);
    expect(covered).not.toContain(CITY.id);
    // Закрытие Налычево Мутновский не трогает.
    const other = await insertAlert({ type: 'park_closure', title: 'Налычево закрыт', zones: [], parks: ['nalychevo'] });
    expect(await coveredBy(other)).not.toContain(MUT.id);
  });

  it('закрытие Южно-Камчатского доходит до пещер Горелого: имя маршрута парка целиком в имени места (#2980)', async () => {
    const CAVES = { id: 'Лавовые пещеры вулкана Горелый (тест)', ark: 'c0000000-0000-4000-8000-000000000041' };
    const KURIL = { id: 'Курильская бухта острова Шумшу (тест)', ark: 'c0000000-0000-4000-8000-000000000042' };
    for (const p of [CAVES, KURIL]) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, 52.55, 158.03, $2, 'cave', 'southern', TRUE)`,
        [p.id, p.ark],
      );
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
    }
    // Путевых точек нет; у места лишнее слово «лавовые», которого нет в маршруте.
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, park_name, zone, is_visible)
       VALUES ('d0000000-0000-4000-8000-000000000041', 'trekking', 'Пещеры вулкана Горелый', 'Южно-Камчатский', 'southern', TRUE),
              ('d0000000-0000-4000-8000-000000000042', 'trekking', 'Курильское озеро', 'Южно-Камчатский', 'southern', TRUE)`,
    );
    const id = await insertAlert({
      type: 'park_closure',
      title: 'Закрыты туристские маршруты природного парка «Южно-Камчатский»',
      zones: [],
      parks: ['yuzhno-kamchatsky'],
    });
    const covered = await coveredBy(id);
    expect(covered).toContain(CAVES.id);
    // Одно значимое слово маршрута («курильское») место с ним не связывает.
    expect(covered).not.toContain(KURIL.id);
    expect(covered).not.toContain(CITY.id);
    // Закрытие Налычево пещеры не трогает.
    const other = await insertAlert({ type: 'park_closure', title: 'Налычево закрыт', zones: [], parks: ['nalychevo'] });
    expect(await coveredBy(other)).not.toContain(CAVES.id);
  });

  it('закрытие природного парка «Южно-Камчатский» не красит заказник у Курильского озера (#3335, 13.11)', async () => {
    // Прод 13.11: «Курильское озеро» красное по закрытию парка через маршрут
    // «Тайны Курильского озера» с территорией «Южно-Камчатский заказник
    // федерального значения» (1250). Корень «Южно-Камчат» один у обоих, а
    // закрытие называет парк. Слово владельца: «развести».
    // Имя другого озера заказника: маршрут «Курильское озеро» с территорией
    // парка заведён тестом #2980 выше и по имени (путь 4) связал бы место.
    const LAKE = { id: 'Ильинское озеро (тест 3335)', ark: 'c0000000-0000-4000-8000-000000000061' };
    const MUT = { id: 'Вулкан Мутновский (тест 3335)', ark: 'c0000000-0000-4000-8000-000000000062' };
    const ZAK_PLACE = { id: 'Южно-Камчатский заказник (тест 3335)', ark: 'c0000000-0000-4000-8000-000000000063' };
    const ZAK_ROUTE = 'd0000000-0000-4000-8000-000000000061';
    const PARK_ROUTE = 'd0000000-0000-4000-8000-000000000062';
    const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
    for (const p of [LAKE, MUT, ZAK_PLACE]) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, 51.45, 157.09, $2, 'lake', 'southern', TRUE)`,
        [p.id, p.ark],
      );
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
    }
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, park_name, zone, is_visible) VALUES
         ($1, 'trekking', 'Тайны Ильинского озера (тест 3335)', 'Южно-Камчатский заказник федерального значения', 'southern', TRUE),
         ($2, 'trekking', 'Восхождение на Мутновский (тест 3335)', 'Южно-Камчатский', 'southern', TRUE)`,
      [ZAK_ROUTE, PARK_ROUTE],
    );
    await pool.query(
      `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES
         ($1, $3, 0, 'waypoint'), ($2, $4, 0, 'waypoint')`,
      [ZAK_ROUTE, PARK_ROUTE, LAKE.id, MUT.id],
    );
    const TITLE = 'Природный парк «Налычево» и «Южно-Камчатский», «Быстринский» — маршруты закрыты (тест 3335)';
    const id = await insertAlert({ type: 'park_closure', title: TITLE, zones: [], parks: ['nalychevo', 'yuzhno-kamchatsky', 'bystrinskiy'] });
    const covered = await coveredBy(id);
    // Место парка — красится, как и раньше.
    expect(covered).toContain(MUT.id);
    // Место заказника — нет: ни через маршрут заказника, ни по своему имени.
    expect(covered).not.toContain(LAKE.id);
    expect(covered).not.toContain(ZAK_PLACE.id);
    // Маршрут — тем же правилом: заказника нет, парка есть.
    const routeTitles = async (routeId: string) => {
      const sig = await collectRouteSignals(routeId, { query: q, month: 11 });
      expect(sig.alerts, 'запрос предупреждений маршрута не выполнился').not.toBeNull();
      return sig.alerts!.map((a) => a.title);
    };
    expect(await routeTitles(ZAK_ROUTE)).not.toContain(TITLE);
    expect(await routeTitles(PARK_ROUTE)).toContain(TITLE);
  });

  it('закрытие Налычево доходит до места внутри контура и до маршрута через него — по связи 1407, не по имени (08.11)', async () => {
    // Корякская сопка 08.11: внутри контура парка (1248), маршруты к ней без
    // записанного парка, имя парка не называет — пять прежних путей молчат.
    // Состояние прода 08.11: маршрута парка с именем вулкана ещё не было. Карточка
    // «На Конические дайки Корякского вулкана» (1621) нашла бы сопку путём 4, по
    // названию, и сцена перестала бы судить связь 1407.
    await pool.query(`DELETE FROM kamchatka_routes WHERE dedupe_key = 'park-passport:konicheskie-dajki'`);
    const KORYAK = { id: 'Корякская сопка (тест 1407)', ark: 'c0000000-0000-4000-8000-000000000051' };
    const OUTSIDE = { id: 'Сопка вне контура (тест 1407)', ark: 'c0000000-0000-4000-8000-000000000052' };
    const THROUGH = 'd0000000-0000-4000-8000-000000000051';
    const NEARBY = 'd0000000-0000-4000-8000-000000000052';
    const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
    const routeAlerts = async (routeId: string) => {
      const s = await collectRouteSignals(routeId, { query: q, month: 11 });
      expect(s.alerts, 'запрос предупреждений маршрута не выполнился').not.toBeNull();
      return s.alerts!.map((a) => a.title);
    };
    for (const p of [KORYAK, OUTSIDE]) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, 53.32, 158.71, $2, 'volcano', 'avachinsky', TRUE)`,
        [p.id, p.ark],
      );
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
    }
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, park_name, zone, is_visible) VALUES
         ($1, 'trekking', 'Восхождение на сопку (тест 1407)', NULL, 'avachinsky', TRUE),
         ($2, 'trekking', 'Тропа мимо сопки (тест 1407)', NULL, 'avachinsky', TRUE)`,
      [THROUGH, NEARBY],
    );
    await pool.query(
      `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES
         ($1, $3, 0, 'waypoint'),
         ($2, $3, 0, 'nearby')`,
      [THROUGH, NEARBY, KORYAK.id],
    );
    const TITLE = 'Закрыты туристические маршруты природного парка «Налычево» (тест 1407)';
    const id = await insertAlert({ type: 'park_closure', title: TITLE, zones: [], parks: ['nalychevo'] });
    try {
      // Без связи сопку не находит ни один путь — ровно состояние прода 08.11.
      expect(await coveredBy(id)).not.toContain(KORYAK.id);
      expect(await routeAlerts(THROUGH)).not.toContain(TITLE);

      await pool.query(
        `INSERT INTO place_park_links (place_id, park_slug, reason)
         VALUES ($1, 'nalychevo', 'тест: точка в контуре парка')`,
        [KORYAK.id],
      );
      const covered = await coveredBy(id);
      expect(covered).toContain(KORYAK.id);
      expect(covered).not.toContain(OUTSIDE.id);
      expect(covered).not.toContain(CITY.id);
      // Маршрут, который через сопку идёт, закрыт; «рядом, загляните» — нет (§4.1).
      expect(await routeAlerts(THROUGH)).toContain(TITLE);
      expect(await routeAlerts(NEARBY)).not.toContain(TITLE);
      // Связь — с Налычево: закрытие другого парка сопку не трогает.
      const other = await insertAlert({ type: 'park_closure', title: 'Южно-Камчатский закрыт (тест 1407)', zones: [], parks: ['yuzhno-kamchatsky'] });
      expect(await coveredBy(other)).not.toContain(KORYAK.id);
      await pool.query(`DELETE FROM external_alerts WHERE id::text = $1`, [other]);

      // Таблица 1407 держит связку сама: парк — из справочника, причина — словами.
      await expect(pool.query(
        `INSERT INTO place_park_links (place_id, park_slug, reason) VALUES ($1, 'no-such-park', 'тест')`, [OUTSIDE.id],
      )).rejects.toMatchObject({ code: '23503' });
      await expect(pool.query(
        `INSERT INTO place_park_links (place_id, park_slug, reason) VALUES ($1, 'nalychevo', '  ')`, [OUTSIDE.id],
      )).rejects.toMatchObject({ code: '23514' });
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = $1`, [id]);
      await pool.query(`DELETE FROM place_park_links WHERE place_id = ANY($1::text[])`, [[KORYAK.id, OUTSIDE.id]]);
      await pool.query(`DELETE FROM route_waypoints WHERE route_id = ANY($1::uuid[])`, [[THROUGH, NEARBY]]);
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = ANY($1::uuid[])`, [[THROUGH, NEARBY]]);
      await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [[KORYAK.ark, OUTSIDE.ark]]);
      await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [[KORYAK.id, OUTSIDE.id]]);
    }
  }, 20_000); // пересчёт статуса по всем местам и оценка маршрута: 2,4 с на локальном PostgreSQL, на CI под нагрузкой больше 5 (PR #4261), как у сцены #2980 ниже

  it('1442: закрытие «Южно-Камчатского» доходит до Ксудача, Ходутки, Асачи и Желтовской сопки — по словам парка, не по контуру (#3333)', async () => {
    // Прод 13–14.11: парк закрыл маршруты, а Ксудач и Ходутка стояли зелёными —
    // контур OSM 21624150 покрывает только северный кластер парка. Миграция
    // 1442 пишет связь пяти мест по источнику. Номера мест — с прода.
    const KSUDACH = '6e3a46a9-104d-4181-958a-2a47698f2982';
    const NAMED = [
      { id: KSUDACH, name: 'Вулкан Ксудач', ark: 'c1442000-0000-4000-8000-000000000061' },
      { id: 'a1b2c3d4-e5f6-7890-abcd-ef0123456789', name: 'Вулкан Ходутка', ark: 'c1442000-0000-4000-8000-000000000062' },
      { id: '24ee4667-c6e0-4aa0-b3f8-27073e00822f', name: 'Ходуткинские горячие источники', ark: 'c1442000-0000-4000-8000-000000000063' },
      { id: 'ce3db5c5-69c8-41b9-8a95-8b088ac2230e', name: 'Асача', ark: 'c1442000-0000-4000-8000-000000000064' },
      { id: '00a71c01-6a76-4227-91ba-c62ec50aefc1', name: 'Желтовская Сопка', ark: 'c1442000-0000-4000-8000-000000000065' },
    ];
    // Источник эту точку не называет: связи быть не должно («не установлено»).
    const VIEWPOINT = { id: '94220a7c-c4bb-4b16-8147-430b5e770617', name: 'Северная видовка на Ксудач', ark: 'c1442000-0000-4000-8000-000000000066' };
    const all = [...NAMED, VIEWPOINT];
    const MIGRATION = readFileSync(join(process.cwd(), 'migrations/1442_yuzhno_kamchatsky_southern_cluster_links.sql'), 'utf-8');
    for (const p of all) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $2, 51.81, 157.53, $3, 'volcano', 'southern', TRUE)`,
        [p.id, p.name, p.ark],
      );
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
    }
    const TITLE = 'Природный парк «Южно-Камчатский» — маршруты закрыты (тест 1442)';
    const id = await insertAlert({ type: 'park_closure', title: TITLE, zones: [], parks: ['yuzhno-kamchatsky'] });
    try {
      // До миграции — состояние прода: закрытие парка этих мест не касается.
      const before = await coveredBy(id);
      for (const p of NAMED) expect(before, p.name).not.toContain(p.name);

      await pool.query(MIGRATION);
      const covered = await coveredBy(id);
      for (const p of NAMED) expect(covered, p.name).toContain(p.name);
      expect(covered).not.toContain(VIEWPOINT.name);
      expect(covered).not.toContain(CITY.id);

      // Причина каждой связи называет источник и миграцию — не «по расстоянию».
      const { rows } = await pool.query<{ place_id: string; reason: string }>(
        `SELECT place_id, reason FROM place_park_links
          WHERE park_slug = 'yuzhno-kamchatsky' AND place_id = ANY($1::text[])`,
        [all.map((p) => p.id)],
      );
      expect(rows.map((r) => r.place_id).sort()).toEqual(NAMED.map((p) => p.id).sort());
      for (const r of rows) {
        expect(r.reason).toMatch(/сайт[а-я]* парка|справочник краевого Минприроды/);
        expect(r.reason).toMatch(/проба (871|1028)/);
        expect(r.reason).toMatch(/миграция 1442$/);
      }

      // Связь — с «Южно-Камчатским»: закрытие другого парка Ксудач не трогает.
      const other = await insertAlert({ type: 'park_closure', title: 'Налычево закрыт (тест 1442)', zones: [], parks: ['nalychevo'] });
      expect(await coveredBy(other)).not.toContain('Вулкан Ксудач');
      await pool.query(`DELETE FROM external_alerts WHERE id::text = $1`, [other]);

      // Повтор ничего не меняет.
      await pool.query(MIGRATION);
      const again = await pool.query(
        `SELECT 1 FROM place_park_links WHERE park_slug = 'yuzhno-kamchatsky' AND place_id = ANY($1::text[])`,
        [all.map((p) => p.id)],
      );
      expect(again.rowCount).toBe(NAMED.length);
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = $1`, [id]);
      await pool.query(`DELETE FROM place_park_links WHERE place_id = ANY($1::text[])`, [all.map((p) => p.id)]);
      await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [all.map((p) => p.ark)]);
      await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [all.map((p) => p.id)]);
    }
  });

  it('1544: запрет «Вулкан Ключевской: не приближаться» доходит до «Ключевской группы вулканов» и до вулкана Камень; группа получает ветер севера, а не юга (#4145)', async () => {
    // Прод 05.12 (MCP): группа и Камень стояли без запрета Ключевского, а у
    // группы ветер был «юг края». Номера мест — с прода, как у 1442.
    const MIGRATION = readFileSync(join(process.cwd(), 'migrations/1544_klyuchevskaya_group_and_kamen_ban_links.sql'), 'utf-8');
    const mk = (id: string, name: string, n: number, lat: number, lng: number, zone: string) =>
      ({ id, name, ark: `c1544000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`, lat, lng, zone });
    const KLYU = mk('54b106de-d81a-42af-9a41-32ee49604309', 'Вулкан Ключевская сопка', 1, 56.0564, 160.6423, 'northern');
    const BEZ = mk('cdc84f9a-86fc-44e3-95a3-47cea76e63e3', 'Вулкан Безымянный', 2, 55.9707, 160.5950, 'northern');
    // Вторая запись того же вулкана: какая из двух видима на проде, неизвестно.
    const BEZ_DUP = mk('86431378-7709-4c8b-8d92-dab24dc1daaf', 'Безымянный', 3, 55.9726, 160.5953, 'northern');
    const KAMEN = mk('dec9e9ec-dbe2-46d0-aed3-6d9797af2b52', 'Камень', 4, 56.0182, 160.5964, 'northern');
    // Контроль: вулкан той же группы без записанного запрета — привязки нет.
    const TOLB = mk('f59475f4-8295-4f38-a62c-e0c51337eac6', 'Вулкан Толбачик', 5, 55.818, 160.39, 'northern');
    // Группа как на проде: южная широта (заглушка Петропавловска) и чужая зона.
    const GROUP = mk('6f685f53-a464-404c-94e3-4f64baa093be', 'Ключевская группа вулканов', 6, 53.0444, 158.65, 'avachinsky');
    const all = [KLYU, BEZ, BEZ_DUP, KAMEN, TOLB, GROUP];
    for (const p of all) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $2, $3, $4, $5, 'volcano', $6, TRUE)`,
        [p.id, p.name, p.lat, p.lng, p.ark, p.zone],
      );
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
    }
    const ban = (v: { ark: string }, volcanoName: string) => insertAlert({
      type: 'volcanic_eruption', title: `${volcanoName}: не приближаться (тест 1544)`, zones: ['northern'],
      volcanoName, volcanoArk: v.ark, volcanoScope: 'named',
    });
    const ids: string[] = [];
    try {
      const klyuBan = await ban(KLYU, 'Вулкан Ключевской'); ids.push(klyuBan);
      const bezBan = await ban(BEZ, 'Вулкан Безымянный'); ids.push(bezBan);
      const bezDupBan = await ban(BEZ_DUP, 'Вулкан Безымянный'); ids.push(bezDupBan);
      const tolbBan = await ban(TOLB, 'Вулкан Толбачик'); ids.push(tolbBan);
      const north = await insertAlert({
        type: 'weather', title: 'Ветер, Росгидромет, север края (тест 1544)', zones: ['northern', KRAI_KORYAK_ZONE],
      });
      ids.push(north);
      const south = await insertAlert({
        type: 'weather', title: 'Ветер, Росгидромет, юг края (тест 1544)', zones: ['krai_south'],
      });
      ids.push(south);

      // До миграции — состояние прода: запрета у группы и Камня нет, ветер — юг.
      expect(await coveredBy(klyuBan)).toContain(KLYU.name);
      expect(await coveredBy(klyuBan)).not.toContain(GROUP.name);
      expect(await coveredBy(klyuBan)).not.toContain(KAMEN.name);
      expect(await coveredBy(north)).not.toContain(GROUP.name);
      expect(await coveredBy(south)).toContain(GROUP.name);

      await pool.query(MIGRATION);

      // Ключевской: сам вулкан, группа и Камень — да; Безымянный, Толбачик — нет.
      const klyu = await coveredBy(klyuBan);
      expect(klyu).toContain(KLYU.name);
      expect(klyu).toContain(GROUP.name);
      expect(klyu).toContain(KAMEN.name);
      expect(klyu).not.toContain(BEZ.name);
      expect(klyu).not.toContain(TOLB.name);

      // Безымянный: группа — да, по любой из двух записей вулкана; Камень и
      // Ключевская сопка — нет (Камень привязан только к Ключевской).
      for (const id of [bezBan, bezDupBan]) {
        const c = await coveredBy(id);
        expect(c).toContain(GROUP.name);
        expect(c).not.toContain(KAMEN.name);
        expect(c).not.toContain(KLYU.name);
      }

      // Толбачик — запрета в репозитории нет, привязки нет: группу не красит.
      const tolb = await coveredBy(tolbBan);
      expect(tolb).toContain(TOLB.name);
      expect(tolb).not.toContain(GROUP.name);
      expect(tolb).not.toContain(KAMEN.name);

      // Ветер: север — группа получает, юг — больше нет.
      expect(await coveredBy(north)).toContain(GROUP.name);
      expect(await coveredBy(south)).not.toContain(GROUP.name);
      const g = (await pool.query<{ zone: string; lat: string; lng: string }>(
        `SELECT zone, lat::text AS lat, lng::text AS lng FROM places WHERE id = $1`, [GROUP.id],
      )).rows[0]!;
      expect(g.zone).toBe('northern');
      // Центр группы из 660: numeric(10,8)/numeric(11,8), без потери цифр.
      expect(Number(g.lat)).toBe(56.0566);
      expect(Number(g.lng)).toBe(160.6439);

      // Причина каждой связи названа словами и ссылается на issue.
      const { rows } = await pool.query<{ place_id: string; volcano_place_id: string; reason: string }>(
        `SELECT place_id, volcano_place_id, reason FROM place_volcano_links WHERE place_id = ANY($1::text[])`,
        [[GROUP.id, KAMEN.id]],
      );
      expect(rows.map((r) => `${r.place_id}>${r.volcano_place_id}`).sort()).toEqual([
        `${GROUP.id}>${KLYU.id}`, `${GROUP.id}>${BEZ.id}`, `${GROUP.id}>${BEZ_DUP.id}`, `${KAMEN.id}>${KLYU.id}`,
      ].sort());
      for (const r of rows) expect(r.reason).toMatch(/#4145$/);

      // Повтор ничего не меняет.
      await pool.query(MIGRATION);
      const again = await pool.query(`SELECT 1 FROM place_volcano_links WHERE place_id = ANY($1::text[])`, [[GROUP.id, KAMEN.id]]);
      expect(again.rowCount).toBe(4);
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [ids]);
      await pool.query(`DELETE FROM place_volcano_links WHERE place_id = ANY($1::text[])`, [[GROUP.id, KAMEN.id]]);
      await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [all.map((p) => p.ark)]);
      await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [all.map((p) => p.id)]);
    }
  });

  it('1393: записанная тревога 02.11 «на всех территориях природных парков» получает парки и красит Налычево (#2980)', async () => {
    const TITLE = 'Закрытие маршрутов «Вулканы Камчатки» сообщают о закрытии туристических маршрутов на всех территориях природных парков на период межсезонья';
    // Как её записал прежний классификатор: без парков и без зон.
    const live = await insertAlert({ type: 'info', title: TITLE, zones: [], parks: null });
    const reopened = await insertAlert({
      type: 'info', title: 'Маршруты «Вулканы Камчатки»: возобновлено посещение на всех территориях природных парков', zones: [], parks: null,
    });
    const expired = (await pool.query<{ id: string }>(
      `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, source_url, external_id)
       VALUES ('info', 2, $1, $2, '{}', NOW() - INTERVAL '10 days', NOW() - INTERVAL '1 day', 'https://example.test', 'expired-1393')
       RETURNING id::text AS id`,
      [TITLE, TITLE],
    )).rows[0]!.id;
    expect(await coveredBy(live)).not.toContain(PARK_NAMED.id);

    const sql = readFileSync(join(process.cwd(), 'migrations', '1393_park_closure_all_natural_parks_backfill.sql'), 'utf8');
    await pool.query(sql);
    await pool.query(sql); // повтор — без изменений

    expect(await coveredBy(live)).toContain(PARK_NAMED.id);
    expect(await coveredBy(live)).not.toContain(CITY.id);
    const parksOf = async (id: string) =>
      (await pool.query<{ alert_type: string; affected_parks: string[] | null }>(
        `SELECT alert_type, affected_parks FROM external_alerts WHERE id::text = $1`, [id],
      )).rows[0];
    expect(await parksOf(live)).toEqual({
      alert_type: 'park_closure',
      affected_parks: ['nalychevo', 'yuzhno-kamchatsky', 'bystrinskiy', 'klyuchevskoy', 'vilyuchinsky'],
    });
    // Открытие и вышедшая из ленты тревога не тронуты.
    expect(await parksOf(reopened)).toEqual({ alert_type: 'info', affected_parks: null });
    expect(await parksOf(expired)).toEqual({ alert_type: 'info', affected_parks: null });
  });

  it('сезонное закрытие, записанное до правила 06.11, держится 21 сутки от публикации (проход приёма)', async () => {
    const TITLE = 'Закрытие маршрутов «Вулканы Камчатки» сообщают о закрытии туристических маршрутов на всех территориях природных парков на период межсезонья';
    const PARKS = ['nalychevo', 'yuzhno-kamchatsky', 'bystrinskiy', 'klyuchevskoy', 'vilyuchinsky'];
    // created_at и expires_at — стенным UTC, как пишет приём (#2495).
    const row = async (opts: { externalId: string; title: string; description?: string; sourceUrl?: string; ageDays: number; leftHours: number }) =>
      (await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                      created_at, expires_at, source_url, external_id)
         VALUES ('park_closure', 2, $1, $6, '{}', $2,
                 (NOW() AT TIME ZONE 'UTC') - make_interval(days => $3::int),
                 (NOW() AT TIME ZONE 'UTC') + make_interval(hours => $4::int),
                 $7, $5)
         RETURNING id::text AS id`,
        [opts.title, PARKS, opts.ageDays, opts.leftHours, opts.externalId, opts.description ?? '', opts.sourceUrl ?? 'https://example.test'],
      )).rows[0]!.id;

    // Сводка 02.11 из ленты: 4 дня назад, по прежнему сроку осталось 3 дня.
    const seasonal = await row({ externalId: 'visitkamchatka/2026-11-02/thold1', title: TITLE, ageDays: 4, leftHours: 72 });
    // То же закрытие, внесённое руками: срок ставит человек — не трогаем.
    const manual = await row({ externalId: 'manual-zakrytie-parkov', title: TITLE, ageDays: 4, leftHours: 72 });
    // Ручная со ссылкой на пост в MAX: alertOrigin узнал бы её лентой MAX по адресу.
    const manualMax = await row({ externalId: 'manual-zakrytie-parkov-max', title: TITLE, sourceUrl: 'https://max.ru/mchs41/AZ123', ageDays: 4, leftHours: 72 });
    // id, заданный администратором в форме канала: не форма классификатора.
    const foreign = await row({ externalId: 't.me/minturkam/555', title: TITLE, ageDays: 4, leftHours: 72 });
    // Описание обрезано до 800: дата открытия могла остаться за краем.
    const clipped = await row({ externalId: 'vk_mchs/2026-11-04/tclip1', title: TITLE, description: 'а'.repeat(800), ageDays: 2, leftHours: 72 });
    // Оперативное закрытие без даты (циклон) — правило не меняется.
    const cyclone = await row({ externalId: 'max_mchs/2026-11-05/thold2', title: 'Приостановлено посещение маршрутов в природном парке «Налычево» из-за циклона', ageDays: 1, leftHours: 24 });
    // Уже истёкшее сезонное — не воскрешаем: так же выглядит снятое админом.
    const gone = await row({ externalId: 'visitkamchatka/2026-10-10/thold3', title: TITLE, ageDays: 20, leftHours: -1 });
    // Снятое админом МЕЖДУ чтением и записью прохода — тоже не воскресает.
    const raced = await row({ externalId: 'visitkamchatka/2026-11-03/thold4', title: TITLE, ageDays: 3, leftHours: 96 });

    const termDays = async (id: string) =>
      Number((await pool.query<{ d: string }>(
        `SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) / 86400 AS d FROM external_alerts WHERE id::text = $1`, [id],
      )).rows[0]!.d);
    const untouched = [manual, manualMax, foreign, clipped, cyclone, gone];
    const before = new Map<string, number>();
    for (const id of untouched) before.set(id, await termDays(id));

    let reads = 0;
    const query = async <T,>(sql: string, params: unknown[]) => {
      const r = await pool.query(sql, params);
      // Сразу после чтения — админский DELETE /api/admin/external-alerts/[id].
      if (reads++ === 0) await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC') WHERE id::text = $1`, [raced]);
      return r as unknown as { rows: T[] };
    };
    const events: Array<{ entityId: string | null; details?: Record<string, unknown> }> = [];
    const record = async (e: { entityId: string | null; details?: Record<string, unknown> }) => { events.push(e); };

    const first = await holdParkClosures(query, record);
    expect(first.extended).toBe(1);
    expect(first.extended_ids).toEqual([seasonal]);
    // Счёт пропусков видит и строки соседних тестов этого файла — судим не
    // его, а сроки своих строк ниже; здесь — что каждая причина сработала.
    expect(first.skipped.manual).toBeGreaterThanOrEqual(2);
    expect(first.skipped.foreign_id).toBeGreaterThanOrEqual(1);
    expect(first.skipped.clipped).toBeGreaterThanOrEqual(1);
    expect(await termDays(seasonal)).toBeCloseTo(PARK_CLOSURE_HOLD_HOURS / 24, 3);
    for (const id of untouched) expect(await termDays(id), id).toBeCloseTo(before.get(id)!, 6);
    const racedLive = (await pool.query<{ live: boolean }>(
      `SELECT expires_at > (NOW() AT TIME ZONE 'UTC') AS live FROM external_alerts WHERE id::text = $1`, [raced],
    )).rows[0]!.live;
    expect(racedLive).toBe(false);
    // Продление названо в журнале решений: прежний и новый срок.
    expect(events).toHaveLength(1);
    expect(events[0].entityId).toBe(seasonal);
    expect(events[0].details).toHaveProperty('prior_expires_at');
    // Повтор ничего не меняет: продлевать уже нечего.
    expect((await holdParkClosures((sql, params) => pool.query(sql, params), record)).extended).toBe(0);

    // И главное: после прежнего срока тревога всё ещё красит место парка.
    expect(await coveredBy(seasonal)).toContain(PARK_NAMED.id);
    await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [[seasonal, raced, ...untouched]]);
  });

  it('звонок о закрытии парка глушится только закрытием тех же парков (push, 06.11)', async () => {
    const pushed = (await pool.query<{ id: string }>(
      `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                    created_at, expires_at, source_url, external_id, push_sent_at)
       VALUES ('park_closure', 2, 'Парк «Ключевской»: маршруты закрыты на зимний сезон', '', '{}', ARRAY['klyuchevskoy'],
               (NOW() AT TIME ZONE 'UTC') - INTERVAL '6 days', (NOW() AT TIME ZONE 'UTC') + INTERVAL '15 days',
               'https://example.test', 'visitkamchatka/2026-10-31/tpush1', NOW())
       RETURNING id::text AS id`,
    )).rows[0]!.id;
    const same = async (parks: string[] | null) =>
      (await pool.query<{ id: string }>(
        `SELECT id::text AS id FROM external_alerts
          WHERE alert_type = 'park_closure' AND push_sent_at IS NOT NULL
            AND expires_at > (NOW() AT TIME ZONE 'UTC') AND ${sameParksSql('$1')}`,
        [parks],
      )).rows.map((r) => r.id);
    // Закрыли Налычево — звонок должен уйти, хотя о Ключевском уже звонили.
    expect(await same(sameParksParam({ alert_type: 'park_closure', affected_parks: ['nalychevo'] }))).not.toContain(pushed);
    // Повтор о Ключевском — тот же звонок, глушится.
    expect(await same(sameParksParam({ alert_type: 'park_closure', affected_parks: ['klyuchevskoy'] }))).toContain(pushed);
    // Прочие роды правила парков не знают — как раньше.
    expect(await same(sameParksParam({ alert_type: 'flood', affected_parks: null }))).toContain(pushed);
    await pool.query(`DELETE FROM external_alerts WHERE id::text = $1`, [pushed]);
  });

  it('закрытие без названного парка не красит никого — «не установлено» ≠ «везде»', async () => {
    const id = await insertAlert({ type: 'park_closure', title: 'Маршруты закрыты', zones: ['avachinsky'], parks: null });
    expect(await coveredBy(id)).toEqual([]);
  });

  it('Южно-Камчатский заведён миграцией 1124 с корнем для тревог; страницей стал в 1250', async () => {
    // 1124 завела запись выключенной — только ради тревог о закрытии, а тревоги
    // `is_active` не смотрят. 1250 (14.10) включила страницу кластера
    // национального парка «Вулканы Камчатки»; корень поиска остался прежним.
    const { rows } = await pool.query<{ is_active: boolean; search_term: string }>(
      `SELECT is_active, search_term FROM parks WHERE slug = 'yuzhno-kamchatsky'`,
    );
    expect(rows).toEqual([{ is_active: true, search_term: 'Южно-Камчат' }]);
  });

  it('карточка маршрута парка видит закрытие тем же правилом (collect-signals, #2133)', async () => {
    const title = 'Закрыты маршруты природного парка «Налычево» (тест маршрута)';
    await insertAlert({ type: 'park_closure', title, zones: [], parks: ['nalychevo'] });
    const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
    const signals = await collectRouteSignals(PARK_ROUTE_ID, { query: q, month: 10 });
    expect(signals.alerts, 'запрос предупреждений маршрута не выполнился').not.toBeNull();
    expect(signals.alerts!.map((a) => a.title)).toContain(title);
    expect(signals.alerts!.find((a) => a.title === title)?.type).toBe('park_closure');
  });

  /**
   * У маршрута два id (#3302, 12.11). Карточка зовёт вердикт по id из своего
   * адреса — id представления, COALESCE(ark_id, id), — а путевые точки и
   * тревоги живут на kamchatka_routes.id. Пока сборщик искал строку только по
   * `id`, маршрут с заполненным ark_id получал «не знаем» на каждый день: ни
   * закрытие парка, ни закрытая точка до карточки не доходили.
   */
  it('карточка зовёт вердикт по id из адреса (ark_id): сигналы те же, что по id строки (#3302)', async () => {
    const ROW = 'd0000000-0000-4000-8000-0000000000a1';
    const CARD = 'd0000000-0000-4000-8000-0000000000a2';
    const title = 'Закрыты маршруты природного парка «Налычево» (тест двух id)';
    const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
    await pool.query(
      `INSERT INTO kamchatka_routes (id, ark_id, category, title, park_name, zone, is_visible)
       VALUES ($1, $2, 'trekking', 'Тропа с двумя id (тест)', 'Природный парк "Налычево"', 'avachinsky', TRUE)`,
      [ROW, CARD],
    );
    try {
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1, $2, 0, 'waypoint')`,
        [ROW, ON_PARK_ROUTE.id],
      );
      await pool.query(
        `UPDATE location_real_time_status SET is_open = FALSE, alert_message = 'кордон закрыт (тест двух id)'
          WHERE agent_route_id = $1`,
        [ON_PARK_ROUTE.ark],
      );
      await insertAlert({ type: 'park_closure', title, zones: [], parks: ['nalychevo'] });

      const byCard = await collectRouteSignals(CARD, { query: q, month: 10 });
      const byRow = await collectRouteSignals(ROW, { query: q, month: 10 });

      expect(byCard.alerts, 'по id карточки предупреждения не прочитаны').not.toBeNull();
      expect(byCard.alerts!.map((a) => a.title)).toContain(title);
      expect(byCard.volcanoes, 'по id карточки путевые точки не найдены — мерить вулканы не от чего').not.toBeNull();
      expect(byCard.closures).toEqual([{ place: ON_PARK_ROUTE.id, reason: 'кордон закрыт (тест двух id)' }]);
      expect(byCard).toEqual(byRow);

      // Чужой id — маршрута нет: «не знаем», а не «чисто».
      const none = await collectRouteSignals('d0000000-0000-4000-8000-0000000000ff', { query: q, month: 10 });
      expect(none).toEqual({ alerts: null, volcanoes: null, inSeason: null, weather: null, closures: null });
    } finally {
      // Мир файла общий: маршрут и закрытие точки дальше не нужны никому.
      await pool.query(
        `UPDATE location_real_time_status SET is_open = TRUE, alert_message = NULL WHERE agent_route_id = $1`,
        [ON_PARK_ROUTE.ark],
      );
      await pool.query(`DELETE FROM route_waypoints WHERE route_id = $1`, [ROW]);
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = $1`, [ROW]);
    }
  });

  /**
   * Страж о маршруте без записи места (#3302, 12.11). «Вилючинский водопад»
   * на проде: маршрут парка опубликован, места с таким названием нет —
   * `get_guardian_context` отвечал `found: false` и ни слова о сегодняшнем
   * дне. Здесь весь путь исполняется на настоящей базе: поиск маршрута по
   * названию (с id строки и slug), сбор сигналов по этому id и закрытие парка,
   * которое находит маршрут по park_name тем же предикатом, что у мест.
   */
  it('страж: маршрут парка без записи места получает «Не сегодня» по закрытию парка (#3302)', async () => {
    const title = 'Закрыты маршруты природного парка «Налычево» (тест стража)';
    await insertAlert({ type: 'park_closure', title, zones: [], parks: ['nalychevo'] });

    const d = await getGuardianContextDetailed('Тропа к Таловским источникам');
    expect(d.found, 'места с таким названием в мире теста нет').toBe(false);
    expect(d.places).toEqual([]);
    expect(d.routes).toHaveLength(1);
    const route = d.routes[0]!;
    expect(route).toMatchObject({
      id: PARK_ROUTE_ID, title: 'Тропа к Таловским источникам (тест)', today: 'no', code: 'alert_ban',
      unknown: [], park_name: 'Природный парк "Налычево"',
    });
    expect(route.alerts, 'предупреждения маршрута не прочитаны').not.toBeNull();
    expect(route.alerts).toContain(title);
    // Адрес — по slug, который база выдала маршруту при записи (триггер 1237),
    // тот же, что у ссылки на карточке.
    const { rows: [row] } = await pool.query<{ slug: string | null }>(
      `SELECT slug FROM kamchatka_routes WHERE id = $1`, [PARK_ROUTE_ID],
    );
    expect(row?.slug, 'slug маршруту теста не выдан').toBeTruthy();
    expect(route.url.endsWith(`/routes/${row!.slug}`)).toBe(true);
    expect(d.text).toContain('Маршрут каталога «Тропа к Таловским источникам (тест)» [НЕ СЕГОДНЯ]');
    expect(d.text).toContain('Оценка маршрута на сегодня — «Не сегодня»: МЧС: ');
    expect(d.text).toContain(title);
    expect(d.text).not.toContain('уточни точное название места');

    // Слово «маршрут» в запросе поиска не ломает: название его не содержит.
    const again = await getGuardianContextDetailed('маршрут Тропа к Таловским источникам');
    expect(again.routes.map((r) => r.id)).toEqual([PARK_ROUTE_ID]);
  });

  /**
   * Условия посещения территории маршрута (#3302, срез 4): запрос к
   * справочнику парков, перепись и ответ стража исполняются на базе.
   * `park_name` у маршрута теста записан свободным текстом импорта —
   * «Природный парк "Налычево"», с прямыми кавычками.
   */
  it('страж: условия посещения территории — из справочника парков (#3302)', async () => {
    const before = await pool.query<{ permit_url: string | null; permit_email: string | null }>(
      `SELECT permit_url, permit_email FROM parks WHERE slug = 'nalychevo'`,
    );
    const HIDDEN_ROUTE = 'd0000000-0000-4000-8000-0000000000f4';
    try {
      // Снятая запись справочника с тем же корнем имени и скрытый маршрут:
      // первая не должна сделать территорию «неоднозначной», второй — попасть в перепись.
      await pool.query(
        `INSERT INTO parks (slug, display_name, search_term, is_active)
         VALUES ('nalychevo-snyataya-test', 'Снятая запись (тест)', 'Налычево', FALSE)`,
      );
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, park_name, zone, is_visible)
         VALUES ($1, 'trekking', 'Скрытый маршрут (тест условий)', 'Скрытая территория (тест)', 'avachinsky', FALSE)`,
        [HIDDEN_ROUTE],
      );
      // Строка справочника без единого канала — «не записаны», а не способы КГБУ.
      await pool.query(`UPDATE parks SET permit_url = NULL, permit_email = NULL WHERE slug = 'nalychevo'`);
      expect((await loadParkLookup('Природный парк "Налычево"'))).toMatchObject({ state: 'one', park: { slug: 'nalychevo', permitUrl: null } });
      const bare = await getGuardianContextDetailed('Тропа к Таловским источникам');
      expect(bare.text).toContain('В данных маршрута названа территория «Природный парк "Налычево"». Условия её посещения в базе Ведара не записаны');
      expect(bare.text).not.toContain(GREEN_BUTTON.name);
      // Карточке сервер отдаёт тот же случай (срез 6): условий нет — блок говорит с условием.
      const bareCard = permitCardCase(await routePermitCaseFor({ title: 'Тропа', park_name: 'Природный парк "Налычево"' }));
      expect(bareCard).toEqual({ kind: 'unrecorded', territory: 'Природный парк "Налычево"' });
      expect(permitCardWording(bareCard, { hasApprovalUrl: false })).toBe('conditional');

      // Справочник ведёт на страницу условий КГБУ (так его записала 1248) — способы названы.
      await pool.query(`UPDATE parks SET permit_url = $1 WHERE slug = 'nalychevo'`, [PARK_PERMIT_SOURCE.url]);
      expect((await routePermitCaseFor({ title: 'Тропа', park_name: 'Природный парк "Налычево"' })).kind).toBe('kgbu');
      expect(permitCardWording(
        permitCardCase(await routePermitCaseFor({ title: 'Тропа', park_name: 'Природный парк "Налычево"' })),
        { hasApprovalUrl: false },
      )).toBe('asserted');
      const d = await getGuardianContextDetailed('Тропа к Таловским источникам');
      expect(d.text).toContain(`Условия посещения — Природный парк «Налычево»: посещение — по разрешению ${PARK_PERMIT_SOURCE.authority}`);
      expect(d.text).toContain(`— «${GREEN_BUTTON.name}»:`);
      expect(d.text).toContain(PERMIT_NOT_MCHS_RU);

      // Заказник и парк с общим корнем имени не путаются (правило routeInParkSql).
      const zakaznik = await loadParkLookup('Южно-Камчатский заказник федерального значения');
      expect(zakaznik).toMatchObject({ state: 'one', park: { slug: 'yuzhno-kamchatsky-zakaznik' } });
      const parkOnly = await loadParkLookup('Южно-Камчатский');
      expect(parkOnly).toMatchObject({ state: 'one', park: { slug: 'yuzhno-kamchatsky' } });
      expect(await loadParkLookup('Территория, которой в справочнике нет')).toEqual({ state: 'none' });

      // Перепись: оба запроса исполняются, маршрут теста посчитан своим случаем.
      const census = await runRoutePermitCensus();
      expect(census.routes_total).toBeGreaterThan(0);
      expect(Object.values(census.by_kind).reduce((a, b) => a + b, 0)).toBe(census.routes_total);
      const row = census.park_names.find((p) => p.park_name === 'Природный парк "Налычево"');
      expect(row, 'территория маршрута теста в переписи не названа').toBeTruthy();
      expect(row!.parks).toEqual(['nalychevo']);
      expect(row!.kinds.kgbu ?? 0).toBeGreaterThanOrEqual(1);
      expect(census.by_kind.unread, 'территория осталась без чтения справочника').toBe(0);
      // Слова блока на карточках (срез 6): каждый показанный блок посчитан ровно одним родом слов.
      expect(Object.values(census.card_block.by_wording).reduce((a, b) => a + b, 0)).toBe(census.card_block.total);
      expect(census.card_block.by_wording.asserted).toBeGreaterThanOrEqual(1);
      expect(census.card_block.asserted_unconfirmed_examples.length).toBeLessThanOrEqual(census.card_block.asserted_unconfirmed_total);
      expect(census.park_names.map((p) => p.park_name), 'скрытый маршрут посчитан').not.toContain('Скрытая территория (тест)');
    } finally {
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = $1`, [HIDDEN_ROUTE]);
      await pool.query(`DELETE FROM parks WHERE slug = 'nalychevo-snyataya-test'`);
      await pool.query(
        `UPDATE parks SET permit_url = $1, permit_email = $2 WHERE slug = 'nalychevo'`,
        [before.rows[0]?.permit_url ?? null, before.rows[0]?.permit_email ?? null],
      );
    }
  });

  /**
   * Похожее название маршрута (#3302, срез 5): запрос в другом числе и падеже.
   * Отбор по шаблонам слов исполняется на базе — регистр, «ё», видимость и
   * слитые записи; дальше страж называет маршрут подсказкой, а запрет дня не
   * теряет.
   */
  it('страж: похожее название маршрута — подсказка с пометкой, запрет не теряется (#3302)', async () => {
    const title = 'Закрыты маршруты природного парка «Налычево» (тест похожего названия)';
    await insertAlert({ type: 'park_closure', title, zones: [], parks: ['nalychevo'] });
    const HIDDEN = 'd0000000-0000-4000-8000-0000000000f5';
    const MERGED = 'd0000000-0000-4000-8000-0000000000f6';
    const YO = 'd0000000-0000-4000-8000-0000000000f7';
    try {
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible, merged_into_id) VALUES
           ($1, 'trekking', 'Тропа к Таловскому источнику (скрытая)', 'avachinsky', FALSE, NULL),
           ($2, 'trekking', 'Тропа у Таловского источника (слитая)', 'avachinsky', TRUE, $4),
           ($3, 'trekking', 'ТЁПЛЫЕ Таловские ключи (тест)', 'avachinsky', TRUE, NULL)`,
        [HIDDEN, MERGED, YO, PARK_ROUTE_ID],
      );

      // По точным словам маршрута нет — иначе подсказка не понадобилась бы.
      expect(await routesNamedBy('Тропы к Таловскому источнику')).toEqual([]);
      const similar = await routesSimilarTo('Тропы к Таловскому источнику');
      expect(similar, 'похожие названия не прочитаны').not.toBeNull();
      expect(similar!.map((r) => r.db_id), 'скрытый или слитый маршрут назван похожим').toEqual([PARK_ROUTE_ID]);
      // «ё» и регистр: «Теплый Таловский ключ» находит «ТЁПЛЫЕ Таловские ключи».
      expect((await routesSimilarTo('Теплый Таловский ключ'))?.map((r) => r.db_id)).toEqual([YO]);
      expect(await routesSimilarTo('Тёплый Таловский ключ')).toHaveLength(1);

      const d = await getGuardianContextDetailed('Тропы к Таловскому источнику');
      expect(d.found).toBe(false);
      expect(d.places).toEqual([]);
      expect(d.routes).toHaveLength(1);
      expect(d.routes[0]).toMatchObject({
        id: PARK_ROUTE_ID, title: 'Тропа к Таловским источникам (тест)', match: 'low', today: 'no', code: 'alert_ban',
      });
      expect(d.routes[0]!.alerts).toContain(title);
      expect(d.text).toContain('(!) Похожее название в каталоге Ведара — маршрут «Тропа к Таловским источникам (тест)»: совпадение с запросом «Тропы к Таловскому источнику» неточное, данные этого маршрута не приложены.');
      expect(d.text).toContain('Но у маршрута с похожим названием «Тропа к Таловским источникам (тест)» [НЕ СЕГОДНЯ] оценка на сегодня — «Не сегодня»: МЧС: ');
      expect(d.text).toContain(title);
      // Данные и условия посещения маршрута по неточному совпадению не прикладываются.
      expect(d.text).not.toContain('Маршрут каталога «Тропа к Таловским источникам (тест)»');
      expect(d.text).not.toContain('Условия посещения');

      // Точное название по-прежнему даёт сам маршрут, а не подсказку.
      const exact = await getGuardianContextDetailed('Тропа к Таловским источникам');
      expect(exact.routes.map((r) => r.match)).toEqual(['high']);
      expect(exact.text).not.toContain('(!) Похожее название');
    } finally {
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = ANY($1::uuid[])`, [[HIDDEN, MERGED, YO]]);
    }
  });

  /**
   * Маршрут «Гора Замок» (скрин владельца 03.10). Карточка места уже судила
   * тревоги правилом мест, а карточка маршрута — своим: дорожное в 40 км и
   * непривязанное дорожное висели в «Осторожно · на сегодня».
   */
  describe('маршрут судится правилом мест (03.10, «Гора Замок»)', () => {
    const ROUTE = '66061e18-77ba-433f-b812-81e138266b2e';
    const PLACE = 'da81b46f-29dc-42e8-8137-ed2107347a68';
    const q: QueryFn = (sql, params) => pool.query(sql, params) as never;
    const titles = async (routeId: string) => {
      const s = await collectRouteSignals(routeId, { query: q, month: 10 });
      expect(s.alerts, 'запрос предупреждений маршрута не выполнился').not.toBeNull();
      return s.alerts!;
    };

    beforeAll(async () => {
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, lat, lng, is_visible)
         VALUES ($1, 'trekking', 'Гора Замок', 'avachinsky', 53.182662, 158.233294, TRUE)`,
        [ROUTE],
      );
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, 'Гора Замок', 53.1778026, 158.1944257, gen_random_uuid(), 'mountain', 'avachinsky', TRUE)`,
        [PLACE],
      );
      await pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1, $2, 1, 'nearby')`,
        [ROUTE, PLACE],
      );
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible)
         VALUES ('d0000000-0000-4000-8000-0000000000aa', 'trekking', 'Маршрут без координат (тест)', 'avachinsky', TRUE)`,
      );
    });

    it('дорожное за 40 км (Халактырский пляж) — не про этот маршрут: дорога судится в 30 км', async () => {
      const t = 'Халактырский пляж: дорога перекрыта (тест маршрута)';
      await insertAlert({ type: 'road_closure', title: t, zones: ['avachinsky'], lat: 53.08, lng: 158.83 });
      expect((await titles(ROUTE)).map((a) => a.title)).not.toContain(t);
    });

    it('дорожное без привязки — не красит никого, и маршрут тоже (27.09)', async () => {
      const t = 'Перевал: проезд по пропускам (тест маршрута)';
      await insertAlert({ type: 'road_closure', title: t, zones: ['avachinsky'] });
      expect((await titles(ROUTE)).map((a) => a.title)).not.toContain(t);
    });

    it('дорожное у самого маршрута доходит, и не как зональное', async () => {
      const t = 'Дорога к подножию Замка размыта (тест маршрута)';
      await insertAlert({ type: 'road_closure', title: t, zones: ['avachinsky'], lat: 53.19, lng: 158.30 });
      const a = (await titles(ROUTE)).find((x) => x.title === t);
      expect(a).toBeDefined();
      expect(a!.zonal).toBe(false);
    });

    it('зональное (паводок без координаты) доходит и помечено зональным', async () => {
      const t = 'Паводок в Авачинской зоне (тест маршрута)';
      await insertAlert({ type: 'flood', title: t, zones: ['avachinsky'] });
      const a = (await titles(ROUTE)).find((x) => x.title === t);
      expect(a?.zonal).toBe(true);
      // Маршрут без единой координаты зональное тоже получает: мерить нечем,
      // но зона известна.
      expect((await titles('d0000000-0000-4000-8000-0000000000aa')).map((x) => x.title)).toContain(t);
    });

    it('морская тревога маршрут не обходит: у маршрута нет типа места (#2293)', async () => {
      const t = 'Экстренное предупреждение (опасное волнение моря, тест маршрута)';
      await insertAlert({ type: 'weather', title: t, zones: ['avachinsky'] });
      expect((await titles(ROUTE)).map((a) => a.title)).toContain(t);
    });

    // ── Закрытие дороги, которой и является маршрут (#3858, 26.11) ──
    // Сёл Тигиль и Палана в каталоге мест нет: координату ограничение не
    // получает, и до 26.11 оно не доходило ни до кого.
    const ZIMNIK = 'd0000000-0000-4000-8000-0000000000ab';
    const ZIMNIK_CLOSED = 'Временно закрыт проезд для легкового транспорта на участке с 230-го по 435-й км автозимника, между селом Тигиль и посёлком Палана (тест зимника)';

    it('закрытие автозимника доходит до маршрута «Зимник Анавгай - Тигиль», и не как зональное', async () => {
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, lat, lng, is_visible)
         VALUES ($1, 'auto', 'Зимник Анавгай - Тигиль', NULL, 56.6, 158.4, TRUE)`,
        [ZIMNIK],
      );
      await insertAlert({ type: 'road_closure', title: ZIMNIK_CLOSED, zones: [] });
      await insertAlert({
        type: 'road_closure', zones: [],
        title: 'Проезд закрыт в связи с ограниченной видимостью и метелью (тест зимника)',
      });
      const s = await collectRouteSignals(ZIMNIK, { query: q, month: 11 });
      const a = s.alerts?.find((x) => x.title === ZIMNIK_CLOSED);
      expect(a, 'закрытие своей дороги не дошло до маршрута').toBeDefined();
      expect(a!.zonal).toBe(false);
      // Ограничение без названия места — не про эту дорогу.
      expect(s.alerts!.map((x) => x.title)).not.toContain('Проезд закрыт в связи с ограниченной видимостью и метелью (тест зимника)');
      expect(goVerdict(s)).toMatchObject({ status: 'no', code: 'alert_ban' });
    });

    it('то же закрытие не доходит до маршрута, который дорогой не назван', async () => {
      expect((await titles(ROUTE)).map((a) => a.title)).not.toContain(ZIMNIK_CLOSED);
    });

    it('истёкшее закрытие автозимника маршрут не красит', async () => {
      const t = 'Закрыт автозимник Анавгай — Тигиль, снято (тест зимника)';
      const id = await insertAlert({ type: 'road_closure', title: t, zones: [] });
      await pool.query(`UPDATE external_alerts SET expires_at = ${UTC_WALL_NOW_SQL} - INTERVAL '1 day' WHERE id = $1`, [id]);
      expect((await titles(ZIMNIK)).map((a) => a.title)).not.toContain(t);
    });

    it('миграция 1153 делает «Гору Замок» точкой пути своего маршрута', async () => {
      const sql = readFileSync(join(process.cwd(), 'migrations', '1153_zamok_route_waypoint.sql'), 'utf8');
      await pool.query(sql);
      const { rows } = await pool.query<{ link_kind: string }>(
        `SELECT link_kind FROM route_waypoints WHERE route_id = $1 AND place_id = $2`, [ROUTE, PLACE],
      );
      expect(rows).toEqual([{ link_kind: 'waypoint' }]);
    });
  });

  /**
   * Предупреждение без срока — снимок дня публикации (03.10). Сводка АТК от
   * 23.08 «до ручного снятия» стояла в октябре на каждом маршруте края.
   */
  it('safety_alerts: без срока — показывается UNDATED_ALERT_HORIZON_DAYS суток, не дольше', async () => {
    await pool.query(
      `INSERT INTO safety_alerts (zone, severity, title, message, source, active_from, active_until)
       VALUES ('all', 'important', 'Старая сводка без срока (тест)', 'Проезд перекрыт, тест', 'тест', NOW() - INTERVAL '41 days', NULL),
              ('all', 'important', 'Свежая сводка без срока (тест)', 'Проезд перекрыт, тест', 'тест', NOW() - INTERVAL '1 day', NULL),
              ('all', 'important', 'Старая сводка со сроком (тест)', 'Проезд перекрыт, тест', 'тест', NOW() - INTERVAL '41 days', NOW() + INTERVAL '5 days')`,
    );
    const { rows } = await pool.query<{ title: string }>(ACTIVE_ZONE_ALERTS_SQL, ['avachinsky', UNDATED_ALERT_HORIZON_DAYS]);
    const got = rows.map((r) => r.title);
    expect(got).toContain('Свежая сводка без срока (тест)');
    expect(got).toContain('Старая сводка со сроком (тест)');
    expect(got).not.toContain('Старая сводка без срока (тест)');
  });

  /**
   * Перепись охвата (15.10, #83) — тем же предикатом и теми же пробами, что
   * роут /api/cron/place-zone-census. Место с районом вне четвёрки и место без
   * строки реалтайма заводятся здесь, последним случаем файла, и убираются:
   * чужие счёты охвата выше от них не меняются.
   */
  it('перепись охвата: Командоры — по координате, район вне четвёрки и место без реалтайма — названы', async () => {
    const MUTNOVSKY = { id: 'Мутновское плато (тест)', ark: 'c0000000-0000-4000-8000-000000000011', lat: 52.450, lng: 158.200 };
    const NO_STATUS = { id: 'Место без реалтайма (тест)', ark: 'c0000000-0000-4000-8000-000000000012', lat: 53.050, lng: 158.600 };
    for (const [p, zone] of [[MUTNOVSKY, 'mutnovsky'], [NO_STATUS, 'avachinsky']] as const) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $1, $2, $3, $4, 'plateau', $5, TRUE)`,
        [p.id, p.lat, p.lng, p.ark, zone],
      );
    }
    await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [MUTNOVSKY.ark]);
    // Маршрут без своей зоны, но с точкой пути у города: collect-signals берёт
    // зону у места на пути — значит и перепись обязана.
    const BARE_ROUTE = 'd0000000-0000-4000-8000-0000000000bb';
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible)
       VALUES ($1, 'trekking', 'Маршрут без зоны (тест)', NULL, TRUE)`,
      [BARE_ROUTE],
    );
    await pool.query(
      `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1, $2, 0, 'waypoint')`,
      [BARE_ROUTE, CITY.id],
    );
    try {
      const probes = zoneProbes();
      const { rows } = await pool.query<ZoneCensusRow>(ZONE_CENSUS_SQL, [JSON.stringify(probes)]);
      const by = new Map(rows.filter((r) => r.target === 'place').map((r) => [r.id, r]));
      // Маршрут судится тем же правилом, что место (collect-signals): зона «avachinsky».
      expect(rows.find((r) => r.target === 'route' && r.id === PARK_ROUTE_ID)?.reached_by).toEqual(['krai_wide', 'meteo_south']);
      // Своей зоны нет — зона у места на пути, как в collect-signals.
      const bare = rows.find((r) => r.target === 'route' && r.id === BARE_ROUTE);
      expect(bare?.zone).toBe('avachinsky');
      expect(bare?.reached_by).toEqual(['krai_wide', 'meteo_south']);
      expect(by.get(COMMANDER.id)?.reached_by).toEqual(['krai_wide', 'meteo_south']);
      // «Юг края» без северной зоны (29.10, #2769): северное место — только «север».
      expect(by.get(FAR_NORTH.id)?.reached_by).toEqual(['krai_wide', 'meteo_north']);
      expect(by.get(CITY.id)?.reached_by).toEqual(['krai_wide', 'meteo_south']);
      expect(by.get(MUTNOVSKY.id)?.reached_by).toEqual([]);

      // Принадлежность, а не точные списки: в базе есть и места других
      // случаев файла («Гора Замок» — без строки реалтайма).
      const { places } = summarizeZoneCensus(rows, probes);
      const ids = (list: Array<{ id: string }>) => list.map((p) => p.id);
      expect(ids(places.unreached.krai_wide)).toContain(MUTNOVSKY.id);
      for (const p of [COMMANDER, CITY, FAR_NORTH, SHIVELUCH]) expect(ids(places.unreached.krai_wide), p.id).not.toContain(p.id);
      expect(ids(places.unreached.krai_wide), 'место без реалтайма — в своём списке').not.toContain(NO_STATUS.id);
      expect(ids(places.no_status)).toContain(NO_STATUS.id);
      expect(ids(places.no_status)).not.toContain(MUTNOVSKY.id);
      expect(ids(places.commander_box)).toContain(COMMANDER.id);
      expect(ids(places.commander_box)).not.toContain(CITY.id);
      expect(ids(places.koryak)).toContain(FAR_NORTH.id);
      expect(ids(places.koryak)).not.toContain(SHIVELUCH.id);
      expect(places.by_zone.find((z) => z.zone === 'mutnovsky')).toMatchObject({ alert_zone: false, count: 1 });
      expect(places.by_zone.find((z) => z.zone === 'northern')).toMatchObject({ alert_zone: true });
    } finally {
      await pool.query(`DELETE FROM route_waypoints WHERE route_id = $1`, [BARE_ROUTE]);
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = $1`, [BARE_ROUTE]);
      await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [[MUTNOVSKY.ark, NO_STATUS.ark]]);
      await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [[MUTNOVSKY.id, NO_STATUS.id]]);
    }
  }, 20_000); // прогоняет ALERT_MATCH_SQL по всем местам: 3–3,5 с на локальном PostgreSQL, на CI ближе к 5 (#2980)

  // ── Сводка об открытии и «статус парка не известен» (решение владельца 06.11) ──
  //
  // Закрытие на межсезонье держится до сводки об открытии; истекло без неё —
  // «не знаю», жёлтое, а не зелёное. Проходы приёма (park-reopening.ts) и
  // НАСТОЯЩИЙ запрос пересчёта статуса крона — здесь, на сервере: правило
  // жёлтого живёт в CASE, а вывод «не знаю» — в сверке строк по времени.
  // Парки — свои, тестовые: живые закрытия Налычево из случаев выше файла
  // не должны решать за эти проверки.
  describe('открытие снимает закрытие, «не знаю» после предела (06.11)', () => {
    const HOURS = (d: number) => d * 24;
    const feedId = (tag: string) => `visitkamchatka/2026-11-02/ta2${tag}`;
    const made: string[] = [];
    const alertRow = async (o: {
      type: 'park_closure' | 'park_reopening' | 'road_closure'; externalId: string; parks: string[] | null; title: string;
      ageHours: number; leftHours?: number; endedBy?: string | null; severity?: number; lat?: number; lng?: number;
    }) => {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                      created_at, last_published_at, expires_at, source_url, external_id, ended_by, lat, lng)
         VALUES ($1, $2, $3, '', '{}', $4,
                 (NOW() AT TIME ZONE 'UTC') - make_interval(hours => $5::int),
                 (NOW() AT TIME ZONE 'UTC') - make_interval(hours => $5::int),
                 (NOW() AT TIME ZONE 'UTC') + make_interval(hours => $6::int),
                 'https://t.me/s/visitkamchatka41/1', $7, $8, $9, $10)
         RETURNING id::text AS id`,
        [o.type, o.severity ?? (o.type === 'park_reopening' ? 0 : 2), o.title, o.parks, o.ageHours,
          o.leftHours ?? (o.type === 'park_reopening' ? -o.ageHours : HOURS(21)), o.externalId, o.endedBy ?? null, o.lat ?? null, o.lng ?? null],
      );
      made.push(r.rows[0]!.id);
      return r.rows[0]!.id;
    };
    const state = async (id: string) => (await pool.query<{ parks: string[] | null; live: boolean; ended_by: string | null }>(
      `SELECT affected_parks AS parks, expires_at > (NOW() AT TIME ZONE 'UTC') AS live, ended_by FROM external_alerts WHERE id::text = $1`, [id],
    )).rows[0];
    const q = async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params)) as unknown as { rows: T[] };

    /**
     * Пересчёт статуса мест — ТЕМ ЖЕ текстом, что в кроне (updateRealTimeStatus
     * в safety-ingest): CASE не экспортирован, и копия в тесте судила бы копию.
     * Подставляются только известные константы; новая — громкий отказ.
     */
    async function recomputeStatus(): Promise<void> {
      const src = readFileSync(join(process.cwd(), 'app/api/cron/safety-ingest/route.ts'), 'utf8');
      const fn = src.slice(src.indexOf('async function updateRealTimeStatus'), src.indexOf('async function dispatchPushAlerts'));
      const open = 'return client.query(`';
      const start = fn.indexOf(open);
      const end = fn.indexOf('`, [VOLCANO_STALE_DAYS', start);
      expect(start, 'запрос пересчёта найден в кроне').toBeGreaterThan(0);
      expect(end).toBeGreaterThan(start);
      const subs: Record<string, string> = {
        ALERT_MATCH_SQL, ALERT_ZONAL_ONLY_SQL, TOURIST_BAN_SQL, MOUNTAIN_BAN_PLACE_SQL, PARK_STATUS_UNKNOWN_SQL, UTC_WALL_NOW_SQL,
        ALERT_LINE_WITH_QUAKE_DEPTH_SQL,
      };
      const sql = fn.slice(start + open.length, end).replace(/\$\{(\w+)\}/g, (_m, name: string) => {
        if (!(name in subs)) throw new Error(`в запросе пересчёта новая подстановка \${${name}} — добавь её в тест`);
        return subs[name];
      });
      // Закрытия парков — тем же чтением, что крон перед пересчётом (#3487, #3607).
      const closures = await parkClosureKinds(q);
      const avalanches = await kraiAvalancheKeys(q);
      await pool.query(sql, [VOLCANO_STALE_DAYS, KFEGS_MAX_AGE_DAYS + 1, closures.seasonal, closures.hazardIds, closures.hazardPhrases, avalanches.ids, avalanches.keys]);
    }
    const statusOf = async (ark: string) => (await pool.query<{ status: string; alerts: string[]; sev: number; reason: string | null }>(
      `SELECT recommender_status AS status, active_alerts AS alerts, alert_severity::int AS sev, status_reason AS reason
         FROM location_real_time_status WHERE agent_route_id = $1`, [ark],
    )).rows[0];

    const UNKNOWN_PARKS = [
      { slug: 'a2-u-season', name: 'Природный парк «Сезонный»', term: 'Сезонный' },
      { slug: 'a2-u-admin', name: 'Природный парк «Снятый»', term: 'Снятый' },
      { slug: 'a2-u-legacy', name: 'Природный парк «Давний»', term: 'Давний' },
      { slug: 'a2-u-cyclone', name: 'Природный парк «Циклонный»', term: 'Циклонный' },
      { slug: 'a2-u-opened', name: 'Природный парк «Открытый»', term: 'Открытый' },
      { slug: 'a2-u-live', name: 'Природный парк «Живой»', term: 'Живой' },
      { slug: 'a2-u-old', name: 'Природный парк «Старый»', term: 'Старый' },
      { slug: 'a2-u-manual', name: 'Природный парк «Ручной»', term: 'Ручной' },
      { slug: 'a2-u-twice', name: 'Природный парк «Двойной»', term: 'Двойной' },
      { slug: 'a2-u-rejected', name: 'Природный парк «Отклонённый»', term: 'Отклонённый' },
      { slug: 'a2-p-part', name: 'Природный парк «Частичный»', term: 'Частичный' },
      { slug: 'a2-p-mixed', name: 'Природный парк «Смешанный»', term: 'Смешанный' },
      { slug: 'a2-p-full', name: 'Природный парк «Полный»', term: 'Полный' },
      { slug: 'a2-p-older', name: 'Природный парк «Ранний»', term: 'Ранний' },
      { slug: 'a2-p-held', name: 'Природный парк «Удержанный»', term: 'Удержанный' },
    ];
    const SEASON_PLACE = { id: 'Природный парк Сезонный (тест)', ark: 'c0000000-0000-4000-8000-0000000000a1', lat: 53.30, lng: 158.80 };
    const ROAD_PLACE = { id: 'Дорожная развилка (тест)', ark: 'c0000000-0000-4000-8000-0000000000a2', lat: 53.70, lng: 158.40 };

    beforeAll(async () => {
      // Мир этих проверок — только свои тревоги. Случаи выше оставили живыми
      // цунами, запреты и зональные погоды «по всему краю» — они накрыли бы и
      // эти места, и цвет судил бы чужое. Блок последний в файле: гасить их
      // можно, дальше их никто не читает.
      await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 second'
                         WHERE expires_at > (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 second'`);
      for (const p of UNKNOWN_PARKS) {
        await pool.query(
          `INSERT INTO parks (slug, display_name, search_term) VALUES ($1, $2, $3) ON CONFLICT (slug) DO NOTHING`,
          [p.slug, p.name, p.term],
        );
      }
      for (const p of [SEASON_PLACE, ROAD_PLACE]) {
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
           VALUES ($1, $1, $2, $3, $4, 'lake', 'avachinsky', TRUE)`,
          [p.id, p.lat, p.lng, p.ark],
        );
        await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [p.ark]);
      }
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[]) OR external_id LIKE 'park-unknown/a2-%'`, [made]);
      await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [[SEASON_PLACE.ark, ROAD_PLACE.ark]]);
      await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [[SEASON_PLACE.id, ROAD_PLACE.id]]);
      await pool.query(`DELETE FROM parks WHERE slug = ANY($1::text[])`, [UNKNOWN_PARKS.map((p) => p.slug)]);
    });

    it('открытие снимает свои парки с более раннего закрытия: частично — сужает, целиком — гасит; позднее, ручное и снятое не трогает', async () => {
      const A = 'a2-park-a';
      const B = 'a2-park-b';
      const TITLE = 'Маршруты природных парков закрыты на период межсезонья';
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-05/oa2open1', parks: [A], title: 'Маршруты парка открыты', ageHours: 24 });
      const partial = await alertRow({ type: 'park_closure', externalId: feedId('p1'), parks: [A, B], title: TITLE, ageHours: 72 });
      const full = await alertRow({ type: 'park_closure', externalId: feedId('p2'), parks: [A], title: TITLE, ageHours: 72 });
      // Опубликовано ПОСЛЕ открытия: новая сводка о закрытии сильнее старой об открытии.
      const after = await alertRow({ type: 'park_closure', externalId: feedId('p3'), parks: [A], title: TITLE, ageHours: 12 });
      const manual = await alertRow({ type: 'park_closure', externalId: 'manual-a2-park-a', parks: [A], title: TITLE, ageHours: 72 });
      const other = await alertRow({ type: 'park_closure', externalId: feedId('p5'), parks: [B], title: TITLE, ageHours: 72 });
      // Снятое админом МЕЖДУ чтением и записью прохода — не «снято открытием».
      const raced = await alertRow({ type: 'park_closure', externalId: feedId('p4'), parks: [A], title: TITLE, ageHours: 72 });

      let reads = 0;
      const racing = async <T,>(sql: string, params: unknown[]) => {
        const r = await pool.query(sql, params);
        if (++reads === 2) {
          await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC'), ended_by = 'admin' WHERE id::text = $1`, [raced]);
        }
        return r as unknown as { rows: T[] };
      };
      const events: Array<{ entityId: string | null; details?: Record<string, unknown> }> = [];
      const record = async (e: { entityId: string | null; details?: Record<string, unknown> }) => { events.push(e); };

      const res = await applyParkReopenings(racing, record);
      expect(res.narrowed).toBe(1);
      expect(res.ended).toBe(1);
      expect([...res.changed_ids].sort()).toEqual([partial, full].sort());
      expect(await state(partial)).toEqual({ parks: [B], live: true, ended_by: null });
      // Погашенное целиком хранит, что было закрыто, и кто погасил.
      expect(await state(full)).toEqual({ parks: [A], live: false, ended_by: 'reopening' });
      for (const id of [after, manual]) expect(await state(id)).toEqual({ parks: [A], live: true, ended_by: null });
      expect(await state(other)).toEqual({ parks: [B], live: true, ended_by: null });
      expect(await state(raced)).toEqual({ parks: [A], live: false, ended_by: 'admin' });
      // Каждое изменение — в журнале решений: прежние и новые парки.
      expect(events.map((e) => e.entityId).sort()).toEqual([partial, full].sort());
      expect(events.find((e) => e.entityId === partial)?.details).toMatchObject({ prior_parks: [A, B], parks: [B], opened_parks: [A] });
      // Повтор прохода ничего не меняет.
      const again = await applyParkReopenings(q, record);
      expect(again.narrowed + again.ended).toBe(0);
      expect(events).toHaveLength(2);
    });

    it('причина цвета называет шкалу, которая его дала: KVERT или КФ ЕГС (#4542)', async () => {
      const ark = ROAD_PLACE.ark;
      const set = async (kvert: string, kfegs: string) => {
        await pool.query(`DELETE FROM volcano_status WHERE name_normalized = 'a2-volc'`);
        await pool.query(`DELETE FROM volcano_bulletin_kfegs WHERE volcano_name = 'a2-volc'`);
        await pool.query(
          `INSERT INTO volcano_status (place_ark_id, volcano_name, name_normalized, aviation_color_code, observed_at)
           VALUES ($1::uuid, 'a2-volc', 'a2-volc', $2, NOW())`, [ark, kvert]);
        await pool.query(
          `INSERT INTO volcano_bulletin_kfegs (observed_date, volcano_name, place_ark_id, color, color_raw)
           VALUES ((NOW() AT TIME ZONE 'UTC')::date, 'a2-volc', $1::uuid, $2, $2)`, [ark, kfegs]);
        await recomputeStatus();
        const s = await statusOf(ark);
        return [s.status, s.reason];
      };
      try {
        expect(await set('green', 'yellow')).toEqual(['yellow', 'volcano_kfegs']);
        expect(await set('yellow', 'green')).toEqual(['yellow', 'volcano_kvert']);
        expect(await set('yellow', 'yellow')).toEqual(['yellow', 'volcano_kvert']);
        expect(await set('yellow', 'orange')).toEqual(['red', 'volcano_kfegs']);
        expect(await set('orange', 'yellow')).toEqual(['red', 'volcano_kvert']);
        expect(await set('green', 'green')).toEqual(['green', null]);
      } finally {
        await pool.query(`DELETE FROM volcano_status WHERE name_normalized = 'a2-volc'`);
        await pool.query(`DELETE FROM volcano_bulletin_kfegs WHERE volcano_name = 'a2-volc'`);
        await recomputeStatus();
      }
    }, 60_000);

    it('сезонное закрытие истекло без открытия — «статус не известен»: место ЖЁЛТОЕ настоящим CASE крона, уровень 1 дороги — по-прежнему зелёный', async () => {
      const seasonal = (term: string) => `Маршруты природного парка «${term}» закрыты на период межсезонья`;
      // Истекло само 4 дня назад, сводка — 25 дней назад.
      const basis = await alertRow({ type: 'park_closure', externalId: feedId('u1'), parks: ['a2-u-season'], title: seasonal('Сезонный'), ageHours: HOURS(25), leftHours: -HOURS(4) });
      await alertRow({ type: 'park_closure', externalId: feedId('u2'), parks: ['a2-u-admin'], title: seasonal('Снятый'), ageHours: HOURS(25), leftHours: -HOURS(4), endedBy: 'admin' });
      await alertRow({ type: 'park_closure', externalId: feedId('u3'), parks: ['a2-u-legacy'], title: seasonal('Давний'), ageHours: HOURS(25), leftHours: -HOURS(4), endedBy: 'legacy' });
      await alertRow({ type: 'park_closure', externalId: feedId('u4'), parks: ['a2-u-cyclone'], title: 'Приостановлено посещение маршрутов в природном парке «Циклонный» из-за циклона', ageHours: HOURS(5), leftHours: -HOURS(3) });
      await alertRow({ type: 'park_closure', externalId: feedId('u5'), parks: ['a2-u-opened'], title: seasonal('Открытый'), ageHours: HOURS(25), leftHours: -HOURS(4) });
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-01/oa2open2', parks: ['a2-u-opened'], title: 'Маршруты парка «Открытый» открыты', ageHours: HOURS(10) });
      await alertRow({ type: 'park_closure', externalId: feedId('u6'), parks: ['a2-u-live'], title: seasonal('Живой'), ageHours: HOURS(25), leftHours: -HOURS(4) });
      await alertRow({ type: 'park_closure', externalId: 'manual-a2-u-live', parks: ['a2-u-live'], title: 'Приостановлено посещение маршрутов в природном парке «Живой» из-за циклона', ageHours: 6, leftHours: 24 });
      await alertRow({ type: 'park_closure', externalId: feedId('u7'), parks: ['a2-u-old'], title: seasonal('Старый'), ageHours: HOURS(130), leftHours: -HOURS(100) });
      await alertRow({ type: 'park_closure', externalId: 'manual-a2-u-manual', parks: ['a2-u-manual'], title: seasonal('Ручной'), ageHours: HOURS(25), leftHours: -HOURS(4) });
      // Дорожное ограничение уровня 1 у второго места — жёлтого не даёт.
      await alertRow({ type: 'road_closure', externalId: 'visitkamchatka/2026-11-05/ta2road', parks: null, title: 'Проезд по пропускам (тест)', ageHours: 2, leftHours: 48, severity: 1, lat: ROAD_PLACE.lat, lng: ROAD_PLACE.lng });

      const events: Array<{ entityId: string | null; decisionReason?: string; details?: Record<string, unknown> }> = [];
      const record = async (e: { entityId: string | null; decisionReason?: string; details?: Record<string, unknown> }) => { events.push(e); };
      const res = await markParkStatusUnknown(q, record);
      const mine = (list: string[]) => list.filter((s) => s.startsWith('a2-'));
      expect(mine(res.unknown)).toEqual(['a2-u-season']);
      expect(mine(res.started)).toEqual(['a2-u-season']);
      const rows = (await pool.query<{ external_id: string }>(`SELECT external_id FROM external_alerts WHERE external_id LIKE 'park-unknown/a2-%'`)).rows;
      expect(rows.map((r) => r.external_id)).toEqual(['park-unknown/a2-u-season']);

      const u = (await pool.query<{
        id: string; alert_type: string; severity: number; title: string; description: string; parks: string[]; zones: string[];
        same_base: boolean; live: boolean; ttl_ok: boolean; source_url: string;
      }>(
        `SELECT u.id::text AS id, u.alert_type, u.severity::int AS severity, u.title, u.description, u.affected_parks AS parks,
                u.affected_zones AS zones, u.source_url,
                (u.created_at = b.created_at AND u.last_published_at = b.created_at) AS same_base,
                u.expires_at > (NOW() AT TIME ZONE 'UTC') AS live,
                u.expires_at <= (NOW() AT TIME ZONE 'UTC') + INTERVAL '25 hours' AS ttl_ok
           FROM external_alerts u, external_alerts b
          WHERE u.external_id = 'park-unknown/a2-u-season' AND b.id::text = $1`, [basis],
      )).rows[0]!;
      expect(u).toMatchObject({ alert_type: 'park_status_unknown', severity: 1, parks: ['a2-u-season'], zones: [], same_base: true, live: true, ttl_ok: true });
      expect(u.title).toMatch(/^Статус парка «Сезонный» не известен: последняя сезонная сводка от \d{2}\.\d{2}$/);
      expect(u.description).toMatch(/сообщала о закрытии маршрутов на межсезонье; сводку об открытии в лентах, которые читает Ведар, мы не нашли\. Перед выходом уточните у дирекции парка\./);
      expect(events.some((e) => e.entityId === u.id && e.details?.basis_id === basis)).toBe(true);

      // Привязка — парком, не зоной: место парка — да, город той же зоны — нет.
      expect(await coveredBy(u.id)).toContain(SEASON_PLACE.id);
      expect(await coveredBy(u.id)).not.toContain(CITY.id);
      expect(await zonalFor(u.id, SEASON_PLACE.id)).toBe(false);

      await recomputeStatus();
      const season = await statusOf(SEASON_PLACE.ark);
      expect(season.status).toBe('yellow');
      expect(season.alerts).toContain(u.title);
      expect(season.sev).toBe(1);
      const road = await statusOf(ROAD_PLACE.ark);
      expect(road.alerts).toContain('Проезд по пропускам (тест)');
      expect(road.status, 'уровень 1 прочих родов места жёлтым не стал').toBe('green');

      // Повтор прохода — то же основание, ничего не начато.
      const again = await markParkStatusUnknown(q, record);
      expect(mine(again.started)).toEqual([]);
      expect(mine(again.unknown)).toEqual(['a2-u-season']);
    }, 30_000);

    it('снятое админом не воскресает при том же основании; новое основание возвращает; открытие гасит — и место снова зелёное', async () => {
      const record = async () => undefined;
      // Админ снял строку «не знаю» (DELETE /api/admin/external-alerts/[id]).
      await pool.query(
        `UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC'), ended_by = 'admin' WHERE external_id = 'park-unknown/a2-u-season'`,
      );
      const held = await markParkStatusUnknown(q, record);
      expect(held.held_by_admin).toContain('a2-u-season');
      expect(held.unknown).not.toContain('a2-u-season');
      const deadRow = async () => (await pool.query<{ live: boolean; ended_by: string | null }>(
        `SELECT expires_at > (NOW() AT TIME ZONE 'UTC') AS live, ended_by FROM external_alerts WHERE external_id = 'park-unknown/a2-u-season'`,
      )).rows[0];
      expect(await deadRow()).toEqual({ live: false, ended_by: 'admin' });

      // Новая сезонная сводка, тоже истёкшая, — новое основание: «не знаю» вернулось.
      await alertRow({
        type: 'park_closure', externalId: 'visitkamchatka/2026-11-03/ta2u8', parks: ['a2-u-season'],
        title: 'Маршруты природного парка «Сезонный» закрыты на период межсезонья', ageHours: HOURS(22), leftHours: -1,
      });
      const back = await markParkStatusUnknown(q, record);
      expect(back.started).toContain('a2-u-season');
      expect(await deadRow()).toEqual({ live: true, ended_by: null });

      // Сводка об открытии после основания — условие кончилось, строка гаснет сама.
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-05/oa2open3', parks: ['a2-u-season'], title: 'Маршруты парка «Сезонный» открыты', ageHours: 6 });
      const gone = await markParkStatusUnknown(q, record);
      expect(gone.ended).toContain('a2-u-season');
      expect(gone.unknown).not.toContain('a2-u-season');
      expect(await deadRow()).toEqual({ live: false, ended_by: null });

      await recomputeStatus();
      const season = await statusOf(SEASON_PLACE.ark);
      expect(season.status).toBe('green');
      expect(season.alerts.some((t) => t.startsWith('Статус парка'))).toBe(false);
    }, 30_000);

    // #4266 тем же пересчётом, что в кроне: место открытого маршрута перестаёт
    // быть жёлтым «тропы парка закрыты на межсезонье».
    it('открытие маршрута, названного местом, снимает с места межсезонное закрытие и в пересчёте статуса (#4266)', async () => {
      const TITLE = 'Маршруты природного парка «Сезонный» закрыты на период межсезонья (4266)';
      const closure = await alertRow({ type: 'park_closure', externalId: feedId('ro1'), parks: ['a2-u-season'], title: TITLE, ageHours: 72 });
      await recomputeStatus();
      const before = await statusOf(SEASON_PLACE.ark);
      expect(before).toMatchObject({ status: 'yellow', reason: 'park_season' });
      expect(before.alerts).toContain(TITLE);

      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, source_url, external_id)
         VALUES ('park_route_opening', 0, $1, '', '{}', (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 hour',
                 (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 hour', 'https://t.me/pravonarul/2', 't.me/pravonarul/4266/route-opening')
         RETURNING id::text AS id`,
        [parkRouteOpeningTitle(['К природному парку Сезонный (тест)'])],
      );
      made.push(rows[0].id);
      expect((await bindParkRouteOpenings(q, async () => undefined)).bound_ids).toEqual([rows[0].id]);
      await recomputeStatus();
      const after = await statusOf(SEASON_PLACE.ark);
      expect(after.reason).not.toBe('park_season');
      expect(after.alerts).not.toContain(TITLE);

      // Мир следующих проверок — без этих двух строк.
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [[closure, rows[0].id]]);
      await recomputeStatus();
    }, 30_000);

    // Журнал решений — в эту же базу: отмена открытия находит тронутые
    // закрытия по нему (rejectParkReopening), и копия журнала в памяти судила
    // бы копию.
    const ledger = async (e: { entityId: string | null; eventType: string; actorType: string; actorId?: string; decisionReason?: string; details?: Record<string, unknown> }) => {
      await pool.query(
        `INSERT INTO safety_decision_events (entity_id, event_type, actor_type, actor_id, decision_reason, details)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [e.entityId, e.eventType, e.actorType, e.actorId ?? null, e.decisionReason ?? null, JSON.stringify(e.details ?? {})],
      );
    };

    it('ложное открытие отклоняется: проходы его не читают, погашенное закрытие снова живое, суженное — с парками (ревью 06.11)', async () => {
      const A = 'a2-rj-a';
      const B = 'a2-rj-b';
      const TITLE = 'Маршруты природных парков закрыты на период межсезонья';
      const full = await alertRow({ type: 'park_closure', externalId: feedId('rj1'), parks: [A], title: TITLE, ageHours: 72 });
      const partial = await alertRow({ type: 'park_closure', externalId: feedId('rj2'), parks: [A, B], title: TITLE, ageHours: 72 });
      const before = (await pool.query<{ e: string }>(`SELECT expires_at::text AS e FROM external_alerts WHERE id::text = $1`, [full])).rows[0]!.e;
      const opening = await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-05/oa2rj', parks: [A], title: 'Маршруты парка открыты', ageHours: 24 });
      // Другое, не отклонённое открытие в окне: проход идёт дальше счёта
      // открытий, и отклонённое обязано отсеиваться в самом отборе.
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-05/oa2rjother', parks: ['a2-rj-other'], title: 'Маршруты другого парка открыты', ageHours: 20 });

      const applied = await applyParkReopenings(q, ledger);
      expect(applied.ended + applied.narrowed).toBe(2);
      expect(await state(full)).toEqual({ parks: [A], live: false, ended_by: 'reopening' });
      expect(await state(partial)).toEqual({ parks: [B], live: true, ended_by: null });

      const res = await rejectParkReopening(q, opening, ledger);
      expect(res.rejected).toBe(true);
      expect([...res.restored_ids].sort()).toEqual([full, partial].sort());
      expect(await state(opening)).toMatchObject({ ended_by: 'admin' });
      // Погашенное — живое с прежним сроком, суженное — с возвращённым парком.
      expect(await state(full)).toEqual({ parks: [A], live: true, ended_by: null });
      expect((await pool.query<{ e: string }>(`SELECT expires_at::text AS e FROM external_alerts WHERE id::text = $1`, [full])).rows[0]!.e).toBe(before);
      expect(await state(partial)).toEqual({ parks: [B, A], live: true, ended_by: null });

      // Отклонённое больше не читает ни один проход: повтор ничего не снимает.
      const again = await applyParkReopenings(q, ledger);
      expect(again.ended + again.narrowed).toBe(0);
      expect(await state(full)).toEqual({ parks: [A], live: true, ended_by: null });
      // Второй раз — уже отклонено; строка не открытие — тоже нет.
      expect((await rejectParkReopening(q, opening, ledger)).rejected).toBe(false);
      expect((await rejectParkReopening(q, full, ledger)).rejected).toBe(false);

      // «Не знаю» отклонённое открытие тоже не глушит: сезонное закрытие
      // истекло, открытие после него было, но его отклонили.
      await alertRow({ type: 'park_closure', externalId: feedId('rj3'), parks: ['a2-u-rejected'], title: 'Маршруты природного парка «Отклонённый» закрыты на период межсезонья', ageHours: HOURS(25), leftHours: -HOURS(4) });
      const late = await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-04/oa2rj2', parks: ['a2-u-rejected'], title: 'Маршруты парка «Отклонённый» открыты', ageHours: HOURS(2) });
      expect((await markParkStatusUnknown(q, ledger)).unknown).not.toContain('a2-u-rejected');
      expect((await rejectParkReopening(q, late, ledger)).rejected).toBe(true);
      expect((await markParkStatusUnknown(q, ledger)).unknown).toContain('a2-u-rejected');
    }, 30_000);

    it('«открыта часть маршрутов» (#4566): прежнее закрытие снято, место не зелёное — «не знаю» называет часть маршрутов', async () => {
      const part = (term: string) => `Открыта часть маршрутов в природных парках: «${term}»`;
      const closed = (term: string) => `Закрыты природные парки: «${term}»`;
      // Сводка 19.12 закрыла парк, сводка 24.12 назвала открытой часть маршрутов.
      const oldClosure = await alertRow({ type: 'park_closure', externalId: feedId('pt1'), parks: ['a2-p-part'], title: closed('Частичный'), ageHours: HOURS(5), leftHours: HOURS(2) });
      const partial = await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-12-24/oa2pt1', parks: ['a2-p-part'], title: part('Частичный'), ageHours: 3 });
      // Парк в обоих списках одной сводки: закрытие того же часа сильнее.
      const sameDay = await alertRow({ type: 'park_closure', externalId: feedId('pt2'), parks: ['a2-p-mixed'], title: closed('Смешанный'), ageHours: 3, leftHours: HOURS(7) });
      const mixedPart = await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-12-24/oa2pt2', parks: ['a2-p-mixed'], title: part('Смешанный'), ageHours: 3 });
      // Обе строки — из одного поста: время публикации у них одно и то же.
      await pool.query(
        `UPDATE external_alerts o SET created_at = c.created_at, last_published_at = c.last_published_at
           FROM external_alerts c WHERE o.id::text = $1 AND c.id::text = $2`, [mixedPart, sameDay],
      );
      // После «части маршрутов» пришло открытие парка целиком: парк известен.
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-12-20/oa2pt3', parks: ['a2-p-full'], title: part('Полный'), ageHours: HOURS(4) });
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-12-24/oa2pt4', parks: ['a2-p-full'], title: 'Маршруты парка «Полный» открыты', ageHours: 3 });
      // «Часть маршрутов» старше сезонного закрытия: основание — закрытие.
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-20/oa2pt5', parks: ['a2-p-older'], title: part('Ранний'), ageHours: HOURS(30) });
      await alertRow({ type: 'park_closure', externalId: feedId('pt6'), parks: ['a2-p-older'], title: 'Маршруты природного парка «Ранний» закрыты на период межсезонья', ageHours: HOURS(25), leftHours: -HOURS(4) });

      const passed = await applyParkReopenings(q, ledger);
      expect(passed.changed_ids).toContain(oldClosure);
      expect(passed.changed_ids).not.toContain(sameDay);
      expect(await state(oldClosure)).toMatchObject({ live: false, ended_by: 'reopening' });
      expect(await state(sameDay)).toMatchObject({ parks: ['a2-p-mixed'], live: true, ended_by: null });

      const res = await markParkStatusUnknown(q, ledger);
      expect(res.unknown).toContain('a2-p-part');
      expect(res.unknown).toContain('a2-p-older');
      expect(res.unknown).not.toContain('a2-p-mixed');
      expect(res.unknown).not.toContain('a2-p-full');

      const row = async (slug: string) => (await pool.query<{ alert_type: string; severity: number; title: string; description: string; parks: string[]; live: boolean; same_base: boolean | null }>(
        `SELECT u.alert_type, u.severity::int AS severity, u.title, u.description, u.affected_parks AS parks,
                u.expires_at > (NOW() AT TIME ZONE 'UTC') AS live,
                (SELECT u.created_at = b.created_at FROM external_alerts b WHERE b.id::text = $2) AS same_base
           FROM external_alerts u WHERE u.external_id = $1`, [`park-unknown/${slug}`, partial],
      )).rows[0];
      const u = (await row('a2-p-part'))!;
      expect(u).toMatchObject({ alert_type: 'park_status_unknown', severity: 1, parks: ['a2-p-part'], live: true, same_base: true });
      expect(u.title).toMatch(/^Парк «Частичный»: открыта часть маршрутов, какие — сводка от \d{2}\.\d{2} не называет$/);
      expect(u.title).not.toMatch(/закрыт/i);
      expect(u.description).toMatch(/Открыт ли маршрут к этому месту, Ведар не знает\. Перед выходом уточните у дирекции парка\./);
      expect((await row('a2-p-older'))!.title).toMatch(/^Статус парка «Ранний» не известен: последняя сезонная сводка от/);
      expect(await row('a2-p-mixed')).toBeUndefined();
      expect(await row('a2-p-full')).toBeUndefined();

      // Основание то же, а строку снял администратор — снова не выводится.
      await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC'), ended_by = 'admin' WHERE external_id = 'park-unknown/a2-p-part'`);
      const held = await markParkStatusUnknown(q, ledger);
      expect(held.held_by_admin).toContain('a2-p-part');
      expect(held.unknown).not.toContain('a2-p-part');

      // Сводку «часть маршрутов» отклонили: закрытие 19.12 возвращается.
      expect((await rejectParkReopening(q, partial, ledger)).restored_ids).toContain(oldClosure);
      expect(await state(oldClosure)).toMatchObject({ parks: ['a2-p-part'], live: true, ended_by: null });
    }, 30_000);

    it('более поздняя сводка о закрытии между чтением и записью прохода — парк не снимается (сверка основания)', async () => {
      const A = 'a2-rc-a';
      const B = 'a2-rc-b';
      const closure = await alertRow({ type: 'park_closure', externalId: feedId('rc1'), parks: [A, B], title: 'Маршруты природных парков закрыты на период межсезонья', ageHours: 72 });
      await alertRow({ type: 'park_reopening', externalId: 'visitkamchatka/2026-11-05/oa2rc', parks: [A], title: 'Маршруты парка открыты', ageHours: 24 });
      let reads = 0;
      const racing = async <T,>(sql: string, params: unknown[]) => {
        const r = await pool.query(sql, params);
        // То, что делает saveEvent с повтором сводки, опубликованным ПОСЛЕ
        // открытия: основание сдвигается вперёд.
        if (++reads === 2) {
          await pool.query(
            `UPDATE external_alerts SET last_published_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 hour' WHERE id::text = $1`, [closure],
          );
        }
        return r as unknown as { rows: T[] };
      };
      const res = await applyParkReopenings(racing, ledger);
      expect(res.changed_ids).not.toContain(closure);
      expect(await state(closure)).toEqual({ parks: [A, B], live: true, ended_by: null });
    }, 30_000);

    it('«не знаю» после сезонного и оперативного закрытия — дата СЕЗОННОЙ сводки, а не последней', async () => {
      await alertRow({ type: 'park_closure', externalId: feedId('tw1'), parks: ['a2-u-twice'], title: 'Маршруты природного парка «Двойной» закрыты на период межсезонья', ageHours: HOURS(25), leftHours: -HOURS(4) });
      await alertRow({ type: 'park_closure', externalId: feedId('tw2'), parks: ['a2-u-twice'], title: 'Приостановлено посещение маршрутов в природном парке «Двойной» из-за циклона', ageHours: HOURS(5), leftHours: -HOURS(3) });
      const res = await markParkStatusUnknown(q, ledger);
      expect(res.unknown).toContain('a2-u-twice');
      const row = (await pool.query<{ title: string; base_days: number }>(
        `SELECT title, round(EXTRACT(EPOCH FROM ((NOW() AT TIME ZONE 'UTC') - created_at)) / 86400)::int AS base_days
           FROM external_alerts WHERE external_id = 'park-unknown/a2-u-twice'`,
      )).rows[0]!;
      expect(row.base_days, 'основание — сезонная сводка 25 суток назад, не циклон 5 суток назад').toBe(25);
      expect(row.title).toMatch(/^Статус парка «Двойной» не известен: последняя сезонная сводка от /);
    }, 30_000);

    it('строку «не знаю», заведённую соседним прогоном после нашего чтения, наш проход не гасит', async () => {
      // Живая строка без основания, которую наш проход прочитал: её он гасит
      // законно — значит, гашение в этом прогоне идёт, и проверка ниже не
      // пустая.
      await pool.query(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                      created_at, last_published_at, expires_at, external_id)
         VALUES ('park_status_unknown', 1, 'Статус парка «Прежний» не известен (тест)', '', '{}', ARRAY['a2-u-stale'],
                 (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day',
                 'park-unknown/a2-u-stale')`,
      );
      let reads = 0;
      const racing = async <T,>(sql: string, params: unknown[]) => {
        const r = await pool.query(sql, params);
        // Пятый запрос прохода — чтение существующих строк «не знаю»; сразу
        // после него соседний прогон заводит свою.
        if (++reads === 5) {
          await pool.query(
            `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                          created_at, last_published_at, expires_at, external_id)
             VALUES ('park_status_unknown', 1, 'Статус парка «Гонка» не известен (тест)', '', '{}', ARRAY['a2-u-race'],
                     (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day',
                     'park-unknown/a2-u-race')`,
          );
        }
        return r as unknown as { rows: T[] };
      };
      const res = await markParkStatusUnknown(racing, ledger);
      expect(res.ended).toContain('a2-u-stale');
      const live = (await pool.query<{ live: boolean }>(
        `SELECT expires_at > (NOW() AT TIME ZONE 'UTC') AS live FROM external_alerts WHERE external_id = 'park-unknown/a2-u-race'`,
      )).rows[0];
      expect(live?.live).toBe(true);
    }, 30_000);
    // Слово владельца 19.11 «go» (#3487): закрытие троп парка на межсезонье —
    // жёлтый с причиной, а не «Сегодня там опасно»; закрытие с названной
    // опасностью — красный, как было. Тот же SQL крона и то же чтение
    // межсезонных закрытий, что перед ним.
    it('межсезонное закрытие парка — жёлтый с причиной park_season; циклон, повтор с опасностью и обрезанный текст — красный (#3487)', async () => {
      const PARKS = [
        { slug: 'a2-s-winter', name: 'Природный парк «Зимовье»', term: 'Зимовье' },
        { slug: 'a2-s-storm', name: 'Природный парк «Буревой»', term: 'Буревой' },
        { slug: 'a2-s-mixed', name: 'Природный парк «Двоякий»', term: 'Двоякий' },
        { slug: 'a2-s-clip', name: 'Природный парк «Обрезной»', term: 'Обрезной' },
        { slug: 'a2-s-crowd', name: 'Природный парк «Людный»', term: 'Людный' },
        { slug: 'a2-s-volc', name: 'Природный парк «Вулканный»', term: 'Вулканный' },
      ];
      const placeOf = (term: string, i: number) => ({
        id: `Природный парк ${term} (тест)`, ark: `c0000000-0000-4000-8000-0000000000b${i}`, lat: 53.1 + i / 100, lng: 158.1,
      });
      const P = Object.fromEntries(PARKS.map((p, i) => [p.slug, placeOf(p.term, i + 1)]));
      for (const p of PARKS) {
        await pool.query(`INSERT INTO parks (slug, display_name, search_term) VALUES ($1, $2, $3) ON CONFLICT (slug) DO NOTHING`, [p.slug, p.name, p.term]);
        const pl = P[p.slug];
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible) VALUES ($1, $1, $2, $3, $4, 'lake', 'avachinsky', TRUE)`,
          [pl.id, pl.lat, pl.lng, pl.ark],
        );
        await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [pl.ark]);
      }
      try {
        const winter = await alertRow({ type: 'park_closure', externalId: feedId('s1'), parks: ['a2-s-winter'], ageHours: 24,
          title: 'Маршруты природного парка «Зимовье» закрыты на период межсезонья' });
        await alertRow({ type: 'park_closure', externalId: feedId('s2'), parks: ['a2-s-storm'], ageHours: 24,
          title: 'Из-за циклона приостановлено посещение маршрутов природного парка «Буревой» на период межсезонья' });
        // Два поста с одним заголовком: у второго в описании названа опасность.
        const MIXED = 'Маршруты природного парка «Двоякий» закрыты на период межсезонья';
        await alertRow({ type: 'park_closure', externalId: feedId('s3'), parks: ['a2-s-mixed'], ageHours: 24, title: MIXED });
        const mixedStorm = await alertRow({ type: 'park_closure', externalId: feedId('s4'), parks: ['a2-s-mixed'], ageHours: 12, title: MIXED });
        await pool.query(`UPDATE external_alerts SET description = 'Порывы ветра до 30 м/с' WHERE id::text = $1`, [mixedStorm]);
        // Заголовок обрезан при записи: слово опасности могло остаться за обрезом.
        const clipped = ('Маршруты природного парка «Обрезной» закрыты на период межсезонья. ' + 'Подробности в сводке. '.repeat(10)).slice(0, 200);
        await alertRow({ type: 'park_closure', externalId: feedId('s5'), parks: ['a2-s-clip'], ageHours: 24, title: clipped });
        // Жёлтый раньше межсезонья решила заполненность — причина не пишется.
        await alertRow({ type: 'park_closure', externalId: feedId('s6'), parks: ['a2-s-crowd'], ageHours: 24,
          title: 'Маршруты природного парка «Людный» закрыты на период межсезонья' });
        await pool.query(`UPDATE location_real_time_status SET tourists_today = 40 WHERE agent_route_id = $1`, [P['a2-s-crowd'].ark]);
        // #3607: заголовок — межсезонный, опасность только в описании сводки
        // (парк «Ключевской», сводка Минтура 16.10). Рядом — межсезонное
        // закрытие того же парка.
        const VOLC_TITLE = 'Природный парк «Вулканный» — маршруты закрыты на зимний сезон';
        const volc = await alertRow({ type: 'park_closure', externalId: feedId('s7'), parks: ['a2-s-volc'], ageHours: 24, title: VOLC_TITLE });
        await pool.query(
          `UPDATE external_alerts SET description = 'Сводка министерства туризма: в парке «Вулканный» маршруты закрыты на зимний сезон, передвижение в районах вулканов крайне опасно.' WHERE id::text = $1`,
          [volc],
        );
        await alertRow({ type: 'park_closure', externalId: feedId('s8'), parks: ['a2-s-volc'], ageHours: 24,
          title: 'Маршруты природного парка «Вулканный» закрыты на период межсезонья' });

        await recomputeStatus();
        const w = await statusOf(P['a2-s-winter'].ark);
        expect(w).toMatchObject({ status: 'yellow', reason: 'park_season', sev: 2 });
        expect(w.alerts).toContain('Маршруты природного парка «Зимовье» закрыты на период межсезонья');
        expect(await statusOf(P['a2-s-storm'].ark)).toMatchObject({ status: 'red', reason: 'place_alert' });
        expect(await statusOf(P['a2-s-mixed'].ark)).toMatchObject({ status: 'red', reason: 'place_alert' });
        expect(await statusOf(P['a2-s-clip'].ark)).toMatchObject({ status: 'red', reason: 'place_alert' });
        expect(await statusOf(P['a2-s-crowd'].ark)).toMatchObject({ status: 'yellow', reason: 'capacity' });
        // Красный по опасности из описания — и опасность названа первой строкой.
        const v = await statusOf(P['a2-s-volc'].ark);
        expect(v).toMatchObject({ status: 'red', reason: 'place_alert' });
        expect(v.alerts).toEqual([
          `${VOLC_TITLE}: передвижение в районах вулканов крайне опасно`,
          'Маршруты природного парка «Вулканный» закрыты на период межсезонья',
        ]);
        const dv = await getGuardianContextDetailed('Природный парк Вулканный (тест)');
        expect(dv.text).toContain('передвижение в районах вулканов крайне опасно');
        // Читатели, ищущие тревогу места по заголовку (офлайн-пакет маршрута,
        // уборка тревог), находят и строку с дописанной опасностью (ревью #3631).
        const found = await pool.query<{ id: string }>(
          `SELECT ea.id::text AS id
             FROM location_real_time_status lrs
             JOIN external_alerts ea ON EXISTS (SELECT 1 FROM unnest(lrs.active_alerts) AS line WHERE ${alertLineIsTitleSql('line', 'ea.title')})
            WHERE lrs.agent_route_id = $1`,
          [P['a2-s-volc'].ark],
        );
        expect(found.rows.map((r) => r.id)).toContain(volc);

        // Кузьмич и MCP читают ту же строку: причина — полем и словами карточки.
        const d = await getGuardianContextDetailed('Природный парк Зимовье (тест)');
        const st = d.places.find((x) => x.name === P['a2-s-winter'].id);
        expect(st).toMatchObject({ level: 'yellow', color: 'yellow', reason: 'park_season' });
        expect(d.text).toContain(`${PARK_SEASON_ANSWER}. ${PARK_SEASON_NOTE}`);

        // Закрытие снято — причины нет, место зелёное.
        await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 second' WHERE id::text = $1`, [winter]);
        await recomputeStatus();
        expect(await statusOf(P['a2-s-winter'].ark)).toMatchObject({ status: 'green', reason: null });

        // Словарь причины держит база.
        await expect(pool.query(`UPDATE location_real_time_status SET status_reason = 'other' WHERE agent_route_id = $1`, [P['a2-s-winter'].ark]))
          .rejects.toMatchObject({ code: '23514' });
      } finally {
        const arks = Object.values(P).map((x) => x.ark);
        await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [arks]);
        await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [Object.values(P).map((x) => x.id)]);
        await pool.query(`DELETE FROM parks WHERE slug = ANY($1::text[])`, [PARKS.map((p) => p.slug)]);
      }
    }, 30_000);
    // Слово владельца 19.11 «Да, вариант 2»: строка сводки Минтура «„Налычево“
    // и „Южно-Камчатский“, „Быстринский“ — маршруты закрыты» не называет ни
    // сезона, ни причины. Межсезонной её делает живое межсезонное закрытие
    // КАЖДОГО названного парка; иначе — красный, как было.
    it('закрытие без причины при живом межсезонном тех же парков — жёлтый; без покрытия, с половинным покрытием и «временно» — красный', async () => {
      const PARKS = [
        { slug: 'a2-b-cover1', name: 'Природный парк «Покровный»', term: 'Покровный' },
        { slug: 'a2-b-cover2', name: 'Природный парк «Укрытый»', term: 'Укрытый' },
        { slug: 'a2-b-alone', name: 'Природный парк «Одинокий»', term: 'Одинокий' },
        { slug: 'a2-b-half', name: 'Природный парк «Половинный»', term: 'Половинный' },
        { slug: 'a2-b-sudden', name: 'Природный парк «Внезапный»', term: 'Внезапный' },
      ];
      const placeOf = (term: string, i: number) => ({
        id: `Природный парк ${term} (тест)`, ark: `c0000000-0000-4000-8000-0000000000c${i}`, lat: 53.3 + i / 100, lng: 158.2,
      });
      const P = Object.fromEntries(PARKS.map((p, i) => [p.slug, placeOf(p.term, i + 1)]));
      for (const p of PARKS) {
        await pool.query(`INSERT INTO parks (slug, display_name, search_term) VALUES ($1, $2, $3) ON CONFLICT (slug) DO NOTHING`, [p.slug, p.name, p.term]);
        const pl = P[p.slug];
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible) VALUES ($1, $1, $2, $3, $4, 'lake', 'avachinsky', TRUE)`,
          [pl.id, pl.lat, pl.lng, pl.ark],
        );
        await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [pl.ark]);
      }
      try {
        // Межсезонное закрытие дирекции: три парка с местами и один без места.
        const season = await alertRow({ type: 'park_closure', externalId: feedId('b1'), parks: ['a2-b-cover1', 'a2-b-cover2', 'a2-b-cover3', 'a2-b-sudden'], ageHours: 48,
          title: 'Маршруты природных парков «Покровный», «Укрытый», «Внезапный» закрыты на период межсезонья' });
        // Строки сводки Минтура: без сезона и без причины, с периодом и источником.
        const CITE = 'Период сводки: 09:00 12.11–09:00 19.11. Источник: https://kamgov.example/mintur/1';
        const bare = async (tag: string, parks: string[], title: string) => {
          const id = await alertRow({ type: 'park_closure', externalId: feedId(tag), parks, ageHours: 24, title });
          await pool.query(`UPDATE external_alerts SET description = $2 WHERE id::text = $1`, [id, `${title} ${CITE}`]);
          return id;
        };
        // Имена в тексте — настоящие парки сети: правило текста их и ждёт.
        // Привязка к местам сцены — по affected_parks, а не по тексту.
        await bare('b2', ['a2-b-cover1', 'a2-b-cover2'], 'Природный парк «Налычево» и «Быстринский» — маршруты закрыты');
        await bare('b3', ['a2-b-alone'], 'Природный парк «Ключевской» — маршруты закрыты');
        // Один из двух парков межсезонным закрытием не покрыт.
        await bare('b4', ['a2-b-cover3', 'a2-b-half'], 'Природный парк «Южно-Камчатский» и «Вилючинский» — маршруты закрыты');
        // «Временно» — признак внезапного закрытия: покрытие не помогает.
        await bare('b5', ['a2-b-sudden'], 'Природный парк «Налычево» — маршруты временно закрыты');

        await recomputeStatus();
        const c1 = await statusOf(P['a2-b-cover1'].ark);
        expect(c1).toMatchObject({ status: 'yellow', reason: 'park_season', sev: 2 });
        expect(c1.alerts).toContain('Природный парк «Налычево» и «Быстринский» — маршруты закрыты');
        expect(await statusOf(P['a2-b-cover2'].ark)).toMatchObject({ status: 'yellow', reason: 'park_season' });
        expect(await statusOf(P['a2-b-alone'].ark)).toMatchObject({ status: 'red', reason: 'place_alert' });
        expect(await statusOf(P['a2-b-half'].ark)).toMatchObject({ status: 'red', reason: 'place_alert' });
        expect(await statusOf(P['a2-b-sudden'].ark)).toMatchObject({ status: 'red', reason: 'place_alert' });

        // Межсезонное закрытие снято — голая строка снова красит красным.
        await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 second' WHERE id::text = $1`, [season]);
        await recomputeStatus();
        expect(await statusOf(P['a2-b-cover1'].ark)).toMatchObject({ status: 'red', reason: 'place_alert' });
      } finally {
        const arks = Object.values(P).map((x) => x.ark);
        await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [arks]);
        await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [Object.values(P).map((x) => x.id)]);
        await pool.query(`DELETE FROM parks WHERE slug = ANY($1::text[])`, [PARKS.map((p) => p.slug)]);
      }
    }, 30_000);

    // #5108 (01.01): одна лавинная опасность стояла у места тремя строками.
    // Сводятся только объявления по краю с теми же датами и того же уровня.
    it('одно лавинное объявление разными словами — одна строка у места; другие даты и место — свои', async () => {
      const ark = 'c0000000-0000-4000-8000-0000000000e1';
      const id = 'Лавинный склон (тест 5108)';
      const AV = [
        'О лавинной опасности, которая будет действовать на территории края со 2 по 5 января',
        'Со 2 по 5 января на территории края будет действовать лавинная опасность',
        'Экстренное предупреждение на 2-5 января 2027 г. (лавинная опасность)',
      ];
      const LATER = 'Со 7 по 9 января на территории края будет действовать лавинная опасность';
      const KRONOTSKY = 'Кроме того, лавинная опасность объявлена на территориях Кроноцкого заповедника';
      await pool.query(`INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible) VALUES ($1, $1, 56.3, 160.9, $2, 'mountain', 'test5108', TRUE)`, [id, ark]);
      await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [ark]);
      try {
        for (const [i, title] of [...AV, LATER, KRONOTSKY].entries()) {
          const r = await pool.query<{ id: string }>(
            `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, expires_at, source_url, external_id)
             VALUES ('avalanche', 2, $1, '', ARRAY['test5108'], (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day', 'https://t.me/s/x/1', $2)
             RETURNING id::text AS id`, [title, `test5108/${i}`]);
          made.push(r.rows[0]!.id);
        }
        await recomputeStatus();
        const s = await statusOf(ark);
        expect(s.alerts.filter((a) => AV.includes(a))).toHaveLength(1);
        expect(s.alerts).toEqual(expect.arrayContaining([LATER, KRONOTSKY]));
        expect(s.alerts).toHaveLength(3);
        expect(s).toMatchObject({ status: 'yellow', reason: 'regional_mchs', sev: 2 });
      } finally {
        await pool.query(`DELETE FROM external_alerts WHERE external_id LIKE 'test5108/%'`);
        await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = $1`, [ark]);
        await pool.query(`DELETE FROM places WHERE id = $1`, [id]);
      }
    }, 30_000);

    // #4244 (08.12): у мест под закрытием парков стояли две строки рядом —
    // сводка 03.12 «…— маршруты закрыты» и прежняя «…— закрыты на осенний
    // период». Закрытие тех же парков того же уровня — одно событие: у места
    // остаётся последняя сводка, цвет тот же. Другой набор парков, другой
    // уровень — своя строка, как прежде; один заголовок — одна строка.
    it('закрытие тех же парков другими словами — одна строка, последняя сводка; другой набор и другой уровень — свои строки', async () => {
      const PARKS = [
        { slug: 'a2-d-one', name: 'Природный парк «Первый»', term: 'Первый' },
        { slug: 'a2-d-two', name: 'Природный парк «Второй»', term: 'Второй' },
        { slug: 'a2-d-lvl', name: 'Природный парк «Уровневый»', term: 'Уровневый' },
        { slug: 'a2-d-red', name: 'Природный парк «Красный»', term: 'Красный' },
      ];
      const placeOf = (term: string, i: number) => ({
        // Далеко от точек соседних сцен: дорожная тревога выше привязана радиусом 30 км.
        id: `Природный парк ${term} (тест)`, ark: `c0000000-0000-4000-8000-0000000000d${i}`, lat: 56.0 + i / 100, lng: 160.5,
      });
      const P = Object.fromEntries(PARKS.map((p, i) => [p.slug, placeOf(p.term, i + 1)]));
      for (const p of PARKS) {
        await pool.query(`INSERT INTO parks (slug, display_name, search_term) VALUES ($1, $2, $3) ON CONFLICT (slug) DO NOTHING`, [p.slug, p.name, p.term]);
        const pl = P[p.slug];
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible) VALUES ($1, $1, $2, $3, $4, 'lake', 'avachinsky', TRUE)`,
          [pl.id, pl.lat, pl.lng, pl.ark],
        );
        await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [pl.ark]);
      }
      try {
        // Как на проде: прежняя сводка — «на осенний период» (межсезонная по
        // тексту), новая — голая строка Минтура тех же парков в другом порядке.
        const AUTUMN = 'Природный парк «Налычево», «Южно-Камчатский» и «Вилючинский» — маршруты закрыты на осенний период';
        const BARE = 'Природный парк «Вилючинский», «Налычево», «Южно-Камчатский» — маршруты закрыты';
        await alertRow({ type: 'park_closure', externalId: feedId('d1'), parks: ['a2-d-one', 'a2-d-two'], title: AUTUMN, ageHours: HOURS(12) });
        await alertRow({ type: 'park_closure', externalId: feedId('d2'), parks: ['a2-d-two', 'a2-d-one'], title: BARE, ageHours: HOURS(6) });
        // Другой набор парков — другое событие.
        const ONLY_ONE = 'Природный парк «Налычево» — маршруты закрыты';
        await alertRow({ type: 'park_closure', externalId: feedId('d3'), parks: ['a2-d-one'], title: ONLY_ONE, ageHours: HOURS(3) });
        // Тот же набор, другой уровень — обе строки; один заголовок дважды — одна.
        const LVL_AUTUMN = 'Природный парк «Быстринский» — маршруты закрыты на осенний период';
        // Оба межсезонные по тексту: строки различает только уровень.
        const LVL_RED = 'Природный парк «Быстринский» — маршруты закрыты на зимний сезон';
        await alertRow({ type: 'park_closure', externalId: feedId('d4'), parks: ['a2-d-lvl'], title: LVL_AUTUMN, ageHours: HOURS(12) });
        await alertRow({ type: 'park_closure', externalId: feedId('d5'), parks: ['a2-d-lvl'], title: LVL_RED, ageHours: HOURS(6), severity: 3 });
        await alertRow({ type: 'park_closure', externalId: feedId('d6'), parks: ['a2-d-lvl'], title: LVL_RED, ageHours: HOURS(2), severity: 2 });

        // Красные закрытия с причиной в заголовке не сводятся: причина пропала бы.
        const BEAR = 'Природный парк «Кроноцкий» — маршруты закрыты из-за медведя';
        const ASH = 'Природный парк «Кроноцкий» — маршруты закрыты из-за пеплопада';
        await alertRow({ type: 'park_closure', externalId: feedId('d7'), parks: ['a2-d-red'], title: BEAR, ageHours: HOURS(4) });
        await alertRow({ type: 'park_closure', externalId: feedId('d8'), parks: ['a2-d-red'], title: ASH, ageHours: HOURS(1) });

        await recomputeStatus();
        const red = await statusOf(P['a2-d-red'].ark);
        expect([...red.alerts].sort()).toEqual([ASH, BEAR].sort());
        expect(red.status).toBe('red');
        const two = await statusOf(P['a2-d-two'].ark);
        expect(two.alerts).toEqual([BARE]);
        expect(two).toMatchObject({ status: 'yellow', reason: 'park_season' });
        const one = await statusOf(P['a2-d-one'].ark);
        expect([...one.alerts].sort()).toEqual([BARE, ONLY_ONE].sort());
        expect(one.alerts).not.toContain(AUTUMN);
        const lvl = await statusOf(P['a2-d-lvl'].ark);
        expect([...lvl.alerts].sort()).toEqual([LVL_AUTUMN, LVL_RED].sort());
        expect(lvl.sev).toBe(3);

        // Новая сводка истекла — у места снова прежняя: она всё ещё действует.
        await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 second' WHERE external_id = $1`, [feedId('d2')]);
        await recomputeStatus();
        expect((await statusOf(P['a2-d-two'].ark)).alerts).toEqual([AUTUMN]);
      } finally {
        const arks = Object.values(P).map((x) => x.ark);
        await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [arks]);
        await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [Object.values(P).map((x) => x.id)]);
        await pool.query(`DELETE FROM parks WHERE slug = ANY($1::text[])`, [PARKS.map((p) => p.slug)]);
      }
    }, 30_000);

    /**
     * #3904, слово владельца 30.11 («3б»): землетрясение называется с глубиной
     * очага. 28.11 строка места и ответ агенту называли толчок одним
     * заголовком «… — 72 км от Петропавловска-Камчатского»: расстояние до
     * эпицентра есть, глубины нет.
     */
    it('землетрясение: строка места и строка маршрута называют глубину очага, одна и та же; без глубины — заголовок как есть', async () => {
      const PLACE = { id: 'Перевал у очага (тест 3904)', ark: 'c0000000-0000-4000-8000-0000000039a4', lat: 54.60, lng: 159.90 };
      // Место без единой тревоги: далеко от очага, своя зона.
      const CALM = { id: 'Тихое место (тест 3904)', ark: 'c0000000-0000-4000-8000-0000000039a5', lat: 60.40, lng: 166.00 };
      const ROUTE = 'd0000000-0000-4000-8000-0000000039a4';
      const DEEP = 'Землетрясение ML 6.6 — 12 км от перевала (тест 3904, глубина записана)';
      const BARE = 'Землетрясение ML 6.4 — 12 км от перевала (тест 3904, глубины нет)';
      const SHALLOW = 'Землетрясение ML 6.0 — 12 км от перевала (тест 3904, очаг у поверхности)';
      const WEATHER = 'Штормовое предупреждение у перевала (тест 3904)';
      try {
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
           VALUES ($1, $1, $2, $3, $4, 'lake', 'eastern', TRUE)`,
          [PLACE.id, PLACE.lat, PLACE.lng, PLACE.ark],
        );
        await pool.query(`INSERT INTO location_real_time_status (agent_route_id) VALUES ($1)`, [PLACE.ark]);
        await pool.query(
          `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
           VALUES ($1, $1, $2, $3, $4, 'lake', 'test_calm_3904', TRUE)`,
          [CALM.id, CALM.lat, CALM.lng, CALM.ark],
        );
        // Прежняя строка тревоги: пересчёт обязан её снять, а не оставить.
        await pool.query(
          `INSERT INTO location_real_time_status (agent_route_id, active_alerts, alert_severity) VALUES ($1, ARRAY['прежняя тревога'], 2)`,
          [CALM.ark],
        );
        await pool.query(
          `INSERT INTO kamchatka_routes (id, category, title, zone, lat, lng, is_visible)
           VALUES ($1, 'trekking', 'Тропа через перевал у очага (тест 3904)', 'eastern', $2, $3, TRUE)`,
          [ROUTE, PLACE.lat, PLACE.lng],
        );
        // Очаг в ~12 км от места: балл выше порога при любой из трёх глубин.
        const at = { lat: PLACE.lat + 0.1, lng: PLACE.lng + 0.05 };
        made.push(await insertAlert({ type: 'earthquake', title: DEEP, zones: [], ...at, magnitude: 6.6, depthKm: 40.5 }));
        made.push(await insertAlert({ type: 'earthquake', title: BARE, zones: [], ...at, magnitude: 6.4 }));
        made.push(await insertAlert({ type: 'earthquake', title: SHALLOW, zones: [], ...at, magnitude: 6.0, depthKm: 0.4 }));
        // Не землетрясение с числом в колонке глубины: хвоста нет.
        const weather = await insertAlert({ type: 'weather', title: WEATHER, zones: ['eastern'], depthKm: 33 });
        made.push(weather);

        await recomputeStatus();
        const place = await statusOf(PLACE.ark);
        expect(place.status).toBe('red');
        const withDepth = `${DEEP}: глубина очага 41 км`;
        const nearSurface = `${SHALLOW}: глубина очага менее 1 км`;
        // Слова — те же, что строит TS: одна формулировка на SQL и на код.
        expect(alertLineWithQuakeDepth(DEEP, 'earthquake', 40.5)).toBe(withDepth);
        expect(alertLineWithQuakeDepth(SHALLOW, 'earthquake', 0.4)).toBe(nearSurface);
        expect(place.alerts).toContain(withDepth);
        expect(place.alerts).toContain(nearSurface);
        expect(place.alerts).toContain(BARE);
        expect(place.alerts).toContain(WEATHER);
        expect(place.alerts).not.toContain(DEEP);
        expect(place.alerts.filter((l) => l.includes('глубина очага'))).toHaveLength(2);
        // Место без тревог получает пустой список, а не пустую строку тревоги:
        // заголовка нет — и строки нет.
        expect((await statusOf(CALM.ark)).alerts).toEqual([]);

        // Маршрут через то же место называет толчок той же строкой: об одном
        // толчке место и маршрут говорят одними словами.
        const q3904: QueryFn = (sql, params) => pool.query(sql, params) as never;
        const signals = await collectRouteSignals(ROUTE, { query: q3904, month: 11 });
        expect(signals.alerts, 'запрос предупреждений маршрута не выполнился').not.toBeNull();
        const routeLines = signals.alerts!.map((a) => a.title);
        for (const line of [withDepth, nearSurface, BARE]) expect(routeLines, line).toContain(line);
        expect(routeLines).not.toContain(DEEP);
        expect(signals.alerts!.find((a) => a.title === withDepth)?.type).toBe('earthquake');

        // Читатели, ищущие тревогу места по заголовку, находят и строку с
        // глубиной — тем же правилом, что строку закрытия с опасностью.
        const found = await pool.query<{ title: string }>(
          `SELECT ea.title
             FROM location_real_time_status lrs
             JOIN external_alerts ea ON EXISTS (SELECT 1 FROM unnest(lrs.active_alerts) AS line WHERE ${alertLineIsTitleSql('line', 'ea.title')})
            WHERE lrs.agent_route_id = $1`,
          [PLACE.ark],
        );
        expect(found.rows.map((r) => r.title)).toEqual(expect.arrayContaining([BARE, DEEP, SHALLOW, WEATHER]));

        // Кузьмич и MCP читают ту же строку места.
        const d = await getGuardianContextDetailed(PLACE.id);
        expect(d.text).toContain(withDepth);
      } finally {
        await pool.query(`DELETE FROM location_real_time_status WHERE agent_route_id = ANY($1::uuid[])`, [[PLACE.ark, CALM.ark]]);
        await pool.query(`DELETE FROM kamchatka_routes WHERE id = $1`, [ROUTE]);
        await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [[PLACE.id, CALM.id]]);
      }
    }, 30_000);

    it('фраза глубины в SQL и в коде — одна: округление, «менее 1 км», пустота вне (0; 700]', async () => {
      const depths: Array<number | null> = [null, -3, 0, 0.04, 0.4, 0.5, 1.4, 1.5, 2.5, 12.4, 40.5, 188.5, 189.1, 699.9, 700, 700.1, 900];
      for (const d of depths) {
        const { rows } = await pool.query<{ phrase: string | null }>(
          `SELECT ${quakeDepthPhraseSql('$1::numeric')} AS phrase`, [d],
        );
        expect(rows[0].phrase, String(d)).toBe(quakeDepthPhrase(d));
      }
      // Заголовка нет (точка без тревог) — строки нет, что бы ни стояло в глубине.
      const { rows: none } = await pool.query<{ line: string | null }>(
        `SELECT ${alertLineWithQuakeDepthSql('NULL::text', "'earthquake'::text", '40.5::numeric')} AS line`,
      );
      expect(none[0].line).toBeNull();
    });
  });

  describe('планер видит закрытие парка на днях плана (разбор 06.11)', () => {
    // До этой правки движок планера читал из тревог только извержение и
    // дорогу: день в закрытом Налычево собирался как обычный — и на сайте, и у
    // агента. Привязка дня к парку — тем же PARK_SCOPED_SQL, что красит места.
    const q = async <T,>(sql: string, params: unknown[]) => (await pool.query(sql, params)) as unknown as { rows: T[] };
    const ids: { op?: string; viaRoute?: string; viaPlace?: string; outside?: string; closure?: string; unknown?: string } = {};
    const OUTSIDE_ROUTE_ID = 'd0000000-0000-4000-8000-0000000000f1';
    const SEASONAL = 'Маршруты природного парка «Налычево» закрыты на период межсезонья (тест планера)';

    beforeAll(async () => {
      ids.op = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Оператор планера (тест)', 'operator', '{}') RETURNING id::text AS id`,
      )).rows[0]!.id;
      await pool.query(
        `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible)
         VALUES ($1, 'trekking', 'Прогулка по набережной (тест планера)', 'avachinsky', TRUE)`,
        [OUTSIDE_ROUTE_ID],
      );
      const tour = async (title: string, routeId: string | null, placeId: string | null) => (await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (operator_id, title, route_id, main_place_id) VALUES ($1::uuid, $2, $3::uuid, $4) RETURNING id::text AS id`,
        [ids.op, title, routeId, placeId],
      )).rows[0]!.id;
      ids.viaRoute = await tour('Тур по маршруту парка (тест)', PARK_ROUTE_ID, null);
      ids.viaPlace = await tour('Тур к месту парка (тест)', null, ON_PARK_ROUTE.id);
      ids.outside = await tour('Тур по городу (тест)', OUTSIDE_ROUTE_ID, CITY.id);
      // Сводка двое суток назад, срок — 21 сутки вперёд (держание A1).
      ids.closure = (await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                      created_at, last_published_at, expires_at, source_url, external_id)
         VALUES ('park_closure', 2, $1, '', '{}', ARRAY['nalychevo'],
                 (NOW() AT TIME ZONE 'UTC') - INTERVAL '2 days', (NOW() AT TIME ZONE 'UTC') - INTERVAL '2 days',
                 (NOW() AT TIME ZONE 'UTC') + INTERVAL '19 days', 'https://t.me/s/visitkamchatka41/1', 'visitkamchatka/2026-11-04/tplanner')
         RETURNING id::text AS id`,
        [SEASONAL],
      )).rows[0]!.id;
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [[ids.closure, ids.unknown].filter(Boolean)]);
      await pool.query(`DELETE FROM operator_tours WHERE id::text = ANY($1::text[])`, [[ids.viaRoute, ids.viaPlace, ids.outside]]);
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = $1::uuid`, [OUTSIDE_ROUTE_ID]);
      await pool.query(`DELETE FROM partners WHERE id = $1::uuid`, [ids.op]);
    });

    it('запрос находит маршрут дня, тур по маршруту и тур по главному месту — и не находит город', async () => {
      const rows = await loadPlanParkAlerts(q, {
        routeIds: [PARK_ROUTE_ID, OUTSIDE_ROUTE_ID],
        tourIds: [ids.viaRoute!, ids.viaPlace!, ids.outside!],
      });
      const mine = rows.filter((r) => r.alert_id === ids.closure);
      const refs = mine.map((r) => `${r.ref_kind}:${r.ref_id}`).sort();
      expect(refs).toEqual([`route:${PARK_ROUTE_ID}`, `tour:${ids.viaRoute}`, `tour:${ids.viaPlace}`].sort());
      expect(mine.every((r) => r.alert_type === 'park_closure' && r.title === SEASONAL)).toBe(true);
    });

    it('план: день в парке — закрытие первой строкой дня и критическим предупреждением; после срока — «статус не известен»; город — ничего', async () => {
      const dayIso = (offset: number) => new Date(Date.now() + 12 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
      const days = [
        { day: 1, title: 'Таловская тропа', dayWarnings: ['Возьмите треккинговые палки.'], routeId: PARK_ROUTE_ID },
        { day: 2, title: 'Тур по маршруту парка', dayWarnings: [], realTour: { tourId: ids.viaRoute! } },
        { day: 3, title: 'Тур по городу', dayWarnings: [], realTour: { tourId: ids.outside! } },
      ];
      // День 2 — через месяц: закрытие к тому дню уже истечёт, но оно сезонное.
      const dates: Record<number, string> = { 1: dayIso(1), 2: dayIso(30), 3: dayIso(2) };
      const res = await applyPlanParkStatus(days, (n) => dates[n] ?? null, q);
      expect(res.unread).toBe(false);
      expect(days[0]!.dayWarnings[0]).toMatch(/^Закрытие парка по сводке от \d{2}\.\d{2}: «Маршруты природного парка «Налычево» закрыты/);
      expect(days[0]!.dayWarnings[1]).toBe('Возьмите треккинговые палки.');
      expect(days[1]!.dayWarnings[0]).toMatch(/^Статус парка на этот день не известен: сводка от \d{2}\.\d{2} сообщала о закрытии маршрутов без даты открытия/);
      expect(days[2]!.dayWarnings).toEqual([]);
      expect(res.warnings[0]).toMatchObject({ severity: 'critical' });
      expect(res.warnings[0]!.message).toMatch(/^День 1: Закрытие парка/);
      expect(res.warnings.some((w) => w.severity === 'important' && /^День 2: Статус парка на этот день не известен/.test(w.message))).toBe(true);
    });

    it('«статус парка не известен» тоже доходит до дня плана; отказ чтения — «проверить не удалось», а не тишина', async () => {
      ids.unknown = (await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, affected_parks,
                                      created_at, last_published_at, expires_at, external_id)
         VALUES ('park_status_unknown', 1, 'Статус парка «Налычево» не известен: последняя сезонная сводка от 01.11 (тест)', '', '{}', ARRAY['nalychevo'],
                 (NOW() AT TIME ZONE 'UTC') - INTERVAL '25 days', (NOW() AT TIME ZONE 'UTC') - INTERVAL '25 days',
                 (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day', 'park-unknown/planner-test')
         RETURNING id::text AS id`,
      )).rows[0]!.id;
      const days = [{ day: 1, title: 'Тур к месту парка', dayWarnings: [] as string[], realTour: { tourId: ids.viaPlace! } }];
      await applyPlanParkStatus(days, () => null, q);
      expect(days[0]!.dayWarnings.some((w) => w.startsWith('Статус парка «Налычево» не известен: последняя сезонная сводка от 01.11 (тест). Уточните у дирекции парка'))).toBe(true);

      const broken = async <T,>(): Promise<{ rows: T[] }> => { throw Object.assign(new Error('relation does not exist'), { code: '42P01' }); };
      const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const failed = await applyPlanParkStatus([{ day: 1, title: 'x', dayWarnings: [], routeId: PARK_ROUTE_ID }], () => null, broken);
      expect(failed.unread).toBe(true);
      expect(failed.warnings).toEqual([{ severity: 'important', message: PARK_STATUS_UNREAD_NOTE }]);
      expect(err.mock.calls.some((c) => c.join(' ').includes('42P01'))).toBe(true);
      err.mockRestore();
    });
  });

  describe('строка предупреждения называет, кто сообщил: номер записи читается запросом (21.11)', () => {
    it('турпортал края — «Турпортал края», МЧС — «МЧС»; строка не подписана чужим именем', async () => {
      const inserted = (await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, volcano_name,
                                      created_at, last_published_at, expires_at, external_id, source_url)
         VALUES ('volcanic_eruption', 1, 'Вулкан Порталов: не ближе 10 км к вершине', '', '{}', 'Порталов',
                 TIMESTAMP '2099-01-01 00:00:00', TIMESTAMP '2099-01-01 00:00:00', NULL, 'visitkamchatka/2099-01-01/vtest', 'https://t.me/visitkamchatka41/1'),
                ('volcanic_eruption', 1, 'Вулкан Эмчеэсов: не приближаться', '', '{}', 'Эмчеэсов',
                 TIMESTAMP '2099-01-01 00:00:00', TIMESTAMP '2099-01-01 00:00:00', NULL, 'vk_mchs/2099-01-01/vtest', 'https://vk.com/wall-1_1')
         RETURNING id::text AS id`,
      )).rows.map((r) => r.id);
      try {
        const { rows } = await pool.query<AlertWarningRow>(ACTIVE_MCHS_WARNINGS_SQL);
        const bySpeaker = new Map(warningsFromRows(rows).map((w) => [w.place, w.speaker]));
        expect(bySpeaker.get('Порталов')).toBe('Турпортал края');
        expect(bySpeaker.get('Эмчеэсов')).toBe('МЧС');
      } finally {
        await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [inserted]);
      }
    });
  });

  describe('страница погоды: под «Предупреждения Росгидромета» — только Гидрометцентр (28.11)', () => {
    it('погодная запись МЧС на страницу не идёт, предупреждение Гидрометцентра идёт', async () => {
      const inserted = (await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, created_at, expires_at, external_id)
         VALUES ('weather', 2, 'Росгидромет: метель — оранжевый уровень (тестовый край)', 'Метель.', '{}',
                 TIMESTAMP '2099-01-01 00:00:00', TIMESTAMP '2099-01-02 00:00:00', 'meteoalert/41/test/2099'),
                ('weather', 3, 'ГУ МЧС России держит на контроле обстановку (тест сгонно-нагонного явления)', '', '{}',
                 TIMESTAMP '2099-01-01 00:00:00', TIMESTAMP '2099-01-02 00:00:00', 'vk_mchs/2099-01-01/wtest')
         RETURNING id::text AS id`,
      )).rows.map((r) => r.id);
      try {
        const r = await loadMeteoWarnings(new Date('2099-01-01T06:00:00Z'));
        expect(r.kind).not.toBe('failed');
        const titles = r.kind === 'failed' ? [] : r.items.map((w) => w.title);
        expect(titles).toContain('Метель — оранжевый уровень (тестовый край)');
        expect(titles.some((t) => /МЧС/.test(t))).toBe(false);
      } finally {
        await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [inserted]);
      }
    });
  });

  describe('сводка МЧС отдаёт свой срок: план судит по нему, говорит ли она о датах поездки (разбор 06.11)', () => {
    it('строка со сроком — день Камчатки срока; без срока — горизонт от даты сводки', async () => {
      const inserted = (await pool.query<{ id: string }>(
        `INSERT INTO external_alerts (alert_type, severity, title, description, affected_zones, volcano_name,
                                      created_at, last_published_at, expires_at, external_id)
         VALUES ('volcanic_eruption', 2, 'Вулкан Срочный (тест)', 'Не приближаться', '{}', 'Срочный',
                 TIMESTAMP '2099-01-01 00:00:00', TIMESTAMP '2099-01-01 00:00:00', TIMESTAMP '2099-01-01 18:00:00', 'mchs-term/planner-1'),
                ('volcanic_eruption', 2, 'Вулкан Бессрочный (тест)', 'Не приближаться', '{}', 'Бессрочный',
                 TIMESTAMP '2098-12-31 00:00:00', TIMESTAMP '2099-01-01 00:00:00', NULL, 'mchs-term/planner-2')
         RETURNING id::text AS id`,
      )).rows.map((r) => r.id);
      try {
        const { rows } = await pool.query<AlertWarningRow>(ACTIVE_MCHS_WARNINGS_SQL);
        const warnings = warningsFromRows(rows);
        const byPlace = new Map(warnings.map((w) => [w.place, w.relevantUntil]));
        // Слова строки (20.11): в заголовке одно имя — первая фраза описания,
        // а не общее «рекомендовано не приближаться».
        expect(warnings.find((w) => w.place === 'Срочный')?.statement).toBe('не приближаться');
        // 18:00 UTC 01.01 — это 06:00 02.01 по Камчатке.
        expect(byPlace.get('Срочный')).toBe('2099-01-02');
        // Срока нет: дата последней сводки (01.01) плюс горизонт.
        expect(byPlace.get('Бессрочный')).toBe(`2099-01-${String(1 + UNDATED_ALERT_HORIZON_DAYS).padStart(2, '0')}`);
        // Номер записи не узнан правилом происхождения — «кто сообщил» не
        // назван (21.11), а не подставлен «МЧС».
        expect(warnings.find((w) => w.place === 'Срочный')?.speaker).toBeNull();
      } finally {
        await pool.query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [inserted]);
      }
    });
  });

  // Офлайн-пакет маршрута (карт-бланш владельца 27.11, шаг 2 офлайн-Кузьмича):
  // точки несут расстояние до медпомощи из профиля безопасности места. Связь
  // профиля с местом — uuid ark_id, сравнение решает сервер; точка остаётся
  // одной строкой, а без записи в профиле — NULL, не ноль.
  describe('офлайн-пакет маршрута: медпомощь у точек', () => {
    it('расстояние из профиля места, без профиля и без числа — NULL, порядок прохождения; у «рядом» — NULL', async () => {
      const route = '0b1e0000-0000-4000-8000-00000000b001';
      const places: Array<[string, string, string, number | null | 'none', string | null]> = [
        ['bundle-start', 'Т Старт', '0b1e0000-0000-4000-8000-00000000a001', 12.5, 'waypoint'],
        ['bundle-crater', 'Т Кратер', '0b1e0000-0000-4000-8000-00000000a002', null, 'waypoint'],
        ['bundle-hut', 'Т Хижина', '0b1e0000-0000-4000-8000-00000000a003', 'none', 'waypoint'],
        // Род «рядом» (§4.1): расстояние у места записано, но медпомощью на пути оно не служит.
        ['bundle-beach', 'Т Пляж', '0b1e0000-0000-4000-8000-00000000a004', 3, 'nearby'],
        // Род не установлен — судится как точка пути, как в остальных запросах.
        ['bundle-ridge', 'Т Гребень', '0b1e0000-0000-4000-8000-00000000a005', 7, 'unknown'],
      ];
      try {
        await pool.query(
          `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible) VALUES ($1::uuid, 'hiking', 'Т Пакет', 'southern', true)`,
          [route],
        );
        for (const [i, [id, name, ark, medical, kind]] of places.entries()) {
          await pool.query(
            `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
             VALUES ($1::text, $2::text, 52.4, 158.2, $3::uuid, 'volcano', 'southern', true)`,
            [id, name, ark],
          );
          if (medical !== 'none') {
            await pool.query(
              `INSERT INTO location_safety_profile (agent_route_id, nearest_medical_km) VALUES ($1::uuid, $2::numeric)`,
              [ark, medical],
            );
          }
          await pool.query(
            `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, $3, $4)`,
            [route, id, i, kind],
          );
        }
        const { rows } = await pool.query(OFFLINE_BUNDLE_WAYPOINTS_SQL, [route]);
        // Строки драйвера — через то же сопоставление, что отдаёт роут пакета.
        expect(offlineBundleWaypoints(rows).map((w) => [w.name, w.position, w.nearest_medical_km]))
          .toEqual([['Т Старт', 0, 12.5], ['Т Кратер', 1, null], ['Т Хижина', 2, null], ['Т Пляж', 3, null], ['Т Гребень', 4, 7]]);
      } finally {
        await pool.query(`DELETE FROM route_waypoints WHERE route_id = $1::uuid`, [route]);
        await pool.query(`DELETE FROM location_safety_profile WHERE agent_route_id = ANY($1::uuid[])`, [places.map((p) => p[2])]);
        await pool.query(`DELETE FROM places WHERE id = ANY($1::text[])`, [places.map((p) => p[0])]);
        await pool.query(`DELETE FROM kamchatka_routes WHERE id = $1::uuid`, [route]);
      }
    });
  });

  // 01.01.2027: 59 маршрутов из 324 отвечали «Not found» — в адресе номер
  // карточки COALESCE(ark_id, id), а пакет искал только по id строки.
  describe('офлайн-пакет маршрута: номер карточки и линия карточки', () => {
    const ID = '0b1e0000-0000-4000-8000-00000000d001';
    const CARD = '0b1e0000-0000-4000-8000-00000000d002';
    const COPY = '0b1e0000-0000-4000-8000-00000000d003';
    const HIDDEN = '0b1e0000-0000-4000-8000-00000000d004';
    const DONOR = '0b1e0000-0000-4000-8000-00000000d005';
    const SRC = 'https://example.test/passports/t-two-numbers.pdf';
    const LINE = { type: 'LineString', coordinates: [[158.7, 53.3], [158.9, 53.5]] };
    beforeAll(async () => {
      for (const [id, ark, title, visible, src, geometry, metadata] of [
        [ID, CARD, 'Т Два номера', true, SRC, null, {}],
        [COPY, CARD, 'Т Слитая копия', true, null, null, {}],
        [HIDDEN, null, 'Т Скрытый', false, null, null, {}],
        [DONOR, null, 'Т Донор линии', true, SRC, LINE, {}],
      ] as const) {
        await pool.query(
          `INSERT INTO kamchatka_routes (id, ark_id, category, title, zone, is_visible, source_url, geometry, metadata)
           VALUES ($1::uuid, $2::uuid, 'hiking', $3, 'southern', $4, $5, $6::jsonb, $7::jsonb)`,
          [id, ark, title, visible, src, geometry && JSON.stringify(geometry), JSON.stringify(metadata)],
        );
      }
      await pool.query(`UPDATE kamchatka_routes SET merged_into_id = $1::uuid WHERE id = $2::uuid`, [ID, COPY]);
    });
    afterAll(async () => {
      await pool.query(`UPDATE kamchatka_routes SET merged_into_id = NULL WHERE id = $1::uuid`, [COPY]);
      await pool.query(`DELETE FROM route_geometry_archive WHERE route_id = ANY($1::uuid[])`, [[ID, COPY, HIDDEN, DONOR]]);
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = ANY($1::uuid[])`, [[ID, COPY, HIDDEN, DONOR]]);
    });
    const ask = async (id: string) => (await pool.query(OFFLINE_BUNDLE_ROUTE_SQL, [id])).rows;

    it('находит маршрут по номеру карточки и по своему; слитую копию не берёт', async () => {
      for (const id of [CARD, ID]) expect((await ask(id)).map((r) => r.id)).toEqual([ID]);
      expect(await ask(COPY)).toEqual([]);
      const ready = await pool.query(`SELECT kr.title FROM kamchatka_routes kr ${ROUTE_BY_CARD_ID_WHERE_SQL}`, [CARD]);
      expect(ready.rows).toEqual([{ title: 'Т Два номера' }]);
    });

    it('скрытый маршрут в пакет не утекает', async () => {
      expect(await ask(HIDDEN)).toEqual([]);
    });

    it('своей линии нет — линия записи того же источника, как на карточке; отметка «не показывать» её снимает', async () => {
      expect((await ask(CARD))[0].geometry).toEqual(LINE);
      await pool.query(`UPDATE kamchatka_routes SET metadata = '{"line_source":"owner-decision"}' WHERE id = $1::uuid`, [ID]);
      expect((await ask(CARD))[0].geometry).toBeNull();
    });
  });
});
