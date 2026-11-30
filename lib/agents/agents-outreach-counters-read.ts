/**
 * Чтение счётчиков из БД. Отдельный модуль, чтобы клиент панели
 * мог импортировать форматтеры из agents-outreach-counters.ts
 * без попадания db-pool в бандл («Can't resolve 'dns'»).
 */
import { pool } from '@/lib/db-pool';
import {
  COUNTERS_SQL,
  joinCounters,
  splitCounterRows,
  type AgentCounterRow,
  type RawCounterRow,
} from '@/lib/agents/agents-outreach-counters';

export async function readAgentsOutreachCounters(): Promise<AgentCounterRow[]> {
  const { rows } = await pool.query<RawCounterRow>(COUNTERS_SQL);
  const { runs, delivered } = splitCounterRows(rows);
  return joinCounters(runs, delivered);
}
