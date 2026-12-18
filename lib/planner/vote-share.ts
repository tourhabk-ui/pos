/**
 * lib/planner/vote-share.ts — хелперы для «Голосования друзей» поверх
 * существующего POST /api/trips/[id]/vote-link и /vote/[token].
 */

export const DEFAULT_VOTE_HOURS = 48;

export type VoteLinkOutcome =
  | { ok: true; path: string; deadlineAt: string }
  | { ok: false; error: string };

/** Разбор ответа POST /api/trips/[id]/vote-link. */
export function parseVoteLinkResponse(body: unknown): VoteLinkOutcome {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Сервер не вернул ссылку для голосования' };
  }
  const obj = body as { success?: unknown; data?: { path?: unknown; deadline_at?: unknown }; error?: unknown };
  if (obj.success === true && typeof obj.data?.path === 'string' && obj.data.path.startsWith('/vote/')) {
    return {
      ok: true,
      path: obj.data.path,
      deadlineAt: typeof obj.data.deadline_at === 'string' ? obj.data.deadline_at : '',
    };
  }
  return {
    ok: false,
    error: typeof obj.error === 'string' && obj.error.trim()
      ? obj.error
      : 'Ссылка для голосования не создалась — попробуйте ещё раз',
  };
}

/** Собирает абсолютный URL страницы голосования /vote/[token]. */
export function buildVoteUrl(origin: string, path: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${cleanOrigin}${cleanPath}`;
}

/** Короткий текст приглашения для отправки компании в MAX или Telegram. */
export function formatVoteShareText(tripTitle: string, daysCount: number): string {
  const title = tripTitle.trim() || 'Маршрут по Камчатке';
  return `Голосуем за дни поездки «${title}» (${daysCount} дн.) — отметьте 👍 или 👎 без регистрации`;
}

/** Срок голосования по времени Камчатки. */
export function formatVoteDeadline(iso: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return '';
  return dt.toLocaleString('ru-RU', {
    timeZone: 'Asia/Kamchatka',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}
