/**
 * lib/kuzmich/tool-schemas.ts
 *
 * Единый реестр инструментов Кузьмича — то немногое из идеи "MCP-слоя",
 * что применимо на нашем масштабе (без нового MCP-сервера/фреймворка).
 * До этого файла: JSON-схема аргументов существовала только для API модели
 * (KUZMICH_TOOLS в core.ts), а реальный парсинг в tool-loop.ts делал
 * `JSON.parse(...) as Record<string, string>` без проверки — битые или
 * неожиданные аргументы уходили прямо в executeTool.
 *
 * Реестр — одна точка правды: имя инструмента → { definition (JSON-схема
 * для API модели), schema (zod, для рантайм-валидации). KUZMICH_TOOLS
 * генерируется из реестра, а не дублируется руками.
 *
 * Решение по лишним полям: необъявленные в схеме поля молча отбрасываются
 * (стандартное поведение z.object() без .passthrough()) — ни один executor
 * их не читает, ошибкой это не считаем. Внешнему агенту о лишнем поле говорит
 * дверь MCP (lib/mcp/strict-args, #5112): там молчание читалось как «учтено».
 */

import { z } from 'zod';
import type { ToolDefinition } from '@/lib/ai/providers';
import { tourCountRefusal } from '@/lib/tours/compare-input';
import { problemsFromIssues, type InputProblem } from '@/lib/mcp/input-refusal';

/**
 * Строковое поле: допускает нестроковый JSON (число/bool → String(...)),
 * триммит и ОБРЕЗАЕТ (не отвергает) до максимума — превышение длины не
 * должно ломать вызов, который раньше "работал" без всякого лимита.
 * Пустая после trim строка остаётся невалидной (обязательное поле не может
 * быть пустым — на это и раньше нельзя было опереться).
 */
// У каждого `.refine` назван `path` (13.11): по нему отказ называет поле и
// по-английски (lib/mcp/input-refusal) — русские слова схемы поле уже называют,
// а английская половина без пути знала бы только «invalid value». Правило
// «нужно указать …» помечено `params: { missing: true }`: поле пропало, а не
// пришло негодным.
function looseString(max: number) {
  return z.preprocess(
    (v) => {
      if (v === undefined || v === null) return v;
      const s = typeof v === 'string' ? v : String(v);
      return s.trim().slice(0, max);
    },
    z.string().min(1),
  );
}

/**
 * Возрасты детей (make_trip_plan): как looseString, но массив сохраняет
 * признак списка — JSON-строкой: [0] → «[0]», [12] → «[12]», [] → «[]».
 *
 * looseString приводил массив через String(): [0] становился «0», [12] —
 * «12», и сервер не мог отличить однозначный список возрастов от голого
 * числа, где возраст и число детей неразличимы (ловушка MCP 29.10). А [] —
 * пустой строкой, и вызов падал отказом схемы. Длина не обрезается: обрезка
 * списка молча теряла бы ребёнка — длиннее предела отказ схемы, а не план.
 */
function agesString(max: number) {
  return z.preprocess(
    (v) => {
      if (v === undefined || v === null) return v;
      const s = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
      return s.trim();
    },
    z.string().min(1).max(max),
  );
}

/**
 * Синонимы имён аргументов у публичного MCP (02.10).
 *
 * Владелец прислал панель MCP: у get_place_info 13 ошибок из 87, у
 * get_tour_details 6, у get_tour_availability и get_guardian_context по 3.
 * «Места нет» пишется в журнал успехом, значит ошибки — отказы схемы:
 * чужой агент передаёт `place` туда, где ждём `name` (у соседнего
 * get_guardian_context поле места называется именно `place`), `tour_id`
 * вместо `tour`, `query` вместо `name`. Ответ «аргументы не прошли проверку»
 * для агента тупик: он не знает нашего имени поля.
 *
 * Синонимы принимаются и сводятся к одному каноническому имени ДО
 * исполнителя: исполнитель по-прежнему читает одно поле. В JSON-схеме для
 * модели объявлено только каноническое имя — синонимы не рекламируются,
 * они лишь не наказывают за угаданное. Список явный: угадывать любое поле
 * со строкой значило бы принять за название места, например, телефон.
 * Сторож: tests/unit/mcp-arg-aliases.test.ts.
 */
const PLACE_ALIASES = ['query', 'location', 'place_name', 'title'] as const;
const TOUR_ALIASES = ['tour_id', 'id', 'tour_name', 'title'] as const;
const DATE_FROM_ALIASES = ['from', 'start_date', 'date'] as const;

function aliasFields(names: readonly string[], max: number) {
  return Object.fromEntries(names.map(n => [n, looseString(max).optional()])) as Record<string, z.ZodOptional<ReturnType<typeof looseString>>>;
}

function firstOf(v: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const k of keys) {
    const x = v[k];
    if (typeof x === 'string' && x.length > 0) return x;
  }
  return undefined;
}

// ── search_kamchatka ──────────────────────────────────────────────────────
const searchKamchatkaSchema = z.object({
  query: looseString(300),
});

// ── get_tours ─────────────────────────────────────────────────────────────
const getToursSchema = z.object({
  activity_type: looseString(100).optional(),
  // Страница каталога (#2314): ответ на 11+ туров обрезал клиент MCP.
  page: looseString(3).optional(),
});

