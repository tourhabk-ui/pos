'use client';

import type { RouteClosure } from '@/lib/routes/closures';
import { placeVisibleHeading } from '@/lib/seo/place-heading';
import type { PlaceSearchMeta } from '@/lib/seo/place-search-meta';
import { RecordModified } from '@/components/seo/RecordModified';
import { MaxPromoCard } from '@/components/shared/MaxPromoCard';
import { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Video, ChevronDown, ScrollText, Compass, Route, MapPin } from 'lucide-react';
import type { PlaceData, PlaceRoute } from '@/components/places/types';
import { DIFFICULTY_LABELS } from '@/components/places/types';
import { OWN_ROUTE_ANCHOR } from '@/components/places/PlaceOwnRoute';
import { placeRouteBrief, placeToursBadge } from '@/components/places/place-route-brief';
// Опасности на карточке места — ПРЕДЛОЖЕНИЯМИ, а не ярлыками (срез 4
// направления D); слова и уровни общие с маршрутом.
import { HazardPhraseList } from '@/components/shared/HazardBadgeStrip';
import { hasVolcanoCamera, VOLCANO_CAMERAS_URL, VOLCANO_CAMERAS_SOURCE } from '@/lib/safety/volcano-cameras';
import { isMchsTop16Slug, mchsTop16PlaceLine, MCHS_TOP16_SOURCE_DATE, MCHS_TOP16_SOURCE_HOST, MCHS_TOP16_SOURCE_URL } from '@/lib/mchs-top16';
import PlaceCoordSource from '@/components/places/PlaceCoordSource';
import PlaceWithdrawnNote from '@/components/places/PlaceWithdrawnNote';
import { distanceToCity } from '@/lib/places/distance-to-city';
import { useCatalogReturnHref } from '@/hooks/use-catalog-return';
import { composeAccessText } from '@/lib/places/access-text';
import { placeFactLead } from '@/lib/places/fact-lead';
import PlaceLinkedText from '@/components/places/PlaceLinkedText';
import { PLACE_PHOTO_UPLOAD_ANCHOR } from '@/components/places/AddPhotoLink';
import PhotoCredit, { creditFor, creditLine } from '@/components/places/PhotoCredit';
import { PlaceMapNote } from '@/components/places/PlaceMapNote';
import { placeFaq } from '@/lib/places/place-faq';
import { officialTermsForPlace } from '@/lib/places/official-terms';
import FaqSection from '@/components/faq/FaqSection';
import { trailLinkForPlace } from '@/lib/on-route/destination';
import { PLACE_SAFETY_ANCHOR } from '@/components/places/place-now-line';
import { PLACE_ABOUT_ANCHOR, PLACE_NEXT_ANCHOR, PLACE_FAQ_ANCHOR } from '@/components/places/place-section-tabs';
import { HalaktyrDirections } from '@/components/places/HalaktyrDirections';
import PlaceSafetyContacts, { placeContacts } from '@/components/places/PlaceSafetyContacts';
import PlaceClosureBlock from '@/components/places/PlaceClosureBlock';
import { ACCESS_UNREAD, accessNow } from '@/lib/safety/access-now';
import { locationTypeLabel, locationTypeLabelLower } from '@/lib/places/location-types';
import type { PlaceVideo } from '@/lib/media/place-videos';
import { PlaceVideoClip } from '@/components/places/PlaceVideoClip';
import { routeSlugPath } from '@/lib/routes/url-slug';
import { routeDifficultyLabel } from '@/lib/places/zone-labels';
import { offerOrderDay } from '@/lib/tours/offer-order';
import { placeDayStatus, kamchatkaStamp } from '@/lib/safety/place-day-status';
import { placeOwnAlerts, hasRegionalAlerts } from '@/lib/places/place-own-alerts';
import { showAdminClosure, adminClosureReason, adminClosureUsedAlerts, placeDayNotice } from '@/lib/places/place-status-view';
import PlaceDayNoticeBlock from '@/components/places/PlaceDayNotice';
import { permitNotRequired } from '@/lib/places/own-permit';
import { AvachHowAndWhen, AvachPlaceCare, AvachQuieter } from '@/components/places/PlaceFirstSample';
import { isPlaceFirstSample } from '@/lib/places/place-first-sample';
import PlaceTripsterExcursions from '@/components/places/PlaceTripsterExcursions';
import type { PlaceTripsterBlockData } from '@/lib/integrations/tripster-place-excursions';
import PlaceSutochnoLodging from '@/components/places/PlaceSutochnoLodging';
import type { PlaceLodgingBlockData } from '@/lib/lodging/place-nearby';
import { PlaceHistoryBlock, placeHistoryHeight, placeHistoryTitle } from '@/components/places/PlaceHistory';
import { PlaceColumns, PlaceColumnItem, PlaceColumnTail, PLACE_FIRST_AREA, PLACE_GRID } from '@/components/places/PlaceColumns';
import { rowsHeight, textHeight } from '@/lib/places/place-columns';
import { descriptionLead } from '@/lib/places/description-lead';
import { addRecentView } from '@/lib/recent/recent-views';

/*
 * КАРТОЧКА МЕСТА v2 — ПЯТЬ ЧИСТЫХ БЛОКОВ (макет Эскиза 04-place-stalo,
 * слово владельца 12.12.2026: «да»).
 *
 *  1. Первый экран: плоская шапка --header-bg с «SOS · 112», снимок ~150 px с
 *     одной подписью автора, крошки, H1, строка фактов, красный блок закрытия
 *     (только у закрытого места), три кнопки по 44 px и 3–4 заполненных факта.
 *  2. «О месте и как добраться» — один текст, без опасностей.
 *  3. «Опасности и связь» — до трёх опасностей самого места и связь.
 *  4. «Маршруты и места рядом» — одни SSR-ссылки <a href>.
 *  5. «Вопросы и ответы» — свёрнутый <details>, один FAQPage.
 *
 * Нижней фиксированной полосы «112 / МЧС 101» на карточке НЕТ (владелец
 * 12.12: «и сос дублируеться он же есть в шапке») — SOS несёт шапка на каждом
 * экране; /sos и sw.js не тронуты. Краевых сводок текстом здесь тоже нет —
 * только своё закрытие и предупреждения, где названо само место.
 */

// Герой, описание, факты и ссылки рендерятся на сервере (initialPlace): это
// то, что читает поисковик (аудит SEO, Н1). Карты и всё, что трогает браузерные
// API, — только на клиенте.
const PlaceHero             = dynamic(() => import('@/components/places/PlaceHero'));

/** id ориентира <main> карточки места — цель ссылки «К содержанию». */
export const PLACE_MAIN_ID = 'place-content';
/**
 * Ссылка пропуска: скрыта (sr-only), при фокусе с клавиатуры — плашка слева
 * сверху поверх шапки. Справа сверху SOS шапки — его не перекрывает.
 */
