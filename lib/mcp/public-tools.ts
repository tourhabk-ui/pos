/**
 * Что публичный MCP-сервер показывает наружу — один список на всех.
 *
 * Раньше набор инструментов собирался прямо в `/api/mcp/route.ts`, и это было
 * нормально, пока читатель был один. Теперь их два: сам сервер и манифест
 * `/.well-known/mcp.json`, по которому чужой агент нас находит. Два списка
 * разошлись бы в первый же день — манифест обещал бы инструменты, которых нет,
 * или молчал бы о новых.
 *
 * Инструменты берутся из реестра Кузьмича: один мозг — два протокола. Внешний
 * агент видит те же данные, что турист в чате, и не отстаёт от него.
 */

import { TOOL_REGISTRY } from '@/lib/kuzmich/tool-schemas';
import { SEARCH_TOOL, FETCH_TOOL } from '@/lib/mcp/connector-schemas';
import { GET_REQUEST_STATUS_TOOL, REQUEST_KEY_MIN_CHARS, REQUEST_KEY_MAX_CHARS, ANSWER_RELAY_RULE_EN } from '@/lib/mcp/request-status-schema';
import { CHANGE_ACTIONS, CHANGE_REQUEST_OUTPUT_SCHEMA } from '@/lib/mcp/change-request-schema';
import { NOTIFY_URL_PROPERTY, NOTIFY_TOOL_PHRASE } from '@/lib/mcp/request-notify-schema';
import { IDEMPOTENCY_MIN_CHARS, IDEMPOTENCY_MAX_CHARS } from '@/lib/mcp/idempotency';
import { WRITE_OUTPUT_SCHEMA, WRITE_NO_TOUR_OUTPUT_SCHEMA } from '@/lib/mcp/test-run';
import { GUARDIAN_OUTPUT_SCHEMA } from '@/lib/mcp/place-status-schema';
import { MCP_SKILLS_ENABLED } from '@/lib/mcp/skills/registry';
import { TOOL_APP_URIS } from '@/lib/mcp/apps/tours-app';
import { TOURS_OUTPUT_SCHEMA } from '@/lib/mcp/tours-structured';
import { compactOutputSchema } from '@/lib/mcp/compact-output-schema';

/**
 * Не для анонимного публичного входа: жгут внешние квоты и пишут учёт
 * использования (search_kamchatka — платный веб-поиск, search_taaft — внешний
 * каталог с трекингом).
 */
// get_flight_board (29.10) был здесь же — табло Елизово только в чате Кузьмича,
// пока у него не было английского слоя и подсказок хосту. С 05.12 есть то и
// другое (слово владельца: «Сначала открыть табло, потом публиковать»), и
// инструмент открыт наружу.
export const EXCLUDED_TOOLS = new Set(['search_kamchatka', 'search_taaft']);

/**
 * Общий договор шести заявок (ревью MCP 08.11): поле `test` — пробный прогон
 * (lib/mcp/test-run) и `outputSchema` — ключ, страница и подписка структурно.
 * Куски общие, а стоят в каждой из шести схем: до 08.11 проба была только у
 * проката, и поле разошлось между инструментами. Что все шесть их несут,
 * держит сторож mcp-write-contract.
 */
const WRITE_TEST_PROPERTY = {
  type: 'boolean',
  description: 'true — пробный прогон: все проверки как у настоящей заявки (тур, даты, места, телефон, согласие), '
    + 'но заявка не записывается и никому не уходит — ни партнёру, ни менеджеру. В ответе пробный ключ test_…; '
    + 'get_request_status ответит состоянием test.',
} as const;

/** Ключ повтора — один у шести заявок (lib/mcp/idempotency, #4466). */
const IDEMPOTENCY_PROPERTY = {
  type: 'string',
  description: `Необязательно: случайная строка ${IDEMPOTENCY_MIN_CHARS}–${IDEMPOTENCY_MAX_CHARS} знаков, лучше UUID. Не пришёл ответ — повтори вызов с тем же ключом и данными: вернётся та же заявка, а не вторая. Другая заявка — новый ключ.`,
} as const;
const IDEMPOTENCY_ENGLISH = { lead: `Optional random ${IDEMPOTENCY_MIN_CHARS}–${IDEMPOTENCY_MAX_CHARS} chars (UUID): retry with the same key and data returns the same request.` } as const;

const WRITE_CONTRACT_PHRASE = ' Проверить интеграцию или показать заявку, не отправляя её, — test: true: те же проверки, ничего не записывается и никому не уходит;'
  + ' ключ статуса, страница заявки и подписка приходят и в structuredContent (поле requests).';

/**
 * Заявку отправляет сам человек (#3399, п. 4, слово владельца 15.11 «Делай»;
 * lib/mcp/pending-request): вызов агента — черновик и ссылка на страницу
 * Ведара, где человек нажимает «Отправить». У проката своя фраза (код, 24.10).
 */
const HUMAN_SENDS_PHRASE = ' Имя и телефон — персональные данные. Вызов не отправляет заявку: в ответе черновик и ссылка — дай её человеку, на странице Ведара он сам нажмёт «Отправить».';

/** Английская фраза поля `test` — одна у шести заявок (PARAM_ENGLISH). */
const WRITE_TEST_ENGLISH = { lead: 'true for a dry run: the same checks as a real request, nothing stored or sent; the reply has a test_ key, and get_request_status answers state test.', example: false } as const;

/**
 * create_lead — единственный ПИШУЩИЙ инструмент наружу. Бронь и оплату
 * анонимному агенту не отдаём сознательно: чужие деньги и спам. Заявка
 * безопасна — идёт в общий createLead() со скорингом и дедупом.
 */
export const CREATE_LEAD_TOOL = {
  name: 'create_lead',
  description: 'Оставить заявку на подбор тура по Камчатке: менеджер платформы свяжется по телефону. Обязательны имя, телефон и описание запроса (даты, состав группы, интересы). Заказ машины целиком (вахтовка, микроавтобус) — не сюда, а request_charter. Это только заявка: оплаты через платформу нет. Заявку видят туроператоры — партнёры Ведара, и она может уйти нескольким.' + NOTIFY_TOOL_PHRASE + WRITE_CONTRACT_PHRASE + HUMAN_SENDS_PHRASE,
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Имя туриста' },
      phone: { type: 'string', description: 'Телефон для связи (обязателен)' },
      comment: { type: 'string', description: 'Запрос: даты, сколько человек, что интересует' },
      interest: { type: 'string', description: 'Название тура/маршрута, если уже выбран' },
      plan_id: { type: 'string', description: 'Номер плана из make_trip_plan, если заявка — на этот план: менеджер получит план целиком (состав, туры по дням, смету) и не будет переспрашивать.' },
      notify_url: NOTIFY_URL_PROPERTY,
      test: WRITE_TEST_PROPERTY,
      idempotency_key: IDEMPOTENCY_PROPERTY,
      consent: { type: 'boolean', description: 'Человек согласен на обработку своих персональных данных (имя, телефон) и их передачу туроператорам — партнёрам Ведара для связи по этой заявке. Спроси человека; отправляет заявку он сам по ссылке из ответа. Без согласия заявка не создаётся.' },
    },
    required: ['name', 'phone', 'comment', 'consent'],
  },
  outputSchema: WRITE_NO_TOUR_OUTPUT_SCHEMA,
} as const;

/**
 * create_booking_request — заявка на бронь КОНКРЕТНОГО тура на дату
 * (Эволюция 3.0, п.4 — MCP-бронирование, владелец 08.08: «делай»).
 *
 * Это ЗАЯВКА, не бронь: исполнение проверяет реальную занятость на дату
 * (движок планера — тот же расчёт, что у гейта брони) и создаёт лид через
 * общий createLead() (скоринг, дедуп, уведомление менеджеру). Оператор
 * подтверждает голосом/чатом; слоты фантомными бронями не блокируются,
 * платёжный контур не задет.
 */
export const BOOKING_REQUEST_TOOL = {
  name: 'create_booking_request',
  description: 'Заявка оператору на конкретный тур и дату. Сначала проверь даты через get_tour_availability. Подтверждает оператор по телефону; мгновенной брони и оплаты через платформу нет. Неоднозначный tour (туры разных компаний, имя компании или гида, совпала часть слов) — заявки нет: в ответе туры с номерами; спроси человека и повтори с номером тура. Нет мест — заявки нет, в ответе ближайшие свободные даты. Запрос оператору вместо отказа, места не закрепляются: нет расписания — ссылку на статус из ответа передай человеку; группа больше, чем берёт тур, или не ограничена — запрос на всю группу; дату закрыл Ведар, не оператор, — вопрос, ходит ли он в этот день.' + NOTIFY_TOOL_PHRASE + WRITE_CONTRACT_PHRASE + HUMAN_SENDS_PHRASE,
  inputSchema: {
    type: 'object',
    properties: {
      tour: { type: 'string', description: 'Числовой ID тура или его название (из get_tours / get_tour_availability). Имя компании или гида заявку не создаёт — нужен тур.' },
      date: { type: 'string', description: 'Дата тура, YYYY-MM-DD' },
      participants: { type: 'string', description: 'Сколько человек (1–30). Не сказано — 1.' },
      name: { type: 'string', description: 'Имя туриста' },
      phone: { type: 'string', description: 'Телефон для подтверждения (обязателен)' },
      comment: { type: 'string', description: 'Пожелания, вопросы, состав группы' },
      plan_id: { type: 'string', description: 'Номер плана из make_trip_plan, если тур — из этого плана: оператор увидит, частью какой поездки он стоит.' },
      notify_url: NOTIFY_URL_PROPERTY,
      test: WRITE_TEST_PROPERTY,
      idempotency_key: IDEMPOTENCY_PROPERTY,
      consent: { type: 'boolean', description: 'Человек согласен на обработку своих персональных данных (имя, телефон) для связи по этой заявке. Спроси человека; отправляет заявку он сам по ссылке из ответа. Без согласия заявка не создаётся.' },
    },
    required: ['tour', 'date', 'name', 'phone', 'consent'],
  },
  outputSchema: WRITE_OUTPUT_SCHEMA,
} as const;

