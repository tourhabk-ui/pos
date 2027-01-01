/**
 * «Поделиться в Ведар» (#5023): пост или ссылка из другого приложения
 * становится вопросом Кузьмичу. Система открывает /share с полями title, text
 * и url (share_target в public/manifest.json).
 *
 * Чужой адрес Ведар не открывает: ни сервер, ни страница. Ссылка на сам Ведар —
 * исключение, она открывает свою страницу. До чата текст лежит в памяти
 * вкладки, а не в адресе: адрес видят счётчики, а в посте бывает чужая переписка.
 */
import { sanitizeAsk } from '@/lib/kuzmich/ask-link';

/** Сколько знаков поста уходит Кузьмичу: название места почти всегда в начале. */
export const SHARED_POST_MAX = 1000;
const KEY = 'vedar_shared_post';
const OWN_HOSTS = ['vedarai.ru', 'www.vedarai.ru'];
/** Знак препинания после ссылки — часть фразы, а не адреса. */
const URL_RE = /\bhttps?:\/\/[^\s<>«»"]*[^\s<>«»".,;:!?)\]…]/gi;

export type SharedIn =
  /** Ничего не прислано: страницу открыли сами. */
  | { kind: 'empty' }
  /** Страница Ведара — открыть её. */
  | { kind: 'page'; path: string }
  | { kind: 'ask'; question: string }
  /** Одна ссылка без слов: что по ней, Ведар не знает. */
  | { kind: 'link_only' };

function ownPath(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (!OWN_HOSTS.includes(u.hostname) || u.pathname.startsWith('/share')) return null;
    return u.pathname + u.search + u.hash;
  } catch {
    return null;
  }
}

/** Вопрос по словам поста; слов нет — null. */
export function askAboutPost(raw: string): string | null {
  const post = sanitizeAsk(raw.replace(URL_RE, ' '), SHARED_POST_MAX);
  if (!/\p{L}{2}/u.test(post)) return null;
  return `Мне попался пост. О каком месте Камчатки он, как туда попасть и есть ли туры? Если такого места в нём нет, так и скажи.\n\n«${post}»`;
}

export function readShared(params: URLSearchParams): SharedIn {
  const title = params.get('title')?.trim() ?? '';
  const text = params.get('text')?.trim() ?? '';
  const url = params.get('url')?.trim() ?? '';
  if (!title && !text && !url) return { kind: 'empty' };
  for (const link of [url, ...(text.match(URL_RE) ?? [])]) {
    const path = ownPath(link);
    if (path) return { kind: 'page', path };
  }
  // Часть приложений повторяет заголовок первой строкой текста.
  const question = askAboutPost(title && !text.includes(title) ? `${title}. ${text}` : text);
  return question ? { kind: 'ask', question } : { kind: 'link_only' };
}

/** Положить вопрос для чата; false — память вкладки закрыта. */
export function leaveSharedPost(question: string): boolean {
  try {
    window.sessionStorage.setItem(KEY, question);
    return true;
  } catch {
    return false;
  }
}

export function sharedPostWaiting(): boolean {
  try {
    return window.sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** Забрать вопрос один раз: обновление страницы его не повторит. */
export function takeSharedPost(): string | null {
  try {
    const question = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return question;
  } catch {
    return null;
  }
}
