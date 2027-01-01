-- Migration 1661: просмотр экрана SOS, который открыл сервис-воркер без сети (#4944).
-- Created: 2027-01-01
--
-- С 28.12 сервис-воркер при сбое навигации без сети переадресует на
-- /sos#from=<адрес> (public/sw.js, sosInstead). Фрагмент на сервер не уходит,
-- и в page_views такой показ был неотличим от того, что человек сам открыл SOS.
-- Маяк просмотра (PageViewTracker) теперь сообщает это сам, строка помечается.
-- Ни адреса, с которого шли, ни чего-либо о человеке колонка не хранит.

ALTER TABLE page_views ADD COLUMN IF NOT EXISTS via_offline_sos BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN page_views.via_offline_sos IS
  'Экран SOS показан сервис-воркером вместо страницы без сети (/sos#from=…), а не открыт человеком. FALSE — открыт сам или строка старше колонки.';
