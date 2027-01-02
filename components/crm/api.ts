/**
 * Адреса API экрана CRM (CRM #2325). Режим решает, чьих клиентов видно:
 * партнёр — своих (`requirePartner`), администратор — всех (`requireAdmin`):
 * читает и, по обращению человека (152-ФЗ), стирает карточку —
 * `${CRM_API.admin}/<id>/erase`. Других адресов у экрана нет — это держит
 * сторож crm-clients-screens.
 */
export const CRM_API = {
  partner: '/api/hub/crm/contacts',
  admin: '/api/admin/crm/contacts',
} as const;

export type CrmMode = keyof typeof CRM_API;

/**
 * Задачи (1в) — только партнёрские: задача — рабочая запись партнёра о своём
 * деле, администратору её не показывают, как и не дают править заметку.
 */
export const CRM_TASKS_API = '/api/hub/crm/tasks';

/**
 * Выгрузка клиентов в CSV (1а-2b) — те же фильтры, что у списка партнёра.
 * Только партнёрская: администратор клиентов не выгружает.
 */
export const CRM_EXPORT_API = '/api/hub/crm/contacts/export';

/** «Входящие» (1г) — только партнёрские: что ждёт ответа у вошедшего партнёра. */
export const CRM_INBOX_API = '/api/hub/crm/inbox';

/**
 * Ключи MCP партнёра (1д-2) — только партнёрские: ключ выпускает и отзывает
 * сам партнёр. Сам ключ приходит один раз, в ответе на выпуск.
 */
export const CRM_KEYS_API = '/api/hub/crm/keys';

/**
 * Ответ оператора на запрос мест из «Входящих» (хвосты фазы 1):
 * `${CRM_SEAT_ANSWER_API}/<id>/answer`. Та же функция, что кнопка в MAX и
 * ссылка из сообщения.
 */
export const CRM_SEAT_ANSWER_API = '/api/hub/crm/seat-requests';

/**
 * Ответ перевозчика на заявку на машину из «Входящих» (#2862):
 * `${CRM_CHARTER_ANSWER_API}/<leadId>/answer`. Та же функция, что кнопки
 * «Беру» / «Не могу» под заявкой в MAX и в карточке кабинета в чате.
 */
export const CRM_CHARTER_ANSWER_API = '/api/hub/crm/charter-requests';

/**
 * Исход поездки по заявке на машину (#2862 этап B):
 * `${CRM_RIDE_OUTCOME_API}/<leadId>/outcome`. Та же функция, что кнопки
 * «Поездка состоялась» / «Не состоялась» в карточке кабинета в чате.
 */
export const CRM_RIDE_OUTCOME_API = '/api/hub/crm/charter-rides';

/**
 * Решение по заявке «перенос» (#5013): `${CRM_RESCHEDULE_API}/<id>`.
 * Та же функция, что «Подтвердить 6 января» в чате и в мини-приложении.
 */
export const CRM_RESCHEDULE_API = '/api/hub/crm/reschedule-requests';
