#!/usr/bin/env node
/**
 * Нарезка WebP-вариантов для контентных фото.
 *
 * Владелец 06.08 с телефона: «фото долго грузится, нужно адаптировать».
 * Причина измерена: оптимизатор Next отключён осознанно (images.unoptimized —
 * sharp не влезает в лимит standalone на Timeweb), поэтому карточки грузят
 * ОРИГИНАЛЫ — 150–320 КБ на фото 1280px, галерея тура тянет 1,7 МБ разом.
 * На полевом EDGE это десятки секунд.
 *
 * Решение — то же, что уже сделано руками для бренд-графики (bear-64/128/192,
 * portrait-96/192/384): варианты нарезаются ЗАРАНЕЕ и коммитятся в git, а
 * компоненты подключают их через lib/images/variant.ts. Этот скрипт — станок,
 * который делает для контентных фото то, что для бренда сделано вручную.
 *
 * Для каждого jpg/jpeg/png тяжелее MIN_BYTES:
 *   <имя>.640.webp  — карточки, плитки, филмстрип
 *   <имя>.1280.webp — hero карточки тура (если исходник не уже)
 * Оригинал остаётся: лайтбокс и старые ссылки живут как жили.
 *
 * WebP-исходник (слово владельца 26.12) режется так же, но только в хранилище
 * (media/s3/photos): там лежат снимки, которые показывают карточки. Перепись
 * 26.12 нашла снимок партнёра 1280 px в WebP — запасную обложку маршрутов
 * «вулканы» и «горы»: станок его не видел, и карточка грузила 109 КБ там, где
 * хватает 23. В папке сайта WebP — оформление, уже подогнанное по размеру
 * руками (фоны страницы погоды, бренд, иконки меню); его зовёт CSS, а не
 * хелпер, и копии там были бы мёртвым грузом в образе.
 *
 * Манифест lib/images/photo-variants.json — список путей, у которых варианты
 * ЕСТЬ. Хелпер подменяет путь только по манифесту, поэтому 404 невозможен:
 * фото, загруженное оператором в рантайме (S3 или /tmp), в манифест не попадёт
 * и поедет оригиналом.
 *
 * Два входа: public/images (оформление сайта) и media/s3/photos (снимки в
 * хранилище, с 08.11 — и снимки партнёров). Копии второго входа заливаются
 * маркером media-to-s3 вместе с исходником; сторож
 * tests/unit/media-to-s3.test.ts не пропустит копию без строки маркера.
 *
 * sharp — devDependency: скрипт гоняется на машине разработчика и в CI-тесте
 * покрытия, в прод-бандл sharp не попадает (standalone трассирует только
 * прод-импорты).
 *
 * Идемпотентен: пересоздаёт вариант только если исходник новее.
 */

import { readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const IMAGES_DIR = path.join(ROOT, 'public', 'images');
/**
 * Снимки, лежащие в хранилище (08.11, переезд снимков партнёров из папки
 * сайта): копии нарезаются рядом с исходником в media/s3/photos и уходят в
 * бакет тем же маркером media-to-s3, а в манифест попадают адресом раздачи
 * /api/images/s3/photos/… Пока станок знал одну папку сайта, у снимка в
 * хранилище копий не было, и снимки партнёров клали в public/images.
 */
const S3_DIR = path.join(ROOT, 'media', 's3');
const S3_PHOTOS_DIR = path.join(S3_DIR, 'photos');
const MANIFEST = path.join(ROOT, 'lib', 'images', 'photo-variants.json');

/** Легче этого — не трогаем: иконки и плейсхолдеры и так быстрые. */
const MIN_BYTES = 50 * 1024;
// 320 — для плиток 80–100 px (филмстрип тура, миниатюры): 640 туда шёл
// в 7 раз больше нужного (аудит 02.10).
const WIDTHS = [320, 640, 1280];
const QUALITY = { 320: 70, 640: 72, 768: 73, 1280: 74 };

/**
 * Фото-элементы LCP: кроме 320/640 — WebP в родную ширину исходника, когда
 * он уже 1280 и потому варианта 1280 не получает. Прогон 9 переписи (14.10):
 * герой главной 1024 px шёл JPEG-ом 165 КБ — телефону с DPR 1,75 (412 × 1,75 ≈
 * 720 px) варианта 640 мало, а следующего не было, и LCP грузился 2 с. Только
 * по списку: родная ширина у всех 150 таких исходников — это сотни файлов и
 * другая цена картинки на десятке поверхностей, отдельное решение.
 *
 * 23.11: между 640 и 1024 добавлена ширина 768 — как раз под 721 px
 * (412 × 1,75). Без неё телефон брал 1024 (84 КБ) вместо ~46 КБ.
 *
 * 24.12: герой главной — настоящие снимки (слово владельца «заменим фото на
 * главной, там рисованная картинка»). `vulkan-osenyu` — копия
 * marketplace/hero-marketplace.jpg в 1024 px: у исходника вариант 1280 весит
 * 254 КБ, и телефон с DPR 3 брал бы его. У `sunset-clouds` вариант 1280 лёгкий
 * (27 КБ), ему добавляется только 768.
 */
const NATIVE_WIDTH_FOR = new Set([
  '/images/hero/hero-light.jpeg', '/images/hero/hero-dark.jpeg',
  '/images/hero/vulkan-osenyu.jpg', '/images/gallery/sunset-clouds.jpg',
  '/images/hero/vulkan-kronotskij.jpg', '/images/hero/vulkan-kronotskij-portret.jpg',
]);
/**
 * Широкий кадр первого экрана главной (01.01): кроме 1280 — и родные 1920.
 * Он растянут на всю ширину окна, и 1280 на мониторе снова был бы мягким.
 */
const WIDE_NATIVE_FOR = new Set(['/images/hero/vulkan-kronotskij.jpg']);
const HERO_MID_WIDTH = 768;
/**
 * Качество под отдельный снимок: на `vulkan-osenyu` много мелкой фактуры
 * (камни, трава), при 74 он в полтора раза тяжелее прежнего героя. Поверх него
 * лежит затемнение, потери не видны.
 */
const QUALITY_FOR = {
  '/images/hero/vulkan-osenyu.jpg': 52,
  '/images/hero/vulkan-kronotskij.jpg': 52,
  '/images/hero/vulkan-kronotskij-portret.jpg': 52,
};

/** Наши же сгенерированные варианты — не входы. */
const VARIANT_RE = /\.(320|640|1280)\.webp$/;
const SOURCE_RE = /\.(jpe?g|png)$/i;
/**
 * WebP, сделанный из другого файла: копия любой ширины (`.768.webp`,
 * `.1024.webp`) и обрезка под плитку главной (`.plate55.webp`,
 * scripts/plate-crops.ts). Исходником такой файл не бывает.
 */
const DERIVED_WEBP_RE = /\.(\d+|plate\d{1,3})\.webp$/i;
/** Расширение исходника, которое в имени копии заменяется на `.<ширина>.webp`. */
const SOURCE_EXT_RE = /\.(jpe?g|png|webp)$/i;

/** WebP-исходник берётся только из хранилища — причина в шапке файла. */
function isSource(file) {
  if (SOURCE_RE.test(file)) return true;
  return /\.webp$/i.test(file)
    && !DERIVED_WEBP_RE.test(file)
    && file.startsWith(S3_PHOTOS_DIR + path.sep);
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

function webPath(abs) {
  if (abs.startsWith(S3_DIR + path.sep)) {
    return '/api/images/s3/' + path.relative(S3_DIR, abs).split(path.sep).join('/');
  }
  return '/' + path.relative(path.join(ROOT, 'public'), abs).split(path.sep).join('/');
}

async function* sources() {
  yield* walk(IMAGES_DIR);
  if (existsSync(S3_PHOTOS_DIR)) yield* walk(S3_PHOTOS_DIR);
}

const manifest = [];
/** Кадр стоймя: ширина меньше 0,9 высоты, с учётом поворота из EXIF. */
const isTall = ({ width = 0, height = 0, orientation = 1 }) => {
  const [w, h] = orientation >= 5 ? [height, width] : [width, height];
  return h > 0 && w / h < 0.9;
};
let made = 0, kept = 0, skipped = 0;

/**
 * Сначала список исходников, потом нарезка. Двойник — `a.jpg` и `a.webp`
 * рядом: их копии легли бы в один `a.640.webp`. Отказ идёт ДО первой записи:
 * если бы он срабатывал посреди обхода, копии первого из двух уже лежали бы на
 * диске, и после удаления этого первого станок принял бы их за копии второго
 * (он пересоздаёт копию, только когда исходник новее) — снимок шёл бы с
 * чужими пикселями.
 */
const queue = [];
const takenBy = new Map();
for await (const file of sources()) {
  if (VARIANT_RE.test(file) || !isSource(file)) continue;
  const st = await stat(file);
  if (st.size < MIN_BYTES) { skipped++; continue; }
  const stem = file.replace(SOURCE_EXT_RE, '');
  const twin = takenBy.get(stem);
  if (twin) {
    throw new Error(
      `[images] два исходника с одним именем: ${path.relative(ROOT, twin)} и ${path.relative(ROOT, file)} — `
      + 'их копии легли бы в один файл. Переименуйте один из них. Ни одна копия не записана.',
    );
  }
  takenBy.set(stem, file);
  queue.push({ file, st });
}

for (const { file, st } of queue) {
  const meta = await sharp(file).metadata();
  const entry = { src: webPath(file), widths: [] };
  const quality = (w) => QUALITY_FOR[entry.src] ?? QUALITY[w];

  for (const w of WIDTHS) {
    // Уже вариант — не растягиваем исходник до 1280, если он 800px.
    if (w > 640 && (meta.width ?? 0) < w * 0.9) continue;
    const out = file.replace(SOURCE_EXT_RE, `.${w}.webp`);
    entry.widths.push(w);
    if (existsSync(out) && statSync(out).mtimeMs >= st.mtimeMs) { kept++; continue; }
    await sharp(file)
      .rotate() // уважить EXIF-ориентацию телефонов операторов
      .resize({ width: w, withoutEnlargement: true })
      .webp({ quality: quality(w) })
      .toFile(out);
    made++;
  }

  const native = meta.width ?? 0;
  if (NATIVE_WIDTH_FOR.has(entry.src) && native > 640) {
    if (native > HERO_MID_WIDTH && !entry.widths.includes(HERO_MID_WIDTH)) {
      const mid = file.replace(SOURCE_EXT_RE, `.${HERO_MID_WIDTH}.webp`);
      entry.widths.push(HERO_MID_WIDTH);
      if (existsSync(mid) && statSync(mid).mtimeMs >= st.mtimeMs) kept++;
      else {
        await sharp(file)
          .rotate()
          .resize({ width: HERO_MID_WIDTH, withoutEnlargement: true })
          .webp({ quality: quality(HERO_MID_WIDTH) })
          .toFile(mid);
        made++;
      }
    }
    if (!entry.widths.includes(1280) || WIDE_NATIVE_FOR.has(entry.src)) {
      const out = file.replace(SOURCE_EXT_RE, `.${native}.webp`);
      entry.widths.push(native);
      if (existsSync(out) && statSync(out).mtimeMs >= st.mtimeMs) kept++;
      else {
        await sharp(file).rotate().webp({ quality: quality(1280) }).toFile(out);
        made++;
      }
    }
    entry.widths.sort((a, b) => a - b);
  }

  if (isTall(meta)) entry.tall = true;
  if (entry.widths.length > 0) manifest.push(entry);
}

manifest.sort((a, b) => a.src.localeCompare(b.src));
await mkdir(path.dirname(MANIFEST), { recursive: true });
await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');

console.log(`[images] вариантов создано: ${made}, актуальны: ${kept}, лёгких пропущено: ${skipped}`);
console.log(`[images] в манифесте: ${manifest.length} фото`);
