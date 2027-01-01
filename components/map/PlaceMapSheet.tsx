'use client';

import { useWishlist, wishlistLabel, WISHLIST_LOCAL_ONLY_HINT } from '@/hooks/use-wishlist';
import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { descriptionLead } from '@/lib/places/description-lead';
import { X, Navigation, Bookmark, Share2, Download, Sparkles, MapPin } from 'lucide-react';
import { shareLink, shareOutcomeMessage } from '@/lib/share';
import { hazardLabelLower } from '@/lib/safety/hazard-labels';
import { buildKuzmichPlaceHref, formatPlaceSheetStatus } from '@/lib/map/v2-helpers';
import { photoSrc } from '@/lib/images/variant';

interface InitialData {
  id: string;
  title: string;
  locationType: string | null;
  lat: number;
  lng: number;
  description: string;
  urlSlug?: string | null;
  restrictions?: string[];
  restrictionsAt?: number | null;
  /** «Маршруты парка закрыты» из списка мест карты (#4807). */
  parkClosure?: string | null;
}

interface RouteLink {
  id: string;
  title: string;
}

interface DetailData {
  photoUrl: string | null;
  routes: RouteLink[];
  description: string | null;
  /** Опасности из профиля безопасности места (как `get_place_info`). */
  hazards: string[];
  placeStatus: string | null;
  statusUpdatedAt: string | null;
  parkClosure: string | null;
  slug: string | null;
}

/** Как прочиталась карточка места: опасности без неё назвать нечем (§4.0). */
type DetailState = 'loading' | 'ok' | 'failed';

export const SHEET_HAZARDS_NONE = 'Опасности в карточке места не записаны — это не значит, что их нет.';
export const SHEET_HAZARDS_FAILED = 'Опасности места не загрузились — откройте карточку места.';
export const SHEET_HAZARDS_LOADING = 'Опасности места загружаются…';
/** Карточка прочиталась, и текста на ней нет (#4919): сбой и загрузка этим не называются. */
export const SHEET_NO_DESCRIPTION = 'Описания этого места пока нет.';

const words = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** Текст листа — тот же, которым открывается карточка: суть, за ней описание, а нет их — слова о пути под именем маршрута. */
export function sheetPlaceText(body: Record<string, unknown>): string | null {
  const own = descriptionLead(words(body.essence), words(body.description)).lead;
  if (own) return own;
  const route = typeof body.routeText === 'object' && body.routeText !== null ? body.routeText as Record<string, unknown> : null;
  const lead = Array.isArray(route?.paragraphs) ? words(route.paragraphs[0]) : null;
  const title = words(route?.title);
  return lead && title ? `Из описания маршрута «${title}»: ${lead}` : null;
}

/** Строка опасностей листа места. */
export function sheetHazardsLine(state: DetailState, hazards: readonly string[]): string {
  if (state === 'loading') return SHEET_HAZARDS_LOADING;
  if (state === 'failed') return SHEET_HAZARDS_FAILED;
  return hazards.length > 0
    ? `Опасности: ${hazards.map(hazardLabelLower).join(', ')}.`
    : SHEET_HAZARDS_NONE;
}

interface Props {
  initialData: InitialData;
  userPos: { lat: number; lng: number } | null;
  isOffline: boolean;
  onClose: () => void;
  distLabel: string | null;
  /** Число действующих предупреждений МЧС по краю (для строки статуса); null — не знаем. */
  regionalAlertCount?: number | null;
}

const LOCATION_LABELS: Record<string, string> = {
  volcano: 'Вулкан', lake: 'Озеро', hot_spring: 'Источник', mountain: 'Гора',
  geyser: 'Гейзер', waterfall: 'Водопад', beach: 'Пляж', valley: 'Долина',
  river: 'Река', cave: 'Пещера', bay: 'Бухта', forest: 'Лес',
  historical: 'Историческое место', ethnic: 'Этнокультурное место', museum: 'Музей', rock: 'Скала',
  viewpoint: 'Смотровая', cape: 'Мыс', island: 'Остров', other: 'Место',
  monument: 'Памятники',
  pass: 'Перевал',
  reserve: 'Заповедник',
  national_park: 'Нацпарк',
  zakaznik: 'Заказник',
  park: 'Природный парк',
};

