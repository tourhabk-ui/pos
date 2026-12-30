'use client';

import { Fragment, useState } from 'react';
import { Fish, Clock, Users, Mountain, ChevronRight, Calendar } from 'lucide-react';
import Link from 'next/link';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';
import { tourPath } from '@/lib/tours/tour-url';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { OFFER_ORDER_NOTE } from '@/lib/tours/offer-order';
import { photoSrc } from '@/lib/images/variant';

interface FishingTour {
  id: number;
  slug: string | null;
  title: string;
  short_description: string | null;
  description: string | null;
  base_price: number;
  duration_hours: number;
  max_participants: number;
  min_participants: number;
  difficulty: string | null;
  photos: string[];
  included: unknown;
  season_start: string | null;
  season_end: string | null;
  operator_name: string;
  /** partners.slug / partners.is_public — страница оператора; закрыта или без адреса — имя текстом (13.10). */
  operator_slug: string | null;
  operator_public: boolean | null;
}

const DURATION_FILTERS = [
  { id: 'all',   label: 'Все туры' },
  { id: 'day',   label: 'День'        },
  { id: 'multi', label: 'Многодневные' },
] as const;

function durationLabel(hours: number): string {
  if (hours <= 12)  return 'Полдня';
  if (hours <= 24)  return '1 день';
  if (hours <= 48)  return '2 дня';
  const days = Math.round(hours / 24);
  return `${days} ${days < 5 ? 'дня' : 'дней'}`;
}

function priceLabel(price: number): string {
  return price.toLocaleString('ru-RU') + ' ₽';
}

const DIFFICULTY_COLORS: Record<string, string> = {
  easy:   'var(--success)',
  medium: 'var(--warning)',
  hard:   'var(--danger)',
};
const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Начинающим', medium: 'Опытным', hard: 'Профессионалам',
};

function TourCard({ tour }: { tour: FishingTour }) {
  const photo = tour.photos?.[0];
  const diff  = tour.difficulty ?? 'easy';

  return (
    <Link href={tourPath(tour)} className="group block">
      <div className="ds-card overflow-hidden hover:shadow-md transition-all duration-200 h-full flex flex-col">
        {/* Фото */}
        <div className="relative h-48 bg-[var(--bg-hover)] overflow-hidden">
          {photo ? (
            <img
              src={photoSrc(photo, 640)}
              alt={tour.title}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              style={{ objectPosition: tourPhotoPosition(photo) }}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <Fish className="w-16 h-16 text-[var(--text-muted)] opacity-30" />
            </div>
          )}
          <div className="absolute top-3 right-3">
            <span
              className="text-[10px] font-semibold px-2 py-1 rounded-full"
              style={{ background: `${DIFFICULTY_COLORS[diff]}22`, color: DIFFICULTY_COLORS[diff] }}
            >
              {DIFFICULTY_LABELS[diff] ?? diff}
            </span>
          </div>
        </div>

        {/* Контент */}
        <div className="p-5 flex flex-col flex-1">
          <h3 className="font-semibold text-[var(--text-primary)] mb-2 leading-snug group-hover:text-[var(--accent)] transition-colors">
            {tour.title}
          </h3>
          {tour.short_description && (
            <p className="text-sm text-[var(--text-secondary)] mb-4 leading-relaxed flex-1">
              {tour.short_description.slice(0, 100)}...
            </p>
          )}

          {/* Мета */}
          <div className="flex items-center gap-4 text-xs text-[var(--text-muted)] mb-4">
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {durationLabel(tour.duration_hours)}
            </span>
            <span className="flex items-center gap-1">
              <Users className="w-3.5 h-3.5" />
              до {tour.max_participants} чел.
            </span>
          </div>

          {/* Цена + кнопка */}
          <div className="flex items-center justify-between mt-auto pt-4 border-t border-[var(--border)]">
            <div>
              <p className="text-xs text-[var(--text-muted)]">от</p>
              <p className="text-xl font-bold text-[var(--text-primary)]">{priceLabel(tour.base_price)}</p>
            </div>
            <span className="ds-btn ds-btn-primary text-sm flex items-center gap-1.5">
              Подробнее
              <ChevronRight className="w-4 h-4" />
            </span>
          </div>
        </div>
      </div>
    </Link>
  );
}

