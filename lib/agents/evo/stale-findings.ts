/**
 * Скан устаревших находок Evo — ТОЛЬКО СЧЁТ.
 *
 * Зачем. В очереди `evo_growth_issues` лежат находки про то, чего в
 * репозитории уже нет: верхняя «critical» про `createBookingWithLock` в
 * `lib/transfers/service.ts` — функции там нет (имя встречается только в
 * комментарии), файл `lib/transfers/booking.ts` удалён 16.11 (#3448). Такие
 * находки пугают владельца и занимают место в выборке.
 *
 * Что делает. Внутри пульса Evo (`/api/cron/evo` → оркестратор → Evolution
 * Loop) сверяет `open`/`suggested` находки с манифестом сборки
 * (`repo-manifest.json`, `scripts/write-repo-manifest.js`) и называет
 * КАНДИДАТОВ двух правил: файла нет (`stale_file`) и названного символа нет
 * нигде (`stale_symbol`). Без модели, без сети, без нового крона.
 *
 * Чего НЕ делает. Ни одной записи: ни в `evo_growth_issues`, ни куда-либо ещё.
 * Оба правила — только `off|dry`, и любое значение, кроме `off` (в том числе
 * `on` и опечатка), — `dry`. `closed` в сводке всегда 0. Закрытие — отдельный
 * поздний PR, после того как владелец посмотрит dry-выборки и скажет «да».
 *
 * Почему закрывать пока нельзя. Правило файла отсекает перенос с тем же
 * basename (`git mv lib/a/foo.ts lib/b/foo.ts`) и перенумерацию миграций
 * (одинаковый хвост после `^[0-9]+_`). Оно НЕ отличает переименование со
 * сменой basename (`components/StayChat.tsx` → `RequestChat.tsx`,
 * `_AIAnalyticsClient.tsx` → `_KuzmichAnalyticsClient.tsx`) от настоящего
 * удаления: такие живые находки попадут в кандидаты `stale_file`. Правило
 * символа слепо к деструктуризации, ключам объектов, JSX-атрибутам, полям
 * типов, доступу `['x']`, SQL-колонкам и SQL-функциям из голых миграций.
 *
 * Почему манифест, а не диск. На проде образ standalone: исходников `app/` и
 * `lib/` в нём нет, и `existsSync('lib/...')` ответил бы «нет» на любой файл.
 */
import { readFile } from 'fs/promises';
import { join } from 'path';
import { pool } from '@/lib/db-pool';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { normalizePath } from '@/lib/agents/scout-path-guard';
import { citedCallSymbols } from '@/lib/agents/evo/finding-guard';
import { STALE_RESERVED_NAMES, STALE_FILE_EXTS } from '@/lib/agents/evo/stale-reserved-names';

/** Сколько кандидатов уходит в лог и в журнал прогона. */
export const STALE_SAMPLE = 20;
/** Потолок выборки строк на один пульс. */
export const STALE_SELECT_LIMIT = 2000;
/** Меньше путей в манифесте — манифест сломан (на опоре их 4937). */
export const STALE_MIN_FILES = 1000;
/**
 * Находки старше этой метки заведены до фильтра «модель видела тело файла»
 * (`fileContents.has`, growth-agent.ts; коммит 8f8b40d82, PR #778, 25.07.2026
 * 18:33:19 +03) — плюс сутки запаса. Их путь мог быть выдумкой, судить нельзя.
 */
export const STALE_CREATED_AFTER = '2026-07-26T18:33:19+03:00';
/** Запас на лаг деплоя: находка из свежего main не судится по старому образу. */
export const STALE_FRESH_HOURS = 24;

/** По одному долгоживущему файлу на каждый из шести каталогов манифеста. */
export const STALE_CANARY_FILES: readonly string[] = [
  'app/api/admin/evo/issues/route.ts',
  'lib/agents/evo/evolution-loop.ts',
  'components/Providers.tsx',
  'hooks/use-now.ts',
  'scripts/write-repo-manifest.js',
  'migrations/151_evo_system.sql',
];

