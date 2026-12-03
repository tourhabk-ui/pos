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
 * Источник правды один, без копии зон:
 *  - зоны §7 берутся из PROTECTED_ZONES (scripts/protected-zones.mjs) — тот же
 *    реестр, что читает проверка «Зоны §7» в CI. Добавили зону в реестр —
 *    агент её уже не тронет, здесь ничего менять не надо;
 *  - ниже только то, что для ЛЮДЕЙ не зона §7, а для АГЕНТА закрыто: CI и
 *    секреты, миграции, конфиг сборки и деплоя, ядро агентов и этот самый
 *    сторож, ограничители ИИ-входов. Правит этот список человек, не агент.
 *
 * Алиасы Next.js App Router: `app/(g)/api/safety/sos`, `app/api/(g)/payments`,
 * `app/@slot/…`, `(.)x`, `(..)x`, `(...)x` — один и тот же URL, но другой путь
 * файла. Поэтому сверяются все варианты пути (дословный, без групп и слотов,
 * без префиксов перехвата, с разрешёнными перехватами); отказ, если любой из
 * них задевает зону или закрытый путь.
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
  'SECURITY.md',
  // Деньги: приём, комиссия и удержание, возврат; вебхуки оплаты; деньги вне
  // lib/payments (финансы админа, отмена брони, оплата места, реестр эко-сбора).
  'lib/payments/**',
  'app/api/hub/operator/payments/**',
  'app/api/webhooks/payments/**',
  'app/api/admin/finance/**',
  'app/api/bookings/[id]/cancel/**',
  'lib/transfers/seat-payment.ts',
  'lib/eco/ledger.ts',
  // Вход, роли, секреты и сравнение секретов (lib/auth.ts и middleware.ts — в реестре зон).
  'lib/auth/**',
  'lib/security/**',
  'app/api/auth/**',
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
]);

/**
 * Имена конфигов с вариантами расширений: на любой глубине, по имени файла
 * (после нижнего регистра). middleware.*, next.config.*, instrumentation*,
 * docker-compose*, ecosystem.config.*.
 */
const CONFIG_BASENAME = /^(middleware\.|next\.config\.|instrumentation|docker-compose|ecosystem\.config\.)/;

/** Подсказка модели: что закрыто (в промптах исполнителя; список — выше). */
export const AGENT_PROMPT_FORBIDDEN_HINT =
  '.github, .claude, migrations, scripts, tests, infra, конфиги сборки и деплоя (Dockerfile, package.json, next.config.*, middleware.*), ' +
  'любые .env и файлы секретов, lib/auth, lib/security, lib/payments, lib/safety, lib/mesh, lib/agents/kernel, lib/agents/execution, ' +
  'app/api/auth, app/api/admin/auth, app/api/admin/finance, app/api/payments, app/api/webhooks/payments, app/api/safety, app/api/mesh';

export type CodeChangePathVerdict =
  | { ok: true; path: string }
  | { ok: false; reason: string };

/** Управляющие и невидимые символы (в т.ч. нулевой байт, U+200B, RLO). */
const INVISIBLE = /[\p{C}\p{Zl}\p{Zp}]/u;
/** Символы, которым нет места в пути репозитория: кодирование, обход, схемы, маски. */
const BAD_CHAR = /[%?#\\:*"<>|]/;
/** Имя файла, похожее на секрет, на любой глубине. */
const SECRET_NAME = /(^|[^a-z])(secrets?|credentials?)([^a-z]|$)|\.(pem|key|p12|pfx)$/;

function forbidden(reason: string): CodeChangePathVerdict {
  return { ok: false, reason };
}

/** Группа маршрутов `(x)`: в URL не входит. Не путать с перехватом `(.)x`. */
const ROUTE_GROUP = /^\((?!\.)[^()]*\)$/;
/** Параллельный слот `@x`: в URL не входит. */
const PARALLEL_SLOT = /^@[^/]*$/;
/** Перехват: `(.)x`, `(..)x`, `(..)(..)x`, `(...)x`. */
const INTERCEPT = /^((?:\([.]{1,3}\))+)(.+)$/;

/**
 * Все пути файла, которые Next.js превращает в один и тот же URL, что и
 * записанный: дословный; без групп `(x)` и слотов `@x`; то же без префиксов
 * перехвата; и с применёнными перехватами (`(.)` — тот же уровень, `(..)` — на
 * уровень выше, `(...)` — от корня; уровни считаются без групп и слотов).
 * Любой из вариантов может оказаться под запретом.
 */
export function routeAliasVariants(folded: string): string[] {
  const segs = folded.split('/');
  const out = new Set<string>([folded]);

  const plain = segs.filter((s) => !ROUTE_GROUP.test(s) && !PARALLEL_SLOT.test(s));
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
  return [...out].filter((v) => v !== '');
}

/** Причина отказа для ОДНОГО варианта пути или null. */
function refusalFor(folded: string): string | null {
  for (const sub of LEGACY_SUBSTRINGS) {
    if (folded.includes(sub)) return `путь содержит «${sub}»`;
  }
  const parts = folded.split('/');
  if (parts.some((s) => s.startsWith('.env'))) return 'файл окружения (.env*)';
  const base = parts[parts.length - 1] ?? '';
  if (SECRET_NAME.test(base)) return 'имя файла похоже на секрет или ключ';
  if (CONFIG_BASENAME.test(base)) return 'конфиг сборки, окружения или Edge-гвард (по имени)';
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

/**
 * Решение по пути, который хочет изменить или создать агент.
 * ok:true — путь нормализован (его и надо отдавать в GitHub API);
 * ok:false — причина отказа для лога и errors исполнителя.
 */
export function judgeCodeChangePath(input: unknown): CodeChangePathVerdict {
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
    if (raw !== raw.trim() || raw.endsWith('.') ) return forbidden('сегмент пути с пробелом или точкой на конце');
    segments.push(raw);
  }
  if (segments.length === 0) return forbidden('путь пустой после нормализации');

  const path = segments.join('/');
  const folded = path.normalize('NFKC').toLowerCase();
  // NFKC мог развернуть символ в «/», «..», «%», «\»: сверяем заново.
  if (folded.split('/').some((s) => s === '..' || s === '.') || BAD_CHAR.test(folded) || INVISIBLE.test(folded)) {
    return forbidden('путь после нормализации Юникода содержит запрещённое');
  }

  for (const candidate of routeAliasVariants(folded)) {
    const why = refusalFor(candidate);
    if (why) {
      return forbidden(candidate === folded ? why : `${why} (через алиас маршрута Next.js: ${candidate})`);
    }
  }
  return { ok: true, path };
}
