'use client';

import Link from 'next/link';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { SUPPORT } from '@/lib/help/content';
import { bookingAnswerLadder, bookingDeadlineTip } from '@/lib/bookings/answer-ladder';
import { OPERATOR_TERMS, operatorTermsLines } from '@/lib/legal/operator-terms';
import {
  Package, Calendar, DollarSign, BarChart3, Globe, Bell,
  TrendingUp, Users, ExternalLink, CheckCircle, AlertTriangle,
  ArrowRight, Zap, BookOpen, MessageSquare, Bot,
} from 'lucide-react';

interface SectionCard {
  href: string;
  icon: React.ElementType;
  color: string;
  title: string;
  desc: string;
  tips: string[];
}

function SectionHelp({ href, icon: Icon, color, title, desc, tips }: SectionCard) {
  return (
    <div className="ds-card p-5">
      <div className="flex items-start gap-3 mb-3">
        <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: `color-mix(in srgb, ${color} 15%, transparent)` }}>
          <Icon size={18} style={{ color }} />
        </div>
        <div>
          <h3 className="font-semibold text-[var(--text-primary)]">{title}</h3>
          <p className="text-sm text-[var(--text-secondary)]">{desc}</p>
        </div>
      </div>
      <ul className="space-y-1.5 mb-3">
        {tips.map((tip, i) => (
          <li key={i} className="flex items-start gap-2 text-sm text-[var(--text-secondary)]">
            <CheckCircle size={13} className="flex-shrink-0 mt-0.5" style={{ color }} />
            {tip}
          </li>
        ))}
      </ul>
      <Link
        href={href}
        className="inline-flex items-center gap-1.5 text-sm font-medium transition-colors hover:underline"
        style={{ color }}
      >
        Перейти в раздел <ArrowRight size={14} />
      </Link>
    </div>
  );
}

