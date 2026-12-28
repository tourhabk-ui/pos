'use client';

import { ReactNode } from 'react';
import {
  Shield, Users, Calendar, CalendarDays, FileText, MessageSquareText,
  Briefcase, UserCheck, BarChart3, DollarSign, Footprints, Coins,
  Activity, Bell, Settings, Brain, Tag, Award, ClipboardList, Plug, TrendingUp, Send,
  Building2, HardHat, AlertTriangle, Share2, Sparkles, Mail, Database, Image as ImageIcon, Globe,
  Route, LineChart, Video, Sprout, MessageCircle, ShieldCheck, LifeBuoy,
  Search, Trash2, Webhook, Gauge, Newspaper, Package, PhoneCall, BookUser, Bot, History,} from 'lucide-react';
import { HubLayout } from '@/components/layout/HubLayout';
import { AiAssistant } from '@/components/admin/AiAssistant';

// Меню разбито на разделы (section). HubSidebar группирует пункты под
// заголовками разделов на десктопе и метками-разделителями на мобиле.
const SIDEBAR_ITEMS = [
  // Обзор — без раздела, сверху
  { href: '/hub/admin', label: 'Обзор', icon: Shield },

  // Продажи
  { href: '/hub/admin/leads', label: 'CRM — Лиды', icon: ClipboardList, section: 'Продажи' },
  // Клиенты, которым после отказа нужен звонок или замена, и отметка «Взял» (план «после отказа», этап 3б).
  { href: '/hub/admin/queue', label: 'Очередь менеджера', icon: PhoneCall, section: 'Продажи' },
  // Клиенты всех партнёров — только просмотр: метки и заметки ведёт партнёр (CRM #2325).
  { href: '/hub/admin/clients', label: 'Клиенты партнёров', icon: BookUser, section: 'Продажи' },
  { href: '/hub/admin/bookings', label: 'Бронирования', icon: Calendar, section: 'Продажи' },
  { href: '/hub/admin/operators', label: 'Операторы', icon: UserCheck, section: 'Продажи' },
  // Заявки со страницы /partner (знакомые партнёры по ссылке владельца), 23.10 / 01.12.
  { href: '/hub/admin/partner-applications', label: 'Заявки партнёров', icon: UserCheck, section: 'Продажи' },
  // Объекты жилья выходят на витрину только после одобрения (26.09, миграция 1027).
  { href: '/hub/admin/accommodations', label: 'Жильё: проверка', icon: Building2, section: 'Продажи' },
  // Позиции проката — тем же правилом (26.09, миграция 1030): до этого дня
  // каталог снаряжения не смотрел ни на проверку, ни на партнёра.
  { href: '/hub/admin/gear', label: 'Прокат: проверка', icon: Package, section: 'Продажи' },
  { href: '/hub/admin/outreach', label: 'Поиск операторов', icon: Send, section: 'Продажи' },
  { href: '/hub/admin/promo-codes', label: 'Промокоды', icon: Tag, section: 'Продажи' },
  { href: '/hub/admin/pricing', label: 'Динамические цены', icon: TrendingUp, section: 'Продажи' },
  { href: '/hub/admin/finance', label: 'Финансы', icon: DollarSign, section: 'Продажи' },
  { href: '/hub/admin/calendar', label: 'Календарь', icon: CalendarDays, section: 'Продажи' },

  // Контент
  { href: '/hub/admin/content/tours', label: 'Модерация туров', icon: FileText, section: 'Контент' },
  { href: '/hub/admin/content/routes', label: 'Модерация маршрутов', icon: Route, section: 'Контент' },
  { href: '/hub/admin/content/reviews', label: 'Отзывы', icon: MessageSquareText, section: 'Контент' },
  { href: '/hub/admin/content/tour-reviews', label: 'Отзывы о турах', icon: MessageSquareText, section: 'Контент' },
  // Отзывы о перевозчиках (1235): здесь же менеджер подтверждает, что поездка
  // по заявке на машину состоялась, и выдаёт заказчику ссылку на отзыв.
  { href: '/hub/admin/content/carrier-reviews', label: 'Отзывы о перевозчиках', icon: MessageSquareText, section: 'Контент' },
  { href: '/hub/admin/moderation', label: 'Модерация отзывов', icon: ShieldCheck, section: 'Контент' },
  // Разбор утверждений Кузьмича о безопасности (#2300): сверка — автоматом,
  // отметка «верно / ошибка» — человеком, после отправки, а не до неё.
  { href: '/hub/admin/kuzmich-safety', label: 'Кузьмич: безопасность', icon: ShieldCheck, section: 'Контент' },
  // Плохие оценки Кузьмича случаями (#3179): свод в публичном issue называет
  // только числа и номера, здесь их можно открыть — вопрос, ответ, судья.
  { href: '/hub/admin/kuzmich-outcomes', label: 'Кузьмич: плохие оценки', icon: ShieldCheck, section: 'Контент' },
  { href: '/hub/admin/content/partners', label: 'Партнёры', icon: Briefcase, section: 'Контент' },
  { href: '/hub/admin/guide-certifications', label: 'Сертификаты гидов', icon: Award, section: 'Контент' },
  { href: '/hub/admin/enrich-places', label: 'Обогащение мест', icon: Sprout, section: 'Контент' },
  // Выписки из старых источников о местах: на сайт — только после одобрения здесь (1611, #4778).
  { href: '/hub/admin/history', label: 'История мест', icon: History, section: 'Контент' },
  { href: '/hub/admin/places-photos', label: 'Редактор мест', icon: ImageIcon, section: 'Контент' },
  // Очередь снятых в поле треков (15.09). До неё посмотреть свою запись было
  // неоткуда: единственный вход — крон с секретом. Та же болезнь, что лечил
  // field-check-queue: «форма, чей результат нельзя посмотреть, — это не
  // форма, а способ потерять чужой труд».
  { href: '/hub/admin/track-imports', label: 'Треки из поля', icon: Route, section: 'Контент' },
  // Экран существовал без единой ссылки — найти его можно было, только помня
  // URL наизусть (перепись достижимости 22.08). То же ниже: Webhook Telegram.
  // Transparency Hub, найденный той же переписью, снесён 05.09: он показывал
  // 13 «директоров» совета, удалённого в апреле, с выдуманными моделями и
  // «активностью», которую писал крон сводки спроса. Живая правда про
  // агентов — /hub/admin/volcano?tab=agents.
  { href: '/hub/admin/places', label: 'Чистка мест', icon: Trash2, section: 'Контент' },
  { href: '/hub/admin/user-photos', label: 'Фото туристов', icon: ImageIcon, section: 'Контент' },
  { href: '/hub/admin/photos', label: 'Загрузка фото', icon: ImageIcon, section: 'Контент' },
  { href: '/hub/admin/videos', label: 'Видео', icon: Video, section: 'Контент' },
  // 03.09: из раздела AI. Это перечень мест и маршрутов (places и
  // kamchatka_routes) с источником и вектором поиска — контент, не агент.
  { href: '/hub/admin/knowledge', label: 'База знаний', icon: Database, section: 'Контент' },
  // Публикации для внешних площадок: очередь одобрения, черновик с проверкой правил, реестр.
  { href: '/hub/admin/pr-studio', label: 'PR-студия', icon: Newspaper, section: 'Контент' },

  // Аналитика
  { href: '/hub/admin/analytics', label: 'Аналитика', icon: BarChart3, section: 'Аналитика' },
  { href: '/hub/admin/traffic', label: 'Посещаемость', icon: Footprints, section: 'Аналитика' },
  { href: '/hub/admin/seo-geo', label: 'SEO и ИИ-поиск', icon: Search, section: 'Аналитика' },
  // Вкладка PR-студии отдельным пунктом (слово владельца 26.12 «и чтоб она проявилась в админке»).
  { href: '/hub/admin/pr-studio?tab=analytics', label: 'Публикации', icon: Newspaper, section: 'Аналитика' },
  { href: '/hub/admin/routes-analysis', label: 'Анализ маршрутов', icon: LineChart, section: 'Аналитика' },
  // «AI Кузьмич» (/hub/admin/ai-analytics) снят 03.09: та же таблица
  // ai_actions_log, что у «Расходов AI», — теперь вкладка там. Старый адрес
  // редиректится (next.config.js), а не отдаёт 404.
  { href: '/hub/admin/activity', label: 'Активность', icon: Activity, section: 'Аналитика' },
  { href: '/hub/admin/health', label: 'Health-метрики', icon: Activity, section: 'Аналитика' },
  { href: '/hub/admin/operator-sites', label: 'Сайты операторов', icon: ShieldCheck, section: 'Аналитика' },

  // AI
  // 07.11 (владелец: «как смотреть расходы и за что», «наведи порядок в этом
  // разделе»): первыми — деньги. «Расходы AI» открываются на вкладке «Деньги»
  // (сутки против лимита, за что по агентам, по моделям, остаток на счетах).
  { href: '/hub/admin/ai-usage', label: 'Расходы AI', icon: Coins, section: 'AI' },
  // 10.09: владелец искал «Кузьмич AI и чаты» и не нашёл — вкладка внутри
  // «Расходов AI» по названию раздела не угадывается. Отдельный пункт ведёт
  // на ту же страницу с открытой вкладкой: страницы две не заводим.
  { href: '/hub/admin/ai-usage?tab=kuzmich', label: 'Кузьмич и чаты', icon: MessageCircle, section: 'AI' },
  // Кокпит ядра (P3): задачи/события kernel и «Ждут моего решения». Только
  // просмотр — решения по agent-PR принимаются в GitHub, не здесь.
  // 03.09: «AI и автоматизации» (/hub/admin/agents, живость cron-агентов)
  // стала вкладкой кокпита — обе плитки отвечали на один вопрос «жив ли
  // агент». Старый адрес — редирект в next.config.
  { href: '/hub/admin/volcano', label: 'Работа Volcano OS', icon: Gauge, section: 'AI' },
  // 03.09: «Модели эволюции» (/hub/admin/evo/models) стали вкладкой
  // Health-метрик — та же проба провайдеров, другим взглядом. Редирект в next.config.
  // 03.09: «Разведка» (/hub/admin/intelligence) стала вкладкой Brain — обе
  // страницы читали одну agent_memory. Старый адрес — редирект в next.config.
  { href: '/hub/admin/brain', label: 'Память и разведка', icon: Brain, section: 'AI' },
  { href: '/hub/admin/taaft', label: 'Сторонние сервисы', icon: Globe, section: 'AI' },
  // Инструкция Кузьмича: просмотр и тест со своим вариантом (тест — настоящий
  // вызов модели). 07.11: «Оптим. промптов» обещало оптимизацию, которой на
  // странице нет, — подпись говорит, что там.
  { href: '/hub/admin/ai-prompts', label: 'Промпты ИИ', icon: Sparkles, section: 'AI' },

  // Каналы
  { href: '/hub/admin/channels', label: 'Каналы продаж', icon: Share2, section: 'Каналы' },
  { href: '/hub/admin/telegram', label: 'Telegram-бот', icon: MessageCircle, section: 'Каналы' },
  // Регистрирует вебхук бота самим фактом открытия — потому и нужен в меню.
  { href: '/hub/admin/telegram/webhook', label: 'Webhook Telegram', icon: Webhook, section: 'Каналы' },
  { href: '/hub/admin/email', label: 'Email', icon: Mail, section: 'Каналы' },
  { href: '/hub/admin/notifications', label: 'Уведомления', icon: Bell, section: 'Каналы' },
  { href: '/hub/admin/integrations', label: 'Интеграции / OCTO', icon: Plug, section: 'Каналы' },
  // MCP — четвёртый канал. Журнал вызовов копился с миграции 861, а входа в
  // него не было: владелец 17.08 искал запросы в админке и не нашёл.
  { href: '/hub/admin/mcp', label: 'Запросы через MCP', icon: Plug, section: 'Каналы' },
  // A2A — пятый канал (12.10): владелец спросил, кто заходит из ИИ; журнал
  // a2a_requests и эта страница заведены одним PR, чтобы вход был сразу.
  { href: '/hub/admin/a2a', label: 'A2A: кто приходит', icon: Bot, section: 'Каналы' },

  // Безопасность
  { href: '/hub/admin/safety', label: 'Безопасность', icon: AlertTriangle, section: 'Безопасность' },
  { href: '/hub/admin/artem', label: 'Рабочее место МЧС', icon: HardHat, section: 'Безопасность' },

  // Система
  { href: '/hub/admin/users', label: 'Пользователи', icon: Users, section: 'Система' },
  { href: '/hub/admin/support', label: 'Поддержка', icon: LifeBuoy, section: 'Система' },
  { href: '/hub/admin/migrations', label: 'Миграции БД', icon: Database, section: 'Система' },
  { href: '/hub/admin/settings', label: 'Настройки', icon: Settings, section: 'Система' },
];

export default function AdminHubLayout({ children }: { children: ReactNode }) {
  return (
    <HubLayout sidebarItems={SIDEBAR_ITEMS} sidebarTitle="Администрирование" requiredRole="admin" showSensitiveMaskToggle>
      {children}
      <AiAssistant />
    </HubLayout>
  );
}
