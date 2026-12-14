/**
 * lib/leads/followup-state.ts — состояние очереди заявок без адресата в
 * `leads.source_data`: какие ключи её, как их читать и как писать.
 *
 * Очередь (`/api/cron/leads-followup`) хранит своё состояние в том же
 * `source_data`, куда публичная форма `POST /api/leads` кладёт что угодно
 * (`z.record`). Проверка 11.12 на настоящем PostgreSQL нашла, чем это кончается:
 *
 * - у заявки с главной `source_data` — NULL (`lib/leads/create` пишет NULL,
 *   когда форма ничего не прислала), а `NULL || jsonb` в PostgreSQL даёт NULL.
 *   Запись состояния «проходила» (одна строка) и ничего не записывала: заявку
 *   каждые полчаса предлагали одной и той же компании, до потолка возраста;
 * - ключ не той формы (`interests: "вулканы"`, `notified_operators: 5`) ронял
 *   прогон на этой заявке (22P02 или TypeError), и до заявок новее очередь не
 *   доходила, пока «кривая» не старела;
 * - число «получили компаний» уходило менеджеру как записано в `source_data` —
 *   хоть телефоном;
 * - `followup_count` до 11.12 рос на каждую отправку, дошла она или нет, а
 *   менеджеру по нему говорилось «сообщение получили компаний: N»;
 * - компания без `slug` (колонка допускает NULL) попадала в список исключений
 *   как `null`, и `NOT (slug = ANY(...))` после этого не пропускал никого.
 *
 * Отсюда правила, общие для очереди и всех, кто читает её след:
 * - читать состояние — только сквозь `queueStateOf`: не та форма значит «не
 *   записано», а не исключение;
 * - писать — только `mergeSourceDataSql`: пустой `source_data` не съедает запись;
 * - компанию очередь называет ключом `partnerQueueKeySql`: `slug`, а где его
 *   нет — id карточки;
 * - ключи состояния (`QUEUE_STATE_KEYS`) при создании заявки не принимаются ни
 *   от кого (`lib/leads/create`): их пишет только очередь;
 * - «получили» говорится только по `delivered_count` — его очередь повышает,
 *   когда чат компании сообщение принял. Остальное из `followup_count` —
 *   отправки, исход которых не записан (`sentUnconfirmed`).
 *
 * Модуль без базы и без импортов. Сторожа: tests/unit/leads-followup-state.test.ts
 * (чтение и прогон очереди — вызовом), tests/unit/lead-entry-stamp.test.ts (дверь
 * создания — вызовом), tests/integration/leads-followup.pg.test.ts (сцены
 * «пустые данные формы», «кривые ключи», «компания без slug»).
 */

/** Ключи `source_data`, которые пишет только очередь. Форма и агент их задать не могут. */
export const QUEUE_STATE_KEYS = [
  'notified_operators',
  'undelivered_operators',
  'followup_count',
  'delivered_count',
  'last_followup',
  'followup_started_at',
  'escalated_to_admin',
  'escalated_at',
  'escalated_reason',
  'declined_by',
  'handed_off_from',
  'handed_off_at',
  'handed_off_reason',
  // Не очередь, но тоже пишет только система: адресат назначен при создании
  // (lib/leads/create) и момент «Взять заявку» (lib/leads/owner-lead-status).
  // По ним передача от молчащего адресата решает, чья заявка, — форма их не задаёт.
  'addressed_at_creation',
  'claimed_at',
] as const;

/** Компаний на витрине — десятки; предел только от мусора в давних строках. */
export const QUEUE_COMPANIES_MAX = 500;
const COMPANY_KEY_MAX = 200;
/** Интересы — коды видов туров (`operator_tours.activity_type`). */
const INTERESTS_MAX = 20;
const INTEREST_MAX = 60;

function stringList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= maxItems) break;
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (s !== '' && s.length <= maxLength) out.push(s);
  }
  return out;
}

export interface QueueState {
  /** Интересы человека: по ним очередь ищет компанию с подходящими турами. */
  interests: string[];
  /** Ключи компаний, чей чат принял сообщение о заявке, и отказавшегося адресата группы. */
  notified: string[];
  /** Ключи компаний, чей чат сообщение не принял. */
  undelivered: string[];
  /**
   * Скольким компаниям очередь отправляла заявку. Записанный счёт
   * (`followup_count`), а если он не записан или не число очереди (не целое,
   * отрицательное, огромное) — число компаний в `notified` без отказавшегося
   * адресата группы: тот стоит в списке, но сообщения очереди не получал.
   */
  offered: number;
  /**
   * Скольким из них сообщение дошло: чат компании его принял
   * (`delivered_count`). Не записано или не число очереди — ноль: «дошло» без
   * записи не утверждается. Больше `offered` не бывает.
   */
  delivered: number;
  /**
   * Скольким заявку отправляли без записи об исходе (`offered − delivered`).
   * Так писала очередь до 11.12: счёт рос на каждую отправку, принял её чат
   * или нет. Менеджеру об этих компаниях говорится «отправляла», не «получили».
   */
  sentUnconfirmed: number;
}

function queueCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= QUEUE_COMPANIES_MAX
    ? value
    : null;
}

/**
 * Состояние очереди из `source_data` заявки. Свободный ввод: массив вместо
 * строки, число вместо массива, `null` среди ключей компаний — всё это «не
 * записано», а не повод уронить прогон.
 */
export function queueStateOf(sourceData: unknown): QueueState {
  const sd = sourceData && typeof sourceData === 'object' && !Array.isArray(sourceData)
    ? sourceData as Record<string, unknown>
    : {};
  const notified = stringList(sd.notified_operators, QUEUE_COMPANIES_MAX, COMPANY_KEY_MAX);
  const declinedBy = typeof sd.declined_by === 'string' ? sd.declined_by.trim() : '';
  // Молчавший адресат (правило 2 владельца, 11.12) стоит в списке, чтобы второй
  // раз заявку не получить, но очередь ему её не предлагала — не счёт (ревью Bugbot #4338).
  const handedOffFrom = typeof sd.handed_off_from === 'string' ? sd.handed_off_from.trim() : '';
  const offered = queueCount(sd.followup_count) ?? notified.filter((key) => key !== declinedBy && key !== handedOffFrom).length;
  const delivered = Math.min(queueCount(sd.delivered_count) ?? 0, offered);
  return {
    interests: stringList(sd.interests, INTERESTS_MAX, INTEREST_MAX),
    notified,
    undelivered: stringList(sd.undelivered_operators, QUEUE_COMPANIES_MAX, COMPANY_KEY_MAX),
    offered,
    delivered,
    sentUnconfirmed: offered - delivered,
  };
}

/**
 * `SET`-выражение записи в `source_data`: `patch` — jsonb-выражение (параметр
 * с приведением или `jsonb_build_object`). У заявки с пустым `source_data`
 * запись ложится в `{}`: без `COALESCE` она пропадала бы целиком.
 */
export function mergeSourceDataSql(patch: string): string {
  return `source_data = COALESCE(source_data, '{}'::jsonb) || ${patch}`;
}

/**
 * Ключ компании в списках очереди (`notified_operators`,
 * `undelivered_operators`, `declined_by`): `slug`, а у карточки без него — id.
 * Сравнение с NULL в `NOT (… = ANY(…))` не истинно никогда, поэтому «нет slug»
 * не может быть ключом.
 */
export function partnerQueueKeySql(alias: string): string {
  return `COALESCE(${alias}.slug, ${alias}.id::text)`;
}

/**
 * Компания уже стоит в списке очереди (`param` — массив ключей): по slug ИЛИ
 * по id, а не по одному ключу `partnerQueueKeySql`.
 *
 * Ключ компании меняется: карточке без slug его дают позже, и ключ из id
 * становится slug. Сравнение по одному ключу такую компанию уже не узнавало —
 * она получала ту же заявку второй раз, а адресат, отказавшийся от заявки на
 * группу, получал свою отказанную (ревью 11.12, проба на настоящем
 * PostgreSQL). Записанный ключ — slug или id, и оба остаются у карточки.
 * Смену одного slug на другой это не ловит: прежний slug у карточки не
 * хранится.
 *
 * NULL не исключает: у карточки без slug и у списка с NULL сравнение даёт
 * NULL, и без `COALESCE` компания выпадала бы из кандидатов.
 */
export function partnerInQueueListSql(alias: string, param: string): string {
  return `COALESCE(${alias}.id::text = ANY(${param}) OR ${alias}.slug = ANY(${param}), FALSE)`;
}

/**
 * Карточка — та компания, чей ключ очереди записан в `keyExpr` (одна строка,
 * например `source_data->>'declined_by'`): по slug ИЛИ по id, по той же
 * причине, что у `partnerInQueueListSql`.
 */
export function partnerHasQueueKeySql(alias: string, keyExpr: string): string {
  return `COALESCE(${alias}.id::text = ${keyExpr} OR ${alias}.slug = ${keyExpr}, FALSE)`;
}
