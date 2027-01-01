/**
 * Пробная заявка через MCP (`test: true`) и структурный итог пишущих
 * инструментов (ревью MCP 08.11).
 *
 * Повод — живая проверка внешним агентом: демонстрационная заявка с номером
 * +70000000000 ушла настоящему менеджеру, а отменить её агент не мог. Пробный
 * режим был только у проката, и тот записывал лид «своей пробой» — менеджер
 * его всё равно видел.
 *
 * Правило пробы одно на шесть инструментов: все проверки — как у настоящей
 * заявки (тур, даты, места, сезон, телефон, согласие), но ДО записи прогон
 * останавливается. Ничего не пишется в базу, никому не уходит — ни партнёру,
 * ни менеджеру Ведара, ни в мессенджер. Остановка стоит в каждом исполнителе
 * перед допуском к записи (`admitWrite`), поэтому ни один путь доставки
 * (лид, запрос мест оператору, заявка хозяину жилья, перевозчику) пробу не
 * видит по построению, а не потому, что каждый из них помнит о метке.
 *
 * Пробный ключ (`test_…`) не хранится: get_request_status узнаёт его по виду
 * и отвечает состоянием `test`. Длина пробного ключа не совпадает с длиной
 * настоящего (32 знака), поэтому настоящий ключ пробным не прочитается.
 */
import { randomBytes } from 'node:crypto';
import { getPublicBaseUrl } from '@/lib/config';
import type { RequestKind, ConsentPurpose } from '@/lib/mcp/request-status-schema';
import { TOUR_PLACE_ENTRY_SCHEMA, type TourPlaceEntry } from '@/lib/mcp/place-status-schema';
import type { GroupOverSeats } from '@/lib/mcp/booking-capacity';

const TEST_KIND_TAG: Readonly<Record<RequestKind, string>> = { lead: 'lead', seat_request: 'seat', stay_request: 'stay' };
const TEST_PURPOSE_TAG: Readonly<Record<ConsentPurpose, string>> = { operator: 'op', stay: 'st', carrier: 'ca', rental: 're' };

/** test_<вид>_<цель>_<16 знаков> — 25–26 знаков; настоящий ключ — ровно 32. */
const TEST_KEY_RE = /^test_(lead|seat|stay)_(op|st|ca|re)_[A-Za-z0-9_-]{16}$/;

export function issueTestKey(kind: RequestKind, purpose: ConsentPurpose): string {
  return `test_${TEST_KIND_TAG[kind]}_${TEST_PURPOSE_TAG[purpose]}_${randomBytes(12).toString('base64url')}`;
}

export function isTestKey(key: string): boolean {
  return TEST_KEY_RE.test(key);
}

const kindOf = (tag: string): RequestKind => (tag === 'seat' ? 'seat_request' : tag === 'stay' ? 'stay_request' : 'lead');
const purposeOf = (tag: string): ConsentPurpose =>
  (tag === 'st' ? 'stay' : tag === 'ca' ? 'carrier' : tag === 're' ? 'rental' : 'operator');

/** Ответ get_request_status на пробный ключ — та же форма, что у настоящего. */
export function testKeyStatus(key: string) {
  const m = TEST_KEY_RE.exec(key);
  return {
    state: 'test' as const,
    kind: kindOf(m?.[1] ?? 'lead'),
    tour: null, accommodation: null, accommodation_url: null,
    date: null, requested_date: null, check_out: null, participants: null, alt_date: null, deadline: null,
    human: 'Пробная заявка: проверки пройдены, но она не записана и никому не передана.',
    next: 'Ничего делать не нужно. Чтобы заявка ушла адресату, повторите вызов без test: true.',
    consent: 'agent' as const,
    consent_purpose: purposeOf(m?.[2] ?? 'op'),
    page: `${getPublicBaseUrl()}/mcp`,
    partner_replies: null, partner_last_reply_at: null, max_link: null, partner_messages: null,
    notify: null,
    other_offers: null,
    other_stays: null,
  };
}

