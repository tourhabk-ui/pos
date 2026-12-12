/**
 * Описание страницы парка /park/[slug] (Сыщик, 12.12.2026).
 *
 * Прежняя строка — «Маршруты, офлайн-карты и регистрация в МЧС для ${name}.
 * Скачайте карту до выхода в поле.» — давала 101 знак и ломала падеж:
 * «для Кроноцкий заповедник». Теперь название открывает описание, а дальше
 * идут только строки, которые парк показывает на самой странице:
 *   — «Маршруты», «Офлайн-карта», «Регистрация МЧС» — блоки страницы;
 *   — «Требуется разрешение на посещение» — карточка при заполненном permit_url
 *     (тот же признак, что у карточки в _ParkClient);
 *   — «работает без интернета» — подпись блока «Офлайн-карта».
 * Выбирается самый полный вариант, который помещается в 155 знаков.
 */
import { metaDescription } from '@/lib/seo/meta-description';

export const PARK_META_MAX = 155;

export interface ParkMetaInput {
  /** Название парка (display_name) или заглушка, если карточку не прочитали. */
  name: string;
  /** Есть ли у парка ссылка на разрешение (карточка «Требуется разрешение на посещение»). */
  needsPermit: boolean;
}

export function parkMetaDescription({ name, needsPermit }: ParkMetaInput): string {
  const head = `${name}: маршруты, офлайн-карты и регистрация в МЧС.`;
  const permit = needsPermit ? ['Требуется разрешение на посещение.'] : [];
  const variants = [
    [head, ...permit, 'Скачайте карту заранее — работает без интернета.'],
    [head, ...permit, 'Скачайте карту до выхода в поле.'],
    [head, ...permit],
    [head],
  ].map((parts) => parts.join(' '));
  const fit = variants.find((v) => v.length <= PARK_META_MAX);
  return fit ?? metaDescription(variants[variants.length - 1]);
}
