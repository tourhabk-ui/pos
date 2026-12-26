# DESIGN.md — правила интерфейса «Ведар Камчатка»

Принято владельцем 12.12.2026 («действуй главный фло тебе карт-бланш»; стекло — 11.12.2026: «стекло я разрешаю»). Автор правил — Эскиз (UX/UI), внесено в репозиторий Фло. Любое изменение вида сайта — по слову владельца.
Главную страницу `/` (`app/page.tsx`) не менять, не перестраивать и не дополнять блоками без прямого слова владельца (решение 20.12): это компактный обязательный набор, и незапрошенные правки его ломают. Зона §7 `homepage`.
Источник фактов: `tourhabk-ui/pos`, `origin/main` = `193cefea1` (сверено 11–12.12.2026). Имена токенов, классов и файлов ниже взяты из кода.
Для кого: люди и ИИ-агенты, которые пишут PR по UI. Тот же свод для агентов — `.claude/skills/vedar-design-tokens/SKILL.md` (§2–3 CLAUDE.md); при расхождении верен этот файл, скилл правится вслед.

---

## 1. Приоритеты

1. **Безопасность туриста и честность — выше коммерции.** SOS, 112, тревоги МЧС, погода, вулканы и закрытия маршрутов всегда на виду. Ради красоты их не прячем, не сворачиваем и не перекрашиваем.
2. **Телефон 360–390 px и слабая связь на Камчатке.** Сначала проверяем на 360 и 390 px при медленной сети, потом на 1440 px.
3. Палитра «Океан» (слово владельца 23.12, вместо отменённого курса на Booking): светлый фон `--bg-primary` `#F7F6F3`, шапка `var(--header-bg)` `#0F2B36`, ссылки и главный акцент `var(--accent)` `#0B6478`, белые карточки, информация, которую легко просмотреть. Тёмных панелей без причины не делаем.
4. Образец или макет владельца — это ТЗ. Своих вариантов вместо него не придумываем.
5. Ничего не выдумываем: цены, отзывы, юрлица, время проверки, статус связи.

## 2. Токены (реальные, `app/globals.css`)

Тема задаётся атрибутом `data-theme` на `<html>` (и классом `.dark`). Умолчание задаёт `lib/theme.ts`: **светлая**, а на `/weather` и её подмаршрутах **тёмная**, пока человек сам не выбрал тему (ключ `kh-theme-choice` важнее умолчания). `prefers-color-scheme` сайт не читает.

| Токен | Светлая (по умолчанию) | Тёмная | Роль |
|---|---|---|---|
| `--bg-primary` | `#F7F6F3` | `#0D1117` | фон страницы |
| `--bg-secondary` | `#EFEDE8` | `#161B22` | фон секций |
| `--bg-card` | `#FFFFFF` | `#21262D` | карточки |
| `--bg-hover` | `#EFEDE8` | `#30363D` | hover |
| `--text-primary` | `#16202A` | `#F0F6FC` | заголовки, текст |
| `--text-secondary` | `#55606B` | `#8B949E` | подписи |
| `--text-muted` | `#5F6973` | `#838D9A` | плейсхолдеры |
| `--accent` | `#0B6478` | `#E8734A` | ссылки, главная кнопка, активное |
| `--accent-hover` | `#084E5E` | `#d4623c` | hover акцента |
| `--on-accent` | `#FFFFFF` | `#0D1117` | текст на акценте |
| `--header-bg` | `#0F2B36` | `#0D1117` | шапка сайта |
| `--on-header` | `#FFFFFF` | `#F0F6FC` | текст и иконки в шапке |
| `--ocean` | `#0F2B36` | `#00A8CC` | навигация, иконки |
| `--badge` / `--on-badge` | `#FEBB02` / `#1A1A1A` | то же | бейджи, всегда с тёмным текстом |
| `--success` | `#1E4D45` | `#3FB950` | успех |
| `--warning` | `#A05E2F` | `#D29922` | осторожно, предупреждения |
| `--danger` | `#B91C1C` | `#F85149` | см. правило красного в §4 |
| `--on-danger` | `#FFFFFF` | `#0D1117` | текст на `--danger` |
| `--border` / `--border-strong` | `#E2DFD8` / `#BDB9B0` | `rgba(255,255,255,0.08)` / `rgba(255,255,255,0.16)` | границы |
| `--radius-sm` … `--radius-xl` | `8px`, `12px`, `20px`, `28px` | то же | скругления |

