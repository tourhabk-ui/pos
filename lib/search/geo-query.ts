/**
 * ПОИСК · места, маршруты и парки по словам запроса — для поиска в шапке
 * сайта (`/api/search`, лупа и Ctrl+K).
 *
 * До 05.11 шапка искала всю строку одним `ILIKE '%строка%'`: место проходило,
 * только если слова стоят в имени подряд и в той же форме. «Озеро Курильское»
 * не находило «Курильское озеро», «вулкан Горелый» — «Горелый», «Kurile Lake»
 * и «volcano» — ничего, хотя `search` коннектора с 12.10 режет запрос на слова
 * и переводит английские. Теперь шапка ищет тем же правилом
 * (`searchTerms`, lib/search/query-words): запись проходит по ЛЮБОМУ слову,
 * выше та, где совпало больше слов, затем точное имя, затем короткое.
 *
 * Заодно места — только видимые (`is_visible`): скрытая миграцией запись
 * (координата без источника, тур под видом места) находилась шапкой, хотя
 * `/api/places` и `search` коннектора её не отдают.
 *
 * SQL здесь собирается только из литералов и плейсхолдеров `$n`; слова
 * запроса уходят параметрами, шаблоном «содержит» (`containsPattern`).
 *
 * Сторож: tests/unit/search-geo-words.test.ts, настоящий PostgreSQL —
 * tests/integration/mcp-search.pg.test.ts (поиск в шапке).
 */
import { containsPattern, escapeLike } from '@/lib/db/like';
import { oldNameMatchSql } from '@/lib/history/public';
import { MATCHES_NAME_OR_ALIAS, NOT_MERGED } from '@/lib/places/aliases';
import { isKindTerm, requiredTermGroups, searchTerms, sopkaTerms } from './query-words';
import { fuzzyMatchSql, namedVolcanoSql, normRu } from './fuzzy';

export interface SearchQuery {
  sql: string;
  params: Array<string | number>;
}

/**
 * Общая часть: $1 — запрос целиком (точное имя — выше), $2..$(n+1) — слова
 * шаблоном «содержит», $(n+2)..$(2n+1) — те же слова нормализованными для
 * нечёткого совпадения (lib/search/fuzzy, 21.11), последний — предел.
 * `cond(p, n)` — условие совпадения одного слова.
 *
 * Имя важнее рода (01.01.2027). Слова весили одинаково, и по «авачинская
 * сопка» первой стояла Сопка Горячая, а Авачинского вулкана среди маршрутов
 * не было вовсе. Когда в запросе есть и имя, и род, первый ключ порядка —
 * совпавшие имена (`nameFirst`). `volcano` — чем запись доказывает, что она
 * вулкан: так ей отвечает «сопка» при имени.
 */
function byWords(q: string, limit: number, cond: (param: string, norm: string) => string, volcano: string) {
  const terms = searchTerms(q);
  const k = terms.length;
  const sopka = sopkaTerms(terms);
  const conds = terms.map((_, i) => {
    const own = cond(`$${i + 2}`, `$${i + 2 + k}`);
    return sopka[i] ? `${own} OR ${volcano}` : own;
  });
  const count = (list: readonly string[]) => list.map((c) => `(${c})::int`).join(' + ');
  const names = conds.filter((_, i) => !isKindTerm(terms[i]));
  const mixed = names.length > 0 && names.length < terms.length;
  return {
    where: conds.map((c) => `(${c})`).join(' OR '),
    hits: count(conds),
    nameFirst: mixed ? `(${count(names)}) DESC, ` : '',
    limit: `$${2 * k + 2}`,
    params: [escapeLike(q.trim()), ...terms.map(containsPattern), ...terms.map(normRu), limit] as Array<string | number>,
  };
}

/**
 * Места: имя или псевдоним, только видимые и не слитые. Старое имя из
 * одобренной выписки (#4784) — только целиком, и строка приходит с ним в
 * `old_name`: выдача подписывает его как старое.
 */
