-- 1547_avachinskiy_track_hidden_pinachevo_merge.sql
--
-- Два маршрута из аудита хвостатых адресов (11.12.2026, Сыщик · SEO и GEO):
--   1. «Вулкан Авачинский» (-a6d00a8e) — битая линия снимается с показа;
--   2. «Пиначево–Центральный» (visitkamchatka-…) — склейка дубля, 301 на
--      маршрут с верным описанием.
-- Слово владельца 11.12: «добро» (оба пункта).
--
-- ── 1. Авачинский: линия, по которой нельзя идти ──────────────────────────
--
-- /routes/vulkan-avachinskiy-a6d00a8e (a6d00a8e-b2b9-4519-bf0f-d0b345902842,
-- источник visitkamchatka.ru, «official|вулкан авачинский|летний сезон»):
-- 161,8 км «вместе с подъездом», набор 3346 м, точек маршрута нет. Дальний
-- конец линии — в 76 км от вулкана, сама линия идёт через Микижу, Вилючинский
-- перевал и Мутновскую ГеоЭС. Турист или агент, взявший трек (карточка,
-- GPX /api/routes/{id}/export, MCP), уйдёт не туда. Настоящие восхождения
-- лежат по другим адресам (/routes/voshozhdenie-na-avachinskij-vulkan и др.),
-- карточка места /places/vulkan-avachinskij ссылается на них, а не на эту.
--
-- Снимаем скрытием, не удалением: is_visible = FALSE. Так же скрывали 867
-- (транслит-мусор) и 1492 (слитая запись). Все читатели маршрутов идут через
-- is_visible: VIEW agent_route_knowledge и v_kamchatka_routes_api отдают
-- флаг, а карточка (app/routes/[id]), GPX (app/api/routes/[id]/export),
-- offline-bundle, каталог (lib/routes/catalog-query), sitemap
-- (lib/seo/sitemap-entries), MCP (lib/mcp/connector-tools), /api/kamchatka-routes
-- и /api/agent-market/routes отфильтровывают FALSE. Адрес станет отвечать
-- 404 — не 308: слитой записи (merged_into_id) здесь нет, а «куда вести» —
-- решение после разбора линии, не догадка. Геометрия и описание не трогаются:
-- починка (настоящий трек до базы «Авачинский», без подъезда) вернёт запись
-- одним флагом.
--
-- Откат: UPDATE kamchatka_routes SET is_visible = TRUE WHERE id::text = '…';
-- только после починки линии.
--
-- ── 2. Пиначево: дубль линии → 301 ────────────────────────────────────────
--
-- /routes/visitkamchatka-pinachevo-centre (b5599a18-a776-4ab1-a918-c49ed9912a52)
-- и /routes/marshrut-pinachevo-tsentralnyy-25f624cb
-- (25f624cb-14df-4edd-8917-360bc844e382) — одна линия: 185 точек, 37,83 км,
-- старт 53.510099,158.760868, конец 53.352002,158.388969. У первой в описании
-- текст про Долину гейзеров и Кроноцкий заповедник (ошибка содержания), у
-- второй — верное описание (Налычевский парк, 37,8 км, набор 990 м) и уже есть
-- показы в Google. Остаётся вторая.
--
-- По образцу 1492 (склейка дубля, адрес слитой записи — 308 на выжившую через
-- merged_into_id, app/routes/[id]/page.tsx → resolveMergedRoute):
--   * туры оператора перевешиваются на выжившую;
--   * слитая запись скрывается и получает merged_into_id / merged_at.
-- Чем отличается от 1492: путевые точки НЕ переезжают. У слитой записи они
-- чужие (Козельский, Халактырский пляж — см. карточку 20.11), у выжившей
-- точка своя — Налычевская долина; тащить чужие точки на верную карточку
-- значило бы испортить её. Линия одна и та же — трек не переезжает.
-- Связь с утверждённым маршрутом парка (1468) у обеих записей своя и
-- остаётся как есть.
--
-- Идемпотентна: каждый шаг — по guard'ам (is_visible, merged_into_id IS NULL).

BEGIN;