// ── Главный компонент ──────────────────────────────────────────────────────

/** `failed` — база не ответила (§4.0): список «не загрузился», а не «Туры (0)». */
export function FishingPageClient({ tours, failed = false }: { tours: FishingTour[]; failed?: boolean }) {
  const [filter, setFilter] = useState<'all' | 'day' | 'multi'>('all');

  const filtered = tours.filter(t => {
    if (filter === 'day')   return t.duration_hours <= 24;
    if (filter === 'multi') return t.duration_hours > 24;
    return true;
  });

  // Сводка — только из строк туров. Пустой список не даёт «от ∞ ₽» и
  // «до -Infinity человек»: при нуле туров чисел нет вовсе (§4.0).
  const hasTours  = tours.length > 0;
  const minPrice  = hasTours ? Math.min(...tours.map(t => t.base_price)) : null;
  const minDays   = hasTours ? Math.max(1, Math.min(...tours.map(t => Math.round(t.duration_hours / 24)))) : null;
  const maxDays   = hasTours ? Math.max(1, ...tours.map(t => Math.round(t.duration_hours / 24))) : null;
  const minGroup  = hasTours ? Math.min(...tours.map(t => t.min_participants)) : null;
  const maxGroup  = hasTours ? Math.max(...tours.map(t => t.max_participants)) : null;
  // Операторы без дублей, с адресом страницы (13.10): имя — ссылка, если карточка открыта.
  const operators = [...new Map(tours.map(t => [t.operator_name, t])).values()];

  return (
    <div className="ds-page min-h-screen">

      {/* ── Hero ────────────────────────────────────────────────────── */}
      <div className="relative overflow-hidden rounded-lg mb-10"
        style={{ background: 'linear-gradient(135deg, #0a1628 0%, #1a3a5c 50%, #0d2137 100%)' }}>
        <div className="relative px-8 py-14 md:py-20 max-w-3xl">
          <div className="flex items-center gap-2 mb-4">
            <Fish className="w-5 h-5 text-[var(--ocean)]" />
            <span className="text-sm font-medium text-[var(--ocean)] uppercase tracking-wider">
              Камчатская рыбалка
            </span>
          </div>
          {/* H1 совпадает с title страницы: «на реке Камчатка» уже, чем
              запрос «рыбалка на Камчатке» (аудит SEO 29.09, вечер). */}
          <h1 className="font-playfair text-4xl md:text-5xl font-bold text-white mb-4 leading-tight">
            Рыболовные туры на Камчатке
          </h1>
          <p className="text-lg text-[rgba(255,255,255,0.7)] mb-8 leading-relaxed max-w-xl">
            Лосось, кижуч, чавыча, нерка. Туры операторов: что входит
            в стоимость, а что оплачивается отдельно, — в карточке каждого тура.
          </p>
          <div className="flex flex-wrap gap-3">
            <div className="flex items-center gap-2 bg-[rgba(255,255,255,0.1)] rounded-md px-4 py-2">
              <Fish className="w-4 h-4 text-[var(--ocean)]" />
              <span className="text-sm text-white">5 видов лосося</span>
            </div>
            <div className="flex items-center gap-2 bg-[rgba(255,255,255,0.1)] rounded-md px-4 py-2">
              <Calendar className="w-4 h-4 text-[var(--ocean)]" />
              <span className="text-sm text-white">Весь год</span>
            </div>
            {minPrice !== null && (
              <div className="flex items-center gap-2 bg-[rgba(255,255,255,0.1)] rounded-md px-4 py-2">
                <Mountain className="w-4 h-4 text-[var(--ocean)]" />
                <span className="text-sm text-white">от {priceLabel(minPrice)}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Быстрый контакт ─────────────────────────────────────────── */}
      <div className="ds-card p-5 mb-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <p className="font-semibold text-[var(--text-primary)]">Нужна консультация?</p>
          <p className="text-sm text-[var(--text-secondary)]">
            Поможем выбрать тур под ваши даты и уровень подготовки
          </p>
        </div>
        {/* Кнопка «Позвонить» вела на +7 (4152) 26-44-44 — номер без
            источника: его нет ни у одного оператора, ни в контактах
            платформы (сверка SEO 29.09, вечер). Телефон оператора — на
            странице тура и оператора. */}
        <div className="flex items-center gap-3 shrink-0">
          <Link href="/ai-assistant?q=хочу+рыбачить+на+Камчатке"
            className="ds-btn ds-btn-primary flex items-center gap-2 text-sm">
            Спросить Кузьмича
            <ChevronRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {/* ── Фильтры ─────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between mb-6">
        <h2 className="ds-h2">{failed ? 'Туры' : `Туры (${filtered.length})`}</h2>
        <div className="flex gap-2">
          {DURATION_FILTERS.map(f => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                filter === f.id
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Правило порядка — словами на странице (правило 1в, 29.10). */}
      <p className="-mt-3 mb-5 text-xs leading-relaxed text-[var(--text-secondary)]">{OFFER_ORDER_NOTE.ru}</p>

      {/* ── Карточки туров ──────────────────────────────────────────── */}
      {failed ? (
        <p role="status" className="text-sm text-[var(--warning)] mb-12">
          Список туров сейчас не загрузился. Это не значит, что туров нет — обновите страницу чуть позже.
        </p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)] mb-12">
          {hasTours ? 'Под этот фильтр туров нет.' : 'Открытых рыболовных туров на витрине сейчас нет.'}
        </p>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 mb-12">
          {filtered.map(t => <TourCard key={t.id} tour={t} />)}
        </div>
      )}

      {/* ── Почему мы ───────────────────────────────────────────────── */}
      <div className="ds-card p-8 mb-8">
        {/* «10+ лет опыта» и «Всё включено: трансфер, снаряжение…» не имели
            источника, а второе спорило с данными: у туров «Камчатской
            рыбалки» трансфер до базы — отдельно, от 7 000 ₽, снасти сверх
            комплекта — в аренду (миграция 1106, not_included). Страница
            открыта для индекса — обещание ушло бы в выдачу. */}
        <h2 className="ds-h2 mb-6">Что важно знать</h2>
        <div className="grid md:grid-cols-2 gap-6">
          {[
            { title: 'Весь сезон', body: 'Зимняя рыбалка со льда — с ноября. Летний лосось — с июня по октябрь.' },
            { title: 'Состав — в карточке тура', body: 'Что входит в цену, а что оплачивается отдельно, оператор указывает в каждом туре.' },
          ].map(({ title, body }) => (
            <div key={title}>
              <div className="w-8 h-1 bg-[var(--accent)] rounded mb-3" />
              <p className="font-semibold text-[var(--text-primary)] mb-2">{title}</p>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{body}</p>
            </div>
          ))}
        </div>
      </div>

      {/* ── SEO-текст ───────────────────────────────────────────────── */}
      <div className="prose prose-sm max-w-none text-[var(--text-secondary)] leading-relaxed">
        <p>
          Рыбалка на Камчатке — это уникальный опыт, недоступный больше нигде в России.
          Река Камчатка является одной из крупнейших нерестовых рек в мире: здесь нерестятся
          все пять видов тихоокеанского лосося — чавыча, нерка, кета, горбуша и кижуч.
        </p>
        {/* Абзац раньше называл год основания партнёра, «моторные лодки» и
            «группы до {дни × 4} человек» — без источника. Теперь только то,
            что есть в строках туров. */}
        {hasTours && (
          <p className="mt-3">
            Туры проводят: {operators.map((o, i) => (
              <Fragment key={o.operator_name}>{i > 0 ? ', ' : ''}<OperatorNameLink name={o.operator_name} slug={o.operator_slug} isPublic={o.operator_public} /></Fragment>
            ))}. Продолжительность — от {minDays} до {maxDays} дн.,
            группы от {minGroup} до {maxGroup} человек. Зимой рыбачат со льда.
          </p>
        )}
      </div>

    </div>
  );
}
