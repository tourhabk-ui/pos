/**
 * lib/agents/scout-innovator.ts
 *
 * Scout-Innovator — ежедневный синтез разведданных → конкретные предложения.
 * Двухфазный синтез: Phase 1 — JSON структура (Opus), Phase 2 — форматирование Telegram.
 * Каждое предложение автоматически превращается в GitHub Issue с планом.
 *
 * Запускается через /api/cron/scout (08:00 UTC, после Scout Digest в 07:00).
 */

import { readFile } from 'fs/promises';
import { githubFetch } from '@/lib/agents/evo/github-fetch';
import { salvageTruncatedArray } from '@/lib/ai/json-salvage';
import { join } from 'path';
import { callQwen, callAIQualityOrNull, callAIFast, isWaterfallErrorResponse } from '@/lib/ai/providers';
import { describeRecentAiFailures } from '@/lib/ai/failure-trace';
import { isBackgroundLlmBudgetStopped } from '@/lib/ai/daily-spend-gate';
import { knowledgeBase } from '@/lib/agents/memory/agent-knowledge';
import { pool } from '@/lib/db-pool';
import { writeDailyBriefing, readAgentBriefing } from '@/lib/agents/warmup';
import { jaccardSimilarity } from '@/lib/utils/text-similarity';
import { agentMemory } from '@/lib/agents/memory/agent-memory';
import type { ChatMessage } from '@/lib/ai/prompts';
import { intelRejectReason, VEDAR_PROMPT_BLOCK } from '@/lib/agents/scout-vedar-priorities';
import { repairTelegramHtml } from '@/lib/notifications/telegram-html';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import { scrubInjectionLines } from '@/lib/agents/evo/memory-guard';
import { wrapUntrusted } from '@/lib/ai/untrusted';
import { redactPII } from '@/lib/security/pii-redact';
import { loadRepoFiles, apiRoutesFromFiles, realFileListForPrompt, validateProposalPaths } from '@/lib/agents/scout-path-guard';
import { buildProposalIssue, scoutAutoPrEnabled, HAND_LABEL, SCOUT_PROPOSAL_LABEL } from '@/lib/agents/scout-proposal-issue';
import { loadPlatformWeekStats, platformWeekLine, platformWeekPromptLines, type PlatformWeekRead } from '@/lib/agents/platform-week-stats';

interface StructuredProposal {
  title: string;
  why: string;
  files_to_change: string[];
  implementation_steps: string[];
  acceptance_criteria: string[];
  complexity: 'small' | 'medium' | 'large';
  category: 'feature' | 'fix' | 'performance' | 'content' | 'ux';
}

export interface ScoutInnovatorResult {
  proposals_count: number;
  skipped_duplicates: number;
  skipped_by_critic?: number;
  sent_to_tg: boolean;
  intel_entries: number;
  duration_ms: number;
  issues_created: string[];
  /**
   * Диагностика фазы синтеза предложений. Всплывает в ответе эндпоинта и в
   * логе GitHub Actions — чтобы «0 предложений» перестало быть немым: видно,
   * дошли ли до модели, что она вернула и на каком шаге отвалилось.
   */
  phase1_diag?: string;
}

async function readCodebaseRules(): Promise<string> {
  try {
    // С 25.11 корневой CLAUDE.md — ядро, а §4, §4.1 и §7 лежат дословно в
    // скиллах проекта. Полный текст раздела — из скилла; нет скилла — ядро.
    const files = [
      '.claude/skills/vedar-code-rules/SKILL.md',
      '.claude/skills/vedar-data-structure/SKILL.md',
      '.claude/skills/vedar-protected-zones/SKILL.md',
      'CLAUDE.md',
    ];
    const texts: string[] = [];
    for (const f of files) {
      try {
        // Шапку скилла (name/description) срезаем: в выдержку идут только правила.
        texts.push((await readFile(join(process.cwd(), f), 'utf-8')).replace(/^---\n[\s\S]*?\n---\n/, ''));
      } catch (e) {
        console.warn(`[scout-innovator] правила: ${f} не прочитан`, e instanceof Error ? e.message : e);
      }
    }
    if (texts.length === 0) return '';
    const raw = texts.join('\n\n');
    // Extract sections 4, 4.1, 7 — code rules, schema, protected files
    const markers = ['## 4. КОД', '## 4.1 СТРУКТУРА ДАННЫХ', '## 7. НЕ ТРОГАТЬ'];
    const sections: string[] = [];
    for (const marker of markers) {
      const start = raw.indexOf(marker);
      if (start < 0) continue;
      const nextH2 = raw.indexOf('\n## ', start + marker.length);
      sections.push(raw.slice(start, nextH2 > 0 ? nextH2 : start + 2000));
    }
    return sections.join('\n\n---\n\n').slice(0, 5000);
  } catch {
    return '';
  }
}

/**
 * Список задач с GitHub. `null` — ПРОЧИТАТЬ НЕ СМОГЛИ (§4.0).
 *
 * Раньше отказ возвращался пустой строкой, неотличимой от «открытых задач
 * нет», и дедуп предложений по заголовкам молча выключался: агент заводил
 * задачу, которая уже открыта. С прода в РФ api.github.com к тому же может
 * не достаться вовсе — голый fetch давал пусто НА КАЖДОМ прогоне
 * (находка аудита 08.09).
 */
