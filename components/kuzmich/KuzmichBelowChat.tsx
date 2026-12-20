import Link from 'next/link';
import { FAQJsonLd } from '@/components/seo/JsonLd';
import { KUZMICH_MAX_URL, KUZMICH_TELEGRAM_URL } from '@/components/shared/KuzmichActions';
import {
  KUZMICH_ABOUT_PATH,
  KUZMICH_CHAT_BOOKING_NOTE,
  KUZMICH_CHAT_CAPABILITIES,
  KUZMICH_CHAT_FAQ,
} from '@/lib/seo/kuzmich-page';

/**
 * Компактный SSR-блок строго под чатом на /kuzmich (20.12, SEO/GEO под
 * «ИИ-гид по Камчатке», UX-спека Эскиза 375–390 px, палитра Nordic Fjord).
 * Чат и поле ввода остаются на первом экране без сдвига.
 */
export function KuzmichBelowChat() {
  return (
    <div
      className="mt-8 pt-6 border-t border-[var(--border)] space-y-5"
      data-kuzmich-below-chat
    >
      <section aria-labelledby="kuzmich-capabilities-heading">
        <h2
          id="kuzmich-capabilities-heading"
          className="text-lg font-semibold text-[var(--text-primary)] mb-3"
        >
          Что умеет
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {KUZMICH_CHAT_CAPABILITIES.map((item) => (
            <div
              key={item.title}
              className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-3.5"
            >
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {item.title}
              </h3>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {item.description}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-2.5 text-xs text-[var(--text-secondary)]">
          {KUZMICH_CHAT_BOOKING_NOTE}
        </p>
      </section>

      <section
        aria-labelledby="kuzmich-channels-heading"
        className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl p-4"
      >
        <h2
          id="kuzmich-channels-heading"
          className="text-base font-semibold text-[var(--text-primary)] mb-3"
        >
          Где доступен
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-h-[44px] inline-flex items-center px-3.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-sm font-medium text-[var(--text-primary)]">
              На сайте vedarai.ru
            </span>
            <a
              href={KUZMICH_MAX_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] inline-flex items-center px-3.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
            >
              MAX
            </a>
            <a
              href={KUZMICH_TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] inline-flex items-center px-3.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
            >
              @kuzmichai_bot
            </a>
          </div>
          <Link
            href={KUZMICH_ABOUT_PATH}
            className="min-h-[44px] inline-flex items-center text-sm font-medium text-[var(--accent)] hover:underline"
          >
            Подробнее о возможностях →
          </Link>
        </div>
      </section>

      <section aria-labelledby="kuzmich-chat-faq-heading">
        <h2
          id="kuzmich-chat-faq-heading"
          className="text-base font-semibold text-[var(--text-primary)] mb-3"
        >
          Частые вопросы
        </h2>
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl divide-y divide-[var(--border)]">
          {KUZMICH_CHAT_FAQ.map((item) => (
            <details key={item.question} className="group">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
                <span>{item.question}</span>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-lg text-[var(--text-secondary)] transition-transform group-open:rotate-90"
                >
                  ›
                </span>
              </summary>
              <p className="px-4 pb-3.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                {item.answer}
              </p>
            </details>
          ))}
        </div>
        <FAQJsonLd
          questions={KUZMICH_CHAT_FAQ.map(({ question, answer }) => ({
            question,
            answer,
          }))}
        />
      </section>
    </div>
  );
}
