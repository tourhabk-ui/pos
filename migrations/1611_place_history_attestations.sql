-- 1611: свидетельства о месте из старых источников и очередь их проверки.
--
-- Повод — идея владельца 28.12 («отличная идея»: история мест Камчатки из
-- старых описаний и архивов) и его выбор того же дня «Хроника извержений»
-- (план places-history/plan.md, issues #4778 и #4780).
--
-- ── Что такое свидетельство ──────────────────────────────────────────────
--
-- Короткая выписка из источника про одно место: дословный оригинал, год, когда
-- это видели, год издания, место в источнике и адрес страницы, имя места так,
-- как оно написано в источнике, и признаки, по которым решено, что это наше
-- место. Это не описание места: в places.description оно не попадает никогда
-- (текст места — только с источником, решение 22.10, скилл vedar-place-card).
--
-- ── Почему не place_description_drafts (952) ─────────────────────────────
--
-- Порядок там нужный — оригинал рядом с переводом, проверка человеком, — но
-- ключ (place_id, source): одна запись на место и источник. У вулкана в
-- базе ГВП десятки извержений, в книге о месте бывает несколько отрывков.
--
-- ── Три исхода проверки и четвёртый — «не сопоставлено» ──────────────────
--
-- pending    — ждёт человека, нигде не показывается;
-- approved   — одобрено; одобрить можно только при двух и более признаках
--              совпадения разного рода (прикладной слой, lib/history/attestations.ts);
-- rejected   — отклонено человеком, с причиной;
-- unmatched  — признаков меньше двух: хранится, чтобы не искать заново, но
--              не показывается.
--
-- place_id — TEXT и без внешнего ключа, как у place_aliases (849): places.id
-- текстовый, и inline-FK на него уже ронял миграции 675 и 706–734.
--
-- Годы — INTEGER и допускают NULL: «год неизвестен» не равен «год 0» (§4.0).
-- Год до нашей эры — отрицательный, как в базе ГВП (StartDateYear = -3950).
-- data — исходная запись структурного источника (строка базы ГВП) как есть:
-- русская строка для человека строится из неё кодом при чтении, а не
-- хранится вторым текстом, который мог бы с ней разойтись.
--
-- Идемпотентна.

BEGIN;

CREATE TABLE IF NOT EXISTS place_history_attestations (
  id               BIGSERIAL PRIMARY KEY,
  place_id         TEXT        NOT NULL,
  -- Ключ источника из реестра lib/history/sources.ts.
  source_key       TEXT        NOT NULL,
  -- Где в источнике: «том 1, глава 3, с. 45» или «300260/22610» у ГВП.
  locator          TEXT        NOT NULL,
  -- Версия источника на момент выписки (издание, версия базы).
  source_version   TEXT,
  scan_url         TEXT,
  original_text    TEXT        NOT NULL,
  translated_text  TEXT,
  -- Кто перевёл: модель или NULL, если перевода нет либо строка строится кодом.
  model            TEXT,
  data             JSONB,
  observed_year    INTEGER,
  published_year   INTEGER,
  name_in_source   TEXT,
  match_signals    JSONB       NOT NULL DEFAULT '[]'::jsonb,
  status           TEXT        NOT NULL DEFAULT 'pending',
  reject_reason    TEXT,
  reviewed_by      UUID,
  reviewed_at      TIMESTAMPTZ,
  fetched_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT place_history_attestations_status_check
    CHECK (status IN ('pending', 'approved', 'rejected', 'unmatched')),
  CONSTRAINT place_history_attestations_signals_array
    CHECK (jsonb_typeof(match_signals) = 'array'),
  -- Отклонить можно только словами: «отклонено» без причины ничему не учит.
  CONSTRAINT place_history_attestations_reject_reason
    CHECK (status <> 'rejected' OR length(btrim(COALESCE(reject_reason, ''))) > 0),
  CONSTRAINT place_history_attestations_unique
    UNIQUE (place_id, source_key, locator)
);

CREATE INDEX IF NOT EXISTS idx_place_history_attestations_status
  ON place_history_attestations (status, place_id);

CREATE INDEX IF NOT EXISTS idx_place_history_attestations_place
  ON place_history_attestations (place_id, observed_year);

COMMENT ON TABLE place_history_attestations IS
  'Свидетельства о месте из старых источников (1611). Наружу — только approved, одобрение при двух признаках совпадения разного рода.';

COMMIT;

-- Rollback:
-- DROP TABLE IF EXISTS place_history_attestations;
