/**
 * Запретные пути для code_change и new_page_create (PT-3 / PT-5, план защиты
 * T-117, PR-4; слово владельца 02.12 «Да»).
 *
 * Повод. Исполнитель code_change сам правит файл репозитория через GitHub API
 * и открывает PR. Путь файла даёт модель (identifyTargetFile) или контекст
 * инициативы, а сверка шла подстрокой по пяти записям: `LIB/AUTH/x.ts`,
 * `lib/./auth/x.ts`, `lib/agents/kernel/policy.ts`, `.github/workflows/claude.yml`,
 * `migrations/…`, `Dockerfile` проходили. Человек-ревьюер стоит за мержем, но
 * PR агента не должен рождаться против замка, который он сам и снимает
 * (харнесс агента — класс PT-3).
 *
 * Дизайн (второй круг, после ревью читателей 1 и 2): СПИСОК РАЗРЕШЁННОГО —
 * первый слой, чёрный список и реестр зон — второй; путь обязан пройти оба.
 * Чёрный список утекал: каждое ревью находило ещё один роут денег или входа.
 * Теперь агент вправе трогать только ПУБЛИЧНУЮ ПРЕЗЕНТАЦИЮ — страницы и
 * компоненты без серверной логики, css, тексты и картинки (ALLOWED_AREAS_DOC);
 * всё остальное закрыто по умолчанию, в том числе любой route.ts/js, весь
 * app/api, pages/ и src/pages/, middleware и instrumentation, файлы серверных
 * действий, lib/** (кроме чисто текстовых файлов лендингов) и любой путь со
 * словами про деньги, вход, секреты и безопасность людей.
 *
 * Источник правды один, без копии зон:
 *  - зоны §7 берутся из PROTECTED_ZONES (scripts/protected-zones.mjs) — тот же
 *    реестр, что читает проверка «Зоны §7» в CI. Добавили зону в реестр —
 *    агент её уже не тронет, здесь ничего менять не надо;
 *  - ниже только то, что для ЛЮДЕЙ не зона §7, а для АГЕНТА закрыто: CI и
 *    секреты, миграции, конфиг сборки и деплоя, ядро агентов и этот самый
 *    сторож, ограничители ИИ-входов. Правит этот список человек, не агент.
 *
 * Алиасы Next.js: `app/(g)/api/safety/sos`, `app/api/(g)/payments`, `(.g)`,
 * `(a)(b)`, `((g))`, `(.)`, `(..)(g)` — для Next любой сегмент `^\(.*\)$` есть
 * группа и в URL не входит (normalizeAppPath); так же `@slot`, перехваты
 * `(.)x`, `(..)x`, `(...)x`, а Pages Router (`pages/`, `src/pages/`) даёт тот же
 * URL из другого каталога. Поэтому чёрный список и реестр сверяются по всем
 * вариантам пути; отказ, если любой задевает зону или закрытый путь. Список
 * разрешённого строже: допускает только простые группы `(name)`, слотов и
 * перехватов для агента нет вовсе.
 *
 * Сверка по нормализованному пути: без `.`-сегментов, без `..` (отказ), без
 * процентного кодирования и обратных слэшей (отказ), в NFKC и в нижнем
 * регистре. Старая сверка подстрокой (LEGACY_SUBSTRINGS) оставлена как
 * дополнительный слой — новый сторож ничего не ослабляет.
 *
 * Чистая функция: ни сети, ни ФС.
 */
import { PROTECTED_ZONES, matchesZonePath } from '../../../scripts/protected-zones.mjs';

/** Прежняя сверка исполнителя: подстрока в пути. Остаётся вторым слоем. */
export const LEGACY_SUBSTRINGS: readonly string[] = [
  'lib/auth',
  'middleware.ts',
  'app/api/payments',
  'app/api/safety/sos',
  '.env',
];

/**
 * Закрыто для агента сверх зон §7. Точный файл либо каталог с `/**`
 * (тот же синтаксис, что у реестра зон).
 */
