import { z } from 'zod';
import { fetchTelegramPreview } from '@/lib/services/safety/telegram-source';
import type { FetchVia } from '@/lib/agents/scout-relay';
import { fetchEmsdPage } from '@/lib/services/safety/emsd-fetch';
import { EMSD_QUAKES_URL } from '@/lib/services/safety/emsd-quakes';
import { kamgovUnreachable } from '@/lib/services/safety/kamgov-fetch';
import { ingestEmsdQuakes, type EmsdIngestResult, ingestAll, ingestFromHtml, ingestNewsFeeds, ingestTelegramNewsHtml, ingestMaxItems, ingestNewsFeedXmls, type ParseResult } from '@/lib/services/safety/seismic-parser';
import { ingestRoadChannelHtml, type RoadChannelResult } from '@/lib/services/safety/road-channel';
import { ingestVisitkamchatkaChannelHtml, type VisitkamchatkaChannelResult } from '@/lib/services/safety/visitkamchatka-channel';
import { pendingBasisChecks } from '@/lib/safety/road-basis-queue';
import { appendSafetyEvent } from '@/lib/safety/ledger';
import { pulseDue, pulseOver } from '@/lib/safety/ledger-pulse';
import { sourceReport, TRIGGER_LABEL, type IngestTrigger, ingestRunStatus, ingestRunDetail, type RunSource, type IngestRunStatus } from '@/lib/services/safety/ingest-outcome';
import { pruneRejectedGenres, type PruneResult } from '@/lib/services/safety/alert-prune';
import { capDatedWarnings, type DatedCapResult } from '@/lib/services/safety/dated-warning-cap';
import { holdParkClosures, type ParkHoldResult } from '@/lib/services/safety/park-closure-hold';
import { parkClosureKinds } from '@/lib/services/safety/park-season';
import { kraiAvalancheKeys } from '@/lib/services/safety/avalanche-notices';
import { ALERT_LINE_WITH_QUAKE_DEPTH_SQL } from '@/lib/safety/quake-depth';
import { applyParkReopenings, markParkStatusUnknown, type ParkReopeningResult, type ParkStatusUnknownResult } from '@/lib/services/safety/park-reopening';
import { bindParkRouteOpenings, parkRouteOpeningsReport, type ParkRouteOpeningBindResult } from '@/lib/services/safety/park-route-opening';
import type { UnrecognisedRouteOpening } from '@/lib/safety/park-closure';
import { sameParksParam, sameParksSql } from '@/lib/services/safety/push-same-kind';
import { ingestFirmsWildfires } from '@/lib/services/safety/wildfire-firms';
import { ingestMeteoalert } from '@/lib/services/safety/meteoalert';
import { query, transaction } from '@/lib/database';
import { VOLCANO_STALE_DAYS } from '@/lib/services/safety/kvert-vona';
import { KFEGS_MAX_AGE_DAYS } from '@/lib/services/safety/volcano-scales';
import { pool } from '@/lib/db-pool';
import { buildAnchorIndex, matchAlertAnchor } from '@/lib/safety/alert-anchor';
import { buildVolcanoIndex, matchVolcanoPlace } from '@/lib/services/safety/volcano-match';
import { ALERT_MATCH_SQL, ALERT_ZONAL_ONLY_SQL, PARK_STATUS_UNKNOWN_SQL, TOURIST_BAN_SQL, VOLCANO_ANCHOR_PENDING_SQL } from '@/lib/services/safety/alert-place-scope';
import { MOUNTAIN_BAN_PLACE_SQL } from '@/lib/services/safety/tourist-ban';
import { timingSafeCompare } from '@/lib/security/timing-safe';
import { getCronSecret, diagnoseCronAuth } from '@/lib/auth/cron';
import { sendPushBroadcast } from '@/lib/notifications/web-push';
import { pushCopy } from '@/lib/services/safety/push-copy';
import {
  SAFETY_SOURCE_EXPECTATIONS,
  recordSourceHealth,
  loadSourceHealth,
  evaluateDeadSources,
  splitKnownDormant,
  dueForAlert,
  markAlerted,
  formatDeadSourceAlert,
  type SourceHealthEntry,
  type SourceStatus,
} from '@/lib/services/safety/source-health';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { tgSend } from '@/lib/notifications/tg-send';
import { escapeHtml, escapeLine } from '@/lib/text/escape-html';

/**
 * Статус источника по его результату: канал жив, если прислал хоть один
 * сырой пост.
 *
 * Safety Decision Ledger (925): здесь же — source_observed/fetch_failed,
 * по одному источнику; тот же исход — не чаще раза в час. not_configured/not_fetched НЕ эмитят
 * source_observed — источник в этих состояниях не был опрошен вовсе,
 * фиксировать «наблюдение» было бы неправдой (§4.0).
 */
async function entryFor(
  key: string,
  label: string,
  result: ParseResult | undefined,
  opts: { requiresEnv?: string; notFetched?: boolean } = {},
): Promise<SourceHealthEntry> {
  let status: SourceStatus;
  let rawItems = 0;
  let inserted = 0;
  if (opts.requiresEnv && !process.env[opts.requiresEnv]) {
    status = 'not_configured';
  } else if (opts.notFetched || !result) {
    status = 'not_fetched';
  } else {
    rawItems = result.rawItems ?? result.events.length;
    inserted = result.inserted;
    // Жив, если пришёл хоть один сырой пост ИЛИ что-то классифицировалось.
    status = rawItems > 0 || result.events.length > 0 ? 'ok' : 'empty';
  }
  // Новый пост пишется всегда; тот же исход — не чаще раза в час (ledger-pulse).
  if ((status === 'ok' || status === 'empty')
      && (inserted > 0 || pulseDue(`observed:${key}`, `${status}:${result?.errors.length ? 'partial' : 'full'}`))) {
    const written = await appendSafetyEvent({
      entityId: null,
      eventType: 'source_observed',
      actorType: 'source',
      actorId: key,
      details: { label, rawItems, inserted },
    });
    // Журнал отказал — отметка не считается сделанной, следующий прогон повторит.
    if (!written.ok) pulseOver(`observed:${key}`);
  }
  // Частичный отказ (часть items не разобралась) не исключает source_observed
  // выше — оба факта верны одновременно, если результат вообще был.
  if (result && result.errors.length === 0) pulseOver(`failed:${key}`);
  if (result && result.errors.length > 0 && pulseDue(`failed:${key}`, result.errors.join('; '))) {
    const written = await appendSafetyEvent({
      entityId: null,
      eventType: 'fetch_failed',
      actorType: 'source',
      actorId: key,
      decisionReason: result.errors.join('; ').slice(0, 500),
      details: { label, errors: result.errors },
    });
    if (!written.ok) pulseOver(`failed:${key}`);
  }
  // Чем источник доказывает живость — из его ожидания (лента — постами,
  // превью Telegram — вставкой); ключ без ожидания судится по inserted.
  const aliveBy = SAFETY_SOURCE_EXPECTATIONS.find((e) => e.key === key)?.aliveBy;
  return { key, label, status, rawItems, inserted, ...(aliveBy ? { aliveBy } : {}) };
}

/** Источник, чьё молчание принято решением (knownDormant), — для тела ответа. */
export type KnownDormantSource = { key: string; label: string; since: string; reason: string; silentHours: number | null };

/**
 * Записать здоровье источников и, если есть мёртвые (с дебаунсом), алертнуть в
 * Telegram. Возвращает принятых-молчащих (knownDormant): они в Telegram не
 * уходят, но обязаны быть видны в теле ответа — «не шумим» ≠ «не знаем».
 */
export async function watchSourceHealth(entries: SourceHealthEntry[]): Promise<KnownDormantSource[]> {
  try {
    await recordSourceHealth(pool, entries);
    const rows = await loadSourceHealth(pool);
    const now = Date.now();
    const dead = evaluateDeadSources(rows, SAFETY_SOURCE_EXPECTATIONS, now);
    const { alertable, known } = splitKnownDormant(dead, SAFETY_SOURCE_EXPECTATIONS);
    const knownOut: KnownDormantSource[] = known.map((k) => ({
      key: k.key, label: k.label, since: k.since, reason: k.dormantReason, silentHours: k.silentHours,
    }));
    const due = dueForAlert(alertable, rows, now);
    if (!due.length) return knownOut;

    // Находка аудита 15.10 (P4-01): здесь был свой fetch с `.catch(() => {})`,
    // ответ Telegram не читался, а `markAlerted` звался безусловно — даже при
    // ненастроенном канале. Недоставленная тревога о мёртвом источнике
    // обстановки глушилась на ALERT_COOLDOWN_HOURS (12 ч), как доставленная.
    // Теперь `last_alerted_at` двигается только по доставке; иначе следующий
    // прогон попробует снова. Текст — простой, поэтому экранируется: общий
    // отправитель шлёт в режиме HTML, и `<` или `&` в подсказке источника
    // превратили бы тревогу в 400 от Telegram.
    const delivery = await tgSend('safety-ingest', escapeHtml(formatDeadSourceAlert(due)));
    if (delivery.ok) await markAlerted(pool, due.map((d) => d.key));
    return knownOut;
  } catch (err) {
    // Мониторинг не должен ронять ingest — но и молчать нельзя (§4.0): пустой
    // catch превращал «сторож источников не отработал» в «источники живы».
    console.error('[safety-ingest] watchSourceHealth не отработал:', err instanceof Error ? err.message : err);
    return [];
  }
}

/**
 * GET  /api/cron/safety-ingest  — сервер сам fetch'ит t.me (работает если не заблокирован)
 * POST /api/cron/safety-ingest  — GitHub Actions передаёт HTML body, сервер только парсит
 *
 * POST body: { kbgsras_html: string, eqkam_html: string }
 * GitHub Actions нужен когда хостинг не может достучаться до t.me (Timeweb / Roskomnadzor).
 */

function authError(req: Request): Response | null {
  const secret = getCronSecret(req);
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (!timingSafeCompare(secret, cronSecret)) return Response.json({ error: 'Unauthorized', ...diagnoseCronAuth(req) }, { status: 401 });
  return null;
}

/**
 * Ассоциация алерта с точкой/маршрутом.
 *
 * По умолчанию — зона (~сотни км, northern/eastern/avachinsky): годится для
 * событий без точных координат (МЧС-текст, официальные предупреждения о
 * цунами) и для точек без lat/lng.
 *
 * Радиус вместо зоны — у двух родов событий, и оба заведены по живому
 * случаю, а не про запас.
 *
 * Пожар (`fire_danger`, NASA FIRMS): у события ЕСТЬ точные координаты
 * кластера (`external_alerts.lat/lng`, migration 687). Находка issue #861 —
 * одиночная термоточка (возможно вулканическая термаль, severity 0) зажигала
 * карточки ВСЕХ маршрутов зоны, включая лежащие в 300 км. RADIUS 50 км —
 * инженерная оценка (шире 10-километрового кластера FIRMS, уже зоны).
 *
 * Ограничение проезда (`road_closure`, лента МЧС): координат у события нет
 * вовсе, и до 15.09 оно раскладывалось зоной. Владелец увидел итог на
 * карточке «Раздолья»: «Вилючинский перевал — проезд по пропускам» у
 * купальни за шестьдесят километров. Координаты берутся из НАШЕГО каталога
 * по имени объекта в заголовке (`anchorRoadAlerts` ниже), радиус 30 км —
 * решение владельца.
 *
 * Событие или точка без обеих координат уходят в обычный зонный фолбэк:
 * привязка, которой нет, не выдаётся за привязку.
 *
 * Единственная формула на все три поля (active_alerts/alert_severity/
 * recommender_status) — раньше один и тот же предикат был написан трижды,
 * в трёх отдельных correlated subquery. Плодить его четвёртым местом при
 * следующей правке не стоит.
 */

