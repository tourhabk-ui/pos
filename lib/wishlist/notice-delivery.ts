/**
 * Сообщение туристу, который сам о нём просил (#5034): MAX, Telegram, почта —
 * первое, что приняло. Отказ канала — строка в лог без адреса, не приняли все —
 * null, и просьба остаётся ждать.
 */
import { logText } from '@/lib/log/log-text';
import { emailService } from '@/lib/notifications/email-service';
import { maxSendToUser } from '@/lib/notifications/max-channel';
import { tgSend } from '@/lib/notifications/tg-send';
import { redactPII } from '@/lib/security/pii-redact';
import { escapeLine } from '@/lib/text/escape-html';

export type NoticeChannel = 'max' | 'telegram' | 'email';

export interface Contacts { max_user_id: string | null; tg_chat_id: string | null; email: string | null }

/** Адреса `max_<id>@max.local`, `tg_<id>@telegram.local` и стёртых аккаунтов — не почта. */
const REAL_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FAKE_EMAIL = /\.(local|invalid)$/i;

/** Каналы по порядку. Пусто — писать некуда. */
export function noticeChannels(c: Contacts): NoticeChannel[] {
  const mail = c.email?.trim() ?? '';
  return [
    ...(c.max_user_id ? ['max' as const] : []),
    ...(c.tg_chat_id ? ['telegram' as const] : []),
    ...(REAL_EMAIL.test(mail) && !FAKE_EMAIL.test(mail) ? ['email' as const] : []),
  ];
}

const asHtml = (text: string, br: string): string => text.split('\n').map(escapeLine).join(br);

/** Чем ушло; null — не принял никто. */
export async function deliverNotice(c: Contacts, subject: string, text: string): Promise<NoticeChannel | null> {
  for (const channel of noticeChannels(c)) {
    let fail: string | null = null;
    if (channel === 'max') {
      const r = await maxSendToUser(c.max_user_id as string, text);
      if (!r.ok) fail = r.error ?? 'MAX не принял';
    } else if (channel === 'telegram') {
      const r = await tgSend('wishlist-departures', asHtml(text, '\n'), { chatId: c.tg_chat_id });
      if (!r.ok) fail = r.reason;
    } else {
      const r = await emailService.sendEmail({ to: (c.email as string).trim(), subject, html: `<p>${asHtml(text, '<br>')}</p>`, text });
      if (!r.success) fail = r.error ?? 'почтовый сервис не ответил';
    }
    if (fail === null) return channel;
    // Отказ почты называет адрес получателя: в лог он не идёт.
    console.error(`[wishlist-departures] не ушло, канал ${channel}:`, logText(redactPII(fail), 200));
  }
  return null;
}
