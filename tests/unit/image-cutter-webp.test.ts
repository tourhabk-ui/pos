/**
 * Станок копий берёт WebP-исходник в хранилище (слово владельца 26.12).
 *
 * Вопрос владельца 26.12: «все ли фото адаптированы». Перепись нашла снимок
 * партнёра в WebP — запасную обложку маршрутов «вулканы» и «горы», 109 КБ и
 * 1280 px: станок `scripts/optimize-images.mjs` брал только jpg и png, копий у
 * снимка не было, и карточка грузила исходник.
 *
 * Сторож исполняет сам станок на временной папке и судит файлы, которые он
 * оставил:
 *   - WebP-исходник в хранилище получает копии и строку манифеста;
 *   - копия ширины и обрезка плитки исходником не считаются;
 *   - WebP в папке сайта не режется: там оформление, подогнанное руками;
 *   - jpg режется как раньше;
 *   - два исходника с одним именем — отказ, а не копии одного поверх другого.
 * И проверяет итог на настоящих файлах: запасная обложка идёт копией.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { photoSrc, photoSrcSet } from '@/lib/images/variant';
import { CATEGORY_FALLBACK_IMAGES } from '@/lib/routes/card-image';

const REPO = process.cwd();
const SCRIPT = join(REPO, 'scripts', 'optimize-images.mjs');
const MIN_BYTES = 50 * 1024; // порог станка

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'image-cutter-'));
  roots.push(root);
  // Папку сайта станок обходит всегда — она обязана существовать.
  mkdirSync(join(root, 'public', 'images'), { recursive: true });
  return root;
}

/** Шум сжимается плохо: файл заведомо тяжелее порога станка. */
async function heavy(root: string, rel: string, width: number, format: 'webp' | 'jpeg'): Promise<void> {
  const out = join(root, rel);
  mkdirSync(dirname(out), { recursive: true });
  const img = sharp({
    create: { width, height: 600, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 60 } },
  });
  await (format === 'webp' ? img.webp({ quality: 80 }) : img.jpeg({ quality: 80 })).toFile(out);
  expect(statSync(out).size, `${rel} легче порога станка — сцена ничего не проверит`).toBeGreaterThan(MIN_BYTES);
}

