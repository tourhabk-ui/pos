/**
 * CodeChangeExecutor — исполняет code_change инициативы через GitHub API.
 *
 * Flow:
 *   1. AI#1: определяет file_path из описания инициативы
 *   2. GitHub API: получаем текущий контент файла + SHA
 *   3. AI#2: генерирует полный новый контент файла
 *   4. GitHub API: создаём ветку agent/code-{id}
 *   5. GitHub API: обновляем файл (коммит на ветке)
 *   6. GitHub API: создаём Pull Request
 *   7. Telegram: уведомление с ссылкой на PR
 *
 * Env vars required:
 *   GITHUB_TOKEN  — Personal Access Token (repo scope)
 *   GITHUB_OWNER  — "tourhabk-ui"
 *   GITHUB_REPO   — "pos"
 */

import { callAIWithModelDirect } from '@/lib/ai/providers';
import { getModelForAgent } from '@/lib/ai/agent-models';
import type { ExecutionTask, ExecutionResult } from '../initiative-executor';
import type { ChatMessage } from '@/lib/ai/prompts';
import { AGENT_PROMPT_ALLOWED_HINT, AGENT_PROMPT_FORBIDDEN_HINT, judgeCodeChangePath } from '../code-change-paths';
import { judgeAgentEdit, judgeEditableBase, judgeNewFilePath } from '../code-change-literal-edit';

// Запретные пути — один сторож: lib/agents/execution/code-change-paths.ts
// (зоны §7 из scripts/protected-zones.mjs + закрытое для агента сверх них).
// Путь проверяется нормализованным, дальше в GitHub API идёт только он.

// Максимальный размер файла для AI-обработки (символов)
const MAX_FILE_CHARS = 40_000;

// ── GitHub API helpers ─────────────────────────────────────────────────────────

function ghHeaders(): Record<string, string> {
  return {
    'Authorization':        `Bearer ${process.env.GITHUB_TOKEN}`,
    'Accept':               'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type':         'application/json',
  };
}

function ghOwner(): string {
  return process.env.GITHUB_OWNER ?? 'tourhabk-ui';
}

function ghBase(): string {
  const repo = process.env.GITHUB_REPO ?? 'pos';
  return `https://api.github.com/repos/${ghOwner()}/${repo}`;
}

/**
 * Эффект «создать PR» разрешим на GitHub-специфичном факте: ветка
 * агента детерминирована по approval_id (agent/code-<id8>,
 * agent/new-page-<id8>), а GitHub допускает выборку открытых PR по имени
 * ветки. Крах между успешным созданием PR и записью этого факта в
 * agent_effects (P3, 922) больше не значит «начинай с чистого листа»:
 * повтор находит уже открытый PR и использует его вместо второй попытки
 * (которая всё равно упала бы на создании уже существующей ветки).
 *
 * Fail-open: ошибка самого запроса — сеть, транзиентный сбой GitHub — не
 * должна блокировать создание PR совсем; лог есть, попытка идёт как раньше.
 */
