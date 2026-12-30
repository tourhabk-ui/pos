/**
 * Growth Agent — сканирует здоровье проекта.
 * Находит: мёртвый код, дыры безопасности, tech debt, баги, UX-проблемы.
 * Записывает в evo_growth_issues для последующей эволюции.
 */

import { pool } from '@/lib/db-pool';
import { partnerReachCensus } from '@/lib/partners/reach';
import { isCredibleFinding, verifyAgainstSource, verifyEvidence } from '@/lib/agents/evo/finding-guard';
import { selectReviewTargets, loadLedger, recordReviewed } from '@/lib/agents/evo/coverage-ledger';
import { listRepoFiles, clientComponentPaths, getLastListSource, type RepoFilesSource } from '@/lib/agents/evo/repo-files';
import { detectMockPatterns } from '@/lib/agents/evo/mock-detector';
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { claimSignature, dropRejected } from '@/lib/agents/evo/claim-signature';
import { runStaticChecks } from '@/lib/agents/evo/static-checks';
import { locateFailure } from '@/lib/agents/evo/failure-taxonomy';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadSchemaModel } from '@/lib/agents/evo/schema-model';
import { scanSourceAgainstSchema, schemaMismatchToIssue } from '@/lib/agents/evo/schema-lens';
import { findOrphanHubPages, findPostWithoutClientUsage, findUnattributedAffiliateLinks, hubLayoutPaths, navModulePaths } from '@/lib/agents/evo/structural-scan';
import { paymentAvailability } from '@/lib/payments/availability';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { scanKuzmichStall } from '@/lib/agents/evo/kuzmich-stall-lens';
import { CONNECTION_ABORT_SQL } from '@/lib/server-errors/connection-abort';
import { OPERATOR_CHANNEL_HOWTO } from '@/lib/partners/channel-howto';

export interface GrowthIssue {
  // 'compliance' — требования закона (маркировка рекламы, 152-ФЗ): не баг и не
  // долг, а внешняя обязанность, у которой своя цена ошибки.
  // 'funnel' — сломанное звено воронки (визиты → тур → бронь → оплата):
  // не про код, а про то, доходит ли до денег хоть кто-то.
  category: 'dead_code' | 'security' | 'performance' | 'bug' | 'tech_debt' | 'ux' | 'compliance' | 'funnel';
  severity: 'critical' | 'high' | 'medium' | 'low';
  file_path?: string;
  line_number?: number;
  title: string;
  description: string;
  suggestion: string;
  /**
   * Кто породил находку: реальная модель-решатель или 'deterministic'
   * (static-checks/мок-детектор). Нужна, чтобы считать точность ПО МОДЕЛЯМ —
   * без этого гипотеза «врут слабые фоллбэк-модели» непроверяема (waterfall
   * молча съезжает с флагмана на DeepSeek/Qwen).
   */
  model?: string;
  /**
   * Начальный статус в трекере. По умолчанию 'open' (модельные находки идут
   * через триаж Evolution Loop). 'suggested' — для детерминированных находок
   * с готовым suggestion (воронка): триаж модели им не нужен, а issue-reporter
   * выносит наружу только 'suggested' — иначе находка не дойдёт до Issues.
   */
  status?: 'open' | 'suggested';
  /**
   * Когда событие видели последним (ISO). Есть только у находок о событиях
   * прода (`scanProdErrors`): у них «повторилось после починки» — новый факт,
   * а не дубль. Принятая находка, закрытая раньше этого момента, повтор не
   * глушит (см. persistGrowthIssues).
   */
  last_seen_at?: string;
}

/**
 * Наблюдаемость прочёса: без неё ответ скана — чёрный ящик, где «0 проблем»
 * неотличимо от «не прочитал ни одного файла». На проде (standalone без
 * исходников) это отличие критично: source='none' → GitHub недостижим из РФ и
 * весь sweep пуст, а не «всё чисто».
 */
export interface ScanCoverage {
  /** Откуда взят перечень файлов: disk | github | none. */
  source: RepoFilesSource;
  /** Сколько ревьюибельных .ts-файлов вообще перечислено. */
  files_listed: number;
  /** Сколько файлов реально прочитано и отдано аудитору (тело получено). */
  files_reviewed: number;
  /** Сколько клиент-компонентов прочёсано мок-детектором. */
  mock_files_scanned: number;
}

/**
 * Замкнутое множество типов прочёса (находка E-2 аудита 30.08).
 *
 * До этого `scanType` был просто `string`: роут брал его из query как есть, а
 * здесь он сравнивался со строками. Опечатка (`?type=securty`) не совпадала ни
 * с одной веткой — прогон шёл по пустому списку, писал в `evo_growth_scans`
 * `status='complete', issues_found=0` и возвращал `success: true`. Воркфлоу
 * печатал «Evo Scan OK». Ноль при нулевом входе, выданный за успех, — ровно то,
 * что запрещает последняя строка §4.0.
 *
 * Множество ещё и разводит два разошедшихся списка: шапка миграции 151
 * объявляет `full, code, db, security`, а код знал `full, code, security,
 * performance`. `db` не был реализован никогда, `performance` не был
 * документирован. Здесь — один источник.
 */
export const EVO_SCAN_TYPES = ['full', 'code', 'security', 'performance'] as const;
export type EvoScanType = (typeof EVO_SCAN_TYPES)[number];

export function isEvoScanType(value: string): value is EvoScanType {
  return (EVO_SCAN_TYPES as readonly string[]).includes(value);
}

/**
 * Исход одного объектива прочёса.
 *
 * `ok` — объектив отработал (находки могли быть, могли не быть — это честный
 * ноль). `failed` — объектив упал, и его молчание ничего не значит. Третье
 * состояние — `not_implemented`: объектива нет вовсе, и «0 находок» от него
 * означает «никто не смотрел».
 */
export type LensStatus = 'ok' | 'failed' | 'not_implemented';

export interface LensOutcome {
  name: string;
  status: LensStatus;
  /** Почему не сработал. Пусто только у `ok`. */
  reason?: string;
}

export interface GrowthScanResult {
  issues: GrowthIssue[];
  /** Сколько из найденных проблем НОВЫЕ (впервые записаны в БД этим сканом). */
  new_issues: number;
  scan_id: string;
  duration_ms: number;
  /** Что скан реально прочитал (диагностика глубины прочёса). */
  coverage: ScanCoverage;
  /**
   * Перепись объективов прогона (находка E-3 аудита 30.08).
   *
   * Аудит записал E-3 как одиночный дефект `scanSecurity` (функция состояла из
   * комментария и `return issues` с пустым списком). При разборе выяснилось, что
   * дефект не одиночный: хелпер `lens()` ловил отказ объектива, писал
   * `console.error` и возвращал ПУСТОЙ список находок — то есть шесть объективов
   * при падении были неотличимы от чистых. Плюс глухой `catch {}` в
   * `scanPerformance` превращал поломку запроса в «индексов не нужно».
   *
   * Итого «0 проблем» означало одно из трёх: чисто, ослепло, не реализовано.
   * Перепись разделяет их — та же правка, что W-2 сделала в Watchdog, только
   * внутри эволюции.
   */
  lenses: LensOutcome[];
  /**
   * Какая модель считала этот прогон. Waterfall молча съезжает с флагмана на
   * DeepSeek/Qwen, когда нет ключа или релея, и снаружи это неотличимо: скан
   * зелёный, находки есть. Поле делает понижение видимым в ответе крона —
   * не надо лезть в БД, чтобы узнать, кто думал.
   */
  decision_model?: string | null;
  /** Причина немоты/кривого ответа решателя — null при здоровом прогоне. */
  decision_error?: string | null;
  /**
   * Ступени waterfall до выбранной модели (пакет D, 08.08). По ним алерт
   * отличает «флагман-релей не настроен» (штатный DeepSeek — не тревога)
   * от «настроен, но молчит» (понижение — тревога с причиной).
   */
  decision_provenance?: string[] | null;
}

// ── Code-level scans ─────────────────────────────────────────────────────

/**
 * AI false-positive exclusions — файлы которые Gemini помечает ложно.
 * Все проверены вручную: секреты через env, SQL параметризованы.
 */
const AI_EXCLUDED_FILES = new Set([
  'lib/payments/tochka.ts',           // все секреты через process.env
  'lib/bookings/booking.service.ts',  // все SQL параметризованы ($1, $2...)
]);

/**
 * Security issues которые приняты осознанно — не баг, а архитектурное решение.
 * Evo не должен их репортить каждый скан.
 *
 * Пусто с 07.11: единственная запись — `app/api/webhook/route.ts` (выкат по
 * вебхуку GitHub через exec) — удалена вместе с роутом. Выкат давно идёт
 * через deploy.yml, а роут, которого нет в реестре публичных API, Edge
 * закрывал на входе (аудит 15.10, P1-26).
 */
const ACCEPTED_RISKS = new Set<string>([]);

/**
 * Подтверждённые мёртвые модули (0 импортов). Список — ручной, поэтому
 * каждая запись обязана существовать в репо: тест evo-scan-honesty
 * проверяет existsSync по каждому пути. Прод исполняет standalone-бандл
 * без исходников, так что проверить existsSync в рантайме нельзя —
 * актуальность держится на этом тесте.
 *
 * История: аудит 2026-04-24 нашёл 13 модулей; к июлю 2026 десять удалены,
 * а experiment-tracker (wilsonInterval в eval), context-hub и
 * observation-logger (platform-agent) снова используются. Список пуст —
 * новые записи добавлять только после ручной проверки «grep = 0 импортов».
 */
export const DEAD_MODULES: string[] = [];

async function scanDeadCode(): Promise<GrowthIssue[]> {
  return DEAD_MODULES.map(f => ({
    category: 'dead_code' as const,
    severity: 'low' as const,
    file_path: f,
    title: `Мёртвый модуль: ${f.split('/').pop()}`,
    description: `${f} — 0 импортов, не используется.`,
    suggestion: 'Удалить файл или подключить к рабочему процессу.',
  }));
}