async function readGitHubIssues(state: 'open' | 'closed'): Promise<string | null> {
  const token = process.env.GITHUB_ISSUES_TOKEN;
  if (!token) return null;
  // Две метки: прежние предложения несут только метку руки, новые — метку
  // разведки (23.11). Не прочиталась любая — дедуп не выполнен (null).
  const titles = new Set<string>();
  for (const label of [HAND_LABEL, SCOUT_PROPOSAL_LABEL]) {
    const list = await readIssueTitlesByLabel(state, label, token);
    if (list === null) return null;
    for (const t of list) titles.add(t);
  }
  // Пустой список — настоящий ответ «открытых задач нет», и он НЕ равен
  // отказу чтения. Именно это различие и было потеряно.
  return [...titles].map(t => `- ${t}`).join('\n');
}

async function readIssueTitlesByLabel(state: 'open' | 'closed', label: string, token: string): Promise<string[] | null> {
  try {
    const res = await githubFetch(
      `https://api.github.com/repos/tourhabk-ui/pos/issues?state=${state}&labels=${encodeURIComponent(label)}&per_page=15`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) {
      console.error('[scout-innovator] список задач не прочитан:', res.status);
      return null;
    }
    const issues = await res.json() as Array<{ title: string; created_at: string }>;
    return issues.map(i => i.title);
  } catch (err) {
    console.error('[scout-innovator] список задач не прочитан:',
      err instanceof Error ? err.message : String(err));
    return null;
  }
}

async function readPlatformInventory(): Promise<string> {
  try {
    const [inv, mig] = await Promise.all([
      pool.query<{ places: string; routes: string; tours: string; partners: string; guides: string }>(`
        SELECT
          (SELECT COUNT(*)::text FROM places WHERE is_visible = true) AS places,
          (SELECT COUNT(*)::text FROM kamchatka_routes) AS routes,
          (SELECT COUNT(*)::text FROM operator_tours WHERE is_active = true) AS tours,
          (SELECT COUNT(*)::text FROM partners WHERE is_active = true) AS partners,
          (SELECT COUNT(*)::text FROM partners WHERE role = 'guide') AS guides
      `),
      pool.query<{ name: string }>(`SELECT name FROM _migrations ORDER BY applied_at DESC LIMIT 1`),
    ]);
    const r = inv.rows[0];
    if (!r) return '';
    const lastMigName = mig.rows[0]?.name ?? '';
    const lastMigNum = parseInt(lastMigName.match(/^(\d+)/)?.[1] ?? '0', 10);
    const nextMig = lastMigNum > 0 ? `${lastMigNum + 1}` : '?';
    return `Мест: ${r.places} · маршрутов: ${r.routes} · активных туров: ${r.tours} · партнёров: ${r.partners} · гидов: ${r.guides}\nПоследняя миграция: ${lastMigName} → следующая: migrations/${nextMig}_*.sql`;
  } catch {
    return '';
  }
}

/**
 * Устойчивый разбор ответа модели в массив предложений. Чистая функция —
 * тестируется без сети. Свободные модели часто оборачивают JSON в prose или
 * ```json-фенсы, а премиум-модель иногда возвращает пустой массив осознанно.
 * Возвращает и предложения, и человекочитаемую диагностику для лога.
 */
function linesOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.filter((item): item is string => typeof item === 'string').join('\n');
}

function withoutOwnerContradictions(items: StructuredProposal[]): { kept: StructuredProposal[]; dropped: number } {
  const kept = items.filter((p) => {
    if (!p || typeof p !== 'object') return true;
    const title = typeof p.title === 'string' ? p.title : '';
    const why = typeof p.why === 'string' ? p.why : '';
    // Запрет может сидеть не в заголовке, а в шагах, критериях или пути
    // (app/page.tsx — правка главной, даже если title про «карточку»).
    const blob = [
      title,
      why,
      linesOf(p.implementation_steps),
      linesOf(p.acceptance_criteria),
      linesOf(p.files_to_change),
    ].join('\n');
    return intelRejectReason(blob) === null;
  });
  return { kept, dropped: items.length - kept.length };
}

