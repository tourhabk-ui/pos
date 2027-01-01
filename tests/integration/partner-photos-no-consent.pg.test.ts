/**
 * Снимки партнёров без согласия на карточки мест — на настоящем PostgreSQL
 * (1263 «Местечко Камчатка», 1265 «Край Вулканов»).
 *
 * «Местечко Камчатка» дало «ДА» на снимки своих туров (1217), а 14.10 их кадры
 * легли и на карточки мест. Владелец 15.10 на вопрос, покрывает ли то «ДА»
 * карточки мест: «пока нет получим согласе востановим». У «Края Вулканов» было
 * только слово владельца «публикуй фото и туры» (1177) — о турах, — и его кадры
 * спрятаны тем же порядком. Отсюда три обещания, и каждое проверяется здесь
 * поведением, а не текстом:
 *
 *   спрятано — карточка, фото путевых точек маршрута и обе раздачи кадра не
 *     отдают ни героя, ни кадра галереи партнёра; подписи с его именем нет;
 *     и прячет каждая миграция только своего партнёра;
 *   не удалено — строки на месте, с автором и ключом хранилища;
 *   восстановимо — обратная правка из хвоста миграции, выполненная как есть,
 *     возвращает кадры на карточку — и только своего партнёра. Комментарий,
 *     обещающий возврат, без этой проверки был бы объявлением без исполнения
 *     (§10.09).
 *
 *   1431 привязывает кадры, спрятанные 1263/1265, к партнёру (`partner_id`).
 *     До 21.11 такой кадр показывался только при согласии версии,
 *     называющей карточки мест; владелец 20–21.11 («делай без их согласия»,
 *     «и на местах тоже») — согласие больше не условие: кадр партнёра виден
 *     на карточке, у маршрута и по адресу, с подписью и ссылкой на партнёра,
 *     и подпись или отзыв согласия этого не меняют. Кадр оператора на паузе
 *     витринных блоков («Местечко», lib/operators/site-pause, 21.11) не
 *     показывается нигде.
 *
 * Мок ответил бы на любой SQL, поэтому сцена разыгрывается на схеме baseline
 * прода плюс всех миграций; 1263 и 1265 затем прогоняются ещё дважды по
 * засеянным строкам — так же, как они лягут на прод, и повторно, как велит
 * идемпотентность.
 *
 * Своя база `partner_photos_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// Загрузка из админки (ревью #3291) — роут за requireAdmin.
vi.mock('@/lib/auth/middleware', () => ({ requireAdmin: async () => ({ userId: 'admin', role: 'admin' }) }));
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { createTestDatabase } from '../helpers/pg-schema';

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[partner-photos-no-consent.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'partner_photos_test';
const OWNER = 'владелец платформы';

/** Место с героем партнёра и двумя кадрами галереи: партнёра и владельца. */
const SPRINGS = { id: 'b1260000-0000-4000-8000-000000000001', ark: 'a1260000-0000-4000-8000-000000000001' };
/** То же устройство — у второго партнёра. */
const LAKE = { id: 'b1260000-0000-4000-8000-000000000003', ark: 'a1260000-0000-4000-8000-000000000003' };
/** Место с героем владельца — контроль: его ни одна из миграций не трогает. */
const VOLCANO = { id: 'b1260000-0000-4000-8000-000000000002', ark: 'a1260000-0000-4000-8000-000000000002' };
const ROUTE = 'c1260000-0000-4000-8000-000000000001';

const CASES = [
  {
    no: 1263, partner: 'Местечко Камчатка', place: SPRINGS,
    sql: readFileSync(join(process.cwd(), 'migrations/1263_partner_photos_no_consent_hidden.sql'), 'utf-8'),
  },
  {
    no: 1265, partner: 'Край Вулканов', place: LAKE,
    sql: readFileSync(join(process.cwd(), 'migrations/1265_volcanoesland_photos_off_place_cards.sql'), 'utf-8'),
  },
] as const;
const [MESTECHKO, VOLCANOESLAND] = CASES;
const M1431 = readFileSync(join(process.cwd(), 'migrations/1431_place_gallery_partner_consent.sql'), 'utf-8');
const M1436 = readFileSync(join(process.cwd(), 'migrations/1436_partner_tour_photos_on_bare_places.sql'), 'utf-8');
const M1655 = readFileSync(join(process.cwd(), 'migrations/1655_partner_photos_picked_by_eye.sql'), 'utf-8');
const M1659 = readFileSync(join(process.cwd(), 'migrations/1659_commons_photos_for_bare_places.sql'), 'utf-8');
const M1513 = readFileSync(join(process.cwd(), 'migrations/1513_zelenovskie_ozerki_zaporozhets_photos.sql'), 'utf-8');
const M1515 = readFileSync(join(process.cwd(), 'migrations/1515_zelenovskie_ozerki_winter_first_pools.sql'), 'utf-8');
const SLUGS = { 'Местечко Камчатка': 'mestechko', 'Край Вулканов': 'volcanoesland' } as const;

const S3 = 'https://s3.example.test/bucket';
const heroUrl = (ark: string) => `${S3}/places/${ark}/hero.jpg`;
const galleryUrl = (ark: string, pos: number) => `${S3}/places/${ark}/g${pos}.jpg`;

/** Обратная правка — строки хвоста после «Вернуть», без «-- », как есть. */
function restoreSql(migration: string): string {
  const at = migration.indexOf('-- Вернуть');
  expect(at, 'в миграции нет обратной правки').toBeGreaterThan(-1);
  return migration.slice(at)
    .split('\n')
    .slice(1)
    .filter((l) => l.startsWith('-- '))
    .map((l) => l.slice(3))
    .join('\n');
}

