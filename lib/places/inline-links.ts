/**
 * Преобразует голые URL внутри текстовых полей карточки места
 * (access_info, best_season, ответы FAQ) в сегменты текста и ссылок
 * с понятной подписью вместо голого адреса.
 *
 * Правила:
 * - Внутренние ссылки на vedarai.ru ведутся относительным путём.
 * - Внешние ссылки сохраняют исходный URL и открываются в новой вкладке.
 * - Видимый текст ссылки — понятная подпись из контекста предложения или
 *   название известного источника, никогда не голый URL.
 */

export type TextSegment =
  | { type: 'text'; text: string }
  | { type: 'link'; label: string; href: string; external: boolean };

const KNOWN_HOST_LABELS: Record<string, string> = {
  'visitkamchatka.ru': 'Visit Kamchatka',
  'vulcanikamchatki.ru': 'парк «Вулканы Камчатки»',
  'kronoki.ru': 'Кроноцкий заповедник',
  '41.mchs.gov.ru': 'МЧС Камчатского края',
  'razdoliekamchatki.ru': 'сайт базы «Раздолье Камчатки»',
  'vedarai.ru': 'страница на Ведаре',
};

const URL_RE = /https?:\/\/[^\s<>"{}|\\^`\[\]]+/gi;

/** Убирает хвостовую пунктуацию предложения, не являющуюся частью URL. */
function trimTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?') {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, trailing };
}

function classifyUrl(rawUrl: string): { href: string; external: boolean; fallbackLabel: string } {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'vedarai.ru') {
      const rel = `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
      return { href: rel, external: false, fallbackLabel: KNOWN_HOST_LABELS[host] };
    }
    return {
      href: rawUrl,
      external: true,
      fallbackLabel: KNOWN_HOST_LABELS[host] ?? 'официальный источник',
    };
  } catch {
    return { href: rawUrl, external: true, fallbackLabel: 'официальный источник' };
  }
}

/**
 * Пробует забрать подпись ссылки из текста прямо перед URL.
 * Возвращает оставшийся текст до ссылки и выбранную подпись (или null,
 * если перед URL стоит лишь «Источник:» или обычный текст без подписи).
 */
function extractLabelFromBefore(before: string): { prefix: string; label: string } | null {
  // 1. Название страницы в «ёлочках» прямо перед «: <url>» или «, <url>».
  // Пример: «... на странице «Авачинский перевал и Верблюд: как добраться»: <url>»
  const quoted = before.match(/^([\s\S]*?)(«[^»]+»)\s*[:,]\s*$/);
  if (quoted) {
    return { prefix: quoted[1], label: quoted[2] };
  }

  // 2. «Источник: <описание>, <url>».
  // Пример: «... Источник: Кроноцкий заповедник, общие правила пребывания (приказ № 24-П от 29.01.2026), <url>»
  const sourceComma = before.match(/^([\s\S]*Источник:\s*)([^\n]+?)\s*,\s*$/i);
  if (sourceComma && sourceComma[2].trim().length >= 3) {
    return { prefix: sourceComma[1], label: sourceComma[2].trim() };
  }

  // 3. Тире + предлог + фраза перед «: <url>».
  // Пример: «Как ехать и где остановиться — на официальном сайте базы: <url>»
  const dashPrep = before.match(/^([\s\S]*?[—–-]\s*(?:на|в|по|у)\s+)([^.!?:—–-]+?)\s*:\s*$/i);
  if (dashPrep && dashPrep[2].trim().length >= 4) {
    return { prefix: dashPrep[1], label: dashPrep[2].trim() };
  }

  // 4. Начало строки или предложения перед «: <url>» (кроме одиночного слова «Источник»).
  // Пример: «Условия посещения парка: <url>»
  // Пример: «Подъезд не описан. Памятка МЧС Камчатского края по регистрации туристических групп: <url>»
  const sentenceLabel = before.match(/^([\s\S]*?(?:^|[.!?]\s+))([^.!?:]+?)\s*:\s*$/);
  if (sentenceLabel) {
    const candidate = sentenceLabel[2].trim();
    if (candidate.length >= 4 && !/^источник$/i.test(candidate)) {
      return { prefix: sentenceLabel[1], label: candidate };
    }
  }

  return null;
}

export function parseTextWithLinks(text: string): TextSegment[] {
  if (!text || !/https?:\/\//i.test(text)) {
    return text ? [{ type: 'text', text }] : [];
  }

  const segments: TextSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(URL_RE)) {
    const start = match.index ?? 0;
    const rawMatch = match[0];
    const { url, trailing } = trimTrailingPunctuation(rawMatch);
    const { href, external, fallbackLabel } = classifyUrl(url);
    const before = text.slice(cursor, start);

    const extracted = extractLabelFromBefore(before);
    if (extracted) {
      if (extracted.prefix) segments.push({ type: 'text', text: extracted.prefix });
      segments.push({ type: 'link', label: extracted.label, href, external });
    } else {
      if (before) segments.push({ type: 'text', text: before });
      segments.push({ type: 'link', label: fallbackLabel, href, external });
    }

    cursor = start + rawMatch.length - trailing.length;
  }

  if (cursor < text.length) {
    segments.push({ type: 'text', text: text.slice(cursor) });
  }

  return segments;
}
