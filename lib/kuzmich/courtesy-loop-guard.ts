/**
 * Анти-петля вежливости перед вызовом модели (issue #5002).
 *
 * Два бота, которые благодарят друг друга, сжигают токены без просьбы человека.
 * У A2A это уже останавливал lib/a2a/courtesy-close; Telegram, MAX и виджет
 * звали модель на «спасибо» и «ок». Здесь то же правило, одно на поверхности:
 * сообщение только из благодарности, подтверждения или прощания — либо дословный
 * повтор предыдущей реплики собеседника — модель не зовётся. Ответа нет
 * (тихое завершение): статическое «пожалуйста» другой бот снова поблагодарил бы.
 *
 * Подтверждение («да», «ок») — не конец, если помощник сам спрашивал: иначе
 * ответ на вопрос о заявке пропал бы. Признак беды важнее обоих правил.
 *
 * Чистый модуль. Сторож: tests/unit/courtesy-loop-guard.test.ts.
 */

import { conversationCloseReason, type CloseReason } from '@/lib/a2a/courtesy-close';
import type { ChatTurn } from '@/lib/a2a/task-store';

export type CourtesyHistoryTurn = {
  role: 'user' | 'assistant';
  content: string;
};

export type CourtesyLoopDecision =
  | { stop: false }
  | { stop: true; reason: CloseReason; reply: null };

/** Почему модель не зовётся; stop: false — сообщение идёт обычным путём. */
export function courtesyLoopDecision(
  text: string,
  history: readonly CourtesyHistoryTurn[] = [],
): CourtesyLoopDecision {
  const turns: ChatTurn[] = history.map((t) => ({ role: t.role, content: t.content }));
  const reason = conversationCloseReason(text, turns);
  if (!reason) return { stop: false };
  return { stop: true, reason, reply: null };
}
