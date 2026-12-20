/**
 * lib/safety/feed-filter.ts
 *
 * Отбор и схлопывание строк ленты предупреждений («Что меняет планы» на
 * /svodka, safety_status и Кузьмич).
 *
 * ── Зачем ──────────────────────────────────────────────────────────────────
 *
 * Снимок /svodka 21.12.2026:
 *  1) в верхние строки «Что меняет планы» и в шаблон пересылки гидам попал
 *     бытовой городской выезд МЧС — «В Петропавловске-Камчатском спасатели
 *     МЧС России помогли бригаде скорой помощи транспортировать больного»;
 *  2) рядом висели две почти одинаковые строки по одному пепловому выбросу
 *     Шивелуча (разница «ё/е» и уточнение списка округов).
 *
 * Правила:
 *  - Локальные бытовые происшествия и адресная помощь отдельным гражданам
 *    в городе (скорая, транспортировка больного, вскрытие дверей, бытовые
 *    пожары в квартирах/гаражах) отсеиваются, ТОЛЬКО если в том же тексте
 *    нет реального дорожного, погодного, природного или туристического
 *    предупреждения.
 *  - Почти одинаковые строки по одному событию (после нормализации ё → е и
 *    пунктуации: точное совпадение, обрезанный префикс или общая строка как
 *    упорядоченная подпоследовательность слов уточнённой строки с округами)
 *    схлопываются в одну, оставляя более конкретную формулировку.
 */

import { normalizeAlertText } from '@/lib/safety/ticker-compact';

/**
 * Признаки локального бытового происшествия или адресной помощи в городе,
 * не меняющего планы на туристических маршрутах.
 * Без lookbehind (совместимость со старым Safari, client-regex-no-lookbehind).
 */
const DOMESTIC_INCIDENT_RE = [
  /бригад[а-яё]*\s+скор[а-яё]*\s+помощ/i,
  /скор[а-яё]*\s+помощ[а-яё]*\s+(?:транспортир|перенес|достав|вынес)/i,
  /помог(?:л[аио]?|а[ею]т)\s+(?:бригад[а-яё]*\s+скор|медик|врач)/i,
  /транспортир[а-яё]*\s+(?:больно[а-яё]*|пациент[а-яё]*)/i,
  /до\s+(?:машин[а-яё]*|карет[а-яё]*|автомобил[а-яё]*)\s+скор/i,
  /(?:вскрыл[аио]?|вскрыти[еяю]|вскрыть)\s+(?:входн[а-яё]*\s+|металлическ[а-яё]*\s+|квартирн[а-яё]*\s+)?двер/i,
  /адресн[а-яё]*\s+помощ/i,
  /помог(?:л[аио]?|а[ею]т)\s+(?:пожил[а-яё]*|пенсионер[а-яё]*|инвалид[а-яё]*|жител[юя]\s+(?:квартир|дома|многоквартирн))/i,
  /(?:пожар[а-яё]*|возгорани[еяю]|загорании|загорел[а-яё]*|горел[аио]?)\s+(?:в\s+|на\s+)?(?:квартир|гараж|подъезд|балкон|жилом\s+дом|частном\s+дом|многоквартирн|бане|хозпостройк|сарае|мусорн|контейнерн)/i,
  /(?:тушени[еяю]|ликвидирова[а-яё]*|потушил[аи]?)\s+(?:пожар[а-яё]*\s+)?(?:в\s+)?(?:квартир|гараж|подъезд|жилом\s+дом|частном\s+дом|хозпостройк|бане|мусор)/i,
];

/**
 * Признаки настоящего дорожного, погодного, природного или туристического
 * предупреждения. При их наличии текст НЕ отбрасывается как бытовой.
 */