const JUDGED_PREFIXES = ['app/', 'lib/', 'components/', 'migrations/', 'scripts/', 'hooks/'];
const JUDGED_EXT_RE = /\.(tsx?|jsx?|mjs|sql)$/;
/** Спец-имена Next и соседних конвенций: такой файл обычно переезжает, а не исчезает. */
const SPECIAL_BASENAME_RE =
  /^(route|page|layout|index|loading|error|not-found|template|default|global-error|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.(tsx?|jsx?|mjs)$/;
const MIGRATION_PREFIX_RE = /^[0-9]+_/;
const RESERVED = new Set(STALE_RESERVED_NAMES.map((n) => n.toLowerCase()));
const FILE_EXTS = new Set(STALE_FILE_EXTS.map((n) => n.toLowerCase()));
/** Пометка «этот файл предлагалось создать»: такой путь не судится. */
const NEW_MARK_RE = /\bnew\b|(^|[^\p{L}])(новы[йе]|нова[яе]|новое)([^\p{L}]|$)|(^|[^\p{L}])нов\./iu;

/**
 * Маркеры намерения и отсутствия: находка говорит не «это есть и сломано», а
 * «этого нет / сделайте так». Названное в ней имя и не должно существовать.
 * Кириллица — со своими границами: `\b` в JS понимает только ASCII.
 */
const INTENT_MARKER_RES: readonly RegExp[] = [
  /нет\s+(функци|метод|хелпер|проверк|валидаци|обработчик|вызов)/iu,
  /отсутству/iu,
  /не\s+(реализован|определ[её]н|объявлен|существу)/iu,
  /несуществ/iu,
  /нереализ/iu,
  /добав(ить|ь)/iu,
  /созда(ть|й)/iu,
  /завести/iu,
  /ввести/iu,
  /вынести/iu,
  /нужн/iu,
  /следует/iu,
  /необходим/iu,
  /использ/iu,
  /замени/iu,
  /вместо/iu,
  /рекоменд/iu,
  /стоит/iu,
  /лучше/iu,
  /(^|[^\p{L}])без([^\p{L}]|$)/iu,
  /не\s+вызыва/iu,
  /не\s+провер/iu,
  /забыт/iu,
  /пропущ/iu,
  /\bnew\b/i,
  /\bcreate\b/i,
  /\badd\b/i,
  /\bmissing\b/i,
  /\bno\s+\w+\s+(function|helper)\b/i,
  /\bshould\b/i,
  /\buse\b/i,
  /\binstead\b/i,
  /\breplace\b/i,
  /\bconsider\b/i,
  /\bwithout\b/i,
  /\bnever\b/i,
  /\bnot\s+called\b/i,
  /\black(s|ing)?\b/i,
];

export type StaleMode = 'off' | 'dry';
export interface StaleConfig { cleanup: StaleMode; symbols: StaleMode }

/**
 * Режимы обоих правил. Режима записи НЕТ: `on`, пусто и опечатка — `dry`.
 * `EVO_STALE_CLEANUP=off` выключает и правило символа.
 */
export function readStaleConfig(env: Record<string, string | undefined>): StaleConfig {
  const isOff = (v: string | undefined) => (v ?? '').trim().toLowerCase() === 'off';
  const cleanup: StaleMode = isOff(env.EVO_STALE_CLEANUP) ? 'off' : 'dry';
  const symbols: StaleMode = cleanup === 'off' || isOff(env.EVO_STALE_SYMBOLS) ? 'off' : 'dry';
  return { cleanup, symbols };
}

export interface StaleManifest {
  ok: true;
  files: Set<string>;
  generatedAt: Date;
  commitSha: string | null;
  symbols: Record<string, string[]> | null;
  /** Имена всего репозитория, в нижнем регистре. */
  repoNames: Set<string>;
  /** basename → сколько раз встречается в `files`. */
  basenames: Map<string, number>;
  /** Хвосты имён миграций после `^[0-9]+_`. */
  migrationTails: Set<string>;
}
export type StaleManifestFailure =
  | 'no_manifest' | 'bad_manifest' | 'walk_failed' | 'too_small' | 'canary_missing' | 'no_generated_at';
export type StaleManifestResult = StaleManifest | { ok: false; reason: StaleManifestFailure };

function basenameOf(p: string): string {
  const i = p.lastIndexOf('/');
  return i === -1 ? p : p.slice(i + 1);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readSymbols(raw: Record<string, unknown>): Record<string, string[]> | null {
  if (raw.symbols_v !== 1 || !isRecord(raw.symbols)) return null;
  const out: Record<string, string[]> = {};
  for (const [file, list] of Object.entries(raw.symbols)) {
    if (!Array.isArray(list) || !list.every((n) => typeof n === 'string')) return null;
    out[file] = list as string[];
  }
  return out;
}

/** Разбор манифеста без файловой системы: тесты зовут его на объектах. */
export function parseStaleManifest(raw: unknown): StaleManifestResult {
  if (!isRecord(raw) || !Array.isArray(raw.files)) return { ok: false, reason: 'bad_manifest' };
  // Манифест без признака обхода — старый писатель, который глотал ошибку
  // чтения каталога. По нему упавший каталог выглядит пустым.
  if (raw.walk_ok !== true || raw.walk_errors !== 0) return { ok: false, reason: 'walk_failed' };
  const files = new Set(raw.files.filter((f): f is string => typeof f === 'string'));
  if (files.size < STALE_MIN_FILES) return { ok: false, reason: 'too_small' };
  if (!STALE_CANARY_FILES.every((c) => files.has(c))) return { ok: false, reason: 'canary_missing' };
  const generatedAt = typeof raw.generated_at === 'string' ? new Date(raw.generated_at) : null;
  if (!generatedAt || Number.isNaN(generatedAt.getTime())) return { ok: false, reason: 'no_generated_at' };

  const commitSha = typeof raw.commit_sha === 'string' && /^[0-9a-f]{7,40}$/.test(raw.commit_sha)
    ? raw.commit_sha : null;
  const symbols = readSymbols(raw);
  const repoNames = new Set<string>();
  if (symbols) for (const list of Object.values(symbols)) for (const n of list) repoNames.add(n.toLowerCase());
  const basenames = new Map<string, number>();
  const migrationTails = new Set<string>();
  for (const f of files) {
    const b = basenameOf(f);
    basenames.set(b, (basenames.get(b) ?? 0) + 1);
    if (f.startsWith('migrations/') && MIGRATION_PREFIX_RE.test(b)) migrationTails.add(b.replace(MIGRATION_PREFIX_RE, ''));
  }
  return { ok: true, files, generatedAt, commitSha, symbols, repoNames, basenames, migrationTails };
}

/** Только `repo-manifest.json`, без запасного обхода ФС: на проде дерева нет. */
export async function loadStaleManifest(root: string = process.cwd()): Promise<StaleManifestResult> {
  let text: string;
  try {
    text = await readFile(join(root, 'repo-manifest.json'), 'utf-8');
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (code === 'ENOENT') return { ok: false, reason: 'no_manifest' };
    logSwallowedFailure('evo-stale', 'чтение repo-manifest.json', err);
    return { ok: false, reason: 'bad_manifest' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    logSwallowedFailure('evo-stale', 'разбор repo-manifest.json', err);
    return { ok: false, reason: 'bad_manifest' };
  }
  return parseStaleManifest(raw);
}

/**
 * Путь находки, который можно судить, или `null`.
 *
 * Абсолютный путь и пометки «(новый)»/«new»/«(» проверяются по СЫРОЙ строке:
 * `normalizePath` срезает ведущий `/` и хвост `(...)`, и после него путь
 * файла, который предлагалось создать, выглядел бы решаемым и несуществующим.
 *
 * Сознательно не судятся пути с `(`, `..` и `/new/`: группы маршрутов
 * (`app/catalog/(list)/page.tsx`), catch-all `[...slug]` и страницы
 * `…/new/page.tsx`. Скан их не видит.
 */
export function normalizeFindingPath(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const bare = raw.trim().replace(/^`+|`+$/g, '').trim();
  if (bare.startsWith('/')) return null;
  if (raw.includes('(') || NEW_MARK_RE.test(raw)) return null;
  const p = normalizePath(raw);
  if (p === '' || p.includes('(') || p.includes('..') || /[*{\s`]/.test(p)) return null;
  if (!JUDGED_PREFIXES.some((pre) => p.startsWith(pre))) return null;
  if (!JUDGED_EXT_RE.test(p)) return null;
  return p;
}

export interface StaleRow {
  id: string;
  category: string;
  title: string;
  description: string | null;
  file_path: string | null;
  created_at: Date | string;
  github_issue_url?: string | null;
}

export type StaleVerdict =
  | { kind: 'keep' }
  | { kind: 'undecided'; why: string }
  | { kind: 'stale_file' }
  | { kind: 'stale_symbol'; cited: string[] };

/** Граница «слишком свежая находка»: generated_at минус запас на лаг деплоя. */
function freshCutoff(generatedAt: Date): Date {
  return new Date(generatedAt.getTime() - STALE_FRESH_HOURS * 3600_000);
}

function lastSegment(name: string): string {
  const parts = name.split('.');
  return parts[parts.length - 1] ?? name;
}

/**
 * Решение по одной строке. Это метка КАНДИДАТА для dry-счёта, не причина
 * закрытия: запись этим модулем не делается.
 */
export function judgeFinding(row: StaleRow, manifest: StaleManifest, cfg: StaleConfig): StaleVerdict {
  if (cfg.cleanup === 'off') return { kind: 'undecided', why: 'off' };
  // «Прод 500»: путь собран из адреса (`app${route}/route.ts`), сырой адрес
  // вроде /api/tours/123 даёт файл, которого не было никогда.
  if (row.title.startsWith('Прод 500:')) return { kind: 'undecided', why: 'prod_500' };
  if (row.github_issue_url) return { kind: 'undecided', why: 'github_issue' };
  const created = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  if (Number.isNaN(created.getTime())) return { kind: 'undecided', why: 'no_created_at' };
  if (created.getTime() < new Date(STALE_CREATED_AFTER).getTime()) return { kind: 'undecided', why: 'before_filter' };
  if (created.getTime() >= freshCutoff(manifest.generatedAt).getTime()) {
    return { kind: 'undecided', why: 'too_fresh' };
  }
  const path = normalizeFindingPath(row.file_path);
  if (path === null) return { kind: 'undecided', why: 'path' };

  if (!manifest.files.has(path)) {
    const base = basenameOf(path);
    if (SPECIAL_BASENAME_RE.test(base)) return { kind: 'undecided', why: 'special_name' };
    if (path.startsWith('migrations/') && MIGRATION_PREFIX_RE.test(base)
      && manifest.migrationTails.has(base.replace(MIGRATION_PREFIX_RE, ''))) {
      return { kind: 'undecided', why: 'migration_renumbered' };
    }
    // Тот же basename где-то ещё — перенос (или неоднозначность). Смену
    // basename это правило не ловит: она попадёт в кандидаты ниже.
    if ((manifest.basenames.get(base) ?? 0) > 0) return { kind: 'undecided', why: 'moved' };
    return { kind: 'stale_file' };
  }

  if (cfg.symbols === 'off' || !manifest.symbols || row.category === 'intel') return { kind: 'keep' };
  const fileNames = manifest.symbols[path];
  if (!fileNames) return { kind: 'keep' };
  // Совет (`suggestion`) не читается: он называет то, чего ещё нет.
  const text = `${row.title}\n${row.description ?? ''}`;
  const cited = citedCallSymbols(text);
  if (cited.length === 0) return { kind: 'undecided', why: 'nothing_cited' };
  for (const name of cited) {
    const seg = lastSegment(name);
    const low = seg.toLowerCase();
    if (seg.length < 3 || FILE_EXTS.has(low) || RESERVED.has(low)) return { kind: 'undecided', why: 'weak_name' };
  }
  if (INTENT_MARKER_RES.some((re) => re.test(text))) return { kind: 'undecided', why: 'intent' };
  const inFile = new Set(fileNames.map((n) => n.toLowerCase()));
  const present = cited.some((name) => {
    const low = lastSegment(name).toLowerCase();
    return inFile.has(low) || manifest.repoNames.has(low);
  });
  if (present) return { kind: 'keep' };
  return { kind: 'stale_symbol', cited };
}

export interface StaleSampleItem {
  id: string;
  file_path: string | null;
  reason: 'stale_file' | 'stale_symbol';
  cited?: string[];
  category: string;
  created_at: string;
}

export interface StaleDrySummary {
  mode: 'dry';
  symbols_mode: StaleMode;
  examined: number;
  stale_file: number;
  stale_symbol: number;
  undecided: number;
  kept: number;
  /** Всегда 0: в этом выкате скан ничего не пишет. */
  closed: 0;
  sample: StaleSampleItem[];
  commit_sha: string | null;
  skipped_reason: string | null;
}
export type StaleSummary = { mode: 'off' } | StaleDrySummary;

interface ScanRow extends StaleRow { created_at: Date | string }

function emptyDry(symbolsMode: StaleMode, skipped: string | null, commitSha: string | null = null): StaleDrySummary {
  return {
    mode: 'dry', symbols_mode: symbolsMode, examined: 0, stale_file: 0, stale_symbol: 0,
    undecided: 0, kept: 0, closed: 0, sample: [], commit_sha: commitSha, skipped_reason: skipped,
  };
}

function isoOf(v: Date | string): string {
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
}

/**
 * Скан очереди: считает кандидатов и ничего не пишет. Никогда не бросает:
 * отказ называется в логе и возвращается в `skipped_reason`.
 */
export async function scanStaleFindings(opts: {
  env?: Record<string, string | undefined>;
  root?: string;
} = {}): Promise<StaleSummary> {
  const cfg = readStaleConfig(opts.env ?? process.env);
  if (cfg.cleanup === 'off') return { mode: 'off' };
  try {
    const manifest = await loadStaleManifest(opts.root ?? process.cwd());
    if (!manifest.ok) {
      // Третий исход: не «всё устарело», а «судить не по чему».
      logSwallowedFailure('evo-stale', 'манифест сборки', Object.assign(new Error(`скан пропущен: ${manifest.reason}`), { code: manifest.reason }));
      return emptyDry(cfg.symbols, manifest.reason);
    }
    // SELECT только для классификации: строки читаются, не меняются.
    const { rows } = await pool.query<ScanRow>(
      `SELECT id, category, title, description, file_path, created_at, github_issue_url
       FROM evo_growth_issues
       WHERE status IN ('open', 'suggested')
         AND file_path IS NOT NULL
         AND github_issue_url IS NULL
         AND title NOT LIKE 'Прод 500:%'
         AND created_at >= $1::timestamptz
         AND created_at < $2::timestamptz
       ORDER BY
         CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
         created_at ASC
       LIMIT $3`,
      // Запас на лаг деплоя считается здесь же, из той же константы, что в
      // judgeFinding: два места с «24» разошлись бы при первой правке.
      [STALE_CREATED_AFTER, freshCutoff(manifest.generatedAt).toISOString(), STALE_SELECT_LIMIT],
    );
    // Символов нет (сбор упал или превысил порог) — правило символа молчит,
    // правило файла считает дальше.
    const summary = emptyDry(cfg.symbols, cfg.symbols === 'dry' && !manifest.symbols ? 'no_symbols' : null, manifest.commitSha);
    for (const row of rows) {
      summary.examined++;
      const v = judgeFinding(row, manifest, cfg);
      if (v.kind === 'keep') { summary.kept++; continue; }
      if (v.kind === 'undecided') { summary.undecided++; continue; }
      const item: StaleSampleItem = {
        id: row.id, file_path: row.file_path, reason: v.kind,
        category: row.category, created_at: isoOf(row.created_at),
      };
      if (v.kind === 'stale_file') summary.stale_file++;
      else { summary.stale_symbol++; item.cited = v.cited; }
      if (summary.sample.length < STALE_SAMPLE) summary.sample.push(item);
    }
    console.info(
      `[evo-stale] mode=dry examined=${summary.examined} stale_file=${summary.stale_file}`
      + ` stale_symbol=${summary.stale_symbol} closed=0 commit=${manifest.commitSha?.slice(0, 7) ?? 'unknown'}`
      + ` skipped=${summary.skipped_reason ?? '-'}`,
    );
    // Заголовки и тексты находок в лог не идут: только id, путь и причина.
    for (const s of summary.sample) {
      console.info(
        `[evo-stale] ${s.id} ${s.file_path ?? '-'} ${s.reason}${s.cited ? ` cited=${s.cited.join(',')}` : ''}`
        + ` ${s.category} ${s.created_at}`,
      );
    }
    return summary;
  } catch (err) {
    logSwallowedFailure('evo-stale', 'скан устаревших находок', err);
    return emptyDry(cfg.symbols, 'scan_failed');
  }
}
