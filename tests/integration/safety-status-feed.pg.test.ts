/**
 * `safety_status` (#2495) на настоящем PostgreSQL: даты пунктов ленты,
 * остаток вне ленты и время тревог по одному соглашению — стенное UTC.
 *
 * Юнит-сторож (`tests/unit/safety-status-feed-2495.test.ts`) отвечает на
 * строки, которые сам же и подкладывает. Разбор имён колонок, DISTINCT ON по
 * заголовку и перевод `timestamp` без пояса в ISO делает только сервер — тот
 * же урок, что 42702 в дедупе (`alert-dedup.pg.test.ts`) и 42P08 в §4.0.
 *
 * Пояс сессии базы — московский, как на проде (+03), а не UTC контейнера CI:
 * при UTC любое прочтение стенного времени совпадает, и сторож был бы слеп.
 * `created_at`/`expires_at` — `timestamp` без пояса. Ингест пишет их датой JS
 * с сервера в UTC; сравнение `expires_at > NOW()` толковало их поясом сессии,
 * и тревога уходила из ленты на три часа раньше (15.10, владелец «го»).
 * Теперь код сравнивает и пишет стенным UTC, а миграция 1269 приводит лежащие
 * строки: ручные created_at (писались NOW() в поясе сессии), срок по
 * основанию (писался в поясе сессии) и погашенное, которое по новому правилу
 * ожило бы. Сценарий здесь — переход целиком: строки «как до», миграция,
 * новая тревога ингеста после выката, повтор миграции.
 *
 * Запуск ТРЕБУЕТ базы: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db.
 * Без неё файл честно пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;

if (!PG_URL) {
  console.warn('[safety-status-feed.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

/** Своя база: запросы идут через пул приложения, а он теряет search_path (см. alert-dedup.pg). */
const TEST_DB = 'safety_status_feed_test';

function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

if (PG_URL) {
  process.env.DATABASE_URL = withDatabase(PG_URL, TEST_DB);
  process.env.DATABASE_SSL = 'false';
}

const migration = (name: string) => readFileSync(join(process.cwd(), 'migrations', name), 'utf-8');

/**
 * external_alerts — из самих миграций: CREATE TABLE из 070, колонки
 * основания из 1212 (лента читает basis_*) и дата последней сводки из 1394
 * (лента пишет «сообщение от» по ней), магнитуда из 687 (окно окраски мест
 * считается по ней) и глубина очага из 1517 (землетрясение называется с ней,
 * #3904). Остальные колонки статус не читает.
 */
function externalAlertsDdl(): string {
  const block = migration('070_safety_capacity_layer_fix.sql').match(/CREATE TABLE IF NOT EXISTS external_alerts \([\s\S]*?\);/);
  if (!block) throw new Error('в миграции 070 не найден CREATE TABLE external_alerts');
  return `${block[0]}\n${migration('1212_external_alerts_basis.sql')}\n${migration('1394_external_alerts_park_status.sql')}\n${migration('687_external_alerts_coords.sql')}\n${migration('1517_external_alerts_depth_km.sql')}`;
}

/**
 * location_real_time_status — НЕ из миграции: в 070 у неё внешний ключ на
 * legacy-таблицу agent_route_knowledge, которой здесь нет. Статус читает из
 * неё MAX(updated_at) и строки тревог мест (#3904: стоит ли землетрясение в
 * предупреждениях места); типы те же, что в 070 (`timestamp`, `text[]`).
 */
const LRTS_DDL = `CREATE TABLE IF NOT EXISTS location_real_time_status (id BIGSERIAL PRIMARY KEY, active_alerts TEXT[] DEFAULT '{}', updated_at TIMESTAMP DEFAULT NOW());
  -- База могла остаться от прерванного прогона прежней редакции файла.
  ALTER TABLE location_real_time_status ADD COLUMN IF NOT EXISTS active_alerts TEXT[] DEFAULT '{}'`;

/** _migrations — как её заводит раннер (scripts/migrate-standalone.js). */
const MIGRATIONS_DDL = 'CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())';

const UTC_WALL = '1269_external_alerts_utc_wall.sql';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Даты — относительно «сейчас»: литерал стал бы бомбой с часовым механизмом (alert-dedup.pg, 10.09). */
const at = (offsetMs: number) => new Date(Date.now() + offsetMs);

