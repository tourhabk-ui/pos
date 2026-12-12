/**
 * «Голубые озёра» (13.12.2026): обустройство тропы и подъезд в линии.
 *
 * 1. Места на участке подъезда не становятся ориентирами тропы — первым
 *    «этапом» стоял Елизовский краеведческий музей в 12 км от озёр.
 * 2. Без признака подъезда вычисление прежнее — у других маршрутов ничего
 *    не меняется.
 * 3. Блок обустройства говорит только то, что есть в источнике, со ссылкой и
 *    датой проверки, и те же строки уходят агенту (MCP fetch).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deriveStages } from '@/lib/routes/derived-stages';
import { lineOwnership, APPROACH_TAIL_KM } from '@/lib/routes/line-ownership';
import { trailFacilitiesFor, trailFacilitiesAgentLines, checkedAtWords } from '@/lib/routes/trail-facilities';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');

/** Точка записи «Голубые озёра» и музей — координаты с живой карточки 13.12. */
const ROUTE = { lat: 53.1628029, lng: 158.2102919 };
const MUSEUM = { id: 'museum', name: 'Елизовский краеведческий музей', lat: 53.189402, lng: 158.3840807, locationType: 'museum' };

/** Линия от Елизова (подъезд) до озёр: прямая на запад. */
const TRACK = Array.from({ length: 41 }, (_, i) => ({
  lat: MUSEUM.lat + (ROUTE.lat - MUSEUM.lat) * (i / 40),
  lng: MUSEUM.lng + (ROUTE.lng - MUSEUM.lng) * (i / 40),
}));
const NEAR_LAKES = { id: 'view', name: 'Вид на долину', lat: ROUTE.lat + 0.0003, lng: ROUTE.lng + 0.01, locationType: 'viewpoint' };

describe('подъезд в линии — не этапы тропы', () => {
  it('линия «Голубых озёр» судится как своя с подъездом', () => {
    const o = lineOwnership({ routePoint: ROUTE, coords: TRACK.map(t => [t.lng, t.lat]) });
    expect(o.verdict).toBe('own_with_approach');
  });

  it('музей у дороги уходит в onApproach, место у озёр остаётся ориентиром', () => {
    const r = deriveStages({
      track: TRACK,
      places: [MUSEUM, NEAR_LAKES],
      approachFrom: { ...ROUTE, beyondKm: APPROACH_TAIL_KM },
    });
    expect(r.onLine.map(s => s.placeId)).toEqual(['view']);
    expect(r.onApproach.map(s => s.placeId)).toEqual(['museum']);
    expect(r.onApproach[0].why).toMatch(/^По пути на подъезде: место в 12 км/);
    expect([...r.onLine, ...r.nearLine].some(s => s.placeId === 'museum')).toBe(false);
  });

  it('без признака подъезда вычисление прежнее', () => {
    const r = deriveStages({ track: TRACK, places: [MUSEUM, NEAR_LAKES] });
    expect(r.onLine.map(s => s.placeId)).toEqual(['museum', 'view']);
    expect(r.onApproach).toEqual([]);
  });

  it('карточка передаёт признак подъезда только при own_with_approach', () => {
    const api = read('lib/routes/route-detail.ts');
    expect(api).toMatch(/approachFrom: ownership\?\.verdict === 'own_with_approach'/);
  });
});

describe('обустройство тропы «Тайны Голубых озёр»', () => {
  const f = trailFacilitiesFor('golubye-ozyora-marshrut');

  it('есть у маршрута и только у него', () => {
    expect(f).not.toBeNull();
    expect(trailFacilitiesFor('ozero-mikizha-marshrut')).toBeNull();
    expect(trailFacilitiesFor(null)).toBeNull();
  });

  it('факты источника, источник и дата проверки', () => {
    expect(f!.sourceUrl).toBe('https://news-kamchatka.ru/society/2026/12/12/55741.html');
    expect(f!.checkedAt).toBe('2026-12-13');
    expect(checkedAtWords(f!.checkedAt)).toBe('13.12.2026');
    expect(f!.start).toContain('горы Морозной');
    const all = f!.facts.join(' ');
    expect(all).toContain('более 12 км');
    expect(all).toContain('62 информационных и навигационных объекта');
    expect(all).toContain('пять функциональных зон');
    expect(all).toContain('«Тропы Дальнего Востока»');
  });

  it('не утверждает сверх источника: ни режима, ни координат, ни сезона', () => {
    const all = [f!.start, ...f!.facts].join(' ');
    expect(all).not.toMatch(/круглосуточ|часы работы|режим|сезон|пропуск|\d{2,3}\.\d{5,}/i);
  });

  it('агенту уходят те же факты с источником и датой', () => {
    const lines = trailFacilitiesAgentLines(f);
    expect(lines[0]).toBe('Обустройство тропы «Тайны Голубых озёр». Тропа начинается у горы Морозной.');
    expect(lines).toEqual(expect.arrayContaining(f!.facts));
    expect(lines[lines.length - 1]).toContain('проверено 13.12.2026');
    expect(trailFacilitiesAgentLines(null)).toEqual([]);
    expect(read('lib/mcp/connector-tools.ts')).toContain('...trailFacilitiesAgentLines(trailFacilitiesFor(r.key))');
  });

  it('карточка показывает блок со ссылкой на источник и датой проверки', () => {
    const ui = read('app/routes/[id]/_RouteDetailClient.tsx');
    expect(ui).toContain('Обустройство тропы');
    expect(ui).toContain('href={route.trailFacilities.sourceUrl}');
    expect(ui).toContain('checkedAtWords(route.trailFacilities.checkedAt)');
  });
});

describe('ключ обустройства: slug и route_dedupe_key', () => {
  const f = trailFacilitiesFor('golubye-ozyora-marshrut');

  it('находится и по route_dedupe_key карточки external:2541', () => {
    expect(f).not.toBeNull();
    expect(trailFacilitiesFor('external:2541')).toBe(f);
    expect(trailFacilitiesFor('external:2542')).toBeNull();
  });

  it('карточка читает slug из kamchatka_routes и ищет сначала по нему, потом по route_dedupe_key', () => {
    const detail = read('lib/routes/route-detail.ts');
    expect(detail).toContain('kr.slug AS route_slug');
    expect(detail).toMatch(
      /trailFacilities: trailFacilitiesFor\(r\.route_slug as string \| null\)\s*\?\?\s*trailFacilitiesFor\(r\.route_dedupe_key as string \| null\)/,
    );
    // Как на живой карточке: slug есть — берётся он; slug пуст — остаётся route_dedupe_key.
    const pick = (slug: string | null, dedupe: string | null) =>
      trailFacilitiesFor(slug) ?? trailFacilitiesFor(dedupe);
    expect(pick('golubye-ozyora-marshrut', 'external:2541')).toBe(f);
    expect(pick(null, 'external:2541')).toBe(f);
    expect(pick('golubye-ozyora-marshrut', null)).toBe(f);
    expect(pick(null, 'ozero-mikizha-marshrut')).toBeNull();
  });
});
