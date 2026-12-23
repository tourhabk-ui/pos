import Link from 'next/link';
import { SlidersHorizontal } from 'lucide-react';
import { TelegramIcon, MaxIcon, VedarChatIcon } from '@/components/shared/MessengerIcons';
import { kuzmichMaxHref, kuzmichTelegramHref, type StartContext } from '@/lib/kuzmich/start-context';

/**
 * Кузьмич в мессенджерах — единственные внешние ссылки на бота.
 * URL взяты из прежнего попапа StickyLeadButton и /contact (19.10):
 * Telegram — @kuzmichai_bot с lead-меткой, MAX — бот id4101147649_bot.
 * Не выдумывать новые инвайты: другого MAX-URL у бота в проекте нет
 * (id4101147649_biz в футере — канал, не бот). KuzmichContacts реэкспортирует
 * эти константы, чтобы прежние импорты не расходились.
 *
 * Обе ссылки — со стартом (`?start=lead`). У MAX это не украшение (вопрос
 * владельца 23.10: «почему при переходе по кнопке max в чате макс нет
 * команды /start»): событие bot_started MAX присылает боту, когда человек
 * переходит по ссылке со стартом (dev.max.ru, «диплинк бота»). Без него
 * человек, уже писавший боту, открывал пустой чат: ни приветствия, ни меню
 * тем. С ним вебхук (app/api/max/kuzmich) отвечает как на /start. Метка
 * `lead` разборщики ссылок подключения не трогают (lib/max/verified-press).
 *
 * Адрес бота и старт собирает один модуль — `lib/kuzmich/start-context`
 * (05.12): он же строит ссылку с контекстом тура или компании. Константы
 * ниже — та же ссылка без контекста, со стартом `lead`.
 */
export const KUZMICH_TELEGRAM_URL = kuzmichTelegramHref();
export const KUZMICH_MAX_URL = kuzmichMaxHref();

/**
 * Единая система действий Кузьмича: один ряд из трёх стеклянных
 * иконок-кнопок без видимых подписей (слово владельца 20.10: «подписи
 * убрать совсем»). Порядок: фирменный чат Ведара (VedarChatIcon, увеличен
 * до 32px, в компактной плотности — 30px), Telegram, MAX с официальными
 * знаками (28/26px). Имя каждой цели живёт в aria-label и title, цели —
 * не ниже 48px. Адреса мессенджеров — константы выше; место, которое знает
 * тур или компанию, передаёт `startContext`, и обе ссылки несут один и тот же
 * параметр запуска (`tour_<номер>` или `partner_<slug>`): бот открывается,
 * уже зная, откуда пришёл человек. Контекст, который в параметр не
 * укладывается, даёт обычную ссылку со стартом `lead`.
 *
 * Подложка: все три кнопки — одна семья (слово владельца 20.10: «нашу
 * кнопку тоже белой, инвертируй цвета»): непрозрачный фон и общая граница,
 * без backdrop-filter (слово владельца 04.12.2026 19:49 PST через Эскиза:
 * убрать размытие на главной и турах; компонент общий — меняем его, а не
 * обход). Фирменный цвет живёт
 * только в знаке главной кнопки — VedarChatIcon инвертирован в акцентный
 * пузырь с белым силуэтом (accent-bubble), поэтому на тёмной панели знак
 * остаётся читаемым сам по себе. Выделение главной — только размером
 * знака (32/30px против 28/26px у мессенджеров), не цветом подложки.
 * primaryHref/primaryLabel задаёт место: цель и доступное имя главной
 * дороги не меняются от переодевания (на карточке тура это по-прежнему
 * планировщик с именем «Спросить Кузьмича»).
 * tone="dark" — для тёмной панели DeskHelp.
 *
 * labels — видимые подписи под знаками «Чат», «Telegram», «MAX» (слово владельца
 * 13.12 через Эскиза, шаг 5: на каталоге и карточке тура три безымянные иконки
 * путали людей — «не терялись и не уходили»). Это поздняя воля владельца,
 * она заменяет «подписи убрать совсем» (20.10) на этих двух страницах, а с
 * 23.12 и на десктопной главной (DeskHelp: «Чат», «Фильтры», «MAX»); на
 * остальных (labels не передан) ряд прежний — только знаки с aria-label.
 */