- **Палитра «Океан»** (слово владельца 23.12, вместо Booking-курса): шапка `var(--header-bg)` = `#0F2B36` в светлой теме, ссылки и главный акцент `var(--accent)` = `#0B6478`, карточки `var(--bg-card)` = белые.
- Цвет берём **только через токен** (`var(--accent)`, `text-[var(--text-primary)]`). Сырые hex в компонентах не пишем.
- `app/home-variables.css` содержит только производные (`--accent2`, `--kh-*`) от базовых токенов. Своих цветов тем там нет, и добавлять их туда нельзя.
- `tailwind.config.ts` хранит устаревшие `premium-gold`, `premium-black`, `cyber-cyan` и палитру `kh.*`. Их не используем (так же требует pre-commit хук `.husky/pre-commit`).

**Мини-приложение туриста `/m`** (`app/m/miniapp.css`, корень `.vm`). Значения те же, но под своими именами: `--vm-bg`, `--vm-card`, `--vm-tp`, `--vm-ts`, `--vm-tm`, `--vm-ac`, `--vm-onac`, `--vm-ok`, `--vm-wn`, `--vm-dg`, `--vm-sos`, `--vm-on-sos`, `--vm-sos-bg`, `--vm-bd`, `--vm-hdr` (`#0F2B36` в обеих темах), `--vm-in`, `--vm-am`. Тему выбирает мессенджер (`.vm[data-vm-theme="dark"]`).

**Табло `/flights`** (`components/flights/flights-board.css`): `--fb-navy` `#0F2B36`, `--fb-blue` `#0B6478`, `--fb-amber-bg` `#FFF1CC`, `--fb-amber-ink` `#6B4200`, `--fb-amber-line` `#B26A00` (задержка), `--fb-cancel-bg` `#3B4048` (отмена).

Готовые классы (`app/globals.css`): `ds-page`, `ds-card`, `ds-section`, `ds-input`, `ds-btn`, `ds-btn-primary`, `ds-btn-secondary`, `ds-btn-danger`, `ds-badge`, `ds-skeleton`, `ds-h1`, `ds-h2`, `ds-label`.

## 3. Шрифты

- Шрифты лежат на нашем сервере, пакеты Fontsource подключены в `app/layout.tsx`. Переменные в `app/globals.css`: `--font-outfit` = `'Inter Variable'` (основной текст), `--font-playfair`, `--font-jetbrains`.
- **Решение владельца 11.12: Inter и в H1, и в тексте.** Сейчас в коде H1 ещё на Playfair: `.ds-h1`, `.ds-h2` и проверка 5 в `scripts/token-gate.mjs` («Playfair на display-заголовках»). Это меняется отдельным PR Фло (в нём же обновляется проверка 5 в `scripts/token-gate.mjs`; пока H1 на Playfair, проверка не трогается, иначе CI на `main` покраснеет). После перехода у H1 остаётся системный запасной шрифт из `--font-outfit` и стабильный `line-height` без скачка (требование Сыщика). Если Playfair больше нигде не нужен, его импорты убираем из `app/layout.tsx`.
- `/m` и `/flights` используют системный шрифт (`system-ui, -apple-system, …`), так и оставляем.
- Живые числа (время, температура, цены, счётчики) набираем с `font-variant-numeric: tabular-nums` / `tabular-nums`.

## 4. Безопасность и тревоги

**Красный** — только для реальной тревоги МЧС, закрытия маршрута (всегда вместе со словом, например «Закрыт») и кнопки звонка 112. Цвет никогда не единственный сигнал: рядом всегда слово.
- Задержка рейса — янтарная (`.flights-board .bd.late`), отмена — тёмно-серая плашка с белым текстом (`.flights-board .bd.can`, `--fb-cancel-bg` `#3B4048`), не красная.
- Плашка устаревших данных (`/flights` `.flights-board .stale` и аналоги) — янтарная, с отметкой времени.

