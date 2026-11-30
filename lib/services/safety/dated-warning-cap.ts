/**
 * lib/services/safety/dated-warning-cap.ts
 *
 * Правило «предупреждение живёт до конца названного дня» — и к уже лежащему.
 *
 * Классификатор (`classifyMchsItem`) ставит такой срок новым постам. Но
 * строки, сохранённые до правила, держат старый: «Экстренное предупреждение
 * на 3 октября (сильный дождь)» ушло в паводок со сроком 120 часов. Тот же
 * приём, что у `pruneRejectedGenres`: правило одно (`datedWarningEnd`), крон
 * приёма каждые пять минут прогоняет им живой набор, и хранилище догоняет
 * само — без миграции, которая стала бы второй копией правила.
 *
 * Даты публикации в таблице нет — её место занимает `created_at` (строка
 * вставляется тем же прогоном, что прочёл пост). Она нужна правилу только
 * для года и для проверки «день не прошёл до публикации».
 *
 * Срок только СОКРАЩАЕТСЯ (`LEAST`): продлевать здесь нечего, продление —
 * дело повторной публикации (saveEvent).
 *
 * Второе правило срока по тексту (#3933, 01.12): закрытие дороги, названное
 * только в прошлом («Движение было закрыто в связи с …»), живёт сутки, а не
 * неделю (`roadClosureHours` в seismic-parser). Строка 28.11 стояла в ленте
 * до 5 декабря; правило на приёме её срок не тронет — тронет этот проход.
 * Судит заголовок вместе с телом: если в теле есть закрытие сегодня («участок
 * 321–435 км закрыт»), срок не сокращается.
 */

import { datedWarningEnd, DATED_WARNING_TYPES } from '@/lib/safety/dated-warning';
import type { QueryFn } from '@/lib/services/safety/alert-prune';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { isPastOnlyRoadClosure, PAST_ROAD_CLOSURE_HOURS } from '@/lib/services/safety/seismic-parser';

interface Row {
  id: string;
  alert_type: string | null;
  title: string | null;
  description: string | null;
  created_at: Date | string | null;
  expires_at: Date | string | null;
}

export interface DatedCapResult {
  checked: number;
  capped: number;
  /** Из них — закрытия дороги только в прошлом (#3933). */
  past_road_closures: number;
}

/** Конец срока строки по правилам текста; `null` — правило не применяется. */
function textEnd(row: Row): { end: Date; pastRoad: boolean } | null {
  if (!row.title || row.created_at == null) return null;
  const created = new Date(row.created_at);
  if (Number.isNaN(created.getTime())) return null;
  if (row.alert_type === 'road_closure') {
    if (!isPastOnlyRoadClosure(`${row.title}\n${row.description ?? ''}`)) return null;
    return { end: new Date(created.getTime() + PAST_ROAD_CLOSURE_HOURS * 3_600_000), pastRoad: true };
  }
  const end = datedWarningEnd(row.title, created);
  return end ? { end, pastRoad: false } : null;
}

export async function capDatedWarnings(query: QueryFn): Promise<DatedCapResult> {
  const res = await query<Row>(
    `SELECT id::text, alert_type, title, description, created_at, expires_at
       FROM external_alerts
      WHERE expires_at > ${UTC_WALL_NOW_SQL}
        AND alert_type = ANY($1::text[])`,
    [[...DATED_WARNING_TYPES, 'road_closure']],
  );

  const ids: string[] = [];
  const ends: string[] = [];
  let pastRoad = 0;
  for (const row of res.rows) {
    if (row.expires_at == null) continue;
    const t = textEnd(row);
    if (!t) continue;
    if (t.end.getTime() >= new Date(row.expires_at).getTime()) continue;
    ids.push(row.id);
    ends.push(t.end.toISOString());
    if (t.pastRoad) pastRoad += 1;
  }

  if (ids.length > 0) {
    await query(
      `UPDATE external_alerts ea
          SET expires_at = LEAST(ea.expires_at, v.end_at)
         FROM unnest($1::text[], $2::timestamp[]) AS v(id, end_at)
        WHERE ea.id::text = v.id`,
      [ids, ends],
    );
  }
  return { checked: res.rows.length, capped: ids.length, past_road_closures: pastRoad };
}
