/**
 * lib/agents/scout-digest.ts
 *
 * Scout Digest — ежедневный разведывательный дайджест.
 * Запускается раз в сутки через /api/cron/scout-digest.
 *
 * Собирает сигналы из 4 областей:
 *   1. AI & Tech — что применимо к Ведару (не релизы моделей сами по себе)
 *   2. Travel Industry — новости туриндустрии РФ
 *   3. Референсы и рынок — передовые travel-tech продукты
 *   4. Камчатка — события региона; кормится НЕ из RSS, а из собственного
 *      safety-слоя (external_alerts: сейсмика КБГС, МЧС, дороги, пожары)
 *
 * Синтезирует через AI → отправляет дайджест в Telegram.
 * Хранит результат в agent_memory для истории.
 */

import { callAIFast, callAIQualityOrNull, fetchWithRetry } from '@/lib/ai/providers';
import { wrapUntrusted } from '@/lib/ai/untrusted';
import { modelRefusalIssue } from '@/lib/notifications/post-validation';
import { pool } from '@/lib/db-pool';
import { agentMemory } from '@/lib/agents/memory/agent-memory';
import { knowledgeBase } from '@/lib/agents/memory/agent-knowledge';
import { deduplicateBySimilarity, jaccardFromTokens, jaccardSimilarity, tokenizeForSimilarity } from '@/lib/utils/text-similarity';
import { readAgentBriefing } from '@/lib/agents/warmup';
import { firecrawlScrape } from '@/lib/services/ingest/firecrawl';
import {
  SCOUT_SOURCE_EXPECTATIONS, applyRun, mapToRows, markAlertedInMap, buildSourceReport,
  evaluateDeadSources, dueForAlert, formatScoutDeadSources,
  type ScoutHealthMap, type ScoutSourceReport, type SourceHealthEntry, type SourceStatus,
} from '@/lib/services/scout/source-health';
import type { ChatMessage } from '@/lib/ai/prompts';
import { stripTags } from '@/lib/html/text';
import {
  relayBase, relayBaseProblem, relayConfigured, relayFetchUrl, relayHeaders, relayStatus, shouldFallbackToRelay,
  type FetchVia, type RelayStatus,
} from '@/lib/agents/scout-relay';
import { blockTelegramChannelPost, TELEGRAM_CHANNELS_OFF_REASON } from '@/lib/notifications/telegram-channels-guard';
import { parseTelegramPreview, telegramPostText, telegramPreviewUrlForPost } from '@/lib/agents/scout-telegram';
import { safeFetchText } from '@/lib/agents/scout-fetch';
import { dropInapplicableDigestLines, ownerFilterAbortsAiChannel, VEDAR_PROMPT_BLOCK } from '@/lib/agents/scout-vedar-priorities';
import type { XSearchResult } from '@/lib/ai/xai-x-search';
import { runAiFeatureLens, type AiFeaturesResult } from '@/lib/agents/scout-ai-features';
import { splitTelegramHtmlReport, TELEGRAM_MAX_PARTS, TELEGRAM_TEXT_LIMIT, repairTelegramHtml } from '@/lib/notifications/telegram-html';
import { polishDigest } from '@/lib/text/digest-polish';
import { withAiChannelFooter } from '@/lib/notifications/ai-channel-footer';
// Правило возраста используется здесь и переэкспортируется ниже: re-export
// имя в область видимости НЕ вносит, поэтому импорт нужен отдельно.
import { classifyItemAge, MAX_ITEM_AGE_DAYS } from '@/lib/agents/scout-item-age';
import { UTC_WALL_NOW_SQL } from '@/lib/db/timestamp-iso';

// Словарь причин пропуска переехал в чистый модуль (клиентский компонент
// не может импортировать этот файл — он тянет пул БД). Re-export держит
// прежние импорты живыми: сторожа и /api/cron/health зовут его отсюда.
export { SKIP_REASON_LABELS } from '@/lib/agents/scout-skip-reasons';

/**
 * Что записывается про AI-канал, когда прогон вышел РАНЬШЕ публикации в него.
 *
 * Метка `ai_digest_aborted` была заведена вместе с комментарием выше — а в
 * ранние выходы её так и не проставили. Из-за этого прогон, остановленный
 * воротами, не говорил про @ai_hub_money НИЧЕГО: ни «ушло», ни «не ушло»,
 * ни почему. Молчание канала не попадало в запись вовсе, и разбирать его
 * приходилось догадками (владелец 29.08: «из-за него нет и новостей в тг
 * канале»).
 *
 * Пустое место в отчёте — это не «сведений нет», это «мы не сказали». §4.0
 * требует третьего исхода, и вот он, названный.
 */
const AI_CHANNEL_ABORTED = {
  ai_channel_sent: false,
  ai_channel_skip_reason: 'ai_digest_aborted',
} as const;

/**
 * Отказ судьи → код причины для AI-канала.
 *
 * Литералы, а не сборка строкой `ai_${...}`: составленное имя не видно ни
 * читателю, ни сторожу (ai-channel-observable требует, чтобы каждая причина
 * присваивалась в исходнике явно, и это верное требование — иначе код,
 * который агент способен выдать, нигде не написан).
 *
 * `Record<JudgeFailure, string>` заодно поручает компилятору полноту:
 * появится седьмая причина отказа судьи — сборка встанет, пока для канала
 * не назовут её имя.
 */
const AI_JUDGE_SKIP: Record<JudgeFailure, string> = {
  silent: 'ai_judge_silent',
  unavailable: 'ai_judge_unavailable',
  unparseable: 'ai_judge_unparseable',
  truncated: 'ai_judge_truncated',
  bad_shape: 'ai_judge_bad_shape',
  threw: 'ai_judge_threw',
};

/**
 * Отклонённые утверждения → строка для отчёта.
 *
 * Потолок тот же, что у `digest_skip_detail` вообще (200 знаков): поле идёт
 * в журнал и алерт владельцу, а не в публикацию. Список режется ПО ЦЕЛЫМ
 * утверждениям, а не по символам: обрубок фразы на середине не даёт понять,
 * к чему судья придрался, и вопрос «почему молчит» остаётся открытым.
 *
 * Сколько было всего — говорится числом, даже если поместилось не всё:
 * «показано 2 из 7» и «их было 2» — разные факты (§4.0).
 */
