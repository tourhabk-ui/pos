/**
 * lib/mcp/tour-risk.ts — опасность дня у заявки на тур (#5111).
 *
 * Черновик живёт до часа, и за этот час KVERT может поднять код вулкана, а
 * МЧС — объявить лавинную опасность. Поэтому проверка стоит дважды: при
 * черновике (агент слышит её словами) и когда человек нажал «Отправить». Есть
 * опасность — заявка уходит только после отдельной отметки человека под этим
 * самым текстом; новая опасность требует новой отметки.
 *
 * Заявку это не запрещает: тур бывает через месяцы, а состоится ли выезд,
 * решает оператор. Запрещает только закрытие парка (lib/mcp/booking-park-note).
 *
 * Места тура — записанные связи: главное место и точки пути его маршрута.
 * Вулкан — само место или записанный за ним (`place_volcano_links`), коды — те
 * же, что у стража (`volcano_status`). Лавины — действующее на дату объявление
 * из сводки места: к каким местам оно относится, решил её пересчёт. Связей у
 * тура нет — судить не из чего, опасности не называются.
 */
import { pool } from '@/lib/db-pool';
import { isoUtcSql, UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';
import { kraiAvalancheKey } from '@/lib/safety/feed-filter';
import { decodeAlertText } from '@/lib/safety/alert-text';
import { kamchatkaStamp } from '@/lib/safety/place-day-status';

export interface TourRisk {
  /** Под чем стоит отметка человека: другой код или другое объявление — другой ключ. */
  key: string;
  text: string;
}

/** Что человек уже отметил на /confirm и что нашла проверка при отправке. */
export interface RiskGate {
  ack: readonly string[];
  found?: TourRisk[];
}

/** Отказы, после которых заявка ждёт дальше: до записи ни одной части дело не дошло. */
export const RISK_UNCONFIRMED_CODE = 'risk_unconfirmed';
export const RISK_UNREAD_CODE = 'risk_unread';

export const TOUR_RISK_SQL = `WITH tp AS (
    SELECT ot.main_place_id::text AS id FROM operator_tours ot WHERE ot.id = $1 AND ot.main_place_id IS NOT NULL
    UNION
    SELECT rw.place_id::text FROM operator_tours ot
      JOIN route_waypoints rw ON rw.route_id::text = ot.route_id::text AND rw.link_kind = 'waypoint'
     WHERE ot.id = $1
  )
  SELECT 'volcano' AS kind, pl.name AS title, vs.aviation_color_code AS code, ${isoUtcSql('vs.observed_at')} AS at
    FROM places pl JOIN volcano_status vs ON vs.place_ark_id = pl.ark_id
   WHERE pl.merged_into_id IS NULL AND vs.aviation_color_code IN ('orange', 'red')
     AND ((pl.location_type = 'volcano' AND pl.id::text IN (SELECT id FROM tp))
          OR pl.id::text IN (SELECT l.volcano_place_id::text FROM place_volcano_links l WHERE l.place_id::text IN (SELECT id FROM tp)))
  UNION
  SELECT 'avalanche', ea.title, NULL, NULL
    FROM external_alerts ea
   WHERE ea.alert_type = 'avalanche'
     AND (ea.expires_at IS NULL OR (ea.expires_at > ${UTC_WALL_NOW_SQL}
          AND (ea.expires_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kamchatka')::date >= $2::date))
     AND EXISTS (
       SELECT 1 FROM places pl
         JOIN location_real_time_status rs ON rs.agent_route_id = pl.ark_id
        CROSS JOIN LATERAL unnest(rs.active_alerts) AS l(line)
        WHERE pl.id::text IN (SELECT id FROM tp) AND (l.line = ea.title OR starts_with(l.line, ea.title || ': ')))
   ORDER BY 1 DESC, 2`;

const ACC_WORD: Record<string, string> = { orange: 'оранжевый', red: 'красный' };

/** Опасности тура на дату. Отказ базы — исключение: «не прочиталось» не равно «спокойно» (§4.0). */
export async function loadTourRisks(tourId: number, date: string): Promise<TourRisk[]> {
  const { rows } = await pool.query<{ kind: string; title: string; code: string | null; at: string | null }>(TOUR_RISK_SQL, [tourId, date]);
  const risks = new Map<string, TourRisk>();
  for (const r of rows) {
    if (r.kind === 'volcano' && r.code && ACC_WORD[r.code]) {
      const key = `kvert:${r.title}:${r.code}`;
      const when = r.at ? ` (наблюдение ${kamchatkaStamp(r.at)} по Камчатке)` : ' (время наблюдения не записано)';
      risks.set(key, { key, text: `${r.title}: ${ACC_WORD[r.code]} код KVERT${when}.` });
    } else if (r.kind === 'avalanche') {
      // Одно объявление разными словами — один ключ, как в сводке места (#5108).
      const title = decodeAlertText(r.title).trim();
      const key = `avalanche:${kraiAvalancheKey(title) ?? title}`.slice(0, 300);
      if (!risks.has(key)) risks.set(key, { key, text: `${title}${/[.!?]$/.test(title) ? '' : '.'}` });
    }
  }
  return [...risks.values()];
}

/** Для агента в ответе с черновиком. */
export function tourRiskNote(risks: readonly TourRisk[]): string {
  if (risks.length === 0) return '';
  return ` Опасность сегодня у мест тура: ${risks.map((r) => r.text).join(' ')} Скажите об этом человеку: `
    + 'перед отправкой он отметит на странице, что прочитал. Состоится ли выезд, решает оператор.';
}

export const TOUR_RISK_UNREAD_NOTE = ' Коды вулканов и лавинные предупреждения у мест тура прочитать не удалось — не говорите человеку, что их нет.';