export default function OperatorHelpClient() {
  const sections: SectionCard[] = [
    {
      href: '/hub/operator/tours',
      icon: Package,
      color: 'var(--accent)',
      title: 'Туры',
      desc: 'Создание, редактирование и управление вашими турами',
      tips: [
        'Нажмите «+» для создания нового тура',
        'Добавьте описание минимум 100 символов для лучшего SEO',
        'Теги помогают туристам находить тур в каталоге',
        'Черновик — тур не виден, Активный — в каталоге',
      ],
    },
    {
      href: '/hub/operator/calendar',
      icon: Calendar,
      color: 'var(--ocean)',
      title: 'Календарь',
      desc: 'Управление датами и количеством мест',
      tips: [
        'Кликните по дате для добавления слота',
        'Bulk-заполнение — диапазон дат за один клик',
        'Пустая дата = нет мест; нет записи = FREESALE',
        'Иконка тучи — предупреждение о погоде на дату',
      ],
    },
    {
      href: '/hub/operator/bookings',
      icon: Users,
      color: 'var(--success)',
      title: 'Бронирования',
      desc: 'Все входящие заявки и их статусы',
      tips: [
        'Уведомление в Telegram приходит автоматически после создания заявки',
        bookingDeadlineTip(),
        'В карточке — контакт туриста для связи',
        // Выплат нет, пока платформа платежи не принимает (23.11).
        ...(platformAcceptsPayments() ? ['Статус «Выполнено» запускает выплату'] : []),
      ],
    },
    {
      href: '/hub/operator/finance',
      icon: DollarSign,
      color: 'var(--warning)',
      title: 'Финансы',
      desc: platformAcceptsPayments() ? 'Выплаты, реквизиты и история транзакций' : 'Операции до 05.10 — платежи платформа не принимает',
      tips: platformAcceptsPayments() ? [
        'Укажите реквизиты СБП или расчётный счёт',
        'Деньги удерживаются: конец тура + 36 часов',
        OPERATOR_TERMS.rateByOwner,
        'Выплата после разблокировки — 3 рабочих дня',
      ] : operatorTermsLines(),
    },
    {
      href: '/hub/operator/analytics',
      icon: BarChart3,
      color: 'var(--accent)',
      title: 'Аналитика',
      desc: 'Просмотры, конверсия и оборот за период',
      tips: [
        'Фильтры: 7 / 30 / 90 дней',
        'Топ туров — видите что продаётся лучше',
        'Конверсия = бронирования / просмотры × 100',
      ],
    },
    {
      href: '/hub/operator/notifications',
      icon: Bell,
      color: 'var(--ocean)',
      title: 'Уведомления',
      desc: 'Настройка Telegram и email-оповещений',
      tips: [
        'Telegram и MAX: Профиль компании → «Получить код». Код из шести знаков, /start и код, действует 30 минут. Код привязывает кабинет туроператора',
        'Email: уведомления о бронировании и отмене',
        'Погодные предупреждения: автоматически за 48 часов',
      ],
    },
    {
      href: '/hub/operator/integrations',
      icon: Globe,
      color: 'var(--success)',
      title: 'Интеграции',
      desc: 'OCTO API для подключения к OTA (Tiqets, Headout)',
      tips: [
        'Ваши туры уже доступны через OCTO API',
        'API-ключи создаёт администратор Ведара',
        'Webhook URL — для получения уведомлений о бронированиях из OTA',
      ],
    },
    {
      href: '/hub/operator',
      icon: TrendingUp,
      color: 'var(--warning)',
      title: 'Динамические цены',
      desc: 'Автоматическое управление ценой (настраивает admin)',
      tips: [
        'Высокий сезон: +20–30% в июле–августе',
        'Ранняя бронь: -10–15% при бронировании за 30+ дней',
        'Загрузка: +15–25% при > 80% заполненности',
        'Правила настраивает администратор платформы',
      ],
    },
  ];

  return (
    <div className="p-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <BookOpen size={22} className="text-[var(--accent)]" />
          <h1 className="text-2xl font-semibold text-[var(--text-primary)]">
            Справочник оператора
          </h1>
        </div>
        <p className="text-[var(--text-secondary)]">
          Быстрый доступ к инструкциям по каждому разделу кабинета.
          Полная инструкция:{' '}
          <Link href="/help/operators" className="text-[var(--ocean)] hover:underline inline-flex items-center gap-1">
            vedarai.ru/help/operators <ExternalLink size={12} />
          </Link>
        </p>
      </div>

      {/* Важное */}
      <div className="ds-card p-4 mb-8 border-l-4 border-[var(--warning)] bg-yellow-50 dark:bg-yellow-950/20">
        <div className="flex items-start gap-3">
          <AlertTriangle size={18} className="text-[var(--warning)] flex-shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-semibold text-[var(--text-primary)] mb-1">Важно знать</p>
            <ul className="space-y-1 text-[var(--text-secondary)]">
              {/* Что будет с бронью без ответа — те же часы, что у кронов (#3960); автоотмены нет. */}
              {bookingAnswerLadder().map((line) => <li key={line}>{line}</li>)}
              <li>Подключите Кузьмича в Telegram или MAX — уведомления приходят автоматически</li>
              {platformAcceptsPayments() && <li>Заполните реквизиты в разделе Финансы до первой выплаты</li>}
            </ul>
          </div>
        </div>
      </div>

      {/* Быстрый старт */}
      <div className="ds-card p-5 mb-8">
        <div className="flex items-center gap-2 mb-4">
          <Zap size={18} className="text-[var(--accent)]" />
          <h2 className="font-semibold text-[var(--text-primary)]">Быстрый старт — чеклист</h2>
        </div>
        <div className="grid md:grid-cols-2 gap-2">
          {[
            'Заполните описание компании в разделе Профиль',
            'Загрузите фото (обложка + галерея) в Профиле',
            ...(platformAcceptsPayments() ? ['Укажите реквизиты для выплат в разделе Финансы'] : []),
            'Создайте первый тур в разделе Туры',
            'Откройте даты в Календаре',
            'Подключите MAX: кнопка «Подключить MAX» вверху кабинета',
          ].map((item, i) => (
            <div key={i} className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
              <div className="w-5 h-5 rounded border border-[var(--border)] flex-shrink-0" />
              {item}
            </div>
          ))}
        </div>
      </div>

      {/* Кузьмич — помощник */}
      <div className="ds-card p-5 mb-8">
        <div className="flex items-center gap-2 mb-4">
          <Bot size={18} className="text-[var(--accent)]" />
          <h2 className="font-semibold text-[var(--text-primary)]">Кузьмич — ваш помощник в мессенджере</h2>
        </div>
        <p className="text-sm text-[var(--text-secondary)] mb-4">
          Кузьмич знает ваши туры, бронирования и статистику. Пишите ему напрямую в Telegram или MAX —
          отвечает на вопросы о бизнесе, помогает составить ответ туристу, показывает сводку за неделю.
        </p>

        <div className="space-y-4">
          {/* Шаг 1 */}
          <div className="flex gap-3">
            <div className="w-6 h-6 rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] text-[var(--accent)] text-xs font-medium flex items-center justify-center flex-shrink-0 mt-0.5">1</div>
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)] mb-1">Откройте бот в Telegram или MAX</p>
              <div className="flex flex-wrap gap-2">
                <a
                  href="https://max.ru/id4101147649_bot?start=lead"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded bg-[color-mix(in_srgb,var(--ocean)_10%,transparent)] text-[var(--ocean)] hover:bg-[color-mix(in_srgb,var(--ocean)_20%,transparent)] transition-colors"
                >
                  <ExternalLink size={11} /> MAX @id4101147649_bot
                </a>
                <a
                  href="https://t.me/kuzmichai_bot"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded bg-[color-mix(in_srgb,var(--ocean)_10%,transparent)] text-[var(--ocean)] hover:bg-[color-mix(in_srgb,var(--ocean)_20%,transparent)] transition-colors"
                >
                  <ExternalLink size={11} /> Telegram @kuzmichai_bot
                </a>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-1">В мессенджере MAX найдите Кузьмича по нику @id4101147649_bot</p>
            </div>
          </div>

          {/* Шаг 2 */}
          <div className="flex gap-3">
            <div className="w-6 h-6 rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] text-[var(--accent)] text-xs font-medium flex items-center justify-center flex-shrink-0 mt-0.5">2</div>
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)] mb-1">Подключите чат к кабинету</p>
              <p className="text-sm text-[var(--text-secondary)] mb-2">
                Пока MAX не подключён, вверху кабинета висит кнопка «Подключить MAX» (и «Подключить Telegram»):
                откроется бот, нажмите «Старт» — чат подключится к карточке вашей компании. Имена и телефоны
                туристов приходят только в MAX; Telegram можно подключить и в{' '}
                <Link href="/hub/operator/profile" className="text-[var(--ocean)] hover:underline">профиле</Link>.
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                По почте чат больше не подключается: так его мог бы подключить любой, кто знает адрес, и заявки
                туристов ушли бы ему.
              </p>
            </div>
          </div>

          {/* Шаг 3 */}
          <div className="flex gap-3">
            <div className="w-6 h-6 rounded-full bg-[color-mix(in_srgb,var(--success)_15%,transparent)] text-[var(--success)] text-xs font-medium flex items-center justify-center flex-shrink-0 mt-0.5">
              <CheckCircle size={14} />
            </div>
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)] mb-1">Готово — задавайте вопросы</p>
              <div className="grid sm:grid-cols-2 gap-1.5 mt-2">
                {[
                  'Сколько бронирований на этой неделе?',
                  'Есть ли свободные места на 20 июля?',
                  'Какие туры сейчас активны?',
                  'Помоги написать ответ туристу',
                ].map((q) => (
                  <div key={q} className="flex items-center gap-2 text-xs text-[var(--text-secondary)] bg-[var(--bg-hover)] rounded px-2.5 py-1.5">
                    <MessageSquare size={11} className="flex-shrink-0 text-[var(--text-muted)]" />
                    {q}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Разделы */}
      <div className="grid md:grid-cols-2 gap-4">
        {sections.map(section => (
          <SectionHelp key={section.href} {...section} />
        ))}
      </div>

      {/* Поддержка */}
      <div className="mt-8 ds-card p-5 flex items-start gap-4">
        <MessageSquare size={22} className="text-[var(--text-secondary)] flex-shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-[var(--text-primary)] mb-1">Нужна помощь?</p>
          <p className="text-sm text-[var(--text-secondary)]">
            Email:{' '}
            <a href="mailto:info@vedarai.ru" className="text-[var(--ocean)] hover:underline">
              info@vedarai.ru
            </a>
            {' · '}
            Telegram:{' '}
            <a href={`https://t.me/${SUPPORT.telegram}`} target="_blank" rel="noopener noreferrer" className="text-[var(--ocean)] hover:underline">@{SUPPORT.telegram}</a>
          </p>
        </div>
      </div>
    </div>
  );
}
