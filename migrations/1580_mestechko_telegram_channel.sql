-- 1580: «Местечко Камчатка» — Telegram-канал в карточке партнёра.
--
-- ── Основание ─────────────────────────────────────────────────────────────
-- Слово владельца 25.12: «нет, внеси канал в карточку» — на странице оператора
-- ссылки на канал нет. Адрес канала владелец назвал сам: t.me/mestechko_kamchatka,
-- он же стоит на сайте оператора (1216).
--
-- 1216 писала канал только вместе с новой карточкой (`WHERE NOT EXISTS`):
-- заведённая раньше карточка его не получила бы. Почему ссылки нет на проде,
-- отсюда не видно, поэтому правка берёт каждый случай:
--   • контактов нет или они объект без канала — канал дописывается, прочее цело;
--   • канал записан без https://t.me/ («@имя») — страница такую запись ссылкой
--     не показывает, запись приводится к адресу;
--   • контакты лежат списком — канал пишется в `contact`, где его читает
--     наблюдение за каналами (1577); на странице его тогда нет, и это названо.
-- Другой канал, вписанный оператором, не перетирается. Повтор ничего не меняет.

BEGIN;

UPDATE partners
   SET contacts = (CASE WHEN jsonb_typeof(contacts) = 'object' THEN contacts ELSE '{}'::jsonb END)
                  || jsonb_build_object('telegram_channel', 'https://t.me/mestechko_kamchatka'),
       updated_at = NOW()
 WHERE slug = 'mestechko'
   AND (contacts IS NULL OR contacts IN ('[]'::jsonb, 'null'::jsonb) OR jsonb_typeof(contacts) = 'object')
   AND contacts->>'telegram_channel' IS DISTINCT FROM 'https://t.me/mestechko_kamchatka'
   AND (
     NULLIF(btrim(contacts->>'telegram_channel'), '') IS NULL
     OR btrim(contacts->>'telegram_channel') ~* '^(@|(https?://)?(www\.)?(t\.me|telegram\.me)/(s/)?)?mestechko_kamchatka/?$'
   );

UPDATE partners
   SET contact = contact || jsonb_build_object('telegram_channel', 'https://t.me/mestechko_kamchatka'),
       updated_at = NOW()
 WHERE slug = 'mestechko'
   AND jsonb_typeof(contacts) IN ('array', 'string')
   AND contacts <> '[]'::jsonb
   AND jsonb_typeof(contact) = 'object'
   AND NULLIF(btrim(contact->>'telegram_channel'), '') IS NULL;

-- Исход вслух; сами контакты в лог не пишутся.
DO $$
DECLARE
  v_found boolean;
  v_kind text;
  v_channel text;
BEGIN
  SELECT TRUE, jsonb_typeof(contacts), contacts->>'telegram_channel' INTO v_found, v_kind, v_channel
    FROM partners WHERE slug = 'mestechko';
  IF v_found IS NULL THEN
    RAISE WARNING '[1580] карточки mestechko нет — канал вносить некуда';
  ELSIF v_kind IS DISTINCT FROM 'object' THEN
    RAISE WARNING '[1580] контакты «Местечка» не объект (%): на странице канала не будет', COALESCE(v_kind, 'пусто');
  ELSIF v_channel IS DISTINCT FROM 'https://t.me/mestechko_kamchatka' THEN
    RAISE WARNING '[1580] у «Местечка» записан другой канал — не перетёрт';
  END IF;
END $$;

COMMIT;
