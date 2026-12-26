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
      const r = await import('@/lib/pr-studio/registry');
      const preview = await r.previewImport(LIST);
      expect(preview.records).toHaveLength(3);
      expect(preview.records.every((x) => !x.exists)).toBe(true);
      expect((await pool.query('SELECT 1 FROM pr_publications')).rowCount).toBe(0);

      const keys = preview.records.map((x) => x.sourceKey);
      expect(await r.applyImport(LIST, [keys[0], keys[1], 'чужой-ключ'])).toEqual({ inserted: 2, existed: 0, unknownKeys: 1 });
      expect(await r.applyImport(LIST, keys)).toEqual({ inserted: 1, existed: 2, unknownKeys: 0 });
      expect((await r.previewImport(LIST)).records.every((x) => x.exists)).toBe(true);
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
      const by = (platform: string) => reg.rows.ok ? reg.rows.data.find((x) => x.platform === platform) : undefined;
      expect(by('youtube_shorts')).toMatchObject({ utmVisits: 2, utmShared: false, publishedOn: '2026-12-26', utmCampaign: 'studio-palets' });
      expect(by('ranken')).toMatchObject({ utmVisits: 0 });
      expect(by('vk')).toMatchObject({ utmVisits: null, utmSource: null });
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
  });
});
