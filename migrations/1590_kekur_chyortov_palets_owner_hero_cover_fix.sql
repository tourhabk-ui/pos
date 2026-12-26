-- 1590: Кекур «Чёртов палец» — owner-hero главной обложкой, текущая обложка — в галерею
-- на следующую свободную позицию (на проде — 3). Доводит до конца 1581 и 1588.
-- Created: 2026-12-26
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- После 1581 (#4634) и 1588 (#4669, прод 9c56f67c) обложка
-- /api/images/route/ef504046-2c40-438a-ad75-bb59fca5a52f по-прежнему отдаёт
-- снимок 966 (sha256 2f5a23d2…, 1280×720, x-source: s3, Last-Modified
-- 19.09.2026), а позиции 3 и 4 галереи — 404. В галерее стоят только
-- owner-shore (1) и owner-closeup (2).
--
-- 1581 узнавала прежнюю обложку по s3_key = 'migrations/photos/2f5a23d2….jpg',
-- 1588 добавила s3_url LIKE '%/migrations/photos/2f5a23d2….jpg'. Обе прошли
-- вхолостую и без ошибки: на проде строка героя отдаётся по s3_url
-- (x-source: s3), и этот адрес не оканчивается именем файла 966 — снимок
-- лежит в хранилище под другим путём. Любой фильтр по хешу 2f5a23d2…
-- промахивается, пока мы не знаем точный адрес строки на проде.
--
-- ── Что делает ────────────────────────────────────────────────────────────
--
-- Текущая обложка больше не узнаётся по содержимому: берётся строка героя
-- живой записи места ef504046-… (ai_route_images.route_id = p.ark_id — так
-- писали 966, 1581 и 1588, и по ark_id её читает раздача; на всякий случай
-- покрыт и p.id, у этой записи id = ark_id с 966), если её s3_key ещё не
-- owner-hero.
--   1. Текущая обложка копируется в галерею на следующую свободную позицию
--      (на проде — 3), если такого же снимка (по непустому s3_url или
--      непустому s3_key) там ещё нет. Копируются байты, ключ и адрес как есть.
--   2. Эта же строка героя становится
--      photos/places/kekur-chyortov-palets-owner-hero.jpg; s3_url, thumb_url и
--      image_data снимаются, чтобы раздача отдала новый ключ, а копию
--      карточки заново сделал /api/cron/hero-web-variant.
-- Повторный прогон ничего не меняет и не дублирует: после шага 2 у строки
-- героя s3_key = owner-hero, и оба шага её больше не выбирают.
--
-- IDEMPOTENT

BEGIN;

-- ── 1. Текущая обложка — в галерею, пока она ещё обложка ───────────────────
INSERT INTO place_gallery_photos (ark_id, position, image_data, mime_type, width, height,
                                  caption, author, s3_key, s3_url)
SELECT p.ark_id,
       COALESCE((SELECT max(g.position) FROM place_gallery_photos g WHERE g.ark_id::text = p.ark_id::text), 0) + 1,
       ai.image_data,
       COALESCE(ai.mime_type, 'image/jpeg'),
       COALESCE(ai.width, 1280),
       COALESCE(ai.height, 720),
       'Кекур Чёртов палец у берега бухты Большая Лагерная',
       'владелец платформы',
       NULLIF(ai.s3_key, ''),
       NULLIF(ai.s3_url, '')
  FROM places p
  JOIN ai_route_images ai ON ai.route_id::text IN (p.id::text, p.ark_id::text)
 WHERE p.id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f'
   AND p.ark_id IS NOT NULL
   AND ai.s3_key IS DISTINCT FROM 'photos/places/kekur-chyortov-palets-owner-hero.jpg'
   -- Строка без байтов, без адреса и без ключа — не снимок: CHECK галереи её не примет.
   AND (ai.image_data IS NOT NULL OR NULLIF(ai.s3_url, '') IS NOT NULL OR NULLIF(ai.s3_key, '') IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM place_gallery_photos g
                    WHERE g.ark_id::text = p.ark_id::text
                      AND ((NULLIF(ai.s3_url, '') IS NOT NULL AND g.s3_url = ai.s3_url)
                           OR (NULLIF(ai.s3_key, '') IS NOT NULL AND g.s3_key = ai.s3_key)))
ON CONFLICT (ark_id, position) DO NOTHING;

-- ── 2. Обложка owner-hero ─────────────────────────────────────────────────
UPDATE ai_route_images ai
   SET image_data = NULL,
       s3_url     = NULL,
       s3_key     = 'photos/places/kekur-chyortov-palets-owner-hero.jpg',
       thumb_url  = NULL,
       mime_type  = 'image/jpeg',
       prompt     = 'снимок владельца: кекур Чёртов палец в бухте Большая Лагерная, общий план (миграция 1590)',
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
   AND p.ark_id IS NOT NULL
   AND ai.route_id::text IN (p.id::text, p.ark_id::text)
   AND ai.s3_key IS DISTINCT FROM 'photos/places/kekur-chyortov-palets-owner-hero.jpg';

-- ── Исход называется вслух ────────────────────────────────────────────────
DO $$
DECLARE
  v_id      text;
  v_ark     text;
  v_rows    int;
  v_bad     int;
  v_gallery int;
BEGIN
  SELECT id, ark_id INTO v_id, v_ark FROM places
   WHERE id::text = 'ef504046-2c40-438a-ad75-bb59fca5a52f' AND is_visible AND merged_into_id IS NULL;

  IF v_ark IS NULL THEN
    RAISE WARNING '[1590] живой записи «Кекур Чёртов палец» нет — обложка не тронута';
    RETURN;
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE s3_key IS DISTINCT FROM 'photos/places/kekur-chyortov-palets-owner-hero.jpg'
                             OR s3_url IS NOT NULL)
    INTO v_rows, v_bad
    FROM ai_route_images
   WHERE route_id::text IN (v_id::text, v_ark::text);

  IF v_rows = 0 THEN
    RAISE WARNING '[1590] у «Кекура Чёртов палец» нет строки обложки в ai_route_images';
  ELSIF v_bad > 0 THEN
    RAISE WARNING '[1590] обложка «Кекура Чёртов палец» НЕ owner-hero или со старым адресом: % из % строк', v_bad, v_rows;
  END IF;

  SELECT count(*) INTO v_gallery FROM place_gallery_photos WHERE ark_id::text = v_ark::text;
  IF v_gallery < 3 THEN
    RAISE WARNING '[1590] галерея «Кекура Чёртов палец»: % кадров, ожидалось не меньше 3', v_gallery;
  END IF;
END $$;

COMMIT;
