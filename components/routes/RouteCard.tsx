'use client';

import Link from 'next/link';
import { catalogHref } from '@/lib/routes/url-slug';
import { useWishlist, wishlistLabel, WISHLIST_LOCAL_ONLY_HINT } from '@/hooks/use-wishlist';
import type { RouteTourPrice } from '@/lib/routes/route-tour-price';
import RouteTourPriceLine from './RouteTourPriceLine';
import type { PhotoCredit } from '@/lib/media/author-credit';
import { Heart, Flame, Thermometer, Anchor, Mountain, Leaf, Fish, Snowflake, Plane, Car, Wind, Footprints, PawPrint, MapPin, Waves, Droplets, Landmark, TreePine, Globe } from 'lucide-react';

export interface RouteItem {
  id: string;
  kind?: 'place' | 'tour' | 'route';
  /** ЧПУ карточки (lib/routes/url-slug); нет — ссылка по id. */
  urlSlug?: string | null;
  /** Готовый адрес карточки, если вызывающий знает его лучше (страница категории). */
  href?: string;
  imageUrl?: string;
  /** Подпись автора обложки — снимка тура (21.11); имя и ссылка. */
  photoCredit?: PhotoCredit | null;
  /** alt обложки — название места на снимке. */
  photoAlt?: string | null;
  hasRealImage?: boolean;
  category: string;
  locationType?: string | null;
  activityType?: string | null;
  title: string;
  description: string;
  lat: number | null;
  lng: number | null;
  sourceUrl?: string | null;
  sourceName?: string | null;
  /**
   * Цена маршрута — самая низкая цена его тура за человека (слово владельца
   * 18.11 «1», lib/routes/route-tour-price); нет — цены нет.
   */
  tourPrice?: RouteTourPrice | null;
  /**
   * Сколько туров витрины идут к месту — тем же отбором, что блок «Туры к
   * этому месту» на странице места (слово владельца 20.11). 0 или null —
   * плитка о турах молчит.
   */
  placeTours?: number | null;
  /** Число активных туров операторов (строго без Tripster) к месту или маршруту. */
  tourCount?: number | null;
  /** Минимальная цена активного тура оператора (₽) без округления; null — цены нет. */
  minTourPrice?: number | null;
  difficulty: string | null;
  durationDays: number | null;
  /** Цифры маршрута (kamchatka_routes); нет — не записано (22.11). */
  distanceKm?: number | null;
  distanceNote?: string | null;
  elevationGainM?: number | null;
  durationHours?: number | null;
  /**
   * Карточка страницы вида (без `kind`) — о маршруте: вместо слова «Место» —
   * сложность, длина, набор и время, той же строкой, что в каталоге (01.01).
   */
  pathFigures?: boolean;
  bestMonths?: number[] | null;
  offerCount?: number;
  topOperatorName?: string;
  /** Живой статус точки (location_real_time_status); null/undefined — данных нет */
  isOpen?: boolean | null;
  /** «Маршруты парка закрыты» словами (#4807); null/undefined — закрытия не знаем */
  parkClosure?: string | null;
  /** Зона/район места в базе (avachinsky, northern, western, eastern, krai_koryak, kuril_north, commander). */
  zone?: string | null;
  onRoute?: boolean | null;
  accessInfo?: string | null;
}

const CATEGORY_META: Record<string, { label: string; icon: React.ElementType; accent: string }> = {
  vulkani:              { label: 'Вулканы',             icon: Flame,       accent: 'var(--accent)' },
  termalnye_istochniki: { label: 'Термальные',          icon: Thermometer, accent: 'var(--ocean)' },
  morskie_progulki:     { label: 'Море',                icon: Anchor,      accent: 'var(--ocean)' },
  mountains:            { label: 'Горы',                icon: Mountain,    accent: 'var(--text-secondary)' },
  eco:                  { label: 'Эко',                 icon: Leaf,        accent: 'var(--success)' },
  rybalka:              { label: 'Рыбалка',             icon: Fish,        accent: 'var(--ocean)' },
  snegohod:             { label: 'Снегоходы',           icon: Snowflake,   accent: 'var(--ocean)' },
  vertoletnye_tury:     { label: 'Вертолёт',            icon: Plane,       accent: 'var(--accent)' },
  dzhip:                { label: 'Джип',                icon: Car,         accent: 'var(--text-secondary)' },
  trekking:             { label: 'Треккинг',            icon: Footprints,  accent: 'var(--success)' },
  geyzery:              { label: 'Гейзеры',             icon: Wind,        accent: 'var(--accent)' },
  rivers:               { label: 'Реки',                icon: Waves,       accent: 'var(--ocean)' },
  lakes:                { label: 'Озёра',               icon: Droplets,    accent: 'var(--ocean)' },
  medvedi:              { label: 'Медведи',             icon: PawPrint,    accent: 'var(--warning)' },
  historical:           { label: 'История',             icon: Landmark,    accent: 'var(--text-secondary)' },
  monument:             { label: 'Памятник',            icon: Landmark,    accent: 'var(--text-secondary)' },
  nature_reserve:       { label: 'Заповедник',          icon: TreePine,    accent: 'var(--success)' },
  'дикая_природа':      { label: 'Дикая природа',       icon: PawPrint,    accent: 'var(--success)' },
  geo:                  { label: 'Геология',            icon: Globe,       accent: 'var(--ocean)' },
};