/**
 * create_stay_request — заявка хозяину жилья без своей брони (решение
 * владельца 10.10: «да делай» на «MCP-инструмент — то же, что новая форма»).
 *
 * Тот же путь, что форма на карточке объекта (lib/stay/stay-request-service):
 * строка stay_requests с согласием варианта «владельцу жилья», сообщение
 * хозяину в MAX и оператору платформы. Не бронь и не оплата: даты и цену
 * подтверждает хозяин, расчёт с ним напрямую. Принимают заявку только
 * объекты «через владельца» — без номеров на платформе и без сайта брони;
 * у остальных ответ называет их путь.
 */
export const STAY_REQUEST_TOOL = {
  name: 'create_stay_request',
  description: 'Заявка владельцу жилья на даты: заезд, выезд, сколько гостей, имя и телефон. Объект — из search_accommodations (название или ID из ссылки на карточку). Заявка уходит владельцу в мессенджер, он перезванивает сам и подтверждает даты и цену; это не бронь и не оплата, через платформу жильё не оплачивается. Принимают её только объекты без своих номеров на платформе и без сайта брони — для остальных ответ скажет, где бронировать. Имя и телефон уйдут владельцу жилья.' + WRITE_CONTRACT_PHRASE + HUMAN_SENDS_PHRASE,
  inputSchema: {
    type: 'object',
    properties: {
      accommodation: { type: 'string', description: 'Название объекта или его ID (из search_accommodations)' },
      check_in: { type: 'string', description: 'Дата заезда, YYYY-MM-DD. С plan_id не сказано — первый день плана' },
      check_out: { type: 'string', description: 'Дата выезда, YYYY-MM-DD (позже заезда, не больше 60 ночей). С plan_id не сказано — последний день плана' },
      guests: { type: 'string', description: 'Сколько гостей (1–50). Не сказано — из плана, без плана — 1.' },
      name: { type: 'string', description: 'Имя гостя' },
      phone: { type: 'string', description: 'Телефон гостя — по нему перезвонит владелец (обязателен)' },
      comment: { type: 'string', description: 'Пожелания владельцу: баня, время заезда, дети' },
      plan_id: { type: 'string', description: 'Номер плана из make_trip_plan, если заявка — по этому плану: владелец увидит, частью какой поездки она стоит; даты и гости, если не названы, берутся из плана, а расхождение с планом ответ назовёт.' },
      notify_url: NOTIFY_URL_PROPERTY,
      test: WRITE_TEST_PROPERTY,
      idempotency_key: IDEMPOTENCY_PROPERTY,
      consent: { type: 'boolean', description: 'Человек согласен на обработку своих персональных данных (имя, телефон) и их передачу владельцу жилья для связи по заявке. Спроси человека; отправляет заявку он сам по ссылке из ответа. Без согласия заявка не создаётся.' },
    },
    required: ['accommodation', 'name', 'phone', 'consent'],
  },
  outputSchema: WRITE_NO_TOUR_OUTPUT_SCHEMA,
} as const;

/**
 * create_car_rental_request — заявка прокатчику на машину без водителя
 * (владелец 23.10 «пробная заявка на автомобиль … для наглядности»). Идёт
 * тем же путём, что форма на странице прокатчика (lib/rental/
 * rental-request-service): лид менеджеру Ведара и прокатчику, повтор за
 * сутки — прежняя заявка. Это не бронь: занятость машин платформа не ведёт,
 * оплаты нет. test: true — пробный прогон, общий у шести заявок
 * (withWriteContract ниже, lib/mcp/test-run). Отправляет заявку человек на
 * /confirm, как остальные пять (слово владельца 17.11 «Да, на /confirm»).
 */
export const CAR_RENTAL_REQUEST_TOOL = {
  name: 'create_car_rental_request',
  description: 'Заявка прокатчику на машину без водителя: какая машина, с какого по какое число, где забрать. Машины и прокатчики — search_car_rental; машину называй так, как в прайсе. Это заявка, не бронь: менеджер Ведара свяжется по телефону и подтвердит с прокатчиком; занятость машин платформа не ведёт, оплаты через платформу нет — расчёт напрямую с прокатчиком. Сначала спроси у человека имя и телефон — не придумывай и не подставляй их. Имя и телефон уйдут прокатчику.' + NOTIFY_TOOL_PHRASE + WRITE_CONTRACT_PHRASE + HUMAN_SENDS_PHRASE,
  inputSchema: {
    type: 'object',
    properties: {
      company: { type: 'string', description: 'Прокатчик: название или slug из search_car_rental. Когда прокатчик один, можно не указывать' },
      car: { type: 'string', description: 'Машина — как в прайсе search_car_rental, например «Suzuki Jimny»' },
      date_from: { type: 'string', description: 'С какого числа нужна машина, YYYY-MM-DD. С plan_id не сказано — первый день плана' },
      date_to: { type: 'string', description: 'По какое число включительно, YYYY-MM-DD. С plan_id не сказано — последний день плана' },
      pickup: { type: 'string', description: 'Где забрать машину: аэропорт, город, адрес — если человек сказал' },
      name: { type: 'string', description: 'Имя арендатора' },
      phone: { type: 'string', description: 'Телефон для связи (обязателен)' },
      comment: { type: 'string', description: 'Пожелания: детское кресло, возврат в другом месте и т.п.' },
      plan_id: { type: 'string', description: 'Номер плана из make_trip_plan, если заявка — по этому плану: менеджер и прокатчик увидит, частью какой поездки она стоит; даты, если не названы, берутся из плана, а расхождение с планом ответ назовёт.' },
      notify_url: NOTIFY_URL_PROPERTY,
      test: WRITE_TEST_PROPERTY,
      idempotency_key: IDEMPOTENCY_PROPERTY,
      consent: { type: 'boolean', description: 'Человек согласен на обработку своих персональных данных (имя, телефон) и их передачу прокатчику для связи по заявке. Спроси человека; отправляет заявку он сам по ссылке из ответа. Без согласия заявка не создаётся.' },
    },
    required: ['car', 'name', 'phone', 'consent'],
  },
  outputSchema: WRITE_NO_TOUR_OUTPUT_SCHEMA,
} as const;

/**
 * request_charter — заявка на ЦЕЛУЮ МАШИНУ у перевозчика «под заказ» — вахтовку
 * или микроавтобус (решение владельца 10.10: «трансфер работает не по маршруту,
 * а по заказам»; второй перевозчик с ценой за час и за день — 1292).
 *
 * Не рейс и не место: у такого перевозчика нет календаря, направление и дни
 * задаёт заказчик, цена — за машину по прайсу (lib/transfers/charter). Поэтому
 * инструмент не проверяет занятость (её система не ведёт) и не создаёт
 * бронь: заявка идёт общим createLead() к менеджеру, перевозчик подтверждает
 * через него. Оплаты через платформу нет — расчёт напрямую.
 */
export const REQUEST_CHARTER_TOOL = {
  name: 'request_charter',
  description: 'Заявка на машину целиком (вахтовка, микроавтобус) у перевозчика «под заказ»: куда, на какие даты, сколько человек. Прайс и перевозчиков смотри через search_transfers (раздел «под заказ»). Календаря у таких перевозчиков нет, поэтому заявка не проверяет занятость машин: менеджер Ведара свяжется по телефону, согласует поездку с перевозчиком и подтвердит. Цена — за машину по прайсу перевозчика: по направлениям или за час и за день работы; направления нет в прайсе — заказ принимается, цену называет перевозчик. Оплаты через платформу нет, расчёт напрямую. Имя и телефон уйдут перевозчику.' + NOTIFY_TOOL_PHRASE + WRITE_CONTRACT_PHRASE + HUMAN_SENDS_PHRASE,
  inputSchema: {
    type: 'object',
    properties: {
      destination: { type: 'string', description: 'Куда ехать: слово или название из прайса («Горелый», «Толбачик») либо своё направление' },
      date_from: { type: 'string', description: 'Дата выезда, YYYY-MM-DD' },
      date_to: { type: 'string', description: 'Дата возвращения, YYYY-MM-DD, если известна' },
      passengers: { type: 'string', description: 'Сколько человек (1–60). С plan_id не сказано — из плана' },
      name: { type: 'string', description: 'Имя заказчика' },
      phone: { type: 'string', description: 'Телефон для связи (обязателен)' },
      carrier: { type: 'string', description: 'Перевозчик: название или slug из search_transfers. Когда перевозчиков несколько, без него заявка не создаётся — инструмент попросит назвать, кому её адресовать.' },
      comment: { type: 'string', description: 'Пожелания: сколько дней нужна машина, что везти, откуда забирать' },
      plan_id: { type: 'string', description: 'Номер плана из make_trip_plan, если заявка — по этому плану: менеджер и перевозчик увидит, частью какой поездки она стоит; число людей, если не названо, берутся из плана, а расхождение с планом ответ назовёт.' },
      notify_url: NOTIFY_URL_PROPERTY,
      test: WRITE_TEST_PROPERTY,
      idempotency_key: IDEMPOTENCY_PROPERTY,
      consent: { type: 'boolean', description: 'Человек согласен на обработку своих персональных данных (имя, телефон) и их передачу перевозчику для связи по заявке. Спроси человека; отправляет заявку он сам по ссылке из ответа. Без согласия заявка не создаётся.' },
    },
    required: ['destination', 'date_from', 'name', 'phone', 'consent'],
  },
  outputSchema: WRITE_NO_TOUR_OUTPUT_SCHEMA,
} as const;

