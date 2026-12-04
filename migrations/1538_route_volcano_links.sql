-- 1538: маршрут относится к вулкану — привязка поимённо (#4087).
--
-- 03.12 МЧС: «Вулкан Мутновский: не приближаться». Запрет подходить к
-- вулкану (охват named, 1301) красит сам вулкан, места, привязанные к нему
-- поимённо (place_volcano_links, 1029), и маршруты, у которых такое место —
-- путевая точка (связь не «рядом»). Место «Скитур на Мутновский вулкан»
-- привязано и стало красным, а одноимённый маршрут ответил «Идти,
-- предупреждений нет»: путевой точки у вулкана у него нет, а вулкан в
-- названии маршрута связью не считался. Сезон скитура — зима, сейчас.
--
-- Привязка поимённая, как у мест: выводить её из расстояния или из одного
-- совпадения слов автоматом ЗАПРЕЩЕНО тем же правилом (§4.1, шапка 1029).
-- Каждая строка — решение человека; первая — по слову владельца 04.12
-- («1 и 2 да» на разбор #4087).
--
-- route_id — kamchatka_routes.id текстом, volcano_place_id — places.id
-- текстом (на проде places.id TEXT, шапка 849). FK нет, как в 1029:
-- целостность держит вставка — строка ложится, только если обе записи есть и
-- названия совпадают с ожидаемыми.
--
-- Читатели: VOLCANO_SCOPED_SQL (lib/services/safety/alert-place-scope.ts) —
-- тревога вулкана доходит до маршрута; коды вулкана на маршруте
-- (lib/routes/collect-signals.ts, loadVolcanoes). Сторож — сцены
-- «маршрут, привязанный к вулкану поимённо» в
-- tests/integration/alert-place-scope.pg.test.ts.

CREATE TABLE IF NOT EXISTS route_volcano_links (
  route_id         TEXT NOT NULL,
  volcano_place_id TEXT NOT NULL,
  -- Почему маршрут относится к вулкану — словами. Пустой причины не бывает.
  reason           TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (route_id, volcano_place_id)
);

CREATE INDEX IF NOT EXISTS idx_route_volcano_links_volcano ON route_volcano_links (volcano_place_id);

WITH wanted(route_id, route_title, volcano_place_id, volcano_name, reason) AS (
  VALUES
    ('206a94d3-3cc2-4c89-b5b0-25ad844fe1d6', 'Скитур на Мутновский вулкан',
     'acb8f5d3-9b44-48ec-9a81-1c8c71e451b9', 'Вулкан Мутновский',
     'вулкан назван в названии маршрута, восхождение на него; слово владельца 04.12 (#4087)')
)
INSERT INTO route_volcano_links (route_id, volcano_place_id, reason)
SELECT w.route_id, w.volcano_place_id, w.reason
  FROM wanted w
  JOIN kamchatka_routes r ON r.id::text = w.route_id::text AND r.title = w.route_title
  JOIN places v ON v.id::text = w.volcano_place_id::text AND v.name = w.volcano_name
ON CONFLICT (route_id, volcano_place_id) DO NOTHING;

-- Не легла строка — не молчим: название сменилось или записи нет (§4.0).
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM route_volcano_links;
  IF n < 1 THEN
    RAISE WARNING '[1538] привязок маршрутов к вулкану 0 из 1 — маршрут или вулкан не найден или переименован, сверить #4087';
  END IF;
END $$;
