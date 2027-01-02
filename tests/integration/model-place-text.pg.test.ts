/**
 * Модель не пишет тексты мест, а уже написанное ею снято с карточек — слово
 * владельца 22.10: «отключи агента выдумывающкюего описание мест такую пургу
 * придумал», затем «1 да» на «снять с карточек описания, которые уже написала
 * модель». На настоящем PostgreSQL.
 *
 * Здесь судится то, что решает сервер, а мок ответил бы на любой SQL:
 *  - очередь Editor (одна на прод и раннер: editor-job отдаёт её раннеру,
 *    editor-result по ней же сверяет присланный id) идёт через VIEW
 *    agent_route_knowledge: из места и маршрута без описания встаёт только
 *    маршрут (выключатель — lib/places/model-place-text.ts);
 *  - миграция 1309 снимает ровно те описания, что карточка подписывает
 *    «написала модель» (`descriptionWrittenByModel`): её SQL не копия
 *    правила, а сверяется с ним здесь на каждом случае, и повтор ничего не
 *    меняет.
 *
 * Своя база `model_place_text_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';
import { PASSPORT_DESCRIPTION_SQL, PASSPORT_NEEDS_IMPORT_SQL } from '@/lib/import/passport-fields';
import { descriptionWrittenByModel } from '@/lib/places/description-by-model';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[model-place-text.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'model_place_text_test';
const MIGRATION_1309 = readFileSync(join(process.cwd(), 'migrations/1309_place_model_descriptions_withdrawn.sql'), 'utf-8');

const MIGRATION_1606 = readFileSync(join(process.cwd(), 'migrations/1606_passport_route_descriptions.sql'), 'utf-8');
const MIGRATION_1622 = readFileSync(join(process.cwd(), 'migrations/1622_volcano_route_texts_20.sql'), 'utf-8');
const MIGRATION_1609 = readFileSync(join(process.cwd(), 'migrations/1609_empty_route_descriptions_withdrawn.sql'), 'utf-8');
const MIGRATION_1612 = readFileSync(join(process.cwd(), 'migrations/1612_passport_facts_14_routes.sql'), 'utf-8');
const MIGRATION_1613 = readFileSync(join(process.cwd(), 'migrations/1613_route_seasons_import_code_20.sql'), 'utf-8');
const MIGRATION_1614 = readFileSync(join(process.cwd(), 'migrations/1614_viluchinsky_ascent_hard.sql'), 'utf-8');
const MIGRATION_1615 = readFileSync(join(process.cwd(), 'migrations/1615_sopka_pionerskaya_esso.sql'), 'utf-8');
const MIGRATION_1616 = readFileSync(join(process.cwd(), 'migrations/1616_esso_two_routes_zone.sql'), 'utf-8');
const MIGRATION_1617 = readFileSync(join(process.cwd(), 'migrations/1617_cheremshanka_one_card.sql'), 'utf-8');
const MIGRATION_1618 = readFileSync(join(process.cwd(), 'migrations/1618_esso_tupikin_zamok_one_card.sql'), 'utf-8');
const MIGRATION_1619 = readFileSync(join(process.cwd(), 'migrations/1619_umbrella_park_nine_routes.sql'), 'utf-8');
const MIGRATION_1621 = readFileSync(join(process.cwd(), 'migrations/1621_park_routes_sinegore_dajki.sql'), 'utf-8');
const MIGRATION_1623 = readFileSync(join(process.cwd(), 'migrations/1623_five_volcano_routes_no_easy.sql'), 'utf-8');
const MIGRATION_1624 = readFileSync(join(process.cwd(), 'migrations/1624_uzon_geysers_tolbachik_passports.sql'), 'utf-8');
const MIGRATION_1625 = readFileSync(join(process.cwd(), 'migrations/1625_karymskoe_lake_short_line.sql'), 'utf-8');
const MIGRATION_1627 = readFileSync(join(process.cwd(), 'migrations/1627_foreign_lines_and_six_place_points.sql'), 'utf-8');
const MIGRATION_1630 = readFileSync(join(process.cwd(), 'migrations/1630_five_route_texts_sourced.sql'), 'utf-8');
const MIGRATION_1631 = readFileSync(join(process.cwd(), 'migrations/1631_route_texts_springs_lakes_islands.sql'), 'utf-8');
const MIGRATION_1633 = readFileSync(join(process.cwd(), 'migrations/1633_route_texts_passports_volcanoes_parks.sql'), 'utf-8');
const MIGRATION_1635 = readFileSync(join(process.cwd(), 'migrations/1635_last_route_texts_sourced_or_withdrawn.sql'), 'utf-8');
const MIGRATION_1639 = readFileSync(join(process.cwd(), 'migrations/1639_route_places_out_of_reach.sql'), 'utf-8');
const MIGRATION_1641 = readFileSync(join(process.cwd(), 'migrations/1641_route_twins_one_card.sql'), 'utf-8');
const MIGRATION_1643 = readFileSync(join(process.cwd(), 'migrations/1643_routes_named_by_path_drankinskie_point.sql'), 'utf-8');
const MIGRATION_1646 = readFileSync(join(process.cwd(), 'migrations/1646_place_texts_kamchatka_sources_2.sql'), 'utf-8');
const MIGRATION_1651 = readFileSync(join(process.cwd(), 'migrations/1651_two_route_texts_waterfall_narzany.sql'), 'utf-8');
const MIGRATION_1652 = readFileSync(join(process.cwd(), 'migrations/1652_seven_route_texts_by_passports.sql'), 'utf-8');
const MIGRATION_1648 = readFileSync(join(process.cwd(), 'migrations/1648_empty_places_texts_names_twins.sql'), 'utf-8');
const MIGRATION_1645 = readFileSync(join(process.cwd(), 'migrations/1645_place_texts_kamchatka_sources.sql'), 'utf-8');
const MIGRATION_1637 = readFileSync(join(process.cwd(), 'migrations/1637_route_lines_not_to_goal.sql'), 'utf-8');
const MIGRATION_1675 = readFileSync(join(process.cwd(), 'migrations/1675_mountain_heights_from_card_texts.sql'), 'utf-8');
const MIGRATION_1620 = readFileSync(join(process.cwd(), 'migrations/1620_passport_mchs_flag_three_routes.sql'), 'utf-8');

withPg('модель не пишет тексты мест (слово владельца 22.10)', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 2 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';
    await pool.query('TRUNCATE places, kamchatka_routes, description_provenance, editor_no_write CASCADE');
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await appPool.end();
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB);
  });

  async function place(name: string, description: string | null, withdrawn: string | null = null): Promise<string> {
    const r = await pool.query<{ ark_id: string }>(
      `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type, description, description_withdrawn)
       VALUES (gen_random_uuid()::text, gen_random_uuid(), $1::text, $1::text, 53.1, 158.4, TRUE, 'lake', $2, $3)
       RETURNING ark_id::text`,
      [name, description, withdrawn],
    );
    return r.rows[0].ark_id;
  }

  /** Запись журнала происхождения; minutesAgo задаёт порядок записей. */
  async function wrote(ark: string, by: string, chars: number, minutesAgo: number): Promise<void> {
    await pool.query(
      `INSERT INTO description_provenance (entity_id, entity_kind, written_by, chars, written_at)
       VALUES ($1::uuid, 'place', $2, $3, NOW() - make_interval(mins => $4))`,
      [ark, by, chars, minutesAgo],
    );
  }

  /** Тексты мест из миграции — и правила к ним: без впечатлений, цен и показаний к лечению, источник назван. */
