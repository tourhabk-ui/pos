/**
 * lib/services/safety/alert-prune.ts
 *
 * Жанровые стражи применяются не только на приёме, но и к уже лежащему.
 *
 * ── Что случилось ──────────────────────────────────────────────────────────
 *
 * Перепись 11.08: 137 маршрутов из 421 стоят «Не сегодня», и причина у всех
 * одна — «На Камчатке сводная группировка спасателей ОБЕСПЕЧИЛА БЕЗОПАСНОСТЬ
 * туристической группы». Это репортаж о законченной работе, и страж жанра
 * `isRescueOperationReport` его знает: глагол «обеспечила безопасность» в нём
 * есть, новая такая запись до базы не дойдёт.
 *
 * Но запись уже лежала. Страж стоит на ПРИЁМЕ (`classifyMchsItem`), а старые
 * строки чистила миграция 846 — руками, своим списком глаголов на SQL:
 *
 *   TS-страж:  окажет|оказал|оказана|оказывают помощь · ОБЕСПЕЧИЛ БЕЗОПАСНОСТЬ ·
 *              сопроводил · вывел из/к · спасл · эвакуирова · деблокирова ·
 *              ведётся поиск · подняли на борт · транспортирован · сняли с маршрута
 *   SQL 846:   окажет|оказал|оказана помощь · эвакуирова · деблокирова
 *
 * Два списка об одном правиле, и они разошлись: SQL написан раньше, чем страж
 * дорос до «обеспечила безопасность». Запись пережила чистку и красит треть
 * справочника до сих пор.
 *
 * ── Почему не ещё одна миграция ────────────────────────────────────────────
 *
 * Потому что это было бы третьей копией того же правила, и она разойдётся так
 * же, как разошлась вторая — при следующем добавленном глаголе. Ровно тот
 * дефект, что мы весь день ловим: два независимых источника одной истины.
 *
 * Здесь правило остаётся ОДНО — те же функции стража. Крон приёма ходит
 * каждые пять минут и после разбора прогоняет ими уже сохранённое: что
 * сегодняшний страж не пропустил бы, того не должно быть и в базе. Список
 * глаголов пополняется в одном месте, и хранилище догоняет само.
 */

import { isDailyBulletin, isRescueOperationReport, isServiceStatistics, isServiceDuties, isRetrospectivePost, isPublicOutreachPost, isWellWishPost, tidyAlertTitle, titleFromText } from '@/lib/services/safety/seismic-parser';
import { isPastForecast, isWarningEnded } from '@/lib/safety/resolution-notice';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { alertLineIsTitleSql } from '@/lib/safety/alert-line';

export type RejectedGenre =
  | 'daily_bulletin' | 'rescue_report' | 'service_statistics'
  | 'service_duties' | 'public_outreach' | 'well_wish'
  | 'retrospective' | 'warning_ended' | 'past_forecast';

/** Пустой счёт по всем жанрам — один, чтобы новый жанр не забыть в отчёте. */
export function emptyGenreCounts(): Record<RejectedGenre, number> {
  return {
    daily_bulletin: 0, rescue_report: 0, service_statistics: 0,
    service_duties: 0, public_outreach: 0, well_wish: 0,
    retrospective: 0, warning_ended: 0, past_forecast: 0,
  };
}

/**
 * Какой жанр отбраковал бы текст сегодня. `null` — запись законная.
 *
 * Порядок проверок значения не имеет: ветки одинаково означают «это не
 * предупреждение», а различаются только в отчёте, чтобы было видно, чего
 * именно накопилось.
 */
function genreOf(text: string): RejectedGenre | null {
  if (isDailyBulletin(text)) return 'daily_bulletin';
  if (isRescueOperationReport(text)) return 'rescue_report';
  // 07.09: отчёт службы о собственной работе за сутки. На главной висели
  // «привлекались один раз» и «…два раза» — счёт выездов там, где стоят угрозы.
  if (isServiceStatistics(text)) return 'service_statistics';
  // 04.10: описание профессии из очерка МЧС («Спасатели участвуют в
  // противопаводковых мероприятиях…») висело паводком на главной.
  if (isServiceDuties(text)) return 'service_duties';
  // 17.11 (#3487): «второклассники познакомились с работой кинологов» стояло
  // предупреждением на 168 карточках мест. Страж на приёме такую новость уже
  // не пропустит, а лежащую строку снимает этот проход — без миграции.
  if (isPublicOutreachPost(text)) return 'public_outreach';
  return null;
}