/**
 * Текст ответа пробы: что прошло, что ушло бы и кому — и что не ушло ничего.
 * `would` — одна фраза о заявке («Заявка оператору: тур …, дата …»), без
 * имени и телефона человека (ответ уходит в модель, pd-guard). `recipient` —
 * адресат помимо менеджера (null — заявка и так менеджеру).
 */
export function testRunText(would: string, recipient: string | null, key: string): string {
  const nobody = recipient ? `ни ${recipient}, ни менеджеру Ведара` : 'ни менеджеру Ведара, ни партнёрам';
  return `Пробная заявка (test: true): все проверки пройдены, но заявка не записана и никому не передана — ${nobody}. `
    + `Без test: true ушла бы: ${would} `
    + `Пробный ключ статуса: ${key} — get_request_status ответит состоянием test. Уведомления (notify_url) у пробы не заводятся. `
    + 'Человеку эту заявку не показывайте как принятую: её нет.';
}

// ── Структурный итог пишущих инструментов ───────────────────────────────────

/**
 * Черновик записан, бронь не подтверждена. Слово «accepted» внешние модели
 * читали как «бронь принята» (issue #5002). Повтор и новая заявка по-прежнему
 * не различаются (анти-оракул 29.09).
 */
export const DRAFT_PENDING_OUTCOME = 'draft_pending_human_confirm' as const;

/** Одна заявка, выданная вызовом: ключ, страница, подписка. */
export interface IssuedWrite {
  tool: string;
  /** Черновик ждёт человека; test — проба, ничего не записано. */
  outcome: typeof DRAFT_PENDING_OUTCOME | 'test';
  status_key: string | null;
  status_page: string | null;
  notify:
    | { active: true; ref: string; signing_secret: string }
    | { active: false; reason: string }
    | null;
}

/** Почему заявки нет: код для агента и первая фраза ответа (#4466). */
export interface WriteError { code: string; message: string }

/** structuredContent пишущего инструмента. */
export interface WriteStructured {
  test: boolean;
  /**
   * Сколько черновиков записал этот вызов (у поездки целиком — по частям); 0 — ни одного.
   * Имя поля оставлено: старые клиенты считают по нему созданные заявки.
   * Это не число подтверждённых броней — см. is_confirmed_booking.
   */
  accepted: number;
  /** Этот инструмент бронь не подтверждает. Всегда false. */
  is_confirmed_booking: false;
  /** Человек должен подтвердить на странице Ведара, либо оператор — ответом. Всегда true. */
  human_action_required: true;
  requests: IssuedWrite[];
  /** Главное место тура и его статус — у заявок на тур (lib/safety/tour-place-status). */
  place_status?: TourPlaceEntry[];
  /** Заявка на группу сверх мест — запросом оператору (lib/mcp/booking-capacity). */
  group?: GroupOverSeats;
  /** Заявка не создана: маршрут закрыт, мест нет, тур не найден… Есть — `accepted` равен 0. */
  error?: WriteError;
}

export function writeStructured(
  test: boolean,
  issued: readonly IssuedWrite[],
  extra: { places?: readonly TourPlaceEntry[]; group?: GroupOverSeats; error?: WriteError } = {},
): WriteStructured {
  const places = extra.places ?? [];
  return {
    test,
    accepted: issued.filter((r) => r.outcome === DRAFT_PENDING_OUTCOME).length,
    is_confirmed_booking: false,
    human_action_required: true,
    requests: [...issued],
    ...(places.length ? { place_status: [...places] } : {}),
    ...(extra.group ? { group: extra.group } : {}),
    ...(extra.error ? { error: extra.error } : {}),
  };
}

const NOTIFY_SCHEMA = {
  type: ['object', 'null'],
  description: 'notify_url subscription: active=true — ref and signing key (shown once); false — see reason; null — no URL',
  properties: {
    active: { type: 'boolean' },
    ref: { type: 'string', description: 'Subscription ref (nr_…)' },
    signing_secret: { type: 'string', description: 'Webhook signing key (whsec_…), Standard Webhooks; store it, never publish' },
    reason: { type: 'string' },
  },
  required: ['active'],
} as const;