function runCutter(root: string): string {
  return execFileSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function manifestOf(root: string): Array<{ src: string; widths: number[] }> {
  return JSON.parse(readFileSync(join(root, 'lib', 'images', 'photo-variants.json'), 'utf-8')) as Array<{
    src: string;
    widths: number[];
  }>;
}

describe('станок копий: WebP-исходник в хранилище', () => {
  it('режет WebP в хранилище, не трогает производные файлы и WebP папки сайта; jpg — как раньше', async () => {
    const root = tempRoot();
    await heavy(root, 'media/s3/photos/p/wide.webp', 1400, 'webp');
    await heavy(root, 'media/s3/photos/p/narrow.webp', 800, 'webp');
    await heavy(root, 'media/s3/photos/p/wide.plate50.webp', 1400, 'webp');
    await heavy(root, 'media/s3/photos/p/other.768.webp', 1400, 'webp');
    await heavy(root, 'public/images/bg/site.webp', 1400, 'webp');
    await heavy(root, 'public/images/tours/photo.jpg', 1400, 'jpeg');

    runCutter(root);

    const has = (rel: string) => existsSync(join(root, rel));
    // Исходник в хранилище: все три ширины; узкий — без 1280.
    for (const w of [320, 640, 1280]) expect(has(`media/s3/photos/p/wide.${w}.webp`), `wide.${w}`).toBe(true);
    expect(has('media/s3/photos/p/narrow.320.webp')).toBe(true);
    expect(has('media/s3/photos/p/narrow.640.webp')).toBe(true);
    expect(has('media/s3/photos/p/narrow.1280.webp')).toBe(false);
    // Копия — той ширины, что в имени, и легче исходника.
    const meta = await sharp(join(root, 'media/s3/photos/p/wide.640.webp')).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(640);
    expect(statSync(join(root, 'media/s3/photos/p/wide.640.webp')).size).toBeLessThan(
      statSync(join(root, 'media/s3/photos/p/wide.webp')).size,
    );
    // Обрезка плитки и копия ширины исходниками не стали.
    expect(has('media/s3/photos/p/wide.plate50.320.webp')).toBe(false);
    expect(has('media/s3/photos/p/other.768.320.webp')).toBe(false);
    // WebP папки сайта — оформление, копий нет.
    expect(has('public/images/bg/site.320.webp')).toBe(false);
    expect(has('public/images/bg/site.640.webp')).toBe(false);
    // jpg папки сайта режется, как и до правки.
    expect(has('public/images/tours/photo.640.webp')).toBe(true);

    const manifest = manifestOf(root);
    expect(manifest.map((e) => e.src).sort()).toEqual([
      '/api/images/s3/photos/p/narrow.webp',
      '/api/images/s3/photos/p/wide.webp',
      '/images/tours/photo.jpg',
    ]);
    expect(manifest.find((e) => e.src.endsWith('/wide.webp'))!.widths).toEqual([320, 640, 1280]);
    expect(manifest.find((e) => e.src.endsWith('/narrow.webp'))!.widths).toEqual([320, 640]);
  }, 60_000);

  it('два исходника с одним именем — отказ с именами обоих, копий и манифеста нет', async () => {
    const root = tempRoot();
    // Папку сайта станок обходит первой: этот снимок он увидел бы раньше двойников.
    await heavy(root, 'public/images/tours/early.jpg', 1400, 'jpeg');
    await heavy(root, 'media/s3/photos/p/twin.jpg', 1400, 'jpeg');
    await heavy(root, 'media/s3/photos/p/twin.webp', 1400, 'webp');

    let failure = '';
    try {
      runCutter(root);
    } catch (err) {
      failure = String((err as { stderr?: unknown }).stderr ?? err);
    }
    expect(failure).toContain('два исходника с одним именем');
    expect(failure).toContain('twin.jpg');
    expect(failure).toContain('twin.webp');
    // Манифест пишется в конце: при отказе его нет, и сайт не узнаёт о половине копий.
    expect(existsSync(join(root, 'lib', 'images', 'photo-variants.json'))).toBe(false);
    // Отказ — до первой записи: копий нет ни у двойников, ни у снимка, который станок обошёл раньше них.
    // Останься копии первого двойника на диске — после его удаления второй шёл бы с чужими пикселями.
    for (const w of [320, 640, 1280]) {
      expect(existsSync(join(root, `media/s3/photos/p/twin.${w}.webp`)), `twin.${w}`).toBe(false);
      expect(existsSync(join(root, `public/images/tours/early.${w}.webp`)), `early.${w}`).toBe(false);
    }
  }, 60_000);

  it('после отказа убрали один из двойников — оставшийся получает копии из своих пикселей', async () => {
    const root = tempRoot();
    await heavy(root, 'media/s3/photos/p/twin.jpg', 1400, 'jpeg');
    // Второй двойник — однотонный: его копию не спутать с копией шумного.
    const flat = join(root, 'media/s3/photos/p/twin.webp');
    // Однотонный кадр лёгкий — добираем вес шумом в нижней полосе, верх остаётся красным.
    const noisy = await sharp({
      create: { width: 1400, height: 300, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 60 } },
    }).png().toBuffer();
    await sharp({ create: { width: 1400, height: 600, channels: 3, background: { r: 200, g: 30, b: 30 } } })
      .composite([{ input: noisy, top: 300, left: 0 }])
      .webp({ quality: 90 })
      .toFile(flat);
    expect(statSync(flat).size).toBeGreaterThan(MIN_BYTES);

    expect(() => runCutter(root)).toThrow();
    rmSync(join(root, 'media/s3/photos/p/twin.jpg'));
    runCutter(root);

    const copy = join(root, 'media/s3/photos/p/twin.640.webp');
    expect(existsSync(copy)).toBe(true);
    // Верхняя полоса копии красная — это пиксели оставшегося WebP, а не шум удалённого jpg.
    const { data } = await sharp(copy).extract({ left: 300, top: 20, width: 8, height: 8 }).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(170);
    expect(data[1]).toBeLessThan(70);
    expect(data[2]).toBeLessThan(70);
  }, 60_000);
});

describe('запасная обложка категории идёт копией, а не исходником', () => {
  const VOLCANOES = '/api/images/s3/photos/partners/kamchatintour/volcanoes.webp';

  it('снимок «вулканы» и «горы» в WebP: хелпер отдаёт копию, файл копии лежит в хранилище', () => {
    expect(CATEGORY_FALLBACK_IMAGES.vulkani).toBe(VOLCANOES);
    expect(CATEGORY_FALLBACK_IMAGES.mountains).toBe(VOLCANOES);
    expect(photoSrc(VOLCANOES, 640)).toBe('/api/images/s3/photos/partners/kamchatintour/volcanoes.640.webp');
    expect(photoSrcSet(VOLCANOES)).toBe(
      ['volcanoes.320.webp 320w', 'volcanoes.640.webp 640w', 'volcanoes.webp.960.webp 960w', 'volcanoes.1280.webp 1280w']
        .map((copy) => `/api/images/s3/photos/partners/kamchatintour/${copy}`)
        .join(', '),
    );
    const disk = (web: string) => join(REPO, 'media', 's3', web.slice('/api/images/s3/'.length));
    const original = statSync(disk(VOLCANOES)).size;
    for (const w of [320, 640, 1280] as const) {
      const copy = disk(photoSrc(VOLCANOES, w));
      expect(existsSync(copy), copy).toBe(true);
      expect(statSync(copy).size).toBeLessThan(original);
    }
  });

  it('у каждой тяжёлой запасной обложки есть копия 640 — карточка каталога берёт её', () => {
    const disk = (web: string) => join(REPO, 'media', 's3', web.slice('/api/images/s3/'.length));
    const heavyWithoutCopy = [...new Set(Object.values(CATEGORY_FALLBACK_IMAGES))]
      .filter((src) => src.startsWith('/api/images/s3/'))
      .filter((src) => statSync(disk(src)).size >= MIN_BYTES)
      .filter((src) => !photoSrc(src, 640).endsWith('.640.webp'));
    expect(heavyWithoutCopy).toEqual([]);
  });
});