/**
 * Приговор записи. Заголовок судится ОТДЕЛЬНО и первым — и вот почему.
 *
 * ── Что показала перепись 07.09 ────────────────────────────────────────────
 *
 * Две записи с главной (`GET /api/cron/alerts-census`, прогон 1) оказались не
 * тревогами, а целыми суточными сводками МЧС, уложенными в ОДНУ строку базы:
 *
 *   заголовок:  «К тушению техногенных пожаров ... привлекались один раз»
 *   тело (595): та же строка, потом «Горел мусор...», потом «К ликвидации
 *               последствий ДТП ... не привлекались», потом «За сутки
 *               сейсмособытий ... не зарегистрировано», потом «Продолжается
 *               активность вулканов ...»
 *   alert_type: road_closure  ← из какой-то строки ниже
 *
 * Три разных предмета в одной записи, и каждое суждение о ней относится не к
 * той фразе, которую читает человек: в ленте виден ЗАГОЛОВОК, тип пришёл из
 * другой строки, а взгляд-вперёд, отменяющий отбраковку жанра, — из третьей.
 * Замер прямой: на первых 300 символах страж отвечает `service_statistics`,
 * на полном теле — `null`. Отбраковку снимала посторонняя фраза.
 *
 * ── Правило ────────────────────────────────────────────────────────────────
 *
 * Заголовок — это то, что предъявлено человеку как предупреждение. Если сам
 * заголовок является отчётом, запись не становится предупреждением от того,
 * что ниже в теле сказано про вулканы или про дорогу: тело говорит О ДРУГОМ.
 *
 * Поэтому сперва судится заголовок в одиночку, и лишь потом — склейка (она
 * ловит записи, где глагол жанра живёт только в теле; для однострочной записи
 * это то же самое суждение).
 *
 * Разбирать сводку построчно и заводить по строке на предмет — работа приёма
 * (`classifyMchsItems`), а не чистки: чистка вправе только снять то, что
 * сегодняшний страж не пропустил бы. Настоящая тревога, случайно оказавшаяся
 * в теле такой сводки, придёт своей записью со своим заголовком.
 */
export function rejectedGenre(
  title: string,
  description = '',
  publishedAt: Date | null = null,
): RejectedGenre | null {
  const head = title.trim();
  // 25.12 (#4625): пожелание снимается, только когда кроме него в записи
  // ничего нет. Предупреждение под заголовком-пожеланием не удаляется, а
  // получает свой заголовок (wishTitleReplacement).
  if (isWellWishPost(`${head}\n${description}`)) return 'well_wish';
  if (head !== '') {
    const byTitle = genreOf(head);
    if (byTitle) return byTitle;
    // Окончание предупреждения и прошедший прогноз судятся ЗАГОЛОВКОМ: тело
    // сводки может рядом объявлять новое (04.10, #2195).
    if (isWarningEnded(head)) return 'warning_ended';
    if (isPastForecast(head, description)) return 'past_forecast';
  }
  const whole = `${head} ${description}`.trim();
  if (whole === '') return null;
  const byWhole = genreOf(whole);
  if (byWhole) return byWhole;
  // Очерк о прошлом событии (04.10): нужна дата публикации — без неё «давно»
  // не от чего отсчитать, и вердикта нет (§4.0).
  if (publishedAt && isRetrospectivePost(whole, publishedAt)) return 'retrospective';
  return null;
}

/**
 * Новый заголовок записи, у которой он — пожелание, а в тексте есть и другое
 * (#4625). `null` — менять нечего.
 *
 * Правится, а не удаляется: пост мог уже уйти из последних записей канала, и
 * предупреждение не вернулось бы; вернувшись, оно ушло бы людям вторым пушем.
 */
export function wishTitleReplacement(title: string, description: string): string | null {
  if (!isWellWishPost(title) || isWellWishPost(`${title}\n${description}`)) return null;
  const next = titleFromText(description).slice(0, 200).trim();
  return next === '' || next === title.trim() || isWellWishPost(next) ? null : next;
}

/**
 * Новый заголовок записи, у которой он — обрывок списка или начинается с
 * вводного слова продолжения (#4942). `null` — менять нечего.
 *
 * Правило то же, что у записи (`tidyAlertTitle` в `saveEvent`): записи,
 * принятые до правки, получают тот заголовок, с которым их записали бы
 * сегодня. Без этого строки
 * «…маршруты закрыты,» и «Кроме того, лавинная опасность…» стояли бы на
 * местах до конца своего срока, а повтор того же текста новым постом лёг бы
 * второй строкой: сверка повтора идёт по заголовку (`saveEvent`).
 */
export function fragmentTitleReplacement(title: string): string | null {
  const head = title.trim();
  const next = tidyAlertTitle(head).slice(0, 200).trim();
  return next === '' || next === head ? null : next;
}

export type QueryFn = <T>(sql: string, params: unknown[]) => Promise<{ rows: T[] }>;

