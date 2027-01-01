/**
 * compare_tours — 2–4 конкретных тура рядом по тому, что важно человеку
 * (слово владельца 29.10: «делай» на «сравнение 2–4 туров … только факты из
 * базы»). Один мозг — два протокола: инструмент живёт в реестре Кузьмича и
 * через него же отдаётся публичному MCP и A2A.
 *
 * Это не подбор и не новый движок поиска (CLAUDE.md §4): туры называет
 * человек или агент, каждый находится тем же резолвером, что у
 * get_tour_details (resolveTourChoice), и тем же шлюзом витрины. Неоднозначное
 * имя, имя продавца или совпала часть слов — сравнения нет, в ответе номера:
 * частичную таблицу агент пересказал бы как сравнение, а выбрать тур за
 * человека инструмент не вправе (как create_booking_request). Тур не на
 * витрине (черновик, скрыт, снят) не сравнивается и называется теми же
 * словами, что у соседей, — «не найден среди активных»: «это черновик»
 * раскрыло бы анониму, что он существует.
 *
 * Факты и итог за людей читает lib/tours/compare-load — те же, что у страницы
 * сравнения /catalog/compare. Ничего не пишет; ПД в ответе нет. Текст собирает
 * чистая lib/tours/compare-render.
 */

import { isPublicTourOutput } from '@/lib/mcp/public-tour-output';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { getPublicBaseUrl } from '@/lib/config';
import {
  COMPARE_MIN_TOURS, parseCriteria, splitTourList, tourCountRefusal, tourIdOf,
} from '@/lib/tours/compare-input';
import { renderComparison, type CompareTourFacts } from '@/lib/tours/compare-render';
import { compareRowsOf, loadCompareFacts } from '@/lib/tours/compare-load';
import { comparePath } from '@/lib/tours/compare-page';
import {
  candidateLines, choiceListLines, choiceListReason,
  resolveTourChoice, type TourCandidate, type TourChoice,
} from '@/lib/kuzmich/tour-availability-tool';

export interface CompareToursArgs {
  tours?: string;
  criteria?: string;
  people?: string;
  /**
   * Дата, которую агент передал по образцу get_tour_availability. Сравнение
   * её не принимает — итог считается на дату, названную в каждой строке, — и
   * говорит это в ответе, а не теряет молча (ревью 29.10).
   */
  date?: string;
  /** Назвать в ответе адрес страницы сравнения: в чате — да, агенту по MCP — нет. */
  pageLink?: boolean;
}

const notFound = (ref: string) => `Тур по запросу "${ref}" не найден среди активных — в сравнение не взят.`;

/** Отказ «сравнение не собрано» по одной позиции — слова create_booking_request. */
function choiceBlock(ref: string, choice: Exclude<TourChoice, { kind: 'one' } | { kind: 'none' }>): string[] {
  if (choice.kind === 'ambiguous') {
    return [
      `По запросу «${ref}» подходят туры разных компаний — сравнение не собрано. Повторите compare_tours с номерами туров (поле tours):`,
      ...candidateLines(choice.candidates),
      'Порядок списка — правило платформы, а не рекомендация.',
    ];
  }
  return [
    `По запросу «${ref}» ${choiceListReason(choice)} — сравнение не собрано. Повторите compare_tours с номерами туров (поле tours).`,
    ...choiceListLines(ref, choice),
  ];
}

export async function compareToursForKuzmich(args: CompareToursArgs): Promise<string> {
  // Отказ по числу туров — те же слова, что у схемы инструмента.
  const refusal = tourCountRefusal(args.tours ?? '');
  if (refusal) return `Сравнение не собрано: ${refusal}.`;
  const refs = splitTourList(args.tours ?? '');

  const parsed = parseCriteria(args.criteria);
  // Размер группы и итог на компанию сравнение не называет: итог на компанию
  // считается только в форме заявки. people не читается, строка «Группа» не выводится.
  const people = null;
  const askedGroup = parsed.keys.includes('group');
  const criteria = { ...parsed, keys: parsed.keys.filter((k) => k !== 'group') };
  const notes: string[] = [];
  if (args.people != null && args.people.trim() !== '') {
    notes.push('Число людей сравнение не учитывает: цена — как в карточке тура, итог на компанию считает форма заявки.');
  }
  if (askedGroup) notes.push('Размер группы сравнение не называет.');
  const askedDate = args.date?.trim();
  if (askedDate) {
    notes.push(`Дату «${askedDate}» сравнение не принимает: итог и даты ниже — на даты, названные у каждого тура. `
      + `Итог на «${askedDate}» — get_tour_availability с date_from и people по каждому туру.`);
  }

  // Резолв по одному, в порядке человека: не больше четырёх, у каждого до
  // трёх коротких запросов. Отказ базы — исключение резолвера (уже в логе).
  const blocks: string[][] = [];
  const picked: Array<{ ref: string; tour: TourCandidate }> = [];
  for (const ref of refs) {
    const choice = await resolveTourChoice(ref);
    if (choice.kind === 'none') notes.push(notFound(ref));
    else if (choice.kind === 'one') picked.push({ ref, tour: choice.tour });
    else blocks.push(choiceBlock(ref, choice));
  }
  if (blocks.length > 0) {
    return [
      ...blocks.flat(),
      ...notes,
      'Спросите человека, какой тур и какая компания ему нужны; не выбирайте за него.',
    ].join('\n');
  }

  // Один тур, названный дважды (номером и названием), — в сравнении один раз.
  const order: Array<{ ref: string; id: number }> = [];
  for (const p of picked) {
    const first = order.find((o) => o.id === p.tour.id);
    if (first) {
      notes.push(`«${p.ref}» и «${first.ref}» — один и тот же тур ID${p.tour.id}; в сравнении он один раз.`);
      continue;
    }
    order.push({ ref: p.ref, id: p.tour.id });
    // Взятый по названию тур назван: у одной компании с этим названием их бывает несколько.
    if (tourIdOf(p.ref) === null) {
      notes.push(`По запросу «${p.ref}» взят ID${p.tour.id} «${p.tour.title}» — ${p.tour.operator_name ?? 'компания не записана'}.`);
    }
  }

  const facts = order.length > 0 ? await loadCompareFacts(order.map((o) => o.id)) : new Map<number, CompareTourFacts>();
  const kept = order.filter((o) => {
    if (facts.has(o.id)) return true;
    notes.push(notFound(o.ref));
    return false;
  });
  if (kept.length < COMPARE_MIN_TOURS) {
    return [
      kept.length === 1
        ? `Сравнивать нечего: на витрине из названных остался один тур (ID${kept[0].id}). Назовите ещё один номер — get_tours, get_place_info.`
        : 'Сравнивать нечего: ни один из названных туров не найден на витрине. Номера туров — get_tours, get_place_info.',
      ...notes,
    ].join('\n');
  }

  const today = kamchatkaToday();
  const rows = await compareRowsOf(kept.map((o) => facts.get(o.id) as CompareTourFacts), {
    people, today, price: criteria.keys.includes('price'), slot: criteria.keys.includes('nearest_date'),
  });
  const base = getPublicBaseUrl();

  return renderComparison({
    ...(isPublicTourOutput() ? { hideGroupSize: true } : {}),
    rows, criteria: criteria.keys, people, today, base,
    notes, unknown: criteria.unknown, defaulted: criteria.defaulted,
    ...(args.pageLink ? { pageUrl: `${base}${comparePath(kept.map((o) => o.id))}` } : {}),
  });
}