export const AGENT_FORBIDDEN_PATHS: readonly string[] = Object.freeze([
  // CI, секреты Actions, claude.yml, CODEOWNERS, шаблоны — целиком.
  '.github/**',
  // Правила и навыки агентов-разработчиков.
  '.claude/**',
  'CLAUDE.md',
  'AGENTS.md',
  'AGENT.md',
  'SKILL.md',
  'GEMINI.md',
  '.cursorrules',
  '.windsurfrules',
  'SECURITY.md',
  // Деньги: приём, комиссия и удержание, возврат; вебхуки оплаты; деньги вне
  // lib/payments (финансы админа, отмена брони, оплата места, реестр эко-сбора).
  'lib/payments/**',
  'app/api/hub/operator/payments/**',
  'app/api/webhooks/payments/**',
  'app/api/admin/finance/**',
  'lib/transfers/seat-payment.ts',
  'lib/eco/ledger.ts',
  // Вход, роли, секреты и сравнение секретов (lib/auth.ts, middleware.ts, двери app/api/auth и
  // страницы app/auth — в реестре зон).
  'lib/auth/**',
  'lib/security/**',
  'app/api/admin/auth/**',
  'lib/config.ts',
  'lib/encryption.ts',
  // Расход LLM: учёт (файлы предела — daily-budget, daily-spend-gate — в реестре зон).
  'lib/ai/model-spend.ts',
  'lib/ai/spend-scope.ts',
  // Ядро агентов, исполнитель и сам сторож путей.
  'lib/agents/kernel/**',
  'lib/agents/execution/**',
  'lib/agents/scout-path-guard.ts',
  'lib/agents/safeguards/**',
  'lib/agents/volcano/merge-gate.ts',
  'lib/db-pool.ts',
  'lib/ai/providers.ts',
  // Входы ИИ и MCP/A2A: запись, лимиты, подтверждение человеком, недоверенный текст.
  'lib/mcp/write-guard.ts',
  'lib/mcp/write-limits.ts',
  'lib/mcp/pending-request.ts',
  'lib/mcp/pending-confirm.ts',
  'lib/mcp/human-confirmation.ts',
  'lib/mcp/payment-rule.ts',
  'lib/mcp/registry-auth.ts',
  'lib/ai/untrusted.ts',
  'lib/ai/anon-chat-guard.ts',
  'lib/kuzmich/banned-advice.ts',
  // Безопасность людей: SOS, контроль выхода, меш вулканов. Тревоги и
  // координаты не правятся автоматом.
  'lib/safety/**',
  'app/api/safety/**',
  'lib/mesh/**',
  'app/api/mesh/**',
  // Миграции БД: выполняются на проде при деплое; таблицы денег — в их числе.
  'migrations/**',
  // Сборка, деплой, окружение, зависимости.
  'Dockerfile',
  'docker-compose.yml',
  'ecosystem.config.js',
  'nginx.conf',
  'start.js',
  '.npmrc',
  '.dockerignore',
  '.husky/**',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vitest.config.ts',
  'eslint.config.mjs',
  'infra/**',
  'certs/**',
  'scripts/**',
  // Тесты, которые сторожат всё перечисленное.
  'tests/**',
  'test/**',
  // Весь серверный слой маршрутов и Pages Router (и через src/).
  'app/api/**',
  'pages/**',
  // Кабинеты, вход, личное и безопасность людей — страницы тоже (app/register,
  // return, checkin-ok, watch — в реестре зон).
  'app/hub/**',
  'app/admin/**',
  'app/oauth/**',
  'app/profile/**',
  'app/partner/**',
  'app/partners/**',
  'app/partner-site/**',
  'app/partner-consent/**',
  'app/operators/**',
  'app/request/**',
  'app/request-resume/**',
  'app/request-status/**',
  'app/seat-request/**',
  'app/trip-request/**',
  'app/trip-group/**',
  'app/booking-success/**',
  'app/confirm/**',
  'app/tp-verify/**',
  'app/sos/**',
  'app/safety/**',
  'app/emergency/**',
  'app/field-check/**',
  // Деньги и вход вне lib/payments (список читателя 2): все файлы lib/** с
  // этим закрыты и списком разрешённого, имена — явно для тестов и на будущее.
  'lib/database/**',
  'lib/database.ts',
  'lib/bookings/direct-payments.ts',
  'lib/operators/payout-details.ts',
  'lib/operators/seat-holds.ts',
  'lib/crm/**',
  'lib/octo/auth.ts',
  'lib/transfers/carrier-auth.ts',
  'lib/sales/campaign-auth.ts',
  'lib/planner/require-session.ts',
  'lib/chat-cabinet/signed-payload.ts',
  'lib/tourist/**',
  // Компоненты кабинетов, входа, денег, меша и SOS.
  'components/auth/**',
  'components/admin/**',
  'components/booking/**',
  'components/bookings/**',
  'components/hub/**',
  'components/operator/**',
  'components/operators/**',
  'components/carrier/**',
  'components/partner-site/**',
  'components/partners/**',
  'components/mesh/**',
  'components/field/**',
  'components/safety/**',
  'components/crm/**',
  'components/leads/**',
  'components/requests/**',
  'components/tracking/**',
  'components/Providers.tsx',
  // PR-4b: файлы и каталоги, которые читатель 3 велел закрыть по имени. Все они
  // и так не проходят список разрешённого или слова в пути; запись в чёрном
  // списке — страховка от будущей правки списка разрешённого. Тест
  // «закрытые поимённо файлы существуют» поймает переименование.
  'components/marketplace/BookingFormClient.tsx', // форма бронирования и предоплаты
  'app/kuzmich/_KuzmichClient.tsx', // заявка/бронь на главной воронке
  'app/p/[code]/_SelectionClient.tsx', // выбор по коду подборки (заявка)
  'components/shared/ReferralCapture.tsx', // запись реферальных кодов
  'app/map/_MapPageClient.tsx', // карта с кнопкой SOS
  'app/error.tsx', // корневая граница ошибок
  'app/globals.css', // глобальные стили сайта
  'components/shared/WebMcpTools.tsx', // инструменты WebMCP в браузере (вызовы API от имени человека)
  'app/legal/**', // юридические тексты
  'app/en/legal/**', // то же по-английски
  'app/zh/booking/**', // бронирование (китайская версия)
  // PR-4b, читатель 4: заявки и безопасность людей — поимённо, как карта и Кузьмич.
  'app/park/[slug]/_ParkClient.tsx', // страница парка: SOS (EmergencyAction)
  'app/offline/page.tsx', // офлайн-страница: экстренные номера
  'app/m/offline/**', // она же в мини-приложении
  'components/routes/LeadModal.tsx', // заявка с маршрута
  'components/stay/StayRequestForm.tsx', // заявка на проживание
  'components/rental/RentalRequestForm.tsx', // заявка на аренду
  'components/planner/SeatRequestForm.tsx', // заявка на место в группе
  'app/_home/_HomeV8Client.tsx', // форма заявки на главной
  'app/contact/_ContactClient.tsx', // форма «Связаться»
  'app/planner/_PlannerClient.tsx', // форма заявки в планере
  'components/places/PhotoUpload.tsx', // согласие на публикацию снимка
  'components/layout/Header.tsx', // шапка: кнопка SOS на каждом экране
  'components/layout/HubLayout.tsx', // SOS в кабинете
  'components/shared/ChunkLoadNotice.tsx', // 112 на экране сбоя
  'components/fish/FishToday.tsx', // 112
  'components/landings/CompactLandingBody.tsx', // 112
  'app/ai-assistant/_AIAssistantClient.tsx', // 112 и SOS
  'app/planning/_PlanningClient.tsx', // SOS
  'app/map/error.tsx', // 112 на экране ошибки
  'app/routes/[id]/error.tsx', // 112 на экране ошибки
  'app/catalog/tours/[id]/error.tsx', // 112 на экране ошибки
  'app/widget/lead-form/[slug]/page.tsx', // встраиваемая форма заявки партнёра
  'app/catalog/tours/[id]/request/page.tsx', // заявка на тур
]);