export function parseProposalsResponse(raw: string): { proposals: StructuredProposal[]; diag: string } {
  const text = (raw ?? '').trim();
  if (!text) return { proposals: [], diag: 'модель вернула пустую строку (waterfall исчерпан или провайдеры недоступны)' };
  // Заглушка водопада — это НЕ ответ модели. Без этой ветки она доезжала до
  // проверки на массив, и панель показывала «в ответе нет JSON-массива» там,
  // где не ответил ни один провайдер (экран владельца 04.09).
  if (isWaterfallErrorResponse(text)) {
    return { proposals: [], diag: 'не ответил ни один провайдер (в разбор пришла заглушка водопада)' };
  }

  // Снимаем markdown-фенсы ```json ... ``` перед поиском массива.
  const unfenced = text.replace(/```(?:json)?/gi, '').trim();
  const m = unfenced.match(/\[[\s\S]*\]/);
  if (!m) {
    return { proposals: [], diag: `в ответе нет JSON-массива (len=${text.length}, head="${text.slice(0, 120)}")` };
  }
  try {
    const parsed = JSON.parse(m[0]) as unknown;
    if (!Array.isArray(parsed)) return { proposals: [], diag: 'JSON распарсился, но это не массив' };
    if (parsed.length === 0) return { proposals: [], diag: 'модель осознанно вернула пустой массив (нет острых триггеров)' };
    const { kept, dropped } = withoutOwnerContradictions(parsed as StructuredProposal[]);
    const note = dropped > 0 ? `; отсеяно противоречий владельцу: ${dropped}` : '';
    return { proposals: kept, diag: `распознано предложений: ${kept.length}${note}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Оборванный по потолку токенов массив (05.09): целые элементы спасаются,
    // недописанный — нет. Диагноз говорит и сколько спасено, и что обрыв был:
    // «спасено 2» без слова «оборван» выглядело бы как честные два.
    // Хвост от первой `[`, а не m[0]: жадный `\[[\s\S]*\]` кончается на
    // ПОСЛЕДНЕЙ `]` — у оборванного ответа это `]` вложенного массива
    // внутри последнего целого объекта, и он тоже выглядел бы оборванным.
    const salvaged = salvageTruncatedArray(unfenced.slice(unfenced.indexOf('[')));
    if (salvaged.length > 0) {
      const { kept, dropped } = withoutOwnerContradictions(salvaged as StructuredProposal[]);
      const note = dropped > 0 ? `; отсеяно противоречий владельцу: ${dropped}` : '';
      return {
        proposals: kept,
        diag: `ответ оборван (${msg}), спасено целых предложений: ${kept.length}${note}`,
      };
    }
    return { proposals: [], diag: `JSON.parse упал: ${msg} (head="${m[0].slice(0, 120)}")` };
  }
}

/**
 * Спасение оборванного массива живёт в lib/ai/json-salvage: у линзы «ИИ-фичи»
 * ровно та же беда, и второе правило разъехалось бы с первым. Ре-экспорт —
 * чтобы прежние импорты (и сторож scout-proposals-parse) не переписывались.
 */
export { salvageTruncatedArray };

/**
 * Разведка для промпта. Это пересказ чужих лент (RSS, Telegram, X): строки,
 * которые командуют моделью, снимаются, телефоны и почта чистятся до отправки
 * за границу — и до обрезки, иначе половина номера прошла бы мимо чистки.
 */
export function intelForPrompt(pages: ReadonlyArray<{ slug: string; compiled_truth: string | null }>): string {
  return pages
    .map((p) => `[${p.slug}]\n${redactPII(scrubInjectionLines(p.compiled_truth ?? '')).slice(0, 300)}`)
    .join('\n\n---\n\n');
}

/** Экспорт для тестов: зовётся только из runScoutInnovator ниже. */
/** Системный промпт Scout-Innovator. Приоритеты Ведара — из общего блока. */
export function innovatorSystemPrompt(): string {
  return `Ты Scout-Innovator — технический аналитик портала Ведар (vedarai.ru): информационный ИИ-портал о Камчатке на Next.js 15 (App Router, TS strict) + PostgreSQL (прямой SQL, без Prisma).

${VEDAR_PROMPT_BLOCK}

ГЛАВНАЯ ЦЕЛЬ — безопасность туриста в дикой природе. Offline-first: карта, SOS, маршруты обязаны работать без интернета. Три раздельные сущности: ТОЧКА (places — географический факт) ≠ МАРШРУТ (kamchatka_routes — путь, инструкция, МЧС) ≠ ТУР (operator_tours — коммерческое предложение оператора; заявка — не бронь). Не смешивай их в предложениях.

ЗАДАЧА: предложи 2-3 ТЕХНИЧЕСКИХ улучшения, которые реально двигают одну из метрик: (1) безопасность туриста, (2) полнота/качество данных о местах и маршрутах, (3) путь от справочной страницы к заявке, видимость в ИИ-поиске, MCP/A2A, бот и мини-приложение MAX, (4) производительность или надёжность. Каждое предложение должно быть привязано к КОНКРЕТНОМУ триггеру из переданного контекста: цифра из инвентаря (напр. "0 маршрутов с geometry"), запись разведданных, пробел в списке API/lib, или статистика за 7 дней. Если триггера нет — не выдумывай предложение.

КРИТЕРИИ ХОРОШЕГО ПРЕДЛОЖЕНИЯ:
- Решает наблюдаемую проблему, а не "было бы неплохо". В поле why — назови триггер дословно (цифра/факт из контекста) + измеримый эффект.
- Реализуемо за 1-4 СУЩЕСТВУЮЩИХ файла. Пути в files_to_change копируй ДОСЛОВНО из переданного списка реальных файлов lib/; файл роута /api/x/y из списка роутов — app/api/x/y/route.ts. Новые файлы не указывай. Любой /api/... в тексте предложения обязан быть из списка существующих API-роутов. Код сверяет каждый путь и эндпоинт с деревом репозитория: предложение с несуществующим файлом или роутом выбрасывается целиком.
- acceptance_criteria — проверяемые утверждения (что покажет тест/запрос/экран), не "работает корректно".
- implementation_steps — конкретные действия по файлам, а не пересказ why.

ЗАПРЕЩЕНО (нарушение = предложение невалидно):
- Трогать защищённые: middleware.ts, lib/auth.ts, app/api/payments/, app/api/safety/sos, миграции 001-049.
- Устаревшие таблицы: вместо bookings → operator_bookings (колонка booking_status), вместо tours → operator_tours, вместо SELECT из kamchatka_routes → v_kamchatka_routes_api. НЕ писать INSERT в agent_route_knowledge (это VIEW), не трогать _agent_route_knowledge_legacy.
- Прямой импорт pool default (только import { pool }), прямые вызовы callDeepSeek/callMiMo/callOpenrouter (только через callAIWaterfall/callAIFast).
- Generic-идеи без привязки к Камчатке: абстрактные "дашборды аналитики", "тёмная тема", "рефакторинг ради рефакторинга", "улучшить сообщения об ошибках" — если за ними нет конкретного триггера.
- Оплату, баллы, бонусы, программы лояльности, правку главной страницы, снятие входа перед заявкой, платные сервисы и продвижение новыми постами в Telegram.
- Дубли: тебе переданы мои прошлые запуски, открытые и закрытые agent-proposal Issues. Не предлагай ничего семантически близкого к ним. В рамках одной выдачи — 2-3 РАЗНЫХ предложения, не вариации одной идеи. Балансируй category, не делай всё "feature".

ФОРМАТ: title и why — на русском. complexity: small=1-2ч, medium=2-8ч, large=1-2д. category: feature|fix|performance|content|ux.
Ответь ТОЛЬКО валидным JSON-массивом без markdown-обёртки, без текста до или после:
[{"title":"...","why":"триггер: <дословный факт из контекста>. Эффект: <измеримо>","files_to_change":["app/api/...","lib/..."],"implementation_steps":["1. ..."],"acceptance_criteria":["..."],"complexity":"small","category":"feature"}]`;
}

