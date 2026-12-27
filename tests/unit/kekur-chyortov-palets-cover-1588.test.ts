/**
 * Миграция 1588: обложка «Кекура Чёртов палец» — owner-hero, прежняя обложка
 * 966 — в галерею. Доводит до конца 1581, которая узнавала прежнюю обложку
 * только по s3_key, а на проде снимок лежит под адресом s3_url.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const SQL = readFileSync(join(ROOT, 'migrations/1588_kekur_chyortov_palets_owner_hero_cover.sql'), 'utf-8');
const BODY = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const OLD = 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg';
const HERO = 'photos/places/kekur-chyortov-palets-owner-hero.jpg';
const PLACE = 'ef504046-2c40-438a-ad75-bb59fca5a52f';

const insertAt = BODY.indexOf('INSERT INTO place_gallery_photos');
const updateAt = BODY.indexOf('UPDATE ai_route_images');
const INSERT = BODY.slice(insertAt, updateAt);
const UPDATE = BODY.slice(updateAt, BODY.indexOf('DO $$'));

describe('миграция 1588: обложка Чёртова пальца', () => {
  it('идемпотентна по пометке и без разрушительных операций', () => {
    expect(SQL).toMatch(/^-- IDEMPOTENT$/m);
    expect(BODY).not.toMatch(/\bDELETE\b|\bDROP\b|\bTRUNCATE\b/);
    expect(BODY).toMatch(/^BEGIN;/m);
    expect(BODY).toMatch(/^COMMIT;/m);
  });

  it('трогает только карточку кекура', () => {
    const ids = [...BODY.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map((m) => m[0]);
    expect(new Set(ids)).toEqual(new Set([PLACE]));
  });

  it('прежняя обложка узнаётся и по s3_key, и по адресу s3_url — причина промаха 1581', () => {
    const m1581 = readFileSync(join(ROOT, 'migrations/1581_kekur_chyortov_palets_owner_photos.sql'), 'utf-8');
    expect(m1581).not.toMatch(/ai\.s3_url LIKE/);
    for (const part of [INSERT, UPDATE]) {
      expect(part).toContain(`ai.s3_key = '${OLD}'`);
      expect(part).toContain(`ai.s3_url LIKE '%/${OLD}'`);
    }
  });

  it('прежняя обложка переезжает в галерею до смены обложки и не дублируется', () => {
    expect(insertAt).toBeGreaterThanOrEqual(0);
    expect(updateAt).toBeGreaterThan(insertAt);
    expect(INSERT).toMatch(/COALESCE\(\(SELECT max\(g\.position\) FROM place_gallery_photos g WHERE g\.ark_id = p\.ark_id\), 0\) \+ 1/);
    expect(INSERT).toMatch(/AND NOT EXISTS \(SELECT 1 FROM place_gallery_photos g/);
    expect(INSERT).toContain(`g\.s3_key = '${OLD}'`);
    expect(INSERT).toContain(`g\.s3_url LIKE '%/${OLD}'`);
    expect(INSERT).toMatch(/ON CONFLICT \(ark_id, position\) DO NOTHING/);
    // Копируются и ключ, и адрес, и байты: строка галереи не останется без снимка.
    expect(INSERT).toMatch(/ai\.image_data/);
    expect(INSERT).toMatch(/ai\.s3_url/);
    expect(INSERT).toContain(`COALESCE(ai.s3_key, '${OLD}')`);
  });

  it('обложка становится owner-hero, старый адрес и копия карточки снимаются', () => {
    expect(UPDATE).toContain(`s3_key     = '${HERO}'`);
    expect(UPDATE).toMatch(/s3_url\s+= NULL/);
    expect(UPDATE).toMatch(/thumb_url\s+= NULL/);
    expect(UPDATE).toMatch(/image_data = NULL/);
    expect(UPDATE).toMatch(/width\s+= 1600/);
    expect(UPDATE).toMatch(/height\s+= 900/);
    expect(UPDATE).toMatch(/created_at = NOW\(\)/);
  });

  it('повторный прогон обложку owner-hero не трогает: условие ловит только прежний снимок 966', () => {
    expect(UPDATE).not.toContain(HERO + "'\n        OR ai.s3_key = '" + HERO);
    const where = UPDATE.slice(UPDATE.indexOf('WHERE'));
    expect(where).not.toContain(HERO);
  });

  it('кадры owner-shore и owner-closeup не переписываются', () => {
    expect(BODY).not.toMatch(/UPDATE place_gallery_photos/);
    expect(BODY).not.toContain('owner-shore');
    expect(BODY).not.toContain('owner-closeup');
  });

  it('новый кадр обложки лежит в репозитории и залит media-to-s3', () => {
    const jpg = readFileSync(join(ROOT, 'media/s3/photos/places/kekur-chyortov-palets-owner-hero.jpg'));
    expect(jpg.length).toBeGreaterThan(1000);
    const manifest = readFileSync(join(ROOT, '.github/triggers/media-to-s3.json'), 'utf-8');
    expect(manifest).toContain(HERO);
  });

  it('исход проверяется вслух', () => {
    expect(BODY).toMatch(/RAISE WARNING '\[1588\] обложка/);
    expect(BODY).toMatch(/RAISE WARNING '\[1588\] прежняя обложка/);
  });
});