export function placesSearchQuery(q: string, limit: number): SearchQuery {
  const w = byWords(q, limit, (p, n) => `(${MATCHES_NAME_OR_ALIAS('p', p)} OR ${fuzzyMatchSql('p.name', n)})`, `${namedVolcanoSql('p.name')} OR p.location_type = 'volcano'`);
  return {
    sql: `SELECT p.id, p.name AS title, p.location_type, (${w.hits}) AS hits, old.name AS old_name
       FROM places p
       LEFT JOIN LATERAL (SELECT ${oldNameMatchSql('p', '$1')} AS name) old ON TRUE
      WHERE p.is_visible = TRUE AND ${NOT_MERGED('p')}
        AND (${w.where} OR old.name IS NOT NULL)
      ORDER BY (old.name IS NOT NULL) DESC,
               ${w.nameFirst}hits DESC,
               CASE WHEN p.name ILIKE $1 THEN 0 ELSE 1 END,
               LENGTH(p.name) ASC
      LIMIT ${w.limit}`,
    params: w.params,
  };
}

/**
 * Маршруты по названию — запасной путь, когда поиск по смыслу выключен или
 * не ответил. id — в пространстве VIEW agent_route_knowledge
 * (COALESCE(ark_id, id)): по нему строится ссылка /routes/[id].
 */
export function routesSearchQuery(q: string, limit: number): SearchQuery {
  const w = byWords(q, limit, (p, n) => `(title ILIKE ${p} OR ${fuzzyMatchSql('title', n)})`, namedVolcanoSql('title'));
  return {
    sql: `SELECT COALESCE(ark_id, id) AS id, title, category, (${w.hits}) AS hits
       FROM kamchatka_routes
      WHERE is_visible = TRUE AND merged_into_id IS NULL
        AND (${w.where})
      ORDER BY ${w.nameFirst}hits DESC,
               CASE WHEN title ILIKE $1 THEN 0 ELSE 1 END,
               LENGTH(title) ASC
      LIMIT ${w.limit}`,
    params: w.params,
  };
}

export interface RoutePickMatch {
  /** Условие совпадения для выражения с именем (название маршрута или точки). */
  matches: (nameExpr: string) => string;
  /** $1 — вся строка шаблоном «содержит», дальше — слова запроса регулярками. */
  params: string[];
}

/**
 * Выбор маршрута (`/api/routes/search`: планер, регистрация выхода,
 * мини-приложение). Имя совпало, если в нём стоит вся строка ЛИБО каждое
 * слово запроса — в любом порядке и падеже (24.12).
 *
 * Правило строже, чем у шапки, намеренно: здесь человек выбирает трек, по
 * которому пойдёт. Совпадение по одному слову вернуло бы случай 07.09 — на
 * «Дикие озерки» открывался трек «Зеленовские озерки». Все слова обязаны
 * сойтись в ОДНОМ имени, нечёткого совпадения (триграмм) здесь нет.
 */
export function routePickMatch(q: string): RoutePickMatch {
  const params = [containsPattern(q.trim())];
  const groups = requiredTermGroups(q).map((variants) => variants.map((t) => {
    params.push(t);
    return `$${params.length}`;
  }));
  const matches = (nameExpr: string): string => {
    if (groups.length === 0) return `${nameExpr} ILIKE $1`;
    const name = `translate(lower(${nameExpr}), 'ё', 'е')`;
    const everyWord = groups
      .map((g) => `(${g.map((p) => `${name} ~ ${p}`).join(' OR ')})`)
      .join(' AND ');
    return `(${nameExpr} ILIKE $1 OR (${everyWord}))`;
  };
  return { matches, params };
}

/** Парки: справочник маленький, до трёх строк. Вулканом парк не бывает, даже «Вулканы Камчатки». */
export function parksSearchQuery(q: string): SearchQuery {
  const w = byWords(q, 3, (p, n) => `(display_name ILIKE ${p} OR ${fuzzyMatchSql('display_name', n)})`, 'FALSE');
  return {
    sql: `SELECT slug, display_name, (${w.hits}) AS hits
       FROM parks
      WHERE is_active = TRUE
        AND (${w.where})
      ORDER BY ${w.nameFirst}hits DESC,
               CASE WHEN display_name ILIKE $1 THEN 0 ELSE 1 END,
               display_name
      LIMIT ${w.limit}`,
    params: w.params,
  };
}
