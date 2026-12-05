/**
 * Обложка зимнего тура «ноябрь — январь» Камчатской рыбалки (миграция 1544):
 * 142510_1 вместо 142818_1, без 142814 в галерее, 142551 остаётся,
 * подпись «Фото: Камчатская рыбалка (fishingkam.ru)» через gallery_credits.
 *
 * Слово владельца 05.12.2026. 085 и 1106 не править. Номер 1543 занят
 * черновиком #4181.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrationBody, migrationStatements } from '../helpers/migration-sql';
import { tourPhotoCaptions, tourPhotoCreditLine } from '@/lib/tours/photo-credits';

const FILE = 'migrations/1544_fishingkam_winter_nov_jan_cover.sql';
const SQL = readFileSync(join(process.cwd(), FILE), 'utf-8');
const BODY = migrationBody(SQL);
const STATEMENTS = migrationStatements(BODY);

const COVER = '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg';
const OLD_COVER = '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg';
const REMOVED = '/api/images/s3/photos/fishingkam/2025-01-27_142814.jpg';
const KEPT = '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg';
const AUTHOR = 'Камчатская рыбалка (fishingkam.ru)';
const PARTNER = '0aaa4f05-b479-418b-9d54-2b909783dfd7';
const SLUG = 'zimnyaya-rybalka-noyabr-yanvar';

const tourUpdate = STATEMENTS.find((x) => /UPDATE operator_tours/.test(x))!;
const creditUpdate = STATEMENTS.find((x) => /UPDATE partners/.test(x))!;

describe('миграция 1544: обложка зимнего тура Камчатской рыбалки без открытого лица', () => {
  it('есть UPDATE тура и UPDATE подписей партнёра — больше записей не меняет', () => {
    expect(tourUpdate).toBeTruthy();
    expect(creditUpdate).toBeTruthy();
    expect(STATEMENTS.filter((x) => /\bUPDATE\b|\bINSERT\b|\bDELETE\b/.test(x))).toHaveLength(2);
    expect(BODY).not.toMatch(/\bDELETE\b/);
    expect(BODY).not.toMatch(/\bINSERT\b/);
  });

  it('правит только zimnyaya-rybalka-noyabr-yanvar партнёра 0aaa4f05-…, 085 и 1106 не трогает', () => {
    expect(tourUpdate).toContain(`t.slug = '${SLUG}'`);
    expect(tourUpdate).toContain(`p.id::text = '${PARTNER}'`);
    expect(tourUpdate).toMatch(/t\.deleted_at IS NULL/);
    expect(tourUpdate).not.toMatch(/yanvar-mart|fevral-aprel|letnyaya-rybalka|mnogodnevnyj/);
    expect(SQL).not.toMatch(/migrations\/085|migrations\/1106/);
    expect(BODY).not.toMatch(/085_enrich|1106_fishingkam/);
  });

  it('обложка и tour_image — 142510_1; 142814 убран; 142818_1 и 142551 остаются', () => {
    expect(tourUpdate).toMatch(
      new RegExp(
        String.raw`photos = ARRAY\[\s*'${COVER.replace(/[./]/g, '\\$&')}',\s*'${OLD_COVER.replace(/[./]/g, '\\$&')}',\s*'${KEPT.replace(/[./]/g, '\\$&')}'\s*\]`,
      ),
    );
    expect(tourUpdate).toContain(`tour_image = '${COVER}'`);
    const arrayBlock = /photos = ARRAY\[([\s\S]*?)\]::text\[\]/.exec(tourUpdate)![1];
    expect(arrayBlock).not.toContain(REMOVED);
    expect(arrayBlock).toContain(OLD_COVER);
    expect(arrayBlock).toContain(KEPT);
    expect(arrayBlock.indexOf(COVER)).toBeLessThan(arrayBlock.indexOf(OLD_COVER));
  });

  it('адреса — текущие пути хранилища, не /images/fishingkam/', () => {
    expect(tourUpdate).toMatch(/\/api\/images\/s3\/photos\/fishingkam\//);
    expect(tourUpdate).not.toMatch(/'\/images\/fishingkam\//);
    expect(creditUpdate).not.toMatch(/'\/images\/fishingkam\//);
  });

  it('в gallery_credits — автор без префикса «Фото:», существующая подпись не затирается', () => {
    expect(creditUpdate).toContain(`p.id::text = '${PARTNER}'`);
    expect(creditUpdate).toContain(`'${AUTHOR}'`);
    expect(creditUpdate).not.toMatch(/'Фото: Камчатская рыбалка/);
    expect(creditUpdate).toMatch(/\? '\/api\/images\/s3\/photos\/fishingkam\//);
    expect(creditUpdate).toMatch(/jsonb_strip_nulls/);
    expect(creditUpdate).toContain(COVER);
    expect(creditUpdate).toContain(OLD_COVER);
    expect(creditUpdate).toContain(KEPT);
  });

  it('на карточке строка под снимками — ровно «Фото: Камчатская рыбалка (fishingkam.ru)»', () => {
    const photos = [COVER, OLD_COVER, KEPT];
    const credits = Object.fromEntries(photos.map((u) => [u, AUTHOR]));
    const captions = tourPhotoCaptions(photos, credits);
    expect(captions).toEqual([
      `Фото: ${AUTHOR}`,
      `Фото: ${AUTHOR}`,
      `Фото: ${AUTHOR}`,
    ]);
    expect(tourPhotoCreditLine(captions)).toBe(`Фото: ${AUTHOR}`);
    expect(tourPhotoCreditLine(captions)).not.toMatch(/Фото: Фото:/);
  });

  it('повтор ничего не меняет; нет партнёра или тура — WARNING', () => {
    expect(tourUpdate).toMatch(/IS DISTINCT FROM/);
    expect(creditUpdate).toMatch(/IS DISTINCT FROM/);
    expect(BODY).toMatch(/RAISE WARNING '\[1544\]/);
    expect(BODY).toMatch(/партнёра Камчатская рыбалка/);
    expect(BODY).toMatch(/тура zimnyaya-rybalka-noyabr-yanvar у партнёра нет/);
  });
});