export function describeClaims(claims: string[], limit = 200): string {
  const clean = claims.map(c => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (clean.length === 0) return 'судья вернул пустой список — придраться не к чему, но выпуск задержан';

  const shown: string[] = [];
  let used = 0;
  for (const c of clean) {
    const cost = c.length + (shown.length ? 3 : 0); // ' | ' между утверждениями
    if (used + cost > limit) break;
    shown.push(c);
    used += cost;
  }

  // Не поместилось ни одно целиком — режем первое, но говорим об этом прямо.
  if (shown.length === 0) {
    return `${clean[0].slice(0, limit - 20)}… (обрезано, всего ${clean.length})`;
  }
  const tail = shown.length < clean.length ? ` (показано ${shown.length} из ${clean.length})` : '';
  return shown.join(' | ') + tail;
}

export interface DigestResult {
  signals_found: number;
  digest_sent: boolean;
  /**
   * Почему выпуск НЕ ушёл (немота 01-08.08: шесть выходов digest_sent:false
   * без причины — неделя тишины при зелёном кроне, вскрыто пробой).
   * synthesis_null | all_sections_empty | unsourced_percents |
   * factcheck_judge_mute | unsupported_claims | near_repeat | no_rss_items |
   * telegram_send_failed. Отсутствует — выпуск ушёл.
   */
  digest_skip_reason?: string;
  /**
   * Улика к причине: начало ответа, который не разобрался (22.08).
   *
   * Код `judge_unparseable` называет КЛАСС беды — «модель ответила не тем».
   * Чинить надо конкретное: преамбулу перед JSON, markdown-забор, обрыв на
   * середине или отказ отвечать. Без самой строки это гадание, а гадание уже
   * стоило трёх недель — алерт уверенно советовал чинить промпт при вопросе,
   * которого никто не видел. Не более 200 символов, только в ответ и журнал.
   */
  digest_skip_detail?: string;
  /**
   * Сколько пунктов вычеркнуто из выпуска перед отправкой (02.09).
   *
   * Выпуск с этим полем УШЁЛ — но не целиком: судья забраковал утверждения,
   * два переписывания их не сняли, и строки с ними вычеркнуты детерминированно
   * (stripUnsupported). Ноль здесь не пишется: «вычеркнуто 0» и «поле
   * отсутствует» — одно и то же, а лишнее поле шумит. Что именно вычеркнуто —
   * в `claims_dropped_detail`, теми же 200 знаками, что у skip_detail.
   */
  claims_dropped?: number;
  claims_dropped_detail?: string;
  /** То же для AI-канала: пост ушёл, но без этих пунктов. */
  ai_claims_dropped?: number;
  /**
   * Оборванный хвост, отрезанный перед отправкой (24.09): модель упёрлась в
   * бюджет токенов и не дописала последнюю строку. Выпуск ушёл без неё —
   * здесь сама строка, чтобы «ушёл» и «ушёл без обрывка» были различимы.
   */
  tail_dropped?: string;
  /** То же для AI-канала. */
  ai_tail_dropped?: string;
  /**
   * Итог линзы «ИИ-фичи для Ведара» (03.09): сколько материалов ушло
   * решателю, сколько предложений прошло машинную проверку улик, что
   * отброшено и почему, ушла ли заметка владельцу. Идёт в каждый возврат
   * прогона — линза работает и когда выпуск не вышел.
   */
  ai_features?: AiFeaturesResult;
  /** Реле вне РФ: off — не задано, bad_base — адрес не разбирается, on — работает. */
  relay?: RelayStatus;
  /** Чем плох адрес реле — словами, с обрезком значения; null, если в порядке. */
  relay_detail?: string | null;
  /**
   * Ушёл ли пост во ВТОРОЙ канал — AI-канал.
   *
   * До 17.08 этих двух полей не было, и результат отправки на строке 833
   * просто выбрасывался: `await tgSendRich(...)` без присваивания. Канал мог
   * молчать неделями при зелёном кроне и при `digest_sent: true` — потому что
   * дайджест и правда уходил, только в другое место.
   *
   * `undefined` — про канал ничего не известно (прогон не дошёл): это тоже
   * состояние, и оно отличается от «не отправили по такой-то причине».
   */
  ai_channel_sent?: boolean;
  /** Почему AI-пост НЕ ушёл. Коды с префиксом `ai_` в SKIP_REASON_LABELS. */
  ai_channel_skip_reason?: string;
  /** Улика к `ai_send_failed`: ответ Bot API или сетевая ошибка словами (04.09). */
  ai_channel_skip_detail?: string;
  duration_ms: number;
  /** Здоровье источников за прогон: сколько живых из всех и какие молчат. */
  sources_ok?: number;
  sources_total?: number;
  dead_sources?: string[];
  /**
   * Пофидовая расшифровка того же прогона. Без неё «6 из 12» — это сигнал
   * тревоги без адреса: половина разведки молчит, а какая именно и по какой
   * причине (упал / отдал пусто) — неизвестно, и разбирать нечего.
   */
  sources?: ScoutSourceReport[];
  /** Сколько сигналов отсеяно как уже показанные (URL + похожий заголовок). */
  repeats_suppressed?: number;
  /**
   * Разделы, ушедшие из выпуска пустыми. Читателю их не показывают (пустой
   * раздел — не факт о предмете), но нам они говорят, где источник молчит
   * систематически. 06.09: раздел «Камчатка» пуст при живом safety-слое —
   * это про наши источники, а не про регион.
   */
  sections_empty?: string[];
  /** Выпуск почти дословно повторил предыдущий и был заблокирован перед отправкой. */
  repeat_blocked?: boolean;
}

interface RssItem {
  title: string;
  url: string;
  source: string;
  /** Когда вышло, по данным ленты. Нет поля — лента не сказала (не «сегодня»). */
  publishedAt?: string;
}

/**
 * Возраст материала переехал в чистый модуль scout-item-age (07.09): у правила
 * появился второй читатель — перепись источников с раннера, а этот файл тянет
 * пул БД и импортировать его оттуда нельзя. Приём тот же, что с
 * scout-skip-reasons. Re-export держит прежние импорты рабочими.
 */
export { classifyItemAge, MAX_ITEM_AGE_DAYS } from '@/lib/agents/scout-item-age';
export type { ItemAge } from '@/lib/agents/scout-item-age';

/**
 * Меньше этого числа свежих сигналов — выпуска нет.
 *
 * Три, а не два: дайджест разложен по разделам (AI, туриндустрия, референсы),
 * и на двух пунктах разделы вырождаются в список из одной строки. Не «чем
 * больше, тем лучше»: высокий порог превратил бы осторожность в немоту, а
 * молчание у этого агента уже стоило семнадцати дней тишины при зелёном кроне.
 */
export const MIN_SIGNALS_FOR_DIGEST = 3;

import {
  RSS_SOURCES,
  SAFETY_LAYER_SOURCE,
  X_SOURCE,
  type ScoutSource,
  type SourceCategory,
} from '@/lib/agents/scout-sources';

// Реэкспорт для прежних читателей: состав переехал в чистый модуль (§12,
// разбор 08.09 — копия списка в раннере подбора разошлась с оригиналом за
// сутки), но импорты из дайджеста ломать незачем.
export { RSS_SOURCES, SAFETY_LAYER_SOURCE, X_SOURCE };
export type { ScoutSource, SourceCategory };

/**
 * Температура синтеза поста в @ai_hub_money.
 *
 * У `callAIQualityOrNull` по умолчанию 0.5. Для канала это давало канцелярит
 * в обязательном «Почему важно» (разбор 30.11). Ниже — строже держит
 * пересказ источников. Число вызовов то же: температура не добавляет ног.
 */
export const AI_CHANNEL_TEMPERATURE = 0.2;

/** Подпись в сигнале, если текст статьи не прочитался. Писать по заголовку нельзя. */
export const AI_CHANNEL_NO_ARTICLE_TEXT =
  '(текст недоступен — этот материал НЕ используй, не пиши по заголовку)';


/** Подпись строки с датой ленты в сигнале канала. Дата — только отсюда, вид ГГГГ-ММ-ДД. */
export const AI_CHANNEL_FEED_DATE_LABEL = 'Дата публикации (лента):';

/** Сколько материалов берём в сигнал канала (после отсева без даты и старья). */
export const AI_CHANNEL_MAX_ITEMS = 3;

/**
 * Календарная дата ленты для сигнала — камчатский день publishedAt,
 * вид ГГГГ-ММ-ДД. Тот же пояс, что и шапка выпуска (kamchatkaDate):
 * UTC-день расходился бы с шапкой (вечером UTC на Камчатке уже следующие
 * сутки). Разобрать нельзя — null, дату не выдумываем.
 */
export function feedDateForSignal(publishedAt: string | undefined): string | null {
  if (!publishedAt) return null;
  const t = Date.parse(publishedAt);
  if (!Number.isFinite(t)) return null;
  const day = new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Kamchatka' });
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/**
 * В сигнал канала идут только материалы с датой ленты внутри окна свежести
 * (`MAX_ITEM_AGE_DAYS`, те же 14 дней, что у общего отсева старья).
 *
 * У основного дайджеста дата «не пришла» — это `unknown`, и материал остаётся:
 * иначе молча обезглавились бы телеграм-превью. У канала дата обязательна
 * (30.11): без неё модель либо выдумает, либо нарушит правило. Поэтому сюда
 * `unknown` и `stale` не попадают. Общий отсев дайджеста владельцу не меняется.
 */
export function isDatedFreshForChannel(publishedAt: string | undefined, nowMs: number): boolean {
  return classifyItemAge(publishedAt, nowMs) === 'fresh';
}

export type AiChannelFeedItem = {
  title: string;
  url: string;
  source: string;
  publishedAt?: string;
  text?: string;
};

/** Берём свежие датированные, чередуем источники, режем до лимита. */
export function pickAiChannelItems<T extends AiChannelFeedItem>(
  items: T[],
  nowMs: number,
  limit: number = AI_CHANNEL_MAX_ITEMS,
): T[] {
  const fresh = items.filter((i) => isDatedFreshForChannel(i.publishedAt, nowMs));
  return interleaveBySource(fresh).slice(0, limit);
}

/** Текст одного сигнала канала. Дату пишем только если она разобралась из ленты. */
export function formatAiChannelSignal(item: AiChannelFeedItem): string {
  const date = feedDateForSignal(item.publishedAt);
  const dateLine = date ? `${AI_CHANNEL_FEED_DATE_LABEL} ${date}\n` : '';
  return `[${item.source}] ${item.title}\nURL: ${item.url}\n${dateLine}ТЕКСТ СТАТЬИ:\n${item.text || AI_CHANNEL_NO_ARTICLE_TEXT}`;
}

/**
 * Примеры блоков «Так можно». Тот же HTML вставляется в промпт — пост из
 * этих трёх блоков должен проходить aiPostMaterials / aiPostTooThin
 * (заголовок-ссылка, «Почему важно» в начале цитаты, как WHY_RX).
 */
export const AI_CHANNEL_PROMPT_EXAMPLE_BLOCKS: readonly string[] = [
  `<b><a href="https://example.com/leanprompt">leanprompt: 203 проблемы кэша промптов</a></b>
leanprompt (2026-11-28) нашёл 203 проблемы в 32 репозиториях: ни один не размечает промпты для кэша.
<blockquote><b>Почему важно:</b> без cache_control каждый из 1000 циклов оплачивается целиком — проверьте свои вызовы той же методикой.</blockquote>`,
  `<b><a href="https://example.com/cursor-review">Cursor 2.1: ревью диффа до коммита</a></b>
Cursor 2.1 (2026-11-27) добавил режим ревью: агент читает дифф и оставляет комментарии в PR, не коммитя сам.
<blockquote><b>Почему важно:</b> включите ревью в настройках, чтобы ловить лишние правки до пуша.</blockquote>`,
  `<b><a href="https://example.com/agents-sdk">Agents SDK 0.5.1 закрыл утечку токенов</a></b>
В Agents SDK 0.5.1 (2026-11-29) исправили утечку токенов в трассировке: их больше не пишут во внешний сервис.
<blockquote><b>Почему важно:</b> обновитесь, если пишете трейсы во внешний коллектор.</blockquote>`,
];

/** Собрать из примеров промпта пост из трёх блоков — для сторожа ворот. */
export function aiChannelPromptExamplePost(today: string): string {
  return `<b>AI-дайджест · ${today}</b>\n\n${AI_CHANNEL_PROMPT_EXAMPLE_BLOCKS.join('\n\n')}`;
}

/** Явный ответ модели, когда годных материалов меньше двух. Не пост. */
export const AI_CHANNEL_NO_MATERIALS_REPLY = 'НЕТ МАТЕРИАЛОВ';

/**
 * Ответ «НЕТ МАТЕРИАЛОВ» (ровно эта фраза, допускаются обёртка HTML и
 * точка в конце). Более длинный текст постом не считается отказом.
 */
export function isAiChannelNoMaterialsReply(text: string): boolean {
  const visible = stripTags(text).replace(/\s+/g, ' ').trim().replace(/[.!?…]+$/u, '').trim();
  return visible === AI_CHANNEL_NO_MATERIALS_REPLY;
}

export function aiChannelSystemPrompt(today: string): string {
  return `Ты редактор коротких практических заметок для людей, которые сами собирают агентов и пишут код с LLM (Claude Code, Cursor, MCP, локальные модели).

НЕ ВРАТЬ. Опирайся только на данные выдержки. Цифры, версии, названия и механизмы — дословно из текста. Нет в тексте — не пиши. Не переноси цифру с одного инструмента на другой. Не обобщай чужие бенчмарки. Лучше скромный честный пост, чем эффектный с выдумкой. Выдуманный факт = провал.

Бери 2 материала, реже 3 — только если у каждого есть текст статьи и практический шаг для «Почему важно». Если текста статьи нет (в выдержке сказано, что текст недоступен) — этот материал НЕ ИСПОЛЬЗУЙ, не пиши по заголовку. Если по новости сказать нечего — не бери её целиком. Если годных меньше двух — верни ровно: ${AI_CHANNEL_NO_MATERIALS_REPLY}.

ДАТА МАТЕРИАЛА ОБЯЗАТЕЛЬНА. Бери её только из строки «Дата публикации (лента): ГГГГ-ММ-ДД» в сигнале — дословно, в том же виде. Нет этой строки — материал не используй. Не бери дату из шапки выпуска, из своей памяти и не выдумывай. Не пиши «сегодня/вчера/на этой неделе». Старую новость нельзя выдавать за свежую: если в тексте событие прошлого года, а в сигнале более поздняя дата ленты, в блоке должны быть обе — дата ленты и дата события из текста.

Не превращай имена файлов, пути и идентификаторы в ссылки. <a href="URL"> только у заголовка материала и только если этот URL реально был в сигнале как адрес статьи. Строк «Читать →» нет: ссылка уже в заголовке.

Для каждого блока:
- что появилось, конкретика из текста, с датой материала в виде ГГГГ-ММ-ДД из сигнала;
- «Почему важно» обязателен: практический шаг, которого нет в предыдущих предложениях, отдельной цитатой <blockquote><b>Почему важно:</b> …</blockquote>. В середине абзаца этот блок не считается. Не выдумывай вывод ради формата. Запрещено пересказывать заголовок и писать пустые оценки без действия и без даты. Если такого шага нет — новость не бери целиком.

Формат — только Telegram HTML. Минимум два таких блока (реже три):

<b>AI-дайджест · ${today}</b>

<b><a href="URL">Суть в 5–8 словах, без кликбейта</a></b>
[2 предложения конкретики, дата материала в виде ГГГГ-ММ-ДД]
<blockquote><b>Почему важно:</b> [практический шаг, которого нет в предыдущих предложениях]</blockquote>

<b><a href="URL">Второй материал</a></b>
[2 предложения конкретики, дата материала в виде ГГГГ-ММ-ДД]
<blockquote><b>Почему важно:</b> [практический шаг, которого нет в предыдущих предложениях]</blockquote>

Без буллитов и нумерации, без «интересно/важно отметить», без markdown, без тройных кавычек. По-русски, коротко, как инженер инженеру.

Так нельзя:
- пересказать один заголовок в блоке «Почему важно» вместо конкретного шага;
- дать пустую оценку без даты и без действия;
- подать материал прошлых лет как новость дня, без даты из сигнала;
- превратить имя файла или путь в ссылку;
- пропустить «Почему важно» или поставить его в середину абзаца.

Так можно — три блока в этой форме (заголовок-ссылка, конкретика с датой, «Почему важно» отдельной цитатой):

${aiChannelPromptExamplePost(today)}`;
}


/** Потолок сигналов safety-слоя за прогон — раздел, а не сводка МЧС целиком. */
const SAFETY_ALERTS_LIMIT = 8;

interface SafetyAlertRow {
  title: string | null;
  source_url: string | null;
}

/**
 * Чередование сигналов по источникам: первый у каждого, потом второй у
 * каждого, и так далее. Порядок источников — как они встретились в списке.
 * Чистая; нужна там, где дальше берут первые N (AI-пост: три сигнала).
 */
export function interleaveBySource<T extends { source: string }>(items: T[]): T[] {
  const bySource = new Map<string, T[]>();
  for (const it of items) {
    const list = bySource.get(it.source);
    if (list) list.push(it); else bySource.set(it.source, [it]);
  }
  const queues = [...bySource.values()];
  const out: T[] = [];
  for (let round = 0; out.length < items.length; round++) {
    for (const q of queues) {
      if (round < q.length) out.push(q[round]);
    }
  }
  return out;
}

/**
 * Порог «нет текста статьи» для канала.
 *
 * Тело берётся из `fetchArticleText` (Firecrawl или грубое извлечение из HTML,
 * потолок 2500 знаков; для t.me — текст поста из превью канала) и
 * подставляется в сигнал как «ТЕКСТ СТАТЬИ». Пустая строка — статья не
 * скачалась; раньше в сигнал уходила пометка писать только по заголовку,
 * и модель писала пост из названия.
 *
 * Цель порога — только пустое тело и тело, почти совпадающее с заголовком
 * (веб-статья). Перед сравнением снимаются markdown-картинки и ссылки
 * (текст ссылки остаётся, URL не считается). Заголовок вычитается как
 * цельная фраза по границе слова и во всех вхождениях. Остаток пригоден,
 * если в нём хотя бы `AI_CHANNEL_MIN_ARTICLE_LEFTOVER_WORDS` слова и
 * `AI_CHANNEL_MIN_ARTICLE_LEFTOVER_CHARS` знаков — короткий факт вроде
 * «с контекстом 1M» проходит.
 *
 * Хвосты «Read more», «Читать далее», имя источника этим порогом не ловятся:
 * это не цель этого PR.
 *
 * У новостей из Telegram-источников тело и есть пост целиком, а заголовок —
 * его первая строка. Для них проверка «тело = заголовок» не делается:
 * непустое тело считается текстом статьи.
 *
 * Если пригодных текстов меньше двух, модель для канала не вызывается:
 * пост всё равно требует ≥2 материалов, а новость без тела в сигнал
 * не попадает.
 */
export const AI_CHANNEL_MIN_ARTICLE_LEFTOVER_CHARS = 10;
export const AI_CHANNEL_MIN_ARTICLE_LEFTOVER_WORDS = 2;
export const AI_CHANNEL_MIN_ITEMS_WITH_TEXT = 2;

/** Картинки убираем, из markdown-ссылок оставляем текст, не URL. */
export function stripMarkdownMedia(s: string): string {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '');
}

/** Сравнение тела с заголовком: без регистра, разметки и пунктуации. */
export function normalizeArticleCompare(s: string): string {
  return stripTags(stripMarkdownMedia(s), ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * То, что остаётся от тела веб-статьи после удаления всех вхождений
 * заголовка как цельной фразы по границе слова.
 * Пустая строка — текста нет или он почти совпадает с заголовком.
 */
export function articleTextLeftover(text: string | undefined | null, title: string): string {
  const nText = normalizeArticleCompare(text ?? '');
  const nTitle = normalizeArticleCompare(title);
  if (!nText) return '';
  if (!nTitle) return nText;
  if (nText === nTitle) return '';
  // Тело целиком содержится в заголовке — это не новая статья, а обрывок названия.
  if (nTitle.includes(` ${nText} `) || nTitle.startsWith(`${nText} `) || nTitle.endsWith(` ${nText}`) || nTitle === nText) {
    return '';
  }
  const titleParts = nTitle.split(' ');
  const parts = nText.split(' ');
  const out: string[] = [];
  for (let i = 0; i < parts.length; ) {
    if (parts.slice(i, i + titleParts.length).join(' ') === nTitle) {
      i += titleParts.length;
    } else {
      out.push(parts[i]);
      i += 1;
    }
  }
  return out.join(' ').trim();
}

export function leftoverArticleTextIsEnough(leftover: string): boolean {
  const words = leftover.split(' ').filter(Boolean);
  return words.length >= AI_CHANNEL_MIN_ARTICLE_LEFTOVER_WORDS
    && leftover.length >= AI_CHANNEL_MIN_ARTICLE_LEFTOVER_CHARS;
}

/** Ссылка на пост t.me или источник с kind: telegram — тело равно посту. */
export function isTelegramChannelItem(item: { url?: string; source?: string }): boolean {
  if (item.url && telegramPreviewUrlForPost(item.url)) return true;
  return Boolean(item.source && RSS_SOURCES.some(s => s.label === item.source && s.kind === 'telegram'));
}

export function articleTextIsUsable(
  text: string | undefined | null,
  title: string,
  opts?: { telegram?: boolean },
): boolean {
  if (opts?.telegram) return normalizeArticleCompare(text ?? '') !== '';
  return leftoverArticleTextIsEnough(articleTextLeftover(text, title));
}

/** Из уже скачанных сигналов оставляет те, у которых есть текст статьи, не больше трёх. */
export function selectAiChannelItemsWithArticleText<T extends { title: string; text?: string | null; url?: string; source?: string }>(
  items: T[],
  max = 3,
): T[] {
  return items.filter(i => articleTextIsUsable(i.text, i.title, { telegram: isTelegramChannelItem(i) })).slice(0, max);
}

/** Строки external_alerts → сигналы дайджеста (чистая, тестируется без БД). */
export function alertsToItems(rows: SafetyAlertRow[]): RssItem[] {
  const items: RssItem[] = [];
  for (const r of rows) {
    const title = (r.title ?? '').trim();
    if (title.length <= 5) continue;
    items.push({ title, url: r.source_url ?? '', source: SAFETY_LAYER_SOURCE.label });
  }
  return items;
}

/**
 * Свежие события безопасности региона за сутки. Пустой день — честный 'empty'
 * (на Камчатке тихо), ошибка БД — 'error': отчёт здоровья различает их так же,
 * как у RSS-фидов. Окно 25 часов — как у объектива прод-ошибок: суточный крон
 * с точным окном в 24ч терял бы события на стыке запусков.
 */
async function fetchSafetyLayerSource(): Promise<SourceFetch> {
  const s = SAFETY_LAYER_SOURCE;
  try {
    const { rows } = await pool.query<SafetyAlertRow>(
      `SELECT title, source_url
         FROM external_alerts
        WHERE created_at > ${UTC_WALL_NOW_SQL} - INTERVAL '25 hours'
        ORDER BY severity DESC NULLS LAST, created_at DESC
        LIMIT $1`,
      [SAFETY_ALERTS_LIMIT],
    );
    const items = alertsToItems(rows);
    return { key: s.key, label: s.label, category: s.category, items, status: items.length > 0 ? 'ok' : 'empty' };
  } catch (e) {
    return { key: s.key, label: s.label, category: s.category, items: [], status: 'error', error: ((e as Error).message || 'unknown').slice(0, 160) };
  }
}

// Метки AI-источников — для отдельного поста в @ai_hub_money
const AI_LABELS = new Set(RSS_SOURCES.filter(s => s.category === 'ai').map(s => s.label));

// Все источники разведки для метаданных выпуска: RSS, X и safety-слой.
const ALL_SOURCE_LABELS = [...RSS_SOURCES.map(s => s.label), X_SOURCE.label, SAFETY_LAYER_SOURCE.label];

// Метка источника → категория. Нужна, чтобы тянуть текст статей по разделам
// (см. комментарий у ARTICLE_TEXT_PER_CATEGORY) — у самого RssItem категории нет.
const CATEGORY_BY_LABEL = new Map<string, SourceCategory>([
  ...RSS_SOURCES.map(s => [s.label, s.category] as const),
  [X_SOURCE.label, X_SOURCE.category],
  [SAFETY_LAYER_SOURCE.label, SAFETY_LAYER_SOURCE.category],
]);

// Общий ретрай-хелпер с backoff+jitter (Roitman §18.7.1) — переиспользуем
// вместо локальной реализации без jitter, которая ретраила ЛЮБую ошибку
// (включая собственный таймаут); теперь таймаут фида не ретраится (это
// не транзиентный сбой, а исчерпанный бюджет времени на медленный источник).
async function fetchRssWithRetry(url: string, options: RequestInit, label: string): Promise<Response> {
  return fetchWithRetry(url, options, { timeoutMs: 8000, maxRetries: 2, baseDelayMs: 1000, label: `rss:${label}` });
}

/**
 * Разбор RSS/Atom в items (чистая, без сети).
 *
 * Экспортирована ради сторожа `scout-arxiv-source`: ответ arXiv — Atom, в
 * котором у каждой записи ДВЕ ссылки (страница работы и PDF), и какую из них
 * возьмёт этот разбор, проверяется на настоящей форме ответа, а не на
 * рассуждении о регулярке.
 */
export function parseRssItems(xml: string, label: string): RssItem[] {
  const items: RssItem[] = [];
  // RSS использует <item>, Atom (напр. Simon Willison) — <entry>. Поддерживаем оба.
  const blockRegex = /<(item|entry)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = blockRegex.exec(xml)) !== null && items.length < 5) {
    const block = match[2];
    // Пробелы схлопываются: Atom-ленты переносят длинный заголовок по
    // строкам с отступом (так отдаёт arXiv), и без этого в выпуск уходил бы
    // заголовок с «лесенкой» внутри — в Telegram это читается как поломка
    // вёрстки. Для лент, пишущих заголовок одной строкой, правка — тождество.
    const title = (
      /<title[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title[^>]*>([\s\S]*?)<\/title>/i.exec(block)
        ?.slice(1).find(Boolean) ?? ''
    ).replace(/\s+/g, ' ').trim();
    // RSS: <link>URL</link> | Atom: <link href="URL"/> | fallback: <guid>
    const link = (
      /<link[^>]*href=["']([^"']+)["']/i.exec(block)?.[1]      // Atom
      ?? /<link[^>]*>(https?[^<]+)<\/link>/i.exec(block)?.[1]   // RSS
      ?? /<guid[^>]*>(https?[^<]+)<\/guid>/i.exec(block)?.[1]   // fallback
      ?? ''
    ).trim();
    // Дата выпуска: RSS — <pubDate> (RFC 822), Atom — <published>/<updated>,
    // RDF-ленты — <dc:date> (ISO). Не разобралась — поля просто нет, и это
    // честное «лента не сказала», а не подставленное «сейчас».
    const rawDate = (
      /<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block)?.[1]
      ?? /<published[^>]*>([\s\S]*?)<\/published>/i.exec(block)?.[1]
      ?? /<updated[^>]*>([\s\S]*?)<\/updated>/i.exec(block)?.[1]
      ?? /<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i.exec(block)?.[1]
      ?? ''
    ).trim();
    const parsedDate = rawDate ? Date.parse(rawDate.replace(/<!\[CDATA\[|\]\]>/g, '').trim()) : NaN;
    const publishedAt = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : undefined;

    if (title && title.length > 5) {
      items.push({ title, url: link, source: label, ...(publishedAt ? { publishedAt } : {}) });
    }
  }
  return items;
}

interface SourceFetch {
  key: string;
  label: string;
  category: SourceCategory;
  items: RssItem[];
  /** Честный исход: 'ok' (фид отдал items), 'empty' (0 items), 'error' (упал/не-200). */
  status: SourceStatus;
  /** Причина сбоя — только при 'error': HTTP-код или текст исключения. */
  error?: string;
  /** Каким путём прочитан: напрямую с прода или через реле вне РФ. */
  via?: FetchVia;
}

/** Прямой запрос к фиду: тело или названная причина отказа. */
async function fetchDirect(url: string, label: string): Promise<{ ok: true; text: string } | { ok: false; status: number | null; error: string }> {
  try {
    const res = await fetchRssWithRetry(url, {
      headers: { 'User-Agent': 'TourHab/1.0 (Scout Digest)' },
    }, label);
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    return { ok: true, text: await res.text() };
  } catch (e) {
    return { ok: false, status: null, error: ((e as Error).message || 'unknown').slice(0, 160) };
  }
}

/**
 * Тот же адрес через реле вне РФ (см. lib/agents/scout-relay). Отказ реле
 * называется отдельно от отказа прямого пути: «реле ответило 502» и «источник
 * из РФ недоступен» — разные поломки.
 */
async function fetchViaRelay(url: string, label: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const res = await fetchRssWithRetry(relayFetchUrl(relayBase(), url), {
      headers: { ...relayHeaders(), 'User-Agent': 'TourHab/1.0 (Scout Digest)' },
    }, `relay:${label}`);
    if (!res.ok) return { ok: false, error: `реле: HTTP ${res.status}` };
    return { ok: true, text: await res.text() };
  } catch (e) {
    return { ok: false, error: `реле: ${((e as Error).message || 'unknown').slice(0, 140)}` };
  }
}