function pluralTours(n: number) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return 'туров';
  if (mod10 === 1) return 'тур';
  if (mod10 >= 2 && mod10 <= 4) return 'тура';
  return 'туров';
}

import PlaceCard from './PlaceCard';
import RoutePathCard, { RouteCardFacts } from './RoutePathCard';
import TourCard from './TourCard';

export default function RouteCard({ route, eager = false, compactNoPhoto = false }: { route: RouteItem; eager?: boolean; compactNoPhoto?: boolean }) {
  if (route.kind === 'place') return <PlaceCard route={route} eager={eager} />;
  if (route.kind === 'route') return <RoutePathCard route={route} eager={eager} compactNoPhoto={compactNoPhoto} />;
  if (route.kind === 'tour')  return <TourCard route={route} />;
  // fallback
  return <LegacyCard route={route} />;
}

function LegacyCard({ route }: { route: RouteItem }) {
  const meta = CATEGORY_META[route.category] ?? { label: route.category, icon: MapPin, accent: 'var(--accent)' };
  const Icon = meta.icon;
  // Своей цены у маршрута нет (17.11): прежде здесь стояло «от N ₽» из
  // payload.price_from — числа, скачанного со статьи-источника, без тура за
  // ним (§0, §24). Цена маршрута — из его туров (18.11 «1»), строкой ниже.
  const hasOffers = (route.offerCount ?? 0) > 0;
  const isTourOrRoute = route.kind === 'tour' || route.kind === 'route';

  const currentMonth = new Date().getMonth() + 1;
  const isInSeason = route.bestMonths?.includes(currentMonth) ?? false;



  // Избранное — общий хук: тело запроса, вход гостя и текст ошибки
  // живут в одном месте (диалекты карточек ломали кнопку до 09.08).
  const fav = useWishlist('route', route.id);
  return (
    <article className="group rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--bg-hover)] text-[var(--text-primary)]">
          <Icon className="w-3 h-3" style={{ color: meta.accent }} />
          {meta.label}
        </span>
        <div className="flex items-center gap-2">
          {isInSeason && (
            <span className="w-2 h-2 rounded-full bg-[var(--success)]" title="Сейчас сезон" />
          )}
          <button
            type="button"
            onClick={fav.toggle}
            aria-label={wishlistLabel(fav)}
            title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
            className="w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200"
            style={{
              background: fav.on ? 'var(--accent)' : 'var(--bg-hover)',
              opacity: fav.busy ? 0.5 : 1,
            }}
          >
            <Heart
              className="w-3.5 h-3.5 transition-all"
              style={{
                color: fav.on ? 'var(--bg-card)' : 'var(--text-secondary)',
                fill: fav.on ? 'var(--bg-card)' : 'none',
              }}
            />
          </button>
        </div>
      </div>

      <Link href={route.href ?? catalogHref(route, '/routes')} className="block space-y-1">
        <h2
          className="font-semibold text-[var(--text-primary)] leading-snug line-clamp-2 group-hover:text-[var(--accent)] transition-colors"
          style={{ fontFamily: 'var(--font-playfair)', fontSize: '1rem' }}
        >
          {route.title}
        </h2>

        {/* Начало описания — как у карточки маршрута (RoutePathCard). До
            14.10 здесь было одно имя, и зонный срез из трёх карточек
            оставался для человека и поисковика списком названий. */}
        {route.description && (
          <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
            {route.description}
          </p>
        )}

        <RouteTourPriceLine price={route.tourPrice} />

        <div className="flex items-center justify-between">
          {route.pathFigures ? (
            <RouteCardFacts route={route} />
          ) : isTourOrRoute ? (
            <span className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
              {route.durationDays != null && <>{route.durationDays} {route.durationDays === 1 ? 'день' : route.durationDays < 5 ? 'дня' : 'дней'}</>}
              {route.durationDays != null && route.difficulty && <span className="mx-1">·</span>}
              {route.difficulty && <>{route.difficulty === 'easy' ? 'Легко' : route.difficulty === 'medium' ? 'Средне' : 'Сложно'}</>}
            </span>
          ) : hasOffers ? (
            <span className="text-xs text-[var(--success)] font-medium">
              {route.offerCount} {pluralTours(route.offerCount ?? 0)}
            </span>
          ) : (
            <span className="text-xs text-[var(--text-muted)]">
              {route.topOperatorName ?? 'Место'}
            </span>
          )}
          {route.lat != null && !route.pathFigures && (
            <MapPin className="w-3 h-3 text-[var(--text-muted)]" />
          )}
        </div>
      </Link>
    </article>
  );
}