/** outputSchema заявок на тур — create_booking_request и create_trip_request; у остальных четырёх — WRITE_NO_TOUR_OUTPUT_SCHEMA ниже. */
export const WRITE_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    test: { type: 'boolean', description: 'Dry run (test: true): nothing stored or sent' },
    accepted: { type: 'integer', description: 'Drafts recorded by this call, NOT confirmed bookings; 0 — none (reason in the text)' },
    is_confirmed_booking: { type: 'boolean', description: 'Always false: this tool never confirms a booking' },
    human_action_required: { type: 'boolean', description: 'Always true: a person must confirm on the Vedar page, or the operator must accept. Do not tell the person the booking is confirmed' },
    requests: {
      type: 'array',
      description: 'Requests of this call; a trip, per part. Repeating the call within a day creates no second request: a new key to the same one',
      items: {
        type: 'object',
        properties: {
          tool: { type: 'string', description: 'Tool that created the request' },
          outcome: {
            type: 'string',
            enum: ['draft_pending_human_confirm', 'test'],
            description: 'draft_pending_human_confirm — a draft was recorded, not a booking; a person must confirm. test — dry run, nothing stored',
          },
          status_key: { type: ['string', 'null'], description: 'Key for get_request_status; null — not issued (key write failed)' },
          status_page: { type: ['string', 'null'], description: 'Request page: give it to the person, never publish' },
          notify: NOTIFY_SCHEMA,
        },
        required: ['tool', 'outcome', 'status_key', 'status_page', 'notify'],
      },
    },
    place_status: TOUR_PLACE_ENTRY_SCHEMA,
    group: {
      type: 'object',
      description: 'Group larger than the tour takes: sent to the operator as a query for the whole group, seats not held; if declined, other operators of that tour type see it',
      properties: {
        code: { type: 'string', enum: ['group_over_seats'] },
        tour_id: { type: 'integer' },
        seats_on_date: { type: ['integer', 'null'], description: 'Free seats on the date; null — no schedule, or the seat count on the date was set by Vedar, not the operator (seats_origin)' },
        seats_origin: { type: 'string', enum: ['platform_capacity'], description: 'Present only when Vedar, not the operator, opened the date: the operator has not confirmed seats on it, do not promise them' },
        tour_max: { type: ['integer', 'null'], description: 'Tour group limit; null — not recorded or unlimited' },
        participants: { type: 'integer' },
      },
      required: ['code', 'tour_id', 'seats_on_date', 'tour_max', 'participants'],
    },
    confirmation: {
      type: 'object',
      description: 'No request yet, only a draft: give the person url; they press Send on the Vedar page',
      properties: {
        url: { type: 'string', description: 'Page where the person sends the request; never open it for them' },
        expires_in_min: { type: 'integer', description: 'Minutes the link stays valid' },
        state: { type: 'string', enum: ['waiting', 'sent', 'unconfirmed'], description: 'With idempotency_key: waiting — the draft waits for the person; sent — already sent and recorded; unconfirmed — Send pressed, outcome unknown yet' },
      },
      required: ['url', 'expires_in_min'],
    },
    error: {
      type: 'object',
      description: 'No request was created and why: route_closed, no_seats, out_of_season, tour_not_found, idempotency_key_reused…',
      properties: { code: { type: 'string' }, message: { type: 'string' } },
      required: ['code', 'message'],
    },
  },
  required: ['test', 'accepted', 'is_confirmed_booking', 'human_action_required', 'requests'],
} as const;

/**
 * outputSchema заявок не на тур — подбора, жилья, машины целиком и проката
 * (#4238). Статус места тура (`place_status`) и группу сверх мест (`group`)
 * кладёт только путь заявки на тур (`tourPlaceForRequest` и `groupOverSeats`
 * в app/api/mcp/route.ts; поездка целиком зовёт его для своих туров), и
 * writeStructured добавляет их, лишь когда они есть. Схема называет ровно
 * то, что инструмент отдаёт, и не повторяет в tools/list чужие поля.
 */
const { test, accepted, is_confirmed_booking, human_action_required, requests, confirmation, error } = WRITE_OUTPUT_SCHEMA.properties;
export const WRITE_NO_TOUR_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { test, accepted, is_confirmed_booking, human_action_required, requests, confirmation, error },
  required: WRITE_OUTPUT_SCHEMA.required,
} as const;
