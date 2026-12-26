-- 1582: PR-студия Ведара, этап 1 — фундамент реестра (слово владельца 26.12:
--       «го» на концепт закрытой PR-студии, чат Гло [t1003u]).
-- Created: 2026-12-26
--
-- ── Зачем ─────────────────────────────────────────────────────────────────
--
-- Реестр внешних публикаций сейчас ведётся руками в publications-list.md:
-- разделы дописывались кусками с ноября, и по нему не видно, что вышло, куда
-- и с какой UTM. Студия переносит реестр в БД, а канонические черновики
-- статей хранит отдельно, вместе с результатом кодового линтера.
--
-- ── Что здесь ─────────────────────────────────────────────────────────────
--
-- pr_materials — канонический материал студии: блоки статьи (blocks_json),
-- собранный текст для линтера (body_text), связь с вышедшей статьёй
-- /articles, статус и результат линтера. UI и API появятся следующими PR;
-- эта миграция только заводит таблицы.
--
-- pr_publications — одна строка реестра: площадка, статус, даты, URL,
-- канон и UTM. source_key делает импорт publications-list.md
-- идемпотентным: повторный запуск не плодит дубли (ON CONFLICT DO NOTHING).
--
-- articles.id — UUID (848, baseline), поэтому article_id тоже UUID.
--
-- Номер 1582: 1581 занят открытым PR #4634 (migrations/1581_kekur_…).
--
-- IDEMPOTENT: CREATE ... IF NOT EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS pr_materials (
  id               BIGSERIAL   PRIMARY KEY,
  slug             TEXT        NOT NULL UNIQUE,
  title            TEXT        NOT NULL,
  lead             TEXT,
  -- Структурированные блоки канонической статьи: заголовок, заход, абзацы,
  -- чек-лист, таблица, живой виджет, вопрос читателям, оговорка.
  blocks_json      JSONB       NOT NULL DEFAULT '[]'::jsonb,
  -- Собранный или адаптированный текст, который прогоняет линтер.
  body_text        TEXT        NOT NULL DEFAULT '',
  article_id       UUID        REFERENCES articles(id) ON DELETE SET NULL,
  target_platform  TEXT        NOT NULL DEFAULT 'articles',
  status           TEXT        NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('idea', 'draft', 'pending_approval', 'approved', 'published', 'archived')),
  lint_result      JSONB       NOT NULL DEFAULT '{"ok":true,"blocking":[],"warnings":[]}'::jsonb,
  reviewer_comment TEXT,
  approved_by      TEXT,
  approved_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pr_materials_blocks_is_array CHECK (jsonb_typeof(blocks_json) = 'array'),
  CONSTRAINT pr_materials_lint_is_object CHECK (jsonb_typeof(lint_result) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_pr_materials_status
  ON pr_materials (status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_pr_materials_article
  ON pr_materials (article_id)
  WHERE article_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS pr_publications (
  id            BIGSERIAL   PRIMARY KEY,
  material_id   BIGINT      REFERENCES pr_materials(id) ON DELETE SET NULL,
  title         TEXT        NOT NULL,
  -- articles, dzen, vc, devto, x, max, vk, youtube_shorts, catalog, other …
  platform      TEXT        NOT NULL,
  status        TEXT        NOT NULL DEFAULT 'idea'
                CHECK (status IN ('idea', 'draft', 'pending_approval', 'approved', 'published', 'archived')),
  planned_at    TIMESTAMPTZ,
  published_at  TIMESTAMPTZ,
  url           TEXT,
  canonical_url TEXT,
  utm_source    TEXT,
  utm_medium    TEXT,
  utm_campaign  TEXT,
  approved_by   TEXT,
  notes         TEXT,
  -- Ключ идемпотентного импорта: publications-list:<нормализованный URL>
  -- или publications-list:nourl:<площадка>:<заголовок>.
  source_key    TEXT        UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pr_publications_material
  ON pr_publications (material_id)
  WHERE material_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pr_publications_platform_status
  ON pr_publications (platform, status, published_at DESC);

COMMENT ON TABLE pr_materials IS
  'PR-студия: канонические материалы и результат кодового линтера (1582)';
COMMENT ON TABLE pr_publications IS
  'PR-студия: реестр публикаций вместо publications-list.md, с UTM (1582)';
COMMENT ON COLUMN pr_publications.source_key IS
  'Ключ идемпотентного импорта из publications-list.md (1582)';

COMMIT;