// ── get_tour_details ──────────────────────────────────────────────────────
// Полная карточка одного тура: описание, программа, точка сбора/логистика,
// что входит/не входит, что взять. Общий список (get_tours) их не отдаёт —
// иначе промпт раздувается. Ищем по названию/ключевому слову.
const getTourDetailsSchema = z.object({
  name: looseString(200).optional(),
  query: looseString(200).optional(),
  ...aliasFields(TOUR_ALIASES, 200),
}).transform(v => ({ name: firstOf(v, ['name', 'query', ...TOUR_ALIASES]) }))
  .refine(v => !!v.name, { path: ['name'], params: { missing: true }, message: 'нужно указать name (название или ключевое слово тура)' });

// ── get_guardian_context ──────────────────────────────────────────────────
// executeTool исторически принимает `place` ИЛИ `name` (args.place ?? args.name) —
// сохраняем эту терпимость, а не только объявленный в JSON-схеме `place`.
const getGuardianContextSchema = z.object({
  place: looseString(200).optional(),
  name: looseString(200).optional(),
  ...aliasFields(PLACE_ALIASES, 200),
}).transform(v => ({ place: firstOf(v, ['place', 'name', ...PLACE_ALIASES]) }))
  .refine(v => !!v.place, { path: ['place'], params: { missing: true }, message: 'нужно указать place (название места)' });

// ── get_place_info ────────────────────────────────────────────────────────
const getPlaceInfoSchema = z.object({
  name: looseString(200).optional(),
  place: looseString(200).optional(),
  ...aliasFields(PLACE_ALIASES, 200),
}).transform(v => ({ name: firstOf(v, ['name', 'place', ...PLACE_ALIASES]) }))
  .refine(v => !!v.name, { path: ['name'], params: { missing: true }, message: 'нужно указать name (название места)' });

// ── get_weather ───────────────────────────────────────────────────────────
// Место или точка (25.09): до этого схема была пустой, и спросить погоду на
// перевале было нельзя ничем — отвечал город. Исполнитель — weather-tool.
// Место под чужим именем (`location`, `city`) раньше терялось молча, и агент
// получал погоду Петропавловска вместо названного места (#5112).
const getWeatherSchema = z.object({
  place: looseString(200).optional(),
  name: looseString(200).optional(),
  city: looseString(200).optional(),
  ...aliasFields(PLACE_ALIASES, 200),
  lat: looseString(20).optional(),
  lng: looseString(20).optional(),
  days: looseString(2).optional(),
}).transform((v) => {
  const place = firstOf(v, ['place', 'name', 'city', ...PLACE_ALIASES]);
  return {
    ...(place ? { place } : {}), ...(v.lat ? { lat: v.lat } : {}), ...(v.lng ? { lng: v.lng } : {}), ...(v.days ? { days: v.days } : {}),
  };
});

// ── get_volcano_status ───────────────────────────────────────────────────
// Вулканы края по двум шкалам — KVERT и КФ ЕГС (25.09). Исполнитель —
// volcano-tool. Без имени — повышенные по любой шкале.
const getVolcanoStatusSchema = z.object({
  volcano: looseString(100).optional(),
});

const safetyStatusSchema = z.object({});

// ── get_flight_board ─────────────────────────────────────────────────────────
// Табло аэропорта Елизово (29.10, карт-бланш владельца, #2788). Исполнитель —
// flight-tool, источник — pkc.aero. Во внешний MCP не выдаётся (EXCLUDED_TOOLS).
const getFlightBoardSchema = z.object({
  flight: looseString(20).optional(),
  // «disrupted» (по умолчанию) — только задержки и отмены; «all» — ещё и ближайшие
  // рейсы табло (без номера рейса). Прочее значение — как «disrupted».
  scope: looseString(20).optional(),
});

// ── get_events ───────────────────────────────────────────────────────────────
// Спортивные события края (24.12): исполнитель — events-tool, данные — те же,
// что у страницы /events (открытые данные sport41.ru).
const getEventsSchema = z.object({
  date_from: looseString(40).optional(),
  date_to: looseString(40).optional(),
  query: looseString(100).optional(),
  free: looseString(20).optional(),
});

// ── make_trip_plan ──────────────────────────────────────────────────────────
// План поездки по дням («Мой план 2.0», A-2). Оба поля необязательны:
// без days — неделя, без interests — классика первой поездки.
const makeTripPlanSchema = z.object({
  // 40, а не 4 (разбор планера 14.11): «2 недели» резалось до «2 не» и
  // давало план на 3 дня, «1 день» отдыха — до «1 де» и «не разобрал».
  days: looseString(40).optional(),
  interests: looseString(300).optional(),
  // Когда ехать. Без него старт был зашит как «через месяц», и спросить план
  // на июль было нельзя ничем (19.09).
  when: looseString(40).optional(),
  // Как ехать и сколько дней отдыха (форма планера, решение владельца 26.09).
  // Слово свободное: «сам», «с гидом», «вперемешку» или self/operator/mixed —
  // разбирает trip-plan-tool; не понял — «вперемешку», как без поля.
  travel_style: looseString(40).optional(),
  rest_days: looseString(40).optional(),
  // Состав группы и уровень бюджета (#2223). Не названы — двое взрослых и
  // «комфорт», но допущение называется в ответе словами. Дети — возрасты
  // строкой «6, 10» или массивом [6, 10]; массив доходит до разборщика
  // JSON-строкой «[6,10]» (agesString), а не «6,10»: [12] однозначен, «12» —
  // нет (readChildren в trip-plan-tool, ловушка 29.10).
  adults: looseString(4).optional(),
  children: agesString(400).optional(),
  budget_tier: looseString(40).optional(),
});

