'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Compass, Calendar, TrendingUp, Award, MapPin,
  Sun, Cloud, CloudRain, CloudSnow, Wind, Droplets, Eye,
  ChevronRight, RefreshCw, Target, Star,
  Route, BedDouble, Mountain, ShoppingCart, Heart, Mail,
  MessageSquare, Bell, LifeBuoy, User, ShieldCheck, type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { Weather } from '@/types';
import RecommendationCard, { RecommendationCardSkeleton } from '@/components/tourist/RecommendationCard';
import type { RecommendedTour } from '@/lib/search';

interface TouristStats {
  overview: Record<string, unknown>;
  profile_summary: {
    loyalty_tier: string;
    loyalty_points: number;
    total_trips: number;
    total_spent: number;
    average_rating: number;
    member_since: string;
  };
  trips_timeline: Array<{ month: string; trips_count: number; total_spent: number }>;
  category_stats: Array<{ trip_type: string; count: number; avg_spent: number }>;
  recent_reviews: Array<{ id: string; tour_name: string; rating: number; comment: string; created_at: string }>;
  upcoming_trips: Array<{ id: string; title: string; status: string; start_date: string }>;
}

interface ActiveTrip {
  id: string;
  title: string;
  arrivalDate: string | null;
  departureDate: string | null;
  progress: { day: number | null; total: number | null; phase: 'before' | 'during' | 'after' | 'unknown' };
}

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function tripDates(a: string | null, d: string | null): string | null {
  if (!a || !d) return null;
  const s = new Date(`${a}T00:00:00`), e = new Date(`${d}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  return s.getMonth() === e.getMonth()
    ? `${s.getDate()}–${e.getDate()} ${MONTHS_GEN[e.getMonth()]}`
    : `${s.getDate()} ${MONTHS_GEN[s.getMonth()]} – ${e.getDate()} ${MONTHS_GEN[e.getMonth()]}`;
}

interface MyBooking {
  id: string;
  date: string;
  participants: number;
  totalPrice: number;
  status: string;
  tour: { id: string; name: string; difficulty: string; duration: number; images: string[] };
}

function fmtRub(v: number) {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M ₽`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(0)}K ₽`;
  return `${new Intl.NumberFormat('ru-RU').format(v)} ₽`;
}

// До старта оплат (lib/payments/launch, апрель 2027) Ведар — информационный портал, оплат нет: денежная сумма
// «Потрачено» у туриста не растёт никогда. Вместо неё — дата регистрации.
function fmtSince(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', { month: 'short', year: 'numeric' }).format(d);
}

const TIER_LABELS: Record<string, string> = {
  bronze: 'Бронза', silver: 'Серебро', gold: 'Золото', platinum: 'Платина',
};

// Быстрая навигация по разделам прямо на «Обзоре»: на телефоне боковое меню
// спрятано под бургер, а отсюда любой раздел в один тап. Сгруппировано по смыслу.
interface SectionLink { href: string; label: string; icon: LucideIcon }
const SECTION_GROUPS: Array<{ title: string; items: SectionLink[] }> = [
  {
    title: 'Поездки',
    items: [
      { href: '/hub/tourist/trips',        label: 'Маршруты',     icon: Route },
      { href: '/hub/tourist/bookings',     label: 'Заявки',       icon: Calendar },
      { href: '/hub/tourist/stays',        label: 'Проживания',   icon: BedDouble },
      { href: '/hub/tourist/safety',       label: 'Контр. срок',  icon: ShieldCheck },
      { href: '/hub/tourist/my-kamchatka', label: 'Моя Камчатка', icon: Mountain },
    ],
  },
  {
    title: 'Покупки',
    items: [
      { href: '/catalog',            label: 'Найти тур',  icon: Star },
      { href: '/hub/tourist/cart',       label: 'Корзина',    icon: ShoppingCart },
      { href: '/hub/tourist/wishlist',   label: 'Избранное',  icon: Heart },
    ],
  },
  {
    title: 'Бонусы и общение',
    items: [
      { href: '/hub/tourist/loyalty',    label: 'Эко и бонусы', icon: Award },
      { href: '/hub/tourist/messages',   label: 'Сообщения',  icon: Mail },
      { href: '/hub/tourist/reviews',    label: 'Отзывы',     icon: MessageSquare },
    ],
  },
  {
    title: 'Аккаунт',
    items: [
      { href: '/hub/tourist/notifications', label: 'Уведомления', icon: Bell },
      { href: '/hub/tourist/support',       label: 'Поддержка',   icon: LifeBuoy },
      { href: '/hub/tourist/profile',       label: 'Профиль',     icon: User },
    ],
  },
];

function SectionTile({ href, label, icon: Icon }: SectionLink) {
  return (
    <Link
      href={href}
      className="group flex flex-col items-center justify-center gap-2.5 p-3 min-h-[96px] bg-[var(--bg-card)] border border-[var(--border)] rounded-lg transition-all duration-200 hover:border-[var(--accent)]/50 hover:shadow-md hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
    >
      {/* Тёплый чип под иконкой: холодная вода (--ocean) в покое, лава (--accent) на наведении */}
      <span className="flex items-center justify-center w-11 h-11 rounded-full bg-[var(--ocean)]/10 group-hover:bg-[var(--accent)]/12 transition-colors">
        <Icon className="w-[22px] h-[22px] text-[var(--ocean)] group-hover:text-[var(--accent)] transition-colors" strokeWidth={1.75} />
      </span>
      <span className="text-xs font-medium text-[var(--text-primary)] text-center leading-tight">{label}</span>
    </Link>
  );
}

function SectionsNav() {
  return (
    <div className="space-y-6">
      {SECTION_GROUPS.map((group) => (
        <div key={group.title}>
          {/* Editorial-заголовок группы: лавовая засечка + spaced-caps */}
          <p className="ds-label mb-3 flex items-center gap-2">
            <span className="w-4 h-px bg-[var(--accent)]/70" aria-hidden />
            {group.title}
          </p>
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {group.items.map((item) => (
              <SectionTile key={item.href} {...item} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Ожидает', cls: 'bg-[var(--warning)]/10 text-[var(--warning)]' },
  confirmed: { label: 'Подтверждён', cls: 'bg-[var(--success)]/10 text-[var(--success)]' },
  completed: { label: 'Завершён', cls: 'bg-[var(--text-muted)]/10 text-[var(--text-muted)]' },
  cancelled: { label: 'Отменён', cls: 'bg-[var(--danger)]/10 text-[var(--danger)]' },
};

function WeatherIcon({ condition, className }: { condition: string; className?: string }) {
  const c = className ?? 'w-5 h-5';
  const map: Record<string, React.ReactNode> = {
    clear: <Sun className={c} />, mostly_clear: <Sun className={c} />,
    partly_cloudy: <Cloud className={c} />, overcast: <Cloud className={c} />,
    rain: <CloudRain className={c} />, snow: <CloudSnow className={c} />,
  };
  return <>{map[condition] ?? <Cloud className={c} />}</>;
}

export default function TouristDashboardClient() {
  const [stats, setStats] = useState<TouristStats | null>(null);
  const [bookings, setBookings] = useState<MyBooking[]>([]);
  const [weather, setWeather] = useState<Weather | null>(null);
  const [recommendations, setRecommendations] = useState<RecommendedTour[]>([]);
  // Отказ API и пустой ответ — разные состояния (§4.0): 500 на /api/bookings/my
  // полтора месяца рисовался как «Бронирований пока нет» (#1770), а 500
  // рекомендаций — как «появятся после первого бронирования» (#1772).
  const [bookingsFailed, setBookingsFailed] = useState(false);
  const [recsFailed, setRecsFailed] = useState(false);
  // Погода не пришла — это состояние, а не пустое место (#1774): раньше API
  // подсовывал выдуманные 15 °C, и карточка выглядела заполненной.
  const [weatherFailed, setWeatherFailed] = useState(false);
  // Сводка тоже: до 26.09 отказ /api/tourist/stats просто УБИРАЛ блок
  // «Обзора» — четыре карточки исчезали молча, и экран выглядел так, будто у
  // человека ничего нет. Рядом, на «Моей Камчатке», это уже сделано честно:
  // значения рисуются как «—», пока не удалось посчитать (§4.0).
  const [statsFailed, setStatsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [recsLoading, setRecsLoading] = useState(true);
  // Активная поездка — ТОТ ЖЕ источник, что у главной (auth-scoped
  // /api/trips/active + tripProgress). Турист видел трип-режим на главной,
  // заходил в кабинет — а «Обзора» поездки там не было. Один источник, две
  // поверхности; честный гейт фаз (during/before), unknown/after не рисуем.
  const [trip, setTrip] = useState<ActiveTrip | null>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    const [statsRes, bookingsRes, weatherRes] = await Promise.allSettled([
      fetch('/api/tourist/stats'),
      fetch('/api/bookings/my'),
      fetch('/api/weather?lat=53.0375&lng=158.6556&location=Петропавловск-Камчатский'),
    ]);

    if (statsRes.status === 'rejected') setStatsFailed(true);
    if (statsRes.status === 'fulfilled') {
      // Не-JSON (502 прокси) прежде бросал здесь, и setLoading(false) не
      // наступал никогда — «Обзор» крутил спиннер вечно.
      const d = await statsRes.value.json().catch(() => null);
      if (d?.success) { setStats(d.data); setStatsFailed(false); }
      else {
        setStatsFailed(true);
        console.error('[tourist-dashboard] сводка не получена', statsRes.value.status);
      }
    }
    if (bookingsRes.status === 'fulfilled') {
      const d = await bookingsRes.value.json().catch(() => null);
      if (d?.success) {
        setBookings(d.data?.bookings?.slice(0, 5) ?? []);
        setBookingsFailed(false);
      } else {
        setBookingsFailed(true);
      }
    } else {
      setBookingsFailed(true);
    }
    if (weatherRes.status === 'fulfilled') {
      try {
        const d = await weatherRes.value.json();
        if (d.success) { setWeather(d.data); setWeatherFailed(false); }
        else setWeatherFailed(true);
      } catch {
        setWeatherFailed(true);
      }
    } else {
      setWeatherFailed(true);
    }
    setLoading(false);
  }, []);

  const fetchRecs = useCallback(async () => {
    setRecsLoading(true);
    try {
      const res = await fetch('/api/tourist/recommendations?limit=6');
      const d = await res.json();
      if (d.success) {
        setRecommendations(d.data);
        setRecsFailed(false);
      } else {
        setRecsFailed(true);
      }
    } catch {
      setRecsFailed(true);
    }
    setRecsLoading(false);
  }, []);

  useEffect(() => { fetchAll(); fetchRecs(); }, [fetchAll, fetchRecs]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/trips/active', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { data?: ActiveTrip | null } | null) => {
        const d = j?.data;
        if (cancelled || !d || !d.progress) return;
        if (d.progress.phase === 'during' || d.progress.phase === 'before') setTrip(d);
      })
      .catch(() => { /* нет активной поездки — блока просто нет */ });
    return () => { cancelled = true; };
  }, []);

  const ps = stats?.profile_summary;

  // Не смогли посчитать — говорим это прочерком, а не исчезновением блока:
  // пропавшие карточки читаются как «поездок ноль», то есть третий исход
  // выдаётся за второй (§4.0).
  const kpis = ps ? [
    { label: 'Поездок', value: String(ps.total_trips), icon: MapPin },
    { label: 'С нами с', value: fmtSince(ps.member_since), icon: TrendingUp },
    { label: 'Эко', value: new Intl.NumberFormat('ru-RU').format(ps.loyalty_points), icon: Award },
    { label: 'Уровень', value: TIER_LABELS[ps.loyalty_tier] || ps.loyalty_tier || 'Новичок', icon: Compass },
  ] : statsFailed ? [
    { label: 'Поездок', value: '—', icon: MapPin },
    { label: 'С нами с', value: '—', icon: TrendingUp },
    { label: 'Эко', value: '—', icon: Award },
    { label: 'Уровень', value: '—', icon: Compass },
  ] : [];

  if (loading) {
    // Показываем шапку и навигацию сразу — по разделам можно уйти, не дожидаясь
    // загрузки статистики (данные догружаются ниже под спиннером).
    return (
      <div className="max-w-5xl lg:max-w-6xl mx-auto px-4 py-6 lg:py-8 space-y-6">
        <div>
          <h1 className="font-playfair text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">Обзор</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">Ваш личный кабинет туриста</p>
        </div>
        <SectionsNav />
        <div className="flex items-center justify-center py-16">
          <div className="inline-block w-8 h-8 border-2 border-[var(--border)] border-t-[var(--accent)] rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl lg:max-w-6xl mx-auto px-4 py-6 lg:py-8 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-playfair text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            Обзор
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">Ваш личный кабинет туриста</p>
        </div>
        <div className="flex items-center gap-3">
          {weather && (
            <div className="flex items-center gap-2 px-3 py-2 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg">
              <WeatherIcon condition={weather.condition} className="w-5 h-5 text-[var(--accent)]" />
              <span className="text-sm font-semibold text-[var(--text-primary)]">{weather.temperature}°C</span>
              <span className="ds-label hidden sm:inline">{weather.location}</span>
            </div>
          )}
          <button
            onClick={fetchAll}
            className="ds-btn flex items-center gap-1.5 px-3 py-2 text-sm"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Обновить
          </button>
        </div>
      </div>

      {/* Активная поездка — та же, что в герое главной. Only during/before:
          «День N из M» из tripProgress с null-guard, unknown/after не рисуем. */}
      {trip && (
        <Link
          href="/hub/tourist/trips"
          className="block bg-[var(--bg-card)] border border-[var(--border)] border-l-4 border-l-[var(--accent)] rounded-lg px-5 py-4 hover:bg-[var(--bg-hover)] transition-colors"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="ds-label text-[var(--accent)] mb-1">
                {trip.progress.phase === 'during' ? 'Вы в поездке' : 'Скоро в путь'}
                {tripDates(trip.arrivalDate, trip.departureDate) && ` · ${tripDates(trip.arrivalDate, trip.departureDate)}`}
              </p>
              <p className="font-playfair text-lg font-bold text-[var(--text-primary)] truncate">{trip.title}</p>
              {trip.progress.phase === 'during' && trip.progress.day != null && trip.progress.total != null && (
                <p className="text-sm text-[var(--text-secondary)] mt-0.5">День {trip.progress.day} из {trip.progress.total}</p>
              )}
              {trip.progress.phase === 'before' && trip.progress.total != null && (
                <p className="text-sm text-[var(--text-secondary)] mt-0.5">{trip.progress.total} дн. маршрута впереди</p>
              )}
            </div>
            <ChevronRight className="w-5 h-5 text-[var(--text-muted)] shrink-0" />
          </div>
        </Link>
      )}

      {/* Быстрая навигация по разделам */}
      <SectionsNav />

      {/* KPIs */}
      {statsFailed && (
        <p className="text-sm text-[var(--text-muted)]">
          Сводку посчитать не удалось — это не значит, что поездок нет. Обновите страницу позже.
        </p>
      )}
      {kpis.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {kpis.map(kpi => {
            const Icon = kpi.icon;
            return (
              <div key={kpi.label} className="bg-[var(--bg-card)] border border-[var(--border)] border-l-4 border-l-[var(--accent)] rounded-lg px-5 py-4">
                <div className="flex items-center gap-2 mb-2">
                  <Icon className="w-4 h-4 text-[var(--accent)]" />
                  <p className="ds-label">{kpi.label}</p>
                </div>
                <span className="text-2xl font-bold text-[var(--text-primary)] font-playfair leading-none">{kpi.value}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Weather details */}
      {!weather && weatherFailed && (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-5">
          <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-1">Погода на Камчатке</h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Сейчас нет данных: ни один метеопровайдер не ответил. Перед выходом проверьте прогноз другим способом.
          </p>
        </div>
      )}
      {weather && (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">Погода на Камчатке</h2>
            <span className={`ds-label px-2.5 py-1 rounded-lg ${
              weather.safetyLevel === 'excellent' || weather.safetyLevel === 'good'
                ? 'bg-[var(--success)]/10 text-[var(--success)]'
                : weather.safetyLevel === 'moderate' || weather.safetyLevel === 'difficult'
                  ? 'bg-[var(--warning)]/10 text-[var(--warning)]'
                  : 'bg-[var(--danger)]/10 text-[var(--danger)]'
            }`}>
              {/* 'moderate' (обычный дождь/снег) прежде проваливался в «Опасно»:
                  красный — только для тревоги. */}
              {weather.safetyLevel === 'excellent' ? 'Отлично' : weather.safetyLevel === 'good' ? 'Хорошо' : weather.safetyLevel === 'moderate' ? 'Умеренно' : weather.safetyLevel === 'difficult' ? 'Сложно' : 'Опасно'}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
            <div>
              <WeatherIcon condition={weather.condition} className="w-8 h-8 text-[var(--accent)] mx-auto mb-2" />
              <p className="text-3xl font-bold text-[var(--text-primary)] font-playfair">{weather.temperature}°C</p>
              <p className="ds-label mt-1">Температура</p>
            </div>
            <div>
              <Wind className="w-6 h-6 text-[var(--text-secondary)] mx-auto mb-2" />
              <p className="text-xl font-semibold text-[var(--text-primary)]">{weather.windSpeed}</p>
              <p className="ds-label mt-1">Ветер, км/ч</p>
            </div>
            <div>
              <Droplets className="w-6 h-6 text-[var(--text-secondary)] mx-auto mb-2" />
              <p className="text-xl font-semibold text-[var(--text-primary)]">{weather.humidity != null ? `${weather.humidity}%` : '—'}</p>
              <p className="ds-label mt-1">Влажность</p>
            </div>
            <div>
              <Eye className="w-6 h-6 text-[var(--text-secondary)] mx-auto mb-2" />
              <p className="text-xl font-semibold text-[var(--text-primary)]">{weather.visibility != null ? weather.visibility : '—'}</p>
              <p className="ds-label mt-1">Видимость, км</p>
            </div>
          </div>
          {weather.recommendations && weather.recommendations.length > 0 && (
            <div className="mt-4 pt-4 border-t border-[var(--border)]">
              {weather.recommendations.slice(0, 2).map((rec) => (
                <p key={rec} className="text-sm text-[var(--text-secondary)] leading-relaxed">{rec}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* My bookings */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">Мои заявки</h2>
          <Link href="/hub/tourist/bookings" className="flex items-center gap-1 text-sm text-[var(--accent)] hover:underline font-medium">
            Все <ChevronRight className="w-4 h-4" />
          </Link>
        </div>
        {bookingsFailed ? (
          <div className="px-5 py-12 text-center">
            <Calendar className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-3" />
            <p className="text-sm text-[var(--danger)] mb-2">Не удалось загрузить заявки</p>
            <button type="button" onClick={() => { fetchAll(); }} className="text-sm text-[var(--accent)] hover:underline font-medium">
              Попробовать снова
            </button>
          </div>
        ) : bookings.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Calendar className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-3" />
            <p className="text-sm text-[var(--text-muted)] mb-2">Заявок пока нет</p>
            <Link href="/catalog" className="text-sm text-[var(--accent)] hover:underline font-medium">
              Найти тур
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {bookings.map(b => {
              const st = STATUS_LABELS[b.status] ?? STATUS_LABELS.pending;
              return (
                <Link key={b.id} href="/hub/tourist/bookings" className="flex items-center gap-4 px-5 py-3.5 hover:bg-[var(--bg-hover)] transition-colors">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">{b.tour.name}</p>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      {new Date(b.date).toLocaleDateString('ru-RU')} · {b.participants} чел.
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 text-xs font-medium rounded-lg ${st.cls}`}>{st.label}</span>
                  <span className="text-sm font-semibold text-[var(--text-primary)]">{fmtRub(b.totalPrice)}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {/* Upcoming trips */}
      {stats?.upcoming_trips && stats.upcoming_trips.length > 0 && (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--border)]">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">Ближайшие поездки</h2>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {stats.upcoming_trips.filter(trip => trip.start_date).map(trip => (
              <div key={trip.id} className="flex items-center gap-3 px-5 py-3.5">
                <MapPin className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <span className="text-sm text-[var(--text-primary)] flex-1 truncate">{trip.title}</span>
                <span className="ds-label">
                  {new Date(trip.start_date).toLocaleDateString('ru-RU')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recommendations */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Target className="w-5 h-5 text-[var(--accent)]" />
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">Рекомендуем вам</h2>
          </div>
          <Link href="/catalog" className="text-sm text-[var(--accent)] hover:underline font-medium">
            Все туры →
          </Link>
        </div>
        {recsLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <RecommendationCardSkeleton key={i} />
            ))}
          </div>
        ) : recommendations.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {recommendations.slice(0, 3).map(tour => (
              <RecommendationCard key={tour.id} tour={tour} />
            ))}
          </div>
        ) : recsFailed ? (
          <p className="text-sm text-[var(--danger)] py-8 text-center">Не удалось загрузить рекомендации</p>
        ) : (
          <p className="text-sm text-[var(--text-muted)] py-8 text-center">Рекомендации появятся после первой заявки</p>
        )}
      </div>

      {/* Recent reviews */}
      {stats?.recent_reviews && stats.recent_reviews.length > 0 && (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">Мои отзывы</h2>
            <Link href="/hub/tourist/reviews" className="flex items-center gap-1 text-sm text-[var(--accent)] hover:underline font-medium">
              Все <ChevronRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {stats.recent_reviews.slice(0, 3).map(review => (
              <div key={review.id} className="px-5 py-3.5">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-medium text-[var(--text-primary)]">{review.tour_name}</span>
                  <span className="flex gap-0.5 text-[var(--warning)]">
                    {Array.from({ length: review.rating }).map((_, i) => (
                      <Star key={i} size={12} fill="currentColor" strokeWidth={0} />
                    ))}
                  </span>
                </div>
                {review.comment && (
                  <p className="text-xs text-[var(--text-muted)] truncate">{review.comment}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
