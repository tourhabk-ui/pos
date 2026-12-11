import Link from 'next/link';
import Logo from '@/components/shared/Logo';
import { Send } from 'lucide-react';
// Список ссылок — из реестра, общего со страницей «Ещё» (/menu, 02.09).
// Своего списка у футера больше нет: две копии одного меню расходятся так же,
// как расходились две SOS-кнопки. Ссылка на /mcp остаётся здесь по требованию
// сторожа mcp-landing — теперь через реестр.
import { PLATFORM_LINKS as PLATFORM, LEGAL_LINKS as LEGAL } from '@/lib/navigation/platform-links';
import { ORGANIZATION_PROFILES } from '@/lib/seo/organization-profiles';
import { KamchatkaGuide } from '@/components/landings/KamchatkaGuide';
import { PUBLIC_NAP, REQUISITES } from '@/lib/legal/requisites';
// Только тип: модуль считает канал по заголовкам и переменным окружения, а
// подвал живёт и в клиентском дереве карточки тура. Канал приходит пропом с
// сервера (newsChannelForRequest).
import type { NewsChannelLink } from '@/lib/seo/news-channel';

/**
 * Без пропа — Telegram-канал из реестра. Переменные окружения здесь не
 * читаются: адрес с их учётом и по стране посетителя считает сервер.
 */
const DEFAULT_NEWS_CHANNEL: NewsChannelLink = {
  href: ORGANIZATION_PROFILES.telegramChannel,
  label: 'Telegram-канал',
};

export function Footer({
  showGuide = true,
  newsChannel = DEFAULT_NEWS_CHANNEL,
  guideOmitPaths,
}: { showGuide?: boolean; newsChannel?: NewsChannelLink; guideOmitPaths?: readonly string[] } = {}) {
  return (
    <footer className="border-t border-[var(--border)] bg-[var(--bg-primary)]">
      <div className="mx-auto w-full max-w-[1280px] px-6 xl:px-8 py-12">
        {/* Сетка шириной главной (lib/home/desktop-layout); длинный список
            «Платформа» — колонками, а не одной лентой на 40 строк (25.09). */}
        <div className="grid md:grid-cols-4 lg:grid-cols-6 gap-10">

          {/* Brand */}
          <div className="md:col-span-1 lg:col-span-2">
            <Link href="/" className="flex items-center gap-2.5 mb-4">
              <Logo size={32} className="shrink-0" />
              <span
                className="text-base font-semibold text-[var(--text-primary)]"
                style={{ fontFamily: 'var(--font-outfit)' }}
              >Ведар</span>
            </Link>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-xs">
              Ведар — полевой инструмент Камчатки. Маршруты, опасности, регистрация, SOS.
            </p>
            <p className="text-xs text-[var(--text-muted)] mt-4">
              info@vedarai.ru
            </p>
<div className="flex flex-col gap-2 mt-3">
              <a
                href={ORGANIZATION_PROFILES.telegramSupport}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-[var(--ocean)] hover:underline transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                Поддержка Telegram @kuzmichai_bot
              </a>
              {/* Один новостной канал: в РФ — MAX, иначе Telegram (слово
                  владельца 28.11). Оба адреса остаются в разметке организации. */}
              <a
                href={newsChannel.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-[var(--ocean)] hover:underline transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                {newsChannel.label}
              </a>
            </div>
          </div>

          {/* Platform links */}
          <div className="md:col-span-2 lg:col-span-3">
            <p className="text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)] mb-4">
              Платформа
            </p>
            <ul className="columns-2 lg:columns-3 gap-x-8 [&>li]:mb-2.5 [&>li]:break-inside-avoid">
              {PLATFORM.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="text-sm text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Legal links */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-[var(--text-muted)] mb-4">
              Правовые документы
            </p>
            <ul className="space-y-2.5">
              {LEGAL.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="text-sm text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

        </div>

        {/* Сыщик 23.11: короткий гид (15–20 ссылок). На главной блок стоит
            вне <main> отдельно, поэтому сюда его не ставим. */}
        {showGuide && (
          <div className="mt-10">
            <KamchatkaGuide variant="compact" omitPaths={guideOmitPaths} />
          </div>
        )}

        {/* Статус платформы — решение владельца 05.10: информационная система,
            оплату не принимает (lib/payments/accepting). */}
        <p className="mt-10 text-xs leading-relaxed text-[var(--text-muted)] max-w-3xl">
          Ведар — информационная система: размещает сведения о маршрутах и турах и передаёт заявки
          операторам. Не является туроператором, турагентом или агрегатором и не принимает оплату —
          договор и расчёты за тур туристы заключают с оператором напрямую.
        </p>

        {/* Bottom bar */}
        <div className="mt-6 pt-6 border-t border-[var(--border)] flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-xs text-[var(--text-muted)] text-center sm:text-left">
            <p>
              © {new Date().getFullYear()} ООО «ПОС-СЕРВИС» (ИНН 4101147649). Все права защищены.
            </p>
            <p>
              Оператор ПД, рег. № {REQUISITES.pdRegistryNumber} в реестре Роскомнадзора
            </p>
          </div>
          <div className="flex items-center gap-4">
            {/* Цвет — токен опасности: red-500 на светлом фоне давал 3,45:1
                (ниже AA 4,5), и на компьютере это единственное нарушение
                контраста главной (PageSpeed 20.11, #3564 п.6). */}
            <Link href="/sos" className="text-xs text-[var(--danger)] hover:underline font-semibold transition-colors">
              SOS
            </Link>
            <p className="text-xs text-[var(--text-muted)]">
              {PUBLIC_NAP.line}
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
