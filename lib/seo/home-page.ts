/**
 * Узел WebPage главной с `dateModified` (Сыщик, 12.12.2026).
 *
 * Ночной geo-аудит снимал баллы за главную без даты. Дата здесь — не «сегодня»
 * и не время запроса, а момент последнего обновления статуса мест
 * (`location_real_time_status.updated_at`): ровно эта метка стоит на самой
 * главной в строке «обновлено N минут назад» (DeskFreshness). Видимое и
 * размеченное совпадают, а страница, у которой данные не менялись, дату не
 * двигает — как на /flights (lib/seo/flights-about).
 *
 * Метки нет (не прочиталась) или она не читается как дата — узла нет, дату
 * запроса не подставляем.
 */
import { recordDateIso } from '@/lib/seo/record-modified';

export function homeWebPageJsonLd(
  siteUrl: string,
  name: string,
  dateModified: string | Date | null | undefined,
): Record<string, unknown> | null {
  const iso = recordDateIso(dateModified);
  if (!iso) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${siteUrl}/#webpage`,
    url: `${siteUrl}/`,
    name,
    inLanguage: 'ru',
    isPartOf: { '@id': `${siteUrl}/#website` },
    dateModified: iso,
  };
}
