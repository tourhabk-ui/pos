/**
 * Тексты оператора на его странице — услуги, особенности, частые вопросы — без
 * размера группы (часть 4 шаблона лендинга, задание Фло 05.12: «если в
 * сохранённом описании оператора есть фразы про число людей, на новой странице
 * их не показывать; текст в базе не переписывать»).
 *
 * Правило одно с первым экраном и описанием (`dropPeopleCount`,
 * lib/operators/people-count; при сомнении — прятать). Пункт, чей заголовок или
 * вопрос сам называет число людей («Группа до 6 человек», «Сколько человек в
 * группе?»), убирается целиком: без заголовка он не читается. Описание и ответ
 * теряют только такие предложения; ответ, от которого ничего не осталось,
 * уходит вместе с вопросом.
 */
import { dropPeopleCount, statesPeopleCount } from '@/lib/operators/people-count';
import type { FaqItem, FeatureItem, ServiceItem } from '@/lib/operators/profile-parse';

function dropped(text: string | undefined): string | undefined {
  if (!text) return text;
  return dropPeopleCount(text.trim()).text || undefined;
}

export function landingServices(items: readonly ServiceItem[]): ServiceItem[] {
  return items
    .filter((s) => !statesPeopleCount(s.title))
    .map((s) => ({
      ...s,
      desc: dropped(s.desc),
      ...(s.includes ? { includes: s.includes.filter((i) => !statesPeopleCount(i)) } : {}),
      prices: prices(s.prices),
    }));
}

/** «До 6 человек: 60 000 ₽» — цена за размер группы, убирается; «за человека» — единица цены, остаётся. Пусто — нет и блока цен. */
function prices(p: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!p) return undefined;
  const kept = Object.entries(p).filter(([k, v]) => !statesPeopleCount(`${k}: ${v}`));
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

export function landingFeatures(items: readonly FeatureItem[]): FeatureItem[] {
  return items
    .filter((f) => !statesPeopleCount(f.title))
    .map((f) => ({ ...f, desc: dropped(f.desc) }));
}

/**
 * Вопрос спрашивает о размере группы: «Сколько человек в группе?», «Какой
 * размер группы?». Сам он числа не называет, а ответ «До 10.» без вопроса фильтр
 * не узнаёт — вместе они называют размер группы, и уходят вместе.
 */
const ASKS_GROUP_SIZE = /сколько\s+(?:человек|людей|участник|турист|гост)|сколько\s+[^?]{0,20}в\s+групп|(?:размер|численност|наполняемост)[а-яё]*\s+групп|(?:количеств|числ)[а-яё]*\s+(?:человек|людей|участник|турист|мест)/i;

export function landingFaq(items: readonly FaqItem[]): FaqItem[] {
  return items.flatMap((item) => {
    if (statesPeopleCount(item.q) || ASKS_GROUP_SIZE.test(item.q)) return [];
    const a = dropped(item.a);
    return a ? [{ q: item.q, a }] : [];
  });
}