export function KuzmichActions({
  primaryHref,
  primaryLabel = 'Спросить на сайте',
  tone = 'light',
  compact = false,
  startContext = null,
  labels = false,
  filtersInsteadOfTelegram = false,
}: {
  primaryHref: string;
  primaryLabel?: string;
  tone?: 'light' | 'dark';
  compact?: boolean;
  /** Тур или компания, со страницы которых человек идёт в мессенджер. */
  startContext?: StartContext | null;
  /** Видимые подписи под знаками: «Чат», «Telegram» или «Фильтры», «MAX». */
  labels?: boolean;
  /** На главной (решение владельца 21.12): заменить кнопку Telegram на «Фильтры» (/catalog?open_filters=1). */
  filtersInsteadOfTelegram?: boolean;
}) {
  const height = compact ? 'min-h-[48px]' : 'min-h-[52px]';
  const labelClass = 'mt-0.5 text-xs font-medium leading-none ' + (tone === 'dark' ? 'text-white' : 'text-[var(--text-secondary)]');
  // Глобальные a:hover и a:focus-visible подчёркивают текст: подпись кнопки
  // выглядела бы ссылкой.
  const stack = labels ? ' flex-col py-1.5 no-underline hover:no-underline focus-visible:no-underline' : '';
  // Видимое слово входит в доступное имя и стоит первым: голосовое управление
  // находит кнопку по тому, что на ней написано (WCAG 2.5.3).
  const primaryName = labels ? `Чат: ${primaryLabel.charAt(0).toLowerCase()}${primaryLabel.slice(1)}` : primaryLabel;
  const glassClass =
    tone === 'dark'
      ? `${height} inline-flex flex-1 items-center justify-center rounded-[16px] border border-white/30 bg-[#17404F] px-3 shadow-[0_8px_20px_rgba(0,0,0,0.18)] transition-colors hover:bg-[#1F5163]`
      : `${height} inline-flex flex-1 items-center justify-center rounded-[16px] border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 shadow-[0_8px_20px_rgba(0,0,0,0.07)] transition-colors hover:bg-[var(--bg-hover)]`;
  return (
    <div className="flex items-stretch gap-2.5" role="group" aria-label="Спросить Кузьмича">
      <Link
        href={primaryHref}
        aria-label={primaryName}
        title={primaryName}
        data-kuzmich-action="site"
        className={glassClass + stack}
      >
        <VedarChatIcon size={compact ? 30 : 32} variant="accent-bubble" />
        {labels && <span className={labelClass} data-kuzmich-label="">Чат</span>}
      </Link>
      {filtersInsteadOfTelegram ? (
        <Link
          className={glassClass + stack}
          href="/catalog?open_filters=1"
          aria-label="Фильтры"
          title="Фильтры"
          data-kuzmich-action="filters"
        >
          <SlidersHorizontal
            size={compact ? 22 : 24}
            className={tone === 'dark' ? 'text-white' : 'text-[var(--text-primary)]'}
          />
          {labels && <span className={labelClass} data-kuzmich-label="">Фильтры</span>}
        </Link>
      ) : (
        <a
          className={glassClass + stack}
          href={kuzmichTelegramHref(startContext)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Telegram"
          title="Telegram"
          data-kuzmich-action="telegram"
        >
          <TelegramIcon size={compact ? 26 : 28} />
          {labels && <span className={labelClass} data-kuzmich-label="">Telegram</span>}
        </a>
      )}
      <a
        className={glassClass + stack}
        href={kuzmichMaxHref(startContext)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="MAX"
        title="MAX"
        data-kuzmich-action="max"
      >
        <MaxIcon size={compact ? 26 : 28} />
        {labels && <span className={labelClass} data-kuzmich-label="">MAX</span>}
      </a>
    </div>
  );
}