export async function generateStructuredProposals(
  repoContext: string,
  intelContext: string,
  platformStats: PlatformWeekRead,
  apiRoutesList: string,
  gitContext?: { git_log?: string; changed_files?: string },
): Promise<{ proposals: StructuredProposal[]; diag: string; modelUsed: string }> {
  // Суточный стоп LLM (шаг 2, PR 2c): первая ступень ниже — лист callQwen,
  // он ходит к провайдеру мимо стопа. В фоне при закрытом стопе не зовём ни
  // его, ни запасной путь и говорим причину прямо, а не «провайдер не ответил».
  if (await isBackgroundLlmBudgetStopped()) {
    return { proposals: [], diag: 'суточный стоп LLM закрыт — предложения не генерировались', modelUsed: 'none' };
  }
  const gitSection = gitContext?.git_log || gitContext?.changed_files
    ? [
        '',
        '=== ПОСЛЕДНИЕ ИЗМЕНЕНИЯ В РЕПОЗИТОРИИ ===',
        gitContext.git_log ? `Git log (последние 30):\n${gitContext.git_log}` : '',
        gitContext.changed_files ? `Изменённые файлы (последние 10 коммитов):\n${gitContext.changed_files}` : '',
      ].filter(Boolean).join('\n')
    : '';

  const apiRoutesSection = apiRoutesList
    ? `=== СУЩЕСТВУЮЩИЕ API РОУТЫ (проверяй перед предложением нового) ===\n${apiRoutesList}`
    : '';

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: innovatorSystemPrompt(),
    },
    {
      role: 'user',
      content: `Ниже контекст платформы. Используй секции по назначению:
- ПРАВИЛА КОДОВОЙ БАЗЫ / ИНВЕНТАРЬ / API-роуты / lib-файлы — это ТЕКУЩЕЕ состояние. files_to_change бери отсюда; пробелы здесь = источник предложений.
- МОИ ПРЕДЫДУЩИЕ ЗАПУСКИ / ОТКРЫТЫЕ ЗАДАЧИ / РЕАЛИЗОВАННЫЕ — это ТАБУ на дубли: ничего близкого к ним не предлагай.
- РАЗВЕДДАННЫЕ и СТАТИСТИКА — это ТРИГГЕРЫ: ищи тут проблемы. Нулевые или аномальные цифры (напр. 0 подтверждённых броней, 0 маршрутов с geometry) — сильный сигнал, разбери их.

${repoContext}

${apiRoutesSection}

=== РАЗВЕДДАННЫЕ ИЗ BRAIN ===
${wrapUntrusted('разведка', intelContext)}

=== СТАТИСТИКА ПЛАТФОРМЫ ЗА 7 ДНЕЙ ===
${platformWeekPromptLines(platformStats).join('\n')}
${gitSection}

Прежде чем писать JSON, мысленно выбери 2-3 САМЫХ ОСТРЫХ триггера выше (не общие идеи). Для каждого проверь: (а) нет ли уже такого в открытых/закрытых задачах и прошлых запусках, (б) что все пути в files_to_change есть в списках выше (новых файлов не предлагай), (в) что why ссылается на дословный факт из контекста. Если острых триггеров меньше трёх — верни меньше предложений, не добивай водой. Если в контексте недостаточно данных для предложения — верни пустой массив [].

Ответь ТОЛЬКО JSON-массивом, без markdown и без текста вокруг.`,
    },
  ];

  try {
    // Opus (anthropic/*) недоступен из РФ: прод-крон (Timeweb) бил в
    // заблокированный OpenRouter/Anthropic-роут, вызов падал — эволюция
    // переставала рождать предложения. Отсюда путь через достижимых из РФ.
    //
    // Первой ступенью здесь стоит Qwen (DashScope, сильнейшая модель из
    // каталога). Снимался 08.09 — ключ был отвергнут в обоих регионах, и
    // ступень, которая всегда возвращает null, была лишним кругом. Возвращён
    // 24.09 решением владельца после пополнения баланса (проба 571: ключ
    // принят). Если снова начнёт отказывать — причина уходит в failure-trace
    // и видна в diag ниже, а не пропадает.
    //
    // 3000 токенов, а не умолчание 800 (05.09): три предложения с шагами и
    // критериями по-русски — это 2500-4000 знаков JSON, и на 800 токенах
    // ответ рвался на позиции ~2440 (прогон 389: «JSON.parse упал: Expected
    // ',' or '}'»). Обрыв — не ошибка модели, а наш потолок. Потолок обязан
    // стоять у того, кто РЕАЛЬНО отвечает: когда он был поднят только у Qwen,
    // запасной путь всё равно рвался на позиции 2437 (прогон 390).
    //
    // `deepThinking: false` — правка 12.09 после разбора панели: подъём 05.09
    // (800→3000) НЕ вылечил обрыв, он сдвинул позицию отказа с ~2440 до ~2527
    // символов — на две тысячи двести добавленных токенов ответ вырос меньше
    // чем на 100 знаков. Значит бюджет уходил не в ответ, а в РАЗМЫШЛЕНИЕ:
    // `deepThinkingBudget` калибровался по короткой задаче (575-686 знаков
    // рассуждения) и растягивается под многошаговый анализ конкурентных
    // триггеров куда шире. Здесь размышление не нужно ценой полноты: JSON
    // проверяет ОТДЕЛЬНЫЙ LLM-критик ниже (criticReviewProposal), и полный,
    // но менее «обдуманный» ответ надёжнее нуля предложений после обрыва.
    // Третий подъём голого maxTokens повторил бы ту же догадку без причины
    // ждать другого исхода — см. docstring `callAIQuality` в providers.ts.
    //
    // Отказ приходит null, а не строкой-извинением: иначе он уезжает в разбор
    // и превращается в «нет JSON-массива» (экран владельца 04.09).
    // Потолок 3000 — у ОБЕИХ ступеней: поднятый у одной Qwen, он не спасал
    // запасной путь (прогон 390).
    const qwen = await callQwen(messages, { maxTokens: 3000 });
    const raw = qwen?.trim() ? qwen : await callAIQualityOrNull(messages, { maxTokens: 3000, deepThinking: false });
    const model_used = qwen?.trim() ? 'qwen' : 'quality';
    if (raw === null) {
      const why = describeRecentAiFailures() ?? 'причины не записаны';
      console.error(`[scout-innovator] Phase 1 (модель=${model_used}): провайдеры отказали — ${why}`);
      return { proposals: [], diag: `модель=${model_used}: не ответил ни один провайдер (${why})`, modelUsed: model_used };
    }
    const { proposals, diag } = parseProposalsResponse(raw);
    if (proposals.length === 0) {
      console.error(`[scout-innovator] Phase 1 (модель=${model_used}): ${diag}`);
    }
    return { proposals, diag: `модель=${model_used}: ${diag}`, modelUsed: model_used };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[scout-innovator] Phase 1 AI call failed:', msg);
    return { proposals: [], diag: `исключение в AI-вызове: ${msg}`, modelUsed: 'none' };
  }
}