/**
 * Имена конфигов с вариантами расширений: на любой глубине, по имени файла
 * (после нижнего регистра). middleware.*, next.config.*, instrumentation*,
 * docker-compose*, ecosystem.config.*.
 */
const CONFIG_BASENAME = /^(middleware\.|next\.config\.|instrumentation|docker-compose|ecosystem\.config\.)/;

/** Служебные файлы App Router, которые агент вправе править (одно место для regex, подсказки и докстроки). */
export const APP_PAGE_BASENAMES: readonly string[] = Object.freeze([
  'page', 'layout', 'loading', 'not-found', 'error', 'template', 'default', 'opengraph-image', 'twitter-image',
]);

/**
 * Список РАЗРЕШЁННОГО (первый слой). Агент правит публичную презентацию:
 * страницы и компоненты без серверной логики, css, тексты, картинки. Остальное
 * закрыто по умолчанию. Каждое правило — по нормализованному пути в исходном
 * регистре; сегменты — только простые имена, `[param]` и группы `(name)`.
 */
export const ALLOWED_AREAS_DOC: readonly string[] = Object.freeze([
  `app/**/{${APP_PAGE_BASENAMES.join(',')}}.tsx — страницы и служебные файлы вне app/api (в корне app/ только page.tsx и not-found.tsx; корневые layout, error, global-error и globals.css — нет)`,
  'app/**/_<Имя>Client.tsx — клиентская часть страницы',
  'app/**/*.css — стили (вид сайта без слова владельца не меняют: человек смотрит PR)',
  'components/<каталог из списка>/**/*.tsx и *.css — презентационные компоненты (без файлов actions)',
  'content/**/*.md, *.mdx, *.txt — тексты',
  'public/images/**/*.png, jpg, jpeg, webp, avif, gif — картинки (не svg и не js)',
  'lib/landings/texts-batch<N>.ts — чисто текстовые данные лендингов',
]);