/**
 * Объектива безопасности НЕТ (находка E-3 аудита 30.08).
 *
 * Здесь стояла `scanSecurity()`, тело которой состояло из двух комментариев и
 * `return issues` с пустым списком. Она не «ничего не находила» — она не могла
 * найти ничего по построению, и при этом `?type=security` отвечал
 * `status: 'complete', issues_found: 0, success: true`.
 *
 * Функция снята, а не оставлена «на будущее»: заглушка, возвращающая пустоту,
 * неотличима от работающего объектива, и это худший из возможных видов. Тип
 * прочёса `security` остался допустимым, но объектив под ним объявлен
 * `not_implemented` в переписи — «никто не смотрел» сказано вслух.
 *
 * Настоящие проверки безопасности у платформы есть, просто живут не здесь:
 * `lib/agents/compliance/` (D1 pii-flow-scanner, D2 provider-registry) гоняются
 * в CI и блокируют мерж, а CodeQL — на каждом PR. Заводить третье место —
 * решение владельца, не побочный эффект правки честности.
 */
const SECURITY_LENS_ABSENT =
  'объектива нет: прежняя scanSecurity возвращала пустой список по построению. ' +
  'Проверки безопасности живут в CI (lib/agents/compliance, CodeQL), не в этом прочёсе.';

/**
 * Известный tech debt. Как и DEAD_MODULES — ручной список, каждая запись
 * обязана указывать на существующий файл (тест evo-scan-honesty).
 * run-089/run-115 удалены из репо — записи сняты, фантомы в БД закрывает
 * миграция 743.
 */
export const TECH_DEBT_FILES: Array<Pick<GrowthIssue, 'file_path' | 'title' | 'description' | 'suggestion'>> = [];

async function scanTechDebt(): Promise<GrowthIssue[]> {
  return TECH_DEBT_FILES.map(t => ({
    category: 'tech_debt' as const,
    severity: 'medium' as const,
    ...t,
  }));
}

async function scanPerformance(): Promise<GrowthIssue[]> {
  const issues: GrowthIssue[] = [];

  // Отказ запроса НЕ глушится (§4.0). Здесь стоял пустой перехват с пояснением
  // «DB might not have the tables yet» — и любая поломка запроса приходила как
  // «индексов не нужно». Теперь исключение уходит наверх, где `lens()` назовёт
  // объектив и причину в переписи прогона.
  {
    const { rows } = await pool.query<{ table_name: string; column_name: string }>(`
      SELECT c.table_name, c.column_name
      FROM information_schema.columns c
      WHERE c.table_name IN ('operator_bookings', 'agent_memory', 'ai_actions_log')
        AND c.column_name IN ('created_at', 'booking_status', 'agent_id')
        AND NOT EXISTS (
          SELECT 1 FROM pg_indexes
          WHERE tablename = c.table_name
            AND indexdef LIKE '%' || c.column_name || '%'
        )
      LIMIT 10
    `);

    for (const r of rows) {
      issues.push({
        category: 'performance',
        severity: 'medium',
        file_path: 'migrations/',
        title: `Нет индекса: ${r.table_name}.${r.column_name}`,
        description: `Колонка ${r.column_name} в ${r.table_name} часто фильтруется но без индекса.`,
        suggestion: `Добавить CREATE INDEX idx_${r.table_name}_${r.column_name} ON ${r.table_name}(${r.column_name}).`,
      });
    }
  }

  return issues;
}

// ── AI analysis of code quality ────────────────────────────────────────────

// Ответы модели без содержимого/с отговорками — не проблемы, в БД не пишем.
// 12.07: в evo_growth_issues лежали «Файл не предоставлен для анализа» и
// выдуманные строки кода — модель получала только ИМЕНА файлов.
const AI_REVIEW_GARBAGE = /не предоставлен|невозможно подтвердить|пропускаю|нет информации о файле|file not provided/i;

// На один файл не копим парафразы одной и той же претензии
const MAX_OPEN_ISSUES_PER_FILE = 2;

export const MAX_FILE_CHARS = 24_000;

/**
 * Экспортирована для scripts/evo-review.ts (Эволюция: AI-вызов с раннера
 * GitHub, §8) — раннер читает файлы из СВОЕГО checkout напрямую, но клэмп
 * обязан быть тем же самым, что у прод-фоллбэка: иначе промпт с раннера и
 * промпт, который построил бы прод, разойдутся по длине контента файла.
 */
export function clampForReview(text: string): string {
  return text.length > MAX_FILE_CHARS
    ? text.slice(0, MAX_FILE_CHARS) + '\n// ... (обрезано для ревью)'
    : text;
}

/**
 * Барьер в точке чтения (CodeQL 143: file data → исходящий запрос к LLM).
 *
 * Пути на ревью приходят из ОТВЕТОВ GitHub API (список коммитов, дерево
 * репозитория) — то есть из внешних данных. Строковый isReviewableSourcePath
 * их не сдерживает: `lib/../../x.ts` начинается с `lib/` и кончается `.ts`,
 * фильтр пройден — а path.join выходит ЗА корень репозитория. Тогда в
 * зарубежный LLM уехал бы файл, который мы читать не собирались. Практическую
 * эксплуатацию сдерживало лишь то, что git запрещает `..` в путях дерева, —
 * то есть чужая гарантия, а не наша. Сегодня это уже четвёртый случай «фильтр
 * есть, но не в точке использования».
 *
 * Правила барьера:
 *  1) ни одного сегмента `.`/`..` и никаких абсолютных путей и обратных
 *     слэшей — это закрывает И чтение с диска, И URL-фоллбэк на raw
 *     (там `..` схлопывает нормализация URL, выводя за пределы репозитория);
 *  2) резолв обязан остаться внутри process.cwd() — страховка от того, чего
 *     правило 1 не предусмотрело;
 *  3) сам isReviewableSourcePath — теперь ЗДЕСЬ, а не только при составлении
 *     списка: точка чтения не доверяет вызывающему.
 */
export function containedReviewPath(
  relPath: string,
  root: string,
  path: typeof import('path'),
  /**
   * Правило допуска ДЛЯ ЭТОГО потребителя.
   *
   * Барьер соединял два разных вопроса: «безопасно ли читать этот путь» и
   * «этому ли потребителю положен этот файл». Из-за слияния мок-сканер, чьи
   * цели — только `.tsx`, ходил читать через правило AI-ревью, где первой
   * строкой стоит `if (!p.endsWith('.ts')) return false`. Он не находил
   * ничего и не мог найти по построению (находка аудита 08.09).
   *
   * Правило остаётся В ТОЧКЕ ЧТЕНИЯ — «не доверять вызывающему» никуда не
   * девается, — но какое именно правило, называет вызывающий.
   */
  allow: (p: string) => boolean = isReviewableSourcePath,
): string | null {
  if (!allow(relPath)) return null;
  if (relPath.includes('\\') || path.isAbsolute(relPath)) return null;
  const segments = relPath.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const full = path.resolve(root, relPath);
  if (full !== path.join(root, relPath) || !full.startsWith(root + path.sep)) return null;
  return full;
}

// Прод — standalone-образ без исходников .ts, поэтому диск -> фоллбэк на
// GitHub raw (репо публичный). Без содержимого файл не ревьюится вовсе.
async function readFileForReview(
  relPath: string,
  allow: (p: string) => boolean = isReviewableSourcePath,
): Promise<string | null> {
  const [fs, path] = await Promise.all([import('fs'), import('path')]);
  const full = containedReviewPath(relPath, process.cwd(), path, allow);
  if (!full) return null;

  try {
    if (fs.existsSync(full)) return clampForReview(fs.readFileSync(full, 'utf8'));
  } catch { /* фоллбэк ниже */ }

  try {
    const res = await githubFetch(
      // relPath здесь уже прошёл барьер выше: сегментов `..` нет, за пределы
      // репозитория URL-нормализацией не выйти.
      `https://raw.githubusercontent.com/tourhabk-ui/pos/main/${relPath}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) return null;
    return clampForReview(await res.text());
  } catch {
    return null;
  }
}

// Ядро — ревьюим всегда: самые чувствительные пути (создание брони + мозг
// Кузьмича), даже если давно не менялись.
const CORE_REVIEW_FILES = [
  'app/api/hub/bookings/create/route.ts',
  'lib/kuzmich/core.ts',
  // excluded: lib/payments/tochka.ts (env vars, verified)
  // excluded: lib/bookings/booking.service.ts (parameterized SQL, verified)
];

// Сильный аудитор (Claude Opus 4.8) тянет больше файлов за прогон; прогон
// off-peak, поэтому шире окно = быстрее прочёс всей платформы. Было 4 → 8 → 20.
// Цена: все тела идут ОДНИМ промптом (каждое ≤24k симв.), 20×24k ≈ 120k токенов —
// держим модель с большим контекстом; кап находок в промпте остаётся 5.
const MAX_REVIEW_FILES = 20;
const REVIEW_REPO_SLUG = 'tourhabk-ui/pos';

/**
 * Путь стоит ревью: исходник с логикой (app/api или lib), не тест/декларация,
 * не в списках исключений/принятых рисков. Экспортируется для guard-теста.
 */
export function isReviewableSourcePath(p: string): boolean {
  if (!p.endsWith('.ts')) return false;
  if (p.endsWith('.d.ts') || p.includes('.test.') || p.includes('__tests__')) return false;
  if (!(p.startsWith('app/api/') || p.startsWith('lib/'))) return false;
  if (AI_EXCLUDED_FILES.has(p) || ACCEPTED_RISKS.has(p)) return false;
  return true;
}

/**
 * Что вправе читать МОК-СКАНЕР: клиентские компоненты.
 *
 * Отдельное правило, а не расширение предыдущего, и это существенно.
 * `isReviewableSourcePath` кормит ещё и список файлов для AI-ревью (строки
 * 418 и 455) — расширь его до `.tsx`, и в платный проход разом уедут все
 * клиентские компоненты. Задача была починить сканер, а не втрое увеличить
 * счёт за ревью.
 *
 * Набор совпадает с целями `clientComponentPaths`: `.tsx` под `app/` и
 * `components/`, без тестов. Исключения ревью соблюдаются и здесь.
 */
export function isScannableClientPath(p: string): boolean {
  if (!p.endsWith('.tsx')) return false;
  if (p.includes('.test.') || p.includes('__tests__')) return false;
  if (!(p.startsWith('app/') || p.startsWith('components/'))) return false;
  if (AI_EXCLUDED_FILES.has(p) || ACCEPTED_RISKS.has(p)) return false;
  return true;
}

/** Union ядра и недавно изменённых: дедуп, ядро первым, обрезка до max. */
export function pickReviewFiles(core: string[], recent: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of [...core, ...recent]) {
    if (seen.has(f)) continue;
    seen.add(f);
    out.push(f);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Недавно изменённые исходники через GitHub compare API. Сервер (РФ/Timeweb)
 * достаёт raw.githubusercontent — та же инфраструктура, что api.github.com.
 * Без токена лимит 60 req/hr, а скан раз в 6ч — с запасом. Ошибка/пусто → [],
 * тогда ревьюим только ядро (прежнее поведение). Раньше сканер видел 2
 * зашитых файла из 600+ — весь новый код (safety-ingest, MAX, planner…) не
 * попадал под ревью вообще (EVO-4).
 */
async function recentlyChangedSourceFiles(windowCommits = 12): Promise<string[]> {
  try {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'kamchatour-evo' };
    const listRes = await githubFetch(
      `https://api.github.com/repos/${REVIEW_REPO_SLUG}/commits?per_page=${windowCommits}&sha=main`,
      { headers, signal: AbortSignal.timeout(10_000) },
    );
    if (!listRes.ok) return [];
    const commits = await listRes.json() as Array<{ sha: string }>;
    if (!Array.isArray(commits) || commits.length < 2) return [];
    const base = commits[commits.length - 1].sha;
    const head = commits[0].sha;
    const cmpRes = await githubFetch(
      `https://api.github.com/repos/${REVIEW_REPO_SLUG}/compare/${base}...${head}`,
      { headers, signal: AbortSignal.timeout(10_000) },
    );
    if (!cmpRes.ok) return [];
    const cmp = await cmpRes.json() as { files?: Array<{ filename: string; status: string }> };
    const files = (cmp.files ?? [])
      .filter(f => f.status !== 'removed')
      .map(f => f.filename)
      .filter(isReviewableSourcePath);
    return Array.from(new Set(files));
  } catch {
    return [];
  }
}