function formatTelegramMessage(
  proposals: StructuredProposal[],
  dateKey: string,
  platformStats: PlatformWeekRead,
): string {
  const lines: string[] = [
    `<b>Scout-Innovator ${dateKey}</b>`,
    '',
    '<b>Предложения:</b>',
  ];

  proposals.forEach((p, i) => {
    lines.push(`${i + 1}. <b>${p.title}</b> [${p.complexity}]`);
    lines.push(`   ${p.why}`);
    if (p.files_to_change.length > 0) {
      lines.push(`   Файлы: ${p.files_to_change.slice(0, 3).join(', ')}`);
    }
    lines.push('');
  });

  lines.push(platformWeekLine(platformStats));

  return lines.join('\n');
}

/**
 * Три исхода ревью, а не два (issue #1724).
 *
 * Fail-open остаётся политикой: гейт не имеет права обнулить выдачу, когда
 * критик молчит. Но «одобрено» и «не смог оценить» приходили вызывающему
 * ОДИНАКОВЫМ `approved: true`, и разница жила в строке reason, которую никто
 * не разбирал. Issue по неоценённому предложению выглядел точно так же, как
 * прошедший ревью, и человек в очереди этой разницы не видел.
 *
 * Соседний scout-ai-features уже считает `criticSilent` и различает
 * critic_unavailable от critic_rejected_all — здесь то же самое.
 */
export type CriticVerdict =
  | { verdict: 'approved'; reason: string }
  | { verdict: 'rejected'; reason: string }
  /** Критик не ответил или ответил неразбираемым — предложение НЕ проверено. */
  | { verdict: 'unknown'; reason: string };

/** Пропускаем всё, кроме явного отказа: политика fail-open не меняется. */
export function criticPasses(v: CriticVerdict): boolean {
  return v.verdict !== 'rejected';
}

/**
 * Critic-gate (Roitman §24.6.2 reflection / §24.8.5 против amplification):
 * дешёвая вторая пара глаз ПЕРЕД созданием Issue. Отсеивает предложения,
 * нарушающие жёсткие правила CLAUDE.md или уже реализованные.
 */
