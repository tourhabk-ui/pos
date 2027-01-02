/**
 * Совпадение имени места без учёта порядка слов (issue #1987, #1986).
 *
 * `name ILIKE '%Мутновский вулкан%'` — это ОДНА строка-подстрока: порядок
 * слов в ней буквальный. Каталог называет вулканы «Вулкан Мутновский»
 * (тип первым, §4.1), а человек чаще спрашивает «Мутновский вулкан» (имя
 * первым) — и такой запрос не находит совпадения вовсе: «Вулкан Мутновский»
 * не содержит подстроки «Мутновский вулкан». Хуже того, случайная запись,
 * которая ЕЁ содержит («Скитур на Мутновский вулкан»), выигрывает у
 * канонической молча — турист получает ответ про другое место без единого
 * намёка, что оно другое (и без KVERT-строки, которая есть только у
 * канонической точки).
 *
 * Решение — сравнивать по СЛОВАМ: место подходит, если содержит все
 * значимые слова запроса, в любом порядке. Это не подмена `gradeNameMatch`
 * (тот судит НАЙДЕННУЮ строку на доверие), а починка более раннего шага —
 * какие строки вообще попадают в кандидаты из SQL.
 */

import { containsPattern, foldYo, yoFoldedSql } from '@/lib/db/like';

/** Короче — «на», «у», предлоги — не различают ничего. */
const MIN_WORD_LEN = 3;

/** Значимые слова запроса для сравнения без учёта порядка. */
export function significantWords(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^а-яёa-z0-9\s]/gi, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= MIN_WORD_LEN);
}

/**
 * SQL-условие «колонка содержит все слова запроса, в любом порядке» +
 * параметры для него, начиная с плейсхолдера `$paramOffset`.
 *
 * Пустой список слов — вызывающий обязан сам отступить на буквальную
 * подстроку (короткая аббревиатура вроде «оз.» не даст значимых слов).
 */
export function nameContainsAllWordsSql(
  column: string,
  words: string[],
  paramOffset: number,
): { clause: string; params: string[] } {
  // «ё» как «е» с обеих сторон (lib/db/like, 25.12): «Мёртвый лес» не находил
  // запись «Мертвый лес», а «Озерная» не нашла бы запись «Озёрная».
  return {
    clause: words.map((_, i) => `${yoFoldedSql(column)} ILIKE $${paramOffset + i}`).join(' AND '),
    params: words.map((w) => `%${foldYo(w)}%`),
  };
}

/**
 * Та же проверка в чистом JS — для тестов и для мест, где заранее известна
 * строка кандидата (не идёт через SQL). Семантика идентична `ILIKE '%w%'`
 * для слов без `%`/`_` (а `significantWords` их и не производит).
 */
export function nameMatchesWords(candidate: string, words: string[]): boolean {
  const c = foldYo(candidate.toLowerCase());
  return words.every((w) => c.includes(foldYo(w.toLowerCase())));
}

/**
 * Готовое условие + параметры для запроса «имя ИЛИ псевдоним» места по
 * запросу пользователя. При отсутствии значимых слов — честный откат на
 * буквальную подстроку целиком, а не пустое условие (которое совпало бы
 * со всем). Знаки шаблона экранируются: «%» — не «любое место».
 */
export function placeNameSearchSql(
  column: string,
  rawQuery: string,
  paramOffset: number,
): { clause: string; params: string[] } {
  const words = significantWords(rawQuery);
  if (words.length === 0) {
    return { clause: `${yoFoldedSql(column)} ILIKE $${paramOffset}`, params: [containsPattern(foldYo(rawQuery))] };
  }
  return nameContainsAllWordsSql(column, words, paramOffset);
}

/**
 * То же условие по названию ИЛИ псевдониму места (issue #2063, 26.09).
 *
 * «Ключевской», «Ключевской вулкан», «Вулкан Ключевской» не находили
 * «Вулкан Ключевская сопка»: окончание другое, слова «ключевской» в
 * названии нет. Страж отдавал туристу только этнографическую заметку — без
 * цвета, KVERT и опасностей — в дни извержения соседнего Шивелуча.
 *
 * Сравнивать по основе слова здесь НЕЛЬЗЯ, и это не осторожность ради
 * осторожности: «Авачинский» по основе совпадает с «Авачинская бухта», а её
 * имя короче «Вулкан Авачинский» — первой строкой стал бы залив, и данные
 * залива ушли бы как данные вулкана. Разговорное имя — это решение о
 * КОНКРЕТНОМ месте, и живёт оно в `place_aliases` (lib/places/aliases.ts),
 * поимённо, а не в эвристике.
 *
 * `p` — псевдоним таблицы `places` в запросе. Слова те же, плейсхолдеры те
 * же: параметры одни на обе ветки.
 */
export function placeNameOrAliasSearchSql(
  p: string,
  rawQuery: string,
  paramOffset: number,
): { clause: string; params: string[] } {
  const name = placeNameSearchSql(`${p}.name`, rawQuery, paramOffset);
  const alias = placeNameSearchSql('pa.alias', rawQuery, paramOffset);
  return {
    clause: `((${name.clause}) OR EXISTS (SELECT 1 FROM place_aliases pa WHERE pa.place_id = ${p}.id::text AND (${alias.clause})))`,
    params: name.params,
  };
}

/**
 * Ключ точного совпадения имени (09.11): без регистра, «ё» как «е», пробелы
 * схлопнуты. В SQL с ним сравнивается то же преобразование имени
 * (`placeRankOrderSql`).
 */
export function exactNameKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
}

/** То же преобразование, что `exactNameKey`, — над колонкой в SQL. */
function exactKeySql(column: string): string {
  return `regexp_replace(replace(lower(btrim(${column})), 'ё', 'е'), '\\s+', ' ', 'g')`;
}

/**
 * Порядок мест по запросу — один для стража и `get_place_info` (09.11):
 *
 *  1. точное имя места;
 *  2. точный псевдоним места;
 *  3. вулкан (#2888: «Ключевской» — и парк, и вулкан; стражу нужен вулкан);
 *  4. кратчайшее имя.
 *
 * Аудит 09.11: `get_place_info("Курильское озеро")` отдавал «Кальдеру
 * Курильское озеро» — вулкан, к которому туров нет, — вместо самого озера с
 * четырьмя предложениями трёх компаний: «вулкан первым» стоял раньше
 * точного имени. Ровно этот вызов советуют подсказки `get_tour_details` и
 * `get_tour_availability`, и агент шёл в тупик.
 *
 * `exactParam` — номер параметра со значением `exactNameKey(запрос)`.
 */
export function placeRankOrderSql(p: string, exactParam: number): string {
  return [
    `(${exactKeySql(`${p}.name`)} = $${exactParam}) DESC`,
    `EXISTS (SELECT 1 FROM place_aliases pa_x WHERE pa_x.place_id = ${p}.id::text AND ${exactKeySql('pa_x.alias')} = $${exactParam}) DESC`,
    `(${p}.location_type = 'volcano') DESC`,
    `char_length(${p}.name) ASC`,
  ].join(', ');
}