-- ── 1. Авачинский: снять с показа ─────────────────────────────────────────
UPDATE kamchatka_routes
   SET is_visible = FALSE,
       updated_at = NOW()
 WHERE (   slug = 'vulkan-avachinskiy-a6d00a8e'
        OR COALESCE(ark_id, id)::text = 'a6d00a8e-b2b9-4519-bf0f-d0b345902842'
        OR id::text = 'a6d00a8e-b2b9-4519-bf0f-d0b345902842')
   AND is_visible IS NOT FALSE;

-- ── 2. Пиначево: туры → на выжившую, слитая запись скрыта ─────────────────
UPDATE operator_tours t
   SET route_id = l.id
  FROM kamchatka_routes h, kamchatka_routes l
 WHERE (   h.slug = 'visitkamchatka-pinachevo-centre'
        OR COALESCE(h.ark_id, h.id)::text = 'b5599a18-a776-4ab1-a918-c49ed9912a52')
   AND h.merged_into_id IS NULL
   AND (   l.slug = 'marshrut-pinachevo-tsentralnyy-25f624cb'
        OR COALESCE(l.ark_id, l.id)::text = '25f624cb-14df-4edd-8917-360bc844e382')
   AND l.merged_into_id IS NULL
   AND l.is_visible = TRUE
   AND t.route_id::text = h.id::text;

UPDATE kamchatka_routes h
   SET is_visible = FALSE,
       merged_into_id = l.id::text,
       merged_at = NOW(),
       updated_at = NOW()
  FROM kamchatka_routes l
 WHERE (   h.slug = 'visitkamchatka-pinachevo-centre'
        OR COALESCE(h.ark_id, h.id)::text = 'b5599a18-a776-4ab1-a918-c49ed9912a52')
   AND h.merged_into_id IS NULL
   AND (   l.slug = 'marshrut-pinachevo-tsentralnyy-25f624cb'
        OR COALESCE(l.ark_id, l.id)::text = '25f624cb-14df-4edd-8917-360bc844e382')
   AND l.merged_into_id IS NULL
   AND l.is_visible = TRUE
   AND h.id <> l.id;

-- ── Исход вслух: не нашли / не скрылось — называется, а не молчит ─────────
DO $$
DECLARE
  v_av_found   int;
  v_av_visible int;
  v_pin_found  int;
  v_pin_merged int;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE is_visible IS NOT FALSE)
    INTO v_av_found, v_av_visible
    FROM kamchatka_routes
   WHERE slug = 'vulkan-avachinskiy-a6d00a8e'
      OR COALESCE(ark_id, id)::text = 'a6d00a8e-b2b9-4519-bf0f-d0b345902842'
      OR id::text = 'a6d00a8e-b2b9-4519-bf0f-d0b345902842';
  IF v_av_found = 0 THEN
    RAISE WARNING '[1547] маршрут «Вулкан Авачинский» (a6d00a8e) не найден — снимать нечего';
  ELSIF v_av_visible > 0 THEN
    RAISE WARNING '[1547] «Вулкан Авачинский» (a6d00a8e) остался на витрине — сверить';
  ELSE
    RAISE NOTICE '[1547] «Вулкан Авачинский» (a6d00a8e) снят с показа';
  END IF;

  SELECT count(*), count(*) FILTER (WHERE merged_into_id IS NOT NULL AND is_visible = FALSE)
    INTO v_pin_found, v_pin_merged
    FROM kamchatka_routes
   WHERE slug = 'visitkamchatka-pinachevo-centre'
      OR COALESCE(ark_id, id)::text = 'b5599a18-a776-4ab1-a918-c49ed9912a52';
  IF v_pin_found = 0 THEN
    RAISE WARNING '[1547] маршрут visitkamchatka-pinachevo-centre не найден — склеивать нечего';
  ELSIF v_pin_merged = 0 THEN
    RAISE WARNING '[1547] visitkamchatka-pinachevo-centre не слит в marshrut-pinachevo-tsentralnyy-25f624cb — выжившей нет или она скрыта, сверить';
  ELSE
    RAISE NOTICE '[1547] visitkamchatka-pinachevo-centre слит в marshrut-pinachevo-tsentralnyy-25f624cb (308 по merged_into_id)';
  END IF;
END $$;

COMMIT;