/**
 * Привязать дорожные предупреждения к точке каталога.
 *
 * Лента МЧС координат не несёт, поэтому до 15.09 ограничение проезда
 * раскладывалось ЗОНОЙ — на сотни километров. Владелец увидел итог на
 * карточке «Раздолья»: «Вилючинский перевал — проезд по пропускам» у
 * купальни за шестьдесят километров.
 *
 * Здесь координаты берутся из НАШЕГО каталога по имени объекта в заголовке
 * (`lib/safety/alert-anchor.ts`, три исхода: нашли / несколько / нет).
 * Дальше радиусную привязку делает `ALERT_MATCH_SQL` — тем же способом, что
 * уже работает на пожарах FIRMS.
 *
 * Лечит и уже лежащие записи, а не только свежий приём: предупреждение живёт
 * неделю, и починка, которая начинает действовать через неделю, — это не
 * починка. Условие `lat IS NULL` делает прогон идемпотентным: привязанное
 * второй раз не трогается.
 */
interface RoadAnchorResult {
  /** Получили точку привязки — дальше судит радиус. */
  anchored: number;
  /** Имя в заголовке совпало с несколькими точками: какая — неизвестно. */
  ambiguous: number;
  /** Такой точки в каталоге нет. Пробел каталога, а не ошибка привязки. */
  unresolved: number;
  error?: string;
}

async function anchorRoadAlerts(): Promise<RoadAnchorResult> {
  try {
    const places = await query<{ id: string; name: string; lat: string; lng: string }>(
      `SELECT id::text AS id, name, lat::text AS lat, lng::text AS lng
         FROM places
        WHERE is_visible = TRUE AND merged_into_id IS NULL
          AND lat IS NOT NULL AND lng IS NOT NULL`,
    );
    if (places.rows.length === 0) {
      // Каталог пуст — привязывать не к чему. Это отказ, а не «ноль
      // привязок»: ноль здесь неотличим от «всё уже привязано» (§4.0).
      return { anchored: 0, ambiguous: 0, unresolved: 0, error: 'каталог мест пуст — привязывать не к чему' };
    }
    const index = buildAnchorIndex(places.rows.map(r => ({
      id: r.id, name: r.name, lat: Number(r.lat), lng: Number(r.lng),
    })));

    const pending = await query<{ id: string; title: string }>(
      `SELECT id::text AS id, title FROM external_alerts
        WHERE alert_type = 'road_closure'
          AND expires_at > ${UTC_WALL_NOW_SQL}
          AND (lat IS NULL OR lng IS NULL)`,
    );

    let anchored = 0, ambiguous = 0, unresolved = 0;
    for (const row of pending.rows) {
      const match = matchAlertAnchor(index, row.title);
      if (match.kind === 'ambiguous') { ambiguous++; continue; }
      if (match.kind === 'none') { unresolved++; continue; }
      await query(
        `UPDATE external_alerts SET lat = $2, lng = $3 WHERE id::text = $1`,
        [row.id, match.place.lat, match.place.lng],
      );
      anchored++;
    }
    return { anchored, ambiguous, unresolved };
  } catch (e) {
    // Молчать нельзя: без строки в логе «почему предупреждение опять на всю
    // зону» не находится никогда.
    const message = e instanceof Error ? e.message : 'привязка не выполнилась';
    console.error('[safety-ingest] привязка дорожных предупреждений не выполнилась:', message);
    return { anchored: 0, ambiguous: 0, unresolved: 0, error: message };
  }
}

/**
 * Привязать вулканическое предупреждение к вулкану каталога.
 *
 * Сводка KVERT называет вулкан ИМЕНЕМ, а не координатой. Имя парсер сохраняет
 * в `external_alerts.volcano_name` (миграция 1102); здесь оно превращается в
 * точку каталога тем же детерминированным матчером, которым уже пользуется
 * синк вулканических шкал (`lib/services/safety/volcano-match.ts`): сравнение
 * ОСНОВ имён, три исхода, неоднозначность — отказ.
 *
 * Гадать здесь нельзя по той же причине, что и там: привязать извержение к
 * чужому конусу хуже, чем не привязать. Именно это и происходило до 27.09 —
 * без привязки алерт раскладывался зоной, и пепел Шивелуча давал Ключевскому
 * [КРАСНЫЙ] при собственном жёлтом KVERT (замер владельца, дайджест 27.09).
 *
 * Лечит и уже лежащие записи, не только свежий приём: предупреждение живёт до
 * двух суток, а починка, которая начинает действовать через двое суток, — не
 * починка. Условие `volcano_ark_id IS NULL` делает прогон идемпотентным.
 */
interface VolcanoAnchorResult {
  /** Нашли вулкан в каталоге — дальше судит VOLCANO_SCOPED_SQL. */
  anchored: number;
  /** Основа имени совпала с несколькими точками: какая — неизвестно. */
  ambiguous: number;
  /** Источник вулкан назвал, а в каталоге его нет. Пробел каталога. */
  unresolved: number;
  error?: string;
}

async function anchorVolcanoAlerts(): Promise<VolcanoAnchorResult> {
  try {
    const volcanoes = await query<{ ark_id: string; name: string }>(
      `SELECT ark_id::text AS ark_id, name
         FROM places
        WHERE is_visible = TRUE AND merged_into_id IS NULL
          AND ark_id IS NOT NULL
          AND location_type = 'volcano'`,
    );
    if (volcanoes.rows.length === 0) {
      // Ноль вулканов в каталоге — это отказ, а не «ноль привязок»: второе
      // неотличимо от «всё уже привязано» (§4.0).
      return { anchored: 0, ambiguous: 0, unresolved: 0, error: 'вулканов в каталоге нет — привязывать не к чему' };
    }
    const index = buildVolcanoIndex(volcanoes.rows.map((r) => ({ arkId: r.ark_id, name: r.name })));

    // Любая тревога с именем вулкана, а не только извержение (#4127): смена
    // кода KVERT пишется видом ash_cloud/info, и без привязки она не красит
    // никого (VOLCANO_ALERT_SQL, lib/services/safety/alert-place-scope).
    const pending = await query<{ id: string; volcano_name: string }>(VOLCANO_ANCHOR_PENDING_SQL);

    let anchored = 0, ambiguous = 0, unresolved = 0;
    for (const row of pending.rows) {
      const match = matchVolcanoPlace(index, row.volcano_name);
      if (match.kind === 'ambiguous') { ambiguous++; continue; }
      if (match.kind === 'no_place') { unresolved++; continue; }
      await query(
        // Координата вулкана ставится тем же UPDATE: с ней вулканическое
        // предупреждение начинает сужаться и на КАРТОЧКЕ МАРШРУТА, где
        // правило «есть координата — меряем» уже написано
        // (lib/routes/collect-signals.ts). Иначе пришлось бы писать второе
        // правило о том же (§12).
        `UPDATE external_alerts ea
            SET volcano_ark_id = p.ark_id,
                lat = COALESCE(ea.lat, p.lat),
                lng = COALESCE(ea.lng, p.lng)
           FROM places p
          WHERE ea.id::text = $1 AND p.ark_id::text = $2`,
        [row.id, match.arkId],
      );
      anchored++;
    }
    return { anchored, ambiguous, unresolved };
  } catch (e) {
    // Молчать нельзя: без строки в логе «почему пепел опять на чужом вулкане»
    // не находится никогда.
    const message = e instanceof Error ? e.message : 'привязка не выполнилась';
    console.error('[safety-ingest] привязка вулканических предупреждений не выполнилась:', message);
    return { anchored: 0, ambiguous: 0, unresolved: 0, error: message };
  }
}

/**
 * Потолок пересчёта статусов точек (03.11). Сейсмо молчало с 07:19Z: с 12:10Z
 * каждый GET упирался в 100 с и называл «висит: после сбора источников» —
 * источники собраны, стоит раскладка по точкам. Запрос без потолка держал
 * соединение общего пула (max 20) и heartbeat не писался вовсе.
 * SET LOCAL — только в этой транзакции: пул и SOS не затронуты (db-pool.ts).
 */
export const RT_STATUS_STATEMENT_TIMEOUT_MS = 45_000;
export const RT_STATUS_LOCK_TIMEOUT_MS = 10_000;