/**
 * Список файлов на ревью + откуда взят перечень кода (леджер покрытия —
 * систематический прочёс всей платформы, а не 2 ядровых файла).
 *
 * Экспортирована отдельно от построения промпта и от самого AI-вызова:
 * выбор файлов читает `pool` (леджер покрытия), а `pool` недостижим с
 * раннера GitHub (`lib/db-pool.ts` резолвит хост во внутренний IP Timeweb) —
 * поэтому выбор ОБЯЗАН остаться на проде (`GET /api/cron/evo-review-job`),
 * а сам AI-вызов теперь уезжает на раннер (scripts/evo-review.ts, §8:
 * гео-блок Cloudflare раннера не касается, он не в РФ).
 */
export async function computeReviewFileList(): Promise<{ reviewFiles: string[]; source: RepoFilesSource; listed: number }> {
  const recent = await recentlyChangedSourceFiles();
  const allFiles = await listRepoFiles();
  const source = getLastListSource();
  const candidates = allFiles.filter(isReviewableSourcePath);
  let reviewFiles: string[];
  if (candidates.length > 0) {
    const ledger = await loadLedger(pool).catch(() => []);
    reviewFiles = selectReviewTargets({
      candidates,
      ledger,
      recentChanged: [...CORE_REVIEW_FILES, ...recent].filter((f) => candidates.includes(f)),
      now: Date.now(),
      max: MAX_REVIEW_FILES,
    });
  } else {
    reviewFiles = pickReviewFiles(CORE_REVIEW_FILES, recent, MAX_REVIEW_FILES);
  }
  return { reviewFiles, source, listed: candidates.length };
}

/** Системный промпт ревью — один текст для прод-фоллбэка и раннера, без расхождений. */
export const REVIEW_SYSTEM_PROMPT = `Ты ведущий аудитор безопасности и качества кода платформы TourHab — туризм Камчатки, главная цель — безопасность туристов (карта, SOS, маршруты работают офлайн).
Стек: Next.js 15 App Router, TypeScript strict, PostgreSQL (прямой параметризованный SQL через pg), свой JWT.

ЖЁСТКИЕ ПРАВИЛА (нарушение = находка будет отброшена детерминированным стражем):
1. В проекте НЕТ Prisma, НЕТ ORM, НЕТ NextAuth/getServerSession. Аутентификация — verifyToken/extractToken/requireAuth/requireAdmin/requireRole. Транзакции/блокировки — сырой SQL (BEGIN, SELECT ... FOR UPDATE). НИКОГДА не предлагай Prisma-транзакции, getServerSession и прочий чужой стек — это провал аудита.
2. Прежде чем писать «отсутствует X» (try/catch, проверка auth, блокировка), НАЙДИ X в приведённом коде. Если в файле есть try{ }/catch, verifyToken/requireAuth, FOR UPDATE — этого X НЕ не хватает, находки нет.
3. Каждая находка ОБЯЗАНА ссылаться на конкретную строку показанного кода (поле line). Не видишь строки — не выдумывай находку. Если файл чист — верни пустой массив [].
4. Не заводи несколько парафраз одной претензии по одному файлу.

Ищи проблемы ТОЛЬКО этих типов, в порядке приоритета:
1. SQL-инъекции: конкатенация строк вместо $1,$2 — critical
2. Дыры авторизации: защищённый route без requireAuth/requireAdmin/requireRole — critical
3. Утечки ресурсов: pool.connect() без release() в finally — high
4. Race conditions: чтение-модификация-запись БД без транзакции (особенно брони, tour_availability) — high
5. Внешний вызов (AI, БД, payments, telegram) без try/catch — medium
6. Нарушения конвенций: import default pool вместо import { pool }; обращение к устаревшим bookings/tours вместо operator_bookings/operator_tours; отладочный console-вывод в проде; прямой callDeepSeek вместо callAIWaterfall — medium

severity: critical = утечка данных/обход auth/инъекция/поломка платежей или SOS; high = потеря данных/падение под нагрузкой; medium = деградация/нарушение конвенций; low = косметика.

Отвечай СТРОГО JSON-массивом без markdown:
[{"file":"path","line":123,"title":"≤8 слов","description":"что сломано и при каком сценарии","severity":"critical|high|medium|low","evidence":"дословная строка кода из файла, на которой держится претензия","suggestion":"какую конструкцию заменить и на что"}]
Поле evidence обязательно и копируется ИЗ ФАЙЛА символ в символ. Находка, чью улику в файле не найти, отбрасывается целиком — пересказ своими словами не годится.
Максимум 5 проблем. Только реально подтверждаемые — если файл чист, не выдумывай. Без слов "возможно/рекомендуется в целом" — только факт и следствие.

Исключённые файлы (проверены вручную, НЕ репорти):
- lib/payments/tochka.ts — все секреты через process.env
- lib/bookings/booking.service.ts — все SQL параметризованы ($1, $2)`;

/** Пользовательское сообщение ревью — та же функция для прод-фоллбэка и раннера. */
export function buildReviewUserMessage(fileBlocks: string[], learnedBlock: string): string {
  return `Проверь файлы на проблемы из системного промпта (инъекции, auth, утечки ресурсов, race conditions, отсутствие try/catch, нарушения конвенций проекта). Содержимое файлов ниже — ссылайся только на код, который реально видишь, с точными строками.${learnedBlock}\n\n${fileBlocks.join('\n\n')}`;
}

/** Собирает детерминированные объективы (не гадают) по уже прочитанным телам файлов. */
export function buildStaticIssuesForFiles(fileContents: Map<string, string>): GrowthIssue[] {
  const staticIssues: GrowthIssue[] = [];
  for (const [p, body] of fileContents) {
    for (const it of runStaticChecks(p, body)) staticIssues.push({ ...it, model: 'deterministic' });
  }
  return staticIssues;
}

export interface RawReviewFinding {
  file: string;
  title: string;
  description: string;
  severity: string;
  suggestion: string;
  /** Дословная строка из файла. Нет её или нет в файле — находка не идёт дальше. */
  evidence?: string;
}

/** Снимает markdown-ограждение и парсит JSON-ответ решателя. Бросает при кривом ответе. */
export function parseAiReviewJson(result: string): RawReviewFinding[] {
  const jsonStr = result.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
  return JSON.parse(jsonStr) as RawReviewFinding[];
}

/**
 * Фильтр + маппинг сырых претензий модели в GrowthIssue. Общая для
 * прод-фоллбэка (aiCodeReview) и раннера (scripts/evo-review.ts) — страж
 * должен применяться ОДИНАКОВО независимо от того, кто позвал модель.
 */
export function filterAndMapReviewFindings(
  parsed: RawReviewFinding[],
  fileContents: Map<string, string>,
  decisionModel: string | null,
): GrowthIssue[] {
  // Filter out excluded files (AI may still mention them) + мусор-ответы +
  // недостоверные находки (страж: клеймят санкционированный callAIFast/
  // console.error нарушением, или «X вместо X» — см. finding-guard).
  const filtered = parsed.filter(p =>
    // Находка обязана указывать на файл, ТЕЛО которого модель реально видела.
    //
    // Раньше этой строки не было, и цепочка выглядела так: тело не
    // прочиталось → файла нет в fileContents → verifyAgainstSource получал
    // undefined и ПРОПУСКАЛ находку (if (!source) return null). Страж
    // отключался ровно тогда, когда модель галлюцинирует сильнее всего — по
    // одному имени файла. Итог 25.07.2026: десять critical-issues (#767-776)
    // с четырьмя РАЗНЫМИ выдуманными «кодами» на одной строке и инъекцией,
    // «найденной» в корректном параметризованном запросе. Все закрыты
    // вручную после сверки с реальным кодом.
    fileContents.has(p.file) &&
    !AI_EXCLUDED_FILES.has(p.file) &&
    !ACCEPTED_RISKS.has(p.file) &&
    !AI_REVIEW_GARBAGE.test(`${p.title} ${p.description}`) &&
    isCredibleFinding({ title: p.title, description: p.description, suggestion: p.suggestion }) &&
    // Верификационный проход: «отсутствует try/catch/auth/блокировка», когда
    // в теле файла они ЕСТЬ — ложь (кейс booking-роута). Сверяем с исходником.
    verifyAgainstSource(
      { title: p.title, description: p.description, suggestion: p.suggestion },
      fileContents.get(p.file),
    ) === null &&
    // Общее сито (08.09): находка обязана предъявить дословный кусок кода, и
    // он обязан найтись в файле. Проверки выше перечисляют ИЗВЕСТНЫЕ врания и
    // растут по одному случаю за инцидент; это закрывает весь класс
    // «процитировал то, чего нет» — в том числе враньё, которого мы ещё не
    // видели. Отсутствие цитаты — не приговор находке, но и не пропуск в
    // GitHub Issues: человек пойдёт читать код, которого нет.
    verifyEvidence(
      { title: p.title, description: p.description, suggestion: p.suggestion, evidence: p.evidence },
      fileContents.get(p.file),
    ) === null,
  );

  return filtered.map(p => ({
    category: 'bug' as const,
    severity: (p.severity as GrowthIssue['severity']) || 'medium',
    file_path: p.file,
    title: p.title,
    description: p.description,
    suggestion: p.suggestion,
    // Кто это сказал — флагман или фоллбэк. Без штампа гипотезу о слабых
    // моделях проверить нечем.
    model: decisionModel ?? undefined,
  }));
}

