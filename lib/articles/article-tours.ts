/**
 * Туры по теме в статьях `/articles` (слово владельца 27.12: «в тематических
 * статьях нет туров … но ненавязчиво, изящно, элегантно»).
 *
 * У каждой статьи раздела записано решение: какие туры ей подходят или почему
 * туров в ней нет. Новая статья без решения краснеет в
 * `tests/unit/article-tours.test.tsx` — молча остаться без туров она не может.
 *
 * Своего отбора и порядка здесь нет: туры читает `loadPublicTours`
 * (publicTourSql и пауза оператора), тему судит `tourMatchesSpec`, порядок —
 * правило 1в кругом компаний. Подходящих туров нет — блока в статье нет.
 */
import { LANDING_TOURS_MAX, loadPublicTours, tourMatchesSpec, type LandingBlockTour } from '@/lib/landings/tours';
import { HOT_SPRINGS, type LandingTourSpec } from '@/lib/landings/landings';
import { VOLCANO_NAME } from '@/lib/seo/query-landings-data';
import { orderOffersByCompanyTurns } from '@/lib/tours/offer-order';

/** Сколько туров отдаёт блок статьи — как у посадочной. Видно сразу три, остальные под «Ещё N туров». */
export const ARTICLE_TOURS_MAX = LANDING_TOURS_MAX;

/** После какого раздела статьи стоит блок. */
export const ARTICLE_TOURS_AFTER_SECTION = 2;

export type ArticleToursPlan =
  | { heading: string; spec: Exclude<LandingTourSpec, { kind: 'none' }> }
  /** Туров в статье нет намеренно; причина — словами. */
  | { none: string };

// Облёт бухты на вертолёте — не выход в море.
const SEA = /^(?!.*обл[её]т).*(морск[а-яё]*\s+прогулк|катер|бухт[а-яё]*\s+русск|авачинск[а-яё]*\s+бухт|старичков|командор)/i;
// «Малая Долина гейзеров» — Дачные источники у Мутновского, а не заповедник.
const PARKS = /^(?!.*мал[а-яё]*\s+долин).*(налыч|вачкаж|курильск[а-яё]*\s+озер|долин[а-яё]*\s+гейзер)/i;
// Тур назван по вулкану или идёт к нему. Дачные источники лежат у Мутновского, но едут туда к воде.
const TO_VOLCANO = new RegExp(`^(?!.*дачн).*?${VOLCANO_NAME.source}`, 'i');
// Юг полуострова: Курильское озеро и озеро Толмачёва.
const SOUTH = /(курильск[а-яё]*\s+озер|толмач[её]в)/i;
const RIVER = /(^|[^а-яё])(рыбал|рыболов|сплав)/i;
const NOT_A_TRIP = 'справка о природе или истории: тура по этой теме в каталоге нет';

export const ARTICLE_TOURS: Readonly<Record<string, ArticleToursPlan>> = {
  'buhty': { heading: 'Выйти в море', spec: { kind: 'text', pattern: SEA } },
  'morskoj-mir-kamchatki': { heading: 'Выйти в море', spec: { kind: 'text', pattern: SEA } },
  'dolina-gejzerov': { heading: 'Туры в Долину гейзеров', spec: { kind: 'topic', topic: 'geysers' } },
  'goryachie-istochniki': { heading: 'Туры к горячим источникам', spec: { kind: 'text', pattern: HOT_SPRINGS } },
  'kogda-luchshe-ehat-na-kamchatku': { heading: 'Туры на Ведаре', spec: { kind: 'all' } },
  'ozera': { heading: 'Туры к озёрам', spec: { kind: 'text', pattern: /(^|[^а-яё])оз[её]р(о|а|у|ом|е|ам|ами|ах)?(?![а-яё])/i } },
  'parki': { heading: 'Туры в парки и заповедники', spec: { kind: 'text', pattern: PARKS } },
  'reki': { heading: 'Сплавы и рыбалка', spec: { kind: 'text', pattern: RIVER } },
  'reka-kamchatka': { heading: 'Сплавы и рыбалка на Камчатке', spec: { kind: 'text', pattern: RIVER } },
  'relef-kamchatki': { heading: 'Туры к вулканам', spec: { kind: 'text', pattern: TO_VOLCANO } },
  'vulkany-kamchatki': { heading: 'Туры к вулканам', spec: { kind: 'text', pattern: TO_VOLCANO } },
  'ug': { heading: 'Туры на юг Камчатки', spec: { kind: 'text', pattern: SOUTH } },
  'vodopady': { heading: 'Туры к водопадам', spec: { kind: 'text', pattern: /(^|[^а-яё])водопад/i } },
  'zhivotnye': { heading: 'Туры к медведям', spec: { kind: 'topic', topic: 'bears' } },
  'zima': { heading: 'Зимние туры', spec: { kind: 'winter' } },
  'goroda-poselenija': { heading: 'Рядом с Петропавловском', spec: { kind: 'text', pattern: /(петропавловск|халактырск[а-яё]*\s+пляж)/i } },
  'territoriya-kamchatki': { heading: 'Туры на Ведаре', spec: { kind: 'all' } },
  'esso': { heading: 'Туры в Эссо', spec: { kind: 'text', pattern: /(^|[^а-яё])(эссо|быстринск)/i } },

  'derevya-kamchatki': { none: NOT_A_TRIP },
  'flora': { none: NOT_A_TRIP },
  'rasteniya': { none: NOT_A_TRIP },
  'istoriya': { none: NOT_A_TRIP },
  'nizhnekamchatsk': { none: NOT_A_TRIP },
  'ozero-azhabachje': { none: NOT_A_TRIP },
  'raznoe': { none: 'сборник фактов без одной темы' },
  'ekologicheskie-problemyi-kamchatki': { none: 'статья о загрязнении и гибели животных: предлагать рядом туры неуместно' },
  'poselok-klyuchi': { none: 'ворота к Ключевской Сопке: восхождение не рекомендовано, как и на /klyuchevskaya-sopka-izverzhenie' },
  'sos-offline-guide': { none: 'инструкция по SOS: здесь ничего не продаётся' },
};

export interface ArticleTours {
  heading: string;
  tours: LandingBlockTour[];
}

/**
 * Туры статьи. null — блока нет: у статьи их нет намеренно, подходящих нет на
 * витрине или база не ответила (причину пишет в лог loadPublicTours).
 */
export async function loadArticleTours(slug: string): Promise<ArticleTours | null> {
  const plan = ARTICLE_TOURS[slug];
  if (!plan || 'none' in plan) return null;
  const rows = await loadPublicTours();
  if (rows === null) return null;
  const tours = orderOffersByCompanyTurns(
    rows.filter((t) => tourMatchesSpec(t, plan.spec)),
    (t) => ({ id: t.id, nearestFreeDate: t.next_open_date ?? null, anyDayOpen: t.any_day_open ?? null, partnerId: t.operator_id }),
  ).slice(0, ARTICLE_TOURS_MAX);
  return tours.length > 0 ? { heading: plan.heading, tours } : null;
}
