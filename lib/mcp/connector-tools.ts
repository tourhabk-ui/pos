/**
 * `search` и `fetch` — пара инструментов, которую требуют коннекторы ChatGPT
 * (ступень 2 агентного контура, решение владельца 12.10 «го, делай ступень 2»).
 *
 * ── Зачем ─────────────────────────────────────────────────────────────────
 *
 * ChatGPT без Developer Mode отвергает MCP-сервер, у которого нет инструментов
 * ровно с именами `search` и `fetch`; deep research зовёт только их. Форма —
 * по документации OpenAI (developers.openai.com/docs/mcp):
 *   search(query)  → { results: [{ id, title, url }] }
 *   fetch(id)      → { id, title, text, url, metadata? }
 * Объект уходит и как structuredContent, и JSON-строкой в content[0].text;
 * цитата у ChatGPT появляется только при непустом `url`.
 *
 * Имена, лимиты и схемы — в lib/mcp/connector-schemas (без базы: их читает
 * реестр, а реестр — страница /mcp, собираемая на сборке без DATABASE_URL).
 * Здесь — исполнение с SQL.
 *
 * ── Что ищется ────────────────────────────────────────────────────────────
 *
 * Четыре публичных источника, каждый под своим гейтом витрины — тем же, что
 * у страниц сайта, чтобы агент не нашёл то, чего турист не видит:
 *   tour  — operator_tours через publicTourSql (lib/tours/public-visibility);
 *   place — places: видимые и не слитые (NOT_MERGED, lib/places/aliases);
 *   stay  — accommodations через publicAccommodationSql (модерация);
 *   route — v_kamchatka_routes_api с is_visible (CLAUDE.md §4: только через
 *           представление).
 * Отбор — по СЛОВАМ запроса, каждое своим параметром ILIKE по названию и
 * описанию (lib/mcp/search-terms: русские основы, английский словарь);
 * запись проходит при совпадении любого слова, ранг — число совпавших слов,
 * затем pg_trgm similarity() по названию (расширение в baseline прода, им же
 * считает сверка мест с OSM). До 12.10 вся строка шла в ILIKE одним куском,
 * и «Курильское озеро медведи» — пример из описания инструмента — на проде
 * отвечал пусто.
 *
 * ── Чего здесь нет ────────────────────────────────────────────────────────
 *
 * Телефонов и почт: ни контактов жилья, ни контактов операторов, ни данных
 * туристов (pd-guard). Выдуманных полей: чего в строке нет — в тексте нет.
 * Опасностей, выведенных шаблоном 070 из типа места: правило одно на
 * платформу (lib/safety/profile-source), и читает это чужой ИИ-клиент, который
 * повторит как факт. Частичных ответов: отказ любого из четырёх источников —
 * отказ всего поиска с SQLSTATE в логе (§4.0), а не «нашлось меньше».
 *
 * Сторож: tests/unit/mcp-chatgpt-connector.test.ts.
 */

import { pool } from '@/lib/db-pool';
import { trailFacilitiesFor, trailFacilitiesAgentLines } from '@/lib/routes/trail-facilities';
import { publicTourSql } from '@/lib/tours/public-visibility';
import { sellerLegalName } from '@/lib/tours/seller-requisites';
import { nearestFreeDateSql } from '@/lib/tours/nearest-free-date';
import { anyDayOpenSql } from '@/lib/tours/schedule-kind';
import { offerOrderDay, orderOffersBy } from '@/lib/tours/offer-order';
import { loadPlaceTours, offerLinesForAgent } from '@/lib/places/place-tours';
import { publicAccommodationSql } from '@/lib/stay/moderation';
import { NOT_MERGED } from '@/lib/places/aliases';
import { tourPath } from '@/lib/tours/tour-url';
import { getPublicBaseUrl } from '@/lib/config';
import { containsPattern, yoFoldedSql } from '@/lib/db/like';
import { PRICE_UNIT_LABELS } from '@/lib/tours/labels';
import { searchTerms } from '@/lib/mcp/search-terms';
import { logText } from '@/lib/log/log-text';
import { McpUserError } from '@/lib/mcp/jsonrpc';
import { asProfileSource, honestSafetyFields } from '@/lib/safety/profile-source';
import { HAZARDS } from '@/lib/safety/hazard-labels';
import { describeForAgent } from '@/lib/places/description-voice';
import { garbageSignature } from '@/lib/agents/evo/content-sanitizer';
import { routeToday, routeTodayLines } from '@/lib/routes/route-today';
import { routePermitCaseFor, routePermitLines } from '@/lib/parks/route-permit';
import { approvedRouteCaseByParkName, approvedRouteLines } from '@/lib/parks/approved-routes';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { placeZoneLabel, routeDifficultyLabel, routeSeasonLabel, routeTypeLabel } from '@/lib/places/zone-labels';
import { groupSentenceIfUnlimited } from '@/lib/tours/group-size';
import { cardDuration } from '@/lib/tours/card-facts';
import { routeDistanceWords } from '@/lib/routes/distance-words';
import { registryPassportAgentLine } from '@/lib/routes/registry-passport';
import { cancellationShownText } from '@/lib/tours/cancellation-words';
import {
  SEARCH_TOOL_NAME, FETCH_TOOL_NAME, CONNECTOR_TOOL_NAMES,
  SEARCH_RESULTS_MAX, QUERY_MIN_CHARS, QUERY_MAX_CHARS, FETCH_TEXT_MAX,
} from '@/lib/mcp/connector-schemas';

