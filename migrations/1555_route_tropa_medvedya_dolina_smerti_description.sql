-- 1555: описание маршрута /routes/tropa-medvedya-dolina-smerti-2 — без Кроноцкого заповедника.
-- Created: 2026-12-14
--
-- Эскиз 14.12 заметил на проде: описание маршрута «Тропа медведя (Долина
-- смерти)» начинается «Тропа медведя, ведущая в сторону Долины смерти, — один
-- из самых необычных объектов Кроноцкого заповедника», и дальше текст говорит
-- о заповедной системе, инспекторе и визит-центре заповедника. Это описание
-- Долины смерти у Кихпиныча. Сам маршрут — тёзка: трек идёт у Мутновского и
-- Горелого, к Малой долине смерти у подножия Мутновского (52.55, 158.19);
-- разбор 20.08 (data/audit/route-link-review-queue-2026-08-20.json): «Трек
-- честный, идёт к Малой долине смерти у подножия Мутновского … место «Долина
-- смерти» в базе — кихпинычская, за 250 км. Не привязывать никогда».
-- Владелец 14.12: «работай».
--
-- Новое описание берёт только известное: название маршрута, вулканы
-- Мутновский и Горелый и Малую долину смерти (разбор 20.08; ориентиры самой
-- страницы — лавовые пещеры вулкана Горелый, Мутновская ГеоЭС), длину и набор
-- высоты из записи (11,4 км, 113 м). Ничего о газах, гибели зверей, режиме
-- посещения и снаряжении не утверждается. Ссылки на /places/dolina-smerti нет.
--
-- Журнал происхождения (911): писатель 'owner-decision' — правка по слову
-- владельца, очереди описаний её не перепишут (lib/places/owner-decided.ts).
--
-- Замена — только если в описании ещё стоит фраза про Кроноцкий заповедник:
-- чужую правку миграция не перетирает. Идемпотентна.
--
-- IDEMPOTENT

BEGIN;

WITH r AS (
  SELECT kr.id, COALESCE(kr.ark_id, kr.id) AS entity_id, kr.title, LENGTH(kr.description) AS prev_chars
    FROM kamchatka_routes kr
   WHERE kr.slug = 'tropa-medvedya-dolina-smerti-2'
     AND kr.merged_into_id IS NULL
     AND kr.description LIKE '%один из самых необычных объектов Кроноцкого заповедника%'
),
upd AS (
  UPDATE kamchatka_routes kr
     SET description = '«Тропа медведя (Долина смерти)» — маршрут длиной 11,4 км (набор высоты 113 м) у вулканов Мутновский и Горелый. Линия маршрута идёт к Малой долине смерти у подножия Мутновского. Это не Долина смерти у вулкана Кихпиныч, которая находится примерно в 250 км отсюда.',
         updated_at = NOW()
    FROM r
   WHERE kr.id::text = r.id::text
  RETURNING r.entity_id, kr.title, kr.description, r.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count,
   chars, previous_chars)
SELECT
  upd.entity_id,
  'route',
  upd.title,
  'owner-decision',
  '["маршрут у вулканов Мутновский и Горелый, к Малой долине смерти у подножия Мутновского (data/audit/route-link-review-queue-2026-08-20.json, разбор 20.08; ориентиры страницы маршрута)","длина 11,4 км, набор высоты 113 м (запись маршрута)","не Долина смерти у Кихпиныча, примерно 250 км (data/audit/route-link-review-queue-2026-08-20.json: «за 250 км»)"]'::jsonb,
  3,
  LENGTH(upd.description),
  upd.prev_chars
FROM upd;

DO $$
DECLARE
  v_desc text;
BEGIN
  SELECT description INTO v_desc
    FROM kamchatka_routes
   WHERE slug = 'tropa-medvedya-dolina-smerti-2' AND merged_into_id IS NULL
   LIMIT 1;
  IF v_desc IS NULL THEN
    RAISE WARNING '[1555] маршрута tropa-medvedya-dolina-smerti-2 нет — описание не правлено';
  ELSIF v_desc LIKE '%Кроноцк%' THEN
    RAISE WARNING '[1555] в описании маршрута осталось упоминание Кроноцкого: «%…»', left(v_desc, 80);
  END IF;
END $$;

COMMIT;
