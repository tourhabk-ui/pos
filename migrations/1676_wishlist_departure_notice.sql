-- 1676 — «Сообщить, когда появится выезд» в избранном (#5034).
--
-- Флаг notify_on_availability заведён миграцией 949, API его принимал, а не
-- читал его никто. Теперь у просьбы есть дни поездки, и её читает крон
-- wishlist-departures (lib/wishlist/departure-notice).
--   notify_from, notify_to — дни поездки, о которых просили;
--   notify_try_at — когда крон взял просьбу в работу: два прогона разом
--                   одно сообщение дважды не отправят;
--   notified_at   — когда сообщение ушло; флаг при этом снимается.

ALTER TABLE tourist_wishlist
  ADD COLUMN IF NOT EXISTS notify_from   DATE,
  ADD COLUMN IF NOT EXISTS notify_to     DATE,
  ADD COLUMN IF NOT EXISTS notify_try_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS notified_at   TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_tourist_wishlist_notify
  ON tourist_wishlist (notify_to) WHERE notify_on_availability;

COMMENT ON COLUMN tourist_wishlist.notify_on_discount IS
  'Не используется: скидок по избранному в модели цены нет, API это поле не принимает (#5034)';
