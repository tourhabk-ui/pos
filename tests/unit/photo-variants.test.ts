/**
 * Фото не грузятся оригиналами: варианты нарезаны, подключены и не врут.
 *
 * Владелец 06.08 с телефона: «фото долго грузится, нужно адаптировать».
 * Оптимизатор Next выключен осознанно (sharp не влезает в лимит standalone на
 * Timeweb), поэтому «оптимизации по умолчанию» нет и не будет: карточки грузили
 * оригиналы 150–320 КБ, галерея тура — 1,7 МБ разом. На полевом EDGE — десятки
 * секунд. Решение — заранее нарезанные WebP-варианты (тот же приём, что у
 * бренд-графики) + манифест + хелпер, который подменяет путь ТОЛЬКО если
 * вариант существует.
 *
 * Сторож держит три вещи:
 *   1) тяжёлое фото нельзя закоммитить, не нарезав варианты (иначе оно снова
 *      поедет оригиналом и никто не заметит до жалобы с поля);
 *   2) манифест не врёт — каждый заявленный вариант существует на диске;
 *   3) поверхности, на которые указывал владелец, реально подключены.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhotoLightbox } from '@/components/shared/PhotoLightbox';
import manifest from '@/lib/images/photo-variants.json';

const ROOT = process.cwd();
const IMAGES = join(ROOT, 'public', 'images');
const MIN_BYTES = 50 * 1024; // тот же порог, что в scripts/optimize-images.mjs

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

/** Снимки в хранилище (08.11): исходник и копии лежат в media/s3/, в манифесте — адрес раздачи. */
const S3 = join(ROOT, 'media', 's3');
const S3_WEB = '/api/images/s3/';

/** Где на диске лежит файл манифеста: папка сайта или media/s3. */
function onDisk(web: string): string {
  return web.startsWith(S3_WEB) ? join(S3, web.slice(S3_WEB.length)) : join(ROOT, 'public', web);
}

const entries = manifest as Array<{ src: string; widths: number[]; tall?: true }>;
const inManifest = new Set(entries.map((e) => e.src));