/**
 * Тянет один источник и КЛАССИФИЦИРУЕТ исход — чтобы «нет сигналов» перестало
 * быть немым: видно, фид отдал материал, отдал пусто или упал. Раньше упавший
 * фид молча давал [] и был неотличим от «сегодня тихо».
 *
 * Прямой путь первый; реле — только после отказа, похожего на блокировку, и
 * только если настроено (SCOUT_RELAY_BASE + CRON_SECRET). Путь записывается
 * в `via`: источник, живущий на реле, зависит от Cloudflare, и отчёт обязан
 * это показывать, а не сливать с «читается из РФ».
 */
async function fetchSource(s: ScoutSource): Promise<SourceFetch> {
  const base = { key: s.key, label: s.label, category: s.category };
  // Разбор по роду источника: лента — RSS/Atom, канал — превью Telegram.
  const parse = (text: string): RssItem[] => s.kind === 'telegram'
    ? parseTelegramPreview(text, s.label)
    : parseRssItems(text, s.label);
  const direct = await fetchDirect(s.url, s.label);
  if (direct.ok) {
    const items = parse(direct.text);
    return { ...base, items, status: items.length > 0 ? 'ok' : 'empty', via: 'direct' };
  }
  if (!relayConfigured() || !shouldFallbackToRelay({ status: direct.status })) {
    return { ...base, items: [], status: 'error', error: direct.error, via: 'direct' };
  }
  const relayed = await fetchViaRelay(s.url, s.label);
  if (!relayed.ok) {
    // Обе дороги названы: без прямой причины «реле упало» читалось бы как
    // единственная беда, а источник из РФ при этом всё так же закрыт.
    return { ...base, items: [], status: 'error', error: `напрямую: ${direct.error}; ${relayed.error}`, via: 'relay' };
  }
  const items = parse(relayed.text);
  return { ...base, items, status: items.length > 0 ? 'ok' : 'empty', via: 'relay' };
}


/**
 * Посты X (решение владельца 29.09) — из того, что передал РАННЕР GitHub.
 *
 * С прода api.x.ai закрыт по региону (ai-debug run 13, 29.09), поэтому сам
 * поиск делает раннер (scripts/scout-x-fetch.ts), а сюда приходит его
 * результат, уже проверенный по форме (xSearchResultFromRunner). Исходов
 * три, и ни один не выдаёт себя за другой (§4.0):
 *  - посты (в том числе ноль — «за окно ничего не писали»);
 *  - отказ раннера его словами: «нет ключа», «кредиты исчерпаны»;
 *  - раннер ничего не передал (ручной запуск из админки, старый workflow) —
 *    'error' с этим именем, а не пустой список.
 */
function fetchXSource(fromRunner: XSearchResult | null): SourceFetch {
  const base = { key: X_SOURCE.key, label: X_SOURCE.label, category: X_SOURCE.category };
  if (!fromRunner) {
    return {
      ...base, items: [], status: 'error',
      error: 'X читается раннером GitHub, а этот запуск пришёл без его данных (с прода xAI закрыт по региону)',
    };
  }
  if (!fromRunner.ok) return { ...base, items: [], status: 'error', error: fromRunner.reason.slice(0, 160) };
  const items: RssItem[] = fromRunner.posts.map((p) => ({
    title: `@${p.handle}: ${p.summary}`,
    url: p.url,
    source: X_SOURCE.label,
    ...(p.postedAt ? { publishedAt: p.postedAt } : {}),
  }));
  return { ...base, items, status: items.length > 0 ? 'ok' : 'empty' };
}

/**
 * Причина отказа Telegram — наружу через `onError`, а не в пустоту (04.09).
 * До этого дня оба отправителя глотали и тело ответа Bot API, и исключение:
 * выпуск 04.09 получил `ai_send_failed` без единого слова, ПОЧЕМУ, а
 * «Telegram не принял» одинаково звучит для неверного chat_id, бота без
 * прав в канале, кривого HTML и сетевого обрыва — чинятся они в четырёх
 * разных местах. Булев исход сохранён (его ждут вызывающие и сторож),
 * причина идёт рядом.
 */
type SendErrorSink = (reason: string) => void;

function describeTelegramReply(status: number, data: unknown): string {
  const d = data as { description?: unknown; error_code?: unknown } | null;
  const desc = typeof d?.description === 'string' ? d.description : '';
  const code = typeof d?.error_code === 'number' ? d.error_code : status;
  return `Bot API ${code}: ${desc || 'без описания'}`.slice(0, 200);
}

/** Одно сообщение. Текст уже сбалансирован и влезает в потолок. */
async function tgSendOne(chatId: string, text: string, onError?: SendErrorSink): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) { onError?.('TELEGRAM_BOT_TOKEN не задан'); return false; }
  try {
    const res = await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    const data = await res.json();
    const ok = (data as { ok: boolean }).ok === true;
    if (!ok) onError?.(describeTelegramReply(res.status, data));
    return ok;
  } catch (e) {
    onError?.(`сеть: ${((e as Error).message || 'unknown').slice(0, 160)}`);
    return false;
  }
}

