-- 1653: администратор передаёт компании заявку, контакт которой не подтверждён (30.12).
--
-- Заявку с сайта снова можно отправить без входа (lib/leads/lead-session). До
-- подтверждения контакта в боте MAX или Telegram её видит только администратор
-- (1551), и у человека без мессенджеров она оставалась бы у него навсегда.
-- Созвонился — передал: способ подтверждения записывается словом 'admin', а не
-- выдаётся за мессенджер.
--
-- Идемпотентна, без BEGIN/COMMIT. Данные заявок не меняются.

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_contact_verified_via_check;
ALTER TABLE leads ADD CONSTRAINT leads_contact_verified_via_check
  CHECK (contact_verified_via IS NULL OR contact_verified_via IN ('max', 'telegram', 'admin'));
