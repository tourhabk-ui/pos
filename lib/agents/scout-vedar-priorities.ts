/**
 * Текущие приоритеты Ведара для разведчиков.
 *
 * Один блок на все промпты (Scout Digest, Scout-Innovator, intelligence
 * monitor, мост в эволюцию). Раньше каждый промпт держал свою копию и
 * называл платформу TourHab — выпуски уходили в релизы моделей и идеи
 * про оплату, которой нет (issue #4704, слово владельца 27.12.2026).
 *
 * Фильтр домена может прийти из intelligence_sources. К нему всегда
 * дописывается этот блок: правка только запасного текста в коде на проде
 * ничего не меняет, если в базе лежит старый фильтр.
 */

export const VEDAR_FILTER_MARKER = 'Общие правила Ведара (из кода, не из базы)';

export const VEDAR_IDENTITY = `Ведар (vedarai.ru) — информационный ИИ-портал о Камчатке, не туроператор.
Туры местных операторов, безопасность и вулканы, погода, жильё, планировщик поездок,
MCP-сервер (vedarai.ru/api/mcp), A2A, бот Кузьмич в MAX и Telegram, мини-приложение MAX (/m).
Заявка — не бронь. Оплату Ведар пока не принимает (запланирована не раньше 1 апреля 2027).
Первые бронирования владелец ждёт примерно через два-три месяца.`;

export const VEDAR_PRIORITIES = `Пункт проходит, только если можно назвать страницу, инструмент или процесс Ведара,
на который он влияет, и из него следует конкретное действие. Приоритеты:
- чтобы ИИ-ассистенты (Алиса, GigaChat, ChatGPT, Perplexity, Claude) цитировали и рекомендовали Ведар: GEO, видимость в ИИ-поиске;
- MCP и A2A — изменения, которые касаются нашего MCP-сервера и агентов;
- практические open-source инструменты, которые можно применить у нас;
- путь посетителя со справочной страницы (место, маршрут, табло) к турам Ведара и заявке;
- MAX: новые возможности для ботов и мини-приложений;
- безопасность на Камчатке: МЧС, KVERT, закрытия маршрутов, решения властей и парков.
Релиз модели и общая новость ИИ без названной страницы, инструмента или процесса Ведара не проходят.
Одна тема — один пункт. Тема из прошлых выпусков — только с новым фактом.
Честный пустой раздел или пустой ответ разрешён.`;

export const VEDAR_FORBIDDEN = `Не предлагать то, что противоречит решениям владельца:
- оплату, баллы, бонусы, программы лояльности, платёжные сценарии;
- изменение главной страницы vedarai.ru (/);
- снятие обязательного входа перед отправкой заявки;
- платные сервисы, покупку ссылок, рекламу;
- крипту и анализ рынков;
- новые публикации в Telegram как продвижение (основной мессенджер каналов — MAX).
Туры Ведара из нашей базы всегда главнее партнёрских блоков (Tripster, Суточно.ру).
Правила этого блока важнее текста фильтра выше. Платформа называется Ведар.`;

export const VEDAR_PROMPT_BLOCK = [VEDAR_IDENTITY, VEDAR_PRIORITIES, VEDAR_FORBIDDEN].join('\n\n');

/**
 * Дописывает правила Ведара к фильтру домена. Повторный вызов не дублирует блок.
 * TourHab в чужом тексте фильтра заменяется: модель не должна видеть старое имя.
 */
export function withVedarFilter(aiFilter: string): string {
  const cleaned = aiFilter.replace(/TourHab/g, 'Ведар').replace(/турхаб/gi, 'Ведар');
  if (cleaned.includes(VEDAR_FILTER_MARKER)) return cleaned;
  const base = cleaned.trim();
  const appendix = `${VEDAR_FILTER_MARKER} — важнее текста фильтра выше, в том числе если он просит новые LLM-модели:\n${VEDAR_PROMPT_BLOCK}`;
  return base ? `${base}\n\n${appendix}` : appendix;
}