**SOS.**
- Компактная «SOS · 112» в шапке: белая с красной рамкой и красным текстом, ≥44 px, одно нажатие. На сайте она одобрена владельцем 05.12 для спокойных страниц (страница тура, каталог, форма бронирования). Сейчас в шапке сайта (`components/layout/Header.tsx`) стоит `EmergencyAction` с видом по умолчанию `header`: надпись «SOS», ведёт на `/sos`, а поверх фото — сплошная заливка `--danger`. Это не та же белая кнопка с красной рамкой. В `/m` это `MiniAppSosButton` в `components/shared/EmergencyAction.tsx`.
- Полная SOS остаётся на `/weather`, страницах вулканов и закрытий, при тревогах МЧС, на `/safety`, `/sos`, `/emergency`.
- SOS — одна реализация на платформу (`components/shared/EmergencyAction.tsx`), копий не делаем.

**Текст тревоги:** сначала «что делать», рядом источник и время проверки **по Камчатке** (`checked_at` у `/api/routes/[id]/verdict`, `kamchatkaTime` в `components/miniapp/app/ui.tsx`). Нет данных — пишем «неизвестно» или «данные устарели», а не «спокойно».

**Офлайн.** Без сети `/m/sos` должен показывать настоящий экран SOS: шаги 1–3 «Что делать», «Позвонить 112», номера 101/102/103. Сейчас на `origin/main` `app/m/layout.tsx` оборачивает все `/m*` в `OfflineGate` (`components/miniapp/app/offline.tsx`), и без сети `/m/sos` подменяется экраном «Нет связи». Исправление одобрено владельцем 11.12 и передано Фло: `/m/sos` исключить из `OfflineGate`.

**Элементы безопасности всегда сплошные** (см. §5).

## 5. Стекло, blur, 3D

- **Стекло разрешено** (владелец, 11.12: «стекло я разрешаю») на сайте в целом. Условия:
  - у стеклянной поверхности есть **непрозрачный запасной фон** для слабых телефонов без `backdrop-filter` (`@supports not (backdrop-filter: …)`) и для `prefers-reduced-transparency: reduce`; образец в коде — `.fx-glass` / `.fx-glass-dense` в `app/globals.css`;
  - текст на стекле читается с контрастом **≥4.5:1** на худшем фоне под ним;
  - смысл и раскладка не зависят от эффекта.
- **Стекла нет на элементах безопасности:** SOS, 112, тревоги МЧС, закрытия маршрутов, предупреждения и их бейджи. Они всегда сплошные и контрастные. Сейчас этому не соответствует `components/map/MapThreatChip.tsx` (плашка «обстановка в крае» и панель угроз на карте стоят на `fx-glass-dense`). Это долг, менять только отдельным решением.
- **3D запрещено** (повороты в перспективе, `preserve-3d`, объёмные сцены).
- Телефонная `/weather` v6 (< 768 px) сейчас сплошная по решению владельца 06.12. Стекло на `/weather` отдельно не расширяем без слова владельца.

## 6. Жёсткие запреты

- 3D; стекло на элементах безопасности.
- Размер группы в браузере не показываем. Исключение: число участников только в PDF-ваучере владельца заявки. Максимум или потолок группы в интерфейсе не выводим.
- Не выдумываем цены, отзывы, юрлица, рейтинги, наличие мест.
- Слово «бесплатно» не используем в текстах для операторов.
- Никаких таймеров обратного отсчёта, ложной срочности, «осталось N мест», скрытых условий, сложного отказа. Кнопка отправки не должна блокироваться без объяснения.
- Фото: только с указанием автора; без узнаваемых лиц, номеров машин и водяных знаков (кроме случаев, где владелец прямо решил иначе для конкретного фото). Фото, предоставленные партнёром, не чистим, не размываем и не заменяем: они остаются как есть, даже с лицами или номерами, — это выбор партнёра (решение владельца 25.12, «фото партнёров не чистим, это их выбор»).
- Чужие макеты и логотипы не используем.
- `bg-white`, `text-white`, `bg-black`, `text-black` на сплошном фоне заменяем токенами; устаревшие `text-cyber-cyan`, `text-premium-gold`, `bg-premium-*` не используем.