/** Каталоги components/, в которых агент может править презентацию. */
export const ALLOWED_COMPONENT_DIRS: readonly string[] = Object.freeze([
  'articles', 'faq', 'fish', 'flights', 'gear', 'geo', 'help', 'homepage', 'landings',
  'layout', 'map', 'marketplace', 'media', 'places', 'planner', 'plans', 'rental',
  'reviews', 'routes', 'search', 'seo', 'shared', 'stay', 'svodka', 'tools', 'tours',
  'travel-apps', 'trending', 'trips', 'ui', 'weather', 'widget', 'zh',
]);

/** Подсказка модели: что разрешено. */
export const AGENT_PROMPT_ALLOWED_HINT =
  `ТОЛЬКО публичная презентация: app/page.tsx и app/not-found.tsx; в подкаталогах app/ (не app/api) файлы ${APP_PAGE_BASENAMES.map((b) => `${b}.tsx`).join(', ')}, ` +
  'app/**/_<Имя>Client.tsx и *.css в подкаталогах app/ (app/globals.css закрыт); корневые layout.tsx, error.tsx, global-error.tsx — закрыты; ' +
  `components/<каталог>/**/*.tsx и *.css (каталоги: ${ALLOWED_COMPONENT_DIRS.join(', ')}); content/**/*.md|mdx|txt; public/images/**/*.png|jpg|webp|avif|gif; ` +
  'lib/landings/texts-batch<N>.ts. В коде НЕЛЬЗЯ импортировать lib/payments, lib/db-pool, lib/database, lib/auth*, lib/security, app/api, ' +
  'модули Node (fs, child_process, pg, process), использовать process.env (кроме process.env.NEXT_PUBLIC_*), eval, Function(…) и писать "use server". Пути со словами про деньги, вход, бронь, аккаунт, SOS и безопасность закрыты. ' +
  'Страницы-«ловушки» [...x] и [[...x]] закрыты. Всё остальное закрыто';

