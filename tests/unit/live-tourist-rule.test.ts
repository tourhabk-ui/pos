/**
 * Запрет: новый отчёт о людях не заводит своё правило «кто человек» (#4944).
 *
 * Людей считает `LIVE_TOURIST` из lib/analytics/suspected-bot поверх
 * `suspectedCte`: не бот, не свой заход, не подозрение на автоматику. До 01.01
 * Пульс и сводка суток брали только `is_bot = FALSE AND is_self = FALSE`, а
 * дайджест — ещё и подозрение, и одна неделя «людей» давала три числа.
 * Что считают Пульс, сводка, дайджест, журнал и страница воронки на деле,
 * судит tests/integration/live-tourist-rule.pg.test.ts на настоящей базе.
 *
 * Здесь — только запрет, поэтому регулярка по исходнику уместна (§4, решение
 * 13.10). Файлы, где прежний фильтр ещё живёт, перечислены с причиной. Список
 * ЗАМОРОЖЕН: он может только сокращаться, как реестр схемы (schema-coverage).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..');

/** Прежний фильтр людей: бот и свой заход без подозрения на автоматику. */
const ADHOC = /is_bot\s*=\s*FALSE\s+AND\s+(?:[a-z]+\.)?is_self\s*=\s*FALSE|const\s+HUMAN\s*=\s*['"`]is_bot/i;

/**
 * Где прежний фильтр ещё стоит, и почему. Переведённый на LIVE_TOURIST файл
 * удаляется отсюда (тест скажет, если забыть).
 */
const KNOWN_ADHOC: Record<string, string> = {
  'app/api/admin/analytics/traffic/route.ts':
    'страница трафика: тринадцать срезов поведения за 30 дней, перевод — отдельной правкой (#4944, остаток)',
  'app/api/cron/page-visits-census/route.ts': 'перепись посещений для пробы прода',
  'app/api/cron/route-popularity/route.ts': 'популярность маршрутов по просмотрам',
  'app/api/cron/stay-demand-census/route.ts': 'спрос на жильё: просмотры списка и карточек',
  'lib/agents/evo/growth-agent.ts': 'агент роста: недельный объём просмотров',
  'lib/analytics/funnel-window.ts': 'воронка по дням (funnelByDay): окна суток массивом, CTE признака — отдельной правкой',
  'lib/analytics/visit-sources.ts': 'источники визитов — переводится в #4948',
  // Строки 181 и 186 — таблица client_errors, а не page_views: там свой is_bot.
  'lib/agents/pulse/pulse.ts': 'ошибки браузера людей (client_errors), не просмотры',
};

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
}

function offenders(): string[] {
  const files: string[] = [];
  for (const top of ['app', 'lib']) walk(join(ROOT, top), files);
  return files
    .filter((f) => {
      const src = readFileSync(f, 'utf8');
      return ADHOC.test(src) && /page_views|client_errors/.test(src);
    })
    .map((f) => relative(ROOT, f).split('\\').join('/'))
    .sort();
}

describe('правило «живой турист» — одно', () => {
  const found = offenders();

  it('новых отчётов с прежним фильтром людей нет', () => {
    const fresh = found.filter((f) => !(f in KNOWN_ADHOC));
    expect(fresh, 'считайте людей через LIVE_TOURIST и suspectedCte из lib/analytics/suspected-bot').toEqual([]);
  });

  it('список исключений только сокращается: переведённый файл из него удалён', () => {
    const stale = Object.keys(KNOWN_ADHOC).filter((f) => !found.includes(f));
    expect(stale, 'файл больше не держит прежний фильтр — уберите его из KNOWN_ADHOC').toEqual([]);
  });

  it('сводка суток, Пульс и дайджест в исключения не возвращаются', () => {
    for (const f of ['lib/analytics/day-summary.ts', 'app/api/cron/digest/route.ts', 'lib/analytics/suspected-bot.ts']) {
      expect(KNOWN_ADHOC[f], f).toBeUndefined();
      expect(found, f).not.toContain(f);
    }
  });

  it('запрет ловит прежний фильтр', () => {
    expect(ADHOC.test("WHERE is_bot = FALSE AND is_self = FALSE")).toBe(true);
    expect(ADHOC.test("pv.is_bot = FALSE AND pv.is_self = FALSE")).toBe(true);
    expect(ADHOC.test("const HUMAN = 'is_bot = FALSE AND is_self = FALSE'")).toBe(true);
    expect(ADHOC.test('WHERE ${LIVE_TOURIST}')).toBe(false);
  });
});