/** Стенное время UTC — так колонку заполняет ингест: «2026-10-15 01:30:00.000». */
const utcWall = (d: Date) => d.toISOString().slice(0, 23).replace('T', ' ');

interface Row {
  alert_type: string; severity: number; title: string; external_id: string; source_url: string | null;
  created: Date; expires: Date;
  /** Районы сводки (#2930); нет — NULL, как у записей до приёма зон. */
  zones?: string[];
}

// Сценарий #2495: пять тем в ленте, одна тема дважды, одно землетрясение,
// истёкшая строка. Ручные записи (manual-…) лежат «как до миграции»:
// created_at — стенное время пояса сессии, как его писал NOW().
const ROWS: Row[] = [
  { alert_type: 'weather', severity: 2, title: 'Штормовое предупреждение: ветер до 25 м/с', external_id: 'mchs/pg-2495-1', source_url: null, created: at(-6 * HOUR), expires: at(18 * HOUR), zones: ['eastern', 'avachinsky'] },
  { alert_type: 'road_closure', severity: 1, title: 'Вилючинский перевал: проезд по пропускам с 15 июля', external_id: 'manual-vilyuchinsky-pass-pg', source_url: 'https://www.ustoym.ru', created: at(-104 * DAY), expires: at(78 * DAY) },
  { alert_type: 'road_closure', severity: 1, title: 'Халактырский пляж: дорога со стороны Дальнего перекрыта', external_id: 'manual-khalaktyrsky-road-pg', source_url: null, created: at(-98 * DAY), expires: at(259 * DAY), zones: ['avachinsky'] },
  // Та же тема из другой ленты, старше ручной записи: лента берёт одну строку
  // на заголовок, эта уходит в «повторы».
  { alert_type: 'road_closure', severity: 1, title: 'Халактырский пляж: дорога со стороны Дальнего перекрыта', external_id: 't.me/pravonarul/pg-2495', source_url: null, created: at(-120 * DAY), expires: at(5 * DAY), zones: ['eastern'] },
  { alert_type: 'bear', severity: 1, title: 'Медведи у посёлка Термальный', external_id: 'mchs/pg-2495-2', source_url: null, created: at(-30 * HOUR), expires: at(42 * HOUR) },
  { alert_type: 'volcanic_eruption', severity: 1, title: 'Шивелуч: выброс пепла', external_id: 'kbgs/pg-2495-1', source_url: null, created: at(-20 * HOUR), expires: at(6 * DAY) },
  { alert_type: 'earthquake', severity: 1, title: 'Землетрясение M4.1 в 80 км от Петропавловска', external_id: 'kbgs/pg-2495-2', source_url: null, created: at(-3 * HOUR), expires: at(21 * HOUR) },
  { alert_type: 'road_closure', severity: 2, title: 'Вачкажец: проезд закрыт', external_id: 'manual-vachkazhets-pg', source_url: null, created: at(-90 * DAY), expires: at(-HOUR) },
];

/** Закрытие с основанием: срок продлён до действия приказа (road-basis-queue писал его в поясе сессии). */
const BASIS = {
  title: 'Октябрьская коса: проезд закрыт', external_id: 't.me/pravonarul/pg-basis',
  created: at(-5 * HOUR), validUntil: at(30 * HOUR),
};
/** Отозванное предупреждение: погашено через NOW() час назад — по-старому стенным временем сессии. */
const WITHDRAWN = { title: 'Росгидромет: снег — отозвано', external_id: 'meteoalert/pg-withdrawn', created: at(-10 * HOUR) };
/** Новая тревога ингеста после выката: срок через час — по старому правилу её бы уже не было. */
const LATE = { title: 'Росгидромет: ветер — до конца часа', external_id: 'mchs/pg-2495-late', created: at(-30 * 60_000), expires: at(HOUR) };