export interface PruneResult {
  /** Сколько живых записей просмотрено. */
  checked: number;
  removed: number;
  /** Сколько записей получили новый заголовок: предупреждение вместо пожелания (#4625), целый вместо обрывка (#4942). */
  retitled: number;
  /** Сколько точек потеряло протухший алерт из своего массива. */
  places_cleaned: number;
  by_genre: Record<RejectedGenre, number>;
}

interface AlertRow { id: string; title: string | null; description: string | null; created_at: Date | string | null }

/**
 * Убирает из хранилища то, что сегодняшний страж не пропустил бы.
 *
 * Судит через `rejectedGenre`: сперва заголовок в одиночку (его читает
 * человек в ленте), затем склейку с телом (глагол жанра не всегда в
 * заголовке). Пустое тело — не повод считать запись законной.
 */
export async function pruneRejectedGenres(query: QueryFn): Promise<PruneResult> {
  const res = await query<AlertRow>(
    `SELECT id::text, title, description, created_at
       FROM external_alerts
      WHERE (expires_at IS NULL OR expires_at > ${UTC_WALL_NOW_SQL})`,
    [],
  );

  const by_genre = emptyGenreCounts();
  const doomedIds: string[] = [];
  const doomedTitles: string[] = [];
  const renamed: Array<{ id: string; title: string }> = [];

  for (const row of res.rows) {
    const title = row.title ?? '';
    const description = row.description ?? '';
    if (`${title} ${description}`.trim() === '') continue;
    const published = row.created_at == null ? null : new Date(row.created_at);
    const genre = rejectedGenre(title, description, published && !Number.isNaN(published.getTime()) ? published : null);
    if (!genre) {
      const next = wishTitleReplacement(title, description) ?? fragmentTitleReplacement(title);
      if (next) {
        renamed.push({ id: row.id, title: next });
        // Прежняя строка уходит с мест; новую ставит пересчёт статуса того же прогона.
        doomedTitles.push(title);
      }
      continue;
    }
    by_genre[genre] += 1;
    doomedIds.push(row.id);
    if (row.title != null && row.title !== '') doomedTitles.push(row.title);
  }

  if (doomedIds.length === 0 && renamed.length === 0) {
    return { checked: res.rows.length, removed: 0, retitled: 0, places_cleaned: 0, by_genre };
  }

  if (renamed.length > 0) {
    await query(
      `UPDATE external_alerts AS e SET title = n.title
         FROM unnest($1::text[], $2::text[]) AS n(id, title)
        WHERE e.id::text = n.id`,
      [renamed.map((r) => r.id), renamed.map((r) => r.title)],
    );
  }

  // Сравнение ТЕКСТОМ, а не приведением к типу ключа — и это не мелочь стиля.
  //
  // Здесь стояло `id = ANY($1::uuid[])`. У `external_alerts` ключ —
  // `BIGSERIAL` (миграция 070), и Postgres отвечал на это
  // «operator does not exist: bigint = uuid». То есть удаление не работало
  // НИ РАЗУ с самого написания модуля: пока протухших записей не было, ветка
  // не исполнялась, а как только появилась первая — падал весь приём
  // (свидетельство приёма стиралось вместе с ним, тревога 3805 минут).
  //
  // Поэтому код больше не утверждает, какого типа ключ. Идентификаторы уже
  // пришли из SELECT выше строками; строками и сравниваем. Индекс по `id` при
  // этом не используется, но выборка выше и так читает весь живой набор
  // алертов — платить нечем.
  if (doomedIds.length > 0) {
    await query(`DELETE FROM external_alerts WHERE id::text = ANY($1::text[])`, [doomedIds]);
  }

  // Тот же текст уже разложен по точкам массивом — снять его надо и там,
  // иначе запись исчезнет из источника и останется на карточках (миграция
  // 846 напоролась ровно на это). Строка места может нести дописанную
  // опасность (#3607) — сравнение правилом alertLineIsTitle.
  let places_cleaned = 0;
  if (doomedTitles.length > 0) {
    const upd = await query<{ id: string }>(
      `UPDATE location_real_time_status
          SET active_alerts = (
            SELECT COALESCE(array_agg(a), ARRAY[]::TEXT[])
              FROM unnest(active_alerts) AS a
             WHERE NOT EXISTS (SELECT 1 FROM unnest($1::text[]) AS t WHERE ${alertLineIsTitleSql('a', 't')})
          )
        WHERE EXISTS (
          SELECT 1 FROM unnest(active_alerts) AS a, unnest($1::text[]) AS t WHERE ${alertLineIsTitleSql('a', 't')}
        )
        RETURNING id::text`,
      [doomedTitles],
    );
    places_cleaned = upd.rows.length;
  }

  return { checked: res.rows.length, removed: doomedIds.length, retitled: renamed.length, places_cleaned, by_genre };
}
