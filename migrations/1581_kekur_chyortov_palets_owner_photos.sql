-- 1581: Кекур «Чёртов палец» — три новых снимка владельца: обложка и два кадра галереи
-- Created: 2026-12-25
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- Владелец 25.12 прислал три своих живых снимка кекура «Чёртов палец»
-- (бухта Большая Лагерная) и сказал: «делаем, только фото нужно в s3».
-- Оригиналы вертикальные (3024×4032, EXIF-поворот 6); Эскиз подготовил из них
-- горизонтальные кропы: обложка 1600×900 (общий план бухты, кекур в воде) и
-- два кадра 1600×1200 (берег, чёрный песок и скала; крупный план скалы).
--
-- Объекты залиты media-to-s3 (прогон 35) с ветки этого PR и прочитаны обратно.
-- JPEG — кропы Эскиза без перекодирования, метаданных в них нет.
--
-- ── Что ставится ──────────────────────────────────────────────────────────
--
--   обложка  photos/places/kekur-chyortov-palets-owner-hero.jpg      1600×900
--   галерея  photos/places/kekur-chyortov-palets-owner-shore.jpg     1600×1200
--   галерея  photos/places/kekur-chyortov-palets-owner-closeup.jpg   1600×1200
--
-- Прежняя обложка — снимок владельца из 966 (горизонтальный, migrations/photos/
-- 2f5a23d2…jpg) — не выбрасывается: она переезжает в галерею следом за двумя
-- новыми кадрами. Автор всех кадров — «владелец платформы», как у 966.
--
-- Обложка меняется, только если сейчас там снимок 966 или уже новый кадр
-- (повтор). Если обложку успели заменить чем-то другим, она не трогается, и
-- это называется вслух. Копия для карточек (thumb_url, 1138) снимается:
-- её заново сделает /api/cron/hero-web-variant.
--
-- IDEMPOTENT

BEGIN;

-- ── 1. Прежняя обложка владельца — в галерею, пока она ещё обложка ─────────
INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height,
                                  caption, author, s3_key)
SELECT p.ark_id,
       COALESCE((SELECT max(g.position) FROM place_gallery_photos g WHERE g.ark_id = p.ark_id), 0) + 3,
       NULL::bytea, 'image/jpeg', ai.width, ai.height,
       'Кекур Чёртов палец у берега бухты Большая Лагерная',
       'владелец платформы',
       ai.s3_key
  FROM places p
  JOIN ai_route_images ai ON ai.route_id = p.ark_id
 WHERE p.id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f'
   AND p.ark_id IS NOT NULL
   AND ai.s3_key = 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'
   AND NOT EXISTS (SELECT 1 FROM place_gallery_photos g
                    WHERE g.ark_id = p.ark_id AND g.s3_key = ai.s3_key)
ON CONFLICT (ark_id, position) DO NOTHING;

-- ── 2. Новая обложка ──────────────────────────────────────────────────────
UPDATE ai_route_images ai
   SET image_data = NULL,
       s3_url     = NULL,
       s3_key     = 'photos/places/kekur-chyortov-palets-owner-hero.jpg',
       thumb_url  = NULL,
       mime_type  = 'image/jpeg',
       prompt     = 'снимок владельца: кекур Чёртов палец в бухте Большая Лагерная, общий план (миграция 1581)',
       model      = 'manual-upload',
       width      = 1600,
       height     = 900,
       author     = 'владелец платформы',
       license    = NULL,
       license_url = NULL,
       source_url = NULL,
       created_at = NOW()
  FROM places p
 WHERE p.id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f'
   AND ai.route_id = p.ark_id
   AND ai.s3_key = 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg';

INSERT INTO ai_route_images (route_id, image_data, mime_type, prompt, model, width, height, author, s3_key)
SELECT p.ark_id,
       NULL::bytea,
       'image/jpeg',
       'снимок владельца: кекур Чёртов палец в бухте Большая Лагерная, общий план (миграция 1581)',
       'manual-upload',
       1600,
       900,
       'владелец платформы',
       'photos/places/kekur-chyortov-palets-owner-hero.jpg'
  FROM places p
 WHERE p.id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f'
   AND p.ark_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM ai_route_images ai WHERE ai.route_id = p.ark_id)
 LIMIT 1;

-- ── 3. Галерея: берег и крупный план ───────────────────────────────────────
WITH shots(ord, width, height, caption, s3_key) AS (VALUES
  (1, 1600, 1200, 'Кекур Чёртов палец с берега: чёрный песок и отражение в воде',
   'photos/places/kekur-chyortov-palets-owner-shore.jpg'),
  (2, 1600, 1200, 'Кекур Чёртов палец крупным планом',
   'photos/places/kekur-chyortov-palets-owner-closeup.jpg')
)
INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height,
                                  caption, author, s3_key)
SELECT p.ark_id,
       COALESCE((SELECT max(g.position) FROM place_gallery_photos g
                  WHERE g.ark_id = p.ark_id
                    AND g.s3_key IS DISTINCT FROM 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'), 0) + s.ord,
       NULL::bytea, 'image/jpeg', s.width, s.height,
       s.caption, 'владелец платформы', s.s3_key
  FROM places p
  CROSS JOIN shots s
 WHERE p.id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f'
   AND p.ark_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM place_gallery_photos g
                    WHERE g.ark_id = p.ark_id AND g.s3_key = s.s3_key)
ON CONFLICT (ark_id, position) DO NOTHING;

-- ── Исход называется вслух ────────────────────────────────────────────────
DO $$
DECLARE
  v_ark   uuid;
  v_key   text;
  v_count int;
BEGIN
  SELECT ark_id INTO v_ark FROM places
   WHERE id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f' AND is_visible AND merged_into_id IS NULL;

  IF v_ark IS NULL THEN
    RAISE WARNING '[1581] живой записи «Кекур Чёртов палец» нет — снимки не легли';
    RETURN;
  END IF;

  SELECT s3_key INTO v_key FROM ai_route_images WHERE route_id = v_ark;
  IF v_key IS DISTINCT FROM 'photos/places/kekur-chyortov-palets-owner-hero.jpg' THEN
    RAISE WARNING '[1581] обложка «Кекура Чёртов палец» НЕ встала: там %', COALESCE(v_key, 'ключа нет');
  END IF;

  SELECT count(*) INTO v_count FROM place_gallery_photos
   WHERE ark_id = v_ark AND s3_key LIKE 'photos/places/kekur-chyortov-palets-owner-%';
  IF v_count <> 2 THEN
    RAISE WARNING '[1581] галерея «Кекура Чёртов палец»: легло % из 2 новых кадров', v_count;
  END IF;
END $$;

COMMIT;
