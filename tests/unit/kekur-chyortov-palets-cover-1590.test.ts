/**
 * Миграция 1590: обложка «Кекура Чёртов палец» — owner-hero, текущая обложка —
 * в галерею на следующую свободную позицию. Доводит до конца 1581 и 1588,
 * которые узнавали прежнюю обложку по хешу снимка 966 (2f5a23d2…) и на проде
 * прошли вхолостую: строка героя отдаётся по s3_url, а он не содержит этого хеша.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const SQL = readFileSync(join(ROOT, 'migrations/1590_kekur_chyortov_palets_owner_hero_cover_fix.sql'), 'utf-8');
const BODY = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const HERO = 'photos/places/kekur-chyortov-palets-owner-hero.jpg';
const PLACE = 'ef504046-2c40-438a-ad75-bb59fca5a52f';

const insertAt = BODY.indexOf('INSERT INTO place_gallery_photos');
const updateAt = BODY.indexOf('UPDATE ai_route_images');
const doAt = BODY.indexOf('DO $$');
const INSERT = BODY.slice(insertAt, updateAt);
const UPDATE = BODY.slice(updateAt, doAt);
const CHECK = BODY.slice(doAt);

describe('миграция 1590: обложка Чёртова пальца без фильтра по хешу', () => {
  it('идемпотентна по пометке и без разрушительных операций', () => {
    expect(SQL).toMatch(/^-- IDEMPOTENT$/m);
    expect(BODY).not.toMatch(/\bDELETE\b|\bDROP\b|\bTRUNCATE\b/);
    expect(BODY).toMatch(/^BEGIN;/m);
    expect(BODY).toMatch(/^COMMIT;/m);
  });

  it('номер 1590 в migrations/ один', () => {
    const same = readdirSync(join(ROOT, 'migrations')).filter((f) => f.startsWith('1590_'));
    expect(same).toEqual(['1590_kekur_chyortov_palets_owner_hero_cover_fix.sql']);
  });

  it('трогает только карточку кекура', () => {
    const ids = [...BODY.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)].map((m) => m[0]);
    expect(new Set(ids)).toEqual(new Set([PLACE]));
  });

  it('не зависит от хеша прежнего снимка 966 — причина промаха 1581 и 1588', () => {
    expect(BODY).not.toContain('2f5a23d2');
    expect(BODY).not.toMatch(/migrations\/photos/);
    expect(BODY).not.toMatch(/LIKE/);
  });

  it('находит живую запись места и строку героя по route_id из p.id и p.ark_id', () => {
    expect(BODY).toContain(`p.id::text = '${PLACE}'`);
    for (const part of [INSERT, UPDATE]) {
      expect(part).toMatch(/ai\.route_id::text IN \(p\.id::text, p\.ark_id::text\)/);
      expect(part).toMatch(/p\.ark_id IS NOT NULL/);
      expect(part).toContain(`ai.s3_key IS DISTINCT FROM '${HERO}'`);
    }
  });

  it('текущая обложка переезжает в галерею до смены обложки, на следующую свободную позицию', () => {
    expect(insertAt).toBeGreaterThanOrEqual(0);
    expect(updateAt).toBeGreaterThan(insertAt);
    expect(doAt).toBeGreaterThan(updateAt);
    expect(INSERT).toMatch(/COALESCE\(\(SELECT max\(g\.position\) FROM place_gallery_photos g WHERE g\.ark_id::text = p\.ark_id::text\), 0\) \+ 1/);
    expect(INSERT).toMatch(/ON CONFLICT \(ark_id, position\) DO NOTHING/);
    // Копируются байты, ключ и адрес: строка галереи не останется без снимка.
    for (const col of ['ai.image_data', 'ai.mime_type', 'ai.width', 'ai.height', 'ai.s3_key', 'ai.s3_url']) {
      expect(INSERT).toContain(col);
    }
  });

  it('тот же снимок не кладётся в галерею второй раз — по непустому s3_url или непустому s3_key', () => {
    expect(INSERT).toMatch(/AND NOT EXISTS \(SELECT 1 FROM place_gallery_photos g/);
    expect(INSERT).toMatch(/g\.ark_id::text = p\.ark_id::text/);
    expect(INSERT).toMatch(/NULLIF\(ai\.s3_url, ''\) IS NOT NULL AND g\.s3_url = ai\.s3_url/);
    expect(INSERT).toMatch(/NULLIF\(ai\.s3_key, ''\) IS NOT NULL AND g\.s3_key = ai\.s3_key/);
    // Пустые строки ключа и адреса не записываются в галерею как «снимок».
    expect(INSERT).toMatch(/NULLIF\(ai\.s3_key, ''\),\s*NULLIF\(ai\.s3_url, ''\)/);
  });

  it('обложка становится owner-hero, старый адрес, байты и копия карточки снимаются', () => {
    expect(UPDATE).toContain(`s3_key     = '${HERO}'`);
    expect(UPDATE).toMatch(/s3_url\s+= NULL/);
    expect(UPDATE).toMatch(/thumb_url\s+= NULL/);
    expect(UPDATE).toMatch(/image_data = NULL/);
    expect(UPDATE).toMatch(/mime_type\s+= 'image\/jpeg'/);
    expect(UPDATE).toMatch(/width\s+= 1600/);
    expect(UPDATE).toMatch(/height\s+= 900/);
    expect(UPDATE).toMatch(/model\s+= 'manual-upload'/);
    expect(UPDATE).toMatch(/author\s+= 'владелец платформы'/);
    expect(UPDATE).toMatch(/license\s+= NULL/);
    expect(UPDATE).toMatch(/license_url = NULL/);
    expect(UPDATE).toMatch(/source_url = NULL/);
    expect(UPDATE).toMatch(/created_at = NOW\(\)/);
  });

  it('повторный прогон ничего не меняет: оба шага пропускают строку, уже ставшую owner-hero', () => {
    for (const part of [INSERT, UPDATE]) {
      const where = part.slice(part.indexOf('WHERE'));
      expect(where).toContain(`ai.s3_key IS DISTINCT FROM '${HERO}'`);
    }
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

  it('исход проверяется вслух: обложка owner-hero без s3_url, в галерее не меньше 3 кадров', () => {
    expect(CHECK).toMatch(/RAISE WARNING '\[1590\] обложка/);
    expect(CHECK).toMatch(/s3_url IS NOT NULL/);
    expect(CHECK).toMatch(/RAISE WARNING '\[1590\] галерея/);
    expect(CHECK).toMatch(/v_gallery < 3/);
  });
  it('id сравниваются в тексте: places.id на проде text, а route_id и ark_id — uuid (kernel-pg: uuid = text)', () => {
    // Ни одного сравнения route_id / ark_id без приведения обеих сторон к text.
    expect(BODY).not.toMatch(/ai\.route_id IN \(/);
    expect(BODY).not.toMatch(/\broute_id IN \(v_id/);
    expect(BODY).not.toMatch(/g\.ark_id = p\.ark_id/);
    expect(CHECK).toMatch(/route_id::text IN \(v_id::text, v_ark::text\)/);
    expect(CHECK).toMatch(/ark_id::text = v_ark::text/);
    // Обратное приведение к uuid запрещено: places.id — свободный текст.
    expect(BODY).not.toMatch(/::uuid/);
  });
});
