-- 1544: зимний тур «ноябрь — январь» Камчатской рыбалки — без снимков
--        с людьми; обложка — уже существующая заглушка без фото.
--
-- ── Основание ─────────────────────────────────────────────────────────
-- Слово владельца 05.12.2026 (фотоудит zimnyaya-rybalka-noyabr-yanvar),
-- уточнение после показа Эскиза: 142510_1 обложкой не ставить (в прорези
-- маски видны глаза; портрет плохо режется на 390 и 1440). Со страницы
-- тура убрать все кадры с людьми: 142818_1, 142814, 142444 (взрослый и
-- дети), 142510_1, 142551. Обложка — нейтральная заглушка без фото,
-- которую код уже рисует, если снимка нет (герой карточки: фон
-- --bg-hover и MapPin; не выдумывать новый вид). og:image — общая
-- /images/og/vedar-1200x630.jpg (defaultOgImages). Подпись не нужна и
-- не ставится. Миграции 085 и 1106 не править.
--
-- tourHeroImage (карточка, каталог, og:image) берёт photos[1], иначе
-- tour_image. После удаления перечисленных файлов оставшиеся снимки
-- (если есть) сохраняются, tour_image — первый из них либо NULL.
-- На живой странице 05.12 в галерее были только четыре кадра с людьми
-- (142818_1, 142814, 142551, 142510_1); 142444 в текущей галерее не
-- стоял, но снимается, если есть. Чужие туры партнёра не трогаются.
--
-- Адрес сравнивается по имени файла, чтобы сработали и путь хранилища
-- (1406), и старый /images/fishingkam/….
--
-- Идемпотентна. Повтор ничего не меняет. Исход — WARNING, если партнёра
-- или тура нет, либо после правки запрещённый кадр ещё стоит.

BEGIN;

UPDATE operator_tours t
   SET photos     = n.photos,
       tour_image = n.cover,
       updated_at = NOW()
  FROM partners p,
       LATERAL (
         SELECT COALESCE(
                  ARRAY(
                    SELECT u
                      FROM unnest(COALESCE(t.photos, ARRAY[]::text[])) AS u
                     WHERE regexp_replace(u, '^.*/', '') NOT IN (
                       '2025-01-27_142818_1.jpg',
                       '2025-01-27_142814.jpg',
                       '2025-01-27_142444.jpg',
                       '2025-01-27_142510_1.jpg',
                       '2025-01-27_142551.jpg'
                     )
                  ),
                  ARRAY[]::text[]
                ) AS kept
       ) k,
       LATERAL (
         SELECT k.kept AS photos,
                CASE
                  WHEN NULLIF(btrim(k.kept[1]), '') IS NOT NULL THEN k.kept[1]
                  WHEN NULLIF(btrim(COALESCE(t.tour_image, '')), '') IS NOT NULL
                   AND regexp_replace(t.tour_image, '^.*/', '') NOT IN (
                     '2025-01-27_142818_1.jpg',
                     '2025-01-27_142814.jpg',
                     '2025-01-27_142444.jpg',
                     '2025-01-27_142510_1.jpg',
                     '2025-01-27_142551.jpg'
                   ) THEN t.tour_image
                  ELSE NULL
                END AS cover
       ) n
 WHERE t.slug = 'zimnyaya-rybalka-noyabr-yanvar'
   AND t.deleted_at IS NULL
   AND p.id::text = t.operator_id::text
   AND p.id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7'
   AND (
        t.photos IS DISTINCT FROM n.photos
     OR t.tour_image IS DISTINCT FROM n.cover
   );

DO $$
DECLARE
  v_p      int;
  v_photos text[];
  v_image  text;
  v_left   int;
BEGIN
  SELECT count(*) INTO v_p
    FROM partners
   WHERE id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7';
  IF v_p <> 1 THEN
    RAISE WARNING '[1544] партнёра Камчатская рыбалка (0aaa4f05-…) нет — кадры не сняты';
    RETURN;
  END IF;

  SELECT t.photos, t.tour_image INTO v_photos, v_image
    FROM operator_tours t
   WHERE t.slug = 'zimnyaya-rybalka-noyabr-yanvar'
     AND t.deleted_at IS NULL
     AND t.operator_id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7';
  IF NOT FOUND THEN
    RAISE WARNING '[1544] тура zimnyaya-rybalka-noyabr-yanvar у партнёра нет — кадры не сняты';
    RETURN;
  END IF;

  SELECT count(*) INTO v_left
    FROM unnest(COALESCE(v_photos, ARRAY[]::text[]) || COALESCE(ARRAY[v_image], ARRAY[]::text[])) AS u
   WHERE regexp_replace(u, '^.*/', '') IN (
     '2025-01-27_142818_1.jpg',
     '2025-01-27_142814.jpg',
     '2025-01-27_142444.jpg',
     '2025-01-27_142510_1.jpg',
     '2025-01-27_142551.jpg'
   );
  IF v_left > 0 THEN
    RAISE WARNING '[1544] после правки кадры с людьми ещё стоят: photos=%, tour_image=%', v_photos, v_image;
  END IF;
END $$;

COMMIT;
