/**
 * Единый источник истины по статусам доменных сущностей.
 *
 * Урок прохода по админке (#91): три бага одного класса — клиент выдумывал
 * свои статусы вместо реальных из БД (фильтр «pending» у броней, которого
 * нет; краш карточки лида на AI-статусах). Клиенты и API импортируют списки
 * отсюда — разъехаться физически не могут.
 */

/**
 * operator_bookings.booking_status — ЕДИНЫЙ словарь (аудит 15.10, A11).
 *
 * До этой правки словарей было два, и они расходились: здесь стоял `rejected`
 * без `no_show`, в `types/booking.types.ts` — `no_show` без `rejected`.
 * Админка фильтровала по одному, переходы статусов строились по другому.
 * Теперь `types/booking.types.ts` берёт и тип, и список отсюда.
 *
 * Состав — по производителю (правило 10.09): Zod-схема ручной правки статуса
 * оператором (`app/api/hub/operator/bookings/[id]/route.ts`, она и ставит
 * `no_show`), создание брони (`lib/bookings/reserve.ts`) и платёжный путь
 * (`pending_payment`). У `rejected` писателя нет — он остаётся только в
 * защитных WHERE (`FREEING_BOOKING_STATUSES` в lib/bookings/occupancy.ts), где
 * лишнее значение безвредно. Есть ли на проде строки вне словаря — отвечает
 * перепись `GET /api/cron/booking-status-census`.
 *
 * CHECK на колонку стоит по этому словарю (аудит 15.10, BOOKING-CHECK:
 * миграция operator_bookings_status_check, после замера переписи). Новое
 * слово сюда — только вместе с миграцией, переставляющей
 * `operator_bookings_booking_status_check`; иначе писатель получит 23514.
 * Сторож связки: tests/unit/booking-status-check.test.ts.
 */
export const BOOKING_STATUSES = [
  'new',
  'confirmed',
  'pending_payment',
  'completed',
  'cancelled',
  'no_show',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/**
 * leads.status — полный набор, включая статусы AI Lead Processor.
 *
 * `cancelled` (1427) — «отменена клиентом». Ставит его только отмена самим
 * человеком (lib/requests/cancel-request): вручную его не
 * выбирают (в `MANUAL_LEAD_STATUSES` и у кнопок продавца его нет), и из него
 * заявку не возвращают (`LEAD_CLIENT_CANCELLED`, lib/leads/owner-lead-status).
 * `lost` для этого не годится: его ставят продавцы, и читается он «оператор
 * отказал».
 */
export const LEAD_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'converted',
  'lost',
  'ai_processing',
  'ai_qualified',
  'proposal_sent',
  'awaiting_confirm',
  'cancelled',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** Заявку отменил клиент: дальше её не ведут, не передают и не возвращают в работу. */
export const LEAD_CLIENT_CANCELLED = 'cancelled' satisfies LeadStatus;

/**
 * Лид, которого ещё не взял ЧЕЛОВЕК: пришёл (`new`), разбирается конвейером
 * (`ai_processing`) или разобран конвейером (`ai_qualified`). Всё прочее —
 * след действия оператора/админа: предложение отправлено, клиент ждёт
 * подтверждения, связались, закрыт.
 *
 * Watchdog «лид без ответа > 2 ч» считал только `new`, а конвейер переводит
 * лид в `ai_qualified` за секунды после создания — то есть сторож не видел
 * почти ни одного лида, которого никто из людей не открыл. Разбор ИИ — не
 * ответ человеку. Сторож: tests/unit/watchdog-unattended-leads.test.ts.
 */
export const UNATTENDED_LEAD_STATUSES: readonly LeadStatus[] = [
  'new',
  'ai_processing',
  'ai_qualified',
];

/**
 * Лид, по которому добивка и напоминания «позвоните туристу» уже не нужны:
 * человек связался (`contacted`), заявку закрыли (`converted`, `lost`) или её
 * отменил клиент (`cancelled`). Раньше `lead_followups` отсекал `rejected` —
 * статуса, которого в `LEAD_STATUSES` нет и никто не пишет, — и админ получал
 * напоминания дня 1/2/5 по уже отказанным и обработанным заявкам (разбор 11.12,
 * П1 «Ни одна заявка не лежит молча»).
 *
 * `qualified` и `proposal_sent` в список не входят намеренно: их ставит не
 * только человек. `qualified` пишет и ИИ-агентство лидов
 * (lib/agents/agencies/lead-agency, `LEAD_AGENCY_QUALIFY_SQL`), `proposal_sent`
 * — и конвейер разбора. По такому статусу нельзя сказать, что с человеком уже
 * говорили, и напоминание менеджеру по нему уходит, как раньше.
 */
export const LEAD_FOLLOWUP_CLOSED_STATUSES: readonly LeadStatus[] = [
  'contacted',
  'converted',
  'lost',
  'cancelled',
];

/** Статусы, которые админ назначает руками (AI-статусы ставит конвейер). */
export const MANUAL_LEAD_STATUSES: LeadStatus[] = [
  'new', 'contacted', 'qualified', 'converted', 'lost',
];
