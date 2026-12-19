/**
 * Подпись под фото — автор ТОГО кадра, что на экране (04.10).
 *
 * Владелец: «"Фото: владелец платформы, Илья Оноприйчук" нужно только под
 * фотографией выводить: если фото Ильи — то и подпись его, если моя —
 * владелец платформы». Первая правка того же дня перечисляла всех авторов
 * разом; это тоже неправда о конкретном кадре.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMarker } from '../../scripts/migration-photos-to-s3';
import { photoAttributionOf, photoCreditsOf } from '@/lib/places/place-detail';
import { toWaypointPhotos } from '@/lib/routes/waypoint-photos';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const ARK = '7190e0a4-52f1-47fb-ba17-0fcb493d99df';

describe('место: автор у каждого кадра свой', () => {
  const row = {
    ark_id: ARK, photo_count: 1, photo_version: 100, photo_author: 'владелец платформы',
    gallery_urls: [`/api/images/place-gallery/${ARK}/1?v=1`, `/api/images/place-gallery/${ARK}/2?v=2`, `/api/images/place-gallery/${ARK}/3?v=3`],
    gallery_authors: ['владелец платформы', 'Илья Оноприйчук', null],
  };

  it('кадр Ильи — его имя, кадр владельца — владелец, кадр без автора — никто', () => {
    const c = photoCreditsOf(row);
    expect(c[`/api/images/route/${ARK}?v=100`]).toBe('владелец платформы');
    expect(c[`/api/images/place-gallery/${ARK}/1?v=1`]).toBe('владелец платформы');
    expect(c[`/api/images/place-gallery/${ARK}/2?v=2`]).toBe('Илья Оноприйчук');
    expect(c[`/api/images/place-gallery/${ARK}/3?v=3`]).toBeNull();
  });

  it('ключи совпадают с адресами, которыми карточка отдаёт кадры', () => {
    const src = read('lib/places/place-detail.ts');
    expect(src).toContain("`/api/images/route/${r.ark_id}${v}`");
    // У снимка партнёра (1431) автор — имя из его карточки, у остальных — записанный.
    expect(src).toMatch(/json_agg\(COALESCE\(NULLIF\(btrim\(pa\.name\), ''\), NULLIF\(btrim\(g\.author\), ''\)\) ORDER BY g\.position\)/);
    expect(src).toMatch(/'\/api\/images\/place-gallery\/' \|\| g\.ark_id[\s\S]{0,120}ORDER BY g\.position/);
  });

  it('героя подписывает только его автор, без перечня галереи', () => {
    expect(photoAttributionOf({ photo_count: 1, photo_author: 'владелец платформы', gallery_authors: ['Илья Оноприйчук'] }))
      .toEqual({ author: 'владелец платформы', license: null, licenseUrl: null, sourceUrl: null });
    expect(photoAttributionOf({ photo_count: 1 })).toBeNull();
    expect(photoAttributionOf({})).toBeNull();
  });

  it('спрятанный герой не подписывается: автора снимка, которого нет на экране, не называем (15.10)', () => {
    // Снимок партнёра без согласия (1263) спрятан родом, а автор в строке остался.
    expect(photoAttributionOf({ photo_count: 0, photo_author: 'Местечко Камчатка', photo_model: 'partner-no-consent' })).toBeNull();
    expect(photoCreditsOf({ ark_id: ARK, photo_count: 0, photo_author: 'Местечко Камчатка' })).toEqual({});
  });

  it('карточка берёт подпись по кадру на экране, а не списком', () => {
    const page = read('app/places/[id]/_PlaceDetailClient.tsx');
    expect(page).toContain('onCurrentChange={setCurrentPhoto}');
    // Подпись по кадру на экране — creditFor (поведение — place-photo-credit-rights).
    expect(page).toMatch(/creditFor\(currentPhoto, place\.photoCredits,/);
    expect(page).not.toContain('otherAuthors');
    expect(read('components/places/PlaceHero.tsx')).toContain('onCurrentChange?.(currentSrc)');
  });
});

describe('маршрут без своих кадров: фото точки пути с её автором', () => {
  it('автор и место — у каждого кадра, тем же порядком', () => {
    const w = toWaypointPhotos([
      { url: '/a', author: 'владелец платформы', place_name: 'Козельский' },
      { url: '/b', author: 'Илья Оноприйчук', place_name: 'Козельский' },
      { url: '/b', author: 'дубль', place_name: 'Козельский' },
      { url: '/c', author: null, place_name: 'Козельский' },
    ]);
    expect(w.urls).toEqual(['/a', '/b', '/c']);
    expect(w.authors).toEqual(['владелец платформы', 'Илья Оноприйчук', null]);
  });

  it('связь «рядом» кадров маршруту не даёт, генерации не показываются', () => {
    const sql = read('lib/routes/waypoint-photos.ts');
    expect(sql).toContain("= 'waypoint'");
    expect(sql).toContain("shownPhotoSql('ai.model')");
  });

  it('карточка маршрута подписывает кадр точки его автором', () => {
    const card = read('app/routes/[id]/_RouteDetailClient.tsx');
    expect(card).toContain('wpPhotos.authors[i]');
    expect(card).toContain('Фото места «${place}»');
    expect(read('lib/routes/route-detail.ts')).toContain("logQueryFailure('waypoint_photos', err, id)");
  });
});

describe('кадр Ильи на Козельском', () => {
  it('лёг в галерею с его именем, героя владельца не трогает', () => {
    const sql = read('migrations/1162_kozelsky_onopriychuk_photo.sql');
    expect(sql).toContain("'Илья Оноприйчук'");
    expect(sql).not.toMatch(/INSERT INTO ai_route_images/);
    expect(sql).toContain('WHERE place_gallery_photos.caption = EXCLUDED.caption');
  });
});

describe('второй кадр Алины Гусаковой на смотровой (1211)', () => {
  const sql = read('migrations/1211_tri_brata_view_gusakova_gallery.sql');
  const CAPTION = 'Скалы Три брата в Авачинской бухте, вид со смотровой';

  it('лёг в галерею живой смотровой с её именем; героя не трогает, лицензию не выдумывает', () => {
    expect(sql).toContain("'Алина Гусакова'");
    expect(sql).toContain("p.id::text = '60b06659-f636-43b7-8b18-0601d8744739'");
    // Герой (ai_route_images) принадлежит 1140 и ручным снимкам: здесь только галерея.
    expect(sql).not.toMatch(/INSERT INTO ai_route_images/);
    // Колонок лицензии в списке нет вовсе: разрешение на публикацию — не лицензия.
    // 13.10: снимок пишется ключом хранилища (s3_key), байты в миграции не лежат.
    expect(sql).toMatch(/INSERT INTO place_gallery_photos \(ark_id, position, image_data, mime_type, width, height, caption, author, s3_key\)/);
  });

  it('повторный прогон кадр не дублирует: ключ — подпись на этом месте; позиция — следующая свободная', () => {
    expect(sql).toContain(`g.ark_id = p.ark_id AND g.caption = '${CAPTION}'`);
    expect(sql).toMatch(/COALESCE\(\(SELECT max\(g\.position\) FROM place_gallery_photos g WHERE g\.ark_id = p\.ark_id\), 0\) \+ 1/);
    // Исход называется вслух: нет живой записи или кадр не один — предупреждение, не тишина.
    expect(sql).toContain("RAISE WARNING '[1211] живой записи");
  });

  it('снимок — ключом из маркера заливки, кадр 720x960 записан в строке, не больше 200 КБ', () => {
    // 13.10: байты вынесены в хранилище (решение владельца «перенеси в S3»).
    // Отсутствие EXIF и размер кадра были проверены, пока байты лежали в
    // репозитории; залитый объект сверен с теми же байтами по sha256.
    const photo = readMarker(process.cwd()).items.find((i) => i.migration.startsWith('1211_'));
    expect(photo, 'в маркере заливки нет снимка 1211').toBeDefined();
    expect(photo!.bytes).toBeLessThan(200 * 1024);
    expect(sql).toContain(`'${photo!.key}'`);
    expect(sql).toMatch(/720,\s*\n\s*960,/);
    expect(sql).not.toMatch(/decode\(\s*'[0-9a-f]/);
  });
});