/**
 * create_trip_request — ОДНА заявка на поездку: тур + жильё + машина (break-map
 * 01.11: внешний агент делал три несвязанные заявки трём людям). Части те же,
 * что у create_booking_request / create_stay_request / request_charter, но
 * под одним номером поездки: каждый партнёр видит в заявке, что ещё
 * заказано в этой поездке, менеджер — всю поездку целиком. Машина без
 * названного перевозчика уходит менеджеру Ведара (он подберёт), а не
 * отказом. Всё подтверждает человек; оплаты через платформу нет.
 */
export const TRIP_REQUEST_TOOL = {
  name: 'create_trip_request',
  description: 'Одна заявка на поездку целиком: тур на дату и/или жильё на даты и/или машина под заказ (трансфер) — одним вызовом, под общим номером поездки. Передай хотя бы одну часть: tour+tour_date, stay+check_in+check_out, transfer_destination+transfer_date. Каждая часть уходит своему партнёру (оператор тура, владелец жилья, менеджер с перевозчиком), и каждый видит, что ещё заказано в поездке. Перевозчик не назван — машину подберёт менеджер Ведара. Это заявка, не бронь: даты, места и цену подтверждает человек, оплаты через платформу нет.' + NOTIFY_TOOL_PHRASE + WRITE_CONTRACT_PHRASE + HUMAN_SENDS_PHRASE,
  inputSchema: {
    type: 'object',
    properties: {
      participants: { type: 'string', description: 'Сколько человек в поездке (1–30). Принимаются и guests, passengers, participants_count' },
      tour: { type: 'string', description: 'Тур: числовой ID или название из get_tours' },
      tour_date: { type: 'string', description: 'Дата тура, YYYY-MM-DD' },
      stay: { type: 'string', description: 'Жильё: название или ID из search_accommodations' },
      check_in: { type: 'string', description: 'Заезд, YYYY-MM-DD' },
      check_out: { type: 'string', description: 'Выезд, YYYY-MM-DD' },
      transfer_destination: { type: 'string', description: 'Машина под заказ: куда/откуда («аэропорт Елизово → база»)' },
      transfer_date: { type: 'string', description: 'Дата поездки на машине, YYYY-MM-DD' },
      transfer_date_to: { type: 'string', description: 'Дата возвращения машины, YYYY-MM-DD, если нужна' },
      carrier: { type: 'string', description: 'Перевозчик из search_transfers; можно не указывать — подберёт менеджер' },
      name: { type: 'string', description: 'Имя туриста' },
      phone: { type: 'string', description: 'Телефон для связи (обязателен)' },
      comment: { type: 'string', description: 'Пожелания ко всей поездке' },
      plan_id: { type: 'string', description: 'Номер плана из make_trip_plan, если поездка — по этому плану: каждая часть уходит с планом; не названы — число людей, дата тура (по номеру тура из плана) и даты жилья берутся из плана, и ответ это скажет.' },
      notify_url: NOTIFY_URL_PROPERTY,
      test: WRITE_TEST_PROPERTY,
      idempotency_key: IDEMPOTENCY_PROPERTY,
      consent: { type: 'boolean', description: 'Человек согласен на обработку имени и телефона и их передачу партнёрам поездки (оператор, владелец жилья, перевозчик). Спроси человека; отправляет заявку он сам по ссылке из ответа.' },
    },
    required: ['name', 'phone', 'consent'],
  },
  outputSchema: WRITE_OUTPUT_SCHEMA,
} as const;

/**
 * change_request — отмена и перенос заявки на тур по её ключу (слово владельца
 * 11.11: «мы доверяем агенту»; отменить и перенести можно «как самим
 * человеком», а что будет — «зависит от ответа»).
 *
 * Не заявка и не черновик — третий род записи. Имени и телефона не берёт и
 * согласия не просит, поэтому его нет в WRITE_TOOL_NAMES: там договор шести
 * заявок (consent, plan_id, общий счёт «5 заявок в час», структурный итог с
 * ключом). С 20.11 (слово владельца «1 для всех агентов») вызов заявку не
 * меняет — отдаёт ссылку /confirm/change, исполняет нажатие человека. Но после
 * него оператору уходит сообщение, а отмену не вернуть, — поэтому
 * `destructiveHint: true` остаётся: хост спросит человека перед вызовом. Правило и запись — те же, что у кнопок «Моей поездки»
 * (lib/requests/cancel-request, lib/requests/my-trip-date); исполнение —
 * lib/mcp/change-request.
 *
 * Объявление стоит здесь, а не в файле схемы: сторож
 * mcp-public-brain-disjoint ищет имена пишущих инструментов в этом файле.
 */
export const CHANGE_REQUEST_TOOL = {
  name: 'change_request',
  description: 'Отменить заявку на тур или перенести её на другую дату — по ключу статуса, который create_booking_request выдал при создании заявки. '
    + 'Вызывайте, только когда человек сам попросил. '
    + 'Вызов заявку не меняет: ответ даёт ссылку confirm_url — передайте её человеку, меняет заявку только его нажатие на странице Ведара. '
    + 'После подтверждения: оператор ещё не ответил — заявка отменяется или дата меняется сразу; уже ответил, есть бронь или договорённость — ему уходит просьба, решает он. '
    + 'Заявка — не бронь. Отменённую заявку вернуть нельзя. Перенос — только на дату, где по календарю тура есть места на всех (get_tour_availability), и не больше трёх раз в сутки. '
    + 'Ключ повторного вызова и ключи других заявок менять заявку не дают. '
    + 'Ответ называет исход (outcome), изменилась ли заявка (changed) и кто узнал на деле (told) — передайте человеку как есть. '
    + 'Узнать, что произойдёт, ничего не меняя, — test: true.',
  inputSchema: {
    type: 'object',
    properties: {
      key: {
        type: 'string',
        description: `Ключ статуса из ответа create_booking_request, как есть (${REQUEST_KEY_MIN_CHARS}–${REQUEST_KEY_MAX_CHARS} знаков).`,
      },
      action: { type: 'string', enum: [...CHANGE_ACTIONS], description: 'cancel — отменить заявку; change_date — перенести на дату из поля date.' },
      date: { type: 'string', description: 'Новая дата тура, YYYY-MM-DD. Обязательна для change_date.' },
      test: { type: 'boolean', description: 'true — пробный вызов: ответ говорит, что произошло бы; заявка не меняется, никому ничего не уходит.' },
    },
    required: ['key', 'action'],
  },
  outputSchema: CHANGE_REQUEST_OUTPUT_SCHEMA,
} as const;

/**
 * Подсказки хосту о природе инструмента (MCP `ToolAnnotations`).
 *
 * Хост по ним решает, спрашивать ли человека перед вызовом, и каталоги
 * (реестр MCP, каталог коннекторов Claude) требуют их на каждом инструменте.
 * До 17.09 их не было вовсе — хост видел тринадцать одинаковых кнопок и не
 * мог отличить «посмотреть погоду» от «оставить телефон менеджеру».
 *
 * Значения — факты об исполнении, не пожелания:
 *   · `readOnlyHint` — инструмент ничего не меняет;
 *   · `destructiveHint` — может уничтожить или необратимо изменить; у заявок
 *     `false`: они СОЗДАЮТ запись, а не трогают чужие;
 *   · `idempotentHint` — повтор с теми же аргументами ничего не добавляет;
 *     у заявок `false` — каждый вызов ложится к менеджеру отдельно (дедуп
 *     внутри есть, но контракт этого не обещает);
 *   · `openWorldHint` — ходит ли инструмент к внешним сущностям в момент
 *     вызова. Почти всё читает нашу базу; наружу в момент вызова идут погода
 *     и план поездки (он берёт прогноз Open-Meteo на даты плана — строка
 *     «только погода» стояла здесь неверной до проверки MCP 29.09).
 */
export interface McpToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