describe('нарезка покрывает все тяжёлые фото', () => {
  it('каждый jpg/png тяжелее порога есть в манифесте; в хранилище — и WebP-исходник (26.12)', () => {
    const missing: string[] = [];
    // WebP, сделанный из другого файла (копия ширины, обрезка плитки), исходником не считается.
    const webpOriginalInS3 = (file: string) =>
      file.startsWith(S3) && /\.webp$/i.test(file) && !/\.(\d+|plate\d{1,3})\.webp$/i.test(file);
    for (const file of [...walk(IMAGES), ...walk(join(S3, 'photos'))]) {
      if (!/\.(jpe?g|png)$/i.test(file) && !webpOriginalInS3(file)) continue;
      if (statSync(file).size < MIN_BYTES) continue;
      const web = file.startsWith(S3)
        ? S3_WEB + file.slice(S3.length + 1).split('\\').join('/')
        : '/' + file.slice(join(ROOT, 'public').length + 1).split('\\').join('/');
      if (!inManifest.has(web)) missing.push(web);
    }
    expect(
      missing,
      `Тяжёлые фото без вариантов — прогоните \`npm run images\` и закоммитьте результат:\n${missing.join('\n')}`,
    ).toEqual([]);
  });

  it('манифест не врёт: каждый заявленный вариант существует', () => {
    const broken: string[] = [];
    for (const e of entries) {
      for (const w of e.widths) {
        const variant = e.src.replace(/\.(jpe?g|png|webp)$/i, `.${w}.webp`);
        // Имя копии обязано отличаться от исходника: иначе проверка смотрела бы на сам исходник.
        if (variant === e.src || !existsSync(onDisk(variant))) broken.push(variant);
      }
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('пометка «кадр стоймя» совпадает с самим снимком', async () => {
    const wrong = await Promise.all(entries.map(async (e) => {
      const { width = 0, height = 0, orientation = 1 } = await sharp(onDisk(e.src)).metadata();
      const [w, h] = orientation >= 5 ? [height, width] : [width, height];
      return w / h < 0.9 === (e.tall ?? false) ? null : `${e.src} ${w}×${h}`;
    }));
    expect(wrong.filter(Boolean)).toEqual([]);
    expect(entries.some((e) => e.tall)).toBe(true);
  }, 60_000); // Читает заголовки всех снимков с диска: под нагрузкой пяти секунд не хватает.

  it('варианты действительно легче оригиналов', () => {
    // Смысл всей затеи. Если нарезка вдруг станет тяжелее исходника,
    // «оптимизация» превратится в замедление — молча.
    let orig = 0, cut = 0;
    for (const e of entries) {
      const src = onDisk(e.src);
      if (!existsSync(src)) continue;
      orig += statSync(src).size;
      const w = Math.min(...e.widths);
      cut += statSync(onDisk(e.src.replace(/\.(jpe?g|png|webp)$/i, `.${w}.webp`))).size;
    }
    expect(cut).toBeLessThan(orig * 0.6);
  });
});

describe('хелпер подменяет путь только по манифесту', () => {
  const known = entries.find((e) => e.widths.includes(640) && e.widths.includes(1280));

  it('для фото из манифеста отдаёт вариант', () => {
    expect(known, 'в манифесте нет фото с обеими ширинами').toBeDefined();
    const out = photoSrc(known!.src, 640);
    expect(out).toMatch(/\.640\.webp$/);
  });

  it('1280 деградирует до 640, если широкого варианта нет', () => {
    const narrow = entries.find((e) => e.widths.length === 1 && e.widths[0] === 640);
    if (!narrow) return; // допустимо: все исходники широкие
    expect(photoSrc(narrow.src, 1280)).toMatch(/\.640\.webp$/);
  });

  it('незнакомый путь остаётся как есть — загрузки операторов и S3', () => {
    for (const src of ['/images/tours/uploaded-later.jpg', 'https://s3.twcstorage.ru/x/y.jpg']) {
      expect(photoSrc(src, 640)).toBe(src);
      expect(photoSrcSet(src)).toBeUndefined();
    }
  });

  it('пустое значение не ломает рендер', () => {
    expect(photoSrc(null, 640)).toBe('');
    expect(photoSrc(undefined, 1280)).toBe('');
  });
});

describe('поверхности с жалобы владельца подключены', () => {
  it('главная: карточка и плитки идут через photoSrc', () => {
    const src = readFileSync(join(ROOT, 'app/_home/_HomeV8Client.tsx'), 'utf-8');
    // Плитки с 13.11 рисует components/media/PlatePhoto (копия 640, запасной
    // исходник): судится рендером в tests/unit/home-plate-photo-fallback.test.tsx.
    const plate = readFileSync(join(ROOT, 'components/media/PlatePhoto.tsx'), 'utf-8');
    expect(src.match(/photoSrc\(/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
    expect(plate).toMatch(/photoSrc\(src, 640\)/);
    // Оригинал в background-image напрямую — снова та же жалоба.
    expect(src).not.toMatch(/backgroundImage: `url\('\$\{plates\[0\]\.imageUrl\}'\)`/);
    expect(src).not.toMatch(/backgroundImage: `url\('\$\{p\.imageUrl\}'\)`/);
  });

  it('карточка тура: филмстрип идёт через photoSrc', () => {
    // Герой с 14.10 — общий components/media/HeroPhoto (нарезка 1280, не шире
    // колонки): судится рендером в tests/unit/media-no-stretch.test.tsx.
    const src = readFileSync(join(ROOT, 'app/catalog/tours/[id]/_TourDetailClient.tsx'), 'utf-8');
    // Филмстрип — плитка 80–100 px: 320 по умолчанию и srcSet (аудит 02.10).
    expect(src).toMatch(/img src=\{photoSrc\(src, 320\)\} srcSet=\{photoSrcSet\(src\)\}/);
  });

  it('каталог туров идёт через photoSrc', () => {
    const src = readFileSync(join(ROOT, 'components/marketplace/MarketplaceClient.tsx'), 'utf-8');
    expect(src).toMatch(/photoSrc\(tour\.tour_image/);
  });

  it('просмотрщик показывает копию 1280, а не оригинал (владелец 30.12)', () => {
    // С 09.10 просмотрщик один на все галереи (components/shared/PhotoLightbox):
    // ему отдают адреса оригиналов, на экран идёт нарезка.
    const src = 'https://s3.twcstorage.ru/bucket/images/tours/tour_1.jpg';
    const html = decodeURIComponent(renderToStaticMarkup(createElement(PhotoLightbox, { images: [src], alt: 'Тур', startIdx: 0, onClose: () => {} })));
    expect(html).toContain('/api/images/s3/images/tours/tour_1.1280.webp');
    expect(html).not.toContain(src);
  });

  it('статика фото кэшируется — повторный визит не платит второй раз', () => {
    const cfg = readFileSync(join(ROOT, 'next.config.js'), 'utf-8');
    expect(cfg).toMatch(/source: '\/images\/:path\*'/);
    // Год и immutable (#3564): снимок под тем же именем не меняется.
    expect(cfg).toMatch(/source: '\/images\/:path\*',\s*headers: \[\s*\{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' \}/);
  });
});
