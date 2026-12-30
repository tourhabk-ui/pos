/**
 * Место, которое названо в имени маршрута, — и его текст для карточки без описания.
 *
 * Замер 30.12: у 90 карточек маршрутов из 334 описания нет, а у места, к которому
 * они ведут, текст с источником часто есть. Карточка показывает его под заголовком
 * «О месте» со ссылкой: это слова о месте, а не о пути, и выдавать их за описание
 * маршрута нельзя.
 *
 * Цель берётся только по имени: маршрут «Вулкан Опала» и связанное место «Опала».
 * Связь «рядом» целью не бывает; если имя подходит двум местам, не выбирается ни одно.
 */
import { stemRu } from '@/lib/search/query-words';
import { descriptionVoice } from '@/lib/places/description-voice';
import { stripSourceAttribution } from '@/lib/text/source-attribution';
import type { LinkKind } from './link-kind';

/** Слова рода: у имени маршрута и места они не должны спорить (бухта и водопад — разные места). */
const KIND: Readonly<Record<string, string>> = {
  вулкан: 'гора', гора: 'гора', сопка: 'гора',
  источники: 'источник', источник: 'источник', нарзаны: 'источник', ключи: 'источник',
  озеро: 'озеро', бухта: 'бухта', водопад: 'водопад', мыс: 'мыс', каньон: 'каньон',
  долина: 'долина', кальдера: 'кальдера', перевал: 'перевал', пляж: 'пляж', маяк: 'маяк',
};
/** Род места, у которого в имени его нет: «Асача» — это вулкан, а не бухта Асача. */
const KIND_OF_TYPE: Readonly<Record<string, string>> = {
  volcano: 'гора', mountain: 'гора', hot_spring: 'источник', thermal: 'источник', lake: 'озеро', bay: 'бухта',
  waterfall: 'водопад', cape: 'мыс', pass: 'перевал', beach: 'пляж', valley: 'долина',
};
/** Слова, которые место не различают. */
const NEUTRAL = new Set(['термальные', 'горячие', 'минеральные', 'восхождение', 'поход', 'маршрут', 'на', 'к', 'до']);

/** Имя без уточнения в скобках, без острова после запятой («Арка Стеллера, о. Беринга») и без знаков препинания. */
const plainName = (name: string): string =>
  name.toLowerCase().replace(/ё/g, 'е').replace(/,\s*о\.\s*\p{L}+\s*$/u, ' ').replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}-]+/gu, ' ').trim();

function nameParts(name: string): { kinds: Set<string>; own: string } {
  const words = plainName(name).match(/[а-яa-z0-9]+/g) ?? [];
  const kinds = new Set<string>();
  const own = new Set<string>();
  for (const w of words) {
    if (KIND[w]) kinds.add(KIND[w]);
    else if (!NEUTRAL.has(w)) own.add(stemRu(w));
  }
  return { kinds, own: [...own].sort().join(' ') };
}

/**
 * Имя маршрута называет ровно это место: имена совпали целиком либо совпали
 * собственные слова и род известен у обоих и один. Основа слова род стирает
 * («Вилючинская» и «Вилючинский»), поэтому неизвестный род — не совпадение.
 */
export function titleNamesPlace(title: string, placeName: string, locationType?: string | null): boolean {
  if (plainName(title) !== '' && plainName(title) === plainName(placeName)) return true;
  const t = nameParts(title);
  const p = nameParts(placeName);
  if (!t.own || t.own !== p.own) return false;
  const byType = locationType ? KIND_OF_TYPE[locationType] : undefined;
  const placeKinds = p.kinds.size > 0 || !byType ? p.kinds : new Set([byType]);
  return [...t.kinds].some((k) => placeKinds.has(k));
}

export interface GoalPlaceCandidate {
  name: string;
  slug: string | null;
  linkKind: LinkKind;
  locationType: string | null;
  description: string | null | undefined;
}

export interface GoalPlaceText {
  name: string;
  slug: string;
  paragraphs: string[];
}

export function goalPlaceText(title: string, places: readonly GoalPlaceCandidate[]): GoalPlaceText | null {
  const named = places.filter((p) => p.linkKind !== 'nearby' && titleNamesPlace(title, p.name, p.locationType));
  if (named.length !== 1) return null;
  const [place] = named;
  const text = stripSourceAttribution(place.description);
  // Текст-впечатление карточка места подписывает как впечатление; без подписи его не берём.
  if (!place.slug || !text || descriptionVoice(text).voice !== 'plain') return null;
  return { name: place.name, slug: place.slug, paragraphs: text.split('\n').map((p) => p.trim()).filter(Boolean) };
}