async function updateRealTimeStatus(): Promise<{ updated: number; error?: string }> {
  try {
    // Закрытия парков (#3487, #3607) — до транзакции: отказ чтения даёт
    // пустые списки (все красные), а не обрыв пересчёта.
    const closures = await parkClosureKinds(query);
    const avalanches = await kraiAvalancheKeys(query);
    const r = await transaction(async (client) => {
    await client.query(`SET LOCAL statement_timeout = ${RT_STATUS_STATEMENT_TIMEOUT_MS}`);
    await client.query(`SET LOCAL lock_timeout = ${RT_STATUS_LOCK_TIMEOUT_MS}`);
    return client.query(`
      WITH matched AS (
        -- LEFT JOIN external_alerts: каждая точка обязана попасть в агрегат
        -- ровно один раз, даже без единого совпадения — иначе точка без
        -- активных алертов не получит очистку active_alerts/severity этим
        -- прогоном и останется со вчерашним значением.
        SELECT
          lrs.id AS lrs_id,
          -- Закрытие парка, красное по опасности из описания (#3607): строка
          -- тревоги называет эту опасность словами источника. Заголовок
          -- «маршруты закрыты на зимний сезон» красного не объясняет.
          -- Землетрясение с записанной глубиной очага (#3904, 30.11) — тем же
          -- способом: «…: глубина очага 40 км». Заголовок называет только
          -- расстояние до эпицентра.
          CASE WHEN hz.phrase IS NOT NULL THEN ea.title || ': ' || hz.phrase ELSE ${ALERT_LINE_WITH_QUAKE_DEPTH_SQL} END AS title,
          ea.severity,
          -- Пришёл ли алерт только по зоне края (03.10 #2195, уточнение 19.12):
          -- зональный уровня 2 даёт жёлтый (yellow:regional_mchs) для города,
          -- бухт, пляжей, терм и равнинных объектов. Для горных/вулканических/
          -- лавиноопасных мест краевой запрет выхода туристам (TOURIST_BAN_SQL)
          -- оставляет красный (red:regional_ban).
          COALESCE(${ALERT_ZONAL_ONLY_SQL}, false) AS zonal,
          COALESCE(${ALERT_ZONAL_ONLY_SQL} AND ${TOURIST_BAN_SQL} AND ${MOUNTAIN_BAN_PLACE_SQL}, false) AS mountain_ban,
          -- «Статус парка не известен» (06.11): закрытие на межсезонье истекло,
          -- сводки об открытии не было. Жёлтый — своим правилом ниже.
          COALESCE(${PARK_STATUS_UNKNOWN_SQL}, false) AS park_unknown,
          -- Закрытие парка на межсезонье (#3487, 19.11): тропы закрыты до
          -- сезона, опасности дня оно не называет. Жёлтый своим правилом ниже.
          COALESCE(ea.id::text = ANY($3::text[]), false) AS park_season,
          -- Одно межсезонное закрытие одних и тех же парков разными словами
          -- (#4244): сводка 03.12 «…— маршруты закрыты» и прежняя «…— закрыты
          -- на осенний период» стояли у места рядом. Ключ — набор парков
          -- строки; то же правило, что у ленты (sameEvent в
          -- lib/safety/ticker-compact.ts). Только межсезонные: у них опасности
          -- нет по правилу (park-season.ts). Красное закрытие несёт причину —
          -- в заголовке («из-за медведя») или в описании (#3607) — и с другим
          -- не сводится: причина пропала бы.
          CASE WHEN ea.alert_type = 'park_closure' AND hz.phrase IS NULL
                    AND ea.id::text = ANY($3::text[])
                    AND cardinality(COALESCE(ea.affected_parks, '{}')) > 0
               THEN array_to_string(ARRAY(SELECT DISTINCT p FROM unnest(ea.affected_parks) AS p ORDER BY p), ',')
          END AS park_set,
          -- Одно лавинное объявление по краю в разных словах (#5108): ключ —
          -- его даты (kraiAvalancheKey, lib/safety/feed-filter).
          av.key AS avalanche_key,
          COALESCE(ea.last_published_at, ea.created_at) AS published
        FROM location_real_time_status lrs
        LEFT JOIN agent_route_knowledge ark ON ark.id = lrs.agent_route_id
        LEFT JOIN external_alerts ea
          ON ea.expires_at > ${UTC_WALL_NOW_SQL}
          AND (${ALERT_MATCH_SQL})
        LEFT JOIN unnest($4::text[], $5::text[]) AS hz(id, phrase) ON hz.id = ea.id::text
        LEFT JOIN unnest($6::text[], $7::text[]) AS av(id, key) ON av.id = ea.id::text
      ),
      dedup AS (
        -- DISTINCT: RSS-перепубликации одного предупреждения (разные guid,
        -- один текст) размножали алерт шестикратно на карточках маршрутов.
        -- Теперь дедуп отдельным шагом, чтобы ниже осталась ВОЗМОЖНОСТЬ
        -- отсортировать: у array_agg(DISTINCT ...) порядок задать нечем,
        -- кроме самого title.
        --
        -- Межсезонное закрытие тех же парков другими словами (#4244) — тоже
        -- повтор, если оно того же уровня: ключ несёт уровень и признаки, от
        -- которых зависит цвет, и цвет места сведение не меняет. Остаётся
        -- последняя сводка, её словами; разный уровень — обе строки.
        -- Шагов два: сначала повторы одного заголовка, потом закрытия одних
        -- парков (иначе один заголовок разного уровня встал бы дважды).
        SELECT DISTINCT ON (lrs_id, dedup_key) lrs_id, title, severity, zonal, mountain_ban, park_unknown, park_season
        FROM (
          SELECT t.*,
                 CASE WHEN t.park_set IS NOT NULL
                      THEN 'park:' || t.park_set || '|' || t.severity || '|' || t.zonal || '|' || t.mountain_ban || '|' || t.park_unknown || '|' || t.park_season
                      WHEN t.avalanche_key IS NOT NULL
                      THEN 'avalanche:' || t.avalanche_key || '|' || t.severity || '|' || t.zonal || '|' || t.mountain_ban
                      ELSE 'title:' || t.title
                 END AS dedup_key
            FROM (
              SELECT DISTINCT ON (lrs_id, title) *
                FROM matched
               -- Из повторов одного заголовка остаётся не межсезонный:
               -- сомнение — в сторону красного.
               ORDER BY lrs_id, title, severity DESC, zonal, NOT mountain_ban, park_season, published DESC NULLS LAST
            ) t
        ) keyed
        -- Из закрытий одних парков — последняя сводка.
        ORDER BY lrs_id, dedup_key, published DESC NULLS LAST, title
      ),
      agg AS (
        -- ПОРЯДОК ПО ОПАСНОСТИ, а не по алфавиту (правка 15.09).
        --
        -- Владелец на карточке «Раздолья»: «Кузьмич безопасность бред
        -- написал». Карточка писала «Сегодня сюда — нет» и тут же
        -- «Активное предупреждение: Вилючинский перевал — проезд по
        -- пропускам», хотя перевал в шестидесяти километрах и severity у
        -- него 1. Красный вердикт давал ДРУГОЙ алерт зоны, посильнее, а
        -- показывался первый по алфавиту: activeAlerts[0] читатели
        -- (карточка, Кузьмич) берут как «то самое предупреждение».
        --
        -- Объяснение, не относящееся к выводу, хуже отсутствия объяснения:
        -- человек сверяет одно с другим и перестаёт верить обоим.
        SELECT
          lrs_id,
          -- При равном уровне межсезонное закрытие — после прочих: первой
          -- стоит тревога, которая решила цвет (#3607, 21.11).
          COALESCE(
            array_agg(title ORDER BY severity DESC, zonal, NOT mountain_ban, park_season, title)
              FILTER (WHERE title IS NOT NULL),
            '{}'
          ) AS alerts,
          COALESCE(MAX(severity), 0) AS max_severity,
          -- Уровень по алертам, привязанным к САМОМУ месту, по горному
          -- краевому запрету МЧС и по прочим зональным — раздельно:
          -- красный от зоны только при уровне 3 (цунами) или на горных местах
          -- при запрете выхода туристам. Межсезонное закрытие парка красного не даёт.
          COALESCE(MAX(severity) FILTER (WHERE NOT zonal AND NOT park_season), 0) AS place_severity,
          COALESCE(MAX(severity) FILTER (WHERE mountain_ban), 0) AS mountain_ban_severity,
          COALESCE(MAX(severity) FILTER (WHERE zonal), 0) AS zonal_severity,
          COALESCE(bool_or(park_unknown), false) AS park_unknown,
          COALESCE(bool_or(park_season), false) AS park_season
        FROM dedup
        GROUP BY lrs_id
      ),
      volc_arks AS (
        -- Чьи вулканические шкалы спрашивать у точки: её собственные (сама
        -- точка — вулкан) и вулкана, к которому она привязана поимённо
        -- (place_volcano_links, миграция 1029, решение владельца 26.09:
        -- «Скитур на Мутновский» зелёный при жёлтом Мутновском). Радиуса
        -- здесь нет намеренно: числа у вулканологов в открытых источниках
        -- не нашлось, а придуманное число — выдумка (§4.0).
        SELECT lrs.id AS lrs_id, lrs.agent_route_id AS ark
          FROM location_real_time_status lrs
        UNION
        SELECT lrs.id, v.ark_id
          FROM location_real_time_status lrs
          JOIN places p ON p.ark_id = lrs.agent_route_id
          JOIN place_volcano_links l ON l.place_id = p.id::text
          JOIN places v ON v.id::text = l.volcano_place_id
         WHERE v.ark_id IS NOT NULL
      ),
      volc AS (
        -- ВУЛКАНИЧЕСКИЙ УРОВЕНЬ ТОЧКИ (26.09). До этого статус считался
        -- только по алертам и загрузке, и Шивелуч под KVERT ОРАНЖЕВЫМ (пепел
        -- до 12 км) стоял [ЗЕЛЁНЫЙ] — первой строкой карточки, у Кузьмича и
        -- в MCP, а код вулкана печатался строкой ниже, как примечание.
        -- Статус места — максимум по всем шкалам, а не одна из них.
        --
        -- 2 — оранжевый/красный, 1 — жёлтый: то же правило, что у радара
        -- (levelForColor, lib/services/safety/volcano-scales). Устаревшая
        -- шкала не голосует: KVERT старше VOLCANO_STALE_DAYS и сводка КФ ЕГС
        -- старше kfegsIsFresh — это «не знаем», а не «спокойно» и не
        -- «опасно» (§4.0); о давности говорят сами строки шкал.
        --
        -- Шкалы считаются порознь (#4542): причина цвета обязана назвать ту,
        -- что его дала. Горелый был жёлтым по КФ ЕГС с причиной
        -- volcano_kvert при зелёном KVERT.
        SELECT s.lrs_id, MAX(s.kvert) AS kvert_level, MAX(GREATEST(s.kvert, s.kfegs)) AS level
        FROM (
          SELECT
            va.lrs_id,
            COALESCE((
              SELECT MAX(CASE vs.aviation_color_code
                           WHEN 'red' THEN 2 WHEN 'orange' THEN 2 WHEN 'yellow' THEN 1 ELSE 0 END)
                FROM volcano_status vs
               WHERE vs.place_ark_id = va.ark
                 AND vs.observed_at > NOW() - INTERVAL '1 day' * $1::int
            ), 0) AS kvert,
            COALESCE((
              SELECT CASE b.color
                       WHEN 'red' THEN 2 WHEN 'orange' THEN 2 WHEN 'yellow' THEN 1 ELSE 0 END
                FROM volcano_bulletin_kfegs b
               WHERE b.place_ark_id = va.ark
                 AND (b.observed_date::timestamp AT TIME ZONE 'UTC') >= NOW() - INTERVAL '1 day' * $2::int
               ORDER BY b.observed_date DESC
               LIMIT 1
            ), 0) AS kfegs
          FROM volc_arks va
        ) s
        GROUP BY s.lrs_id
      ),
      decided AS (
        -- Цвет и причина — ОДНИМ CASE: ветка межсезонья отдаёт
        -- 'yellow:park_season', и при записи это делится на цвет и причину.
        -- Причина пишется ровно той ветке, что решила цвет, и разойтись с
        -- ним не может.
        SELECT
          agg.lrs_id,
          agg.alerts,
          agg.max_severity,
          CASE
            WHEN agg.place_severity >= 2 THEN 'red:place_alert'
            WHEN agg.zonal_severity >= 3 THEN 'red:regional_critical'
            WHEN volc.kvert_level >= 2 THEN 'red:volcano_kvert'
            WHEN volc.level >= 2 THEN 'red:volcano_kfegs'
            WHEN agg.mountain_ban_severity >= 2 THEN 'red:regional_ban'
            WHEN lrs.tourists_today >= COALESCE(
              (SELECT capacity_per_day FROM location_safety_profile WHERE agent_route_id = lrs.agent_route_id),
              50
            ) THEN 'red:capacity'
            WHEN lrs.tourists_today >= COALESCE(
              (SELECT ROUND(capacity_per_day * 0.7) FROM location_safety_profile WHERE agent_route_id = lrs.agent_route_id),
              35
            ) THEN 'yellow:capacity'
            WHEN volc.kvert_level >= 1 THEN 'yellow:volcano_kvert'
            WHEN volc.level >= 1 THEN 'yellow:volcano_kfegs'
            WHEN agg.zonal_severity >= 2 THEN 'yellow:regional_mchs'
            -- Тропы парка закрыты на межсезонье (#3487, 19.11) — жёлтый с
            -- причиной: карточка скажет «тропы закрыты», а не «опасно». После
            -- прочих жёлтых: при вулкане или зональной тревоге ответ общий.
            WHEN agg.park_season THEN 'yellow:park_season'
            -- Статус парка не известен — жёлтый, а не зелёный: уровень 1 прочих
            -- родов места жёлтого не даёт, а «не знаю» о закрытом парке — даёт.
            -- После красных веток: живое закрытие того же парка красное.
            WHEN agg.park_unknown THEN 'yellow:park_unknown'
            ELSE 'green'
          END AS verdict
        FROM agg
        JOIN volc ON volc.lrs_id = agg.lrs_id
        JOIN location_real_time_status lrs ON lrs.id = agg.lrs_id
      )
      UPDATE location_real_time_status lrs
      SET
        active_alerts = decided.alerts,
        alert_severity = decided.max_severity,
        recommender_status = split_part(decided.verdict, ':', 1),
        status_reason = NULLIF(split_part(decided.verdict, ':', 2), ''),
        updated_at = NOW()
      FROM decided
      WHERE decided.lrs_id = lrs.id
    `, [VOLCANO_STALE_DAYS, KFEGS_MAX_AGE_DAYS + 1, closures.seasonal, closures.hazardIds, closures.hazardPhrases, avalanches.ids, avalanches.keys]);
    });
    // Safety Decision Ledger (925): одно событие на прогон (с 30.12 — не чаще раза в час), не на алерт — сам
    // SQL агрегатный (array_agg/MAX(severity) по CTE), per-alert разбивка
    // здесь не восстановима без переписывания запроса на построчный проход
    // (отдельная задача, не эта фаза). Честно фиксируем факт «пересчёт
    // прошёл», не «алерт X повлиял на точку Y» (§4.0).
    if (pulseDue('impact', 'ok')) {
      const written = await appendSafetyEvent({
        entityId: null,
        eventType: 'route_or_tour_impact_calculated',
        actorType: 'system',
        actorId: 'safety-ingest.updateRealTimeStatus',
        details: { updated: r.rowCount ?? 0 },
      });
      if (!written.ok) pulseOver('impact');
    }
    return { updated: r.rowCount ?? 0 };
  } catch (e) {
    return { updated: 0, error: `real-time update failed: ${(e as Error).message}` };
  }
}