async function findOpenPrByBranch(branchName: string): Promise<{ number: number; html_url: string } | null> {
  try {
    const prs = await ghGet<Array<{ number: number; html_url: string }>>(
      `/pulls?head=${encodeURIComponent(`${ghOwner()}:${branchName}`)}&state=open`,
    );
    return prs[0] ?? null;
  } catch (err) {
    console.error('[code-change] проверка существующего PR по ветке не выполнена:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function ghGet<T>(path: string): Promise<T> {
  const res = await fetch(`${ghBase()}${path}`, { headers: ghHeaders() });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub GET ${path} → ${res.status}: ${body.substring(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

async function ghPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${ghBase()}${path}`, {
    method: 'POST', headers: ghHeaders(), body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`GitHub POST ${path} → ${res.status}: ${err.substring(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

async function ghPut<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${ghBase()}${path}`, {
    method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`GitHub PUT ${path} → ${res.status}: ${err.substring(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

// ── AI helpers ─────────────────────────────────────────────────────────────────

const MODEL     = getModelForAgent('vibe_coder');
const NEW_MODEL = getModelForAgent('vibe_coder');

/** AI#1 — определить какой файл нужно изменить */
async function identifyTargetFile(description: string): Promise<string> {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `Ты анализируешь задание на изменение кода в проекте KamchatourHub (TourHab) — Next.js 15 App Router / TypeScript strict. Платформа туризма Камчатки, главная цель — безопасность туристов.

Агент правит ТОЛЬКО публичную презентацию. Разрешено: ${AGENT_PROMPT_ALLOWED_HINT}.

Верни ТОЛЬКО путь к файлу относительно корня репозитория (например: components/faq/FaqList.tsx).
Без объяснений, без markdown, только путь.

НИКОГДА не предлагай закрытое: ${AGENT_PROMPT_FORBIDDEN_HINT}. Если задание требует хоть одного закрытого файла или файла вне разрешённого — верни "UNKNOWN".
Если не можешь однозначно определить файл — верни "UNKNOWN" (лучше отказаться, чем угадать неверный файл).`,
    },
    {
      role: 'user',
      content: `Задание: ${description}`,
    },
  ];

  const result = await callAIWithModelDirect(messages, MODEL);
  return result.trim().replace(/^["'`]|["'`]$/g, '');
}

/** AI#2 — сгенерировать новый контент файла */
async function generateNewFileContent(
  filePath: string,
  currentContent: string,
  description: string,
): Promise<string> {
  const truncated = currentContent.length > MAX_FILE_CHARS
    ? currentContent.substring(0, MAX_FILE_CHARS) + '\n// ... (truncated)'
    : currentContent;

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `Ты редактор текстов сайта KamchatourHub (TourHab) — туризм Камчатки, приоритет №1 — безопасность туристов.
Тебе дан текущий файл и задание. Верни ПОЛНЫЙ файл, изменив ТОЛЬКО текст.

Код ты не пишешь и не меняешь. Файл проверяется сравнением дерева разбора «до» и «после»: любое отличие, кроме текста, — отказ всей правки.

МЕНЯТЬ МОЖНО ТОЛЬКО:
- текст между тегами JSX;
- значения строк: заголовки, описания, подписи, alt, title, placeholder, aria-label, className;
- ссылки на странице сайта: начинаются с «/» или «#» (внешние — только https://, mailto:, tel:).

НЕЛЬЗЯ (будет отказ): добавлять, удалять, переименовывать и переставлять теги, атрибуты, импорты, экспорты, переменные, функции, типы, ключи объектов, числа, условия; менять комментарии; менять type, rel, name, value, target, method, as, content; трогать «use client», аргументы вызовов (fetch, import, new URL), содержимое script/style/dangerouslySetInnerHTML; вставлять HTML-теги в строки, javascript:, data:, on…=.

ФОРМАТ:
- Только содержимое файла, без markdown и без тройных кавычек-ограждений
- Всё, что не относится к заданию, оставь ДОСЛОВНО, включая пробелы, запятые и точки с запятой
- Шаблонные строки с подстановкой \${…} не трогай; меняй только обычные строки

САМОПРОВЕРКА: если задание требует чего-то, кроме правки текста (логика, стили, новые элементы, авторизация, платежи, SOS), — верни файл без изменений.`,
    },
    {
      role: 'user',
      content: `Файл: ${filePath}\n\nЗадание: ${description}\n\nТекущий контент:\n${truncated}`,
    },
  ];

  return callAIWithModelDirect(messages, MODEL);
}

// ── Main executor ─────────────────────────────────────────────────────────────

export async function executeCodeChange(task: ExecutionTask): Promise<ExecutionResult> {
  const changes: string[] = [];
  const errors:  string[] = [];

  // Guard: need GitHub token
  if (!process.env.GITHUB_TOKEN) {
    return {
      success:              false,
      changes_made:         [],
      errors:               ['GITHUB_TOKEN не настроен. Добавь в переменные окружения Timeweb Cloud.'],
      rollback_available:   false,
      verification_passed:  false,
    };
  }

  try {
    const fullDescription = typeof task.context.full_description === 'string'
      ? task.context.full_description
      : task.description;

    // ── Step 1: AI identifies file to modify ───────────────────────────────────
    let filePath = typeof task.context.file_path === 'string'
      ? task.context.file_path
      : await identifyTargetFile(fullDescription);

    if (!filePath || filePath === 'UNKNOWN') {
      throw new Error(`AI не смог определить целевой файл из описания: "${fullDescription.substring(0, 100)}"`);
    }

    // Security check: нормализация и запретные пути (зоны §7 + закрытое для агента)
    const pathVerdict = judgeCodeChangePath(filePath);
    if (!pathVerdict.ok) {
      throw new Error(`Попытка изменить запрещённый файл: ${filePath} — ${pathVerdict.reason}`);
    }
    filePath = pathVerdict.path;

    changes.push(`Целевой файл: ${filePath}`);

    // ── Step 2: Fetch current file from GitHub ─────────────────────────────────
    // «До» для сравнения — всегда базовая ветка (ref=main), а не ввод агента. Ветка правки
    // создаётся из того же main, а PUT идёт с sha этого файла: если main успел уйти вперёд,
    // GitHub отвечает 409, а не молча перезаписывает.
    const fileData = await ghGet<{ content?: string; sha: string; size: number; encoding?: string }>(
      `/contents/${filePath}?ref=main`
    );

    if (typeof fileData.content !== 'string' || fileData.content === '' || (fileData.encoding !== undefined && fileData.encoding !== 'base64')) {
      throw new Error(`Исходник ${filePath} из базовой ветки не получен (файл больше 1 МБ или не текст) — правка невозможна`);
    }
    const currentContent = Buffer.from(fileData.content.replace(/\n/g, ''), 'base64').toString('utf-8');
    // Файл, уже тянущий серверный слой (db, auth, payments, process.env, "use server"),
    // — не презентация: агент его не правит.
    const currentVerdict = judgeEditableBase(filePath, currentContent);
    if (!currentVerdict.ok) {
      throw new Error(`Файл с серверной логикой агент не правит (${filePath}): ${currentVerdict.reason}`);
    }
    if (currentContent.length > MAX_FILE_CHARS) {
      throw new Error(`Файл ${filePath} длиннее ${MAX_FILE_CHARS} символов: модель получила бы обрезок, а сравнение «до/после» требует файл целиком — правка невозможна`);
    }
    changes.push(`Файл получен (${Math.round(currentContent.length / 1024)}KB, SHA: ${fileData.sha.substring(0, 7)})`);

    // ── Step 3: AI generates new file content ──────────────────────────────────
    const newContent = await generateNewFileContent(filePath, currentContent, fullDescription);

    if (!newContent || newContent.length < 50) {
      throw new Error('AI вернул пустой или слишком короткий файл');
    }

    // Побайтное равенство — не правка: без ветки, коммита и PR.
    if (newContent === currentContent) {
      return {
        success:              true,
        changes_made:         ['AI пришёл к выводу что изменения не нужны — файл уже корректен'],
        errors:               [],
        rollback_available:   false,
        verification_passed:  true,
      };
    }

    // Круг 12: любое отличие хотя бы в один байт — отказ, ветка не создаётся.
    const newVerdict = judgeAgentEdit({ path: filePath, base: currentContent, next: newContent });
    if (!newVerdict.ok) {
      throw new Error(`Правка отклонена сторожем содержимого: ${newVerdict.reason}`);
    }

    // ── Guard: reject markdown contamination ──────────────────────────────────
    // AI sometimes wraps output in ```typescript ... ``` code fences which
    // would make the file invalid TypeScript and break the build.
    const stripped = newContent.trimStart();
    if (stripped.startsWith('```')) {
      throw new Error('AI обернул ответ в markdown code fence (```). Файл не был создан. Нужна повторная попытка с другим промптом.');
    }
    // Also reject if large portion of the original code went missing (>40% shorter)
    if (currentContent.length > 500 && newContent.length < currentContent.length * 0.6) {
      throw new Error(
        `AI удалил слишком много кода: было ${currentContent.length} символов, стало ${newContent.length} (${Math.round(newContent.length / currentContent.length * 100)}%). Отклонено как деструктивное изменение.`
      );
    }

    changes.push(`Новый контент сгенерирован (${Math.round(newContent.length / 1024)}KB)`);

    // ── Step 4: Create branch (или найти уже открытый PR по ней) ────────────────
    const branchName = `agent/code-${task.approval_id.substring(0, 8)}`;
    const existingPr = await findOpenPrByBranch(branchName);

    let pr: { number: number; html_url: string };
    if (existingPr) {
      pr = existingPr;
      changes.push(`Ветка ${branchName} уже вела открытый PR — использован #${pr.number} вместо повторного создания`);
    } else {
      const mainRef = await ghGet<{ object: { sha: string } }>('/git/refs/heads/main');
      await ghPost('/git/refs', {
        ref: `refs/heads/${branchName}`,
        sha: mainRef.object.sha,
      });

      changes.push(`Ветка: ${branchName}`);

      // ── Step 5: Commit updated file to branch ──────────────────────────────────
      const newContentB64 = Buffer.from(newContent).toString('base64');
      const commitMsg = `feat(agent): ${fullDescription.substring(0, 60)}`;

      await ghPut(`/contents/${filePath}`, {
        message: commitMsg,
        content: newContentB64,
        sha:     fileData.sha,
        branch:  branchName,
      });

      changes.push(`Коммит: "${commitMsg}"`);

      // ── Step 6: Create Pull Request ────────────────────────────────────────────
      pr = await ghPost<{ number: number; html_url: string }>('/pulls', {
      title: `[AI vibe_coder] ${fullDescription.substring(0, 72)}`,
      body:  [
        '## AI-инициатива от совета директоров',
        '',
        `**Агент:** AI Разработчик (vibe_coder)`,
        `**Approval ID:** \`${task.approval_id}\``,
        `**Файл:** \`${filePath}\``,
        '',
        '## Задание',
        fullDescription,
        '',
        '## Риск',
        'medium: правка одного файла агентом; поведение меняется только после merge человека.',
        '',
        '## Откат',
        'git revert squash-коммита этого PR; миграций нет.',
        '',
        '---',
        '*Создано автоматически. Проверь diff и нажми Merge если всё корректно.*',
        '*После мержа → автодеплой на Timeweb.*',
      ].join('\n'),
      head: branchName,
      base: 'main',
      });

      changes.push(`PR #${pr.number} создан → ${pr.html_url}`);
    }

    // Метка volcano-agent — по ней merge-gate ведёт readiness, карточку и
    // kernel-задачу code.merge. Отказ метки не роняет создание PR (§4.0:
    // не молчим — merge-gate доберёт PR sweep'ом по задаче ядра).
    await ghPost(`/issues/${pr.number}/labels`, { labels: ['volcano-agent'] })
      .catch((err) => console.error('[code-change] метка volcano-agent не поставлена:', err instanceof Error ? err.message : err));

    // ── Step 7: Telegram notification ─────────────────────────────────────────
    const tgToken  = process.env.TELEGRAM_BOT_TOKEN;
    const tgChatId = process.env.TELEGRAM_CHAT_ID;

    if (tgToken && tgChatId) {
      await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${tgToken}/sendMessage`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          chat_id:                  tgChatId,
          parse_mode:               'HTML',
          disable_web_page_preview: false,
          text: [
            '<b>AI Разработчик создал Pull Request</b>',
            '',
            `<b>Файл:</b> <code>${filePath}</code>`,
            `<b>Задача:</b> ${fullDescription.substring(0, 200)}`,
            '',
            `<a href="${pr.html_url}">Открыть PR #${pr.number} на GitHub</a>`,
            '',
            '<i>Проверь diff → нажми Merge → автодеплой запустится</i>',
          ].join('\n'),
        }),
      }).catch(() => null);
    }

    return {
      success:              true,
      changes_made:         changes,
      errors,
      rollback_available:   true, // PR можно закрыть без мержа — ветка удаляется
      verification_passed:  true,
    };

  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return {
      success:              false,
      changes_made:         changes,
      errors,
      rollback_available:   false,
      verification_passed:  false,
    };
  }
}

// ── New Page Creator ───────────────────────────────────────────────────────────

/** AI#1 — предложить путь для нового файла */
async function suggestNewFilePath(description: string): Promise<string> {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `Ты senior Next.js 15 разработчик платформы KamchatourHub (TourHab) — туризм Камчатки.
Тебе дано описание новой страницы. Предложи путь файла в Next.js 15 App Router.

Конвенции проекта:
- Страницы лежат в app/<сегмент>/page.tsx (server-компонент с metadata)
- Клиентская логика выносится в app/<сегмент>/_<Имя>Client.tsx
- Сегменты пути — kebab-case, латиница
- Карточки точек: app/places/[id]/; маршруты: app/routes/[id]/; туры: app/marketplace/tours/[id]/

Верни ТОЛЬКО путь (например: app/tours/eco-camp/page.tsx).
Без объяснений, без markdown, только путь.
Новая страница — только в разрешённом: ${AGENT_PROMPT_ALLOWED_HINT}. Не предлагай закрытое: ${AGENT_PROMPT_FORBIDDEN_HINT}. Если уместного места нет — верни "UNKNOWN".`,
    },
    {
      role: 'user',
      content: `Создать страницу: ${description}`,
    },
  ];

  const result = await callAIWithModelDirect(messages, NEW_MODEL);
  return result.trim().replace(/^["'`]|["'`]$/g, '');
}

/** AI#2 — сгенерировать полный контент нового файла */
async function generateNewPageContent(filePath: string, description: string): Promise<string> {
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: `Ты senior TypeScript/Next.js 15 разработчик премиальной туристической платформы KamchatourHub (TourHab) — Камчатка, приоритет — безопасность и доверие туриста.

Правила формата:
- Только код, без markdown, без тройных кавычек-ограждений
- TypeScript строгий: вместо any используй unknown + type guards

Дизайн-система (строго):
- Цвета только через CSS-токены: var(--accent), var(--ocean), var(--bg-primary), var(--bg-card), var(--text-primary), var(--text-secondary), var(--border), var(--danger), var(--success). Хардкод hex запрещён
- Шрифты: font-playfair для заголовков (крупно, text-4xl/text-5xl), Outfit для текста. Никаких импортов Google Fonts
- Иконки: только lucide-react. Эмодзи запрещены
- Запрещено: glassmorphism, backdrop-blur, bg-white/text-white и подобные white-классы, font-black (используй font-bold), rounded-2xl (используй rounded-lg)
- Анимации — только Tailwind transition-классы (transition-all duration-200), без @keyframes в компоненте
- Изображения — только из public/images/, не внешние плейсхолдеры и не unsplash-ссылки
- Используй DS-утилиты: ds-page, ds-card, ds-btn, ds-btn-primary, ds-h1, ds-section

Домен (не смешивай сущности):
- Точка/локация (places) — географический факт: вулкан, озеро, источник. Цены/брони тут запрещены
- Маршрут (kamchatka_routes) — путь, трек, снаряжение, регистрация МЧС
- Тур (operator_tours) — коммерция: цена, оператор, бронирование
Эстетика: тёплая, земная, природная (вулканы, медведи, океан, тайга). Не белый минимализм, не cyberpunk.`,
    },
    {
      role: 'user',
      content: `Создай полную Next.js 15 страницу для файла: ${filePath}\n\nОписание: ${description}`,
    },
  ];

  return callAIWithModelDirect(messages, NEW_MODEL);
}