// Прод-фоллбэк aiCodeReview() удалён 09.09 — он был мёртв.
//
// Его докстрока обещала два пути: ручной триггер `type=review` и smoke-
// проверку, что прод зовёт модель сам, без раннера. Первого пути нет:
// EVO_SCAN_TYPES — ['full','code','security','performance'], и роут отвечает
// на `review` кодом 400. Второго тоже: функцию не звал никто, ни одной
// ссылки во всём репозитории. То есть обещанная страховка «прод-путь жив
// сам по себе» не выполнялась ни разу с переезда AI-ревью на раннер (§8),
// а комментарий про неё три недели читался как факт.
//
// Возвращать её как smoke-проверку смысла нет: прод в РФ упирается в
// гео-блок Cloudflare по пути к флагману — ровно поэтому вызов и уехал на
// раннер. Проба ответила бы «не дошли» при каждом запуске.
//
// Живой путь: computeReviewFileList (прод отдаёт файлы) → scripts/evo-review.ts
// (раннер зовёт модель) → POST /api/cron/evo-findings (прод принимает).
// parseAiReviewJson и filterAndMapReviewFindings остаются — их зовёт раннер.

/**
 * Мок-детектор: детерминированный прочёс клиент-компонентов на фейк-витрины
 * (мок-данные, кнопки-пустышки). Ротация покрытия по тому же леджеру — за
 * несколько прогонов обходит все экраны. Не тратит LLM.
 */
// Каждый файл — GitHub-raw запрос; держим сумму (review + mock + tree) под
// лимитом api.github.com. review 20 + mock 20 + дерево/коммиты/сравнение ≈ 43
// запроса/прогон: без токена (60/час) хватает на ~1 прогон, при частых ручных
// запусках задать GITHUB_API_TOKEN (5000/час, см. github-fetch.ts). Мок-детектор
// детерминированный (без LLM) — рост окна тут дёшев. Ротация по леджеру.
const MAX_MOCK_FILES = 20;

/**
 * Прод-ошибки в петлю эволюции (Эволюция 3.0, п.1, владелец: «действуй»).
 *
 * instrumentation.onRequestError пишет каждую серверную ошибку в
 * ai_actions_log (action_type='server_error', с per-route троттлингом).
 * Объектив агрегирует их за сутки и рождает детерминированные находки.
 * Заголовок СТАБИЛЕН (без счётчиков): дедуп находок идёт по file_path+title,
 * и «Прод 500: /api/x (17 за сутки)» плодил бы новую находку каждый день.
 *
 * Обрыв соединения (посетитель ушёл посреди ответа, стек целиком во
 * внутренностях Node.js) находкой не становится: страница не падала, чинить
 * нечего (слово владельца 19.11 «1», `lib/server-errors/connection-abort.ts`).
 */
export function prodRouteToFile(route: string): string | undefined {
  if (!route.startsWith('/api/')) return undefined;
  return `app${route}/route.ts`;
}

