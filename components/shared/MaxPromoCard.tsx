import { kuzmichMaxHref } from '@/lib/kuzmich/start-context';
import { ORGANIZATION_PROFILES } from '@/lib/seo/organization-profiles';

/**
 * MaxPromoCard — inline-карточка «Сводки и подбор в MAX» внизу внутренних
 * разделов (макет Эскиза «Блок MAX · 390 px · Глубокий фьорд», одобрен
 * владельцем 21.12 в чате Гло t923u: «да»).
 *
 * Не поп-ап и не баннер на пол-экрана: обычный блок в потоке страницы после
 * основного контента. Главная «/» карточку не получает.
 *
 * Две ссылки: «Открыть Кузьмича» — бот MAX (та же ссылка со стартом, что у
 * остальных кнопок Кузьмича, components/shared/KuzmichActions), «Канал
 * новостей» — именная пригласительная ссылка «Сайт» канала MAX из реестра
 * lib/seo/organization-profiles (maxChannelSiteInvite, 21.12).
 * Обе открываются в новой вкладке (rel="noopener noreferrer").
 *
 * Цвета — только токены темы (--bg-card, --border, --accent, --on-accent,
 * --text-primary, --text-secondary), поэтому карточка одинаково аккуратна в
 * светлой («Глубокий фьорд») и тёмной теме.
 */
export type MaxPromoSection = 'flights' | 'fish' | 'places' | 'place' | 'weather' | 'safety';

export const MAX_PROMO_TITLE = 'Сводки и подбор в MAX';

/** Контекстный текст под каждый раздел. */
export const MAX_PROMO_TEXTS: Record<MaxPromoSection, string> = {
  flights:
    'Задержки рейсов в Елизово, погода и закрытия дорог — в нашем канале, а Кузьмич в MAX подберёт трансфер и тур.',
  fish:
    'Сезон рыбы, погода на реках и даты рыболовных туров — в нашем канале и у Кузьмича в MAX.',
  places:
    'Закрытия дорог и вулканов, погода и даты туров по местам Камчатки — в нашем канале и мини-приложении.',
  place:
    'Закрытия дорог и вулканов рядом, погода и даты туров — в нашем канале, а Кузьмич в MAX подберёт поездку.',
  weather:
    'Прогноз, предупреждения и закрытия дорог и вулканов — в нашем канале и у Кузьмича в MAX.',
  safety:
    'Сводки обстановки, закрытия дорог и вулканов — в нашем канале и мини-приложении. В беде звоните 112.',
};

export const MAX_PROMO_BOT_HREF = kuzmichMaxHref();
export const MAX_PROMO_CHANNEL_HREF = ORGANIZATION_PROFILES.maxChannelSiteInvite;

export function MaxPromoCard({
  section,
  className = '',
}: {
  section: MaxPromoSection;
  className?: string;
}) {
  const headingId = `max-promo-${section}-title`;
  return (
    <aside
      aria-labelledby={headingId}
      data-max-promo={section}
      className={`relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-4 shadow-[var(--shadow-sm)] ${className}`.trim()}
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-[var(--accent)]" />
      <div className="flex items-center gap-2">
        <span className="rounded-md bg-[var(--bg-secondary)] px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--accent)]">
          MAX
        </span>
        {/* Не <h2>: карточка — не раздел страницы, структура заголовков раздела не меняется. */}
        <p id={headingId} className="text-[17px] font-bold leading-snug text-[var(--text-primary)]">
          {MAX_PROMO_TITLE}
        </p>
      </div>
      <p className="mt-2 text-sm leading-[1.45] text-[var(--text-secondary)]">
        {MAX_PROMO_TEXTS[section]}
      </p>
      <div className="mt-3.5 flex flex-wrap gap-2.5">
        <a
          href={MAX_PROMO_BOT_HREF}
          target="_blank"
          rel="noopener noreferrer"
          data-max-promo-link="bot"
          className="inline-flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap rounded-xl bg-[var(--accent)] px-3 text-sm font-semibold text-[var(--on-accent)] transition-colors hover:bg-[var(--accent-hover)] sm:flex-none"
        >
          Открыть Кузьмича
        </a>
        <a
          href={MAX_PROMO_CHANNEL_HREF}
          target="_blank"
          rel="noopener noreferrer"
          data-max-promo-link="channel"
          className="inline-flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] sm:flex-none"
        >
          Канал новостей
        </a>
      </div>
    </aside>
  );
}

export default MaxPromoCard;