export {
  SEARCH_TOOL, FETCH_TOOL, SEARCH_TOOL_NAME, FETCH_TOOL_NAME, CONNECTOR_TOOL_NAMES,
  SEARCH_RESULTS_MAX, QUERY_MIN_CHARS, QUERY_MAX_CHARS, FETCH_TEXT_MAX,
} from '@/lib/mcp/connector-schemas';

export type DocKind = 'tour' | 'place' | 'stay' | 'route';

export interface DocId {
  kind: DocKind;
  key: string;
}

const KINDS: ReadonlySet<string> = new Set(['tour', 'place', 'stay', 'route']);
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;

/** `tour:12`, `place:kurilskoe-ozero`, `stay:<uuid>`, `route:<slug>` → род и ключ; мусор — null. */
export function parseDocId(raw: unknown): DocId | null {
  if (typeof raw !== 'string') return null;
  const m = /^([a-z]+):(.+)$/.exec(raw.trim());
  if (!m || !KINDS.has(m[1]) || !KEY_RE.test(m[2])) return null;
  return { kind: m[1] as DocKind, key: m[2] };
}

export function docId(kind: DocKind, key: string): string {
  return `${kind}:${key}`;
}

export function docUrl(kind: DocKind, key: string, base: string = getPublicBaseUrl()): string {
  const b = base.replace(/\/$/, '');
  switch (kind) {
    case 'tour': return `${b}${tourPath({ id: key })}`;
    case 'place': return `${b}/places/${encodeURIComponent(key)}`;
    case 'stay': return `${b}/accommodations/${encodeURIComponent(key)}`;
    case 'route': return `${b}/routes/${encodeURIComponent(key)}`;
  }
}

export interface SearchResultItem {
  id: string;
  title: string;
  url: string;
}

export interface SearchResult {
  results: SearchResultItem[];
}

