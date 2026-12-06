/**
 * Зимний тур «ноябрь — январь» Камчатской рыбалки (миграция 1544):
 * все кадры с людьми сняты со страницы, обложка — уже существующая
 * заглушка без фото, og:image — общая картинка Ведара. Подпись не ставится.
 *
 * Слово владельца 05.12.2026, уточнение после показа Эскиза: 142510_1
 * обложкой не ставить. 085 и 1106 не править. Номер 1543 занят черновиком #4181.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrationBody, migrationStatements } from '../helpers/migration-sql';
import { tourHeroImage } from '@/lib/tours/hero-image';
import { DEFAULT_OG_IMAGE } from '@/lib/seo/og-image';

const FILE = 'migrations/1544_fishingkam_winter_nov_jan_cover.sql';
const SQL = readFileSync(join(process.cwd(), FILE), 'utf-8');
const BODY = migrationBody(SQL);
const STATEMENTS = migrationStatements(BODY);
const PAGE = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/page.tsx'), 'utf-8');

const PARTNER = '0aaa4f05-b479-418b-9d54-2b909783dfd7';
const SLUG = 'zimnyaya-rybalka-noyabr-yanvar';
const BANNED = [
  '2025-01-27_142818_1.jpg',
  '2025-01-27_142814.jpg',
  '2025-01-27_142444.jpg',
  '2025-01-27_142510_1.jpg',
  '2025-01-27_142551.jpg',
];

const tourUpdate = STATEMENTS.find((x) => /UPDATE operator_tours/.test(x))!;

describe('миграция 1544: зимний тур Камчатской рыбалки без кадров с людьми', () => {
  it('правит только photos и tour_image этого тура партнёра, подпись не ставит', () => {
    expect(tourUpdate).toBeTruthy();
    expect(STATEMENTS.filter((x) => /\bUPDATE\b|\bINSERT\b|\bDELETE\b/.test(x))).toHaveLength(1);
    expect(BODY).not.toMatch(/\bDELETE\b/);
    expect(BODY).not.toMatch(/\bINSERT\b/);
    expect(BODY).not.toMatch(/gallery_credits/);
    expect(BODY).not.toMatch(/Камчатская рыбалка \(fishingkam\.ru\)/);
    expect(tourUpdate).toContain(`t.slug = '${SLUG}'`);
    expect(tourUpdate).toContain(`p.id::text = '${PARTNER}'`);
    expect(tourUpdate).toMatch(/t\.deleted_at IS NULL/);
    expect(tourUpdate).not.toMatch(/yanvar-mart|fevral-aprel|letnyaya-rybalka|mnogodnevnyj/);
    expect(SQL).not.toMatch(/migrations\/085|migrations\/1106/);
    expect(BODY).not.toMatch(/085_enrich|1106_fishingkam/);
  });

  it('снимает все пять кадров с людьми по имени файла; 142510_1 обложкой не ставит', () => {
    for (const name of BANNED) {
      expect(tourUpdate).toContain(`'${name}'`);
    }
    expect(tourUpdate).toMatch(/regexp_replace\(u, '\^\.\*\/', ''\) NOT IN/);
    expect(tourUpdate).toMatch(/tour_image = n\.cover/);
    expect(tourUpdate).toMatch(/ELSE NULL/);
    expect(tourUpdate).not.toMatch(/142510_1\.jpg',\s*$|tour_image = '[^']*142510_1/);
  });

  it('повтор ничего не меняет; нет партнёра или тура, либо кадр остался — WARNING', () => {
    expect(tourUpdate).toMatch(/IS DISTINCT FROM/);
    expect(BODY).toMatch(/RAISE WARNING '\[1544\]/);
    expect(BODY).toMatch(/партнёра Камчатская рыбалка/);
    expect(BODY).toMatch(/тура zimnyaya-rybalka-noyabr-yanvar у партнёра нет/);
    expect(BODY).toMatch(/кадры с людьми ещё стоят/);
  });
});

describe('нет снимка — заглушка карточки и общая og:image, без новой вёрстки', () => {
  it('tourHeroImage на пустой галерее и пустой обложке даёт null', () => {
    expect(tourHeroImage([], null)).toBeNull();
    expect(tourHeroImage(null, '')).toBeNull();
    expect(tourHeroImage(['  '], '  ')).toBeNull();
  });

  it('страница тура без героя берёт defaultOgImages, а не пустой массив', () => {
    expect(DEFAULT_OG_IMAGE).toBe('/images/og/vedar-1200x630.jpg');
    expect(PAGE).toMatch(/hero \? \[\{ url: hero \}\] : defaultOgImages\(\)/);
    expect(PAGE).not.toMatch(/hero \? \[\{ url: hero \}\] : \[\]/);
  });

  it('герой карточки без фото уже рисует заглушку MapPin, без нового дизайна', () => {
    const hero = readFileSync(join(process.cwd(), 'app/catalog/tours/[id]/_TourDetailClient.tsx'), 'utf-8');
    expect(hero).toMatch(/heroImg \?/);
    expect(hero).toMatch(/<MapPin className="w-16 h-16 text-\[var\(--text-muted\)\]" \/>/);
    expect(hero).toMatch(/background: 'var\(--bg-hover\)'/);
  });
});
