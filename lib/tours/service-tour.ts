/**
 * Служебный тур проверки оплаты — не для витрины и не для поиска.
 *
 * Решение владельца 11.12.2026: «служебный убираем». Тур «Служебная проверка
 * оплаты — не покупать» заводит обвязка `POST /api/cron/payment-test-setup`
 * (решение владельца 23.08.2026) как невидимый: `is_active = false`,
 * `is_published = false`. К 11.12.2026 на проде он оказался на витрине:
 * в `/catalog`, `/zh/catalog`, sitemap.xml (RU и ZH) и llms.txt, а Google
 * его проиндексировал (URL Inspection 11.12.2026).
 *
 * Как узнаём служебный тур — по тем же признакам, что у самой обвязки:
 *  - slug `sluzhebnaya-proverka-oplaty-ne-pokupat`;
 *  - title «Служебная проверка оплаты — не покупать» (по нему тур находит
 *    payment-test-setup: «Опознаётся служебный тур по title»);
 *  - партнёр с `external_source = 'service-payment-test'` — служебный
 *    партнёр «Служебный — проверка оплаты», которого заводит та же обвязка.
 *
 * Где действует:
 *  - `publicTourSql` (шлюз витрины) добавляет `NOT serviceTourSql(...)` —
 *    каталог, поиск, главная, посадочные, sitemap, llms.txt, zh-списки и
 *    zh-sitemap зовут этот шлюз и служебный тур больше не показывают;
 *  - `tourOpenByLinkSql` (открытие по прямой ссылке) НЕ меняется: карточка
 *    `/catalog/tours/...` и `/zh/tours/...` открываются по прямой ссылке,
 *    чтобы администратор мог проверить оплату;
 *  - метаданные обеих карточек ставят `noindex, nofollow` (`isServiceTour`).
 *
 * Запись в БД не трогаем: ни флагов, ни deleted_at.
 */

export const SERVICE_TOUR_SLUG = 'sluzhebnaya-proverka-oplaty-ne-pokupat';
export const SERVICE_TOUR_TITLE = 'Служебная проверка оплаты — не покупать';
export const SERVICE_PARTNER_SOURCE = 'service-payment-test';

function checkAlias(fn: string, alias: string): void {
  if (alias !== '' && !/^[a-z_][a-z0-9_]*$/i.test(alias)) {
    throw new Error(`${fn}: недопустимый алиас «${alias}»`);
  }
}

/**
 * SQL-условие «это служебный тур проверки оплаты». Алиас — `operator_tours`
 * в запросе; пустая строка — таблица без алиаса (как у `testPartnerTourSql`).
 * Сравнение через COALESCE: у тура без slug условие остаётся FALSE, а не NULL,
 * иначе `NOT (...)` отбросил бы обычный тур.
 */
export function serviceTourSql(alias: string): string {
  checkAlias('serviceTourSql', alias);
  const p = alias ? `${alias}.` : 'operator_tours.';
  return `(COALESCE(${p}slug, '') = '${SERVICE_TOUR_SLUG}'`
    + ` OR COALESCE(${p}title, '') = '${SERVICE_TOUR_TITLE}'`
    + ` OR EXISTS (SELECT 1 FROM partners svc_gate WHERE svc_gate.id = ${p}operator_id`
    + ` AND svc_gate.external_source = '${SERVICE_PARTNER_SOURCE}'))`;
}

/** Тот же признак для уже прочитанной строки тура (метаданные карточки). */
export function isServiceTour(t: {
  slug?: string | null;
  title?: string | null;
  operator_name?: string | null;
} | null | undefined): boolean {
  if (!t) return false;
  if ((t.slug ?? '').trim() === SERVICE_TOUR_SLUG) return true;
  if ((t.title ?? '').trim() === SERVICE_TOUR_TITLE) return true;
  if ((t.operator_name ?? '').trim() === 'Служебный — проверка оплаты') return true;
  return false;
}
