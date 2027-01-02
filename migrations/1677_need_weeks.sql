-- 1677 — недельные итоги «Нужен ли Ведар» (#4949).
--
-- Журналы просмотров и действий через 90 дней теряют хэш посетителя, и старую
-- неделю посчитать потом не по чему. Здесь только числа закрытых недель: ни
-- хэша, ни сессии, ни адреса. Срока хранения нет — персональных данных нет.
-- NULL — «не посчитано», а не ноль: до 04.01.2027 отметок возврата и полезных
-- действий ещё не было. Пишет и читает lib/analytics/need-weeks.

CREATE TABLE IF NOT EXISTS need_weeks (
  week_start   DATE PRIMARY KEY,           -- понедельник по Камчатке
  people       INT NOT NULL,               -- человеко-дни живых туристов
  useful       INT,                        -- из них с полезным действием
  visits       INT,                        -- визиты с отметкой возврата
  back_1_7     INT,
  back_8_30    INT,
  back_later   INT,
  back_unknown INT,
  sources      JSONB NOT NULL DEFAULT '[]',-- [{group, visits, useful, returned}]
  counted_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
