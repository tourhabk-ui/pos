-- 1570: короткие клипы у места; первый — вид с вершины Халактырских скал.
-- Created: 2026-12-23
--
-- Основание. Владелец 23.12 прислал свой ролик: «халатырские скалы мое видео
-- первые 6 секунд можно оставить». Взяты ровно первые 6 секунд: лес и домашние
-- вулканы с вершины скал. 1280×720, H.264, без звука, метаданные сняты; людей
-- и машин в кадре нет.
--
-- places.video_clips — та же форма, что у тура (1194): список
-- [{key, poster, label}], где key и poster — КЛЮЧИ объектов хранилища под
-- videos/, а не адреса. Адрес собирает сервер (lib/places/place-clips.ts).
-- Пустой список — «клипов нет», и блока на странице места нет.
--
-- Файлы залиты в хранилище workflow media-to-s3.yml по маркеру (прогон 33) и
-- прочитаны обратно прежде этой миграции: сайт не переключается на объекты в
-- том же выкате, в котором они впервые заливаются (§4.1).
--
-- places.updated_at не трогается: клип — не правка фактов о месте.
-- Только в пустой список: чужую правку не затираем. Повтор ничего не меняет.
--
-- Вернуть:
-- UPDATE places SET video_clips = '[]'::jsonb WHERE id = '4d2f90b3-a7ca-44ce-9477-c3bc26ca39f8';

ALTER TABLE places
  ADD COLUMN IF NOT EXISTS video_clips JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'places_video_clips_shape') THEN
    ALTER TABLE places
      ADD CONSTRAINT places_video_clips_shape
      CHECK (jsonb_typeof(video_clips) = 'array');
  END IF;
END $$;

UPDATE places
   SET video_clips = jsonb_build_array(
         jsonb_build_object('key', 'videos/places/clip-khalaktyrskie-skaly.mp4',
                            'poster', 'videos/places/clip-khalaktyrskie-skaly.poster.jpg',
                            'label', 'Вид с вершины скал: лес и домашние вулканы')
       )
 WHERE id = '4d2f90b3-a7ca-44ce-9477-c3bc26ca39f8'
   AND video_clips = '[]'::jsonb;
