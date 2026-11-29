-- 1519: высота вулкана Ука — 1607 м по каталогу GVP, не 1643 м из Википедии.
--
-- Карточка /places/uka (миграция 1482, партия тонких текстов 21.11) взяла
-- «Высота — 1643 м» из статьи Википедии «Ука (вулкан)» — единственный
-- источник в facts_given той записи. Владелец 30.11: «делай как правильно».
--
-- Надёжный каталог — Global Volcanism Program, Смитсоновский институт,
-- вулкан 300610: Elevation 1,607 m. Страница
-- https://volcano.si.edu/volcano.cfm?vn=300610, сверка 30.11.2026.
--
-- Что меняется. В places.description заменяется только эта цифра и рядом
-- ставится подпись источника — так, как на карточках принято называть GVP
-- (формулировка lib/text/description-source.ts: «по данным Global Volcanism
-- Program, Смитсоновский институт»). Остальной текст 1482 не трогается.
--
-- Почему не подпись под всем описанием (description_source_ref / черновик
-- GVP). Подпись «по данным Смитсоновского института» ставится, только когда
-- весь абзац — одобренный перевод Remarks GVP и он посимвольно совпадает с
-- колонкой (place-detail.ts, #1830). Текст Уки — пересказ Википедии, из GVP
-- здесь одна высота. Подписать весь абзац именем GVP было бы ложью.
--
-- Что не дублируется. altitude_m у этих вулканов партии 1482 пуст, в JSON-LD
-- поле elevation не выводится: высота живёт только в description, и JSON-LD
-- TouristAttraction.description берёт ту же колонку. Китайской страницы
-- /zh/places/uka нет (404). Если в content_translations когда-нибудь ляжет
-- перевод со старым числом, хэш исходника после этой правки не совпадёт, и
-- показ не выдаст его за свежий (lib/zh/fields.ts, state stale). Крон
-- перевода здесь не трогается.
--
-- Журнал происхождения (911): запись owner-decision с URL каталога. Правка
-- идемпотентна: replace() по точной фразе и только там, где «1643 м» ещё
-- стоит; повтор ничего не меняет и журнал не дописывает.

WITH upd AS (
  UPDATE places p
     SET description = replace(
           p.description,
           'Высота — 1643 м',
           'Высота — 1607 м по данным Global Volcanism Program, Смитсоновский институт'
         ),
         updated_at = NOW()
    FROM (
      SELECT id, ark_id, name, LENGTH(description) AS prev_chars
        FROM places
       WHERE slug = 'uka'
    ) old
   WHERE p.id::text = old.id::text
     AND p.description LIKE '%Высота — 1643 м%'
  RETURNING p.ark_id, p.name, p.description, old.prev_chars
)
INSERT INTO description_provenance
  (entity_id, entity_kind, entity_title, written_by, facts_given, facts_count, chars, previous_chars)
SELECT upd.ark_id, 'place', upd.name, 'owner-decision',
       '["высота 1607 м: Global Volcanism Program, Смитсоновский институт, вулкан 300610, https://volcano.si.edu/volcano.cfm?vn=300610 (сверка 30.11.2026)"]'::jsonb,
       1, LENGTH(upd.description), upd.prev_chars
  FROM upd
 WHERE upd.ark_id IS NOT NULL;