withPg('safety_status на настоящем PostgreSQL: даты, остаток и время тревог по UTC', () => {
  let pool: import('pg').Pool;
  let status: Awaited<ReturnType<typeof import('@/lib/safety/current-status').getCurrentSafetyStatus>>;
  let cs: typeof import('@/lib/safety/current-status');

  const rawCreated = async (externalId: string) =>
    (await pool.query<{ v: string }>(`SELECT created_at::text AS v FROM external_alerts WHERE external_id = $1`, [externalId])).rows[0]?.v;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const bootstrap = new Pool({ connectionString: PG_URL, max: 1 });
    const { rows } = await bootstrap.query(`SELECT 1 FROM pg_database WHERE datname = $1`, [TEST_DB]);
    if (rows.length === 0) await bootstrap.query(`CREATE DATABASE ${TEST_DB}`);
    // Пояс прода — для КАЖДОЙ новой сессии этой базы, включая пул приложения.
    await bootstrap.query(`ALTER DATABASE ${TEST_DB} SET timezone TO 'Europe/Moscow'`);
    await bootstrap.end();

    pool = new Pool({ connectionString: withDatabase(PG_URL, TEST_DB), max: 2 });
    const tz = await pool.query<{ tz: string }>(`SELECT current_setting('TimeZone') AS tz`);
    expect(tz.rows[0].tz).toBe('Europe/Moscow');
    await pool.query(externalAlertsDdl());
    await pool.query(LRTS_DDL);
    await pool.query(MIGRATIONS_DDL);
    await pool.query('TRUNCATE external_alerts, location_real_time_status, _migrations');
    await pool.query('INSERT INTO location_real_time_status (updated_at) VALUES (NOW())');

    // ── «Как до миграции» ──────────────────────────────────────────────────
    for (const r of ROWS) {
      // Ручная запись: created_at — как от NOW(), стенное время пояса сессии.
      // Ингест: стенное время UTC. Срок у обоих — стенное время UTC.
      const manual = r.external_id.startsWith('manual-');
      await pool.query(
        `INSERT INTO external_alerts (alert_type, severity, title, external_id, source_url, created_at, expires_at, affected_zones)
         VALUES ($1, $2, $3, $4, $5, ${manual ? `($6::timestamptz AT TIME ZONE current_setting('TimeZone'))` : '$6::timestamp'}, $7::timestamp, $8::text[])`,
        [r.alert_type, r.severity, r.title, r.external_id, r.source_url,
          manual ? r.created.toISOString() : utcWall(r.created), utcWall(r.expires), r.zones ?? null],
      );
    }
    // Основание продлило срок: GREATEST(expires_at, $4::timestamptz) в колонку
    // timestamp — стенное время пояса сессии.
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, created_at, expires_at,
                                    basis_title, basis_origin, basis_valid_until)
       VALUES ('road_closure', 1, $1, $2, $3::timestamp, ($4::timestamptz AT TIME ZONE current_setting('TimeZone')),
               'Приказ КГКУ «Камчатуправтодор» о закрытии', 'manual', $4::timestamptz)`,
      [BASIS.title, BASIS.external_id, utcWall(BASIS.created), BASIS.validUntil.toISOString()],
    );
    // Отозвано час назад: SET expires_at = NOW() — стенное время сессии.
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, created_at, expires_at)
       VALUES ('weather', 1, $1, $2, $3::timestamp, LOCALTIMESTAMP - INTERVAL '1 hour')`,
      [WITHDRAWN.title, WITHDRAWN.external_id, utcWall(WITHDRAWN.created)],
    );

    // ── Выкат: миграция 1269, затем новая тревога ингеста ──────────────────
    await pool.query(migration(UTC_WALL));
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, created_at, expires_at)
       VALUES ('weather', 1, $1, $2, $3::timestamp, $4::timestamp)`,
      [LATE.title, LATE.external_id, utcWall(LATE.created), utcWall(LATE.expires)],
    );

    cs = await import('@/lib/safety/current-status');
    status = await cs.getCurrentSafetyStatus();
  }, 60_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    const { Pool } = await import('pg');
    const bootstrap = new Pool({ connectionString: PG_URL, max: 1 });
    await bootstrap.query(`DROP DATABASE IF EXISTS ${TEST_DB}`).catch(() => undefined);
    await bootstrap.end().catch(() => undefined);
  });

  it('счёт, лента и разбивка — по стенному UTC: тревога со сроком через час жива, отозванное погашено', () => {
    expect(status).not.toBeNull();
    // Живые: 7 из ROWS + основание + новая тревога; истёкшая и отозванная — нет.
    expect(status!.activeCount).toBe(9);
    expect(status!.feedCount).toBe(7);
    expect(status!.feedTitles).toContain(LATE.title);
    expect(status!.feedTitles).toContain(BASIS.title);
    expect(status!.feedTitles).not.toContain(WITHDRAWN.title);
    expect(status!.feedTitles).not.toContain(ROWS[7].title);
    expect(status!.outsideFeed).toEqual({ byType: [{ type: 'earthquake', count: 1 }], repeats: 1 });
  });

  it('даты пункта — тот же момент, что у события: и у ингеста, и у ручной записи после миграции', () => {
    const iso = (d: Date) => d.toISOString();
    const when = (title: string) => status!.feedWhen![status!.feedTitles!.indexOf(title)];

    expect(when(ROWS[1].title)).toEqual({ createdAt: iso(ROWS[1].created), expiresAt: iso(ROWS[1].expires), manual: true });
    // Из двух строк Халактырского лента держит ручную — у неё свежее created_at.
    expect(when(ROWS[2].title)).toEqual({ createdAt: iso(ROWS[2].created), expiresAt: iso(ROWS[2].expires), manual: true });
    expect(when(ROWS[0].title)).toEqual({ createdAt: iso(ROWS[0].created), expiresAt: iso(ROWS[0].expires), manual: false });
    // Срок по основанию — момент действия приказа, а не на три часа позже.
    expect(when(BASIS.title)?.expiresAt).toBe(iso(BASIS.validUntil));
  });

  it('районы пункта (#2930): как в сводке, у повторов темы — объединены, без района — пусто', () => {
    const zones = (title: string) => status!.feedZones![status!.feedTitles!.indexOf(title)];
    expect(status!.feedZones).toHaveLength(status!.feedTitles!.length);
    expect(zones(ROWS[0].title)).toEqual(['avachinsky', 'eastern']);
    // Лента держит одну строку Халактырского, а районы — обеих записей темы.
    expect(zones(ROWS[2].title)).toEqual(['avachinsky', 'eastern']);
    // affected_zones NULL — «район не указан», а не «весь край».
    expect(zones(ROWS[4].title)).toEqual([]);
  });

  it('планер (#2930): штормовые и паводок — только сильные и живые, срок — момент события, id и тяжесть — числа', async () => {
    const { PLAN_OFFICIAL_ALERTS_SQL, PLAN_OFFICIAL_TYPES, officialNotesByDay } = await import('@/lib/planner/official-alerts');
    const { rows } = await pool.query(PLAN_OFFICIAL_ALERTS_SQL, [[...PLAN_OFFICIAL_TYPES]]);
    // Живые weather: ROWS[0] (severity 2) и LATE (severity 1 — не берётся); отозванное — нет.
    expect(rows.map((r) => r.title)).toEqual([ROWS[0].title]);
    expect(typeof rows[0].id).toBe('number');
    expect(rows[0].severity).toBe(2);
    expect(rows[0].expires_at).toBe(ROWS[0].expires.toISOString());
    expect(rows[0].affected_zones).toEqual(['eastern', 'avachinsky']);
    // Сегодня по Камчатке шторм действует: день в Авачинской зоне получает строку.
    const today = new Date(Date.now() + 12 * HOUR).toISOString().slice(0, 10);
    const byDay = officialNotesByDay([{ day: 1, type: 'activity', zone: 'avachinsky', title: 'День 1' }], () => today, rows);
    expect(byDay.get(1)?.[0]).toMatch(/^Официальное предупреждение \(МЧС/);
  });

  it('миграция однократна: повтор ничего не сдвигает', async () => {
    const before = await rawCreated(ROWS[1].external_id);
    await pool.query(migration(UTC_WALL));
    expect(await rawCreated(ROWS[1].external_id)).toBe(before);
  });

  it('пропущенное время по умолчанию — стенное UTC, а не пояс сессии', async () => {
    const { rows } = await pool.query<{ created: string }>(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, expires_at)
       VALUES ('info', 0, 'Проверка умолчания', 'pg-default-check', (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 hour')
       RETURNING to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created`,
    );
    expect(Math.abs(Date.parse(rows[0].created) - Date.now())).toBeLessThan(60_000);
  });

  it('ответ агенту: под пунктом — когда появился и до какого числа в ленте; остаток назван', async () => {
    const { alertDayLabel } = await import('@/lib/safety/alert-dates');
    const now = Date.now();
    const lines = cs.formatSafetyStatusForAgent(status, undefined, now).split('\n');
    const vil = lines.indexOf(`- ${ROWS[1].title}`);
    expect(vil).toBeGreaterThan(-1);
    expect(lines[vil + 1]).toBe(
      `  внесено вручную ${alertDayLabel(ROWS[1].created.toISOString(), now)}; в ленте до ${alertDayLabel(ROWS[1].expires.toISOString(), now)}`,
    );
    expect(lines).toContain('Остальные 2 — вне ленты туриста: землетрясения — 1, повторы уже названной темы — 1.');
    // Землетрясение этой сцены у мест не стоит: отдельной строки о нём нет.
    expect(status!.quakesOnPlaces).toBe(0);
    expect(lines.some((l) => l.startsWith('Землетрясений в предупреждениях мест'))).toBe(false);
    // Верхняя тревога — погодная: о глубине ни слова.
    expect(status!.topDepthKm).toBeNull();
  });

  it('главная и статус называют одни и те же первые строки; повтор объявления — одна строка (25.12)', async () => {
    const KRAI = 'На Камчатке объявлена лавинная опасность';
    const ATTENTION = 'Внимание: лавинная опасность';
    // Главная читает ещё коды вулканов: таблиц этой сцене достаточно пустых.
    await pool.query(`CREATE TABLE IF NOT EXISTS places (ark_id TEXT, name TEXT, is_visible BOOLEAN);
      CREATE TABLE IF NOT EXISTS volcano_status (place_ark_id TEXT, aviation_color_code TEXT)`);
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, created_at, expires_at)
       VALUES ('avalanche', 3, $1, 'mchs/pg-aval-1', $3::timestamp, $4::timestamp),
              ('avalanche', 3, $2, 'mchs/pg-aval-2', $3::timestamp, $5::timestamp)`,
      [KRAI, ATTENTION, utcWall(at(-HOUR)), utcWall(at(20 * HOUR)), utcWall(at(40 * HOUR))],
    );
    try {
      const { getSafetyLiveData } = await import('@/app/_home/data');
      const { SAFETY_PAGE_ALERTS_LIMIT } = await import('@/lib/home/radar-summary');
      const [st, home, full] = await Promise.all([
        cs.getCurrentSafetyStatus(), getSafetyLiveData(), getSafetyLiveData({ alertsLimit: SAFETY_PAGE_ALERTS_LIMIT }),
      ]);
      expect(home.safety.degraded).toBeUndefined();
      const homeTitles = home.safety.alerts.map((x) => x.title);
      expect(homeTitles.length).toBeGreaterThan(3);
      expect(st!.feedTitles!.slice(0, homeTitles.length)).toEqual(homeTitles);
      expect(homeTitles.filter((t) => /лавинн/.test(t))).toEqual([KRAI]);
      // Срок строки — той записи, что действует дольше.
      expect(Date.parse(home.safety.alerts[0].until!)).toBeGreaterThan(Date.now() + 30 * HOUR);
      // Полный список /safety не сокращается.
      expect(full.safety.alerts.filter((x) => /лавинн/.test(x.title))).toHaveLength(2);
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE external_id LIKE 'mchs/pg-aval-%'`);
    }
  });

  // Последним: сцена меняет записи, а проверки выше читают статус из beforeAll.
  it('запрет подходить к вулкану виден и за пределом списка заголовков (25.12)', async () => {
    const ban = 'Вулкан Мутновский: не приближаться';
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, created_at, expires_at, affected_zones)
       SELECT 'weather', 3, 'Сильное предупреждение ' || chr(1040 + n), 'mchs/pg-crowd-' || n, $1::timestamp, $2::timestamp, NULL::text[]
         FROM generate_series(1, 9) AS n
       UNION ALL SELECT 'volcanic_eruption', 1, $3, 'mchs/pg-crowd-ban', $1::timestamp, $2::timestamp, ARRAY['avachinsky']`,
      [utcWall(at(-2 * HOUR)), utcWall(at(20 * HOUR)), ban],
    );
    try {
      const crowded = await cs.getCurrentSafetyStatus();
      const titles = crowded!.feedTitles!;
      expect(titles).toHaveLength(cs.AGENT_FEED_TITLES_LIMIT + 1);
      expect(titles.at(-1)).toBe(ban);
      // Районы, срок и основание — тем же порядком, что заголовки.
      expect(crowded!.feedZones![titles.indexOf(ban)]).toEqual(['avachinsky']);
      expect(crowded!.feedWhen).toHaveLength(titles.length);
      expect(crowded!.feedBasis).toHaveLength(titles.length);
      expect(cs.formatSafetyStatusForAgent(crowded)).toContain(`- ${ban}`);
    } finally {
      await pool.query(`DELETE FROM external_alerts WHERE external_id LIKE 'mchs/pg-crowd-%'`);
    }
  });

  it('#3904: землетрясение стоит в предупреждении места — названо своей строкой с глубиной, в «вне ленты туриста» его нет', async () => {
    const QUAKE = ROWS[6];
    expect(QUAKE.alert_type).toBe('earthquake');
    const { alertLineWithQuakeDepth } = await import('@/lib/safety/quake-depth');
    const line = alertLineWithQuakeDepth(QUAKE.title, 'earthquake', 57.4);
    const ownLine = async (lines: string[]) => {
      await pool.query(`UPDATE location_real_time_status SET active_alerts = $1::text[], updated_at = NOW() WHERE active_alerts <> '{}'`, [lines]);
    };
    const count = async () => (await cs.getCurrentSafetyStatus())!.quakesOnPlaces;
    // Запись проверки умолчания (выше) в этой сцене лишняя: остаток — как в beforeAll.
    await pool.query(`DELETE FROM external_alerts WHERE external_id = 'pg-default-check'`);
    // Толчок час назад стал верхней тревогой, глубина записана; пересчёт
    // записал его месту строкой с глубиной — так её пишет safety-ingest.
    await pool.query(
      `UPDATE external_alerts SET severity = 3, depth_km = 57.4, magnitude = 4.1,
              created_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 hour' WHERE external_id = $1`,
      [QUAKE.external_id],
    );
    // Рядом у места стоит свежая погодная тревога (её строка — её заголовок):
    // в счёт землетрясений она не идёт.
    await pool.query(
      `INSERT INTO location_real_time_status (active_alerts, updated_at) VALUES ($1::text[], NOW())`,
      [[line, ROWS[0].title, LATE.title]],
    );
    const fresh = await cs.getCurrentSafetyStatus();
    expect(fresh).not.toBeNull();
    expect(fresh!.topTitle).toBe(QUAKE.title);
    expect(fresh!.topDepthKm).toBe(57.4);
    expect(fresh!.quakesOnPlaces).toBe(1);
    const lines = cs.formatSafetyStatusForAgent(fresh, undefined, Date.now()).split('\n');
    expect(lines).toContain(`Наиболее значимое: ${QUAKE.title} (earthquake), глубина очага 57 км.`);
    expect(lines).toContain('Землетрясений в предупреждениях мест сейчас: 1. В ленту края они не входят; что с конкретным местом — get_guardian_context.');
    expect(lines).toContain('Остальные 1 — вне ленты туриста: повторы уже названной темы — 1.');

    // Глубина не записана колонкой. В тексте записи её тоже нет — так и
    // сказано; текст её называет — о глубине сводка молчит, а не спорит с ним.
    const topLine = async () => {
      const st = await cs.getCurrentSafetyStatus();
      return { st: st!, line: cs.formatSafetyStatusForAgent(st, undefined, Date.now()).split('\n').find((l) => l.startsWith('Наиболее значимое:')) };
    };
    await pool.query(`UPDATE external_alerts SET depth_km = NULL, description = 'Эпицентр в 80 км от города.' WHERE external_id = $1`, [QUAKE.external_id]);
    const bare = await topLine();
    expect(bare.st.topDepthKm).toBeNull();
    expect(bare.line).toBe(`Наиболее значимое: ${QUAKE.title} (earthquake), глубина очага не записана.`);
    await pool.query(`UPDATE external_alerts SET description = 'Эпицентр в 80 км от города, на глубине 60 км.' WHERE external_id = $1`, [QUAKE.external_id]);
    const inText = await topLine();
    expect('topDepthKm' in inText.st).toBe(false);
    expect(inText.line).toBe(`Наиболее значимое: ${QUAKE.title} (earthquake).`);
    await pool.query(`UPDATE external_alerts SET depth_km = 57.4 WHERE external_id = $1`, [QUAKE.external_id]);
    expect((await topLine()).line).toBe(`Наиболее значимое: ${QUAKE.title} (earthquake), глубина очага 57 км.`);

    // Пересчёт убрал строку у места — толчок снова в остатке.
    await ownLine([ROWS[0].title]);
    const later = await cs.getCurrentSafetyStatus();
    expect(later!.quakesOnPlaces).toBe(0);
    expect(cs.formatSafetyStatusForAgent(later, undefined, Date.now()).split('\n'))
      .toContain('Остальные 2 — вне ленты туриста: землетрясения — 1, повторы уже названной темы — 1.');

    // Запись сверяется со СВОЕЙ строкой. Чужая строка с тем же началом, голый
    // заголовок и строка с другой глубиной — не её.
    await ownLine([`${QUAKE.title} и афтершоки`]);
    expect(await count()).toBe(0);
    await ownLine([QUAKE.title]);
    expect(await count()).toBe(0);
    await ownLine([alertLineWithQuakeDepth(QUAKE.title, 'earthquake', 12)]);
    expect(await count()).toBe(0);

    // Второй толчок с тем же заголовком (заголовки землетрясений не
    // уникальны), без глубины: у места стоит строка первого — считается один.
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, magnitude, created_at, expires_at)
       VALUES ('earthquake', 1, $1, 'kbgs/pg-3904-twin', 4.1, (NOW() AT TIME ZONE 'UTC') - INTERVAL '2 hours', (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day')`,
      [QUAKE.title],
    );
    await ownLine([line]);
    expect(await count()).toBe(1);
    // Стоят строки обоих — считаются оба.
    await ownLine([line, QUAKE.title]);
    expect(await count()).toBe(2);

    // Пересчёт свежий, но прошёл МЕЖДУ толчками (второй — два часа назад,
    // первый — час назад): самый новый толчок он ещё не видел, счёту верить
    // нельзя. Время пересчёта колонка хранит в поясе сессии.
    await pool.query(`UPDATE location_real_time_status SET updated_at = NOW() - INTERVAL '90 minutes'`);
    expect(await count()).toBeNull();
    await pool.query(`DELETE FROM external_alerts WHERE external_id = 'kbgs/pg-3904-twin'`);
    await ownLine([line]);
    expect(await count()).toBe(1);

    // Пересчёт мест встал: три часа и больше без него строки уже не про
    // сейчас — счёт не выдаётся.
    await pool.query(`UPDATE location_real_time_status SET updated_at = NOW() - INTERVAL '3 hours 5 minutes'`);
    expect(await count()).toBeNull();
    await pool.query(`UPDATE location_real_time_status SET updated_at = NOW()`);
    expect(await count()).toBe(1);

    // Окно окраски прошло (ML 4.1 — три часа), а строка у места осталась от
    // прошлого пересчёта: по правилу толчок места уже не красит.
    await pool.query(`UPDATE external_alerts SET created_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '3 hours 5 minutes' WHERE external_id = $1`, [QUAKE.external_id]);
    expect(await count()).toBe(0);
    // Сильный толчок красит дольше: ML 7 — двенадцать часов.
    await pool.query(`UPDATE external_alerts SET magnitude = 7.0 WHERE external_id = $1`, [QUAKE.external_id]);
    expect(await count()).toBe(1);
    // Эпицентр на суше и тревоги цунами нет — три часа при любой магнитуде
    // (слово владельца 01.12): тот же ML 7 спустя три часа места уже не красит.
    await pool.query(`UPDATE external_alerts SET lat = 53.56, lng = 158.65 WHERE external_id = $1`, [QUAKE.external_id]);
    expect(await count()).toBe(0);
    // В ленте действует тревога цунами — снова лестница по магнитуде.
    await pool.query(
      `INSERT INTO external_alerts (alert_type, severity, title, external_id, created_at, expires_at)
       VALUES ('tsunami_warning', 3, 'Угроза цунами (тест окна на суше)', 'pg-onshore-tsunami', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 day')`,
    );
    expect(await count()).toBe(1);
    await pool.query(`DELETE FROM external_alerts WHERE external_id = 'pg-onshore-tsunami'`);
    // Эпицентр в Авачинском заливе — лестница: ML 7 красит двенадцать часов.
    await pool.query(`UPDATE external_alerts SET lat = 52.9, lng = 158.85 WHERE external_id = $1`, [QUAKE.external_id]);
    expect(await count()).toBe(1);

    // Запись о толчке истекла, а строка у места ещё стоит: считаются только действующие.
    await pool.query(`UPDATE external_alerts SET expires_at = (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 second' WHERE external_id = $1`, [QUAKE.external_id]);
    expect(await count()).toBe(0);
  });
});