/** «28.12.2026 09:08 UTC» из ISO-времени журнала; нет времени — так и сказано. */
export function prodErrorTimeWords(iso: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]} UTC` : 'время не записано';
}

export async function scanProdErrors(): Promise<GrowthIssue[]> {
  const { rows } = await pool.query<{ route: string | null; n: number; last_message: string | null; methods: string | null; last_at: string | null }>(
    `SELECT metadata->>'route' AS route,
            COUNT(*)::int AS n,
            (ARRAY_AGG(metadata->>'message' ORDER BY created_at DESC))[1] AS last_message,
            STRING_AGG(DISTINCT metadata->>'method', '/') AS methods,
            to_char(MAX(created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_at
     FROM ai_actions_log
     WHERE action_type = 'server_error' AND created_at > NOW() - INTERVAL '25 hours'
       AND NOT ${CONNECTION_ABORT_SQL}
     GROUP BY 1 ORDER BY n DESC LIMIT 20`,
  );
  return rows
    .filter((r): r is typeof r & { route: string } => Boolean(r.route))
    .map((r) => ({
      category: 'bug' as const,
      severity: r.n >= 10 ? ('high' as const) : ('medium' as const),
      file_path: prodRouteToFile(r.route),
      title: `Прод 500: ${r.route}`,
      description:
        // Время — в тексте: находка живёт в отчёте неделями, и «за сутки» без
        // даты читалось как «сегодня» (30.12 ошибка от 28.12 сошла за свежую).
        `За сутки до проверки серверных ошибок на ${r.route}${r.methods ? ` (${r.methods})` : ''}: ${r.n}. ` +
        `Последняя — ${prodErrorTimeWords(r.last_at)}: ${(r.last_message ?? 'сообщение не записано').slice(0, 200)}. ` +
        `Источник — журнал onRequestError (прод-факт, не чтение кода).`,
      suggestion: 'Воспроизвести по сообщению и починить причину; глушить catch-ем нельзя.',
      model: 'deterministic',
      ...(r.last_at ? { last_seen_at: r.last_at } : {}),
    }));
}

/**
 * Воронка в петле эволюции (Эволюция 3.0, п.5, владелец 08.08: «действуй»;
 * контекст решения — «у нас 2 партнёра с 2 локациями и ни одного
 * пользователя»). Код сторожат другие объективы; этот сторожит ДЕНЬГИ:
 * доходит ли кто-то до каталога → тура → брони → оплаты.
 *
 * Верх воронки — СОБСТВЕННАЯ метрика page_views (PageViewTracker пишет каждый
 * просмотр с бот-детектом; владелец 08.08: «у нас была настроена своя
 * метрика», а чтение Яндекс.Метрики через Reporting API убрано тем же днём —
 * «токен не нужен, у нас свой»; клиентский счётчик Метрики на страницах
 * остался, но сервер его не читает). funnel_events — только
 * взаимодействия (booking_start: касание формы — не переход, в page_views
 * его по построению нет). Низ — то, что уже пишется: leads, operator_bookings
 * (created_at, paid_at). Окно — 7 суток: при нулевом трафике суточное окно
 * кричало бы каждый день.
 *
 * Находка — ОДНА за прогон: самое верхнее сломанное звено. Чинить нижнее
 * звено при сломанном верхнем бессмысленно (некому бросать бронь, если никто
 * не открыл тур), а пять находок разом — шум. Заголовки стабильны (дедуп по
 * title при file_path NULL — см. IS NOT DISTINCT FROM в saveIssues).
 * Статус 'suggested' сразу: suggestion детерминированный, триаж модели не
 * нужен, и только 'suggested' issue-reporter выносит в GitHub Issues.
 */
export interface FunnelCounts {
  visits: number;         // уникальные посетители из page_views (без ботов)
  tour_views: number;     // просмотры карточек тура из page_views (без ботов)
  booking_starts: number; // касаний формы брони (funnel_events)
  leads: number;          // заявок за окно
  bookings: number;       // броней за окно
  paid: number;           // из них оплаченных
  /** Просмотры планов (/trip/*, /plans/*) — параллельный канал («Мой план 2.0», П-8). */
  plan_views?: number;
  /** Переходы план → карточка тура (page_views.from_path — ребро карты переходов). */
  plan_to_tour?: number;
}

/**
 * Сколько наблюдений должно быть у ВЕРХНЕГО звена, чтобы ноль у нижнего
 * считался поломкой.
 *
 * Порог заведён 07.09 по случаю #1689. Находка «бронь начинают и бросают»
 * (severity high) выехала на двух начатых бронях: за неделю было 82 визита,
 * 7 просмотров тура, 2 касания формы, 0 заявок. Ноль из двух не отличает
 * сломанную форму от «двое посмотрели и передумали»: при здоровой конверсии
 * в 20% ноль из двух выпадает в 64 случаях из ста, из десяти — в одиннадцати,
 * из двадцати — в одном. То есть на двух касаниях утверждение «форма не
 * доводит до конца» — не измерение, а совпадение, поданное как факт.
 *
 * Десять, а не двадцать (как у канала планов ниже): двадцать касаний формы
 * при нынешнем трафике набираются кварталами, и настоящая поломка ждала бы
 * приговора до зимы. У планов порог выше, потому что просмотр страницы —
 * событие куда более частое, чем касание формы брони.
 *
 * Что происходит при нехватке выборки: находки НЕТ, но молчание не выдаётся
 * за здоровье — `funnelSampleShortfall` называет звено и цифры, и перепись
 * `GET /api/cron/funnel-census` печатает это отдельным полем (§4.0: третий
 * исход «не смог судить» не равен первому «всё хорошо»).
 */
export const MIN_UPSTREAM_FOR_VERDICT = 10;

/** Порог канала планов — просмотры страниц частотнее касаний формы. */
export const MIN_PLAN_VIEWS_FOR_VERDICT = 20;

/**
 * Третий исход воронки: судить не о чем.
 *
 * Возвращает человеческую причину, если ВЕРХНЕЕ звено той проверки, которая
 * сейчас была бы вынесена, не набрало выборки. `null` — выборки хватает
 * (или ломаться нечему: поток есть).
 */
export function funnelSampleShortfall(c: FunnelCounts): string | null {
  const short = (stage: string, have: number) =>
    `${stage}: наблюдений ${have} из ${MIN_UPSTREAM_FOR_VERDICT} — судить рано, это не «всё хорошо»`;

  if (c.visits === 0) return null;                 // «нет визитов» — самостоятельный факт
  if (c.tour_views === 0) {
    return c.visits >= MIN_UPSTREAM_FOR_VERDICT ? null : short('визиты → просмотры тура', c.visits);
  }
  if (c.booking_starts === 0 && c.leads === 0) {
    return c.tour_views >= MIN_UPSTREAM_FOR_VERDICT
      ? null
      : short('просмотры тура → форма брони', c.tour_views);
  }
  if (c.bookings === 0 && c.leads === 0) {
    return c.booking_starts >= MIN_UPSTREAM_FOR_VERDICT
      ? null
      : short('форма брони → бронь или заявка', c.booking_starts);
  }
  // ПОРОГ НЕ ПРИМЕНЯЕТСЯ К НЕОПЛАЧЕННЫМ БРОНЯМ, и это решение, а не пропуск.
  //
  // Неоплаченная бронь — именованный объект, а не статистическая выборка.
  // Одна неоплаченная бронь — это конкретный турист, который не оплатил, а не
  // шум в данных: у него есть номер, дата и тур, его можно открыть и
  // посмотреть. Порог выборки нужен там, где ноль из двух неотличим от
  // совпадения (касания формы, просмотры) — здесь же ждать десяти таких
  // туристов, чтобы заметить неработающую оплату, значит потерять девять.
  //
  // Решение владельца 08.09. Аудит Fable 5.1 в тот же день назвал отсутствие
  // порога здесь дефектом — и был прав в одном: довод жил в голове автора, а
  // не в коде, поэтому следующий читатель принял бы изъятие за недосмотр.
  // Теперь он записан.
  return null;
}

/**
 * Что знает о платформе судья воронки, помимо счётчиков.
 *
 * `paymentsAccepted` — принимает ли Ведар оплату сейчас
 * (`lib/payments/accepting`). С 05.10 приём выключен решением владельца:
 * турист платит исполнителю напрямую, и «броней 2, оплат 0» — следствие этого
 * решения, а не поломка платёжного пути. Звено «бронь → оплата» тогда не
 * судится вовсе: находка «брони есть, оплат нет» советовала проверять QR и
 * вебхуки, которые выключены намеренно (перепись воронки 14.11 и страница
 * «Трафик» админки). Включат оплату — звено снова судится само.
 */
export interface FunnelJudgeOptions {
  paymentsAccepted: boolean;
}

/** Чистая: самое верхнее сломанное звено воронки → находка (или null). */
export function pickFunnelFinding(
  c: FunnelCounts,
  opts: FunnelJudgeOptions = { paymentsAccepted: platformAcceptsPayments() },
): GrowthIssue | null {
  const numbers =
    `За 7 суток: визитов ${c.visits}, просмотров тура ${c.tour_views}, ` +
    `начатых броней ${c.booking_starts}, заявок ${c.leads}, броней ${c.bookings}, оплат ${c.paid}; ` +
    `планы: просмотров ${c.plan_views ?? 0}, переходов в туры ${c.plan_to_tour ?? 0}. ` +
    `Источник — page_views (своя метрика) + funnel_events + leads + operator_bookings (факты, не чтение кода).`;
  const base = { category: 'funnel' as const, model: 'deterministic', status: 'suggested' as const };

  // Выборки не хватает — приговор не выносится вовсе. Причина не теряется:
  // её называет funnelSampleShortfall, и перепись печатает её отдельно.
  if (funnelSampleShortfall(c) !== null) return null;

  if (c.visits === 0) {
    return {
      ...base, severity: 'medium',
      title: 'Воронка: нет визитов',
      description: `Верх воронки пуст — за неделю ни одного посетителя каталога или тура. ${numbers}`,
      suggestion: 'Узкое место — привлечение, не продукт: проверить индексацию (Вебмастер), внешние ссылки, каналы. Чинить карточки/формы при нулевом трафике бессмысленно.',
    };
  }
  if (c.tour_views === 0) {
    return {
      ...base, severity: 'high',
      title: 'Воронка: каталог не ведёт к турам',
      description: `Посетители есть, но ни одна карточка тура не открыта. ${numbers}`,
      suggestion: 'Пройти путь каталог → тур глазами туриста: витрина отдаёт туры? карточки кликабельны? не пустая ли выдача фильтров по умолчанию?',
    };
  }
  if (c.booking_starts === 0 && c.leads === 0) {
    return {
      ...base, severity: 'high',
      title: 'Воронка: карточка тура не конвертит',
      description: `Туры смотрят, но никто не тронул форму брони и не оставил заявку. ${numbers}`,
      suggestion: 'Проверить карточку тура: видна ли цена и кнопка брони без скролла, работает ли форма на телефоне, не отпугивает ли состав полей.',
    };
  }
  if (c.bookings === 0 && c.leads === 0) {
    return {
      ...base, severity: 'high',
      title: 'Воронка: бронь начинают и бросают',
      description: `Форму брони трогают, но ни одна бронь и ни одна заявка не созданы. ${numbers}`,
      suggestion: 'Пройти отправку формы до конца: валидация не съедает ли отправку, понятна ли ошибка, не падает ли API брони (сверить с журналом server_error).',
    };
  }
  // Заявка — контакт, а не сделка. До 02.10 две заявки «закрывали» звено, и
  // воронка с 76 просмотрами тура, 3 заявками и 0 броней за две недели
  // отвечала «поток до денег есть» (панель владельца 02.10). Одна заявка за
  // сутки — обычное дело, менеджер ещё не перезвонил; две и больше без
  // единой брони в системе — звено «заявка → бронь» не работает или брони
  // не заводятся в систему вовсе.
  if (c.leads >= 2 && c.bookings === 0) {
    return {
      ...base, severity: 'medium',
      title: 'Воронка: заявки есть, броней нет',
      description: `Люди оставляют контакт, но ни одна бронь в системе не создана — до денег воронка не доходит. ${numbers}`,
      suggestion: 'Заявки обрабатывает человек: проверить статусы leads (новые / обработанные), срок ответа и доводится ли разговор до брони В СИСТЕМЕ. Бронь, оформленная вне платформы, здесь невидима — тогда её надо заводить рукой, иначе оплата и комиссия невозможны.',
    };
  }
  if (c.bookings > 0 && c.paid === 0 && opts.paymentsAccepted) {
    return {
      ...base, severity: 'high',
      title: 'Воронка: брони есть, оплат нет',
      description: `Брони создаются, но ни одна не оплачена. ${numbers}`,
      suggestion: 'Проверить платёжный путь: выдаётся ли ссылка/QR, доходят ли вебхуки CloudPayments/Точки, не виснут ли брони в ожидании подтверждения оператора (сверить с алертами Watchdog).',
    };
  }
  // Параллельный канал — планы («Мой план 2.0», П-8). Проверяется только при
  // здоровой основной цепи (принцип «одна находка — самое верхнее сломанное
  // звено» сохранён): планы смотрят, но ни один просмотр не привёл к туру —
  // канал не работает как канал.
  if ((c.plan_views ?? 0) >= MIN_PLAN_VIEWS_FOR_VERDICT && (c.plan_to_tour ?? 0) === 0) {
    return {
      ...base, severity: 'medium',
      title: 'Воронка: планы смотрят, в туры не переходят',
      description: `Страницы планов открывают, но ни одного перехода план → карточка тура. ${numbers}`,
      suggestion: 'Посмотреть публичный план глазами пришедшего по ссылке: заметна ли кнопка брони в дне, не теряется ли она на телефоне, ведут ли ссылки туда, куда обещают.',
    };
  }
  return null; // хоть какой-то поток до денег есть — воронка не «сломана», цифры видны в scan-журнале
}

/**
 * Объектив «путь денег» (05.09, решение владельца «усилить ОС»: кормить
 * эволюцию правдой прода, а не догадками модели).
 *
 * Воронка выше судит по СЛЕДАМ (визиты, брони, оплаты). Этот объектив судит
 * по УСТРОЙСТВУ: способен ли путь до денег вообще сработать, даже если по
 * нему ещё никто не прошёл. Две переписи, найденные руками 04.09 и с тех пор
 * дёргаемые вручную: заявка по туру оператора без MAX и без Telegram не
 * доходит НИКОГДА (operator-reach: 0 из 2 операторов, 12 туров), и «0 оплат»
 * неотличимо от «нечем платить», пока ни один способ не настроен
 * (payment-config). Оба факта — из базы и из имён переменных, без модели,
 * значит мимо тормоза точности по построению.
 *
 * Категория 'funnel' намеренно: чинится руками владельца (канал оператора
 * подключают ссылкой — OPERATOR_CHANNEL_HOWTO, ключ кладётся в переменные), не кодом — авто-исполнение таким
 * находкам не положено (OUTWARD_CATEGORIES).
 */
export interface MoneyPathFacts {
  /** Операторы с живыми турами, у которых нет ни MAX, ни Telegram. */
  unreachable_operators: Array<{ name: string; live_tours: number }>;
  /** Операторов с живыми турами всего. */
  operators_with_live_tours: number;
  /** Ни карта, ни СБП не настроены (имена переменных, не значения). */
  no_payment_way: boolean;
}

/** Чистая: факты устройства пути денег → находки (0, 1 или 2). */
export function pickMoneyPathFindings(f: MoneyPathFacts): GrowthIssue[] {
  const base = { category: 'funnel' as const, model: 'deterministic', status: 'suggested' as const };
  const out: GrowthIssue[] = [];

  if (f.unreachable_operators.length > 0) {
    const tours = f.unreachable_operators.reduce((s, o) => s + o.live_tours, 0);
    const names = f.unreachable_operators.map((o) => `«${o.name}» (${o.live_tours})`).join(', ');
    out.push({
      ...base, severity: 'high',
      title: 'Путь денег: заявка не доходит до оператора',
      description:
        `У ${f.unreachable_operators.length} из ${f.operators_with_live_tours} операторов с живыми турами нет ни MAX, ни Telegram: ${names}. ` +
        `За ними ${tours} живых туров. Заявка по такому туру создаётся в базе и никуда не уезжает, а Watchdog через 48 часов запишет это как «оператор игнорирует бронь». ` +
        'Источник — тот же модуль достижимости, которым уходит уведомление (lib/partners/reach): MAX плюс Telegram из ОБЕИХ колонок — partners.telegram_chat_id и users.telegram_id через partners.user_id. Факты, не чтение кода.',
      // Привязки по почте нет с 09.10 — подсказка та же, что в сообщении о брони без канала (#3960).
      suggestion: OPERATOR_CHANNEL_HOWTO,
    });
  }

  if (f.no_payment_way) {
    out.push({
      ...base, severity: 'high',
      title: 'Путь денег: ни один способ оплаты не настроен',
      description:
        'Ни ключ CloudPayments (CLOUDPAYMENTS_PUBLIC_ID / NEXT_PUBLIC_CLOUDPAYMENTS_PUBLIC_ID), ни тройка переменных СБП Точки не заданы на проде. ' +
        'Страница после брони покажет «онлайн-оплата недоступна», и «0 оплат» в воронке — это «нечем платить», а не «не хотят». ' +
        'Источник — имена переменных окружения (без значений).',
      suggestion:
        'Положить в переменные приложения на Timeweb хотя бы один способ: публичный id CloudPayments для карты или три переменные Точки для СБП. Перепись payment-config подтвердит.',
    });
  }

  return out;
}

async function scanMoneyPath(): Promise<GrowthIssue[]> {
  // Оба chat_id — BIGINT (миграции 077 и 145): «есть канал» это NOT NULL,
  // TRIM() тут падал на проде (урок 04.09).
  // Достижимость спрашивается ТЕМ ЖЕ модулем, которым уходит уведомление.
  // Прежний запрос читал только partners.telegram_chat_id и объявлял
  // недостижимыми операторов, чей адрес записан в аккаунте человека
  // (users.telegram_id) — тех самых, до кого бронь из чата Кузьмича
  // доезжала. Находка судила по одной колонке из двух.
  const census = await partnerReachCensus();
  return pickMoneyPathFindings({
    unreachable_operators: census
      .filter((r) => !r.has_telegram && !r.has_max)
      .map((r) => ({ name: r.name, live_tours: r.live_tours })),
    operators_with_live_tours: census.length,
    // Оплата выключена владельцем (05.10) — это решение, а не находка.
    no_payment_way: paymentAvailability().none && !paymentAvailability().paused,
  });
}

/**
 * Кузьмич-евал в петле (Эволюция 3.0, п.6, владелец 08.08: «эволюция»).
 *
 * Еженедельный faithfulness-евал (kuzmich-eval / kuzmich-eval-live) уже
 * гоняет живой retrieval Кузьмича через судью и алертит в Telegram — но
 * алерт никто не «берёт в работу»: деградация ответов туристам оставалась
 * оперативным сигналом без хвоста в трекере. Линза читает последний прогон
 * каждого источника за 8 суток из agent_run_history и превращает плохой
 * итог в находку 'suggested' — дальше её выносит issue-reporter, как любую.
 * Детерминированно: цифры — из журнала прогона, не из чтения кода.
 */
export interface KuzmichEvalRunRow {
  agent_id: string;
  status: string;
  pass_rate: number | null;
  wilson_low: number | null;
}

/** Чистая: худший итог евала → находка (или null, если всё зелёное). */
export function pickKuzmichEvalFinding(runs: KuzmichEvalRunRow[]): GrowthIssue | null {
  if (runs.length === 0) return null; // евал не гонялся — его liveness сторожит Watchdog, не эта линза
  const base = { category: 'bug' as const, model: 'deterministic', status: 'suggested' as const };
  const label = (r: KuzmichEvalRunRow) => (r.agent_id === 'kuzmich-eval-live' ? 'живые вопросы туристов' : 'фикстура');
  const numbers = (r: KuzmichEvalRunRow) =>
    `pass_rate ${r.pass_rate ?? '—'}, нижняя граница Уилсона ${r.wilson_low ?? '—'} (источник: ${label(r)}). ` +
    'Данные — журнал agent_run_history прогона kuzmich-eval (факт, не чтение кода).';

  // Худшее сначала: завал faithfulness → падение самого прогона → слепой судья.
  const lowScore = runs.find((r) => r.status === 'failed' && r.pass_rate !== null);
  if (lowScore) {
    return {
      ...base, severity: 'high',
      title: 'Кузьмич-евал: ответы расходятся с данными',
      description: `Faithfulness ниже порога 0.8 — Кузьмич отвечает туристам фактами, которых нет в его контексте. ${numbers(lowScore)}`,
      suggestion: 'Открыть cases последнего прогона (журнал kuzmich-eval), найти вопросы со score ≤ 2 и понять, что сломалось: retrieval не приносит данные или промпт разрешил досочинять. Особо строго — факты безопасности.',
    };
  }
  const crashed = runs.find((r) => r.status === 'failed');
  if (crashed) {
    return {
      ...base, severity: 'medium',
      title: 'Кузьмич-евал: прогон падает',
      description: `Последний прогон евала упал целиком — регрессия качества сейчас не измеряется. ${numbers(crashed)}`,
      suggestion: 'Посмотреть error_msg прогона в agent_run_history и починить сам евал: пока он падает, деградацию ответов Кузьмича первым увидит турист.',
    };
  }
  const blindJudge = runs.find((r) => r.status === 'partial');
  if (blindJudge) {
    return {
      ...base, severity: 'medium',
      title: 'Кузьмич-евал: судья недоступен',
      description: `Больше 30% ответов остались без вердикта — итог прогона не «всё хорошо», а «нечем судить». ${numbers(blindJudge)}`,
      suggestion: 'Проверить парк судей (/api/cron/health): какой провайдер отвалился и почему. Пока судья слеп, pass_rate завышен по построению.',
    };
  }
  return null;
}

async function scanKuzmichEval(): Promise<GrowthIssue[]> {
  const { rows } = await pool.query<KuzmichEvalRunRow>(
    `SELECT DISTINCT ON (agent_id) agent_id, status,
            (metadata->>'pass_rate')::float AS pass_rate,
            (metadata->>'wilson_low')::float AS wilson_low
     FROM agent_run_history
     WHERE agent_id IN ('kuzmich-eval', 'kuzmich-eval-live')
       AND started_at > NOW() - INTERVAL '8 days'
     ORDER BY agent_id, started_at DESC`,
  );
  const finding = pickKuzmichEvalFinding(rows);
  return finding ? [finding] : [];
}

/**
 * Отказ объектива — не «нарушений нет» (§4.0).
 *
 * Пять объективов петли ловили свой отказ в `.catch(() => [])`: упавший
 * запрос отдавал пустой список находок, и прогон заканчивался зелёным. Это
 * та же подмена, что и зелёный smoke при мёртвой карточке 19.08 — место,
 * где нельзя сказать «не смог», заполняется словом «хорошо».
 *
 * Ловить по-прежнему можно: один упавший объектив не должен ронять весь
 * прогон. Молчать нельзя — имя объектива и текст ошибки уходят в лог, и по
 * ним видно, что находок нет не потому, что всё в порядке.
 */
/**
 * Прогон одного объектива с записью исхода в перепись.
 *
 * До правки E-3 отказ уходил только в `console.error`, а наверх возвращалась
 * пустота — и упавший объектив был неотличим от чистого. Логи прода никто не
 * читает построчно; перепись едет в ответе крона и в алерте.
 *
 * Fail-soft сохранён намеренно: один упавший объектив не должен ронять весь
 * прочёс, иначе отказ БД в «воронке» лишил бы нас находок «схемы». Меняется не
 * устойчивость, а честность отчёта о ней.
 */
async function lens<T>(
  census: LensOutcome[],
  name: string,
  run: () => Promise<T>,
  onFailure: T,
): Promise<T> {
  try {
    const value = await run();
    census.push({ name, status: 'ok' });
    return value;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'неизвестная ошибка';
    console.error(`[growth-scan] объектив «${name}» не смог проверить:`, msg);
    census.push({ name, status: 'failed', reason: msg });
    return onFailure;
  }
}

async function scanFunnel(): Promise<GrowthIssue[]> {
  // Ретенция журнала маяка — той же рукой, что его читает. Отказ чистки не
  // роняет разбор воронки, но и не глушится (аудит 15.10, 1.15, P3-17): иначе
  // журнал растёт без срока, а узнать об этом нечем.
  await pool.query(`DELETE FROM funnel_events WHERE created_at < NOW() - INTERVAL '90 days'`).catch((err: unknown) => {
    const e = err as { code?: string } | null;
    console.error('[growth-scan] чистка funnel_events старше 90 суток не сделана', `SQLSTATE=${e?.code ?? 'нет'}`);
  });

  const [{ rows: views }, { rows: starts }, { rows: leadRows }, { rows: bookingRows }] = await Promise.all([
    // Просмотры — из собственной метрики: люди (не краулеры) и открытые
    // карточки тура. Обе публичные карточки тура — /catalog и /marketplace —
    // рендерят одну реализацию (§11), пути считаем оба.
    pool.query<{ visits: number; tour_views: number; plan_views: number; plan_to_tour: number }>(
      `SELECT COUNT(DISTINCT visitor_hash)::int AS visits,
              COUNT(*) FILTER (WHERE path LIKE '/catalog/tours/%' OR path LIKE '/marketplace/tours/%')::int AS tour_views,
              COUNT(*) FILTER (WHERE path LIKE '/trip/%' OR path LIKE '/plans/%')::int AS plan_views,
              COUNT(*) FILTER (WHERE (path LIKE '/catalog/tours/%' OR path LIKE '/marketplace/tours/%')
                                 AND (from_path LIKE '/trip/%' OR from_path LIKE '/plans/%'))::int AS plan_to_tour
         FROM page_views
        WHERE created_at > NOW() - INTERVAL '7 days' AND is_bot = FALSE AND is_self = FALSE`,
    ),
    pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM funnel_events
        WHERE step = 'booking_start' AND is_self = FALSE AND created_at > NOW() - INTERVAL '7 days'`,
    ),
    pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM leads WHERE is_self = FALSE AND created_at > NOW() - INTERVAL '7 days'`,
    ),
    pool.query<{ bookings: number; paid: number }>(
      `SELECT COUNT(*)::int AS bookings, COUNT(paid_at)::int AS paid
         FROM operator_bookings
        WHERE created_at > NOW() - INTERVAL '7 days'`,
    ),
  ]);

  const finding = pickFunnelFinding({
    visits: views[0]?.visits ?? 0,
    tour_views: views[0]?.tour_views ?? 0,
    booking_starts: starts[0]?.n ?? 0,
    leads: leadRows[0]?.n ?? 0,
    bookings: bookingRows[0]?.bookings ?? 0,
    paid: bookingRows[0]?.paid ?? 0,
    plan_views: views[0]?.plan_views ?? 0,
    plan_to_tour: views[0]?.plan_to_tour ?? 0,
  });
  return finding ? [finding] : [];
}

/**
 * Объектив схемы: сверка запросов в коде с baseline и миграциями.
 *
 * Не эвристика и не модель — сравнение двух списков. Молчит везде, где
 * таблица неизвестна (вьюха, CTE, подзапрос, таблица вне реестра): «не знаю»
 * не выдаётся ни за «хорошо», ни за «плохо».
 */
async function scanSchemaMismatches(): Promise<GrowthIssue[]> {
  const schema = loadSchemaModel(process.cwd());
  if (schema.columns.size === 0) return []; // схемы нет — судить нечем

  const files = await listRepoFiles();
  const issues: GrowthIssue[] = [];
  for (const file of files) {
    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
    let src: string;
    try {
      src = await readFile(join(process.cwd(), file), 'utf-8');
    } catch { continue; }
    for (const m of scanSourceAgainstSchema(file, src, schema)) {
      issues.push(schemaMismatchToIssue(m));
    }
  }
  return issues;
}

async function scanMocks(): Promise<{ issues: GrowthIssue[]; scanned: number }> {
  const all = await listRepoFiles();
  const clients = clientComponentPaths(all);
  if (clients.length === 0) return { issues: [], scanned: 0 };

  const ledger = await loadLedger(pool).catch(() => []);
  const targets = selectReviewTargets({
    candidates: clients, ledger, recentChanged: [], now: Date.now(), max: MAX_MOCK_FILES,
  });

  const issues: GrowthIssue[] = [];
  const reviewed: string[] = [];
  const findingsByFile: Record<string, number> = {};
  const unread: string[] = [];
  for (const f of targets) {
    const content = await readFileForReview(f, isScannableClientPath);
    if (!content) {
      // Непрочитанный файл НЕ помечается разобранным. Прежде `reviewed.push`
      // стоял до этой проверки, и журнал покрытия записывал как разобранные
      // все цели подряд — включая те, которых сканер не открывал ни разу
      // (находка аудита 08.09). Попытка — не покрытие.
      unread.push(f);
      continue;
    }
    reviewed.push(f);
    const found = detectMockPatterns(f, content);
    for (const it of found) {
      issues.push(it);
      findingsByFile[f] = (findingsByFile[f] ?? 0) + 1;
    }
  }
  await recordReviewed(pool, findingsByFile, reviewed).catch(() => {});

  // Ноль разобранных при непустом наборе целей — отказ прогона, а не чистый
  // результат (§4.0). Именно так сканер и молчал: все цели отвергались
  // правилом чтения, и «мок-паттернов не найдено» означало «ни один файл не
  // открыли».
  if (reviewed.length === 0 && targets.length > 0) {
    console.error('[growth-scan] мок-сканер не прочитал НИ ОДНОЙ цели', {
      targets: targets.length, examples: unread.slice(0, 3),
    });
  } else if (unread.length > 0) {
    console.error('[growth-scan] мок-сканер: часть целей не прочитана', {
      unread: unread.length, of: targets.length, examples: unread.slice(0, 3),
    });
  }

  return { issues, scanned: reviewed.length };
}

/**
 * Стоп-лист: сигнатуры претензий, отвергнутых человеком или стражем.
 * Читаем из уже отвергнутых находок — отдельной таблицы не нужно.
 *
 * Берётся ТОЛЬКО 'rejected' — то есть вердикт «претензия ложна». Прежде
 * сюда же входил 'ignored', и два разных решения складывались в одно:
 * «это неправда» и «не берём в работу». Разница вскрылась 23.08, когда
 * владелец сказал очистить список целиком (миграция 912). Сотня находок
 * закрылась разом, и при старом условии каждая из них навсегда заглушила
 * бы СВОЙ КЛАСС претензий на СВОЁМ файле — включая те, которых никто не
 * читал. «Не разбирал» превратилось бы в «отверг», а невидимая слепота
 * дороже лишнего повтора: повтор виден и стоит одной строки в трекере,
 * заглушенный класс не виден вовсе.
 *
 * Отсюда правило: молчание класса покупается только явным «ложь».
 */
export async function loadRejectedSignatures(): Promise<Set<string>> {
  try {
    const { rows } = await pool.query<{ file_path: string | null; title: string; description: string | null; suggestion: string | null }>(
      `SELECT file_path, title, description, suggestion
         FROM evo_growth_issues
        WHERE status = 'rejected'
        LIMIT 500`,
    );
    return new Set(rows.map((r) => claimSignature(r)));
  } catch {
    return new Set();
  }
}

/**
 * Структурный прочёс: кросс-файловые факты (сироты-страницы хабов,
 * POST без формы в UI). Родился из ручного аудита 27.07 — обе дыры жили в
 * старом коде без свежих диффов, и ни git-окно, ни per-file объективы их
 * не видели by construction.
 *
 * Бюджет: список файлов уже закэширован (1 запрос к git/trees на прогон),
 * сироты-проверка читает только layout'ы хабов (≤11 файлов — на проде это
 * GitHub raw). POST-без-формы требует тел ВСЕХ клиентов — гоняем её только
 * когда исходники на диске (dev/CI, source='disk'): там чтение бесплатно,
 * а на проде она молчит, не сжигая лимит api.github.com (60/час без токена).
 */
async function scanStructural(): Promise<GrowthIssue[]> {
  const files = await listRepoFiles();
  if (files.length === 0) return [];

  const issues: GrowthIssue[] = [];

  // 1. Сироты: страницы хабов вне сайдбара собственного layout.
  const layouts = new Map<string, string>();
  const fileSet = new Set(files);
  for (const p of hubLayoutPaths(files)) {
    const body = await readFileForReview(p);
    if (!body) continue;
    // Меню, вынесенное из layout в свой модуль, — тоже сайдбар.
    const menus: string[] = [];
    for (const m of navModulePaths(body, (path) => fileSet.has(path))) {
      const menu = await readFileForReview(m);
      if (menu) menus.push(menu);
    }
    layouts.set(p, [body, ...menus].join('\n'));
  }
  // Два прохода: первый находит кандидатов, затем читаем ТОЛЬКО их тела
  // (единицы файлов) — чтобы отличить сироту от страницы-редиректа
  // (сохранённый старый URL: eco-points → loyalty). Бюджет: +N raw-запросов,
  // где N = число кандидатов, в норме 0.
  const candidates = findOrphanHubPages(files, layouts);
  const pageBodies = new Map<string, string>();
  for (const c of candidates) {
    if (!c.file_path) continue;
    const body = await readFileForReview(c.file_path);
    if (body) pageBodies.set(c.file_path, body);
  }
  issues.push(...findOrphanHubPages(files, layouts, pageBodies));

  // 2. POST без формы — только при дисковых исходниках (чтение бесплатно).
  if (getLastListSource() === 'disk') {
    const routeBodies = new Map<string, string>();
    for (const p of files.filter((f) => /^app\/api\/.*\/route\.ts$/.test(f))) {
      const body = await readFileForReview(p);
      if (body) routeBodies.set(p, body);
    }
    const clientBodies = new Map<string, string>();
    for (const p of clientComponentPaths(files)) {
      const body = await readFileForReview(p);
      if (body) clientBodies.set(p, body);
    }
    // Формы живут не только в app/: витринные (GearBookingForm и т.п.) — в
    // components/, которого нет в WALK_ROOTS repo-files. Без них проверка
    // клеймила бы живые воронки (первый прогон: /api/gear/rentals — ложь).
    // Ветка дисковая, поэтому читаем components/ напрямую.
    try {
      const [fs, path] = await Promise.all([import('fs'), import('path')]);
      const walk = (dir: string) => {
        let entries: string[] = [];
        try { entries = fs.readdirSync(dir); } catch { return; }
        for (const name of entries) {
          const full = path.join(dir, name);
          let st; try { st = fs.statSync(full); } catch { continue; }
          if (st.isDirectory()) walk(full);
          else if (name.endsWith('.tsx') && !name.includes('.test.')) {
            const rel = path.relative(process.cwd(), full).split(path.sep).join('/');
            try { clientBodies.set(rel, fs.readFileSync(full, 'utf8')); } catch { /* пропуск */ }
          }
        }
      };
      walk(path.join(process.cwd(), 'components'));
    } catch { /* нет components — работаем по app/ */ }
    issues.push(...findPostWithoutClientUsage(routeBodies, clientBodies));

    // 3. Партнёрские ссылки без атрибуции и без маркировки рекламы.
    // Те же тела клиентов — лишних чтений не делаем.
    issues.push(...findUnattributedAffiliateLinks(clientBodies));
  }

  return issues.map((it) => ({ ...it, model: 'deterministic' }));
}

/**
 * Пишет находки в `evo_growth_issues` под уже существующий `scan_id` —
 * дедуп (file_path+title, любой активный статус), кап парафразов на файл
 * (MAX_OPEN_ISSUES_PER_FILE), детерминированная разметка edge/fault_side.
 *
 * Экспортирована для `POST /api/cron/evo-findings` (§8, evo-review.yml):
 * находки AI-ревью теперь приходят не только из `runGrowthScan` самого
 * прода, но и с раннера GitHub — вставка обязана быть ОДНОЙ и той же
 * функцией, иначе дедуп/кап/разметка разойдутся между двумя источниками.
 */
/**
 * Есть ли уже такая находка — дубль, которую новый прогон не заводит.
 *
 * Отклонённая и проигнорированная дублем не считаются (их заводят заново).
 * Принятая считается — кроме одного случая (26.11, разбор очереди): событие
 * прода (`last_seen_at`, $3) случилось ПОСЛЕ того, как находку приняли и
 * закрыли (`resolved_at`). До этого дня issue «Прод 500: /operators/[slug]»,
 * закрытая как сделанная, глушила ту же ошибку навсегда: повтор после починки
 * не доходил до трекера. Без `last_seen_at` (находки по коду) и без
 * `resolved_at` принятая находка по-прежнему дубль.
 */
export const EXISTING_GROWTH_ISSUE_SQL = `
  SELECT id FROM evo_growth_issues
   WHERE status NOT IN ('rejected', 'ignored')
     AND file_path IS NOT DISTINCT FROM $1
     AND title = $2
     AND NOT (
       status = 'accepted'
       AND resolved_at IS NOT NULL
       AND $3::timestamptz IS NOT NULL
       AND resolved_at < $3::timestamptz
     )
   LIMIT 1`;

export async function persistGrowthIssues(scanId: string, issues: GrowthIssue[]): Promise<number> {
  let newIssues = 0;
  for (const issue of issues) {
    // Check if this exact issue already exists (any active status — not just 'open').
    // Without this, issues re-appear every scan after Evolution Loop moves them to 'accepted'.
    // IS NOT DISTINCT FROM: у находок без файла (воронка, прод-500 на
    // страницах) file_path = NULL, а `NULL = NULL` в SQL — не истина:
    // сравнение через `=` не находило существующую запись, и такая находка
    // плодилась бы заново каждый прогон.
    const { rows: existing } = await pool.query<{ id: string }>(
      EXISTING_GROWTH_ISSUE_SQL,
      [issue.file_path ?? null, issue.title, issue.last_seen_at ?? null],
    );

    if (existing.length > 0) {
      // Already exists — skip, just log the scan reference
      continue;
    }

    // Дедуп по file+title не ловит парафразы одной претензии («Нет try/catch
    // внешнего вызова» × 4 формулировки) — жёсткий кап на файл
    if (issue.file_path) {
      const { rows: sameFile } = await pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM evo_growth_issues
         WHERE status IN ('open', 'suggested') AND file_path = $1 AND category = $2`,
        [issue.file_path, issue.category],
      );
      if ((sameFile[0]?.n ?? 0) >= MAX_OPEN_ISSUES_PER_FILE) continue;
    }

    const located = locateFailure({
      category: issue.category,
      title: issue.title,
      description: issue.description,
      suggestion: issue.suggestion,
    });
    await pool.query(
      // edge/fault_side — где сломалось и кого чинить (миграция 820, схема
      // arXiv:2607.28802). Ставим ДЕТЕРМИНИРОВАННО, по категории и словам
      // находки: спрашивать модель, виновата ли модель, — то же самое, что
      // спрашивать подсудимого о приговоре. Не определилось — оставляем NULL,
      // «не размечено» честнее выдуманной метки.
      `INSERT INTO evo_growth_issues (scan_id, category, severity, file_path, line_number, title, description, suggestion, model, edge, fault_side, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [scanId, issue.category, issue.severity, issue.file_path ?? null, issue.line_number ?? null, issue.title, issue.description, issue.suggestion, issue.model ?? null, located?.edge ?? null, located?.faultSide ?? null, issue.status ?? 'open'],
    );
    newIssues++;
  }
  return newIssues;
}

// ── Main scan orchestrator ────────────────────────────────────────────────

export async function runGrowthScan(scanType: string = 'full'): Promise<GrowthScanResult> {
  const start = Date.now();
  const issues: GrowthIssue[] = [];
  const coverage: ScanCoverage = {
    source: 'none', files_listed: 0, files_reviewed: 0, mock_files_scanned: 0,
  };
  // Кто думал в этом прогоне. Здесь — НИКТО, и это не заглушка, а факт: с
  // переездом AI-ревью на раннер GitHub (см. ниже, ветка scanType === 'full')
  // прод модель не зовёт вовсе. Поэтому `const`, а не `let`: присвоить сюда
  // нечего, и `let` три недели изображал, будто значение где-то появляется.
  // Раннер отдаёт свою атрибуцию отдельным прогоном через
  // `POST /api/cron/evo-findings` — там она и живёт.
  const decisionModel: string | null = null;
  const decisionError: string | null = null;
  const decisionProvenance: string[] | null = null;

  // Перепись объективов прогона: кто отработал, кто упал, кого нет вовсе.
  const lenses: LensOutcome[] = [];

  // Неизвестный тип не доходит сюда из роута (он отвечает 400), но библиотека
  // не вправе полагаться на вежливость вызывающего: её зовёт ещё и
  // /api/admin/agents/trigger, и завтра позовёт кто-то третий.
  if (!isEvoScanType(scanType)) {
    throw new Error(
      `Неизвестный тип прочёса «${scanType}». Допустимые: ${EVO_SCAN_TYPES.join(', ')}. ` +
        'Прогон не выполнен: ноль находок по неизвестному типу — это отказ, а не чистый результат.',
    );
  }

  if (scanType === 'full' || scanType === 'code') {
    const dead = await lens(lenses, 'мёртвый код', scanDeadCode, [] as GrowthIssue[]);
    const debt = await lens(lenses, 'техдолг', scanTechDebt, [] as GrowthIssue[]);
    issues.push(...dead, ...debt);
  }

  if (scanType === 'full' || scanType === 'security') {
    lenses.push({ name: 'безопасность', status: 'not_implemented', reason: SECURITY_LENS_ABSENT });
  }

  if (scanType === 'full' || scanType === 'performance') {
    issues.push(...(await lens(lenses, 'производительность', scanPerformance, [] as GrowthIssue[])));
  }

  if (scanType === 'full') {
    // AI-ревью кода БОЛЬШЕ НЕ ЗОВЁТСЯ здесь (§8, эволюция AI-вызова на раннер
    // GitHub — evo-review.yml). Прод в РФ упирался в гео-блок Cloudflare на
    // пути к флагману и либо съезжал на DeepSeek/Qwen, либо ждал релей;
    // раннер GitHub не в РФ и достигает OpenRouter/Anthropic напрямую — тот
    // же приём, что уже год работает у evo-judge.yml для разбора находок.
    // Раннер сам решает AI-вызов и постит готовые находки в
    // `POST /api/cron/evo-findings` — они попадут в `evo_growth_issues` тем
    // же путём, только с другим scan_id и в другое время, не в этом прогоне.
    //
    // coverage.source/files_listed при этом НЕ бросаем в дефолт: coverageBlind
    // (lib/agents/evo/alert.ts) читает source==='none' как «прочёс ослеп» —
    // это по-прежнему честный вопрос «видим ли мы кодовую базу вообще»,
    // независимый от того, кто зовёт модель. files_reviewed остаётся 0 —
    // прод сам файлов для AI не читал, и это тоже правда, а не отказ.
    const fileList = await computeReviewFileList().catch(() => ({ reviewFiles: [] as string[], source: 'none' as RepoFilesSource, listed: 0 }));
    coverage.source = fileList.source;
    coverage.files_listed = fileList.listed;
    // Детерминированный объектив на фейк-витрины (мок-данные, кнопки-пустышки).
    const mocks = await lens(lenses, 'фейк-витрины', scanMocks, { issues: [] as GrowthIssue[], scanned: 0 });
    issues.push(...mocks.issues);
    coverage.mock_files_scanned = mocks.scanned;
    // Прод-ошибки из журнала onRequestError (Эволюция 3.0, п.1): правда с
    // прода, которой нет в коде — мёртвый роут слотов (#1008) и вечный degraded
    // /api/tours жили годами, потому что 500-ки не попадали в петлю.
    issues.push(...(await lens(lenses, 'прод-ошибки', scanProdErrors, [] as GrowthIssue[])));
    issues.push(...(await lens(lenses, 'воронка', scanFunnel, [] as GrowthIssue[])));
    // Устройство пути денег (05.09): доходит ли заявка до оператора, есть ли
    // чем платить. Переписи operator-reach и payment-config — в петле.
    issues.push(...(await lens(lenses, 'путь денег', scanMoneyPath, [] as GrowthIssue[])));
    issues.push(...(await lens(lenses, 'Кузьмич-евал', scanKuzmichEval, [] as GrowthIssue[])));
    issues.push(...(await lens(lenses, 'Кузьмич застревает', scanKuzmichStall, [] as GrowthIssue[])));
    // Структурные объективы: сироты-страницы хабов, POST без формы в UI.
    issues.push(...(await lens(lenses, 'структура', scanStructural, [] as GrowthIssue[])));
    // Объектив схемы: запрос против baseline и миграций. Единственный, кто
    // смотрит на то, чего модель не видит принципиально — она читает файл, а
    // схема лежит в других файлах. Оба настоящих дефекта 23.08 были этого
    // рода, и прочёс в тот же день объявил «по делу: 0».
    issues.push(...(await lens(lenses, 'схема', scanSchemaMismatches, [] as GrowthIssue[])));
  }

  // Обратная связь: то, что человек уже отверг (закрыл issue как not planned →
  // status='rejected'), больше не предлагаем. Ключ — КЛАСС претензии на файле,
  // а не заголовок: инцидент 24.07 показал, что модель порождает десять
  // перефразировок одной претензии, и дедуп по title бессилен.
  const rejectedSignatures = await loadRejectedSignatures();
  const beforeStopList = issues.length;
  const kept = dropRejected(issues, rejectedSignatures);
  issues.length = 0;
  issues.push(...kept);
  const suppressed = beforeStopList - issues.length;
  void suppressed;

  // Смотрел ли вообще кто-нибудь. Объектив в состоянии `ok` — единственный, чей
  // ноль находок означает «чисто»; `failed` и `not_implemented` не означают
  // ничего. Прогон, где не отработал НИ ОДИН объектив, — отказ, и записывается
  // он как `failed`, а не как «0 проблем» (§4.0: ноль результатов при нулевом
  // входе — отказ, а не успех).
  const worked = lenses.filter((l) => l.status === 'ok').length;
  const mute = lenses.filter((l) => l.status !== 'ok');
  const censusLine =
    `объективов ${lenses.length}, отработало ${worked}` +
    (mute.length ? `, НЕ ПРОВЕРЕНО ${mute.length}: ${mute.map((l) => l.name).join(', ')}` : '');

  // Save scan result
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO evo_growth_scans (scan_type, status, issues_found, duration_ms, summary)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      scanType,
      worked > 0 ? 'complete' : 'failed',
      issues.length,
      Date.now() - start,
      `Найдено ${issues.length} проблем; ${censusLine}`,
    ],
  );
  const scanId = rows[0]?.id ?? '';

  // Save individual issues — deduplicate by file_path+title
  const newIssues = await persistGrowthIssues(scanId, issues);

  // Atomic increment — safe under parallel execution with evolution-loop.
  // value — JSONB (migration 151): извлекаем скаляр как текст (#>>'{}'),
  // инкрементим и упаковываем обратно в jsonb.
  await pool.query(
    `UPDATE evo_agent_state SET value = to_jsonb((value#>>'{}')::int + 1), updated_at = NOW() WHERE key = 'cycle_count'`,
  );
  await pool.query(
    `UPDATE evo_agent_state SET value = $1::jsonb, updated_at = NOW() WHERE key = 'last_scan_at'`,
    [JSON.stringify(new Date().toISOString())],
  );

  // Отказ выносится ПОСЛЕ записи строки прогона: попытка обязана остаться в
  // истории, иначе «прочёс не состоялся» будет неотличим от «прочёса не было».
  // Наверх он идёт исключением — оркестратор положит его в errors, роут отдаст
  // status='partial', и воркфлоу покраснеет. Молчаливый ноль краснеть не умеет.
  if (worked === 0) {
    throw new Error(
      `Прочёс «${scanType}»: не отработал ни один объектив (${censusLine}). ` +
        'Ноль находок здесь означает «никто не смотрел», а не «чисто».',
    );
  }

  return { issues, new_issues: newIssues, scan_id: scanId, duration_ms: Date.now() - start, coverage, lenses, decision_model: decisionModel, decision_error: decisionError, decision_provenance: decisionProvenance };
}

