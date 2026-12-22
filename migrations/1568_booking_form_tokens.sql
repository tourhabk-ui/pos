-- Migration 1568: токен формы брони (#4477)
-- Created: 2026-12-22
--
-- Бронь тура подтверждалась автоматом по заголовку X-Vedar-Client, который
-- пишет сам клиент: программа называла себя формой сайта. Решение владельца
-- 22.12, вариант 2 вопроса 5 плана броней: бронь заводит только вызов с
-- токеном, который сервер выдал этому аккаунту на этот тур. Без токена —
-- ссылка на /confirm.
--
-- Токен одноразовый: used_at ставится тем же запросом, что проверяет срок,
-- аккаунт и тур (lib/bookings/form-token). В базе лежит sha256 токена, сам он
-- только в ответе. Удаление аккаунта или тура уносит и токены.
--
-- Строки убирает выдача следующего токена: просроченные больше суток назад.
-- Идемпотентна: IF NOT EXISTS. В комментариях нет точки с запятой (урок 843).

CREATE TABLE IF NOT EXISTS booking_form_tokens (
  id         BIGSERIAL PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tour_id    BIGINT NOT NULL REFERENCES operator_tours(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS booking_form_tokens_expires_idx ON booking_form_tokens (expires_at);

COMMENT ON TABLE booking_form_tokens IS 'Одноразовые токены формы брони (#4477): бронь тура заводит только вызов с токеном, выданным этому аккаунту на этот тур';

-- Откат:
-- DROP TABLE IF EXISTS booking_form_tokens
