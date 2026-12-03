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
  // Деньги: приём, комиссия и удержание, возврат; вебхуки оплаты.
  'lib/payments/**',
  'app/api/payments/**',
  'app/api/hub/operator/payments/**',
  // Вход, роли, секреты и сравнение секретов.
  'lib/auth.ts',
  'lib/auth/**',
  'lib/security/**',
  'middleware.ts',
  // Расход LLM: предел и его учёт (логика стопа — только человеком).
  'lib/ai/daily-budget.ts',
  'lib/ai/daily-spend-gate.ts',
  'lib/ai/model-spend.ts',
  'lib/ai/spend-scope.ts',
  // Ядро агентов, исполнитель и сам сторож путей.
  'lib/agents/kernel/**',
  'lib/agents/execution/**',
  'lib/agents/scout-path-guard.ts',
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
  'next.config.js',
  'instrumentation.ts',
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
]);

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

  for (const sub of LEGACY_SUBSTRINGS) {
    if (folded.includes(sub)) return forbidden(`путь содержит «${sub}»`);
  }
  if (folded.split('/').some((s) => s.startsWith('.env'))) {
    return forbidden('файл окружения (.env*)');
  }
  const base = folded.split('/').pop() ?? '';
  if (SECRET_NAME.test(base)) return forbidden('имя файла похоже на секрет или ключ');
  if (folded === '.git' || folded.startsWith('.git/') || folded.includes('/.git/')) {
    return forbidden('служебный каталог .git');
  }

  for (const zone of PROTECTED_ZONES) {
    for (const p of zone.paths) {
      if (matchesZonePath(folded, p.toLowerCase())) {
        return forbidden(`зона §7 «${zone.title}» (${zone.id})`);
      }
    }
  }
  for (const p of AGENT_FORBIDDEN_PATHS) {
    if (matchesZonePath(folded, p.toLowerCase())) {
      return forbidden(`закрыто для агента: ${p}`);
    }
  }
  return { ok: true, path };
}
