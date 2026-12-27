/**
 * Витрина компаний /operators на настоящем PostgreSQL — находка аудита 15.10
 * PAVEL-operators (жалоба «Местечка Камчатка»: «я там не выделяюсь, у меня
 * основное — вертолётные экскурсии»).
 *
 * Мок ответил бы на любой SQL, поэтому сцена разыгрывается на схеме baseline
 * прода плюс всех миграций. Здесь судится то, что текстом запроса не
 * проверить:
 *
 *   - строка фактов считает только ЖИВЫЕ туры (условие каталога и MCP
 *     get_tours — шлюз витрины publicTourSql): удалённый, выключенный и
 *     неопубликованный тур в число не входят;
 *   - кнопка вида есть, только если у компании списка есть живой тур этого
 *     вида, и число на ней — число компаний списка: тур перевозчика и тур
 *     скрытой компании его не поднимают;
 *   - перевозчик (category = 'transfer') в список «Операторы Камчатки» не
 *     входит ни выдачей, ни счётом (CLAUDE.md §14);
 *   - старая ссылка ?category=fishing через роут даёт список без фильтра;
 *   - карточки, отрисованные из этих данных, показывают строку фактов и
 *     кнопку «Вертолёт» и не показывают перевозчика;
 *   - миграция 1270 меняет обложку Местечка только поверх обложки 1222 и
 *     не трогает обложку «Края Вулканов».
 *
 * Вложенный блок «виджет партнёра» — находка аудита 15.10 WID-config: вторая
 * витрина компании, на её собственном сайте. Отдельным файлом он не заведён
 * намеренно: pg-файлы идут последовательно, и их число держит порог
 * `tests/unit/pg-tests-run-in-ci.test.ts`; предмет тот же — строка partners
 * «Местечка» и её миграции. Что было на проде и что судится — в шапке блока.
 *
 * Своя база `operators_list_test`. Запуск ТРЕБУЕТ базы:
 * KERNEL_PG_TEST_URL=postgresql://user:pass@host/db. Без неё файл честно
 * пропускается — «не прогнано», а не «прошло».
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest, NextResponse } from 'next/server';
import { Pool as PgPool } from 'pg';
import { createTestDatabase, dropTestDatabase } from '../helpers/pg-schema';

vi.mock('next/image', () => ({
  default: (p: { src: string; alt: string }) => React.createElement('img', { src: p.src, alt: p.alt }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {}, push: () => {}, prefetch: () => {} }),
  usePathname: () => '/operators',
}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));
// PATCH настроек виджета (блок WID-config) зовётся как администратор; прочие
// роуты этого файла проверку прав не зовут.
vi.mock('@/lib/auth/middleware', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/middleware')>()),
  requireAdmin: vi.fn(async () => ({ userId: 'admin-test', role: 'admin' })),
}));

const PG_URL = process.env.KERNEL_PG_TEST_URL ?? '';
const withPg = PG_URL ? describe : describe.skip;
if (!PG_URL) {
  console.warn('[operators-list.pg] KERNEL_PG_TEST_URL не задан — интеграционные тесты пропущены (не прогнаны, а не зелёные)');
}

const TEST_DB = 'operators_list_test';

const MIG_1270 = readFileSync(join(process.cwd(), 'migrations/1270_mestechko_hero_helicopter.sql'), 'utf-8');
const OLD_HERO = '/images/mestechko/oblet-vilyuchinskiy-mutnovskiy-gorelyy-02.jpg';
const NEW_HERO = '/images/mestechko/kurilskoe-ozero-01.jpg';
const VOLCANOESLAND_HERO = '/images/volcanoesland/oblet-klyuchevskoy-gruppy-dolina-geyzerov-02.jpg';

const MIG_1280 = readFileSync(join(process.cwd(), 'migrations/1280_mestechko_widget_button_and_form_intro.sql'), 'utf-8');
const MIG_1281 = readFileSync(join(process.cwd(), 'migrations/1281_leads_widget_form_channel.sql'), 'utf-8');
/** Заготовка колонки из 142 — то, что лежит у партнёров, заведённых до 1280. */
const LEGACY_142 = { greeting: 'Привет!', accentColor: '#D44A0C', buttonText: 'Чат', position: 'right' };

const P = {
  heli:    { id: 'a1270000-0000-4000-8000-000000000001', slug: 'test-heli',    name: 'Тест Вертолёты',   category: 'operator', pub: true },
  nolive:  { id: 'a1270000-0000-4000-8000-000000000002', slug: 'test-nolive',  name: 'Тест Без Туров',   category: 'operator', pub: true },
  fish:    { id: 'a1270000-0000-4000-8000-000000000003', slug: 'test-fish',    name: 'Тест Рыбалка',     category: 'operator', pub: true },
  carrier: { id: 'a1270000-0000-4000-8000-000000000004', slug: 'test-carrier', name: 'Тест Перевозчик',  category: 'transfer', pub: true },
  hidden:  { id: 'a1270000-0000-4000-8000-000000000005', slug: 'test-hidden',  name: 'Тест Скрытый',     category: 'operator', pub: false },
} as const;

type Tour = [partner: keyof typeof P, activity: string | null, live: 'live' | 'deleted' | 'inactive' | 'unpublished'];
const TOURS: Tour[] = [
  ['heli', 'helicopter', 'live'], ['heli', 'helicopter', 'live'], ['heli', 'helicopter', 'live'],
  ['heli', 'jeep_safari', 'live'], ['heli', 'jeep_safari', 'live'], ['heli', 'jeep_safari', 'live'],
  ['heli', 'snowmobile', 'live'], ['heli', null, 'live'],
  ['heli', 'helicopter', 'deleted'], ['heli', 'helicopter', 'inactive'], ['heli', 'helicopter', 'unpublished'],
  ['nolive', 'helicopter', 'unpublished'], ['nolive', 'fishing', 'deleted'],
  ['fish', 'fishing', 'live'], ['fish', 'fishing', 'live'],
  ['carrier', 'helicopter', 'live'],
  ['hidden', 'helicopter', 'live'], ['hidden', 'bears', 'live'],
];

