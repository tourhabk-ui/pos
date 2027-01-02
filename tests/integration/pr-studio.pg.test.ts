/**
 * PR-студия на настоящем PostgreSQL: материалы и одобрение, реестр публикаций
 * с переходами по UTM, сборщик фактов с согласием партнёра на снимки.
 *
 * Мок ответил бы на любой SQL; здесь запросы исполняются: массивы в ANY,
 * FOR UPDATE при одобрении, ON CONFLICT реестра, шлюз витрины у туров.
 *
 * Запуск: KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл
 * честно пропускается (не прогнан, а не зелёный).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) console.warn('[pr-studio.pg] KERNEL_PG_TEST_URL не задан — тесты пропущены (не прогнаны, а не зелёные)');

const WITH_CONSENT = 'b1585000-0000-4000-8000-000000000001';
const NO_CONSENT = 'b1585000-0000-4000-8000-000000000002';
const OLD_CONSENT = 'b1585000-0000-4000-8000-000000000003';
const ARK = 'a1585000-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-26T10:00:00Z');
const FULL = 'Ведар — информационная система, не туроператор и не турагент, оплату не принимает.';

withPg('PR-студия', () => {
  let pool: import('pg').Pool;
  let admin = '';
  const tour: Record<string, number> = {};

  beforeAll(async () => {
    const { Pool } = await import('pg');
    const dbUrl = await createTestDatabase(PG_URL, 'pr_studio_test');
    pool = new Pool({ connectionString: dbUrl, max: 4 });
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    admin = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, name, password_hash, role) VALUES ('pr-admin@test', 'Админ Студии', 'x', 'admin') RETURNING id::text`,
    )).rows[0].id;
    for (const [id, n] of [[WITH_CONSENT, 'a'], [NO_CONSENT, 'b'], [OLD_CONSENT, 'c']]) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, 'operator', '{}'::jsonb, $3, TRUE, TRUE, 'active')`, [id, `Студия тест ${n}`, `pr-studio-test-${n}`]);
    }
    const consent = (partner: string, version: string) => pool.query(
      `INSERT INTO partner_material_consents
         (partner_id, text_version, signed_text, sites, signer_name, signer_role, source,
          pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version)
       VALUES ($1, $2, repeat('текст согласия ', 20), '{}', 'Тест', 'директор', 'link', NOW(), '203.0.113.7', 'partner-consent-page', 'тест')`, [partner, version]);
    await consent(WITH_CONSENT, '2026-11-12');
    await consent(OLD_CONSENT, '2026-10-23');

    // Номера 42, 43, 86, 114 и 120 запрещены к упоминанию: свои туры — с заведомо другими номерами.
    let nextId = 5001;
    const addTour = async (key: string, op: string, photos: string[], published = true) => {
      tour[key] = Number((await pool.query<{ id: string }>(
        `INSERT INTO operator_tours (id, operator_id, title, slug, activity_type, base_price, price_unit, min_participants,
                                     max_participants, duration_hours, difficulty, is_active, is_published,
                                     season_start, season_end, photos)
         VALUES ($6::bigint, $1::uuid, $2, $3, 'fishing', 15000, 'per_person', 1, 10, 8, 'easy', TRUE, $4, DATE '2027-07-19', DATE '2027-09-29', $5::text[])
         RETURNING id::text`,
        [op, `Студия рыбалка ${key}`, `studio-rybalka-${key}`, published, photos, nextId++])).rows[0].id);
    };
    await addTour('a', WITH_CONSENT, ['/images/studio-a1.jpg', 'https://image.pollinations.ai/prompt/river']);
    await addTour('b', NO_CONSENT, ['/images/studio-b1.jpg']);
    await addTour('c', OLD_CONSENT, ['/images/studio-c1.jpg']);
    await addTour('hidden', WITH_CONSENT, ['/images/studio-h1.jpg'], false);
    // Тур из списка запрещённых: страница живёт по адресу с названием.
    await pool.query(
      `INSERT INTO operator_tours (id, operator_id, title, slug, activity_type, base_price, price_unit, min_participants,
                                   max_participants, duration_hours, difficulty, is_active, is_published)
       VALUES (42, $1::uuid, 'Запрещённый', 'zapret-tur', 'fishing', 1000, 'per_person', 1, 10, 8, 'easy', TRUE, TRUE)
       ON CONFLICT (id) DO UPDATE SET slug = 'zapret-tur'`, [WITH_CONSENT]);

    await pool.query(
      `INSERT INTO places (id, name, lat, lng, ark_id, slug, location_type, zone, is_visible)
       VALUES (gen_random_uuid(), 'Студия мыс', 53.25, 158.83, $1, 'studio-mys', 'cape', 'avachinsky', TRUE)`, [ARK]);
    await pool.query(
      `INSERT INTO ai_route_images (route_id, s3_url, s3_key, model, author, license, source_url)
       VALUES ($1, 'https://s3.test/hero.jpg', 'photos/test/studio-hero.jpg', 'manual-upload', 'Иван Автор', 'с разрешения автора', 'https://vedarai.ru')`, [ARK]);
    await pool.query(
      `INSERT INTO place_gallery_photos (ark_id, position, s3_url, width, height, caption, author, partner_id)
       VALUES ($1, 1, 'https://s3.test/g1.jpg', 1200, 860, 'Кадр партнёра без согласия', 'кто-то', $2),
              ($1, 2, 'https://s3.test/g2.jpg', 1280, 720, 'Кадр автора', 'Пётр Автор', NULL),
              ($1, 3, 'https://s3.test/g3.jpg', 1280, 720, 'Кадр партнёра с согласием', 'кто-то', $3)`, [ARK, NO_CONSENT, WITH_CONSENT]);
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  describe('сборщик фактов', () => {
    it('цена, сезон и ссылка — из базы; снимки партнёра — только с действующим согласием', async () => {
      const { buildFacts } = await import('@/lib/pr-studio/facts');
      const f = await buildFacts({
        tourIds: [tour.a, tour.b, tour.c, tour.hidden, 42, 99_999_999], placeIds: [ARK, 'net-takogo-mesta'],
        includeSafety: true, platform: 'max', campaign: 'Зима',
      }, NOW);
      expect(f.tours.ok && f.tours.data.map((t) => t.id)).toEqual([tour.a, tour.b, tour.c]);
      if (!f.tours.ok || !f.places.ok) throw new Error('факты не прочитались');
      const [a, b, c] = f.tours.data;
      // Разряды цены разделяет неразрывный пробел — как на карточке тура.
      const spaces = (v: string | null) => (v ?? '').replace(/[\u00a0\u202f]/g, ' ');
      expect(spaces(a.price)).toBe('15 000 ₽ за человека');
      expect(a.season).toBe('19 июл — 29 сен 2027');
      expect(a.seasonEnded).toBe(false);
      expect(a.operator).toBe('Студия тест a');
      expect(a.url).toBe('https://vedarai.ru/catalog/tours/studio-rybalka-a?utm_source=max&utm_medium=social&utm_campaign=zima');
      // Картинка модели не снимок; свой снимок — с согласием, которое называет MAX.
      expect(a.photos).toEqual([{ url: 'https://vedarai.ru/images/studio-a1.jpg', credit: null, consent: { state: 'covers', grantedOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) } }]);
      expect(b.photos).toEqual([]);
      expect(b.photosNote).toContain('согласие партнёра на использование снимков не записано');
      expect(c.photos).toEqual([]);
      expect(c.photosNote).toContain('по прежней редакции');
      expect(f.forbidden).toEqual([42]);
      expect(f.notFound.tours).toEqual([tour.hidden, 99_999_999]);
      expect(f.notFound.places).toEqual(['net-takogo-mesta']);

      const place = f.places.data[0];
      expect(place.url).toContain('https://vedarai.ru/places/studio-mys?utm_source=max');
      expect(place.photos.map((p) => [p.url.replace(/\?v=\d+$/, ''), p.credit, p.consent.state])).toEqual([
        [`https://vedarai.ru/api/images/route/${ARK}`, 'Иван Автор', 'not_needed'],
        [`https://vedarai.ru/api/images/place-gallery/${ARK}/2`, 'Пётр Автор', 'not_needed'],
        [`https://vedarai.ru/api/images/place-gallery/${ARK}/3`, 'Студия тест a', 'covers'],
      ]);
      expect(place.photosNote).toContain('без действующего согласия: 1');
      expect(f.safety.state).not.toBe('not_requested');
      expect(spaces(f.text)).toContain('Цена: 15 000 ₽ за человека');
      expect(f.text).not.toMatch(/studio-b1|studio-c1|pollinations|g1\.jpg/);
      expect(f.text).not.toMatch(/участник|max_participants|мест в группе/);
    });

    it('площадку, которую согласие не называет, сборщик называет словами', async () => {
      const { buildFacts } = await import('@/lib/pr-studio/facts');
      const f = await buildFacts({ tourIds: [tour.a], placeIds: [], includeSafety: false, platform: 'dzen' }, NOW);
      if (!f.tours.ok) throw new Error('туры не прочитались');
      expect(f.tours.data[0].photos[0].consent.state).toBe('platform_not_named');
      expect(f.tours.data[0].urlHasUtm).toBe(false);
      expect(f.text).toContain('про эту площадку в нём не сказано');
      expect(f.safety).toEqual({ state: 'not_requested' });
    });

    it('поиск карточек: туры витрины и места, запрещённых и снятых нет', async () => {
      const { searchCards } = await import('@/lib/pr-studio/facts');
      const hits = await searchCards('студия');
      expect(hits.filter((h) => h.kind === 'tour').map((h) => h.title)).toEqual(['Студия рыбалка a', 'Студия рыбалка b', 'Студия рыбалка c']);
      expect(hits.filter((h) => h.kind === 'place')).toEqual([{ kind: 'place', id: ARK, title: 'Студия мыс', note: null }]);
      expect(await searchCards('Запрещённый')).toEqual([]);
      expect(await searchCards('100%')).toEqual([]);
    });
  });

  describe('материалы', () => {
    const input = (over: Record<string, unknown> = {}) => ({
      title: 'Зимняя рыбалка на Быстрой', lead: 'Что взять с собой.', body_text: `Тёплая обувь и термос. ${FULL}`,
      target_platform: 'articles' as const, is_partner_material: false, linked_tour_ids: [tour.a], linked_place_ids: [ARK], to_queue: true, ...over,
    });

    it('запись без результата линтера база не принимает', async () => {
      await expect(pool.query(`INSERT INTO pr_materials (slug, title) VALUES ('bez-lintera', 'Без линтера')`))
        .rejects.toMatchObject({ code: '23502' });
    });

    it('в очередь → одобрение с именем администратора → правка снимает одобрение', async () => {
      const m = await import('@/lib/pr-studio/materials');
      const created = await m.createMaterial(input(), NOW);
      expect(created.status).toBe('pending_approval');
      expect(created.lint.blocking).toEqual([]);
      expect(created.linkedTourIds).toEqual([tour.a]);
      expect(created.linkedPlaceIds).toEqual([ARK]);
      const stored = await pool.query<{ lint_result: { ok: boolean } }>('SELECT lint_result FROM pr_materials WHERE id = $1', [created.id]);
      expect(stored.rows[0].lint_result.ok).toBe(true);

      const queue = await m.listMaterials(['pending_approval'], NOW);
      expect(queue.pending).toBe(1);
      expect(queue.materials.map((x) => x.id)).toEqual([created.id]);
      expect(queue.lintContext.forbiddenTourSlugs).toContain('zapret-tur');
      expect(queue.lintContext.forbiddenTourSlugs).not.toContain('studio-rybalka-a');

      const approved = await m.approveMaterial(created.id, admin, NOW);
      expect(approved.state === 'ok' && [approved.material.status, approved.material.approvedBy]).toEqual(['approved', 'Админ Студии']);
      expect(await m.approveMaterial(created.id, admin, NOW)).toEqual({ state: 'locked', status: 'approved' });

      // Форма открыта до одобрения: её сохранение одобрения не снимает (ревью #4671).
      const late = input({ to_queue: false, body_text: `Поздняя правка. ${FULL}` });
      expect(await m.updateMaterial(created.id, late, created.updatedAt, NOW)).toEqual({ state: 'stale', status: 'approved' });
      const kept = await pool.query('SELECT status, body_text, approved_by FROM pr_materials WHERE id = $1', [created.id]);
      expect(kept.rows[0].status).toBe('approved');
      expect(kept.rows[0].approved_by).not.toBeNull();
      expect(kept.rows[0].body_text).not.toContain('Поздняя правка');

      const seen = approved.state === 'ok' ? approved.material.updatedAt : '';
      const edited = await m.updateMaterial(created.id, input({ to_queue: false, body_text: `Термос и перчатки. ${FULL}` }), seen, NOW);
      expect(edited.state === 'ok' && [edited.material.status, edited.material.approvedBy, edited.material.approvedAt]).toEqual(['draft', null, null]);
    });

    it('блокирующее нарушение: сервер не одобряет, статус не меняется', async () => {
      const m = await import('@/lib/pr-studio/materials');
      // Ссылка на запрещённый тур по адресу с названием — слаг знает только база.
      const bad = await m.createMaterial(input({ body_text: `Тур: https://vedarai.ru/catalog/tours/zapret-tur ${FULL}` }), NOW);
      expect(bad.lint.blocking.map((v) => v.ruleId)).toEqual(['forbidden-tour-ids']);
      const out = await m.approveMaterial(bad.id, admin, NOW);
      expect(out.state).toBe('blocked');
      const row = await pool.query<{ status: string; approved_by: string | null }>('SELECT status, approved_by FROM pr_materials WHERE id = $1', [bad.id]);
      expect(row.rows[0]).toEqual({ status: 'pending_approval', approved_by: null });

      // Статье на сайте короткой оговорки мало.
      const short = await m.createMaterial(input({ body_text: 'Термос. Заявка — не бронь: Ведар не берёт оплату, подтверждает партнёр.' }), NOW);
      expect((await m.approveMaterial(short.id, admin, NOW)).state).toBe('blocked');
    });

    it('архив; архивный не правится и не одобряется; несуществующий — «не найден»; чужой id администратора — как есть', async () => {
      const m = await import('@/lib/pr-studio/materials');
      const a = await m.createMaterial(input({ to_queue: false }), NOW);
      const archived = await m.archiveMaterial(a.id, NOW);
      expect(archived.state === 'ok' && archived.material.status).toBe('archived');
      expect(await m.archiveMaterial(a.id, NOW)).toEqual({ state: 'locked', status: 'archived' });
      expect(await m.updateMaterial(a.id, input(), a.updatedAt, NOW)).toEqual({ state: 'locked', status: 'archived' });
      expect(await m.approveMaterial(a.id, admin, NOW)).toEqual({ state: 'locked', status: 'archived' });
      expect(await m.approveMaterial(99_999_999, admin, NOW)).toEqual({ state: 'not_found' });
      expect(await m.archiveMaterial(99_999_999, NOW)).toEqual({ state: 'not_found' });

      const b = await m.createMaterial(input(), NOW);
      const byUnknown = await m.approveMaterial(b.id, '00000000-0000-4000-8000-00000000dead', NOW);
      expect(byUnknown.state === 'ok' && byUnknown.material.approvedBy).toBe('00000000-0000-4000-8000-00000000dead');
    });
  });

  describe('реестр публикаций', () => {
    const LIST = [
      '## Соцсети',
      '',
      '- 2026-12-26 | YouTube Shorts | Кекур Чёртов палец на Камчатке | https://youtube.com/shorts/studio1 | https://vedarai.ru/places/kekur?utm_source=youtube&utm_medium=social&utm_campaign=studio-palets',
      '- **ВКонтакте** — пост: «Новогодние каникулы на Камчатке» (28.11.2026) — https://vk.com/wall-1_studio — 200',
      '- 2026-12-20 | Ranken | https://ranken.blog/studio-rybalka | target: https://vedarai.ru/fish?utm_source=ranken&utm_medium=article&utm_campaign=studio-rybalka',
    ].join('\n');

    it('разбор ничего не пишет; запись — только подтверждённых строк; повтор не плодит дубли', async () => {
      const r = await import('@/lib/pr-studio/registry-import');
      const preview = await r.previewImport(LIST);
      expect(preview.records.map((x) => x.state)).toEqual(['new', 'new', 'new']);
      expect((await pool.query('SELECT 1 FROM pr_publications')).rowCount).toBe(0);

      const keys = preview.records.map((x) => x.sourceKey);
      const none = { inserted: 0, updated: 0, existed: 0, skipped: 0, unknown: 0 };
      expect(await r.applyImport(LIST, [keys[0], keys[1], 'чужой-ключ'], [])).toEqual({ ...none, inserted: 2, unknown: 1 });
      expect(await r.applyImport(LIST, keys, [])).toEqual({ ...none, inserted: 1, existed: 2 });
      expect((await r.previewImport(LIST)).records.map((x) => x.state)).toEqual(['same', 'same', 'same']);
      expect((await pool.query('SELECT 1 FROM pr_publications')).rowCount).toBe(3);
    });

    it('переходы по UTM — визиты людей; без меток — прочерк; замера ИИ нет — так и сказано', async () => {
      const r = await import('@/lib/pr-studio/registry');
      const view = (session: string, campaign: string, bot = false, self = false) => pool.query(
        `INSERT INTO page_views (path, visitor_hash, is_bot, is_self, client_beacon, ua_family, ip_hash, session_id, utm_source, utm_medium, utm_campaign)
         VALUES ('/places/kekur', $1, $3, $4, TRUE, 'browser', $1, $1, 'youtube', 'social', $2)`, [session, campaign, bot, self]);
      await view('s1', 'studio-palets'); await view('s1', 'studio-palets'); await view('s2', 'studio-palets');
      await view('bot', 'studio-palets', true); await view('me', 'studio-palets', false, true);
      await view('s3', 'drugaya-kampaniya');

      const reg = await r.loadRegistry();
      if (!reg.rows.ok) throw new Error('реестр не прочитался');
      expect(reg.utmRead).toBe(true);
      const rows = reg.rows.data;
      const by = (platform: string) => rows.find((x) => x.platform === platform);
      expect(by('youtube_shorts')).toMatchObject({ date: '2026-12-26', utmSets: [{ source: 'youtube', medium: 'social', campaign: 'studio-palets' }] });
      expect(by('ranken')).toMatchObject({ utmKeys: [], title: null });
      expect(by('vk')).toMatchObject({ utmKeys: null, utmSets: [], date: '2026-11-28' });
      // Чужая кампания к публикациям не относится и в реестр не попала.
      expect(reg.visits.map((v) => [v.key, v.owner, v.days.map((d) => d.visits)])).toEqual([[by('youtube_shorts')?.utmKeys?.[0], 'youtube_shorts', [2]]]);
      expect(reg.aiCitation).toEqual({ ok: true, data: null });
    });

    it('последний состоявшийся замер ИИ-поиска — одной строкой на сайт', async () => {
      const r = await import('@/lib/pr-studio/registry');
      const measure = (day: string, engine: string, status: string, total: number | null, link: number | null, domain: number | null) => pool.query(
        `INSERT INTO seo_geo_measurements (kind, measured_on, engine, capture_path, status, status_reason, answers_total, cited_link, cited_domain, source_routine)
         VALUES ('ai', $1::date, $2, 'тест', $3, CASE WHEN $3 = 'not_measured' THEN 'не ответил' END, $4, $5, $6, 'pr-studio-test')`,
        [day, engine, status, total, link, domain]);
      await measure('2026-12-20', 'chatgpt', 'measured', 40, 9, 12);
      await measure('2026-12-25', 'chatgpt', 'measured', 20, 3, 5);
      await measure('2026-12-25', 'perplexity', 'measured', 10, 1, 2);
      await measure('2026-12-26', 'chatgpt', 'not_measured', null, null, null);
      const reg = await r.loadRegistry();
      expect(reg.aiCitation).toEqual({ ok: true, data: { measuredOn: '2026-12-25', answersTotal: 30, citedLink: 4, citedDomain: 7, engines: ['chatgpt', 'perplexity'] } });
    });

    describe('исправление существующих записей', () => {
      const HABR = '- **2026-12-26 | Хабр (песочница) | Опубликовано:** [Агент бронирует туры — и ещё 19 инструментов](https://habr.com/ru/articles/studio/) — на модерации — UTM: `utm_source=habr&utm_medium=article&utm_campaign=studio-mcp`';
      const DTF = '- **2026-12-24 | DTF | Опубликовано:** [Камчатка 2027](https://dtf.ru/studio) — UTM: ?utm_source=dtf&utm_medium=article&utm_campaign=studio-2027';
      const TEXT = `${HABR}\n${DTF}`;
      const id: Record<string, number> = {};
      const row = async (name: string) => (await pool.query(
        `SELECT title, platform, platform_label, status, published_at, planned_at, utm_sets, source_key, import_snapshot FROM pr_publications WHERE id = $1`, [id[name]])).rows[0];

      beforeAll(async () => {
        // Записи, какими их оставил первый импорт: площадка из строки целиком, заголовок обрезан, меток нет.
        const old = async (name: string, line: string, title: string, url: string, edited = false) => {
          id[name] = Number((await pool.query<{ id: string }>(
            `INSERT INTO pr_publications (title, platform, status, published_at, url, notes, source_key, created_at, updated_at)
             VALUES ($1, 'habr_опубликовано', 'published', '2026-12-26T00:00:00+12:00', $2, $3, $4, NOW() - interval '1 hour', NOW() - CASE WHEN $5 THEN interval '1 minute' ELSE interval '1 hour' END)
             RETURNING id::text`, [title, url, line, `publications-list:old:${name}`, edited])).rows[0].id);
        };
        await old('habr', HABR.replace(/[*`]/g, ''), 'и ещё 19 инструментов', 'https://habr.com/ru/articles/studio/');
        await old('dtf', DTF, 'Моя правка заголовка', 'https://dtf.ru/studio', true);
        // Одна запись с прежним единственным набором меток.
        id.tagged = Number((await pool.query<{ id: string }>(
          `INSERT INTO pr_publications (title, platform, status, url, source_key, utm_source, utm_medium, utm_campaign)
           VALUES ('Прежние метки', 'telegram', 'published', 'https://t.me/studio/1', 'publications-list:old:tagged', 'telegram', 'social', 'studio-old') RETURNING id::text`)).rows[0].id);
        const { readFileSync } = await import('node:fs');
        await pool.query(readFileSync('migrations/1593_pr_publications_update_mode.sql', 'utf8'));
      });

      it('миграция: прежние метки перенесены; снимок — только у нетронутых записей; повтор ничего не меняет', async () => {
        expect((await row('tagged')).utm_sets).toEqual([{ source: 'telegram', medium: 'social', campaign: 'studio-old' }]);
        expect((await row('habr')).import_snapshot).toMatchObject({ title: 'и ещё 19 инструментов', date: '2026-12-26', utmSets: [] });
        expect((await row('dtf')).import_snapshot).toBeNull();
        const all = async () => (await pool.query('SELECT * FROM pr_publications ORDER BY id')).rows;
        const before = await all();
        const { readFileSync } = await import('node:fs');
        await pool.query(readFileSync('migrations/1593_pr_publications_update_mode.sql', 'utf8'));
        expect(await all()).toEqual(before);
      });

      it('предпросмотр называет «было → стало» и узнаёт запись под прежним ключом', async () => {
        const r = await import('@/lib/pr-studio/registry-import');
        const { records } = await r.previewImport(TEXT);
        expect(records.map((x) => [x.state, x.id])).toEqual([['changed', id.habr], ['changed', id.dtf]]);
        expect(records[0].changes.map((c) => [c.field, c.from, c.manual])).toEqual([
          ['title', 'и ещё 19 инструментов', false], ['platform', 'habr_опубликовано', false], ['status', 'published', false], ['utmSets', [], false],
        ]);
        expect(records[1].changes.every((c) => c.manual)).toBe(true);
      });

      it('применяется только выбранное; ручная правка цела; дублей и удалений нет; прежний ключ остаётся', async () => {
        const r = await import('@/lib/pr-studio/registry-import');
        const count = async () => (await pool.query('SELECT 1 FROM pr_publications')).rowCount;
        const before = await count();
        const dtf = await row('dtf');
        const res = await r.applyImport(TEXT, [], [{ id: id.habr, fields: ['title', 'utmSets'] }, { id: id.dtf, fields: ['title', 'utmSets'] }, { id: 999_999, fields: ['title'] }]);
        expect(res).toEqual({ inserted: 0, updated: 1, existed: 0, skipped: 1, unknown: 1 });
        expect(await row('habr')).toMatchObject({
          title: 'Агент бронирует туры — и ещё 19 инструментов', platform: 'habr_опубликовано', platform_label: null, status: 'published', source_key: 'publications-list:old:habr',
          utm_sets: [{ source: 'habr', medium: 'article', campaign: 'studio-mcp' }],
        });
        expect(await row('dtf')).toEqual(dtf);
        expect(await count()).toBe(before);

        // Второй заход: остались площадка и статус; «на модерации» — дата уходит в план.
        const rest = (await r.previewImport(TEXT)).records[0];
        expect(rest.changes.map((c) => c.field)).toEqual(['platform', 'status']);
        await r.applyImport(TEXT, [rest.sourceKey], [{ id: id.habr, fields: ['platform', 'status'] }]);
        expect(await row('habr')).toMatchObject({ platform: 'habr', platform_label: 'Хабр (песочница)', status: 'moderation', published_at: null, planned_at: new Date('2026-12-25T12:00:00Z') });
        expect((await r.previewImport(TEXT)).records[0].state).toBe('same');
        expect(await count()).toBe(before);
      });

      it('запись совпала во всём, кроме имени каталога, — имя предложено и пишется', async () => {
        const r = await import('@/lib/pr-studio/registry-import');
        const line = '- **2026-12-24 | mcp.tc (каталог) | Опубликовано:** https://mcp.tc/studio';
        await r.applyImport(line, [(await r.previewImport(line)).records[0].sourceKey], []);
        await pool.query(`UPDATE pr_publications SET platform_label = NULL, import_snapshot = import_snapshot - 'platformLabel' WHERE url = 'https://mcp.tc/studio'`);
        const rec = (await r.previewImport(line)).records[0];
        expect(rec.changes.map((c) => [c.field, c.manual])).toEqual([['platformLabel', false]]);
        expect(await r.applyImport(line, [], [{ id: rec.id as number, fields: ['platformLabel'] }])).toMatchObject({ updated: 1 });
        id.catalog = rec.id as number;
        expect(await row('catalog')).toMatchObject({ platform: 'catalog', platform_label: 'mcp.tc (каталог)' });
      });

      it('поле, которое поправили после загрузки, следующая загрузка не трогает', async () => {
        const r = await import('@/lib/pr-studio/registry-import');
        await pool.query(`UPDATE pr_publications SET title = 'Поправил человек', updated_at = NOW() WHERE id = $1`, [id.habr]);
        const next = TEXT.replace('Агент бронирует туры', 'Агент бронирует');
        expect((await r.previewImport(next)).records[0].changes).toEqual([expect.objectContaining({ field: 'title', from: 'Поправил человек', manual: true })]);
        expect(await r.applyImport(next, [], [{ id: id.habr, fields: ['title'] }])).toMatchObject({ updated: 0, skipped: 1 });
        expect((await row('habr')).title).toBe('Поправил человек');
      });
    });
  });

  describe('аналитика', () => {
    const AT = new Date('2026-12-26T10:00:00Z');

    beforeAll(async () => {
      for (const t of ['page_views', 'pr_publications', 'seo_geo_measurements', 'ai_crawler_hits_daily']) await pool.query(`DELETE FROM ${t}`);
      const pub = (title: string, platform: string, day: string | null, campaign: string | null, status = 'published') => pool.query(
        `INSERT INTO pr_publications (title, platform, status, published_at, utm_sets)
         VALUES ($1, $2, $5, $3::timestamptz, CASE WHEN $4::text IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('source', NULL, 'medium', NULL, 'campaign', $4::text)) END)`,
        [title, platform, day ? `${day}T00:00:00+12:00` : null, campaign, status]);
      await pub('Клип', 'vk', '2026-12-10', 'medved'); await pub('Пост', 'vk', '2026-12-12', 'medved');
      await pub('Статья', 'dtf', '2026-12-24', 'kamchatka'); await pub('Без даты', 'dtf', null, null);
      await pub('Черновик', 'dtf', '2026-12-25', null, 'draft'); await pub('Прошлый месяц', 'vk', '2026-11-10', null);

      const view = (o: { s: string | null; at: string; src: string | null; camp: string | null; path: string; step?: string; bot?: boolean; self?: boolean; ref?: string | null; medium?: string | null }) => pool.query(
        `INSERT INTO page_views (path, visitor_hash, is_bot, is_self, client_beacon, ua_family, ip_hash, session_id, utm_source, utm_medium, utm_campaign, target_step, created_at, referrer)
         VALUES ($1, 'v', $2, $3, TRUE, 'browser', 'h', $4, $5, $6, $7, $8, $9::timestamptz, $10)`,
        [o.path, o.bot ?? false, o.self ?? false, o.s, o.src, o.src ? (o.medium ?? 'social') : null, o.camp, o.step ?? null, o.at, o.ref ?? null]);
      // Визит через камчатскую полночь (12:00 UTC): один переход, день — первого просмотра.
      await view({ s: 'a', at: '2026-12-20T11:50:00Z', src: 'vk', camp: 'medved', path: '/fish?x=1' });
      await view({ s: 'a', at: '2026-12-20T12:10:00Z', src: 'vk', camp: 'medved', path: '/catalog/tours/5', step: 'tour' });
      await view({ s: 'a', at: '2026-12-20T12:20:00Z', src: 'vk', camp: 'medved', path: '/catalog/tours/6', step: 'tour+max' });
      await view({ s: 'b', at: '2026-12-21T01:00:00Z', src: 'vk', camp: 'medved', path: '/fish', step: 'request' });
      await view({ s: 'c', at: '2026-12-22T01:00:00Z', src: 'dtf', camp: 'kamchatka', path: '/', step: 'kuzmich' });
      await view({ s: 'd', at: '2026-12-22T02:00:00Z', src: 'chatgpt.com', camp: 'none', path: '/places/x' });
      await view({ s: 'yt', at: '2026-12-23T02:00:00Z', src: 'YouTube', camp: 'clip', path: '/routes/x' });
      await view({ s: 'yt2', at: '2026-12-23T03:00:00Z', src: 'youtube.com', camp: 'other', path: '/routes/x' });
      await view({ s: 'bot', at: '2026-12-22T02:00:00Z', src: 'vk', camp: 'medved', path: '/fish', step: 'tour', bot: true });
      await view({ s: 'me', at: '2026-12-22T02:00:00Z', src: 'vk', camp: 'medved', path: '/fish', step: 'tour', self: true });
      await view({ s: 'ref-vk', at: '2026-12-23T04:00:00Z', src: null, camp: null, path: '/fish', ref: 'https://vk.com/wall-1' });
      await view({ s: 'ref-in', at: '2026-12-23T04:10:00Z', src: null, camp: null, path: '/catalog', ref: 'https://vedarai.ru/fish' });
      await view({ s: 'ref-bot', at: '2026-12-23T04:20:00Z', src: null, camp: null, path: '/fish', ref: 'https://dzen.ru/a', bot: true });
      await view({ s: 'ref-dzen', at: '2026-12-23T04:30:00Z', src: null, camp: null, path: '/places/x', ref: 'https://dzen.ru/a/1' });

      const measure = (day: string, engine: string, total: number, link: number, domain: number, web: boolean) => pool.query(
        `INSERT INTO seo_geo_measurements (kind, measured_on, engine, capture_path, status, answers_total, cited_link, cited_domain, web_search, source_routine)
         VALUES ('ai', $1::date, $2, 'тест', 'measured', $3, $4, $5, $6, 'pr-studio-test')`, [day, engine, total, link, domain, web]);
      await measure('2026-12-20', 'chatgpt', 40, 8, 10, true); await measure('2026-12-20', 'deepseek', 20, 0, 1, false);
      await measure('2026-11-20', 'chatgpt', 50, 5, 5, true);
      const crawl = (day: string, family: string, status: number, hits: number) => pool.query(
        `INSERT INTO ai_crawler_hits_daily (day, ua_family, path, status_code, hits) VALUES ($1::date, $2, '/x', $3, $4)`, [day, family, status, hits]);
      await crawl('2026-12-25', 'GPTBot', 200, 7); await crawl('2026-12-25', 'GPTBot', 404, 2); await crawl('2026-12-24', 'ClaudeBot', 200, 3);
    });

    const load = async (days: 7 | 30 | 90 = 30, platform: string | null = null) => (await import('@/lib/pr-studio/analytics')).loadAnalytics(days, platform, AT);
    const data = <T>(b: { ok: true; data: T } | { ok: false }): T => { if (!b.ok) throw new Error('блок не прочитался'); return b.data; };

    it('публикации: только вышедшие, прошлый период — такой же длины, без даты — отдельно', async () => {
      const a = await load();
      expect([a.periods.current[0], a.periods.current.at(-1), a.periods.previous.at(-1)]).toEqual(['2026-11-27', '2026-12-26', '2026-11-26']);
      expect(data(a.publications)).toMatchObject({ published: { current: 3, previous: 1 }, undated: 1 });
    });

    it('переходы: визит — один раз и в день первого просмотра; роботы и свои не в счёт; общие метки не удвоены', async () => {
      const a = await load();
      const v = data(a.visits);
      expect(v.visits).toEqual({ current: 6, previous: null });
      expect([v.linked, v.platforms.current, v.since]).toEqual([3, 4, '2026-12-20']);
      expect(v.days.filter((d) => d.series === 'vk').map((d) => [d.day, d.value]).sort()).toEqual([['2026-12-20', 1], ['2026-12-21', 1]]);
      expect(v.pages.rows).toEqual([{ path: '/fish', visits: 2 }, { path: '/routes/x', visits: 2 }, { path: '/', visits: 1 }, { path: '/places/x', visits: 1 }]);
      expect(v.unlinked.rows).toEqual(expect.arrayContaining([
        { source: 'YouTube', medium: 'social', campaign: 'clip', visits: 1 },
        { source: 'chatgpt.com', medium: 'social', campaign: 'none', visits: 1 },
        { source: 'youtube.com', medium: 'social', campaign: 'other', visits: 1 },
      ]));
      expect(v.unlinked.rows).toHaveLength(3);
      expect(data(a.table).map((r) => [r.platform, r.published, r.publishedTotal, r.visits, r.linked, r.unlinked, r.share])).toEqual([
        ['vk', 2, 3, 2, 2, 0, 2 / 6],
        ['youtube', 0, 0, 2, 0, 2, 2 / 6],
        ['dtf', 1, 2, 1, 1, 0, 1 / 6],
        ['chatgpt', 0, 0, 1, 0, 1, 1 / 6],
      ]);
      expect(data(a.top).rows.map((t) => [t.publications.map((p) => p.title).sort(), t.visits])).toEqual([[['Клип', 'Пост'], 2], [['Статья'], 1]]);
    });

    it('UTM без публикации считается площадке источника; варианты YouTube складываются и не двоятся', async () => {
      const a = await load();
      const youtube = data(a.table).find((r) => r.platform === 'youtube');
      expect(youtube).toMatchObject({ visits: 2, linked: 0, unlinked: 2 });
      expect(data(a.visits).unlinked.rows.filter((u) => /youtube/i.test(u.source ?? '')).reduce((n, u) => n + u.visits, 0)).toBe(2);
      const only = data((await load(30, 'youtube')).visits);
      expect(only.visits.current).toBe(2);
      expect(data((await load(30, 'youtube')).table).map((r) => r.platform)).toEqual(['youtube']);
    });

    it('переход без UTM с внешнего сайта виден отдельно; внутренний, робот и визит с метками не смешиваются', async () => {
      const a = await load();
      const r = data(a.referrers);
      expect(r.visits.current).toBe(2);
      expect(r.hosts).toEqual([
        { platform: 'dzen', label: 'Дзен', host: 'dzen.ru', visits: 1 },
        { platform: 'vk', label: 'ВКонтакте', host: 'vk.com', visits: 1 },
      ]);
      expect(r.hosts.some((h) => h.host === 'vedarai.ru')).toBe(false);
      expect(data(a.visits).visits.current).toBe(6);
      expect(data((await load(30, 'vk')).referrers).visits.current).toBe(1);
      expect(data((await load(30, 'dzen')).referrers).visits.current).toBe(1);
    });

    it('целевые шаги — визиты, а не просмотры; площадка отбирает и их', async () => {
      const steps = async (platform: string | null) => Object.fromEntries(data((await load(30, platform)).steps).map((s) => [s.step, s.visits.current]));
      expect(await steps(null)).toEqual({ tour: 1, request: 1, kuzmich: 1, max: 1 });
      expect(await steps('dtf')).toEqual({ tour: 0, request: 0, kuzmich: 1, max: 0 });
      const v = data((await load(30, 'dtf')).visits);
      expect([v.visits.current, v.unlinked.total]).toEqual([1, 0]);
    });

    it('цитирование и обход — порознь; замер по памяти помечен', async () => {
      const a = await load();
      const ai = data(a.ai);
      expect([ai.current, ai.previous, ai.lastMeasuredOn]).toEqual([{ answers: 60, link: 8, domain: 11 }, { answers: 50, link: 5, domain: 5 }, '2026-12-20']);
      expect(ai.engines.map((e) => [e.engine, e.memoryOnly])).toEqual([['chatgpt', false], ['deepseek', true]]);
      expect(data(a.crawlers)).toMatchObject({ hits: { current: 12, previous: null }, since: '2026-12-24', families: [{ family: 'GPTBot', missing: 2 }, { family: 'ClaudeBot', missing: 0 }] });
      expect(data((await load(7)).ai).current).toEqual({ answers: 60, link: 8, domain: 11 });
    });

    it('сбой чтения одного источника остальных блоков не роняет', async () => {
      await pool.query('ALTER TABLE ai_crawler_hits_daily RENAME TO ai_crawler_hits_daily_off');
      try {
        const a = await load();
        expect([a.crawlers.ok, a.ai.ok, a.visits.ok, a.publications.ok]).toEqual([false, true, true, true]);
      } finally {
        await pool.query('ALTER TABLE ai_crawler_hits_daily_off RENAME TO ai_crawler_hits_daily');
      }
    });
  });

  describe('запись агента', () => {
    it('повтор по URL заполняет пустое и не затирает ручную правку; дублей и удалений нет', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const first = recordsFromAgent([{
        date: '2026-12-26', platform: 'Хабр', title: null, url: 'https://habr.com/ru/articles/agent-write/',
        utm_source: 'habr', utm_campaign: 'agent-zima', status: 'published',
      }]);
      if ('error' in first) throw new Error(first.error);
      expect(await applyImportedRecords(first.records)).toMatchObject({ inserted: 1, updated: 0 });
      const id = (await pool.query<{ id: string }>(
        `SELECT id::text AS id FROM pr_publications WHERE url = 'https://habr.com/ru/articles/agent-write/'`)).rows[0].id;

      const fill = recordsFromAgent([{
        date: '2026-12-26', platform: 'Хабр', title: 'Заголовок агента', url: 'https://habr.com/ru/articles/agent-write/',
        utm_source: 'habr', utm_campaign: 'agent-zima', target_url: 'https://vedarai.ru/tours', status: 'published',
      }]);
      if ('error' in fill) throw new Error(fill.error);
      expect(await applyImportedRecords(fill.records)).toMatchObject({ inserted: 0, updated: 1 });
      expect((await pool.query(`SELECT title, canonical_url FROM pr_publications WHERE id = $1`, [id])).rows[0])
        .toMatchObject({ title: 'Заголовок агента', canonical_url: 'https://vedarai.ru/tours' });

      await pool.query(`UPDATE pr_publications SET title = 'Поправил человек' WHERE id = $1`, [id]);
      const again = recordsFromAgent([{
        date: '2026-12-26', platform: 'Хабр', title: 'Снова агент', url: 'https://habr.com/ru/articles/agent-write/',
        utm_source: 'habr', utm_campaign: 'agent-zima', status: 'published',
      }]);
      if ('error' in again) throw new Error(again.error);
      const kept = await applyImportedRecords(again.records);
      expect(kept.keptManual).toBeGreaterThan(0);
      expect((await pool.query(`SELECT title FROM pr_publications WHERE id = $1`, [id])).rows[0].title).toBe('Поправил человек');
      expect((await pool.query(`SELECT 1 FROM pr_publications WHERE url = 'https://habr.com/ru/articles/agent-write/'`)).rowCount).toBe(1);
    });

    it('список отдаётся страницами без дыр и повторов; обрезка названа (#5056)', async () => {
      const { listAgentPublications } = await import('@/lib/pr-studio/agent-publications');
      await pool.query(
        `INSERT INTO pr_publications (title, platform, platform_label, status, url)
         SELECT 'Страница ' || n, 'pagetest', 'Проба', 'published', 'https://example.com/page/' || n FROM generate_series(1, 5) n`);
      const all = { platform: 'pagetest', date1: null, date2: null };
      const ids: number[] = [];
      const cuts: Array<[boolean, number | null]> = [];
      for (let offset: number | null = 0; offset !== null;) {
        const page: Awaited<ReturnType<typeof listAgentPublications>> = await listAgentPublications({ ...all, limit: 2, offset });
        ids.push(...page.publications.map((p) => p.id));
        cuts.push([page.truncated, page.nextOffset]);
        offset = page.nextOffset;
      }
      expect(cuts).toEqual([[true, 2], [true, 4], [false, null]]);
      expect(new Set(ids).size).toBe(5);
      // Ровно полная страница — не обрезка.
      expect(await listAgentPublications({ ...all, limit: 5, offset: 0 })).toMatchObject({ truncated: false, nextOffset: null });
      await pool.query(`DELETE FROM pr_publications WHERE platform = 'pagetest'`);
    });

    it('1673: дата старой записи — только из адреса, который её называет, и тем же правилом, что у новых', async () => {
      const { dateFromUrl } = await import('@/lib/pr-studio/publications-import');
      const { readFileSync } = await import('node:fs');
      const urls = [
        'https://x.com/vedar/status/2002345629118476345', 'https://twitter.com/i/web/status/2002345629118476345?s=20',
        'https://blog.example.com/2026/10/31/post/', 'https://blog.example.com/2026/02/31/post/',
        'https://blog.example.com/2019/05/05/post/', 'https://x.com/vedar/status/12345', 'https://vk.com/wall-1_2026',
        'https://blog.example.com/2026/02/31/2026/10/31/post/', 'https://notx.com/a/status/2002345629118476345', 'https://youtube.com/shorts/abcdef',
      ];
      const add = async (url: string, more = '') => (await pool.query<{ id: string }>(
        `INSERT INTO pr_publications (title, platform, status, url${more ? ', import_snapshot' : ''})
         VALUES ('Дата', 'datetest', 'published', $1${more ? `, '${more}'::jsonb` : ''}) RETURNING id::text AS id`, [url])).rows[0].id;
      const ids = [];
      for (const u of urls) ids.push(await add(u));
      const withSnapshot = await add(urls[0], '{"date":null,"title":"Дата"}');
      const erased = await add(urls[0], '{"date":"2026-12-01"}');
      const draft = (await pool.query<{ id: string }>(
        `INSERT INTO pr_publications (title, platform, status, url) VALUES ('Дата', 'datetest', 'draft', $1) RETURNING id::text AS id`, [urls[0]])).rows[0].id;
      const sql = readFileSync('migrations/1673_pr_publications_date_from_url.sql', 'utf8');
      const read = async () => new Map((await pool.query<{ id: string; day: string | null; snap: string | null }>(
        `SELECT id::text AS id, to_char(published_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD HH24:MI') AS day, import_snapshot->>'date' AS snap
           FROM pr_publications WHERE platform = 'datetest'`)).rows.map((r) => [r.id, r]));
      await pool.query(sql);
      const rows = await read();
      const midnight = (d: string | null) => (d ? `${d} 00:00` : null);
      // Старое (2019) правило новых записей примет, заполнение — нет: Ведара тогда не было.
      // Негодный день раньше годного миграцию не роняет, и правило у обеих сторон одно.
      expect(dateFromUrl(urls[7])).toBe('2026-10-31');
      urls.forEach((u, i) => expect(rows.get(ids[i])!.day, u).toBe(
        u.includes('/2019/') ? null : midnight(dateFromUrl(u))));
      expect(rows.get(ids[0])!.day).toMatch(/^202\d-/);
      expect(rows.get(ids[2])!.day).toBe('2026-10-31 00:00');
      expect(rows.get(withSnapshot)).toMatchObject({ day: rows.get(ids[0])!.day, snap: dateFromUrl(urls[0]) });
      expect([rows.get(erased)!.day, rows.get(draft)!.day]).toEqual([null, null]);
      // Повтор ничего не меняет.
      await pool.query(sql);
      expect(await read()).toEqual(rows);
      await pool.query(`DELETE FROM pr_publications WHERE platform = 'datetest'`);
    });

    it('площадки аналитики названы по справочнику, а не именем первой записи', async () => {
      const { loadAnalyticsRange } = await import('@/lib/pr-studio/analytics');
      await pool.query(
        `INSERT INTO pr_publications (title, platform, platform_label, status, url, published_at) VALUES
           ('Клип', 'vk', 'VK Клипы', 'published', 'https://vk.com/labeltest', '2026-12-31T00:00:00+12:00'),
           ('Каталог', 'catalog', 'mcp.tc', 'published', 'https://mcp.tc/labeltest', '2026-12-31T00:00:00+12:00')`);
      const a = await loadAnalyticsRange('2026-12-20', '2026-12-26', null);
      expect(a.platforms.find((p) => p.code === 'vk')?.label).toBe('ВКонтакте');
      expect(a.platforms.find((p) => p.code === 'catalog')?.label).toBe('Каталоги');
      await pool.query(`DELETE FROM pr_publications WHERE url LIKE '%/labeltest'`);
    });

    it('дата из адреса: пустую заполняет, записанную не трогает ни пропуск, ни null (#5056)', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const url = 'https://x.com/vedar/status/2134634923422658617';
      const send = async (item: object) => {
        const out = recordsFromAgent([{ platform: 'X', url, ...item }]);
        if ('error' in out) throw new Error(out.error);
        await applyImportedRecords(out.records);
        return (await pool.query<{ day: string | null }>(
          `SELECT to_char(published_at AT TIME ZONE 'Asia/Kamchatka', 'YYYY-MM-DD') AS day FROM pr_publications WHERE url = $1`, [url])).rows[0].day;
      };
      await pool.query(`DELETE FROM pr_publications WHERE url = $1`, [url]);
      expect(await send({ status: 'draft' })).toBeNull();
      // Статус не назван, запись — черновик: даты по-прежнему нет.
      expect(await send({})).toBeNull();
      expect(await send({ status: 'published' })).toBe('2026-12-21');
      expect(await send({ date: '2026-12-25' })).toBe('2026-12-25');
      expect(await send({ date: null })).toBe('2026-12-25');
      expect(await send({})).toBe('2026-12-25');
      // Статус вернул в черновик человек: «опубликовано» агента не записывается, и дата из адреса — тоже.
      const both = `SELECT status, published_at, planned_at FROM pr_publications WHERE url = $1`;
      await pool.query(`UPDATE pr_publications SET status = 'draft', published_at = NULL, planned_at = NULL WHERE url = $1`, [url]);
      await send({ status: 'published' });
      expect((await pool.query(both, [url])).rows[0]).toEqual({ status: 'draft', published_at: null, planned_at: null });
      // То же без снимка загрузки.
      await pool.query(`UPDATE pr_publications SET import_snapshot = NULL WHERE url = $1`, [url]);
      await send({ status: 'published' });
      expect((await pool.query(both, [url])).rows[0]).toEqual({ status: 'draft', published_at: null, planned_at: null });
      await pool.query(`DELETE FROM pr_publications WHERE url = $1`, [url]);
    });

    it('пропущенные title и status не затирают записанное', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const first = recordsFromAgent([{
        date: '2026-12-20', platform: 'vk', title: 'Черновик агента', url: 'https://vk.com/wall-agent-omit',
        status: 'scheduled',
      }]);
      if ('error' in first) throw new Error(first.error);
      expect(await applyImportedRecords(first.records)).toMatchObject({ inserted: 1 });
      const again = recordsFromAgent([{ platform: 'vk', url: 'https://vk.com/wall-agent-omit' }]);
      if ('error' in again) throw new Error(again.error);
      await applyImportedRecords(again.records);
      expect((await pool.query(
        `SELECT title, status FROM pr_publications WHERE url = 'https://vk.com/wall-agent-omit'`,
      )).rows[0]).toMatchObject({ title: 'Черновик агента', status: 'scheduled' });
    });

    it('совпадение по заголовку заполняет пустой URL и ключ; вариант адреса не плодит дубль', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const { publicationSourceKey } = await import('@/lib/pr-studio/publications-import');
      await pool.query(
        `INSERT INTO pr_publications (title, platform, platform_label, status, source_key, notes)
         VALUES ('Вышла без адреса', 'habr', 'Хабр', 'draft', 'publications-list:nourl:habr:agent-title', 'ручная строка')`,
      );
      const fill = recordsFromAgent([{
        platform: 'Хабр', title: 'Вышла без адреса', url: 'https://habr.com/ru/articles/agent-title/',
      }]);
      if ('error' in fill) throw new Error(fill.error);
      expect(await applyImportedRecords(fill.records)).toMatchObject({ inserted: 0, updated: 1 });
      const row = (await pool.query<{ url: string; source_key: string }>(
        `SELECT url, source_key FROM pr_publications WHERE title = 'Вышла без адреса' AND platform = 'habr'`,
      )).rows[0];
      expect(row.url).toBe('https://habr.com/ru/articles/agent-title/');
      expect(row.source_key).toBe(publicationSourceKey('https://habr.com/ru/articles/agent-title/'));

      const variant = recordsFromAgent([{
        platform: 'Хабр', title: 'Вышла без адреса', url: 'https://www.habr.com/ru/articles/agent-title',
      }]);
      if ('error' in variant) throw new Error(variant.error);
      await applyImportedRecords(variant.records);
      expect((await pool.query(
        `SELECT 1 FROM pr_publications WHERE title = 'Вышла без адреса' AND platform = 'habr'`,
      )).rowCount).toBe(1);
    });

    it('после первого заполнения пустые UTM ещё можно дописать', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      await pool.query(
        `INSERT INTO pr_publications (title, platform, platform_label, status, url, source_key, utm_sets, notes)
         VALUES ('Без меток', 'habr', 'Хабр', 'published', 'https://habr.com/ru/articles/agent-utm/',
                 'publications-list:habr.com/ru/articles/agent-utm', '[]'::jsonb, 'ручная строка')`,
      );
      const first = recordsFromAgent([{
        platform: 'Хабр', title: 'Без меток', url: 'https://habr.com/ru/articles/agent-utm/',
        target_url: 'https://vedarai.ru/tours',
      }]);
      if ('error' in first) throw new Error(first.error);
      await applyImportedRecords(first.records);
      const second = recordsFromAgent([{
        platform: 'Хабр', url: 'https://habr.com/ru/articles/agent-utm/',
        utm_source: 'habr', utm_campaign: 'agent-utm',
      }]);
      if ('error' in second) throw new Error(second.error);
      await applyImportedRecords(second.records);
      const utm = (await pool.query<{ utm_sets: { source: string | null; campaign: string | null }[] }>(
        `SELECT utm_sets FROM pr_publications WHERE url = 'https://habr.com/ru/articles/agent-utm/'`,
      )).rows[0].utm_sets;
      expect(utm).toEqual([{ source: 'habr', medium: null, campaign: 'agent-utm' }]);
    });

    it('после заполнения строки без снимка ручные значения сохраняются', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const { publicationSourceKey } = await import('@/lib/pr-studio/publications-import');
      const url = 'https://habr.com/ru/articles/agent-manual-snapshot/';
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO pr_publications (title, platform, platform_label, status, url, notes)
         VALUES ('Ручной заголовок', 'habr', 'Хабр', 'draft', $1, 'ручная строка') RETURNING id::text AS id`,
        [url],
      );
      const id = inserted.rows[0].id;
      const first = recordsFromAgent([{
        platform: 'Хабр', url, target_url: 'https://vedarai.ru/tours',
      }]);
      if ('error' in first) throw new Error(first.error);
      await applyImportedRecords(first.records);
      const second = recordsFromAgent([{
        platform: 'Хабр', url: 'https://www.habr.com/ru/articles/agent-manual-snapshot',
        title: 'Заголовок агента', status: 'published', utm_source: 'habr', utm_campaign: 'manual-snapshot',
      }]);
      if ('error' in second) throw new Error(second.error);
      await applyImportedRecords(second.records);
      const rows = await pool.query(
        `SELECT title, status, url, source_key, utm_sets FROM pr_publications
          WHERE id = $1 OR source_key = $2`,
        [id, publicationSourceKey(url)],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toEqual({
        title: 'Ручной заголовок', status: 'draft', url, source_key: publicationSourceKey(url),
        utm_sets: [{ source: 'habr', medium: null, campaign: 'manual-snapshot' }],
      });
      const duplicates = await pool.query(
        `SELECT 1 FROM pr_publications WHERE url IN ($1, $2)`,
        [url, 'https://www.habr.com/ru/articles/agent-manual-snapshot'],
      );
      expect(duplicates.rowCount).toBe(1);
    });

    it('старый ключ после совпадения по URL не плодит дубль на другом написании', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const stored = 'https://habr.com/ru/articles/agent-stale-key/';
      await pool.query(
        `INSERT INTO pr_publications (title, platform, platform_label, status, url, source_key, notes)
         VALUES ('Старый ключ', 'habr', 'Хабр', 'published', $1, 'publications-list:old:agent-stale', 'ручная строка')`,
        [stored],
      );
      const first = recordsFromAgent([{ platform: 'Хабр', title: 'Старый ключ', url: stored }]);
      if ('error' in first) throw new Error(first.error);
      await applyImportedRecords(first.records);
      const afterFirst = (await pool.query<{ source_key: string }>(
        `SELECT source_key FROM pr_publications WHERE title = 'Старый ключ'`,
      )).rows[0];
      const { publicationSourceKey } = await import('@/lib/pr-studio/publications-import');
      expect(afterFirst.source_key).toBe(publicationSourceKey(stored));
      const variant = recordsFromAgent([{
        platform: 'Хабр', title: 'Старый ключ', url: 'https://www.habr.com/ru/articles/agent-stale-key',
      }]);
      if ('error' in variant) throw new Error(variant.error);
      await applyImportedRecords(variant.records);
      expect((await pool.query(`SELECT 1 FROM pr_publications WHERE title = 'Старый ключ'`)).rowCount).toBe(1);
      await pool.query(
        `UPDATE pr_publications SET url = 'https://habr.com/ru/articles/agent-stale-human/' WHERE title = 'Старый ключ'`,
      );
      const retry = recordsFromAgent([{ platform: 'Хабр', title: 'Старый ключ', url: stored }]);
      if ('error' in retry) throw new Error(retry.error);
      await applyImportedRecords(retry.records);
      expect((await pool.query(`SELECT 1 FROM pr_publications WHERE title = 'Старый ключ'`)).rowCount).toBe(1);
    });

    it('другое написание адреса узнаёт строку со старым ключом', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      await pool.query(
        `INSERT INTO pr_publications (title, platform, platform_label, status, url, source_key, notes)
         VALUES ('Другое написание', 'habr', 'Хабр', 'published',
                 'https://habr.com/ru/articles/agent-spelling/', 'publications-list:old:agent-spelling', 'ручная строка')`,
      );
      const variant = recordsFromAgent([{
        platform: 'Хабр', title: 'Другое написание', url: 'https://www.habr.com/ru/articles/agent-spelling',
      }]);
      if ('error' in variant) throw new Error(variant.error);
      expect(await applyImportedRecords(variant.records)).toMatchObject({ inserted: 0 });
      const row = (await pool.query<{ url: string; source_key: string }>(
        `SELECT url, source_key FROM pr_publications WHERE title = 'Другое написание'`,
      )).rows[0];
      const { publicationSourceKey } = await import('@/lib/pr-studio/publications-import');
      expect(row.url).toBe('https://habr.com/ru/articles/agent-spelling/');
      expect(row.source_key).toBe(publicationSourceKey('https://habr.com/ru/articles/agent-spelling/'));
      expect((await pool.query(`SELECT 1 FROM pr_publications WHERE title = 'Другое написание'`)).rowCount).toBe(1);
    });

    it('после ручной смены адреса повтор исходного URL не плодит дубль', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const { publicationSourceKey } = await import('@/lib/pr-studio/publications-import');
      const original = 'https://habr.com/ru/articles/agent-replaced/';
      const replaced = 'https://habr.com/ru/articles/agent-replaced-human/';
      const first = recordsFromAgent([{
        platform: 'Хабр', title: 'Адрес сменили', url: original, status: 'published',
      }]);
      if ('error' in first) throw new Error(first.error);
      expect(await applyImportedRecords(first.records)).toMatchObject({ inserted: 1 });
      await pool.query(
        `UPDATE pr_publications SET url = $2 WHERE source_key = $1`,
        [publicationSourceKey(original), replaced],
      );
      const again = recordsFromAgent([{ platform: 'Хабр', title: 'Адрес сменили', url: replaced }]);
      if ('error' in again) throw new Error(again.error);
      await applyImportedRecords(again.records);
      const row = (await pool.query<{ url: string; source_key: string }>(
        `SELECT url, source_key FROM pr_publications WHERE title = 'Адрес сменили'`,
      )).rows[0];
      expect(row.url).toBe(replaced);
      expect(row.source_key).toBe(publicationSourceKey(original));
      const retry = recordsFromAgent([{ platform: 'Хабр', title: 'Адрес сменили', url: original }]);
      if ('error' in retry) throw new Error(retry.error);
      await applyImportedRecords(retry.records);
      expect((await pool.query(`SELECT 1 FROM pr_publications WHERE title = 'Адрес сменили'`)).rowCount).toBe(1);
    });

    it('новая публикация не запирает чужие строки реестра', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      await pool.query(
        `INSERT INTO pr_publications (title, platform, platform_label, status, url, source_key, notes)
         VALUES ('Чужая строка замка', 'habr', 'Хабр', 'published',
                 'https://habr.com/ru/articles/agent-lock-other/', 'publications-list:agent-lock-other', 'ручная строка')`,
      );
      const blocker = await pool.connect();
      try {
        await blocker.query('BEGIN');
        await blocker.query(`SELECT id FROM pr_publications WHERE title = 'Чужая строка замка' FOR UPDATE`);
        const incoming = recordsFromAgent([{
          platform: 'Хабр', title: 'Новая без совпадения', url: 'https://habr.com/ru/articles/agent-lock-new/',
        }]);
        if ('error' in incoming) throw new Error(incoming.error);
        const write = applyImportedRecords(incoming.records);
        const raced = await Promise.race([
          write.then(() => 'done' as const),
          new Promise<'timeout'>((resolve) => { setTimeout(() => resolve('timeout'), 2000); }),
        ]);
        expect(raced).toBe('done');
        expect(await write).toMatchObject({ inserted: 1 });
      } finally {
        await blocker.query('ROLLBACK').catch((e: unknown) => {
          console.error('[pr-studio.pg] откат чужого замка', e);
        });
        blocker.release();
      }
    });

    it('отклонённая правка URL не двигает ключ и не плодит дубль', async () => {
      const { recordsFromAgent } = await import('@/lib/pr-studio/agent-publications');
      const { applyImportedRecords } = await import('@/lib/pr-studio/registry-import');
      const { publicationSourceKey } = await import('@/lib/pr-studio/publications-import');
      const original = 'https://habr.com/ru/articles/agent-key/';
      const first = recordsFromAgent([{
        platform: 'Хабр', title: 'Ключ цел', url: original, status: 'published',
      }]);
      if ('error' in first) throw new Error(first.error);
      expect(await applyImportedRecords(first.records)).toMatchObject({ inserted: 1 });
      await pool.query(
        `UPDATE pr_publications SET url = 'https://habr.com/ru/articles/agent-key-human/' WHERE source_key = $1`,
        [publicationSourceKey(original)],
      );
      const again = recordsFromAgent([{ platform: 'Хабр', title: 'Ключ цел', url: original }]);
      if ('error' in again) throw new Error(again.error);
      await applyImportedRecords(again.records);
      const row = (await pool.query<{ url: string; source_key: string }>(
        `SELECT url, source_key FROM pr_publications WHERE title = 'Ключ цел'`,
      )).rows[0];
      expect(row.url).toBe('https://habr.com/ru/articles/agent-key-human/');
      expect(row.source_key).toBe(publicationSourceKey(original));
      expect((await pool.query(`SELECT 1 FROM pr_publications WHERE title = 'Ключ цел'`)).rowCount).toBe(1);
    });

    it('аналитика за date1/date2 — те же блоки, без строк посетителя', async () => {
      const { loadAnalyticsRange } = await import('@/lib/pr-studio/analytics');
      const a = await loadAnalyticsRange('2026-12-20', '2026-12-26', null);
      expect(a.days).toBe(7);
      expect(a.periods.current[0]).toBe('2026-12-20');
      expect(a.periods.current.at(-1)).toBe('2026-12-26');
      expect(a.visits.ok && a.table.ok && a.referrers.ok && a.publications.ok).toBe(true);
      const text = JSON.stringify(a);
      expect(text).not.toMatch(/visitor_hash|session_id|ip_hash/);
    });
  });
});
