/**
 * Статус места полями в ответах MCP и A2A (ревью MCP 08.11).
 *
 * «ЗЕЛЁНЫЙ» в скобках у названия приходилось вынимать регуляркой из русского
 * текста, а «закрыто» и «цвета нет» вовсе не имели машинного вида. Поля —
 * `placeStatusFields` (lib/safety/place-day-status), то же правило, что у
 * карточки места; здесь только их описание для outputSchema и тип записи
 * о месте тура в итоге заявки.
 */
import { ANSWER_TEXT_PROPERTY } from '@/lib/mcp/answer-text-schema';
import type { TourPlaceStatus } from '@/lib/safety/tour-place-status';
import type { VerdictReasonCode, VerdictStatus } from '@/lib/routes/go-verdict';
import { PLACE_STATUS_REASONS, type PlaceStatusReason } from '@/lib/safety/place-day-status';

/**
 * Что значит каждый код причины — словами для агента. Словарь тот же, что пишет
 * пересчёт (миграции 1561, 1570) и читает `placeStatusFields`; тип требует
 * строку на каждый код, так что новый код без описания не соберётся.
 *
 * Закрытого списка (`enum`) у поля НЕТ намеренно (24.12). Клиент MCP хранит
 * схему с момента подключения и сверяет с ней каждый ответ. Список кодов
 * растёт: 22.12 (#4500) схема знала один код из восьми, 24.12 (#4547) пересчёт
 * начал писать `volcano_kfegs` — и клиент, подключившийся до выката, получал
 * ошибку схемы вместо статуса Горелого и Карымской сопки. Статус опасности,
 * не дошедший до туриста из-за нового слова в словаре, хуже незнакомого слова.
 * Поэтому поле — строка, коды названы в описании, а незнакомый код описание
 * велит читать как «причина есть, смотри alerts». Что сервер не отдаёт кодов
 * вне словаря, держит `placeStatusFields` (isPlaceStatusReason) и сторож
 * tests/unit/mcp-place-status.test.ts.
 */
const PLACE_STATUS_REASON_WORDS: Record<PlaceStatusReason, string> = {
  place_alert: 'a warning for this place',
  regional_critical: 'a regional report of the top level',
  volcano_kvert: 'KVERT code of a linked volcano',
  volcano_kfegs: 'KF EGS volcano bulletin, not KVERT',
  regional_ban: 'a ban in a regional report',
  capacity: 'daily visitor limit',
  regional_mchs: 'a regional MChS warning',
  park_season: 'yellow: park trails closed off-season, no independent hiking, the operator confirms park approval',
  park_unknown: 'park status could not be read',
};

const PLACE_STATUS_REASON_DESCRIPTION =
  'Why the colour, as recorded by the recount: ' +
  PLACE_STATUS_REASONS.map((code) => `${code} — ${PLACE_STATUS_REASON_WORDS[code]}`).join('; ') +
  '. null — green or not recorded. The list may grow: an unfamiliar code still means a reason exists — read alerts';

/** Поля статуса — одни у get_guardian_context и у места тура в заявке. */
export const PLACE_STATUS_PROPERTIES = {
  level: {
    type: 'string',
    enum: ['closed', 'red', 'yellow', 'green', 'unknown'],
    description: 'Status for going out today: closed; red, yellow, green — regional-report colour (green is no safety guarantee); unknown — no colour, not «safe»',
  },
  color: {
    type: ['string', 'null'],
    enum: ['red', 'yellow', 'green', null],
    description: 'Colour, also when closed; null — none',
  },
  closed: { type: 'boolean', description: 'Marked closed' },
  stale: { type: 'boolean', description: 'Over 3 hours old: colour hidden' },
  outside_sources: { type: 'boolean', description: 'Outside regional reports (Northern Kurils): never green; «no warnings» cannot be said' },
  reason: {
    type: ['string', 'null'],
    description: PLACE_STATUS_REASON_DESCRIPTION,
  },
  status_updated_at: { type: ['string', 'null'], description: 'Computed at, ISO 8601 UTC; null — not recorded' },
} as const;

const PLACE_STATUS_REQUIRED = ['level', 'color', 'closed', 'stale', 'outside_sources', 'reason', 'status_updated_at'] as const;

/** Место в ответе get_guardian_context. */
export interface GuardianPlaceStatus {
  id: string | null;
  name: string;
  location_type: string | null;
  /** low — неточное совпадение с запросом: может быть другое место. */
  match: 'high' | 'low';
  level: TourPlaceStatus['level'];
  color: TourPlaceStatus['color'];
  closed: boolean;
  stale: boolean;
  outside_sources: boolean;
  reason: TourPlaceStatus['reason'];
  status_updated_at: string | null;
  alerts: string[];
}

/**
 * Маршрут каталога в ответе get_guardian_context (#3302): места с таким
 * названием нет, а маршрут есть — у него оценка на сегодня по правилу его
 * карточки (lib/routes/go-verdict), а не статус места.
 */
export interface GuardianRouteStatus {
  /** id карточки маршрута — тот же, что в её адресе. */
  id: string;
  title: string;
  /** Адрес карточки маршрута на Ведаре. */
  url: string;
  today: VerdictStatus;
  code: VerdictReasonCode;
  reason: string;
  /** Что прочитать не удалось из того, что способно скрыть запрет. */
  unknown: string[];
  /** Действующие предупреждения по маршруту; null — прочитать не удалось. */
  alerts: string[] | null;
  park_name: string | null;
  /**
   * high — маршрут назван запросом; low — название только похоже (другое
   * число или падеж): это может быть другой маршрут, уточните название.
   */
  match: 'high' | 'low';
}

