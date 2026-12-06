/**
 * Тексты оператора на его странице — услуги, особенности, частые вопросы — без
 * размера группы (часть 4 шаблона лендинга, задание Фло 05.12: «если в
 * сохранённом описании оператора есть фразы про число людей, на новой странице
 * их не показывать; текст в базе не переписывать»).
 *
 * Правило одно с первым экраном и описанием (`dropPeopleCount`,
 * lib/operators/people-count; при сомнении — прятать). Пункт, чей заголовок или
 * вопрос сам называет число людей («Группа до 6 человек»), убирается целиком:
 * без заголовка он не читается. Описание и ответ теряют только такие
 * предложения; ответ, от которого ничего не осталось, уходит вместе с вопросом.
 *
 * Пара «заголовок — текст» судится вместе (ревью безопасности #4194): «Какая у
 * вас группа? — До 8.» по отдельности размера группы не называет, вместе —
 * называет. Перечислять формы вопроса бесполезно — порядок слов свободный
 * («Сколько примерно человек?», «группа по размеру»). Поэтому правило — из
 * известного безопасного: заголовок или вопрос о людях и группе, а в тексте
 * число — пункт уходит целиком. Прячет и лишнее («Для туристов: 2 обеда»), и
 * это принято: при сомнении — прятать.
 */
import { dropPeopleCount, mentionsNumber, statesPeopleCount } from '@/lib/operators/people-count';
import type { FaqItem, FeatureItem, ServiceItem } from '@/lib/operators/profile-parse';

/**
 * Заголовок или вопрос — о людях, группе, местах и вместимости (не о детях и
 * возрасте: «С 7 лет» — не размер группы; не о составе тура). «Мест» — только
 * эта форма: «место сбора» — не размер группы. «Компанией», «компанию» — о
 * людях; «о компании» — о фирме.
 */
const PEOPLE_TOPIC = /(?<![а-яё])(?:групп|человек|чел\.|люд[еиья]|участник|турист|гост[ьяеи]|мест(?![а-яё])|вместимост|наполняемост|компани(?:ей|ю)(?![а-яё]))/i;

/** Единица цены — не размер группы: «за человека», «на одного туриста», «с гостя». */
const PRICE_UNIT = /(?<![а-яё])(?:за|на|с|со)\s+(?:одного\s+|каждого\s+|1\s+)?(?:человек[а]?|чел\.?|туриста|участника|гостя|взрослого|реб[её]нка|персону)(?![а-яё])/gi;

/** Пара «заголовок — текст» называет размер группы, хотя по отдельности не называет. */
function pairStatesPeopleCount(head: string, body: string | undefined): boolean {
  // Цена «за человека» темой о людях не делает (свежий взгляд #4194:
  // «Сколько стоит тур на человека? — 15 000 ₽.» пряталось целиком).
  const topic = head.replace(PRICE_UNIT, ' ');
  return statesPeopleCount(head) || ASKS_GROUP_SIZE.test(topic) || (PEOPLE_TOPIC.test(topic) && mentionsNumber(body ?? ''));
}

function dropped(text: string | undefined): string | undefined {
  if (!text) return text;
  return dropPeopleCount(text.trim()).text || undefined;
}

export function landingServices(items: readonly ServiceItem[]): ServiceItem[] {
  return items
    .filter((s) => !pairStatesPeopleCount(s.title, s.desc))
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
    .filter((f) => !pairStatesPeopleCount(f.title, f.desc))
    .map((f) => ({ ...f, desc: dropped(f.desc) }));
}

/**
 * Вопрос прямо спрашивает о размере группы — уходит и без числа в ответе
 * («Сколько человек? — Небольшая компания»). Между «сколько» и счётным словом —
 * до двух слов («Сколько примерно человек?», «Сколько будет людей?»).
 */
const ASKS_GROUP_SIZE = /сколько\s+(?:[а-яё]+\s+){0,2}(?:человек|людей|участник|турист|гост|дет|взросл|реб)|сколько\s+[^?]{0,20}в\s+групп|(?:размер|численност|наполняемост)[а-яё]*\s+групп|групп[а-яё]*\s+(?:[а-яё]+\s+){0,2}(?:по\s+)?(?:размер|численност)|(?:количеств|числ)[а-яё]*\s+(?:человек|людей|участник|турист|мест)/i;

export function landingFaq(items: readonly FaqItem[]): FaqItem[] {
  return items.flatMap((item) => {
    if (pairStatesPeopleCount(item.q, item.a)) return [];
    const a = dropped(item.a);
    return a ? [{ q: item.q, a }] : [];
  });
}