withPg('снимки партнёров без согласия: спрятаны, не удалены, восстановимы (1263, 1265)', () => {
  let pool: import('pg').Pool;

  async function card(id: string) {
    const { loadPlaceDetail } = await import('@/lib/places/place-detail');
    const res = await loadPlaceDetail(id, { countView: false });
    expect(res.status).toBe(200);
    return res.body.data as {
      images: string[]; photoUrl: string | null; photoCount: number;
      photoAttribution: { author: string | null } | null; photoCredits: Record<string, string | null>;
    };
  }

  async function heroStatus(ark: string): Promise<number> {
    const { GET } = await import('@/app/api/images/route/[routeId]/route');
    const res = await GET(new NextRequest(`http://localhost/api/images/route/${ark}`), {
      params: Promise.resolve({ routeId: ark }),
    });
    return res.status;
  }

  async function galleryStatus(ark: string, position: number): Promise<number> {
    const { GET } = await import('@/app/api/images/place-gallery/[arkId]/[position]/route');
    const res = await GET(new NextRequest(`http://localhost/api/images/place-gallery/${ark}/${position}`), {
      params: Promise.resolve({ arkId: ark, position: String(position) }),
    });
    return res.status;
  }

  async function routePhotos(): Promise<string[]> {
    const { WAYPOINT_PHOTOS_SQL } = await import('@/lib/routes/waypoint-photos');
    const { rows } = await pool.query<{ url: string }>(WAYPOINT_PHOTOS_SQL, [ROUTE]);
    return rows.map((r) => r.url);
  }

  /** Только строки сцены: миграции кладут и свои снимки к своим местам. */
  async function snapshot() {
    return (await pool.query(
      `SELECT 'hero' AS t, route_id::text AS ark, NULL::int AS pos, model, author, s3_key, s3_url, NULL AS hidden_reason
         FROM ai_route_images WHERE route_id = ANY($1::uuid[])
       UNION ALL
       SELECT 'gallery', ark_id::text, position, NULL, author, s3_key, s3_url, hidden_reason
         FROM place_gallery_photos WHERE ark_id = ANY($1::uuid[])
       ORDER BY 1, 2, 3`,
      [[SPRINGS.ark, LAKE.ark, VOLCANO.ark]],
    )).rows as Array<{ t: string; ark: string; pos: number | null; model: string | null; author: string; s3_url: string; hidden_reason: string | null }>;
  }

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });

    // Карточка и раздача читают пул приложения — ему нужен тот же адрес.
    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    for (const [p, name, type] of [
      [SPRINGS, 'Налычевские источники (тест)', 'hot_spring'],
      [LAKE, 'Курильское озеро (тест)', 'lake'],
      [VOLCANO, 'Корякская сопка (тест)', 'volcano'],
    ] as const) {
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, $2, 53.4, 158.9, $3, $4, 'avachinsky', TRUE)`,
        [p.id, name, p.ark, type],
      );
    }
    for (const c of CASES) {
      await pool.query(
        `INSERT INTO ai_route_images (route_id, s3_url, s3_key, model, author, license, source_url)
         VALUES ($1, $2, $3, 'manual-upload', $4, 'с разрешения туроператора', 'https://vedarai.ru/operators/partner')`,
        [c.place.ark, heroUrl(c.place.ark), `photos/test/${c.no}-hero.jpg`, c.partner],
      );
      await pool.query(
        `INSERT INTO place_gallery_photos (ark_id, position, s3_url, width, height, caption, author)
         VALUES ($1, 1, $2, 1200, 860, 'Кадр партнёра', $3),
                ($1, 2, $4, 1280, 720, 'Кадр владельца', $5)`,
        [c.place.ark, galleryUrl(c.place.ark, 1), c.partner, galleryUrl(c.place.ark, 2), OWNER],
      );
    }
    await pool.query(
      `INSERT INTO ai_route_images (route_id, s3_url, s3_key, model, author)
       VALUES ($1, $2, 'migrations/photos/owner.jpg', 'manual-upload', $3)`,
      [VOLCANO.ark, heroUrl(VOLCANO.ark), OWNER],
    );
    await pool.query(
      `INSERT INTO kamchatka_routes (id, category, title, zone, is_visible)
       VALUES ($1, 'trekking', 'Налычевская долина (тест)', 'avachinsky', TRUE)`,
      [ROUTE],
    );
    await pool.query(
      `INSERT INTO route_waypoints (route_id, place_id, position, link_kind) VALUES
         ($1, $2, 0, 'waypoint'), ($1, $3, 1, 'waypoint'), ($1, $4, 2, 'waypoint')`,
      [ROUTE, SPRINGS.id, VOLCANO.id, LAKE.id],
    );
  }, 300_000);

  afterAll(async () => {
    const { pool: appPool } = await import('@/lib/db-pool');
    await Promise.resolve(appPool.end()).catch(() => undefined);
    await pool?.end().catch(() => undefined);
  });

  it('до миграций кадры обоих партнёров на карточках — сцена поставлена верно', async () => {
    for (const { partner, place } of CASES) {
      const c = await card(place.id);
      expect(c.images.some((u) => u.startsWith(`/api/images/route/${place.ark}`)), partner).toBe(true);
      expect(c.images.some((u) => u.startsWith(`/api/images/place-gallery/${place.ark}/1`)), partner).toBe(true);
      expect(c.photoAttribution?.author).toBe(partner);
      expect(await heroStatus(place.ark)).toBe(302);
      expect(await galleryStatus(place.ark, 1)).toBe(302);
    }
  });

  it('каждая миграция прячет кадры своего партнёра по автору и ничего не удаляет; повтор ничего не меняет', async () => {
    const before = await snapshot();
    const of = (rows: typeof before, ark: string) => rows.filter((r) => r.ark === ark);

    // 1263 — только «Местечко»: кадры «Края Вулканов» на месте.
    await pool.query(MESTECHKO.sql);
    const afterFirst = await snapshot();
    expect(of(afterFirst, LAKE.ark)).toEqual(of(before, LAKE.ark));
    expect(of(afterFirst, VOLCANO.ark)).toEqual(of(before, VOLCANO.ark));

    // 1265 — только «Край Вулканов»: кадры «Местечка» его не касаются.
    await pool.query(VOLCANOESLAND.sql);
    const both = await snapshot();
    expect(of(both, SPRINGS.ark)).toEqual(of(afterFirst, SPRINGS.ark));
    expect(of(both, VOLCANO.ark)).toEqual(of(before, VOLCANO.ark));

    for (const c of CASES) await pool.query(c.sql);
    expect(await snapshot()).toEqual(both);
    expect(both).toHaveLength(before.length);

    for (const { partner, place } of CASES) {
      const rows = of(both, place.ark);
      // Автор и адрес в хранилище остались — вернуть будет что.
      expect(rows.find((r) => r.t === 'hero')).toMatchObject({
        model: 'partner-no-consent', author: partner, s3_url: heroUrl(place.ark),
      });
      const g1 = rows.find((r) => r.t === 'gallery' && r.pos === 1)!;
      expect(g1.hidden_reason, partner).toMatch(/согласия на показ на карточках мест пока нет/);
      expect(g1.hidden_reason, partner).toContain(`«${partner}»`);
      expect(g1.s3_url).toBe(galleryUrl(place.ark, 1));
      expect(rows.find((r) => r.t === 'gallery' && r.pos === 2)?.hidden_reason).toBeNull();
    }
    expect(of(both, VOLCANO.ark)[0]).toMatchObject({ model: 'manual-upload', author: OWNER });
  });

  it('карточки мест: ни героя, ни кадра партнёра, ни его имени в подписи; кадр владельца остался', async () => {
    for (const { partner, place } of CASES) {
      const c = await card(place.id);
      expect(c.images, partner).toHaveLength(1);
      expect(c.images[0]).toMatch(new RegExp(`^/api/images/place-gallery/${place.ark}/2\\?v=\\d+$`));
      // Первым кадром — оставшийся кадр галереи, а не адрес спрятанного героя:
      // при одном кадре PlaceHero берёт именно photoUrl.
      expect(c.photoUrl).toBe(c.images[0]);
      expect(c.photoCount).toBe(1);
      expect(c.photoAttribution).toBeNull();
      expect(Object.values(c.photoCredits)).toEqual([OWNER]);
      expect(JSON.stringify(c)).not.toContain(partner);
    }
  });

  it('фото маршрута из точек пути не берут спрятанное', async () => {
    const urls = await routePhotos();
    for (const { place } of CASES) {
      expect(urls.some((u) => u.includes(place.ark) && u.startsWith('/api/images/route/'))).toBe(false);
      expect(urls.some((u) => u.startsWith(`/api/images/place-gallery/${place.ark}/1`))).toBe(false);
      expect(urls.some((u) => u.startsWith(`/api/images/place-gallery/${place.ark}/2`))).toBe(true);
    }
    expect(urls.some((u) => u.startsWith(`/api/images/route/${VOLCANO.ark}`))).toBe(true);
  });

  it('раздача по прямому адресу: спрятанное — 404, остальное отдаётся', async () => {
    for (const { place } of CASES) {
      expect(await heroStatus(place.ark)).toBe(404);
      expect(await galleryStatus(place.ark, 1)).toBe(404);
      expect(await galleryStatus(place.ark, 2)).toBe(302);
    }
    expect(await heroStatus(VOLCANO.ark)).toBe(302);
  });

  it('обратная правка из хвоста миграции возвращает кадры своего партнёра — и только его', async () => {
    await pool.query(restoreSql(VOLCANOESLAND.sql));
    const lake = await card(LAKE.id);
    expect(lake.images[0]).toMatch(new RegExp(`^/api/images/route/${LAKE.ark}`));
    expect(lake.images).toHaveLength(3);
    expect(lake.photoAttribution?.author).toBe(VOLCANOESLAND.partner);
    expect(await heroStatus(LAKE.ark)).toBe(302);
    expect(await galleryStatus(LAKE.ark, 1)).toBe(302);
    // «Местечко» по-прежнему спрятано: возврат одного не возвращает другого.
    expect((await card(SPRINGS.id)).images).toHaveLength(1);
    expect(await heroStatus(SPRINGS.ark)).toBe(404);

    await pool.query(restoreSql(MESTECHKO.sql));
    const springs = await card(SPRINGS.id);
    expect(springs.images[0]).toMatch(new RegExp(`^/api/images/route/${SPRINGS.ark}`));
    expect(springs.images).toHaveLength(3);
    expect(springs.photoAttribution?.author).toBe(MESTECHKO.partner);
    expect(await heroStatus(SPRINGS.ark)).toBe(302);
    expect(await galleryStatus(SPRINGS.ark, 1)).toBe(302);
  });

  describe('кадр партнёра (1431) — без согласия с 21.11', () => {
    const partnerIds: Record<string, string> = {};

    async function sign(partnerId: string, version: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO partner_material_consents
           (partner_id, text_version, signed_text, sites, signer_name, signer_role, source,
            pd_consent_at, pd_consent_ip, pd_consent_source, pd_consent_version)
         VALUES ($1, $2, $3, '{}', 'Тест', 'директор', 'link', NOW(), '203.0.113.7', 'partner-consent-page', 'тест')
         RETURNING id::text`,
        [partnerId, version, 'Текст согласия для теста. '.repeat(12)],
      );
      return rows[0]!.id;
    }
    const revokeAll = (partnerId: string) => pool.query(
      `UPDATE partner_material_consents SET revoked_at = NOW(), revoke_reason = 'отозвано в тесте'
        WHERE partner_id = $1 AND revoked_at IS NULL`, [partnerId]);

    async function shown(place: { id: string; ark: string }) {
      const c = await card(place.id);
      return {
        onCard: c.images.some((u) => u.startsWith(`/api/images/place-gallery/${place.ark}/1`)),
        onRoute: (await routePhotos()).some((u) => u.startsWith(`/api/images/place-gallery/${place.ark}/1`)),
        direct: await galleryStatus(place.ark, 1),
        credits: Object.values(c.photoCredits),
        sources: Object.values((c as unknown as { photoRights: Record<string, { sourceUrl: string | null }> }).photoRights)
          .map((r) => r.sourceUrl),
      };
    }

    beforeAll(async () => {
      for (const c of CASES) {
        const slug = SLUGS[c.partner];
        const have = await pool.query<{ id: string }>(`SELECT id::text FROM partners WHERE slug = $1`, [slug]);
        partnerIds[c.partner] = have.rows[0]?.id ?? (await pool.query<{ id: string }>(
          `INSERT INTO partners (name, category, contact, slug) VALUES ($1, 'operator', '{}', $2) RETURNING id::text`,
          [c.partner, slug],
        )).rows[0]!.id;
        await pool.query(`DELETE FROM partner_material_consents WHERE partner_id = $1`, [partnerIds[c.partner]]);
        await pool.query(`UPDATE partners SET is_public = TRUE, name = $2 WHERE id = $1`, [partnerIds[c.partner], c.partner]);
      }
      // Как на проде: кадры спрятаны 1263/1265, затем приходит 1431.
      for (const c of CASES) await pool.query(c.sql);
    });

    it('1431 привязывает кадры галереи к партнёрам и снимает ручную причину; повтор ничего не меняет', async () => {
      await pool.query(M1431);
      const once = await snapshot();
      await pool.query(M1431);
      expect(await snapshot()).toEqual(once);
      const { rows } = await pool.query<{ ark: string; position: number; partner_id: string | null; hidden_reason: string | null }>(
        `SELECT ark_id::text AS ark, position, partner_id::text, hidden_reason
           FROM place_gallery_photos WHERE ark_id = ANY($1::uuid[]) ORDER BY ark_id, position`,
        [[SPRINGS.ark, LAKE.ark]],
      );
      for (const { partner, place } of CASES) {
        const g1 = rows.find((r) => r.ark === place.ark && r.position === 1)!;
        expect(g1, partner).toMatchObject({ partner_id: partnerIds[partner], hidden_reason: null });
        // Кадр владельца партнёру не приписан.
        expect(rows.find((r) => r.ark === place.ark && r.position === 2)?.partner_id).toBeNull();
      }
    });

    // Решение владельца 20–21.11 («делай без их согласия», «и на местах
    // тоже»): согласие больше не условие показа кадра партнёра.
    it('без подписи (21.11) — кадр партнёра на карточке, у маршрута и по адресу, с подписью и ссылкой на партнёра', async () => {
      const s0 = await shown(LAKE);
      expect(s0).toMatchObject({ onCard: true, onRoute: true, direct: 302 });
      expect(s0.credits).toContain(VOLCANOESLAND.partner);
      expect(s0.sources).toContain('/operators/volcanoesland');
      for (const { place } of CASES) expect(await galleryStatus(place.ark, 2)).toBe(302);
    });

    it('пауза «Местечка» снята 25.11 («Сними паузу») — его кадр на карточке, у маршрута и по адресу; кадр владельца на месте', async () => {
      const s0 = await shown(SPRINGS);
      expect(s0).toMatchObject({ onCard: true, onRoute: true, direct: 302 });
      expect(s0.credits).toContain(MESTECHKO.partner);
      expect(await galleryStatus(SPRINGS.ark, 2)).toBe(302);
    });

    it('подпись любой версии и её отзыв на показ не влияют', async () => {
      const { PLACE_CARDS_CONSENT_FROM } = await import('@/lib/legal/partner-materials-consent');
      const id = partnerIds[VOLCANOESLAND.partner]!;
      const before = await shown(LAKE);
      await sign(id, '2026-10-23');
      expect(await shown(LAKE)).toEqual(before);
      await revokeAll(id);
      await sign(id, PLACE_CARDS_CONSENT_FROM);
      expect(await shown(LAKE)).toEqual(before);
      await revokeAll(id);
      expect(await shown(LAKE)).toEqual(before);
    });

    it('загрузка из админки (ревью #3291): снимок с именем партнёра получает партнёра и ложится в галерею, даже у места без главного кадра', async () => {
      const NOHERO = { id: 'b1260000-0000-4000-8000-000000000009', ark: 'a1260000-0000-4000-8000-000000000009' };
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, 'Место без фото (тест)', 53.4, 158.9, $2, 'lake', 'avachinsky', TRUE)`,
        [NOHERO.id, NOHERO.ark],
      );
      const sharp = (await import('sharp')).default;
      const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 90, g: 90, b: 90 } } }).jpeg().toBuffer();
      const { POST } = await import('@/app/api/admin/places/[id]/photo/route');
      const upload = async (fields: Record<string, string>) => {
        const fd = new FormData();
        fd.set('file', new File([new Uint8Array(jpeg)], 'p.jpg', { type: 'image/jpeg' }));
        for (const [k, v] of Object.entries(fields)) fd.set(k, v);
        const res = await POST(new NextRequest(`http://localhost/api/admin/places/${NOHERO.id}/photo`, { method: 'POST', body: fd }),
          { params: Promise.resolve({ id: NOHERO.id }) });
        return { status: res.status, body: await res.json() as { slot?: string; partner?: { id: string } | null; rights?: { author: string | null } } };
      };

      // По автору, совпавшему с именем партнёра.
      const a = await upload({ author: ' местечко камчатка ' });
      expect(a.status).toBe(200);
      expect(a.body).toMatchObject({ slot: 'gallery', partner: { id: partnerIds[MESTECHKO.partner] }, rights: { author: MESTECHKO.partner } });
      // По полю partner_id — автор берётся из карточки партнёра.
      const b = await upload({ partner_id: partnerIds[VOLCANOESLAND.partner]!, author: 'кто угодно' });
      expect(b.body).toMatchObject({ slot: 'gallery', partner: { id: partnerIds[VOLCANOESLAND.partner] }, rights: { author: VOLCANOESLAND.partner } });
      // Снимок не партнёра — как раньше: у места без главного кадра — главным.
      const c = await upload({ author: 'владелец платформы' });
      expect(c.body).toMatchObject({ slot: 'hero', rights: { author: 'владелец платформы' } });

      const { rows } = await pool.query<{ position: number; partner_id: string | null }>(
        `SELECT position, partner_id::text FROM place_gallery_photos WHERE ark_id = $1 ORDER BY position`, [NOHERO.ark]);
      expect(rows).toEqual([
        { position: 1, partner_id: partnerIds[MESTECHKO.partner] },
        { position: 2, partner_id: partnerIds[VOLCANOESLAND.partner] },
      ]);
      // Без подписи (21.11) оба кадра показываются: пауза «Местечка» снята 25.11.
      const before = await card(NOHERO.id);
      expect(before.images.filter((u) => u.includes('/place-gallery/')).map((u) => u.split('?')[0]))
        .toEqual([`/api/images/place-gallery/${NOHERO.ark}/1`, `/api/images/place-gallery/${NOHERO.ark}/2`]);
      // Байты в базе — отдаются сами (200); объект хранилища был бы 302.
      expect(await galleryStatus(NOHERO.ark, 1)).toBe(200);
      expect(await galleryStatus(NOHERO.ark, 2)).toBe(200);
    });

    it('перепись «места без фото и снимки партнёров» (12.11): только записанная связь, тур со снимками, состояние согласия', async () => {
      const BARE = { id: 'b1260000-0000-4000-8000-00000000000b', ark: 'a1260000-0000-4000-8000-00000000000b' };
      await pool.query(
        `INSERT INTO places (id, name, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, 'Озеро без фото (тест)', 53.4, 158.9, $2, 'lake', 'avachinsky', TRUE)`,
        [BARE.id, BARE.ark],
      );
      // Туры — компании, которая стоит на витрине. Приостановленного
      // партнёра шлюз витрины не пускает, и кадры с его туров на карточки
      // мест не ставятся — кандидатами они не считаются (тот же отбор, что у
      // писателя снимков, lib/routes/tour-photos). До 25.11 здесь стояло
      // «Местечко» на паузе; пауза снята.
      const LISTED = VOLCANOESLAND;
      const tour = async (title: string, place: string, photos: string[]) => pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, main_place_id, photos)
         VALUES ($1::uuid, $2, 10000, 10, TRUE, TRUE, $3, $4::text[])`,
        [partnerIds[LISTED.partner], title, place, photos],
      );
      await tour('Тур к озеру со снимками (тест)', BARE.id, ['/api/images/s3/photos/test/1.jpg', '/api/images/s3/photos/test/2.jpg']);
      await tour('Тур к озеру без снимков (тест)', BARE.id, []);
      // Тур приостановленной компании со снимками — в кандидатах его нет.
      const suspendedId = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, slug, is_public, status)
         VALUES ('Приостановленный партнёр (тест)', 'operator', '{}', 'test-ppnc-suspended', TRUE, 'suspended') RETURNING id::text`,
      )).rows[0]!.id;
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, base_price, max_participants, is_active, is_published, main_place_id, photos)
         VALUES ($1::uuid, 'Тур к озеру приостановленной компании (тест)', 10000, 10, TRUE, TRUE, $2, ARRAY['/api/images/s3/photos/test/4.jpg'])`,
        [suspendedId, BARE.id],
      );
      // У Корякской сопки свой главный кадр — места в списке нет.
      await tour('Тур к сопке (тест)', VOLCANO.id, ['/api/images/s3/photos/test/3.jpg']);

      process.env.CRON_SECRET = 'test-secret-12-11';
      const { GET } = await import('@/app/api/cron/place-photo-coverage/route');
      const ask = async () => {
        const res = await GET(new NextRequest('http://localhost/api/cron/place-photo-coverage?list=partner_candidates&limit=300', {
          headers: { authorization: 'Bearer test-secret-12-11' },
        }));
        expect(res.status).toBe(200);
        return await res.json() as {
          places_without_any_shown_photo: number;
          places: Array<{ place: string; tours: Array<{ tour: string; link: string; photos: number; partner: string; consent: string }> }>;
        };
      };
      const r = await ask();
      expect(r.places_without_any_shown_photo).toBeGreaterThan(0);
      const lake = r.places.find((p) => p.place === 'Озеро без фото (тест)');
      expect(lake?.tours).toEqual([
        { tour_id: expect.any(String), tour: 'Тур к озеру со снимками (тест)', link: 'main_place', photos: 2, partner: LISTED.partner, partner_slug: SLUGS[LISTED.partner], consent: 'none' },
      ]);
      expect(r.places.some((p) => p.place === 'Корякская сопка (тест)')).toBe(false);

      // Подпись прежней версии — `old`, новой — `covers`.
      await sign(partnerIds[LISTED.partner]!, '2026-10-23');
      expect((await ask()).places.find((p) => p.place === 'Озеро без фото (тест)')?.tours[0]?.consent).toBe('old');
      const { PLACE_CARDS_CONSENT_FROM } = await import('@/lib/legal/partner-materials-consent');
      await revokeAll(partnerIds[LISTED.partner]!);
      await sign(partnerIds[LISTED.partner]!, PLACE_CARDS_CONSENT_FROM);
      expect((await ask()).places.find((p) => p.place === 'Озеро без фото (тест)')?.tours[0]?.consent).toBe('covers');
      await revokeAll(partnerIds[LISTED.partner]!);
    });

    it('1436: снимки туров партнёров на местах без фото — по одному от партнёра, по алфавиту, с партнёром; без подписи не видны; повтор ничего не меняет', async () => {
      const GORELY = { id: 'b1260000-0000-4000-8000-000000000c01', ark: 'a1260000-0000-4000-8000-000000000c01' };
      await pool.query(
        `INSERT INTO places (id, name, slug, lat, lng, ark_id, location_type, zone, is_visible)
         VALUES ($1, 'Вулкан Горелый (тест)', 'vulkan-gorelyj', 52.55, 158.03, $2, 'volcano', 'avachinsky', TRUE)
         ON CONFLICT DO NOTHING`,
        [GORELY.id, GORELY.ark],
      );
      const zap = await pool.query<{ id: string }>(`SELECT id::text FROM partners WHERE slug = 'andrey-zaporozhets'`);
      const zapId = zap.rows[0]?.id ?? (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, slug, is_public) VALUES ('Андрей Запорожец', 'guide', '{}', 'andrey-zaporozhets', TRUE) RETURNING id::text`,
      )).rows[0]!.id;
      await pool.query(`UPDATE partners SET name = 'Андрей Запорожец' WHERE id = $1`, [zapId]);

      await pool.query(M1436);
      const rows = async () => (await pool.query<{ position: number; s3_key: string; author: string; partner_id: string | null }>(
        `SELECT position, s3_key, author, partner_id::text FROM place_gallery_photos WHERE ark_id = $1 ORDER BY position`, [GORELY.ark])).rows;
      const once = await rows();
      expect(once).toEqual([
        { position: 1, s3_key: 'photos/zaporozhets/gorely-crater-lake.jpg', author: 'Андрей Запорожец', partner_id: zapId },
        { position: 2, s3_key: 'photos/mestechko/vulkan-gorelyy-05.jpg', author: MESTECHKO.partner, partner_id: partnerIds[MESTECHKO.partner] },
      ]);
      await pool.query(M1436);
      expect(await rows()).toEqual(once);

      // Подписи нет ни у кого (21.11) — оба снимка на карточке (пауза «Местечка» снята 25.11).
      await pool.query(`DELETE FROM partner_material_consents WHERE partner_id = $1`, [zapId]);
      const c = await card(GORELY.id);
      expect(c.images.filter((u) => u.includes('/place-gallery/')).map((u) => u.split('?')[0]))
        .toEqual([`/api/images/place-gallery/${GORELY.ark}/1`, `/api/images/place-gallery/${GORELY.ark}/2`]);
      expect(Object.values(c.photoCredits)).toContain('Андрей Запорожец');
      expect(Object.values(c.photoCredits)).toContain(MESTECHKO.partner);

      // Удаление партнёра уносит его кадры (CASCADE), а не открывает их без
      // согласия (SET NULL показал бы кадр всем).
      await pool.query(`DELETE FROM partners WHERE id = $1`, [zapId]);
      expect((await rows()).map((r) => r.s3_key)).toEqual(['photos/mestechko/vulkan-gorelyy-05.jpg']);
    });

    it('1655: снимок тура месту сам не ставится; подобранные вручную встают после своих кадров, партнёры по алфавиту; повтор ничего не добавляет', async () => {
      const CANYON = { id: 'b1260000-0000-4000-8000-000000000d01', ark: 'a1260000-0000-4000-8000-000000000d01' };
      const FALLS = { id: 'b1260000-0000-4000-8000-000000000d02', ark: 'a1260000-0000-4000-8000-000000000d02' };
      await pool.query(`UPDATE places SET slug = slug || '-old' WHERE slug IN ('kanon-opasnyj', 'vodopad-opasnyj-mutnovskij')`);
      for (const [p, name, slug] of [[CANYON, 'Каньон (тест)', 'kanon-opasnyj'], [FALLS, 'Водопад (тест)', 'vodopad-opasnyj-mutnovskij']] as const) {
        await pool.query(
          `INSERT INTO places (id, name, slug, lat, lng, ark_id, location_type, zone, is_visible)
           VALUES ($1, $2, $3, 52.55, 158.2, $4, 'canyon', 'avachinsky', TRUE)`, [p.id, name, slug, p.ark]);
      }
      const ids: Record<string, string> = {};
      for (const [slug, name] of [['andrey-zaporozhets', 'Андрей Запорожец'], ['laguna-expedition', 'Лагуна Экспедиция']] as const) {
        await pool.query(
          `INSERT INTO partners (name, category, contact, slug, is_public)
           SELECT $1::text, 'operator', '{}', $2::text, TRUE WHERE NOT EXISTS (SELECT 1 FROM partners WHERE slug = $2::text)`, [name, slug]);
        ids[slug] = (await pool.query<{ id: string }>(`UPDATE partners SET name = $1 WHERE slug = $2 RETURNING id::text`, [name, slug])).rows[0]!.id;
      }
      // Как на проде: у каньона уже стоит кадр 1436, к водопаду записан тур со снимками.
      await pool.query(
        `INSERT INTO place_gallery_photos (ark_id, position, mime_type, width, height, caption, author, s3_key, partner_id)
         VALUES ($1, 1, 'image/jpeg', 1280, 1600, 'Каньон', 'Лагуна Экспедиция', 'photos/laguna-expedition/kanon-opasnyj-cover.jpg', $2)`,
        [CANYON.ark, ids['laguna-expedition']]);
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, price_unit, min_participants, max_participants,
                                     duration_hours, difficulty, is_active, is_published, photos, main_place_id)
         VALUES ($1, 'Тур к водопаду (тест)', 'test-1655-falls', 'trekking', 15000, 'per_person', 1, 10, 8, 'medium', TRUE, TRUE,
                 ARRAY['https://s3.example.test/bucket/images/tours/other-place.jpg'], $2)`,
        [ids['laguna-expedition'], FALLS.id]);
      const before = await card(FALLS.id);
      expect(before.images).toEqual([]);
      expect(before.photoCredits).toEqual({});

      const rows = async (ark: string) => (await pool.query<{ position: number; s3_key: string; author: string }>(
        `SELECT position, s3_key, author FROM place_gallery_photos WHERE ark_id = $1 ORDER BY position`, [ark])).rows;
      await pool.query(M1655);
      const canyon = await rows(CANYON.ark);
      expect(canyon).toEqual([
        { position: 1, s3_key: 'photos/laguna-expedition/kanon-opasnyj-cover.jpg', author: 'Лагуна Экспедиция' },
        { position: 2, s3_key: 'photos/zaporozhets/opasny-canyon.jpg', author: 'Андрей Запорожец' },
        { position: 3, s3_key: 'photos/laguna-expedition/kanon-opasnyj-4.jpg', author: 'Лагуна Экспедиция' },
      ]);
      const falls = await rows(FALLS.ark);
      expect(falls.map((r) => r.author)).toEqual(['Андрей Запорожец', 'Лагуна Экспедиция']);
      await pool.query(M1655);
      expect(await rows(CANYON.ark)).toEqual(canyon);
      expect(await rows(FALLS.ark)).toEqual(falls);

      const c = await card(FALLS.id);
      expect(c.images.map((u) => u.split('?')[0])).toEqual([1, 2].map((n) => `/api/images/place-gallery/${FALLS.ark}/${n}`));
      expect(Object.values(c.photoCredits)).toEqual(['Андрей Запорожец', 'Лагуна Экспедиция']);
    });

    it('1659: снимок с Викисклада встаёт обложкой места без фото — с автором, лицензией и страницей файла; снимок владельца стоит раньше; повтор ничего не добавляет', async () => {
      const ARCH = { id: 'b1260000-0000-4000-8000-000000000e01', ark: 'a1260000-0000-4000-8000-000000000e01' };
      const KIZIMEN = { id: 'b1260000-0000-4000-8000-000000000e02', ark: 'a1260000-0000-4000-8000-000000000e02' };
      await pool.query(`UPDATE places SET slug = slug || '-old' WHERE slug IN ('arka-stellera-komandorskie-ostrova', 'vulkan-kizimen-shchapinskaya-sopka')`);
      for (const [p, name, slug] of [[ARCH, 'Арка (тест)', 'arka-stellera-komandorskie-ostrova'], [KIZIMEN, 'Кизимен (тест)', 'vulkan-kizimen-shchapinskaya-sopka']] as const) {
        await pool.query(
          `INSERT INTO places (id, name, slug, lat, lng, ark_id, location_type, zone, is_visible)
           VALUES ($1, $2, $3, 54.94, 166.2, $4, 'rock', 'avachinsky', TRUE)`, [p.id, name, slug, p.ark]);
      }
      await pool.query(
        `INSERT INTO place_gallery_photos (ark_id, position, mime_type, width, height, caption, author, s3_key)
         VALUES ($1, 1, 'image/jpeg', 1600, 900, 'Кизимен', 'владелец платформы', 'photos/places/test-1659.jpg')`, [KIZIMEN.ark]);
      expect((await card(ARCH.id)).images).toEqual([]);

      const rows = async (ark: string) => (await pool.query<{ position: number; s3_key: string; author: string; license: string; license_url: string | null; source_url: string | null }>(
        `SELECT position, s3_key, author, license, license_url, source_url FROM place_gallery_photos WHERE ark_id = $1 ORDER BY position`, [ark])).rows;
      await pool.query(M1659);
      const arch = await rows(ARCH.ark);
      expect(arch.map((r) => [r.position, r.s3_key])).toEqual([
        [1, 'photos/commons/arka-stellera/arka-stellera-2014.jpg'],
        [2, 'photos/commons/arka-stellera/arka-stellera-s-berega.jpg'],
      ]);
      for (const r of arch) {
        expect(r.license).toBe('CC BY-SA 4.0');
        expect(r.license_url).toBe('https://creativecommons.org/licenses/by-sa/4.0');
        expect(r.source_url).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      }
      // Общественное достояние: лицензия названа словами, ссылки у неё нет.
      const kizimen = await rows(KIZIMEN.ark);
      expect(kizimen.map((r) => r.s3_key)).toEqual(['photos/places/test-1659.jpg', 'photos/commons/kizimen/kizimen-so-sputnika-2011.jpg']);
      expect(kizimen[1]).toMatchObject({ license: 'Общественное достояние', license_url: null });
      await pool.query(M1659);
      expect(await rows(ARCH.ark)).toEqual(arch);
      expect(await rows(KIZIMEN.ark)).toEqual(kizimen);

      const c = await card(ARCH.id);
      expect(c.images.map((u) => u.split('?')[0])).toEqual([1, 2].map((n) => `/api/images/place-gallery/${ARCH.ark}/${n}`));
      expect(Object.values(c.photoCredits)).toEqual(['Vladimir Yakovlev', 'Чуян Галина Николаевна']);
    });

    it('1513: два снимка озера Андрея Запорожца ложатся на карточку Зеленовских озерков следом за кадром тура; повтор ничего не добавляет', async () => {
      // Место заводят миграции (918): в базе теста оно уже есть, со своим ark_id.
      const place = await pool.query<{ id: string; ark: string }>(
        `SELECT id::text, ark_id::text AS ark FROM places WHERE slug = 'zelenovskie-ozerki' AND merged_into_id IS NULL`);
      expect(place.rows, 'место «Зеленовские озерки» заводит миграция 918').toHaveLength(1);
      const OZERKI = place.rows[0]!;
      await pool.query(`UPDATE places SET is_visible = TRUE WHERE id::text = $1`, [OZERKI.id]);
      const rows = async () => (await pool.query<{ position: number; s3_key: string; author: string; partner_id: string | null; width: number; height: number; mime_type: string; has_bytes: boolean }>(
        `SELECT position, s3_key, author, partner_id::text, width, height, mime_type, image_data IS NOT NULL AS has_bytes
           FROM place_gallery_photos WHERE ark_id = $1 ORDER BY position`, [OZERKI.ark])).rows;

      // Сцена как на проде: у места один кадр — обложка тура другого партнёра (1436).
      await pool.query(`DELETE FROM place_gallery_photos WHERE ark_id = $1`, [OZERKI.ark]);
      await pool.query(
        `INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height, caption, author, s3_key, partner_id)
         VALUES ($1, 1, NULL, 'image/jpeg', 1600, 1195, 'Обложка тура', $2, 'photos/laguna-expedition/zelenovskie-ozerki-cover.jpg', $3)`,
        [OZERKI.ark, VOLCANOESLAND.partner, partnerIds[VOLCANOESLAND.partner]],
      );

      // Карточки автора нет — снимков нет: без партнёра кадр не ложится, и миграция не падает.
      await pool.query(`DELETE FROM partners WHERE slug = 'andrey-zaporozhets'`);
      await pool.query(M1513);
      expect((await rows()).map((r) => r.position)).toEqual([1]);

      const zapId = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, slug, is_public) VALUES ('Андрей Запорожец', 'guide', '{}', 'andrey-zaporozhets', TRUE) RETURNING id::text`,
      )).rows[0]!.id;

      await pool.query(M1513);
      const once = await rows();
      expect(once.slice(1)).toEqual([
        { position: 2, s3_key: 'photos/zaporozhets/zelenovskie-ozerki-ozero-letom.jpg', author: 'Андрей Запорожец', partner_id: zapId, width: 720, height: 539, mime_type: 'image/jpeg', has_bytes: false },
        { position: 3, s3_key: 'photos/zaporozhets/zelenovskie-ozerki-ozero-zimoy.jpg', author: 'Андрей Запорожец', partner_id: zapId, width: 580, height: 1290, mime_type: 'image/jpeg', has_bytes: false },
      ]);
      // Прежний кадр на месте и на своём месте.
      expect(once[0]).toMatchObject({ position: 1, s3_key: 'photos/laguna-expedition/zelenovskie-ozerki-cover.jpg' });
      await pool.query(M1513);
      expect(await rows()).toEqual(once);

      // Карточка: три кадра, у снимков озера подпись — имя партнёра.
      const c = await card(OZERKI.id);
      expect(c.images.filter((u) => u.includes('/place-gallery/')).map((u) => u.split('?')[0])).toEqual([
        `/api/images/place-gallery/${OZERKI.ark}/1`, `/api/images/place-gallery/${OZERKI.ark}/2`, `/api/images/place-gallery/${OZERKI.ark}/3`,
      ]);
      const credits = Object.entries(c.photoCredits).filter(([u]) => /place-gallery\/[0-9a-f-]+\/[23]\?/.test(u)).map(([, who]) => who);
      expect(credits).toEqual(['Андрей Запорожец', 'Андрей Запорожец']);

      // Файлы под ключами лежат в репозитории и стоят в маркере заливки: ключ без объекта — пустая рамка на карточке.
      const marker = JSON.parse(readFileSync(join(process.cwd(), '.github/triggers/media-to-s3.json'), 'utf-8')) as { items: Array<{ file: string; key: string }> };
      for (const r of once.slice(1)) {
        const item = marker.items.find((i) => i.key === r.s3_key);
        expect(item?.file, r.s3_key).toBe(`media/s3/${r.s3_key}`);
        expect(readFileSync(join(process.cwd(), item!.file)).length, r.s3_key).toBeGreaterThan(50_000);
      }
    });

    it('1515: кадр «Раздолья» снят с карточки, зимнее озеро встаёт первым, остальные идут следом в прежнем порядке, снимок бассейнов ложится последним; повтор ничего не меняет', async () => {
      const place = await pool.query<{ id: string; ark: string }>(
        `SELECT id::text, ark_id::text AS ark FROM places WHERE slug = 'zelenovskie-ozerki' AND merged_into_id IS NULL`);
      const OZERKI = place.rows[0]!;
      await pool.query(`UPDATE places SET is_visible = TRUE WHERE id::text = $1`, [OZERKI.id]);
      const WINTER = 'photos/zaporozhets/zelenovskie-ozerki-ozero-zimoy.jpg';
      const SUMMER = 'photos/zaporozhets/zelenovskie-ozerki-ozero-letom.jpg';
      const COVER = 'photos/laguna-expedition/zelenovskie-ozerki-cover.jpg';
      const POOLS = 'photos/zaporozhets/zelenovskie-ozerki-basseyny.jpg';
      const OLD = '2026-11-01T00:00:00Z';
      const rows = async () => (await pool.query<{ position: number; s3_key: string; fresh: boolean; stamp: string; hidden: string | null }>(
        `SELECT position, s3_key, created_at > $2::timestamptz AS fresh, created_at::text AS stamp, hidden_reason AS hidden
           FROM place_gallery_photos WHERE ark_id = $1 ORDER BY position`, [OZERKI.ark, OLD])).rows;
      // Сцена как на проде после 1513: обложка тура, летнее озеро, зимнее озеро; метки версии старые.
      const scene = async () => {
        await pool.query(`DELETE FROM place_gallery_photos WHERE ark_id = $1`, [OZERKI.ark]);
        await pool.query(
          `INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height, caption, author, s3_key, partner_id)
           VALUES ($1, 1, NULL, 'image/jpeg', 1600, 1195, 'Обложка тура', $2, $4, $3)`,
          [OZERKI.ark, VOLCANOESLAND.partner, partnerIds[VOLCANOESLAND.partner], COVER],
        );
        await pool.query(M1513);
        await pool.query(`UPDATE place_gallery_photos SET created_at = $2::timestamptz WHERE ark_id = $1`, [OZERKI.ark, OLD]);
      };
      await pool.query(`DELETE FROM partners WHERE slug = 'andrey-zaporozhets'`);
      const zapId = (await pool.query<{ id: string }>(
        `INSERT INTO partners (name, category, contact, slug, is_public) VALUES ('Андрей Запорожец', 'guide', '{}', 'andrey-zaporozhets', TRUE) RETURNING id::text`,
      )).rows[0]!.id;

      await scene();
      expect((await rows()).map((r) => r.s3_key)).toEqual([COVER, SUMMER, WINTER]);

      await pool.query(M1515);
      const once = await rows();
      expect(once.map((r) => [r.position, r.s3_key])).toEqual([[1, WINTER], [2, COVER], [3, SUMMER], [4, POOLS]]);
      // Кадр «Раздолья» спрятан причиной, а не удалён; снимки автора не спрятаны.
      expect(once.map((r) => r.hidden === null)).toEqual([true, false, true, true]);
      expect(once[1]!.hidden).toMatch(/Раздолье Камчатки/);
      // Переставленным кадрам метка версии обновлена: адрес «позиция + метка» не отдаёт другой снимок из кэша.
      expect(once.map((r) => r.fresh)).toEqual([true, true, true, true]);
      const pools = await pool.query<{ author: string; partner_id: string; width: number; height: number; caption: string; has_bytes: boolean }>(
        `SELECT author, partner_id::text, width, height, caption, image_data IS NOT NULL AS has_bytes
           FROM place_gallery_photos WHERE ark_id = $1 AND s3_key = $2`, [OZERKI.ark, POOLS]);
      expect(pools.rows).toEqual([{ author: 'Андрей Запорожец', partner_id: zapId, width: 413, height: 540, caption: 'Бассейны на Зеленовских озерках', has_bytes: false }]);

      // Повтор: порядок и метки те же.
      await pool.query(M1515);
      expect(await rows()).toEqual(once);

      // Карточка: кадра «Раздолья» нет, первым — зимнее озеро; под каждым кадром — имя автора.
      const c = await card(OZERKI.id);
      const shown = c.images.filter((u) => u.includes('/place-gallery/'));
      expect(shown.map((u) => u.split('?')[0])).toEqual([1, 3, 4].map((n) => `/api/images/place-gallery/${OZERKI.ark}/${n}`));
      expect(new Set(shown).size, 'адреса кадров с метками версии не совпадают между собой').toBe(3);
      expect(shown.map((u) => c.photoCredits[u])).toEqual(['Андрей Запорожец', 'Андрей Запорожец', 'Андрей Запорожец']);

      // Кадр, стоящий на своём месте, метку не меняет: зимний уже первый — перестановки нет.
      await pool.query(`UPDATE place_gallery_photos SET created_at = $2::timestamptz WHERE ark_id = $1`, [OZERKI.ark, OLD]);
      await pool.query(M1515);
      expect((await rows()).map((r) => r.fresh)).toEqual([false, false, false, false]);

      // Зимнего кадра у места нет — порядок не трогается, миграция не падает; бассейны ложатся следом.
      await scene();
      await pool.query(`DELETE FROM place_gallery_photos WHERE ark_id = $1 AND s3_key = $2`, [OZERKI.ark, WINTER]);
      await pool.query(M1515);
      expect((await rows()).map((r) => [r.position, r.s3_key, r.fresh, r.hidden === null])).toEqual([[1, COVER, false, false], [2, SUMMER, false, true], [3, POOLS, true, true]]);

      // Карточки автора нет — нет ни его кадров, ни снимка бассейнов: остаётся обложка тура, миграция не падает.
      await scene();
      await pool.query(`DELETE FROM place_gallery_photos WHERE ark_id = $1 AND partner_id = $2`, [OZERKI.ark, zapId]);
      await pool.query(`DELETE FROM partners WHERE id = $1`, [zapId]);
      await pool.query(M1515);
      expect((await rows()).map((r) => r.s3_key)).toEqual([COVER]);

      // Файл под ключом лежит в репозитории и стоит в маркере заливки.
      const marker = JSON.parse(readFileSync(join(process.cwd(), '.github/triggers/media-to-s3.json'), 'utf-8')) as { items: Array<{ file: string; key: string }> };
      const item = marker.items.find((i) => i.key === POOLS);
      expect(item?.file).toBe(`media/s3/${POOLS}`);
      expect(readFileSync(join(process.cwd(), item!.file)).length).toBeGreaterThan(50_000);
    });
  });

  describe('«место дня» Кузьмича: кандидат — только с описанием, которое пройдёт проверку поста (12.11)', () => {
    it('место со своим снимком без описания в кандидаты не идёт; с описанием от MIN_DESTINATION_CHARS — идёт', async () => {
      const { KUZMICH_ROUTE_PICK_SQL, OWN_PHOTO_MODELS } = await import('@/lib/notifications/telegram-channel');
      const { MIN_DESTINATION_CHARS } = await import('@/lib/notifications/post-validation');
      // Место сцены со своим главным кадром владельца: только оно и кандидат.
      await pool.query(`UPDATE places SET is_visible = FALSE WHERE ark_id <> $1::uuid`, [VOLCANO.ark]);
      const pick = async () => (await pool.query<{ id: string }>(
        KUZMICH_ROUTE_PICK_SQL, [[], [...OWN_PHOTO_MODELS], MIN_DESTINATION_CHARS])).rows.map((r) => r.id);

      await pool.query(`UPDATE places SET description = NULL WHERE ark_id = $1::uuid`, [VOLCANO.ark]);
      expect(await pick()).toEqual([]);
      // Короче порога — тоже нет: такую карточку validateRoutePost отклонит.
      await pool.query(`UPDATE places SET description = $2 WHERE ark_id = $1::uuid`, [VOLCANO.ark, 'Короткий текст.']);
      expect(await pick()).toEqual([]);
      // Разметка не считается: 200 знаков тегами вокруг короткой фразы — не описание.
      await pool.query(`UPDATE places SET description = $2 WHERE ark_id = $1::uuid`,
        [VOLCANO.ark, '<p>' + '<b></b>'.repeat(40) + 'Короткий текст.</p>']);
      expect(await pick()).toEqual([]);
      await pool.query(`UPDATE places SET description = $2 WHERE ark_id = $1::uuid`,
        [VOLCANO.ark, 'Корякская сопка — действующий стратовулкан к северу от Петропавловска. '.repeat(4)]);
      expect(await pick()).toEqual([VOLCANO.ark]);
    });
  });
});
