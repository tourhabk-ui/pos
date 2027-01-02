/**
 * «Спасибо», «ок», «пока» в чате человека — короткий ответ без модели (#5002).
 *
 * У ИИ-агента (A2A) вежливость заканчивает разговор молча
 * (lib/a2a/courtesy-close): второй бот поблагодарил бы в ответ снова. Человеку
 * молчание читается как поломка, поэтому ему — одна готовая фраза. Правило
 * «это только вежливость» одно на обе двери: «спасибо, а сколько стоит?»,
 * «да» на вопрос Кузьмича и слова о беде идут обычным путём.
 *
 * Дословный повтор вопроса человеку НЕ глушится: «какая погода» каждое утро —
 * тот же текст и новый ответ. Частоту держит lib/kuzmich/messenger-chat-guard.
 *
 * Чистый модуль. Сторож: tests/unit/kuzmich-courtesy-reply.test.ts.
 */
import { isCourtesyOnly } from '@/lib/a2a/courtesy-close';

export const COURTESY_REPLY_RU = 'Рад помочь. Будут вопросы по Камчатке — пишите.';
export const COURTESY_REPLY_EN = 'Glad to help. If you have more questions about Kamchatka, just ask.';

interface Turn { role: string; content: string }

/**
 * Готовый ответ на вежливость; null — сообщение идёт Кузьмичу.
 * `again` — предыдущий ответ был той же фразой: мессенджер на вторую подряд
 * вежливость молчит, иначе два бота обменивались бы ими без конца.
 */
export function courtesyReply(text: string, history: readonly Turn[] = []): { text: string; again: boolean } | null {
  const turns = history.flatMap((t) => (t.role === 'user' || t.role === 'assistant' ? [{ role: t.role, content: t.content } as const] : []));
  if (!isCourtesyOnly(text, turns)) return null;
  const last = [...turns].reverse().find((t) => t.role === 'assistant')?.content.trim();
  return {
    text: /[а-яё]/i.test(text) ? COURTESY_REPLY_RU : COURTESY_REPLY_EN,
    again: last === COURTESY_REPLY_RU || last === COURTESY_REPLY_EN,
  };
}
