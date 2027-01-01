'use client';

import { routeSlugPath } from '@/lib/routes/url-slug';
import { collectionHeading } from '@/lib/seo/h1-templates';
import Link from 'next/link';
import { MapPin, Route, Eye, ArrowLeft, Share2, Copy } from 'lucide-react';
import { useState } from 'react';
import { locationTypeLabel } from '@/lib/places/location-types';
import { pageContainer } from '@/lib/layout/page-width';
import { photoSrc } from '@/lib/images/variant';

interface Place {
  id: string;
  slug?: string | null;
  name: string;
  location_type: string;
  lat: number;
  lng: number;
  description: string;
  image_url: string | null;
}

interface RouteItem {
  id: string;
  slug?: string | null;
  title: string;
  difficulty: string | null;
  distance_km: number | null;
  duration_hours: number | null;
  activity_type: string | null;
  description: string | null;
}

interface Collection {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  cover_image: string | null;
  tags: string[];
  view_count: number;
  places: Place[];
  routes: RouteItem[];
}

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Лёгкий',
  moderate: 'Средний',
  hard: 'Сложный',
  extreme: 'Экстрим',
};

function PlaceCard({ place }: { place: Place }) {
  return (
    <Link href={`/places/${place.slug ?? place.id}`} className="ds-card group block hover:shadow-md transition-all duration-200">
      {place.image_url ? (
        <img src={photoSrc(place.image_url, 640)} alt={place.name} className="w-full h-40 object-cover rounded-t-lg" />
      ) : (
        <div className="w-full h-40 rounded-t-lg bg-[var(--bg-hover)] flex items-center justify-center">
          <MapPin className="w-8 h-8 text-[var(--text-muted)]" />
        </div>
      )}
      <div className="p-4">
        <p className="text-xs text-[var(--accent)] font-semibold uppercase tracking-wide mb-1">
          {locationTypeLabel(place.location_type)}
        </p>
        <h3 className="font-playfair font-bold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors">
          {place.name}
        </h3>
        {place.description && (
          <p className="text-sm text-[var(--text-secondary)] mt-1 line-clamp-2">{place.description}</p>
        )}
      </div>
    </Link>
  );
}

function RouteCard({ route }: { route: RouteItem }) {
  return (
    <Link href={routeSlugPath(route.slug ?? route.id)} className="ds-card group block hover:shadow-md transition-all duration-200 p-4">
      <div className="flex items-start justify-between gap-2 mb-2">
        <h3 className="font-playfair font-bold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors">
          {route.title}
        </h3>
        {route.difficulty && (
          <span className="ds-badge text-xs shrink-0">{DIFFICULTY_LABELS[route.difficulty] ?? route.difficulty}</span>
        )}
      </div>
      <div className="flex gap-4 text-sm text-[var(--text-secondary)]">
        {route.distance_km && <span>{route.distance_km} км</span>}
        {route.duration_hours && <span>{route.duration_hours} ч</span>}
        {route.activity_type && <span>{route.activity_type}</span>}
      </div>
      {route.description && (
        <p className="text-sm text-[var(--text-secondary)] mt-2 line-clamp-2">{route.description}</p>
      )}
    </Link>
  );
}

/**
 * others — соседние подборки по кругу (page.tsx, lib/seo/circular-links):
 * без них на подборку вела одна ссылка — с хаба (перепись 14.10, прогон 10).
 */
export function CollectionDetailClient({ collection, others = [] }: {
  collection: Collection;
  others?: Array<{ slug: string; title: string }>;
}) {
  const [copied, setCopied] = useState(false);

  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleCopy = () => {
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const totalItems = collection.places.length + collection.routes.length;

  return (
    <main className="ds-page min-h-screen pb-16">
      {collection.cover_image && (
        <div className="w-full h-64 md:h-80 relative overflow-hidden">
          <img src={photoSrc(collection.cover_image, 1280)} alt={collection.title} className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
        </div>
      )}

      <div className={`${pageContainer('showcase')} pt-8`}>
        <Link
          href="/collections"
          className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--accent)] text-sm mb-6 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Все подборки
        </Link>

        <header className="mb-8">
          <div className="flex flex-wrap gap-1 mb-3">
            {collection.tags.map(tag => (
              <span key={tag} className="ds-badge text-xs">{tag}</span>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div>
              <h1 className="ds-h1 mb-2">{collectionHeading(collection.title, { places: collection.places.length, routes: collection.routes.length })}</h1>
              {collection.description && (
                <p className="text-[var(--text-secondary)] text-lg max-w-3xl">{collection.description}</p>
              )}
              {/* SEO-GEO №47: из подборки горячих источников — ссылка на статью о них. */}
              {collection.slug === 'goryachie-istochniki' && (
                <p className="mt-3 text-sm">
                  <Link href="/articles/goryachie-istochniki" className="underline font-semibold" style={{ color: 'var(--ocean)' }}>
                    Горячие источники Камчатки: где и как добраться
                  </Link>
                </p>
              )}
              <div className="flex items-center gap-4 mt-3 text-sm text-[var(--text-muted)]">
                <span className="flex items-center gap-1"><Eye className="w-4 h-4" /> {collection.view_count.toLocaleString('ru')}</span>
                <span>{totalItems} объектов</span>
              </div>
            </div>
            <div className="flex gap-2 shrink-0">
              <button
                onClick={handleCopy}
                className="ds-btn ds-btn-secondary flex items-center gap-2 text-sm"
              >
                {copied ? <><Copy className="w-4 h-4" /> Скопировано</> : <><Share2 className="w-4 h-4" /> Поделиться</>}
              </button>
            </div>
          </div>
        </header>

        {collection.places.length > 0 && (
          <section className="mb-10">
            <h2 className="ds-h2 flex items-center gap-2 mb-5">
              <MapPin className="w-5 h-5 text-[var(--accent)]" />
              Места <span className="text-[var(--text-muted)] font-normal text-base">({collection.places.length})</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4">
              {collection.places.map(p => <PlaceCard key={p.id} place={p} />)}
            </div>
          </section>
        )}

        {collection.routes.length > 0 && (
          <section className="mb-10">
            <h2 className="ds-h2 flex items-center gap-2 mb-5">
              <Route className="w-5 h-5 text-[var(--accent)]" />
              Маршруты <span className="text-[var(--text-muted)] font-normal text-base">({collection.routes.length})</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {collection.routes.map(r => <RouteCard key={r.id} route={r} />)}
            </div>
          </section>
        )}

        {totalItems === 0 && (
          <div className="text-center py-20 text-[var(--text-muted)]">
            <p>Объекты этой подборки скоро появятся</p>
          </div>
        )}

        {others.length > 0 && (
          <nav aria-labelledby="other-collections" className="mt-12">
            <h2 id="other-collections" className="ds-h2 mb-4">Другие подборки</h2>
            <ul className="flex flex-wrap gap-2">
              {others.map((c) => (
                <li key={c.slug}>
                  <Link
                    href={`/collections/${c.slug}`}
                    className="ds-badge inline-block hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    {c.title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}

        <div className="mt-12 p-6 ds-card text-center">
          <h3 className="font-playfair text-xl font-bold text-[var(--text-primary)] mb-2">
            Спланируйте своё путешествие
          </h3>
          <p className="text-[var(--text-secondary)] mb-4">
            Добавьте места из этой подборки в свой маршрут
          </p>
          <Link href="/planner" className="ds-btn ds-btn-primary">
            Открыть планировщик
          </Link>
        </div>
      </div>
    </main>
  );
}