export const PLACE_SKIP_LINK_CLASS =
  'sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[1001] focus:rounded-lg focus:px-4 focus:flex focus:min-h-[44px] focus:items-center focus:py-2 focus:text-sm focus:font-semibold focus:bg-[var(--bg-card)] focus:text-[var(--text-primary)] focus:shadow-lg focus:outline focus:outline-2 focus:outline-[var(--accent)]';
/** Шапка фиксирована (52 px + safe-area): место под неё держит распорка. */
const FLAT_HEADER_SPACER = 'calc(env(safe-area-inset-top, 0px) + 52px)';
const OfflineGPSBanner      = dynamic(() => import('@/components/shared/OfflineGPSBanner'),      { ssr: false });
const PlaceDescription      = dynamic(() => import('@/components/places/PlaceDescription'));
const PlaceRouteTextBlock   = dynamic(() => import('@/components/places/PlaceRouteTextBlock'));
const PlaceIndigenous       = dynamic(() => import('@/components/places/PlaceIndigenous'),       { ssr: false });
const PlaceTours            = dynamic(() => import('@/components/places/PlaceTours'));
// Режим территории и правила — в серверном HTML (v2.1, Сыщик): текст внутри свёрнутого <details>.
const PlaceEco              = dynamic(() => import('@/components/places/PlaceEco'));
const PlaceReviews          = dynamic(() => import('@/components/places/PlaceReviews'),          { ssr: false });
// Подвал карточки (источник) — в серверном HTML (Сыщик 21.11).
const PlaceFooter           = dynamic(() => import('@/components/places/PlaceFooter'));
const PlaceFieldReports     = dynamic(() => import('@/components/places/PlaceFieldReports'),     { ssr: false });
const PhotoUpload           = dynamic(() => import('@/components/places/PhotoUpload').then(m => ({ default: m.PhotoUpload })), { ssr: false });
const PlaceUserPhotos       = dynamic(() => import('@/components/places/PlaceUserPhotos'),       { ssr: false });
// Три кнопки трогают localStorage (закладки) — только в браузере; место под
// строку (44 px) держит заглушка, чтобы первый экран не прыгал.
const PlaceActionsRow       = dynamic(() => import('@/components/places/PlaceActionsRow'), { ssr: false, loading: () => <div className="h-11" aria-hidden /> });
const PlaceOwnRoute         = dynamic(() => import('@/components/places/PlaceOwnRoute').then(m => ({ default: m.PlaceOwnRoute })), { ssr: false });
// Шапка с меню — в серверном HTML (Сыщик 21.11, §4.11).
const Header                = dynamic(() => import('@/components/layout/Header').then(m => ({ default: m.Header })));

function Skeleton() {
  return (
    <div className="animate-pulse">
      <div aria-hidden style={{ height: FLAT_HEADER_SPACER }} />
      {/* Порядок загруженной карточки: название, снимок, действия — слева; «О месте» с lg — справа. */}
      <div className={`mx-auto w-full max-w-3xl lg:max-w-[1920px] lg:px-2 xl:px-4 2xl:px-6 ${PLACE_GRID}`}>
        <div className={`min-w-0 ${PLACE_FIRST_AREA}`}>
          <div className="space-y-3 px-4 pb-[14px] pt-3">
            <div className="h-4 bg-[var(--bg-hover)] rounded w-32" />
            <div className="h-7 bg-[var(--bg-hover)] rounded-lg w-3/4" />
            <div className="h-4 bg-[var(--bg-hover)] rounded w-1/2" />
          </div>
          <div className="h-[150px] bg-[var(--bg-hover)] lg:mx-4 lg:h-[300px] lg:rounded-xl xl:h-[420px]" />
          <div className="flex gap-2 px-4 pt-4">
            {[1,2,3].map(i => <div key={i} className="h-11 bg-[var(--bg-hover)] rounded-[10px] flex-1" />)}
          </div>
        </div>
        <div className="hidden space-y-3 px-4 pt-3 lg:block lg:[grid-area:1/2/2/3] xl:[grid-area:1/3/2/4]">
          {[1,2,3].map(i => <div key={i} className="h-28 rounded-xl bg-[var(--bg-hover)]" />)}
        </div>
      </div>
    </div>
  );
}

/**
 * Блок карточки: заголовок h2 и содержимое. Заголовок объявляется ТОЛЬКО под
 * содержимое — заголовок над пустотой то же обещание без источника (10.09).
 */