export function PlaceMapSheet({
  initialData,
  userPos: _userPos,
  isOffline,
  onClose,
  distLabel,
  regionalAlertCount = null,
}: Props) {
  // Ответ хранится вместе с id своего места: лист не размонтируется при выборе
  // другого места, и статус, фото или ссылка прежнего не должны стоять под новым именем.
  const [loaded, setLoaded] = useState<{ id: string; detail: DetailData | null } | null>(null);
  const own = loaded?.id === initialData.id ? loaded : null;
  const detail = own?.detail ?? null;
  const detailState: DetailState = !own ? 'loading' : own.detail ? 'ok' : 'failed';
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const fav = useWishlist('place', initialData.id);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragStartY = useRef<number | null>(null);

  /**
   * Смахивание вниз закрывает лист, только когда он пролистан к началу.
   * Иначе то же движение пальца — прокрутка назад к верху: до 31.12 лист на
   * телефоне закрывался у человека, который вернулся перечитать начало.
   */
  function onTouchStart(e: React.TouchEvent) {
    const atTop = (sheetRef.current?.scrollTop ?? 0) <= 0;
    dragStartY.current = atTop ? e.touches[0].clientY : null;
  }
  function onTouchEnd(e: React.TouchEvent) {
    if (dragStartY.current === null) return;
    const delta = e.changedTouches[0].clientY - dragStartY.current;
    if (delta > 80) onClose();
    dragStartY.current = null;
  }

  useEffect(() => {
    if (isOffline) return;
    const id = initialData.id;
    let left = false;
    // Запоздавший ответ о прежнем месте не перезаписывает нынешнее.
    const settle = (d: DetailData | null) => { if (!left) setLoaded({ id, detail: d }); };
    fetch(`/api/places/${id}`)
      .then((r) => r.json())
      .then((d: unknown) => {
        const body = typeof d === 'object' && d !== null
          ? (d as Record<string, unknown>).data as Record<string, unknown> | undefined
          : undefined;
        if (!body) { settle(null); return; }
        const safety = typeof body.safety === 'object' && body.safety !== null ? body.safety as Record<string, unknown> : null;
        const realtime = typeof body.realtime === 'object' && body.realtime !== null ? body.realtime as Record<string, unknown> : null;
        const hazards = Array.isArray(safety?.hazardTypes)
          ? (safety.hazardTypes as unknown[]).filter((h): h is string => typeof h === 'string' && h.trim() !== '')
          : [];
        const routes = Array.isArray(body.routes)
          ? (body.routes as Array<Record<string, unknown>>).slice(0, 3).map((r) => ({
              id: r.id as string,
              title: r.title as string,
            }))
          : [];

        // Выделяем конкретное ограничение/статус по точке, если оно есть в realtime
        let placeStatus: string | null = null;
        let statusUpdatedAt: string | null = null;
        if (realtime) {
          const activeAlerts = Array.isArray(realtime.activeAlerts)
            ? (realtime.activeAlerts as unknown[]).filter((a): a is string => typeof a === 'string' && a.trim() !== '')
            : [];
          const alertMessage = typeof realtime.alertMessage === 'string' && realtime.alertMessage.trim() ? realtime.alertMessage.trim() : null;
          if (realtime.isOpen === false) {
            // realtime.reason — код пересчёта (place_alert), а не слова: причину пишет человек в alertMessage.
            placeStatus = alertMessage ? `Закрыто: ${alertMessage}` : 'Закрыто. Причина не записана — уточните у МЧС.';
          } else if (activeAlerts.length > 0) {
            placeStatus = activeAlerts[0];
          } else if (alertMessage) {
            placeStatus = alertMessage;
          }
          if (placeStatus) {
            statusUpdatedAt = typeof realtime.updatedAt === 'string' ? realtime.updatedAt : null;
          }
        }

        settle({
          photoUrl: (body.photoUrl as string | null) ?? null,
          routes,
          description: sheetPlaceText(body),
          hazards,
          placeStatus,
          statusUpdatedAt,
          parkClosure: typeof realtime?.parkClosure === 'string' ? realtime.parkClosure : null,
          slug: typeof body.slug === 'string' && body.slug.trim() ? body.slug.trim() : null,
        });
      })
      .catch((err: unknown) => {
        console.error('[place-sheet] карточка места не загрузилась:', err instanceof Error ? err.name : 'unknown');
        settle(null);
      });
    return () => { left = true; };
  }, [initialData.id, isOffline]);

  const typeLabel = LOCATION_LABELS[initialData.locationType ?? 'other'] ?? 'Место';
  const placeSlugOrId = detail?.slug ?? initialData.urlSlug ?? initialData.id;
  const placeUrl = `/places/${placeSlugOrId}`;
  const ownRouteUrl = `/places/${initialData.id}?route=1`;
  const hasGpx = Number.isFinite(initialData.lat) && Number.isFinite(initialData.lng);
  const gpxUrl = `/api/places/${encodeURIComponent(initialData.id)}/gpx`;
  const kuzmichUrl = buildKuzmichPlaceHref(initialData.title);
  const description = detail?.description ?? (initialData.description || null);

  const initialRestriction = initialData.restrictions && initialData.restrictions.length > 0
    ? initialData.restrictions[0]
    : null;

  // Закрытие парка — своей строкой: первым в статусе места может стоять другое
  // предупреждение (лавины), и о закрытых маршрутах шторка промолчала бы. Своего
  // статуса у места нет — закрытие и есть статус, без чужого источника.
  const parkClosure = detail ? detail.parkClosure : initialData.parkClosure ?? null;
  const ownStatus = detail?.placeStatus ?? initialRestriction;
  const safetyStatusText = !ownStatus && parkClosure ? parkClosure : formatPlaceSheetStatus({
    placeStatus: ownStatus,
    // Чьё предупреждение, база не отдаёт; body.sourceName — источник записи о месте, не предупреждения.
    source: null,
    updatedAt: detail?.statusUpdatedAt ?? initialData.restrictionsAt ?? null,
    regionalAlertCount,
    checked: isOffline ? 'offline' : detailState,
  });

  async function handleShare() {
    const url = `${typeof window !== 'undefined' ? window.location.origin : ''}${placeUrl}`;
    const outcome = await shareLink({ title: initialData.title, url });
    const message = shareOutcomeMessage(outcome);
    if (message) {
      setShareStatus(message);
      setTimeout(() => setShareStatus(null), 2500);
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-[680]" onClick={onClose} />

      {/* Sheet (~42% высоты экрана, над BottomNav) */}
      <div
        ref={sheetRef}
        data-testid="place-map-sheet"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className="fixed left-0 right-0 z-[690] mx-auto max-w-xl rounded-t-2xl overflow-y-auto max-h-[55dvh] md:max-h-[50dvh] [@media(max-height:740px)]:max-lg:max-h-[46dvh]"
        style={{
          bottom: 'var(--bottom-nav-h, 0px)',
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
          boxShadow: '0 -8px 40px rgba(0,0,0,0.18)',
        }}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-2 pb-1">
          <div className="w-10 h-1 rounded-full bg-[var(--border)]" />
        </div>

        <div className="px-4 pb-4 pt-1">
          {/* Header row: type, title, photo thumb, bookmark/share/close */}
          <div className="flex items-start justify-between gap-2 mb-2 max-lg:flex-col">
            <div className="flex items-start gap-2.5 min-w-0 flex-1 max-lg:w-full">
              {detail?.photoUrl ? (
                <div className="relative w-14 h-14 rounded-xl overflow-hidden shrink-0 bg-[var(--bg-hover)]">
                  <Image src={photoSrc(detail.photoUrl, 320)} alt={initialData.title} fill className="object-cover" sizes="56px" />
                </div>
              ) : (
                <div className="w-11 h-11 rounded-xl shrink-0 bg-[var(--bg-secondary)] flex items-center justify-center">
                  <MapPin className="w-5 h-5 text-[var(--accent)]" aria-hidden="true" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-[var(--text-muted)]">
                  {typeLabel}{distLabel ? ` · ${distLabel} от вас` : ''}
                </span>
                <h3
                  className="font-bold text-[var(--text-primary)] text-lg leading-snug"
                  style={{ fontFamily: 'var(--font-playfair)' }}
                >
                  {initialData.title}
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0 max-lg:self-end">
              <Link href={ownRouteUrl} aria-label="Построить маршрут" title="Построить маршрут" className="w-10 h-10 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] transition-colors">
                <Navigation className="w-4 h-4" />
              </Link>
              <button
                type="button"
                onClick={fav.toggle}
                aria-label={wishlistLabel(fav)}
                title={fav.localOnly ? WISHLIST_LOCAL_ONLY_HINT : undefined}
                className="w-10 h-10 flex items-center justify-center rounded-xl border transition-colors"
                style={{
                  background: fav.on ? 'color-mix(in srgb, var(--accent) 12%, var(--bg-card))' : 'var(--bg-hover)',
                  borderColor: fav.on ? 'color-mix(in srgb, var(--accent) 30%, transparent)' : 'var(--border)',
                  color: fav.on ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                <Bookmark className="w-4 h-4" fill={fav.on ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                onClick={handleShare}
                aria-label="Поделиться"
                className="w-10 h-10 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-secondary)] transition-colors"
              >
                <Share2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть карточку места"
                className="w-10 h-10 flex items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-secondary)] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {fav.localOnly && (
            <p className="mb-2 text-xs text-[var(--warning)]" aria-live="polite">{WISHLIST_LOCAL_ONLY_HINT}</p>
          )}
          {shareStatus && (
            <p className="mb-2 text-xs text-[var(--text-secondary)]" aria-live="polite">{shareStatus}</p>
          )}

          {/* Description */}
          {description && (
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed line-clamp-2 mb-2.5">
              {description.split('\n')[0]}
            </p>
          )}
          {!description && detailState === 'ok' && (
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed mb-2.5">{SHEET_NO_DESCRIPTION}</p>
          )}

          {/* Статус безопасности по месту (без слова «проверенным», текст от Гло) */}
          <div
            data-testid="sheet-safety-status"
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-2.5 mb-2.5 text-xs leading-relaxed text-[var(--text-primary)]"
          >
            {ownStatus && parkClosure && (
              <p className="mb-1 font-semibold" data-testid="sheet-park-closed">{parkClosure}</p>
            )}
            {safetyStatusText}
          </div>

          {/* Опасности из профиля безопасности места */}
          {!isOffline && (
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed mb-3" data-testid="sheet-hazards">
              {sheetHazardsLine(detailState, detail?.hazards ?? [])}
            </p>
          )}

          {/* 3 основные кнопки шторки (каждая >= 44 px) */}
          <div className="grid grid-cols-2 gap-2 mb-2">
            <Link
              href={placeUrl}
              className={`min-h-[44px] flex items-center justify-center rounded-xl text-sm font-semibold text-[var(--on-accent)] no-underline transition-opacity hover:opacity-90 ${
                hasGpx ? '' : 'col-span-2'
              }`}
              style={{ background: 'var(--accent)' }}
            >
              Открыть место
            </Link>
            {hasGpx && (
              <a
                href={gpxUrl}
                download
                className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border border-[var(--accent)] bg-[var(--bg-card)] text-sm font-semibold text-[var(--accent)] no-underline hover:bg-[var(--bg-hover)] transition-colors"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                GPX
              </a>
            )}
          </div>

          <Link
            href={kuzmichUrl}
            className="min-h-[44px] w-full flex items-center justify-center gap-2 rounded-xl border border-[var(--accent)] bg-[var(--bg-card)] text-sm font-semibold text-[var(--accent)] no-underline hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            Спросить Кузьмича про это место
          </Link>

          {/* Маршруты через это место */}
          {(detail?.routes?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-3">
              {detail!.routes.map((r) => (
                <Link
                  key={r.id}
                  href={`/routes/${r.id}`}
                  className="text-xs font-medium px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:border-[var(--ocean)] hover:text-[var(--ocean)] transition-colors"
                >
                  {r.title}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
