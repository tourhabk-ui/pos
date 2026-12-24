/**
 * Какие из названных туров на витрине прямо сейчас — свежим чтением базы.
 *
 * Каталог Кузьмича живёт в памяти до трёх минут (lib/kuzmich/core), и тур,
 * который за это время сняли, поставили на паузу или удалили, в нём ещё есть.
 * Кто предлагает туры по записям каталога, спрашивает витрину здесь (ревью
 * безопасности 23.12). Правило витрины одно — `publicTourSql`.
 *
 * null — база не ответила: «не знаю», а не «сняты» и не «на витрине» (§4.0).
 * Только сервер. Сторож: tests/integration/public-tour-gate.pg.test.ts.
 */
import { pool } from '@/lib/db-pool';
import { logText } from '@/lib/log/log-text';
import { publicTourSql } from '@/lib/tours/public-visibility';

export async function toursOnStorefront(tourIds: readonly string[]): Promise<ReadonlySet<string> | null> {
  const ids = [...new Set(tourIds.filter((x) => /^\d+$/.test(x)))];
  if (ids.length === 0) return new Set();
  try {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT ot.id::text AS id
         FROM operator_tours ot
        WHERE ot.id = ANY($1::bigint[])
          AND ${publicTourSql('ot')}`,
      [ids],
    );
    return new Set(rows.map((r) => String(r.id)));
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error(
      '[on-storefront] витрина не прочитана:',
      typeof code === 'string' ? `SQLSTATE=${logText(code, 10)}` : 'SQLSTATE=нет',
      logText(err instanceof Error ? err.message : err, 200),
    );
    return null;
  }
}
