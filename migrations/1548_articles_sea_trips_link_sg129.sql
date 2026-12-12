-- 1548 (SG-129, 12.12): входящая ссылка на /morskie-progulki-kamchatka
-- в существующем блоке «Куда дальше на Ведаре» статей /articles/buhty и
-- /articles/morskoj-mir-kamchatki. Текст статей хранится в БД (articles.body),
-- поэтому правка — миграцией. Добавляется только новый пункт списка в конце
-- блока; существующие пункты не меняются. Повторный прогон ничего не меняет:
-- WHERE пропускает тело, где ссылка уже есть.
-- Created: 2026-12-12

UPDATE articles
   SET body = replace(body,
         $old$- [Медведи и животные Камчатки](https://vedarai.ru/articles/zhivotnye), [Командорские острова](https://vedarai.ru/park/komandorskiy)
$old$,
         $new$- [Медведи и животные Камчатки](https://vedarai.ru/articles/zhivotnye), [Командорские острова](https://vedarai.ru/park/komandorskiy)
- [Морские прогулки на Камчатке](https://vedarai.ru/morskie-progulki-kamchatka)
$new$),
       updated_at = NOW()
 WHERE slug = 'buhty'
   AND body LIKE '%- [Медведи и животные Камчатки](https://vedarai.ru/articles/zhivotnye), [Командорские острова](https://vedarai.ru/park/komandorskiy)%'
   AND body NOT LIKE '%https://vedarai.ru/morskie-progulki-kamchatka%';

UPDATE articles
   SET body = replace(body,
         $old$- [Остров Старичков](https://vedarai.ru/places/ostrov-starichkov), [Халактырский пляж](https://vedarai.ru/places/halaktyrskij-plyazh), [нерка](https://vedarai.ru/fish/nerka), [рыбалка](https://vedarai.ru/hub/fishing)
$old$,
         $new$- [Остров Старичков](https://vedarai.ru/places/ostrov-starichkov), [Халактырский пляж](https://vedarai.ru/places/halaktyrskij-plyazh), [нерка](https://vedarai.ru/fish/nerka), [рыбалка](https://vedarai.ru/hub/fishing)
- [Морские прогулки на Камчатке](https://vedarai.ru/morskie-progulki-kamchatka)
$new$),
       updated_at = NOW()
 WHERE slug = 'morskoj-mir-kamchatki'
   AND body LIKE '%- [Остров Старичков](https://vedarai.ru/places/ostrov-starichkov), [Халактырский пляж](https://vedarai.ru/places/halaktyrskij-plyazh), [нерка](https://vedarai.ru/fish/nerka), [рыбалка](https://vedarai.ru/hub/fishing)%'
   AND body NOT LIKE '%https://vedarai.ru/morskie-progulki-kamchatka%';
