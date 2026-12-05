-- 1544: обложка зимнего тура «ноябрь — январь» Камчатской рыбалки
--        без открытого лица; подпись снимков партнёра.
--
-- ── Основание ─────────────────────────────────────────────────────────
-- Слово владельца 05.12.2026 (фотоудит zimnyaya-rybalka-noyabr-yanvar):
-- обложку 2025-01-27_142818_1.jpg (открытое узнаваемое лицо) сменить на
-- 2025-01-27_142510_1.jpg; 2025-01-27_142814.jpg убрать из галереи
-- (открытое лицо); 2025-01-27_142551.jpg оставить; подпись
-- «Фото: Камчатская рыбалка (fishingkam.ru)» — новой миграцией.
-- Миграции 085 и 1106 не править.
--
-- Кадр 142510_1 на ширине 390 при object-position 50% 30% (герой тура:
-- minHeight max(380px, min(64vh, 560px))) проверен: человек в кадре,
-- лицо закрыто капюшоном и маской, открытого узнаваемого лица нет.
-- Размывать и кадрировать лицо нельзя — не делалось.
--
-- tourHeroImage (карточка, каталог, og:image) берёт photos[1], иначе
-- tour_image. Меняются оба поля, только у этого слага и только у партнёра
-- 0aaa4f05-b479-418b-9d54-2b909783dfd7 (Камчатская рыбалка).
--
-- Порядок галереи после правки: 142510_1 (обложка), затем прежние кадры
-- без 142814 — 142818_1 и 142551. 142818_1 с открытым лицом остаётся
-- вторым кадром, как было сказано: убрать только 142814.
--
-- Подпись в partners.gallery_credits — автор без префикса «Фото:»:
-- tourPhotoCaptions сам ставит «Фото: ». В карту пишем
-- «Камчатская рыбалка (fishingkam.ru)», чтобы на странице было
-- «Фото: Камчатская рыбалка (fishingkam.ru)». Ключи — текущие адреса
-- хранилища (1406). Записанная прежде подпись того же адреса остаётся.
--
-- Идемпотентна. Повтор ничего не меняет. Исход — WARNING, если партнёра
-- или тура нет, либо после правки обложка не та.

BEGIN;

UPDATE operator_tours t
   SET photos = ARRAY[
         '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg',
         '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg',
         '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg'
       ]::text[],
       tour_image = '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg',
       updated_at = NOW()
  FROM partners p
 WHERE t.slug = 'zimnyaya-rybalka-noyabr-yanvar'
   AND t.deleted_at IS NULL
   AND p.id::text = t.operator_id::text
   AND p.id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7'
   AND (
        t.photos IS DISTINCT FROM ARRAY[
          '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg',
          '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg',
          '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg'
        ]::text[]
     OR t.tour_image IS DISTINCT FROM '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg'
   );

UPDATE partners p
   SET gallery_credits = COALESCE(p.gallery_credits, '{}'::jsonb)
       || jsonb_strip_nulls(jsonb_build_object(
            '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg',
              CASE WHEN COALESCE(p.gallery_credits, '{}'::jsonb)
                        ? '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg'
                   THEN NULL ELSE 'Камчатская рыбалка (fishingkam.ru)' END,
            '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg',
              CASE WHEN COALESCE(p.gallery_credits, '{}'::jsonb)
                        ? '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg'
                   THEN NULL ELSE 'Камчатская рыбалка (fishingkam.ru)' END,
            '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg',
              CASE WHEN COALESCE(p.gallery_credits, '{}'::jsonb)
                        ? '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg'
                   THEN NULL ELSE 'Камчатская рыбалка (fishingkam.ru)' END
          )),
       updated_at = NOW()
 WHERE p.id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7'
   AND COALESCE(p.gallery_credits, '{}'::jsonb)
       || jsonb_strip_nulls(jsonb_build_object(
            '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg',
              CASE WHEN COALESCE(p.gallery_credits, '{}'::jsonb)
                        ? '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg'
                   THEN NULL ELSE 'Камчатская рыбалка (fishingkam.ru)' END,
            '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg',
              CASE WHEN COALESCE(p.gallery_credits, '{}'::jsonb)
                        ? '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg'
                   THEN NULL ELSE 'Камчатская рыбалка (fishingkam.ru)' END,
            '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg',
              CASE WHEN COALESCE(p.gallery_credits, '{}'::jsonb)
                        ? '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg'
                   THEN NULL ELSE 'Камчатская рыбалка (fishingkam.ru)' END
          ))
       IS DISTINCT FROM COALESCE(p.gallery_credits, '{}'::jsonb);

DO $$
DECLARE
  v_p      int;
  v_photos text[];
  v_image  text;
  v_credit int;
  c_cover  constant text := '/api/images/s3/photos/fishingkam/2025-01-27_142510_1.jpg';
  c_face   constant text := '/api/images/s3/photos/fishingkam/2025-01-27_142814.jpg';
  c_old    constant text := '/api/images/s3/photos/fishingkam/2025-01-27_142818_1.jpg';
  c_mask   constant text := '/api/images/s3/photos/fishingkam/2025-01-27_142551.jpg';
BEGIN
  SELECT count(*) INTO v_p
    FROM partners
   WHERE id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7';
  IF v_p <> 1 THEN
    RAISE WARNING '[1544] партнёра Камчатская рыбалка (0aaa4f05-…) нет — обложка и подпись не поставлены';
    RETURN;
  END IF;

  SELECT t.photos, t.tour_image INTO v_photos, v_image
    FROM operator_tours t
   WHERE t.slug = 'zimnyaya-rybalka-noyabr-yanvar'
     AND t.deleted_at IS NULL
     AND t.operator_id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7';
  IF NOT FOUND THEN
    RAISE WARNING '[1544] тура zimnyaya-rybalka-noyabr-yanvar у партнёра нет — обложка не поставлена';
    RETURN;
  END IF;

  IF v_photos[1] IS DISTINCT FROM c_cover
     OR v_image IS DISTINCT FROM c_cover
     OR c_face = ANY (v_photos)
     OR NOT (c_old = ANY (v_photos))
     OR NOT (c_mask = ANY (v_photos)) THEN
    RAISE WARNING '[1544] после правки обложка или галерея не те: photos=%, tour_image=%', v_photos, v_image;
  END IF;

  SELECT count(*) INTO v_credit
    FROM partners p, jsonb_each_text(COALESCE(p.gallery_credits, '{}'::jsonb)) AS c(k, v)
   WHERE p.id::text = '0aaa4f05-b479-418b-9d54-2b909783dfd7'
     AND c.k IN (c_cover, c_old, c_mask)
     AND c.v = 'Камчатская рыбалка (fishingkam.ru)';
  IF v_credit <> 3 THEN
    RAISE WARNING '[1544] подписей на трёх кадрах тура: % (нужны 3, или ключ уже был с другой подписью)', v_credit;
  END IF;
END $$;

COMMIT;
