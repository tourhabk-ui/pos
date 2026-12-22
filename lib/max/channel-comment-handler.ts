/**
 * Обработка `comment_created` MAX-канала (решение — lib/max/channel-comments).
 *
 *  - спам: DELETE /messages/{postId}/comments?comment_id=… — действие пишется в лог
 *    (id поста и комментария, без текста и автора);
 *  - вопрос туриста: короткий ответ Кузьмича ответом в ветку комментария —
 *    POST /messages/{postId}/comments с `link: { type: 'reply', mid: <id комментария> }`.
 *    Кузьмич зовётся без записи истории и памяти (`persist: false`) и с суточным
 *    пределом мессенджера; не ответил, ответил отказом предела или упал —
 *    безопасный короткий ответ;
 *  - беда в комментарии — сразу 112, без модели. Часовой предел канала её не
 *    глушит, но признак беды пишет сам комментатор, поэтому одному человеку
 *    ответ 112 уходит не чаще раза в EMERGENCY_REPEAT_MS: он уже стоит под его
 *    комментарием (ревью безопасности #4452);
 *  - не больше COMMENT_ANSWERS_PER_HOUR ответов в час на весь канал: шквал
 *    вопросов не должен жечь модель;
 *  - `comment_edited` и `comment_removed` ничего не делают.
 *
 * Выключатель: `MAX_CHANNEL_COMMENTS=off`.
 */

import { maxFetch } from '@/lib/max/max-fetch';
import { logSwallowedFailure } from '@/lib/observability/swallowed';
import {
  type ParsedMaxComment,
  COMMENT_EMERGENCY_REPLY, COMMENT_FALLBACK_REPLY, decideComment, parseMaxComment, tidyCommentReply,
} from '@/lib/max/channel-comments';

const MAX_API = 'https://platform-api2.max.ru';
export const COMMENT_ANSWERS_PER_HOUR = 20;
const ANSWER_TIMEOUT_MS = 45_000;

const answered: number[] = [];

function takeAnswerSlot(now = Date.now()): boolean {
  while (answered.length && now - answered[0] > 60 * 60 * 1000) answered.shift();
  if (answered.length >= COMMENT_ANSWERS_PER_HOUR) return false;
  answered.push(now);
  return true;
}

/** Сколько не повторять ответ 112 одному человеку. */
export const EMERGENCY_REPEAT_MS = 10 * 60 * 1000;
/** Ответы 112 за последние десять минут: чей, когда начат и вышел ли. */
const emergencyAnswered = new Map<number, { at: number; sent: Promise<boolean> }>();

function recentEmergency(senderId: number): { at: number; sent: Promise<boolean> } | undefined {
  const now = Date.now();
  for (const [id, e] of emergencyAnswered) if (now - e.at >= EMERGENCY_REPEAT_MS) emergencyAnswered.delete(id);
  return emergencyAnswered.get(senderId);
}

/**
 * Ответить 112. Прежний ответ этому человеку ещё в пути — ждём его исхода, а не
 * молчим: не выйдет он, ответ получит этот комментарий (Bugbot #4492). Автор
 * неизвестен — отвечать: промолчать хуже, чем повториться.
 */
async function replyEmergency(c: ParsedMaxComment): Promise<CommentHandleOutcome> {
  const send = () => replyToComment(c.postId, c.commentId, COMMENT_EMERGENCY_REPLY);
  if (c.senderId === null) return (await send()) ? 'answered' : 'answer_failed';
  for (let prev = recentEmergency(c.senderId); prev; prev = recentEmergency(c.senderId)) {
    if (await prev.sent) return 'limited';
    if (emergencyAnswered.get(c.senderId) === prev) emergencyAnswered.delete(c.senderId);
  }
  const mine = { at: Date.now(), sent: send() };
  emergencyAnswered.set(c.senderId, mine);
  if (await mine.sent) return 'answered';
  // Ответ не вышел — следующий комментарий этого человека обязан его получить.
  if (emergencyAnswered.get(c.senderId) === mine) emergencyAnswered.delete(c.senderId);
  return 'answer_failed';
}

/** Для тестов: сбросить счётчики ответов. */
export function resetCommentAnswerSlots(): void {
  answered.length = 0;
  emergencyAnswered.clear();
}

export function maxChannelCommentsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.MAX_CHANNEL_COMMENTS ?? '').trim().toLowerCase() !== 'off';
}

function envInt(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

async function deleteComment(postId: string, commentId: string): Promise<boolean> {
  const token = process.env.MAX_BOT_TOKEN;
  if (!token) return false;
  try {
    const res = await maxFetch(
      `${MAX_API}/messages/${encodeURIComponent(postId)}/comments?comment_id=${encodeURIComponent(commentId)}`,
      { method: 'DELETE', headers: { Authorization: token } },
    );
    if (!res.ok) {
      console.error(`[max/comments] спам не удалён: HTTP ${res.status} (пост ${postId}, комментарий ${commentId})`);
      return false;
    }
    return true;
  } catch (err) {
    logSwallowedFailure('max/comments', 'удаление спам-комментария', err);
    return false;
  }
}

async function replyToComment(postId: string, commentId: string, text: string): Promise<boolean> {
  const token = process.env.MAX_BOT_TOKEN;
  if (!token) return false;
  try {
    const res = await maxFetch(`${MAX_API}/messages/${encodeURIComponent(postId)}/comments`, {
      method: 'POST',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, link: { type: 'reply', mid: commentId } }),
    });
    if (!res.ok) {
      console.error(`[max/comments] ответ в ветку не опубликован: HTTP ${res.status} (пост ${postId}, комментарий ${commentId})`);
      return false;
    }
    return true;
  } catch (err) {
    logSwallowedFailure('max/comments', 'ответ Кузьмича в ветку комментария', err);
    return false;
  }
}

