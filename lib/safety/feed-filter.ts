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
 *  - Одно и то же объявление в разных обёртках («Внимание: лавинная
 *    опасность» и «На Камчатке объявлена лавинная опасность», 25.12) — одна
 *    строка, если и районы у них записаны одинаково. Строка с местом или
 *    датами — уже другое сообщение и остаётся.
 *  - Одно датированное объявление другим порядком слов («Со 2 по 5 января на
 *    территории края будет действовать лавинная опасность» и «О лавинной
 *    опасности, которая будет действовать на территории края со 2 по 5
 *    января», 01.01) — тоже одна строка. Правило знает только лавинную
 *    опасность по всему краю: у дорог и нескольких мест порядок слов меняет смысл.
 *    С #5108 — и заголовок МЧС «Экстренное предупреждение на 2-5 января 2027 г.
 *    (лавинная опасность)»; тем же ключом схлопываются предупреждения места
 *    (safety-ingest) и маршрута (collect-signals).
 */

import { APPROACH_TITLE_RE } from '@/lib/safety/approach-title';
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

/** Слова обёртки: о самой опасности, её месте и сроке они ничего не говорят. */
const WRAPPER_WORDS = new Set([
  'внимание', 'на', 'в', 'камчатке', 'камчатском', 'крае', 'объявлена', 'объявлено', 'объявлен', 'действует',
]);

/** Два заголовка — одно объявление: без слов обёртки они совпадают дословно. */
export function isSameAnnouncement(titleA: string, titleB: string): boolean {
  const topic = (s: string) => tokenize(normalizeAlertText(s)).filter((w) => !WRAPPER_WORDS.has(w)).join(' ');
  const a = topic(titleA);
  return a !== '' && a === topic(titleB);
}

/**
 * Слова объявления о лавинной опасности по всему краю — закрытым списком.
 * Слово вне списка («перевал», «отменена», «будни», «не», район) — уже другое
 * сообщение. Поэтому при любом порядке слов смысл один: явление одно,
 * территория одна, и переставить «закрыто» и «открыто» негде.
 */
const KRAI_AVALANCHE_WORD_RE =
  /^(?:о|с|со|по|на|в|экстренное|предупреждение|которая|будет|действовать|действует|объявлена|лавинн(?:ая|ой|ую)|опасност[ьи]|территории|камчатского|края|январ[ья]|феврал[ья]|марта?|апрел[ья]|ма[йя]|октябр[ья]|ноябр[ья]|декабр[ья]|\d+|г|года?)$/;

/**
 * Ключ датированного объявления о лавинной опасности по краю: его даты. Другие
 * слова или нет дат — null, и правило молчит.
 *
 * Край назван словом «края» или формой МЧС «Экстренное предупреждение … (лавинная
 * опасность)». Год не в счёт (#5108): одна сводка его пишет, другая нет, а
 * действующих объявлений с разницей в год не бывает.
 */
export function kraiAvalancheKey(title: string): string | null {
  const norm = normalizeAlertText(title);
  const words = norm.split(/[\s.]+/).filter(Boolean);
  if (!words.every((w) => KRAI_AVALANCHE_WORD_RE.test(w))) return null;
  if (!/лавинн/.test(norm) || !/края|экстренное предупреждение/.test(norm)) return null;
  const found = words.filter((w) => /^\d{1,2}$/.test(w) || /^(?:янв|фев|мар|апр|ма[йя]$|окт|ноя|дек)/.test(w));
  return found.some((w) => /^\d+$/.test(w)) ? found.join(' ') : null;
}

/**
 * Одно объявление о лавинной опасности в крае, сказанное другими словами.
 * Даты должны совпасть целиком и по порядку.
 */
export function isSameDatedNotice(titleA: string, titleB: string): boolean {
  const a = kraiAvalancheKey(titleA);
  return a !== null && a === kraiAvalancheKey(titleB);
}

function sameZones(a: FeedRowLike, b: FeedRowLike): boolean {
  const key = (r: FeedRowLike) => [...new Set(r.zones ?? [])].sort().join('|');
  return key(a) === key(b);
}

/**
 * Две записи одного объявления — одна строка, и она не слабее ни одной из них:
 * важность — большая, дата и срок — поздние, описание — своё, а нет — второй.
 */
function strongerOf<T extends FeedRowLike>(row: T, other: T): T {
  const out = { ...row };
  for (const k of ['created_iso', 'created_at', 'expires_iso', 'expires_at'] as const) {
    const [a, b] = [row[k], other[k]];
    if (b && (!a || Date.parse(b) > Date.parse(a))) out[k] = b;
  }
  if (other.severity != null && other.severity > (row.severity ?? -1)) out.severity = other.severity;
  if (!row.description?.trim() && other.description) out.description = other.description;
  return out;
}

export interface FeedRowLike {
  title: string;
  severity?: number | null;
  description?: string | null;
  created_iso?: string | null;
  created_at?: string | null;
  expires_iso?: string | null;
  expires_at?: string | null;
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
      if (!rel) {
        if (!sameZones(out[i], row)) continue;
        // Обёртка добавляет, где объявлено, — остаётся длинный заголовок. Тот же
        // набор слов в другом порядке — остаётся короткий, он без «которая будет».
        const wrapped = isSameAnnouncement(out[i].title, row.title);
        if (!wrapped && !isSameDatedNotice(out[i].title, row.title)) continue;
        const rowWins = wrapped ? row.title.length > out[i].title.length : row.title.length < out[i].title.length;
        const [keep, drop] = rowWins ? [row, out[i]] : [out[i], row];
        const joined = strongerOf(mergeRowMeta(keep, drop), drop);
        // Разные описания одной лавинной опасности: ни запрет, ни район
        // из второго описания не теряются (#5109).
        const keptDescription = keep.description?.trim();
        const droppedDescription = drop.description?.trim();
        if (isSameDatedNotice(keep.title, drop.title) && keptDescription && droppedDescription
            && !keptDescription.includes(droppedDescription)) {
          joined.description = droppedDescription.includes(keptDescription)
            ? drop.description
            : keptDescription + '\n\n' + droppedDescription;
        }
        out[i] = joined;
      } else if (rel === 'b_refines') {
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

/**
 * Начало ленты для сводки, карты, Кузьмича и ИИ-агентов: первые `limit` строк
 * и сверх них все запреты подходить к вулканам. Запрет не занимает места в
 * пределе и не теряется за ним: 25.12 из шести запретов назывались два,
 * остальные стояли в «и ещё 19».
 */
export function feedHead<T extends { title: string }>(rows: readonly T[], limit: number): T[] {
  let taken = 0;
  return rows.filter((r) => APPROACH_TITLE_RE.test(r.title.trim()) || taken++ < limit);
}
