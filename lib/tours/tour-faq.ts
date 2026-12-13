/**
 * Вопросы и ответы о туре (слово владельца 17.11 «2 да но аккуратно»).
 *
 * Блок нужен для ИИ-поиска: он цитирует страницу, которая отвечает на вопрос
 * прямо, одним абзацем. Google расширенные сниппеты FAQ снял 07.05.2026, так
 * что в обычной выдаче блок ничего не даст, и владелец это знает.
 *
 * «Аккуратно» здесь — три правила:
 *
 *  1. **Ответ — из данных тура, и только теми словами, что уже на карточке.**
 *     Каждый ответ собирает та же функция, что рисует раздел карточки, MCP и
 *     `/api/tours` (#3487): длительность — `cardDuration`, сезон —
 *     `tourSeasonWords`, отмена — текст `cancellation_policy` как есть, подвоз — `pickupForCard`.
 *     Вопрос «сколько стоит» — исключение по правилу владельца (30.11.2026):
 *     цифр в ответе нет, только ссылка на страницу этого тура (`tourPath`).
 *     Виджет бронирования с ценой оператора FAQ не повторяет. Остальные ответы
 *     по-прежнему не расходятся с разделом выше.
 *  2. **Без ответа нет и вопроса.** Не записано — вопроса нет. «Уточните у
 *     оператора» вместо ответа выдало бы нашу неосведомлённость за условие тура.
 *  3. **Размера группы здесь нет совсем** (слово владельца 04.12, страница тура:
 *     «да»; условие Сыщика): ни вопроса «сколько человек в группе», ни числа в
 *     других ответах. Число `max_participants` у части туров — техническая
 *     заглушка, а размер группы на страницу тура и в её разметку не попадает.
 *     Поэтому `TourFaqInput` полей группы не принимает: клиентскому коду
 *     страницы их не передаём, а видимый блок и FAQPage JSON-LD строятся из
 *     одного массива и расходиться не могут.
 *
 * Разметка FAQPage строится из того же массива, что и видимый блок
 * (`components/faq/FaqSection`): невидимых ответов в ней нет.
 *
 * Подготовленные ответы (Связной, 12.12.2026, `content/tour-faq/curated-2026-12.json`):
 * для 22 туров шести операторов длительность, состав стоимости, дети и
 * безопасность написаны вручную и вливаются В ЭТОТ ЖЕ массив — вторым блоком
 * FAQPage страница не обзаводится. Подготовленный ответ заменяет шаблонную
 * «Сколько длится» и добавляет «Что входит», «С детьми», «Погода и безопасность».
 * Вопрос про заявку и отмену из файла НЕ берётся: даты календаря и условия
 * отмены меняются, их по-прежнему строят живые ответы выше из данных тура.
 * Файл читает только сервер (`lib/tours/tour-faq-curated`), в клиентский
 * пакет он не попадает.
 *
 * Сторож: tests/unit/tour-faq.test.tsx, tests/unit/tour-faq-curated.test.ts.
 */

import { cardDuration, type CardFactsInput } from '@/lib/tours/card-facts';
import { tourSeasonWords, SEASON_NOT_RECORDED, type CalendarRange, type SeasonFacts } from '@/lib/tours/season-words';
import {
  tourCancellation,
  type CancellationFacts,
} from '@/lib/tours/cancellation-words';
import { pickupForCard } from '@/lib/tours/pickup';
import { tourPath, type TourRef } from '@/lib/tours/tour-url';
import { CANONICAL_BASE_URL } from '@/lib/config';
import type { FaqItem } from '@/lib/seo/faq';

export type { FaqItem } from '@/lib/seo/faq';

/**
 * Кто подтверждает и как платить — одна строка на карточку (под ценой) и на
 * блок вопросов. Зависит от выключателя приёма оплаты (§7,
 * `lib/payments/accepting`).
 */
export function tourPaymentLine(acceptsPayments: boolean): string {
  return acceptsPayments
    ? 'Дату и детали подтверждает оператор — оплата только после подтверждения.'
    : 'Дату и детали подтверждает оператор. Оплата — ему напрямую, после подтверждения: Ведар платежи не принимает.';
}

/**
 * Подготовленные ответы одного тура (см. выше). Каждого поля может не быть:
 * нет поля — остаётся шаблонный ответ или вопроса нет.
 */
export interface CuratedTourFaq {
  duration?: FaqItem;
  includes?: FaqItem;
  children?: FaqItem;
  safety?: FaqItem;
}