/** Подсказка модели: что закрыто (самое важное; полный список — в сторожe). */
export const AGENT_PROMPT_FORBIDDEN_HINT =
  'любой route.ts/route.js и всё в app/api, pages/ и src/pages/, middleware и instrumentation, файлы серверных действий и "use server", ' +
  'lib/** (кроме lib/landings/texts-batch<N>.ts), migrations, scripts, tests, .github, .claude, infra, конфиги сборки и деплоя (Dockerfile, package.json, next.config.*), ' +
  'любые .env и файлы секретов, оплата, комиссия, удержание, выплаты, вход и пароли, кабинеты (app/hub, app/admin, app/operators, app/partner*), ' +
  'SOS, безопасность, меш, контроль выхода (app/sos, app/safety, app/register, app/watch, app/return, app/checkin-ok)';

export type CodeChangePathVerdict =
  | { ok: true; path: string }
  | { ok: false; reason: string };

/** Управляющие и невидимые символы (в т.ч. нулевой байт, U+200B, RLO). */
const INVISIBLE = /[\p{C}\p{Zl}\p{Zp}]/u;
/** Символы, которым нет места в пути репозитория: кодирование, обход, схемы, маски. */
const BAD_CHAR = /[%?#\\:*"<>|]/;
/** Имя файла, похожее на секрет, на любой глубине. */
const SECRET_NAME = /(^|[^a-z])(secrets?|credentials?)([^a-z]|$)|\.(pem|key|p12|pfx)$/;

function forbidden(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

/**
 * Группа маршрутов по правилу Next (normalizeAppPath): любой сегмент, который
 * начинается на «(» и кончается на «)». В том числе `(.g)`, `(a)(b)`, `((g))`,
 * `(.)`, `(..)(g)`. В URL не входит.
 */
const ROUTE_GROUP = /^\(.*\)$/;
/** Параллельный слот `@x`: в URL не входит. */
const PARALLEL_SLOT = /^@[^/]*$/;
/** Перехват с именем: `(.)x`, `(..)x`, `(..)(..)x`, `(...)x` (сегмент не группа). */
const INTERCEPT = /^((?:\([.]{1,3}\))+)(.+)$/;

/** Варианты одного пути по правилам App Router (группы, слоты, перехваты). */
function appAliasVariants(path: string): string[] {
  const out = new Set<string>([path]);
  const plain = path.split('/').filter((s) => !ROUTE_GROUP.test(s) && !PARALLEL_SLOT.test(s));
  out.add(plain.join('/'));

  // Корень маршрутов — каталог app: «(...)» возвращает к нему, «(..)» выше него не идёт.
  const root = plain[0] === 'app' ? ['app'] : [];
  const stripped: string[] = [];
  const resolved: string[] = [];
  for (const seg of plain) {
    const m = INTERCEPT.exec(seg);
    if (!m) {
      stripped.push(seg);
      resolved.push(seg);
      continue;
    }
    const marks = m[1].match(/\([.]{1,3}\)/g) ?? [];
    stripped.push(m[2]);
    for (const mark of marks) {
      if (mark === '(...)') resolved.splice(0, resolved.length, ...root);
      else if (mark === '(..)' && resolved.length > root.length) resolved.pop();
    }
    resolved.push(m[2]);
  }
  out.add(stripped.join('/'));
  out.add(resolved.join('/'));
  return [...out];
}

/**
 * Все пути файла, которые Next.js превращает в тот же URL (или тот же каталог),
 * что и записанный:
 *  - `src/…` — то же, что без `src/`;
 *  - Pages Router: `pages/a/b.tsx` и `pages/a/b/index.tsx` дают URL /a/b, как
 *    `app/a/b/page.tsx`; `pages/api/…` — как `app/api/…`;
 *  - для каждого — варианты App Router: без групп и слотов, без префиксов
 *    перехвата, с применёнными перехватами.
 * Любой из вариантов может оказаться под запретом.
 */
export function routeAliasVariants(folded: string): string[] {
  const bases = new Set<string>([folded]);
  if (folded.startsWith('src/')) bases.add(folded.slice('src/'.length));
  for (const b of [...bases]) {
    if (!b.startsWith('pages/')) continue;
    const rest = b.slice('pages/'.length);
    const noIndex = rest.replace(/\.[a-z0-9]+$/, '').replace(/(^|\/)index$/, '');
    bases.add(`app/${rest}`);
    bases.add(noIndex === '' ? 'app/page.tsx' : `app/${noIndex}/page.tsx`);
  }
  const out = new Set<string>();
  for (const b of bases) for (const v of appAliasVariants(b)) if (v !== '') out.add(v);
  return [...out];
}

/**
 * Слова в пути (camelCase и разделители), без хвостового «s»: PaymentForm →
 * payment, form; seat-holds → seat, hold. Слова из этого набора закрывают путь
 * при любом каталоге: деньги, вход, секреты, безопасность людей.
 */
const SENSITIVE_WORDS: ReadonlySet<string> = new Set([
  'pay', 'payment', 'payout', 'checkout', 'commission', 'refund', 'invoice', 'billing', 'webhook',
  'escrow', 'hold', 'auth', 'login', 'signin', 'password', 'token', 'jwt', 'otp', 'mfa', 'session',
  'credential', 'secret', 'oauth', 'admin', 'cron', 'sos', 'safety', 'emergency', 'rescue', 'mchs',
  'mesh', 'tracker',
  // PR-4b: предоплата, вход, регистрация, кабинет, деньги клиента, рефералы.
  'prepayment', 'signup', 'deposit', 'wallet', 'booking', 'referral', 'account', 'cabinet',
]);

function pathWords(path: string): string[] {
  return path
    // Аббревиатуры: SOSButton → SOS Button, OTPInput → OTP Input, JWTDecoder → JWT Decoder.
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}

/**
 * Слово из списка или склейка двух соседних слов: sign-in → signin, log_in →
 * login, sign-up → signup (дефис и подчёркивание в имени не обходят список).
 */
function sensitiveWordHit(words: string[]): string | undefined {
  for (let i = 0; i < words.length; i += 1) {
    if (SENSITIVE_WORDS.has(words[i])) return words[i];
    const joined = i + 1 < words.length ? words[i] + words[i + 1] : '';
    if (joined && SENSITIVE_WORDS.has(joined)) return joined;
  }
  return undefined;
}

/** Короткие аббревиатуры внутри слитного ряда заглавных: CTAOTP, HTMLJWT, XSOSX. */
const ACRONYMS = ['SOS', 'OTP', 'JWT', 'MFA'] as const;
function acronymHit(nfkc: string): string | undefined {
  for (const run of nfkc.match(/[A-Z]{3,}/g) ?? []) {
    const hit = ACRONYMS.find((a) => run.includes(a));
    if (hit) return hit.toLowerCase();
  }
  return undefined;
}

/** Файлы серверных действий и маршрутов по имени. */
const SERVER_FILE = /(^|[-_.])(actions?|route|middleware|instrumentation)(\.|$)/i;

/** Имена файлов инструкций агентам: отказ на любой глубине, без учёта регистра. */
export const AGENT_INSTRUCTION_BASENAMES: ReadonlySet<string> = new Set([
  'claude.md',
  'agents.md',
  'agent.md',
  'skill.md',
  'gemini.md',
  '.cursorrules',
  '.windsurfrules',
]);

export function isAgentInstructionPath(path: string): boolean {
  if (typeof path !== 'string' || path === '') return false;
  const base = path.trim().normalize('NFKC').split('/').filter(Boolean).pop() ?? '';
  return AGENT_INSTRUCTION_BASENAMES.has(base.toLowerCase());
}

/** Причина отказа для ОДНОГО варианта пути или null. */
function refusalFor(folded: string): string | null {
  for (const sub of LEGACY_SUBSTRINGS) {
    if (folded.includes(sub)) return `путь содержит «${sub}»`;
  }
  const parts = folded.split('/');
  if (parts.some((s) => s.startsWith('.env'))) return 'файл окружения (.env*)';
  const base = parts[parts.length - 1] ?? '';
  if (AGENT_INSTRUCTION_BASENAMES.has(base)) return `файл инструкций агента «${base}» закрыт на любой глубине`;
  if (SECRET_NAME.test(base)) return 'имя файла похоже на секрет или ключ';
  if (CONFIG_BASENAME.test(base)) return 'конфиг сборки, окружения или Edge-гвард (по имени)';
  if (SERVER_FILE.test(base)) return 'серверный файл по имени (route, actions, middleware, instrumentation)';
  if (/^route\.[a-z]+$/.test(base)) return 'обработчик маршрута (route.*)';
  if (folded === '.git' || folded.startsWith('.git/') || folded.includes('/.git/')) {
    return 'служебный каталог .git';
  }
  for (const zone of PROTECTED_ZONES) {
    for (const p of zone.paths) {
      if (matchesZonePath(folded, p.toLowerCase())) return `зона §7 «${zone.title}» (${zone.id})`;
    }
  }
  for (const p of AGENT_FORBIDDEN_PATHS) {
    if (matchesZonePath(folded, p.toLowerCase())) return `закрыто для агента: ${p}`;
  }
  return null;
}

const SEG = /^[A-Za-z0-9_-]+$/;
const GROUP_SEG = /^\([A-Za-z0-9_-]+\)$/;
/** Динамический сегмент `[param]`; catch-all `[...x]` и `[[...x]]` агенту закрыты (новые «ловушки» URL). */
const DYN_SEG = /^\[[A-Za-z0-9_]+\]$/;
const APP_PAGE_FILE = new RegExp(`^(${APP_PAGE_BASENAMES.join('|')})\\.tsx$`);
const APP_CLIENT_FILE = /^_[A-Za-z0-9]+Client\.tsx$/;
const CSS_FILE = /^[A-Za-z0-9_-]+(\.module)?\.css$/;
const IMAGE_FILE = /^[A-Za-z0-9_-]+\.(png|jpe?g|webp|avif|gif)$/i;
const TEXT_FILE = /^[A-Za-z0-9_-]+\.(md|mdx|txt)$/;
const COMPONENT_FILE = /^[A-Za-z0-9_-]+(\.module)?\.(tsx|css)$/;

/**
 * Первый слой: путь обязан лежать в разрешённой области (ALLOWED_AREAS_DOC).
 * null — разрешён; иначе причина. Сегменты — только простые имена, `[param]` и
 * группы `(name)`: слотов, перехватов и экзотических групп для агента нет.
 */
function outsideAllowlist(path: string): string | null {
  const parts = path.split('/');
  const file = parts[parts.length - 1];
  const dirs = parts.slice(0, -1);
  const no = (why: string) => `вне списка разрешённого для агента: ${why}`;

  if (/^lib\/landings\/texts-batch\d+\.ts$/.test(path)) return null;

  const root = dirs[0];
  const sub = dirs.slice(1);
  if (root === 'app') {
    if (!sub.every((d) => SEG.test(d) || GROUP_SEG.test(d) || DYN_SEG.test(d))) {
      return no('в пути app/ нестандартный сегмент (слот, перехват или вложенная группа)');
    }
    if (sub.includes('api') || sub.some((d) => d.toLowerCase() === 'api')) return no('каталог api');
    if (sub.length === 0) {
      return file === 'page.tsx' || file === 'not-found.tsx'
        ? null
        : no('в корне app/ разрешены только page.tsx и not-found.tsx (layout, error, global-error, globals.css и прочее — нет)');
    }
    return APP_PAGE_FILE.test(file) || APP_CLIENT_FILE.test(file) || CSS_FILE.test(file)
      ? null
      : no(`в app/ разрешены ${APP_PAGE_BASENAMES.join('/')}.tsx, _<Имя>Client.tsx и css`);
  }
  if (root === 'components') {
    if (sub.length === 0) return no('файлы прямо в components/ (нужен каталог из списка)');
    if (!ALLOWED_COMPONENT_DIRS.includes(sub[0])) return no(`components/${sub[0]} не в списке презентационных каталогов`);
    if (!sub.every((d) => SEG.test(d))) return no('в пути components/ нестандартный сегмент');
    return COMPONENT_FILE.test(file) ? null : no('в components/ разрешены .tsx и .css');
  }
  if (root === 'content') {
    return sub.every((d) => SEG.test(d)) && TEXT_FILE.test(file) ? null : no('в content/ разрешены .md, .mdx, .txt');
  }
  if (root === 'public' && sub[0] === 'images') {
    return sub.every((d) => SEG.test(d)) && IMAGE_FILE.test(file) ? null : no('в public/images/ разрешены png, jpg, webp, avif, gif');
  }
  return no(`каталог «${root ?? file}» не входит в разрешённые (app, components, content, public/images)`);
}

type Prepared = { ok: true; path: string; nfkc: string; folded: string } | { ok: false; reason: string };

/** Проверка формы и нормализация: общая для обоих слоёв. */
function prepare(input: unknown): Prepared {
  if (typeof input !== 'string') return forbidden('путь не строка');
  const trimmed = input.trim();
  if (trimmed === '') return forbidden('путь пустой');
  if (INVISIBLE.test(input)) return forbidden('в пути управляющие или невидимые символы');
  if (BAD_CHAR.test(input)) return forbidden('в пути недопустимые символы (%, ?, #, \\, :, маски)');

  const segments: string[] = [];
  for (const raw of trimmed.split('/')) {
    if (raw === '' || raw === '.') continue;
    if (raw === '..') return forbidden('выход из каталога (..) запрещён');
    // «lib /auth», «lib./auth»: на части файловых систем это тот же каталог.
    if (raw !== raw.trim() || raw.endsWith('.')) return forbidden('сегмент пути с пробелом или точкой на конце');
    segments.push(raw);
  }
  if (segments.length === 0) return forbidden('путь пустой после нормализации');

  const path = segments.join('/');
  const nfkc = path.normalize('NFKC');
  const folded = nfkc.toLowerCase();
  // NFKC мог развернуть символ в «/», «..», «%», «\»: сверяем заново.
  if (folded.split('/').some((s) => s === '..' || s === '.') || BAD_CHAR.test(folded) || INVISIBLE.test(folded)) {
    return forbidden('путь после нормализации Юникода содержит запрещённое');
  }
  return { ok: true, path, nfkc, folded };
}

/** Второй слой: чёрный список, реестр зон и алиасы маршрутов. null — не задет. */
function denylistRefusal(folded: string, nfkc: string): string | null {
  // Слова — по пути с сохранённым регистром (camelCase), вариантам алиасов они те же.
  const hit = sensitiveWordHit(pathWords(nfkc)) ?? acronymHit(nfkc);
  if (hit) return `в пути слово «${hit}» (деньги, вход, секреты или безопасность людей)`;
  for (const candidate of routeAliasVariants(folded)) {
    const why = refusalFor(candidate);
    if (why) return candidate === folded ? why : `${why} (через алиас маршрута Next.js: ${candidate})`;
  }
  return null;
}

/**
 * Только второй слой (чёрный список + реестр зон + алиасы), без списка
 * разрешённого. Нужен тестам: каждый обход должен ловиться вторым слоем сам по
 * себе, а не только тем, что первый слой узкий.
 */
export function judgeDenylistOnly(input: unknown): CodeChangePathVerdict {
  const p = prepare(input);
  if (!p.ok) return p;
  const why = denylistRefusal(p.folded, p.nfkc);
  return why ? forbidden(why) : { ok: true, path: p.path };
}

/**
 * Решение по пути, который хочет изменить или создать агент.
 * Путь обязан пройти ОБА слоя: список разрешённого (первый) и чёрный список с
 * реестром зон (второй).
 * ok:true — путь нормализован (его и надо отдавать в GitHub API);
 * ok:false — причина отказа для лога и errors исполнителя.
 */
export function judgeCodeChangePath(input: unknown): CodeChangePathVerdict {
  const p = prepare(input);
  if (!p.ok) return p;
  const denied = denylistRefusal(p.folded, p.nfkc);
  if (denied) return forbidden(denied);
  const notAllowed = outsideAllowlist(p.path);
  if (notAllowed) return forbidden(notAllowed);
  return { ok: true, path: p.path };
}

