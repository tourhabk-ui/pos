-- 1626: «Лагуна Экспедиция» — даты одиннадцати туров по календарю на сайте компании
-- Created: 2026-12-29
--
-- ── Основание ─────────────────────────────────────────────────────────────
-- Слово владельца 29.12 «1» — на предложение «привести даты этих девяти туров
-- к календарю на сайте „Лагуны“»; его же «да» того же дня — на вопрос, открыть ли
-- по этому календарю зиму у «Каньона Опасного» и «Мыс Маячный + Халактырский
-- пляж». Страницы туров прочитаны 29.12.2026.
--
-- Девять страниц из двенадцати прочитанных показывали время по Гринвичу, на 12 часов
-- раньше камчатского: выезд 31 марта в 10:00 стоял как «30 марта, 22:00».
-- Здесь — дни по Камчатке.
--
-- ── Что меняется ──────────────────────────────────────────────────────────
--   1. Зимние даты пяти туров, закрытые Ведаром по оценке (1421: «зимой тур по
--      его описанию под вопросом»), открываются в дни, на которые у компании
--      стоит выезд:
--        31189 «На край света (мыс Маячный)»       — по 31.03.2027, каждый день;
--        31190 «Мыс Маячный + Халактырский пляж»   — по 31.03.2027, каждый день;
--        40466 «…экспедиция в каньон Опасный»      — каждый день;
--        40527 «Облёт вулканов Мутновский и Горелый…» — со 02.01.2027;
--        48333 «Облёт Авачинской бухты…»            — со 02.01.2027.
--      У обоих облётов выездов 31.12 и 01.01 на сайте нет — эти дни остаются
--      закрыты. У 31189 и 31190 после 31.03 выездов нет — апрель остаётся закрыт.
--   2. Сезон двух снегоходных туров — до 30.04.2027 (было 10.04: своих дат у
--      компании не было, окно взято у её зимнего маршрута, 1420):
--        37961 «За снегоходом на Мыс Маячный»,
--        43834 «Два вулкана (Авачинский перевал)…».
--      Добавлены даты 11–30.04.2027.
--   3. 01.01.2027 закрывается у четырёх туров — выезда в этот день у компании
--      нет: 37900 «Конная прогулка», 37910 «Первый рассвет», 43781
--      «Зеленовские озерки», 49144 «Охотское море». Признака `platform` у
--      этого закрытия нет: он значит «Ведар закрыл по описанию тура», а здесь
--      день не стоит в календаре самой компании.
--
-- ── Чего здесь нет, и это намеренно ───────────────────────────────────────
--   • 30.12.2026: к выкату этот день по Камчатке уже идёт. Даты открываются
--     только с завтрашнего дня.
--
-- ── Слово компании сильнее ────────────────────────────────────────────────
-- Открывается только дата, закрытая Ведаром (`closed_by = 'platform'`); сезон
-- меняется, только если стоит прежний и правка сезона не ждёт проверки, и
-- апрельские даты добавляются только вместе с ним;
-- закрывается только дата, которую компания не трогала и на которую нет ни
-- брони, ни удержания мест (условие 1421). Число мест на открытых датах —
-- вместимость тура, его назвал Ведар: метка 1543 ставится.
--
-- IDEMPOTENT: повтор ничего не меняет. Исход — WARNING в конце.

BEGIN;

CREATE TEMP TABLE _lag2912_open (slug text PRIMARY KEY, first_day date, last_day date) ON COMMIT DROP;
INSERT INTO _lag2912_open VALUES
  ('lagexp-mys-mayachnyj-khalaktyrskij-plyazh', DATE '2026-12-31', DATE '2027-03-31'),
  ('lagexp-kanon-opasnyj', DATE '2026-12-31', DATE '2027-04-30'),
  ('lagexp-na-kraj-sveta-mys-mayachnyj', DATE '2026-12-31', DATE '2027-03-31'),
  ('lagexp-obljot-vulkanov-vilyuchinskij-mutnovskij-i-gorelyj-vertoljotnaya-ekskursiya', DATE '2027-01-02', DATE '2027-04-30'),
  ('lagexp-obljot-avachinskoj-bukhty-i-avachinskogo-vulkana-timonovskie-istochniki', DATE '2027-01-02', DATE '2027-04-30');