// ── edit_trip_plan ─────────────────────────────────────────────────────────
// Правка сохранённого плана по его ID (#2224). Правка — структура, не
// свободный текст: действие, номер дня, место, интерес, уровень жилья.
// Разбирает trip-plan-tool (readPlanEdit), отказ — словами.
const editTripPlanSchema = z.object({
  plan_id: looseString(60),
  action: looseString(40),
  day: looseString(4).optional(),
  to_day: looseString(4).optional(),
  interest: looseString(100).optional(),
  lodging: looseString(40).optional(),
  delay_days: looseString(4).optional(),
  keep_return: looseString(10).optional(),
  // Состав и даты (аудит 07.11, M4) — теми же полями и правилами, что у
  // make_trip_plan: возрасты детей — agesString, даты — разбор `when`.
  adults: looseString(4).optional(),
  children: agesString(400).optional(),
  start_date: looseString(60).optional(),
  shift_days: looseString(6).optional(),
});

// ── get_tour_availability ───────────────────────────────────────────────────
// Свободные даты и места тура (Эволюция 3.0, п.4). Даты/числа приходят
// строками (как все args) — executor валидирует и клампит сам.
const getTourAvailabilitySchema = z.object({
  tour: looseString(200).optional(),
  name: looseString(200).optional(),
  query: looseString(200).optional(),
  ...aliasFields(TOUR_ALIASES, 200),
  date_from: looseString(20).optional(),
  ...aliasFields(DATE_FROM_ALIASES, 20),
  days: looseString(10).optional(),
  people: looseString(10).optional(),
}).transform(v => ({
  tour: firstOf(v, ['tour', 'name', 'query', ...TOUR_ALIASES]),
  date_from: firstOf(v, ['date_from', ...DATE_FROM_ALIASES]),
  days: v.days,
  people: v.people,
}))
  .refine(v => !!v.tour, { path: ['tour'], params: { missing: true }, message: 'нужно указать tour (название, ключевое слово или ID тура)' });

// ── compare_tours ─────────────────────────────────────────────────────────
// 2–4 тура рядом по тому, что важно человеку (слово владельца 29.10).
// Синонимы: tour_ids — имя поля у SDK-инструмента сравнения, его агенты
// угадывают первым; ids и tour_list — по образцу TOUR_ALIASES.
const COMPARE_TOURS_ALIASES = ['tour_ids', 'ids', 'tour_list'] as const;

/**
 * Список строкой. Массив (агент передал [61, 70]) сохраняется как «61; 70»:
 * признак списка не теряется (как у agesString). Не обрезается: обрезка
 * молча потеряла бы тур — длиннее предела отказ схемы.
 */
function listString(max: number) {
  return z.preprocess(
    (v) => {
      if (v === undefined || v === null) return v;
      if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean).join('; ');
      return String(v).trim();
    },
    z.string().min(1).max(max),
  );
}

// Даты сравнение не принимает (итог — на даты, названные в каждой строке), но
// агент по образцу get_tour_availability её передаёт: date и её синонимы
// принимаются, чтобы исполнитель назвал их в ответе, а не потерял молча
// (ревью 29.10).
const compareToursSchema = z.object({
  tours: listString(600).optional(),
  ...Object.fromEntries(COMPARE_TOURS_ALIASES.map((n) => [n, listString(600).optional()])) as Record<string, z.ZodOptional<ReturnType<typeof listString>>>,
  criteria: listString(300).optional(),
  people: looseString(10).optional(),
  date_from: looseString(20).optional(),
  ...aliasFields(DATE_FROM_ALIASES, 20),
}).transform((v) => {
  const date = firstOf(v, ['date', 'date_from', ...DATE_FROM_ALIASES]);
  return {
    tours: firstOf(v, ['tours', ...COMPARE_TOURS_ALIASES]),
    ...(v.criteria ? { criteria: v.criteria as string } : {}),
    ...(v.people ? { people: v.people as string } : {}),
    ...(date ? { date } : {}),
  };
})
  .refine((v) => !!v.tours, { path: ['tours'], params: { missing: true }, message: 'нужно указать tours: 2–3 тура номерами через запятую («61, 70») или названиями через «;»' })
  .superRefine((v, ctx) => {
    const refusal = v.tours ? tourCountRefusal(v.tours) : null;
    if (refusal) ctx.addIssue({ code: 'custom', path: ['tours'], message: refusal });
  });

// ── search_taaft ──────────────────────────────────────────────────────────
// executeTool принимает `task` ИЛИ `query` (args.task ?? args.query).
const searchTaaftSchema = z.object({
  task: looseString(300).optional(),
  query: looseString(300).optional(),
}).refine(v => !!(v.task || v.query), { path: ['task'], params: { missing: true }, message: 'нужно указать task (что нужно сделать)' });

// ── search_accommodations ───────────────────────────────────────────────────
// Все фильтры необязательны — без них отдаём топ по рейтингу. price_max
// приходит строкой (как и прочие args), executor коэрсит через Number().
const searchAccommodationsSchema = z.object({
  zone: looseString(100).optional(),
  type: looseString(50).optional(),
  price_max: looseString(20).optional(),
});

// ── search_gear ─────────────────────────────────────────────────────────────
// Прокат снаряжения. Все фильтры необязательны — без них топ по рейтингу.
const searchGearSchema = z.object({
  query: looseString(100).optional(),
  category: looseString(50).optional(),
  price_max: looseString(20).optional(),
});