async function dispatchPushAlerts(): Promise<{ dispatched: number; suppressed: number; skipped: number; error?: string }> {
  // Если VAPID не настроен — не трогаем push_sent_at, следующий cron повторит после настройки
  if (!process.env.NEXT_PUBLIC_VAPID_KEY || !process.env.VAPID_PRIVATE_KEY) {
    return { dispatched: 0, suppressed: 0, skipped: 0, error: 'VAPID keys not configured — push skipped' };
  }

  try {
    const { rows } = await pool.query<{
      id: number;
      alert_type: string;
      severity: number | null;
      magnitude: string | null;
      title: string;
      description: string | null;
      affected_parks: string[] | null;
    }>(`
      SELECT id, alert_type, severity, magnitude, title, description, affected_parks
      FROM external_alerts
      -- road_closure убран из push (решение владельца 06.09, отменяет #836):
      -- одно и то же ограничение приходит сразу с нескольких источников
      -- (kamgov, Минтур, ВК МЧС) с чуть разным текстом, контент-дедуп
      -- (seismic-parser.saveEvent) сверяет ДОСЛОВНО и разные формулировки не
      -- ловит — турист получал 5-6 push об одном и том же перекрытии. Порог
      -- «ехать/не ехать до выезда» не стоит риска, что людей раздражит спам
      -- и они удалят PWA: severity 1 остаётся видимым на /safety, но не в push.
      WHERE (severity >= 2 OR alert_type = 'tsunami_warning')
        AND push_sent_at IS NULL
        -- Уже заглушённые (миграция 957) из выборки уходят: решение по ним
        -- принято и записано, перебирать их каждые полчаса незачем.
        AND push_suppressed_at IS NULL
        -- Окно ретрая = срок действия алерта, а не произвольные 2 часа.
        -- Прежнее created_at > NOW() - '2 hours' создавало тупик с Watchdog
        -- (найдено 31.07 на живых 11 алертах): алерт, не доставленный за
        -- первые 2 часа (нет VAPID, крон лежал), выпадал из выборки НАВСЕГДА,
        -- а сторож честно кричал о нём ещё 7 суток — и починка ключей уже
        -- ничего не доставляла. expires_at задаётся источником по типу
        -- (цунами 12ч, опасное сейсмо 48ч, пожарная опасность/дороги до 7
        -- суток) — это то же определение «алерт ещё действует», по которому
        -- живёт вся система (idx_alerts_active).
        AND expires_at > ${UTC_WALL_NOW_SQL}
      ORDER BY severity DESC, created_at DESC
    `);

    let dispatched = 0;
    let suppressed = 0;
    for (const alert of rows) {
      // ── Один звонок на тип, пока прежний ещё действует (владелец 14.09) ──
      //
      // В 10:12 пришло ТРИ уведомления об одном паводке: экстренное
      // предупреждение, фраза про достижение опасного уровня и новость о
      // выезде спасателей в Соболево. Для человека это одно событие, для
      // конвейера — три строки: контент-дедуп saveEvent сверяет заголовок с
      // описанием, а у трёх разных постов МЧС они разные. Дальше каждая
      // строка получает свой `tag: alert-<id>`, а разные теги на телефоне не
      // заменяют друг друга — ложатся стопкой.
      //
      // Глушить можно потому, что второй push не нёс НИ ОДНОГО сведения,
      // которого не было в первом: заголовок называет тип и край целиком
      // («Паводок — Камчатка»), района в push нет, а инструкция у типа одна
      // на всех. Теряется звонок, не факт: алерт целиком остаётся на /safety.
      //
      // Два предохранителя, оба намеренные:
      //   • тяжесть ВЫШЕ прежней проходит всегда — иначе правило заглушило бы
      //     развитие обстановки, ради которого push и существует;
      //   • цунами не глушится НИКОГДА. Там повторное предупреждение может
      //     нести другую волну и другое время подхода, и цена ошибки в этом
      //     типе не такая, как в остальных.
      if (alert.alert_type !== 'tsunami_warning') {
        // Закрытие парка глушится только закрытием тех же парков (06.11,
        // push-same-kind.ts): тип один, а парки разные.
        const louder = await pool.query<{ id: number }>(
          `SELECT id FROM external_alerts
            WHERE alert_type = $1
              AND id <> $2
              AND push_sent_at IS NOT NULL
              AND expires_at > ${UTC_WALL_NOW_SQL}
              AND COALESCE(severity, 0) >= COALESCE($3::int, 0)
              AND ${sameParksSql('$4')}
            LIMIT 1`,
          [alert.alert_type, alert.id, alert.severity, sameParksParam(alert)]
        );
        if ((louder.rowCount ?? 0) > 0) {
          const reason = `дубль по типу ${alert.alert_type}: push об алерте ${louder.rows[0].id} уже разослан и ещё действует`;
          await pool.query(
            `UPDATE external_alerts
                SET push_suppressed_at = NOW(), push_suppressed_reason = $2
              WHERE id = $1`,
            [alert.id, reason]
          );
          await appendSafetyEvent({
            entityId: String(alert.id),
            eventType: 'dedup_skipped',
            actorType: 'system',
            actorId: 'safety-ingest.dispatchPushAlerts',
            decisionReason: reason,
            details: { suppressed_by: louder.rows[0].id, alert_type: alert.alert_type },
          });
          suppressed++;
          continue;
        }
      }

      // Текст пуша — в lib/services/safety/push-copy. Лестница из трёх `?:`
      // стояла здесь и всё незнакомое отправляла как землетрясение с командой
      // «уходите вверх от воды»: вулкан, паводок и метель приходили человеку
      // чужой инструкцией. У неизвестного типа теперь инструкции нет вовсе —
      // придуманное действие в поле опаснее отсутствующего.
      const { title: pushTitle, body: pushBody } = pushCopy({
        alertType: alert.alert_type,
        title: alert.title,
        description: alert.description,
        magnitude: alert.magnitude != null ? Number(alert.magnitude) : null,
      });

      const result = await sendPushBroadcast({
        title: pushTitle,
        body: pushBody,
        url: '/safety',
        tag: `alert-${alert.id}`,
      });

      // Ноль подписок — доставлять некому, но алерт ещё действителен: НЕ
      // помечаем отправленным. Прежде total=0 проскакивал мимо проверки ниже
      // и push_sent_at ставился при нуле реальных доставок — ложь в данных,
      // прятавшая недоставку от сторожа. Первый же подписавшийся получит
      // предупреждение следующим прогоном, пока expires_at не вышел.
      if (result.total === 0) continue;

      // Если все подписки недостижимы — не фиксируем push_sent_at: следующий cron повторит.
      // ГРУБЫЙ ПОРОГ: severity>=2 (M6+) не гарантирует цунами-риск; tsunami_warning важнее.
      if (result.total > 0 && result.sent === 0) {
        // Молчаливый провал — оповестить администратора через Telegram.
        // Общим отправителем (аудит 15.10, P4-01): прежний fetch с
        // `.catch(() => {})` терял и эту тревогу без следа. Заголовок алерта
        // пришёл из внешнего источника — экранируем: в режиме HTML `<` или
        // `&` в нём давали 400, и о непрошедшем пуше владелец не узнавал.
        // Исход в логе пишет сам tgSend; push_sent_at не ставится в любом
        // случае, и следующий прогон повторит и пуш, и тревогу.
        await tgSend(
          'safety-ingest',
          `КРИТИЧНО: Push-алерт не доставлен\n${escapeLine(alert.title)}\nПодписок: ${result.total}, доставлено: 0, ошибок: ${result.failed}\nТуристы без предупреждения. Проверь VAPID и push_subscriptions.`,
        );
        continue;
      }

      await pool.query('UPDATE external_alerts SET push_sent_at = NOW() WHERE id = $1', [alert.id]);
      // Safety Decision Ledger (925): рассылка широковещательная
      // (sendPushBroadcast идёт по ВСЕМ push_subscriptions) — событие честно
      // фиксирует «алерт разослан N подписчикам», а не «турист X уведомлён
      // об Y»: такой связи турист↔алерт в данных нет (§4.0).
      await appendSafetyEvent({
        entityId: String(alert.id),
        eventType: 'traveller_notified',
        actorType: 'system',
        actorId: 'safety-ingest.dispatchPushAlerts',
        details: { sent: result.sent, failed: result.failed, total: result.total },
      });
      dispatched++;
    }

    // `suppressed` отделён от `skipped` намеренно: «не стали слать, потому что
    // уже звонили об этом» и «не смогли доставить» — разные исходы, и свести
    // их в одно число значило бы спрятать одно за другим (§4.0).
    return { dispatched, suppressed, skipped: rows.length - dispatched - suppressed };
  } catch (e) {
    return { dispatched: 0, suppressed: 0, skipped: 0, error: `push dispatch failed: ${(e as Error).message}` };
  }
}

interface ParseResultSummary {
  events: unknown[];
  inserted: number;
  skipped: number;
  errors: string[];
  /** Сырых элементов до классификации (у FIRMS — термоточек). */
  rawItems?: number;
  /** FIRMS: термоточки, признанные постоянным источником тепла и не ставшие тревогой. */
  suppressed?: unknown[];
  /** Новости, каналы дорог и турпортала: открытия маршрутов парков, отсеянные приёмом (#4566). */
  unrecognisedOpenings?: UnrecognisedRouteOpening[];
}