export async function criticReviewProposal(
  p: StructuredProposal,
  codebaseRules: string,
  closedIssues: string,
  libFilesList: string,
): Promise<CriticVerdict> {
  const prompt = `Ты — строгий ревьюер предложений для платформы. Реши, можно ли создавать задачу.

ПРЕДЛОЖЕНИЕ:
Заголовок: ${p.title}
Зачем: ${p.why}
Файлы: ${(p.files_to_change ?? []).join(', ')}
Шаги: ${(p.implementation_steps ?? []).join('; ')}

ОТКЛОНИ (approved=false), если предложение:
- трогает защищённые области ради рефактора (middleware.ts, lib/auth.ts, app/api/payments/, app/api/safety/sos);
- использует устаревшее (таблицы bookings/tours вместо operator_*, прямая запись в agent_route_knowledge вместо places/kamchatka_routes, импорт pool по умолчанию, прямые вызовы провайдеров вместо waterfall);
- меняет схему БД без миграции;
- по сути УЖЕ реализовано (см. закрытые issues / существующие файлы lib ниже);
- расплывчато и не имеет проверяемого критерия приёмки.
Иначе approved=true.

=== ПРАВИЛА (CLAUDE.md, выдержка) ===
${codebaseRules.slice(0, 2500)}

=== УЖЕ РЕАЛИЗОВАНО (закрытые issues) ===
${closedIssues.slice(0, 1500)}

=== СУЩЕСТВУЮЩИЕ ФАЙЛЫ lib/ ===
${libFilesList.slice(0, 1500)}

Верни ТОЛЬКО JSON: {"approved": true|false, "reason": "<кратко почему>"}`;

  try {
    const raw = await callAIFast([{ role: 'user' as const, content: prompt }]);
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) {
      logSwallowedFailure('scout-innovator', 'критик вернул не JSON', new Error(raw.slice(0, 200)));
      return { verdict: 'unknown', reason: 'критик ответил не JSON' };
    }
    const parsed = JSON.parse(m[0]) as { approved?: unknown; reason?: unknown };
    const reason = typeof parsed.reason === 'string' ? parsed.reason : '';
    // Только явное false — отказ. Всё прочее (включая отсутствующее поле)
    // означает, что вердикта не было: это не одобрение.
    if (parsed.approved === false) return { verdict: 'rejected', reason };
    if (parsed.approved === true) return { verdict: 'approved', reason };
    logSwallowedFailure('scout-innovator', 'критик не вернул approved', new Error(m[0].slice(0, 200)));
    return { verdict: 'unknown', reason: 'критик не назвал вердикт' };
  } catch (err) {
    // Немота критика (провайдер лёг, ключ кончился) раньше не попадала никуда.
    logSwallowedFailure('scout-innovator', 'критик предложений', err);
    return { verdict: 'unknown', reason: err instanceof Error ? err.message : 'ошибка вызова' };
  }
}

// ── Task-locking: кросс-прогонный дедуп предложений (Roitman §24.8.2) ─────────

const LOCK_TYPE = 'proposal_lock';
const LOCK_KEY = 'recent';
const LOCK_CAP = 60;
const LOCK_TTL_DAYS = 21;

/** Похоже ли название на одно из existing (Jaccard ≥ threshold). Чистая функция. */
export function isDuplicateTitle(title: string, existing: string[], threshold = 0.5): boolean {
  return existing.some(t => jaccardSimilarity(title, t) >= threshold);
}

/** Персистентный набор недавно созданных предложений (живёт между прогонами). */
async function loadProposalLocks(): Promise<string[]> {
  try {
    const e = await agentMemory.get('scout-innovator', LOCK_TYPE, LOCK_KEY);
    const titles = (e?.value as { titles?: unknown })?.titles;
    return Array.isArray(titles) ? titles.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function saveProposalLocks(titles: string[]): Promise<void> {
  try {
    await agentMemory.remember({
      agent_id: 'scout-innovator',
      memory_type: LOCK_TYPE,
      key: LOCK_KEY,
      value: { titles: titles.slice(-LOCK_CAP) },
      source: 'scout-innovator',
      expires_at: new Date(Date.now() + LOCK_TTL_DAYS * 24 * 60 * 60 * 1000),
    });
  } catch {
    /* не критично — лок лишь снижает повторы */
  }
}

async function createGitHubIssue(
  p: StructuredProposal,
  dateKey: string,
  /** Критик не смог оценить предложение — причина. null — оценил. */
  uncheckedReason: string | null = null,
  /** Рука стартует сама — только при SCOUT_AUTOPR=1 (lib/agents/scout-proposal-issue). */
  autoRun: boolean = false,
): Promise<string | null> {
  const token = process.env.GITHUB_ISSUES_TOKEN;
  const repo = 'tourhabk-ui/pos';
  if (!token) return null;

  const issue = buildProposalIssue(p, { dateKey, uncheckedReason, autoRun });

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify(issue),
    });
    if (!res.ok) return null;
    const data = await res.json() as { html_url?: string };
    return data.html_url ?? null;
  } catch {
    return null;
  }
}

