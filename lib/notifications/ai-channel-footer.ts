/**
 * Подвал AI-канала — три реферальные ссылки владельца (решение владельца 24.09:
 * «нужно 3 реферальные ссылки в конце»).
 *
 * Один источник на все наши публикации в AI-канал: дайджест разведчика
 * (`lib/agents/scout-digest.ts`) и новость (`postAINewsToChannel`). Две копии
 * подвала разошлись бы при первой же замене ссылки.
 *
 * Подвал добавляется ПОСЛЕ фактчека и текстовых ворот: судья сверяет
 * утверждения поста с источниками, а подвал утверждений о новости не несёт —
 * показывать его судье значило бы получить «неподтверждённое» на ровном месте.
 *
 * Подписи — формулировки владельца из его же постов канала, без эмодзи
 * (правило платформы). Ссылки — ровно как владелец их дал, с параметрами:
 * по ним считается, откуда пришёл человек.
 *
 * Одна строка, а не три (решение владельца 26.09, «1 да»): три строки
 * «подпись: открыть» занимали почти столько же места, сколько сам выпуск, и
 * пост читался рекламой. Ссылка теперь — само название, `short`; ссылки и их
 * параметры не изменились.
 *
 * 21.10 владелец: «убрал https://claude.ai/referral/PzwnMtcV4A?s=android акции
 * больше нет» — ссылка Claude Pro снята. Там же: «манус убери а карту напиши чтоб сделал
 * эмодзи» — Manus снят, у карты эмодзи (решение владельца поверх правила
 * «без эмодзи»). В подвале одна ссылка.
 */

import { fitBodyWithTail } from '@/lib/notifications/ai-image-label';

export interface ChannelReferral {
  label: string;
  link: string;
  /** Название-ссылка для строки подвала. */
  short: string;
  url: string;
}

export const AI_CHANNEL_REFERRALS: readonly ChannelReferral[] = [
  { label: 'Карта для оплаты AI', link: 'открыть бота', short: '💳 Карта для оплаты AI', url: 'https://telegram.me/WantToPayBot?start=w17851188--XYBXD' },
];

/** `&` в адресе обязан быть `&amp;`: иначе Telegram примет его за начало сущности. */
function escapeHref(url: string): string {
  return url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** Подвал в Telegram HTML — одна строка, названия-ссылки через точку. */
export function aiChannelFooter(): string {
  return AI_CHANNEL_REFERRALS
    .map((r) => `<a href="${escapeHref(r.url)}">${r.short}</a>`)
    .join(' · ');
}

/**
 * Пост + подвал. `limit` — потолок сообщения (4096 у текста, 1024 у подписи
 * к фото). Не влезает — ужимается ТЕЛО, а не подвал: иначе общий срез под
 * потолок отрезал бы ссылки первыми, ведь они в конце.
 *
 * `lead` — строка между телом и подвалом: пометка «Иллюстрация создана ИИ»
 * у новости с обложкой модели (`lib/notifications/ai-image-label`). Она тоже
 * не режется. Длина тела мерится после починки разметки, которую сделает
 * отправка (`fitBodyWithTail`): экранированные `&` и `<` раньше могли
 * вытолкнуть подвал за потолок.
 */
export function withAiChannelFooter(
  body: string,
  limit: number,
  fit: (text: string, limit: number) => string,
  lead?: string,
): string {
  const footer = aiChannelFooter();
  const tail = lead ? `${lead}\n\n${footer}` : footer;
  return fitBodyWithTail(body, tail, limit, fit);
}