export interface TourFaqInput extends CardFactsInput, SeasonFacts, CancellationFacts {
  title: string;
  /** Для ссылки «сколько стоит» — id или slug карточки (tourPath). */
  id?: TourRef['id'];
  slug?: TourRef['slug'];
  price_unit?: string | null;
  pickup_type?: string | null;
  pickup_details?: string | null;
  meeting_point?: string | null;
  operator_name?: string | null;
}

const withDot = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);

/**
 * «Бесплатная отмена» → «отмена без удержания» (Связной 12.12, слово из
 * запретного списка про цену; смысл тот же). Только в ответе FAQ: раздел
 * «Отмена и возврат» на карточке показывает текст оператора как есть
 * (`lib/tours/cancellation-words`). Правит лишь словосочетания с «отмена»;
 * остальной текст оператора не трогается.
 */
export function withoutFreeWord(text: string): string {
  const keepCase = (from: string, to: string) => (from[0] === from[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);
  return text
    .replace(/(бесплатн\p{L}*)\s+(отмен\p{L}*)/giu, (_m, free: string, noun: string) => `${keepCase(free, noun)} без удержания`)
    .replace(/(отмен\p{L}*)\s+бесплатно/giu, (_m, noun: string) => `${noun} без удержания`);
}

export function tourFaq(
  t: TourFaqInput,
  opts: { acceptsPayments: boolean; calendar?: CalendarRange | null; curated?: CuratedTourFaq | null },
): FaqItem[] {
  const curated = opts.curated ?? null;
  const name = `«${t.title}»`;
  const items: FaqItem[] = [];

  // Цена цифрами не называется: только ссылка на эту карточку.
  const slug = (t.slug ?? '').trim();
  if (t.id != null || slug) {
    const url = `${CANONICAL_BASE_URL}${tourPath({ id: t.id ?? slug, slug: slug || null })}`;
    items.push({
      question: `Сколько стоит тур ${name}?`,
      answer: `Актуальная цена — на странице этого тура: ${url}.`,
    });
  }

  items.push({ question: `Как записаться на тур ${name} и как его оплатить?`, answer: tourPaymentLine(opts.acceptsPayments) });

  const duration = cardDuration(t);
  if (curated?.duration) items.push(curated.duration);
  else if (duration) items.push({ question: `Сколько длится тур ${name}?`, answer: `${duration}.` });
  if (curated?.includes) items.push(curated.includes);
  if (curated?.children) items.push(curated.children);

  const season = tourSeasonWords(t, opts.calendar);
  if (season !== SEASON_NOT_RECORDED) {
    items.push({
      question: `Когда проходит тур ${name}?`,
      answer: season.startsWith('не записан') ? withDot(`Сезон ${season}`) : withDot(`Сезон: ${season}`),
    });
  }

  const pickup = pickupForCard(t.pickup_type, t.pickup_details, t.meeting_point);
  if (pickup) {
    items.push({
      question: `Как попасть на тур ${name}?`,
      answer: [withDot(pickup.title), pickup.summary, ...pickup.lines.map(withDot)].join(' '),
    });
  }

  const cancellation = tourCancellation(t);
  // Вопрос только при записанном тексте условий (правило 2: пустое поле —
  // вопроса нет, «уточнит оператор» в FAQ не выдаём за условие тура).
  if (cancellation.kind === 'policy') {
    items.push({
      question: `Можно ли отменить тур ${name}?`,
      answer: withoutFreeWord(`${cancellation.lines.map(withDot).join(' ')} Условия оператора.`),
    });
  }

  if (curated?.safety) items.push(curated.safety);

  const operator = (t.operator_name ?? '').trim();
  if (operator) items.push({ question: `Кто проводит тур ${name}?`, answer: `Тур проводит «${operator}».` });

  // Один вопрос — один раз: подготовленный и шаблонный вопросы с одним текстом не дублируются.
  const seen = new Set<string>();
  return items.filter((it) => (seen.has(it.question) ? false : (seen.add(it.question), true)));
}

/**
 * Строка под кнопкой «Оставить заявку» (макет Эскиза v2, 12.12): заявка — не
 * бронь, и кто что подтверждает. Зависит от выключателя приёма оплаты, как
 * `tourPaymentLine`; слова про оплату честные в обоих случаях.
 */
export function tourRequestNote(acceptsPayments: boolean): string {
  return acceptsPayments
    ? 'Заявка — не бронь · дату подтверждает оператор, оплата только после подтверждения'
    : 'Заявка — не бронь · оплату Ведар не берёт, дату подтверждает оператор';
}