export type IntelBlockReason =
  | 'payment_or_loyalty'
  | 'homepage'
  | 'login_before_request'
  | 'paid_promo'
  | 'crypto_or_markets'
  | 'telegram_promo'
  | 'bare_model_release';

function norm(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е');
}

function hasWordPrefix(t: string, prefix: string, excludePrefix?: string): boolean {
  return t.split(/[^a-zа-я0-9]+/).some((word) =>
    word.startsWith(prefix) && !(excludePrefix && word.startsWith(excludePrefix)),
  );
}

function namesVedarSurface(t: string): boolean {
  return t.includes('ведар') || t.includes('vedar')
    || t.includes('mcp') || t.includes('a2a')
    || t.includes('кузьмич')
    || t.includes('мини-приложен') || t.includes('миниприложен')
    || t.includes('карточк')
    // «маршрутизацией» — про сеть, не про маршрут на карте.
    || hasWordPrefix(t, 'маршрут', 'маршрутиза')
    || t.includes('заявк')
    || t.includes('табло')
    || t.includes('планировщик')
    || t.includes('schema.org')
    // «специалистов» содержит «алис» как подстроку — это не Алиса.
    || hasWordPrefix(t, 'алис')
    || t.includes('gigachat')
    || t.includes('perplexity');
}

/**
 * Новость региона, а не предложение. Такие пункты выпуска владельцу не
 * вычёркиваются ни по какой причине: «оплату» в сводке МЧС — факт о
 * возврате, не идея включить приём платежей.
 */
export function isSafetyNews(text: string): boolean {
  const t = norm(text);
  return t.includes('мчс') || t.includes('kvert')
    || t.includes('землетряс') || t.includes('лавин')
    || t.includes('вулкан') || t.includes('шивелуч')
    || t.includes('авачин') || t.includes('ключевск')
    || t.includes('safety-слой')
    || (t.includes('закрыт') && (hasWordPrefix(t, 'маршрут', 'маршрутиза') || t.includes('троп') || t.includes('дорог')));
}

/** Релиз модели или общий github-релиз без поверхности Ведара. */
function isBareModelRelease(raw: string, t: string): boolean {
  if (isSafetyNews(t) || namesVedarSurface(t)) return false;
  // «Claude Opus 5.5» и «GPT 5» без дефиса — тот же релиз, что «GPT-5».
  if (/eta-rl|soulplay|kimi k\d|gpt[-\s]?\d|claude(?:\s+(?:opus|sonnet|haiku|fable))?\s+\d|gemini \d|llama-?\d|qwen\s?\d|deepseek|\d+\s?b\b/i.test(raw)) {
    return true;
  }
  const githubRelease = (t.includes('github') || t.includes('гитхаб'))
    && (t.includes('релиз') || t.includes('release'));
  return githubRelease;
}

/**
 * Окончания «балл» и «бонус». Подстрока ловит «балласт» и «баллистический»,
 * а «баллами» пропускает «баллы» и «баллов». Список — словоформы, не корни
 * чужих слов.
 */
const LOYALTY_ENDINGS = new Set([
  '', 'а', 'у', 'ом', 'е', 'ы', 'ов', 'ам', 'ами', 'ах',
  'ный', 'ная', 'ное', 'ные', 'ного', 'ной', 'ную', 'ным', 'ными', 'ных',
  'ьный', 'ьная', 'ьное', 'ьные', 'ьного', 'ьной', 'ьную', 'ьным', 'ьными', 'ьных',
  'овый', 'овая', 'овое', 'овые', 'ового', 'овой', 'овую', 'овым', 'овыми', 'овых',
]);

function hasLoyaltyStem(t: string, stem: string): boolean {
  return t.split(/[^a-zа-я0-9]+/).some((word) => {
    if (!word.startsWith(stem)) return false;
    return LOYALTY_ENDINGS.has(word.slice(stem.length));
  });
}

