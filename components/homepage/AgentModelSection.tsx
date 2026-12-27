'use client';

import Link from 'next/link';
import { Handshake, Shield, Clock, TrendingUp, FileText, ArrowRight } from 'lucide-react';
import { plural } from '@/lib/home/data-freshness';
import { directPaymentShort } from '@/lib/legal/operator-terms';

/** Числа каталога с сервера (`getPlatformCounts`); null — посчитать не удалось. */
export interface CatalogCounts {
  routes: number;
  tours: number;
}

const GRID_BY_TILES: Record<number, string> = {
  2: 'grid grid-cols-2 gap-6 mb-16 max-w-2xl mx-auto',
  3: 'grid grid-cols-1 sm:grid-cols-3 gap-6 mb-16 max-w-4xl mx-auto',
  4: 'grid grid-cols-2 md:grid-cols-4 gap-6 mb-16',
};

/**
 * Плитки чисел. Маршруты и туры — только из базы: нет числа или оно нулевое —
 * плитки нет (ноль туров витрине нечем гордиться, а «не посчитали» — не ноль).
 * Каналы — факт продукта (сайт, Telegram, MAX), а не отчёт об успехе.
 */
function statTiles(catalog: CatalogCounts | null | undefined): { value: string; label: string }[] {
  const tiles: { value: string; label: string }[] = [];
  if (catalog && catalog.routes > 0) {
    tiles.push({ value: catalog.routes.toLocaleString('ru-RU'), label: `${plural(catalog.routes, 'маршрут', 'маршрута', 'маршрутов')} в базе знаний` });
  }
  if (catalog && catalog.tours > 0) {
    tiles.push({ value: catalog.tours.toLocaleString('ru-RU'), label: `${plural(catalog.tours, 'тур', 'тура', 'туров')} в каталоге` });
  }
  tiles.push(
    { value: '3', label: 'канала входа: сайт, Telegram, MAX' },
    // «0% удержаний» верно, только пока платформа оплату не принимает (#3962, модуль условий).
    ...(directPaymentShort() ? [{ value: '0%', label: 'удержаний из оплаты туриста' }] : []),
  );
  return tiles;
}

export function AgentModelSection({ catalog = null }: { catalog?: CatalogCounts | null } = {}) {
  const tiles = statTiles(catalog);
  return (
    <section className="w-full py-20 bg-[var(--bg-card)]">
      <div className="max-w-6xl mx-auto px-4">
        {/* Header */}
        <div className="mb-16 text-center">
          <div className="inline-block mb-4 px-4 py-2 rounded-full bg-[var(--ocean)]/10">
            <span className="text-[var(--ocean)] text-sm font-semibold">ОПЕРАЦИОННАЯ МОДЕЛЬ</span>
          </div>
          <h2 className="ds-h1 mb-4">
            Мы принимаем обращения туристов, вы проводите туры
          </h2>
          <p className="text-lg text-[var(--text-secondary)] max-w-2xl mx-auto">
            Ведар даёт Кузьмича как входную точку для туриста, кабинет туроператора для менеджера и автоматизацию в фоне.
            Вы концентрируетесь на подтверждении, исполнении и качестве тура.
          </p>
        </div>

        {/* How it works */}
        <div className="grid md:grid-cols-4 gap-6 mb-16">
          {[
            { step: '01', title: 'Подключение', desc: 'Регистрация, загрузка туров, настройка расписания и принятие оферты', icon: FileText },
            { step: '02', title: 'Приём обращения', desc: 'Кузьмич принимает первый диалог 24/7 через сайт, Telegram и MAX и собирает запрос туриста', icon: TrendingUp },
            { step: '03', title: 'Операторский контур', desc: 'Система квалифицирует заявку, подбирает туры и готовит материалы для менеджера', icon: Clock },
            { step: '04', title: 'Подтверждение', desc: `Вы утверждаете бронь, связываетесь с туристом и проводите тур.${directPaymentShort() ? ` ${directPaymentShort()}.` : ''}`, icon: Handshake },
          ].map(({ step, title, desc, icon: Icon }) => (
            <div key={step} className="relative p-6 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)]">
              <span className="text-4xl font-bold text-[var(--accent)]/20 absolute top-4 right-4">{step}</span>
              <div className="w-10 h-10 rounded-lg bg-[var(--ocean)]/10 flex items-center justify-center mb-4">
                <Icon className="w-5 h-5 text-[var(--ocean)]" />
              </div>
              <h3 className="font-semibold text-[var(--text-primary)] mb-2">{title}</h3>
              <p className="text-sm text-[var(--text-secondary)]">{desc}</p>
            </div>
          ))}
        </div>

        {/* Benefits vs traditional */}
        <div className="grid md:grid-cols-2 gap-8 mb-16">
          <div className="p-8 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)]">
            <h3 className="text-xl font-bold text-[var(--text-primary)] mb-6">
              Без Ведара
            </h3>
            <ul className="space-y-3">
              {[
                'Ручная обработка каждой заявки — 20-30 минут',
                'Пропущенные звонки и сообщения',
                'Нет ночных и выходных ответов',
                'Расходы на рекламу без гарантий',
                'Отсутствие аналитики по обращениям',
              ].map((item, i) => (
                <li key={i} className="flex items-start gap-3 text-sm text-[var(--text-muted)]">
                  <span className="text-[var(--danger)] mt-0.5">x</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-8 rounded-lg border-2 border-[var(--accent)] bg-[var(--bg-primary)]">
            <h3 className="text-xl font-bold text-[var(--text-primary)] mb-6">
              С Ведаром
            </h3>
            <ul className="space-y-3">
              {[
                'Кузьмич отвечает 24/7 и не теряет первый контакт',
                '3 канала входа: сайт + Telegram + MAX',
                'Менеджер получает разобранную заявку и готовые материалы',
                // Условие об оплате — из модуля условий оператора (#3962); оплату включат — строки нет.
                ...(directPaymentShort() ? [`${directPaymentShort()} — Ведар платежи не принимает`] : []),
                'Есть дашборд по обращениям, выручке и качеству обработки',
              ].map((item, i) => (
                <li key={i} className="flex items-start gap-3 text-sm text-[var(--text-secondary)]">
                  <Shield className="w-4 h-4 text-[var(--success)] flex-shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Stats */}
        <div className={GRID_BY_TILES[tiles.length] ?? GRID_BY_TILES[4]}>
          {tiles.map(({ value, label }) => (
            <div key={label} className="text-center p-6 rounded-lg bg-[var(--bg-primary)] border border-[var(--border)]">
              <p className="text-3xl font-bold text-[var(--accent)]">{value}</p>
              <p className="text-sm text-[var(--text-muted)] mt-1">{label}</p>
            </div>
          ))}
        </div>

        {/* CTA */}
        <div className="text-center p-10 rounded-lg bg-[var(--accent)]/5 border border-[var(--accent)]/20">
          <h3 className="text-2xl font-bold text-[var(--text-primary)] mb-3">
            Начните получать клиентов уже сегодня
          </h3>
          <p className="text-[var(--text-secondary)] mb-8 max-w-xl mx-auto">
            Регистрация за 5 минут. Условия работы — в публичной оферте для партнёров.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 items-center justify-center">
            <Link
              href="/operators/join"
              className="ds-btn ds-btn-primary flex items-center gap-2"
            >
              Стать партнёром
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/legal/offer"
              className="ds-btn ds-btn-secondary"
            >
              Оферта для партнёров
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