export interface GuardianStructured {
  found: boolean;
  places: GuardianPlaceStatus[];
  routes: GuardianRouteStatus[];
}

/**
 * Коды оценки маршрута — словами для агента. Тип требует строку на каждый код
 * go-verdict: новый код без объяснения не соберётся. Списком (`enum`) коды
 * в схему не идут по той же причине, что у `reason` места: `today` с запретом
 * не должен пропасть у клиента из-за нового слова в соседнем поле.
 */
const VERDICT_CODE_WORDS: Record<VerdictReasonCode, string> = {
  alert_ban: 'ban in a report',
  point_closed: 'a route point closed',
  park_closed_hazard: 'park closed the route and it has a named hazard',
  volcano_red: 'KVERT red code on the route',
  weather_severe: 'dangerous weather for the outing',
  signals_unknown: 'could not read what may hide a ban',
  park_closed: 'park marks the route closed',
  volcano_orange: 'KVERT orange code on the route',
  alert_warning: 'active warning',
  out_of_season: 'outside the route season',
  clear: 'nothing found',
};

const VERDICT_CODE_DESCRIPTION =
  'Reason code: ' +
  Object.entries(VERDICT_CODE_WORDS).map(([code, words]) => `${code} — ${words}`).join('; ') +
  '. The list may grow: with an unfamiliar code follow today and reason';

export const GUARDIAN_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    text: ANSWER_TEXT_PROPERTY,
    found: { type: 'boolean', description: 'Place found in the Vedar directory. false — no status, which does not mean safe; a catalog route with that name, if any, is in routes' },
    places: {
      type: 'array',
      description: 'Matched places, up to three. Hazards, volcano codes, routes and alerts are in the text',
      items: {
        type: 'object',
        properties: {
          id: { type: ['string', 'null'] },
          name: { type: 'string' },
          location_type: { type: ['string', 'null'] },
          match: { type: 'string', enum: ['high', 'low'], description: 'low — inexact match, may be another place: ask the person' },
          ...PLACE_STATUS_PROPERTIES,
          alerts: { type: 'array', items: { type: 'string' }, description: 'Active warnings for the place' },
        },
        required: ['id', 'name', 'location_type', 'match', ...PLACE_STATUS_REQUIRED, 'alerts'],
      },
    },
    routes: {
      type: 'array',
      description: 'Catalog routes with that name when no place or only an inexact one matched; otherwise up to three similar names (match: low). Each has today\'s call as on its card. Empty when a place is found does not mean no routes: they are in the text',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Route card id' },
          title: { type: 'string' },
          url: { type: 'string', description: 'Route card URL on Vedar' },
          today: {
            type: 'string',
            enum: ['go', 'caution', 'no'],
            description: 'Today\'s call: go — no warnings, dangerous volcano codes or closed points found (not a safety guarantee); caution — a reason for care or too little data; no — do not go today. Not an official bulletin',
          },
          code: { type: 'string', description: VERDICT_CODE_DESCRIPTION },
          reason: { type: 'string', description: 'Reason in one line' },
          unknown: { type: 'array', items: { type: 'string' }, description: 'What could not be read (warnings, volcanoes, closed points); non-empty rules out go' },
          alerts: { type: ['array', 'null'], items: { type: 'string' }, description: 'Active route warnings; null — could not read (not «no warnings»)' },
          park_name: { type: ['string', 'null'], description: 'Protected area of the route as recorded; its administration sets visit terms' },
          match: { type: 'string', enum: ['high', 'low'], description: 'high — named by the query; low — only similar, may be another route: ask the person' },
        },
        required: ['id', 'title', 'url', 'today', 'code', 'reason', 'unknown', 'alerts', 'park_name', 'match'],
      },
    },
  },
  required: ['found', 'places', 'routes'],
} as const;

/**
 * Место тура в итоге заявки. `read`: ok — статус прочитан (`place` есть);
 * no_place — главное место у тура не записано; failed — прочитать не удалось.
 */
export interface TourPlaceEntry {
  tool: string;
  tour_id: number;
  read: 'ok' | 'no_place' | 'failed';
  place: TourPlaceStatus | null;
}

export const TOUR_PLACE_ENTRY_SCHEMA = {
  type: 'array',
  description: 'Main place of the tour and its status today (tour requests). It does not stop the request; the operator confirms the trip. Tell the person about a closed or red place',
  items: {
    type: 'object',
    properties: {
      tool: { type: 'string' },
      tour_id: { type: 'integer' },
      read: { type: 'string', enum: ['ok', 'no_place', 'failed'], description: 'ok — read; no_place — tour has no main place; failed — could not read (not «no warnings»)' },
      place: {
        type: ['object', 'null'],
        properties: {
          place_id: { type: 'string' },
          place: { type: 'string', description: 'Place name' },
          ...PLACE_STATUS_PROPERTIES,
        },
        required: ['place_id', 'place', ...PLACE_STATUS_REQUIRED],
      },
    },
    required: ['tool', 'tour_id', 'read', 'place'],
  },
} as const;
