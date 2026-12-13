-- 1550: обложка тура «Охотское море» («Лагуна Экспедиция») — без читаемого госномера.
--
-- ── Что увидел Эскиз и подтвердил владелец (13.12) ────────────────────────
-- На /catalog у карточки «Охотское море» (lagexp-okhotskoe-more) обложка —
-- оранжевый Tank 300 на берегу, и на заднем бампере разборчиво читается
-- госномер машины. Номер — персональные данные: на снимке ему делать нечего.
--
-- ── Что сделано ───────────────────────────────────────────────────────────
-- Снимок лежит в репозитории (media/s3/photos/laguna-expedition/
-- okhotskoe-more-cover.jpg, заливка — media-to-s3, прогон 17). Номерная
-- табличка заблюрена (пикселизация + размытие, область — только сама табличка
-- на бампере), ничего не дорисовано, остальной кадр не менялся (пересохранён JPEG 82,
-- без метаданных). Сам номер на карточке теперь нечем
-- прочесть.
--
-- Хранилище отдаёт снимки с Cache-Control «год, immutable» (lib/storage/
-- media-cache): новый файл — новый ключ, перезапись по старому ключу браузеры
-- и прокси не подхватят. Поэтому кадр лежит под новым ключом
-- okhotskoe-more-cover-clean.jpg (+ копии 320/640/1280 WebP, манифест
-- lib/images/photo-variants.json, маркер media-to-s3 — прогон 32; PR #4331),
-- а эта миграция меняет у тура адрес обложки со старого на новый. Порядок:
-- сначала заливка (#4331, прочитана обратно прогоном «Медиа из репозитория в
-- хранилище»), потом переключение — иначе деплой мог бы обогнать заливку и
-- дать битую обложку.
--
-- ── Что пишет миграция ────────────────────────────────────────────────────
--   • туру lagexp-okhotskoe-more — старый адрес обложки заменяется новым в
--     photos (на том же месте) и в tour_image; только там, где он стоит: что
--     оператор или администратор поставил вместо него, не перетирается;
--   • партнёру laguna-expedition — подпись «Лагуна Экспедиция» для нового
--     адреса (карточка пишет «Фото: Лагуна Экспедиция»); записанное прежде
--     остаётся; подпись старого адреса снимается, раз ни один тур его не
--     показывает.
--
-- Идемпотентна, без BEGIN/COMMIT: повтор ничего не меняет (старого адреса
-- в туре уже нет). Старый файл в хранилище не удалён (удаление объектов —
-- отдельный порядок s3-object-delete); тур на него больше не ссылается.

UPDATE operator_tours t
   SET photos = array_replace(
         t.photos,
         '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg',
         '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover-clean.jpg'),
       tour_image = CASE
         WHEN t.tour_image = '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg'
           THEN '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover-clean.jpg'
         ELSE t.tour_image
       END,
       updated_at = NOW()
  FROM partners p
 WHERE t.slug = 'lagexp-okhotskoe-more'
   AND p.slug = 'laguna-expedition'
   AND p.id::text = t.operator_id::text
   AND (
     t.tour_image = '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg'
     OR '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg' = ANY (t.photos)
   );

-- Подпись: новому адресу — «Лагуна Экспедиция» (записанная прежде подпись того
-- же адреса побеждает), старому — снимается, если ни один тур партнёра его уже
-- не показывает: подписи ведутся по снимкам, что стоят у туров (так же судит
-- сторож операторов — подписанный адрес без тура лишний).
UPDATE partners p
   SET gallery_credits = (
         jsonb_build_object(
           '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover-clean.jpg',
           'Лагуна Экспедиция')
         || COALESCE(p.gallery_credits, '{}'::jsonb)
       ) - CASE
             WHEN EXISTS (
               SELECT 1 FROM operator_tours t
                WHERE t.operator_id::text = p.id::text
                  AND '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg' = ANY (t.photos)
             ) THEN ''
             ELSE '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg'
           END,
       updated_at = NOW()
 WHERE p.slug = 'laguna-expedition'
   AND (
     (p.gallery_credits ->> '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover-clean.jpg') IS NULL
     OR (
       (p.gallery_credits ->> '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg') IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM operator_tours t
          WHERE t.operator_id::text = p.id::text
            AND '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg' = ANY (t.photos)
       )
     )
   );

DO $$
DECLARE
  v_old int;
  v_new int;
BEGIN
  SELECT count(*) FILTER (WHERE t.tour_image = '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg'
                             OR '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover.jpg' = ANY (t.photos)),
         count(*) FILTER (WHERE t.tour_image = '/api/images/s3/photos/laguna-expedition/okhotskoe-more-cover-clean.jpg')
    INTO v_old, v_new
    FROM operator_tours t
   WHERE t.slug = 'lagexp-okhotskoe-more' AND t.deleted_at IS NULL;
  IF v_old > 0 THEN
    RAISE WARNING '[1550] у тура lagexp-okhotskoe-more старая обложка с номером всё ещё стоит (%): тур не найден или чужой оператор', v_old;
  END IF;
  IF v_new = 0 THEN
    RAISE NOTICE '[1550] новая обложка не стоит в tour_image: тура нет в базе, или обложку уже заменили вручную';
  END IF;
END $$;
