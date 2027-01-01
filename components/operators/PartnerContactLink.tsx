'use client';

/**
 * Ссылка на контакт исполнителя, которая считает нажатие (#4951).
 *
 * Обычная `<a>`: звонок, чат и сайт открываются как всегда, маяк не ждёт ответа
 * и переход не отменяет. В маяк уходят тур или компания и вид канала — без
 * номера, ника и адреса.
 */
import type { AnchorHTMLAttributes } from 'react';
import { funnelBeacon } from '@/lib/funnel/beacon';
import type { ContactChannel } from '@/lib/funnel/contact-channel';

interface Props extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'onClick' | 'href'> {
  href: string;
  channel: ContactChannel;
  /** id тура на карточке тура, id компании на её странице. */
  entityId: string;
}

export default function PartnerContactLink({ channel, entityId, children, ...rest }: Props) {
  return (
    <a {...rest} onClick={() => funnelBeacon('partner_contact', entityId, channel)}>
      {children}
    </a>
  );
}
