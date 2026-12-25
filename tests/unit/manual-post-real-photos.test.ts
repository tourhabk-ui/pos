/**
 * Ручной пост в канал с настоящими фото — альбом, а не AI-обложка.
 *
 * Владелец 06.08: «мы собирались опубликовать в тг канале пост с фотографиями
 * про этот тур» — сплав по Быстрой. Механизм ручного поста существовал, но
 * умел ровно одну генерируемую AI-обложку. Для поста о реальном туре это
 * неприемлемо по той же причине, по которой AI-картинки выкинуты из
 * OpenGraph (#878): нейрокартинка на витрине реального места — обман,
 * который турист обнаружит на месте.
 *
 * Схема получила photos (2–10) — настоящие кадры оператора; при их наличии
 * пост уходит альбомом sendMediaGroup, а генерация обложки НЕ зовётся вовсе.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { photoKeyOf } from '@/lib/images/photo-key';
import { ManualChannelPostSchema, manualPostTextHash } from '@/lib/notifications/manual-channel-post';

const ROOT = process.cwd();
const SRC = readFileSync(join(ROOT, 'lib/notifications/manual-channel-post.ts'), 'utf-8');
const code = SRC.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

describe('схема ручного поста', () => {
  const base = { channel: 'travel', text: 'Т'.repeat(120) };

  it('принимает настоящие фото — от 2 до 10', () => {
    const ok = ManualChannelPostSchema.safeParse({
      ...base,
      photos: ['/images/tours/a.jpg', '/images/tours/b.jpg'],
    });
    expect(ok.success).toBe(true);
  });

  it('одно фото альбомом не считается', () => {
    // Один кадр — это sendPhoto, прежний путь; альбом из одного элемента
    // Telegram отвергает.
    const bad = ManualChannelPostSchema.safeParse({ ...base, photos: ['/images/one.jpg'] });
    expect(bad.success).toBe(false);
  });

  it('больше десяти нельзя — лимит sendMediaGroup', () => {
    const bad = ManualChannelPostSchema.safeParse({
      ...base,
      photos: Array.from({ length: 11 }, (_, i) => `/images/${i}.jpg`),
    });
    expect(bad.success).toBe(false);
  });

  it('лимит текста остаётся 1024 — caption у Telegram', () => {
    const bad = ManualChannelPostSchema.safeParse({ ...base, text: 'Т'.repeat(1025) });
    expect(bad.success).toBe(false);
  });
});

describe('публикация с фото', () => {
  it('идёт альбомом, а не одиночным фото', () => {
    // Текст — после подстановки своего канала (lib/seo/news-channel, 28.11).
    expect(code).toMatch(/tgPostMediaGroup\(channelId, urls, tgText\)/);
  });

  it('относительные пути становятся абсолютными — Telegram скачивает по URL', () => {
    expect(code).toMatch(/p\.startsWith\('\/'\) \? `\$\{SITE_URL\}\$\{p\}`/);
  });

  it('AI-обложка при настоящих фото не генерируется', () => {
    // resolveCoverImage должен жить только в else-ветке. Проверяем структурно:
    // в ветке с photos его вызова нет.
    // Основная ветка публикации — последнее вхождение условия (первое — догон MAX).
    const start = code.lastIndexOf('post.photos && post.photos.length >= 2');
    const photosBranch = code.slice(start, code.indexOf('} else {', start));
    expect(photosBranch).not.toMatch(/resolveCoverImage/);
    expect(photosBranch).toMatch(/real_photos/);
  });

  it('кросс-пост в MAX использует первый настоящий кадр, а не генерацию', () => {
    // Ветка догона MAX при tg-дубле: с фото обложка не генерируется и там.
    const dupBranch = code.slice(code.indexOf('if (!maxAlready)'), code.indexOf('return { ok: true, duplicate: true }'));
    expect(dupBranch).toMatch(/post\.photos/);
  });
});

describe('дедуп и гонка деплоя', () => {
  it('пост с фото и пост с тем же текстом — разные публикации', () => {
    // Живой случай 06.08: гонка деплоя отправила пост через старый контейнер,
    // тот отбросил photos, и в канал ушла AI-обложка. С чисто текстовым хэшем
    // альбом был бы навсегда заблокирован как «дубль» того поста.
    const text = 'Т'.repeat(120);
    expect(manualPostTextHash(text)).not.toBe(
      manualPostTextHash(text, ['/images/a.jpg', '/images/b.jpg']),
    );
  });

  it('хэш стабилен: одинаковое содержимое — одинаковый хэш', () => {
    const text = 'Т'.repeat(120);
    const photos = ['/images/a.jpg', '/images/b.jpg'];
    expect(manualPostTextHash(text, photos)).toBe(manualPostTextHash(text, photos));
  });

  it('workflow публикует только когда прод на коммите триггера', () => {
    // Проверка «эндпоинт отвечает 401» пропускала старый контейнер: формат
    // триггера и код эндпоинта едут одним коммитом, значит и гейт — по нему.
    // С #2875 гейт — общее ожидание по записи выката (scripts/wait-for-deploy.sh)
    // с sha своего коммита: version.json на проде отвечает commit=unknown.
    const yml = readFileSync(join(ROOT, '.github/workflows/channel-post.yml'), 'utf-8');
    expect(yml).toMatch(/run: bash scripts\/wait-for-deploy\.sh/);
    expect(yml).toMatch(/WANT_SHA: \$\{\{ github\.sha \}\}/);
    expect(yml).not.toMatch(/if \[ "\$CODE" = "401" \]; then READY=1/);
  });
});

describe('триггер-файл текущего поста', () => {
  const trigger = JSON.parse(
    readFileSync(join(ROOT, '.github/triggers/channel-post.json'), 'utf-8'),
  ) as { text: string; photos?: string[] };

  it('валиден по схеме', () => {
    expect(ManualChannelPostSchema.safeParse(trigger).success).toBe(true);
  });

  // Снимок сайта лежит в public/, снимок из хранилища (§4.1: снимки живут в S3) —
  // в media/s3/ и в маркере заливки: без строки маркера в хранилище его нет.
  const uploaded = new Set(
    (JSON.parse(readFileSync(join(ROOT, '.github/triggers/media-to-s3.json'), 'utf-8')) as {
      items: { file: string; key: string }[];
    }).items.map((f) => `${f.file}|${f.key}`),
  );
  const S3_ROUTE = '/api/images/s3/';

  /** Обычный файл снимка внутри папки: каталог и выход через «..» — не снимок. */
  function isImageFile(dir: string, rel: string): boolean {
    const base = join(ROOT, dir);
    const full = join(base, rel);
    if (!full.startsWith(base + sep) || !/\.(jpe?g|png|webp)$/i.test(full)) return false;
    return statSync(full, { throwIfNoEntry: false })?.isFile() ?? false;
  }

  function photoExists(p: string): boolean {
    if (!p.startsWith(S3_ROUTE)) return isImageFile('public', p);
    const key = p.slice(S3_ROUTE.length);
    // Ключ судит та же функция, что и раздача: иной адрес сайт ответит 404.
    if (photoKeyOf(key.split('/')) !== key) return false;
    const file = `media/s3/${key}`;
    return isImageFile('media/s3', key) && uploaded.has(`${file}|${key}`);
  }

  it('фото существуют в репозитории — битых ссылок в канал не уйдёт', () => {
    for (const p of trigger.photos ?? []) {
      if (!p.startsWith('/')) continue;
      expect(photoExists(p), `фото не найдено: ${p}`).toBe(true);
    }
  });

  it('снимка нет в хранилище или в папке сайта — проверка его не пропускает', () => {
    expect(photoExists('/api/images/s3/photos/vilyuchinsky/net-takogo.jpg')).toBe(false);
    expect(photoExists('/images/net-takogo.jpg')).toBe(false);
  });

  it('каталог, не снимок и выход из папки сайта — не снимок поста', () => {
    expect(photoExists('/images')).toBe(false);
    expect(photoExists('/emergency.html')).toBe(false);
    expect(photoExists('/../media/s3/photos/vilyuchinsky/vladelec-oblachnyj-poyas.jpg')).toBe(false);
    expect(photoExists('/images/hero/vulkan-osenyu.jpg')).toBe(true);
  });

  it('файл есть в маркере, но раздача его не отдаёт — не снимок поста', () => {
    for (const key of ['videos/fishingkam/clip-fish-strike.mp4', 'videos/fishingkam/clip-fish-strike.poster.jpg']) {
      expect(uploaded.has(`media/s3/${key}|${key}`), `в маркере нет ${key}`).toBe(true);
      expect(photoExists(`${S3_ROUTE}${key}`)).toBe(false);
    }
  });
});