/** Короткий ответ Кузьмича на вопрос из комментария; не вышло — null. */
async function askKuzmich(question: string, userId: number | null): Promise<string | null> {
  try {
    const [{ aiChat }, guard] = await Promise.all([
      import('@/lib/kuzmich/core'),
      import('@/lib/kuzmich/messenger-chat-guard'),
    ]);
    // Ключ предела — автор комментария, а не канал: один человек не выжигает предел всем.
    const slotKey = `comment:${userId ?? 'anon'}`;
    const slot = guard.takeMessengerSlot('max', slotKey, question, true);
    if (!slot.allowed) return null;
    let answer: string | null = null;
    const run = aiChat({
      chatId: userId ?? 0,
      text: `${question}\n\n(Вопрос из комментария под постом канала. Ответь коротко, в 2–4 предложениях, без оформления заявки.)`,
      mode: 'max',
      platform: 'max',
      userId,
      persist: false,
      messengerSlotTaken: true,
      reply: async (_id, msg) => { if (answer === null && typeof msg === 'string') answer = msg; },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), ANSWER_TIMEOUT_MS); });
    const outcome = await Promise.race([run.then(() => 'done' as const), timeout]);
    if (timer) clearTimeout(timer);
    if (outcome === 'timeout') {
      console.error('[max/comments] Кузьмич не ответил за отведённое время — безопасный ответ');
      run.catch((err) => logSwallowedFailure('max/comments', 'поздний ответ Кузьмича на комментарий', err));
      return null;
    }
    const got: string | null = answer;
    if (got !== null && guard.isMessengerRefusal(got)) return null;
    return got;
  } catch (err) {
    logSwallowedFailure('max/comments', 'ответ Кузьмича на комментарий', err);
    return null;
  }
}

export type CommentHandleOutcome = 'ignored' | 'deleted' | 'delete_failed' | 'answered' | 'answer_failed' | 'limited';

/**
 * Апдейт комментария. Возвращает итог (для лога и тестов). Обрабатываются
 * только заверенные апдейты: вызывающий передаёт verifiedOrigin.
 */
export async function handleMaxCommentUpdate(update: unknown, verifiedOrigin: boolean): Promise<CommentHandleOutcome> {
  const type = update && typeof update === 'object' ? (update as { update_type?: unknown }).update_type : null;
  if (type !== 'comment_created') return 'ignored';
  if (!verifiedOrigin || !maxChannelCommentsEnabled()) return 'ignored';
  const c = parseMaxComment(update);
  if (!c) return 'ignored';
  // Только основной канал Ведара: в других каналах, где бот админ, комментарии не трогаем (Bugbot #4452).
  const channelId = envInt('MAX_CHANNEL_ID');
  if (channelId === null || c.chatId !== channelId) return 'ignored';

  // Повтор узнаётся и после перезапуска процесса: память + база chat_inbound_seen
  // (источник max_message, ключ с приставкой comment:). База не ответила — решает память.
  const [{ isRepeatedMaxMessage }, { admitInbound, markInboundDone }] = await Promise.all([
    import('@/lib/max/update-dedup'),
    import('@/lib/chat/inbound-seen'),
  ]);
  const dedupKey = `comment:${c.commentId}`;
  const admitted = await admitInbound('max_message', dedupKey, () => isRepeatedMaxMessage(dedupKey, true));
  if (admitted === 'repeat') return 'ignored';
  try {
    return await actOnComment(c, channelId);
  } finally {
    if (admitted === 'new') await markInboundDone('max_message', dedupKey);
  }
}

async function actOnComment(c: ParsedMaxComment, channelId: number): Promise<CommentHandleOutcome> {

  const decision = decideComment(c, { channelId: envInt('MAX_CHANNEL_ID') });
  if (decision.action === 'ignore') return 'ignored';

  if (decision.action === 'delete_spam') {
    const ok = await deleteComment(c.postId, c.commentId);
    console.error(`[max/comments] спам-комментарий ${ok ? 'удалён' : 'НЕ удалён'} (пост ${c.postId}, комментарий ${c.commentId})`);
    return ok ? 'deleted' : 'delete_failed';
  }

  // Беда — ответ 112 без модели, часовой предел его не глушит (Bugbot #4452).
  if (decision.action === 'emergency') return replyEmergency(c);

  if (!takeAnswerSlot()) {
    console.error(`[max/comments] предел ${COMMENT_ANSWERS_PER_HOUR} ответов в час исчерпан — вопрос без ответа (пост ${c.postId})`);
    return 'limited';
  }
  const text = tidyCommentReply(await askKuzmich(c.text, c.senderId)) ?? COMMENT_FALLBACK_REPLY;
  return (await replyToComment(c.postId, c.commentId, text)) ? 'answered' : 'answer_failed';
}