withPg('витрина /operators: факты о живых турах, кнопки видов, без перевозчиков (PAVEL-operators)', () => {
  let pool: import('pg').Pool;

  beforeAll(async () => {
    const { Pool } = await import('pg');
    // Схема прода — копия шаблона (baseline + миграции новее границы снимка):
    // tests/helpers/pg-schema.ts, аудит 15.10, P2-10.
    const dbUrl = await createTestDatabase(PG_URL, TEST_DB);
    pool = new Pool({ connectionString: dbUrl, max: 4 });

    process.env.DATABASE_URL = dbUrl;
    process.env.DATABASE_SSL = 'false';

    // Сцена своя: компании, заведённые миграциями, из списка убираются, чтобы
    // числа на кнопках принадлежали только засеянным строкам.
    await pool.query(`UPDATE partners SET is_public = FALSE`);
    for (const p of Object.values(P)) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, $3, '{}'::jsonb, $4, $5, TRUE, 'active')`,
        [p.id, p.name, p.category, p.slug, p.pub],
      );
    }
    let n = 0;
    for (const [who, activity, state] of TOURS) {
      n++;
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, max_participants,
                                     is_active, is_published, deleted_at)
         VALUES ($1, $2, $3, $4, 1000, 10, $5, $6, CASE WHEN $7 THEN NOW() ELSE NULL END)`,
        [P[who].id, `Тур ${n}`, `test-tour-${n}`, activity, state !== 'inactive', state !== 'unpublished', state === 'deleted'],
      );
    }
  }, 300_000);

  afterAll(async () => {
    await pool?.end();
    const { pool: appPool } = await import('@/lib/db-pool');
    await (appPool as unknown as { end?: () => Promise<void> }).end?.();
  });

  it('список — три компании без перевозчика и скрытой; счёт совпадает', async () => {
    const { queryOperators } = await import('@/lib/operators/list-query');
    const r = await queryOperators({ page: 1, limit: 12 });
    expect(r.items.map((i) => i.slug).sort()).toEqual(['test-fish', 'test-heli', 'test-nolive']);
    expect(r.meta.total).toBe(3);
  });

  it('строка фактов — только живые туры, тур без вида в числе, но не в разбивке', async () => {
    const { queryOperators } = await import('@/lib/operators/list-query');
    const { tourFactsLine } = await import('@/lib/operators/tour-facts');
    const r = await queryOperators({ page: 1, limit: 12 });
    const by = Object.fromEntries(r.items.map((i) => [i.slug, i.tourFacts]));
    expect(by['test-heli']).toEqual({
      total: 8,
      byActivity: [
        { activity_type: 'helicopter', count: 3 },
        { activity_type: 'jeep_safari', count: 3 },
        { activity_type: 'snowmobile', count: 1 },
      ],
    });
    expect(tourFactsLine(by['test-heli'])).toBe('8 туров · Вертолёт 3 · Джип-сафари 3 · Снегоход 1');
    expect(by['test-nolive']).toEqual({ total: 0, byActivity: [] });
    expect(tourFactsLine(by['test-nolive'])).toBeNull();
    expect(tourFactsLine(by['test-fish'])).toBe('2 тура · Рыбалка 2');
  });

  it('кнопки видов — по живым турам компаний списка; перевозчик и скрытая не поднимают число', async () => {
    const { queryOperators } = await import('@/lib/operators/list-query');
    const r = await queryOperators({ page: 1, limit: 12 });
    expect(r.activities).toEqual([
      { activity_type: 'helicopter', count: 1 },
      { activity_type: 'jeep_safari', count: 1 },
      { activity_type: 'fishing', count: 1 },
      { activity_type: 'snowmobile', count: 1 },
    ]);
  });

  it('фильтр «Вертолёт» — только компания с живым вертолётным туром', async () => {
    const { queryOperators } = await import('@/lib/operators/list-query');
    const heli = await queryOperators({ page: 1, limit: 12, activity: 'helicopter' });
    expect(heli.items.map((i) => i.slug)).toEqual(['test-heli']);
    expect(heli.meta.total).toBe(1);
    const fish = await queryOperators({ page: 1, limit: 12, activity: 'fishing' });
    expect(fish.items.map((i) => i.slug)).toEqual(['test-fish']);
    const bears = await queryOperators({ page: 1, limit: 12, activity: 'bears' });
    expect(bears.items).toEqual([]);
  });

  it('роут: старая ссылка ?category=fishing — список без фильтра, не пустая выдача', async () => {
    const { GET } = await import('@/app/api/operators/route');
    const res = await GET(new NextRequest('http://localhost/api/operators?category=fishing'));
    expect(res.status).toBe(200);
    const body = await res.json() as { data: { slug: string }[]; meta: { total: number }; degraded?: boolean };
    expect(body.degraded).toBeUndefined();
    expect(body.meta.total).toBe(3);
    expect(body.data.map((d) => d.slug)).not.toContain('test-carrier');
  });

  it('карточки из этих данных: строка фактов и «Вертолёт · 1» видны, перевозчика нет', async () => {
    const { queryOperators } = await import('@/lib/operators/list-query');
    const { default: OperatorsPageClient } = await import('@/app/operators/_OperatorsClient');
    const r = await queryOperators({ page: 1, limit: 12 });
    const html = renderToStaticMarkup(React.createElement(OperatorsPageClient, {
      initialItems: r.items,
      initialMeta: r.meta,
      initialKey: JSON.stringify({ search: '', activity: '', page: 1 }),
      initialActivities: r.activities,
    }));
    expect(html).toContain('8 туров · Вертолёт 3 · Джип-сафари 3 · Снегоход 1');
    expect(html).toContain('href="/operators?activity=helicopter"');
    expect(html).toContain('Вертолёт · 1');
    expect(html).not.toContain(P.carrier.name);
    expect(html).not.toContain(P.hidden.name);
    expect(html).not.toMatch(/>0 туров/);
  });

  it('кнопка «Операторы» в Telegram: отбор и порядок витрины, счёт всего списка, пауза проката (находка 24.10)', async () => {
    // До 24.10 кнопка брала `partners WHERE is_public LIMIT 10`: прокат, партнёр
    // без адреса (ссылка /operators/null) и перевозчик шли под «Операторы».
    // Свои строки сцены заводятся здесь и убираются в конце: числа витрины
    // остальных тестов не меняются.
    const extra = [
      { id: 'a1270000-0000-4000-8000-000000000006', slug: 'test-cars', name: 'Тест Прокат', category: 'cars' },
      { id: 'a1270000-0000-4000-8000-000000000007', slug: null, name: 'Тест Без Адреса', category: 'operator' },
    ];
    for (const p of extra) {
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, $2, $3, '{}'::jsonb, $4, TRUE, TRUE, 'active')`,
        [p.id, p.name, p.category, p.slug],
      );
    }
    try {
      const { queryOperatorLinks } = await import('@/lib/operators/list-query');
      const all = await queryOperatorLinks(10);
      // По алфавиту, как /operators: «Без Туров», «Вертолёты», «Рыбалка».
      expect(all.items.map((i) => i.slug)).toEqual(['test-nolive', 'test-heli', 'test-fish']);
      expect(all.total).toBe(3);

      const cut = await queryOperatorLinks(2);
      expect(cut.items.map((i) => i.slug)).toEqual(['test-nolive', 'test-heli']);
      expect(cut.total).toBe(3);

      const paused = await queryOperatorLinks(10, ['test-fish']);
      expect(paused.items.map((i) => i.slug)).toEqual(['test-nolive', 'test-heli']);
      expect(paused.total).toBe(2);

      const { touristOperatorsList } = await import('@/lib/telegram/operators-list');
      const text = await touristOperatorsList(new Date('2026-11-01T00:00:00Z'));
      expect(text).toContain('все 3');
      expect(text).toContain('href="https://vedarai.ru/operators/test-heli"');
      for (const name of [P.carrier.name, P.hidden.name, 'Тест Прокат', 'Тест Без Адреса']) {
        expect(text).not.toContain(name);
      }
      expect(text).not.toContain('/operators/null');
    } finally {
      await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [extra.map((p) => p.id)]);
    }
  });

  it('миграция 1270: обложка Местечка — вертолётный кадр, только поверх обложки 1222', async () => {
    const hero = async (slug: string) =>
      (await pool.query<{ hero_image: string | null }>(`SELECT hero_image FROM partners WHERE slug = $1`, [slug])).rows[0]?.hero_image;

    // Цепочка миграций уже прошла: 1222 поставила старую обложку, 1270 сменила,
    // 1406 перевела адрес на хранилище.
    const inStorage = (path: string) => path.replace(/^\/images\//, '/api/images/s3/photos/');
    expect(await hero('mestechko')).toBe(inStorage(NEW_HERO));
    expect(await hero('volcanoesland')).toBe(inStorage(VOLCANOESLAND_HERO));

    // Повторный прогон ничего не меняет.
    expect((await pool.query(MIG_1270)).rowCount).toBe(0);

    // Обложку сменил человек — миграция её не перетирает.
    await pool.query(`UPDATE partners SET hero_image = '/images/mestechko/vertolet-tolbachik-02.jpg' WHERE slug = 'mestechko'`);
    expect((await pool.query(MIG_1270)).rowCount).toBe(0);
    expect(await hero('mestechko')).toBe('/images/mestechko/vertolet-tolbachik-02.jpg');

    // Поверх обложки 1222 — меняет.
    await pool.query(`UPDATE partners SET hero_image = $1 WHERE slug = 'mestechko'`, [OLD_HERO]);
    expect((await pool.query(MIG_1270)).rowCount).toBe(1);
    expect(await hero('mestechko')).toBe(NEW_HERO);
    expect(await hero('volcanoesland')).toBe(inStorage(VOLCANOESLAND_HERO));

    // Кадр лежит в хранилище (с 08.11, 1406) вместе с нарезкой, которую раздаёт карточка.
    for (const f of ['kurilskoe-ozero-01.jpg', 'kurilskoe-ozero-01.640.webp']) {
      expect(existsSync(join(process.cwd(), 'media/s3/photos/mestechko', f)), f).toBe(true);
    }
  });
  /**
   * Виджет партнёра на его сайте — находка аудита 15.10 WID-config
   * (карт-бланш владельца 15.10).
   *
   * Что было на проде:
   *   - кнопка формы заявки «Местечка» подписана «Чат» (заготовка DEFAULT
   *     колонки из 142), а над полями формы — приветствие чата «…спрашивайте»;
   *   - PATCH админки заменял widget_config целиком: смена цвета стирала
   *     приветствие, подпись и отступ, поставленные миграциями;
   *   - заявки с формы виджета ложились в канал 'other'.
   *
   * Судится то, что видно только на базе:
   *   - цепочка 1216 → 1260 → 1280 даёт «Местечку» подпись «Заявка на тур» и
   *     вступление формы; lead.js и /api/widget/partner читают ЭТУ строку;
   *   - 1280 не перетирает подпись и вступление, выбранные самим партнёром,
   *     а новым партнёрам заготовку больше не пишет;
   *   - PATCH сливает конфиг: присланный ключ меняется, остальные живут;
   *   - 1281 переводит в 'widget' только заявки формы виджета в 'other'/NULL:
   *     форма страницы оператора (согласие тоже 'widget'), псевдолид чата и
   *     канал, распознанный иначе, не трогаются; второй прогон — ноль строк.
   *
   * База и пул — от внешнего блока. Сцена витрины (все прочие компании
   * скрыты) виджету не мешает: lead.js и /api/widget/partner смотрят на
   * widget_enabled, а не на is_public. Свои партнёры блока заводятся
   * скрытыми, чтобы не поднять числа витрины при любом порядке тестов.
   */
  describe('виджет партнёра: подпись кнопки, вступление формы, слияние настроек, канал заявок (WID-config)', () => {
    const cfg = async (slug: string) =>
      (await pool.query<{ widget_config: Record<string, unknown> | null }>(
        `SELECT widget_config FROM partners WHERE slug = $1`, [slug],
      )).rows[0]?.widget_config ?? null;

    async function leadJsButton(slug: string): Promise<{ status: number; text: string | null; accent: string | null }> {
      const { GET } = await import('@/app/api/widget/lead.js/route');
      const res = await GET(new NextRequest(`https://vedarai.ru/api/widget/lead.js?partner=${slug}`));
      const js = await res.text();
      // Значение подписи — из выданного скрипта, то есть из строки базы через
      // настоящий роут; исполнение скрипта в DOM судит юнит-сторож.
      const text = js.match(/var BTN_TEXT = '([^']*)'/)?.[1] ?? null;
      const accent = js.match(/var ACCENT = '([^']*)'/)?.[1] ?? null;
      return { status: res.status, text, accent };
    }

    it('цепочка миграций: у «Местечка» кнопка «Заявка на тур», своё вступление формы, приветствие чата цело', async () => {
      const c = await cfg('mestechko');
      expect(c).not.toBeNull();
      expect(c!.buttonText).toBe('Заявка на тур');
      expect(String(c!.formIntro)).toContain('«Местечко Камчатка» свяжется с вами');
      expect(String(c!.formIntro)).not.toMatch(/сегодня|в течение|минут|час/);
      expect(String(c!.greeting)).toContain('Я Кузьмич');

      const btn = await leadJsButton('mestechko');
      expect(btn.status).toBe(200);
      expect(btn.text).toBe('Заявка на тур');
      expect(btn.accent).toBe('#0B6478');
    });

    it('/api/widget/partner/mestechko отдаёт форме вступление, а не приветствие чата', async () => {
      const { GET } = await import('@/app/api/widget/partner/[partnerId]/route');
      const res = await GET(new NextRequest('https://vedarai.ru/api/widget/partner/mestechko'),
        { params: Promise.resolve({ partnerId: 'mestechko' }) });
      expect(res.status).toBe(200);
      const body = await res.json() as { data: { formIntro: string; greeting: string; accentColor: string } };
      expect(body.data.formIntro).toContain('«Местечко Камчатка» свяжется с вами');
      expect(body.data.formIntro).not.toBe(body.data.greeting);
      expect(body.data.accentColor).toBe('#0B6478');
    });

    it('1280 не перетирает выбор партнёра и повтор ничего не меняет', async () => {
      await pool.query(
        `UPDATE partners SET widget_config = widget_config || '{"buttonText":"Записаться","formIntro":"Пишите — ответим."}'::jsonb
          WHERE slug = 'mestechko'`,
      );
      const before = await cfg('mestechko');
      await pool.query(MIG_1280);
      await pool.query(MIG_1280);
      const after = await cfg('mestechko');
      expect(after).toEqual(before);
      expect(after!.buttonText).toBe('Записаться');
      expect(after!.formIntro).toBe('Пишите — ответим.');

      // Обратно к заготовке — 1280 снова ставит подпись по смыслу.
      await pool.query(
        `UPDATE partners SET widget_config = (widget_config - 'formIntro') || '{"buttonText":"Чат"}'::jsonb
          WHERE slug = 'mestechko'`,
      );
      await pool.query(MIG_1280);
      const fixed = await cfg('mestechko');
      expect(fixed!.buttonText).toBe('Заявка на тур');
      expect(String(fixed!.formIntro)).toContain('«Местечко Камчатка»');
    });

    it('1280 трогает только «Местечко»; новому партнёру заготовка 142 больше не пишется', async () => {
      await pool.query(
        `INSERT INTO partners (name, category, contact, slug, is_public, widget_enabled, widget_config)
         VALUES ('Тест Заготовка', 'operator', '{}'::jsonb, 'test-legacy', FALSE, TRUE, $1::jsonb)`,
        [JSON.stringify(LEGACY_142)],
      );
      await pool.query(MIG_1280);
      expect(await cfg('test-legacy')).toEqual(LEGACY_142);

      await pool.query(
        `INSERT INTO partners (name, category, contact, slug, is_public, widget_enabled)
         VALUES ('Тест Новый', 'operator', '{}'::jsonb, 'test-new', FALSE, TRUE)`,
      );
      expect(await cfg('test-new')).toEqual({});

      // Читатели: заготовка и пустота — «не задано», а не «Чат» и не #D44A0C.
      for (const slug of ['test-legacy', 'test-new']) {
        const btn = await leadJsButton(slug);
        expect(btn.status).toBe(200);
        expect(btn.text).toBe('Заявка на тур');
        expect(btn.accent).toBe('#0B6478');
      }
    });

    it('PATCH админки сливает widget_config: смена цвета не стирает приветствие и подпись', async () => {
      const id = (await pool.query<{ id: string }>(`SELECT id FROM partners WHERE slug = 'mestechko'`)).rows[0].id;
      const before = await cfg('mestechko');
      const { PATCH } = await import('@/app/api/admin/operators/[id]/widget/route');
      const patch = (body: unknown, pid = id) => PATCH(
        new NextRequest(`https://vedarai.ru/api/admin/operators/${pid}/widget`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: pid }) },
      );

      try {
        const res = await patch({ widget_config: { accentColor: '#003466' } });
        expect(res.status).toBe(200);
        const after = await cfg('mestechko');
        expect(after).toEqual({ ...before, accentColor: '#003466' });

        // Тумблер приходит без конфига — конфиг не трогается вовсе.
        expect((await patch({ widget_enabled: true })).status).toBe(200);
        expect(await cfg('mestechko')).toEqual(after);

        // Несуществующий оператор — честный 404, а не «успех».
        const missing = await patch({ widget_enabled: false }, '00000000-0000-4000-8000-0000000000ff');
        expect(missing.status).toBe(404);
        expect(missing).toBeInstanceOf(NextResponse);
      } finally {
        // Свой цвет «Местечку» ставил только этот тест: вернуть строку, чтобы
        // проверки цепочки миграций не зависели от порядка тестов в файле.
        await pool.query(`UPDATE partners SET widget_config = $1::jsonb WHERE id = $2`, [JSON.stringify(before), id]);
      }
    });

    it('1281: в «widget» уходят только заявки формы виджета из other/NULL; повтор — ноль строк', async () => {
      const lead = async (sourceData: Record<string, unknown> | null, channel: string | null, sourceUrl: string | null = null) =>
        (await pool.query<{ id: string }>(
          `INSERT INTO leads (name, phone, source_url, source_data, source_channel)
           VALUES ('Тест', '+70000000000', $1, $2::jsonb, $3) RETURNING id`,
          [sourceUrl, sourceData ? JSON.stringify(sourceData) : null, channel],
        )).rows[0].id;

      const ids = {
        formOther: await lead({ source: 'partner_widget', partner_slug: 'mestechko' }, 'other'),
        formNull: await lead({ source: 'partner_widget', partner_slug: 'fishingkam' }, null),
        formMcp: await lead({ source: 'partner_widget', partner_slug: 'mestechko' }, 'mcp'),
        operatorPage: await lead({ source: 'operator_page', partner_slug: 'mestechko' }, 'site', 'https://vedarai.ru/mestechko'),
        // Тот же partner_slug и согласие 'widget', канал не распознан — всё равно
        // не виджет: признак только source.
        operatorPageOther: await lead({ source: 'operator_page', partner_slug: 'mestechko' }, 'other'),
        chat: await lead({ type: 'widget', partner_id: 'mestechko' }, 'widget'),
        plain: await lead(null, 'other'),
      };
      const channel = async (id: string) =>
        (await pool.query<{ source_channel: string | null }>(`SELECT source_channel FROM leads WHERE id = $1`, [id])).rows[0].source_channel;

      const first = await pool.query(MIG_1281);
      expect(first.rowCount).toBe(2);
      expect(await channel(ids.formOther)).toBe('widget');
      expect(await channel(ids.formNull)).toBe('widget');
      expect(await channel(ids.formMcp)).toBe('mcp');
      expect(await channel(ids.operatorPage)).toBe('site');
      expect(await channel(ids.operatorPageOther)).toBe('other');
      expect(await channel(ids.chat)).toBe('widget');
      expect(await channel(ids.plain)).toBe('other');

      const second = await pool.query(MIG_1281);
      expect(second.rowCount).toBe(0);
    });
  });

  /**
   * Гид Андрей Запорожец (1338, слово владельца 26.10: «проверегный гид»,
   * «Авторскте туры гида», «фото используй с подписью»). Гид — не компания,
   * но свои туры продаёт он сам, поэтому идёт той же витриной: каталог,
   * карточка тура, список компаний. Блок последний в файле: он открывает
   * карточку гида, а счёт списка выше считан без неё.
   *
   * Судится то, что текстом миграции не проверить: на шаблоне (карточки нет)
   * она заводится; импортная скрытая карточка реестра открывается, а не
   * дублируется; две карточки-кандидата — ничего не трогается; повтор — ноль
   * изменений; подпись снимков доходит до карточки тура; телефона нет нигде.
   */
  describe('гид Андрей Запорожец: карточка и авторские туры (1338)', () => {
    const MIG_1338 = readFileSync(join(process.cwd(), 'migrations/1338_guide_zaporozhets_tours.sql'), 'utf-8');
    const SLUG = 'andrey-zaporozhets';
    const guideTours = async (pid: string) => (await pool.query<{ slug: string }>(
      `SELECT slug FROM operator_tours WHERE operator_id = $1::uuid AND deleted_at IS NULL ORDER BY slug`, [pid],
    )).rows.map((r) => r.slug);
    /**
     * Восемь туров с описанием гида — на витрине: пять по docx 26.10 (1338) и
     * три по docx 29.10 (1342: Авача, Вачкажец, бухта Русская); пять строк
     * прайса без описания — черновики.
     */
    const TOUR_SLUGS = [
      'zaporozhets-avacha-voskhozhdenie', 'zaporozhets-bukhta-russkaya',
      'zaporozhets-kanyon-opasnyy-dachnye', 'zaporozhets-kurilskoe-ozero-3-dnya', 'zaporozhets-kurilskoe-ozero-4-dnya',
      'zaporozhets-tolbachik-4-dnya', 'zaporozhets-vachkazhets-ozerki', 'zaporozhets-vulkan-gorelyy',
    ];
    const DRAFT_SLUGS = [
      'zaporozhets-avachinskiy-pereval-verblyud', 'zaporozhets-dachnye-spokoynyy', 'zaporozhets-ganalskie-vostryaki',
      'zaporozhets-tolmachevo', 'zaporozhets-verblyud-plyazh',
    ];
    const ALL_SLUGS = [...TOUR_SLUGS, ...DRAFT_SLUGS].sort();
    const reset = async () => {
      await pool.query(`DELETE FROM operator_tours WHERE slug LIKE 'zaporozhets-%'`);
      await pool.query(`DELETE FROM partners WHERE slug = $1 OR slug LIKE 'vk-guide-zaporozhets%'`, [SLUG]);
    };

    it('на шаблоне карточки нет — миграция её завела: гид, проверен, одобрен, без телефона', async () => {
      const { rows } = await pool.query(
        `SELECT id, name, category, profile_status, is_verified, status, contact, contacts, phone,
                (SELECT count(*)::int FROM jsonb_object_keys(gallery_credits)) AS credits
           FROM partners WHERE slug = $1`, [SLUG],
      );
      expect(rows).toHaveLength(1);
      // 24 подписи завела 1338, ещё девять — снимки альбома Горелого (1446).
      expect(rows[0]).toMatchObject({ name: 'Андрей Запорожец', category: 'guide', profile_status: 'approved', is_verified: true, status: 'active', credits: 33, phone: null });
      expect(JSON.stringify([rows[0].contact, rows[0].contacts])).not.toMatch(/\d{6,}|phone/);
      expect(await guideTours(rows[0].id)).toEqual(ALL_SLUGS);
    });

    it('туры на витрине: цена за человека; группа не ограничена у всех, заявка до 12 (1410), у бухты Русской — до 10 в лодке (1342); забор с адреса, у бухты — морвокзал; подпись снимков на карточке', async () => {
      // Общий beforeAll файла закрыл все карточки; гиду её возвращаем, как на проде после 1338.
      await pool.query(`UPDATE partners SET is_public = TRUE WHERE slug = $1`, [SLUG]);
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      const live = await pool.query<{ slug: string; base_price: string; price_unit: string; max_participants: number; group_size_unlimited: boolean; pickup_type: string; pickup_details: string }>(
        `SELECT ot.slug, ot.base_price, ot.price_unit, ot.max_participants, ot.group_size_unlimited, ot.pickup_type, ot.pickup_details
           FROM operator_tours ot JOIN partners p ON p.id = ot.operator_id
          WHERE p.slug = $1 AND ${publicTourSql('ot')} ORDER BY ot.base_price, ot.slug`, [SLUG],
      );
      expect(live.rows.map((r) => [r.slug, Number(r.base_price)])).toEqual([
        ['zaporozhets-vachkazhets-ozerki', 14000], ['zaporozhets-vulkan-gorelyy', 15000],
        ['zaporozhets-avacha-voskhozhdenie', 18000], ['zaporozhets-kanyon-opasnyy-dachnye', 18000],
        ['zaporozhets-bukhta-russkaya', 19000],
        ['zaporozhets-tolbachik-4-dnya', 85000], ['zaporozhets-kurilskoe-ozero-3-dnya', 95000],
        ['zaporozhets-kurilskoe-ozero-4-dnya', 125000],
      ]);
      // 1410 (слово владельца 08.11 «Да, на все его туры»): число машин гид не ограничивает,
      // потолок одной заявки — 12; у бухты Русской своё число — лодка на 10 (1342).
      const GROUP: Record<string, number> = { 'zaporozhets-bukhta-russkaya': 10 };
      for (const r of live.rows) {
        expect(r, r.slug).toMatchObject({ price_unit: 'per_person', max_participants: GROUP[r.slug] ?? 12, group_size_unlimited: true });
        if (r.slug === 'zaporozhets-bukhta-russkaya') {
          // Адрес встречи — в pickup_details: его читают гейт готовности, пересказ тура и форма кабинета.
          expect(r.pickup_type).toBe('meeting_point');
          expect(r.pickup_details).toMatch(/морвокзала/);
        } else {
          expect(r.pickup_type, r.slug).toBe('hotel_pickup');
          expect(r.pickup_details).toContain('доплату 1 000 ₽');
        }
      }

      // Вачкажец гид назвал «лёгким»: активным его от имени гида не называем; еда — расхождение прайса и docx названо.
      const notes = (await pool.query<{ slug: string; safety_notes: string[]; price_note: string; what_to_bring: string[] }>(
        `SELECT slug, safety_notes, price_note, what_to_bring FROM operator_tours
          WHERE slug IN ('zaporozhets-vachkazhets-ozerki', 'zaporozhets-avacha-voskhozhdenie') ORDER BY slug`,
      )).rows;
      const [avacha, vach] = notes;
      expect(vach.safety_notes.some((n) => n.startsWith('Противопоказания'))).toBe(false);
      expect(vach.safety_notes.some((n) => n.startsWith('Гид: на активных турах') && n.includes('уточняйте при заявке'))).toBe(true);
      expect(vach.price_note).toMatch(/питание по прайсу.*бутерброды и термос с чаем.*уточняйте при заявке/i);
      expect(vach.what_to_bring).toContain('бутерброды и термос с чаем');
      expect(avacha.price_note).toMatch(/Питание и трекинговые палки по прайсу.*перекус и палки.*уточняйте при заявке/);
      expect(avacha.what_to_bring).toEqual(expect.arrayContaining(['трекинговые палки', 'вода, индивидуальный перекус и личные лекарства']));

      const { loadTourCard } = await import('@/lib/tours/tour-detail-query');
      const { tourPhotoCaptions, tourPhotoCreditLine } = await import('@/lib/tours/photo-credits');
      const { operatorPagePath } = await import('@/lib/operators/page-link');
      const card = await loadTourCard('zaporozhets-tolbachik-4-dnya');
      expect(card).not.toBeNull();
      const captions = tourPhotoCaptions(card!.tour.photos ?? [], card!.tour.operator_photo_credits);
      expect(captions).toHaveLength(8);
      expect(captions.every((c) => c === 'Фото: Андрей Запорожец')).toBe(true);
      expect(tourPhotoCreditLine(captions)).toBe('Фото: Андрей Запорожец');
      expect(operatorPagePath({ slug: card!.tour.operator_slug, is_public: card!.tour.operator_public })).toBe('/operators/andrey-zaporozhets');
    });

    it('клипы Курильского (1340, 1399) и Горелого (1444, 1446): восемь по порядку у обоих туров Курильского, пять у Горелого, у прочих туров гида — нет; повтор не затирает', async () => {
      const { parseTourClips } = await import('@/lib/tours/tour-clips');
      const BASE = 'https://s3.example/bucket';
      const clipsOf = async (slug: string) => (await pool.query<{ video_clips: unknown }>(
        `SELECT video_clips FROM operator_tours WHERE slug = $1`, [slug],
      )).rows[0]?.video_clips;
      // 1340 поставила шесть; 1399 (владелец 07.11: «Пар вместо „Два медведя“»,
      // «подними до 8») заменила «Двух медведей» паром и дописала два клипа.
      const LABELS = [
        'Медведь поймал рыбу', 'Кутхины Баты: пемзовые столбы', 'Медвежата возятся у коряги',
        'Тюлени на песчаной косе', 'Красная рыба в прозрачной воде', 'Пар над склоном',
        'Медведь бросается в воду', 'Лошади у внедорожника',
      ];
      for (const slug of ['zaporozhets-kurilskoe-ozero-3-dnya', 'zaporozhets-kurilskoe-ozero-4-dnya']) {
        const clips = parseTourClips(await clipsOf(slug), BASE);
        expect(clips.map((c) => c.label), slug).toEqual(LABELS);
        expect(clips[0]).toEqual({
          url: `${BASE}/videos/zaporozhets/clip-bear-fish.mp4`,
          poster: `${BASE}/videos/zaporozhets/clip-bear-fish.poster.jpg`,
          label: 'Медведь поймал рыбу',
        });
      }
      for (const slug of ['zaporozhets-tolbachik-4-dnya', 'zaporozhets-kanyon-opasnyy-dachnye']) {
        expect(await clipsOf(slug), slug).toEqual([]);
      }
      // Горелый (1444, владелец 15.11 «я скачал видео, которое просил Андрей
      // вставить в Горелый»): два клипа из первого ролика гида; 1446 («адаптируй
      // все его фото и видео») — три из второго, после них.
      const gorelyClips = parseTourClips(await clipsOf('zaporozhets-vulkan-gorelyy'), BASE);
      expect(gorelyClips.slice(0, 2)).toEqual([
        {
          url: `${BASE}/videos/zaporozhets/clip-gorely-slope-peaks.mp4`,
          poster: `${BASE}/videos/zaporozhets/clip-gorely-slope-peaks.poster.jpg`,
          label: 'Красный шлак, снежник и горы вдали',
        },
        {
          url: `${BASE}/videos/zaporozhets/clip-gorely-crater-lake.mp4`,
          poster: `${BASE}/videos/zaporozhets/clip-gorely-crater-lake.poster.jpg`,
          label: 'Бирюзовое озеро со льдом в кратере',
        },
      ]);
      expect(gorelyClips.slice(2).map((c) => [c.url.slice(BASE.length), c.label])).toEqual([
        ['/videos/zaporozhets/clip-gorely-sulfur-pit.mp4', 'Тёмный провал и сера на дне кратера'],
        ['/videos/zaporozhets/clip-gorely-fumarole-steam.mp4', 'Пар над фумаролами в кратере'],
        ['/videos/zaporozhets/clip-gorely-layered-walls.mp4', 'Слоистые стены кратера'],
      ]);
      // Свой выбор гида миграция не трогает: повтор с непустым списком — без изменений.
      const own = [{ key: 'videos/zaporozhets/own.mp4', poster: 'videos/zaporozhets/own.poster.jpg', label: 'Свой клип' }];
      await pool.query(`UPDATE operator_tours SET video_clips = $1::jsonb WHERE slug = 'zaporozhets-kurilskoe-ozero-3-dnya'`, [JSON.stringify(own)]);
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      await pool.query(readFileSync(join(process.cwd(), 'migrations/1340_guide_kurile_lake_clips.sql'), 'utf8'));
      expect(await clipsOf('zaporozhets-kurilskoe-ozero-3-dnya')).toEqual(own);
      expect(parseTourClips(await clipsOf('zaporozhets-kurilskoe-ozero-4-dnya'), BASE)).toHaveLength(8);
      // 1399 повторно: к своему клипу гида дописывает три новых, свой — первым;
      // у тура, где всё уже стоит, ничего не меняет; третий прогон — тоже.
      const m1399 = readFileSync(join(process.cwd(), 'migrations/1399_guide_kurile_lake_clips_more.sql'), 'utf8');
      await pool.query(m1399);
      expect(parseTourClips(await clipsOf('zaporozhets-kurilskoe-ozero-3-dnya'), BASE).map((c) => c.label))
        .toEqual(['Свой клип', 'Пар над склоном', 'Медведь бросается в воду', 'Лошади у внедорожника']);
      expect(parseTourClips(await clipsOf('zaporozhets-kurilskoe-ozero-4-dnya'), BASE).map((c) => c.label)).toEqual(LABELS);
      const again = await pool.query(m1399);
      expect(again.rowCount ?? 0).toBe(0);
      // 1444 повторно: свой клип гида у Горелого остаётся первым, два клипа —
      // после него; следующий прогон ничего не меняет.
      await pool.query(`UPDATE operator_tours SET video_clips = $1::jsonb WHERE slug = 'zaporozhets-vulkan-gorelyy'`, [JSON.stringify(own)]);
      const m1444 = readFileSync(join(process.cwd(), 'migrations/1444_guide_gorely_clips.sql'), 'utf8');
      await pool.query(m1444);
      expect(parseTourClips(await clipsOf('zaporozhets-vulkan-gorelyy'), BASE).map((c) => c.label))
        .toEqual(['Свой клип', 'Красный шлак, снежник и горы вдали', 'Бирюзовое озеро со льдом в кратере']);
      expect((await pool.query(m1444)).rowCount ?? 0).toBe(0);
      // 1446 повторно поверх: три клипа второго ролика — после первых трёх.
      const m1446 = readFileSync(join(process.cwd(), 'migrations/1446_guide_gorely_album.sql'), 'utf8');
      await pool.query(m1446);
      expect(parseTourClips(await clipsOf('zaporozhets-vulkan-gorelyy'), BASE).map((c) => c.label)).toEqual([
        'Свой клип', 'Красный шлак, снежник и горы вдали', 'Бирюзовое озеро со льдом в кратере',
        'Тёмный провал и сера на дне кратера', 'Пар над фумаролами в кратере', 'Слоистые стены кратера',
      ]);
    });

    it('альбом Горелого (1446): девять снимков после шести прежних, подпись автора — как у первого снимка, без неё новой нет; повтор ничего не меняет', async () => {
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const { tourPhotoCaptions } = await import('@/lib/tours/photo-credits');
      const m1446 = readFileSync(join(process.cwd(), 'migrations/1446_guide_gorely_album.sql'), 'utf8');
      const S3 = '/api/images/s3/photos/zaporozhets/';
      const NEW = [
        'gorely-crater-turquoise-lakes', 'gorely-crater-lakes-vertical', 'gorely-crater-depth', 'gorely-ice-lake-vertical',
        'gorely-lava-cave', 'gorely-cave-ladder', 'gorely-distant-cone', 'gorely-rhododendron', 'gorely-animal-on-rock',
      ].map((n) => `${S3}${n}.jpg`);
      // Шесть снимков тура с 1338: пять Горелого и розовый рододендрон.
      const OLD = ['gorely-crater-lake', 'gorely-crater-summer', 'gorely-crater-walls', 'gorely-caldera', 'gorely-blue-lake-snow', 'vilyuchinsky-rhododendron']
        .map((n) => `${S3}${n}.jpg`);
      const state = async () => (await pool.query<{ photos: string[]; credits: Record<string, string> | null }>(
        `SELECT t.photos, p.gallery_credits AS credits
           FROM operator_tours t JOIN partners p ON p.id = t.operator_id
          WHERE t.slug = 'zaporozhets-vulkan-gorelyy'`,
      )).rows[0]!;

      const s = await state();
      expect(s.photos).toEqual([...OLD, ...NEW]);
      // Подпись к каждому новому снимку — та же, что у первого: на карточке тура
      // у всех пятнадцати строка «Фото: …» одного автора.
      const captions = tourPhotoCaptions(s.photos, s.credits);
      expect(captions.every((c) => c !== null && c === captions[0])).toBe(true);

      // Повтор: ни снимков, ни подписей, ни клипов не прибавилось.
      const again = await pool.query(m1446) as unknown as Array<{ rowCount: number | null }>;
      expect(again.map((r) => r.rowCount ?? 0)).toEqual([0, 0, 0]);
      expect((await state()).photos).toEqual([...OLD, ...NEW]);

      // Свой снимок гида первым и без подписи: новые снимки дописываются после
      // него, а подпись автора миграция не придумывает.
      const own = '/api/images/s3/photos/zaporozhets/own-gorely.jpg';
      await pool.query(`UPDATE operator_tours SET photos = ARRAY[$1]::text[] WHERE slug = 'zaporozhets-vulkan-gorelyy'`, [own]);
      await pool.query(
        `UPDATE partners p SET gallery_credits = COALESCE(p.gallery_credits, '{}'::jsonb) - $1::text[]
           FROM operator_tours t WHERE t.slug = 'zaporozhets-vulkan-gorelyy' AND p.id = t.operator_id`, [NEW],
      );
      await pool.query(m1446);
      const after = await state();
      expect(after.photos).toEqual([own, ...NEW]);
      expect(NEW.filter((u) => Object.prototype.hasOwnProperty.call(after.credits ?? {}, u))).toEqual([]);
    });

    it('выезды гида: Толбачик — его даты, Курильское — те же даты (1342), все по 12 мест (1410); Горелый — сезон без ежедневных мест; черновики не видны', async () => {
      const { GET } = await import('@/app/api/tours/[id]/slots/route');
      const { NextRequest } = await import('next/server');
      const id = async (slug: string) => (await pool.query<{ id: string }>(`SELECT id::text FROM operator_tours WHERE slug = $1`, [slug])).rows[0].id;
      const slots = async (slug: string) => {
        const tid = await id(slug);
        const res = await GET(new NextRequest(`http://localhost/api/tours/${tid}/slots`), { params: Promise.resolve({ id: tid }) });
        expect(res.status).toBe(200);
        const body = await res.json() as { slots?: { date: string; available?: boolean; free_slots?: number }[] };
        for (const slot of body.slots ?? []) {
          expect(slot).not.toHaveProperty('free_slots');
          expect(slot).not.toHaveProperty('available_slots');
          expect(slot).not.toHaveProperty('booked_slots');
          expect(slot.available).toBe(true);
        }
        return (body.slots ?? []).map((s) => String(s.date).slice(0, 10));
      };
      // Окно ответа — от сегодня на год вперёд (база считает по своим часам):
      // ожидание сужается тем же окном, чтобы прошедший выезд не ронял проверку.
      const { rows: [w] } = await pool.query<{ a: string; b: string }>(
        `SELECT CURRENT_DATE::text AS a, (CURRENT_DATE + INTERVAL '1 year')::date::text AS b`,
      );
      const inWindow = (ds: string[]) => ds.filter((d) => d >= w.a && d <= w.b);
      const KURIL = ['2027-07-19', '2027-08-02', '2027-08-16', '2027-08-30', '2027-09-13', '2027-09-27'];
      const TOLB = ['2027-07-26', '2027-08-09', '2027-08-23', '2027-09-06', '2027-09-20'];
      expect(await slots('zaporozhets-kurilskoe-ozero-4-dnya')).toEqual(inWindow(KURIL));
      expect(await slots('zaporozhets-kurilskoe-ozero-3-dnya')).toEqual(inWindow(KURIL));
      expect(await slots('zaporozhets-tolbachik-4-dnya')).toEqual(inWindow(TOLB));
      // Сами выезды записаны все, независимо от сегодняшней даты.
      const rec = await pool.query<{ slug: string; d: string; n: number }>(
        `SELECT t.slug, a.date::text AS d, a.available_slots AS n FROM tour_availability a
           JOIN operator_tours t ON t.id = a.operator_tour_id WHERE t.slug LIKE 'zaporozhets-%' ORDER BY t.slug, a.date`,
      );
      expect(rec.rows.filter((r) => r.slug === 'zaporozhets-tolbachik-4-dnya').map((r) => r.d)).toEqual(TOLB);
      expect(rec.rows).toHaveLength(17);
      // Броней на этих датах нет — 1410 подняла их с 4 до 12, как потолок заявки.
      expect(rec.rows.filter((r) => r.n !== 12)).toEqual([]);
      // «Не каждый день будут группы набраны» — ежедневных мест нет, только окно сезона.
      expect(await slots('zaporozhets-vulkan-gorelyy')).toEqual([]);
      const season = await pool.query(`SELECT season_start::text AS s, season_end::text AS e FROM operator_tours WHERE slug = 'zaporozhets-vulkan-gorelyy'`);
      expect(season.rows[0]).toEqual({ s: '2027-07-15', e: '2027-10-15' });

      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      const vis = await pool.query<{ slug: string }>(
        `SELECT slug FROM operator_tours WHERE slug = ANY($1::text[]) AND ${publicTourSql('')}`, [DRAFT_SLUGS],
      );
      expect(vis.rows).toEqual([]);
      // Бухта Русская — каждый день мест не открывается, как у Горелого: дату подтверждает гид.
      expect(await slots('zaporozhets-bukhta-russkaya')).toEqual([]);
      const russ = await pool.query(`SELECT base_price::int AS p, season_start::text AS s, season_end::text AS e FROM operator_tours WHERE slug = 'zaporozhets-bukhta-russkaya'`);
      expect(russ.rows[0]).toEqual({ p: 19000, s: '2027-06-01', e: '2027-09-30' });
    });

    it('гид — в списке компаний со строкой фактов о своих турах и на странице гидов', async () => {
      const { queryOperators } = await import('@/lib/operators/list-query');
      const { tourFactsLine } = await import('@/lib/operators/tour-facts');
      const { publicGuideWhere } = await import('@/lib/guides/visibility');
      const r = await queryOperators({ page: 1, limit: 12 });
      const guide = r.items.find((i) => i.slug === SLUG);
      expect(guide).toBeDefined();
      expect(tourFactsLine(guide!.tourFacts)).toMatch(/^8 туров · /);
      const g = await pool.query(`SELECT count(*)::int AS n FROM partners WHERE slug = $1 AND ${publicGuideWhere('partners')}`, [SLUG]);
      expect(g.rows[0].n).toBe(1);
    });

    it('скрытая карточка реестра открывается, а не дублируется; имя реестра остаётся; повтор ничего не меняет', async () => {
      await reset();
      const { rows: [reg] } = await pool.query<{ id: string }>(
        `INSERT INTO partners (slug, company_name, name, category, contact, external_source, is_verified, is_public, status)
         VALUES ('vk-guide-zaporozhets-test', 'Запорожец Андрей Тестович', 'Запорожец Андрей Тестович', 'guide', '{}'::jsonb,
                 'visitkamchatka', FALSE, FALSE, 'pending') RETURNING id`,
      );
      await pool.query(MIG_1338);
      const after = await pool.query(
        `SELECT id, slug, name, is_public, is_verified, profile_status, status, description FROM partners
          WHERE category = 'guide' AND name ILIKE '%запорожец%'`,
      );
      expect(after.rows).toHaveLength(1);
      expect(after.rows[0]).toMatchObject({
        id: reg.id, slug: SLUG, name: 'Запорожец Андрей Тестович',
        is_public: true, is_verified: true, profile_status: 'approved', status: 'active',
      });
      expect(after.rows[0].description).toContain('Авторские туры гида');
      expect(await guideTours(reg.id)).toEqual(ALL_SLUGS);

      await pool.query(MIG_1338);
      expect((await pool.query(`SELECT count(*)::int AS n FROM partners WHERE category = 'guide' AND name ILIKE '%запорожец%'`)).rows[0].n).toBe(1);
      expect(await guideTours(reg.id)).toEqual(ALL_SLUGS);
    });

    it('две карточки-кандидата или отклонённая — ничего не трогается, туров нет', async () => {
      await reset();
      const two = await pool.query<{ id: string }>(
        `INSERT INTO partners (slug, name, category, contact, is_public)
         VALUES ('vk-guide-zaporozhets-a', 'Запорожец Андрей А', 'guide', '{}'::jsonb, FALSE),
                ('vk-guide-zaporozhets-b', 'Андрей Запорожец Б', 'guide', '{}'::jsonb, FALSE) RETURNING id`,
      );
      await pool.query(MIG_1338);
      for (const { id } of two.rows) {
        const p = await pool.query(`SELECT slug, is_public, profile_status FROM partners WHERE id = $1`, [id]);
        expect(p.rows[0].is_public).toBe(false);
        expect(p.rows[0].slug).not.toBe(SLUG);
        expect(await guideTours(id)).toEqual([]);
      }

      await reset();
      const { rows: [rej] } = await pool.query<{ id: string }>(
        `INSERT INTO partners (slug, name, category, contact, is_public, status)
         VALUES ('vk-guide-zaporozhets-r', 'Запорожец Андрей', 'guide', '{}'::jsonb, FALSE, 'rejected') RETURNING id`,
      );
      await pool.query(MIG_1338);
      expect((await pool.query(`SELECT is_public FROM partners WHERE id = $1`, [rej.id])).rows[0].is_public).toBe(false);
      expect(await guideTours(rej.id)).toEqual([]);
    });

    /**
     * Ответы гида 29.10 (1342) поверх 1338 → 1340 на подложенной карточке
     * реестра. Правки гида, сделанные до миграции, должны остаться: свои
     * условия отмены у Горелого, своё описание у черновика Вачкажца, своя
     * строка цены у Курильского на 3 дня.
     */
    it('ответы гида 29.10 (1342): три тура на витрине, Курильское лёгкое и без «до 4», отмена словами без чисел, правки гида целы, повтор ничего не меняет', async () => {
      const MIG_1340 = readFileSync(join(process.cwd(), 'migrations/1340_guide_kurile_lake_clips.sql'), 'utf-8');
      const MIG_1342 = readFileSync(join(process.cwd(), 'migrations/1342_guide_answers_2026_10_29.sql'), 'utf-8');
      const { publicTourSql } = await import('@/lib/tours/public-visibility');
      const { readTourDays, assertDaysOpen } = await import('@/lib/bookings/reserve');
      await reset();
      const { rows: [reg] } = await pool.query<{ id: string }>(
        `INSERT INTO partners (slug, company_name, name, category, contact, external_source, is_verified, is_public, status)
         VALUES ('vk-guide-zaporozhets-test', 'Запорожец Андрей Тестович', 'Запорожец Андрей Тестович', 'guide', '{}'::jsonb,
                 'visitkamchatka', FALSE, FALSE, 'pending') RETURNING id`,
      );
      await pool.query(MIG_1338);
      await pool.query(MIG_1340);
      // Правки гида до 1342.
      const OWN_CANCEL = 'Свои условия гида: отмена за неделю.';
      const OWN_DESCR = 'Своё описание гида про Вачкажец.';
      const OWN_NOTE = 'Своя строка цены гида.';
      await pool.query(`UPDATE operator_tours SET cancellation_policy = $1 WHERE slug = 'zaporozhets-vulkan-gorelyy'`, [OWN_CANCEL]);
      await pool.query(`UPDATE operator_tours SET description = $1 WHERE slug = 'zaporozhets-vachkazhets-ozerki'`, [OWN_DESCR]);
      await pool.query(`UPDATE operator_tours SET price_note = $1 WHERE slug = 'zaporozhets-kurilskoe-ozero-3-dnya'`, [OWN_NOTE]);
      await pool.query(MIG_1342);

      type Row = {
        slug: string; is_published: boolean; on_storefront: boolean; difficulty: string | null; max_participants: number;
        short_description: string | null; description: string | null; price_note: string | null;
        cancellation_policy: string | null; cancellation_free_days: number | null; cancellation_late_refund_percent: number | null;
        included: string[] | null; safety_notes: string[] | null; program: { title: string; text: string }[] | null;
        what_to_bring: string[] | null; photos: string[] | null; season_start: string | null; season_end: string | null;
        duration_hours: string | null; pickup_type: string | null; meeting_point: string | null; pickup_details: string | null;
        group_size_unlimited: boolean;
      };
      const rows = (await pool.query<Row>(
        `SELECT slug, is_published, ${publicTourSql('')} AS on_storefront, difficulty, max_participants,
                short_description, description, price_note, cancellation_policy, cancellation_free_days,
                cancellation_late_refund_percent, included, safety_notes, program, what_to_bring, photos,
                season_start::text, season_end::text, duration_hours::text, pickup_type, meeting_point, pickup_details,
                group_size_unlimited
           FROM operator_tours WHERE operator_id = $1::uuid ORDER BY slug`, [reg.id],
      )).rows;
      const t = (slug: string) => rows.find((r) => r.slug === slug)!;

      // 4. Авача и бухта Русская — на витрине по описаниям гида; Вачкажец со своим описанием гида — не тронут.
      for (const slug of ['zaporozhets-avacha-voskhozhdenie', 'zaporozhets-bukhta-russkaya']) {
        expect(t(slug).on_storefront, slug).toBe(true);
        expect(t(slug).program!.length, slug).toBeGreaterThanOrEqual(4);
        expect(t(slug).price_note, slug).not.toMatch(/Черновик/);
        expect(t(slug).photos, slug).toEqual([]);   // снимки docx чужие — не взяты
      }
      expect(t('zaporozhets-avacha-voskhozhdenie')).toMatchObject({ difficulty: 'hard', duration_hours: '13.00', max_participants: 4 });
      // Бухта Русская: до 10 — число гида (на лодку), а не выдуманное 12; адрес встречи — в pickup_details.
      expect(t('zaporozhets-bukhta-russkaya')).toMatchObject({ difficulty: 'easy', max_participants: 10, pickup_type: 'meeting_point' });
      expect(t('zaporozhets-bukhta-russkaya').pickup_details).toMatch(/морвокзала/);
      expect(t('zaporozhets-bukhta-russkaya').meeting_point).toMatch(/морвокзала/);
      expect(t('zaporozhets-bukhta-russkaya').price_note).toMatch(/до 10 человек.*на другие лодки/);
      expect(t('zaporozhets-bukhta-russkaya').price_note).not.toMatch(/12/);
      // Описание не пересказывает ход дня — он в программе.
      for (const slug of ['zaporozhets-avacha-voskhozhdenie', 'zaporozhets-bukhta-russkaya']) {
        expect(t(slug).description, slug).not.toMatch(/По пути|На маршруте|тропа выходит|на подъёме/);
      }
      // Карточка гида: «в каждый тур — трансфер с адреса» не спорит с морской прогулкой.
      const { rows: [card] } = await pool.query<{ short_description: string; description: string }>(
        `SELECT short_description, description FROM partners WHERE id = $1::uuid`, [reg.id],
      );
      expect(card.description).toMatch(/В каждый тур, по словам гида, включены трансфер с адреса.*Морская прогулка в бухту Русскую устроена иначе: сбор у морвокзала/);
      expect(card.description).not.toMatch(/группы не больше четырёх человек, гид забирает/);
      expect(card.short_description).toMatch(/забор с адреса; морская прогулка в бухту Русскую — сбор у морвокзала/);
      expect(t('zaporozhets-vachkazhets-ozerki')).toMatchObject({ is_published: false, on_storefront: false, description: OWN_DESCR, program: null });

      // 3. Курильское: лёгкое, без «до 4», сбор заказника в «включено»; своя строка цены гида цела.
      for (const slug of ['zaporozhets-kurilskoe-ozero-3-dnya', 'zaporozhets-kurilskoe-ozero-4-dnya']) {
        const r = t(slug);
        expect(r).toMatchObject({ difficulty: 'easy', max_participants: 12 });
        expect(`${r.short_description} ${r.description} ${r.price_note}`, slug).not.toMatch(/до 4 человек|не больше (4|четыр)/);
        expect(r.included!.some((i) => i.includes('сбор за посещение Южно-Камчатского федерального заказника')), slug).toBe(true);
        expect(r.safety_notes, slug).toContain('Ограничений по здоровью на этот тур гид не ставит; возраст детей — по согласованию с гидом.');
        expect(r.safety_notes!.some((n) => n.startsWith('Противопоказания')), slug).toBe(false);
      }
      expect(t('zaporozhets-kurilskoe-ozero-3-dnya').price_note).toBe(OWN_NOTE);
      expect(t('zaporozhets-kurilskoe-ozero-4-dnya').price_note).toMatch(/по четыре человека в машине.*кратно четырём/);
      // Группа из восьми на дату выезда гида — платформа её не отклоняет; больше потолка формы — отклоняет.
      const kid = (await pool.query<{ id: string }>(`SELECT id::text FROM operator_tours WHERE slug = 'zaporozhets-kurilskoe-ozero-4-dnya'`)).rows[0].id;
      const days = await readTourDays(pool, kid, '2027-08-02', '2027-08-05');
      expect(() => assertDaysOpen(days, { participants: 8, maxParticipants: 12, durationDays: 4 })).not.toThrow();
      expect(() => assertDaysOpen(days, { participants: 13, maxParticipants: 12, durationDays: 4 })).toThrow(/максимум: 12/);

      // 8. Группа не ограничена (слово владельца 29.10) — ровно трём турам, о
      // которых гид сказал «не ограничено»; прочим — FALSE. Ёмкость признак не
      // трогает: потолки 12 и 10 те же, гейт выше отклоняет 13 как прежде.
      const UNLIMITED = ['zaporozhets-bukhta-russkaya', 'zaporozhets-kurilskoe-ozero-3-dnya', 'zaporozhets-kurilskoe-ozero-4-dnya'];
      expect(rows.filter((r) => r.group_size_unlimited).map((r) => r.slug)).toEqual(UNLIMITED);
      for (const r of rows) expect(r.group_size_unlimited, r.slug).toBe(UNLIMITED.includes(r.slug));
      // Чужие туры (не гида) признак не получают.
      const { rows: [{ n: foreign }] } = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM operator_tours WHERE group_size_unlimited AND operator_id <> $1::uuid`, [reg.id],
      );
      expect(foreign).toBe(0);

      // 1–2. Горелый — пещеры в «включено», замечание снято; Толбачик — ночлеги по программе.
      expect(t('zaporozhets-vulkan-gorelyy').included!.some((i) => i.startsWith('посещение пещер'))).toBe(true);
      expect(t('zaporozhets-vulkan-gorelyy').price_note).toMatch(/описание пещер гид допишет сам/);
      expect(t('zaporozhets-vulkan-gorelyy').price_note).not.toMatch(/пещеры не упомянуты/);
      expect(t('zaporozhets-tolbachik-4-dnya').included!.some((i) => i.includes('гостинице в Козыревске') && i.includes('в палатках'))).toBe(true);
      expect(t('zaporozhets-tolbachik-4-dnya').price_note).not.toMatch(/прайс не говорит/);

      // 5. Сезон черновикам; они остаются черновиками.
      for (const slug of DRAFT_SLUGS) {
        expect(t(slug), slug).toMatchObject({ season_start: '2027-07-01', season_end: '2027-09-30', on_storefront: false });
      }

      // 6. Отмена — словами гида, числа NULL; свои условия Горелого целы.
      const CANCEL = 'Бесплатная отмена — не позднее чем за 2 дня до начала тура. При отмене меньше чем за сутки удерживается 30% предоплаты.';
      for (const r of rows) {
        expect(r.cancellation_policy, r.slug).toBe(r.slug === 'zaporozhets-vulkan-gorelyy' ? OWN_CANCEL : CANCEL);
        expect([r.cancellation_free_days, r.cancellation_late_refund_percent], r.slug).toEqual([null, null]);
      }

      // 7. Возраст и противопоказания.
      expect(t('zaporozhets-avacha-voskhozhdenie').safety_notes!.some((n) => n.includes('с 7 лет'))).toBe(true);
      expect(t('zaporozhets-vulkan-gorelyy').safety_notes!.some((n) => n.includes('с 4 лет'))).toBe(true);
      for (const slug of ['zaporozhets-vulkan-gorelyy', 'zaporozhets-tolbachik-4-dnya', 'zaporozhets-avacha-voskhozhdenie']) {
        expect(t(slug).safety_notes!.filter((n) => n.startsWith('Противопоказания')), slug).toHaveLength(1);
      }
      // Опасный + Дачные гид назвал «легко»: «тур активный» от его имени не пишется — правило гида и вопрос.
      const opasny = t('zaporozhets-kanyon-opasnyy-dachnye').safety_notes!;
      expect(opasny.some((n) => n.startsWith('Противопоказания'))).toBe(false);
      expect(opasny.filter((n) => n.startsWith('Гид: на активных турах') && n.includes('уточняйте при заявке'))).toHaveLength(1);
      expect(t('zaporozhets-bukhta-russkaya').safety_notes!.some((n) => n.startsWith('Противопоказания'))).toBe(false);

      // Телефона гида нет ни в одном тексте.
      const texts = rows.map((r) => [r.short_description, r.description, r.price_note, r.meeting_point,
        JSON.stringify([r.program, r.included, r.safety_notes, r.what_to_bring])].join(' ')).join(' ');
      expect(texts).not.toMatch(/\+7[\s(-]*\d|\b8[\s(-]*9\d{2}[\s)-]*\d{3}/);

      // Повтор ничего не меняет — ни туров, ни дат, ни карточки.
      const snap = async () => (await pool.query<{ h: string }>(
        `SELECT md5(coalesce((SELECT string_agg(row_to_json(ot)::text, '|' ORDER BY ot.id) FROM operator_tours ot WHERE ot.operator_id = $1::uuid), '')
                 || coalesce((SELECT string_agg(row_to_json(ta)::text, '|' ORDER BY ta.id) FROM tour_availability ta
                               JOIN operator_tours ot ON ot.id = ta.operator_tour_id WHERE ot.operator_id = $1::uuid), '')
                 || (SELECT row_to_json(p)::text FROM partners p WHERE p.id = $1::uuid)) AS h`, [reg.id],
      )).rows[0].h;
      const before = await snap();
      await pool.query(MIG_1342);
      expect(await snap()).toBe(before);
    });
  });

  describe('«Лагуна Экспедиция»: снимки 34 туров и логотип (1343)', () => {
    const MIG_1343 = readFileSync(join(process.cwd(), 'migrations/1343_laguna_expedition_photos.sql'), 'utf-8');
    const PREFIX = '/api/images/s3/photos/laguna-expedition/';
    const LOGO = '/images/laguna-expedition/laguna-expedition-logo.png';
    type TourRow = { slug: string; photos: string[] | null; tour_image: string | null; updated_at: string };
    // Только 34 тура 1339: шесть туров 1413 (новые с сайта, 08.11) снимки
    // получают своей миграцией снимков, не 1343.
    const tours = async () => (await pool.query<TourRow>(
      `SELECT t.slug, t.photos, t.tour_image, t.updated_at::text
         FROM operator_tours t JOIN partners p ON p.id::text = t.operator_id::text
        WHERE p.slug = 'laguna-expedition' AND t.slug LIKE 'lagexp-%'
          AND t.source_url !~ '/tours/(36212|36214|37577|37584|41610|51446)-'
        ORDER BY t.slug`,
    )).rows;
    const partner = async () => (await pool.query<{ logo_image: string | null; gallery_credits: Record<string, string> | null; updated_at: string }>(
      `SELECT logo_image, gallery_credits, updated_at::text FROM partners WHERE slug = 'laguna-expedition'`,
    )).rows[0];
    /** Снимки каждого тура сразу после цепочки миграций шаблона — образец для «дописала в пустое». */
    let original = new Map<string, string[]>();

    it('цепочка 1339 → 1343: у каждого из 34 туров обложка и галерея из хранилища, у партнёра логотип и подпись каждого снимка', async () => {
      const rows = await tours();
      expect(rows).toHaveLength(34);
      for (const r of rows) {
        expect(r.photos?.length ?? 0, r.slug).toBeGreaterThanOrEqual(1);
        expect(r.photos!.length, r.slug).toBeLessThanOrEqual(6);
        expect(r.tour_image, r.slug).toBe(r.photos![0]);
        for (const u of r.photos!) expect(u.startsWith(PREFIX), `${r.slug}: ${u}`).toBe(true);
      }
      original = new Map(rows.map((r) => [r.slug, r.photos!]));
      const p = await partner();
      expect(p.logo_image).toBe(LOGO);
      const used = [...new Set(rows.flatMap((r) => r.photos!))].sort();
      const credited = Object.keys(p.gallery_credits ?? {}).filter((u) => u.startsWith(PREFIX)).sort();
      // Подписи покрывают снимки всех туров партнёра — и шести туров 1413 (их ставит 1414).
      const { rows: all } = await pool.query<{ u: string }>(
        `SELECT DISTINCT x.u FROM operator_tours t JOIN partners p ON p.id::text = t.operator_id::text,
                unnest(t.photos) AS x(u)
          WHERE p.slug = 'laguna-expedition' AND x.u LIKE '${PREFIX}%'`,
      );
      // Порядок — сортировкой JS, как у credited: ORDER BY зависит от правила сравнения базы
      // (в CI en_US пропускает дефис, и «k-domashnim» встаёт после «kamchatka»).
      expect(credited).toEqual(all.map((r) => r.u).sort());
      for (const u of used) expect(credited, u).toContain(u);
      for (const u of used) expect(p.gallery_credits![u], u).toBe('Лагуна Экспедиция');

      // Карточка тура подписывает снимки этой картой (lib/tours/photo-credits).
      const { tourPhotoCaptions } = await import('@/lib/tours/photo-credits');
      expect(new Set(tourPhotoCaptions(rows[0].photos!, p.gallery_credits))).toEqual(new Set(['Фото: Лагуна Экспедиция']));
    });

    it('повтор ничего не меняет — ни снимков, ни подписи, ни времени правки', async () => {
      const before = JSON.stringify([await tours(), await partner()]);
      await pool.query(MIG_1343);
      expect(JSON.stringify([await tours(), await partner()])).toBe(before);
    });

    it('заполненное не перетирается: свои снимки тура, своя обложка, свой логотип, своя подпись; пустое — дописывается', async () => {
      const [a, b, c, d] = [...original.keys()];
      const credited = original.get(c)![0];
      await pool.query(`UPDATE operator_tours SET photos = ARRAY['/images/own/a.jpg'], tour_image = NULL WHERE slug = $1`, [a]);
      await pool.query(`UPDATE operator_tours SET photos = '{}', tour_image = '/images/own/b.jpg' WHERE slug = $1`, [b]);
      await pool.query(`UPDATE operator_tours SET photos = NULL, tour_image = NULL WHERE slug = $1`, [c]);
      await pool.query(`UPDATE operator_tours SET photos = ARRAY['  '], tour_image = '' WHERE slug = $1`, [d]);
      await pool.query(
        `UPDATE partners SET logo_image = '/images/own/logo.png',
                gallery_credits = gallery_credits || jsonb_build_object($1::text, 'Автор оператора')
          WHERE slug = 'laguna-expedition'`, [credited],
      );
      await pool.query(MIG_1343);
      const rows = new Map((await tours()).map((r) => [r.slug, r]));
      expect(rows.get(a)).toMatchObject({ photos: ['/images/own/a.jpg'], tour_image: null });
      expect(rows.get(b)).toMatchObject({ photos: [], tour_image: '/images/own/b.jpg' });
      expect(rows.get(c)).toMatchObject({ photos: original.get(c), tour_image: original.get(c)![0] });
      expect(rows.get(d)).toMatchObject({ photos: original.get(d), tour_image: original.get(d)![0] });
      const p = await partner();
      expect(p.logo_image).toBe('/images/own/logo.png');
      expect(p.gallery_credits![credited]).toBe('Автор оператора');
    });

    it('карточки партнёра нет — WARNING, туры не тронуты', async () => {
      const slug = [...original.keys()][5];
      await pool.query(`UPDATE operator_tours SET photos = NULL, tour_image = NULL WHERE slug = $1`, [slug]);
      await pool.query(`UPDATE partners SET slug = 'laguna-expedition-away' WHERE slug = 'laguna-expedition'`);
      const client = await pool.connect();
      const notices: string[] = [];
      client.on('notice', (n) => notices.push(n.message ?? ''));
      try {
        await client.query(MIG_1343);
      } finally {
        client.release();
        await pool.query(`UPDATE partners SET slug = 'laguna-expedition' WHERE slug = 'laguna-expedition-away'`);
      }
      expect(notices.some((m) => m.includes('[1343] карточек laguna-expedition: 0'))).toBe(true);
      const row = (await tours()).find((r) => r.slug === slug);
      expect(row).toMatchObject({ photos: null, tour_image: null });
      // Карточка вернулась — повтор дописывает.
      await pool.query(MIG_1343);
      expect((await tours()).find((r) => r.slug === slug)?.photos).toEqual(original.get(slug));
    });

    it('главная (fetchPlates): тур без снимка не попадает даже самым свежим, тур со снимком — попадает', async () => {
      // Сцена файла: test-tour-1 и test-tour-2 — живые туры «Тест Вертолёты» без
      // снимков. Делаем их самыми свежими: прежний порядок «сначала с фото»
      // отдал бы им место, как только туров со снимком не хватало.
      await pool.query(`UPDATE operator_tours SET created_at = NOW() + interval '1 day' WHERE slug IN ('test-tour-1', 'test-tour-2')`);
      await pool.query(`UPDATE operator_tours SET photos = ARRAY['/images/test/shot.jpg'] WHERE slug = 'test-tour-2'`);
      // Тридцать ещё более свежих туров без снимка: до 29.10 выборка главной
      // брала 24 самых свежих строки, и они заняли бы её целиком. Предела
      // выборки теперь нет (app/_home/data.ts), а снимок — условие WHERE:
      // туры без снимка не выбираются вовсе, при любой их свежести.
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, max_participants,
                                     is_active, is_published, created_at)
         SELECT $1, 'Без снимка ' || i, 'test-bare-' || i, 'helicopter', 1000, 10, TRUE, TRUE, NOW() + interval '2 days'
           FROM generate_series(1, 30) AS i`, [P.fish.id],
      );
      const { fetchPlates } = await import('@/app/_home/data');
      const plates = await fetchPlates();
      expect(plates.length).toBeGreaterThan(0);
      for (const p of plates) expect(p.imageUrl, p.title).toBeTruthy();
      const slugs = plates.map((p) => p.slug);
      expect(slugs).not.toContain('test-tour-1');
      expect(slugs.some((x) => x?.startsWith('test-bare-'))).toBe(false);
      expect(slugs).toContain('test-tour-2');
      expect(plates.find((p) => p.slug === 'test-tour-2')?.imageUrl).toBe('/images/test/shot.jpg');
    });

    it('главная (fetchPlates): самый свежий оператор не забирает выборку — тур другой компании с датами доходит до витрины (ревью 29.10)', async () => {
      // Прод после 1343: 33 опубликованных тура «Лагуны Экспедиции», заведённые
      // 1339 последними, получили снимки, и общий `ORDER BY created_at DESC
      // LIMIT 24` отдавал ей всю выборку — круг операторов в orderPlates
      // собирать было не из кого, витрина из восьми карточек одной компании.
      // Сцена: у «Тест Рыбалка» тридцать самых свежих туров со снимками, у
      // «Тест Вертолёты» — более старые со снимком, один из них с открытой датой.
      await pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, activity_type, base_price, max_participants,
                                     is_active, is_published, photos, created_at)
         SELECT $1, 'Свежий со снимком ' || i, 'test-fresh-' || i, 'fishing', 1000, 10, TRUE, TRUE,
                ARRAY['/images/test/fresh-' || i || '.jpg'], NOW() + interval '3 days'
           FROM generate_series(1, 30) AS i`, [P.fish.id],
      );
      await pool.query(
        `UPDATE operator_tours SET photos = ARRAY['/images/test/dated.jpg'], created_at = NOW() - interval '30 days'
          WHERE slug = 'test-tour-3'`,
      );
      const dated = (await pool.query<{ id: string }>(`SELECT id::text FROM operator_tours WHERE slug = 'test-tour-3'`)).rows[0].id;
      await pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, booked_slots)
         VALUES ($1, CURRENT_DATE + 10, 5, 0)`, [dated],
      );
      const { fetchPlates } = await import('@/app/_home/data');
      const plates = await fetchPlates();
      const operators = new Set(plates.map((p) => p.operatorName));
      expect(operators.size, [...operators].join(', ')).toBeGreaterThanOrEqual(2);
      // Тур с датами — на витрине и среди первых: порядок «даты → по запросу»,
      // а не свежесть (туры с датами из цепочки миграций — тоже впереди).
      const at = plates.findIndex((p) => p.slug === 'test-tour-3');
      expect(at, plates.map((p) => p.slug).join(', ')).toBeGreaterThanOrEqual(0);
      expect(plates[at]).toMatchObject({ availability: 'dates', operatorName: 'Тест Вертолёты' });
      expect(plates.slice(0, at).every((p) => p.availability === 'dates')).toBe(true);
      const fresh = plates.filter((p) => p.slug?.startsWith('test-fresh-')).length;
      expect(fresh, 'самый свежий оператор без своих карточек — тоже неправда').toBeGreaterThan(0);
      expect(fresh).toBeLessThan(plates.length);
    });
  });
  describe('«Лагуна Экспедиция»: снимки шести туров 1413 (1414)', () => {
    const MIG_1414 = readFileSync(join(process.cwd(), 'migrations/1414_laguna_expedition_new_tours_photos.sql'), 'utf-8');
    const PREFIX = '/api/images/s3/photos/laguna-expedition/';
    const NEW = /\/tours\/(36212|36214|37577|37584|41610|51446)-/;
    type Row = { slug: string; photos: string[] | null; tour_image: string | null };
    const tours = async () => (await pool.query<Row>(
      `SELECT t.slug, t.photos, t.tour_image
         FROM operator_tours t JOIN partners p ON p.id::text = t.operator_id::text
        WHERE p.slug = 'laguna-expedition' AND t.source_url ~ $1 ORDER BY t.slug`, [NEW.source],
    )).rows;
    const credits = async () => (await pool.query<{ c: Record<string, string> | null }>(
      `SELECT gallery_credits AS c FROM partners WHERE slug = 'laguna-expedition'`,
    )).rows[0].c ?? {};

    it('после цепочки у каждого из шести туров обложка и галерея из хранилища, каждый снимок подписан', async () => {
      const rows = await tours();
      expect(rows).toHaveLength(6);
      const c = await credits();
      for (const r of rows) {
        expect(r.photos?.length ?? 0, r.slug).toBeGreaterThanOrEqual(1);
        expect(r.photos!.length, r.slug).toBeLessThanOrEqual(6);
        expect(r.tour_image, r.slug).toBe(r.photos![0]);
        for (const u of r.photos!) {
          expect(u.startsWith(PREFIX), `${r.slug}: ${u}`).toBe(true);
          expect(c[u], u).toBe('Лагуна Экспедиция');
        }
      }
    });

    it('повтор ничего не меняет; снимки, поставленные человеком, не перетирает; пустое — ставит', async () => {
      const before = JSON.stringify([await tours(), await credits()]);
      await pool.query(MIG_1414);
      expect(JSON.stringify([await tours(), await credits()])).toBe(before);

      const [a, b] = (await tours()).map((r) => r.slug);
      await pool.query(`UPDATE operator_tours SET photos = ARRAY['/images/own/x.jpg'], tour_image = '/images/own/x.jpg' WHERE slug = $1`, [a]);
      await pool.query(`UPDATE operator_tours SET photos = '{}', tour_image = NULL WHERE slug = $1`, [b]);
      await pool.query(MIG_1414);
      const after = new Map((await tours()).map((r) => [r.slug, r]));
      expect(after.get(a)!.photos).toEqual(['/images/own/x.jpg']);
      expect(after.get(b)!.tour_image?.startsWith(PREFIX)).toBe(true);
      // Вернуть сцену: снимки тура a — из миграции, как после цепочки.
      await pool.query(`UPDATE operator_tours SET photos = '{}', tour_image = NULL WHERE slug = $1`, [a]);
      await pool.query(MIG_1414);
    });
  });

  describe('«Лагуна Экспедиция»: обложка компании — её собственный кадр (1347)', () => {
    const MIG_1347 = readFileSync(join(process.cwd(), 'migrations/1347_laguna_expedition_hero.sql'), 'utf-8');
    const HERO = '/api/images/s3/photos/laguna-expedition/k-gamulam-na-vilyuchinskij-pereval-cover.jpg';
    const hero = async () => (await pool.query<{ hero_image: string | null; updated_at: string }>(
      `SELECT hero_image, updated_at::text FROM partners WHERE slug = 'laguna-expedition'`,
    )).rows[0];
    const listed = async () => {
      const { queryOperators } = await import('@/lib/operators/list-query');
      const r = await queryOperators({ search: 'Лагуна Экспедиция', page: 1, limit: 12 });
      return r.items.find((o) => o.slug === 'laguna-expedition');
    };
    // Сцена файла снимает с витрины все карточки из миграций (is_public = FALSE);
    // «Лагуну Экспедицию» на время этих проверок возвращаем, как на проде.
    beforeAll(async () => {
      await pool.query(`UPDATE partners SET is_public = TRUE WHERE slug = 'laguna-expedition'`);
    });
    afterAll(async () => {
      await pool.query(`UPDATE partners SET is_public = FALSE WHERE slug = 'laguna-expedition'`);
    });

    it('после цепочки миграций у карточки в списке /operators есть обложка, и это кадр её тура из хранилища', async () => {
      expect((await hero()).hero_image).toBe(HERO);
      const op = await listed();
      expect(op, 'компания в списке').toBeTruthy();
      expect(op!.heroImage).toBe(HERO);
      // Кадр — один из снимков её туров (1343) и подписан её именем.
      const own = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM operator_tours t JOIN partners p ON p.id::text = t.operator_id::text
          WHERE p.slug = 'laguna-expedition' AND $1 = ANY(t.photos)`, [HERO],
      );
      expect(Number(own.rows[0].n)).toBeGreaterThanOrEqual(1);
      const credit = await pool.query<{ c: string | null }>(
        `SELECT gallery_credits ->> $1 AS c FROM partners WHERE slug = 'laguna-expedition'`, [HERO],
      );
      expect(credit.rows[0].c).toBe('Лагуна Экспедиция');
    });

    it('повтор ничего не меняет; обложку, выбранную человеком, не перетирает; пустую — ставит', async () => {
      const before = await hero();
      await pool.query(MIG_1347);
      expect(await hero()).toEqual(before);

      await pool.query(`UPDATE partners SET hero_image = '/images/own/hero.jpg' WHERE slug = 'laguna-expedition'`);
      await pool.query(MIG_1347);
      expect((await hero()).hero_image).toBe('/images/own/hero.jpg');

      await pool.query(`UPDATE partners SET hero_image = '  ' WHERE slug = 'laguna-expedition'`);
      await pool.query(MIG_1347);
      expect((await hero()).hero_image).toBe(HERO);
      expect((await listed())!.heroImage).toBe(HERO);
    });

    it('карточки нет — WARNING, никто не получает чужую обложку', async () => {
      await pool.query(`UPDATE partners SET hero_image = NULL, slug = 'laguna-expedition-away' WHERE slug = 'laguna-expedition'`);
      const client = await pool.connect();
      const notices: string[] = [];
      client.on('notice', (n) => notices.push(n.message ?? ''));
      try {
        await client.query(MIG_1347);
      } finally {
        client.release();
      }
      expect(notices.some((m) => m.includes('[1347] карточек laguna-expedition: 0'))).toBe(true);
      const taken = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM partners WHERE hero_image = $1`, [HERO]);
      expect(taken.rows[0].n).toBe('0');
      await pool.query(`UPDATE partners SET slug = 'laguna-expedition' WHERE slug = 'laguna-expedition-away'`);
      await pool.query(MIG_1347);
      expect((await hero()).hero_image).toBe(HERO);
    });
  });

  /**
   * Страницы партнёров в sitemap (09.11, инвентаризация: страницы гида Андрея
   * Запорожца — 9 туров на витрине — в sitemap не было, а тестовый стенд в нём
   * был и отвечал 404). Правило — lib/seo/partner-sitemap; здесь судится на
   * настоящей базе: какая карточка попадает в выдачу и какая нет.
   */
  describe('sitemap: страницы туроператоров и гидов с турами, без тестового стенда (09.11)', () => {
    const G = {
      withTour: { id: 'a1270000-0000-4000-8000-000000000101', slug: 'test-guide-tours', category: 'guide' },
      noLive:   { id: 'a1270000-0000-4000-8000-000000000102', slug: 'test-guide-draft', category: 'guide' },
      noTours:  { id: 'a1270000-0000-4000-8000-000000000103', slug: 'test-guide-empty', category: 'guide' },
    } as const;
    const STAND = { id: '0c595568-163b-4870-ab03-edf60d1d939e', slug: 'test-stand-operator' };

    beforeAll(async () => {
      for (const g of Object.values(G)) {
        await pool.query(
          `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
           VALUES ($1, $2, $3, '{}'::jsonb, $4, TRUE, TRUE, 'active')`,
          [g.id, `Гид ${g.slug}`, g.category, g.slug],
        );
      }
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, slug, is_public, is_verified, status)
         VALUES ($1, 'Тестовый стенд', 'operator', '{}'::jsonb, $2, TRUE, FALSE, 'active')
         ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, is_public = TRUE, category = 'operator'`,
        [STAND.id, STAND.slug],
      );
      // Живой тур у первого гида; у второго — только черновик и удалённый.
      const tour = (pid: string, slug: string, published: boolean, deleted: boolean) => pool.query(
        `INSERT INTO operator_tours (operator_id, title, slug, base_price, max_participants, is_active, is_published, deleted_at)
         VALUES ($1, $2, $2, 1000, 10, TRUE, $3, CASE WHEN $4 THEN NOW() ELSE NULL END)`,
        [pid, slug, published, deleted],
      );
      await tour(G.withTour.id, 'test-guide-tour-live', true, false);
      await tour(G.noLive.id, 'test-guide-tour-draft', false, false);
      await tour(G.noLive.id, 'test-guide-tour-deleted', true, true);
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM operator_tours WHERE slug LIKE 'test-guide-tour-%'`);
      await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [[...Object.values(G).map((g) => g.id), STAND.id]]);
    });

    it('туроператор — да (и без живых туров); гид — только с туром на витрине; перевозчик, скрытая и стенд — нет', async () => {
      const { partnerSitemapRows } = await import('@/lib/seo/partner-sitemap');
      const slugs = new Set((await partnerSitemapRows(pool)).map((r) => r.slug));
      for (const yes of ['test-heli', 'test-nolive', 'test-fish', 'test-guide-tours']) expect(slugs.has(yes), yes).toBe(true);
      for (const no of ['test-carrier', 'test-hidden', 'test-guide-draft', 'test-guide-empty', STAND.slug]) {
        expect(slugs.has(no), no).toBe(false);
      }
    });

    it('в sitemap адрес гида — его страница /operators/<slug>, та же, что открывает карточка тура', async () => {
      const { collectSitemapEntries } = await import('@/lib/seo/sitemap-entries');
      const urls = (await collectSitemapEntries()).map((e) => e.url);
      expect(urls.some((u) => u.endsWith('/operators/test-guide-tours'))).toBe(true);
      expect(urls.some((u) => u.endsWith(`/operators/${STAND.slug}`))).toBe(false);
    });
  });

  /**
   * 1505 (владелец 23.11: «Скрыть тестовые карточки и карточку Admin в
   * "/api/partners" и на "/guides"»). На проде в публичной выдаче стояли три
   * служебные карточки. Сцена повторяет их: те же id и имена, на витрине,
   * гид одобрен — то есть до миграции /api/partners и /guides их показывают.
   */
  describe('1505: служебные карточки — с витрины', () => {
    const MIG_1505 = readFileSync(join(process.cwd(), 'migrations/1505_service_cards_off_storefront.sql'), 'utf-8');
    const CARD = {
      admin:    { id: '1b071e25-c0da-4e3c-965a-74fd1eec6f36', name: 'Admin', category: 'operator' },
      operator: { id: '0c595568-163b-4870-ab03-edf60d1d939e', name: 'Тестовый оператор Ведар', category: 'operator' },
      guide:    { id: '11a01651-3840-4669-a6ee-0f66f3fd4256', name: 'Тестовый гид Ведар', category: 'guide' },
    } as const;
    const REAL_GUIDE = { id: 'a1505000-0000-4000-8000-000000000001', name: 'Гид Настоящий' };
    const ids = [...Object.values(CARD).map((c) => c.id), REAL_GUIDE.id];

    const seed = async () => {
      await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [ids]);
      for (const c of Object.values(CARD)) {
        await pool.query(
          `INSERT INTO partners (id, name, category, contact, is_public, is_verified, status, profile_status)
           VALUES ($1, $2, $3, '{}'::jsonb, TRUE, TRUE, 'active', 'approved')`,
          [c.id, c.name, c.category],
        );
      }
      await pool.query(
        `INSERT INTO partners (id, name, category, contact, is_public, is_verified, status, profile_status)
         VALUES ($1, $2, 'guide', '{}'::jsonb, TRUE, TRUE, 'active', 'approved')`,
        [REAL_GUIDE.id, REAL_GUIDE.name],
      );
    };
    const apiNames = async (): Promise<string[]> => {
      const { GET } = await import('@/app/api/partners/route');
      const res = await GET(new NextRequest('http://localhost/api/partners?limit=50'));
      const body = await res.json() as { data: { data: Array<{ name: string }> } };
      return body.data.data.map((p) => p.name);
    };
    const guidesHtml = async (): Promise<string> => {
      const { default: GuidesPage } = await import('@/app/guides/(list)/page');
      return renderToStaticMarkup(await GuidesPage());
    };
    const state = async () => (await pool.query<{ name: string; is_public: boolean; is_test: boolean; updated_at: Date }>(
      `SELECT name, is_public, is_test, updated_at FROM partners WHERE id = ANY($1::uuid[]) ORDER BY name COLLATE "C"`, [ids],
    )).rows;

    beforeAll(seed);
    afterAll(async () => { await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [ids]); });

    it('до миграции служебные карточки видны и в /api/partners, и на /guides', async () => {
      const names = await apiNames();
      for (const c of Object.values(CARD)) expect(names, c.name).toContain(c.name);
      const html = await guidesHtml();
      expect(html).toContain(CARD.guide.name);
      expect(html).toContain(REAL_GUIDE.name);
    });

    it('после миграции их нет ни в /api/partners, ни на /guides; настоящий гид на месте', async () => {
      await pool.query(MIG_1505);
      const names = await apiNames();
      for (const c of Object.values(CARD)) expect(names, c.name).not.toContain(c.name);
      expect(names).toContain(REAL_GUIDE.name);
      const html = await guidesHtml();
      expect(html).not.toContain(CARD.guide.name);
      expect(html).not.toContain('Admin');
      expect(html).toContain(REAL_GUIDE.name);
    });

    it('тестовые профили отмечены, Admin — только снят с витрины', async () => {
      const rows = await state();
      expect(rows.map((r) => [r.name, r.is_public, r.is_test])).toEqual([
        ['Admin', false, false],
        [REAL_GUIDE.name, true, false],
        [CARD.guide.name, false, true],
        [CARD.operator.name, false, true],
      ]);
    });

    it('повтор ничего не меняет — и время правки тоже', async () => {
      const before = await state();
      await pool.query(MIG_1505);
      expect(await state()).toEqual(before);
    });

    it('тестовую карточку на витрину база не возвращает, пока стоит отметка', async () => {
      await expect(pool.query(`UPDATE partners SET is_public = TRUE WHERE id = $1`, [CARD.operator.id]))
        .rejects.toMatchObject({ code: '23514', constraint: 'partners_test_not_public' });
    });

    it('под тем же id другая карточка — миграция её не трогает', async () => {
      await seed();
      await pool.query(`UPDATE partners SET name = name || ' (другая компания)' WHERE id = ANY($1::uuid[])`, [Object.values(CARD).map((c) => c.id)]);
      await pool.query(MIG_1505);
      const rows = await state();
      expect(rows.every((r) => r.is_public === true && r.is_test === false)).toBe(true);
    });
  });

  /**
   * Второй замок (план готовности 23.11, этап 2). Служебные карточки вышли на
   * витрину, потому что отметки «тестовый профиль» у них не было, а читатели
   * спрашивали один `is_public`. Теперь читатель спрашивает отметку сам
   * (`publicPartnerSql`). Чтобы судить сам отбор, а не CHECK базы, сцена
   * снимает CHECK в своей базе и ставит тестовые карточки на витрину — так
   * выглядели бы данные, если бы замок базы сняли или обошли. Рядом с каждой
   * тестовой — обычная карточка того же рода: читатель обязан её показать,
   * иначе «не видно» было бы фактом о запросе, а не о правиле.
   */
  describe('тестовая карточка не видна читателям витрины и без CHECK базы', () => {
    type Kind = 'operator' | 'guide' | 'carrier' | 'rental';
    const row = (n: number, kind: Kind, test: boolean) => ({
      id: `a2505000-0000-4000-8000-0000000000${test ? '1' : '2'}${n}`,
      name: `${test ? 'Стенд' : 'Живой'} ${kind}`,
      slug: `gate2-${test ? 'stand' : 'live'}-${kind}`,
      category: kind === 'carrier' ? 'transfer' : kind === 'rental' ? 'cars' : kind,
      test,
    });
    const KINDS: Kind[] = ['operator', 'guide', 'carrier', 'rental'];
    const STAND = Object.fromEntries(KINDS.map((k, i) => [k, row(i, k, true)])) as Record<Kind, ReturnType<typeof row>>;
    const LIVE = Object.fromEntries(KINDS.map((k, i) => [k, row(i, k, false)])) as Record<Kind, ReturnType<typeof row>>;
    const all = [...Object.values(STAND), ...Object.values(LIVE)];
    const ids = all.map((r) => r.id);
    const STAND_PRICE = 1000;
    const LIVE_PRICE = 9000;
    let routeId = '';

    beforeAll(async () => {
      await pool.query(`ALTER TABLE partners DROP CONSTRAINT partners_test_not_public`);
      for (const r of all) {
        await pool.query(
          `INSERT INTO partners (id, name, slug, category, contact, is_public, is_test, is_verified, status, profile_status)
           VALUES ($1, $2, $3, $4, '{}'::jsonb, TRUE, $5, TRUE, 'active', 'approved')`,
          [r.id, r.name, r.slug, r.category, r.test],
        );
      }
      for (const r of [STAND.carrier, LIVE.carrier]) {
        await pool.query(
          `INSERT INTO transfer_charter_prices (partner_id, vehicle_kind, line_kind, from_text, to_text, price_rub)
           VALUES ($1, 'vahtovka', 'destination', 'Петропавловск-Камчатский', 'Вулкан Горелый', 75000)`,
          [r.id],
        );
      }
      for (const r of [STAND.rental, LIVE.rental]) {
        await pool.query(
          `INSERT INTO car_rental_offers (partner_id, title, body_kind, seats, price_rub_per_day, driver)
           VALUES ($1, 'Проба', 'suv', 5, 7000, 'self')`,
          [r.id],
        );
      }
      // Маршрут с турами обоих операторов — для читателей представления
      // v_route_marketplace: оно держит свою копию флагов и отметки тестового
      // профиля не знает. Тур стенда дешевле: утёк бы — стал бы ценой «от».
      const route = await pool.query<{ id: string }>(
        `INSERT INTO kamchatka_routes (category, title, slug, is_visible, lat, lng)
         VALUES ('hiking', 'Маршрут второго замка', 'gate2-route', TRUE, 53.25, 158.83) RETURNING id::text`,
      );
      routeId = route.rows[0].id;
      await pool.query(
        `INSERT INTO _agent_route_knowledge_legacy (id, route_dedupe_key, category, title, search_text, source_hash, kind)
         VALUES ($1::uuid, $1::text, 'hiking', 'legacy', '', 'h', 'route')`,
        [routeId],
      );
      for (const [r, price] of [[STAND.operator, STAND_PRICE], [LIVE.operator, LIVE_PRICE]] as const) {
        await pool.query(
          `INSERT INTO operator_tours (operator_id, title, base_price, price_unit, max_participants,
                                       is_active, is_published, activity_type, duration_hours, agent_route_id)
           VALUES ($1, $2, $3, 'per_person', 10, TRUE, TRUE, 'hiking', 6, $4::uuid)`,
          [r.id, `Тур ${r.name}`, price, routeId],
        );
      }
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM operator_tours WHERE operator_id = ANY($1::uuid[])`, [ids]);
      await pool.query(`DELETE FROM _agent_route_knowledge_legacy WHERE id = $1::uuid`, [routeId]);
      await pool.query(`DELETE FROM kamchatka_routes WHERE id = $1::uuid`, [routeId]);
      await pool.query(`DELETE FROM partners WHERE id = ANY($1::uuid[])`, [ids]);
      await pool.query(`ALTER TABLE partners ADD CONSTRAINT partners_test_not_public CHECK (NOT (is_test AND is_public IS TRUE))`);
    });

    /** Имена или слаги сцены в выдаче читателя: только свои, по порядку. */
    const ours = (values: Array<string | null | undefined>, field: 'name' | 'slug') => {
      const mine = new Set(all.map((r) => r[field]));
      return values.filter((v): v is string => typeof v === 'string' && mine.has(v)).sort();
    };

    it('сцена честная: тестовые карточки и правда стоят на витрине по флагу', async () => {
      const { rows } = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM partners WHERE id = ANY($1::uuid[]) AND is_test AND is_public`, [ids]);
      expect(rows[0].n).toBe(KINDS.length);
    });

    it('/api/partners: живые карточки есть, тестовых нет', async () => {
      const { GET } = await import('@/app/api/partners/route');
      const res = await GET(new NextRequest('http://localhost/api/partners?limit=100'));
      const body = await res.json() as { data: { data: Array<{ name: string }> } };
      expect(ours(body.data.data.map((x) => x.name), 'name')).toEqual(Object.values(LIVE).map((r) => r.name).sort());
    });

    it('реестр гидов и профиль гида', async () => {
      const { default: GuidesPage } = await import('@/app/guides/(list)/page');
      const html = renderToStaticMarkup(await GuidesPage());
      expect(html).toContain(LIVE.guide.name);
      expect(html).not.toContain(STAND.guide.name);
      const { publicGuideWhere } = await import('@/lib/guides/visibility');
      const seen = async (id: string) => (await pool.query(
        `SELECT 1 FROM partners p WHERE p.id = $1 AND ${publicGuideWhere('p')}`, [id])).rowCount;
      expect(await seen(LIVE.guide.id)).toBe(1);
      expect(await seen(STAND.guide.id)).toBe(0);
    });

    it('список компаний, страница компании и sitemap партнёров', async () => {
      const { queryOperators } = await import('@/lib/operators/list-query');
      const { partnerSitemapRows } = await import('@/lib/seo/partner-sitemap');
      const list = await queryOperators({ search: 'operator', page: 1, limit: 12 });
      expect(ours(list.items.map((o) => o.slug), 'slug')).toEqual([LIVE.operator.slug]);
      const { GET } = await import('@/app/api/operators/[slug]/route');
      const page = (slug: string) => GET(new NextRequest(`http://localhost/api/operators/${slug}`), { params: Promise.resolve({ slug }) });
      expect((await page(LIVE.operator.slug)).status).toBe(200);
      expect((await page(STAND.operator.slug)).status).toBe(404);
      const slugs = (await partnerSitemapRows(pool)).map((r) => r.slug);
      expect(ours(slugs, 'slug')).toEqual([LIVE.operator.slug]);
    });

    it('перевозчики: список, страница и отзывы', async () => {
      const { loadCharterCarriers, loadCarrierBySlug } = await import('@/lib/transfers/charter');
      const { findPublicCarrier } = await import('@/lib/transfers/carrier-reviews');
      expect(ours((await loadCharterCarriers()).map((c) => c.slug), 'slug')).toEqual([LIVE.carrier.slug]);
      expect(await loadCarrierBySlug(LIVE.carrier.slug)).not.toBeNull();
      expect(await loadCarrierBySlug(STAND.carrier.slug)).toBeNull();
      expect(await findPublicCarrier(LIVE.carrier.slug)).not.toBeNull();
      expect(await findPublicCarrier(STAND.carrier.slug)).toBeNull();
    });

    it('прокат: список и страница', async () => {
      const { loadRentalCompanies, loadRentalCompanyBySlug } = await import('@/lib/rental/rental');
      expect(ours((await loadRentalCompanies()).map((c) => c.slug), 'slug')).toEqual([LIVE.rental.slug]);
      expect(await loadRentalCompanyBySlug(LIVE.rental.slug)).not.toBeNull();
      expect(await loadRentalCompanyBySlug(STAND.rental.slug)).toBeNull();
    });

    it('представление v_route_marketplace само тестовый тур пропускает — сцена честная', async () => {
      const { rows } = await pool.query<{ operator_id: string }>(
        `SELECT operator_id::text FROM v_route_marketplace WHERE route_id = $1::uuid ORDER BY 1`, [routeId]);
      expect(rows.map((r) => r.operator_id)).toEqual([STAND.operator.id, LIVE.operator.id].sort());
    });

    it('карточка маршрута: тур живого оператора есть, тестового нет', async () => {
      const { loadRouteDetail } = await import('@/lib/routes/route-detail');
      type Detail = { offers?: Array<{ operator?: { name?: unknown } }> };
      const r = (await loadRouteDetail(routeId, { explain: false, countView: false })) as unknown as { data?: Detail } & Detail;
      const names = ((r.data ?? r).offers ?? []).map((o) => String(o.operator?.name));
      expect(names).toEqual([LIVE.operator.name]);
    });

    it('цена маршрута «от» в каталоге — по туру живого оператора, а не дешёвому тестовому', async () => {
      const { routeTourPriceFromSql, routeTourPriceLateralSql } = await import('@/lib/routes/route-tour-price-sql');
      const scalar = await pool.query<{ price: string | null }>(
        `SELECT ${routeTourPriceFromSql('ark')} AS price FROM agent_route_knowledge ark WHERE ark.id = $1::uuid`, [routeId]);
      expect(Number(scalar.rows[0].price)).toBe(LIVE_PRICE);
      const lateral = await pool.query<{ price_from: string | null; tours: number }>(
        `SELECT rp.price_from, rp.tours FROM agent_route_knowledge ark ${routeTourPriceLateralSql('ark', 'rp')} WHERE ark.id = $1::uuid`, [routeId]);
      expect(Number(lateral.rows[0].price_from)).toBe(LIVE_PRICE);
      expect(lateral.rows[0].tours).toBe(1);
    });

    it('маршруты на странице компании: у живой — маршрут, у тестовой — пусто', async () => {
      const { GET } = await import('@/app/api/operators/[slug]/routes/route');
      const routesOf = async (slug: string) => {
        const res = await GET(new NextRequest(`http://localhost/api/operators/${slug}/routes`), { params: Promise.resolve({ slug }) });
        expect(res.status).toBe(200);
        const body = await res.json() as { success?: boolean; data?: unknown[] };
        expect(body.success).toBe(true);
        return (body.data ?? []).length;
      };
      expect(await routesOf(LIVE.operator.slug)).toBe(1);
      expect(await routesOf(STAND.operator.slug)).toBe(0);
    });

    it('маршруты на странице компании: ближайший выезд на дате, которую открыл Ведар (1543), — без числа мест', async () => {
      const { GET } = await import('@/app/api/operators/[slug]/routes/route');
      const { VEDAR_SEATS_TAG } = await import('@/lib/tours/seats-origin');
      const slug = LIVE.operator.slug;
      const tour = (await pool.query<{ id: string }>(
        `SELECT id::text FROM operator_tours WHERE operator_id = $1::uuid AND agent_route_id = $2::uuid`, [LIVE.operator.id, routeId],
      )).rows[0]!.id;
      // Строка Ведара вставляется первой в обоих случаях: без условия на дату в
      // соединении какая-то из двух строк попала бы не к своей дате (ревью #4212).
      const put = (days: number, slots: number, origin: string | null) => pool.query(
        `INSERT INTO tour_availability (operator_tour_id, date, available_slots, is_cancelled, slots_origin)
         VALUES ($1::bigint, (NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $2::int, $3::int, FALSE, $4::text)`, [tour, days, slots, origin],
      );
      const dayOf = async (days: number) => (await pool.query<{ d: string }>(
        `SELECT ((NOW() AT TIME ZONE 'Asia/Kamchatka')::date + $1::int)::text AS d`, [days],
      )).rows[0]!.d;
      const first = async () => {
        const res = await GET(new NextRequest(`http://localhost/api/operators/${slug}/routes`), { params: Promise.resolve({ slug }) });
        const body = await res.json() as { data?: Array<{ nextDeparture: string | null; nextSlots: number | null; nextSeatsNote?: string }> };
        expect(res.status, JSON.stringify(body)).toBe(200);
        return body.data?.[0];
      };
      try {
        // (а) Ближайшая — дата Ведара, за ней дата оператора.
        await put(3, 10, 'platform_capacity');
        await put(5, 7, null);
        const marked = await first();
        expect(String(marked?.nextDeparture).slice(0, 10)).toBe(await dayOf(3));
        expect(marked).toMatchObject({ nextSlots: null, nextSeatsNote: VEDAR_SEATS_TAG });

        // (б) Ближайшая — дата оператора, дата Ведара позже.
        await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint`, [tour]);
        await put(5, 10, 'platform_capacity');
        await put(3, 7, null);
        const operatorFirst = await first();
        expect(String(operatorFirst?.nextDeparture).slice(0, 10)).toBe(await dayOf(3));
        expect(operatorFirst?.nextSlots).toBe(7);
        expect(operatorFirst?.nextSeatsNote).toBeUndefined();

        // (в) Оператор поправил число мест на дате Ведара — метку снял триггер, число вернулось.
        await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint`, [tour]);
        await put(3, 10, 'platform_capacity');
        await pool.query(`UPDATE tour_availability SET available_slots = 9 WHERE operator_tour_id = $1::bigint`, [tour]);
        const plain = await first();
        expect(plain?.nextSlots).toBe(9);
        expect(plain?.nextSeatsNote).toBeUndefined();
      } finally {
        await pool.query(`DELETE FROM tour_availability WHERE operator_tour_id = $1::bigint`, [tour]);
      }
    });

    it('sitemap: адреса живых перевозчика и прокатчика есть, тестовых нет', async () => {
      const { collectSitemapEntries } = await import('@/lib/seo/sitemap-entries');
      const urls = (await collectSitemapEntries()).map((e) => e.url);
      const has = (slug: string) => urls.some((u) => u.endsWith(`/${slug}`));
      expect(has(LIVE.carrier.slug)).toBe(true);
      expect(has(LIVE.rental.slug)).toBe(true);
      for (const r of Object.values(STAND)) expect(has(r.slug), r.slug).toBe(false);
    });
  });
});

