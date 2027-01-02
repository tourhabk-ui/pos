/**
 * lib/safety/mchs-emergency.ts — экстренное предупреждение МЧС на карточке
 * маршрута (слово владельца 02.01.2027).
 *
 * 12.12 владелец убрал с карточки маршрута общекраевые предупреждения: они
 * были шумом. 01.01 цена этого стала видна: МЧС выпустило экстренное
 * предупреждение об урагане для района «Паратунки», вердикт сервера был
 * «Осторожно», а карточка молчала.
 *
 * Теперь экстренное предупреждение МЧС, дошедшее до маршрута по его району,
 * карточка называет ОДНОЙ строкой. Жёлтые и оранжевые уровни Росгидромета и
 * прочие общекраевые строки по-прежнему скрыты, вердикт от строки не меняется.
 *
 * Экстренное — только то, что так назвало само МЧС, и только из его лент:
 * источник узнаётся по `external_id` (lib/safety/alert-origin), а не по
 * слову в пересказе СМИ.
 */
import { alertOrigin } from '@/lib/safety/alert-origin';

const MCHS_ORIGINS: ReadonlySet<string> = new Set(['mchs_rss', 'vk_mchs', 'max_mchs']);
const EMERGENCY_TITLE = /^\s*экстренное\s+предупреждение/i;

export function isMchsEmergency(
  title: string | null | undefined, externalId: string | null | undefined, sourceUrl?: string | null,
): boolean {
  return EMERGENCY_TITLE.test(title ?? '') && MCHS_ORIGINS.has(alertOrigin(externalId, sourceUrl)?.key ?? '');
}
