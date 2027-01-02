/**
 * Комментарий к задаче: вежливый круг и секреты. Ничего не сохраняет.
 * Эмодзи во входном тексте распознаются через Unicode-escape (в коде их нет).
 */

const COURTESY_WORDS = new Set([
  'спасибо', 'принял', 'приняла', 'ок', 'понял', 'хорошо', 'thanks', 'ok',
]);

/** 👍 и вариационный селектор. Другие знаки сюда не входят. */
const THANKS_EMOJI = /\u{1F44D}\uFE0F?/gu;

/**
 * Только благодарность, подтверждение или 👍 и их сочетания.
 * «Спасибо, теперь проверь /fish» — не вежливость: остаётся просьба.
 */
export function isCourtesyComment(text: string): boolean {
  const stripped = text
    .replace(THANKS_EMOJI, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
  if (!stripped) return true;
  return stripped.split(/\s+/).every((word) => COURTESY_WORDS.has(word));
}

/**
 * Секрет в тексте человека. Шаблоны — те же published-префиксы, что в
 * scripts/security/secret-scan.mjs. CLI не подключается. Значение не возвращается.
 */
const PLACEHOLDER_PASSWORD =
  /^(?:password|passwd|pass|secret|changeme|test|example|postgres|\*+|x+|\.{3}|<[^>]*>|\$\{[^}]*\}|\$[A-Z_][A-Z0-9_]*|%[A-Z_]+%)$|your|here|change_?me|placeholder/i;

const SECRET_WORD = [
  'secret', 'token', 'passw(?:or)?d', 'passphrase', 'pass(?![a-z])', 'pwd', 'credentials?',
  'api[_-]?key', 'access[_-]?key', 'private[_-]?key', 'auth[_-]?key', 'signing[_-]?key',
  'encryption[_-]?key', 'session[_-]?key', 'master[_-]?key', 'hmac[_-]?key', 'jwt[_-]?key',
].join('|');

const SECRET_NAME = `[A-Za-z0-9_.-]*?(?:${SECRET_WORD})[A-Za-z0-9_-]*`;

const NAMED_SECRET = new RegExp(
  `(?<![A-Za-z0-9_-])(${SECRET_NAME})["']?\\s*(?::\\s*[A-Za-z_][\\w<>\\[\\]|.]*\\s*)?(?::=|=>|\\|\\||\\?\\?|:|=)\\s*(["'\`])([^"'\`\\s]{12,})\\2`
    + `|^\\s*(?:export\\s+|readonly\\s+|local\\s+|\\$env:|ENV\\s+|-\\s+|Environment=)?["']?(${SECRET_NAME})["']?\\s*[=:]\\s*([^\\s"'\`#]{12,})\\s*(?:#.*)?$`,
  'gi',
);

const BEARER = /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/gi;

function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) h -= (n / s.length) * Math.log2(n / s.length);
  return h;
}

function isPlaceholderValue(v: string): boolean {
  if (/your|exampl|placeholder|xxxx|\*\*\*|\.\.\.|[<>]|\$\{|\$\(|process\.env|import\.meta|secrets\.|vars\.|1234567|abcdef|qwerty/i.test(v)) return true;
  if (/(?:^|[^a-z])(?:tests?|demos?|dummy|fakes?|mocks?|samples?|here|todo|redacted|replace|changeme|change_me)(?:[^a-z]|$)/i.test(v)) return true;
  if (/^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v)) return true;
  if (/[а-яё]/i.test(v) || /\[[^\]]+\]|\(\?/.test(v)) return true;
  if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+[,;)]*$/.test(v)) return true;
  if (/[,;)]$/.test(v)) return true;
  if (/^\{.*\}$/.test(v)) return true;
  if (/^[\p{L}_-]+$/u.test(v)) return true;
  if (/^[A-Z]+[0-9]{0,4}(?:_(?:[A-Z]+[0-9]{0,4}|[0-9]{1,4}))+$/.test(v)) return true;
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(v) || v.startsWith('/') || v.startsWith('./')) return true;
  if (/^[0-9.:-]+$/.test(v)) return true;
  return entropy(v) < 3;
}

function namedSecretValues(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NAMED_SECRET)) out.push(m[3] ?? m[5] ?? '');
  return out;
}

const KIND: Array<{ name: string; test: (text: string) => boolean }> = [
  { name: 'Telegram: токен бота', test: (t) => /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/.test(t) },
  { name: 'Anthropic: ключ API', test: (t) => /\bsk-ant-[a-z]+\d{2}-[A-Za-z0-9_-]{30,}/.test(t) },
  { name: 'OpenRouter: ключ API', test: (t) => /\bsk-or-v1-[A-Za-z0-9_-]{30,}/.test(t) },
  { name: 'OpenAI: ключ проекта', test: (t) => /\bsk-proj-[A-Za-z0-9_-]{30,}/.test(t) },
  { name: 'DeepSeek / DashScope: ключ API', test: (t) => /\bsk-[a-f0-9]{32}\b/.test(t) },
  { name: 'xAI: ключ API', test: (t) => /\bxai-[A-Za-z0-9]{40,}/.test(t) },
  { name: 'GitHub: токен', test: (t) => /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/.test(t) },
  { name: 'AWS / S3: ключ доступа', test: (t) => /\bAKIA[0-9A-Z]{16}\b/.test(t) },
  { name: 'Google: ключ API', test: (t) => /\bAIza[0-9A-Za-z_-]{35}\b/.test(t) },
  { name: 'Яндекс Облако: API-ключ', test: (t) => /\bAQVN[A-Za-z0-9_-]{35,}/.test(t) },
  { name: 'Яндекс: OAuth-токен', test: (t) => /\by0_[A-Za-z0-9_-]{50,}/.test(t) },
  { name: 'CloudPayments: секрет', test: (t) => /\bcp-[a-f0-9]{32}\b/.test(t) },
  { name: 'JWT', test: (t) => /\beyJhbGci[A-Za-z0-9._-]{100,}/.test(t) },
  { name: 'Закрытый ключ', test: (t) => /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/.test(t) },
  {
    name: 'Строка подключения с паролем',
    test: (t) => {
      const m = t.match(/\b(?:postgres(?:ql)?|mysql|redis|rediss|mongodb(?:\+srv)?|amqps?):\/\/[^\s:/@'"`]+:([^\s@'"`]{6,})@/);
      return Boolean(m && !PLACEHOLDER_PASSWORD.test(m[1] ?? ''));
    },
  },
  {
    name: 'Секрет по имени переменной',
    test: (t) => namedSecretValues(t).some((v) => !isPlaceholderValue(v)),
  },
  {
    name: 'Токен Bearer',
    test: (t) => [...t.matchAll(BEARER)].some((m) => !isPlaceholderValue(m[1] ?? '')),
  },
];

/** Род секрета или null. Само значение наружу не отдаётся. */
export function secretKind(text: string): string | null {
  for (const kind of KIND) {
    if (kind.test(text)) return kind.name;
  }
  return null;
}
