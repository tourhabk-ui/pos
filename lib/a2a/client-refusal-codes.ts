/**
 * Коды отказа клиенту A2A в журнале (a2a_requests.error_code): закрыт по
 * имени агента и выбрал предел (lib/a2a/client-throttle, 13.12). Отдельно от
 * client-throttle, чтобы сводка суток (lib/analytics/day-summary) не тянула за
 * кодами модуль журнала с INSERT.
 */
export const A2A_CLIENT_BLOCKED_CODE = 'ClientBlocked';
export const A2A_CLIENT_RATE_LIMITED_CODE = 'ClientRateLimited';
/** Сводка суток («Пульс») эти отказы не считает. */
export const A2A_CLIENT_REFUSAL_CODES: readonly string[] = [A2A_CLIENT_BLOCKED_CODE, A2A_CLIENT_RATE_LIMITED_CODE];
