import Link from 'next/link';
import { PlaneTakeoff, SlidersHorizontal } from 'lucide-react';
import { MaxIcon, VedarChatIcon } from '@/components/shared/MessengerIcons';
import { KUZMICH_MAX_URL } from '@/components/shared/KuzmichActions';

/**
 * Быстрые действия в герое мобильной главной — столбик круглых кнопок под
 * «Поделиться». Сверху вниз: Фильтры (/catalog?open_filters=1, решение
 * владельца 21.12 — замена кнопки Telegram), MAX, чат Кузьмича на сайте,
 * табло аэропорта Елизово (владелец 24.12).
 */
export function HeroKuzmichChats({ siteHref = '/kuzmich' }: { siteHref?: string }) {
  return (
    <div className="hero-chats" role="group" aria-label="Быстрые переходы">
      <Link
        className="hero-chat"
        href="/catalog?open_filters=1"
        aria-label="Фильтры и подбор"
        title="Фильтры и подбор"
        data-kuzmich-action="filters"
      >
        <SlidersHorizontal size={22} />
      </Link>
      <a
        className="hero-chat"
        href={KUZMICH_MAX_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="MAX"
        title="MAX"
        data-kuzmich-action="max"
      >
        <MaxIcon size={22} />
      </a>
      <Link
        className="hero-chat"
        href={siteHref}
        aria-label="Спросить на сайте"
        title="Спросить на сайте"
        data-kuzmich-action="site"
      >
        <VedarChatIcon size={24} variant="accent-bubble" />
      </Link>
      <Link className="hero-chat" href="/flights" aria-label="Табло аэропорта" title="Табло аэропорта">
        <PlaneTakeoff size={22} />
      </Link>
    </div>
  );
}