/**
 * 1406: адреса снимков партнёров переезжают из папки сайта в хранилище
 * (владелец 08.11: «да и разберись почему грузяться не сразу в s3»).
 *
 * Миграция перебирает колонки по типу и переписывает регулярным выражением —
 * моком это не проверить. Засеянные строки несут старые адреса во всех трёх
 * формах, в которых они лежат на проде: строка (логотип, обложка тура), массив
 * (галерея тура), JSON (галерея партнёра и подписи авторов с адресом-ключом).
 * Переписано всё, что начинается с /images/<папка партнёра>/; не тронуты
 * полный адрес хранилища с /images/tours/ внутри (загрузка из кабинета),
 * оформление сайта, другая папка под tours/ и уже переписанный адрес; порядок
 * галереи сохранён; повтор ничего не меняет. Своя база — отдельно от
 * сцены выше.
 */
withPg('1406: адреса снимков партнёров — на хранилище', () => {
  const TEST_DB_1406 = 'partner_photos_paths_test';
  const MIG_1406 = readFileSync(join(process.cwd(), 'migrations/1406_partner_photos_paths_to_storage.sql'), 'utf-8');
  const PARTNER_1406 = 'd1406000-0000-4000-8000-000000000001';
  // Полный адрес хранилища с именем переехавшей папки внутри: шаблон без якоря его бы испортил.
  const S3_UPLOAD = 'https://s3.example.test/bucket/images/partners/upload.jpg';
  let pool: PgPool;

  beforeAll(async () => {
    pool = new PgPool({ connectionString: await createTestDatabase(PG_URL, TEST_DB_1406) });
    await pool.query(
      `INSERT INTO partners (id, name, category, contact, logo_image, hero_image, gallery, gallery_credits)
       VALUES ($1, 'Проверка 1406', 'operator', '{}'::jsonb,
               '/images/mestechko/mestechko-logo.png', '/images/hero/hero-light.jpeg',
               $2::jsonb, $3::jsonb)`,
      [
        PARTNER_1406,
        JSON.stringify(['/images/mestechko/a.jpg', '/images/partners/topkam/b.jpg', '/images/tours/other/c.jpg']),
        JSON.stringify({ '/images/shatun/d.jpg': 'Автор Д.', note: 'путь /images/shatun/ в тексте' }),
      ],
    );
    await pool.query(
      `INSERT INTO operator_tours (operator_id, title, tour_image, photos)
       VALUES ($1, 'Тур 1406', '/images/tours/bystraya-rafting/cover.jpg', $2::text[])`,
      [PARTNER_1406, [
        '/images/fishingkam/2025-01-09_113932-mi.png',
        S3_UPLOAD,
        '/api/images/s3/photos/laguna-expedition/x.jpg',
        '/images/zaporozhets/y.jpg',
      ]],
    );
    await pool.query(MIG_1406);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    if (PG_URL) await dropTestDatabase(PG_URL, TEST_DB_1406);
  });

  it('строка: логотип партнёра и обложка тура — на хранилище; оформление сайта на месте', async () => {
    const { rows: [p] } = await pool.query(`SELECT logo_image, hero_image FROM partners WHERE id = $1`, [PARTNER_1406]);
    expect(p.logo_image).toBe('/api/images/s3/photos/mestechko/mestechko-logo.png');
    expect(p.hero_image).toBe('/images/hero/hero-light.jpeg');
    const { rows: [t] } = await pool.query(`SELECT tour_image FROM operator_tours WHERE operator_id = $1`, [PARTNER_1406]);
    expect(t.tour_image).toBe('/api/images/s3/photos/tours/bystraya-rafting/cover.jpg');
  });

  it('массив: порядок сохранён, загрузка из кабинета и уже переписанный адрес не тронуты', async () => {
    const { rows: [t] } = await pool.query(`SELECT photos FROM operator_tours WHERE operator_id = $1`, [PARTNER_1406]);
    expect(t.photos).toEqual([
      '/api/images/s3/photos/fishingkam/2025-01-09_113932-mi.png',
      S3_UPLOAD,
      '/api/images/s3/photos/laguna-expedition/x.jpg',
      '/api/images/s3/photos/zaporozhets/y.jpg',
    ]);
  });

  it('JSON: значения и ключи с адресом — на хранилище, чужая папка tours/ и текст без адреса в начале — как были', async () => {
    const { rows: [p] } = await pool.query(`SELECT gallery, gallery_credits FROM partners WHERE id = $1`, [PARTNER_1406]);
    expect(p.gallery).toEqual([
      '/api/images/s3/photos/mestechko/a.jpg',
      '/api/images/s3/photos/partners/topkam/b.jpg',
      '/images/tours/other/c.jpg',
    ]);
    expect(p.gallery_credits).toEqual({
      '/api/images/s3/photos/shatun/d.jpg': 'Автор Д.',
      note: 'путь /images/shatun/ в тексте',
    });
  });

  it('повтор ничего не меняет', async () => {
    const before = await pool.query(
      `SELECT p.logo_image, p.gallery, p.gallery_credits, t.tour_image, t.photos
         FROM partners p JOIN operator_tours t ON t.operator_id = p.id WHERE p.id = $1`, [PARTNER_1406]);
    await pool.query(MIG_1406);
    const after = await pool.query(
      `SELECT p.logo_image, p.gallery, p.gallery_credits, t.tour_image, t.photos
         FROM partners p JOIN operator_tours t ON t.operator_id = p.id WHERE p.id = $1`, [PARTNER_1406]);
    expect(after.rows).toEqual(before.rows);
  });
});