## 7. Стабильность раскладки, нажатия, формы

- **Тап-зоны ≥44×44 px** у всего нажимаемого, у SOS тоже.
- **Нулевой CLS.** Скелетон повторяет размер будущего блока. Живые числа на `tabular-nums`, чтобы цифры не дёргали строку. Липкие панели (шапка, нижняя панель формы) держат высоту до и после гидратации и при появлении.
- Длинные заголовки: `-webkit-line-clamp: 2` (Tailwind `line-clamp-2`), полное название доступно рядом. Одобрено владельцем 11.12 для `.vm-h h1` в `/m`: две строки, полное название строкой ниже. На 390 px `/weather` есть обрезка текста «Умеренный…», правка одобрена 11.12; без горизонтального скролла.
- **Формы.**
  - Кнопка «Отправить» активна. При ошибке страница прокручивается к первому ошибочному полю, и фокус ставится на него.
  - Поле проверяем, когда пользователь из него ушёл (`blur`), а не на каждую букву.
  - Ошибка написана словами рядом с полем, не только цветом.
  - Обязателен ручной прогон формы с клавиатуры (Tab, Shift+Tab, Enter): автосканеры пропускают такие барьеры.
  - Видимый фокус: `.vm :focus-visible` уже задаёт `outline: 3px solid var(--vm-ac)`.
  - Нет связи при отправке: введённое остаётся на экране, честный текст «не отправлено», без обещания автоотправки.
- Анимации только через transition-утилиты, с учётом `prefers-reduced-motion`.

## 8. SEO и CWV (согласовано с Сыщиком, 11.12)