function buildResponse(
  ingestResult: {
    kbgsras: ParseResultSummary;
    eqkam: ParseResultSummary;
    usgs?: ParseResultSummary;
    mchs?: ParseResultSummary;
    news?: ParseResultSummary;
    minec?: ParseResultSummary;
    vk?: ParseResultSummary;
    max?: ParseResultSummary;
    firms?: ParseResultSummary;
    meteoalert?: ParseResultSummary;
    road?: ParseResultSummary;
    visitkamchatka?: ParseResultSummary;
    total_inserted: number;
  },
  rtStatus: { updated: number; error?: string },
  durationMs: number,
  pushResult?: { dispatched: number; suppressed?: number; skipped: number; error?: string },
  trigger: IngestTrigger = 'workflow_post',
  extras?: {
    delegated_to_heartbeat?: string[];
    /**
     * Посты «Права на Руль» со снимком, чьё основание (приказ на фото) ещё не
     * проверено: раннер скачивает именно их и шлёт в /api/cron/road-basis.
     * Ошибка чтения — строкой, а не пустым списком (§4.0).
     */
    roadBasisNeeded?: Array<{ external_id: string; photo_url: string }> | { error: string };
    telegramSeismicAgeMin?: number | null;
    knownDormantSources?: KnownDormantSource[];
    /** Каким путём heartbeat прочитал каналы t.me и почему не смог. */
    telegramFetch?: {
      kbgsras: { via: FetchVia | null; reason: string | null; direct_status: number | null };
      eqkam: { via: FetchVia | null; reason: string | null; direct_status: number | null };
      ingested: boolean;
      ingest_error: string | null;
    };
    /**
     * Таблица землетрясений emsd.ru (24.09): дошли ли, чем раскодировали,
     * сколько разобрали и куда делись строки. «Не дошли» обязано быть видно
     * здесь словами, а не только отсутствием новых толчков в ленте.
     */
    /** Росгидромет: какие регионы пришли и сколько наших строк снято как отменённые. */
    meteoalert?: { regions: Array<{ id: string; label: string; warnings: number }>; retracted: number };
    emsdFetch?: {
      url: string;
      reached: boolean;
      http_status: number | null;
      decoded_by: string | null;
      error: string | null;
      threshold_ml: number | null;
      rows_parsed: number | null;
      rows_rejected: number | null;
      inserted: number | null;
      skipped_expired: number | null;
      skipped_same_quake: number | null;
      problems: string[];
    };
  },
  // Уборка могла не пройти — тогда приходит причина, а не результат. Приём
  // от этого не страдает (см. safely), но молчать об ошибке нельзя: она
  // должна быть видна в ответе, иначе чистка перестанет работать незаметно.
  pruned?: PruneResult | { error: string },
  // Привязка дорожных предупреждений к точке: сколько привязано, сколько
  // осталось зонными и почему. Отказ приходит причиной, а не нулём — ноль
  // привязок и несработавшая привязка выглядят одинаково (§4.0).
  roadAnchors?: RoadAnchorResult | { error: string },
  // То же про вулканы: сколько извержений привязано к своему конусу, сколько
  // осталось без привязки (и потому не красит места вовсе) и почему.
  volcanoAnchors?: VolcanoAnchorResult | { error: string },
  // Предупреждения, назвавшие свой день: сколько живых проверено и скольким
  // срок сокращён до конца этого дня (lib/safety/dated-warning.ts).
  datedCaps?: DatedCapResult | { error: string },
  // Сезонные закрытия парков: сколько живых проверено и скольким срок
  // продлён правилом 06.11 (park-closure-hold.ts).
  parkHolds?: ParkHoldResult | { error: string },
  // Сводки об открытии: с каких закрытий сняты открытые парки (park-reopening.ts).
  parkReopenings?: ParkReopeningResult | { error: string },
  // «Статус парка не известен» после предела: какие парки, что начато и погашено.
  parkUnknown?: ParkStatusUnknownResult | { error: string },
  // Открытия маршрутов парков (#4266): к скольким привязаны места и к каким
  // именам мест не нашлось.
  parkRouteOpenings?: ParkRouteOpeningBindResult | { error: string },
) {
  const errors = [
    ...ingestResult.kbgsras.errors,
    ...ingestResult.eqkam.errors,
    ...(ingestResult.mchs?.errors ?? []),
    ...(ingestResult.news?.errors ?? []),
    ...(ingestResult.minec?.errors ?? []),
    ...(ingestResult.vk?.errors ?? []),
    ...(ingestResult.max?.errors ?? []),
    ...(ingestResult.firms?.errors ?? []),
    ...(ingestResult.meteoalert?.errors ?? []),
    ...(ingestResult.road?.errors ?? []),
    ...(ingestResult.visitkamchatka?.errors ?? []),
    ...(rtStatus.error ? [rtStatus.error] : []),
    ...(pushResult?.error ? [pushResult.error] : []),
    ...(pruned && 'error' in pruned ? [pruned.error] : []),
    ...(roadAnchors && 'error' in roadAnchors && roadAnchors.error ? [roadAnchors.error] : []),
    ...(volcanoAnchors && 'error' in volcanoAnchors && volcanoAnchors.error ? [volcanoAnchors.error] : []),
    ...(datedCaps && 'error' in datedCaps ? [datedCaps.error] : []),
    ...(parkHolds && 'error' in parkHolds ? [parkHolds.error] : []),
    ...(parkReopenings && 'error' in parkReopenings ? [parkReopenings.error] : []),
    ...(parkUnknown && 'error' in parkUnknown ? [parkUnknown.error] : []),
    ...(parkRouteOpenings && 'error' in parkRouteOpenings ? [parkRouteOpenings.error] : []),
  ];
  // Кто из двух планировщиков это и что случилось с каждым источником.
  // Разбор #883: `inserted: 0` у ВК читался как «канал МЧС молчит», а означал
  // «heartbeat положил те же события минутами раньше». Один и тот же источник
  // даёт разные числа в зависимости от того, кто пришёл первым, поэтому без
  // имени наблюдателя отчёт нечитаем в принципе.
  // Старые поля НЕ трогаем: воркфлоу и админка читают их, а это правка
  // наблюдаемости, не контракта.
  const sources = Object.fromEntries(
    ([
      ['kbgsras', ingestResult.kbgsras, undefined],
      ['eqkam', ingestResult.eqkam, undefined],
      ['usgs', ingestResult.usgs, undefined],
      ['mchs_rss', ingestResult.mchs, undefined],
      ['news', ingestResult.news, undefined],
      ['minec', ingestResult.minec, undefined],
      ['vk_mchs', ingestResult.vk, 'VK_SERVICE_TOKEN'],
      ['max_mchs', ingestResult.max, undefined],
      ['firms', ingestResult.firms, 'FIRMS_MAP_KEY'],
      ['meteoalert', ingestResult.meteoalert, undefined],
      ['pravonarul', ingestResult.road, undefined],
      ['visitkamchatka', ingestResult.visitkamchatka, undefined],
    ] as const).map(([key, result, requiresEnv]) => [
      key,
      sourceReport({
        result,
        requiresEnv,
        envValue: requiresEnv ? process.env[requiresEnv] : undefined,
      }),
    ]),
  );

  return Response.json({
    success: true,
    duration_ms: durationMs,
    trigger,
    trigger_label: TRIGGER_LABEL[trigger],
    sources,
    kbgsras: {
      events_found: ingestResult.kbgsras.events.length,
      inserted: ingestResult.kbgsras.inserted,
      skipped: ingestResult.kbgsras.skipped,
    },
    eqkam: {
      events_found: ingestResult.eqkam.events.length,
      inserted: ingestResult.eqkam.inserted,
      skipped: ingestResult.eqkam.skipped,
    },
    usgs: ingestResult.usgs ? {
      events_found: ingestResult.usgs.events.length,
      inserted: ingestResult.usgs.inserted,
      skipped: ingestResult.usgs.skipped,
    } : undefined,
    mchs: ingestResult.mchs ? {
      events_found: ingestResult.mchs.events.length,
      inserted: ingestResult.mchs.inserted,
      skipped: ingestResult.mchs.skipped,
    } : undefined,
    news: ingestResult.news ? {
      events_found: ingestResult.news.events.length,
      inserted: ingestResult.news.inserted,
      skipped: ingestResult.news.skipped,
    } : undefined,
    minec: ingestResult.minec ? {
      events_found: ingestResult.minec.events.length,
      inserted: ingestResult.minec.inserted,
      skipped: ingestResult.minec.skipped,
    } : undefined,
    road: ingestResult.road ? {
      events_found: ingestResult.road.events.length,
      inserted: ingestResult.road.inserted,
      skipped: ingestResult.road.skipped,
    } : undefined,
    visitkamchatka: ingestResult.visitkamchatka ? {
      events_found: ingestResult.visitkamchatka.events.length,
      inserted: ingestResult.visitkamchatka.inserted,
      skipped: ingestResult.visitkamchatka.skipped,
    } : undefined,
    // Раннер читает это поле и приносит снимки второй ходкой (cron-safety-ingest.yml).
    road_basis_needed: extras?.roadBasisNeeded ?? [],
    vk: ingestResult.vk ? {
      events_found: ingestResult.vk.events.length,
      inserted: ingestResult.vk.inserted,
      skipped: ingestResult.vk.skipped,
    } : undefined,
    max: ingestResult.max ? {
      events_found: ingestResult.max.events.length,
      inserted: ingestResult.max.inserted,
      skipped: ingestResult.max.skipped,
    } : undefined,
    firms: ingestResult.firms ? {
      // configured отличает «ключа нет» от «термоточек нет»: без него нули
      // в ответе неразличимы, и проверка после настройки env превращается
      // в гадание (живой случай 28.07 — владелец добавил FIRMS_MAP_KEY,
      // а подтвердить работу по логу крона было нечем).
      configured: Boolean(process.env.FIRMS_MAP_KEY),
      hotspots: ingestResult.firms.rawItems ?? 0,
      events_found: ingestResult.firms.events.length,
      inserted: ingestResult.firms.inserted,
      skipped: ingestResult.firms.skipped,
      // Постоянные источники тепла (вулкан/гейзер/источник рядом, стоят
      // несколько суток, не выросли): не тревога, но и не молчание — разница
      // между «термоточек нет» и «термоточки есть, мы их не объявили» должна
      // читаться из ответа (§4.0).
      suppressed_static: ingestResult.firms.suppressed ?? [],
    } : undefined,
    total_inserted: ingestResult.total_inserted,
    real_time_updated: rtStatus.updated,
    // Сколько протухших по жанру записей снято этим прогоном. Ноль здесь —
    // «проверено, чисто», а не «не проверяли»: поле есть всегда.
    pruned_genres: pruned ?? null,
    // Дорожные предупреждения: сколько получили точку привязки, сколько
    // остались зонными из-за неоднозначности имени и сколько — из-за того,
    // что такой точки у нас нет. Три исхода видны раздельно: «не привязали»
    // по разным причинам чинится по-разному.
    road_anchors: roadAnchors ?? null,
    dated_caps: datedCaps ?? null,
    park_holds: parkHolds ?? null,
    // Отказ этих двух проходов открывает дорогу к зелёному: ошибка — в
    // errors выше и здесь причиной, а не нулём (§4.0).
    park_reopenings: parkReopenings ?? null,
    park_status_unknown: parkUnknown ?? null,
    // Открытия маршрутов: привязка плюс отсеянные приёмом (#4566) — иначе
    // «объявления не было» и «объявление было, словарь его не знает»
    // выглядят одинаково.
    park_route_openings: parkRouteOpeningsReport(parkRouteOpenings, [ingestResult.news, ingestResult.road, ingestResult.visitkamchatka]),
    // Вулканическая привязка теми же тремя исходами: привязано / имя
    // неоднозначно / такого вулкана нет в каталоге. Непривязанное извержение
    // не красит места — цифра здесь единственный способ это заметить.
    volcano_anchors: volcanoAnchors ?? null,
    push_alerts_dispatched: pushResult?.dispatched ?? 0,
    // Сколько звонков намеренно не сделано, потому что об этом типе уже
    // предупреждали и алерт ещё действует (миграция 957). Ноль тут значит
    // «дублей не было», а не «правило выключено» — поле есть всегда.
    push_alerts_suppressed: pushResult?.suppressed ?? 0,
    // #883 (A): источники, которых в этом ответе НЕТ числами, потому что их
    // обслуживает heartbeat-GET. Явный список вместо вводящих в заблуждение
    // «inserted: 0» после того, как heartbeat уже забрал те же посты.
    delegated_to_heartbeat: extras?.delegated_to_heartbeat,
    // Возраст последней доставки от воркфлоу, минут. Цифра в ответе, а не
    // только в алерте: чтобы задержку сейсмо-канала можно было ПОСМОТРЕТЬ,
    // не дожидаясь, пока она перевалит порог. `null` — доставок в журнале
    // нет; это разные вещи с «доставка была только что», и путать их нельзя.
    telegram_seismic_age_min: extras?.telegramSeismicAgeMin,
    // Принятое молчание (knownDormant в SAFETY_SOURCE_EXPECTATIONS): в Telegram
    // не уходит, в теле ответа обязано быть — «не шумим» ≠ «не знаем».
    known_dormant_sources: extras?.knownDormantSources ?? [],
    // Путь чтения каналов t.me: 'direct' | 'relay' | null с причиной. Есть
    // только у heartbeat — POST получает разметку готовой от раннера.
    telegram_fetch: extras?.telegramFetch,
    emsd_fetch: extras?.emsdFetch,
    meteoalert: extras?.meteoalert,
    errors: errors.length > 0 ? errors : undefined,
  });
}

/**
 * Выполнить служебный шаг так, чтобы он не мог уронить приём.
 *
 * Возвращает результат либо `{ error }`. Ошибка попадает в ответ и в лог, но
 * не наверх: тревога 14.08 показала, чем это кончается — падение уборки
 * стирает heartbeat, и монитор объявляет молчание сейсмо-приёма, хотя данные
 * приняты. Свидетельство работы дороже результата уборки.
 */