async function placeTextsOf(sql: string, count: number): Promise<{ slug: string; txt: string; src: string[] }[]> {
  const { descriptionVoice } = await import('@/lib/places/description-voice');
  const texts = [...sql.matchAll(/^  \('([a-z0-9-]+)',\n\s+'((?:[^']|'')*)',\n\s+'((?:[^']|'')*)'::jsonb\)/gm)]
    .map(([, slug, txt, src]) => ({ slug: slug!, txt: txt!, src: JSON.parse(src!) as string[] }));
  expect(new Set(texts.map((t) => t.slug)).size).toBe(count);
  expect(texts).toHaveLength(count);
  for (const t of texts) {
    expect(descriptionVoice(t.txt).voice, t.slug).toBe('plain');
    expect(t.txt, t.slug).not.toMatch(/₽|рублей|Показания|лечит|целебн|\[\d+\]|\*\*/);
    expect(t.src[0], t.slug).toMatch(/^https:\/\/(www\.(topkam|kamchatsky-krai|vulcanikamchatki)|visitkamchatka)\.ru\//);
  }
  return texts;
}

describe('очередь Editor', () => {
    let placeArk = '';
    let routeArk = '';

    beforeAll(async () => {
      placeArk = await place('Озеро без описания', null);
      const r = await pool.query<{ ark: string }>(
        `INSERT INTO kamchatka_routes (category, title, is_visible, description)
         VALUES ('trekking', 'Тропа без описания', TRUE, NULL)
         RETURNING COALESCE(ark_id, id)::text AS ark`,
      );
      routeArk = r.rows[0].ark;
    });

    it('оба пустых видны в VIEW — сцена честная', async () => {
      const { rows } = await pool.query<{ kind: string }>(
        `SELECT kind FROM agent_route_knowledge WHERE id::text = ANY($1::text[])`,
        [[placeArk, routeArk]],
      );
      expect(rows.map((r) => r.kind).sort()).toEqual(['place', 'route']);
    });

    it('берёт маршрут и не берёт место', async () => {
      const { findRoutesNeedingDescription } = await import('@/lib/agents/editor');
      const queue = await findRoutesNeedingDescription();
      const ids = queue.map((r) => String(r.id));
      expect(ids).toContain(routeArk);
      expect(ids).not.toContain(placeArk);
      expect(queue.every((r) => r.kind !== 'place')).toBe(true);
    });
  });

  // Короткое описание Editor переписывает, только если это его собственный
  // текст (23.10, владелец: «Editor много выдумал его ужесточить»). Чужой
  // короткий текст — из паспорта, миграции, от человека — ответ, а не
  // недоработка: дописать его можно только выдумкой.
  describe('очередь Editor: короткое — только своё', () => {
    const SHORT = 'Тропа к озеру, протяжённость 6 километров, сезон — лето.';
    const ids: Record<string, string> = {};

    async function shortRoute(title: string, daysAgo: number): Promise<string> {
      const r = await pool.query<{ ark: string }>(
        `INSERT INTO kamchatka_routes (category, title, is_visible, description, updated_at)
         VALUES ('trekking', $1::text, TRUE, $2::text, NOW() - make_interval(days => $3))
         RETURNING COALESCE(ark_id, id)::text AS ark`,
        [title, SHORT, daysAgo],
      );
      return r.rows[0].ark;
    }

    async function routeWrote(ark: string, by: string, chars: number, minutesAgo: number): Promise<void> {
      await pool.query(
        `INSERT INTO description_provenance (entity_id, entity_kind, written_by, chars, written_at)
         VALUES ($1::uuid, 'route', $2, $3, NOW() - make_interval(mins => $4))`,
        [ark, by, chars, minutesAgo],
      );
    }

    beforeAll(async () => {
      ids.ownProd = await shortRoute('Свой текст Editor', 30);
      await routeWrote(ids.ownProd, 'editor-ai', SHORT.length, 5);
      ids.ownRunner = await shortRoute('Свой текст раннера', 30);
      await routeWrote(ids.ownRunner, 'editor-ai-runner:some-model', SHORT.length, 5);
      ids.noJournal = await shortRoute('Текст из миграции', 30);
      ids.edited = await shortRoute('Текст модели, правленный человеком', 30);
      await routeWrote(ids.edited, 'editor-ai', SHORT.length + 12, 5);
      ids.human = await shortRoute('Текст администратора', 30);
      await routeWrote(ids.human, 'admin:1', SHORT.length, 5);
      ids.owner = await shortRoute('Решение владельца после модели', 30);
      await routeWrote(ids.owner, 'editor-ai', SHORT.length, 30);
      await routeWrote(ids.owner, 'owner-decision', SHORT.length, 5);
      ids.fresh = await shortRoute('Свой текст, ещё не отдохнул', 1);
      await routeWrote(ids.fresh, 'editor-ai', SHORT.length, 5);
    });

    it('сцена честная: все короткие маршруты видны в VIEW с переданной датой', async () => {
      const { rows } = await pool.query<{ id: string; old: boolean }>(
        `SELECT id::text, updated_at < NOW() - INTERVAL '7 days' AS old
           FROM agent_route_knowledge WHERE id::text = ANY($1::text[])`,
        [Object.values(ids)],
      );
      expect(rows).toHaveLength(Object.keys(ids).length);
      expect(rows.find((r) => r.id === ids.fresh)?.old).toBe(false);
      expect(rows.find((r) => r.id === ids.ownProd)?.old).toBe(true);
    });

    it('отбор по присланным id — только из очереди и только эти', async () => {
      const { findRoutesNeedingDescription } = await import('@/lib/agents/editor');
      const got = (await findRoutesNeedingDescription([ids.ownProd, ids.human])).map((r) => String(r.id));
      expect(got).toEqual([ids.ownProd]);
      expect(await findRoutesNeedingDescription([])).toEqual([]);
    });

    it('берёт только собственный отдохнувший текст модели', async () => {
      const { findRoutesNeedingDescription } = await import('@/lib/agents/editor');
      const queue = new Set((await findRoutesNeedingDescription()).map((r) => String(r.id)));
      expect(queue.has(ids.ownProd)).toBe(true);
      expect(queue.has(ids.ownRunner)).toBe(true);
      for (const key of ['noJournal', 'edited', 'human', 'owner', 'fresh']) {
        expect({ key, inQueue: queue.has(ids[key]) }).toEqual({ key, inQueue: false });
      }
    });
  });

  // «НЕТ» модели и отказ проверки правды строку не меняют; без отметки она
  // возвращалась бы на каждом прогоне (ревью 23.10, миграция 1322).
  describe('очередь Editor: не описал — отдыхает', () => {
    const rest: Record<string, string> = {};

    async function emptyRoute(title: string): Promise<string> {
      const r = await pool.query<{ ark: string }>(
        `INSERT INTO kamchatka_routes (category, title, is_visible, description)
         VALUES ('trekking', $1::text, TRUE, NULL)
         RETURNING COALESCE(ark_id, id)::text AS ark`,
        [title],
      );
      return r.rows[0].ark;
    }

    beforeAll(async () => {
      rest.declinedNow = await emptyRoute('Отказ сегодня');
      rest.declinedOld = await emptyRoute('Отказ неделю назад');
      rest.rejectedByRunner = await emptyRoute('Раннер: выдумка');
      rest.declinedByRunner = await emptyRoute('Раннер: НЕТ');
      const { recordEditorNoWrite } = await import('@/lib/agents/editor');
      await recordEditorNoWrite({ id: rest.declinedNow, kind: 'route' }, 'declined', 'модель: нечего написать', 'editor-ai', 2);
      await recordEditorNoWrite({ id: rest.declinedOld, kind: 'route' }, 'declined', 'модель: нечего написать', 'editor-ai', 2);
      await pool.query(
        `UPDATE editor_no_write SET attempted_at = NOW() - INTERVAL '8 days' WHERE entity_id = $1::uuid`,
        [rest.declinedOld],
      );
    });

    it('свежий отказ не берётся, отказ старше недели — берётся снова', async () => {
      const { findRoutesNeedingDescription } = await import('@/lib/agents/editor');
      const queue = new Set((await findRoutesNeedingDescription()).map((r) => String(r.id)));
      expect(queue.has(rest.declinedNow)).toBe(false);
      expect(queue.has(rest.declinedOld)).toBe(true);
    });

    it('повторная отметка обновляет одну строку, а не копит историю', async () => {
      const { recordEditorNoWrite } = await import('@/lib/agents/editor');
      await recordEditorNoWrite({ id: rest.declinedNow, kind: 'route' }, 'truth_rejected', 'слова не из источника', 'editor-ai', 3);
      const { rows } = await pool.query<{ n: string; outcome: string }>(
        `SELECT COUNT(*)::text AS n, MAX(outcome) AS outcome FROM editor_no_write WHERE entity_id = $1::uuid`,
        [rest.declinedNow],
      );
      expect(rows[0]).toEqual({ n: '1', outcome: 'truth_rejected' });
    });

    it('приёмник раннера ставит на отдых «НЕТ» и текст, отвергнутый проверкой правды', async () => {
      process.env.CRON_SECRET = 'test-cron-secret';
      const { NextRequest } = await import('next/server');
      const { POST } = await import('@/app/api/cron/editor-result/route');
      const res = await POST(new NextRequest('http://localhost/api/cron/editor-result', {
        method: 'POST',
        headers: { authorization: 'Bearer test-cron-secret', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'test-model',
          items: [{
            id: rest.rejectedByRunner,
            description: 'Тропа идёт через березняк, с перевала открываются красивые виды на долину и озёра.',
          }],
          declined: [rest.declinedByRunner],
        }),
      }));
      expect(res.status).toBe(200);
      const body = await res.json() as { written: number; rejected: Array<{ id: string; reason: string }>; declined_noted: number };
      expect(body.written).toBe(0);
      expect(body.rejected.map((r) => r.id)).toEqual([rest.rejectedByRunner]);
      expect(body.rejected[0].reason).toContain('проверка правды');
      expect(body.declined_noted).toBe(1);

      const { rows } = await pool.query<{ entity_id: string; outcome: string; attempted_by: string }>(
        `SELECT entity_id::text, outcome, attempted_by FROM editor_no_write
          WHERE entity_id = ANY($1::uuid[]) ORDER BY outcome`,
        [[rest.rejectedByRunner, rest.declinedByRunner]],
      );
      expect(rows).toEqual([
        { entity_id: rest.declinedByRunner, outcome: 'declined', attempted_by: 'editor-ai-runner:test-model' },
        { entity_id: rest.rejectedByRunner, outcome: 'truth_rejected', attempted_by: 'editor-ai-runner:test-model' },
      ]);

      const { findRoutesNeedingDescription } = await import('@/lib/agents/editor');
      const queue = new Set((await findRoutesNeedingDescription()).map((r) => String(r.id)));
      expect(queue.has(rest.rejectedByRunner)).toBe(false);
      expect(queue.has(rest.declinedByRunner)).toBe(false);
    });
  });

  describe('миграция 1309 — правилом карточки «написала модель»', () => {
    const TEXT = 'Озеро в кальдере, вода холодная круглый год, берег каменистый.';
    const EDITED = `${TEXT} Правлено человеком.`;
    interface Case { name: string; ark: string; before: string | null; last: { by: string | null; chars: number | null } | null; archived?: string }
    const cases: Case[] = [];

    beforeAll(async () => {
      const add = async (name: string, description: string, writes: Array<[string, number, number]>, archived: string | null = null) => {
        const ark = await place(name, description, archived);
        for (const [by, chars, ago] of writes) await wrote(ark, by, chars, ago);
        const last = writes.length ? [...writes].sort((a, b) => a[2] - b[2])[0] : null;
        cases.push({ name, ark, before: description, last: last ? { by: last[0], chars: last[1] } : null, archived: archived ?? undefined });
      };
      await add('Editor на проде', TEXT, [['editor-ai', TEXT.length, 5]]);
      await add('Editor на раннере', TEXT, [['editor-ai-runner:some-model', TEXT.length, 5]]);
      await add('enrich-places', TEXT, [['enrich-places-ai', TEXT.length, 5]]);
      await add('enrich-routes по названию', TEXT, [['enrich-routes-ai', TEXT.length, 5]]);
      await add('модель, потом правил человек', EDITED, [['enrich-routes-ai', TEXT.length, 5]]);
      await add('модель, потом решение владельца', TEXT, [['editor-ai', TEXT.length, 30], ['owner-decision', TEXT.length, 5]]);
      await add('решение владельца, потом модель', TEXT, [['owner-decision', TEXT.length, 30], ['editor-ai', TEXT.length, 5]]);
      await add('без журнала', TEXT, []);
      await add('архив уже занят дневником', TEXT, [['editor-ai', TEXT.length, 5]], 'Я поднялся сюда вчера.');
      await pool.query(MIGRATION_1309);
    });

    async function row(ark: string) {
      const r = await pool.query<{ description: string | null; withdrawn: string | null; reason: string | null }>(
        `SELECT description, description_withdrawn AS withdrawn, description_withdrawn_reason AS reason
           FROM places WHERE ark_id = $1::uuid`,
        [ark],
      );
      return r.rows[0];
    }

    it('снимает ровно то, что правило карточки называет «написала модель»', async () => {
      const verdicts: Array<[string, boolean, boolean]> = [];
      for (const c of cases) {
        const byModel = !c.archived && descriptionWrittenByModel(c.last, c.before?.length ?? null);
        const r = await row(c.ark);
        verdicts.push([c.name, byModel, r.description === null]);
      }
      // Сцена не пустая с обеих сторон: и снятые, и оставленные есть.
      expect(verdicts.filter(([, byModel]) => byModel).map(([n]) => n)).toEqual([
        'Editor на проде', 'Editor на раннере', 'enrich-places', 'enrich-routes по названию', 'решение владельца, потом модель',
      ]);
      for (const [name, byModel, removed] of verdicts) expect({ name, removed }).toEqual({ name, removed: byModel });
    });

    it('снятое лежит в архиве с причиной — вернуть можно', async () => {
      const r = await row(cases[0].ark);
      expect(r).toMatchObject({ description: null, withdrawn: TEXT });
      expect(r.reason).toContain('22.10');
    });

    it('архив, занятый раньше, не затирается', async () => {
      const r = await row(cases.find((c) => c.archived)!.ark);
      expect(r).toMatchObject({ description: TEXT, withdrawn: 'Я поднялся сюда вчера.' });
    });

    it('повтор миграции ничего не меняет', async () => {
      const before = await pool.query(`SELECT ark_id, description, description_withdrawn, description_withdrawn_at FROM places ORDER BY ark_id`);
      await pool.query(MIGRATION_1309);
      const after = await pool.query(`SELECT ark_id, description, description_withdrawn, description_withdrawn_at FROM places ORDER BY ark_id`);
      expect(after.rows).toEqual(before.rows);
    });
  });

  describe('описание маршрута из паспорта (28.12)', () => {
    async function route(slug: string, title: string, description: string | null, o: { park?: string; withdrawn?: string } = {}): Promise<string> {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (id, category, title, description, description_withdrawn, park_name, metadata)
         VALUES (gen_random_uuid(), 'trekking', $1, $2, $3, $4, '{}') RETURNING id::text`,
        [title, description, o.withdrawn ?? null, o.park ?? null],
      );
      await pool.query(`UPDATE kamchatka_routes SET slug = $2 WHERE id::text = $1`, [r.rows[0].id, slug]);
      return r.rows[0].id;
    }

    it('импорт PDF пишет описание только туда, где текста нет и не было', async () => {
      const cases: Array<[string | null, string | undefined, string | null]> = [
        [null, undefined, 'из PDF'], ['', undefined, 'из PDF'],
        ['Короткий текст.', undefined, 'Короткий текст.'], [null, 'снятый текст', null],
      ];
      for (const [i, [was, withdrawn, expected]] of cases.entries()) {
        const id = await route(`pdf-${i}`, `Импорт ${i}`, was, { withdrawn });
        await pool.query(`UPDATE kamchatka_routes SET distance_km = 5, elevation_gain_m = 100, hazards = ARRAY['медведи'] WHERE id::text = $1`, [id]);
        const queued = async () => (await pool.query(`SELECT 1 FROM kamchatka_routes WHERE id::text = $1 AND ${PASSPORT_NEEDS_IMPORT_SQL}`, [id])).rowCount;
        expect(await queued(), `в очереди только тот, кому описание запишется: ${i}`).toBe(expected === 'из PDF' ? 1 : 0);
        await pool.query(`UPDATE kamchatka_routes SET description = ${PASSPORT_DESCRIPTION_SQL} WHERE id::text = $1`, [id, 'из PDF']);
        const r = await pool.query(`SELECT description FROM kamchatka_routes WHERE id::text = $1`, [id]);
        expect(r.rows[0].description, `случай ${i}`).toBe(expected);
        expect(await queued(), `после импорта очередь пуста: ${i}`).toBe(0);
      }
    });

    it('1606: выдуманное уходит в архив, правка человека остаётся, Камбальное озеро отвязано от Мутновского', async () => {
      const tumany = await route('visitkamchatka-tumany', 'К подножию вулкана Мутновский',
        'Маршрут «Там, за туманами» — это однодневная пешеходная экскурсия к подножию вулкана Мутновский.', { park: 'Южно-Камчатский' });
      const pihta = await route('visitkamchatka-pihta', 'Легенды пихтовой рощи', 'Текст, который написал человек.');
      await pool.query(
        `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type) VALUES
           ('e0b131dc-6dcb-472c-b0a7-90fee55204b6', gen_random_uuid(), 'Вулкан Камбальный', 'v-kambalny', 51.3, 156.87, TRUE, 'volcano'),
           ('v-mutnovsky', gen_random_uuid(), 'Вулкан Мутновский', 'v-mutnovsky', 52.45, 158.19, TRUE, 'volcano')`);
      await pool.query(`INSERT INTO route_volcano_links (route_id, volcano_place_id, reason) VALUES ($1, 'v-mutnovsky', 'по имени')`, [tumany]);

      const state = async () => (await pool.query(
        `SELECT slug, title, park_name, description, description_withdrawn,
                (SELECT array_agg(volcano_place_id) FROM route_volcano_links l WHERE l.route_id = r.id::text) AS volcanoes,
                (SELECT count(*)::int FROM description_provenance d WHERE d.entity_id::text = r.id::text) AS journal
           FROM kamchatka_routes r WHERE id::text = ANY($1) ORDER BY slug`, [[tumany, pihta]])).rows;
      await pool.query(MIGRATION_1606);
      const [p, t] = await state();
      expect(p).toMatchObject({ description: 'Текст, который написал человек.', description_withdrawn: null, journal: 0 });
      expect(t).toMatchObject({
        title: 'Озеро Камбальное', park_name: 'Южно-Камчатский заказник федерального значения',
        volcanoes: ['e0b131dc-6dcb-472c-b0a7-90fee55204b6'], journal: 1,
      });
      expect(t.description).toContain('Камбального озера');
      expect(t.description_withdrawn).toContain('к подножию вулкана Мутновский');

      await pool.query(MIGRATION_1606);
      expect(await state()).toEqual([p, t]);
    });

    it('1622: двадцать текстов о вулканах — с источником; правка человека и слово владельца остаются', async () => {
      // Начало, прежняя длина и новый текст — из самой миграции: список один.
      const rows = [...MIGRATION_1622.matchAll(/^ {2}\('([a-z0-9-]+)', '((?:[^']|'')+)', (\d+),$/gm)]
        .map((m) => ({ slug: m[1]!, was: m[2]!.replace(/''/g, "'").padEnd(Number(m[3]), 'я') }));
      expect(rows).toHaveLength(20);
      const EDITED = 'vulkan-opala';
      const OWNER = 'vulkan-udina';
      const ICHA = 'vulkan-ichinskaya-sopka';
      const clean = () => pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [rows.map((r) => r.slug)]);
      await clean();
      for (const r of rows) {
        const id = await route(r.slug, r.slug, r.slug === EDITED ? `${r.was} Дописал человек.` : r.was);
        if (r.slug === OWNER) {
          await pool.query(
            `INSERT INTO description_provenance (entity_id, entity_kind, written_by, chars) VALUES ($1::uuid, 'route', 'owner-decision', $2)`,
            [id, r.was.length]);
        }
      }
      await pool.query(`UPDATE kamchatka_routes SET distance_km = 81.2, season = 'all' WHERE slug = $1`, [ICHA]);

      type Row = { slug: string; text: string; archived: string | null; by: string | null; chars: number | null; facts: unknown };
      const state = async () => (await pool.query<Row>(
        `SELECT kr.slug, kr.description AS text, kr.description_withdrawn AS archived, kr.updated_at,
                kr.distance_km::float8 AS km, kr.distance_note AS note, kr.season, kr.metadata->>'season' AS meta,
                kr.mchs_registration_required AS mchs, kr.official_passport_url AS pdf,
                j.written_by AS by, j.chars, j.facts_given AS facts
           FROM kamchatka_routes kr
           LEFT JOIN LATERAL (SELECT * FROM description_provenance d WHERE d.entity_id::text = kr.id::text
                               ORDER BY d.written_at DESC LIMIT 1) j ON TRUE
          WHERE kr.slug = ANY($1::text[]) ORDER BY kr.slug`, [rows.map((r) => r.slug)])).rows;

      await pool.query(MIGRATION_1622);
      const after = await state();
      const { routeTextSource } = await import('@/lib/routes/description-source');
      const was = new Map(rows.map((r) => [r.slug, r.was]));
      for (const r of after) {
        if (r.slug === EDITED || r.slug === OWNER) {
          expect({ slug: r.slug, kept: r.text.startsWith(was.get(r.slug)!), archived: r.archived }).toEqual({ slug: r.slug, kept: true, archived: null });
          continue;
        }
        expect({ slug: r.slug, archived: r.archived }).toEqual({ slug: r.slug, archived: was.get(r.slug) });
        expect({ slug: r.slug, source: routeTextSource({ by: r.by, chars: r.chars, facts: r.facts }, [...r.text].length) })
          .toEqual({ slug: r.slug, source: 'sourced' });
        // Каталог описывает вулкан, а не тропу: без паспорта текст говорит об этом сам.
        const passport = JSON.stringify(r.facts).includes('.pdf');
        expect({ slug: r.slug, saysNoPath: r.text.includes('сам путь здесь не описан') }).toEqual({ slug: r.slug, saysNoPath: !passport });
      }
      expect(after.find((r) => r.slug === ICHA)).toMatchObject({
        km: 80, note: 'в одну сторону', season: 'лето - осень; июнь - сентябрь', meta: 'лето - осень; июнь - сентябрь', mchs: true,
      });
      await pool.query(MIGRATION_1622);
      expect(await state()).toEqual(after);

      // Сезон, уточнённый хоть в одном поле, миграция не закрывает паспортным.
      for (const [season, meta] of [['июль - август', null], ['all', 'июль - август']] as const) {
        await pool.query(
          `UPDATE kamchatka_routes SET season = $2, metadata = jsonb_strip_nulls(jsonb_build_object('season', $3::text)), official_passport_url = NULL
            WHERE slug = $1`, [ICHA, season, meta]);
        await pool.query(MIGRATION_1622);
        expect((await state()).find((r) => r.slug === ICHA)).toMatchObject({ season, meta });
      }
      await clean();
    });

    it('1609: тексты ни о чём и два против паспорта уходят в архив, переписанный текст и правка владельца остаются', async () => {
      const EMPTY = {
        'bystrinskie-termalnye-istochniki-47-j-km-marshrut': 'Запись о Быстринских термальных источниках (47-й км) содержит минимум: тип — треккинговый маршрут.',
        'kamchatskij-kamen-marshrut': 'Название «Камчатский камень» может относиться к скальному утёсу, одинокому гребню.',
        'tri-mysa-i-sekretnyj-plyazh': 'Местность у мысов и пляжа на Камчатке представляет собой переходную зону.',
        'visitkamchatka-5-stroyka': 'Маршрут "5 стройка–Центральный" проходит по исторической части Петропавловска-Камчатского, вдоль берега.',
        'visitkamchatka-avachin-centre': 'Авачинский–Центральный — это классический маршрут для восхождения на один из самых доступных вулканов.',
      };
      const ids: string[] = [];
      for (const [slug, text] of Object.entries(EMPTY)) ids.push(await route(slug, slug, text));
      // Человек успел переписать — начало другое.
      ids.push(await route('puteshestvie-na-kamchatku', 'Путешествие на Камчатку', 'Текст, который написал человек.'));
      const byOwner = await route('zdes-nachinaetsya-rossiya-marshrut', 'Здесь начинается Россия',
        'Треккинговый выход под названием «Здесь начинается Россия» обращается к идее рубежа.');
      ids.push(byOwner);
      await pool.query(
        `INSERT INTO description_provenance (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars)
         VALUES ($1, 'route', 'Здесь начинается Россия', 'owner-decision', '[]'::jsonb, 0, 80)`, [byOwner]);
      // У одного архив уже занят: прежний снятый текст не теряется.
      await pool.query(`UPDATE kamchatka_routes SET description_withdrawn = 'Старый архив.' WHERE slug = 'tri-mysa-i-sekretnyj-plyazh'`);

      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, description, description_withdrawn AS withdrawn, description_withdrawn_reason AS reason, description_withdrawn_at AS at
           FROM kamchatka_routes WHERE id::text = ANY($1)`, [ids])).rows.map((r) => [r.slug, r]));
      await pool.query(MIGRATION_1609);
      const after = await state();
      for (const [slug, text] of Object.entries(EMPTY)) {
        expect(after[slug].description, slug).toBeNull();
        expect(after[slug].withdrawn, slug).toContain(text);
        expect(after[slug].reason, slug).toMatch(/миграция 1609$/);
      }
      expect(after['visitkamchatka-5-stroyka'].reason).toMatch(/паспортом: там 41 км/);
      expect(after['tri-mysa-i-sekretnyj-plyazh'].withdrawn).toMatch(/^Старый архив\./);
      expect(after['puteshestvie-na-kamchatku']).toMatchObject({ description: 'Текст, который написал человек.', withdrawn: null });
      expect(after['zdes-nachinaetsya-rossiya-marshrut'].description).toMatch(/^Треккинговый выход/);

      await pool.query(MIGRATION_1609);
      expect(await state()).toEqual(after);
    });

    it('1612: сезон, длина, сложность и ссылка — по паспорту; правка человека остаётся', async () => {
      const put = (slug: string, set: string) =>
        pool.query(`UPDATE kamchatka_routes SET ${set} WHERE slug = $1`, [slug]);
      for (const slug of ['visitkamchatka-talov-ist', 'visitkamchatka-radyg-centre', 'visitkamchatka-calm-waterfall',
        'visitkamchatka-tolbachik', 'visitkamchatka-sem-gluh-uzon', 'vulkan-gorelyy-3d0e808c']) {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [slug]);
        await route(slug, slug, 'Описание.');
      }
      const ALL = `season = 'all', metadata = '{"season": "all", "difficulty": "easy"}'::jsonb`;
      await put('visitkamchatka-avachin-centre', `${ALL}, difficulty = 'easy', distance_km = 37`);
      await put('visitkamchatka-talov-ist', `${ALL}, distance_km = 11.11, official_passport_url = NULL,
        pdf_url = 'https://visitkamchatka.ru/upload/route_passports/talov_ist.pdf'`);
      await put('visitkamchatka-calm-waterfall', `difficulty = 'Лёгкий', distance_km = 7`);
      await put('visitkamchatka-tolbachik', `distance_km = 12`);
      await put('visitkamchatka-5-stroyka', `distance_km = NULL`);
      // Человек успел поправить: длина, сезон и ссылка другие.
      await put('visitkamchatka-radyg-centre', `season = 'август', distance_km = 95, official_passport_url = 'https://example.org/p.pdf'`);

      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, season, metadata->>'season' AS meta_season, distance_km::float AS km, distance_note AS note, difficulty,
                metadata->>'difficulty' AS meta_difficulty, official_passport_url AS official, pdf_url AS pdf, passport_verified_at AS at, updated_at
           FROM kamchatka_routes ORDER BY slug`)).rows.map((r) => [r.slug, r]));
      await pool.query(MIGRATION_1612);
      const after = await state();
      const SUMMER = 'лето - осень; июнь - октябрь';
      const PARK = 'https://www.vulcanikamchatki.ru/files/pasporta_2024/pasport_3_central_nyj_-_talovskie_ist_-_dzendzur.pdf';
      expect(after['visitkamchatka-avachin-centre']).toMatchObject({ season: SUMMER, meta_season: SUMMER, km: 37, difficulty: null, meta_difficulty: null });
      expect(after['visitkamchatka-talov-ist']).toMatchObject({ season: SUMMER, km: 46, note: 'в обе стороны', official: PARK, pdf: PARK });
      expect(after['visitkamchatka-calm-waterfall']).toMatchObject({ km: 7, note: 'в обе стороны', difficulty: 'medium', meta_difficulty: 'medium' });
      expect(after['visitkamchatka-tolbachik']).toMatchObject({ km: 12, note: 'в одну сторону' });
      expect(after['visitkamchatka-5-stroyka']).toMatchObject({ km: 41, note: null });
      expect(after['visitkamchatka-sem-gluh-uzon']).toMatchObject({ season: '15 июля - 30 сентября', meta_season: '15 июля - 30 сентября' });
      expect(after['vulkan-gorelyy-3d0e808c']).toMatchObject({ season: SUMMER, km: null });
      expect(after['visitkamchatka-radyg-centre']).toMatchObject({ season: 'август', km: 95, official: 'https://example.org/p.pdf' });

      await pool.query(MIGRATION_1612);
      expect(await state()).toEqual(after);
    });

    it('1613: код импорта `all` сменяется сезоном паспорта или снимается; правка человека остаётся', async () => {
      const slugs = ['visitkamchatka-malkin-all-seasones', 'voshozhdenie-na-avachinskij-vulkan', 'ganalskie-vostryaki-2',
        'visitkamchatka-poperech', 'dikie-ozerki-marshrut'];
      for (const slug of slugs) {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [slug]);
        await route(slug, slug, 'Описание.');
        await pool.query(`UPDATE kamchatka_routes SET season = 'all', metadata = '{"season": "all", "zone": "x"}'::jsonb WHERE slug = $1`, [slug]);
      }
      await pool.query(`UPDATE kamchatka_routes SET season = 'август' WHERE slug = 'visitkamchatka-poperech'`);
      await pool.query(`UPDATE kamchatka_routes SET metadata = '{"season": "март"}'::jsonb WHERE slug = 'dikie-ozerki-marshrut'`);

      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, season, metadata, updated_at FROM kamchatka_routes WHERE slug = ANY($1)`, [slugs])).rows.map((r) => [r.slug, r]));
      await pool.query(MIGRATION_1613);
      const after = await state();
      expect(after['visitkamchatka-malkin-all-seasones']).toMatchObject({ season: 'круглый год', metadata: { season: 'круглый год', zone: 'x' } });
      expect(after['voshozhdenie-na-avachinskij-vulkan'].season).toBe('лето - осень; июнь - октябрь');
      expect(after['ganalskie-vostryaki-2']).toMatchObject({ season: null, metadata: { zone: 'x' } });
      expect(after['ganalskie-vostryaki-2'].metadata).not.toHaveProperty('season');
      expect(after['visitkamchatka-poperech'].season).toBe('август');
      expect(after['dikie-ozerki-marshrut']).toMatchObject({ season: 'all', metadata: { season: 'март' } });

      await pool.query(MIGRATION_1613);
      expect(await state()).toEqual(after);
    });

    it('1614: Вилючинский — «сложный» в обеих записях; иную оценку миграция не трогает', async () => {
      const slug = 'visitkamchatka-viluch-volcano';
      const { difficultyLabel } = await import('@/lib/tours/labels');
      const put = async (value: string) => {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [slug]);
        await route(slug, slug, 'Описание.');
        await pool.query(
          `UPDATE kamchatka_routes SET difficulty = $2::text, metadata = jsonb_build_object('difficulty', $2::text) WHERE slug = $1`, [slug, value]);
      };
      const state = async () => (await pool.query(
        `SELECT difficulty, metadata->>'difficulty' AS meta, difficulty_source AS source, updated_at FROM kamchatka_routes WHERE slug = $1`, [slug])).rows[0];
      await put('medium');
      await pool.query(MIGRATION_1614);
      const after = await state();
      expect(after).toMatchObject({ difficulty: 'hard', meta: 'hard', source: 'owner-decision' });
      expect(difficultyLabel(after.meta, true)).toMatch(/сложный/i);
      await pool.query(MIGRATION_1614);
      expect(await state()).toEqual(after);

      await put('extreme');
      await pool.query(MIGRATION_1614);
      expect(await state()).toMatchObject({ difficulty: 'extreme', meta: 'extreme' });
    });

    it('1615: «Сопка Пионерская» — в Эссо: текст, район, парк и точка; правка человека остаётся', async () => {
      const slug = 'sopka-pionerskaya';
      const LIE = 'Сопка Пионерская — одна из природных высот в черте Петропавловска-Камчатского, хорошо знакомая многим горожанам.';
      const put = async (description: string, zone: string, park: string | null, start: [number, number] | null, source = 'gpx') => {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [slug]);
        await route(slug, 'Сопка Пионерская', description);
        await pool.query(
          `UPDATE kamchatka_routes SET zone = $2, park_name = $3, lat = NULL, lng = NULL, geometry = $4::jsonb WHERE slug = $1`,
          [slug, zone, park, start && JSON.stringify({ type: 'LineString', source, coordinates: [[...start, 500], [158.68, 55.93, 870]] })]);
      };
      const state = async () => (await pool.query(
        `SELECT description, description_withdrawn AS withdrawn, zone, park_name, lat::float8 AS lat, lng::float8 AS lng, updated_at,
                (SELECT count(*)::int FROM description_provenance dp WHERE dp.entity_id = COALESCE(kr.ark_id, kr.id)) AS journal
           FROM kamchatka_routes kr WHERE slug = $1`, [slug])).rows[0];

      await put(LIE, 'avachinsky', 'Природный парк «Вулканы Камчатки»', [158.69, 55.93]);
      await pool.query(MIGRATION_1615);
      const after = await state();
      expect(after).toMatchObject({
        withdrawn: LIE, zone: 'western', park_name: 'Природный парк «Быстринский»', lat: 55.93, lng: 158.69, journal: 1,
      });
      expect(after.description).toMatch(/над селом Эссо/);
      // Территорию узнаёт справочник парков — ровно одну. Строки — как в 712:
      // TRUNCATE в начале файла очищает и справочник.
      await pool.query(
        `INSERT INTO parks (slug, display_name, search_term) VALUES
           ('bystrinskiy', 'Природный парк «Быстринский»', 'Быстринск'), ('klyuchevskoy', 'Природный парк «Ключевской»', 'Ключевск')
         ON CONFLICT (slug) DO NOTHING`);
      const { ROUTE_PARK_SQL } = await import('@/lib/parks/route-permit');
      expect((await pool.query(ROUTE_PARK_SQL, [after.park_name])).rows.map((r: { slug: string }) => r.slug)).toEqual(['bystrinskiy']);
      await pool.query(MIGRATION_1615);
      expect(await state()).toEqual(after);

      // Другой текст, район и парк — чьё-то решение; начало линии не в Эссо — не точка.
      await put('Текст владельца.', 'northern', 'Ключевской', [158.6, 53.0]);
      await pool.query(MIGRATION_1615);
      expect(await state()).toMatchObject({
        description: 'Текст владельца.', withdrawn: null, zone: 'northern', park_name: 'Ключевской', lat: null, lng: null, journal: 0,
      });
      await put(LIE, 'avachinsky', null, [158.69, 55.93], 'external');
      await pool.query(MIGRATION_1615);
      expect(await state()).toMatchObject({ lat: null, lng: null, zone: 'western' });
    });

    it('1616: две тропы Эссо — западная зона; чужая зона и чужой маршрут не тронуты', async () => {
      const zones = async () => Object.fromEntries((await pool.query<{ slug: string; zone: string }>(
        `SELECT slug, zone FROM kamchatka_routes WHERE slug = ANY($1::text[])`,
        [['visitkamchatka-cheremshanka', 'visitkamchatka-tupikin', 'sosed-1616']])).rows.map((r) => [r.slug, r.zone]));
      for (const slug of ['visitkamchatka-cheremshanka', 'visitkamchatka-tupikin', 'sosed-1616']) {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [slug]);
        await route(slug, slug, 'Описание.');
      }
      await pool.query(`UPDATE kamchatka_routes SET zone = 'avachinsky' WHERE slug IN ('visitkamchatka-cheremshanka', 'sosed-1616')`);
      await pool.query(`UPDATE kamchatka_routes SET zone = 'northern' WHERE slug = 'visitkamchatka-tupikin'`);
      await pool.query(MIGRATION_1616);
      expect(await zones()).toEqual({ 'visitkamchatka-cheremshanka': 'western', 'visitkamchatka-tupikin': 'northern', 'sosed-1616': 'avachinsky' });
      await pool.query(`UPDATE kamchatka_routes SET zone = 'avachinsky' WHERE slug = 'visitkamchatka-tupikin'`);
      await pool.query(MIGRATION_1616);
      expect(await zones()).toEqual({ 'visitkamchatka-cheremshanka': 'western', 'visitkamchatka-tupikin': 'western', 'sosed-1616': 'avachinsky' });
    });

    it('1617: «Ручей Черемшанка» — одна карточка: двойник слит, туры и места переехали, записанное не перебито', async () => {
      const KEEP = 'visitkamchatka-cheremshanka';
      const TWIN = 'eko-tropa-cheremshanka';
      const near = await place('Место у обеих', null);
      const only = await place('Место двойника', null);
      const placeId = async (ark: string) => (await pool.query<{ id: string }>('SELECT id FROM places WHERE ark_id::text = $1', [ark])).rows[0].id;
      const [nearId, onlyId] = [await placeId(near), await placeId(only)];
      const partner = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Компания 1617', 'operator', '{}'::jsonb) RETURNING id::text`)).rows[0].id;
      const put = async (park: string | null, gain: number | null) => {
        await pool.query('DELETE FROM operator_tours WHERE operator_id::text = $1', [partner]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [[KEEP, TWIN]]);
        await route(KEEP, 'Ручей Черемшанка', 'По паспорту.');
        await route(TWIN, 'Эко-тропа Черемшанка', 'Без источника.');
        await pool.query(
          `UPDATE kamchatka_routes SET park_name = $2, elevation_gain_m = $3, lat = NULL, lng = NULL, geometry = $4::jsonb WHERE slug = $1`,
          [KEEP, park, gain, JSON.stringify({ type: 'LineString', source: 'gpx', coordinates: [[158.717, 55.9245, 500], [158.757, 55.902, 850]] })]);
        await pool.query(`UPDATE kamchatka_routes SET elevation_gain_m = 15 WHERE slug = $1`, [TWIN]);
        for (const [slug, id, position, kind] of [[KEEP, nearId, 0, 'nearby'], [TWIN, nearId, 0, 'waypoint'], [TWIN, onlyId, 1, 'waypoint']]) {
          await pool.query(
            `INSERT INTO route_waypoints (route_id, place_id, position, link_kind)
             SELECT id, $2::text, $3::int, $4::text FROM kamchatka_routes WHERE slug = $1`, [slug, id, position, kind]);
        }
        await pool.query(
          `INSERT INTO operator_tours (operator_id, title, base_price, route_id)
           SELECT $1::uuid, 'Тур по тропе', 5000, id FROM kamchatka_routes WHERE slug = $2`, [partner, TWIN]);
      };
      const state = async () => (await pool.query(
        `SELECT k.park_name, k.elevation_gain_m::int AS gain, k.lat::float8 AS lat, k.lng::float8 AS lng, k.description, k.is_visible, k.updated_at,
                h.is_visible AS twin_visible, h.merged_into_id::text = k.id::text AS merged, h.merged_at,
                (SELECT json_agg(json_build_array(rw.place_id, rw.link_kind) ORDER BY rw.position)
                   FROM route_waypoints rw WHERE rw.route_id::text = k.id::text) AS places,
                (SELECT count(*)::int FROM operator_tours t WHERE t.route_id::text = k.id::text) AS tours
           FROM kamchatka_routes k JOIN kamchatka_routes h ON h.slug = $2 WHERE k.slug = $1`, [KEEP, TWIN])).rows[0];
      const { resolveMergedRoute } = await import('@/lib/routes/resolve-route-ref');

      await put('Природный парк «Вулканы Камчатки»', null);
      await pool.query(MIGRATION_1617);
      const after = await state();
      expect(after).toMatchObject({
        park_name: 'Природный парк «Быстринский»', gain: 350, lat: 55.9245, lng: 158.717, description: 'По паспорту.',
        is_visible: true, twin_visible: false, merged: true, tours: 1,
        places: [[nearId, 'nearby'], [onlyId, 'waypoint']],
      });
      expect(await resolveMergedRoute(TWIN)).toBe(KEEP);
      await pool.query(MIGRATION_1617);
      expect(await state()).toEqual(after);

      // Парк и набор записал человек — остаются. Оставшаяся скрыта — двойник
      // не сливается: иначе с сайта ушли бы обе.
      await put('Ключевской', 400);
      await pool.query('UPDATE kamchatka_routes SET is_visible = FALSE WHERE slug = $1', [KEEP]);
      await pool.query(MIGRATION_1617);
      expect(await state()).toMatchObject({ park_name: 'Ключевской', gain: 400, twin_visible: true, merged: null, tours: 0 });
    });

    it('1618: «Тупикин ключ» и «Чёрный замок» — по одной карточке, чужие пары не смешаны, записанное не перебито', async () => {
      const PAIRS = [['visitkamchatka-tupikin', 'eko-tropa-tupikin-klyuch-2'], ['visitkamchatka-chernyi-zamok', 'skala-chernyj-zamok-marshrut']];
      const ZAMOK = PAIRS[1][0];
      const partner = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Компания 1618', 'operator', '{}'::jsonb) RETURNING id::text`)).rows[0].id;
      const arks = [await place('Место Тупикина ключа', null), await place('Место Чёрного замка', null)];
      const placeIds = await Promise.all(arks.map(async (ark) =>
        (await pool.query<{ id: string }>('SELECT id FROM places WHERE ark_id::text = $1', [ark])).rows[0].id));
      const put = async (zamok: { zone: string; park: string; gain: number | null; difficulty: string }) => {
        await pool.query('DELETE FROM operator_tours WHERE operator_id::text = $1', [partner]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [PAIRS.flat()]);
        for (const [i, [keep, twin]] of PAIRS.entries()) {
          await route(keep, keep, 'По паспорту.');
          await route(twin, twin, 'Без источника.');
          await pool.query(
            `INSERT INTO route_waypoints (route_id, place_id, position, link_kind)
             SELECT id, $2::text, 0, 'waypoint' FROM kamchatka_routes WHERE slug = $1`, [twin, placeIds[i]]);
          await pool.query(
            `INSERT INTO operator_tours (operator_id, title, base_price, route_id)
             SELECT $1::uuid, $2::text, 5000, id FROM kamchatka_routes WHERE slug = $2`, [partner, twin]);
        }
        await pool.query(
          `UPDATE kamchatka_routes SET zone = $2, park_name = $3, elevation_gain_m = $4, difficulty = $5::text,
                  metadata = jsonb_build_object('difficulty', $5::text) WHERE slug = $1`,
          [ZAMOK, zamok.zone, zamok.park, zamok.gain, zamok.difficulty]);
      };
      const state = async () => (await pool.query(
        `SELECT k.slug, k.zone, k.park_name, k.elevation_gain_m::int AS gain, k.difficulty, k.metadata->>'difficulty' AS meta,
                k.difficulty_source AS source, k.updated_at, h.is_visible AS twin_visible, h.merged_into_id::text = k.id::text AS merged,
                (SELECT json_agg(rw.place_id) FROM route_waypoints rw WHERE rw.route_id::text = k.id::text) AS places,
                (SELECT json_agg(t.title) FROM operator_tours t WHERE t.route_id::text = k.id::text) AS tours
           FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS v(keep, twin, n)
           JOIN kamchatka_routes k ON k.slug = v.keep JOIN kamchatka_routes h ON h.slug = v.twin ORDER BY v.n`,
        [PAIRS.map((p) => p[0]), PAIRS.map((p) => p[1])])).rows;
      const { resolveMergedRoute } = await import('@/lib/routes/resolve-route-ref');

      await put({ zone: 'avachinsky', park: 'Природный парк «Вулканы Камчатки»', gain: null, difficulty: 'easy' });
      await pool.query(MIGRATION_1618);
      const after = await state();
      expect(after).toMatchObject([
        { gain: 250, twin_visible: false, merged: true, places: [placeIds[0]], tours: [PAIRS[0][1]] },
        { zone: 'western', park_name: 'Природный парк «Быстринский»', gain: 375, difficulty: 'medium', meta: 'medium', source: 'owner-decision',
          twin_visible: false, merged: true, places: [placeIds[1]], tours: [PAIRS[1][1]] },
      ]);
      for (const [keep, twin] of PAIRS) expect(await resolveMergedRoute(twin)).toBe(keep);
      await pool.query(MIGRATION_1618);
      expect(await state()).toEqual(after);

      // Записал человек — остаётся; скрыта одна оставшаяся — не сливается
      // только её двойник.
      await put({ zone: 'northern', park: 'Ключевской', gain: 400, difficulty: 'hard' });
      await pool.query('UPDATE kamchatka_routes SET is_visible = FALSE WHERE slug = $1', [ZAMOK]);
      await pool.query(MIGRATION_1618);
      expect(await state()).toMatchObject([
        { twin_visible: false, merged: true },
        { zone: 'northern', park_name: 'Ключевской', gain: 400, difficulty: 'hard', meta: 'hard', twin_visible: true, merged: null, places: null, tours: null },
      ]);
    });

    it('1619: девять маршрутов получают настоящий парк; район, подъём и длина — по паспорту; записанное человеком остаётся', async () => {
      const UMBRELLA = 'Природный парк «Вулканы Камчатки»';
      const PARKS: Record<string, string> = {
        'visitkamchatka-5-stroyka': 'Налычево',
        'visitkamchatka-aagskiye': 'Налычево',
        'visitkamchatka-talovsk-centre': 'Налычево',
        'visitkamchatka-green-lake-winter': 'Вилючинский',
        'visitkamchatka-k-dachnym': 'Южно-Камчатский',
        'visitkamchatka-tolbachik-around': 'Ключевской',
        'visitkamchatka-po-sledam-izverzheniy': 'Ключевской',
        'dimshikanskij-kordon-marshrut': 'Быстринский',
        'kanon-snoubordistov-marshrut': 'Быстринский',
      };
      const SLUGS = [...Object.keys(PARKS), 'sosed-1619'];
      const put = async (o: { park: string; zone: string; gain: number; km: number; note: string | null }) => {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [SLUGS]);
        for (const slug of SLUGS) await route(slug, slug, 'По паспорту.', { park: o.park });
        await pool.query(
          `UPDATE kamchatka_routes SET zone = $2, elevation_gain_m = $3, distance_km = $4, distance_note = $5
            WHERE slug = ANY($1::text[])`, [SLUGS, o.zone, o.gain, o.km, o.note]);
      };
      const state = async () => Object.fromEntries((await pool.query<{ slug: string }>(
        `SELECT slug, park_name AS park, zone, elevation_gain_m::int AS gain, distance_km::float8 AS km, distance_note AS note, updated_at
           FROM kamchatka_routes WHERE slug = ANY($1::text[])`, [SLUGS])).rows.map(({ slug, ...r }) => [slug, r]));

      await put({ park: UMBRELLA, zone: 'avachinsky', gain: 560, km: 9.03, note: null });
      await pool.query(MIGRATION_1619);
      const after = await state();
      const { federalizedPark } = await import('@/lib/safety/park-permit');
      for (const [slug, name] of Object.entries(PARKS)) {
        const park = `Природный парк «${name}»`;
        const tolbachik = name === 'Ключевской';
        const canyon = slug === 'kanon-snoubordistov-marshrut';
        expect({ slug, ...after[slug] }).toMatchObject({
          slug, park,
          zone: tolbachik ? 'northern' : 'avachinsky',
          gain: slug === 'visitkamchatka-green-lake-winter' ? null : 560,
          km: canyon ? 12 : 9.03,
          note: canyon ? 'в одну сторону, до вершины горы Левой' : null,
        });
        // Слова о разрешении выбираются по имени парка: зонтичное имя о
        // национальном парке не говорило.
        expect({ slug, federal: federalizedPark(park) !== null })
          .toEqual({ slug, federal: tolbachik || name === 'Южно-Камчатский' });
      }
      expect(federalizedPark(UMBRELLA)).toBeNull();
      expect(after['sosed-1619']).toMatchObject({ park: UMBRELLA, zone: 'avachinsky', gain: 560, km: 9.03, note: null });
      await pool.query(MIGRATION_1619);
      expect(await state()).toEqual(after);

      // Записал человек — остаётся.
      await put({ park: 'Парк от владельца', zone: 'western', gain: 610, km: 11, note: 'от владельца' });
      const human = await state();
      await pool.query(MIGRATION_1619);
      expect(await state()).toEqual(human);
    });

    it('1620: регистрация в МЧС обязательна там, где это сказал паспорт, и с телефоном; 30 км «Царства Кутха» — в обе стороны', async () => {
      const PDF = 'https://visitkamchatka.ru/upload/route_passports/';
      const KUTH = 'visitkamchatka-kuth-kingdom';
      const PASSPORT: Record<string, string> = {
        'vulkan-gorelyy-3d0e808c': `${PDF}gorel_volcano_summer.pdf`,
        'ozero-sinichkino-marshrut': `${PDF}lake_sinichkino.pdf`,
        'ozero-tolmacheva': `${PDF}lake_tolmachevo.pdf`,
      };
      const SLUGS = [...Object.keys(PASSPORT), KUTH, 'sosed-1620'];
      const put = async (o: { pdf: (slug: string) => string | null; phone: string | null; note: string | null }) => {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [SLUGS]);
        for (const slug of SLUGS) {
          await route(slug, slug, 'По паспорту.', {});
          await pool.query(
            `UPDATE kamchatka_routes SET official_passport_url = $2, mchs_registration_required = FALSE,
                    mchs_phone = $3, distance_km = 30, distance_note = $4 WHERE slug = $1`,
            [slug, o.pdf(slug), o.phone, o.note]);
        }
      };
      const state = async () => Object.fromEntries((await pool.query<{ slug: string }>(
        `SELECT slug, mchs_registration_required AS flag, mchs_phone AS phone, distance_note AS note, updated_at
           FROM kamchatka_routes WHERE slug = ANY($1::text[])`, [SLUGS])).rows.map(({ slug, ...r }) => [slug, r]));
      const { CUKS_CONSULT_PHONE } = await import('@/lib/facts/kamchatka');

      await put({ pdf: (s) => PASSPORT[s] ?? `${PDF}drugoy.pdf`, phone: null, note: null });
      await pool.query(MIGRATION_1620);
      const after = await state();
      for (const slug of Object.keys(PASSPORT)) {
        expect({ slug, ...after[slug] }).toMatchObject({ slug, flag: true, phone: CUKS_CONSULT_PHONE.value, note: null });
      }
      expect(after[KUTH]).toMatchObject({ flag: false, phone: null, note: 'в обе стороны' });
      expect(after['sosed-1620']).toMatchObject({ flag: false, phone: null, note: null });
      await pool.query(MIGRATION_1620);
      expect(await state()).toEqual(after);

      // Телефон, записанный раньше, и чужая пометка длины остаются.
      await put({ pdf: (s) => PASSPORT[s] ?? null, phone: '112', note: 'от владельца' });
      await pool.query(MIGRATION_1620);
      const kept = await state();
      expect(kept['ozero-tolmacheva']).toMatchObject({ flag: true, phone: '112' });
      expect(kept[KUTH]).toMatchObject({ note: 'от владельца' });

      // Записан другой паспорт — флаг не ставится: его слова мы не читали.
      await put({ pdf: () => `${PDF}drugoy.pdf`, phone: null, note: null });
      await pool.query(MIGRATION_1620);
      expect((await state())['vulkan-gorelyy-3d0e808c']).toMatchObject({ flag: false, phone: null });
    });

    it('1623: «лёгкий» снят с пяти маршрутов к вулканам, и пересчёт его не возвращает; иная оценка остаётся', async () => {
      const FIVE = ['kaldera-vulkana-uzon', 'vulkan-karymskiy', 'vulkan-mutnovskiy-874283be', 'vulkan-ploskij-tolbachik-2', 'vulkan-tolbachik-marshrut'];
      const OTHER = 'sosednij-legkij';
      const slugs = [...FIVE, OTHER];
      const clean = () => pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [slugs]);
      const seed = async (over: Record<string, [string | null, string | null, string | null]> = {}) => {
        await clean();
        for (const slug of slugs) {
          const id = await route(slug, `Маршрут ${slug}`, null);
          const [level, source, meta] = over[slug] ?? ['easy', 'computed_v1', null];
          await pool.query(
            `UPDATE kamchatka_routes SET difficulty = $2, difficulty_source = $3, distance_km = 0.6, elevation_gain_m = 9,
                    metadata = jsonb_strip_nulls(jsonb_build_object('difficulty', $4::text)) WHERE id::text = $1`,
            [id, level, source, meta]);
        }
      };
      const state = async () => Object.fromEntries((await pool.query<{ slug: string; level: string | null; source: string | null; stamp: string }>(
        `SELECT slug, COALESCE(difficulty, metadata->>'difficulty') AS level, difficulty_source AS source, updated_at::text AS stamp
           FROM kamchatka_routes WHERE slug = ANY($1::text[])`, [slugs])).rows.map((r) => [r.slug, r]));

      // У Толбачика «лёгкий» — без источника и в metadata: снимается и там.
      await seed({ 'vulkan-tolbachik-marshrut': [null, null, 'Лёгкий'] });
      await pool.query(MIGRATION_1623);
      const after = await state();
      for (const slug of FIVE) expect(after[slug]).toMatchObject({ slug, level: null, source: 'owner-decision' });
      expect(after[OTHER]).toMatchObject({ level: 'easy', source: 'computed_v1' });
      await pool.query(MIGRATION_1623);
      expect(await state()).toEqual(after);

      // Пересчёт полей заполняет пустое, но решение «не указывать» не трогает.
      await pool.query('UPDATE kamchatka_routes SET difficulty = NULL, difficulty_source = NULL WHERE slug = $1', [OTHER]);
      const secret = process.env.CRON_SECRET;
      process.env.CRON_SECRET = 'test-cron-secret';
      try {
        const { POST } = await import('@/app/api/cron/route-fields-backfill/route');
        const { NextRequest } = await import('next/server');
        const res = await POST(new NextRequest('http://localhost/api/cron/route-fields-backfill', {
          method: 'POST', headers: { authorization: 'Bearer test-cron-secret', 'content-type': 'application/json' },
          body: JSON.stringify({ step: 'difficulty', dry_run: false, limit: 200 }),
        }));
        expect(res.status).toBe(200);
      } finally {
        if (secret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = secret;
      }
      const refilled = await state();
      expect(refilled[OTHER]).toMatchObject({ level: 'easy', source: 'computed_v1' });
      for (const slug of FIVE) expect(refilled[slug]).toMatchObject({ slug, level: null });

      // Записанное человеком или паспортом миграция не снимает.
      await seed({ 'vulkan-karymskiy': ['hard', null, null], 'vulkan-mutnovskiy-874283be': ['easy', 'passport', null] });
      await pool.query(MIGRATION_1623);
      const kept = await state();
      expect(kept['vulkan-karymskiy']).toMatchObject({ level: 'hard', source: null });
      expect(kept['vulkan-mutnovskiy-874283be']).toMatchObject({ level: 'easy', source: 'passport' });
      await clean();
    });

    it('1625: озеро Карымское — короткая линия, длина и выдуманное описание сняты, своё остаётся', async () => {
      const LAKE = 'ozero-karymskoe-vulkana-akademii-nauk';
      const INVENTED = 'Озеро Карымское, спрятанное в чаше древнего вулкана Академии Наук, предстаёт. Отдельного внимания заслуживает акклиматизация: воздух разрежён.';
      const SHORE = [[159.4884288311, 53.97430689728, 624], [159.48598265648, 53.974004009303, 620], [159.48460936546, 53.971940526366, 616]];
      const line = (coords: number[][]) => JSON.stringify({ type: 'LineString', source: 'external', coordinates: coords });
      const seed = async (coords: number[][], km: number, text: string) => {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [LAKE]);
        await route(LAKE, 'Озеро Карымское', text);
        await pool.query('UPDATE kamchatka_routes SET geometry = $2::jsonb, distance_km = $3, elevation_gain_m = 0 WHERE slug = $1', [LAKE, line(coords), km]);
      };
      const state = async () => (await pool.query(
        `SELECT geometry IS NOT NULL AS line, distance_km::float8 AS km, elevation_gain_m AS gain, description, description_withdrawn AS withdrawn, updated_at
           FROM kamchatka_routes WHERE slug = $1`, [LAKE])).rows[0];

      await seed(SHORE, 0.4, INVENTED);
      await pool.query(MIGRATION_1625);
      const after = await state();
      expect(after).toMatchObject({ line: false, km: null, gain: null, withdrawn: INVENTED });
      expect(after.description).toContain('624 м');
      expect(after.description).not.toContain('акклиматизация');
      const { routeTextSource } = await import('@/lib/routes/description-source');
      const { rows: [w] } = await pool.query<{ by: string; chars: number; facts: unknown }>(
        `SELECT dp.written_by AS by, dp.chars, dp.facts_given AS facts FROM description_provenance dp
           JOIN kamchatka_routes r ON dp.entity_id::text = COALESCE(r.ark_id, r.id)::text WHERE r.slug = $1`, [LAKE]);
      expect(routeTextSource(w, [...after.description].length)).toBe('sourced');
      const { rows: archived } = await pool.query(
        `SELECT a.geometry->'coordinates' AS coords, a.distance_km::float8 AS km FROM route_geometry_archive a
           JOIN kamchatka_routes r ON r.id::text = a.route_id::text WHERE r.slug = $1 AND a.geometry IS NOT NULL`, [LAKE]);
      expect(archived).toEqual([{ coords: SHORE, km: 0.4 }]);
      await pool.query(MIGRATION_1625);
      expect(await state()).toEqual(after);

      // Пересчёт длины не находит, что мерить, даже если линия появится снова.
      const { distanceNotWithheldSql, lineNotWithheldSql } = await import('@/lib/routes/distance-decision');
      const { rows: marks } = await pool.query(
        `SELECT ${distanceNotWithheldSql()} AS distance, ${lineNotWithheldSql()} AS line FROM kamchatka_routes WHERE slug = $1`, [LAKE]);
      expect(marks).toEqual([{ distance: false, line: false }]);

      // Новый трек и свой текст миграция не трогает.
      await seed([[159.40, 53.90, 500], [159.45, 53.95, 600]], 12, 'Свой текст.');
      await pool.query(MIGRATION_1625);
      expect(await state()).toMatchObject({ line: true, km: 12, gain: 0, description: 'Свой текст.', withdrawn: null });
      await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [LAKE]);
    });

    it('1627: чужая линия трёх маршрутов снята, шесть мест стоят на своих объектах, исправленное человеком остаётся', async () => {
      const LINES: Record<string, { coords: number[][]; km: number }> = {
        'vulkan-karymskiy': { coords: [[159.4726649, 54.0241594, 590], [159.4755435, 54.0236214, 595], [159.4797417, 54.023393, 598]], km: 0.6 },
        'skaly-tri-brata-marshrut': { coords: [[158.7146501659, 52.8938382684, 103], [158.7326445194, 52.8948574659, 53]], km: 1.6 },
        'bystrinskie-termalnye-istochniki-47-j-km-marshrut': { coords: [[159.08617258072, 56.02115225802, 277], [159.08449888229, 56.022756209517, 277]], km: 0.5 },
      };
      const BYSTR = 'bystrinskie-termalnye-istochniki-47-j-km-marshrut';
      const POINTS: Record<string, [number, number, number, number]> = {
        'ozero-sredinnoe': [52.5826086, 158.128581, 52.5698926, 158.1217157],
        'nachikinskie-termalnye-istochniki': [53.1171098, 157.7416505, 53.1207849, 157.7491455],
        'sopka-petrovskaya': [53.023419, 158.656633, 53.0278093, 158.6544859],
        'bystrinskie-termalnye-istochniki-47-j-km': [56.0211523, 159.0861726, 56.0239968, 159.088203],
        'sopka-nikolskaya': [53.0195401, 158.6458397, 53.0205933, 158.6430938],
        'ozero-gluhoe': [52.9763898, 158.2432704, 52.9757376, 158.2384429],
      };
      const OTHER = 'sosednij-korotkij';
      const routes = [...Object.keys(LINES), OTHER];
      const clean = async () => {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [routes]);
        await pool.query('DELETE FROM places WHERE slug = ANY($1::text[])', [Object.keys(POINTS)]);
      };
      const seed = async (hand: { line?: number[][]; point?: [number, number]; source?: string | null } = {}) => {
        await clean();
        for (const slug of routes) {
          const { coords, km } = LINES[slug] ?? LINES['vulkan-karymskiy'];
          await route(slug, `Маршрут ${slug}`, null);
          await pool.query(
            `UPDATE kamchatka_routes SET geometry = $2::jsonb, distance_km = $3, elevation_gain_m = 9, difficulty = 'easy', difficulty_source = $4,
                    lat = 56.0228042, lng = 159.0824068, metadata = jsonb_build_object('geometry', $2::jsonb, 'difficulty', 'Лёгкий') WHERE slug = $1`,
            [slug, JSON.stringify({ type: 'LineString', source: 'external', coordinates: slug === BYSTR && hand.line ? hand.line : coords }), km, hand.source === undefined ? 'computed_v1' : hand.source]);
        }
        for (const [slug, [lat, lng]] of Object.entries(POINTS)) {
          await place(slug, null);
          const [y, x] = slug === 'sopka-nikolskaya' && hand.point ? hand.point : [lat, lng];
          await pool.query('UPDATE places SET lat = $2, lng = $3 WHERE slug = $1', [slug, y, x]);
        }
      };
      const routeState = async () => Object.fromEntries((await pool.query(
        `SELECT slug, geometry IS NOT NULL AS line, metadata ? 'geometry' AS copy, distance_km::float8 AS km, elevation_gain_m AS gain, difficulty AS level, metadata->>'difficulty' AS meta, difficulty_source AS source,
                lat::float8 AS lat, lng::float8 AS lng, updated_at::text AS stamp FROM kamchatka_routes WHERE slug = ANY($1::text[])`, [routes])).rows.map((r) => [r.slug, r]));
      const placeState = async () => Object.fromEntries((await pool.query<{ slug: string; lat: number; lng: number }>(
        'SELECT slug, lat::float8 AS lat, lng::float8 AS lng FROM places WHERE slug = ANY($1::text[])', [Object.keys(POINTS)])).rows.map((r) => [r.slug, [r.lat, r.lng]]));

      await seed();
      await pool.query(MIGRATION_1627);
      const after = await routeState();
      for (const slug of Object.keys(LINES)) expect(after[slug]).toMatchObject({ line: false, copy: false, km: null, gain: null, level: null, meta: null, source: 'owner-decision' });
      expect(after[BYSTR]).toMatchObject({ lat: 56.0239968, lng: 159.088203 });
      expect(after['vulkan-karymskiy']).toMatchObject({ lat: 56.0228042, lng: 159.0824068 });
      expect(after[OTHER]).toMatchObject({ line: true, km: 0.6, gain: 9, level: 'easy' });
      const moved = await placeState();
      for (const [slug, [, , lat, lng]] of Object.entries(POINTS)) expect(moved[slug]).toEqual([lat, lng]);
      const { rows: archived } = await pool.query<{ slug: string; coords: number[][] }>(
        `SELECT r.slug, a.geometry->'coordinates' AS coords FROM route_geometry_archive a
           JOIN kamchatka_routes r ON r.id::text = a.route_id::text WHERE r.slug = ANY($1::text[]) AND a.geometry IS NOT NULL`, [routes]);
      expect(Object.fromEntries(archived.map((r) => [r.slug, r.coords]))).toEqual(
        Object.fromEntries(Object.entries(LINES).map(([slug, l]) => [slug, l.coords])));
      const { distanceNotWithheldSql, lineNotWithheldSql } = await import('@/lib/routes/distance-decision');
      const { rows: marks } = await pool.query(
        `SELECT DISTINCT ${distanceNotWithheldSql()} AS distance, ${lineNotWithheldSql()} AS line FROM kamchatka_routes WHERE slug = ANY($1::text[])`, [Object.keys(LINES)]);
      expect(marks).toEqual([{ distance: false, line: false }]);
      await pool.query(MIGRATION_1627);
      expect(await routeState()).toEqual(after);

      // «Лёгкий» без записанного источника — тоже посчитан по линии.
      await seed({ source: null });
      await pool.query(MIGRATION_1627);
      const unsourced = await routeState();
      for (const slug of Object.keys(LINES)) expect(unsourced[slug]).toMatchObject({ level: null, meta: null });

      // Сложности не было — решения о ней нет: пересчёт по новому треку открыт.
      await seed({ source: null });
      await pool.query(`UPDATE kamchatka_routes SET difficulty = NULL, metadata = metadata - 'difficulty' WHERE slug = $1`, [BYSTR]);
      await pool.query(MIGRATION_1627);
      expect((await routeState())[BYSTR]).toMatchObject({ line: false, level: null, source: null });

      // Новый трек, своя точка и сложность из паспорта остаются.
      const TRACK = [[159.05, 56.01, 270], [159.088203, 56.0239968, 280]];
      await seed({ line: TRACK, point: [53.02, 158.64], source: 'passport' });
      await pool.query(MIGRATION_1627);
      const kept = await routeState();
      expect(kept[BYSTR]).toMatchObject({ line: true, km: 0.5, lat: 56.0228042 });
      expect(kept['vulkan-karymskiy']).toMatchObject({ line: false, level: 'easy', meta: 'Лёгкий' });
      expect((await placeState())['sopka-nikolskaya']).toEqual([53.02, 158.64]);
      await clean();
    });

    it('1637: линия, которая к цели не ведёт, снята, точки-заглушки заменены, исправленное человеком остаётся', async () => {
      const lines = [...MIGRATION_1637.matchAll(/^  \('([a-z0-9-]+)',\s+([\d.]+),\s+([\d.]+),\s+([\d.]+),\s+([\d.]+),\s+([\d.]+|NULL)\)/gm)]
        .map(([, slug, x1, y1, x2, y2, km]) => ({ slug, from: [Number(x1), Number(y1)], to: [Number(x2), Number(y2)], km: km === 'NULL' ? null : Number(km) }));
      const points = [...MIGRATION_1637.matchAll(/^  \('([a-z0-9-]+)',\s+([\d.]+),\s+([\d.]+),\s+([\d.]+),\s+([\d.]+)\)[,;]\s+--/gm)]
        .map(([, slug, wasLat, wasLng, lat, lng]) => ({ slug, was: [Number(wasLat), Number(wasLng)], now: [Number(lat), Number(lng)] }));
      expect(lines).toHaveLength(14);
      expect(points).toHaveLength(11);
      const LINKS: Array<[string, string, string]> = [
        ['verhne-paratunskie-termalnye-istochniki-marshrut', 'a1790195-607a-4c75-b12b-f11bdabc6ef0', '75ae94a5-b7aa-4358-9d94-6073f909915d'],
        ['visitkamchatka-calm-waterfall', 'acb8f5d3-9b44-48ec-9a81-1c8c71e451b9', 'a532f015-d208-48d7-8a26-01345a0e1edc'],
      ];
      const PEREVAL = 'avachinskij-pereval-baza-3-vulkana';
      const slugs = [...new Set([...lines, ...points].map((r) => r.slug)), ...LINKS.map(([slug]) => slug)];
      const clean = async () => {
        await pool.query('DELETE FROM route_waypoints WHERE route_id::text IN (SELECT id::text FROM kamchatka_routes WHERE slug = ANY($1))', [slugs]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
      };
      const setLine = (slug: string, from: number[], to: number[], km: number) => pool.query(
        `UPDATE kamchatka_routes SET geometry = $2::jsonb, distance_km = $3, elevation_gain_m = 58, difficulty = 'easy', difficulty_source = 'computed_v1', metadata = '{"track":[[1,2]],"difficulty":"Лёгкий"}'::jsonb WHERE slug = $1`,
        [slug, JSON.stringify({ type: 'LineString', source: 'osm', coordinates: [from, to] }), km]);
      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, geometry IS NOT NULL AS line, metadata ? 'track' AS copy, metadata->>'line_source' AS mark, distance_km::float8 AS km, elevation_gain_m AS gain,
                difficulty AS level, metadata->>'difficulty' AS meta, lat::float8 AS lat, lng::float8 AS lng, updated_at::text AS stamp,
                (SELECT array_agg(w.place_id::text ORDER BY w.position) FROM route_waypoints w WHERE w.route_id::text = kr.id::text) AS places
           FROM kamchatka_routes kr WHERE slug = ANY($1)`, [slugs])).rows.map((r) => [r.slug, r]));

      await clean();
      for (const slug of slugs) await route(slug, `Маршрут ${slug}`, 'Текст.');
      for (const l of lines) await setLine(l.slug, l.from, l.to, l.km ?? 36);
      await pool.query(`UPDATE kamchatka_routes SET difficulty = 'hard', difficulty_source = NULL, metadata = '{}'::jsonb WHERE slug = 'visitkamchatka-viluch-volcano'`);
      for (const p of points) await pool.query('UPDATE kamchatka_routes SET lat = $2, lng = $3 WHERE slug = $1', [p.slug, ...p.was]);
      for (const [slug, far, own] of LINKS) {
        for (const [position, id] of [own, far].entries()) {
          await pool.query(`INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
                            VALUES ($1::uuid, gen_random_uuid(), $2::text, $2::text, 53, 158, TRUE, 'hot_spring') ON CONFLICT DO NOTHING`, [id, `mesto-1637-${id.slice(0, 8)}`]);
          await pool.query(`INSERT INTO route_waypoints (route_id, place_id, position, link_kind) SELECT id, $2::uuid, $3, 'waypoint' FROM kamchatka_routes WHERE slug = $1`, [slug, id, position]);
        }
      }
      await pool.query(MIGRATION_1637);
      const after = await state();
      for (const l of lines) expect(after[l.slug], l.slug).toMatchObject({ line: false, copy: false, mark: 'owner-decision', gain: null, km: l.km === null ? 36 : null });
      expect(after[PEREVAL]).toMatchObject({ level: null, meta: null });
      expect(after['visitkamchatka-viluch-volcano']).toMatchObject({ level: 'hard' });
      for (const p of points) expect([after[p.slug].lat, after[p.slug].lng], p.slug).toEqual(p.now);
      for (const [slug, , own] of LINKS) expect(after[slug].places, slug).toEqual([own]);
      await pool.query(MIGRATION_1637);
      expect(await state()).toEqual(after);

      // Другая линия, точка человека и длина с пометкой остаются.
      await setLine('visitkamchatka-viluch-volcano', [158.158364, 52.661314], [158.282, 52.705], 6);
      await setLine(PEREVAL, lines[2]!.from, lines[2]!.to, 5);
      await pool.query(`UPDATE kamchatka_routes SET distance_note = 'в одну сторону', lat = 53.28, lng = 158.77 WHERE slug = $1`, [PEREVAL]);
      await pool.query(MIGRATION_1637);
      const own = await state();
      expect(own['visitkamchatka-viluch-volcano']).toMatchObject({ line: true, km: 6, gain: 58 });
      expect(own[PEREVAL]).toMatchObject({ line: false, km: 5, lat: 53.28, lng: 158.77 });
      await clean();
      await pool.query(`DELETE FROM places WHERE slug LIKE 'mesto-1637-%'`);
    });

    it('1637: тёзка с точкой-заглушкой сведён с главным местом, связь маршрута и имена переехали', async () => {
      const [TWIN, KEEP] = ['4d46f8c3-c8c6-442e-8f73-02e683fd5f15', 'c7c9f572-5e78-4d4f-a9ee-d0182eb313d6'];
      const slugs = ['trassa-1637-a', 'trassa-1637-b'];
      const clean = async () => {
        await pool.query('DELETE FROM route_waypoints WHERE place_id::text = ANY($1)', [[TWIN, KEEP]]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
        await pool.query('DELETE FROM place_aliases WHERE place_id = ANY($1)', [[TWIN, KEEP]]);
        await pool.query('DELETE FROM places WHERE id::text = $1', [TWIN]);
        await pool.query('DELETE FROM places WHERE id::text = $1', [KEEP]);
      };
      const place = (id: string, name: string, lat: number, lng: number) => pool.query(
        `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
         VALUES ($1::uuid, gen_random_uuid(), $2::text, $3::text, $4, $5, TRUE, 'hot_spring')`, [id, name, `mesto-${id.slice(0, 8)}`, lat, lng]);
      const link = (slug: string, id: string) => pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) SELECT id, $2::uuid, 1, 'waypoint' FROM kamchatka_routes WHERE slug = $1`, [slug, id]);
      const links = async () => (await pool.query(
        `SELECT kr.slug, w.place_id::text AS place FROM route_waypoints w JOIN kamchatka_routes kr ON kr.id::text = w.route_id::text WHERE kr.slug = ANY($1) ORDER BY 1, 2`, [slugs])).rows;
      const twin = async () => (await pool.query('SELECT is_visible, merged_into_id::text AS into FROM places WHERE id::text = $1', [TWIN])).rows[0];

      await clean();
      await place(TWIN, 'Термальные источники Налычева', 53.6167, 158.8333);
      for (const slug of slugs) await route(slug, `Маршрут ${slug}`, 'Текст.');
      await link(slugs[0]!, TWIN);
      await link(slugs[1]!, TWIN);
      await pool.query(`INSERT INTO place_aliases (place_id, alias) VALUES ($1, 'Термальные источники Нальчева')`, [TWIN]);

      // Главного места нет — тёзка остаётся на витрине.
      await pool.query(MIGRATION_1637);
      expect(await twin()).toEqual({ is_visible: true, into: null });

      await place(KEEP, 'Налычевские термальные источники', 53.5104417, 158.7595914);
      await link(slugs[1]!, KEEP);
      for (let run = 0; run < 2; run += 1) {
        await pool.query(MIGRATION_1637);
        expect(await twin()).toEqual({ is_visible: false, into: KEEP });
        expect(await links()).toEqual(slugs.map((slug) => ({ slug, place: KEEP })));
        const names = (await pool.query('SELECT place_id, alias FROM place_aliases WHERE place_id = ANY($1) ORDER BY alias', [[TWIN, KEEP]])).rows;
        expect(names).toEqual(['Термальные источники Налычева', 'Термальные источники Нальчева'].sort().map((alias) => ({ place_id: KEEP, alias })));
      }
      await clean();
    });

    it('1639: места вне досягаемости сняты с точек пути, своя точка остаётся; линия парка Налычево снята один раз', async () => {
      const pairs = [...MIGRATION_1639.matchAll(/^\s+\('([a-z0-9-]+)',\s+'([0-9a-f-]{36})'\)/gm)].map(([, slug, place]) => ({ slug: slug!, place: place! }));
      expect(pairs).toHaveLength(6);
      const PARK = 'prirodnyy-park-nalychevo';
      const OWN = '16390000-0000-4000-8000-000000000001';
      const slugs = [...new Set(pairs.map((p) => p.slug)), PARK];
      const ids = [...new Set(pairs.map((p) => p.place)), OWN];
      const clean = async () => {
        await pool.query('DELETE FROM route_waypoints WHERE route_id::text IN (SELECT id::text FROM kamchatka_routes WHERE slug = ANY($1))', [slugs]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
        await pool.query(`DELETE FROM places WHERE slug LIKE 'mesto-1639-%'`);
      };
      const link = (slug: string, id: string, kind: string) => pool.query(
        `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) SELECT id, $2::uuid, 1, $3::text FROM kamchatka_routes WHERE slug = $1`, [slug, id, kind]);
      const links = async (slug: string) => (await pool.query(
        `SELECT w.place_id::text AS place FROM route_waypoints w JOIN kamchatka_routes kr ON kr.id::text = w.route_id::text WHERE kr.slug = $1`, [slug])).rows.map((r) => r.place);
      const setLine = (to: number[]) => pool.query(
        `UPDATE kamchatka_routes SET geometry = $2::jsonb, distance_km = 21.1, elevation_gain_m = 69 WHERE slug = $1`,
        [PARK, JSON.stringify({ type: 'LineString', source: 'osm', coordinates: [[159.2700474, 53.1899567], to] })]);
      const park = async () => (await pool.query(
        `SELECT geometry IS NOT NULL AS line, distance_km::float8 AS km, elevation_gain_m AS gain, lat::float8 AS lat, lng::float8 AS lng, updated_at::text AS stamp FROM kamchatka_routes WHERE slug = $1`, [PARK])).rows[0];

      await clean();
      for (const slug of slugs) await route(slug, `Маршрут ${slug}`, 'Текст.');
      for (const id of ids) {
        await pool.query(`INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
                          VALUES ($1::uuid, gen_random_uuid(), $2::text, $2::text, 53, 158, TRUE, 'other') ON CONFLICT DO NOTHING`, [id, `mesto-1639-${id.slice(0, 8)}`]);
      }
      for (const p of pairs) await link(p.slug, p.place, 'unknown');
      for (const slug of new Set(pairs.map((p) => p.slug))) await link(slug, OWN, 'unknown');
      await setLine([159.440613, 53.2758824]);
      await pool.query('UPDATE kamchatka_routes SET lat = 53.214421, lng = 159.247224 WHERE slug = $1', [PARK]);

      await pool.query(MIGRATION_1639);
      for (const slug of new Set(pairs.map((p) => p.slug))) expect(await links(slug), slug).toEqual([OWN]);
      const after = await park();
      expect(after).toMatchObject({ line: false, km: null, gain: null, lat: 53.4571927, lng: 158.8887989 });
      await pool.query(MIGRATION_1639);
      expect(await park()).toEqual(after);

      // Связь, которую человек разметил точкой пути, и другая линия остаются.
      await link(pairs[0]!.slug, pairs[0]!.place, 'waypoint');
      await setLine([158.8887989, 53.4571927]);
      await pool.query(MIGRATION_1639);
      expect(await links(pairs[0]!.slug)).toContain(pairs[0]!.place);
      expect(await park()).toMatchObject({ line: true, km: 21.1, gain: 69 });
      await clean();
    });

    it('1641: двойники сведены с главными карточками, чужие линии сняты, летний Дыгерен заполнен по паспорту', async () => {
      const { resolveMergedRoute } = await import('@/lib/routes/resolve-route-ref');
      const pairs = [...MIGRATION_1641.matchAll(/^\s+\('([a-z0-9-]+)',\s+'([a-z0-9-]+)'\)/gm)].map(([, twin, keep]) => ({ twin: twin!, keep: keep! }));
      expect(pairs).toHaveLength(20);
      const keeps = [...new Set(pairs.map((p) => p.keep))];
      const [OSTRAYA, WINTER, SUMMER] = ['idealnyj-vyhodnoj', 'visitkamchatka-volcano-dygeren', 'gora-dygeren-olengende-marshrut'] as const;
      const slugs = [...pairs.map((p) => p.twin), ...keeps, OSTRAYA, WINTER, SUMMER];
      expect(new Set(slugs).size).toBe(slugs.length);
      const PEAK = '16410000-0000-4000-8000-000000000001';
      const partner = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Компания 1641', 'operator', '{}'::jsonb) RETURNING id::text`)).rows[0]!.id;
      const clean = async () => {
        await pool.query('DELETE FROM operator_tours WHERE operator_id::text = $1', [partner]);
        await pool.query('DELETE FROM route_waypoints WHERE route_id::text IN (SELECT id::text FROM kamchatka_routes WHERE slug = ANY($1))', [slugs]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
        await pool.query(`DELETE FROM places WHERE slug = 'koryakskaya-sopka' OR id::text = $1`, [PEAK]);
      };
      const setLine = (slug: string, from: number[], to: number[], km: number, note: string | null) => pool.query(
        `UPDATE kamchatka_routes SET geometry = $2::jsonb, distance_km = $3, distance_note = $4, elevation_gain_m = 900 WHERE slug = $1`,
        [slug, JSON.stringify({ type: 'LineString', source: 'gpx', coordinates: [from, to] }), km, note]);
      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, is_visible AS seen, geometry IS NOT NULL AS line, distance_km::float8 AS km, distance_note AS note, elevation_gain_m AS gain, season, duration_days AS days,
                metadata->>'season' AS meta_season, official_passport_url AS passport, mchs_registration_required AS mchs, park_name AS park,
                description, lat::float8 AS lat, lng::float8 AS lng, updated_at::text AS stamp
           FROM kamchatka_routes WHERE slug = ANY($1)`, [slugs])).rows.map((r) => [r.slug, r]));

      await clean();
      for (const slug of slugs) await route(slug, `Маршрут ${slug}`, slug === SUMMER ? null : 'Текст.');
      await pool.query(`INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
                        VALUES ($1::uuid, gen_random_uuid(), 'Корякская сопка', 'koryakskaya-sopka', 53.32, 158.71, TRUE, 'volcano')`, [PEAK]);
      await pool.query(`INSERT INTO route_waypoints (route_id, place_id, position, link_kind)
                        SELECT id, $1::uuid, 1, 'nearby' FROM kamchatka_routes WHERE slug = 'vulkan-koryakskiy'`, [PEAK]);
      await pool.query(`INSERT INTO operator_tours (operator_id, title, base_price, route_id)
                        SELECT $1::uuid, 'Тур 1641', 5000, id FROM kamchatka_routes WHERE slug = $2`, [partner, pairs[0]!.twin]);
      await setLine(OSTRAYA, [158.382253647, 53.18919333], [158.132936954, 53.157167716], 19.6, null);
      await pool.query('UPDATE kamchatka_routes SET lat = 53.1628029, lng = 158.2102919 WHERE slug = $1', [OSTRAYA]);
      const dyger = [[158.71651061810553, 55.92415066435933], [158.79704704508185, 55.828594118356705]] as const;
      await setLine(WINTER, [...dyger[0]], [...dyger[1]], 17, 'в одну сторону');
      await setLine(SUMMER, [...dyger[0]], [...dyger[1]], 22.77, null);

      await pool.query(MIGRATION_1641);
      const after = await state();
      for (const p of pairs) {
        expect(after[p.twin].seen, p.twin).toBe(false);
        expect(after[p.keep].seen, p.keep).toBe(true);
        expect(await resolveMergedRoute(p.twin)).toBe(p.keep);
      }
      expect((await pool.query(
        'SELECT kr.slug FROM operator_tours t JOIN kamchatka_routes kr ON kr.id::text = t.route_id::text WHERE t.operator_id::text = $1', [partner])).rows).toEqual([{ slug: pairs[0]!.keep }]);
      expect((await pool.query('SELECT link_kind FROM route_waypoints WHERE place_id::text = $1', [PEAK])).rows).toEqual([{ link_kind: 'waypoint' }]);
      expect(after[OSTRAYA]).toMatchObject({ seen: true, line: false, km: null, gain: null, lat: 53.1193436, lng: 158.1984091 });
      // Длина зимнего — из паспорта и остаётся, уходит только летняя линия через вершину.
      expect(after[WINTER]).toMatchObject({ seen: true, line: false, km: 17, note: 'в одну сторону', gain: null });
      expect(after[SUMMER]).toMatchObject({
        seen: true, line: true, km: 21, note: 'в одну сторону', days: 2, mchs: true, park: 'Природный парк «Быстринский»',
        season: 'лето - осень; июнь - сентябрь', meta_season: 'лето - осень; июнь - сентябрь',
      });
      expect(after[SUMMER].description).toMatch(/^Двухдневный пеший маршрут из Эссо/);
      await pool.query(MIGRATION_1641);
      expect(await state()).toEqual(after);

      // Главная карточка скрыта человеком — двойник не прячется; другая линия и написанный текст остаются.
      await pool.query('UPDATE kamchatka_routes SET is_visible = FALSE WHERE slug = $1', [pairs[0]!.keep]);
      await pool.query('UPDATE kamchatka_routes SET is_visible = TRUE, merged_into_id = NULL WHERE slug = $1', [pairs[0]!.twin]);
      await setLine(WINTER, [...dyger[0]], [158.7, 55.9], 17, 'в одну сторону');
      await pool.query(`UPDATE kamchatka_routes SET description = 'Написал человек.' WHERE slug = $1`, [SUMMER]);
      await pool.query(MIGRATION_1641);
      const kept = await state();
      expect(kept[pairs[0]!.twin].seen).toBe(true);
      expect(kept[WINTER].line).toBe(true);
      expect(kept[SUMMER].description).toBe('Написал человек.');
      await clean();
    });

    it('1645: места без описания получают текст с источником; свой текст и решение владельца остаются; карточка маршрута берёт текст места из своего имени', async () => {
      const { loadRouteDetail } = await import('@/lib/routes/route-detail');
      const texts = await placeTextsOf(MIGRATION_1645, 52);

      const SLUGS = ['opala', 'uzon', 'kozelskij', 'konradi'];
      await pool.query('DELETE FROM places WHERE slug = ANY($1)', [SLUGS]);
      const OWN = 'Свой текст о кальдере Узон, который написал человек для карточки места.';
      const ark: Record<string, string> = {};
      for (const [slug, name, description] of [['opala', 'Опала', null], ['uzon', 'Узон', OWN], ['kozelskij', 'Козельский', null], ['konradi', 'Конради', '']] as const) {
        const { rows } = await pool.query<{ ark: string }>(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, location_type, description, is_visible)
           VALUES ('p1645-' || $1::text, gen_random_uuid(), $2, $1::text, 52.5, 157.3, 'volcano', $3, TRUE) RETURNING ark_id::text AS ark`, [slug, name, description]);
        ark[slug] = rows[0].ark;
      }
      await pool.query(`INSERT INTO description_provenance (entity_id, entity_kind, written_by, chars) VALUES ($1::uuid, 'place', 'owner-decision', 0)`, [ark.kozelskij]);

      const state = async () => Object.fromEntries((await pool.query<{ slug: string; d: string | null }>(
        'SELECT slug, description AS d FROM places WHERE slug = ANY($1)', [SLUGS])).rows.map((r) => [r.slug, r.d]));
      const journal = async () => (await pool.query(
        `SELECT p.slug, dp.written_by AS by, dp.chars = char_length(p.description) AS whole, dp.facts_given AS facts
           FROM description_provenance dp JOIN places p ON p.ark_id = dp.entity_id
          WHERE p.slug = ANY($1) AND dp.written_by <> 'owner-decision' ORDER BY p.slug`, [SLUGS])).rows;
      await pool.query(MIGRATION_1645);
      const after = await state();
      const want = (slug: string) => texts.find((t) => t.slug === slug)!;
      expect(after).toEqual({ opala: want('opala').txt, konradi: want('konradi').txt, uzon: OWN, kozelskij: null });
      const wrote = await journal();
      expect(wrote).toEqual(['konradi', 'opala'].map((slug) => ({ slug, by: 'fact-correction', whole: true, facts: want(slug).src })));
      await pool.query(MIGRATION_1645);
      expect(await state()).toEqual(after);
      expect(await journal()).toEqual(wrote);

      const card = async (title: string, description: string | null, kind: string) => {
        const { rows } = await pool.query<{ id: string; card: string }>(
          `INSERT INTO kamchatka_routes (category, title, is_visible, description) VALUES ('trekking', $1::text, TRUE, $2)
           RETURNING id::text, COALESCE(ark_id, id)::text AS card`, [title, description]);
        await pool.query(`INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, 'p1645-opala', 0, $2)`, [rows[0].id, kind]);
        const detail = await loadRouteDetail(rows[0].card, { explain: false, countView: false });
        if (detail.kind !== 'found') throw new Error(`карточка «${title}» не прочиталась`);
        return (detail.data as { goalPlace: { name: string; slug: string; paragraphs: string[] } | null }).goalPlace;
      };
      expect(await card('Вулкан Опала (восхождение)', null, 'unknown'))
        .toEqual({ name: 'Опала', slug: 'opala', paragraphs: want('opala').txt.split('\n') });
      expect(await card('Вулкан Опала', 'Описание самого маршрута по паспорту.', 'waypoint')).toBeNull();
      expect(await card('Вулкан Опала, соседняя тропа', null, 'waypoint')).toBeNull();
      expect(await card('Вулкан Опала', null, 'nearby')).toBeNull();
    });

    it('1646: ещё десять мест; пустое получает текст и строку «По материалам», своё остаётся', async () => {
      const { loadPlaceDetail } = await import('@/lib/places/place-detail');
      const texts = await placeTextsOf(MIGRATION_1646, 10);
      const OWN = 'Свой текст об озере Высоком, который написал человек для карточки места.';
      await pool.query('DELETE FROM places WHERE slug = ANY($1)', [texts.map((t) => t.slug)]);
      for (const t of texts) {
        await pool.query(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, location_type, description, is_visible)
           VALUES ('p1646-' || $1::text, gen_random_uuid(), $1::text, $1::text, 53, 158, 'cape', $2, TRUE)`, [t.slug, t.slug === 'ozero-vysokoe' ? OWN : null]);
      }
      const read = async () => Object.fromEntries((await pool.query<{ slug: string; d: string | null }>(
        'SELECT slug, description AS d FROM places WHERE slug = ANY($1)', [texts.map((t) => t.slug)])).rows.map((r) => [r.slug, r.d]));
      const want = Object.fromEntries(texts.map((t) => [t.slug, t.slug === 'ozero-vysokoe' ? OWN : t.txt]));
      for (let run = 0; run < 2; run += 1) {
        await pool.query(MIGRATION_1646);
        expect(await read()).toEqual(want);
      }
      const { rows: [cape] } = await pool.query<{ ark: string }>(`SELECT ark_id::text AS ark FROM places WHERE slug = 'mys-mayachnyj'`);
      const card = (await loadPlaceDetail(cape.ark, { countView: false })).body as { data: { descriptionMaterials: { url: string }[] } };
      expect(card.data.descriptionMaterials.map((m) => m.url)).toEqual(texts.find((t) => t.slug === 'mys-mayachnyj')!.src);
    });

    it('1648: 14 текстов, чистые имена, три дубля влиты вместе со связями, безымянная точка скрыта', async () => {
      const { resolveMergedTarget } = await import('@/lib/places/aliases');
      const texts = await placeTextsOf(MIGRATION_1648, 14);
      const NAMES: Record<string, [string, string]> = {
        'nizhnesemyachinskie-goryachie-istochniki': ['Нижнесемячинские горячие источники', 'Нижне-Семячикские горячие источники'],
        'chyornoe-ozero-black-lake': ['Чёрное озеро    ( Black Lake )', 'Чёрное озеро'],
        'buhta-treugolka': ['бухта Треуголка', 'Бухта Треуголка'],
        'sopka-bliznets': ['Имя, которое исправил человек', 'Имя, которое исправил человек'],
      };
      const TWINS: [string, string][] = [
        ['vidovka-na-gore-verblyud', 'ekstruziya-verblyud'],
        ['vidovka-na-sopke-ostraya', 'gora-ostraya'],
        ['smotrovaya-na-mutnovskij-vulkan-tochka-v', 'smotrovaya-na-mutnovskij-vulkan-tochka-a'],
      ];
      const KEEP_IDS: Record<string, string> = {
        'ekstruziya-verblyud': '32aa0d20-10d9-4fbb-a1f7-b90f327b7687',
        'gora-ostraya': 'bb31c825-ee4b-4d23-ad3e-a6de2848ae09',
        'smotrovaya-na-mutnovskij-vulkan-tochka-a': 'af573b5a-3e9d-4832-aa3a-1137cd66a8f0',
      };
      const slugs = [...new Set([...texts.map((t) => t.slug), ...Object.keys(NAMES), ...TWINS.flat(), 'samoe-goryachee-mesto'])];
      await pool.query('DELETE FROM places WHERE slug = ANY($1) OR id = ANY($2)', [slugs, Object.values(KEEP_IDS)]);
      const ids: Record<string, string> = {};
      for (const slug of slugs) {
        ids[slug] = (await pool.query<{ id: string }>(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, location_type, is_visible)
           VALUES (COALESCE($3::text, gen_random_uuid()::text), gen_random_uuid(), $1, $2, 53, 158, 'cape', TRUE) RETURNING id`,
          [NAMES[slug]?.[0] ?? slug, slug, KEEP_IDS[slug] ?? null])).rows[0]!.id;
      }
      const route = async (slug: string) => (await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible) VALUES ('trekking', $1, $1, TRUE) RETURNING id::text`, [slug])).rows[0]!.id;
      const link = (r: string, slug: string, kind: string) => pool.query(
        'INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, 0, $3)', [r, ids[slug], kind]);
      const both = await route('t1648-both');
      const only = await route('t1648-only');
      await link(both, 'gora-ostraya', 'nearby');
      await link(both, 'vidovka-na-sopke-ostraya', 'waypoint');
      await link(only, 'vidovka-na-sopke-ostraya', 'waypoint');

      for (let run = 0; run < 2; run += 1) {
        await pool.query(MIGRATION_1648);
        const { rows } = await pool.query<{ slug: string; name: string; d: string | null; v: boolean; m: string | null }>(
          'SELECT slug, name, description AS d, is_visible AS v, merged_into_id::text AS m FROM places WHERE slug = ANY($1)', [slugs]);
        const at = Object.fromEntries(rows.map((r) => [r.slug, r]));
        for (const t of texts) expect(at[t.slug]!.d, t.slug).toBe(t.txt);
        for (const [slug, [, now]] of Object.entries(NAMES)) expect(at[slug]!.name).toBe(now);
        for (const [twin, keep] of TWINS) {
          expect(at[twin]).toMatchObject({ v: false, m: ids[keep] });
          expect(at[keep]).toMatchObject({ v: true, m: null });
          expect((await resolveMergedTarget(twin))?.canonical).toBe(keep);
        }
        expect(at['samoe-goryachee-mesto']).toMatchObject({ v: false, m: null });
        const { rows: links } = await pool.query(
          'SELECT route_id::text AS r, place_id AS p, link_kind AS k FROM route_waypoints WHERE route_id::text = ANY($1) ORDER BY route_id::text = $2', [[both, only], both]);
        expect(links).toEqual([only, both].map((r) => ({ r, p: ids['gora-ostraya'], k: 'waypoint' })));
      }
      const { rows: aliases } = await pool.query<{ alias: string }>(
        'SELECT alias FROM place_aliases WHERE place_id = ANY($1) ORDER BY alias', [Object.values(ids)]);
      // Псевдоним пишется, где имя отличается не только регистром.
      expect(aliases.map((a) => a.alias).sort()).toEqual(
        ['Нижнесемячинские горячие источники', 'Чёрное озеро ( Black Lake )', ...TWINS.map(([t]) => t)].sort());
    });

    it('1656: два двойника влиты, имена, роды и районы исправлены, пустое получает текст; чужая правка остаётся', async () => {
      const { resolveMergedTarget } = await import('@/lib/places/aliases');
      const { loadPlaceDetail } = await import('@/lib/places/place-detail');
      const sql = readFileSync(join(process.cwd(), 'migrations/1656_map_places_names_zones_twins.sql'), 'utf-8');
      const KIREUN = '665b0ff6-b1e0-45c8-ac6d-f62045e1f9c7';
      const FALLS = '6967fa4e-3c56-414c-9b60-a077b663e481';
      type Row = { name?: string; type?: string; zone?: string | null; d?: string | null; id?: string; at?: [number, number] };
      const HUMAN = 'Свой текст о мысе Кекурном, который написал человек для карточки места.';
      const BEFORE: Record<string, Row> = {
        'nizhnekireunskie-istochniki': { id: KIREUN, d: 'Нижнекиреунские источники, или Малый Ключ, — одна из пяти групп Киреунских источников.' },
        'malye-kireunskie-istochniki': { name: 'Малые Киреунские источники' },
        'vodopad-tahkoloch': { id: FALLS, d: 'Водопад на реке Тахколоч — текст карточки остаётся прежним.' },
        'vodopad-gornyj-massiv-vachkazhets': { name: 'Водопад, горный массив Вачкажец' },
        'vodopad-u-mutnovskogo-vid-1': { name: 'Водопад у Мутновского (вид 1)' },
        'itelmenskaya-derevnya-etnoturizm': { name: 'Ительменская деревня — этнотуризм', at: [52.65, 157.8] },
        timonovskie: { name: 'Тимоновские' },
        fumarola: { name: 'Фумарола' },
        'reka-kamchatka-rybalka': { name: 'Имя, которое исправил человек' },
        'avachinskij-pereval': { type: 'mountain' },
        'yaponskij-most': { type: 'viewpoint' },
        'vulkan-kronotskij-kronotskaya-sopka': { zone: 'avachinsky' },
        'vulkan-krashennikova': { zone: 'northern' },
        'lavovaya-pad': { zone: null },
        'talovskie-goryachie-istochniki': { d: 'Таловские источники называют ещё Краеведческими: так их назвал краевед.' },
        'ozero-tahkoloch': { d: null },
        'mys-kekurnyj': { d: HUMAN },
      };
      const slugs = Object.keys(BEFORE);
      await pool.query('DELETE FROM places WHERE slug = ANY($1) OR id = ANY($2)', [slugs, [KIREUN, FALLS]]);
      const ids: Record<string, string> = {};
      for (const [slug, r] of Object.entries(BEFORE)) {
        ids[slug] = (await pool.query<{ id: string }>(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, location_type, zone, description, is_visible)
           VALUES (COALESCE($1::text, gen_random_uuid()::text), gen_random_uuid(), $2, $3, $4, $5, $6, $7, $8, TRUE) RETURNING id`,
          [r.id ?? null, r.name ?? slug, slug, r.at?.[0] ?? 53, r.at?.[1] ?? 158, r.type ?? 'cape', r.zone ?? null, r.d ?? null])).rows[0]!.id;
      }
      const route = (await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible) VALUES ('trekking', 't1656', 't1656', TRUE) RETURNING id::text`)).rows[0]!.id;
      await pool.query(`INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, 0, 'waypoint')`, [route, ids['vodopad-gornyj-massiv-vachkazhets']]);
      await pool.query(`INSERT INTO articles (slug, title, body) VALUES ('vodopady', 'Водопады', 'прежний текст') ON CONFLICT (slug) DO NOTHING`);
      for (const f of ['1471_articles_rewritten_texts', '1560_kronoki_np_articles_parki_klyuchi_vodopady', '1607_articles_no_november_snapshot', '1650_tour_program_places_waterfall_twin']) {
        await pool.query(readFileSync(join(process.cwd(), `migrations/${f}.sql`), 'utf-8'));
      }

      const read = async () => ({
        places: Object.fromEntries((await pool.query<{ slug: string }>(
          `SELECT slug, name, location_type AS type, zone, description AS d, is_visible AS v, merged_into_id::text AS m, updated_at::text AS u
             FROM places WHERE slug = ANY($1)`, [slugs])).rows.map(({ slug, ...r }) => [slug, r])) as Record<string, Record<string, unknown>>,
        journal: (await pool.query(
          `SELECT p.slug, dp.written_by AS by, dp.chars = char_length(p.description) AS whole FROM description_provenance dp
             JOIN places p ON p.ark_id = dp.entity_id WHERE p.slug = ANY($1) ORDER BY 1`, [slugs])).rows,
        links: (await pool.query('SELECT place_id AS p, link_kind AS k FROM route_waypoints WHERE route_id::text = $1', [route])).rows,
        aliases: (await pool.query<{ a: string }>('SELECT alias AS a FROM place_aliases WHERE place_id = ANY($1)', [Object.values(ids)])).rows.map((r) => r.a).sort(),
        article: (await pool.query<{ body: string }>(`SELECT body FROM articles WHERE slug = 'vodopady'`)).rows[0]!.body,
      });
      try {
        expect((await read()).article).toContain('В подборке Ведара 13 водопадов');
        await pool.query(sql);
        const first = await read();
        const at = first.places;
        for (const [twin, keep] of [['malye-kireunskie-istochniki', 'nizhnekireunskie-istochniki'], ['vodopad-gornyj-massiv-vachkazhets', 'vodopad-tahkoloch']] as const) {
          expect(at[twin]).toMatchObject({ v: false, m: ids[keep] });
          expect((await resolveMergedTarget(twin))?.canonical).toBe(keep);
        }
        expect(first.links).toEqual([{ p: FALLS, k: 'waypoint' }]);
        for (const slug of ['vodopad-u-mutnovskogo-vid-1', 'itelmenskaya-derevnya-etnoturizm']) expect(at[slug]).toMatchObject({ v: false, m: null });
        expect([at.timonovskie!.name, at.fumarola!.name, at['reka-kamchatka-rybalka']!.name])
          .toEqual(['Тимоновские источники', 'Фумарола вулкана Мутновский', 'Имя, которое исправил человек']);
        // Прежнее имя находится поиском; родовое слово «Фумарола» псевдонимом не стало.
        expect(first.aliases).toEqual(['Водопад, горный массив Вачкажец', 'Малые Киреунские источники', 'Тимоновские'].sort());
        expect([at['avachinskij-pereval']!.type, at['yaponskij-most']!.type]).toEqual(['pass', 'viewpoint']);
        expect([at['vulkan-kronotskij-kronotskaya-sopka']!.zone, at['vulkan-krashennikova']!.zone, at['lavovaya-pad']!.zone]).toEqual(['eastern', 'northern', 'avachinsky']);
        expect(at['vodopad-tahkoloch']!.d).toBe(BEFORE['vodopad-tahkoloch']!.d);
        expect(at['mys-kekurnyj']!.d).toBe(HUMAN);
        expect(at['nizhnekireunskie-istochniki']!.d).toContain('прямо у выхода купаться нельзя');
        expect(at['talovskie-goryachie-istochniki']!.d).toMatch(/^Таловские источники — [^]*Краеведческие источники — это другое место/);
        expect(first.journal).toEqual(['nizhnekireunskie-istochniki', 'ozero-tahkoloch', 'talovskie-goryachie-istochniki'].map((slug) => ({ slug, by: 'fact-correction', whole: true })));
        const { rows: [lake] } = await pool.query<{ ark: string }>(`SELECT ark_id::text AS ark FROM places WHERE slug = 'ozero-tahkoloch'`);
        const card = (await loadPlaceDetail(lake!.ark, { countView: false })).body as { data: { descriptionMaterials: { url: string }[] } };
        expect(card.data.descriptionMaterials.map((m) => m.url)).toEqual(['https://visitkamchatka.ru/routes/gornyy-massiv-vachkazhets/', 'https://ru.wikipedia.org/wiki/Вачкажец']);

        expect(first.article).not.toMatch(/vodopad-gornyj|вид 1|у Мутновского,|13 (мест|водопад)|водопад Вачкажца|каньона Студёный/);
        const list = /В подборку входят ([^\n[]*)/.exec(first.article)![1]!;
        expect(list).toBe('Белые водопады, Верхний паратунский водопад, водопады Бабий камень, Ольга, Опасный (Мутновский), Снежный барс (Спокойный), Тахколоч, Фобос, Щитовой, водопады каньона реки Студёной и Сосновские (Киселевские) водопады ');
        expect(first.article).toContain('В подборке Ведара 11 водопадов');
        expect(first.article).toContain('| 48 км, к западу [2] | есть [2] |');

        await pool.query(sql);
        expect(await read()).toEqual(first);
      } finally {
        await pool.query('DELETE FROM kamchatka_routes WHERE id::text = $1', [route]);
        await pool.query('DELETE FROM place_aliases WHERE place_id = ANY($1)', [Object.values(ids)]);
        await pool.query('DELETE FROM description_provenance dp USING places p WHERE p.ark_id = dp.entity_id AND p.slug = ANY($1)', [slugs]);
        await pool.query('DELETE FROM places WHERE slug = ANY($1)', [slugs]);
        await pool.query(`DELETE FROM articles WHERE slug = 'vodopady'`);
      }
    });

    it('1669: часы снегохода сняты, способ дописан к длине, «треккинг» — только там, где идут', async () => {
      const sql = readFileSync(join(process.cwd(), 'migrations/1669_route_travel_mode_by_passport.sql'), 'utf-8');
      const V = 'visitkamchatka-';
      const seed: Array<[string, number, string | null, number | null]> = [
        ['talovsk-centre', 12, 'в одну сторону', 1], ['lake-topolov-winter', 14, 'в одну сторону', 3],
        ['kozel-volcano-summer', 80, null, 4], ['ukp-tranzit', 37, 'в одну сторону', 2],
        ['nalychevo-tranzit', 23, null, 3], ['olga', 45, 'в одну сторону', null],
        // Человек успел поправить: часы и длина другие.
        ['aagskiye', 12, 'в одну сторону', 8], ['teploe-lake-summer', 40, null, 3],
      ];
      const GAN = 'ganalskie-vostryaki-2';
      const PASS = 'vilyuchinskij-pereval-marshrut';
      for (const s of [GAN, PASS]) await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [s]);
      await route(GAN, 'Ганальские востряки', null);
      await pool.query('UPDATE kamchatka_routes SET distance_km = 31, duration_hours = 6 WHERE slug = $1', [GAN]);
      await route(PASS, 'Вилючинский перевал', 'На перевале стоят три тотема.\nМаршрут пеший, по тропе, на целый день.');
      for (const [s, km, note, hours] of seed) {
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [V + s]);
        await route(V + s, V + s, 'Описание.');
        await pool.query(
          `UPDATE kamchatka_routes SET distance_km = $2, distance_note = $3, duration_hours = $4, activity_type = 'trekking' WHERE slug = $1`,
          [V + s, km, note, hours]);
      }
      const state = async () => Object.fromEntries((await pool.query<{ slug: string }>(
        `SELECT slug, distance_note AS note, duration_hours::float AS hours, activity_type AS act, updated_at
           FROM kamchatka_routes WHERE slug = ANY($1)`, [seed.map(([s]) => V + s)])).rows.map((r) => [r.slug.slice(V.length), r]));
      await pool.query(sql);
      const after = await state();
      const two = async () => (await pool.query<{ km: number; hours: number | null; description: string | null; logged: number }>(
        `SELECT distance_km::float AS km, duration_hours::float AS hours, description, updated_at,
                (SELECT COUNT(*)::int FROM description_provenance dp
                  WHERE dp.entity_id = COALESCE(kr.ark_id, kr.id) AND dp.written_by = 'fact-correction') AS logged
           FROM kamchatka_routes kr WHERE slug = ANY($1) ORDER BY slug`, [[GAN, PASS]])).rows;
      const pair = await two();
      expect(pair[0]).toMatchObject({ km: 31, hours: null });
      expect(pair[1]!.description).toBe('На перевале стоят три тотема.\nПешком по тропе маршрут занимает целый день. По официальному паспорту на перевал едут на машине или снегоходе: 76 км в обе стороны, 4–5 часов.');
      expect(pair[1]!.logged).toBe(1);
      expect(after['talovsk-centre']).toMatchObject({ note: 'в одну сторону', hours: null, act: 'trekking' });
      expect(after['lake-topolov-winter']).toMatchObject({ hours: null });
      expect(after['kozel-volcano-summer']).toMatchObject({ note: 'в обе стороны, на машине', hours: 4, act: 'other' });
      // Вулкан без занятия плитка подписала бы «Восхождение на вулкан».
      const { knownActivityLabel } = await import('@/lib/tours/labels');
      expect(knownActivityLabel(after['kozel-volcano-summer'].act)).toBe('Маршрут');
      expect(after['ukp-tranzit']).toMatchObject({ note: 'в одну сторону, на машине', hours: 2, act: null });
      expect(after['nalychevo-tranzit']).toMatchObject({ note: 'на снегоходе', hours: 3, act: 'snowmobile' });
      expect(after['olga']).toMatchObject({ note: 'в одну сторону, по морю', act: 'boat_trip' });
      expect(after['aagskiye']).toMatchObject({ hours: 8 });
      expect(after['teploe-lake-summer']).toMatchObject({ note: null });
      await pool.query(sql);
      expect(await state()).toEqual(after);
      expect(await two()).toEqual(pair);
    });

    it('1657: маяк влит в мыс Маячный — маршруты, отзыв, псевдоним и два снимка на мысе, повтор ничего не меняет', async () => {
      const { resolveMergedTarget } = await import('@/lib/places/aliases');
      const sql = readFileSync(join(process.cwd(), 'migrations/1657_lighthouse_into_cape_mayachny.sql'), 'utf-8');
      const CAPE = '3268583a-05e0-4f59-8d2c-a87a69be14a6';
      const LIGHT = '0aa97c3c-c4d7-496d-a879-7fa065d7f8de';
      const OLD = 'c1657000-0000-4000-8000-000000000001';
      const ids = [CAPE, LIGHT, OLD];
      // ark_id нарочно не равен id: отзывы и снимки ссылаются на него, связи и слияние — на id.
      const ark = (id: string) => `a${id.slice(1)}`;
      const arks = ids.map(ark);
      const clean = async () => {
        await pool.query(`DELETE FROM kamchatka_routes WHERE slug = ANY($1)`, [['t1657a', 't1657b']]);
        await pool.query('DELETE FROM reviews WHERE place_id::text = ANY($1)', [arks]);
        await pool.query('DELETE FROM place_aliases WHERE place_id = ANY($1)', [ids]);
        await pool.query('DELETE FROM place_gallery_photos WHERE ark_id::text = ANY($1)', [arks]);
        await pool.query('DELETE FROM ai_route_images WHERE route_id::text = ANY($1)', [arks]);
        await pool.query('DELETE FROM places WHERE id = ANY($1) OR slug = ANY($2)', [ids, ['mys-mayachnyj', 'mayak-petropavlovskij', 'staryj-mayak-1657']]);
      };
      await clean();
      try {
        for (const [id, name, slug] of [[CAPE, 'Мыс Маячный', 'mys-mayachnyj'], [LIGHT, 'Маяк Петропавловский', 'mayak-petropavlovskij'], [OLD, 'Старый маяк', 'staryj-mayak-1657']] as const) {
          await pool.query(
            `INSERT INTO places (id, ark_id, name, slug, lat, lng, location_type, is_visible) VALUES ($1::text, $4::uuid, $2, $3, 52.887866, 158.709018, 'cape', TRUE)`, [id, name, slug, ark(id)]);
        }
        await pool.query('UPDATE places SET is_visible = FALSE, merged_into_id = $1::uuid WHERE id = $2', [LIGHT, OLD]);
        const route = async (slug: string) => (await pool.query<{ id: string }>(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible) VALUES ('trekking', $1, $1, TRUE) RETURNING id::text`, [slug])).rows[0]!.id;
        const [a, b] = [await route('t1657a'), await route('t1657b')];
        const link = (r: string, p: string, k: string) => pool.query(
          'INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, $3, $4)', [r, p, p === CAPE ? 0 : 1, k]);
        await link(a, LIGHT, 'waypoint');
        await link(b, CAPE, 'nearby');
        await link(b, LIGHT, 'waypoint');
        await pool.query(`INSERT INTO reviews (place_id, rating, comment) VALUES ($1::uuid, 5, 'отзыв 1657')`, [ark(LIGHT)]);
        await pool.query(readFileSync(join(process.cwd(), 'migrations/977_lighthouse_owner_photos.sql'), 'utf-8'));
        await pool.query(
          `INSERT INTO place_gallery_photos (ark_id, position, width, height, caption, s3_key) VALUES ($1::uuid, 6, 1, 1, 'кадр мыса', 'k1657')`, [ark(CAPE)]);

        const read = async () => ({
          places: (await pool.query('SELECT slug, is_visible AS v, merged_into_id::text AS m, updated_at::text AS u FROM places WHERE id = ANY($1) ORDER BY slug', [ids])).rows,
          links: (await pool.query('SELECT place_id AS p, link_kind AS k FROM route_waypoints WHERE route_id::text = ANY($1) ORDER BY route_id::text = $2', [[a, b], b])).rows,
          reviews: (await pool.query('SELECT place_id::text AS p FROM reviews WHERE place_id::text = ANY($1)', [arks])).rows,
          aliases: (await pool.query('SELECT place_id AS p, alias AS a FROM place_aliases WHERE place_id = ANY($1)', [ids])).rows,
          photos: (await pool.query('SELECT position AS n, caption AS c, s3_key AS k FROM place_gallery_photos WHERE ark_id = $1::uuid ORDER BY 1', [ark(CAPE)])).rows,
        });
        await pool.query(sql);
        const first = await read();
        expect(first.places).toMatchObject([
          { slug: 'mayak-petropavlovskij', v: false, m: CAPE }, { slug: 'mys-mayachnyj', v: true, m: null }, { slug: 'staryj-mayak-1657', v: false, m: CAPE }]);
        expect((await resolveMergedTarget('mayak-petropavlovskij'))?.canonical).toBe('mys-mayachnyj');
        expect(first.links).toEqual([{ p: CAPE, k: 'waypoint' }, { p: CAPE, k: 'waypoint' }]);
        expect(first.reviews).toEqual([{ p: ark(CAPE) }]);
        expect(first.aliases).toEqual([{ p: CAPE, a: 'Маяк Петропавловский' }]);
        expect(first.photos).toEqual([
          { n: 6, c: 'кадр мыса', k: 'k1657' },
          { n: 7, c: 'Башня маяка крупно, горит огонь', k: expect.stringContaining('226d5f1e') },
          { n: 8, c: 'Обрыв мыса и кекур с чайками', k: expect.stringContaining('5bf26a60') }]);
        await pool.query(sql);
        expect(await read()).toEqual(first);
      } finally {
        await clean();
      }
    });

    it('1651: пустые описания водопада и нарзанов получают текст с источником, своё остаётся', async () => {
      const texts = await placeTextsOf(MIGRATION_1651, 2);
      const OWN = 'Свой текст о водопаде, который написал человек для карточки маршрута.';
      const route = async (slug: string, d: string | null) => (await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, description) VALUES ('trekking', $1, $1, TRUE, $2) RETURNING id::text`, [slug, d])).rows[0]!.id;
      await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [texts.map((t) => t.slug)]);
      const ids = await Promise.all(texts.map((t) => route(t.slug, null)));
      for (let run = 0; run < 2; run += 1) {
        await pool.query(MIGRATION_1651);
        for (const [i, t] of texts.entries()) {
          const { rows } = await pool.query<{ d: string; n: number }>(
            `SELECT description AS d, (SELECT COUNT(*)::int FROM description_provenance WHERE entity_id = COALESCE(kr.ark_id, kr.id)) AS n
               FROM kamchatka_routes kr WHERE id::text = $1`, [ids[i]]);
          expect(rows[0]).toEqual({ d: t.txt, n: 1 });
        }
      }
      // Оба паспорта водопада требуют регистрации в МЧС; у нарзанов паспорта нет — флаг не выдуман.
      const flags = (await pool.query<{ slug: string; f: boolean | null; p: string | null }>(
        'SELECT slug, mchs_registration_required AS f, mchs_phone AS p FROM kamchatka_routes WHERE id::text = ANY($1) ORDER BY slug DESC', [ids])).rows;
      expect(flags[0]).toEqual({ slug: 'vilyuchinskij-vodopad', f: true, p: '+7 (4152) 30-10-81' });
      expect(flags[1]!.f).not.toBe(true);
      await pool.query('UPDATE kamchatka_routes SET description = $2 WHERE id::text = $1', [ids[0], OWN]);
      await pool.query(MIGRATION_1651);
      expect((await pool.query<{ d: string }>('SELECT description AS d FROM kamchatka_routes WHERE id::text = $1', [ids[0]])).rows[0]!.d).toBe(OWN);
    });

    it('1652: семь описаний по паспортам, МЧС — только где паспорт сказал «да», парк и сезон — где пусто или неверно', async () => {
      const texts = await placeTextsOf(MIGRATION_1652, 7);
      const KEPT = 'Описание Белых скал, у которого источник уже записан, миграция не трогает.';
      const slugs = [...texts.map((t) => t.slug), 'belye-skaly-marshrut', 'vulkan-vilyuchinskij-marshrut', 'vilyuchinskij-pereval-marshrut'];
      await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
      for (const slug of slugs) {
        const winter = slug.startsWith('dimshikanskij') || slug.startsWith('kanon');
        await pool.query(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible, description, season, park_name)
           VALUES ('trekking', $1::text, $1::text, TRUE, $2, $3, $4)`,
          [slug, texts.some((t) => t.slug === slug) ? null : KEPT, winter ? 'winter' : null, slug.startsWith('kanon') ? 'Свой парк' : null]);
      }
      for (let run = 0; run < 2; run += 1) {
        await pool.query(MIGRATION_1652);
        const { rows } = await pool.query<{ slug: string; d: string; f: boolean | null; p: string | null; park: string | null; s: string | null; n: number }>(
          `SELECT slug, description AS d, mchs_registration_required AS f, mchs_phone AS p, park_name AS park, season AS s,
                  (SELECT COUNT(*)::int FROM description_provenance WHERE entity_id = COALESCE(kr.ark_id, kr.id)) AS n
             FROM kamchatka_routes kr WHERE slug = ANY($1)`, [slugs]);
        const at = Object.fromEntries(rows.map((r) => [r.slug, r]));
        for (const t of texts) expect(at[t.slug], t.slug).toMatchObject({ d: t.txt, n: 1 });
        for (const slug of slugs.slice(7)) expect(at[slug], slug).toMatchObject({ d: KEPT, n: 0 });
        const required = rows.filter((r) => r.f === true);
        expect(required.map((r) => r.slug).sort()).toEqual(['belye-skaly-marshrut', 'ekstruziya-verblyud-2', 'ozero-ikar-2',
          'ozero-kotelnoe-marshrut', 'vilyuchinskij-pereval-marshrut', 'vulkan-vilyuchinskij-marshrut']);
        expect(new Set(required.map((r) => r.p))).toEqual(new Set(['+7 (4152) 30-10-81']));
        expect(at['ozero-ikar-2']!.park).toBe('Природный парк «Быстринский»');
        expect(at['ekstruziya-verblyud-2']!.park).toBeNull();
        expect(at['kanon-snoubordistov-marshrut']).toMatchObject({ park: 'Свой парк', s: 'июнь - октябрь; декабрь - апрель' });
        expect(at['ozero-ovalnoe-marshrut']!.s).toBeNull();
      }
    });

    it('карточка места без описания берёт текст маршрута своего имени — только с записанным источником (30.12)', async () => {
      const { loadPlaceRouteText } = await import('@/lib/places/route-text');
      const { loadPlaceDetail } = await import('@/lib/places/place-detail');
      const TEXT = 'Мыс Пробный стоит у входа в бухту.\nСвязи здесь нет, воду берут с собой.';
      const LINK = 'https://visitkamchatka.ru/x.pdf';
      const made = async (n: number, opts: { by?: string; facts?: string[]; chars?: number; kind?: string; title?: string; own?: string }) => {
        const pk = `prt-${n}`;
        await pool.query('DELETE FROM places WHERE id = $1', [pk]);
        const { rows: [place] } = await pool.query<{ ark: string }>(
          `INSERT INTO places (id, ark_id, name, slug, lat, lng, location_type, description, is_visible)
           VALUES ($1::text, gen_random_uuid(), 'Мыс Пробный', $1::text, 52.8, 158.7, 'cape', $2, TRUE) RETURNING ark_id::text AS ark`, [pk, opts.own ?? null]);
        const { rows: [route] } = await pool.query<{ id: string }>(
          `INSERT INTO kamchatka_routes (category, title, slug, is_visible, description) VALUES ('trekking', $1::text, $2::text, TRUE, $3) RETURNING id::text`,
          [opts.title ?? 'Мыс Пробный', `prt-route-${n}`, TEXT]);
        await pool.query(`INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES ($1::uuid, $2, 0, $3)`, [route.id, pk, opts.kind ?? 'waypoint']);
        if (opts.by) {
          await pool.query(
            `INSERT INTO description_provenance (entity_id, entity_kind, written_by, facts_given, chars) VALUES ($1::uuid, 'route', $2, $3::jsonb, $4)`,
            [route.id, opts.by, JSON.stringify(opts.facts ?? [LINK]), opts.chars ?? TEXT.length]);
        }
        return { ark: place.ark, read: () => loadPlaceRouteText(pk, { name: 'Мыс Пробный', locationType: 'cape' }) };
      };
      const cardOf = async (ark: string) => {
        const res = await loadPlaceDetail(ark, { countView: false });
        return (res.body as { data: { routeText: unknown; descriptionMaterials: unknown } }).data;
      };
      const good = await made(1, { by: 'fact-correction' });
      const want = { title: 'Мыс Пробный', href: '/routes/prt-route-1', paragraphs: TEXT.split('\n') };
      expect(await good.read()).toEqual(want);
      expect(await cardOf(good.ark)).toMatchObject({ routeText: want, descriptionMaterials: [] });

      const OWN = 'Своё описание мыса с источником, оно и показывается.';
      const own = await made(2, { by: 'fact-correction', own: OWN });
      await pool.query(`INSERT INTO description_provenance (entity_id, entity_kind, written_by, facts_given, chars) VALUES ($1::uuid, 'place', 'fact-correction', $2::jsonb, $3)`,
        [own.ark, JSON.stringify([LINK]), OWN.length]);
      expect(await cardOf(own.ark)).toMatchObject({ routeText: null, descriptionMaterials: [{ url: LINK }] });

      for (const [n, opts] of [
        [3, { by: 'editor-ai' }], [4, {}], [5, { by: 'fact-correction', facts: ['со слов'] }],
        [6, { by: 'fact-correction', chars: 5 }], [7, { by: 'fact-correction', kind: 'nearby' }], [8, { by: 'fact-correction', title: 'Бухта Пробная' }],
      ] as const) {
        const m = await made(n, { ...opts, facts: 'facts' in opts ? [...opts.facts] : undefined });
        expect(await m.read(), JSON.stringify(opts)).toBeNull();
      }
    });

    it('1643: Дранкинские источники на своём месте; карточки с названиями-лозунгами сведены, скрыты или названы по пути', async () => {
      const { resolveMergedRoute } = await import('@/lib/routes/resolve-route-ref');
      const { judgeRouteTitle } = await import('@/lib/routes/title-standard');
      const pairs = [...MIGRATION_1643.matchAll(/^\s+\('([a-z0-9-]+)',\s+'([a-z0-9-]+)'\)/gm)].map(([, twin, keep]) => ({ twin: twin!, keep: keep! }));
      const names = [...MIGRATION_1643.matchAll(/^\s+\('([a-z0-9-]+)',\s+'([А-Яа-яёЁ][^']*)',\s+'([^']+)'\)/gm)].map(([, slug, was, title]) => ({ slug: slug!, was: was!, title: title! }));
      expect([pairs.length, names.length]).toEqual([11, 8]);
      for (const n of names) expect(judgeRouteTitle(n.title), n.title).toEqual({ ok: true, violations: [] });
      const hidden = ['kamchatka-marshrut', 'volshebnyj-mir-zimy', 'zdes-nachinaetsya-rossiya-marshrut', 'peshij-tur-po-kamchatke-marshrut'];
      const DRANKA = 'drankinskie-termalnye-istochniki-marshrut';
      const slugs = [...pairs.map((p) => p.twin), ...new Set(pairs.map((p) => p.keep)), ...names.map((n) => n.slug), ...hidden, DRANKA];
      expect(new Set(slugs).size).toBe(slugs.length);
      const SPRING = 'ba171170-b1ba-4c2a-9d06-efcf6a8534cd';
      const VALLEY = '16430000-0000-4000-8000-000000000001';
      const CAVES = '16430001-0000-4000-8000-000000000001';
      const SNOW = '16430002-0000-4000-8000-000000000001';
      const clean = async () => {
        await pool.query('DELETE FROM route_waypoints WHERE route_id::text IN (SELECT id::text FROM kamchatka_routes WHERE slug = ANY($1))', [slugs]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
        await pool.query('DELETE FROM places WHERE id::text = ANY($1)', [[SPRING, VALLEY, CAVES, SNOW]]);
      };
      const place = (id: string, name: string, lat: number, lng: number) => pool.query(
        `INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
         VALUES ($1::uuid, gen_random_uuid(), $2::text, 'mesto-1643-' || left($1::text, 8), $3, $4, TRUE, 'hot_spring')`, [id, name, lat, lng]);
      const state = async () => ({
        routes: Object.fromEntries((await pool.query(
          'SELECT slug, title, is_visible AS seen, updated_at::text AS stamp FROM kamchatka_routes WHERE slug = ANY($1)', [slugs])).rows.map((r) => [r.slug, r])),
        spring: (await pool.query('SELECT lat::float8 AS lat, lng::float8 AS lng FROM places WHERE id::text = $1', [SPRING])).rows[0],
        links: (await pool.query(
          `SELECT kr.slug, rw.place_id::text AS place, rw.link_kind AS kind FROM route_waypoints rw JOIN kamchatka_routes kr ON kr.id::text = rw.route_id::text
            WHERE kr.slug = ANY($1) AND kr.is_visible ORDER BY kr.slug`, [slugs])).rows,
      });

      await clean();
      const was = new Map(names.map((n) => [n.slug, n.was]));
      for (const slug of slugs) await route(slug, was.get(slug) ?? `Маршрут ${slug}`, null);
      await place(SPRING, 'Дранкинские термальные источники', 56.9169, 162.0553);
      await place(VALLEY, 'Парящая долина', 54.325697, 159.968984);
      await place(CAVES, 'Лавовые пещеры вулкана Горелый', 52.6, 158.05);
      await place(SNOW, 'Снежная долина', 52.77, 158.2);
      for (const [slug, id] of [['paryashchaya-dolina-2', VALLEY], ['lavovye-peshchery-vulkana-gorelyj-marshrut', CAVES], ['snezhnaya-dolina-2', SNOW]]) {
        await pool.query(`INSERT INTO route_waypoints (route_id, place_id, position, link_kind)
                          SELECT id, $2::uuid, 0, 'waypoint' FROM kamchatka_routes WHERE slug = $1`, [slug, id]);
      }

      await pool.query(MIGRATION_1643);
      const after = await state();
      for (const p of pairs) {
        expect(after.routes[p.twin].seen, p.twin).toBe(false);
        expect(after.routes[p.keep].seen, p.keep).toBe(true);
        expect(await resolveMergedRoute(p.twin)).toBe(p.keep);
      }
      for (const slug of hidden) expect(after.routes[slug].seen, slug).toBe(false);
      for (const n of names) expect(after.routes[n.slug]).toMatchObject({ title: n.title, seen: true });
      expect(after.spring).toEqual({ lat: 58.8621, lng: 161.7447 });
      expect(after.links).toEqual([
        { slug: DRANKA, place: SPRING, kind: 'waypoint' },
        { slug: 'progulka-po-lesu-snezhnaya-dolina', place: SNOW, kind: 'waypoint' },
        { slug: 'verhne-semyachikskie-termalnye-istochniki-marshrut', place: VALLEY, kind: 'waypoint' },
        { slug: 'visitkamchatka-pescher-gor', place: CAVES, kind: 'waypoint' },
      ]);
      await pool.query(MIGRATION_1643);
      expect(await state()).toEqual(after);

      // Правка человека остаётся: своя координата, своё имя, написанный текст.
      await pool.query('UPDATE places SET lat = 58.9, lng = 161.7 WHERE id::text = $1', [SPRING]);
      await pool.query(`UPDATE kamchatka_routes SET title = 'Имя от человека' WHERE slug = $1`, [names[0]!.slug]);
      await pool.query(`UPDATE kamchatka_routes SET description = 'Написал человек.', is_visible = TRUE WHERE slug = $1`, [hidden[0]]);
      await pool.query(MIGRATION_1643);
      const kept = await state();
      expect(kept.spring).toEqual({ lat: 58.9, lng: 161.7 });
      expect(kept.routes[names[0]!.slug].title).toBe('Имя от человека');
      expect(kept.routes[hidden[0]!].seen).toBe(true);
      await clean();
    });

    it('1635: последние описания без источника — по паспортам и порталам края либо сняты, точки-заглушки убраны', async () => {
      const { routeTextSource } = await import('@/lib/routes/description-source');
      const texts = [...MIGRATION_1635.matchAll(/\('([a-z0-9-]+)',\s+\$t\$([\s\S]*?)\$t\$,\s+\$t\$([\s\S]*?)\$t\$/g)].map(([, slug, start, text]) => ({ slug, start, text }));
      const gone = [...MIGRATION_1635.matchAll(/\('([a-z0-9-]+)', \$t\$([\s\S]*?)\$t\$\)/g)].map(([, slug, start]) => ({ slug, start }));
      expect(texts).toHaveLength(22);
      expect(gone).toHaveLength(8);
      expect(MIGRATION_1635).not.toContain('\uFFFD');
      const MAIN = 'voshozhdenie-na-avachinskij-vulkan';
      const CAPE = '13b38bca-5663-43e9-8719-f7a822831100';
      const slugs = [...texts, ...gone].map((r) => r.slug).concat(MAIN);
      const old = (r: { start: string }) => `${r.start} — общие слова без источника.`;
      const clean = async () => {
        await pool.query('DELETE FROM route_waypoints WHERE route_id::text IN (SELECT id::text FROM kamchatka_routes WHERE slug = ANY($1))', [slugs]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
      };
      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, description, description_withdrawn AS withdrawn, distance_km::float8 AS km, distance_note AS note, duration_hours::float8 AS hours,
                lat::float8 AS lat, lng::float8 AS lng, geometry IS NOT NULL AS line, metadata->'track' IS NOT NULL AS copy, metadata->>'line_source' AS line_mark,
                metadata->'withdrawn_line'->'track' IS NOT NULL AS copy_kept, official_passport_url AS passport, park_name AS park,
                COALESCE(mchs_registration_required, FALSE) AS mchs, updated_at,
                (SELECT count(*)::int FROM route_waypoints w WHERE w.route_id::text = kr.id::text) AS points
           FROM kamchatka_routes kr WHERE slug = ANY($1)`, [slugs])).rows.map((r) => [r.slug, r]));
      const journal = async (slug: string) => (await pool.query<{ by: string; chars: number; facts: unknown }>(
        `SELECT dp.written_by AS by, dp.chars, dp.facts_given AS facts FROM description_provenance dp
           JOIN kamchatka_routes r ON dp.entity_id::text = COALESCE(r.ark_id, r.id)::text WHERE r.slug = $1`, [slug])).rows;
      const line = `geometry = '{"type":"LineString","source":"waypoints_synthetic","coordinates":[[159.4,53.1],[159.3918096,53.1519218]]}'::jsonb, metadata = '{"track":[[53.1,159.4],[53.15,159.39]]}'::jsonb`;

      await clean();
      for (const r of [...texts, ...gone]) await route(r.slug, r.slug, old(r));
      await route(MAIN, 'Восхождение на Авачинский вулкан', null);
      await pool.query(`INSERT INTO places (id, ark_id, name, slug, lat, lng, is_visible, location_type)
                        VALUES ($1, gen_random_uuid(), 'Мыс Налычева', 'mys-nalycheva-1635', 53.15, 159.39, TRUE, 'cape') ON CONFLICT DO NOTHING`, [CAPE]);
      const PREV: Array<[string, string]> = [
        [MAIN, 'distance_km = 14, elevation_gain_m = 1859'],
        ['ozero-zelenoe-marshrut', 'distance_km = 4.86'],
        ['skaly-halaktyrskie-marshrut', 'distance_km = 5.6'],
        ['mys-mayachnyy', `distance_km = 20, duration_hours = 4, lat = 52.95, lng = 159.55, ${line}`],
        ['smotrovaya-s-vidom-na-tikhiy-okean', 'lat = 53, lng = 158.7'],
        ['ozero-prilivnoe-khalaktyrskiy-plyazh', 'lat = 53, lng = 158.7'],
        ['medvedi-kamchatki', 'lat = 54, lng = 162'],
        ['bukhta-tikhaya', `lat = 53.1, lng = 159.4, ${line}`],
        ['bukhta-tikhaya-morskaya-progulka', `lat = 53.1, lng = 159.4, ${line}`],
      ];
      for (const [slug, set] of PREV) await pool.query(`UPDATE kamchatka_routes SET ${set} WHERE slug = $1`, [slug]);
      await pool.query(`INSERT INTO route_waypoints (route_id, place_id, position)
                        SELECT id, $1, 0 FROM kamchatka_routes WHERE slug = 'bukhta-tikhaya'`, [CAPE]);
      await pool.query(MIGRATION_1635);
      const after = await state();
      for (const r of texts) {
        expect(after[r.slug], r.slug).toMatchObject({ description: r.text, withdrawn: old(r) });
        const [w, ...rest] = await journal(r.slug);
        expect(rest, r.slug).toEqual([]);
        expect(routeTextSource(w, [...r.text].length), r.slug).toBe('sourced');
      }
      for (const r of gone) expect(after[r.slug], r.slug).toMatchObject({ description: null, withdrawn: old(r) });
      expect(after[MAIN]).toMatchObject({ km: 7.5, note: 'в одну сторону', mchs: true, passport: expect.stringContaining('pasport_7_') });
      expect(after[MAIN].description).toMatch(/Разрешение парка не нужно/);
      const [mainNote] = await journal(MAIN);
      expect(routeTextSource(mainNote, [...after[MAIN].description].length)).toBe('sourced');
      expect(after['ozero-zelenoe-marshrut']).toMatchObject({ km: 6.1, note: 'в одну сторону', mchs: true });
      expect(after['skaly-halaktyrskie-marshrut']).toMatchObject({ km: 6.5, passport: expect.stringContaining('id=83767') });
      expect(after['mys-mayachnyy']).toMatchObject({ km: 20, note: 'в обе стороны, на машине', hours: 3, lat: 52.950833, lng: 158.683389, line: false, copy: false, copy_kept: true, line_mark: 'owner-decision' });
      expect(after['smotrovaya-s-vidom-na-tikhiy-okean']).toMatchObject({ lat: 52.950833, passport: null });
      expect(after['ozero-prilivnoe-khalaktyrskiy-plyazh']).toMatchObject({ lat: 52.94049, lng: 158.74055 });
      expect(after['lavovye-peshchery-vulkana-tolbachik-marshrut']).toMatchObject({ park: 'Природный парк «Ключевской»', mchs: true });
      for (const slug of ['bukhta-tikhaya', 'bukhta-tikhaya-morskaya-progulka']) {
        expect(after[slug], slug).toMatchObject({ copy: false, copy_kept: true, line_mark: 'owner-decision' });
      }
      for (const slug of ['bukhta-tikhaya', 'bukhta-tikhaya-morskaya-progulka', 'medvedi-kamchatki']) {
        expect(after[slug], slug).toMatchObject({ lat: null, lng: null, line: false, points: 0 });
      }
      await pool.query(MIGRATION_1635);
      expect(await state()).toEqual(after);
      for (const { slug } of texts) expect(await journal(slug), slug).toHaveLength(1);
      expect(await journal(MAIN)).toHaveLength(1);
      await clean();

      // Записанное человеком, решение владельца, своя точка и своя линия остаются.
      const kept = gone[0];
      const owned = gone[1];
      await route(kept.slug, 'Свой', 'Свой текст.');
      await route(MAIN, 'Главная', 'Свой текст о вулкане.');
      const id = await route(owned.slug, 'Решение', old(owned));
      await pool.query(
        `INSERT INTO description_provenance (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars)
         VALUES ($1, 'route', 'Решение', 'owner-decision', '[]'::jsonb, 0, 80)`, [id]);
      await route('bukhta-tikhaya', 'Тихая', 'Свой текст.');
      await pool.query(`UPDATE kamchatka_routes SET lat = 52.9, lng = 158.6, geometry = '{"type":"LineString","source":"gpx","coordinates":[[158.6,52.9],[158.61,52.91]]}'::jsonb WHERE slug = 'bukhta-tikhaya'`);
      await pool.query(MIGRATION_1635);
      const own = await state();
      expect(own[kept.slug].description).toBe('Свой текст.');
      expect(own[MAIN].description).toBe('Свой текст о вулкане.');
      expect(own[owned.slug].description).toBe(old(owned));
      expect(own['bukhta-tikhaya']).toMatchObject({ description: 'Свой текст.', lat: 52.9, line: true, line_mark: null });
      await clean();
    });

    it('1633: двадцать два описания и поля шести карточек — по паспортам и камчатским источникам, записанное человеком остаётся', async () => {
      const { routeTextSource } = await import('@/lib/routes/description-source');
      const rows = [...MIGRATION_1633.matchAll(/\('([a-z0-9-]+)',\s+\$t\$([\s\S]*?)\$t\$,\s+\$t\$([\s\S]*?)\$t\$/g)].map(([, slug, start, text]) => ({ slug, start, text }));
      expect(rows).toHaveLength(22);
      // Битая буква в начале прежнего текста — и маршрут молча остался бы со старым описанием.
      expect(MIGRATION_1633).not.toContain('\uFFFD');
      const slugs = rows.map((r) => r.slug);
      const old = (r: { start: string }) => `${r.start} — общие слова без источника.`;
      const clean = () => pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, description, description_withdrawn AS withdrawn, description_withdrawn_reason AS reason, updated_at
           FROM kamchatka_routes WHERE slug = ANY($1)`, [slugs])).rows.map((r) => [r.slug, r]));
      const journal = async (slug: string) => (await pool.query<{ by: string; chars: number; facts: unknown }>(
        `SELECT dp.written_by AS by, dp.chars, dp.facts_given AS facts FROM description_provenance dp
           JOIN kamchatka_routes r ON dp.entity_id::text = COALESCE(r.ark_id, r.id)::text WHERE r.slug = $1`, [slug])).rows;

      await clean();
      for (const r of rows) await route(r.slug, r.slug, old(r));
      const PINACHEVO = 'marshrut-pinachevo-tsentralnyy-25f624cb';
      const AVACHA = 'odnodnevnyj-pohod-k-avachinskomu-vulkanu';
      const MALKI = 'visitkamchatka-malkin-all-seasones';
      const PREV: Array<[string, string]> = [
        [PINACHEVO, 'distance_km = 37.83, lat = 53, lng = 159.5'],
        ['vulkashiki', 'distance_km = 24.9'],
        ['ozero-ilmagan-marshrut', 'distance_km = 19.55'],
        ['ozero-galyamaki-marshrut', 'distance_km = 36.08'],
        [AVACHA, `distance_km = 5, elevation_gain_m = 0, difficulty = 'medium', lat = 53.18, lng = 158.7, metadata = '{"difficulty":"Средняя"}'::jsonb`],
        [MALKI, 'distance_km = 4, elevation_gain_m = 36'],
      ];
      for (const [slug, set] of PREV) await pool.query(`UPDATE kamchatka_routes SET ${set} WHERE slug = $1`, [slug]);
      const fields = async (slug: string) => (await pool.query(
        `SELECT distance_km::float8 AS km, distance_note AS note, duration_days AS days, difficulty, metadata->>'difficulty' AS meta_difficulty, difficulty_source, elevation_gain_m AS gain,
                lat::float8 AS lat, lng::float8 AS lng, official_passport_url AS passport, COALESCE(mchs_registration_required, FALSE) AS mchs
           FROM kamchatka_routes WHERE slug = $1`, [slug])).rows[0];
      await pool.query(MIGRATION_1633);
      const after = await state();
      expect(await fields(PINACHEVO)).toMatchObject({ km: 39, days: 2, lat: 53.352222, lng: 158.388611, mchs: true, passport: expect.stringContaining('pasport_1_pinachevo') });
      expect(await fields(AVACHA)).toMatchObject({ km: 7.5, note: 'в одну сторону', gain: null, difficulty: null, meta_difficulty: null, difficulty_source: 'owner-decision', lat: 53.26, passport: expect.stringContaining('pasport_7_') });
      expect(await fields(MALKI)).toMatchObject({ km: 240, note: 'в обе стороны, на машине', gain: null, mchs: true });
      expect(after[MALKI].description).toMatch(/зарегистрировать группу в МЧС/);
      expect(await fields('vulkashiki')).toMatchObject({ km: 33, days: 2 });
      expect(await fields('ozero-ilmagan-marshrut')).toMatchObject({ km: 20, note: 'в одну сторону' });
      expect(await fields('ozero-galyamaki-marshrut')).toMatchObject({ km: 37, days: 5 });
      expect(await fields('paratunka')).toMatchObject({ passport: null, mchs: false });
      for (const r of rows) {
        expect(after[r.slug], r.slug).toMatchObject({ description: r.text, withdrawn: old(r) });
        expect(after[r.slug].reason, r.slug).toMatch(/миграция 1633$/);
        const [w, ...rest] = await journal(r.slug);
        expect(rest, r.slug).toEqual([]);
        expect(routeTextSource(w, [...r.text].length), r.slug).toBe('sourced');
      }
      await pool.query(MIGRATION_1633);
      expect(await state()).toEqual(after);
      for (const slug of slugs) expect(await journal(slug), slug).toHaveLength(1);
      await clean();

      const [mine, owned] = rows;
      await route(AVACHA, 'Своя длина', 'Свой текст о вулкане.');
      await pool.query(`UPDATE kamchatka_routes SET distance_km = 9, elevation_gain_m = 1500, difficulty = 'hard' WHERE slug = $1`, [AVACHA]);
      await route(mine.slug, 'Свой', 'Свой текст.');
      const id = await route(owned.slug, 'Решение', old(owned));
      await pool.query(
        `INSERT INTO description_provenance (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars)
         VALUES ($1, 'route', 'Решение', 'owner-decision', '[]'::jsonb, 0, 80)`, [id]);
      await pool.query(MIGRATION_1633);
      const kept = await state();
      expect(await fields(AVACHA)).toMatchObject({ km: 9, gain: 1500, difficulty: 'hard', passport: null });
      expect(kept[mine.slug]).toMatchObject({ description: 'Свой текст.', withdrawn: null });
      expect(kept[owned.slug]).toMatchObject({ description: old(owned), withdrawn: null });
      await clean();
    });

    it('1631: двадцать девять описаний заменены текстом по камчатским источникам, текст человека и решение владельца остаются', async () => {
      const { routeTextSource } = await import('@/lib/routes/description-source');
      const rows = [...MIGRATION_1631.matchAll(/\('([a-z0-9-]+)',\s+\$t\$([\s\S]*?)\$t\$,\s+\$t\$([\s\S]*?)\$t\$/g)].map(([, slug, start, text]) => ({ slug, start, text }));
      expect(rows).toHaveLength(29);
      // Битая буква в начале прежнего текста — и маршрут молча остался бы со старым описанием.
      expect(MIGRATION_1631).not.toContain('\uFFFD');
      const slugs = rows.map((r) => r.slug);
      const old = (r: { start: string }) => `${r.start} — общие слова без источника.`;
      const clean = () => pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, description, description_withdrawn AS withdrawn, description_withdrawn_reason AS reason, updated_at
           FROM kamchatka_routes WHERE slug = ANY($1)`, [slugs])).rows.map((r) => [r.slug, r]));
      const journal = async (slug: string) => (await pool.query<{ by: string; chars: number; facts: unknown }>(
        `SELECT dp.written_by AS by, dp.chars, dp.facts_given AS facts FROM description_provenance dp
           JOIN kamchatka_routes r ON dp.entity_id::text = COALESCE(r.ark_id, r.id)::text WHERE r.slug = $1`, [slug])).rows;

      await clean();
      for (const r of rows) await route(r.slug, r.slug, old(r));
      await pool.query(MIGRATION_1631);
      const after = await state();
      for (const r of rows) {
        expect(after[r.slug], r.slug).toMatchObject({ description: r.text, withdrawn: old(r) });
        expect(after[r.slug].reason, r.slug).toMatch(/миграция 1631$/);
        const [w, ...rest] = await journal(r.slug);
        expect(rest, r.slug).toEqual([]);
        expect(routeTextSource(w, [...r.text].length), r.slug).toBe('sourced');
      }
      await pool.query(MIGRATION_1631);
      expect(await state()).toEqual(after);
      for (const slug of slugs) expect(await journal(slug), slug).toHaveLength(1);
      await clean();

      const [mine, owned] = rows;
      await route(mine.slug, 'Свой', 'Свой текст.');
      const id = await route(owned.slug, 'Решение', old(owned));
      await pool.query(
        `INSERT INTO description_provenance (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars)
         VALUES ($1, 'route', 'Решение', 'owner-decision', '[]'::jsonb, 0, 80)`, [id]);
      await pool.query(MIGRATION_1631);
      const kept = await state();
      expect(kept[mine.slug]).toMatchObject({ description: 'Свой текст.', withdrawn: null });
      expect(kept[owned.slug]).toMatchObject({ description: old(owned), withdrawn: null });
      await clean();
    });

    it('1630: пять выдуманных описаний заменены текстом с источником, у пути под скалами сказано, что склон осыпается, своё остаётся', async () => {
      const { routeTextSource } = await import('@/lib/routes/description-source');
      const OLD: Record<string, string> = {
        'hodutkinskie-termalnye-istochniki-marshrut': 'Ходуткинские термальные источники представляют собой группу естественных горячих ключей, расположенных в труднодоступной зоне.',
        'etnicheskoe-stojbishche-kajnyran-marshrut': 'Треккинг к этническому стойбищу Кайныран — это возможность совместить активный отдых. Объект, вероятно, расположен в удаленной зоне.',
        'mayak-bolsheretskij-marshrut': 'Треккинг к Маяку Большерецкому представляет собой путешествие к одному из объектов.',
        'sopka-nikolskaya-2': 'Сопка Никольская — природное возвышение в Камчатском крае, рекомендованное для треккинга.',
        'mys-zhupanova': 'Мыс Жупанова — это треккинговый маршрут на Камчатке, который проходит по территории.',
      };
      const NEW: Record<string, RegExp> = {
        'hodutkinskie-termalnye-istochniki-marshrut': /85–100 °C/,
        'etnicheskoe-stojbishche-kajnyran-marshrut': /Раздольный/,
        'mayak-bolsheretskij-marshrut': /1956 года/,
        'sopka-nikolskaya-2': /крутой и осыпается/,
        'mys-zhupanova': /Кроноцкого залива/,
      };
      const slugs = Object.keys(OLD);
      const clean = () => pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1)', [slugs]);
      const state = async () => Object.fromEntries((await pool.query(
        `SELECT slug, description, description_withdrawn AS withdrawn, description_withdrawn_reason AS reason, updated_at
           FROM kamchatka_routes WHERE slug = ANY($1)`, [slugs])).rows.map((r) => [r.slug, r]));
      const journal = async (slug: string) => (await pool.query<{ by: string; chars: number; facts: unknown }>(
        `SELECT dp.written_by AS by, dp.chars, dp.facts_given AS facts FROM description_provenance dp
           JOIN kamchatka_routes r ON dp.entity_id::text = COALESCE(r.ark_id, r.id)::text WHERE r.slug = $1`, [slug])).rows;

      await clean();
      for (const [slug, text] of Object.entries(OLD)) await route(slug, slug, text);
      const HILL = '51598b80-6b92-48d9-beb4-019f824524c9';
      const MEMORIAL = 'f1a2b3c4-d5e6-4789-abcd-ef0123456789';
      const ADVICE = {
        [HILL]: 'К вершине ведёт дорога. От площади по узкой полосе каменистого пляжа под западными склонами можно пройти до лестницы, которая поднимается к перешейку между сопкой и мысом Сигнальным.',
        [MEMORIAL]: 'Памятники — на склонах. К перешейку можно пройти и от центральной площади — по каменистому пляжу под западными склонами до лестницы, которая поднимается к нему.',
      };
      for (const [id, access] of Object.entries(ADVICE)) {
        await pool.query(
          `INSERT INTO places (id, name, slug, lat, lng, location_type, access_info) VALUES ($1::text, 'Место 1630 ' || $1::text, 'mesto-1630-' || $1::text, 53.02, 158.64, 'mountain', $2)
           ON CONFLICT (id) DO UPDATE SET access_info = EXCLUDED.access_info`, [id, access]);
      }
      const SUP = 'visitkamchatka-sup-nikolskaya';
      const SUP_TEXT = 'Прогулка на сапбордах по Авачинской бухте вдоль Никольской сопки в Петропавловске-Камчатском. Туда и обратно 4,3 км.';
      await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [SUP]);
      await route(SUP, 'SUP-маршрут вдоль сопки Никольской', SUP_TEXT);
      await pool.query(MIGRATION_1630);
      const after = await state();
      for (const [slug, text] of Object.entries(OLD)) {
        expect(after[slug].withdrawn, slug).toBe(text);
        expect(after[slug].reason, slug).toMatch(/миграция 1630$/);
      }
      for (const [slug, fact] of Object.entries(NEW)) {
        expect(after[slug].description, slug).toMatch(fact);
        expect(after[slug].description, slug).not.toMatch(/вероятно|Треккинг/);
        const [w, ...rest] = await journal(slug);
        expect(rest, slug).toEqual([]);
        expect(routeTextSource(w, [...after[slug].description].length), slug).toBe('sourced');
      }
      const access = async () => Object.fromEntries((await pool.query<{ id: string; access: string }>(
        'SELECT id::text, access_info AS access FROM places WHERE id::text = ANY($1)', [[HILL, MEMORIAL]])).rows.map((r) => [r.id, r.access]));
      const warned = await access();
      for (const [id, access0] of Object.entries(ADVICE)) expect(warned[id]).toBe(`${access0} Склон над пляжем осыпается: под скалами не задерживайтесь.`);
      const sup = async () => (await pool.query<{ d: string }>('SELECT description AS d FROM kamchatka_routes WHERE slug = $1', [SUP])).rows[0].d;
      const supText = await sup();
      expect(supText.startsWith(SUP_TEXT)).toBe(true);
      expect(supText).toMatch(/Склон над пляжем осыпается: под скалами не задерживайтесь/);
      expect(routeTextSource((await journal(SUP))[0], [...supText].length)).toBe('sourced');
      await pool.query(MIGRATION_1630);
      expect(await state()).toEqual(after);
      expect(await access()).toEqual(warned);
      expect(await sup()).toBe(supText);
      expect(await journal(SUP)).toHaveLength(1);
      for (const slug of Object.keys(NEW)) expect(await journal(slug), slug).toHaveLength(1);
      await pool.query('DELETE FROM places WHERE id::text = ANY($1)', [[HILL, MEMORIAL]]);
      await pool.query('DELETE FROM kamchatka_routes WHERE slug = $1', [SUP]);
      await clean();

      // Переписанное человеком и решение владельца остаются.
      await route('mys-zhupanova', 'Мыс Жупанова', 'Свой текст.');
      const owned = await route('sopka-nikolskaya-2', 'Сопка Никольская', OLD['sopka-nikolskaya-2']);
      await pool.query(
        `INSERT INTO description_provenance (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars)
         VALUES ($1, 'route', 'Сопка Никольская', 'owner-decision', '[]'::jsonb, 0, 80)`, [owned]);
      await pool.query(MIGRATION_1630);
      const kept = await state();
      expect(kept['mys-zhupanova']).toMatchObject({ description: 'Свой текст.', withdrawn: null });
      expect(kept['sopka-nikolskaya-2']).toMatchObject({ description: OLD['sopka-nikolskaya-2'], withdrawn: null });
      await clean();
    });

    it('1624: паспорта Узона и Долины гейзеров, одна карточка на Узон и на Толбачик, снятая длина не возвращается', async () => {
      const [GEYSERS, UZON, WALK, LAKE, TOLBACHIK, UZON_TWIN, TOLBACHIK_TWIN] = ['dolina-geyzerov-385d1c98', 'visitkamchatka-uzon-land',
        'kaldera-uzon-dolina-gejzerov', 'ozero-karymskoe-vulkana-akademii-nauk', 'visitkamchatka-tolbachik', 'kaldera-vulkana-uzon', 'vulkan-ploskij-tolbachik-2'];
      const OTHER = 'sosednyaya-liniya';
      const slugs = [GEYSERS, UZON, WALK, LAKE, TOLBACHIK, UZON_TWIN, TOLBACHIK_TWIN, OTHER];
      const OLD = 'https://visitkamchatka.ru/upload/route_passports/';
      // Текст карточки — тот, что положила 1606.
      const uzonText = /'visitkamchatka-uzon-land', '[^']*',\s*'([^']+)'/.exec(MIGRATION_1606)![1];
      const partner = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact) VALUES ('Компания 1624', 'operator', '{}'::jsonb) RETURNING id::text`)).rows[0].id;
      const arks = [await place('Место Узона', null), await place('Место Толбачика', null)];
      // route-twins-enrich берёт маршрут, у которого есть место с тем же именем.
      for (const name of [WALK, OTHER]) await place(name, null);
      const line = JSON.stringify({ type: 'LineString', source: 'external',
        coordinates: Array.from({ length: 12 }, (_, i) => [160.01 + i * 0.0015, 54.5, 650]) });
      // Концы — как у линии на сайте; копия в metadata — как у ранних импортов.
      const walkCoords = [[160.019109, 54.50029, 650], [160.017715, 54.50125, 653], [160.012972, 54.501025, 651],
        [160.009947, 54.500402, 650], [160.006385, 54.500353, 647], [160.00381, 54.500427, 646]];
      const walkLine = JSON.stringify({ type: 'LineString', source: 'external', coordinates: walkCoords });
      const SAME_SOURCE = 'https://example.org/uzon';
      const clean = async () => {
        await pool.query('DELETE FROM operator_tours WHERE operator_id::text = $1', [partner]);
        await pool.query('DELETE FROM kamchatka_routes WHERE slug = ANY($1::text[])', [slugs]);
      };
      const seed = async (over: Record<string, string> = {}) => {
        await clean();
        const facts: Record<string, string> = {
          [GEYSERS]: `distance_km = 1, distance_note = 'по настилам', duration_hours = 2.5, difficulty = 'easy', pdf_url = '${OLD}geyzers_kron.pdf'`,
          [UZON]: `distance_km = 1.25, duration_hours = 2.5, pdf_url = '${OLD}uzon_land.pdf'`,
          [WALK]: `distance_km = 1.1, difficulty = 'easy', difficulty_source = 'computed_v1', geometry = '${walkLine}'::jsonb, elevation_gain_m = 6,
                   lat = 54.500552, lng = 160.01087, source_url = '${SAME_SOURCE}', metadata = jsonb_build_object('geometry', '${walkLine}'::jsonb)`,
          [LAKE]: `distance_km = 0.4, difficulty = 'easy'`,
          [TOLBACHIK]: `distance_km = 12, distance_note = 'в одну сторону'`,
          [UZON_TWIN]: `distance_km = 1.1`, [TOLBACHIK_TWIN]: `distance_km = 1.7`,
          [OTHER]: `geometry = '${line}'::jsonb, source_url = '${SAME_SOURCE}'`,
        };
        for (const slug of slugs) {
          await route(slug, slug, slug === UZON ? uzonText : `Текст ${slug}`);
          await pool.query(`UPDATE kamchatka_routes SET ${over[slug] ?? facts[slug]} WHERE slug = $1`, [slug]);
        }
        for (const [i, twin] of [UZON_TWIN, TOLBACHIK_TWIN].entries()) {
          await pool.query(
            `INSERT INTO route_waypoints (route_id, place_id, position, link_kind)
             SELECT r.id, p.id, 0, 'waypoint' FROM kamchatka_routes r, places p WHERE r.slug = $1 AND p.ark_id::text = $2`, [twin, arks[i]]);
          await pool.query(
            `INSERT INTO operator_tours (operator_id, title, base_price, route_id)
             SELECT $1::uuid, $2::text, 5000, id FROM kamchatka_routes WHERE slug = $2`, [partner, twin]);
        }
      };
      const state = async () => Object.fromEntries((await pool.query(
        `SELECT r.slug, r.geometry IS NOT NULL AS line, r.elevation_gain_m AS gain, r.distance_km::float8 AS km, r.duration_hours::float8 AS hours, r.difficulty, r.official_passport_url AS passport, r.pdf_url AS pdf,
                r.passport_verified_at IS NOT NULL AS verified, r.is_visible AS visible, r.description, r.description_withdrawn AS withdrawn, r.updated_at,
                (SELECT k.slug FROM kamchatka_routes k WHERE k.id::text = r.merged_into_id::text) AS into,
                (SELECT count(*)::int FROM route_waypoints w WHERE w.route_id::text = r.id::text) AS places,
                (SELECT json_agg(t.title) FROM operator_tours t WHERE t.route_id::text = r.id::text) AS tours
           FROM kamchatka_routes r WHERE r.slug = ANY($1::text[])`, [slugs])).rows.map((r) => [r.slug, r]));

      await seed();
      await pool.query(MIGRATION_1624);
      const after = await state();
      const K = 'https://kronoki.ru/upload/iblock/';
      expect(after[GEYSERS]).toMatchObject({ km: 1.1, hours: 2.5, difficulty: 'easy', passport: `${K}46d/hd0ypun0eila015ykwtfh7hv76n3ygyc.PDF`, verified: true });
      expect(after[UZON]).toMatchObject({ km: 2.2, hours: 1.5, passport: `${K}f3f/ov274nvrp9azdy6x6qvzdx1aohpp4hup.PDF`,
        pdf: `${K}f3f/ov274nvrp9azdy6x6qvzdx1aohpp4hup.PDF`, withdrawn: uzonText, places: 1, tours: [UZON_TWIN] });
      expect(after[UZON].description).toContain('2,2 км');
      expect(after[UZON].description).not.toContain('1,25');
      expect(after[TOLBACHIK]).toMatchObject({ km: 12, places: 1, tours: [TOLBACHIK_TWIN] });
      expect(after[WALK]).toMatchObject({ km: null, gain: null, line: false, difficulty: null, visible: true });
      const { rows: archived } = await pool.query(
        `SELECT a.geometry->'coordinates' AS coords, a.distance_km::float8 AS km, r.metadata->'withdrawn_line'->'geometry'->'coordinates' AS copy
           FROM route_geometry_archive a JOIN kamchatka_routes r ON r.id::text = a.route_id::text WHERE r.slug = $1 AND a.geometry IS NOT NULL`, [WALK]);
      expect(archived).toEqual([{ coords: walkCoords, km: 1.1, copy: walkCoords }]);
      expect(after[LAKE]).toMatchObject({ km: 0.4, difficulty: null, visible: true });
      const { resolveMergedRoute } = await import('@/lib/routes/resolve-route-ref');
      for (const [twin, keep] of [[UZON_TWIN, UZON], [TOLBACHIK_TWIN, TOLBACHIK]]) {
        expect(after[twin]).toMatchObject({ visible: false, into: keep });
        expect(await resolveMergedRoute(twin)).toBe(keep);
      }
      // Источник текста записан.
      const { routeTextSource } = await import('@/lib/routes/description-source');
      const { rows: [w] } = await pool.query<{ by: string; chars: number; facts: unknown }>(
        `SELECT dp.written_by AS by, dp.chars, dp.facts_given AS facts FROM description_provenance dp
           JOIN kamchatka_routes r ON dp.entity_id::text = COALESCE(r.ark_id, r.id)::text WHERE r.slug = $1`, [UZON]);
      expect(routeTextSource(w, [...after[UZON].description].length)).toBe('sourced');
      await pool.query(MIGRATION_1624);
      expect(await state()).toEqual(after);

      // Оба пересчёта меряют соседнюю линию, а снятую длину не возвращают.
      const secret = process.env.CRON_SECRET;
      process.env.CRON_SECRET = 'test-cron-secret';
      const { NextRequest } = await import('next/server');
      const call = async (name: 'route-fields-backfill' | 'route-twins-enrich', body: object) => {
        const { POST } = name === 'route-fields-backfill'
          ? await import('@/app/api/cron/route-fields-backfill/route') : await import('@/app/api/cron/route-twins-enrich/route');
        const res = await POST(new NextRequest(`http://localhost/api/cron/${name}`, {
          method: 'POST', headers: { authorization: 'Bearer test-cron-secret', 'content-type': 'application/json' }, body: JSON.stringify(body),
        }));
        expect(res.status).toBe(200);
        return JSON.stringify(await res.json());
      };
      try {
        const twins = await call('route-twins-enrich', { dry_run: true, limit: 60 });
        expect(twins).toContain(OTHER);
        expect(twins).not.toContain(WALK);
        await call('route-fields-backfill', { step: 'distance', dry_run: false, limit: 200 });
      } finally {
        if (secret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = secret;
      }
      const measured = await state();
      expect(measured[OTHER].km).toBeGreaterThan(0.5);
      expect(measured[WALK].km).toBeNull();

      // Карточка и GPX берут линию у записи с тем же источником, но не для снятой.
      const viewId = async (slug: string) => (await pool.query<{ id: string }>(
        'SELECT COALESCE(ark_id, id)::text AS id FROM kamchatka_routes WHERE slug = $1', [slug])).rows[0].id;
      const { loadRouteDetail } = await import('@/lib/routes/route-detail');
      const { GET: exportGpx } = await import('@/app/api/routes/[id]/export/route');
      const shown = async (slug: string) => {
        const id = await viewId(slug);
        const detail = await loadRouteDetail(id, { explain: false, countView: false });
        if (detail.kind !== 'found') throw new Error(`карточка ${slug}: ${detail.kind}`);
        const gpx = await (await exportGpx(new NextRequest(`http://localhost/api/routes/${id}/export`), { params: Promise.resolve({ id }) })).text();
        return { track: detail.data.track !== null, relief: detail.data.relief !== null, gain: detail.data.elevationGainM, gpx: gpx.includes('<trkpt') };
      };
      expect(await shown(WALK)).toEqual({ track: false, relief: false, gain: null, gpx: false });
      await pool.query('UPDATE kamchatka_routes SET source_url = $2 WHERE slug = $1', [LAKE, SAME_SOURCE]);
      expect(await shown(LAKE)).toMatchObject({ track: true, relief: true, gpx: true });

      // Записанное человеком остаётся: своя длина, свой паспорт, свой текст.
      await seed({ [GEYSERS]: `distance_km = 1.3, official_passport_url = 'https://example.org/p.pdf'`, [WALK]: `distance_km = 14, difficulty = 'hard'`,
        [UZON]: `distance_km = 3, description = 'Свой текст.'` });
      await pool.query(`UPDATE kamchatka_routes SET geometry = $2::jsonb, elevation_gain_m = 400 WHERE slug = $1`, [WALK, line]);
      await pool.query(MIGRATION_1624);
      const kept = await state();
      expect(kept[GEYSERS]).toMatchObject({ km: 1.3, passport: 'https://example.org/p.pdf' });
      expect(kept[WALK]).toMatchObject({ km: 14, difficulty: 'hard', line: true, gain: 400 });
      expect(kept[UZON]).toMatchObject({ km: 3, description: 'Свой текст.' });
      await clean();
    });

    it('1621: два маршрута из списка парка получают карточки по паспорту; занятый адрес или имя не трогаются', async () => {
      const LOOP = 'sinegore';
      const DIKES = 'na-konicheskie-dajki-koryakskogo-vulkana';
      const KORYAK = 'dea99549-5ecb-41fe-af19-15f216eeac68';
      const LIST = 'https://vulcanikamchatki.ru/v_pomow_gostyu/nomera_marshrutov/';
      const clean = async () => {
        const mine = `SELECT id::text FROM kamchatka_routes WHERE dedupe_key LIKE 'park-passport:%'`;
        await pool.query(`DELETE FROM route_volcano_links WHERE route_id IN (${mine})`);
        await pool.query(`DELETE FROM description_provenance WHERE entity_id::text IN (${mine})`);
        await pool.query(`DELETE FROM kamchatka_routes WHERE dedupe_key LIKE 'park-passport:%' OR slug = ANY($1::text[]) OR title = 'Синегорье'`, [[LOOP, DIKES]]);
      };
      await clean();
      await pool.query(`INSERT INTO parks (slug, display_name, search_term) VALUES
        ('nalychevo', 'Природный парк «Налычево»', 'Налычево'), ('bystrinskiy', 'Природный парк «Быстринский»', 'Быстринск')
        ON CONFLICT (slug) DO NOTHING`);
      for (const [park, title, season] of [
        ['bystrinskiy', 'Синегорье', 'summer'],
        ['nalychevo', 'На Конические дайки Корякского вулкана', 'summer'],
        ['nalychevo', 'На Конические дайки Корякского вулкана', 'winter'],
      ]) {
        await pool.query(
          `INSERT INTO park_approved_routes (park_slug, title, season, source_url, read_on)
           VALUES ($1, $2, $3, $4, DATE '2026-11-20') ON CONFLICT DO NOTHING`, [park, title, season, LIST]);
      }
      await pool.query(
        `INSERT INTO places (id, ark_id, name, location_type, lat, lng) VALUES ($1::text, $1::uuid, 'Корякская сопка', 'volcano', 53.320473, 158.711565)
         ON CONFLICT DO NOTHING`, [KORYAK]);

      const state = async () => (await pool.query<{ slug: string; description: string; card: string }>(
        `SELECT kr.slug, kr.title, kr.distance_km::float8 AS km, kr.distance_note AS note, kr.duration_days AS days,
                kr.season, kr.metadata->>'season' AS meta_season, kr.difficulty, kr.elevation_gain_m AS gain,
                kr.park_name AS park, kr.zone, kr.lat::float8 AS lat, kr.mchs_registration_required AS mchs, kr.mchs_phone AS phone,
                kr.official_passport_url AS pdf, kr.description, kr.updated_at, COALESCE(kr.ark_id, kr.id)::text AS card,
                (SELECT count(*)::int FROM park_approved_route_links l WHERE l.route_id = kr.id) AS park_links,
                (SELECT count(*)::int FROM route_volcano_links l WHERE l.route_id = kr.id::text AND l.volcano_place_id = $2) AS volcano
           FROM kamchatka_routes kr WHERE kr.slug = ANY($1::text[]) ORDER BY kr.slug`, [[LOOP, DIKES], KORYAK])).rows;

      await pool.query(MIGRATION_1621);
      const after = await state();
      const { CUKS_CONSULT_PHONE } = await import('@/lib/facts/kamchatka');
      expect(after).toMatchObject([
        { slug: DIKES, km: 13, note: 'в обе стороны', days: null, season: 'лето - осень; июль - октябрь', difficulty: null, gain: null,
          park: 'Природный парк «Налычево»', zone: 'avachinsky', lat: null, mchs: true, phone: CUKS_CONSULT_PHONE.value, park_links: 2, volcano: 1 },
        { slug: LOOP, km: 43, note: null, days: 3, season: 'лето - осень; июнь - сентябрь', difficulty: null, gain: null,
          park: 'Природный парк «Быстринский»', zone: 'western', lat: 55.92455, mchs: true, phone: CUKS_CONSULT_PHONE.value, park_links: 1, volcano: 0 },
      ]);

      // Имя — по стандарту, источник текста записан, карточка видна в каталоге.
      const { judgeRouteTitle } = await import('@/lib/routes/title-standard');
      const { routeTextSource } = await import('@/lib/routes/description-source');
      for (const r of after as Array<Record<string, string>>) {
        expect({ slug: r.slug, ok: judgeRouteTitle(r.title!).ok }).toEqual({ slug: r.slug, ok: true });
        const { rows: [w] } = await pool.query<{ by: string; chars: number; facts: unknown }>(
          `SELECT written_by AS by, chars, facts_given AS facts FROM description_provenance WHERE entity_id::text = $1`, [r.card]);
        expect(routeTextSource(w!, [...r.description!].length)).toBe('sourced');
        const { rowCount } = await pool.query('SELECT 1 FROM agent_route_knowledge WHERE id::text = $1 AND is_visible', [r.card]);
        expect({ slug: r.slug, inCatalog: rowCount }).toEqual({ slug: r.slug, inCatalog: 1 });
      }
      await pool.query(MIGRATION_1621);
      expect(await state()).toEqual(after);

      // Имя или адрес уже заняты другой записью — вторая карточка не появляется.
      await clean();
      await route('sinegore-ot-vladeltsa', 'Синегорье', 'Текст владельца.', {});
      await route(DIKES, 'Дайки', 'Текст владельца.', {});
      await pool.query(MIGRATION_1621);
      const { rows: kept } = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM kamchatka_routes WHERE dedupe_key LIKE 'park-passport:%'`);
      expect(kept[0]!.n).toBe(0);
      expect((await state()).map((r) => r.description)).toEqual(['Текст владельца.']);
      await clean();
      await pool.query(`DELETE FROM kamchatka_routes WHERE slug = 'sinegore-ot-vladeltsa'`);
    });
  });

  describe('1675: высота горы из текста её карточки', () => {
    const height = async (slug: string) => (await pool.query<{ altitude_m: number | null; profile_source: string | null }>(
      `SELECT sp.altitude_m, sp.profile_source FROM places p JOIN location_safety_profile sp ON sp.agent_route_id = p.ark_id WHERE p.slug = $1`, [slug],
    )).rows[0];
    async function mountain(slug: string, description: string, altitude: number | null, profile = true) {
      await pool.query(`DELETE FROM places WHERE slug = $1`, [slug]);
      const { rows } = await pool.query<{ ark_id: string }>(
        `INSERT INTO places (id, ark_id, slug, name, location_type, lat, lng, is_visible, description)
         VALUES (gen_random_uuid()::text, gen_random_uuid(), $1::text, $1::text, 'volcano', 53, 158, TRUE, $2::text) RETURNING ark_id`, [slug, description]);
      await pool.query(`DELETE FROM location_safety_profile WHERE agent_route_id = $1::uuid`, [rows[0].ark_id]);
      if (profile) {
        await pool.query(`INSERT INTO location_safety_profile (agent_route_id, altitude_m, profile_source) VALUES ($1::uuid, $2, 'type_template')`, [rows[0].ark_id, altitude]);
      }
    }

    it('пустое поле заполняется, остальной профиль и прежняя высота — нет; текст без числа — не повод', async () => {
      await mountain('vulkan-avachinskij', 'Действующий вулкан; высота — 2751 м (по данным KVERT).', null);
      await mountain('ajnelkan', 'Через вершину вулкана — 1823,9 м — проходит граница.', null);
      await mountain('opala', 'Правильный конус высотой 2475 метров.', 2460);
      await mountain('bezymyannyj', 'Текст исправлен: высота меняется после извержений.', null);
      await mountain('unana', 'Абсолютная высота — 2192 м.', null, false);
      // Число исправлено, а прежнее осталось куском нового или чужим числом.
      await mountain('gruppa-olhovogo', 'Высота — 1681 м.', null);
      await mountain('sopka-goryachaya', 'Высота — 1 721 м.', null);
      await mountain('golaya', 'Высота — 860 м, по старой карте отметка 858.', null);
      await mountain('uka', 'Вершина, 1607\u00A0м, видна с моря.', null);
      await pool.query(MIGRATION_1675);
      await pool.query(MIGRATION_1675);
      expect(await height('vulkan-avachinskij')).toEqual({ altitude_m: 2751, profile_source: 'type_template' });
      expect((await height('ajnelkan')).altitude_m).toBe(1824);
      expect((await height('opala')).altitude_m).toBe(2460);
      expect((await height('bezymyannyj')).altitude_m).toBeNull();
      expect(await height('unana')).toBeUndefined();
      for (const slug of ['gruppa-olhovogo', 'sopka-goryachaya', 'golaya']) expect((await height(slug)).altitude_m, slug).toBeNull();
      expect((await height('uka')).altitude_m).toBe(1607);
    });

    it('в списке одна строка на гору, высоты — в пределах края', () => {
      const listed = [...MIGRATION_1675.matchAll(/^ {4}\('([a-z-]+)', (\d+), '([\d,]+)'\)/gm)];
      expect(listed.length).toBe(65);
      expect(new Set(listed.map((m) => m[1])).size).toBe(65);
      for (const [, slug, h, said] of listed) {
        expect(Number(h), slug).toBe(Math.round(Number(said.replace(',', '.'))));
        expect(Number(h), slug).toBeLessThanOrEqual(4750);
      }
    });
  });
});