CREATE TEMP TABLE _lag2912_season (slug text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _lag2912_season VALUES ('lagexp-mys-mayachnyj'), ('lagexp-dva-vulkana-avachinskij-pereval');

-- Туры, сезон которых продлила эта миграция: апрельские даты — только им.
CREATE TEMP TABLE _lag2912_extended (id bigint PRIMARY KEY, seats int) ON COMMIT DROP;

CREATE TEMP TABLE _lag2912_jan1 (slug text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _lag2912_jan1 VALUES
  ('lagexp-konnaya-progulka'), ('lagexp-pervyj-rassvet'), ('lagexp-zelenovskie-ozerki'), ('lagexp-okhotskoe-more');

DO $$
DECLARE
  v_reason CONSTANT text := 'На сайте компании 29.12.2026 выезда в этот день нет. Если тур ходит — откройте дату.';
  v_today CONSTANT date := (NOW() AT TIME ZONE 'Asia/Kamchatka')::date;
  v_tours int;
  v_opened int;
  v_season int;
  v_added int;
  v_closed int;
BEGIN
  SELECT COUNT(*) INTO v_tours
    FROM operator_tours t
    JOIN partners p ON p.id::text = t.operator_id::text AND p.slug = 'laguna-expedition'
   WHERE t.deleted_at IS NULL
     AND t.slug IN (SELECT slug FROM _lag2912_open UNION SELECT slug FROM _lag2912_season UNION SELECT slug FROM _lag2912_jan1);

  -- 1. Открыть закрытое Ведаром. Признак закрытия стирает триггер 1435.
  UPDATE tour_availability ta
     SET is_cancelled = FALSE, cancellation_reason = NULL,
         slots_origin = CASE WHEN ta.available_slots = t.max_participants THEN 'platform_capacity' ELSE ta.slots_origin END,
         updated_at = NOW()
    FROM operator_tours t
    JOIN partners p ON p.id::text = t.operator_id::text AND p.slug = 'laguna-expedition'
    JOIN _lag2912_open o ON o.slug = t.slug
   WHERE t.id::text = ta.operator_tour_id::text AND t.deleted_at IS NULL
     AND ta.date BETWEEN o.first_day AND o.last_day AND ta.date > v_today
     AND ta.deleted_at IS NULL AND ta.is_cancelled IS TRUE AND ta.closed_by = 'platform';
  GET DIAGNOSTICS v_opened = ROW_COUNT;

  -- 2. Сезон до 30.04 и даты к нему.
  WITH ext AS (
  UPDATE operator_tours t
     SET season_end = DATE '2027-04-30', updated_at = NOW()
    FROM partners p, _lag2912_season s
   WHERE p.id::text = t.operator_id::text AND p.slug = 'laguna-expedition'
     AND t.slug = s.slug AND t.deleted_at IS NULL
     AND t.season_end = DATE '2027-04-10'
     AND NOT EXISTS (
       SELECT 1 FROM operator_tour_edits e
        WHERE e.tour_id::text = t.id::text AND e.moderation_status = 'pending'
          AND (e.patch ? 'season_end' OR e.patch ? 'season_start'))
  RETURNING t.id, t.max_participants, COALESCE(t.is_published, FALSE) AND COALESCE(t.is_active, FALSE) AS live
  )
  INSERT INTO _lag2912_extended SELECT id, CASE WHEN live THEN max_participants END FROM ext;
  GET DIAGNOSTICS v_season = ROW_COUNT;

  INSERT INTO tour_availability (operator_tour_id, date, day_of_week, available_slots, slots_origin)
  SELECT x.id, g::date, EXTRACT(DOW FROM g)::int, x.seats, 'platform_capacity'
    FROM _lag2912_extended x
   CROSS JOIN generate_series(TIMESTAMP '2027-04-11', TIMESTAMP '2027-04-30', INTERVAL '1 day') AS g
   WHERE x.seats >= 1 AND g::date > v_today
  ON CONFLICT (operator_tour_id, date) DO NOTHING;
  GET DIAGNOSTICS v_added = ROW_COUNT;

  -- 3. Закрыть 01.01.2027.
  UPDATE tour_availability ta
     SET is_cancelled = TRUE, cancellation_reason = v_reason, updated_at = NOW()
    FROM operator_tours t
    JOIN partners p ON p.id::text = t.operator_id::text AND p.slug = 'laguna-expedition'
    JOIN _lag2912_jan1 j ON j.slug = t.slug
   WHERE t.id::text = ta.operator_tour_id::text AND t.deleted_at IS NULL
     AND ta.date = DATE '2027-01-01'
     AND ta.deleted_at IS NULL AND NOT COALESCE(ta.is_cancelled, FALSE)
     AND ta.created_at IS NOT NULL AND ta.updated_at IS NOT NULL
     AND ta.updated_at <= ta.created_at + INTERVAL '1 minute'
     AND COALESCE(ta.booked_slots, 0) = 0
     AND NOT EXISTS (
       SELECT 1 FROM tour_seat_holds h
        WHERE h.tour_id = ta.operator_tour_id AND h.hold_date = ta.date AND h.released_at IS NULL)
     AND NOT EXISTS (
       SELECT 1 FROM operator_bookings b
        WHERE b.operator_tour_id = ta.operator_tour_id
          AND b.booking_status NOT IN ('cancelled', 'rejected') AND b.deleted_at IS NULL
          AND ta.date BETWEEN b.booking_date AND COALESCE(b.end_date, b.booking_date));
  GET DIAGNOSTICS v_closed = ROW_COUNT;

  RAISE WARNING '[1626] «Лагуна Экспедиция»: туров из одиннадцати %, открыто зимних дат %, сезон продлён у %, дат добавлено %, закрыто 01.01.2027 у %',
    v_tours, v_opened, v_season, v_added, v_closed;
END $$;

COMMIT;

-- Rollback:
-- BEGIN;
-- UPDATE tour_availability SET is_cancelled = FALSE, cancellation_reason = NULL
--  WHERE cancellation_reason = 'На сайте компании 29.12.2026 выезда в этот день нет. Если тур ходит — откройте дату.';
-- Даты пунктов 1 и 2 закрывает компания в кабинете или стоп-продажа.
-- COMMIT;