function Block({ title, id, testId, children }: { title: string; id: string; testId: string; children: React.ReactNode }) {
  return (
    <section
      id={id}
      data-place-block={testId}
      className="mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-3.5 sm:p-5 scroll-mt-[calc(var(--header-bottom)+8px)]"
    >
      <h2 className="mb-2 text-[17px] sm:text-xl font-bold leading-snug text-[var(--text-primary)]">{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/**
 * «Разрешение не требуется» — одной строкой, только когда режим это записал
 * (permitNotRequired): «не записано» — не «не нужно». Нужен пропуск — об этом
 * говорит блок режима (PlaceEco) и текст подъезда.
 */
function PlacePermitLine({ permitFree }: { permitFree: boolean }) {
  if (!permitFree) return null;
  return <p className="text-sm text-[var(--text-secondary)]" data-place-permit>Разрешение на посещение не требуется.</p>;
}

const LS_PREFIX = 'kh_place_';

function lsRead(id: string): PlaceData | null {
  try {
    const raw = localStorage.getItem(LS_PREFIX + id);
    return raw ? (JSON.parse(raw) as PlaceData) : null;
  } catch { return null; }
}

function lsWrite(id: string, data: PlaceData) {
  try {
    localStorage.setItem(LS_PREFIX + id, JSON.stringify(data));
  } catch { /* localStorage full */ }
}

/** Герой места отдаётся этим адресом; его подпись — полная (автор, лицензия, источник). */
function isHeroPhoto(src: string): boolean {
  return src.startsWith('/api/images/route/');
}

/**
 * Длина и сложность маршрута одной строкой. Длина с влитым подъездом (#3487)
 * названа так («вместе с подъездом»), а не выдана за длину тропы; код сложности —
 * подписью, не кодом.
 */
export function routeMeta(r: Pick<PlaceRoute, 'distanceKm' | 'distanceWithApproachKm' | 'difficulty'>): string {
  const km = r.distanceKm != null
    ? `${r.distanceKm.toLocaleString('ru-RU')} км`
    : r.distanceWithApproachKm != null ? `${r.distanceWithApproachKm.toLocaleString('ru-RU')} км вместе с подъездом` : null;
  return [km, routeDifficultyLabel(r.difficulty)].filter(Boolean).join(' · ');
}

const KVERT_COLOR: Record<string, string> = {
  green: 'зелёный', yellow: 'жёлтый', orange: 'оранжевый', red: 'красный',
};

/** Цвет точки кода KVERT на плитке — тот же код, что назван словами. */
const KVERT_DOT: Record<string, string> = {
  green: '#1E8E3E', yellow: '#E0A800', orange: '#E8710A', red: '#C8102E',
};

/** ДД.ММ по Камчатке; не разобралось — null (даты не выдумываем). */
function dayMonth(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return new Date(t).toLocaleDateString('ru-RU', { timeZone: 'Asia/Kamchatka', day: '2-digit', month: '2-digit' });
}

/** Факт первого экрана: только заполненный — «не записано» и «—» сюда не попадают. */
export interface PlaceFirstFact { label: string; value: string; href?: string; external?: boolean; download?: boolean; ariaLabel?: string }

/**
 * Строки фактов первого экрана (3–4): сначала известные данные места (код
 * KVERT, сложность, медпомощь — не больше двух), затем две ссылки, которые
 * есть у любого места: «Как добраться» и точка GPX.
 */
export function placeFirstFacts(place: Pick<PlaceData, 'id' | 'safety' | 'volcanoStatus'>): PlaceFirstFact[] {
  const data: PlaceFirstFact[] = [];
  const v = place.volcanoStatus;
  if (v && KVERT_COLOR[v.colorCode]) {
    const day = dayMonth(v.observedAt);
    data.push({
      label: day ? `KVERT · ${day}` : 'KVERT',
      value: `${KVERT_COLOR[v.colorCode][0].toUpperCase()}${KVERT_COLOR[v.colorCode].slice(1)} код`,
      ...(v.sourceUrl && /^https?:/.test(v.sourceUrl) ? { href: v.sourceUrl, external: true } : {}),
    });
  }
  if (place.safety.difficultyLevel != null && DIFFICULTY_LABELS[place.safety.difficultyLevel]) {
    data.push({ label: 'Сложность', value: DIFFICULTY_LABELS[place.safety.difficultyLevel] });
  }
  if (place.safety.nearestMedicalKm != null) {
    data.push({ label: 'До медпомощи', value: `${place.safety.nearestMedicalKm} км` });
  }
  return [
    ...data.slice(0, 2),
    { label: 'Как добраться', value: 'Описание ›', href: `#${PLACE_ABOUT_ANCHOR}` },
    // Единственная ссылка на GPX места (#887).
    { label: 'Точка для навигатора', value: 'GPX ›', href: `/api/places/${place.id}/gpx`, download: true, ariaLabel: 'Скачать точку (GPX)' },
  ];
}

/**
 * `landingHeading` — у места с посадочной (lib/landings, апгрейд) видимый H1 —
 * заголовок посадочной, тот же, что Article.headline; шаблонные «Вопросы и
 * ответы» тогда не рисуются: FAQPage один — из текста посадочной (Сыщик 21.11).
 */
const SVODKA_SOURCE = { label: 'сводка Ведара', url: '/svodka' };

export default function PlaceDetailClient({ id, slug = null, initialPlace = null, ownHeading = null, landingHeading = null, closure = null, leadAnswer = null, mapNote = null, mapRef = null, tripster = null, sutochnoLodging = null, video = null, noTours = null, children = null }: { /** Блок вместо «Туры к этому месту», когда их нет. */ noTours?: React.ReactNode; children?: React.ReactNode; id: string; slug?: string | null; initialPlace?: PlaceData | null; /** Свой H1 места (lib/seo/place-search-meta). */ ownHeading?: string | null; landingHeading?: string | null; closure?: RouteClosure | null; leadAnswer?: PlaceSearchMeta['leadAnswer'] | null; mapNote?: PlaceSearchMeta['mapNote'] | null; mapRef?: string | null; tripster?: PlaceTripsterBlockData | null; sutochnoLodging?: PlaceLodgingBlockData | null; video?: PlaceVideo | null }) {
  // Ссылка «назад» — в тот список, откуда пришли (страница, фильтры), не в голый раздел.
  // Только список мест: «← Все места» ведёт на /places, а не в каталог маршрутов (v2.1).
  const savedCatalogHref = useCatalogReturnHref('/places');
  const backHref = savedCatalogHref.split('?')[0] === '/places' ? savedCatalogHref : '/places';
  // `?route=1` — человек уже нажал «Навигация» на листе места (карта) и
  // приехал сюда за путём. Читается из location, а не через useSearchParams:
  // хук заставил бы обернуть страницу в Suspense ради одного булева флага.
  const autoRoute = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('route') === '1';
  const [place, setPlace] = useState<PlaceData | null>(initialPlace);
  // «Недавно смотрели»: открытое место запоминается на устройстве.
  useEffect(() => {
    if (!place?.name) return;
    const toCity = distanceToCity(place.lat, place.lng);
    const photo = place.photoUrl ?? (place.images as string[] | undefined)?.[0] ?? null;
    const photoAuthor = photo
      ? (place.photoCredits?.[photo]
        ?? (isHeroPhoto(photo) ? place.photoAttribution?.author : null)
        ?? null)
      : null;
    addRecentView({
      kind: 'place',
      id: String(slug ?? id),
      href: `/places/${slug ?? id}`,
      title: place.name,
      photo,
      photoAuthor: typeof photoAuthor === 'string' && photoAuthor.trim() ? photoAuthor.trim() : null,
      meta: toCity ? `${toCity.label} от Петропавловска` : null,
    });
  }, [place, slug, id]);
  const [loading, setLoading] = useState(!initialPlace);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  // Кадр героя на экране — подпись «Фото:» называет его автора (04.10).
  const [currentPhoto, setCurrentPhoto] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Данные с сервера уже на экране — кладём их в офлайн-кэш и всё равно
      // спрашиваем сеть: свежий реалтайм и счётчик просмотров. Отказ сети
      // тогда не ошибка — карточка уже есть.
      if (initialPlace) lsWrite(id, initialPlace);
      // Показываем кэш сразу — пока грузится сеть
      const cached = initialPlace ?? lsRead(id);
      if (cached && !initialPlace && !cancelled) {
        setPlace(cached);
        setLoading(false);
        setFromCache(true);
      }

      try {
        const res = await fetch(`/api/places/${id}`);
        if (!res.ok) {
          // HTTP error — show server message, not "offline"
          const errBody = await res.json().catch(() => null) as Record<string, unknown> | null;
          if (!cancelled && !cached) {
            setError((errBody?.error as string | null) ?? `Ошибка сервера (${res.status})`);
            setLoading(false);
          } else if (!cancelled) {
            setLoading(false);
          }
          return;
        }
        const j = await res.json();
        if (!cancelled) {
          if (j?.success && j.data) {
            setPlace(j.data);
            setFromCache(false);
            lsWrite(id, j.data);
          } else if (!cached) {
            setError(j.error ?? 'Место не найдено');
          }
          setLoading(false);
        }
      } catch {
        // Network error (offline / host unreachable)
        if (!cancelled) {
          if (!cached) setError('Нет подключения. Откройте карточку онлайн заранее.');
          setLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
    // initialPlace — снимок первого рендера; смена id приносит новый снимок.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (loading) return <><Header flat /><Skeleton /></>;

  if (error || !place) {
    return (
      <>
        <Header flat />
        <div aria-hidden style={{ height: FLAT_HEADER_SPACER }} />
        <div className="max-w-3xl mx-auto px-4 py-24 text-center">
          <p className="text-[var(--text-secondary)] mb-4">{error ?? 'Место не найдено'}</p>
          <Link href={backHref} className="ds-btn ds-btn-secondary">← Все места</Link>
        </div>
      </>
    );
  }

  // Строка фактов под H1: высота и расстояние до города — что известно.
  const toCity = distanceToCity(place.lat, place.lng);
  const factLine = [
    place.safety.altitudeM != null ? `${place.safety.altitudeM.toLocaleString('ru-RU')} м` : null,
    toCity ? `${toCity.label} от Петропавловска` : null,
  ].filter((x): x is string => Boolean(x));
  const firstFacts = placeFirstFacts(place);

  // Закрытие САМОГО места: проверенное (lib/routes/closures, closed) или
  // поставленное человеком в статусе места (is_open = false).
  const day = place.realtime
    ? placeDayStatus({
        status: place.realtime.status,
        isOpen: place.realtime.isOpen,
        updatedAt: place.realtime.updatedAt,
        reason: place.realtime.reason,
        outsideKraiSources: Boolean(place.realtime.outsideKraiSources),
      })
    : null;
  const statusClosed = day?.level === 'closed';
  const isClosed = Boolean(closure?.closed) || statusClosed;
  const ownAlerts = place.realtime ? placeOwnAlerts(place.realtime.activeAlerts, place.name, place.realtime.linkedVolcanoes) : [];
  const regional = place.realtime ? hasRegionalAlerts(place.realtime.activeAlerts, place.name, place.realtime.linkedVolcanoes) : false;
  const recountStamp = place.realtime?.updatedAt ? `${kamchatkaStamp(place.realtime.updatedAt)} по Камчатке` : null;
  const closureNote = place.realtime?.alertMessage?.trim() || null;
  // Свежий красный/жёлтый день места — плашкой, даже если в тексте предупреждения место не названо.
  const dayNotice = day ? placeDayNotice(day, {
    ownAlerts,
    activeAlerts: place.realtime?.activeAlerts ?? [],
    note: closureNote,
    linkedVolcanoes: place.realtime?.linkedVolcanoes,
    isVolcano: place.locationType === 'volcano',
    volcanoColor: place.volcanoStatus?.colorCode ?? null,
  }) : null;
  // Что действует сейчас — из той же обстановки места, а не датой из текста (слово владельца 27.12).
  const closureNow = !closure ? null : place.realtime
    ? accessNow({
        name: place.name,
        status: place.realtime.status,
        isOpen: place.realtime.isOpen,
        updatedAt: place.realtime.updatedAt,
        reason: place.realtime.reason,
        outsideKraiSources: Boolean(place.realtime.outsideKraiSources),
        activeAlerts: place.realtime.activeAlerts,
        note: closureNote,
        linkedVolcanoes: place.realtime.linkedVolcanoes,
      }).text
    : ACCESS_UNREAD.text;
  const adminClosure = showAdminClosure(statusClosed, Boolean(closure?.closed));
  const dayAsOf = recountStamp ? `Сводки пересчитаны ${recountStamp}` : null;
  // Блок дня переносится внутрь блока закрытия/статуса, если тот есть.
  const dayNoticeMerged = Boolean(dayNotice && (adminClosure || closure));
  const adminReason = adminClosureReason(closureNote, ownAlerts);
  // Строки, уже названные причиной закрытия (ровно те, что в блоке), второй раз не печатаем.
  const reasonAlerts = adminClosure ? adminClosureUsedAlerts(closureNote, ownAlerts) : [];
  const shownOwnAlerts = ownAlerts.filter((a) => !reasonAlerts.includes(a));

  const hazards = place.safety.hazardTypes.slice(0, 3);
  const contacts = placeContacts(place.safety);

  // У закрытого места текст подъезда не зовёт на маршрут «лёгким»: маршруты
  // остаются ссылками в блоке 4, а не советом в описании.
  const accessSentences = composeAccessText({
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    slug,
    district: place.district,
    zone: place.zone,
    accessInfo: place.accessInfo,
    routes: isClosed ? [] : place.routes,
    registrationRequired: place.safety.registrationRequired,
    eco: place.eco ? { zone: place.eco.zone, permitRequired: place.eco.permitRequired } : null,
    toursCount: place.tours.length,
  });
  // Описания нет — раздел открывают факты о месте, а не слова об убранном тексте.
  // У места с посадочной вводный текст свой.
  const hasText = Boolean(place.essence?.trim() || place.description?.trim());
  const factLead = !hasText && !landingHeading ? placeFactLead({
    name: place.name,
    typeLabel: locationTypeLabelLower(place.locationType, 'место'),
    altitudeM: place.safety.altitudeM,
    coordGuessed: place.coordSource === 'geocoded' || place.coordSource === 'placeholder',
    nearby: place.nearby,
    access: accessSentences,
  }) : null;
  const accessText = (factLead?.access ?? accessSentences).join(' ');
  const routeText = !hasText ? place.routeText ?? null : null;
  const showWithdrawnNote = Boolean(place.descriptionWithdrawn) && !hasText && !routeText && !landingHeading;

  // Блок 4: маршруты через место, в окрестностях, туры и соседние места.
  // Род связи (§4.1): «через место» — только размеченные точкой пути;
  // неразмеченные — «связаны с местом», без обещания пройти через него.
  const throughRoutes = place.routes.filter((r) => r.linkKind === 'waypoint');
  const linkedRoutes = place.routes.filter((r) => r.linkKind !== 'waypoint' && r.linkKind !== 'nearby');
  const nearbyRoutes = place.routes.filter((r) => r.linkKind === 'nearby');
  const toursState = place.toursState ?? (place.tours.length > 0 ? 'ok' : 'empty');
  const showTours = toursState === 'failed' || place.tours.length > 0;
  const toursBadge = placeToursBadge(place.tours, toursState);
  const routeBrief = placeRouteBrief(place);
  const hasNext = place.routes.length > 0;
  // Примечание о турах через несколько мест и «Рядом» — ниже Tripster (слово владельца 19.12).
  const showMultiNote = toursState === 'ok' && place.tours.length > 0;

  // Вопросы и ответы (слово владельца 17.11) — словами этой же карточки. У
  // места с посадочной FAQPage один — из её текста (Сыщик 21.11).
  const faqItems = landingHeading ? [] : placeFaq({
    ...place,
    slug,
    // Те же маршруты, что видны в «О месте»: у закрытого места подъезд на маршрут не зовёт — и ответ FAQ тоже.
    routes: isClosed ? [] : place.routes,
    mapNote: mapNote
      ? `${mapNote.text} Источник: ${mapNote.source.title}, ${mapNote.source.url}`
      : null,
    officialTerms: officialTermsForPlace(slug),
  });

  // Образец «место → сравнение туров» только для Авачинского перевала (15.12).
  const placeFirst = isPlaceFirstSample(slug);

  const heroCreditRaw = creditFor(currentPhoto, place.photoCredits, place.photoRights, place.photoAttribution, isHeroPhoto);
  // Образец Авачинского перевала: снимок владельца — без подписи (правило «фото владельца — без подписи и имени»).
  const heroSrcShown = currentPhoto ?? place.photoUrl ?? (place.images as string[] | undefined)?.[0] ?? null;
  const heroIsOwnerPhoto = ((heroSrcShown ? place.photoCredits?.[heroSrcShown] : null) ?? heroCreditRaw?.author ?? '').trim().toLowerCase() === 'владелец платформы';
  // Подпись владельца на образце не показываем: heroCredit становится null, разметка подписи ниже прежняя.
  const heroCredit = placeFirst && heroIsOwnerPhoto ? null : heroCreditRaw;
  const typeLabel = locationTypeLabel(place.locationType, 'Место');

  // Прикидка высот для столбцов на компьютере (lib/places/place-columns).
  // Описание — как на экране: первый абзац, остальное свёрнуто.
  const shownText = descriptionLead(place.essence, place.description);
  const aboutHeight = 200
    + textHeight(shownText.lead) + (shownText.rest.length > 0 ? 30 : 0) + textHeight(factLead?.lead) + textHeight(accessText) + textHeight(place.bestSeason)
    + rowsHeight(place.chronicle.length)
    + (place.eco ? 60 : 0) + (place.indigenous ? 60 : 0) + (mapNote ? 80 : 0) + (placeFirst ? 300 : 0);
  const safetyHeight = 170
    + rowsHeight(Math.max(hazards.length, 1)) + (shownOwnAlerts.length > 0 ? 50 + rowsHeight(Math.min(shownOwnAlerts.length, 3)) : 0)
    + (regional ? 56 : 0) + (contacts ? 60 : 0) + (isMchsTop16Slug(slug) ? 70 : 0)
    + (place.locationType === 'volcano' && hasVolcanoCamera(place.name) ? 56 : 0);
  const toursHeight = 420;

  const linkCls = 'flex min-h-[44px] items-center justify-between gap-3 border-b border-[var(--border)] py-2 text-[15px] text-[var(--text-primary)] last:border-0 hover:text-[var(--ocean)]';

  return (
    <>
      {/* Ссылка «К содержанию» — первая в документе, видна только при фокусе. */}
      <a href={`#${PLACE_MAIN_ID}`} className={PLACE_SKIP_LINK_CLASS}>К содержанию</a>
      {/* Плоская синяя шапка 52 px с лупой и белой «SOS · 112» (общая с карточкой тура). */}
      <Header flat />
      <div aria-hidden style={{ height: FLAT_HEADER_SPACER }} />
      <OfflineGPSBanner />

      <main id={PLACE_MAIN_ID} tabIndex={-1} data-place-v2 className={`mx-auto w-full max-w-3xl lg:max-w-[1920px] lg:px-2 xl:px-4 2xl:px-6 scroll-mt-[calc(env(safe-area-inset-top,0px)+60px)] pb-24 outline-none md:pb-12 ${PLACE_GRID}`}>

        {/* ═══ 1. ПЕРВЫЙ ЭКРАН ═══ */}
        <div data-place-block="first-screen" className={`min-w-0 ${PLACE_FIRST_AREA}`}>
          {/* Порядок первого экрана (слово владельца 19.12: «шапка / название места /
              Фото / а потом все остальное»): крошки, H1 и расстояние — над снимком. */}
          <div className="border-b border-[var(--border)] bg-[var(--bg-card)] px-4 pb-[14px] pt-3 lg:border-b-0 lg:bg-transparent">
            {/* Хлебные крошки — настоящими ссылками (Сыщик); BreadcrumbList — в page.tsx. */}
            <nav aria-label="Хлебные крошки" className="mb-1.5 text-[13px] text-[var(--text-secondary)]" data-place-breadcrumbs>
              <Link href="/" className="hover:underline">Главная</Link>
              <span aria-hidden> › </span>
              <Link href="/places" className="hover:underline">Места</Link>
              {place.locationType && (
                <>
                  <span aria-hidden> › </span>
                  <Link href={`/places?location_type=${encodeURIComponent(place.locationType)}`} className="hover:underline">{typeLabel}</Link>
                </>
              )}
            </nav>
            <h1 className="text-[24px] font-bold leading-[1.2] tracking-[-0.3px] text-[var(--text-primary)]">
              {placeVisibleHeading({ ownHeading, name: place.name, ooptMain: place.chronicle.some((ch) => ch.ooptMain), landingHeading })}
            </h1>
            {factLine.length > 0 && (
              <p className="mt-1.5 text-sm text-[var(--text-secondary)] tabular-nums" data-place-fact-line>{factLine.join(' · ')}</p>
            )}
          </div>

          <div className="lg:mx-4 lg:overflow-hidden lg:rounded-xl">
          <PlaceHero
            compact
            photoAltEmptyFor={placeFirst ? (src: string) => (place.photoCredits?.[src] ?? '').trim().toLowerCase() === 'владелец платформы' : undefined}
            placeId={place.id}
            name={place.name}
            locationType={place.locationType}
            lat={place.lat}
            lng={place.lng}
            photoUrl={place.photoUrl}
            photoCount={place.photoCount}
            images={place.images as string[]}
            onCurrentChange={setCurrentPhoto}
            // Одна подпись кадра — на снимке; второй копии под ним нет. Автора не
            // знаем — подписи нет: «Wikimedia Commons» по умолчанию не
            // подставляется (14.09, подпись — утверждение о правах).
            credit={heroCredit ? <PhotoCredit {...heroCredit} /> : null}
            captionFor={(src) => { const c = creditFor(src, place.photoCredits, place.photoRights, place.photoAttribution, isHeroPhoto); return placeFirst && ((place.photoCredits?.[src] ?? c?.author ?? '').trim().toLowerCase() === 'владелец платформы') ? null : creditLine(c); }}
            toursBadge={toursBadge}
          />
          </div>

          {/* Красный блок — только у закрытого места; статус без запрета — спокойной плашкой. */}
          {/* Административное закрытие (is_open = false) — всегда, даже рядом с записью «статус места». */}
          {adminClosure && (
            <div className="mx-4 mt-3">
              <PlaceClosureBlock
                label="Закрыто"
                title={`${place.name}: закрыто`}
                text={adminReason}
                asOf={recountStamp ? `Сводки пересчитаны ${recountStamp}` : 'Время пересчёта не записано'}
                sources={[{ label: 'сводка Ведара', url: '/svodka' }]}
                dayNotice={dayNotice}
                dayAsOf={dayAsOf}
              />
            </div>
          )}
          {closure && (
            <div className="mx-4 mt-3">
              <PlaceClosureBlock
                tone={closure.closed ? 'closed' : 'notice'}
                label={closure.closed ? 'Маршрут закрыт' : 'Статус места'}
                title={closure.title}
                text={closure.text}
                lead={closureNow}
                sources={
                  slug === 'vulkan-klyuchevskaya-sopka'
                    ? [SVODKA_SOURCE, ...closure.sources, { label: 'Извержение Ключевской сопки и можно ли ехать', url: '/klyuchevskaya-sopka-izverzhenie' }]
                    : [SVODKA_SOURCE, ...closure.sources]
                }
                dayNotice={adminClosure ? null : dayNotice}
                dayAsOf={dayAsOf}
              />
            </div>
          )}
          {/* Блок дня рядом с блоком закрытия или статуса уходит внутрь него
              (макет Эскиза 19.12); без них — своя свёрнутая плашка. */}
          {dayNotice && !dayNoticeMerged && (
            <div className="mx-4 mt-3">
              <PlaceDayNoticeBlock notice={dayNotice} asOf={dayAsOf} />
            </div>
          )}

          {/* Прямой ответ на вопрос из выдачи (Сыщик 21.11) — с источником. */}
          {leadAnswer && (
            <p className="mx-4 mt-3 text-[15px] leading-relaxed text-[var(--text-primary)]" data-lead-answer>
              {leadAnswer.text}{' '}
              <a href={leadAnswer.source.url} target="_blank" rel="noopener noreferrer" className="text-sm text-[var(--text-muted)] underline">
                Источник: {leadAnswer.source.title}
              </a>
            </p>
          )}

          <div className="mx-4 mt-2.5">
            <PlaceActionsRow placeId={place.id} name={place.name} />
          </div>

          {/* 3–4 заполненных факта: пустых строк и прочерков нет.
              Компактные плитки в один ряд (макет Эскиза 19.12, слово владельца 19.12
              «Да, передать Фло» на вопрос о компактных плитках KVERT, «Как добраться» и GPX):
              три плитки там, где есть код KVERT, иначе две. Вся плитка — одна ссылка
              <a href> с прежними адресом и атрибутами; подписи и значения те же. */}
          <dl
            className="mx-4 mt-2 grid gap-2"
            style={{ gridTemplateColumns: 'repeat(' + Math.max(firstFacts.length, 1) + ', minmax(0, 1fr))' }}
            data-place-facts
            data-place-fact-tiles
          >
            {firstFacts.map((f) => {
              const kvert = f.label.startsWith('KVERT');
              const kvertDot = kvert ? KVERT_DOT[place.volcanoStatus?.colorCode ?? ''] : undefined;
              const Icon = f.label === 'Как добраться' ? Route : f.label === 'Точка для навигатора' ? MapPin : null;
              const body = (
                <>
                  <dt className="flex items-start justify-center gap-[5px] px-1 text-center text-[11px] leading-tight text-[var(--text-secondary)]">
                    {kvertDot && (
                      <span aria-hidden className="mt-[3px] h-[10px] w-[10px] shrink-0 rounded-full" style={{ background: kvertDot }} data-kvert-dot />
                    )}
                    <span className={kvert ? 'min-w-0 whitespace-nowrap' : 'min-w-0 break-words'}>{f.label}</span>
                  </dt>
                  <dd className="inline-flex min-w-0 items-center justify-center gap-0.5 whitespace-nowrap text-[13px] font-semibold leading-[18px] text-[var(--text-primary)]">
                    {Icon && <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden strokeWidth={2} />}
                    <span className="whitespace-nowrap">{f.value}</span>
                  </dd>
                </>
              );
              const tileCls = 'flex min-h-[64px] min-w-0 flex-col justify-center gap-[3px] rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-2 py-2.5';
              return (
                <div key={f.label} className={tileCls + (f.href ? ' relative hover:border-[var(--ocean)]' : '')} data-place-fact-tile>
                  {body}
                  {/* Ссылка накрывает всю плитку: кликабельна вся плитка, адрес и атрибуты прежние. */}
                  {f.href && (
                    <a
                      href={f.href}
                      className="absolute inset-0 rounded-xl outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ocean)]"
                      {...(f.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                      {...(f.download ? { download: true } : {})}
                      aria-label={f.ariaLabel ?? (f.label + ': ' + f.value.replace(/\s*›\s*$/, ''))}
                    />
                  )}
                </div>
              );
            })}
          </dl>

          {fromCache && (
            <p className="mx-4 mt-2 flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--warning)]" />
              Данные из кэша — нет подключения к сети
            </p>
          )}
        </div>

        {/* Разделы — столбцами с lg (28.12): рядом со снимком «О месте» и, если помещаются,
            «Опасности»; остальное ниже. До lg — одна лента в том же порядке, что в HTML. */}
        <PlaceColumns
          besideMax={placeFirst ? 1 : 2}
        >
        <PlaceColumnItem height={aboutHeight}>
        {/* ═══ 2. О МЕСТЕ И КАК ДОБРАТЬСЯ ═══ */}
        <Block title="О месте и как добраться" id={PLACE_ABOUT_ANCHOR} testId="about">
          {/* Цель кнопки «Навигатор»: свой расчёт пути (владелец 07.09, 13.09).
              Выше описания (сторож place-own-route-wired); пока путь не
              запрошен, блок пуст и места не занимает. */}
          <div id={OWN_ROUTE_ANCHOR} style={{ scrollMarginTop: 112 }}>
            <PlaceOwnRoute lat={place.lat} lng={place.lng} name={place.name} autoStart={autoRoute} hideIdleTrigger brief={routeBrief} />
          </div>
          <PlaceDescription
            name={place.name}
            essence={place.essence}
            description={place.description}
            descriptionSource={place.descriptionSource}
            byModel={place.descriptionByModel}
            impression={place.descriptionImpression}
            materials={place.descriptionMaterials}
            placeId={place.id}
          />
          {factLead?.lead && (
            <p className="text-[15px] leading-relaxed text-[var(--text-primary)] break-words" data-place-fact-lead>{factLead.lead}</p>
          )}
          {routeText && <PlaceRouteTextBlock route={routeText} />}
          {accessText && (
            <p className="text-[15px] leading-relaxed text-[var(--text-secondary)] break-words" data-place-access><PlaceLinkedText text={accessText} /></p>
          )}
          {mapNote && mapRef && (
            <PlaceMapNote name={place.name} lat={place.lat} lng={place.lng} mapRef={mapRef} note={mapNote} />
          )}
          {place.chronicle.length > 0 && (
            <div className="flex flex-col gap-1">
              {place.chronicle.map((c) => (
                <a key={c.slug} href={`/letopis/${c.slug}`} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[var(--ocean)] hover:underline">
                  <ScrollText className="h-4 w-4" aria-hidden="true" />
                  Летопись Камчатки: {c.title}
                </a>
              ))}
            </div>
          )}
          {place.indigenous && <PlaceIndigenous indigenous={place.indigenous} />}
          {place.bestSeason && <p className="text-[15px] leading-relaxed text-[var(--text-secondary)] break-words" data-place-season>Когда ехать: <PlaceLinkedText text={place.bestSeason} /></p>}
          {slug === 'vulkan-klyuchevskaya-sopka' && (
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]" data-klyuchevskaya-eruption-link="">
              Активность и ограничения:{' '}
              <a href="/klyuchevskaya-sopka-izverzhenie" className="font-medium text-[var(--ocean)] underline">
                извержение Ключевской сопки 2026 и можно ли ехать
              </a>
              .
            </p>
          )}
          {/* Режим охраняемой территории: правила и пропуск (PlaceEco). */}
          {/* Образец Авачинского перевала: правила парка — один раз, в блоке «Как беречь это место». */}
          {place.eco && <PlaceEco eco={placeFirst ? { ...place.eco, rules: null } : place.eco} placeName={place.name} />}
          <PlacePermitLine permitFree={permitNotRequired(place.eco)} />
          {/* Пеший путь с компасом. Точка GPX — одной ссылкой, в фактах первого
              экрана («Точка для навигатора»): вторая копия расходится (#887). */}
          <a href={trailLinkForPlace(place)} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[var(--ocean)]">
            <Compass className="h-4 w-4" aria-hidden />
            Пройти сюда с компасом и GPS
          </a>
          <PlaceCoordSource source={place.coordSource} />
          {showWithdrawnNote && <PlaceWithdrawnNote />}
          {placeFirst && <AvachHowAndWhen />}
        </Block>
        </PlaceColumnItem>

        {slug === 'halaktyrskij-plyazh' && (
          <PlaceColumnItem height={340}>
            <HalaktyrDirections />
          </PlaceColumnItem>
        )}

        {placeFirst && showTours && (
          <PlaceColumnItem height={toursHeight}>
          <div className="mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-4">
            <PlaceTours
              tours={place.tours}
              state={toursState}
              day={place.toursDay ?? offerOrderDay()}
              placeName={place.name}
            />
          </div>
          </PlaceColumnItem>
        )}
        {placeFirst && !showTours && noTours && <PlaceColumnItem height={320}>{noTours}</PlaceColumnItem>}
        {placeFirst && <PlaceColumnItem height={1000}><AvachPlaceCare rules={place.eco?.rules ?? null} /></PlaceColumnItem>}

        <PlaceColumnItem height={safetyHeight}>
        {/* ═══ 3. ОПАСНОСТИ И СВЯЗЬ ═══ Раздел есть всегда: в нём строка про 112. */}
        <Block title="Опасности и связь" id={PLACE_SAFETY_ANCHOR} testId="safety">
          {(hazards.length > 0 || place.safety.registrationRequired) ? (
            <HazardPhraseList hazards={hazards} mchsRequired={place.safety.registrationRequired} />
          ) : (
            <p className="text-sm text-[var(--text-secondary)]" data-hazards-unknown>
              Проверенного списка опасностей этого места нет — это не значит, что их нет. Уточните обстановку перед выходом.
            </p>
          )}

          {/* Предупреждения сводок, где названо само место (без краевых). */}
          {shownOwnAlerts.length > 0 && (
            <div className="rounded-lg border border-[var(--warning)] px-3 py-2 text-sm" data-place-own-alerts>
              <ul className="space-y-1 font-semibold text-[var(--text-primary)]">
                {shownOwnAlerts.slice(0, 3).map((a) => <li key={a}>⚠ {a}</li>)}
              </ul>
              {recountStamp && <p className="mt-1 text-xs text-[var(--text-muted)]">Сводки пересчитаны {recountStamp}</p>}
            </div>
          )}
          {regional && (
            <a href="/svodka" className="inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--ocean)]" data-regional-link>
              Обстановка по краю на сегодня — в сводке ›
            </a>
          )}

          {place.locationType === 'volcano' && hasVolcanoCamera(place.name) && (
            <a
              href={VOLCANO_CAMERAS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[44px] items-center gap-3 text-sm"
            >
              <Video className="h-5 w-5 shrink-0 text-[var(--ocean)]" strokeWidth={1.8} aria-hidden />
              <span className="min-w-0">
                <span className="block font-semibold text-[var(--text-primary)]">Камеры вулкана вживую</span>
                <span className="block text-xs text-[var(--text-secondary)]">{VOLCANO_CAMERAS_SOURCE} · внешний источник, нужна сеть</span>
              </span>
            </a>
          )}

          {/* Связь — только записанное у места; 112 — всегда, кнопка в шапке. */}
          {contacts && <PlaceSafetyContacts contacts={contacts} />}
          <p className="text-sm text-[var(--text-secondary)]" data-place-112>
            Экстренный вызов — <b className="text-[var(--text-primary)]">112</b>: кнопка «SOS · 112» в шапке, работает и без сети.
          </p>
          {/* Топ-16 МЧС-2026 (T-346): одна проверяемая строка только у 17 мест списка. */}
          {isMchsTop16Slug(slug) && (
            <p className="text-sm text-[var(--text-secondary)]" data-mchs-top16>
              {mchsTop16PlaceLine()}{' '}
              <a href={MCHS_TOP16_SOURCE_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-[var(--ocean)] hover:underline">
                Источник: {MCHS_TOP16_SOURCE_HOST}, {MCHS_TOP16_SOURCE_DATE}
              </a>
              {'. '}
              <a href="/safety#mchs" className="font-medium text-[var(--ocean)] hover:underline">
                Как зарегистрировать группу в МЧС
              </a>
            </p>
          )}
        </Block>
        </PlaceColumnItem>

        {/* История места (#4782) — только одобренные выписки; нет их — нет блока. */}
        {place.history && place.history.state !== 'empty' && (
          <PlaceColumnItem height={placeHistoryHeight(place.history)}>
            <Block title={placeHistoryTitle(place.history)} id="history" testId="history">
              <PlaceHistoryBlock history={place.history} />
            </Block>
          </PlaceColumnItem>
        )}

        {/* Ролик — после опасностей (28.12): рядом со снимком стоят сведения, а не кадр. */}
        {video && (
          <PlaceColumnItem height={video.wide ? 420 : 690}>
          <Block title="Видео с места" id="video" testId="video">
            {/* Вертикальный кадр во всю колонку на компьютере занял бы экран целиком; горизонтальный — нет. */}
            <div className={video.wide ? 'w-full' : 'mx-auto w-full max-w-[320px]'}>
              <PlaceVideoClip video={video} name={place.name} />
            </div>
          </Block>
          </PlaceColumnItem>
        )}

        {/* ═══ 4. МАРШРУТЫ И МЕСТА РЯДОМ ═══ Только SSR-ссылки, без вложенных. */}
        {hasNext && (
          <PlaceColumnItem height={120 + rowsHeight(place.routes.length)}>
          <Block title="Маршруты и места рядом" id={PLACE_NEXT_ANCHOR} testId="next">
            {([
              ['Через место', throughRoutes],
              ['Связаны с местом', linkedRoutes],
              ['В окрестностях', nearbyRoutes],
            ] as const).map(([title, list]) => list.length > 0 && (
              <div key={title} data-route-group={title}>
                <h3 className="text-[13px] font-semibold text-[var(--text-muted)]">Маршруты: {title.toLowerCase()}</h3>
                <ul>
                  {list.map((r) => (
                    <li key={r.id}>
                      <a href={routeSlugPath(r.slug ?? r.id)} className={linkCls}>
                        <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{r.title}</span>
                        <span className="min-w-0 max-w-[50%] text-right text-xs text-[var(--text-muted)] tabular-nums [overflow-wrap:anywhere]" data-place-link-meta>{routeMeta(r)}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Block>
          </PlaceColumnItem>
        )}

        {/* Туры к месту — отдельной карточкой после «Маршруты и места рядом»
            (19.12: не прилипают внутри чужой карточки, отдельный отступ и рамка). */}
        {showTours && !placeFirst && (
          <PlaceColumnItem height={toursHeight}>
          <div className="mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-3.5 sm:p-5">
            <PlaceTours
              tours={place.tours}
              state={toursState}
              day={place.toursDay ?? offerOrderDay()}
              placeName={place.name}
            />
          </div>
          </PlaceColumnItem>
        )}

        {!placeFirst && !showTours && noTours && <PlaceColumnItem height={320}>{noTours}</PlaceColumnItem>}

        {placeFirst && <PlaceColumnItem height={250}><AvachQuieter /></PlaceColumnItem>}

        {/* Экскурсии на Tripster — в колонке после маршрутов, до «Рядом»
            (макет Эскиза, слово владельца 18.12 «Да, одобряю такой блок Tripster
            на страницах мест»). Если в тексте места есть туры Ведара, страница
            ставит Tripster сразу после них, а сюда не передаёт: туры всегда первые (#4991). */}
        {tripster && <PlaceColumnItem height={60}><PlaceTripsterExcursions data={tripster} /></PlaceColumnItem>}

        {/* Жильё Суточно.ру рядом — компактный свёрнутый SSR-блок строго ниже
            собственных туров операторов (#tours) и блока Tripster. */}
        {sutochnoLodging && <PlaceColumnItem height={70}><PlaceSutochnoLodging data={sutochnoLodging} /></PlaceColumnItem>}

        {/* Примечание о турах через несколько мест + «Рядом» — ниже Tripster
            (слово владельца 19.12 «опустить ниже трипстера»). */}
        {((showMultiNote && !placeFirst) || place.nearby.length > 0) && (
          <PlaceColumnItem height={100 + rowsHeight(place.nearby.length)}>
          <section
            data-place-block="nearby"
            aria-label={place.nearby.length > 0 ? 'Места рядом' : 'Туры через несколько мест'}
            className="mx-4 mt-3 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-4"
          >
            {showMultiNote && !placeFirst && (
              <p className="text-xs text-[var(--text-muted)]" data-place-multi-note>
                Туры, которые проходят через несколько мест (облёты, многодневные), показаны не все: у них нет одного главного места.
              </p>
            )}
            {place.nearby.length > 0 && (
              <div data-place-nearby>
                <h3 className="text-[13px] font-semibold text-[var(--text-muted)]">Рядом</h3>
                <ul>
                  {place.nearby.map((n) => (
                    <li key={n.id}>
                      <a href={`/places/${n.slug ?? n.id}`} className={linkCls}>
                        <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{n.name}</span>
                        <span className="shrink-0 whitespace-nowrap text-xs text-[var(--text-muted)] tabular-nums" data-place-link-meta>{n.distanceKm} км</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
          </PlaceColumnItem>
        )}

        <PlaceColumnTail>
        {/* ═══ 5. ВОПРОСЫ И ОТВЕТЫ ═══ Нативный <details> в SSR HTML, один FAQPage. */}
        {faqItems.length > 0 && (
          <div id={PLACE_FAQ_ANCHOR} data-place-block="faq" className="mx-4 mt-3 scroll-mt-[calc(var(--header-bottom)+8px)]">
            <FaqSection
              items={faqItems}
              collapsible
              heading={<h2 className="mb-2 text-[17px] sm:text-xl font-bold leading-snug text-[var(--text-primary)]">Вопросы и ответы</h2>}
            />
          </div>
        )}

        {/* Текст посадочной Сыщика (у мест с посадочной) — внутри <main>. */}
        {children}

        {/* От людей — под раскрытием, без JS (нативное <details>). */}
        <details className="group mx-4 mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-card)]">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-sm font-semibold text-[var(--text-primary)]">
            Отзывы, фото и наблюдения туристов
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="space-y-6 border-t border-[var(--border)] px-4 py-5">
            <PlaceReviews placeId={place.id} reviews={place.reviews} summary={place.reviewsSummary} />
            <PlaceUserPhotos placeId={place.id} />
            <div id={PLACE_PHOTO_UPLOAD_ANCHOR} className="scroll-mt-24">
              <PhotoUpload placeId={place.id} placeName={place.name} />
            </div>
            <PlaceFieldReports placeId={place.id} />
          </div>
        </details>

        {/* Источник и дата правки — в серверном HTML (аудит 20.11). */}
        <div className="mx-4 pt-4">
          <RecordModified value={place.updatedAt} className="text-xs text-[var(--text-muted)] mb-2" />
          <PlaceFooter sourceUrl={place.sourceUrl} sourceName={place.sourceName} updatedAt={null} />
        </div>

        {/* Карточка MAX — последним блоком карточки места (одобрено владельцем 21.12). */}
        <div className="mx-4 mt-6">
          <MaxPromoCard section="place" />
        </div>
        </PlaceColumnTail>
        </PlaceColumns>
      </main>
    </>
  );
}
