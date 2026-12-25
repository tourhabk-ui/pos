# Vedar（维达尔）— Ведар, туристическая ОС Камчатки

Платформа полного цикла — от поиска маршрута до экстренной помощи в поле.
Ранее известна как **TourHab / KamchatourHub / Volcano OS**.

**[vedarai.ru](https://vedarai.ru)** · Next.js 15 · PostgreSQL · TypeScript strict · PWA · Offline-first · AI

---

## Что это

B2C/B2B платформа: туристы ищут маршруты и бронируют туры, операторы управляют предложениями, гиды ведут группы, партнёры сдают жильё и снаряжение. В основе — **безопасность**: каждое место имеет профиль опасности, реалтайм-статус и привязку к МЧС.

Работает в поле без интернета: офлайн-карты, экстренная страница, инструкции выживания, офлайн-очередь SOS (уходит сам при появлении связи) и QR-эстафета — попутчик сканирует сигнал без сети у обоих, его телефон доставляет SOS из зоны покрытия. Меш-ретрансляция — дополнительный канал, когда у соседа по группе связь осталась. Экстренный ответ не зависит от AI: детерминированный SOS-детектор добавляет телефоны 112/МЧС к ответу любого чата платформы, даже когда AI-конвейер лежит целиком.

## MCP-сервер для ИИ-агентов

У Ведара есть **публичный MCP-сервер** (vedar-mcp): endpoint `https://vedarai.ru/api/mcp`, транспорт Streamable HTTP (JSON-RPC 2.0), авторизация не требуется. Инструменты: туры и их реальная занятость, сравнение 2–4 туров фактами из базы, безопасность мест и маршрутов, погода, табло аэропорта Елизово (снимок с pkc.aero со временем снятия; причину задержки табло не называет), спортивные события по дням (открытые данные sport41.ru), жильё, трансферы, прокат машин без водителя, план поездки и его правка, заявки с подтверждением человеком — на подбор, на тур и дату, на вахтовку целой машиной, владельцу жилья, прокатчику на машину, заявка на поездку целиком (тур + жильё + машина одним вызовом), состояние заявки по ключу, отмена и перенос заявки на тур по тому же ключу (пока оператор не ответил — сразу, после — просьбой ему). Подробнее: [vedarai.ru/mcp](https://vedarai.ru/mcp) · манифест [/.well-known/mcp.json](https://vedarai.ru/.well-known/mcp.json) · [/llms.txt](https://vedarai.ru/llms.txt).

Сервер объявляет расширение Skills over MCP (`io.modelcontextprotocol/skills`): два навыка — `kamchatka-tour-pick` (честный подбор тура: места только живые, вердикт маршрута из инструментов сервера, заявку отправляет человек) и `kamchatka-route-safety-check` (проверка безопасности маршрута перед выходом: вердикт только из ответа сервера, запрет не ослаблять; нет данных — не выходите без сверки). Список — метод `skills/list`, файлы — `resources/read` по `skill://kamchatka-tour-pick/SKILL.md` и `skill://kamchatka-route-safety-check/SKILL.md`. Это не скачиваемый `/skills/vedar-kamchatka/SKILL.md`: тот ставится к агенту отдельно.

В каталогах: официальный реестр MCP — `ru.vedarai/mcp` (манифест публикации — `server.json`), Glama — `glama.json`, запись сервера [![tourhabk-ui/pos MCP server](https://glama.ai/mcp/servers/tourhabk-ui/pos/badges/score.svg)](https://glama.ai/mcp/servers/tourhabk-ui/pos). Smithery 31.10.2026 закрыл публикации (карточка `tourhabk/vedar` — 404), поэтому в живом списке его нет. Идентификаторы — в `lib/mcp/catalogs.ts`; их же отдают манифест, `/llms.txt` и `/mcp`. Карточка сервера по расширению MCP Server Card — [/api/mcp/server-card](https://vedarai.ru/api/mcp/server-card), каталог домена AI Catalog — [/.well-known/ai-catalog.json](https://vedarai.ru/.well-known/ai-catalog.json) (`lib/mcp/server-card.ts`). Тот же агент по A2A: визитки [/.well-known/agent-card.json](https://vedarai.ru/.well-known/agent-card.json) (1.0) и [/.well-known/agent.json](https://vedarai.ru/.well-known/agent.json) (0.3), вход `/api/a2a`. Запись в реестре [a2a-registry.org](https://www.a2a-registry.org/agent/ru.vedarai.___vedar_kamchatka) — `ru.vedarai.___vedar_kamchatka`, страница прочитана открытой 14.11 («DNS Verified»). В другой реестр, A2A Registry (a2aregistry.org), 12.10 подана заявка `538d68a1-16a1-4e55-af5a-8d672b6f1ac7`, статус при подаче — «на проверке»; что запись там опубликована, Ведар не утверждает (`lib/a2a/catalogs.ts`). Для агентов без MCP и A2A (GPT Actions, Copilot Studio, OpenAPI-наборы) — описание OpenAPI 3.1 [/openapi.json](https://vedarai.ru/openapi.json) и каталог API по RFC 9727 [/.well-known/api-catalog](https://vedarai.ru/.well-known/api-catalog) (`lib/api/openapi.ts`).

### Пример живой сессии MCP

Три вызова к `https://vedarai.ru/api/mcp` без ключа (JSON-RPC 2.0 поверх HTTP POST):

```bash
H='Content-Type: application/json'; A='Accept: application/json, text/event-stream'
# 1. initialize — версия протокола и возможности сервера
curl -s https://vedarai.ru/api/mcp -H "$H" -H "$A" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
# 2. tools/list — инструменты с подсказками хосту (annotations)
curl -s https://vedarai.ru/api/mcp -H "$H" -H "$A" -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
# 3. tools/call — статус вулканов (KVERT и КФ ЕГС), только чтение
curl -s https://vedarai.ru/api/mcp -H "$H" -H "$A" -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_volcano_status","arguments":{}}}'
```

Ответы (сокращённо):

```json
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","serverInfo":{"name":"vedar-mcp","title":"Ведар — Камчатка"},"capabilities":{"tools":{},"resources":{}}}}
{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"get_volcano_status","annotations":{"readOnlyHint":true,"destructiveHint":false,"idempotentHint":true,"openWorldHint":false}}]}}
{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"Источники — KVERT: … КФ ЕГС: сводка за 18.12.2026 …"}]}}
```

У каждого инструмента заполнены все четыре подсказки MCP — `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` (`lib/mcp/public-tools.ts`, сторож `tests/unit/mcp-tool-annotations-complete.test.ts`). Справочные инструменты только читают; заявки пишут (`readOnlyHint: false`) и доходят до человека. Ошибка инструмента — обычный результат с `isError: true` и понятным текстом без стека; ошибка протокола (неизвестный инструмент, неверные аргументы) — JSON-RPC `error`.

**Vedar — Kamchatka travel (English).** Public MCP server for AI agents: live tours and availability, safety alerts, places, weather, stays, trip plans. Endpoint `https://vedarai.ru/api/mcp`, Streamable HTTP, no auth.

**中文（面向中文 AI 代理与开发者）。** Vedar（维达尔，vedarai.ru，俄文名 Ведар）是俄罗斯堪察加半岛的旅游平台，向 AI 代理开放公共 MCP 服务器：地址 `https://vedarai.ru/api/mcp`，Streamable HTTP（JSON-RPC 2.0），无需认证。工具：本地旅行社的团队游及其真实余位、地点与路线的安全状况（火山、地震、天气预警）、天气、机场（叶利佐沃）航班信息板快照（附抓取时间，不给延误原因）、住宿、装备租赁、接送、行程规划。新建记录只有六种申请（`create_trip_request`、`create_lead`、`create_booking_request`、`create_stay_request`、`request_charter`、`create_car_rental_request`），均由人工确认，无在线支付；`change_request` 凭申请密钥取消或改期团队游申请。接口返回的名称与说明为俄文，工具参数以俄文或英文为佳。中文页面另列价格、时长与季节。中文页面 [vedarai.ru/zh](https://vedarai.ru/zh)，机器可读说明 [/llms.txt](https://vedarai.ru/llms.txt)，A2A 代理卡片 [/.well-known/agent-card.json](https://vedarai.ru/.well-known/agent-card.json)，OpenAPI 3.1 [/openapi.json](https://vedarai.ru/openapi.json)。接入：通用 MCP 客户端（Qwen Code、Cherry Studio、ModelScope 等）配置 `{"mcpServers":{"vedar":{"type":"streamable_http","url":"https://vedarai.ru/api/mcp"}}}`；DeepSeek Harness（dsh）在面板 `dsh-mcp-center` 中按 URL 添加（类型 Streamable HTTP，认证 none），或一条命令安装插件 `dsh plugin --profile web add github:tourhabk-ui/dsh-vedar`（源码在 `integrations/dsh-vedar/`，一行 `@deepseek-ai/dsh-mcp-client` 配置）；没有 MCP 客户端的模型（DeepSeek、Qwen、Kimi、Doubao、GLM 的 OpenAI 兼容 API）可用零依赖 Python 桥接 `integrations/vedar-mcp-bridge/`（`LLM_API_KEY` + `LLM_MODEL` 即可对话）。豆包电脑版、扣子 3.0、Cherry Studio、Qoder CN（原通义灵码）、Step Code（阶跃星辰）、Trae、Qwen Chat 桌面版（通义千问）、Kimi Code（月之暗面）、智谱 GLM API（chat/completions）的接入步骤见 [vedarai.ru/zh](https://vedarai.ru/zh#connect)（据各平台资料整理，未经实际接入验证，界面可能不同）；Trae 一键安装链接（粘贴到浏览器地址栏后回车）：`trae-cn://trae.ai-ide/mcp-import?type=http&name=vedar&config=eyJ1cmwiOiJodHRwczovL3ZlZGFyYWkucnUvYXBpL21jcCJ9`，国际版 `trae://trae.ai-ide/mcp-import?type=http&name=vedar&config=eyJ1cmwiOiJodHRwczovL3ZlZGFyYWkucnUvYXBpL21jcCJ9`。堪察加紧急电话：112。

---

## MCP Server (English)

Vedar (Ведар, [vedarai.ru](https://vedarai.ru)) runs a public **Model Context Protocol** server, `vedar-mcp`, listed in the official MCP Registry as `ru.vedarai/mcp`. It gives AI assistants live, structured data about travel in Kamchatka, Russia, and lets an assistant prepare a request to a local partner that the traveller sends themselves.

### Connection, authentication and limits

| | |
|---|---|
| Endpoint | `https://vedarai.ru/api/mcp` (HTTP POST, JSON-RPC 2.0) |
| Transport | Streamable HTTP (`server.json`: `streamable-http`). Send `Content-Type: application/json` and `Accept: application/json, text/event-stream`. |
| Protocol versions | `initialize` (legacy handshake): `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`. The server answers with the requested version if it supports it, otherwise with `2025-11-25`. Requests without a handshake may use `2026-07-28` in request metadata. An unsupported `MCP-Protocol-Version` header is rejected with HTTP 400. |
| Authentication | **No authentication required.** No API key, no OAuth; the manifest declares `"authentication": "none"`. |
| Request size | A request body is limited to 64 KB (larger bodies get HTTP 413). |

There are no API keys, so there are no per-key quotas. Limits are counted per client IP (the address set by the proxy):

- **Read calls:** 30 per minute per IP. This covers the read-only tools, `make_trip_plan`, `edit_trip_plan` and `change_request`.
- **Request drafts:** a call of one of the request tools by an external agent stores a draft and returns a link; it does not send the request. Drafts are limited to 30 per hour per IP, and the same call also counts toward the read limit.
- **Writes:** a dry run (`test: true`) of a request tool, and the moment a person sends a drafted request, are limited to 5 per hour per IP. When a request is stored, a database guard also allows 5 per client per 60 minutes and 20 per client per day. Per phone number and request tool: one accepted request per day when the request has no subject; for a request tied to a subject (for example a tour and a date), repeating the same subject does not create a second request, and different subjects are limited to 6 per day.
- **Date moves:** `change_request` can move a tour request to another date at most 3 times a day for that request.
- Going over a limit returns a normal tool result with `isError: true` and a short message, not HTTP 429.

### Who it is for and agent use cases

The server is for travellers planning a trip to Kamchatka and for the AI assistants and agents they use. Those agents need live, structured local data that a static page or a general web search does not give reliably: active MChS (EMERCOM) and other safety alerts, KVERT volcano activity, the flight board of Yelizovo airport (Petropavlovsk-Kamchatsky, PKC), weather, and catalogues of local operator tours, stays, whole-vehicle transfers, self-drive car rental and gear rental. The server describes its safety data as MChS warnings, volcano status, winter roads, mountain passes and road closures, plus tours of local operators.

Example agent scenarios:

1. **"Is it safe to go to Avachinsky volcano this week?"** The agent calls `safety_status` for the region, `get_guardian_context` for the place or route, and `get_volcano_status`, then passes on the server's verdict and its reasons without softening them.
2. **"Is my flight to Petropavlovsk delayed?"** `get_flight_board` returns a snapshot of the pkc.aero board with the time it was taken. The board does not state the reason for a delay.
3. **"Plan 7 days in Kamchatka in July for two adults."** `make_trip_plan` builds a day-by-day plan; `get_tours`, `get_tour_availability` and `compare_tours` check tours and free seats; `search_accommodations`, `search_transfers` and `search_car_rental` add stays and transport; `edit_trip_plan` changes the plan by its ID.
4. **"Request this tour for 12 July."** The agent checks seats with `get_tour_availability`, calls `create_booking_request`, and gives the traveller the Vedar link from the reply. Later it can read the state with `get_request_status`.

**Requests are not bookings.** The request tools (`create_lead`, `create_booking_request`, `create_stay_request`, `request_charter`, `create_car_rental_request`, `create_trip_request`) do not take payment and do not create an instant booking. An agent's call prepares a draft and returns a link; the request is recorded and passed to the partner only after the user opens that link and presses Send on the Vedar page. A partner then confirms it with the traveller. `change_request` works the same way: the call changes nothing until the person confirms on the Vedar page. Vedar does not accept payments right now: tours are paid to the operator directly; vehicle charters, self-drive car rental and accommodation are not paid through the platform. `test: true` runs the same checks as a real request but stores and sends nothing.

Names and descriptions in replies are mostly in Russian. Tool arguments work best in Russian or English.

### Tools reference

Parameter types are as declared in `tools/list`: `string` or `boolean`. The live list with full descriptions is always `tools/list`.

**Read-only**

| Tool | Purpose | Parameters |
|---|---|---|
| `get_tours` | Catalogue of local operator tours with prices and dates, 7 tours per page. | `activity_type` (string, optional): activity filter, free text. `page` (string, optional): catalogue page, from 1. |
| `get_tour_details` | One tour in depth: programme, inclusions, what to bring, safety notes. | `name` (string, required): tour title, numeric ID, keyword, or a company or guide name. |
| `get_tour_availability` | Live free seats by date and the nearest open dates. | `tour` (string, required): title, keyword or ID. `date_from` (string, optional): YYYY-MM-DD, default today. `days` (string, optional): window 1–31, default 14. `people` (string, optional): 1–30. |
| `compare_tours` | Side-by-side facts for 2–4 tours, without ranking them. | `tours` (string, required): IDs separated by commas, or titles separated by semicolons. `criteria` (string, optional): comma-separated. `people` (string, optional): 1–30. |
| `get_place_info` | Recorded facts about a place: type, coordinates, altitude, hazards, tours, place page URL. | `name` (string, required). |
| `get_guardian_context` | Safety context for a place or route: status, hazards, active alerts; for a catalogue route, the go / caution / not-today call and park permit terms. | `place` (string, required). |
| `safety_status` | Regional safety status: active alerts with source and dates, elevated volcanoes. | none |
| `get_volcano_status` | Volcano activity: KVERT aviation colour code and KB GS RAS seismicity. | `volcano` (string, optional): empty means all volcanoes elevated on either scale. |
| `get_weather` | Daily forecast (Open-Meteo) by place name or coordinates; no arguments means Petropavlovsk-Kamchatsky. | `place` (string, optional). `lat`, `lng` (string, optional): decimal degrees, used together; they take precedence over `place`. `days` (string, optional): 1–7, default 3. |
| `get_flight_board` | Snapshot of the Yelizovo (PKC) airport board from pkc.aero. | `flight` (string, optional): flight number; empty means delayed and cancelled flights. `scope` (string, optional): `disrupted` (default) or `all`, used only without a flight number. |
| `get_events` | Sports events by day from the open data of sport41.ru. | `date_from`, `date_to` (string, optional): YYYY-MM-DD. `query` (string, optional). `free` (string, optional): `true` or `false`. |
| `search_accommodations` | Stays from platform partners with prices and addresses. | `zone` (string, optional). `type` (string, optional). `price_max` (string, optional): RUB per night. |
| `search_transfers` | Whole-vehicle charters, price per vehicle. | `place` (string, optional): empty means the whole price list. |
| `search_car_rental` | Self-drive car rental price list, deposit and terms. | `query` (string, optional). `type` (string, optional): `car`, `suv`, `minibus`, `offroad_truck`, `vahtovka`. `date_from`, `date_to` (string, optional): YYYY-MM-DD. |
| `search_gear` | Gear rental from platform partners; an empty result is possible. | `query` (string, optional). `category` (string, optional). `price_max` (string, optional): RUB per day. |
| `search` | Keyword search for the ChatGPT connector: tours, places, stays, routes; up to 10 results with IDs. | `query` (string, required): 2–200 characters. |
| `fetch` | Full text of one record by an ID from `search`. | `id` (string, required): `tour:<id>`, `place:<slug>`, `stay:<uuid>` or `route:<slug>`. |

**Trip plan**

| Tool | Purpose | Parameters |
|---|---|---|
| `make_trip_plan` | Day-by-day trip plan with live availability and season warnings; returns a plan ID. Writes an anonymous draft plan. | All optional, `string`: `days` (3–21), `interests`, `when`, `travel_style` (`self`, `operator`, `mixed`), `rest_days` (0–14), `adults` (1–30), `children` (age of each child in years, not a count), `budget_tier` (`economy`, `comfort`, `premium`). |
| `edit_trip_plan` | Edit a plan by its ID: add, remove, move or replace a day, change lodging or group, shift dates, apply a flight delay. Plans live 7 days. | `plan_id` (string, required). `action` (string, required): `add_day`, `remove_day`, `move_day`, `replace_day`, `set_lodging`, `set_party`, `shift_dates`, `flight_delay`. Optional, `string`: `day`, `to_day`, `interest`, `lodging`, `delay_days` (1–7), `keep_return`, `adults`, `children`, `start_date`, `shift_days`. |

**Requests and request management**

Every request tool also accepts these optional parameters: `plan_id` (string, a plan ID from `make_trip_plan`), `notify_url` (string, an HTTPS receiver for signed Standard Webhooks notifications), `test` (boolean, dry run), `idempotency_key` (string, random 16–128 characters, so a retry returns the same request). `name`, `phone` and `consent` must come from the person.

| Tool | Purpose | Parameters |
|---|---|---|
| `create_lead` | Tour-selection request when no tour or date is chosen yet; a Vedar manager calls back. | `name`, `phone`, `comment` (string, required). `consent` (boolean, required). `interest` (string, optional). |
| `create_booking_request` | Request for a specific tour on a date; seats are checked first. | `tour`, `date` (YYYY-MM-DD), `name`, `phone` (string, required). `consent` (boolean, required). `participants` (string, optional): 1–30, default 1. `comment` (string, optional). |
| `create_stay_request` | Request to a stay owner for dates and guests. | `accommodation`, `name`, `phone` (string, required). `consent` (boolean, required). `check_in`, `check_out` (string, optional): YYYY-MM-DD, at most 60 nights. `guests` (string, optional): 1–50. `comment` (string, optional). |
| `request_charter` | Whole-vehicle charter request (vakhtovka, minibus) to a carrier. | `destination`, `date_from` (YYYY-MM-DD), `name`, `phone` (string, required). `consent` (boolean, required). `date_to` (string, optional). `passengers` (string, optional): 1–60. `carrier` (string, optional; required when there is more than one carrier). `comment` (string, optional). |
| `create_car_rental_request` | Self-drive car rental request. | `car` (string, required, as in the price list), `name`, `phone` (string, required). `consent` (boolean, required). `company`, `date_from`, `date_to`, `pickup`, `comment` (string, optional). |
| `create_trip_request` | Whole trip in one request: tour, stay and charter vehicle under one trip ID. Pass at least one part. | `name`, `phone` (string, required). `consent` (boolean, required). Optional, `string`: `participants`, `tour`, `tour_date`, `stay`, `check_in`, `check_out`, `transfer_destination`, `transfer_date`, `transfer_date_to`, `carrier`, `comment`. |
| `get_request_status` | State of a request by its status key; no client name or phone. A key lives 90 days. | `key` (string, required): 20–120 characters. |
| `change_request` | Cancel a tour request or move it to another date, by its status key, only when the person asks. Returns a link the person confirms. | `key` (string, required). `action` (string, required): `cancel` or `change_date`. `date` (string, optional): YYYY-MM-DD, required for `change_date`. `test` (boolean, optional). |

The server also declares the Skills over MCP extension (`io.modelcontextprotocol/skills`): `skills/list` returns `kamchatka-tour-pick` and `kamchatka-route-safety-check`.

### Example requests

```bash
H='Content-Type: application/json'; A='Accept: application/json, text/event-stream'

# initialize
curl -s https://vedarai.ru/api/mcp -H "$H" -H "$A" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

# tools/list
curl -s https://vedarai.ru/api/mcp -H "$H" -H "$A" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# tools/call: volcano status (read-only)
curl -s https://vedarai.ru/api/mcp -H "$H" -H "$A" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_volcano_status","arguments":{}}}'

# tools/call: tour catalogue filtered by activity (read-only)
curl -s https://vedarai.ru/api/mcp -H "$H" -H "$A" \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_tours","arguments":{"activity_type":"volcanoes"}}}'
```

### Agent Plugins v1: установка плагина одной командой

В корне репозитория лежит манифест [`plugin.json`](./plugin.json) по спецификации [Agent Plugins 1.0.0](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json). Рядом — [`mcp.json`](./mcp.json) того же формата: удалённый сервер `https://vedarai.ru/api/mcp`, транспорт `streamable-http`, без API-ключа. Навык — `skills/vedar-kamchatka/SKILL.md`. Манифесты для отдельных клиентов остаются на месте: `.claude-plugin/plugin.json`, `.cursor-plugin/plugin.json`, `gemini-extension.json`.

Клиенты, которые ставят плагин из репозитория GitHub одной командой:

```bash
# Hermes Agent
hermes plugins install tourhabk-ui/pos --enable
# Antigravity CLI
agy plugin install https://github.com/tourhabk-ui/pos
```

OpenClaw при установке из git сначала смотрит на манифесты отдельных клиентов (`.cursor-plugin/`, `.claude-plugin/`) и только потом на корневой `plugin.json`, поэтому этот репозиторий он читает как пакет Cursor или Claude, а не как Agent Plugins. Команды взяты из документации клиентов и живьём не проверялись.

Плагин даёт агенту данные по Камчатке: предупреждения МЧС, статус вулканов, маршруты и их безопасность, погоду, туры местных операторов. Инструменты заявок не принимают оплату и не создают мгновенную бронь: заявку подтверждает сам турист на странице Ведара.

### Documentation

- Developer documentation: [vedarai.ru/mcp](https://vedarai.ru/mcp) (canonical).
- MCP Server Card: [/.well-known/mcp/server-card.json](https://vedarai.ru/.well-known/mcp/server-card.json) (also [/api/mcp/server-card](https://vedarai.ru/api/mcp/server-card)).
- Registry manifest: [`server.json`](./server.json) in this repository; discovery manifest [/.well-known/mcp.json](https://vedarai.ru/.well-known/mcp.json).
- Machine-readable overview: [/llms.txt](https://vedarai.ru/llms.txt).

---

## Стек

| Слой | Технология |
|------|-----------|
| Frontend | Next.js 15 App Router, TypeScript strict, Tailwind CSS |
| База данных | PostgreSQL — прямой SQL, без ORM |
| Аутентификация | JWT, role-based middleware |
| AI | Waterfall: 14 провайдеров — OpenRouter · DeepSeek · Gemini · MiMo · GLM · NVIDIA · Groq · Cerebras · Mistral · xAI · YandexGPT · MiniMax · MuseSpark · Anthropic. Плюс Mistral OCR (паспорта маршрутов) |
| PWA | Service Worker, Web Push (VAPID), Background Sync, IndexedDB |
| Меш | WebRTC P2P (VolcanoMesh) — SOS-ретрансляция между устройствами группы |
| Деплой | Timeweb Cloud — автодеплой при пуше в `main` |
| Боты | Telegram + MAX (Kuzmich) |

---

## Масштаб

**Код** — цифры обновляет `node scripts/update-readme-stats.mjs`; запускает его `post-merge.yml` после каждого мержа (из CI проверка снята 15.08: устаревшая витрина держала выкладку прода):

<!-- STATS:START -->
| Метрика | Значение |
|---------|----------|
| Страниц | 368 |
| API routes | 994 |
| UI компонентов | 454 |
| lib-модулей | 2025 |
| SQL миграций | 1027 (последняя `1580`) |
| Юнит-тестов | 39821 в 3244 файлах |
| GitHub Actions | 205 workflow |
<!-- STATS:END -->

<!-- CATALOG:START -->
**Каталог** — перепись `GET /api/cron/catalog-census` на проде, замер 2026-12-25 (обновляется после каждого мержа; «живые» — видимые и не слитые):

| Сущность | Живых |
|----------|-------|
| Мест (`places`) | 386 |
| Маршрутов (`kamchatka_routes`) | 362 |
| Гидов с действующей аттестацией | 112 |

<sub>places: is_visible = true и merged_into_id IS NULL · kamchatka_routes: is_visible = true и merged_into_id IS NULL · guide_certifications: различных guide_id с is_verified = true и неистёкшим expiry_date</sub>
<!-- CATALOG:END -->

---

## Структура данных

Три сущности — три таблицы:

```
places           — географический факт: вулкан, озеро, источник
kamchatka_routes — маршрут между точками, трек, сложность
operator_tours   — коммерческий продукт: цена, слоты, бронь
```

Безопасность каждого места — `location_safety_profile` + `location_real_time_status`.
Связь маршрут→точки — `route_waypoints`.

---

## Офлайн и безопасность в поле

### SOS-страховщик поверх всех чатов
- `lib/safety/sos-detector.ts` — детерминированный детектор ЧП (8 категорий:
  заблудился, травма, медведь, лёд, лавина, группа не вернулась, замерзание, бедствие)
- При признаках беды к ответу ЛЮБОГО чата (веб, стрим на главной, Telegram/MAX,
  планировщик) добавляются 112, МЧС и совет по ситуации — независимо от модели

### `/emergency.html` — статичная аварийная страница
- 34 КБ (замер 04.09), нулевые зависимости, OLED-тёмная тема, кэшируется при установке PWA
- GPS-координаты → скопировать → назвать оператору 112
- 4 протокола inline: Потерялся · Медведь · Травма · Холодно

### `/sos` — расширенный SOS-экран
- Отправка сигнала с офлайн-очередью (IndexedDB + Background Sync)
- VolcanoMesh: WebRTC P2P ретрансляция SOS через группу
- Спутниковая диктовка — текст для чтения оператору

### `/safety/offline` — инструкции выживания
- Медведь, вулкан, гипотермия, потерялся, сигнализация, вода — precached

### Офлайн-карта
- Тайлы Камчатки зум 7–9 кэшируются при установке (~8 МБ)
- Зум 10+ скачивается по маршруту через `/offline/manage`

---

## AI-агенты

| Группа | Примеры | Расписание |
|--------|---------|-----------|
| **Безопасность** | Safety Ingest, Watchdog, Rescue, SOS Bridge, KVERT ACC | каждые 5 мин – 6 ч |
| **Контент** | Editor, Import Routes, Enrich Routes, Places Enricher | 22:00–23:00 UTC |
| **Разведка** | Scout Digest, Scout Innovator, Intelligence, KB Gap, Industry Intel, Legislation Sync | 07:00–08:00 UTC |
| **Память** | Memory Reflector, Contradiction Scanner (safety) | раз в сутки |
| **Качество** | Kuzmich Eval (faithfulness: фикстура + живые вопросы туристов), метрика заземления, SSR-сторож | еженедельно |
| **Бизнес** | Abandoned Bookings, Payouts, Tour Reminder, Leads | почасово / 06:00 UTC |
| **Боты** | Kuzmich (Telegram, MAX, Web, Widget) | realtime |

**Loop-агенты (работают с репозиторием, loop engineering):**

| Петля | Триггер | Что делает |
|-------|---------|------------|
| CI Sweeper | CI упал | Читает лог, готовит патч; отправляет его человек |
| Issue Triage | ежедневно 21:00 UTC | Размечает тикеты; safety/деньги → владельцу, тривиальные → draft-PR за ночь |
| Post-Merge Cleanup | мерж PR | Удаляет смерженные ветки, закрывает issue |
| Weekly Chronicle | только вручную (расписание снято 15.10) | Хроника недели в `.claude/MEMORY.md` — межсессионная память агентов |

Уровень автономии L2: LLM-петли готовят draft-PR, мержит человек. Деньги и safety петли не решают — приносят владельцу с лейблом `needs-owner`.

**Общая память агентов:** каждый агент на старте читает `readAgentBriefing()` — состояние платформы, историю запусков, must-have контекст туризма на Камчатке.

Реестры: [`AGENTS.md`](./AGENTS.md) · [`docs/AGENTS_BOOK.md`](./docs/AGENTS_BOOK.md)

---

## Хабы

| Хаб | Путь | Роли |
|-----|------|------|
| Туристы | `/hub/tourist/` | tourist |
| Операторы | `/hub/operator/` | operator |
| Гиды | `/hub/guide/` | guide |
| Агенты | `/hub/agent/` | agent |
| Жильё | `/hub/stay/` | stay-партнёр |
| Прокат снаряжения | `/hub/gear/` | gear-партнёр |
| Безопасность | `/hub/safety` | public |
| Трансфер | `/hub/transfer/` | transfer_operator |
| Рыбалка | `/hub/fishing/` | public |
| Админ | `/hub/admin/` | admin |

---

## Разработка

**Новому разработчику — [`docs/DEVELOPER_GUIDE.md`](./docs/DEVELOPER_GUIDE.md)**: быстрый старт
(миграции с нуля не проигрываются — baseline + хвост), карта репозитория, две дороги туриста по коду,
неочевидные механизмы (офлайн-очередь SOS, три планировщика кронов, маркеры), отладка прода.
Схема базы — [`docs/DB_SCHEMA.md`](./docs/DB_SCHEMA.md), снимается с настоящего PostgreSQL.

```bash
npm install
cp .env.example .env.local
npm run dev
```

```bash
npm run dev           # dev-сервер
npx tsc --noEmit      # type check (0 ошибок)
npx vitest run        # тесты
npm run migrate       # миграции локально
git push origin main  # → Timeweb автодеплой
```

### Ключевые соглашения

- `import { pool } from '@/lib/db-pool'` — только named import
- `FROM operator_bookings` / `FROM operator_tours` — не `bookings`, не `tours`
- SQL — только параметризованный (`$1, $2`), никогда конкатенация
- Все API routes — Zod-валидация входных данных
- Цвета — только CSS custom properties (`var(--accent)`, `var(--ocean)`)
- AI — только через `callAIWaterfall()` / `callAIFast()`
- Критичные факты (безопасность, цены, телефоны, наличие мест) — только из
  инструментов/БД, самоотчетам модели не верить
- `SELECT * FROM kamchatka_routes` — только через `v_kamchatka_routes_api`

Полные правила: [`CLAUDE.md`](./CLAUDE.md)

---

## Деплой

Push в `main` → Timeweb видит пуш → собирает Docker → `start.js` накатывает миграции → поднимает сервер.

Приложение: **Fair Polydeuces** на Timeweb Cloud. Репо: `tourhabk-ui/pos`.

**Docker:** standalone bundle ≤ 50 МБ, `images.unoptimized: true` (убирает sharp ~33 МБ).

---

## Изменения июля 2026 (архив)

Список ниже — то, что сделано в июле 2026, и он не обновляется. Свежие изменения — в [истории `main`](https://github.com/tourhabk-ui/pos/commits/main) и во влитых PR.

- **Разрешения ООПТ в данных** — Кроноцкий заповедник в справочнике `parks` (заявка + email), паркам сети «Вулканы Камчатки» проставлены официальные каналы оформления; карточка парка показывает только подтверждённые ссылки
- **Stay-ремонт по аудиту** — гонка овербукинга закрыта транзакцией с advisory-lock, письма гостю честные («заявка принята», не «подтверждено»), платёжный URL от текущего запроса, поиск жилья по датам той же семантикой занятости, что и бронь
- **Gear-ремонт по аудиту** — единый прайсинг-модуль (сервер == форма), публичная воронка аренды с честными 409 по датам, уведомления партнёру, watchdog сторожит зависшие заявки
- **Админ-аналитика ожила** — три графика из реальных агрегатов, контракт страницы и API охраняется тестом-парсером, нет метрик — честная карточка ошибки вместо нулей
- **Ребрендинг в Ведар** — платформа живёт на [vedarai.ru](https://vedarai.ru); SEO-канал переведён на SSR: листинги `/routes`, `/operators`, `/catalog` рендерятся сервером с ItemList JSON-LD
- **SOS-страховщик** — детерминированный детектор ЧП поверх всех чатов: телефоны 112/МЧС приходят даже при мёртвом AI-конвейере; телефон МЧС сверен с каноном платформы
- **Честность AI измеряется** — faithfulness-регрессия Кузьмича на живых вопросах туристов (модели различают тестовый и живой контекст), метрика заземления «конкретика без инструментов = флаг», карточки на `/hub/admin/health`
- **Loop engineering** — четыре петли работают с репозиторием: CI чинит себя, тикеты размечаются ночью, смерженные ветки убираются, хроника недели пишется в память агентов
- **KVERT ACC вулканов** — авиационные цветовые коды синкаются каждые 6 часов: бейдж на карточке вулкана + safety-контекст Кузьмича
- **Кузьмич знает всю платформу** — search_accommodations, search_gear, search_transfers
- **МЧС-помощник туриста** — самостоятельная регистрация группы: copy-friendly данные + deep-link на forms.mchs.gov.ru

## Лицензия

Исходный код — GNU AGPL версии 3 (`LICENSE`).

### Открытые справочные данные — CC BY 4.0

Отдельно от кода: открытая справочная сводка (обстановка, предупреждения МЧС, статусы вулканов в выдаче `/svodka` и MCP), каталог мест (`/places`) и каталог маршрутов (`/routes`) в той части, что Ведар собрал и написал сам, доступны по лицензии [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/deed.ru). Можно копировать, цитировать и переиспользовать, в том числе в ИИ-ответах и наборах данных, с указанием источника: «Ведар, vedarai.ru» и ссылкой на страницу. Данные третьих сторон (KVERT, МЧС, Росгидромет и др.) остаются под условиями своих источников — ссылайтесь на них; снимки, тексты и цены партнёров под CC BY 4.0 не подпадают. Лицензия кода (AGPL-3.0) от этого не меняется. Снимки, тексты и цены партнёров, данные из сторонних источников, компоненты со своей лицензией и название «Ведар» под неё не подпадают — подробно в `NOTICE`.

---

*Камчатка. Вулканы. Медведи. Код.*