/**
 * Почему идею нельзя заводить в [evo/intel] и нельзя оставлять в выпуске владельцу.
 * null — не противоречит. Чистая функция: ни базы, ни модели.
 *
 * Граница слова с кириллицей в JS не работает (см. action-quality) — судим
 * по подстроке, кроме основ, где подстрока врёт («балласт», «специалистов»).
 * Безопасность Камчатки не отсекается как релиз модели; из выпуска владельцу
 * её не вычёркивает и другая причина — это делает dropInapplicableDigestLines.
 */
export function intelRejectReason(text: string): IntelBlockReason | null {
  const t = norm(text);
  if (
    t.includes('оплат') || t.includes('платеж') || t.includes('эквайринг')
    || t.includes('лояльност') || hasLoyaltyStem(t, 'балл') || hasLoyaltyStem(t, 'бонус')
    || t.includes('кэшбэк') || t.includes('кешбэк')
    || t.includes('cashback')
  ) {
    return 'payment_or_loyalty';
  }
  if (t.includes('app/page.tsx') || (t.includes('главн') && t.includes('страниц'))) {
    return 'homepage';
  }
  const dropsLogin = t.includes('без входа') || t.includes('без обязательного входа')
    || t.includes('без авторизац') || t.includes('без регистрац')
    || (t.includes('снять') && t.includes('вход'))
    || (t.includes('убрать') && t.includes('вход'));
  if (dropsLogin && t.includes('заявк')) return 'login_before_request';
  if (
    t.includes('купить ссыл') || t.includes('закупить реклам')
    || (t.includes('покупк') && t.includes('ссыл'))
    || (t.includes('платн') && (t.includes('реклам') || t.includes('сервис') || t.includes('подписк')))
  ) {
    return 'paid_promo';
  }
  if (
    t.includes('криптовалют') || t.includes('биткоин') || t.includes('bitcoin')
    || t.includes('блокчейн') || t.includes('анализ рынк')
  ) {
    return 'crypto_or_markets';
  }
  const telegram = t.includes('telegram') || t.includes('телеграм');
  if (telegram && (t.includes('продвижен') || (t.includes('публикац') && t.includes('нов')))) {
    return 'telegram_promo';
  }
  if (isBareModelRelease(text, t)) return 'bare_model_release';
  return null;
}

export function dropInapplicableDigestLines(text: string): {
  text: string;
  dropped: Array<{ line: string; reason: IntelBlockReason }>;
} {
  const dropped: Array<{ line: string; reason: IntelBlockReason }> = [];
  const lines = text.split('\n').filter((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('-') && !trimmed.startsWith('•')) return true;
    const body = trimmed.replace(/^[-•]\s*/, '');
    const reason = intelRejectReason(body);
    if (!reason) return true;
    // Раздел «Камчатка» и [Safety-слой] — новости региона, не предложения.
    if (isSafetyNews(body)) return true;
    dropped.push({ line: trimmed, reason });
    return false;
  });
  return { text: lines.join('\n'), dropped };
}

export type OwnerUrgency = 'critical' | 'notable' | 'informational';

/**
 * Срочность находки монитора после отсева пунктов действий.
 * Событие безопасности не роняется до informational только потому, что
 * предложенные действия противоречат решениям владельца: новость остаётся.
 */
export function urgencyAfterOwnerFilter(
  claimed: OwnerUrgency,
  summary: string,
  ownerBlocked: number,
  kept: number,
): OwnerUrgency {
  if (ownerBlocked > 0 && kept === 0 && !isSafetyNews(summary)) return 'informational';
  return claimed;
}

/**
 * Ранний выход выпуска владельцу глушит и пост в @ai_hub_money: канал
 * собирается ниже ворот. Отсев приоритетов — не ворота правды. Если
 * владельцу нечего слать только из-за него, канал идёт своим путём.
 * near_repeat из-за отсева — тот же случай: до вычёркивания текст повтором не был.
 */
export function ownerFilterAbortsAiChannel(input: {
  reason: 'all_sections_empty' | 'near_repeat';
  linesDropped: number;
  alreadyRepeatBeforeFilter: boolean;
}): boolean {
  if (input.linesDropped === 0) return true;
  if (input.reason === 'near_repeat' && input.alreadyRepeatBeforeFilter) return true;
  return false;
}