/**
 * executeNewPageCreate — создаёт новую страницу через GitHub PR.
 * Отличие от executeCodeChange:
 *   - AI предлагает НОВЫЙ путь файла (не существующий)
 *   - Нет шага fetch существующего файла (нет SHA)
 *   - GitHub API: PUT без поля sha (создание, не обновление)
 */
export async function executeNewPageCreate(task: ExecutionTask): Promise<ExecutionResult> {
  const changes: string[] = [];
  const errors:  string[] = [];

  if (!process.env.GITHUB_TOKEN) {
    return {
      success:              false,
      changes_made:         [],
      errors:               ['GITHUB_TOKEN не настроен. Добавь в переменные окружения Timeweb Cloud.'],
      rollback_available:   false,
      verification_passed:  false,
    };
  }

  try {
    const fullDescription = typeof task.context.full_description === 'string'
      ? task.context.full_description
      : task.description;

    // ── Step 1: AI suggests new file path ──────────────────────────────────
    let filePath = typeof task.context.file_path === 'string'
      ? task.context.file_path
      : await suggestNewFilePath(fullDescription);

    if (!filePath || filePath === 'UNKNOWN') {
      throw new Error(`AI не смог предложить путь для страницы: "${fullDescription.substring(0, 100)}"`);
    }

    // Security check: нормализация и запретные пути (зоны §7 + закрытое для агента)
    const pathVerdict = judgeCodeChangePath(filePath);
    if (!pathVerdict.ok) {
      throw new Error(`Попытка создать файл в запрещённой директории: ${filePath} — ${pathVerdict.reason}`);
    }
    filePath = pathVerdict.path;

    // Файлы кода агент не создаёт: до обращения к модели.
    const newPathVerdict = judgeNewFilePath(filePath);
    if (!newPathVerdict.ok) {
      throw new Error(`Новый файл отклонён: ${filePath} — ${newPathVerdict.reason}`);
    }

    changes.push(`Новый файл: ${filePath}`);

    // ── Step 2: AI generates page content ─────────────────────────────────
    const newContent = await generateNewPageContent(filePath, fullDescription);

    if (!newContent || newContent.length < 50) {
      throw new Error('AI вернул пустой или слишком короткий компонент');
    }

    const newPageVerdict = judgeAgentEdit({ path: filePath, base: null, next: newContent });
    if (!newPageVerdict.ok) {
      throw new Error(`Новая страница отклонена сторожем содержимого: ${newPageVerdict.reason}`);
    }

    changes.push(`Контент сгенерирован (${Math.round(newContent.length / 1024)}KB)`);

    // ── Step 3: Create branch (или найти уже открытый PR по ней) ──────────
    const branchName = `agent/new-page-${task.approval_id.substring(0, 8)}`;
    const existingPr = await findOpenPrByBranch(branchName);

    let pr: { number: number; html_url: string };
    if (existingPr) {
      pr = existingPr;
      changes.push(`Ветка ${branchName} уже вела открытый PR — использован #${pr.number} вместо повторного создания`);
    } else {
      const mainRef = await ghGet<{ object: { sha: string } }>('/git/refs/heads/main');
      await ghPost('/git/refs', {
        ref: `refs/heads/${branchName}`,
        sha: mainRef.object.sha,
      });

      changes.push(`Ветка: ${branchName}`);

      // ── Step 4: Create new file on branch (no sha field) ─────────────────
      const newContentB64 = Buffer.from(newContent).toString('base64');
      const commitMsg = `feat(new-page): ${fullDescription.substring(0, 60)}`;

      await ghPut(`/contents/${filePath}`, {
        message: commitMsg,
        content: newContentB64,
        branch:  branchName,
        // No sha field — this is a CREATE, not an UPDATE
      });

      changes.push(`Коммит: "${commitMsg}"`);

      // ── Step 5: Create Pull Request ───────────────────────────────────────
      pr = await ghPost<{ number: number; html_url: string }>('/pulls', {
        title: `[AI new-page] ${fullDescription.substring(0, 72)}`,
        body:  [
          '## AI-инициатива — новая страница',
          '',
          `**Агент:** AI Разработчик (vibe_coder)`,
          `**Approval ID:** \`${task.approval_id}\``,
          `**Новый файл:** \`${filePath}\``,
          '',
          '## Описание',
          fullDescription,
          '',
          '## Риск',
          'low: новый файл, существующее поведение не меняется до merge человека.',
          '',
          '## Откат',
          'git revert squash-коммита этого PR; миграций нет.',
          '',
          '---',
          '*Создано автоматически. Проверь компонент и нажми Merge если всё корректно.*',
          '*После мержа → автодеплой на Timeweb.*',
        ].join('\n'),
        head: branchName,
        base: 'main',
      });

      changes.push(`PR #${pr.number} создан → ${pr.html_url}`);
    }

    await ghPost(`/issues/${pr.number}/labels`, { labels: ['volcano-agent'] })
      .catch((err) => console.error('[code-change] метка volcano-agent не поставлена:', err instanceof Error ? err.message : err));

    // ── Step 6: Telegram notification ─────────────────────────────────────
    const tgToken  = process.env.TELEGRAM_BOT_TOKEN;
    const tgChatId = process.env.TELEGRAM_CHAT_ID;

    if (tgToken && tgChatId) {
      await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${tgToken}/sendMessage`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          chat_id:                  tgChatId,
          parse_mode:               'HTML',
          disable_web_page_preview: false,
          text: [
            '<b>AI Разработчик создал новую страницу (PR)</b>',
            '',
            `<b>Файл:</b> <code>${filePath}</code>`,
            `<b>Задача:</b> ${fullDescription.substring(0, 200)}`,
            '',
            `<a href="${pr.html_url}">Открыть PR #${pr.number} на GitHub</a>`,
            '',
            '<i>Проверь компонент → нажми Merge → автодеплой запустится</i>',
          ].join('\n'),
        }),
      }).catch(() => null);
    }

    return {
      success:              true,
      changes_made:         changes,
      errors,
      rollback_available:   true,
      verification_passed:  true,
    };

  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return {
      success:              false,
      changes_made:         changes,
      errors,
      rollback_available:   false,
      verification_passed:  false,
    };
  }
}