// ── search_transfers ────────────────────────────────────────────────────────
// Машина целиком под заказ — прайс перевозчиков (1185; владелец 13.10:
// «бронируют целую машину а не место в ней»). Фильтр один — направление, без
// него весь прайс. Окно дат и число мест (from, to, seats) ушли вместе с
// продажей мест; агент со старой схемой получит прайс, а не отказ — лишние
// поля z.object отбрасывает.
const searchTransfersSchema = z.object({
  place: looseString(100).optional(),
});

// ── search_car_rental ───────────────────────────────────────────────────────
// Прокат автомобилей — машина БЕЗ водителя за сутки у прокатчиков платформы
// (схема 1317, владелец 23.10 «пока берем аренду автомобилей и трансфер»).
// Не трансфер: там машина с водителем целиком (search_transfers). Фильтр
// один — слово о машине (вид, модель, «с водителем»); без него — весь прайс.
const searchCarRentalSchema = z.object({
  query: looseString(80).optional(),
  type: z.enum(['car', 'suv', 'minibus', 'offroad_truck', 'vahtovka']).optional().catch(undefined),
  date_from: looseString(10).optional(),
  date_to: looseString(10).optional(),
});

interface ToolSpec {
  definition: ToolDefinition;
  schema: z.ZodTypeAny;
}

