-- Дневной счёт загрузок фото из кабинета оператора (#3961, шаг 4).
--
-- Загрузка снимка тура пишет файл в хранилище и строки в базе не оставляла:
-- сколько снимков компания положила за день, было не посчитать, и новый
-- аккаунт мог залить в хранилище сколько угодно. Теперь у компании предел
-- загрузок за камчатские сутки, до одобрения профиля — меньше
-- (lib/operators/cabinet-quotas.ts).
--
-- Одна строка-счётчик на сутки и компанию. Ни файла, ни человека: только
-- сколько раз.
CREATE TABLE IF NOT EXISTS operator_uploads (
  day        date    NOT NULL,
  partner_id uuid    NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  n          integer NOT NULL DEFAULT 1 CHECK (n > 0),
  PRIMARY KEY (day, partner_id)
);
