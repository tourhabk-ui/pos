-- 1577: Telegram-каналы партнёров под наблюдением (слово владельца 25.12:
--       «дать задание кто у нас отслеживает партнеров», задача #4580).
-- Created: 2026-12-25
--
-- ── Почему ────────────────────────────────────────────────────────────────
--
-- 25.12 «Местечко Камчатка» объявило в своём канале набор на два вертолётных
-- облёта: цена 60 000 ₽, в составе трансфер и разрешение. У нас у одного из
-- туров стояло 55 000 ₽. Наблюдение за партнёрами (1311) читает только сайты,
-- и объявление переслал владелец. Канал партнёра записан в его карточке
-- (`partners.contacts.telegram_channel`), но не читал его никто.
--
-- ── Что здесь ─────────────────────────────────────────────────────────────
--
-- partner_channel_reads — одна строка на чтение ленты канала (раз в сутки,
-- GET /api/cron/partner-channel-watch). Исход — ok или failed: «не смог
-- прочитать» пишется строкой и после второго подряд отказа доходит до
-- владельца (§4.0), а не выглядит как «новых постов нет».
--
-- partner_channel_posts — посты, которые наблюдение уже видело: по ним оно
-- отличает новый пост от старого и исправленный от прежнего. Текст поста
-- хранится, чтобы владелец мог сверить; лента канала публичная.
--
-- Туры наблюдение не правит: эти таблицы — журнал, витрина их не читает.
--
-- IDEMPOTENT: CREATE ... IF NOT EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS partner_channel_reads (
  id          BIGSERIAL   PRIMARY KEY,
  partner_id  UUID        NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  channel     TEXT        NOT NULL,
  checked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  outcome     TEXT        NOT NULL CHECK (outcome IN ('ok', 'failed')),
  -- Каким путём пришла страница: direct или relay; не пришла — NULL.
  via         TEXT,
  failure     TEXT,
  posts_seen  INTEGER,
  posts_loud  INTEGER,
  event       TEXT        NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_partner_channel_reads_channel
  ON partner_channel_reads (channel, checked_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS partner_channel_posts (
  id            BIGSERIAL   PRIMARY KEY,
  partner_id    UUID        NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  channel       TEXT        NOT NULL,
  post_id       TEXT        NOT NULL,
  post_url      TEXT        NOT NULL,
  posted_at     TIMESTAMPTZ,
  text_hash     TEXT        NOT NULL,
  text          TEXT,
  -- Что нашлось в посте: {"price":true,"date":false,"tours":["…"]}.
  signals       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  event         TEXT        NOT NULL,
  -- Когда о посте сообщено владельцу. NULL у поста про туры — сообщение не
  -- дошло (прогон оборвался, Telegram отказал): следующий прогон скажет снова.
  announced_at  TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (channel, post_id)
);

COMMENT ON TABLE partner_channel_reads IS
  'Чтения лент Telegram-каналов партнёров (наблюдение partner-site-watch, 1577)';
COMMENT ON TABLE partner_channel_posts IS
  'Посты каналов партнёров, которые наблюдение уже видело (1577); туры по ним автомат не правит';

COMMIT;