async function tgSend(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return false;
  try {
    const res = await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: repairTelegramHtml(text, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    const data = await res.json() as { ok: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

export async function runScoutInnovator(
  gitContext?: { git_log?: string; changed_files?: string },
): Promise<ScoutInnovatorResult> {
  const start = Date.now();
  const dateKey = new Date().toISOString().slice(0, 10);

  // 0. Warm-up: write today's platform briefing FIRST so other agents can read it,
  //    then read own run history so Opus knows what Scout-Innovator has done before.
  await writeDailyBriefing(gitContext?.git_log);
  const selfBriefing = await readAgentBriefing('scout-innovator');

  // 1. Читаем всё параллельно: разведка, статистика, контекст репо
  const [
    intelPages,
    scoutPages,
    codebaseRules,
    openIssues,
    closedIssues,
    inventoryStr,
    repoFiles,
  ] = await Promise.all([
    knowledgeBase.list({ type: 'intel', limit: 5 }),
    knowledgeBase.search('scout digest дайджест', { limit: 3 }),
    readCodebaseRules(),
    readGitHubIssues('open'),
    readGitHubIssues('closed'),
    readPlatformInventory(),
    loadRepoFiles(),
  ]);
  // Реальное дерево файлов (манифест сборки на проде, ФС локально). Без него
  // сверять предложения не с чем — issue не заводим вовсе (см. ниже).
  const apiRoutesList = repoFiles ? apiRoutesFromFiles(repoFiles).join('\n') : '';
  const libFilesList = repoFiles ? realFileListForPrompt(repoFiles) : '';

  const allPages = [...intelPages, ...scoutPages].slice(0, 6);

  // 2. Платформа за 7 дней — одна выборка с правилом витрины (#2767);
  // отказ базы остаётся отказом, а не нулями.
  const platformStats = await loadPlatformWeekStats();

  if (allPages.length === 0) {
    console.error('[scout-innovator] No intel data in Brain — skipping');
    return {
      proposals_count: 0,
      skipped_duplicates: 0,
      sent_to_tg: false,
      intel_entries: 0,
      duration_ms: Date.now() - start,
      issues_created: [],
    };
  }

  // 3. Строим контекст
  const intelContext = intelForPrompt(allPages);

  const repoContext = [
    codebaseRules ? `=== ПРАВИЛА КОДОВОЙ БАЗЫ (CLAUDE.md) ===\n${codebaseRules}` : '',
    inventoryStr ? `=== ИНВЕНТАРЬ ПЛАТФОРМЫ ===\n${inventoryStr}` : '',
    libFilesList ? `=== СУЩЕСТВУЮЩИЕ ФАЙЛЫ В lib/ ===\n${libFilesList}\nПравило: новых файлов не предлагай — расширяй существующий из списка выше.` : '',
    selfBriefing.recentRuns ? `=== МОИ ПРЕДЫДУЩИЕ ЗАПУСКИ (не повторять уже созданные предложения) ===\n${selfBriefing.recentRuns}` : '',
    openIssues ? `=== УЖЕ ОТКРЫТЫЕ ЗАДАЧИ (agent-proposal issues, не дублировать) ===\n${openIssues}` : '',
    closedIssues ? `=== УЖЕ РЕАЛИЗОВАННЫЕ ПРЕДЛОЖЕНИЯ (закрытые issues) ===\n${closedIssues}` : '',
  ].filter(Boolean).join('\n\n');

  // 4. Phase 1 — генерируем структурированные предложения (JSON)
  const { proposals: rawProposals, diag: phase1Diag } = await generateStructuredProposals(
    repoContext,
    intelContext,
    platformStats,
    apiRoutesList,
    gitContext,
  );

  if (rawProposals.length === 0) {
    return {
      proposals_count: 0,
      skipped_duplicates: 0,
      sent_to_tg: false,
      intel_entries: allPages.length,
      duration_ms: Date.now() - start,
      issues_created: [],
      phase1_diag: phase1Diag,
    };
  }

  // Список открытых задач НЕ ПРОЧИТАН — дедуп сделать не из чего.
  //
  // Раньше отказ приходил пустой строкой и был неотличим от «открытых задач
  // нет»: дедуп молча выключался, и агент заводил то, что уже открыто
  // (находка аудита 08.09). Заводить вслепую хуже, чем пропустить прогон:
  // мусор в трекере разгребает человек.
  if (openIssues === null) {
    console.error('[scout-innovator] дедуп не выполнен: список открытых задач недоступен');
    return {
      proposals_count: 0,
      skipped_duplicates: 0,
      sent_to_tg: false,
      intel_entries: allPages.length,
      duration_ms: Date.now() - start,
      issues_created: [],
      phase1_diag: `${phase1Diag}; список открытых задач НЕДОСТУПЕН — дедуп не выполнен, issue не создавались`,
    };
  }

  // Code-level dedup: filter proposals similar to existing open GitHub Issues.
  // Prompt says "don't repeat" but LLM isn't reliable — code decides.
  const openTitles = openIssues
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim())
    .filter(Boolean);

  // Task-locking (§24.8.2): дедуп не только против открытых issues, но и против
  // персистентного набора недавно созданных предложений — чтобы то же самое не
  // предлагалось заново после закрытия issue. Детерминированный backstop к critic-gate.
  const locks = await loadProposalLocks();
  // Закрытые задачи тоже блокируют: закрытое «не будем делать» не должно
  // возвращаться новым issue под чуть другим заголовком.
  const closedTitles = (closedIssues ?? '')
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim())
    .filter(Boolean);
  const blockTitles = [...openTitles, ...closedTitles, ...locks];
  const deduped = rawProposals.filter((p) => !isDuplicateTitle(p.title, blockTitles));
  const skipped_duplicates = rawProposals.length - deduped.length;

  // Сверка с реальным кодом (#2898/#2904): несуществующий файл или /api/...
  // — предложение не идёт дальше. Дерева нет — не заводим ничего.
  if (!repoFiles) {
    return {
      proposals_count: 0,
      skipped_duplicates,
      sent_to_tg: false,
      intel_entries: allPages.length,
      duration_ms: Date.now() - start,
      issues_created: [],
      phase1_diag: `${phase1Diag}; список файлов репо НЕДОСТУПЕН — пути не сверить, issue не создавались`,
    };
  }
  const grounded: StructuredProposal[] = [];
  const pathSkips: string[] = [];
  for (const p of deduped) {
    const check = validateProposalPaths(p, repoFiles);
    if (check.kind === 'ok') grounded.push(check.proposal);
    else {
      pathSkips.push(`${p.title}: ${check.reason}`);
      console.error(`[scout-innovator] пропуск (нереальный код): ${p.title} — ${check.reason}`);
    }
  }

  // Critic-gate: вторая пара глаз перед созданием Issue (fail-open, параллельно)
  const verdicts = await Promise.all(
    grounded.map((p) => criticReviewProposal(p, codebaseRules, closedIssues ?? '', libFilesList)),
  );
  const passing = grounded
    .map((p, i) => ({ p, v: verdicts[i] }))
    .filter(({ v }) => criticPasses(v));
  const proposals = passing.map(({ p }) => p);
  // Непроверенность едет ВМЕСТЕ с предложением до самого тела issue: там её
  // и увидит человек, разбирающий очередь.
  const uncheckedReason = new Map<string, string>();
  for (const { p, v } of passing) {
    if (v.verdict === 'unknown') uncheckedReason.set(p.title, v.reason);
  }
  const skipped_by_critic = grounded.length - proposals.length;
  verdicts.forEach((v, i) => {
    if (v.verdict === 'rejected') console.error(`[scout-innovator] critic отклонил: ${grounded[i].title} — ${v.reason}`);
  });

  if (proposals.length === 0) {
    return {
      proposals_count: 0,
      skipped_duplicates,
      skipped_by_critic,
      sent_to_tg: false,
      intel_entries: allPages.length,
      duration_ms: Date.now() - start,
      issues_created: [],
      phase1_diag: `${phase1Diag}; после дедупа/сверки/критика осталось 0 (dup=${skipped_duplicates}, paths=${pathSkips.length}, critic=${skipped_by_critic})${pathSkips.length > 0 ? `; ${pathSkips[0].slice(0, 200)}` : ''}`,
    };
  }

  // 5. Phase 2 — форматируем для Telegram
  const tgMessage = formatTelegramMessage(proposals, dateKey, platformStats);

  // 6. Сохраняем в Brain
  try {
    await knowledgeBase.upsert({
      slug: `proposals/${dateKey}`,
      type: 'decision',
      title: `Scout-Innovator предложения ${dateKey}`,
      compiled_truth: tgMessage,
      metadata: {
        intel_entries: allPages.length,
        bookings_week: platformStats.kind === 'ok' ? platformStats.stats.bookings_week : null,
        generated_at: dateKey,
        proposals_count: proposals.length,
        skipped_duplicates,
        skipped_by_critic,
      },
      agent_id: 'scout-innovator',
    });
  } catch (err) {
    console.error('[scout-innovator] Failed to save to Brain:', err);
  }

  // 7. Telegram
  const sent = await tgSend(tgMessage);

  // 8. GitHub Issues — каждое предложение → задача для агента-кодера
  const issueUrls: string[] = [];
  const createdTitles: string[] = [];
  const autoRun = scoutAutoPrEnabled();

  for (const p of proposals) {
    const url = await createGitHubIssue(p, dateKey, uncheckedReason.get(p.title) ?? null, autoRun);
    if (url) {
      issueUrls.push(url);
      createdTitles.push(p.title);
      // Без выключателя рука сама не начнёт — владельцу это сказано прямо.
      await tgSend(autoRun
        ? `<b>Создана задача для кодера</b>\n${p.title}\n${url}`
        : `<b>Создана задача — ждёт вашей метки ${HAND_LABEL}</b>\nРука сама не начнёт.\n${p.title}\n${url}`);
    }
  }

  // Обновляем лок: добавляем созданные предложения, чтобы не повторять их в будущих прогонах
  if (createdTitles.length > 0) {
    await saveProposalLocks([...locks, ...createdTitles]);
  }

  // Диагностика этапа создания Issues: если предложения были, а issue не создано —
  // почти всегда отсутствует GITHUB_ISSUES_TOKEN на проде либо GitHub API отказал.
  let issuesDiag = `${phase1Diag}; к созданию: ${proposals.length}, создано issue: ${issueUrls.length}`;
  if (proposals.length > 0 && issueUrls.length === 0) {
    issuesDiag += process.env.GITHUB_ISSUES_TOKEN
      ? '; GITHUB_ISSUES_TOKEN есть, но GitHub API вернул ошибку'
      : '; GITHUB_ISSUES_TOKEN НЕ задан на проде — issue не создаётся';
  }

  return {
    proposals_count: proposals.length,
    skipped_duplicates,
    skipped_by_critic,
    sent_to_tg: sent,
    intel_entries: allPages.length,
    duration_ms: Date.now() - start,
    issues_created: issueUrls,
    phase1_diag: issuesDiag,
  };
}