export const TOOL_REGISTRY: Record<string, ToolSpec> = {
  search_kamchatka: {
    definition: {
      type: 'function',
      function: {
        name: 'search_kamchatka',
        description: 'Поиск в интернете по чужим сайтам о Камчатке: цены, адреса, телефоны, расписание, отзывы — то, чего нет в данных Ведара. Зови, когда нужного факта нет ни в одном инструменте Ведара. Найденное платформа не проверяла: говори, что это из интернета, и не выдавай за данные Ведара.',
        parameters: { type: 'object', properties: { query: { type: 'string', description: 'Поисковый запрос' } }, required: ['query'] },
      },
    },
    schema: searchKamchatkaSchema,
  },
  get_tours: {
    definition: {
      type: 'function',
      function: {
        name: 'get_tours',
        description: 'Получить активные туры из платформы Ведар с ценами и датами. Используй когда турист спрашивает о конкретных турах или программах. У каждого тура — компания; порядок — правило платформы, названное в ответе (сначала со свободными местами по ближайшей дате, остальные раз в сутки по жребию), а не рекомендация.',
        parameters: {
          type: 'object',
          properties: {
            activity_type: { type: 'string', description: 'Фильтр по типу: рыбалка, вулканы, медведи, гейзеры, трекинг и т.д. Ищет вид отдыха и слово в названии, месте, кратком описании и главном месте тура, а отдельным блоком «не проверено» даёт туры, где слово есть только в полном описании или программе (что это за упоминание, уточни через get_tour_details); имена компаний и гидов не ищет.' },
            page: { type: 'string', description: 'Страница каталога по 7 туров, с 1. В конце ответа сказано, сколько страниц и какая следующая.' },
          },
          required: [],
        },
      },
    },
    schema: getToursSchema,
  },
  get_tour_details: {
    definition: {
      type: 'function',
      function: {
        name: 'get_tour_details',
        description: 'Полные детали КОНКРЕТНОГО тура: описание, программа, точка сбора и логистика (старт/забор), что входит и не входит, что взять с собой. Используй ВСЕГДА, когда турист спрашивает про конкретный тур — что там по программе, откуда стартуют, где сбор, что взять. Не выдумывай эти детали сам — бери отсюда. Назвал компанию или гида, продающих туры, — ответ: список туров и адрес их страницы, а не один тур (имя из общих слов или только часть имени — в списке и туры других компаний по тем же словам). Совпала только часть слов запроса — ответ так и говорит и даёт список: не называй эти туры подходящими.',
        parameters: { type: 'object', properties: { name: { type: 'string', description: 'Название тура, номер, ключевое слово или имя компании либо гида — так, как назвал человек' } }, required: ['name'] },
      },
    },
    schema: getTourDetailsSchema,
  },
  get_guardian_context: {
    definition: {
      type: 'function',
      function: {
        name: 'get_guardian_context',
        description: 'Получить полный контекст места как Хранитель: статус (открыто/закрыто), реалтайм алерты КБГС РАН, опасности, загрузка, традиционные знания о месте. Места с таким названием нет, а маршрут каталога есть — оценка маршрута на сегодня (идти / осторожно / не сегодня) с причиной, та же, что на его карточке, и условия посещения его охраняемой территории (разрешение парка), как они записаны в базе. Нет и маршрута по точным словам, а похожее название в каталоге есть — назовёт его с пометкой о неточном совпадении. Используй ВСЕГДА когда спрашивают о конкретном месте, вулкане, озере, маршруте, источнике Камчатки.',
        parameters: { type: 'object', properties: { place: { type: 'string', description: 'Название места или объекта' } }, required: ['place'] },
      },
    },
    schema: getGuardianContextSchema,
  },
  get_place_info: {
    definition: {
      type: 'function',
      function: {
        name: 'get_place_info',
        description: 'Найти базовую информацию о месте из базы данных: тип, координаты, ссылка на страницу места на сайте (её и давай, когда просят ссылку или координаты). Отдаёт все предложения туров к месту с компанией у каждого; порядок — правило платформы, названное в ответе. Строки «История места» — записи о прошлом с годом и источником, а не нынешнее состояние; строк нет — записей нет. Места с таким названием нет, а маршрут каталога есть — назовёт маршрут, его данные и условия посещения его охраняемой территории (разрешение парка); есть только похожее название маршрута — назовёт его подсказкой. Для полного контекста с безопасностью и алертами — get_guardian_context.',
        parameters: { type: 'object', properties: { name: { type: 'string', description: 'Название объекта' } }, required: ['name'] },
      },
    },
    schema: getPlaceInfoSchema,
  },
  get_weather: {
    definition: {
      type: 'function',
      function: {
        name: 'get_weather',
        description: 'Прогноз погоды по дням (Open-Meteo) для места Камчатки по имени или для любой точки по координатам. Без аргументов — Петропавловск-Камчатский; в горах погода другая, поэтому место лучше назвать.',
        parameters: {
          type: 'object',
          properties: {
            place: { type: 'string', description: 'Название места так, как его назвал человек; ищется в справочнике платформы.' },
            lat: { type: 'string', description: 'Широта в градусах — из вопроса человека или из ответа другого инструмента. Вместе с lng; координаты главнее названия.' },
            lng: { type: 'string', description: 'Долгота в градусах — оттуда же, откуда широта. Вместе с lat.' },
            days: { type: 'string', description: 'Сколько дней прогноза, 1–7; по умолчанию 3.' },
          },
          required: [],
        },
      },
    },
    schema: getWeatherSchema,
  },
  get_volcano_status: {
    definition: {
      type: 'function',
      function: {
        name: 'get_volcano_status',
        description: 'Вулканическая активность Камчатки по двум шкалам: авиационный код KVERT (пепел) и сводка сейсмичности КФ ЕГС РАН. Без названия — вулканы, повышенные хотя бы по одной шкале; с названием — этот вулкан по обеим. Для безопасности конкретного места и маршрута — get_guardian_context.',
        parameters: {
          type: 'object',
          properties: {
            volcano: { type: 'string', description: 'Название вулкана так, как его назвал человек. Пусто — все повышенные.' },
          },
          required: [],
        },
      },
    },
    schema: getVolcanoStatusSchema,
  },
  get_flight_board: {
    definition: {
      type: 'function',
      function: {
        name: 'get_flight_board',
        description: 'Табло аэропорта Елизово (Петропавловск-Камчатский, PKC) с официального сайта аэропорта: задержки, отмены, ожидаемое время вылета и прилёта. С номером рейса — этот рейс; без номера — задержанные и отменённые. Причину задержки табло не называет — не придумывай её.',
        parameters: {
          type: 'object',
          properties: {
            flight: { type: 'string', description: 'Номер рейса так, как его назвал человек, например «SU 1731» или «HZ-5685». Пусто — все задержки и отмены.' },
            scope: { type: 'string', enum: ['disrupted', 'all'], description: 'Без номера рейса: disrupted (по умолчанию) — только задержки и отмены; all — ещё и ближайшие вылеты и прилёты табло (список ограничен).' },
          },
          required: [],
        },
      },
    },
    schema: getFlightBoardSchema,
  },
  get_events: {
    definition: {
      type: 'function',
      function: {
        name: 'get_events',
        description: 'Спортивные события Камчатки по дням: соревнования, массовые катания, лыжи, экскурсии по спорткомплексам — время, площадка, платно или бесплатно, ссылка на событие (открытые данные sport41.ru, те же, что на странице /events). Используй, когда спрашивают, что происходит, куда сходить или чем заняться в городе в такие-то дни. Концертов, выставок и ярмарок в этих данных нет — так и скажи, не придумывай.',
        parameters: {
          type: 'object',
          properties: {
            date_from: { type: 'string', description: 'Первый день, ГГГГ-ММ-ДД по Камчатке. «На выходных» — переведи в даты сам. Без date_to — только этот день. Пусто — с сегодняшнего.' },
            date_to: { type: 'string', description: 'Последний день включительно, ГГГГ-ММ-ДД.' },
            query: { type: 'string', description: 'Вид спорта, занятие или площадка словами человека. Пусто — все события.' },
            free: { type: 'string', enum: ['true', 'false'], description: 'true — только события с бесплатным участием.' },
          },
          required: [],
        },
      },
    },
    schema: getEventsSchema,
  },
  search_accommodations: {
    definition: {
      type: 'function',
      function: {
        name: 'search_accommodations',
        description: 'Найти жильё на Камчатке (гостиницы, базы, глэмпинг, дома) из платформы Ведар с ценами и адресами. Используй когда турист спрашивает где остановиться, переночевать, снять жильё.',
        parameters: {
          type: 'object',
          properties: {
            zone: { type: 'string', description: 'Зона расположения — город, долина или курорт, как их назвал человек' },
            type: { type: 'string', description: 'Тип жилья: hotel, hostel, guesthouse, glamping, apartment, cottage' },
            price_max: { type: 'string', description: 'Максимальная цена за ночь в рублях' },
          },
          required: [],
        },
      },
    },
    schema: searchAccommodationsSchema,
  },
  search_transfers: {
    definition: {
      type: 'function',
      function: {
        name: 'search_transfers',
        description: 'Трансфер по Камчатке — машина целиком под заказ у перевозчика (вахтовки, микроавтобусы, джипы): прайс по направлениям или за час и за день работы машины, цена за машину целиком, не за место. Используй, когда турист спрашивает, как доехать, есть ли трансфер или заброска, сколько стоит вахтовка, микроавтобус или джип к вулкану, источникам, озеру, в аэропорт. Места в машине платформа не продаёт: дату и направление задаёт заказчик, машину с перевозчиком подтверждает менеджер Ведара, расчёт — напрямую с перевозчиком. Рейсов, свободных мест и цен, которых нет в ответе, не выдумывай.',
        parameters: {
          type: 'object',
          properties: {
            place: { type: 'string', description: 'Куда или откуда — слово из вопроса человека: вулкан, озеро, река, посёлок; без него — весь прайс' },
          },
          required: [],
        },
      },
    },
    schema: searchTransfersSchema,
  },
  search_car_rental: {
    definition: {
      type: 'function',
      function: {
        name: 'search_car_rental',
        description: 'Прокат автомобилей на Камчатке — машина БЕЗ водителя у прокатчиков платформы: внедорожники, микроавтобусы, вездеходы; цена за сутки за машину по прайсу, залог, условия прокатчика; у части машин водитель возможен по желанию за отдельную плату. Используй ВСЕГДА, когда турист хочет арендовать или взять напрокат машину, авто, автомобиль, джип, внедорожник, 4x4, микроавтобус, вездеход, «rent a car», «car rental», «car hire», «SUV», спрашивает цену за сутки или залог — сначала этот поиск, не сторонние прокаты и не догадки. Машину за туриста не бронирует: заявка — формой на странице прокатчика, подтверждает менеджер Ведара, расчёт — напрямую с прокатчиком. Машин, цен и условий, которых нет в ответе, не выдумывай. Машина с водителем целиком — это трансфер, search_transfers.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Слово о машине из вопроса — вид (внедорожник, микроавтобус, вездеход), модель или «с водителем»; без него — весь прайс. Слова «аренда», «прокат», «rent a car» можно не убирать' },
            type: { type: 'string', enum: ['car', 'suv', 'minibus', 'offroad_truck', 'vahtovka'], description: 'Вид кузова, если известен: car — легковая, suv — внедорожник/4x4, minibus — микроавтобус, offroad_truck — вездеход, vahtovka — вахтовка' },
            date_from: { type: 'string', description: 'Начало проката, YYYY-MM-DD — для расчёта суток и суммы по прайсу' },
            date_to: { type: 'string', description: 'Конец проката, YYYY-MM-DD' },
          },
          required: [],
        },
      },
    },
    schema: searchCarRentalSchema,
  },
  search_gear: {
    definition: {
      type: 'function',
      function: {
        name: 'search_gear',
        description: 'Найти прокат туристического снаряжения на Камчатке из платформы Ведар с ценами за сутки. Используй когда турист спрашивает где арендовать/взять напрокат снаряжение: палатку, спальник, треккинговые палки, рюкзак, кошки, газовую горелку и т.д. Пустая выдача — норма: прокатов на платформе пока может не быть вовсе, ответ так и скажет; адреса прокатов не выдумывай.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Что ищут — вещь или бренд, как их назвал человек' },
            category: { type: 'string', description: 'Категория снаряжения (если известна)' },
            price_max: { type: 'string', description: 'Максимальная цена за сутки в рублях' },
          },
          required: [],
        },
      },
    },
    schema: searchGearSchema,
  },
  // Обстановка по КРАЮ целиком — то, чего нет ни у кого, кроме нас: сейсмика и
  // вулканы КБГС РАН, сведённые в один ответ. Внешний агент спрашивает это
  // первым («безопасно ли сейчас на Камчатке»), а по конкретному месту дальше
  // идёт в get_guardian_context.
  safety_status: {
    definition: {
      type: 'function',
      function: {
        name: 'safety_status',
        description: 'Текущая обстановка по Камчатскому краю целиком: активные предупреждения, их количество и тяжесть, у каждого пункта ленты — когда он появился и до какого числа стоит в ленте, вулканы с повышенной активностью (KVERT, КФ ЕГС — отдельная шкала), свежесть данных и источник верхнего предупреждения (ленты: КБГС РАН и ЕГС РАН — сейсмика, USGS, МЧС по Камчатскому краю, Росгидромет — погода, NASA FIRMS — пожары). Используй, когда спрашивают, безопасно ли сейчас ехать или что происходит в крае. Для конкретного места используй get_guardian_context.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    schema: safetyStatusSchema,
  },
  make_trip_plan: {
    definition: {
      type: 'function',
      function: {
        name: 'make_trip_plan',
        description: 'Собрать план поездки по Камчатке по дням: зоны, активности, предупреждения сезона. Цена плана — только цены туров операторов и выбранного жилья; у остального суммы нет, и названо, кто называет цену. Используй, когда туриста интересует «что посмотреть за N дней», «составь маршрут/план поездки», «как спланировать неделю на Камчатке». Ответ содержит ссылку на страницу этого плана с заявкой на туры и, если найден, на похожий план-образец (он собран на двоих взрослых и на свои даты). Ответ несёт ID плана: добавить, убрать, переставить или заменить день, сменить уровень жилья или состав группы, сдвинуть поездку на другие даты, учесть задержку рейса — через edit_trip_plan с этим ID, остальные дни не меняются. Другие интересы или стиль поездки — вызови make_trip_plan снова с прежними аргументами плюс изменение.',
        parameters: {
          type: 'object',
          properties: {
            days: { type: 'string', description: 'Сколько дней поездка (число, 3–21). Не сказано — длина диапазона из when («10–17 июля» — 8 дней), без диапазона — 7.' },
            interests: { type: 'string', description: 'Интересы туриста своими словами: «вулканы и медведи», «рыбалка», «море и термальные»' },
            when: { type: 'string', description: 'Когда поездка: месяц («в июле»), число («15 июля», 15.07.2027), диапазон («10–17 июля») или дата YYYY-MM-DD; «сегодня» и «завтра» — по Камчатке. Сезон на Камчатке решает всё — если турист назвал месяц или даты, передай их обязательно. Не сказано — через месяц от сегодня. Не дата или несуществующая дата («30 февраля») — отказ без плана: переспроси человека.' },
            travel_style: { type: 'string', description: 'Как турист хочет ехать: «сам» (без гида — только там, где по нашим данным это не запрещено), «с оператором» (туры операторов) или «вперемешку». Не сказано — вперемешку.' },
            rest_days: { type: 'string', description: 'Сколько дней отдыха вставить в план (0–14), если турист сказал. Резерв на нелётную погоду планер добавит сам.' },
            adults: { type: 'string', description: 'Сколько взрослых (1–30), если турист сказал. Не сказано — считаю двоих и говорю об этом в ответе.' },
            children: { type: 'string', description: 'Возраст каждого ребёнка в годах — не число детей: двое детей 6 и 10 лет → «6, 10» или «6 лет, 10 лет»; один ребёнок 2 лет → «2 года»; ребёнок до года → «до года». Одно число без «лет» неоднозначно (возраст одного ребёнка или число детей?) — план не собирается, придёт вопрос. От возраста младшего зависят допуски активностей: знаешь только, сколько детей, — спроси возраст каждого. Детей нет — не передавай.' },
            budget_tier: { type: 'string', description: 'Уровень бюджета: «эконом», «комфорт» или «премиум» (economy/comfort/premium). Не сказано — «комфорт».' },
          },
          required: [],
        },
      },
    },
    schema: makeTripPlanSchema,
  },
  edit_trip_plan: {
    definition: {
      type: 'function',
      function: {
        name: 'edit_trip_plan',
        description: 'Изменить план поездки, собранный make_trip_plan, по его ID: добавить день с занятием («добавь день рыбалки»), убрать, переставить или заменить день («вместо вулкана — рыбалка», replace_day), сменить уровень жилья («замени жильё на базу», «подешевле»), сменить состав группы («нас трое», «с нами ребёнок 6 лет», set_party), сдвинуть всю поездку («на неделю позже», «с 20 июля», shift_dates), учесть задержку рейса («рейс задержали на два дня» — flight_delay). Дни, которых правка не касается, не меняются; у туров, чьи дни сменили дату или группу, места и цена перечитываются, при сдвиге дат — и закрытия парков, и сводки МЧС. Невозможная правка (день прилёта, занятие не по возрасту детей, не сезон в новые даты, движок не нашёл выхода) — отказ с причиной, план остаётся прежним. План хранится 7 дней; нет плана — сначала make_trip_plan.',
        parameters: {
          type: 'object',
          properties: {
            plan_id: { type: 'string', description: 'Идентификатор плана (ID) из ответа make_trip_plan.' },
            action: { type: 'string', description: 'Что сделать: add_day (добавить день с занятием), remove_day (убрать день), move_day (переставить день), replace_day (заменить занятие дня), set_lodging (уровень жилья), set_party (состав группы), shift_dates (сдвинуть всю поездку), flight_delay (рейс задержан — турист сказал сам).' },
            day: { type: 'string', description: 'Номер дня в плане — для remove_day, move_day и replace_day.' },
            to_day: { type: 'string', description: 'Новое место дня — для move_day.' },
            interest: { type: 'string', description: 'Занятие для add_day и replace_day своими словами: «рыбалка», «вулканы», «сплав».' },
            lodging: { type: 'string', description: 'Уровень жилья для set_lodging: «эконом» (базы, хостелы, палатки), «комфорт» (гостиницы, апартаменты), «премиум» (лоджи).' },
            delay_days: { type: 'string', description: 'На сколько дней задержан рейс прилёта (1–7) — для flight_delay.' },
            keep_return: { type: 'string', description: 'Для flight_delay: «да» — обратный билет прежний, поездка короче (по умолчанию); «нет» — обратный билет переносится, вся поездка сдвигается.' },
            adults: { type: 'string', description: 'Для set_party: сколько взрослых (1–30). Не сказано — прежнее число.' },
            children: { type: 'string', description: 'Для set_party: возраст каждого ребёнка в годах — не число детей: «6, 10» или «6 лет, 10 лет»; ребёнок до года — «до года»; детей больше нет — «нет». Не сказано — прежние дети. Занятие не по возрасту младшего — отказ с днями: сначала замени или убери их.' },
            start_date: { type: 'string', description: 'Для shift_dates: новый первый день поездки — «20 июля», 20.07.2027, 2027-07-20 или месяц («в августе»); даты по Камчатке. Длина поездки та же.' },
            shift_days: { type: 'string', description: 'Для shift_dates без start_date: на сколько дней сдвинуть поездку — 7 (на неделю позже), -3 (на три дня раньше).' },
          },
          required: ['plan_id', 'action'],
        },
      },
    },
    schema: editTripPlanSchema,
  },
  get_tour_availability: {
    definition: {
      type: 'function',
      function: {
        name: 'get_tour_availability',
        description: 'Свободные даты и места КОНКРЕТНОГО тура из реальной занятости мест. Используй всегда, когда турист спрашивает «когда есть места», «свободно ли на дату», «на какие даты можно» — не называй даты и места по памяти, только отсюда. Если в окне мест нет, ответ называет ближайшую свободную дату после окна (в пределах года) и, если окно начинается не с сегодня, — раньше окна.',
        parameters: {
          type: 'object',
          properties: {
            tour: { type: 'string', description: 'Название тура, ключевое слово или числовой ID. Имя компании или гида — ответ список их туров без дат: даты смотри по номеру тура.' },
            date_from: { type: 'string', description: 'С какой даты смотреть, YYYY-MM-DD по Камчатке. Не сказано — с сегодня. Недата — отказ, а не сегодняшнее окно.' },
            days: { type: 'string', description: 'Окно в днях (1–31). Не сказано — 14.' },
            people: { type: 'string', description: 'Сколько человек (1–30). Дано — к каждой дате итоговая сумма поездки, тем же расчётом, что при оформлении заявки; если в окне мест нет — ближайшая дата, где мест хватит на всех.' },
          },
          required: ['tour'],
        },
      },
    },
    schema: getTourAvailabilitySchema,
  },
  compare_tours: {
    definition: {
      type: 'function',
      function: {
        name: 'compare_tours',
        description: 'Разложить рядом 2–4 КОНКРЕТНЫХ тура по тому, что важно человеку, — фактами из базы, строкой на каждый тур: цена (с числом людей — итог тем же расчётом, что у get_tour_availability), длительность, группа, сложность, сезон, программа, что входит и не входит, условия отмены, как попасть на тур, оператор и его проверка, ближайшая свободная дата. Туры — номерами через запятую (надёжнее) или названиями через «;»; порядок туров в ответе — как их назвал человек. Оценок нет: у строки только «одинаково», «отличается» или «не сравнить» (у кого-то не записано); лучший тур не называй — выбирает человек. Название подходит турам разных компаний или это имя продавца — сравнения нет, в ответе номера: спроси человека. Тур не с витрины в сравнение не берётся.',
        parameters: {
          type: 'object',
          properties: {
            tours: { type: 'string', description: 'Два–четыре тура в том порядке, как назвал человек: номера через запятую («61, 70») — надёжнее; названия — через «;». Номера — из get_tours, get_place_info, get_tour_details.' },
            criteria: { type: 'string', description: 'Что важно человеку, через запятую: цена, длительность, группа, сложность, сезон, программа, что входит, что не входит, отмена, подвоз, оператор, ближайшая дата. Не сказано — короткий набор: цена, длительность, ближайшая дата, сложность, подвоз, отмена, оператор.' },
            people: { type: 'string', description: 'Сколько человек (1–30). Дано — в строке «цена» итог за всех тем же расчётом, что у get_tour_availability, а в строке «ближайшая дата» — первая дата, где мест хватит на всех. Дату итога выбирает инструмент и называет её у каждого тура: первая, где мест хватит на всех, или первая дата для заявки (у тура без расписания); итог на дату, которую назвал человек, — get_tour_availability с date_from и people.' },
          },
          required: ['tours'],
        },
      },
    },
    schema: compareToursSchema,
  },
  search_taaft: {
    definition: {
      type: 'function',
      function: {
        name: 'search_taaft',
        description: 'Стороннее приложение для узкой задачи в поездке: офлайн-карты, треки туристов, вершины и отчёты восходителей, определить растение или животное по фото. Их делают другие компании — называй их сторонними. Не для безопасности: SOS, обстановка, вулканы, погода — только инструменты Ведара и 112.',
        parameters: {
          type: 'object',
          properties: {
            task: { type: 'string', description: 'Что нужно сделать (на русском): например "определить растение по фото", "офлайн-карта", "треки на вулкан"' },
          },
          required: ['task'],
        },
      },
    },
    schema: searchTaaftSchema,
  },
};

/** Сгенерировано из реестра — JSON-схема для API модели, не дублируется руками. */
export const KUZMICH_TOOLS: ToolDefinition[] = Object.values(TOOL_REGISTRY).map(t => t.definition);

export type ToolValidation =
  | { ok: true; args: Record<string, string> }
  /** `problems` — те же ошибки по полям: из них вход MCP собирает английскую половину отказа. */
  | { ok: false; error: string; problems: InputProblem[] };

/**
 * Валидирует сырые аргументы tool_call перед исполнением (Roitman: защитный
 * слой на границе модель→executor). Неизвестное имя инструмента НЕ считаем
 * ошибкой валидации — пропускаем как ok:true без изменений, чтобы executeTool
 * сам отдал своё существующее сообщение "Неизвестный инструмент." (поведение
 * этого случая не меняем).
 */
export function validateToolArgs(name: string, rawArgs: Record<string, string>): ToolValidation {
  const spec = TOOL_REGISTRY[name];
  if (!spec) return { ok: true, args: rawArgs };

  const parsed = spec.schema.safeParse(rawArgs);
  if (!parsed.success) {
    // Поле называется всегда (13.11): у схемы без своих слов агент получал
    // «Invalid input: expected string, received undefined» и не знал, что
    // править. Свои слова схемы поле уже называют — к ним имя не добавляется.
    const problems = problemsFromIssues(parsed.error.issues, rawArgs);
    const message = problems.map((p) => (p.own ? p.ru : `${p.field} — ${p.ru}`)).join('; ') || 'некорректные аргументы';
    return { ok: false, error: `Аргументы для ${name} не прошли проверку: ${message}. Повтори вызов с корректными аргументами.`, problems };
  }
  return { ok: true, args: parsed.data as Record<string, string> };
}