/** Подсказки хосту по имени инструмента. Инструмент без записи здесь — красный сторож. */
export const TOOL_ANNOTATIONS: Record<string, Omit<McpToolAnnotations, 'title'>> = {
  get_tours:             READ,
  get_tour_details:      READ,
  get_tour_availability: READ,
  // Сравнение 2–4 туров (29.10): только наша база, ничего не пишет.
  compare_tours:         READ,
  get_guardian_context:  READ,
  get_place_info:        READ,
  safety_status:         READ,
  get_weather:           { ...READ, openWorldHint: true },
  get_volcano_status:    READ,
  // Табло Елизово (05.12): в момент вызова читает pkc.aero и сводку METAR
  // (NOAA) — наружу идёт, поэтому openWorldHint. Ничего не пишет; повтор
  // ничего не добавляет (снимок держится до 3 минут).
  get_flight_board:      { ...READ, openWorldHint: true },
  // События (24.12): читает sport41.ru, снимок держится до часа.
  get_events:            { ...READ, openWorldHint: true },
  search_accommodations: READ,
  search_transfers:      READ,
  search_car_rental:     READ,
  search_gear:           READ,
  // make_trip_plan saves an anonymous 7-day draft (saveDraft → trip_plan_drafts)
  // when it produces days, so it is not read-only and not idempotent
  // (dsh-mcp-connector-registry#44 review). No human/operator is reached.
  make_trip_plan:        { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  // Правка черновика плана (#2224). Черновик — внутреннее состояние самого
  // инструмента, анонимное и на 7 дней; до человека или оператора он не
  // доходит, в отличие от заявки. Поэтому «только чтение» по смыслу хоста и
  // лимит чтения, а не пять записей в час. Не идемпотентен: повтор
  // add_day добавит ещё один день.
  // edit_trip_plan persists an anonymous draft plan (7 days, by plan_id):
  // it writes server-side state, so readOnlyHint is false. It does NOT
  // reach a human or operator and creates no request — that is why it is
  // not in WRITE_TOOL_NAMES below (consent/human-work writes) and keeps
  // the generous read-side rate limit.
  edit_trip_plan:        { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  // Пара для коннекторов ChatGPT (ступень 2, 12.10): поиск по витрине и
  // чтение записи по id — только чтение, повтор даёт то же.
  search:                READ,
  fetch:                 READ,
  get_request_status:    READ,
  create_lead:           WRITE,
  create_booking_request: WRITE,
  create_stay_request:   WRITE,
  request_charter:       WRITE,
  create_car_rental_request: WRITE,
  create_trip_request:   WRITE,
  // Меняет уже существующую заявку, и отмену не вернуть — честный ответ хосту
  // «может необратимо изменить». Повтор не всегда пуст: просьба оператору о
  // переносе на ту же дату уйдёт второй раз (в пределах трёх в сутки).
  change_request:        { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
};

/**
 * Английский слой НАРУЖУ: заголовок и первая фраза описания.
 *
 * Замер 18.09: все 13 описаний в `tools/list` были только по-русски, ни в
 * одном не было слова «Kamchatka» латиницей. Модель семантику через язык
 * переносит, а поиск в каталогах (реестр, Glama) и host с ранжированием по словам
 * смотрят на буквы: агенту, которому сказали «Kamchatka», наши инструменты
 * выглядели как «Каталог туров» и «Обстановка в крае».
 *
 * Граница проведена намеренно: английская фраза добавляется ТОЛЬКО здесь,
 * в публичном реестре MCP. Кузьмич читает свои русские описания из
 * `lib/kuzmich/tool-schemas.ts` без изменений — его выбор инструмента этим
 * слоем не трогается, и сторож держит равенство русской части.
 *
 * Слова — по роли инструмента, а не эссе (решение владельца 18.09):
 * «Kamchatka» у всех; safety/alerts у безопасности; «live availability» у
 * туров и дат; «human-confirmed» у заявок.
 */
/**
 * Правила инструмента для агента — по-английски, ОДНИМ языком (26.11, слово
 * владельца «Ужми описания»). До этого дня описание наружу было английской
 * фразой плюс русским описанием Кузьмича целиком, и каждое поле — тоже
 * дважды: tools/list весил ~113 тыс. знаков, втрое-впятеро больше обычного
 * MCP-сервера, и агент платил это в каждом запросе. Русские описания Кузьмича
 * в `lib/kuzmich/tool-schemas.ts` не тронуты: его модель читает их, как
 * читала; правило в `rules` — тот же смысл, пересказанный короче. Новое
 * правило в русском описании Кузьмича или заявки дописывается и сюда.
 */
const REQUEST_SENT_BY_PERSON = 'Name, phone and consent come only from the person; never invent them. The call makes a draft: give the person the link from the reply, and they press Send on the Vedar page themselves.';

export const TOOL_ENGLISH: Record<string, { title: string; lead: string; rules?: string }> = {
  // Пары, которые оценщик путал (Glama TDQS 18.09, Disambiguation 4/5):
  // каждая фраза говорит, когда брать этот инструмент, а когда соседний.
  get_tours: {
    title: 'Tour catalogue',
    lead: 'Use when the user asks about Kamchatka (Russia) tours: operator tours with prices and dates; live availability via get_tour_availability. One tour in depth: get_tour_details.',
    rules: 'Each tour names its company. The order is a platform rule stated in the reply (free seats on the nearest date first, the rest shuffled daily), not a recommendation.',
  },
  get_tour_details: {
    title: 'Tour details',
    lead: 'One Kamchatka tour in depth: program, what is included, what to bring, safety notes. A company or guide name returns a tour list and their page instead. To list or search tours use get_tours.',
    rules: 'Always use it for questions about a specific tour (program, meeting point, pickup, what to bring); never invent these details. A generic or partial company name also lists other companies\' tours with those words. If only some words matched, the reply says so: do not call those tours a match.',
  },
  get_tour_availability: {
    title: 'Tour availability',
    lead: 'Use when the user asks if a Kamchatka tour has free seats: live availability by date, free seats and nearest open dates. Then booking via create_booking_request.',
    rules: 'Never give dates or seats from memory, only from here. If the window has no seats, the reply names the nearest free date after it (within a year) and, when the window does not start today, before it.',
  },
  compare_tours: {
    title: 'Compare tours',
    lead: 'Side-by-side facts for 2-4 Kamchatka tours on what the user cares about: price or group total, duration, dates, inclusions, cancellation, pickup, operator. No ranking; one tour: get_tour_details.',
    rules: 'One row per criterion, from the database; tours in the order the person named them. Rows say only same, differs or not comparable (not recorded): never name the best tour, the person chooses. A title shared by several companies, or a seller\'s name, returns IDs instead of a comparison: ask the person. Tours not on the showcase are not compared.',
  },
  get_guardian_context: {
    title: 'Place safety',
    lead: "Kamchatka safety context for a place or route: place status, hazards, active alerts; a catalog route with no place record gets today's go/caution/no call and park permit terms. Facts: get_place_info.",
    rules: 'Also live KB GS RAS alerts, crowding and local knowledge. The route call (go / caution / not today) has its reason and matches the route card; permit terms are as recorded. With only a similar route name, it is named as an inexact match. Always use it for a specific place, volcano, lake, route or hot spring.',
  },
  get_place_info: {
    title: 'Place info',
    lead: 'Kamchatka place facts on record: type, coordinates, altitude, hazards, distance to medical help, satellite comms, MChS registration, tours by company. No live alerts — use get_guardian_context.',
    rules: 'Gives the place page URL (share it when asked for a link or coordinates) and every tour offer with its company, ordered by the platform rule stated in the reply. History lines are past records with year and source, never the current state; no lines means none on record. No such place but a catalog route: the route, its data and park permit terms; a similar route name comes as a hint.',
  },
  safety_status: {
    title: 'Regional safety status',
    lead: 'Kamchatka regional safety status: active alerts (seismic, volcanic, weather, MChS) with their source and dates, plus elevated volcanoes (KVERT, KB GS RAS).',
    rules: 'Alert count and severity, when each item appeared and until when it stays, data freshness, source of the top alert (KB GS RAS, GS RAS, USGS, MChS, Roshydromet, NASA FIRMS). KVERT and KB GS RAS are separate scales. Use when asked whether it is safe to go now; for one place use get_guardian_context.',
  },
  get_weather: {
    title: 'Weather',
    lead: 'Daily weather forecast (Open-Meteo) for a Kamchatka place by name, or for any point by latitude/longitude.',
    rules: 'No arguments means Petropavlovsk-Kamchatsky; mountain weather differs, so name the place.',
  },
  get_volcano_status: {
    title: 'Volcano status',
    lead: 'Use when the user asks about Kamchatka volcano activity: KVERT aviation code and KB GS RAS seismicity. No name — all elevated. One place or route: get_guardian_context.',
    rules: 'KVERT is the ash code, KB GS RAS the seismicity summary. With a name: that volcano on both scales.',
  },
  get_flight_board: {
    title: 'Airport flight board',
    lead: 'Use when the user asks whether a flight at Yelizovo airport (Petropavlovsk-Kamchatsky, PKC, Kamchatka) is delayed or cancelled: a snapshot of the airport board from pkc.aero.',
    rules: 'No flight number: only delayed and cancelled flights (scope "all": also the current departures and arrivals, capped); with a number (SU 1731, HZ-5685): that flight. Per flight the board gives scheduled time, status, expected time and delay length; all times are Kamchatka time (UTC+12). The reply states when the snapshot was taken; a snapshot is held up to 3 minutes (up to 2 hours, marked old, if pkc.aero is down). The board gives no reason for a delay: never invent one. A flight missing from the board is not proof of cancellation (departed flights are hidden). An empty or unreadable board (pkc.aero may not update) is reported as no data with the snapshot time, never as no delays; do not invent flights. The reply also carries the latest airport METAR (NOAA), not for flight planning. The airline has the final word on times.',
  },
  get_events: {
    title: 'Sports events',
    lead: 'Use when the user asks what is on or what to do in town on given days in Kamchatka: sports events by day (competitions, public skating, skiing, sports venue tours) from the open data of sport41.ru.',
    rules: 'Time (UTC+12), venue, free or paid, source link. Sports only: never say there are no concerts or exhibitions, this data does not cover them. The reply states when the list was read and its last day; an unreadable source is a failure, not "no events". Vedar does not register for events.',
  },
  search_accommodations: {
    title: 'Stays',
    lead: 'Use when the user asks about hotels or accommodation in Kamchatka, Russia: stays from platform partners. To send dates and guests to a stay owner use create_stay_request.',
    rules: 'Hotels, camps, glamping and houses with prices and addresses.',
  },
  search_transfers: {
    title: 'Transfers',
    lead: 'Use when the user asks about Kamchatka transfers: whole-vehicle charters (vakhtovka, minibus, jeep), price per vehicle by destination or hour/day, not per seat. Request: request_charter.',
    rules: 'For how to get to a volcano, hot springs, a lake or the airport. Vedar sells no seats: the customer sets date and route, a Vedar manager confirms the vehicle with the carrier, payment goes to the carrier directly. Do not invent trips, seats or prices missing from the reply.',
  },
  search_car_rental: {
    title: 'Car rental',
    lead: 'Use when the user wants to rent a car, SUV, 4x4 or minibus in Kamchatka (car rental, car hire): self-drive, price per day, deposit. With a driver: search_transfers. Request: create_car_rental_request.',
    rules: 'Always search here first, not third-party rentals or guesses. Price per day per car from the price list, deposit and the provider\'s terms; some cars can have a driver for an extra fee. Vedar does not book the car: a Vedar manager confirms the request, payment goes to the provider directly. Do not invent cars, prices or terms missing from the reply.',
  },
  search_gear: {
    title: 'Gear rental',
    lead: 'Gear rental in Kamchatka from platform partners. An empty result is normal: the rental shelf may have no partners yet, and the answer says so — do not invent rental shops.',
    rules: 'Prices per day: tents, sleeping bags, poles, backpacks, crampons, stoves.',
  },
  make_trip_plan: {
    title: 'Trip plan',
    lead: 'Day-by-day Kamchatka trip plan with live availability and season warnings; returns a plan ID for edit_trip_plan. No forecast: use get_weather.',
    rules: 'The plan price counts only operator tours and the chosen lodging; other items have no sum, and the reply says who quotes them. The reply links the plan page (tour requests there) and, if found, a similar sample plan (built for two adults on its own dates). Day, lodging, group, date or flight-delay changes: edit_trip_plan with the ID. Other interests or style: call make_trip_plan again with the same arguments plus the change.',
  },
  edit_trip_plan: {
    title: 'Edit trip plan',
    lead: 'Edit a Kamchatka trip plan from make_trip_plan by its ID: add, remove, move or replace a day, change lodging or group, shift the whole trip, apply a flight delay; untouched days stay.',
    rules: 'Tours whose date or group changed get seats and price re-read; a date shift also re-reads park closures and MChS reports. An impossible edit (arrival day, activity not for the children\'s age, out of season, no solution) is refused with the reason and the plan stays. Plans live 7 days; no plan — call make_trip_plan first.',
  },
  create_lead: {
    title: 'Tour request',
    lead: 'Tour-selection request for Kamchatka when no tour or date is chosen yet; human-confirmed, no payment. Sent by the person from a Vedar link. Whole-vehicle charter: request_charter.',
    rules: `A Vedar manager calls back. Partner tour operators see the request, and it may reach several. ${REQUEST_SENT_BY_PERSON}`,
  },
  create_booking_request: {
    title: 'Booking request',
    lead: 'Use when the user wants to book a Kamchatka tour on a date: live availability checked first, human-confirmed, no payment. Sent by the person from a Vedar link. No tour yet — use create_lead.',
    rules: 'Check dates with get_tour_availability first; the operator confirms by phone, no instant booking. An ambiguous tour (several companies, a company or guide name, a partial match) creates nothing: the reply lists tour IDs, ask the person and retry with the ID. No seats: no request, the reply gives the nearest free dates. Sent to the operator as a query, seats not held: no schedule (pass the status link to the person), a group over the tour limit or an unlimited tour (one query for the whole group), a date closed by Vedar, not the operator (asks if they run that day). '
      + REQUEST_SENT_BY_PERSON,
  },
  create_stay_request: {
    title: 'Stay request',
    lead: 'Kamchatka stay request: dates and guests go to the owner, human-confirmed by the owner, no payment. Sent by the person from a Vedar link. For tours use create_booking_request.',
    rules: `Stay from search_accommodations (name or ID from its card link). The owner gets it by messenger, calls back and confirms dates and price; stays are not paid through Vedar. Only stays without own rooms on the platform or a booking site accept it; for others the reply says where to book. Name and phone go to the stay owner. ${REQUEST_SENT_BY_PERSON}`,
  },
  create_car_rental_request: {
    title: 'Car rental request',
    lead: 'Kamchatka self-drive car rental request: car from the price list, dates, pickup; human-confirmed, no payment. Sent by the person from a Vedar link.',
    rules: `Cars and companies come from search_car_rental; name the car as in the price list. Vedar does not track car availability: a Vedar manager confirms with the rental company, payment goes to it directly. Name and phone go to the rental company. ${REQUEST_SENT_BY_PERSON}`,
  },
  request_charter: {
    title: 'Charter request',
    lead: 'Whole-vehicle (vakhtovka, minibus) request to a Kamchatka charter carrier: destination, dates, group size; human-confirmed, no payment. Sent by the person from a Vedar link.',
    rules: `Prices and carriers: search_transfers. Carriers have no calendar, so availability is not checked: a Vedar manager agrees the trip with the carrier and confirms. Price per vehicle from the carrier list, by destination or per hour/day; a destination not on the list is accepted and the carrier quotes. Payment goes to the carrier directly. Name and phone go to the carrier. ${REQUEST_SENT_BY_PERSON}`,
  },
  // Имена «search» и «fetch» — требование коннекторов ChatGPT (deep research
  // зовёт только их); форма ответа — по документации OpenAI.
  search: {
    title: 'Search (ChatGPT connector)',
    lead: 'Keyword search across Vedar Kamchatka: operator tours, places, stays, routes; returns up to 10 results with id for fetch, title and canonical url. For live seats use get_tour_availability.',
    rules: 'Regional situation: safety_status. Day-by-day plans: make_trip_plan or vedarai.ru/planner, not search.',
  },
  fetch: {
    title: 'Fetch (ChatGPT connector)',
    lead: 'Full text of one Vedar Kamchatka record by id from search (tour, place, stay, route): description, price, program, safety facts; route: dated go/caution/no call, permit terms. Published records only.',
    rules: 'A place lists every tour offer with its company, ordered by the platform rule stated in the reply. A route call holds for its stated date only; ask again after it. A record not on the showcase is refused with the reason.',
  },
  create_trip_request: {
    title: 'Trip request',
    lead: 'Whole Kamchatka trip in one request: tour + stay + charter vehicle under one trip id; each partner sees the rest. Human-confirmed, no payment. Sent by the person from a Vedar link.',
    rules: `Pass at least one part: tour + tour_date, stay + check_in + check_out, or transfer_destination + transfer_date. Each part goes to its partner (tour operator, stay owner, manager with carrier); no carrier named — a Vedar manager picks one. ${REQUEST_SENT_BY_PERSON}`,
  },
  get_request_status: {
    title: 'Request status',
    lead: 'Kamchatka request status by key from create_lead, create_booking_request, create_stay_request, request_charter, create_car_rental_request, create_trip_request. No client name or phone.',
    rules: 'A trip has a key per part. Each key lives 90 days; without it there is no status. page is the person\'s request page: they confirm consent there and see replies. ' + ANSWER_RELAY_RULE_EN + ' date is the current date, requested_date the one asked for; if they differ, the booking was moved. notify shows whether the notify_url subscription is alive.',
  },
  change_request: {
    title: 'Change request',
    lead: 'Cancel or move a Kamchatka tour request by its status key when the person asks; the call returns a Vedar link, the person confirms there.',
    rules: 'Key from create_booking_request; call only when the person asked. The call changes nothing: give the person confirm_url; only their click on the Vedar page changes the request. Then: operator has not answered yet — cancelled or moved at once; already answered, booked or agreed — a request goes to the operator, who decides. A request is not a booking. A cancelled request cannot be restored. Moves only to a date with seats for everyone (get_tour_availability), at most three a day. A repeat-call key or another request\'s key cannot change it. Pass outcome, changed and told to the person as is.',
  },
};

/**
 * Телефон и имя у шести заявок — откуда их брать (21.11, панель владельца:
 * 297 отказов на входе за 30 дней — нет телефона, нет согласия, пустая
 * заявка). Схема называла поле обязательным, но не говорила, что его знает
 * только человек: агент слал заявку без телефона или с выдуманным номером.
 * Примера номера в `examples` нет намеренно: модель подставила бы его как
 * настоящий.
 */
const PHONE_ASK_ENGLISH = 'ask the person for their own number in international format (country code first, +7 for Russia, 10–15 digits) and never invent one.';
const NAME_ASK_ENGLISH = 'ask the person.';

/**
 * Английский слой для ПАРАМЕТРОВ — тем же правилом, что для описаний:
 * с 26.11 наружу идёт только английская фраза (русский текст — источник
 * для Кузьмича), схемы Кузьмича не тронуты. Glama TDQS 18.09: Completeness 4/5 — параметры были
 * только по-русски и без примеров. Пример даётся там, где формат однозначен
 * (дата, число, тип); текстовые поля без примера честнее, чем с выдуманным.
 */
/** notify_url — одна английская фраза на все пишущие инструменты (29.10). Слов secret/token здесь нет: их запрещают сторожа OpenAPI и карточки A2A. */
const NOTIFY_URL_ENGLISH = 'Optional HTTPS URL of your receiver (host name, port 443): a signed Standard Webhooks POST on changes of state, date, offered date, tour or group size; the signing key is shown once in the reply. No receiver — omit, never invent one.';

export const PARAM_ENGLISH: Record<string, Record<string, { lead: string; example?: string | boolean }>> = {
  // Пара коннекторов ChatGPT (ступень 2, 12.10) — схемы в lib/mcp/connector-schemas.
  search: {
    query: { lead: 'Search words, 2–200 characters; Russian or English.', example: 'Курильское озеро медведи' },
  },
  fetch: {
    id: { lead: 'Record id from search: tour:<id>, place:<slug>, stay:<uuid> or route:<slug>.', example: 'tour:12' },
  },
  get_request_status: {
    key: { lead: `Status key from the reply of the writing tool, as is (${REQUEST_KEY_MIN_CHARS}–${REQUEST_KEY_MAX_CHARS} characters).` },
  },
  change_request: {
    key: { lead: `Status key from the create_booking_request reply that created the request, as is (${REQUEST_KEY_MIN_CHARS}–${REQUEST_KEY_MAX_CHARS} characters).` },
    action: { lead: 'cancel to cancel the request; change_date to move it to the date in the date field.', example: 'cancel' },
    date: { lead: 'New tour date, YYYY-MM-DD; required for change_date.', example: '2027-07-18' },
    test: { lead: 'true for a dry run: the reply says what would happen; nothing is changed or sent.', example: false },
  },
  get_tours: {
    activity_type: { lead: 'Activity filter, free text (Russian works best): fishing, volcanoes, bears, geysers, trekking. Matches the activity type and the word in the tour title, place, short description or main place; tours that have the word only in the full description or programme come in a separate unverified block (check them with get_tour_details); company and guide names are not searched.', example: 'вулканы' },
    page: { lead: 'Catalogue page, 7 tours each, starting at 1; the reply ends with the page count and the next page.', example: '2' },
  },
  get_tour_details: {
    name: { lead: 'Tour title, numeric ID, a keyword, or the name of a company or guide selling tours (the reply then lists tours and their page, not one tour).', example: 'рыбалка' },
  },
  get_tour_availability: {
    tour: { lead: 'Tour title, keyword or numeric ID from get_tours. A company or guide name returns their tour list without dates — then ask by tour ID.' },
    date_from: { lead: 'Start of the window, a real YYYY-MM-DD in Asia/Kamchatka; default today. An invalid date is an error, not today.', example: '2027-07-15' },
    days: { lead: 'Window length in days, 1–31; default 14.', example: '14' },
    people: { lead: 'Number of travellers, 1–30. When given, each date shows the full booking total — the same calculation the booking itself uses; if the window has no seats, the nearest date with seats for all of them.', example: '2' },
  },
  compare_tours: {
    tours: { lead: 'Two to four tours in the order the user named them: numeric IDs separated by commas (most reliable; from get_tours, get_place_info, get_tour_details) or titles separated by semicolons.', example: '61, 70' },
    criteria: { lead: 'What matters to the user, comma-separated, Russian or English: price, duration, group, difficulty, season, program, included, not included, cancellation, pickup, operator, nearest date; empty — price, duration, nearest date, difficulty, pickup, cancellation, operator.', example: 'цена, отмена' },
    people: { lead: 'Number of travellers, 1-30: the price row then shows the full total for all of them, the same calculation as get_tour_availability, and the nearest-date row the first date with seats for all of them. The tool picks the date of the total and names it per tour: the first date with seats for all of them, or the first date open for a request (tours without a schedule); a total on a date the user named comes from get_tour_availability with date_from and people.', example: '2' },
  },
  get_guardian_context: {
    place: { lead: 'Place or route name.', example: 'Авачинский вулкан' },
  },
  get_place_info: {
    name: { lead: 'Place name.', example: 'Курильское озеро' },
  },
  get_weather: {
    place: { lead: 'Place name as the person said it, matched in the platform directory (Russian works best).', example: 'Мутновский' },
    lat: { lead: 'Latitude in decimal degrees, from the question or another tool\'s reply; use together with lng. Coordinates take precedence over place.', example: '52.45' },
    lng: { lead: 'Longitude in decimal degrees; use together with lat.', example: '158.19' },
    days: { lead: 'Forecast days, 1–7; default 3.', example: '3' },
  },
  get_volcano_status: {
    volcano: { lead: 'Volcano name; empty — all volcanoes elevated on either scale.', example: 'Ключевской' },
  },
  safety_status: {},
  get_flight_board: {
    flight: { lead: 'Flight number as the person said it, any spelling (SU 1731, su1731, HZ-5685); empty — all delayed and cancelled flights.', example: 'SU 1731' },
    scope: { lead: 'Used only without a flight number: "disrupted" (default) — only delayed and cancelled flights; "all" — also the current departures and arrivals from the board (nearest flights, the list is capped).', example: 'all' },
  },
  get_events: {
    date_from: { lead: 'First day, YYYY-MM-DD, Kamchatka date. Without date_to: that single day. Empty: from today.', example: '2026-12-26' },
    date_to: { lead: 'Last day inclusive, YYYY-MM-DD.', example: '2026-12-27' },
    query: { lead: 'Sport, activity or venue in the user\'s words, Russian works best; empty: all events.', example: 'лыжи' },
    free: { lead: '"true": only events with free entry.', example: 'true' },
  },
  search_accommodations: {
    zone: { lead: 'Area: town, valley or resort, as the person said it.', example: 'Паратунка' },
    type: { lead: 'Stay type: hotel, hostel, guesthouse, glamping, apartment, cottage.', example: 'hotel' },
    price_max: { lead: 'Maximum price per night, RUB.', example: '8000' },
  },
  search_transfers: {
    place: { lead: 'Destination or origin word from the question (volcano, lake, river, village); empty — the whole price list.', example: 'Горелый' },
  },
  search_car_rental: {
    query: { lead: 'A word about the car: body type (SUV, minibus, off-road truck), model, or "with driver"; empty — the whole price list. Words like "rent a car" may stay.', example: 'внедорожник' },
    type: { lead: 'Body type if known: car, suv (SUV/4x4), minibus, offroad_truck, vahtovka.', example: 'suv' },
    date_from: { lead: 'Rental start, YYYY-MM-DD: used to count days and the price-list total; the provider confirms availability.', example: '2026-11-10' },
    date_to: { lead: 'Rental end, YYYY-MM-DD.', example: '2026-11-14' },
  },
  search_gear: {
    query: { lead: 'What to rent: tent, sleeping bag, trekking poles, a brand.', example: 'палатка' },
    category: { lead: 'Gear category, if known.' },
    price_max: { lead: 'Maximum price per day, RUB.', example: '1500' },
  },
  make_trip_plan: {
    days: { lead: 'Trip length in days, 3–21; default — the length of a date range in when (10–17 July is 8 days), otherwise 7.', example: '7' },
    interests: { lead: 'Interests in the person\'s own words.', example: 'вулканы и медведи' },
    when: { lead: 'When the trip starts, by the Kamchatka calendar: a month or a day in Russian words, DD.MM.YYYY, a range of days (10–17 July) or YYYY-MM-DD; today and tomorrow are Kamchatka time. Season decides what is possible: always pass the month or dates the person gave. Default is one month from today. Text that is not a date, or a day that does not exist (2027-02-30), is an error and no plan is built: ask the person.', example: '2027-07-10' },
    travel_style: { lead: 'How the traveller wants to go: self (no guide, only where our safety data allows), operator (operator tours) or mixed; default mixed.', example: 'self' },
    rest_days: { lead: 'Rest days to add, 0–14; a weather reserve day is added separately when needed.', example: '1' },
    adults: { lead: 'Number of adults, 1–30; default 2, and the answer says it was assumed.', example: '2' },
    children: { lead: 'Age of each child in years — NOT a count: two children aged 6 and 10 → "6, 10" or "6 years, 10 years"; one child aged 2 → "2 years"; a baby under one → "0 years". A single bare number is ambiguous (one child\'s age or how many children?) and returns a refusal with no plan. The youngest age decides which activities are allowed: if you only know how many children, ask the person for each age. No children — omit the field.', example: '6, 10' },
    budget_tier: { lead: 'Budget level: economy, comfort or premium; default comfort.', example: 'economy' },
  },
  edit_trip_plan: {
    plan_id: { lead: 'Plan ID from the make_trip_plan answer.' },
    action: { lead: 'add_day (a day with an activity), remove_day, move_day, replace_day (another activity that day), set_lodging, set_party (group), shift_dates (the whole trip) or flight_delay (only when the person says the flight is delayed).', example: 'add_day' },
    day: { lead: 'Day number in the plan, for remove_day, move_day and replace_day.', example: '3' },
    to_day: { lead: 'New position of the day, for move_day.', example: '2' },
    interest: { lead: 'Activity for add_day and replace_day, free text (Russian works best).', example: 'рыбалка' },
    lodging: { lead: 'Lodging level for set_lodging: economy (camps, hostels, tents), comfort (hotels, apartments) or premium (lodges).', example: 'economy' },
    delay_days: { lead: 'For flight_delay: how many days the arrival flight is delayed, 1–7.', example: '2' },
    keep_return: { lead: 'For flight_delay: yes keeps the return date and shortens the trip (default); no shifts the whole trip.', example: 'yes' },
    adults: { lead: 'For set_party: number of adults, 1–30; omitted keeps the current number.', example: '3' },
    children: { lead: 'For set_party: age of each child in years — NOT a count ("6, 10" or [6, 10]; a baby under one — "0 years" or [0]); "no" removes the children; omitted keeps the current children. An activity too young for the youngest child is a refusal naming the days.', example: '6, 10' },
    start_date: { lead: 'For shift_dates: the new first day of the trip, by the Kamchatka calendar — YYYY-MM-DD, DD.MM.YYYY, or a day or month in Russian words; the trip keeps its length.', example: '2027-07-20' },
    shift_days: { lead: 'For shift_dates without start_date: how many days to move the trip, signed — 7 is a week later, -3 is three days earlier.', example: '7' },
  },
  create_lead: {
    name: { lead: `Traveller's name, required; ${NAME_ASK_ENGLISH}` },
    phone: { lead: `Contact phone, required; ${PHONE_ASK_ENGLISH}` },
    comment: { lead: 'The request: dates, group size, interests.' },
    interest: { lead: 'Tour or route name, if already chosen.' },
    plan_id: { lead: 'Plan ID from make_trip_plan when the request is for that plan: the manager gets the whole plan (group, tours by day, estimate).', example: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed' },
    notify_url: { lead: NOTIFY_URL_ENGLISH },
    test: WRITE_TEST_ENGLISH,
    idempotency_key: IDEMPOTENCY_ENGLISH,
    consent: { lead: "Explicit consent to process name and phone and pass them to Vedar's partner tour operators (the request has no named operator and may reach several); ask the person and pass true, otherwise the request is not created.", example: true },
  },
  create_booking_request: {
    tour: { lead: 'Numeric tour ID or tour title from get_tours / get_tour_availability. A company or guide name, or a partial word match, creates no request: the reply lists tours by ID.' },
    date: { lead: 'Tour date, YYYY-MM-DD.', example: '2027-07-15' },
    participants: { lead: 'Number of people, 1–30; default 1.', example: '2' },
    name: { lead: `Traveller's name, required; ${NAME_ASK_ENGLISH}` },
    phone: { lead: `Phone for confirmation, required; ${PHONE_ASK_ENGLISH}` },
    comment: { lead: 'Wishes, questions, group composition.' },
    plan_id: { lead: 'Plan ID from make_trip_plan when this tour is part of that plan: the operator sees the whole trip.', example: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed' },
    notify_url: { lead: NOTIFY_URL_ENGLISH },
    test: WRITE_TEST_ENGLISH,
    idempotency_key: IDEMPOTENCY_ENGLISH,
    consent: { lead: 'Explicit consent to process name and phone for this request; ask the person and pass true, otherwise the request is not created.', example: true },
  },
  create_trip_request: {
    participants: { lead: 'Number of people in the trip; aliases guests, passengers, participants_count, guest_count are accepted.', example: '5' },
    tour: { lead: 'Tour ID or name from get_tours.' },
    tour_date: { lead: 'Tour date, YYYY-MM-DD.', example: '2026-11-15' },
    stay: { lead: 'Stay name or ID from search_accommodations.' },
    check_in: { lead: 'Check-in date, YYYY-MM-DD.', example: '2026-11-15' },
    check_out: { lead: 'Check-out date, YYYY-MM-DD.', example: '2026-11-18' },
    transfer_destination: { lead: 'Transfer route or destination.', example: 'Yelizovo airport - Paratunka' },
    transfer_date: { lead: 'Transfer date, YYYY-MM-DD.', example: '2026-11-15' },
    transfer_date_to: { lead: 'Last day of the charter, YYYY-MM-DD, if several days.' },
    carrier: { lead: 'Carrier name from search_transfers; omit and a Vedar manager picks one.' },
    name: { lead: `Traveller's name, required; ${NAME_ASK_ENGLISH}` },
    phone: { lead: `Phone partners will call back, required; ${PHONE_ASK_ENGLISH}` },
    comment: { lead: 'Wishes for all partners of the trip.' },
    plan_id: { lead: 'Plan ID from make_trip_plan when the trip follows that plan: every part carries the plan; omitted people, tour date (for a tour ID from the plan) and stay dates are taken from the plan.', example: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed' },
    notify_url: { lead: NOTIFY_URL_ENGLISH },
    test: WRITE_TEST_ENGLISH,
    idempotency_key: IDEMPOTENCY_ENGLISH,
    consent: { lead: 'Explicit consent to process name and phone and pass them to every partner of the trip; pass true, otherwise refused.', example: true },
  },
  create_stay_request: {
    accommodation: { lead: 'Stay name or ID from search_accommodations.' },
    check_in: { lead: 'Check-in date, YYYY-MM-DD; with plan_id, omitted means the first day of the plan.', example: '2027-07-15' },
    check_out: { lead: 'Check-out date, YYYY-MM-DD, after check-in, at most 60 nights; with plan_id, omitted means the last day of the plan.', example: '2027-07-17' },
    guests: { lead: 'Number of guests, 1–50; default from the plan, otherwise 1.', example: '4' },
    name: { lead: `Guest's name, required; ${NAME_ASK_ENGLISH}` },
    phone: { lead: `Phone the owner will call back, required; ${PHONE_ASK_ENGLISH}` },
    comment: { lead: 'Wishes for the owner.' },
    plan_id: { lead: 'Plan ID from make_trip_plan when the request belongs to that plan: the owner sees the whole trip; omitted dates and guests are taken from the plan, and a mismatch with the plan is named in the reply.', example: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed' },
    notify_url: { lead: NOTIFY_URL_ENGLISH },
    test: WRITE_TEST_ENGLISH,
    idempotency_key: IDEMPOTENCY_ENGLISH,
    consent: { lead: "Explicit consent to process name and phone and pass them to the stay's owner; ask the person and pass true, otherwise the request is not created.", example: true },
  },
  create_car_rental_request: {
    company: { lead: 'Rental company name or slug from search_car_rental; may be omitted when there is only one.', example: 'laguna-prokat' },
    car: { lead: 'Car exactly as in the search_car_rental price list.', example: 'Suzuki Jimny' },
    date_from: { lead: 'Rental start, YYYY-MM-DD; with plan_id, omitted means the first day of the plan.', example: '2026-11-10' },
    date_to: { lead: 'Rental end, inclusive, YYYY-MM-DD; with plan_id, omitted means the last day of the plan.', example: '2026-11-14' },
    pickup: { lead: 'Pickup place if the person named one: airport, town, address.', example: 'аэропорт Елизово' },
    name: { lead: `Renter's name, required; ${NAME_ASK_ENGLISH}` },
    phone: { lead: `Contact phone, required; ${PHONE_ASK_ENGLISH}` },
    comment: { lead: 'Wishes: child seat, drop-off elsewhere, etc.' },
    plan_id: { lead: 'Plan ID from make_trip_plan when the request belongs to that plan: the manager and the rental company see the whole trip; omitted dates are taken from the plan, and a mismatch with the plan is named in the reply.', example: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed' },
    notify_url: { lead: NOTIFY_URL_ENGLISH },
    test: WRITE_TEST_ENGLISH,
    idempotency_key: IDEMPOTENCY_ENGLISH,
    consent: { lead: 'Explicit consent to process name and phone and pass them to the rental company; ask the person and pass true, otherwise the request is not created.', example: true },
  },
  request_charter: {
    destination: { lead: 'Where to go: a word from the carrier price list or your own destination.', example: 'Горелый' },
    date_from: { lead: 'Departure date, YYYY-MM-DD.', example: '2027-07-15' },
    date_to: { lead: 'Return date, YYYY-MM-DD, if known.', example: '2027-07-17' },
    passengers: { lead: 'Number of people, 1–60; with plan_id, omitted means the people of the plan.', example: '8' },
    name: { lead: `Customer's name, required; ${NAME_ASK_ENGLISH}` },
    phone: { lead: `Contact phone, required; ${PHONE_ASK_ENGLISH}` },
    carrier: { lead: 'Carrier name or slug from search_transfers; required when there is more than one carrier.', example: 'shatun' },
    comment: { lead: 'Wishes: how many days the vehicle is needed, what to carry, pickup place.' },
    plan_id: { lead: 'Plan ID from make_trip_plan when the request belongs to that plan: the manager and the carrier see the whole trip; an omitted number of people is taken from the plan, and a mismatch with the plan is named in the reply.', example: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed' },
    notify_url: { lead: NOTIFY_URL_ENGLISH },
    test: WRITE_TEST_ENGLISH,
    idempotency_key: IDEMPOTENCY_ENGLISH,
    consent: { lead: 'Explicit consent to process name and phone for this request; ask the person and pass true, otherwise the request is not created.', example: true },
  },
};

interface JsonSchemaLike {
  properties?: Record<string, { description?: string; examples?: unknown[]; [k: string]: unknown }>;
  [k: string]: unknown;
}

/**
 * Копия схемы с английским описанием у каждого параметра — вместо русского,
 * а не перед ним (26.11, «Ужми описания»); исходная схема Кузьмича не мутируется.
 */
function withParamEnglish(name: string, schema: unknown): unknown {
  const en = PARAM_ENGLISH[name];
  if (!en || typeof schema !== 'object' || schema === null) return schema;
  const copy = JSON.parse(JSON.stringify(schema)) as JsonSchemaLike;
  for (const [param, prop] of Object.entries(copy.properties ?? {})) {
    const p = en[param];
    if (!p) continue;
    prop.description = p.lead;
    if (p.example !== undefined) prop.examples = [p.example];
  }
  return copy;
}

/** Описание инструмента наружу: английская фраза и правила, без русского дубля. */
export function englishToolDescription(name: string): string | undefined {
  const en = TOOL_ENGLISH[name];
  if (!en) return undefined;
  return en.rules ? `${en.lead} ${en.rules}` : en.lead;
}

export interface PublicMcpTool {
  name: string;
  /** Человеческое имя для каталогов и списков хоста. */
  title?: string;
  description: string;
  inputSchema: unknown;
  /** Схема результата (ревизия 2025-06-18) — у инструментов, отдающих structuredContent. */
  outputSchema?: unknown;
  annotations?: McpToolAnnotations;
  /** MCP Apps (#5018): карточка ответа — `_meta.ui.resourceUri` на ресурс `ui://`. */
  _meta?: { ui: { resourceUri: string } };
}

function withAnnotations(tool: { name: string; description: string; inputSchema: unknown; outputSchema?: unknown }): PublicMcpTool {
  const hints = TOOL_ANNOTATIONS[tool.name];
  const en = TOOL_ENGLISH[tool.name];
  // Нет записи — нет подсказок и нет английского слоя, а не выдуманные. По
  // спеке все hint'ы необязательны; отсутствие честнее угаданного
  // `readOnlyHint: true`. Русское описание Кузьмича остаётся целиком.
  const described = en
    ? { ...tool, title: en.title, description: englishToolDescription(tool.name) ?? tool.description, inputSchema: withParamEnglish(tool.name, tool.inputSchema) }
    : tool;
  return hints && en ? { ...described, annotations: { title: en.title, ...hints } } : described;
}

/**
 * Схемы результата у инструментов из реестра Кузьмича: только у тех, чей
 * исполнитель отдаёт structuredContent (onStructured в lib/kuzmich/core).
 * Статус места полями — ревью MCP 08.11.
 */
const REGISTRY_OUTPUT_SCHEMAS: Readonly<Record<string, unknown>> = {
  get_guardian_context: GUARDIAN_OUTPUT_SCHEMA,
  // Туры страницы полями и текст целиком (#5017, после #5011: клиент,
  // читающий одни поля, не теряет ни список, ни оговорки).
  get_tours: TOURS_OUTPUT_SCHEMA,
};

type SourceTool = { name: string; description: string; inputSchema: unknown; outputSchema?: unknown };

/** Инструменты, как их описывают Кузьмич и константы заявок, — по-русски. */
const SOURCE_TOOLS: readonly SourceTool[] = [
  ...Object.values(TOOL_REGISTRY)
    .filter((t) => !EXCLUDED_TOOLS.has(t.definition.function.name))
    .map((t) => ({
      name: t.definition.function.name,
      description: t.definition.function.description,
      // OpenAI-style parameters — это та же JSON-схема, что MCP inputSchema
      inputSchema: t.definition.function.parameters,
      ...(REGISTRY_OUTPUT_SCHEMAS[t.definition.function.name]
        ? { outputSchema: REGISTRY_OUTPUT_SCHEMAS[t.definition.function.name] }
        : {}),
    })),
  // Пара коннекторов ChatGPT (lib/mcp/connector-tools): не из реестра
  // Кузьмича — у чата свой поиск по словам ему не нужен, а ChatGPT без этих
  // двух имён сервер не подключает.
  SEARCH_TOOL,
  FETCH_TOOL,
  // Состояние заявки по ключу (ступень 1 контура, 12.10): тоже не из реестра
  // Кузьмича — в чате заявку видно и так, ключ нужен внешнему агенту.
  GET_REQUEST_STATUS_TOOL,
  // Отмена и перенос заявки на тур по её ключу (12.11): тоже не из реестра
  // Кузьмича — у человека в чате для этого кнопки «Моей поездки».
  CHANGE_REQUEST_TOOL,
  CREATE_LEAD_TOOL,
  BOOKING_REQUEST_TOOL,
  STAY_REQUEST_TOOL,
  REQUEST_CHARTER_TOOL,
  CAR_RENTAL_REQUEST_TOOL,
  TRIP_REQUEST_TOOL,
];

/**
 * Схема ответа наружу — без описаний полей, кроме несущих правило (#4238):
 * половина веса tools/list была в них. Поля, типы и обязательность те же.
 */
function withCompactOutput(tool: PublicMcpTool): PublicMcpTool {
  return tool.outputSchema === undefined ? tool : { ...tool, outputSchema: compactOutputSchema(tool.outputSchema) };
}

/** Инструмент с карточкой MCP Apps объявляет её ресурс; остальные — как были. */
/**
 * Карточка объявляется, только когда её ресурс читается: ui:// отдаёт тот же
 * resources/*, что навыки, и с выключенными навыками resources/read ответил
 * бы -32601 на объявленный адрес (ревью Bugbot после #5115).
 */
export function appMetaFor(name: string, resourcesOn: boolean = MCP_SKILLS_ENABLED): { ui: { resourceUri: string } } | null {
  const uri = TOOL_APP_URIS[name];
  return uri && resourcesOn ? { ui: { resourceUri: uri } } : null;
}

function withAppMeta(tool: PublicMcpTool): PublicMcpTool {
  const meta = appMetaFor(tool.name);
  return meta ? { ...tool, _meta: meta } : tool;
}

export const PUBLIC_MCP_TOOLS: PublicMcpTool[] = SOURCE_TOOLS.map(withAnnotations).map(withCompactOutput).map(withAppMeta);

/**
 * Русское описание каждого публичного инструмента — для страницы /mcp, которую
 * читает человек по-русски. Агенту в tools/list идёт английское (26.11).
 */
export const PUBLIC_MCP_TOOL_DESCRIPTIONS_RU: Readonly<Record<string, string>> = Object.fromEntries(
  SOURCE_TOOLS.map((t) => [t.name, t.description]),
);

export const PUBLIC_MCP_TOOL_NAMES = new Set(PUBLIC_MCP_TOOLS.map((t) => t.name));

/**
 * Human-work write tools (see below). Kept explicit, not derived from
 * annotations: edit_trip_plan writes only an anonymous draft, so deriving
 * this set from readOnlyHint would put plan editing under the strict
 * 5-per-hour request limit and label it as sending data to a human.
 */
// Human-work writes: the six request tools. They send a traveller's
// name/phone to the platform/operator and therefore need explicit consent
// and the strict write rate limit. edit_trip_plan is a write by annotation
// (it persists an anonymous draft) but is deliberately not in this set:
// no human receives it, no personal data is required.
export const WRITE_TOOL_NAMES = new Set([
  'create_lead',
  'create_booking_request',
  'create_stay_request',
  'request_charter',
  'create_car_rental_request',
  'create_trip_request',
]);

/**
 * Инструменты, которые меняют уже существующую заявку по её ключу (12.11).
 * Отдельный набор, не WRITE_TOOL_NAMES: согласия и телефона здесь нет, а счёт
 * «5 заявок в час» у заявок свой.
 */
export const CHANGE_TOOL_NAMES = new Set(['change_request']);

/**
 * Инструменты, которым аргументом приходит ключ заявки. Значение аргументов
 * таких вызовов в журнал не пишется ни под каким именем: агент, перепутавший
 * поле, прислал бы ключ как `status_key`, и правило «по имени аргумента» его
 * не узнало бы (ревью безопасности к #3280). Полноту держит тест: инструмент
 * с параметром `key` в схеме обязан быть здесь (tests/unit/mcp-call-reason).
 */
export const KEY_ARG_TOOL_NAMES = new Set(['get_request_status', ...CHANGE_TOOL_NAMES]);

/**
 * Лимит чтения с одного адреса в минуту. Один источник для сервера
 * (app/api/mcp) и для текста на /mcp: число на странице не может разойтись
 * с тем, что сервер делает на самом деле.
 */
export const MCP_READ_PER_MINUTE = 30;

export const MCP_SERVER_INFO = {
  name: 'vedar-mcp',
  // Имя для людей (serverInfo.title, ревизия 2025-06-18) — то, под которым
  // коннектор числится в каталогах.
  title: 'Ведар — Камчатка',
  version: '2.10.3',
  description: 'Ведар — живые местные данные о безопасности Камчатки: предупреждения МЧС, статус вулканов, зимники, перевалы и закрытия дорог, а также туры местных операторов. Заявок шесть: поездка целиком (create_trip_request), подбор (create_lead), тур на дату (create_booking_request), машина целиком (request_charter), жильё на даты (create_stay_request), прокат без водителя (create_car_rental_request) — все подтверждает человек.',
  // Ревизия 2025-11-25: ссылка на страницу подключения (та же, что
  // websiteUrl в server.json) и значок — тот же файл, что apple-touch-icon
  // сайта, на постоянном адресе домена.
  websiteUrl: 'https://vedarai.ru/mcp',
  icons: [{ src: 'https://vedarai.ru/apple-touch-icon.png', mimeType: 'image/png', sizes: ['180x180'] }],
} as const;