async function safely<T>(step: string, fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[safety-ingest] шаг «${step}» не прошёл:`, error.slice(0, 200));
    return { error: `${step}: ${error.slice(0, 200)}` };
  }
}

/**
 * Запись heartbeat. Провал записи НЕ глотается молча.
 *
 * Здесь стояло `.catch(() => {})`. Это ровно тот дефект, который весь день
 * ловим, только в самом чувствительном месте: если INSERT не пройдёт, монитор
 * доложит «сейсмо-ингест молчит» — и снова покажет не туда, а в логе не
 * останется ни следа о том, что приём был и запись о нём не легла.
 *
 * Бросить наверх нельзя: тогда сбой журнала уронил бы приём, а это уже пройдено
 * (тревога 3805 минут). Поэтому ошибка называется в логе и не идёт дальше.
 */
function logHeartbeat(
  startedAt: Date,
  durationMs: number,
  totalInserted: number,
  pushDispatched: number,
  // Кто именно отработал. Без этого GET и POST в журнале НЕРАЗЛИЧИМЫ, и
  // вопрос «когда воркфлоу последний раз доставил сейсмику» неотвечаем в
  // принципе: строки одинаковые. А это и есть тот вопрос, задержку которого
  // мы весь день не видели — узнали о ней случайно, разбирая другой сбой.
  trigger: IngestTrigger,
  // Чем закончился прогон — по своим источникам (#1759). Здесь стояло
  // `'success'` безусловно: двадцать часов отказов на каждом прогоне, и
  // сторожа серии молчали, потому что читали этот статус. Теперь тот же
  // heartbeat говорит «частично» и «не смог», а cron-failing / cron-fruitless
  // ловят серию без единой новой проверки.
  status: IngestRunStatus,
  detail: readonly string[],
): void {
  pool.query(
    `INSERT INTO agent_run_history (agent_id, status, started_at, ended_at, duration_ms, items_created, metadata)
     VALUES ('safety-ingest', $5, $1, NOW(), $2, $3, $4)`,
    [
      startedAt,
      durationMs,
      totalInserted,
      JSON.stringify({
        push_dispatched: pushDispatched,
        trigger,
        // Ключи те же, что читает алерт cron-fruitless: skip_reason — класс,
        // empty_reasons[0] — адрес починки словами.
        ...(status === 'success' ? {} : { skip_reason: 'fetch_failed', empty_reasons: detail }),
      }),
      status,
    ],
  ).catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[safety-ingest] heartbeat НЕ записан:', msg.slice(0, 200));
  });
}

/**
 * Минут с последней доставки сейсмики от воркфлоу. `null` — доставок в журнале
 * нет вовсе; это НЕ то же самое, что «только что», и путать их нельзя.
 *
 * Считается до записи heartbeat текущего прогона не по замыслу, а по факту
 * порядка вызовов — и это не важно: GET никогда не пишет workflow_post.
 */
async function telegramSeismicAgeMin(): Promise<number | null> {
  try {
    const { rows } = await pool.query<{ last_post: string | null }>(
      `SELECT MAX(ended_at)::text AS last_post
         FROM agent_run_history
        WHERE agent_id = 'safety-ingest'
          AND metadata->>'trigger' = 'workflow_post'
          AND ended_at > NOW() - INTERVAL '7 days'`,
    );
    const last = rows[0]?.last_post ?? null;
    if (!last) return null;
    return Math.round((Date.now() - new Date(last).getTime()) / 60_000);
  } catch {
    return null;
  }
}

/**
 * Потолок прогона GET (03.11). Супервизор start.js ждёт 120 с и рвёт запрос;
 * до этой правки heartbeat писался только В КОНЦЕ, и зависший шаг (03.11 с
 * 07:19 UTC — ни одной записи четыре часа при живом супервизоре) стирал
 * свидетельство целиком: монитор видел «сейсмо молчит», а какой шаг висит —
 * не видел никто. Теперь в 100 с прогон пишет heartbeat «failed» с именами
 * незавершённых шагов и отвечает 504; сами шаги идемпотентны и дорабатывают
 * в фоне.
 */
const GET_DEADLINE_MS = 100_000;

/** Отмечает шаг незавершённым, пока его промис не осел. */
function tracked<T>(pending: Set<string>, name: string, p: Promise<T>): Promise<T> {
  pending.add(name);
  return p.finally(() => pending.delete(name));
}

// GET — сервер сам тянет t.me (fallback если хостинг разблокирован)
export async function GET(req: Request) {
  const err = authError(req);
  if (err) return err;

  const t0 = Date.now();
  const startedAt = new Date(t0);
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'deadline'>((resolve) => {
    timer = setTimeout(() => resolve('deadline'), GET_DEADLINE_MS);
  });
  const run = runGet(t0, startedAt, pending);
  try {
    const outcome = await Promise.race([run, deadline]);
    if (outcome !== 'deadline') return outcome;
  } finally {
    clearTimeout(timer);
  }
  const stuck = pending.size > 0 ? [...pending] : ['после сбора источников'];
  const detail = [`прогон не уложился в ${GET_DEADLINE_MS / 1000} с; висит: ${stuck.join(', ')}`];
  console.error('[safety-ingest]', detail[0]);
  logHeartbeat(startedAt, Date.now() - t0, 0, 0, 'heartbeat_get', 'failed', detail);
  run.catch((e) => console.error('[safety-ingest] фоновый хвост прогона упал:', e instanceof Error ? e.message : e));
  return Response.json({ ok: false, error: 'deadline', stuck }, { status: 504 });
}

async function runGet(t0: number, startedAt: Date, pending: Set<string>): Promise<Response> {
  // ── Сейсмика больше не ждёт планировщика GitHub (21.09) ─────────────────
  //
  // EQKam приходит страницей t.me, и до сегодня её приносил ТОЛЬКО воркфлоу.
  // Замер за 5,3 суток: 40 прогонов вместо 1524 при объявленных `*/5`;
  // медианный разрыв 188 минут при SLA, который сам воркфлоу объясняет так:
  // «цунами от 185 км ≈ 15 мин». Отказов не было — планировщик просто не
  // запускал, и потому не краснело ничего.
  //
  // Теперь страницу берёт heartbeat: напрямую, а при блокировочном отказе
  // через реле (infra/safety-relay — воркер, который 03.09 и доказал замером
  // чтение t.me). Воркфлоу остаётся вторым путём и ничего не теряет:
  // saveEvent идемпотентен по внешнему id, повторный разбор той же страницы
  // ничего не удваивает.
  //
  // ── Главный источник сейсмики — emsd.ru (24.09, решение владельца) ─────
  //
  // «нам нужно переключиться на этот ресурс, tg не активен у них». Таблица
  // «Последние 10 землетрясений Ml > 4,0» с главной КФ ФИЦ ЕГС РАН закрывает
  // диапазон M4.0–4.9, который шёл ТОЛЬКО из EQKam: USGS у нас спрашивается
  // с M5.0. Скачивается параллельно с остальными, а ЗАПИСЫВАЕТСЯ ниже, после
  // того как USGS уже записал своё: одновременная запись двух источников не
  // увидела бы друг друга, и один толчок стал бы двумя предупреждениями.
  const [ingestAllResult, firmsResult, meteoalertResult, kbgsrasPage, eqkamPage, emsdPage] = await Promise.all([
    tracked(pending, 'ingestAll (USGS/МЧС/VK/новости)', ingestAll()),
    tracked(pending, 'FIRMS', ingestFirmsWildfires()),
    // Предупреждения Росгидромета структурой: уровень, район, срок (08.10).
    tracked(pending, 'meteoalert', ingestMeteoalert()),
    tracked(pending, 't.me/kbgsras', fetchTelegramPreview('kbgsras')),
    tracked(pending, 't.me/eqkam', fetchTelegramPreview('eqkam')),
    tracked(pending, 'emsd.ru', fetchEmsdPage(EMSD_QUAKES_URL)),
  ]);
  const emsdResult: EmsdIngestResult | { error: string } | null = emsdPage.html !== null
    ? await tracked(pending, 'emsd-запись', safely('emsd-ingest', () => ingestEmsdQuakes(emsdPage.html as string)))
    : null;
  const emsdOk = emsdResult !== null && !('error' in emsdResult);
  // Разбор — только когда есть ОБЕ страницы: ingestFromHtml принимает их
  // парой. Пустую строку вместо непрочитанной страницы подставлять нельзя —
  // парсер разберёт её как «канал прислал ноль постов», то есть выдаст
  // неудачу похода за молчанием канала (§4.0, разбор в source-health.ts).
  const telegramPages = kbgsrasPage.html !== null && eqkamPage.html !== null
    ? { kbgsras: kbgsrasPage.html, eqkam: eqkamPage.html }
    : null;
  const telegramResult = telegramPages
    ? await tracked(pending, 'telegram-запись', safely('telegram-ingest', () => ingestFromHtml(telegramPages.kbgsras, telegramPages.eqkam)))
    : null;
  const telegramOk = telegramResult !== null && !('error' in telegramResult);
  const ingestResult = {
    ...ingestAllResult,
    firms: firmsResult,
    meteoalert: meteoalertResult,
    ...(telegramOk
      ? { kbgsras: telegramResult.kbgsras, eqkam: telegramResult.eqkam }
      : {}),
    ...(emsdOk ? { emsd: emsdResult } : {}),
    total_inserted: ingestAllResult.total_inserted + firmsResult.inserted + meteoalertResult.inserted
      + (telegramOk ? telegramResult.total_inserted : 0)
      + (emsdOk ? emsdResult.inserted : 0),
  };
  // Жанровые стражи применяются и к уже лежащему, а не только на приёме.
  // Перепись 11.08: 137 маршрутов из 421 стояли «Не сегодня» из-за одной
  // старой записи — репортаж «спасатели обеспечили безопасность тургруппы».
  // Страж этот глагол знает, но запись попала в базу раньше него, а ручная
  // чистка (миграция 846) шла своим списком глаголов на SQL и до «обеспечила
  // безопасность» не доросла. Два списка об одном правиле разошлись; теперь
  // список один, и хранилище догоняет само. ДО updateRealTimeStatus — иначе
  // он разложит отбракованное по точкам заново.
  //
  // ── Почему в try, а не голым await ─────────────────────────────────────
  //
  // Тревога 14.08: «сейсмо-ингест молчит 3805 минут» при SLA в пять. Приём
  // при этом мог отработать: heartbeat пишется НИЖЕ по коду, и любое падение
  // между приёмом и записью стирает не данные, а СВИДЕТЕЛЬСТВО того, что
  // приём был. Монитор видит тишину и объявляет молчание.
  //
  // Уборка не имеет права убивать приём. Сейсмика — безопасность людей,
  // чистка жанров — гигиена витрины; когда второе роняет первое, порядок
  // важности перевёрнут. Ошибка называется в ответе и не мешает работать.
  const pruned = await tracked(pending, 'prune', safely('prune', () => pruneRejectedGenres(query)));
  // ДО пересчёта статуса: предупреждение «на 3 октября» после конца дня не
  // должно красить места ещё один прогон.
  const datedCaps = await tracked(pending, 'dated-cap', safely('dated-cap', () => capDatedWarnings(query)));
  // Тем же порядком: сезонное закрытие парка, записанное до правила 06.11,
  // должно держаться по новому сроку уже в этом пересчёте, а не гаснуть
  // по прежнему недельному сроку (park-closure-hold.ts).
  const parkHolds = await tracked(pending, 'park-hold', safely('park-hold', () => holdParkClosures(query)));
  // Тем же порядком (решение владельца 06.11): сводка об открытии снимает
  // открытые парки с более раннего закрытия, а после — истёкшее сезонное
  // закрытие без открытия становится «статус не известен». Оба — ДО
  // пересчёта статуса и рассылки: закрытие, принятое сейчас, но опубликованное
  // раньше открытия, гаснет до пуша, а место «не знаю» жёлтое уже в этом
  // пересчёте.
  const parkReopenings = await tracked(pending, 'park-reopening', safely('park-reopening', () => applyParkReopenings(query)));
  const parkUnknown = await tracked(pending, 'park-unknown', safely('park-unknown', () => markParkStatusUnknown(query)));
  // Открытие маршрута парка (#4266) находит свои места ДО пересчёта статуса:
  // место открытого маршрута перестаёт быть жёлтым уже в этом пересчёте.
  const parkRouteOpenings = await tracked(pending, 'park-route-opening', safely('park-route-opening', () => bindParkRouteOpenings(query)));
  // ДО раскладки по точкам: привязка даёт дорожному предупреждению
  // координаты, а радиусную ветку ALERT_MATCH_SQL включает именно их
  // наличие. После — предупреждение ушло бы по зоне ещё на один прогон.
  const roadAnchors = await tracked(pending, 'road-anchor', safely('road-anchor', () => anchorRoadAlerts()));
  // Тем же порядком и по той же причине: без привязки вулканическое
  // предупреждение не попадёт в свою ветку и уйдёт зоной ещё на прогон.
  const volcanoAnchors = await tracked(pending, 'volcano-anchor', safely('volcano-anchor', () => anchorVolcanoAlerts()));
  const [rtStatus, pushResult] = await Promise.all([
    tracked(pending, 'статусы точек', updateRealTimeStatus()),
    tracked(pending, 'push', dispatchPushAlerts()),
  ]);
  const durationMs = Date.now() - t0;
  // Статус — по источникам, которыми владеет heartbeat (см. записи здоровья
  // ниже): kbgsras/eqkam сюда НЕ входят, t.me с хостинга гео-закрыт, и по ним
  // GET был бы «частичным» вечно.
  const getSources: RunSource[] = [
    // Телеграм-каналы входят в статус ТОЛЬКО когда мы за ними ходили. Не
    // смогли — это отдельная строка отчёта ниже (telegram_fetch), а не
    // «частичный прогон» навсегда: путь может быть закрыт не у нас.
    ...(telegramOk
      ? [
          { label: 'КБГС РАН (t.me)', errors: telegramResult.kbgsras.errors, inserted: telegramResult.kbgsras.inserted },
          { label: 'EQKam (t.me)', errors: telegramResult.eqkam.errors, inserted: telegramResult.eqkam.inserted },
        ]
      : []),
    // emsd.ru — как t.me: входит в статус, только когда за ним сходили.
    // Не дошли — строка emsd_fetch в ответе и тишина в здоровье источника,
    // а не «частичный прогон» из-за чужого сервера.
    ...(emsdOk
      ? [{ label: 'КФ ЕГС — землетрясения (emsd.ru)', errors: emsdResult.errors, inserted: emsdResult.inserted }]
      : []),
    { label: 'МЧС RSS (41.mchs)', errors: ingestResult.mchs.errors, inserted: ingestResult.mchs.inserted },
    { label: 'USGS', errors: ingestResult.usgs.errors, inserted: ingestResult.usgs.inserted },
    { label: 'новостные ленты', errors: ingestResult.news.errors, inserted: ingestResult.news.inserted },
    ...(process.env.VK_SERVICE_TOKEN
      ? [{ label: 'VK — МЧС Камчатки', errors: ingestResult.vk.errors, inserted: ingestResult.vk.inserted }]
      : []),
    ...(process.env.FIRMS_MAP_KEY
      ? [{ label: 'NASA FIRMS (пожары)', errors: firmsResult.errors, inserted: firmsResult.inserted }]
      : []),
    { label: 'Росгидромет (meteoalert)', errors: meteoalertResult.errors, inserted: meteoalertResult.inserted },
  ];
  logHeartbeat(
    startedAt, durationMs, ingestResult.total_inserted, pushResult.dispatched, 'heartbeat_get',
    ingestRunStatus(getSources), ingestRunDetail(getSources),
  );
  // kbgsras и eqkam пишутся ТОЛЬКО когда heartbeat их реально прочитал.
  //
  // Прежде их здоровье принадлежало POST'у целиком, и довод был верен: t.me
  // с хостинга не читался, heartbeat писал бы «пусто» каждые пять минут, и
  // канал выглядел бы вечно свежим независимо от того, доставил воркфлоу или
  // нет. Теперь heartbeat читать УМЕЕТ — но не всегда сможет (реле может
  // отказать, t.me может закрыться плотнее), и довод обязан пережить это
  // изменение, а не исчезнуть вместе с ним.
  //
  // Поэтому условие ровно то же, только проверяется делом: сходили и
  // разобрали — владеем и пишем; не сходили — молчим, и last_run_at
  // по-прежнему означает «когда принёс воркфлоу». Запись «пусто» после
  // неудачного похода была бы той же ложью, от которой правило и защищало.
  const knownDormantGet = await watchSourceHealth(await Promise.all([
    ...(telegramOk
      ? [
          entryFor('kbgsras', 'КБГС РАН (сейсмо)', telegramResult.kbgsras),
          entryFor('eqkam', 'EMSD/EQKam (сейсмо)', telegramResult.eqkam),
        ]
      : []),
    // Записывается ТОЛЬКО после похода, который дошёл и разобрался. Таблица
    // по определению не пустеет, поэтому тишина здесь значит одно: не можем
    // прочитать emsd.ru. Её и ловит порог в SAFETY_SOURCE_EXPECTATIONS.
    ...(emsdOk ? [entryFor('emsd_quakes', 'КФ ЕГС — землетрясения (emsd.ru)', emsdResult)] : []),
    entryFor('mchs_rss', 'МЧС RSS (41.mchs)', ingestResult.mchs),
    entryFor('vk_mchs', 'VK — МЧС Камчатки', ingestResult.vk, { requiresEnv: 'VK_SERVICE_TOKEN' }),
    entryFor('max_mchs', 'MAX — МЧС Камчатки', undefined, { notFetched: true }),
    // FIRMS пишется в health для видимости в админке, но НЕ входит в
    // SAFETY_SOURCE_EXPECTATIONS: «нет термоточек» неотличимо от «нет пожаров»
    // (сезонность) — dead-алерт по тишине был бы ложью.
    entryFor('firms', 'NASA FIRMS (пожары)', firmsResult, { requiresEnv: 'FIRMS_MAP_KEY' }),
    // Ответ всегда несёт оба региона, даже без предупреждений («оповещения
    // не требуется»), — поэтому тишина здесь значит «не читаем», и порог
    // в SAFETY_SOURCE_EXPECTATIONS считает живость по регионам.
    entryFor('meteoalert', 'Росгидромет — предупреждения (meteoalert)', meteoalertResult),
  ]));
  // GET дёргает супервизор start.js каждые 5 минут — он и есть heartbeat.
  return buildResponse(ingestResult, rtStatus, durationMs, pushResult, 'heartbeat_get',
    {
      telegramSeismicAgeMin: await telegramSeismicAgeMin(),
      knownDormantSources: knownDormantGet,
      // КАКИМ ПУТЁМ прочитаны каналы. Без этого через месяц не отличить
      // «читается из РФ» от «читается через Cloudflare», а это разные
      // зависимости и разные поломки — правило самого реле (scout-relay).
      // Причина неудачи стоит здесь же: «не смогли сходить» обязано быть
      // видно в теле, а не только по отсутствию цифр.
      telegramFetch: {
        kbgsras: { via: kbgsrasPage.via, reason: kbgsrasPage.reason, direct_status: kbgsrasPage.directStatus },
        eqkam: { via: eqkamPage.via, reason: eqkamPage.reason, direct_status: eqkamPage.directStatus },
        ingested: telegramOk,
        ingest_error: telegramResult !== null && 'error' in telegramResult ? telegramResult.error : null,
      },
      meteoalert: { regions: meteoalertResult.regions, retracted: meteoalertResult.retracted },
      emsdFetch: {
        url: EMSD_QUAKES_URL,
        reached: emsdPage.html !== null,
        http_status: emsdPage.status,
        decoded_by: emsdPage.decodedBy,
        error: emsdPage.error ?? (emsdResult !== null && 'error' in emsdResult ? emsdResult.error : null),
        threshold_ml: emsdOk ? emsdResult.table.threshold : null,
        rows_parsed: emsdOk ? emsdResult.table.rows.length : null,
        rows_rejected: emsdOk ? emsdResult.table.rejected.length : null,
        inserted: emsdOk ? emsdResult.inserted : null,
        skipped_expired: emsdOk ? emsdResult.skippedExpired : null,
        skipped_same_quake: emsdOk ? emsdResult.skippedSameQuake : null,
        problems: emsdOk ? emsdResult.table.problems : [],
      },
    }, pruned, roadAnchors, volcanoAnchors, datedCaps, parkHolds, parkReopenings, parkUnknown, parkRouteOpenings);
}

const HtmlBodySchema = z.object({
  kbgsras_html: z.string().min(1),
  eqkam_html: z.string().min(1),
  // Канал Минэкономразвития (законодательство/ограничения для туризма).
  // Optional: старый воркфлоу без этого поля продолжает работать.
  minec_html: z.string().optional(),
  /**
   * Дорожный канал «Право на Руль» (t.me/s/pravonarul): закрытия и
   * ограничения проезда, приказы — снимками (10.10, lib/services/safety/
   * road-channel.ts). Optional: старый воркфлоу и реле его не шлют.
   */
  pravonarul_html: z.string().max(2_000_000).optional(),
  /**
   * Telegram-канал турпортала края (t.me/s/visitkamchatka41): еженедельная
   * сводка Минтура о доступности туристических объектов слово в слово
   * (29.10, lib/services/safety/visitkamchatka-channel). Optional: реле и
   * старый воркфлоу её не шлют.
   */
  visitkamchatka_html: z.string().max(2_000_000).optional(),
  /**
   * RSS kamgov.ru, скачанный раннером: с Timeweb гос-сайт не открывается, и
   * сервер каждый прогон писал «news feed unavailable: kamgov» при живом фиде.
   * Массив — у сайта несколько путей (/rss, /mintur/rss), дубли снимает разбор.
   */
  kamgov_xml: z.array(z.string().max(600_000)).max(5).optional(),
  /**
   * Что ответил раннеру КАЖДЫЙ адрес kamgov.ru (#2064). Без этого поля
   * «раннер не принёс XML» было неотличимо от «лента пуста»: 26.09 все
   * адреса отвечали 403, а отчёт писал «источник ответил, постов нет».
   * Присылает только раннер; реле Cloudflare kamgov не тянет и поля не шлёт —
   * его POST'ы здоровье kamgov не трогают.
   */
  kamgov_fetch: z.array(z.object({
    url: z.string().max(300),
    http: z.number().int(),
    rss: z.boolean(),
  })).max(5).optional(),
  // Канал ГУ МЧС Камчатки в MAX (max.ru/id4101120929_gos). У MAX нет открытого
  // read-API, поэтому раннер сам читает канал и присылает уже готовые посты
  // массивом. Сервер прогоняет каждый через classifyMchsItem — она и есть
  // фильтр мусора (приветствия/анонсы/учения → отброшены). Optional.
  max_items: z.array(z.object({
    id: z.string().min(1),
    text: z.string(),
    date: z.string().optional(),
    link: z.string().optional(),
  })).optional(),
});

// POST — GitHub Actions передаёт уже скачанный HTML (Telegram, geo-заблокирован
// для хостинга), сервер парсит его + сам тянет МЧС RSS и USGS напрямую (эти два
// источника не заблокированы — раньше POST-путь их вообще не вызывал, из-за
// чего волкан-алерты МЧС/#258 никогда не доходили через реальный cron, только
// через ручной GET).
/**
 * Склейка двух половин новостного конвейера: то, что сервер дотянулся сам, и
 * то, что принёс раннер. В ответе крона это по-прежнему один блок `news` —
 * дробить его на два было бы честно к коду и непонятно человеку.
 */
function mergeParseResults(a: ParseResult, b?: ParseResult): ParseResult {
  if (!b) return a;
  return {
    events: [...a.events, ...b.events],
    inserted: a.inserted + b.inserted,
    skipped: a.skipped + b.skipped,
    errors: [...a.errors, ...b.errors],
    unrecognisedOpenings: [...(a.unrecognisedOpenings ?? []), ...(b.unrecognisedOpenings ?? [])],
  };
}

export async function POST(req: Request) {
  const err = authError(req);
  if (err) return err;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = HtmlBodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: 'Missing kbgsras_html or eqkam_html' }, { status: 400 });
  }

  const t0 = Date.now();
  const startedAt = new Date(t0);
  const kamgovXmls = (parsed.data.kamgov_xml ?? []).filter((x) => x.trim().length > 0);
  const kamgovFetch = parsed.data.kamgov_fetch;
  // #883 (B): POST больше НЕ тянет то, что сервер достаёт сам, — VK API, USGS,
  // МЧС RSS и FIRMS обслуживает heartbeat (start.js -> GET каждые 5 минут;
  // его смерть ловит отдельная watchdog-проверка checkSeismicCronDead).
  // POST остаётся транспортом для того, что с хостинга недостижимо:
  // t.me-HTML, kamgov-XML, minec-HTML и посты MAX, принесённые раннером.
  // Двойная работа снята: у VK API лимиты, и лишний поход туда каждые ~час
  // бесплатным не был.
  const [telegramResult, newsFeedResult, kamgovResult, minecResult, maxResult, roadResult, visitkamchatkaResult] = await Promise.all([
    ingestFromHtml(parsed.data.kbgsras_html, parsed.data.eqkam_html),
    // kamgov с сервера не тянется НИКОГДА (гео-блок с Timeweb): его приносит
    // раннер XML'ом ниже. Прежнее условие «тянуть, если раннер не принёс»
    // било в стену 12 раз в час — столько POST'ов шлёт реле Cloudflare, а оно
    // kamgov не забирает по замыслу; каждый писал «news feed unavailable» и
    // держал статус прогона partial. Отсутствие XML — не повод пробовать с
    // того адреса, откуда не открывается по построению.
    ingestNewsFeeds(['kamgov']),
    kamgovXmls.length > 0
      ? ingestNewsFeedXmls(kamgovXmls, 'kamgov')
      // Раннер ходил, а RSS не отдал ни один адрес — это отказ, а не пустая
      // лента (§4.0): коды ответов уходят в ошибки и в здоровье источника.
      : Promise.resolve(kamgovFetch && kamgovFetch.length > 0 ? kamgovUnreachable(kamgovFetch) : undefined),
    parsed.data.minec_html
      ? ingestTelegramNewsHtml(parsed.data.minec_html)
      : Promise.resolve(undefined),
    parsed.data.max_items && parsed.data.max_items.length > 0
      ? ingestMaxItems(parsed.data.max_items)
      : Promise.resolve(undefined),
    // «Право на Руль» — только когда раннер принёс страницу: реле и старый
    // воркфлоу её не шлют, и «не ходили» не равно «канал молчит».
    parsed.data.pravonarul_html
      ? ingestRoadChannelHtml(parsed.data.pravonarul_html)
      : Promise.resolve(undefined as RoadChannelResult | undefined),
    // Сводка Минтура из канала турпортала — тоже только когда раннер принёс
    // страницу: «не ходили» не равно «сводки не было».
    parsed.data.visitkamchatka_html
      ? ingestVisitkamchatkaChannelHtml(parsed.data.visitkamchatka_html)
      : Promise.resolve(undefined as VisitkamchatkaChannelResult | undefined),
  ]);
  // Одна половина новостей пришла с сервера, другая — с раннера; в ответе
  // это по-прежнему один блок `news`.
  const newsResult = mergeParseResults(newsFeedResult, kamgovResult);
  // #883 (A): делегированные источники в ответе POST не показываются числами —
  // «inserted: 0» после того, как heartbeat уже забрал те же посты, читалось
  // как «канал ничего не приносит» и стоило целого разбора. Вместо цифр —
  // явный список delegated_to_heartbeat в ответе.
  const ingestResult = {
    kbgsras: telegramResult.kbgsras,
    eqkam: telegramResult.eqkam,
    news: newsResult,
    minec: minecResult,
    max: maxResult,
    road: roadResult,
    visitkamchatka: visitkamchatkaResult,
    total_inserted: telegramResult.total_inserted
      + newsResult.inserted + (minecResult?.inserted ?? 0) + (maxResult?.inserted ?? 0) + (roadResult?.inserted ?? 0)
      + (visitkamchatkaResult?.inserted ?? 0),
  };
  // Какие снимки дорожных постов ещё не проверены на основание — раннер
  // принесёт только их. Отказ чтения называется в ответе, приём не роняет.
  const roadBasisNeeded = roadResult && roadResult.photoCandidates.length > 0
    ? await safely('road-basis-pending', async () => {
      const pending = await pendingBasisChecks(roadResult.photoCandidates.map((c) => c.external_id));
      return roadResult.photoCandidates.filter((c) => pending.has(c.external_id)).slice(0, 3);
    })
    : [];
  // Жанровые стражи применяются и к уже лежащему, а не только на приёме.
  // Перепись 11.08: 137 маршрутов из 421 стояли «Не сегодня» из-за одной
  // старой записи — репортаж «спасатели обеспечили безопасность тургруппы».
  // Страж этот глагол знает, но запись попала в базу раньше него, а ручная
  // чистка (миграция 846) шла своим списком глаголов на SQL и до «обеспечила
  // безопасность» не доросла. Два списка об одном правиле разошлись; теперь
  // список один, и хранилище догоняет само. ДО updateRealTimeStatus — иначе
  // он разложит отбракованное по точкам заново.
  //
  // ── Почему в try, а не голым await ─────────────────────────────────────
  //
  // Тревога 14.08: «сейсмо-ингест молчит 3805 минут» при SLA в пять. Приём
  // при этом мог отработать: heartbeat пишется НИЖЕ по коду, и любое падение
  // между приёмом и записью стирает не данные, а СВИДЕТЕЛЬСТВО того, что
  // приём был. Монитор видит тишину и объявляет молчание.
  //
  // Уборка не имеет права убивать приём. Сейсмика — безопасность людей,
  // чистка жанров — гигиена витрины; когда второе роняет первое, порядок
  // важности перевёрнут. Ошибка называется в ответе и не мешает работать.
  const pruned = await safely('prune', () => pruneRejectedGenres(query));
  // ДО пересчёта статуса: предупреждение «на 3 октября» после конца дня не
  // должно красить места ещё один прогон.
  const datedCaps = await safely('dated-cap', () => capDatedWarnings(query));
  const parkHolds = await safely('park-hold', () => holdParkClosures(query));
  const parkReopenings = await safely('park-reopening', () => applyParkReopenings(query));
  const parkUnknown = await safely('park-unknown', () => markParkStatusUnknown(query));
  const parkRouteOpenings = await safely('park-route-opening', () => bindParkRouteOpenings(query));
  // ДО раскладки по точкам: привязка даёт дорожному предупреждению
  // координаты, а радиусную ветку ALERT_MATCH_SQL включает именно их
  // наличие. После — предупреждение ушло бы по зоне ещё на один прогон.
  const roadAnchors = await safely('road-anchor', () => anchorRoadAlerts());
  // Тем же порядком и по той же причине: без привязки вулканическое
  // предупреждение не попадёт в свою ветку и уйдёт зоной ещё на прогон.
  const volcanoAnchors = await safely('volcano-anchor', () => anchorVolcanoAlerts());
  const [rtStatus, pushResult] = await Promise.all([updateRealTimeStatus(), dispatchPushAlerts()]);
  const durationMs = Date.now() - t0;
  // Статус — по источникам, которые приносит воркфлоу (те же, что в записях
  // здоровья ниже). Делегированные heartbeat'у сюда не входят по построению.
  const postSources: RunSource[] = [
    { label: 'КБГС РАН (сейсмо)', errors: telegramResult.kbgsras.errors, inserted: telegramResult.kbgsras.inserted },
    { label: 'EMSD/EQKam (сейсмо)', errors: telegramResult.eqkam.errors, inserted: telegramResult.eqkam.inserted },
    ...(maxResult ? [{ label: 'MAX — МЧС Камчатки', errors: maxResult.errors, inserted: maxResult.inserted }] : []),
    ...(roadResult ? [{ label: 'Право на Руль — дороги', errors: roadResult.errors, inserted: roadResult.inserted }] : []),
    ...(visitkamchatkaResult ? [{ label: 'Турпортал края — сводка Минтура', errors: visitkamchatkaResult.errors, inserted: visitkamchatkaResult.inserted }] : []),
  ];
  logHeartbeat(
    startedAt, durationMs, ingestResult.total_inserted, pushResult.dispatched, 'workflow_post',
    ingestRunStatus(postSources), ingestRunDetail(postSources),
  );
  // ЛОВУШКА из #883, решённая ПО ПОСТРОЕНИЮ: делегированные источники
  // (vk_mchs, mchs_rss, firms) здесь НЕ упоминаются вовсе — ни ok, ни
  // not_fetched. Отсутствие записи не трогает их строку в
  // safety_source_health: её каждые 5 минут обновляет heartbeat-GET, и
  // ложный КРИТ «живой канал МЧС мёртв» невозможен. Писать сюда
  // not_fetched было бы ровно той ошибкой, о которой предупреждала issue.
  const knownDormantPost = await watchSourceHealth(await Promise.all([
    entryFor('kbgsras', 'КБГС РАН (сейсмо)', telegramResult.kbgsras),
    entryFor('eqkam', 'EMSD/EQKam (сейсмо)', telegramResult.eqkam),
    // maxResult undefined = раннер не прислал постов (MAX-SPA пуст) → not_fetched.
    // MAX не делегирован: его умеет читать только раннер, heartbeat не покрывает.
    entryFor('max_mchs', 'MAX — МЧС Камчатки', maxResult),
    // «Право на Руль» — только когда раннер принёс страницу (реле её не шлёт).
    ...(parsed.data.pravonarul_html ? [entryFor('pravonarul', 'Право на Руль — дороги (Telegram)', roadResult)] : []),
    // Турпортал — тем же правилом: запись только когда раннер принёс страницу.
    ...(parsed.data.visitkamchatka_html
      ? [entryFor('visitkamchatka', 'Турпортал края — сводка Минтура (t.me/visitkamchatka41)', visitkamchatkaResult)]
      : []),
    // kamgov — только когда раннер сообщил, что ходил (kamgov_fetch): POST'ы
    // реле Cloudflare его не тянут, и «не ходили» не должно читаться как
    // «молчит» (тот же приём, что с делегированными выше).
    ...(kamgovFetch && kamgovFetch.length > 0
      ? [entryFor('kamgov', 'kamgov.ru — сводки Минтура', kamgovResult)]
      : []),
  ]));
  // POST приходит из GitHub Actions с данными, которые сервер не достаёт сам.
  return buildResponse(ingestResult, rtStatus, durationMs, pushResult, 'workflow_post', {
    delegated_to_heartbeat: ['mchs_rss', 'usgs', 'vk_mchs', 'firms', 'meteoalert'],
    knownDormantSources: knownDormantPost,
    roadBasisNeeded,
  }, pruned, roadAnchors, volcanoAnchors, datedCaps, parkHolds, parkReopenings, parkUnknown, parkRouteOpenings);
}
