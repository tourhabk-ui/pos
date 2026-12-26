-- 1588: Кекур «Чёртов палец» — довести до конца 1581: owner-hero главной обложкой,
-- прежняя обложка из 966 — в галерею следом за owner-shore и owner-closeup.
-- Created: 2026-12-26
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- После 1581 (#4634) на проде в галерее встали owner-shore (позиция 1) и
-- owner-closeup (позиция 2), а обложка осталась прежней: /api/images/route/
-- ef504046-… отдаёт байт в байт снимок 966 (sha256 2f5a23d2…, 1280×720,
-- ?v= от 14.09), позиция 3 галереи — 404.
--
-- 1581 узнавала прежнюю обложку только по ai_route_images.s3_key =
-- 'migrations/photos/2f5a23d2….jpg'. Но раздача героя берёт s3_url раньше
-- s3_key (x-source: s3 у обложки — строка отдаётся по s3_url), а у кадров
-- галереи из 1581 s3_url пуст (x-source: s3-key). Значит, на проде снимок 966
-- лежит в строке героя под адресом s3_url, и условие по одному s3_key его не
-- нашло: и перенос прежней обложки в галерею, и замена обложки прошли
-- вхолостую, без ошибки.
--
-- ── Что делает ────────────────────────────────────────────────────────────
--
-- Прежняя обложка узнаётся по ключу 966 в s3_key ИЛИ в конце s3_url.
--   1. Она копируется в галерею на следующую свободную позицию (на проде — 3),
--      если её там ещё нет. Копируются s3_key, s3_url и байты как есть.
--   2. Обложка меняется на photos/places/kekur-chyortov-palets-owner-hero.jpg,
--      s3_url и thumb_url снимаются, чтобы раздача отдала новый ключ, а копию
--      карточки заново сделал /api/cron/hero-web-variant.
-- Если обложку уже заменили чем-то другим, она не трогается — исход вслух.
-- Повторный прогон ничего не добавляет и не меняет.
--
-- IDEMPOTENT

BEGIN;

-- ── 1. Прежняя обложка 966 — в галерею, пока она ещё обложка ───────────────
INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height,
                                  caption, author, s3_key, s3_url)
SELECT p.ark_id,
       COALESCE((SELECT max(g.position) FROM place_gallery_photos g WHERE g.ark_id = p.ark_id), 0) + 1,
       ai.image_data,
       COALESCE(ai.mime_type, 'image/jpeg'),
       COALESCE(ai.width, 1280),
       COALESCE(ai.height, 720),
       'Кекур Чёртов палец у берега бухты Большая Лагерная',
       'владелец платформы',
       COALESCE(ai.s3_key, 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'),
       ai.s3_url
  FROM places p
  JOIN ai_route_images ai ON ai.route_id = p.ark_id
 WHERE p.id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f'
   AND p.ark_id IS NOT NULL
   AND (ai.s3_key = 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'
        OR ai.s3_url LIKE '%/migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg')
   AND NOT EXISTS (SELECT 1 FROM place_gallery_photos g
                    WHERE g.ark_id = p.ark_id
                      AND (g.s3_key = 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'
                           OR g.s3_url LIKE '%/migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'))
ON CONFLICT (ark_id, position) DO NOTHING;

-- ── 2. Обложка owner-hero ─────────────────────────────────────────────────
UPDATE ai_route_images ai
   SET image_data = NULL,
       s3_url     = NULL,
       s3_key     = 'photos/places/kekur-chyortov-palets-owner-hero.jpg',
       thumb_url  = NULL,
       mime_type  = 'image/jpeg',
       prompt     = 'снимок владельца: кекур Чёртов палец в бухте Большая Лагерная, общий план (миграция 1588)',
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
   AND (ai.s3_key = 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'
        OR ai.s3_url LIKE '%/migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg');

-- ── Исход называется вслух ────────────────────────────────────────────────
DO $$
DECLARE
  v_ark   uuid;
  v_key   text;
  v_url   text;
  v_old   int;
BEGIN
  SELECT ark_id INTO v_ark FROM places
   WHERE id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f' AND is_visible AND merged_into_id IS NULL;

  IF v_ark IS NULL THEN
    RAISE WARNING '[1588] живой записи «Кекур Чёртов палец» нет — обложка не тронута';
    RETURN;
  END IF;

  SELECT s3_key, s3_url INTO v_key, v_url FROM ai_route_images WHERE route_id = v_ark;
  IF v_key IS DISTINCT FROM 'photos/places/kekur-chyortov-palets-owner-hero.jpg' OR v_url IS NOT NULL THEN
    RAISE WARNING '[1588] обложка «Кекура Чёртов палец» НЕ owner-hero: ключ %, адрес %',
      COALESCE(v_key, 'ключа нет'), COALESCE(v_url, 'адреса нет');
  END IF;

  SELECT count(*) INTO v_old FROM place_gallery_photos
   WHERE ark_id = v_ark
     AND (s3_key = 'migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg'
          OR s3_url LIKE '%/migrations/photos/2f5a23d2a5fee814216e0664034c2c615ec4a776af41691074af705c3d3baf85.jpg');
  IF v_old <> 1 THEN
    RAISE WARNING '[1588] прежняя обложка «Кекура Чёртов палец» в галерее: % строк вместо 1', v_old;
  END IF;
END $$;

COMMIT;