- Ссылки навигации в шапке — обычные `<a href>` в SSR HTML, а не `button` с `onClick`, даже если на 360 px часть уходит в меню.
- В DOM ровно **один `<h1>`** с полным заголовком в SSR. Не дублируем два разных `<h1>` через `display:none`. Логотип не оборачиваем в `<h1>`.
- При `?date=…` `<link rel="canonical">` остаётся чистым адресом тура без `?date=`. Чипы `?date=` — с `rel="nofollow"`.
- Высота шапки стабильна до и после гидратации, нижняя панель на 390 px не даёт CLS.
- JSON-LD `Product` / `TouristTrip` (включая `description` из #4276) не трогаем и не ломаем.
- Шрифты: не подключать лишние семейства; объявленный шрифт должен где-то использоваться (`tests/unit/fonts-have-consumers.test.ts`).

## 9. Что проверяет репозиторий

- `npm run design:tokens` → `scripts/design-token-gate.mjs`: палитра живых страниц в Chromium сверяется с токенами, храповик через `scripts/design-token-gate.allowlist.json`; ночной прогон по проду — `.github/workflows/design-token-gate.yml`.
- `scripts/token-gate.mjs`: в CI (`ci.yml`, шаг «Token gate (computed styles)») проверяет токены, `accent != danger`, отсутствие теневых переопределений, контраст, фокус и **Playfair на заголовках** (проверка 5; её нужно обновить на Inter в том же PR, где H1 переходит на Inter).
- `npm run design:lint` → `scripts/design-lint.mjs` (исходники `app/**`, `components/**`, без зависимостей): L1 стекло на элементах безопасности (ошибка), L2 нет сплошного запасного фона у стекла, L3 3D (ошибка), L4 сырой красный вне безопасности (ошибка), L5 сырые hex вместо токенов, L6 нет `tabular-nums` на живых числах, L7 несколько главных кнопок, L8 несколько `<h1>` в файле страницы. Режим храповика: известные находки записаны в `scripts/design-lint.allowlist.json` с причиной, падает только на новых ошибках. Известный долг L1 — `components/map/MapThreatChip.tsx` (`fx-glass-dense`), ждёт решения владельца. Список файлов безопасности — `SAFETY_GLOBS` в скрипте, правится вручную: новый экран тревоги добавляй туда. Строка с `design-lint-allow: <причина>` пропускается; снимок пересобирается `node scripts/design-lint.mjs --write-allowlist` (только вниз, не «позеленить» CI). Первую неделю (до 19.12.2026) в CI шаг идёт с `--warn-only`; потом флаг снимается, и L1, L3, L4 начинают ронять CI на новых местах. Тесты — `tests/unit/design-lint.test.ts`.
- `npm run lint` → `eslint.config.mjs` (ESLint 9, flat config), шаг «ESLint» в `ci.yml`.
- `.husky/pre-commit`: запрет устаревших токенов `text-cyber-cyan|text-premium-gold|bg-premium-`.

## 10. Библиотека классов, раскладка, значки, анимации, поверхности, фото

Utility classes defined in `globals.css`:

| Class | Description |
|---|---|
| `ds-page` | Page wrapper with padding and max-width |
| `ds-card` | White/dark card with border, subtle shadow, `rounded-lg` |
| `ds-section` | Section spacing utility |
| `ds-input` | Form input — border, focus ring using `--accent` |
| `ds-btn` | Base button — padding, radius, font |
| `ds-btn-primary` | Filled button in `--accent` |
| `ds-btn-secondary` | Outlined/ghost button |
| `ds-btn-danger` | Filled button in `--danger` |
| `ds-badge` | Small status badge |
| `ds-skeleton` | Loading placeholder shimmer |
| `ds-h1`, `ds-h2` | Semantic heading styles with Playfair |
| `ds-label` | Form label style |

### Layout

- Container: `max-w-7xl mx-auto px-4 sm:px-6 lg:px-8`
- Cards grid: `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4` (or `gap-6`)
- Responsive grids without breakpoints: `repeat(auto-fit, minmax(280px, 1fr))`
- Nested cards: **forbidden**
- `rounded-lg` everywhere, never `rounded-2xl` (исключения — стеклянные элементы и bento-тайлы, как в скилле `vedar-design-tokens`)

### Iconography

Lucide React only. No emoji in UI. No other icon libraries. Size: 14–24px depending on context.

### Motion

- Tailwind transition utilities only: `transition-all duration-200`, `transition-colors`, `transition-opacity`
- No `@keyframes` in component files
- Reduced motion: every animated element needs `@media (prefers-reduced-motion: reduce)` alternative
- No bounce, no elastic easing
- framer-motion is available for complex DnD (planner only)

### Key Surfaces

#### Homepage (`app/page.tsx`)
Full-bleed hero → MoodEntry (6 tiles) → BentoGrid → LiveFeed → ActivityCircles → CTASection. Mobile: bottom nav (Дом / Карта / Кузьмич / Туры / На маршруте); SOS — в шапке, не в таб-баре.

#### Place card (`/places/[id]`)
Hero gallery → title + coordinates → status strip → description → safety facts → routes → map → Kуzmich → reviews → nearby tours → nearby places.

#### Route card (`/routes/[id]`)
Map with track → stats row → description → waypoints list → hazards → МЧС prep → GPX download → Kуzmich → reviews.

#### Planner (`/planner`)
Multi-day trip builder. framer-motion DnD. Days, activities, budget breakdown. Share token.

#### Hub (`/hub/*`)
Dashboard register. Sidebar nav. Data-dense tables. Operator, tourist, admin sub-hubs.

### Photography & Imagery

- Source: `public/images/` — real Kamchatka photography
- No placeholder.com, no Unsplash URLs
- Fallback for missing photos: `RouteGradientPlaceholder` component (gradient by `location_type`)
- Hero images: `object-cover`, `aspect-video` or fixed height
- Always lazy-load non-hero images

## 11. Антипаттерны (impeccable-правила для этого репо)

- Стекло — по §5: разрешено с непрозрачным запасным фоном и контрастом ≥4.5:1, запрещено на SOS, 112, тревогах МЧС, закрытиях и предупреждениях. Прежние правила 03.07 и 26.09 отменены этим файлом.
- 3D запрещено.
- Градиентных подложек под текстом нет: `text-[var(--text-primary)]` на сплошном фоне.
- Вложенных карточек нет (карточка в карточке).
- Произвольных z-index (999, 9999) нет.
- `font-black` нет, максимум `font-bold`.
- Не больше двух семейств шрифтов в одном компоненте.
- Рекламных штампов в текстах нет (seamless, powerful, revolutionary).
- `SELECT *` по большим таблицам нет, столбцы называем.
