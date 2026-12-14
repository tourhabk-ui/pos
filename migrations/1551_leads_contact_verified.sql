-- 1551: подтверждение контакта заявки с формы (правило владельца 11.12, «да» 14.12).
--
-- ── Зачем ─────────────────────────────────────────────────────────────────
-- Форма заявки открыта без входа (решение 1(b) от 11.12): имя и телефон
-- вводит кто угодно, и до этой миграции заявка с формы сразу уходила
-- адресату — с чужим номером, опечаткой или номером-шуткой. Правило
-- владельца: после отправки турист подтверждает контакт кодом или ссылкой в
-- боте MAX или Telegram; неподтверждённая заявка остаётся у администратора
-- и операторам не уходит — ни лично, ни в кабинет, ни очередью, ни передачей
-- через сутки молчания.
--
-- ── Что пишет миграция ────────────────────────────────────────────────────
--   • contact_verify_required — заявке нужно подтверждение контакта. Ставит
--     её дверь при записи (форма сайта, вопрос о дате, MCP). FALSE у всех
--     прежних заявок и у дверей, которые подтверждения ещё не спрашивают:
--     их поведение не меняется.
--   • contact_verified_at / contact_verified_via — когда и в каком боте
--     подтверждён контакт ('max' | 'telegram'). У заявки из чата Кузьмича
--     (контакт взят из мессенджера после «Согласен») ставятся при записи.
--   • contact_verify_token_hash / contact_verify_expires_at — хэш одноразового
--     кода ссылки lv_<код> (сам код в базе не лежит) и срок его жизни.
--
-- Идемпотентна, без BEGIN/COMMIT. Данные прежних заявок не меняются.

ALTER TABLE leads ADD COLUMN IF NOT EXISTS contact_verify_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS contact_verified_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS contact_verified_via TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS contact_verify_token_hash TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS contact_verify_expires_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_contact_verified_via_check') THEN
    ALTER TABLE leads ADD CONSTRAINT leads_contact_verified_via_check
      CHECK (contact_verified_via IS NULL OR contact_verified_via IN ('max', 'telegram'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS leads_contact_verify_token_hash_uidx
  ON leads (contact_verify_token_hash) WHERE contact_verify_token_hash IS NOT NULL;

-- Неподтверждённые заявки — короткий частичный индекс для экрана администратора и очереди.
CREATE INDEX IF NOT EXISTS leads_contact_unverified_idx
  ON leads (created_at) WHERE contact_verify_required AND contact_verified_at IS NULL;

COMMENT ON COLUMN leads.contact_verify_required IS 'Заявке нужно подтверждение контакта в боте MAX/Telegram (1551). До подтверждения — только администратору.';
COMMENT ON COLUMN leads.contact_verified_at IS 'Когда контакт подтверждён в боте или взят из мессенджера (1551).';
