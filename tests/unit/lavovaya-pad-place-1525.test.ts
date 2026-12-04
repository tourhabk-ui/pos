/**
 * Место «Лавовая падь» (миграция 1525, 01.12): снимки Алины Гусаковой и
 * описание по двум источникам.
 *
 * Держится связка, а не текст:
 *   ключ хранилища в миграции → строка маркера media-to-s3 → файл в
 *   media/s3 того размера, что записан в строке, без EXIF (координаты
 *   съёмки и модель телефона не уезжают в хранилище);
 *   координата места → пункт 2.3 паспорта маршрута Минтуризма;
 *   журнал происхождения → число фактов равно их списку, у каждого факта
 *   назван источник.
 *
 * Залит ли объект в хранилище, этот тест не знает: заливку на main
 * (PR #3991, прогон 31) проверяет её собственный журнал — чтение обратно.
 *
 * Поведение миграции на настоящем PostgreSQL (маршрут переезжает на
 * суффикс, место берёт имя; суффикс занят — место без адреса; тёзка уже
 * есть — ничего не заводится; у маршрута одна точка пути — связи нет;
 * повтор ничего не меняет) проверено перед PR сценариями на копии схемы —
 * см. описание PR.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { jpegSize } from '../helpers/jpeg-size';

const ROOT = process.cwd();
const SQL = readFileSync(join(ROOT, 'migrations/1525_lavovaya_pad_place.sql'), 'utf-8');
const BODY = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

interface Shot { key: string; width: number; height: number }

const HERO: Shot[] = [...BODY.matchAll(
  /'manual-upload',\s+(\d+),\s+(\d+),\s+'Алина Гусакова',\s+'(photos\/[^']+)'/g,
)].map((m) => ({ width: Number(m[1]), height: Number(m[2]), key: m[3] }));

const GALLERY: Shot[] = [...BODY.matchAll(
  /\(\d, (\d+), (\d+), '[^']+',\s+'(photos\/[^']+)'\)/g,
)].map((m) => ({ width: Number(m[1]), height: Number(m[2]), key: m[3] }));

const MARKER = JSON.parse(readFileSync(join(ROOT, '.github/triggers/media-to-s3.json'), 'utf-8')) as {
  run: number; items: Array<{ file: string; key: string }>;
};

/** Градусы, минуты, секунды → десятичные градусы. */
const dms = (d: number, m: number, s: number): number => d + m / 60 + s / 3600;

describe('миграция 1525: «Лавовая падь»', () => {
  it('герой и два кадра галереи, все — из папки lavovaya-pad', () => {
    expect(HERO).toHaveLength(1);
    expect(GALLERY).toHaveLength(2);
    for (const s of [...HERO, ...GALLERY]) expect(s.key).toMatch(/^photos\/lavovaya-pad\/gusakova-[a-z-]+\.jpg$/);
  });

  it('каждый ключ есть в маркере заливки media-to-s3, и размер файла — тот, что записан в строке', () => {
    expect(MARKER.run).toBeGreaterThanOrEqual(31);
    for (const s of [...HERO, ...GALLERY]) {
      const item = MARKER.items.find((i) => i.key === s.key);
      expect(item, `${s.key}: нет строки маркера`).toBeDefined();
      expect(existsSync(join(ROOT, item!.file)), `${s.key}: нет файла`).toBe(true);
      expect(jpegSize(readFileSync(join(ROOT, item!.file))), s.key).toEqual({ width: s.width, height: s.height });
    }
  });

  it('в файлах нет EXIF: место съёмки и телефон автора в хранилище не уезжают', () => {
    for (const s of [...HERO, ...GALLERY]) {
      const item = MARKER.items.find((i) => i.key === s.key)!;
      const buf = readFileSync(join(ROOT, item.file));
      expect(buf.includes(Buffer.from('Exif\0\0', 'binary')), s.key).toBe(false);
    }
  });

  it('герой — горизонтальный кадр: обрезка, убравшая машину с номером, записана честным размером', () => {
    const [hero] = HERO;
    expect(hero.width).toBeGreaterThan(hero.height);
  });

  it('координата — точка «Лавовая падь» паспорта маршрута (п. 2.3: 53°13\'13"N 158°48\'47"E)', () => {
    const m = BODY.match(/'ccb77c72-7826-4e03-b46d-67736933fe52',\s+([\d.]+), ([\d.]+),/);
    expect(m).not.toBeNull();
    expect(Math.abs(Number(m![1]) - dms(53, 13, 13))).toBeLessThan(1e-5);
    expect(Math.abs(Number(m![2]) - dms(158, 48, 47))).toBeLessThan(1e-5);
  });

  it('у кадров автор без выдуманной лицензии и без партнёра', () => {
    expect(BODY).toMatch(/s\.caption, 'Алина Гусакова', NULL::text, NULL::text, NULL::text,\s+s\.s3_key, NULL/);
    expect(BODY).toMatch(/license\s+= NULL,/);
  });

  it('журнал происхождения: фактов столько, сколько в списке, и у каждого назван источник', () => {
    const m = BODY.match(/'owner-decision',\s+'(\[[\s\S]*?\])'::jsonb,\s+(\d+),/);
    expect(m).not.toBeNull();
    const facts = JSON.parse(m![1]) as string[];
    expect(facts).toHaveLength(Number(m![2]));
    for (const f of facts) expect(f, f).toMatch(/\((?:там же|.*https?:\/\/[^\s)]+)\)$/);
  });

  it('неправда из присланных текстов в описание не попала (запрет)', () => {
    const desc = BODY.match(/SET description = '([\s\S]*?)',\s+updated_at/)![1];
    expect(desc).not.toMatch(/1935/);
    expect(desc).not.toMatch(/поле застывшей лавы/i);
    expect(desc).not.toMatch(/снегоход/i);
    // Длина — словами паспорта: 18 км до пади и 36 км туда и обратно, а не «маршрут длиной 18 км».
    expect(desc).toMatch(/18 км до пади, 36 км туда и обратно/);
    expect(desc).toMatch(/Источники:/);
  });
});