interface HitRow {
  key: string;
  title: string;
  score: number | null;
  /** Сколько слов запроса нашлось в записи (название или описание). */
  hits: number | string | null;
  /** Только у туров: ближайшая свободная дата (правило 1в). */
  nearest_free_date?: string | null;
  /** Только у туров: тур «в любой день сезона» открыт сейчас (правило 1в). */
  any_day_open?: boolean | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readQuery(raw: unknown): string {
  const q = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (q.length < QUERY_MIN_CHARS) {
    throw new McpUserError(`Запрос короче ${QUERY_MIN_CHARS} символов — искать нечего. Передайте слова запроса в поле query.`, 'invalid_args:query');
  }
  if (q.length > QUERY_MAX_CHARS) {
    throw new McpUserError(`Запрос длиннее ${QUERY_MAX_CHARS} символов — сократите его.`, 'invalid_args:query');
  }
  return q;
}

function sqlFailure(source: string, err: unknown): Error {
  const code = (err as { code?: unknown })?.code;
  console.error(`[mcp/search] источник ${source} не прочитан:`, typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : '', logText(err instanceof Error ? err.message : err, 200));
  return new Error(`search: источник ${source} не ответил`);
}

/**
 * Условие и ранг по словам запроса. Слова — параметры $2..$(n+1) ($1 занят
 * строкой запроса для similarity). Запись проходит, если ЛЮБОЕ слово есть
 * в любой из колонок; `hits` — сколько слов нашлось. Текст колонок — только
 * литералы отсюда, параметры — только `$n`: конкатенации чужого текста нет.
 */
export function termSql(cols: readonly string[], terms: number): { where: string; hits: string } {
  if (terms < 1) throw new Error('termSql: нужно хотя бы одно слово');
  const perTerm = Array.from({ length: terms }, (_, i) => {
    const p = `$${i + 2}`;
    // «ё» как «е» (lib/db/like, 25.12): слова запроса уже приведены
    // (searchTerms), колонки — нет, и запись «Мёртвый лес» не находилась вовсе.
    return `(${cols.map((c) => `${yoFoldedSql(c)} ILIKE ${p}`).join(' OR ')})`;
  });
  return {
    where: perTerm.join(' OR '),
    hits: perTerm.map((t) => `(${t})::int`).join(' + '),
  };
}

/** Четыре запроса поиска для `terms` слов — одно место, которое читают и исполнение, и pg-тест. */
export function searchSql(terms: number): Record<DocKind, string> {
  const tour = termSql(['ot.title', "COALESCE(ot.short_description, '')", "COALESCE(ot.description, '')", "COALESCE(ot.location_name, '')"], terms);
  const place = termSql(['p.name', "COALESCE(p.description, '')"], terms);
  const stay = termSql(['a.name', "COALESCE(a.description, '')", "COALESCE(a.location_zone, '')"], terms);
  const route = termSql(['r.title', "COALESCE(r.description, '')"], terms);
  return {
    // Туры: ORDER BY только по hits — это релевантность запросу, а не порядок
    // витрины. Внутри одинакового числа совпавших слов порядок задаёт правило
    // 1в (orderTourHits, слово владельца 29.10): похожесть и длина названия
    // между турами разных компаний не решают, кто выше. LIMIT нет — срез
    // по неизвестному порядку отрезал бы туры до правила.
    tour: `SELECT ot.id::text AS key, ot.title, similarity(ot.title, $1) AS score, ${tour.hits} AS hits,
              ${nearestFreeDateSql('ot')} AS nearest_free_date, ${anyDayOpenSql('ot')} AS any_day_open
       FROM operator_tours ot
      WHERE ${publicTourSql('ot')}
        AND (${tour.where})
      ORDER BY hits DESC`,
    place: `SELECT COALESCE(p.slug, p.ark_id::text) AS key, p.name AS title, similarity(p.name, $1) AS score, ${place.hits} AS hits
       FROM places p
      WHERE p.is_visible = TRUE AND ${NOT_MERGED('p')}
        AND (${place.where})
      ORDER BY hits DESC, similarity(p.name, $1) DESC, char_length(p.name) ASC, p.name ASC
      LIMIT ${SEARCH_RESULTS_MAX}`,
    stay: `SELECT a.id::text AS key, a.name AS title, similarity(a.name, $1) AS score, ${stay.hits} AS hits
       FROM accommodations a
      WHERE ${publicAccommodationSql('a')}
        AND (${stay.where})
      ORDER BY hits DESC, similarity(a.name, $1) DESC, char_length(a.name) ASC, a.name ASC
      LIMIT ${SEARCH_RESULTS_MAX}`,
    route: `SELECT COALESCE(r.slug, r.ark_id::text, r.id::text) AS key, r.title, similarity(r.title, $1) AS score, ${route.hits} AS hits
       FROM v_kamchatka_routes_api r
      WHERE r.is_visible = TRUE
        AND (${route.where})
      ORDER BY hits DESC, similarity(r.title, $1) DESC, char_length(r.title) ASC, r.title ASC
      LIMIT ${SEARCH_RESULTS_MAX}`,
  };
}

/** Параметры к searchSql: строка запроса для similarity и шаблон ILIKE на каждое слово. */
export function searchParams(query: string): string[] {
  return [query, ...searchTerms(query).map(containsPattern)];
}

/**
 * Туры поиска: больше совпавших слов — выше (релевантность), внутри равного
 * числа — правило 1в (lib/tours/offer-order). Похожесть названия у тура в
 * слиянии с другими родами — лучшая в его группе: группа идёт в общий список
 * целиком, и порядок внутри неё правило не теряет.
 */
export function orderTourHits<T extends HitRow>(rows: readonly T[], day: string): T[] {
  const groups = new Map<number, T[]>();
  for (const r of rows) {
    const h = Number(r.hits ?? 0);
    const g = groups.get(h);
    if (g) g.push(r);
    else groups.set(h, [r]);
  }
  return [...groups.entries()]
    .sort((a, b) => b[0] - a[0])
    .flatMap(([, g]) => {
      const best = Math.max(...g.map((r) => Number(r.score ?? 0)));
      return orderOffersBy(g, (r) => ({ id: r.key, nearestFreeDate: r.nearest_free_date ?? null, anyDayOpen: r.any_day_open ?? null }), { day })
        .map((r) => ({ ...r, score: best }));
    });
}

type KindHit = HitRow & { kind: DocKind };

/** Порядок слияния родов — как до 29.10: совпавшие слова, похожесть, короче имя. */
function compareKindHits(a: KindHit, b: KindHit): number {
  return (Number(b.hits ?? 0) - Number(a.hits ?? 0))
    || (Number(b.score ?? 0) - Number(a.score ?? 0))
    || a.title.length - b.title.length
    || a.title.localeCompare(b.title, 'ru');
}

/**
 * Поиск по четырём источникам разом. Каждый источник — свой запрос под своим
 * гейтом; слияние — по числу совпавших слов, затем по similarity названия,
 * при равенстве — короткое имя первым. Туры входят в слияние уже в порядке
 * orderTourHits, и слияние его не переставляет.
 */
export async function searchDocuments(rawQuery: unknown, base: string = getPublicBaseUrl()): Promise<SearchResult> {
  const q = readQuery(rawQuery);
  const params = searchParams(q);
  const sql = searchSql(params.length - 1);

  const tours = pool.query<HitRow>(sql.tour, params).catch((err: unknown) => { throw sqlFailure('tours', err); });
  const places = pool.query<HitRow>(sql.place, params).catch((err: unknown) => { throw sqlFailure('places', err); });
  const stays = pool.query<HitRow>(sql.stay, params).catch((err: unknown) => { throw sqlFailure('stays', err); });
  const routes = pool.query<HitRow>(sql.route, params).catch((err: unknown) => { throw sqlFailure('routes', err); });

  const [t, p, s, r] = await Promise.all([tours, places, stays, routes]);
  const tourHits: KindHit[] = orderTourHits(t.rows, offerOrderDay()).map((x) => ({ ...x, kind: 'tour' as const }));
  const others: KindHit[] = [
    ...p.rows.map((x) => ({ ...x, kind: 'place' as const })),
    ...s.rows.map((x) => ({ ...x, kind: 'stay' as const })),
    ...r.rows.map((x) => ({ ...x, kind: 'route' as const })),
  ].sort(compareKindHits);
  // Слияние двух упорядоченных списков: сравниваются только головы, поэтому
  // туры остаются в порядке правила, а место каждого тура среди мест, жилья и
  // маршрутов — как раньше.
  const hits: KindHit[] = [];
  let i = 0;
  let j = 0;
  while (i < tourHits.length || j < others.length) {
    if (j >= others.length || (i < tourHits.length && compareKindHits(tourHits[i], others[j]) <= 0)) hits.push(tourHits[i++]);
    else hits.push(others[j++]);
  }
  return {
    results: hits.slice(0, SEARCH_RESULTS_MAX).map((h) => ({
      id: docId(h.kind, h.key),
      title: h.title,
      url: docUrl(h.kind, h.key, base),
    })),
  };
}

export interface FetchResult {
  id: string;
  title: string;
  text: string;
  url: string;
  metadata: Record<string, unknown>;
}

function line(label: string, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.length ? `${label}: ${value.map(String).join('; ')}` : null;
  const s = String(value).trim();
  return s ? `${label}: ${s}` : null;
}

function joinLines(parts: Array<string | null>): string {
  return parts.filter((x): x is string => Boolean(x)).join('\n').slice(0, FETCH_TEXT_MAX);
}

function notFound(id: string): McpUserError {
  return new McpUserError(`Записи ${id} нет среди опубликованных — возможно, она снята с витрины. Повторите search.`, 'not_found');
}

interface TourRow {
  id: string; title: string; slug: string | null; short_description: string | null; description: string | null;
  base_price: string | null; currency: string | null; price_unit: string | null; duration_hours: string | null;
  duration_type: string | null; multi_day_count: number | null; difficulty: string | null;
  season_start: string | null; season_end: string | null; location_name: string | null;
  included: string[] | null; not_included: string[] | null; what_to_bring: string[] | null; safety_notes: string[] | null;
  program: Array<{ title?: string; text?: string }> | null; price_note: string | null; cancellation_policy: string | null;
  max_participants: number | null; group_size_unlimited: boolean | null;
  operator_name: string | null;
  /** Юрлицо исполнителя — только legal_info.companyName, как в get_tour_details. */
  operator_legal_name: string | null;
}

async function fetchTour(key: string, base: string): Promise<FetchResult> {
  const id = docId('tour', key);
  if (!/^\d{1,15}$/.test(key)) throw notFound(id);
  const { rows: [t] } = await pool.query<TourRow>(
    `SELECT ot.id::text AS id, ot.title, ot.slug, ot.short_description, ot.description,
            ot.base_price::text AS base_price, ot.currency, ot.price_unit, ot.duration_hours::text AS duration_hours,
            ot.duration_type, ot.multi_day_count, ot.difficulty,
            ot.season_start::text AS season_start, ot.season_end::text AS season_end, ot.location_name,
            ot.included, ot.not_included, ot.what_to_bring, ot.safety_notes, ot.program, ot.price_note,
            ot.cancellation_policy, ot.max_participants, ot.group_size_unlimited, p.name AS operator_name,
            NULLIF(btrim(p.legal_info->>'companyName'), '') AS operator_legal_name
       FROM operator_tours ot
       LEFT JOIN partners p ON p.id::text = ot.operator_id::text
      WHERE ot.id = $1::bigint AND ${publicTourSql('ot')}
      LIMIT 1`,
    [key],
  );
  if (!t) throw notFound(id);
  const program = Array.isArray(t.program)
    ? t.program.map((s, i) => `${i + 1}. ${[s.title, s.text].filter(Boolean).join(' — ')}`).join('\n')
    : null;
  // Единица цены словами — всегда (#3199): прежде её называли только у «за
  // человека», и цену за группу агент читал как цену с человека, а цену «в
  // день» — как цену всего тура. Незаписанная единица так и названа.
  const price = t.base_price
    ? `${Math.round(Number(t.base_price))} ${t.currency ?? 'RUB'} ${(t.price_unit && PRICE_UNIT_LABELS[t.price_unit]) || '— за что назначена цена, не записано'}`
    : null;
  // Длительность — правилом карточки и get_tours (cardDuration): дни
  // считает правило брони при любом типе тура (20.11). Своя формула здесь
  // называла тур «на день» с пятью днями часами или не называла вовсе.
  const duration = cardDuration(t);
  const text = joinLines([
    `Тур «${t.title}»${t.operator_name ? ` — оператор ${t.operator_name}` : ''}.`,
    // Продавец в fetch — только юрлицо, без ИНН; нет имени — строку не печатаем.
    line('Продавец', sellerLegalName(t)),
    line('Место', t.location_name),
    line('Цена', price),
    line('Длительность', duration),
    line('Сложность', t.difficulty),
    // Группа — только у тура без предела (1342): прочим fetch, как и прежде,
    // числа не называет — max_participants бывает заглушкой (1176), §4.0.
    groupSentenceIfUnlimited(t),
    t.season_start && t.season_end ? `Сезон: ${t.season_start} — ${t.season_end}` : null,
    t.short_description,
    t.description,
    program ? `Программа:\n${program}` : null,
    line('Включено', t.included),
    line('Не включено', t.not_included),
    line('Что взять с собой', t.what_to_bring),
    line('Безопасность', t.safety_notes),
    `Условия отмены: ${cancellationShownText(t.cancellation_policy)}`,
    line('Примечание к цене', t.price_note),
    'Заявка на тур подтверждается оператором; оплата — напрямую оператору.',
  ]);
  return {
    id,
    title: t.title,
    text,
    url: `${base.replace(/\/$/, '')}${tourPath({ id: t.id, slug: t.slug })}`,
    metadata: { kind: 'tour', price: t.base_price ? Number(t.base_price) : null, currency: t.currency, price_unit: t.price_unit, duration, season_start: t.season_start, season_end: t.season_end, operator: t.operator_name },
  };
}

interface PlaceRow {
  key: string; id?: string | null; name: string; description: string | null; essence: string | null; location_type: string | null;
  category: string | null; district: string | null; lat: string | null; lng: string | null; best_season: string | null;
  access_info: string | null; eco_permit_required: boolean | null;
  hazard_types: string[] | null; profile_source: string | null; nearest_medical_km: string | null;
}

/**
 * Опасности места словами — только те, что не выведены шаблоном 070 из типа
 * места: правило одно на платформу (lib/safety/profile-source, миграция
 * 1100). Код без подписи в словаре (HAZARDS) не произносится — та же
 * практика, что у карточки места для Кузьмича (lib/kuzmich/place-info-tool).
 */
function honestHazards(p: Pick<PlaceRow, 'hazard_types' | 'profile_source'>): string[] {
  const kept = honestSafetyFields(
    { hazardTypes: p.hazard_types ?? [], capacityPerDay: null, optimalGroupSize: null, difficultyLevel: null, terrainType: null },
    asProfileSource(p.profile_source),
  ).hazardTypes;
  return [...new Set(kept.map((h) => HAZARDS[h]?.label?.toLocaleLowerCase('ru-RU')).filter((h): h is string => Boolean(h)))];
}

/** fetch обещает полный текст записи: описание не режется, только судится голос. */
const FETCH_DESCRIPTION_MAX = 20_000;

async function fetchPlace(key: string, base: string): Promise<FetchResult> {
  const id = docId('place', key);
  const { rows: [p] } = await pool.query<PlaceRow>(
    `SELECT COALESCE(p.slug, p.ark_id::text) AS key, p.id::text AS id, p.name, p.description, p.essence, p.location_type, p.category,
            p.district, p.lat::text AS lat, p.lng::text AS lng, p.best_season, p.access_info, p.eco_permit_required,
            lsp.hazard_types, lsp.profile_source, lsp.nearest_medical_km::text AS nearest_medical_km
       FROM places p
       LEFT JOIN location_safety_profile lsp ON lsp.agent_route_id = p.ark_id
      WHERE p.is_visible = TRUE AND ${NOT_MERGED('p')}
        AND (p.slug = $1 OR p.ark_id::text = $1)
      ORDER BY (p.slug = $1) DESC
      LIMIT 1`,
    [key],
  );
  if (!p) throw notFound(id);
  const hazards = honestHazards(p);
  // Все предложения туров к месту, с компанией у каждого, в порядке правила
  // 1в (слово владельца 29.10). Ставятся после безопасности: срез длины
  // текста не должен съесть 112. Отказ чтения — строка «не загрузились».
  const offers = p.id ? offerLinesForAgent(p.name, await loadPlaceTours(p.id), base.replace(/\/$/, '')) : [];
  const text = joinLines([
    `${p.name}${p.location_type ? ` (${p.location_type})` : ''}${p.district ? `, ${p.district}` : ''}.`,
    p.lat && p.lng ? `Координаты: ${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}` : null,
    p.essence,
    // Голос описания — тем же правилом, что у get_place_info и
    // get_guardian_context (14.10): fetch отдавал текст как есть, и описание,
    // написанное путевой заметкой («я стою у подножия», «идёшь не меньше
    // недели»), уходило внешнему агенту фактом. Длина — без обрезки: fetch
    // обещает полный текст.
    describeForAgent(p.description, FETCH_DESCRIPTION_MAX),
    line('Лучший сезон', p.best_season),
    line('Как добраться', p.access_info),
    p.eco_permit_required ? 'Нужно разрешение на посещение (ООПТ).' : null,
    line('Опасности', hazards),
    p.nearest_medical_km ? `До медпомощи: ${Number(p.nearest_medical_km)} км` : null,
    'Экстренный вызов на Камчатке — 112. Обстановка сейчас: инструмент get_guardian_context.',
    ...offers,
  ]);
  return {
    id: docId('place', p.key),
    title: p.name,
    text,
    url: docUrl('place', p.key, base),
    metadata: { kind: 'place', location_type: p.location_type, lat: p.lat ? Number(p.lat) : null, lng: p.lng ? Number(p.lng) : null, hazards },
  };
}

interface StayRow {
  id: string; name: string; type: string | null; description: string | null; short_description: string | null;
  location_zone: string | null; price_from: string | null; price_to: string | null; currency: string | null;
  amenities: unknown; cancellation_policy: string | null; external_booking_url: string | null;
}

async function fetchStay(key: string, base: string): Promise<FetchResult> {
  const id = docId('stay', key);
  if (!UUID_RE.test(key)) throw notFound(id);
  const { rows: [a] } = await pool.query<StayRow>(
    `SELECT a.id::text AS id, a.name, a.type, a.description, a.short_description, a.location_zone,
            a.price_per_night_from::text AS price_from, a.price_per_night_to::text AS price_to, a.currency,
            a.amenities, a.cancellation_policy, a.external_booking_url
       FROM accommodations a
      WHERE a.id = $1::uuid AND ${publicAccommodationSql('a')}
      LIMIT 1`,
    [key],
  );
  if (!a) throw notFound(id);
  const amenities = Array.isArray(a.amenities) ? a.amenities.map(String) : null;
  const price = a.price_from
    ? `от ${Math.round(Number(a.price_from))}${a.price_to ? ` до ${Math.round(Number(a.price_to))}` : ''} ${a.currency ?? 'RUB'} за ночь`
    : null;
  const text = joinLines([
    `Жильё «${a.name}»${a.type ? ` (${a.type})` : ''}${a.location_zone ? `, ${a.location_zone}` : ''}.`,
    line('Цена', price),
    a.short_description,
    a.description,
    line('Удобства', amenities),
    line('Условия отмены', a.cancellation_policy),
    a.external_booking_url ? 'Бронь и свободные даты — на сайте объекта, ссылка на карточке.' : 'Заявку на даты подтверждает владелец; расчёт — напрямую с ним. Контакты — на карточке.',
  ]);
  return {
    id,
    title: a.name,
    text,
    url: docUrl('stay', a.id, base),
    metadata: { kind: 'stay', type: a.type, zone: a.location_zone, price_from: a.price_from ? Number(a.price_from) : null, currency: a.currency },
  };
}

interface RouteRow {
  /** `kamchatka_routes.id` — им считается оценка на сегодня (lib/routes/route-today). */
  db_id: string;
  key: string; title: string; description: string | null; difficulty: string | null; distance_km: string | null; distance_note: string | null;
  /** Паспорт реестра, к маршруту не привязанный (1478): колонка как есть. */
  registry_passports: unknown;
  duration_hours: string | null; duration_days: number | null; elevation_gain_m: number | null; season: string | null;
  route_type: string | null; hazards: string[] | null; equipment: string[] | null; mchs_registration_required: boolean | null;
  park_name: string | null; zone: string | null;
}

async function fetchRoute(key: string, base: string): Promise<FetchResult> {
  const id = docId('route', key);
  const { rows: [r] } = await pool.query<RouteRow>(
    `SELECT r.id::text AS db_id, COALESCE(r.slug, r.ark_id::text, r.id::text) AS key, r.title, r.description, r.difficulty,
            r.distance_km::text AS distance_km,
            -- Пометка паспорта к длине (1472): в представлении её нет, читается из таблицы.
            (SELECT k.distance_note FROM kamchatka_routes k WHERE k.id = r.id) AS distance_note,
            -- Паспорт реестра (1478) — тоже только в таблице.
            (SELECT k.registry_passports FROM kamchatka_routes k WHERE k.id = r.id) AS registry_passports,
            r.duration_hours::text AS duration_hours, r.duration_days,
            r.elevation_gain_m, r.season, r.route_type, r.hazards, r.equipment, r.mchs_registration_required,
            r.park_name, r.zone
       FROM v_kamchatka_routes_api r
      WHERE r.is_visible = TRUE
        AND (r.slug = $1 OR r.ark_id::text = $1 OR r.id::text = $1)
      ORDER BY (r.slug = $1) DESC
      LIMIT 1`,
    [key],
  );
  if (!r) throw notFound(id);
  // Оценка маршрута на сегодня (#3302) — та же, что на его карточке и в
  // get_guardian_context. Коннекторы, которые зовут только search и fetch,
  // другого пути к ней не имеют: без неё текст маршрута молчал о закрытом
  // парке. Документ могут прочитать позже, чем он собран, — поэтому дата
  // названа числом, а строки стоят раньше описания: срез длины текста не
  // должен съесть запрет.
  // Условия посещения территории (разрешение парка) — рядом с её названием:
  // строки те же, что в get_guardian_context (lib/parks/route-permit).
  const [today, permit, approved] = await Promise.all([
    routeToday(r.db_id), routePermitCaseFor(r), approvedRouteCaseByParkName(r.db_id, r.park_name ?? null),
  ]);
  const [, mm, dd] = kamchatkaToday().split('-');
  const text = joinLines([
    // Район, вид, сложность и сезон — словами: код из данных агенту не
    // печатается («avachinsky», «radial», «medium», «summer»), молчание лучше
    // латиницы (lib/places/zone-labels).
    `Маршрут «${r.title}»${placeZoneLabel(r.zone) ? `, ${placeZoneLabel(r.zone)}` : ''}.`,
    line('Тип', routeTypeLabel(r.route_type)),
    line('Сложность', routeDifficultyLabel(r.difficulty)),
    line('Дистанция', routeDistanceWords(r.distance_km, r.distance_note)),
    // Паспорт реестра, где нитка может быть другой (#3568, слово владельца
    // 20.11 «1 да»): те же слова, что у Кузьмича, сразу после длины.
    registryPassportAgentLine(r.registry_passports),
    r.duration_days ? `Длительность: ${r.duration_days} дн.` : (r.duration_hours ? `Длительность: ${Number(r.duration_hours)} ч` : null),
    r.elevation_gain_m ? `Набор высоты: ${r.elevation_gain_m} м` : null,
    line('Сезон', routeSeasonLabel(r.season)),
    `Обстановка по маршруту на ${dd}.${mm} (по Камчатке; позже этой даты — спросите заново, инструмент get_guardian_context):`,
    ...routeTodayLines(today),
    // Сырая выдача модели (VS-JSON) вместо описания — не текст о маршруте
    // (14.10: «Восхождение на Корякскую сопку» отдавалось JSON с «probability»).
    r.description && !garbageSignature(r.description) ? r.description : null,
    // Обустройство тропы с источником и датой проверки — те же строки, что
    // на карточке (lib/routes/trail-facilities).
    ...trailFacilitiesAgentLines(trailFacilitiesFor(r.key)),
    line('Опасности', r.hazards),
    line('Снаряжение', r.equipment),
    r.mchs_registration_required ? 'Требуется регистрация в МЧС перед выходом.' : null,
    // Род не утверждается (14.10): park_name — и памятник природы, и национальный парк.
    line('Охраняемая территория', r.park_name),
    ...routePermitLines(permit),
    // Утверждённый маршрут парка (20.11) — те же слова, что на карточке.
    ...approvedRouteLines(approved),
    'Экстренный вызов на Камчатке — 112.',
  ]);
  return {
    id: docId('route', r.key),
    title: r.title,
    text,
    url: docUrl('route', r.key, base),
    metadata: { kind: 'route', difficulty: r.difficulty, distance_km: r.distance_km ? Number(r.distance_km) : null, season: r.season,
      // Оценка на день сборки документа: go / caution / no и код причины.
      today: today.verdict.status, today_code: today.verdict.code, today_date: kamchatkaToday(),
      // Только true — утверждение: false у колонки дефолтный и «не требуется»
      // не значит (миграция 933); агенту он отдаётся как null — «не записано».
      mchs_registration_required: r.mchs_registration_required === true ? true : null },
  };
}

export async function fetchDocument(rawId: unknown, base: string = getPublicBaseUrl()): Promise<FetchResult> {
  const parsed = parseDocId(rawId);
  if (!parsed) {
    throw new McpUserError('Поле id должно быть идентификатором из search: tour:<id>, place:<slug>, stay:<uuid> или route:<slug>.', 'invalid_args:id');
  }
  // Отказ базы — сбой, не «не найдено» (§4.0): исключение уходит наверх с
  // SQLSTATE в логе, а не превращается в «записи нет».
  try {
    switch (parsed.kind) {
      case 'tour': return await fetchTour(parsed.key, base);
      case 'place': return await fetchPlace(parsed.key, base);
      case 'stay': return await fetchStay(parsed.key, base);
      case 'route': return await fetchRoute(parsed.key, base);
    }
  } catch (err) {
    if (err instanceof McpUserError) throw err;
    throw sqlFailure(parsed.kind, err);
  }
}

/** Исполнение для MCP-роута: текст — JSON-строка того же объекта, что уходит structuredContent. */
export async function runConnectorTool(name: string, rawArgs: Record<string, unknown>): Promise<string> {
  if (name === SEARCH_TOOL_NAME) return JSON.stringify(await searchDocuments(rawArgs.query));
  if (name === FETCH_TOOL_NAME) return JSON.stringify(await fetchDocument(rawArgs.id));
  throw new McpUserError(`Инструмент ${logText(name, 40)} не из пары search/fetch`, 'unknown_tool');
}
