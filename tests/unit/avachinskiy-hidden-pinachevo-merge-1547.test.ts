/**
 * Миграция 1547 (11.12.2026, слово владельца «добро»): битая линия
 * «Вулкан Авачинский» снята с показа, дубль «Пиначево–Центральный» слит в
 * маршрут с верным описанием по образцу 1492.
 *
 * Сторож читает файлы и держит два обещания миграции:
 *  1. Авачинский снимается флагом is_visible, а не удалением и не слиянием
 *     (слитой записи нет — адрес отвечает 404, а не ведёт 308 наугад),
 *     и каждый публичный читатель маршрута этот флаг соблюдает — иначе
 *     скрытая линия останется в GPX, sitemap или MCP.
 *  2. Пиначево склеивается так же, как 1492: merged_into_id на выжившую,
 *     а 308 отдаёт app/routes/[id] через resolveMergedRoute.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const sql = read('migrations/1547_avachinskiy_track_hidden_pinachevo_merge.sql');
const code = sql.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');

const AVA = 'a6d00a8e-b2b9-4519-bf0f-d0b345902842';
const PIN_DUP = 'b5599a18-a776-4ab1-a918-c49ed9912a52';
const PIN_KEEP = '25f624cb-14df-4edd-8917-360bc844e382';

describe('1547: Авачинский снят с показа', () => {
  it('адресуется и по slug, и по uuid маршрута', () => {
    expect(code).toContain("slug = 'vulkan-avachinskiy-a6d00a8e'");
    expect(code).toContain(AVA);
  });

  it('снимается флагом is_visible = FALSE', () => {
    expect(code).toMatch(/UPDATE kamchatka_routes\s+SET is_visible = FALSE/);
  });

  it('запись не удаляется и геометрия не затирается — починка вернёт её флагом', () => {
    expect(code).not.toMatch(/DELETE\s+FROM\s+kamchatka_routes/i);
    expect(code).not.toMatch(/geometry\s*=/i);
  });

  it('Авачинский не склеивается: у скрытой записи нет merged_into_id', () => {
    const avaStep = code.slice(0, code.indexOf('UPDATE operator_tours'));
    expect(avaStep).not.toContain('merged_into_id');
  });

  it('исход называется вслух (NOTICE/WARNING)', () => {
    expect(sql).toMatch(/RAISE WARNING '\[1547\][^']*Авачинский/);
    expect(sql).toMatch(/RAISE NOTICE '\[1547\][^']*Авачинский/);
  });
});

describe('1547: каждый публичный читатель соблюдает is_visible (скрытая линия нигде не отдаётся)', () => {
  it('GPX /api/routes/[id]/export читает через VIEW с is_visible = TRUE', () => {
    expect(read('app/api/routes/[id]/export/route.ts')).toMatch(/ark\.is_visible = TRUE/);
  });

  it('карточка маршрута — только видимые', () => {
    expect(read('app/routes/[id]/page.tsx')).toMatch(/k\.is_visible = TRUE/);
    expect(read('lib/routes/route-detail.ts')).toMatch(/is_visible/);
  });

  it('offline-bundle — только видимые', () => {
    expect(read('app/api/routes/[id]/offline-bundle/route.ts')).toMatch(/is_visible = TRUE OR is_visible IS NULL/);
  });

  it('каталог и поиск маршрутов — только видимые', () => {
    expect(read('lib/routes/catalog-query.ts')).toMatch(/is_visible/);
    expect(read('app/api/routes/search/route.ts')).toMatch(/r\.is_visible = TRUE/);
    expect(read('app/api/routes/nearby/route.ts')).toMatch(/is_visible = TRUE/);
  });

  it('sitemap — только видимые и не слитые', () => {
    const sm = read('lib/seo/sitemap-entries.ts');
    expect(sm).toMatch(/kr\.is_visible = TRUE OR kr\.is_visible IS NULL/);
    expect(sm).toMatch(/kr\.merged_into_id IS NULL/);
  });

  it('MCP (поиск и карточка маршрута) — только видимые', () => {
    const mcp = read('lib/mcp/connector-tools.ts');
    const hits = mcp.match(/FROM v_kamchatka_routes_api r\s+WHERE r\.is_visible = TRUE/g) ?? [];
    expect(hits.length).toBeGreaterThanOrEqual(2);
  });

  it('публичные списки /api/kamchatka-routes и /api/agent-market/routes — только видимые', () => {
    expect(read('app/api/kamchatka-routes/route.ts')).toMatch(/is_visible = TRUE OR is_visible IS NULL/);
    expect(read('app/api/agent-market/routes/route.ts')).toMatch(/is_visible = TRUE OR is_visible IS NULL/);
  });
});

describe('1547: Пиначево — склейка по образцу 1492', () => {
  const m1492 = read('migrations/1492_geyser_valley_route_merge_kronoki.sql');

  it('слитая и выжившая названы теми адресами, что в выдаче', () => {
    expect(code).toContain("'visitkamchatka-pinachevo-centre'");
    expect(code).toContain("'marshrut-pinachevo-tsentralnyy-25f624cb'");
    expect(code).toContain(PIN_DUP);
    expect(code).toContain(PIN_KEEP);
  });

  it('слитая скрывается и получает merged_into_id (текстом, как в 1492)', () => {
    expect(m1492).toMatch(/merged_into_id = l\.id::text/);
    expect(code).toMatch(/SET is_visible = FALSE,\s+merged_into_id = l\.id::text,\s+merged_at = NOW\(\)/);
  });

  it('туры перевешиваются на выжившую, как в 1492', () => {
    expect(m1492).toMatch(/UPDATE operator_tours t\s+SET route_id = l\.id/);
    expect(code).toMatch(/UPDATE operator_tours t\s+SET route_id = l\.id/);
  });

  it('склеивать можно только в видимую и несклеенную выжившую', () => {
    expect(code).toMatch(/l\.merged_into_id IS NULL\s+AND l\.is_visible = TRUE/);
  });

  it('чужие путевые точки (Козельский, пляж) на верную карточку не переезжают', () => {
    expect(code).not.toMatch(/INSERT INTO route_waypoints/i);
  });

  it('308 с адреса слитой отдаёт карточка маршрута через resolveMergedRoute', () => {
    const page = read('app/routes/[id]/page.tsx');
    expect(page).toMatch(/resolveMergedRoute\(decodeSlug\(id\)\)/);
    expect(page).toMatch(/permanentRedirect\(`\/routes\/\$\{mergedTo\}`\)/);
    const resolver = read('lib/routes/resolve-route-ref.ts');
    expect(resolver).toMatch(/r\.merged_into_id IS NOT NULL/);
    expect(resolver).toMatch(/merged_into_id IS NULL AND is_visible = TRUE/);
  });

  it('слитая в sitemap не попадает: sitemap фильтрует merged_into_id', () => {
    expect(read('lib/seo/sitemap-entries.ts')).toMatch(/kr\.merged_into_id IS NULL/);
  });
});