const TRAVEL_OR_NATURAL_WARNING_RE = [
  /(?:перекры[а-яё]*|закры[а-яё]*|ограничен[а-яё]*|ограничени[а-яё]*)\s+(?:[а-яё0-9-]+\s+){0,3}(?:движени|проезд|дорог|автодорог|автозимник|трасс|перевал|переправ|маршрут)/i,
  /(?:движени|проезд|дорог|автодорог|автозимник|трасс|перевал|переправ|маршрут)[а-яё0-9\s«»"().,–—-]{0,60}(?:перекры|закры|ограничен|невозмож|затрудн)/i,
  /ограничени[а-яё]*\s+движени|проезд\s+(?:невозмож|затрудн)|дтп|подъ[её]м[а-яё]*\s+уровн[а-яё]*\s+вод/i,
  /экстренн[а-яё]*\s+предупрежден|штормов[а-яё]*\s+предупрежден|циклон|метел|росгидромет|оранжев[а-яё]*\s+уровен|красн[а-яё]*\s+уровен|прогнозиру|ожидает|приближает/i,
  /ветер|ветр[а-яё]|гололед|гололёд|снегопад|ураган|шторм|пург/i,
  /лавин|сел[ьяеюи](?![а-яё])|селев|оползн|оползен|павод|подтоплен|наводнен|цунами/i,
  /вулкан|пепл|пеплопад|извержен|kvert|землетрясен/i,
  /природн[а-яё]*\s+парк|заповедник|тургрупп|турист[а-яё]*(?:\s+[а-яё]+){0,3}\s+(?:не\s+рекоменду|воздерж|запрещ|угроз|опасн)/i,
];

/**
 * Локальный бытовой выезд МЧС или адресная помощь в городе, не влияющие на
 * маршруты. Возвращает false, если в тексте есть реальная природная,
 * погодная, дорожная или туристическая угроза.
 */
export function isNonTravelDomesticIncident(text: string): boolean {
  if (!text) return false;
  if (!DOMESTIC_INCIDENT_RE.some((re) => re.test(text))) return false;
  if (TRAVEL_OR_NATURAL_WARNING_RE.some((re) => re.test(text))) return false;
  return true;
}

const MIN_REFINEMENT_TOKENS = 10;
const MIN_REFINEMENT_RATIO = 0.75;

function tokenize(norm: string): string[] {
  return norm ? norm.split(' ').filter(Boolean) : [];
}

/** Все слова shorter встречаются в longer в том же порядке. */
function isOrderedTokenSubsequence(shorter: readonly string[], longer: readonly string[]): boolean {
  if (shorter.length === 0 || shorter.length > longer.length) return false;
  let j = 0;
  for (let i = 0; i < longer.length && j < shorter.length; i++) {
    if (longer[i] === shorter[j]) j++;
  }
  return j === shorter.length;
}

/**
 * Сравнение двух заголовков на «то же событие»:
 *  - 'same'      — равны после нормализации (регистр, ё → е, пунктуация);
 *  - 'a_refines' — a уточняет b (b — префикс или упорядоченная
 *                  подпоследовательность слов a), оставляем a;
 *  - 'b_refines' — b уточняет a, оставляем b;
 *  - null        — разные события.
 */
export function nearDuplicateRelation(
  titleA: string,
  titleB: string,
): 'same' | 'a_refines' | 'b_refines' | null {
  const na = normalizeAlertText(titleA);
  const nb = normalizeAlertText(titleB);
  if (!na || !nb) return null;
  if (na === nb) return 'same';

  const aTrunc = /(?:…|\.{3})\s*$/u.test(titleA.trim());
  const bTrunc = /(?:…|\.{3})\s*$/u.test(titleB.trim());
  if (aTrunc && na.length >= 40 && nb.startsWith(na)) return 'b_refines';
  if (bTrunc && nb.length >= 40 && na.startsWith(nb)) return 'a_refines';

  const ta = tokenize(na);
  const tb = tokenize(nb);
  if (ta.length < tb.length) {
    if (
      ta.length >= MIN_REFINEMENT_TOKENS &&
      ta.length / tb.length >= MIN_REFINEMENT_RATIO &&
      isOrderedTokenSubsequence(ta, tb)
    ) {
      return 'b_refines';
    }
  } else if (tb.length < ta.length) {
    if (
      tb.length >= MIN_REFINEMENT_TOKENS &&
      tb.length / ta.length >= MIN_REFINEMENT_RATIO &&
      isOrderedTokenSubsequence(tb, ta)
    ) {
      return 'a_refines';
    }
  }
  return null;
}

export interface FeedRowLike {
  title: string;
  zones?: string[] | null;
  basis_title?: string | null;
  basis_url?: string | null;
  basis_origin?: string | null;
}

function mergeRowMeta<T extends FeedRowLike>(preferred: T, other: T): T {
  const zonesA = Array.isArray(preferred.zones) ? preferred.zones : [];
  const zonesB = Array.isArray(other.zones) ? other.zones : [];
  const mergedZones =
    zonesA.length > 0 || zonesB.length > 0
      ? Array.from(new Set([...zonesA, ...zonesB])).sort()
      : preferred.zones;
  const keepBasis = preferred.basis_title != null;
  return {
    ...preferred,
    ...(mergedZones !== undefined ? { zones: mergedZones } : {}),
    ...(!keepBasis && other.basis_title != null
      ? {
          basis_title: other.basis_title,
          basis_url: other.basis_url ?? null,
          basis_origin: other.basis_origin ?? null,
        }
      : {}),
  };
}

/**
 * Убирает бытовые городские выезды МЧС и схлопывает почти одинаковые строки
 * одного события, оставляя более конкретную формулировку на позиции первого
 * вхождения.
 */
export function filterAndDedupeFeedRows<T extends FeedRowLike>(rows: readonly T[]): T[] {
  const out: T[] = [];
  for (const row of rows) {
    if (isNonTravelDomesticIncident(row.title)) continue;
    let merged = false;
    for (let i = 0; i < out.length; i++) {
      const rel = nearDuplicateRelation(out[i].title, row.title);
      if (!rel) continue;
      if (rel === 'b_refines') {
        out[i] = mergeRowMeta(row, out[i]);
      } else {
        out[i] = mergeRowMeta(out[i], row);
      }
      merged = true;
      break;
    }
    if (!merged) out.push(row);
  }
  return out;
}