/**
 * Выпуск целиком: частями, если в одно сообщение он не влезает.
 *
 * ── Что было сломано (15.09) ───────────────────────────────────────────────
 *
 * Владелец прислал дайджест, оборванный на полуслове: «Go-харнесс,
 * превращающий любой сай». Так и работало: текст резался под потолок Bot API
 * (`repairTelegramHtml(text, 4000)`), ставилось «…», и на этом всё. Второго
 * сообщения не было — хвост выпуска не доходил до читателя ВОВСЕ.
 *
 * Обрезка была заведена от другой беды: 05-06.09 пост не уходил целиком из-за
 * `Bot API 400: can't parse entities`. На фоне немого канала усечённый выпуск
 * был улучшением, и цена не обсуждалась. Но она есть: выпуск собирают
 * пятнадцать источников, судья вычёркивает неподтверждённое, модель
 * синтезирует — и половина этой работы гасилась молчанием на 4096-м знаке.
 *
 * Хуже самой потери то, что её никто не считал: прогон писался `success`,
 * `digest_sent: true`, в журнале — ни длины, ни числа частей. Единственным
 * свидетельством был символ «…» на телефоне у человека.
 *
 * ── Успех — это ВСЕ части ──────────────────────────────────────────────────
 *
 * Отправка останавливается на первой неудаче и возвращает false: выпуск,
 * дошедший наполовину, — не доставленный выпуск, и записывать его успехом
 * значило бы вернуть ту же немоту, только в журнал.
 */
async function tgSendTo(chatId: string, text: string, onError?: SendErrorSink): Promise<boolean> {
  const { parts, droppedChars } = splitTelegramHtmlReport(text, 4000);
  if (parts.length === 0) { onError?.('пустой текст выпуска'); return false; }
  if (droppedChars > 0) {
    // Не отказ отправки, но и не тишина: потолок частей достигнут, и сколько
    // знаков не поместилось — обязано быть сказано числом.
    onError?.(`выпуск длиннее ${TELEGRAM_MAX_PARTS} частей: ${droppedChars} знаков не отправлено`);
  }
  for (let i = 0; i < parts.length; i++) {
    // Номер части — чтобы сообщение без начала читалось как продолжение, а не
    // как сбой. У единственной части подписи нет: «1/1» ничего не сообщает.
    const label = parts.length > 1 ? `\n\n<i>${i + 1}/${parts.length}</i>` : '';
    const ok = await tgSendOne(chatId, `${parts[i]}${label}`, onError);
    if (!ok) return false;
  }
  return true;
}

/**
 * Пост с кнопками и, если задана, обложкой НАД текстом.
 *
 * Обложка идёт превью ссылки (`link_preview_options`), а не `sendPhoto`:
 * подпись к фото у ботов — 1024 знака, а дайджест на два-три материала
 * длиннее; резать его ради картинки или слать картинку отдельным
 * сообщением (читается как два поста) — хуже. Превью с `show_above_text`
 * даёт крупную картинку над полным текстом и не трогает кнопки.
 *
 * Без обложки превью остаётся включённым, как и раньше: Telegram покажет
 * первую ссылку из текста.
 */
async function tgSendRich(
  chatId: string,
  text: string,
  buttons?: Array<Array<{ text: string; url: string }>>,
  coverUrl?: string,
  onError?: SendErrorSink,
): Promise<boolean> {
  if (blockTelegramChannelPost(chatId, 'scout-digest AI-канал')) { onError?.(TELEGRAM_CHANNELS_OFF_REASON); return false; }
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) { onError?.('TELEGRAM_BOT_TOKEN не задан'); return false; }

  // Пост в ИИ-канал резался тем же способом и с той же ценой, что и выпуск в
  // основной (см. tgSendTo): всё за 4096-м знаком до читателя не доходило.
  // Здесь частей обычно одна — пост короче дайджеста, — но «обычно» это не
  // «всегда», а сорок тысяч подписчиков делают тихую потерю дороже.
  const { parts, droppedChars } = splitTelegramHtmlReport(text, TELEGRAM_TEXT_LIMIT);
  if (parts.length === 0) { onError?.('пустой текст поста'); return false; }
  if (droppedChars > 0) {
    onError?.(`пост длиннее ${TELEGRAM_MAX_PARTS} частей: ${droppedChars} знаков не отправлено`);
  }

  for (let i = 0; i < parts.length; i++) {
    const first = i === 0;
    const last = i === parts.length - 1;
    const label = parts.length > 1 ? `\n\n<i>${i + 1}/${parts.length}</i>` : '';
    try {
      const body: Record<string, unknown> = {
        chat_id: chatId,
        text: `${parts[i]}${label}`,
        parse_mode: 'HTML',
        // Обложка — только над ПЕРВОЙ частью: она открывает пост. Повторить
        // её над каждой значило бы превратить один пост в ленту картинок.
        link_preview_options: coverUrl && first
          ? { url: coverUrl, prefer_large_media: true, show_above_text: true }
          : { is_disabled: false },
      };
      // Кнопки — под ПОСЛЕДНЕЙ: они завершают пост, а не разделяют его.
      if (buttons?.length && last) body.reply_markup = { inline_keyboard: buttons };
      const res = await fetch(`${process.env.TELEGRAM_API_BASE||'https://api.telegram.org'}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      const ok = (data as { ok: boolean }).ok === true;
      if (!ok) { onError?.(describeTelegramReply(res.status, data)); return false; }
    } catch (e) {
      onError?.(`сеть: ${((e as Error).message || 'unknown').slice(0, 160)}`);
      return false;
    }
  }
  return true;
}

async function tgSend(text: string, onError?: SendErrorSink): Promise<boolean> {
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!chatId) { onError?.('TELEGRAM_CHAT_ID не задан'); return false; }
  return tgSendTo(chatId, text, onError);
}

/** `u` — ключ (URL), `t` — когда увидели, `h` — заголовок на момент показа. */
export interface SeenEntry { u: string; t: number; h?: string }
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Окно сравнения по заголовку — 7 суток, а не 30 как у URL.
 * Одна и та же история на этой неделе — повтор; она же через три недели —
 * почти всегда развитие сюжета (было «отключили инструмент», стало «выписали
 * штраф»), и глушить его нельзя. Короткое окно бьёт по перепечаткам, длинное
 * било бы по новостям.
 */
const SEEN_TITLE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** 0.5 — тот же агрессивный порог, что и для дедупа внутри прогона. */
const REPEAT_TITLE_THRESHOLD = 0.5;

/**
 * Отсев уже показанного. URL-сравнения мало: та же история назавтра приходит
 * другой ссылкой (другое издание, тот же материал с обновлённым линком) и
 * проходит как свежая — так 28.07 в дайджест второй раз попал сюжет про
 * антимонопольное дело Trip.com. Заголовок переживает смену ссылки, поэтому
 * сравниваем ещё и по нему — тем же Jaccard, которым дедупим внутри прогона.
 *
 * Чистая функция: тестируется без сети и памяти агента.
 */
export function filterUnseen<T extends { title: string; url: string }>(
  items: T[],
  entries: SeenEntry[],
  now: number,
): { fresh: T[]; repeatsByUrl: number; repeatsByTitle: number } {
  const seenUrls = new Set(entries.map(e => e.u));
  const seenTitles = entries
    .filter(e => e.h && now - e.t < SEEN_TITLE_WINDOW_MS)
    .map(e => tokenizeForSimilarity(e.h as string));

  const fresh: T[] = [];
  let repeatsByUrl = 0;
  let repeatsByTitle = 0;

  for (const item of items) {
    const key = item.url || item.title;
    if (!key) continue;
    if (seenUrls.has(key)) { repeatsByUrl++; continue; }

    const tokens = tokenizeForSimilarity(item.title);
    const isRepeat = tokens.size > 0
      && seenTitles.some(t => jaccardFromTokens(t, tokens) >= REPEAT_TITLE_THRESHOLD);
    if (isRepeat) { repeatsByTitle++; continue; }

    fresh.push(item);
  }

  return { fresh, repeatsByUrl, repeatsByTitle };
}

/**
 * Память о том, что КАНАЛ уже видел, — недостающий третий эшелон отсева.
 *
 * filterUnseen режет повторные СИГНАЛЫ (URL за 30 суток, заголовок Jaccard≥0.5
 * за 7), но перепечатка другими словами делит с оригиналом 2-3 токена из
 * десяти и проходит как свежая. Дальше синтез: в промпте написано «не
 * дублировать уже выданные инсайты», а recentRuns из warmup.ts содержит только
 * метаданные («07:00 — success, обработано: 12») — ни слова из вчерашнего
 * выпуска. Модель физически не может не повторить то, чего не видела; при этом
 * каждый выпуск ХРАНИТСЯ в agent_knowledge (intel/scout/<дата>) и до сих пор
 * не показывался. Та же болезнь write-only, что была у уроков эволюции.
 */

/** Сколько последних выпусков подаётся модели. */
export const PUBLISHED_DIGESTS_LIMIT = 2;
/** Потолок блока «уже опубликовано» в символах промпта. */
export const PUBLISHED_BLOCK_MAX_CHARS = 3500;
/**
 * Порог «выпуск повторяет предыдущий». Заголовки разделов дайджеста общие
 * (~10 токенов), поэтому два честных выпуска о разных новостях дают ~0.15-0.3;
 * 0.6 достигается только когда повторена большая часть содержимого. Порог
 * сознательно консервативный: недоблокировать лучше, чем съесть живой выпуск.
 */
export const REPEAT_DIGEST_THRESHOLD = 0.6;

/** Тексты последних выпусков из agent_knowledge, новые первыми. Ошибка БД → []. */
export async function recentPublishedDigests(limit = PUBLISHED_DIGESTS_LIMIT): Promise<string[]> {
  try {
    const { rows } = await pool.query<{ compiled_truth: string }>(
      `SELECT compiled_truth
         FROM agent_knowledge
        WHERE agent_id = 'scout' AND type = 'intel' AND slug LIKE 'intel/scout/%'
          -- Выпуск, который Telegram не принял, опубликованным не считается:
          -- иначе повторная попытка отсекалась как «почти дословный повтор»
          -- самой себя. Записи без поля (старые) — как раньше, опубликованы.
          AND COALESCE(metadata->>'sent_to_tg', 'true') <> 'false'
        ORDER BY slug DESC
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => r.compiled_truth).filter(Boolean);
  } catch (err) {
    // Без памяти канала прогон идёт, но предохранитель повтора слеп — об этом
    // обязана остаться строка, а не тишина (§4.0).
    console.error('[scout-digest] прошлые выпуски не прочитаны, повтор не сверяется:', err instanceof Error ? err.message : err);
    return [];
  }
}

/**
 * Отметка «показано» — только если выпуск ушёл хотя бы в один канал (23.11).
 *
 * Раньше она писалась до отправки: Telegram не принял выпуск — а новости уже
 * числились показанными на 30 суток, и следующий прогон их отсекал. Не ушёл
 * никуда — отметки нет, и следующий прогон берёт те же новости заново.
 * Отказ записи не роняет прогон (выпуск уже у людей), но называется в логе.
 */
export async function recordSeenIfShown(
  shown: { sent: boolean; aiSent: boolean },
  write: () => Promise<void>,
): Promise<'written' | 'not_shown' | 'failed'> {
  if (!shown.sent && !shown.aiSent) return 'not_shown';
  try {
    await write();
    return 'written';
  } catch (err) {
    console.error('[scout-digest] отметка «показано» не записалась — новости могут повториться:', err instanceof Error ? err.message : err);
    return 'failed';
  }
}

/**
 * Блок «уже опубликовано» для промпта синтеза. Чистая функция: пусто на входе —
 * пустая строка (не занимаем контекст заглушкой). Это ДАННЫЕ на каждом прогоне,
 * а не разрастание шаблона: инструкция одна, содержимое приносит БД.
 */
