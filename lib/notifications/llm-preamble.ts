/**
 * lib/notifications/llm-preamble.ts — служебная вводная модели перед постом.
 *
 * 19.12.2026 в 06:40 по Камчатке в Telegram-канал @kamchatka_real (пост 1048)
 * и в канал MAX /id4101147649_biz/AaKKdQmAc_w ушёл совет Кузьмича
 * (postKuzmichTip, снимок khalaktyr.jpg), который начинался строкой
 * «Вот текст для поста:». Модель ответила не постом, а репликой «вот текст»
 * и самим текстом. Ворота публикации (post-validation.ts) проверяют отказы
 * модели, длину, хэштеги и ссылки, но вводную перед настоящим постом не
 * спрашивают: текст после неё — законный пост. В MAX эта строка стала
 * <title> публичной страницы поста.
 *
 * Правило — детерминированная очистка, а не просьба в промпте (§8): перед
 * отправкой снимается только ПЕРВАЯ строка, если она целиком служебная
 * («Вот текст для поста:», «Вот пост:», «Текст поста:», «Конечно, вот ваш
 * пост:», «Вот готовый пост для канала:» …) и после неё остаётся текст.
 * Живые начала Кузьмича («Вот она, медведица…», «Вот, гляди…», «Вот пост
 * про вулкан:» без служебного слова) не трогаются: после «пост»/«текст»
 * допускается только уточнение «для канала/публикации» и двоеточие.
 */

import { stripTags } from '@/lib/html/text';

/** Открывающие теги и пробелы в начале строки — вводная могла прийти в <b>. */
const LEAD = '(?:\\s|<(?:b|i|strong|em|u)>)';

/** Сама служебная фраза, без учёта регистра. */
const PHRASE = [
  // «Конечно! Вот текст для поста:», «Вот ваш готовый пост:»
  '(?:(?:конечно|разумеется|хорошо|отлично|окей|ок|итак)[\\s,!.…—-]+)?вот\\s+(?:и\\s+)?'
    + '(?:(?:ваш|твой|готовый|сам|новый|итоговый)\\s+){0,2}(?:текст(?:\\s+поста)?|пост)'
    + '(?:\\s+(?:для\\s+)?(?:поста|канала|публикации|телеграм\\p{L}*|telegram|max|макс))?',
  // «Текст поста:», «Текст для поста:»
  'текст\\s+(?:для\\s+)?поста(?:\\s+для\\s+(?:канала|публикации))?',
  // «Готовый пост:», «Пост для канала:»
  '(?:готовый\\s+пост|пост\\s+для\\s+(?:канала|публикации))',
].join('|');

const PREAMBLE_LINE = new RegExp(
  `^${LEAD}*(?:\\*\\*|__)?\\s*(?:${PHRASE})\\s*[:：.]?\\s*(?:\\*\\*|__)?(?:\\s|</(?:b|i|strong|em|u)>)*$`,
  'iu',
);

export interface PreambleStripResult {
  text: string;
  /** Снятая строка (видимый текст) или null, если вводной не было. */
  removed: string | null;
}

/**
 * Снять служебную вводную модели с начала поста. Возвращает исходный текст,
 * если первая непустая строка — не вводная или если после снятия ничего не
 * остаётся (пустой пост хуже поста с вводной: его отвергнут ворота).
 */
export function stripLlmPreamble(input: string): PreambleStripResult {
  if (typeof input !== 'string' || !input) return { text: input, removed: null };
  const lines = input.split('\n');
  let i = 0;
  while (i < lines.length && stripTags(lines[i]).trim() === '') i++;
  if (i >= lines.length) return { text: input, removed: null };
  const first = lines[i];
  if (!PREAMBLE_LINE.test(first)) return { text: input, removed: null };
  let j = i + 1;
  while (j < lines.length && stripTags(lines[j]).trim() === '') j++;
  if (j >= lines.length) return { text: input, removed: null };
  const rest = lines.slice(j).join('\n');
  return { text: rest, removed: stripTags(first).trim() };
}

/** То же для мест отправки: очищенный текст, снятое — в лог с местом. */
export function cleanChannelText(input: string, where: string): string {
  const r = stripLlmPreamble(input);
  if (r.removed) {
    console.error(`[${where}] снята служебная вводная модели перед публикацией: ${JSON.stringify(r.removed)}`);
  }
  return r.text;
}