export function publishedDigestsBlock(texts: string[], maxChars = PUBLISHED_BLOCK_MAX_CHARS): string {
  const nonEmpty = texts.map((t) => t.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return '';
  const block =
    `=== УЖЕ ОПУБЛИКОВАНО В КАНАЛЕ (последние выпуски) ===\n` +
    `НЕ пересказывай эти сюжеты, даже если сегодня они пришли из другого источника другими словами. ` +
    `Повтор допустим только при РАЗВИТИИ сюжета — новом факте, которого нет в выпусках ниже.\n\n` +
    nonEmpty.join('\n\n--- (предыдущий выпуск) ---\n\n');
  return block.length > maxChars ? `${block.slice(0, maxChars - 1)}…` : block;
}

/**
 * Детерминированный предохранитель на выходе: выпуск, почти дословно
 * повторяющий один из предыдущих, в канал не уходит. Промпт-эшелон выше —
 * вероятностный (модель может ослушаться); этот — нет.
 */
export function isNearRepeatOfPrevious(
  digest: string,
  previous: string[],
  threshold = REPEAT_DIGEST_THRESHOLD,
): boolean {
  return previous.some((p) => p.trim() && jaccardSimilarity(digest, p) >= threshold);
}

// Фактчек-гейты переехали в lib/agents/fact-check.ts — они нужны ВСЕМ
// публикаторам в каналы (инцидент 31.07: пост intelligence-monitor с
// перенесёнными числами ушёл в AI-канал мимо гейтов, живших только здесь).
// Re-export — обратная совместимость импортов и сторожей.
export { unsourcedPercents } from '@/lib/agents/fact-check';
// unsupportedClaims больше не зовётся отсюда (29.08): тонкая обёртка теряет
// причину отказа судьи, а причина — это то, ради чего разбор и открывают.
// Везде judgeClaims, у которого исход именной.
import { unsourcedPercents, judgeClaims, stripUnsupported, hasSubstance, tidySections, type JudgeFailure } from '@/lib/agents/fact-check';
import { describeRecentAiFailures } from '@/lib/ai/failure-trace';
import { aiPostTooThin, aiPostMaterials, aiPostShape, kamchatkaDate, toJournalLayout } from '@/lib/notifications/ai-post-shape';

const ARTICLE_USER_AGENT = 'Mozilla/5.0 (compatible; TourHab/1.0 Scout)';
/** Потолок тела статьи: дальше берётся 2500 знаков текста, мегабайты не нужны. */
const ARTICLE_BODY_LIMIT = 600_000;

/**
 * Сырой HTML страницы: прямой запрос, при отказе — тот же адрес через реле.
 * '' — не достали (это «не знаю», а не «страница пустая»).
 *
 * Статья с гео-закрытого сайта (openai.com, anthropic.com) с прода не
 * читается — тогда тот же адрес через реле, как и у фида. Без реле
 * остаётся прежнее: текст недоступен, модель опирается на заголовок.
 */
export async function readArticleHtml(url: string): Promise<string> {
  // Адрес статьи приходит из чужой ленты (среди них — новые посты Hacker
  // News, их пишет кто угодно). До 23.11 он читался голым `fetch` с
  // редиректами: ответ 302 на внутренний адрес уводил запрос прод-сервера
  // внутрь сети. `safeFetchText` судит адрес и каждое перенаправление заново.
  const direct = await safeFetchText(url, { userAgent: ARTICLE_USER_AGENT, timeoutMs: 8000 });
  if (direct.ok) return direct.body;
  // Адрес отвергнут как внутренний — реле в обход не зовём.
  if (direct.blocked) return '';
  if (!relayConfigured() || !shouldFallbackToRelay({ status: direct.status ?? null })) return '';
  try {
    // Реле — наш адрес из окружения, со своим списком разрешённых хостов.
    const res = await fetch(relayFetchUrl(relayBase(), url), {
      headers: { ...relayHeaders(), 'User-Agent': ARTICLE_USER_AGENT },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return '';
    return (await res.text()).slice(0, ARTICLE_BODY_LIMIT);
  } catch (err) {
    console.error('[scout-digest] статья через реле не прочиталась:', err instanceof Error ? err.message : err);
    return '';
  }
}

/**
 * Тянет текст статьи для фактчека: Firecrawl (если есть ключ и адрес можно
 * отправить в облако) → обычный fetch + грубое извлечение текста из HTML.
 * Возвращает '' при неудаче. Дайджест владельцу
 * тогда может опереться на заголовок; в канал такая новость не идёт — модель
 * для неё не вызывается.
 */
export async function fetchArticleText(url: string): Promise<string> {
  if (!url) return '';
  // Пост Telegram: страница самого поста отдаёт обёртку виджета без текста.
  // Читаем превью канала и берём оттуда ИМЕННО этот пост (04.09: обёртку
  // сняли как «текст статьи», модель ответила отказом, отказ ушёл в канал).
  const tgPreview = telegramPreviewUrlForPost(url);
  if (tgPreview) {
    const html = await readArticleHtml(tgPreview);
    return html ? telegramPostText(html, url).slice(0, 2500) : '';
  }
  // Firecrawl (решение владельца 06.12): отказ облака обёртка называет своей
  // строкой в логе — нет ключа, адрес не отправлен, ошибка облака, страница
  // с ошибкой, пустая страница. На любом отказе статья читается напрямую.
  const scraped = await firecrawlScrape(url);
  if (scraped.ok) return scraped.page.markdown.slice(0, 2500);
  const html = await readArticleHtml(url);
  if (!html) return '';
  // Снятие тегов — общее (lib/html/text). Сущности здесь гасятся ОПТОМ,
  // а не разворачиваются: разведчику нужен текст для выжимки, не разметка.
  return stripTags(html, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2500);
}

// unsupportedClaims — тоже из общего модуля (см. комментарий у re-export выше).

/** Причина отказа судьи → код пропуска. Слова живут в SKIP_REASON_LABELS. */
function judgeSkipReason(why: JudgeFailure): string {
  return `judge_${why}`;
}

/**
 * Учитывает здоровье источников за прогон, персистит в agent_memory и алертит
 * про молчащие фиды (дебаунс). Переиспользует детерминированный evaluateDeadSources
 * из safety. Не критично для дайджеста — ошибки глотаем.
 */
async function recordSourceHealthAndAlert(
  fetched: SourceFetch[],
): Promise<{ sources_ok: number; sources_total: number; dead_sources: string[]; sources: ScoutSourceReport[] }> {
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const entries: Array<SourceHealthEntry & { category: SourceCategory; via?: FetchVia }> = fetched.map(f => ({
    key: f.key, label: f.label, category: f.category, status: f.status, rawItems: f.items.length, inserted: 0,
    ...(f.error ? { error: f.error } : {}),
    ...(f.via ? { via: f.via } : {}),
  }));

  let deadLabels: string[] = [];
  // Память может быть недоступна — тогда отчёт строим по одному этому прогону:
  // статус и число items честны и без истории, теряется только «молчит N часов».
  let map: ScoutHealthMap = applyRun({}, entries, nowIso);
  try {
    const stored = await agentMemory.recall('scout-digest', 'source_health', 1).catch(() => []);
    const prevMap = ((stored[0]?.value as { map?: ScoutHealthMap } | undefined)?.map) ?? {};
    map = applyRun(prevMap, entries, nowIso);

    const rows = mapToRows(map);
    const dead = evaluateDeadSources(rows, SCOUT_SOURCE_EXPECTATIONS, nowMs);
    deadLabels = dead.map(d => d.label);

    const toAlert = dueForAlert(dead, rows, nowMs);
    if (toAlert.length > 0) {
      await tgSend(formatScoutDeadSources(toAlert));
      map = markAlertedInMap(map, toAlert.map(d => d.key), nowIso);
    }

    await agentMemory.remember({
      agent_id: 'scout-digest',
      memory_type: 'source_health',
      key: 'sources',
      value: { map } as unknown as Record<string, unknown>,
      source: 'scout_digest_cron',
      expires_at: new Date(nowMs + 90 * 24 * 60 * 60 * 1000),
    });
  } catch {
    // health — вспомогательное, не роняем дайджест
  }

  return {
    sources_ok: entries.filter(e => e.status === 'ok').length,
    sources_total: entries.length,
    dead_sources: deadLabels,
    sources: buildSourceReport(entries, map, nowMs),
  };
}

/**
 * Системный промпт основного выпуска владельцу. Приоритеты — из общего блока,
 * чтобы не разъехаться с монитором и мостом. Пост в @ai_hub_money этот промпт
 * не собирает.
 */
export function ownerDigestSystemPrompt(): string {
  return `Ты разведчик туристической платформы Ведар (vedarai.ru, Камчатка).
${VEDAR_PROMPT_BLOCK}

Твоя задача — прочитать сигналы из RSS-лент и выбрать из них то немногое, что касается НАС. Выпуск — от 3 до 7 пунктов на все разделы вместе, не больше. Сигналов десятки, и почти все проходят мимо — это нормально.

ЧТО ТАКОЕ «КАСАЕТСЯ НАС». Пункт попадает в выпуск, только если по нему можно что-то решить или сделать одному из трёх:
  1) туристу или оператору на Камчатке;
  2) нашей платформе — странице, инструменту или процессу Ведара, который можно назвать;
  3) нам как разработчикам — практический open-source инструмент для кода Ведара или изменение MCP/A2A, которое касается нашего сервера.
Не проходит: чужие курорты и страны, спорт, погода в других регионах, конкурсы и символы чужих брендов, статистика о других городах, кадровые и зарплатные заявления, релиз модели и общая новость ИИ без названной страницы, инструмента или процесса Ведара. Сомневаешься — не включай: пропущенная мелочь дешевле выпуска, который читатель пролистывает.

Пункт — не пересказ заголовка. Одна-две фразы: что произошло (конкретика из сигнала) и, если связь настоящая, что это значит для нас. Из нескольких сигналов об одном — один пункт. Тема из прошлых выпусков — только с новым фактом, которого в них не было.

ПРАВИЛА РАЗДЕЛОВ:
- Раздел "AI & Tech" — только то, что называет страницу, инструмент или процесс Ведара и конкретное действие: GEO и цитирование ассистентами, MCP и A2A нашего сервера, практический open-source, MAX. Релиз модели, бенчмарк и новость лаборатории без этого — мимо.
- Раздел "Туриндустрия" — только то, что меняет условия для туризма на Камчатке или для наших операторов: правила и законы РФ о туризме, внутренний туризм, OTA, CRM для туроператоров. Чужой регион или страна — только если сигнал сам говорит о последствиях для внутреннего туризма. Платёжные сценарии и программы лояльности не предлагай.
- Раздел "Референсы и рынок" — передовые travel-tech продукты и новинки (Skift, Product Hunt): конкретные фичи/паттерны, которые можно перенять на нашу платформу (планировщик, заявка, ИИ-помощник, офлайн, карты, видимость в ИИ-поиске). Пиши, ЧТО именно сделали и что из этого нам стоит рассмотреть. Туры Ведара из нашей базы главнее партнёрских блоков.
- Раздел "Камчатка" — ЛЮБЫЕ новости о Камчатском крае: туризм, экология, транспорт, инфраструктура, погода, безопасность. Мы обслуживаем туристов на Камчатке — любой контекст о регионе ценен. Сигналы с пометкой [Safety-слой] — события из нашего собственного мониторинга безопасности региона (сейсмика, вулканы, дороги, пожары): излагай сам факт из заголовка, это и есть новость региона.
- СОСЕДНИЙ РЕГИОН — НЕ КАМЧАТКА. Если в сигнале назван Дальний Восток, федеральный округ, Сахалин, Приморье или "регионы ДФО", а Камчатский край или место на нём НЕ названы — в этот раздел сигнал не идёт. Не переписывай его как камчатский и не додумывай, что край сюда входит: включает или нет — этого в сигнале нет. Такой сигнал место найдёт в "Туриндустрии", если он про туризм. Пустой раздел уже разрешён выше и честнее расширенного: подменять регион соседним — то же враньё, что выдумывать факт, только тише.
- Раздел, в котором буквально ноль материалов, НЕ ПИШИ ВОВСЕ — ни заголовка, ни строки о том, что новостей нет. Отсутствие раздела ничего не утверждает, а строка «нет значимых сигналов» утверждает, что за сутки по теме ничего не случилось, и проверить это нечем.

НЕ ВРАТЬ. Пиши только то, что есть в сигналах:
- Цифры, цены, версии, названия фич и технический механизм — ДОСЛОВНО из сигнала. Нет в сигнале — не пиши.
- Особенно про цены и тарифы: "без изменения цены", "дешевле", "бесплатно" — только если это сказано в сигнале. Не выводи из общих соображений.
- Если известен только заголовок — пиши общо, что появилось, без выдуманной конкретики.
- ДАТЫ: не пиши дат публикации и «сегодня/вчера/на этой неделе». Дата в тексте
  допустима только если она дословно стоит в сигнале как дата события.
  Выпуск 03.09 был удержан ровно за «опубликовано 3 сентября 2026», которого
  в источнике не было.
- Не объединяй РАЗНЫЕ сигналы в один вывод, тренд или причинность, если этого
  нет дословно ни в одном источнике (даже без цифр — судья считает выдумкой
  саму связку). Для сигналов с пометкой ТЕКСТ — можно опираться на её
  содержание; для сигналов без ТЕКСТ (только заголовок) — один заголовок,
  один отдельный факт, без параллелей с другими пунктами раздела.
- Лучше скромный честный пункт, чем эффектный с выдумкой. Выдуманный факт = провал.

Связь с платформой добавляй, ТОЛЬКО если она настоящая и конкретная.
Натянутая привязка ("может быть полезно для рекомендаций в туризме") хуже её
отсутствия: она ничего не сообщает и обесценивает остальной текст. Нет связи —
просто скажи, что произошло.

Пустых обещаний не давать: "стоит следить за обновлениями", "может изменить
рынок" — это не инсайт. Либо конкретика из сигнала, либо пункт не нужен.

Формат ответа — только HTML для Telegram, без markdown:
<b>Дайджест [дата]</b>

<b>AI & Tech</b>
- [что произошло, конкретика из сигнала; что это значит для нас — если связь настоящая]

<b>Туриндустрия</b>
- [что меняется для туризма на Камчатке или для наших операторов]

<b>Референсы и рынок</b>
- [какую фичу/паттерн внедрил передовой продукт и что нам стоит рассмотреть]

<b>Камчатка</b>
- [краткий инсайт про Камчатский край]

Пиши по-русски. Кратко и по делу. Без воды.`;
}

export interface ScoutDigestOptions {
  /**
   * Результат поиска по X с раннера GitHub (scripts/scout-x-fetch.ts); null —
   * раннер ничего не передал. Прод в xAI сам не ходит: закрыт по региону.
   */
  xFromRunner?: XSearchResult | null;
}

export async function runScoutDigest(opts: ScoutDigestOptions = {}): Promise<DigestResult> {
  const start = Date.now();

  // Warm-up: read platform state and own run history before doing any work.
  // recentRuns tells the agent what it already processed so it avoids duplicates.
  const briefing = await readAgentBriefing('scout-digest');

  // Последние выпуски канала: модели — чтобы не пересказывала, предохранителю
  // перед отправкой — чтобы почти дословный повтор не ушёл подписчикам.
  const publishedDigests = await recentPublishedDigests();

  // Collect signals in parallel — RSS плюс safety-слой, с честным статусом каждого
  const fetched = await Promise.all([...RSS_SOURCES.map(fetchSource), fetchXSource(opts.xFromRunner ?? null), fetchSafetyLayerSource()]);
  // Отсев старья идёт ЗДЕСЬ, а не внутри fetchSource: там считается rawItems
  // здоровья источника, и фид, отдавший десять архивных записей, обязан
  // числиться живым, а не «пустым». Иначе починка гналась бы за призраком
  // мёртвой ленты вместо настоящей причины.
  const nowMs = Date.now();
  const allItems: RssItem[] = [];
  const staleDropped: Record<string, number> = {};
  for (const f of fetched) {
    for (const item of f.items) {
      if (classifyItemAge(item.publishedAt, nowMs) === 'stale') {
        staleDropped[f.label] = (staleDropped[f.label] ?? 0) + 1;
        continue;
      }
      allItems.push(item);
    }
  }

  // Здоровье источников: делает «нет сигналов» диагностируемым (живой фид без
  // новостей vs мёртвый фид) и алертит про молчащие. До любых ранних выходов.
  const health = {
    ...(await recordSourceHealthAndAlert(fetched)),
    // Состояние реле — в каждый возврат: 03.09 в SCOUT_RELAY_BASE на Timeweb
    // попала строка с опечаткой, и каждый фолбэк падал на разборе адреса, а
    // отчёт читался как «реле отказало» у всех фидов разом. 'bad_base'
    // называет беду по имени.
    relay: relayStatus(),
    // Класс беды — выше; здесь — что именно стоит в переменной, чтобы чинили
    // строку, а не гадали (03.09: третий прогон подряд с bad_base после
    // «поправили переменную»).
    relay_detail: relayBaseProblem(),
    // Что выброшено как старьё и у кого — иначе отсев молчит, а молчащий
    // фильтр неотличим от неработающего. Пусто — сегодня старья не было;
    // это законный ноль, а не «не считали».
    stale_dropped: staleDropped,
    stale_window_days: MAX_ITEM_AGE_DAYS,
    // Линза «ИИ-фичи для Ведара» (03.09, слово владельца: «меня интересуют от
    // разведчика именно ИИ-фичи для проекта»). Идёт ДО ворот выпуска и своей
    // памятью отсеивает уже виденные статьи, поэтому живёт рядом со здоровьем
    // источников: `...health` уезжает в каждый возврат прогона, и итог линзы
    // виден даже когда выпуск не ушёл. Улики проверяются машиной, владельцу
    // уходит отдельная заметка — см. lib/agents/scout-ai-features.
    ai_features: await runAiFeatureLens(
      interleaveBySource(allItems.filter(i => AI_LABELS.has(i.source))),
      fetchArticleText,
    ),
  };

  if (allItems.length === 0) {
    return { signals_found: 0, digest_sent: false, digest_skip_reason: 'no_rss_items', duration_ms: Date.now() - start, ...health , ...AI_CHANNEL_ABORTED };
  }

  // Cross-run dedup: URL за 30 суток + заголовок за 7 (см. filterUnseen)
  const now = Date.now();
  const seenRaw = await agentMemory.recall('scout-digest', 'seen_urls', 1);
  const storedEntries: SeenEntry[] = (seenRaw[0]?.value as { urls?: SeenEntry[] } | undefined)?.urls ?? [];
  const activeEntries = storedEntries.filter(e => now - e.t < THIRTY_DAYS_MS);

  const { fresh: freshItems, repeatsByUrl, repeatsByTitle } = filterUnseen(allItems, activeEntries, now);
  // Число видно в ответе крона: если фильтр начнёт съедать живые новости,
  // это станет заметно по цифре, а не по ощущению «дайджест обмельчал».
  const repeats_suppressed = repeatsByUrl + repeatsByTitle;

  if (freshItems.length === 0) {
    const sent = await tgSend(
      `<b>Дайджест ${kamchatkaDate(new Date(), {})}</b>\n\nНовых сигналов за сутки нет. Мониторинг продолжается.`,
    );
    return { signals_found: 0, digest_sent: sent, ...(sent ? {} : { digest_skip_reason: 'telegram_send_failed' }), duration_ms: Date.now() - start, ...health, repeats_suppressed , ...AI_CHANNEL_ABORTED };
  }

  /**
   * Нижний порог выпуска.
   *
   * 07.09 в канал ушёл дайджест ИЗ ОДНОГО пункта. Сбор был исправен: 16
   * источников из 16 живы, 78 материалов получено. Но за 25 минут до этого
   * прогон уже разобрал ту же ленту, и межпрогонный дедуп снял 77 записей из
   * 78. Ворота были только на НОЛЬ — ноль умел молчать, а единица шла в печать.
   *
   * Выпуск из одного пункта хуже молчания: подписчик видит не «сегодня тихо»,
   * а сломанного агента, и следующий полноценный выпуск читает с меньшим
   * доверием. Молчание же тут не потеряется — счётчик silent_runs краснит крон
   * на третьем подряд (max_silent_runs), то есть систематический недобор
   * потребует человека, а разовый пройдёт тихо и правильно.
   */
  if (freshItems.length < MIN_SIGNALS_FOR_DIGEST) {
    return {
      signals_found: freshItems.length, digest_sent: false,
      digest_skip_reason: 'too_few_signals',
      duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
    };
  }

  // Дедупликация: одна история из нескольких источников → одна запись
  const dedupedItems = deduplicateBySimilarity(freshItems, i => i.title, 0.5);

  /**
   * Текст статьи для ограниченного числа сигналов на раздел (24.08, причина
   * молчания с 01.08). Раньше и писателю, и фактчек-судье доставался ОДИН
   * голый заголовок на сигнал. AI-канал ниже давно тянет текст статьи именно
   * потому, что «у модели только заголовки» — прямая цитата из его же
   * комментария. Основной дайджест этого не делал: писателя просили выделить
   * 3-5 инсайтов (синтез по определению), а судья (JUDGE_SYSTEM в fact-check.ts)
   * помечает как «неподтверждённое» любую связку и следствие, которых нет
   * ДОСЛОВНО в источнике. На одних заголовках синтез почти всегда такую
   * связку добавляет — отсюда unsupported_claims каждый прогон подряд.
   *
   * По 4 сигнала на раздел (а не по всем) — бюджет символов у судьи не
   * бесконечный (см. sources.slice в fact-check.ts, поднят вместе с этой
   * правкой). Safety-слой Камчатки без url — fetchArticleText вернёт '' и
   * останется голым заголовком; это верно и раньше: факт уже наш собственный,
   * подтверждать его статьёй не у чего.
   *
   * Поднято с 2 до 4 (29.08) — после первой правки молчание продолжалось
   * (17-26.08 подряд): двух текстов на раздел мало, когда сигналов в разделе
   * больше — оставшиеся голые заголовки писатель всё равно тянет в общий
   * инсайт раздела, и судья снова видит связку без текстового подтверждения.
   * Расчёт запаса, стоявший здесь до 29.08, был НЕВЕРЕН: «4×700 на раздел из
   * 4 разделов — 11200 худшего случая, запас до 16000 остаётся» считал только
   * обогащённые статьи и забывал, что список строится по ВСЕМ сигналам. При
   * 53 (максимум из журнала прогонов) голых заголовков остаётся тридцать семь
   * — ещё около 3900 знаков, и итог порядка 16900 уходил за потолок судьи.
   * Писатель видел источники целиком, судья — усечённые, и утверждение,
   * опиравшееся на хвост, честно не находило подтверждения. Потолок поднят
   * (JUDGE_SOURCES_LIMIT), а сам обрез теперь называется вслух в промпте.
   */
  const ARTICLE_TEXT_PER_CATEGORY = 4;
  const perCategoryPicks = new Map<SourceCategory, RssItem[]>();
  for (const item of dedupedItems) {
    const cat = CATEGORY_BY_LABEL.get(item.source);
    if (!cat) continue;
    // Страницу поста X с прода не прочитать (закрыта из РФ и отдаётся
    // скриптом); суть поста уже в заголовке от xAI — тянуть нечего.
    if (item.source === X_SOURCE.label) continue;
    const picks = perCategoryPicks.get(cat) ?? [];
    if (picks.length < ARTICLE_TEXT_PER_CATEGORY) {
      picks.push(item);
      perCategoryPicks.set(cat, picks);
    }
  }
  const toEnrich = [...perCategoryPicks.values()].flat();
  const textByItem = new Map<RssItem, string>();
  await Promise.all(toEnrich.map(async item => {
    const text = await fetchArticleText(item.url);
    if (text) textByItem.set(item, text);
  }));

  // AI synthesis
  const signalsList = dedupedItems
    .map(i => {
      const text = textByItem.get(i);
      return text ? `[${i.source}] ${i.title}\nТЕКСТ: ${text.slice(0, 700)}` : `[${i.source}] ${i.title}`;
    })
    .join('\n');

  // Build context section from briefing so AI knows current state and prior runs.
  // recentRuns — только метаданные запусков; тексты уже выданных выпусков
  // подаёт publishedDigestsBlock, без него «не дублировать» не на что опереться.
  const contextSection = [
    briefing.platformSummary ? `=== ТЕКУЩЕЕ СОСТОЯНИЕ ПЛАТФОРМЫ ===\n${briefing.platformSummary}` : '',
    briefing.recentRuns ? `=== МОИ ПОСЛЕДНИЕ ЗАПУСКИ ===\n${briefing.recentRuns}` : '',
    publishedDigestsBlock(publishedDigests),
  ].filter(Boolean).join('\n\n');

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: ownerDigestSystemPrompt(),
    },
    {
      role: 'user',
      // Сигналы — заголовки чужих лент и каналов: обрамляются как данные.
      // Контекст (наш) остаётся снаружи забора.
      content: `${contextSection ? contextSection + '\n\n' : ''}Сигналы за ${kamchatkaDate(new Date(), {})}:\n\n${wrapUntrusted('сигналы разведки', signalsList)}`,
    },
  ];

  /**
   * Синтез через ЧЕСТНЫЙ к отказу вызов (22.08).
   *
   * `callAIQuality` при отказе всех провайдеров возвращает не пустоту, а
   * строку-заглушку. Она непустая, поэтому проверка `synthesis_null` её
   * пропускала, и прогон шёл дальше — с «дайджестом», в котором написано
   * «сервис недоступен». Дальше его судил фактгейт и, разумеется, заворачивал.
   * Улика была на виду: у всех 21 несостоявшегося прогона `llm_calls: 1`
   * против 2-7 у состоявшихся — ответ не пришёл ни один.
   *
   * `callAIQualityOrNull` отдаёт то же самое честным `null`. Заглушка,
   * принятая за текст, — третье место того же дефекта за день (были судья
   * фактгейта и диагноз в алерте).
   */
  let digest: string | null = null;
  try {
    digest = await callAIQualityOrNull(messages, { maxTokens: 1600 });
  } catch {
    digest = null;
  }

  if (!digest) {
    // К коду прикладывается СЛЕД отказов провайдеров (29.08) — тот же приём,
    // что у судьи с 23.08. Без него `synthesis_null` называет исход («текста
    // нет»), но не причину, а причин две с разным лечением: модель ответила
    // пустотой или не ответил никто. Прогон 27.08 встал именно здесь с
    // `llm_calls: 0` — по одному коду отличить одно от другого было нельзя.
    const trace = describeRecentAiFailures();
    return {
      signals_found: freshItems.length, digest_sent: false, digest_skip_reason: 'synthesis_null',
      ...(trace ? { digest_skip_detail: trace } : {}),
      duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
    };
  }

  // Реплика модели вместо выпуска — не публикуем и называем это своим именем.
  // Проверка стоит ПЕРВОЙ из содержательных: отказ проходит и числовой
  // фактчек, и судью (утверждать ему нечего), а дальше уезжает в канал.
  const digestRefusal = modelRefusalIssue(digest);
  if (digestRefusal) {
    return {
      signals_found: freshItems.length, digest_sent: false, digest_skip_reason: 'model_refusal',
      digest_skip_detail: digestRefusal,
      duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
    };
  }

  // Все разделы пусты — владельцу НЕ публикуем. Раньше здесь всё равно шёл
  // tgSend, и в канал уходил дайджест из трёх строк «Нет значимых сигналов за
  // сегодня». Сообщение «сегодня новостей нет» не стоит публикации: оно ничего
  // не несёт и приучает пролистывать. seen_urls тоже не трогаем — вернёмся
  // завтра. Пустота из-за отсева приоритетов — другой случай: пост в
  // @ai_hub_money собирается ниже из сырых сигналов, его этот выход не глушит.
  //
  // Считается ПО СУЩЕСТВУ, а не по числу заглушек (06.09): заглушку больше не
  // ставят ни писатель, ни фактчек — пустой раздел исчезает целиком. Прежний
  // порог «четыре строки-заглушки» после этого не срабатывал бы никогда, и
  // выпуск из одних заголовков ушёл бы в канал.
  // Заглушки и опустевшие разделы — вон, детерминированно (промпт просит, но
  // не гарантирует). Имена убранных разделов уходят в журнал прогона: пустота
  // должна быть слышна НАМ, а не подаваться читателю как факт о регионе.
  // Отсев приоритетов — код, не модель. Повтор после переписывания и перед
  // отправкой: фактчек может вернуть вычеркнутый пункт. Опустевший из-за
  // отсева выпуск владельцу не уходит, но пост в @ai_hub_money собирается
  // своим путём — он берёт сырые сигналы, не текст выпуска.
  let linesDropped = 0;
  const sectionsEmpty: string[] = [];
  const digestBeforeFilter = digest;
  let ownerHeld: 'all_sections_empty' | 'near_repeat' | null = null;
  const screenOwner = (text: string): string => {
    const screened = dropInapplicableDigestLines(text);
    if (screened.dropped.length > 0) {
      console.error(`[scout-digest] отсеяно пунктов без пользы Ведару: ${screened.dropped.length}`);
      linesDropped += screened.dropped.length;
    }
    const tidied = tidySections(screened.text);
    if (tidied.emptied.length > 0) sectionsEmpty.push(...tidied.emptied);
    return tidied.text;
  };
  digest = screenOwner(digest);
  const allEmpty = !hasSubstance(digest);
  if (allEmpty) {
    if (ownerFilterAbortsAiChannel({
      reason: 'all_sections_empty',
      linesDropped,
      alreadyRepeatBeforeFilter: false,
    })) {
      return { signals_found: 0, digest_sent: false, digest_skip_reason: 'all_sections_empty', duration_ms: Date.now() - start, ...health, repeats_suppressed , ...AI_CHANNEL_ABORTED };
    }
    ownerHeld = 'all_sections_empty';
  }

  // ── Фактчек основного дайджеста ────────────────────────────────────────────
  // Те же два гейта, что давно стоят на посте в AI-канал. Здесь их не было — и
  // 25.07.2026 в дайджест ушло «Claude Opus 5 — без изменения цены», хотя цена
  // изменилась вдвое. Модель не врала злонамеренно: ей просто не запретили
  // додумывать, и никто не сверял результат с источником.
  let claimsDropped: number | undefined;
  let claimsDroppedDetail: string | undefined;
  if (!ownerHeld) {
    let bad = unsourcedPercents(digest, signalsList);
    if (bad.length > 0) {
      const fix: ChatMessage[] = [
        ...messages,
        { role: 'assistant', content: digest },
        { role: 'user', content: `В тексте есть проценты, которых НЕТ в сигналах: ${bad.join(', ')}. Перепиши дайджест, убрав все неподтверждённые числа (формулируй без них). Верни только исправленный текст.` },
      ];
      const retry = await callAIQualityOrNull(fix, { maxTokens: 1600 }).catch(() => null);
      if (retry) {
        digest = screenOwner(retry);
        if (!hasSubstance(digest)) ownerHeld = 'all_sections_empty';
        else bad = unsourcedPercents(digest, signalsList);
      }
    }
    if (!ownerHeld && bad.length > 0) {
      return { signals_found: freshItems.length, digest_sent: false, digest_skip_reason: 'unsourced_percents', duration_ms: Date.now() - start, ...health, repeats_suppressed , ...AI_CHANNEL_ABORTED };
    }

    // Судья отвечает ПРИЧИНОЙ отказа, а не просто отказом: «молчит провайдер»
    // и «ответила прозой вместо JSON» чинятся в разных местах, и одно слово на
    // оба отправляет чинить не туда.
    const verdict = !ownerHeld ? await judgeClaims(digest, signalsList) : null;
    if (verdict && !verdict.ok) {
      return {
        signals_found: freshItems.length, digest_sent: false,
        digest_skip_reason: judgeSkipReason(verdict.why),
        ...(verdict.sample ? { digest_skip_detail: verdict.sample } : {}),
        duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
      };
    }
    let claims: string[] | null = verdict ? verdict.unsupported : null;
    // До двух попыток исправления (29.08, было одна): одна попытка часто
    // убирала часть выдуманных связок, но не все — судья возвращал новый
    // непустой список, и прогон уходил в unsupported_claims, хотя текст стал
    // ближе к источникам. Вторая попытка получает СВЕЖИЙ список от судьи по
    // ПЕРЕПИСАННОМУ тексту, не повторяет старые претензии.
    for (let attempt = 0; attempt < 2 && claims !== null && claims.length > 0; attempt++) {
      const fix: ChatMessage[] = [
        ...messages,
        { role: 'assistant', content: digest },
        { role: 'user', content: `Эти утверждения НЕ подтверждаются сигналами (выдумка, искажение или связка между разными сигналами, которой нет в тексте): ${claims.join(' | ')}. Перепиши дайджест строго по источникам: убери связки и выводы, для которых нет дословного текста, не добавляй новых непроверенных фактов. Верни только исправленный текст.` },
      ];
      const retry = await callAIQualityOrNull(fix, { maxTokens: 1600 }).catch(() => null);
      if (!retry) break;
      digest = screenOwner(retry);
      if (!hasSubstance(digest)) {
        ownerHeld = 'all_sections_empty';
        break;
      }
      // judgeClaims, а НЕ unsupportedClaims (29.08). Тонкая обёртка
      // схлопывает все шесть причин отказа судьи в один `null`, и до этой
      // правки повторная сверка, упавшая из-за молчащих провайдеров,
      // доезжала до отчёта как `factcheck_judge_mute` — «проверяющая модель
      // не ответила». Первая сверка при этом причину называла точно.
      // Владельца отправляли чинить промпт при мёртвой инфраструктуре —
      // ровно тот дефект, что чинили 22.08 в самом судье и 23.08 в алерте.
      const recheck = await judgeClaims(digest, signalsList);
      if (!recheck.ok) {
        return {
          signals_found: freshItems.length, digest_sent: false,
          digest_skip_reason: judgeSkipReason(recheck.why),
          ...(recheck.sample ? { digest_skip_detail: recheck.sample } : {}),
          duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
        };
      }
      claims = recheck.unsupported;
    }
    // Условие записано как `if (claims === null)`: сторож channel-fact-gate
    // держит эту форму. Если выпуск владельцу уже удержан отсевом, судью не
    // звали и claims пуст — это не отказ судьи, прогон идёт дальше к AI-каналу.
    if (claims === null) {
      if (!ownerHeld) {
        // null достижим одним путём: переписывание не удалось. Отказ повторной
        // сверки уходит выше со своей причиной.
        return {
          signals_found: freshItems.length, digest_sent: false, digest_skip_reason: 'factcheck_judge_mute',
          duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
        };
      }
    }
    if (!ownerHeld && claims && claims.length > 0) {
      // Остаток после двух переписываний вычёркивается ПО СТРОКАМ, а выпуск
      // уходит без них (02.09). До этого дня любой остаток отменял выпуск
      // целиком: писатель убирал одни связки и добавлял другие, судья
      // находил новые, и с 17.08 в канал не ушло ни одного выпуска — при
      // том, что девять пунктов из десяти каждый раз были подтверждены.
      // Лучше не выпустить пункт с выдумкой, чем выпустить его; но лучше
      // выпустить девять честных пунктов, чем ни одного.
      //
      // Черта, за которой всё же отмена: судья назвал фразу, а в тексте её
      // не нашлось (unmatched) — тогда «убрали» сказать нельзя, и это «не
      // смогли проверить», а не «чисто» (§4.0); либо после вычёркивания в
      // выпуске не осталось ни одного пункта.
      //
      // САМИ УТВЕРЖДЕНИЯ уезжают в отчёт (29.08): что вычеркнуто — в
      // claims_dropped_detail, что не нашлось — в digest_skip_detail. Код
      // называет КЛАСС беды, а чинят конкретное — без текста чинили вслепую
      // три недели.
      const cut = stripUnsupported(digest, claims);
      if (cut.unmatched.length > 0 || !hasSubstance(cut.text)) {
        const why = cut.unmatched.length > 0
          ? `не нашли в тексте: ${describeClaims(cut.unmatched, 170)}`
          : `после вычёркивания ${cut.dropped.length} выпуск опустел`;
        return {
          signals_found: freshItems.length, digest_sent: false,
          digest_skip_reason: 'unsupported_claims',
          digest_skip_detail: why.slice(0, 200),
          duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
        };
      }
      digest = cut.text;
      claimsDropped = cut.dropped.length;
      claimsDroppedDetail = describeClaims(cut.dropped);
      digest = screenOwner(digest);
      if (!hasSubstance(digest)) {
        ownerHeld = 'all_sections_empty';
        claimsDropped = undefined;
        claimsDroppedDetail = undefined;
      }
    }
  }

  // Предохранитель повторов: выпуск, почти дословно совпадающий с уже
  // опубликованным, в канал не уходит. Сигналы seen НЕ помечаем — они честно
  // свежие и завтра пойдут в новый синтез; провалился именно текст выпуска.
  if (!ownerHeld && isNearRepeatOfPrevious(digest, publishedDigests)) {
    const alreadyRepeatBeforeFilter = isNearRepeatOfPrevious(digestBeforeFilter, publishedDigests);
    if (ownerFilterAbortsAiChannel({
      reason: 'near_repeat',
      linesDropped,
      alreadyRepeatBeforeFilter,
    })) {
      return {
        signals_found: freshItems.length, digest_sent: false, repeat_blocked: true, digest_skip_reason: 'near_repeat',
        duration_ms: Date.now() - start, ...health, repeats_suppressed, ...AI_CHANNEL_ABORTED,
      };
    }
    ownerHeld = 'near_repeat';
  }

  // Запись отметки «показано»; зовётся после отправки — recordSeenIfShown.
  const markSeen = async (): Promise<void> => {
    const updatedEntries: SeenEntry[] = [
      ...activeEntries,
      // h — заголовок: он переживает смену ссылки и ловит перепечатку завтра.
      ...freshItems.map(i => ({ u: i.url || i.title, t: now, h: i.title })),
    ].slice(-1000);
    await agentMemory.remember({
      agent_id: 'scout-digest',
      memory_type: 'seen_urls',
      key: 'url_set',
      value: { urls: updatedEntries } as unknown as Record<string, unknown>,
      source: 'scout_digest_cron',
      expires_at: new Date(now + 60 * 24 * 60 * 60 * 1000), // renew 60d; internal filter handles 30d per-entry
    });
  };

  // Последняя правка — после фактчека (он сверяет числа в английской записи
  // источника): оборванный хвост и русская запись разрядов (lib/text/digest-polish).
  // Отсев ещё раз после полировки: перед отправкой вычеркнутое не возвращается.
  let tailDropped: string | undefined;
  let sendDetail: string | undefined;
  let sent = false;
  if (!ownerHeld) {
    const polished = polishDigest(digest);
    digest = screenOwner(polished.text);
    if (!hasSubstance(digest)) {
      ownerHeld = 'all_sections_empty';
    } else {
      tailDropped = polished.dropped.length > 0 ? polished.dropped.join(' | ').slice(0, 200) : undefined;
      if (tailDropped) console.error('[scout-digest] оборванный хвост выпуска отрезан:', tailDropped);
      sent = await tgSend(digest, (reason) => { sendDetail = reason; });
    }
  }

  // Post AI & Tech section only to the AI channel (@ai_hub_money — vibe-coding, 40K subs)
  //
  // Исход публикации во второй канал считается ЯВНО и уезжает в результат
  // прогона. Раньше он выбрасывался: `await tgSendRich(...)` без присваивания,
  // ни одного поля про этот канал в DigestResult, ни одной причины в
  // SKIP_REASON_LABELS. Канал мог молчать неделями при зелёном кроне — и это
  // ровно то, что произошло.
  let aiSent = false;
  let aiSkip: string | undefined = 'ai_digest_aborted';
  let aiSkipDetail: string | undefined;
  let aiClaimsDropped: number | undefined;
  let aiTailDropped: string | undefined;
  const aiChannelId = process.env.TELEGRAM_AI_CHANNEL_ID;
  if (!aiChannelId) {
    aiSkip = 'ai_channel_not_configured';
  } else {
    // Чередование по источникам (03.09) — внутри pickAiChannelItems, уже
    // после отсева: без даты или старше MAX_ITEM_AGE_DAYS (14 дней) в сигнал
    // не попадают. Иначе бездатные заняли бы все три слота, а промпт дату
    // требует и выдумывать её нельзя. Чередование нужно: иначе все три
    // сигнала приходили из первого фида списка (Simon Willison).
    const aiItems = pickAiChannelItems(dedupedItems.filter(i => AI_LABELS.has(i.source)), nowMs);
    if (aiItems.length === 0) {
      aiSkip = 'ai_no_items';
    } else {
      // Дата по Камчатке: вечерний прогон идёт уже в следующих камчатских сутках.
      const today = kamchatkaDate(new Date(), { day: 'numeric', month: 'long' });
      // Тянем текст статей (фон, cron) — чтобы модель опиралась на содержание, а не на заголовок
      const withText = await Promise.all(
        aiItems.map(async i => ({ ...i, text: await fetchArticleText(i.url) })),
      );
      // Без текста статьи новость в сигнал не идёт, и модель для неё не
      // вызывается. Если пригодных меньше двух — весь синтез канала пропускаем:
      // звать модель ради одного материала бессмысленно, ворота поста всё
      // равно потребуют два.
      const usable = selectAiChannelItemsWithArticleText(withText);
      if (usable.length < AI_CHANNEL_MIN_ITEMS_WITH_TEXT) {
        aiSkip = 'ai_no_article_text';
        aiSkipDetail = usable.length === 0
          ? 'ни у одной из отобранных новостей нет текста статьи'
          : 'текст статьи есть только у одной новости — модель не вызываем';
      } else {
      const aiSignals = usable.map(formatAiChannelSignal).join('\n\n---\n\n');
      const aiMessages: ChatMessage[] = [
        {
          role: 'system',
          content: aiChannelSystemPrompt(today),
        },
        {
          role: 'user',
          content: `Сигналы:\n\n${wrapUntrusted('сигналы AI-лент', aiSignals)}`,
        },
      ];
      let aiDigest = await callAIQualityOrNull(aiMessages, { maxTokens: 1600, temperature: AI_CHANNEL_TEMPERATURE }).catch((err: unknown) => {
        console.error('[scout-digest] AI-пост: запрос к модели упал:', err instanceof Error ? err.message : err);
        return null;
      });
      // Один повтор перед сдачей: пустой ответ бывает разовым (таймаут ноги,
      // перегрузка провайдера), а следующий выпуск только через полдня.
      // Размышление остаётся включённым — для прозы канала это решение
      // владельца (04.08, сторож deepseek-thinking-opt).
      if (!aiDigest) {
        aiDigest = await callAIQualityOrNull(aiMessages, { maxTokens: 1600, temperature: AI_CHANNEL_TEMPERATURE }).catch((err: unknown) => {
          console.error('[scout-digest] AI-пост: повтор запроса к модели упал:', err instanceof Error ? err.message : err);
          return null;
        });
      }
      if (!aiDigest) {
        // Тот же след отказов, что у основного выпуска (29.08). До 02.10 здесь
        // стоял голый `.catch(() => null)`: владелец получал «модель не вернула
        // AI-пост» каждый час, а чинить провайдера или промпт — понять было не
        // из чего.
        aiSkip = 'ai_synthesis_null';
        aiSkipDetail = describeRecentAiFailures() ?? 'провайдеры отказа не записали — ответ пустой или заглушка водопада';
      }

      // Реплика модели вместо поста. Ровно это 04.09 и ушло в канал на 1800
      // подписчиков: «не вижу текста статьи в сигнале… пришли выдержки».
      // Ниже стоят ворота правдивости, и они такой текст пропускают законно —
      // он ничего не утверждает.
      if (aiDigest) {
        const refusal = modelRefusalIssue(aiDigest);
        if (refusal) { aiDigest = null; aiSkip = 'ai_model_refusal'; aiSkipDetail = refusal; }
      }

      // «НЕТ МАТЕРИАЛОВ» — явный ответ по промпту, не пост и не отказ писать.
      // Ловим до процентного гейта и до судьи: иначе лишний вызов LLM и
      // ложный ai_post_too_thin («обрывок»). Не ai_no_items: тот код значит,
      // что источники не дали сигналов и модель ещё не звали. Здесь модель
      // посмотрела выдержки и сказала, что годных меньше двух.
      if (aiDigest && isAiChannelNoMaterialsReply(aiDigest)) {
        aiSkip = 'ai_model_no_materials';
        aiSkipDetail = AI_CHANNEL_NO_MATERIALS_REPLY;
        aiDigest = null;
      }

      // ── Фактчек-гейт: проценты в посте должны быть в сигнале ──
      // В сигнале есть текст статьи и заголовок. Любой процент, которого нет
      // в этом сигнале, — выдумка.
      if (aiDigest) {
        let bad = unsourcedPercents(aiDigest, aiSignals);
        if (bad.length > 0) {
          // одна попытка переписать без неподтверждённых цифр
          const fix: ChatMessage[] = [
            ...aiMessages,
            { role: 'assistant', content: aiDigest },
            { role: 'user', content: `В тексте есть проценты, которых НЕТ в исходном сигнале (заголовки и текст статей): ${bad.join(', ')}. Это запрещено. Перепиши пост, полностью убрав все цифры и проценты, не подтверждённые сигналом (формулируй без чисел). Верни только исправленный пост.` },
          ];
          const retry = await callAIQualityOrNull(fix, { maxTokens: 1600, temperature: AI_CHANNEL_TEMPERATURE }).catch(() => null);
          if (retry) { aiDigest = retry; bad = unsourcedPercents(aiDigest, aiSignals); }
        }
        if (bad.length > 0) {
          // Числовой фактчек не пройден — НЕ публикуем (лучше не запостить, чем соврать).
          aiDigest = null;
          aiSkip = 'ai_unsourced_percents';
        }
      }

      // ── Семантический фактчек: сверяем факты поста с текстом статей ──
      if (aiDigest) {
        // judgeClaims вместо unsupportedClaims (29.08): до этой правки отказ
        // судьи и оставшаяся выдумка давали ОДИН код `ai_factcheck_failed`,
        // и по нему нельзя было понять, чинить провайдеров или содержание.
        // Для канала это стоило дороже, чем для дайджеста: владелец видел
        // молчащий канал и не имел ни одной подсказки, куда смотреть.
        const firstVerdict = await judgeClaims(aiDigest, aiSignals);
        let claims: string[] | null = firstVerdict.ok ? firstVerdict.unsupported : null;
        if (!firstVerdict.ok) {
          aiDigest = null;
          aiSkip = AI_JUDGE_SKIP[firstVerdict.why];
        } else if (claims && claims.length > 0) {
          const fix: ChatMessage[] = [
            ...aiMessages,
            { role: 'assistant', content: aiDigest },
            { role: 'user', content: `Эти утверждения НЕ подтверждаются текстом статей (выдумка или искажение): ${claims.join(' | ')}. Перепиши пост, убрав или исправив их строго по источникам. Не добавляй новых непроверенных фактов. Верни только исправленный пост.` },
          ];
          const retry = await callAIQualityOrNull(fix, { maxTokens: 1600, temperature: AI_CHANNEL_TEMPERATURE }).catch(() => null);
          if (retry) {
            aiDigest = retry;
            const recheck = await judgeClaims(aiDigest, aiSignals);
            claims = recheck.ok ? recheck.unsupported : null;
            // Отказ ПОВТОРНОЙ сверки тоже называется точно, а не сливается
            // с «остались выдумки»: это разные беды и разное лечение.
            if (!recheck.ok) { aiDigest = null; aiSkip = AI_JUDGE_SKIP[recheck.why]; }
          }
          // Остаток выдумок после переписи — уже про содержание, не про судью.
          // Та же политика, что у дайджеста (02.09): вычеркнуть строки с ними
          // и выпустить остальное; отменять пост целиком — только если фразу
          // в тексте не нашли (убрать не смогли) или пост опустел.
          if (aiDigest && claims !== null && claims.length > 0) {
            const cut = stripUnsupported(aiDigest, claims);
            if (cut.unmatched.length > 0 || !hasSubstance(cut.text)) {
              aiDigest = null;
              aiSkip = 'ai_unsupported_claims';
            } else {
              aiDigest = cut.text;
              aiClaimsDropped = cut.dropped.length;
            }
          }
        }
      }

      // Форма черновика до чистки хвоста — для отказа по порогу (28.09):
      // сам черновик не хранится, и без формы «0 материалов» не говорило,
      // чего не хватило и не срезала ли чистка пост целиком.
      const aiDraftShape = aiDigest ? aiPostShape(aiDigest) : null;
      if (aiDigest) {
        const aiPolished = polishDigest(aiDigest);
        aiDigest = aiPolished.text;
        if (aiPolished.dropped.length > 0) {
          aiTailDropped = aiPolished.dropped.join(' | ').slice(0, 200);
          console.error('[scout-digest] оборванный хвост AI-поста отрезан:', aiTailDropped);
        }
      }

      // Выпуск — минимум два полных материала (26.09): один оборванный пункт
      // под шапкой «дайджест» ушёл на 6,8 тыс. подписчиков. Такой день канал
      // пропускает, и причина пишется в отчёт (lib/notifications/ai-post-shape).
      if (aiDigest) {
        const thin = aiPostTooThin(aiDigest);
        if (thin) {
          aiSkipDetail = `${thin}; черновик: ${aiDraftShape}; после чистки хвоста: ${aiPostShape(aiDigest)}`;
          aiDigest = null;
          aiSkip = 'ai_post_too_thin';
        }
      }

      if (aiDigest) {
        // Вёрстка «Журнал» (владелец 27.09): заголовок — ссылка на статью,
        // «Почему важно» — плашкой цитаты. Приводится детерминированно, после
        // фактчека: разметка меняется, утверждения и ссылки — нет. Кнопок под
        // постом больше нет — они повторяли бы заголовки-ссылки.
        aiDigest = toJournalLayout(aiDigest);
        // Над постом — превью ПЕРВОЙ статьи выпуска (решение владельца 26.09,
        // вариант «а»). Своя карточка-обложка 24.09 повторяла заголовок,
        // стоящий прямо под ней, и читалась шаблоном («полный кринж»); сцена
        // генератора до неё рисовала серое здание к выпуску про AutoCAD.
        // Превью статьи — настоящая картинка источника, и пост по-прежнему не
        // голый текст (требование 02.09). Ссылка задаётся явно: иначе Telegram
        // взял бы первую ссылку текста, а в подвале — реферальные.
        // Материалов не меньше двух — это проверено воротами выше.
        const coverUrl = aiPostMaterials(aiDigest)[0]?.url;
        // Подвал с реферальными ссылками владельца — после фактчека.
        const aiPost = withAiChannelFooter(aiDigest, TELEGRAM_TEXT_LIMIT, repairTelegramHtml);
        aiSent = await tgSendRich(aiChannelId, aiPost, undefined, coverUrl, (reason) => { aiSkipDetail = reason; });
        aiSkip = aiSent ? undefined : 'ai_send_failed';
      }
      }
    }
  }

  await recordSeenIfShown({ sent, aiSent }, markSeen);

  // Store permanently in knowledge brain
  try {
    const dateKey = new Date().toISOString().slice(0, 10);
    const slug = `intel/scout/${dateKey}`;
    // Слаг один на UTC-сутки, а выпусков два (05:03 и 17:03): upsert сливает
    // метаданные, и вечерний выпуск без AI-поста затирал утреннее «ушёл». Health
    // читал последнюю запись и будил «AI-канал молчит» при канале, который
    // сегодня уже получил пост. «Ушёл» теперь значит «ушёл хотя бы в одном
    // выпуске суток»; что сделал именно этот прогон — в отдельном поле.
    let aiSentEarlierToday = false;
    // Выпуск владельцу удержан отсевом, а прогон пошёл дальше ради AI-канала.
    // Раньше такой прогон выходил до записи. Если утренний выпуск суток уже
    // ушёл владельцу, удержанный вечерний не должен затереть его текст и
    // пометить запись «не отправлен»: иначе утренний выпуск выпадет из
    // памяти повторов (recentPublishedDigests).
    let keptTruth: string | null = null;
    let keptSent = false;
    try {
      const prev = await knowledgeBase.get(slug);
      const prevMeta = prev?.metadata as { ai_channel_sent?: unknown; sent_to_tg?: unknown } | undefined;
      aiSentEarlierToday = prevMeta?.ai_channel_sent === true;
      if (ownerHeld && prev && prevMeta?.sent_to_tg !== false && prev.compiled_truth) {
        keptTruth = prev.compiled_truth;
        keptSent = true;
      }
    } catch (err) {
      console.error('[scout-digest] прежняя запись суток не прочитана, считаю по этому выпуску:', err instanceof Error ? err.message : err);
    }
    const aiSentToday = aiSent || aiSentEarlierToday;
    await knowledgeBase.upsert({
      slug,
      type: 'intel',
      title: `Scout Digest ${dateKey}`,
      compiled_truth: keptTruth ?? digest,
      metadata: {
        signals: dedupedItems.length, raw_signals: allItems.length, fresh_signals: freshItems.length,
        sources: ALL_SOURCE_LABELS,
        // Честный per-source статус: какой фид отдал материал, а какой молчит/упал.
        // Тот же отчёт, что уезжает в ответ крона — чтобы история и разбор по
        // горячим следам показывали одно и то же, а не две похожие таблицы.
        source_health: health.sources,
        dead_sources: health.dead_sources,
        sent_to_tg: sent || keptSent,
        // Второй канал — в том же артефакте. Health читает именно артефакт, и
        // без этих полей он видел бы «дайджест свежий» при канале, молчащем
        // неделю: свежесть основного выпуска ничего не говорит о втором.
        ai_channel_sent: aiSentToday,
        ai_channel_sent_by_this_run: aiSent,
        // Причина и деталь — факт ЭТОГО прогона; за сутки решает ai_channel_sent.
        ai_channel_skip_reason: aiSkip ?? null,
        ai_channel_skip_detail: aiSkipDetail ?? null,
        // Выпуск ушёл не целиком: сколько пунктов вычеркнуто и каких (02.09).
        // Без этого «ушёл» и «ушёл без трёх пунктов» неотличимы в журнале.
        claims_dropped: claimsDropped ?? null,
        claims_dropped_detail: claimsDroppedDetail ?? null,
        ai_claims_dropped: aiClaimsDropped ?? null,
        tail_dropped: tailDropped ?? null,
        ai_tail_dropped: aiTailDropped ?? null,
      },
      agent_id: 'scout',
    });
    // Also keep short-term memory for agents that scan recent intel
    await agentMemory.remember({
      agent_id: 'evo',
      memory_type: 'intelligence',
      key: `scout_digest_${dateKey}`,
      value: { slug, signals: freshItems.length, sources: ALL_SOURCE_LABELS },
      confidence: 0.8,
      source: 'scout_digest_cron',
      expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
    });
  } catch (err) {
    // Не критично для выпуска, но молчать нельзя: без записи health не видит
    // ни свежести дайджеста, ни состояния второго канала (§4.0).
    console.error('[scout-digest] запись выпуска в журнал не удалась:', err instanceof Error ? err.message : err);
  }

  return {
    signals_found: dedupedItems.length,
    digest_sent: sent,
    ...(ownerHeld
      ? {
          digest_skip_reason: ownerHeld,
          ...(ownerHeld === 'near_repeat' ? { repeat_blocked: true } : {}),
          digest_skip_detail: ownerHeld === 'near_repeat'
            ? 'повтор появился после отсева пунктов без поверхности Ведара'
            : `после отсева приоритетов Ведара пунктов не осталось (вычеркнуто ${linesDropped})`,
        }
      : sent
        ? {}
        : { digest_skip_reason: 'telegram_send_failed', ...(sendDetail ? { digest_skip_detail: sendDetail } : {}) }),
    // Второй канал отчитывается отдельно: дайджест мог уйти, а AI-пост — нет,
    // и наоборот. Одно поле на два канала скрывало ровно этот случай.
    ai_channel_sent: aiSent,
    ...(aiSkip ? { ai_channel_skip_reason: aiSkip } : {}),
    ...(aiSkipDetail ? { ai_channel_skip_detail: aiSkipDetail } : {}),
    ...(claimsDropped ? { claims_dropped: claimsDropped, claims_dropped_detail: claimsDroppedDetail } : {}),
    ...(aiClaimsDropped ? { ai_claims_dropped: aiClaimsDropped } : {}),
    ...(tailDropped ? { tail_dropped: tailDropped } : {}),
    ...(aiTailDropped ? { ai_tail_dropped: aiTailDropped } : {}),
    duration_ms: Date.now() - start,
    ...health,
    repeats_suppressed,
    ...(sectionsEmpty.length > 0 ? { sections_empty: sectionsEmpty } : {}),
  };
}
