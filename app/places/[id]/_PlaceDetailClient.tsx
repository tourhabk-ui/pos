'use client';

import { ClosureNotice } from '@/components/routes/ClosureNotice';
import type { RouteClosure } from '@/lib/routes/closures';
import type { PlaceSearchMeta } from '@/lib/seo/place-search-meta';
import { pageContainer } from '@/lib/layout/page-width';
import { placeHeading } from '@/lib/seo/h1-templates';
import { RecordModified } from '@/components/seo/RecordModified';
import { useState, useEffect } from 'react';
import { ownPermitOf, permitNotRequired } from '@/lib/places/own-permit';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Navigation, Download, Video, ChevronDown, ScrollText } from 'lucide-react';
import type { PlaceData } from '@/components/places/types';
import { DIFFICULTY_LABELS } from '@/components/places/types';
import { OWN_ROUTE_ANCHOR } from '@/components/places/PlaceOwnRoute';
// Опасности на карточке места — ПРЕДЛОЖЕНИЯМИ, а не ярлыками (срез 4
// направления D). Бейджи остались на маршруте и в инструменте
// безопасности; слова и уровни у обоих видов общие.
import { HazardPhraseList } from '@/components/shared/HazardBadgeStrip';
import { hasVolcanoCamera, VOLCANO_CAMERAS_URL, VOLCANO_CAMERAS_SOURCE } from '@/lib/safety/volcano-cameras';
import { advisoryForPlace } from '@/lib/kuzmich/place-advisory';
import PlaceCoordSource from '@/components/places/PlaceCoordSource';
import PlaceShortChips from '@/components/places/PlaceShortChips';
import PlaceHazardsUnknown from '@/components/places/PlaceHazardsUnknown';
import { distanceToCity } from '@/lib/places/distance-to-city';
import { useCatalogReturnHref } from '@/hooks/use-catalog-return';
import { composeAccessText } from '@/lib/places/access-text';
import { PLACE_PHOTO_UPLOAD_ANCHOR } from '@/components/places/AddPhotoLink';
import PhotoCredit, { creditFor, creditLine } from '@/components/places/PhotoCredit';
import { PlaceMapNote } from '@/components/places/PlaceMapNote';
import { offerOrderDay } from '@/lib/tours/offer-order';
import { placeFaq } from '@/lib/places/place-faq';
import { officialTermsForPlace } from '@/lib/places/official-terms';
import FaqSection from '@/components/faq/FaqSection';
import { trailLinkForPlace } from '@/lib/on-route/destination';
import { PLACE_SAFETY_ANCHOR } from '@/components/places/place-now-line';
import PlaceSectionTabs from '@/components/places/PlaceSectionTabs';
import {
  placeSectionTabs,
  PLACE_ABOUT_ANCHOR, PLACE_KNOW_ANCHOR, PLACE_GETTING_ANCHOR, PLACE_NEXT_ANCHOR, PLACE_FAQ_ANCHOR, PLACE_TABS_MARKER,
} from '@/components/places/place-section-tabs';
import PlaceSafetyContacts, { placeContacts } from '@/components/places/PlaceSafetyContacts';

// Герой, описание, факты и ссылки на маршруты/туры/соседей рендерятся на
// сервере (initialPlace): это то, что читает поисковик. До 29.09 вся карточка
// была ssr:false и собиралась fetch'ем из закрытого в robots.txt /api/ —
// у 379 мест в HTML не было ни H1, ни текста (аудит SEO, Н1). Карты, баннеры
// и всё, что трогает браузерные API, по-прежнему только на клиенте.
const PlaceHero             = dynamic(() => import('@/components/places/PlaceHero'));

/** id ориентира <main> карточки места — цель ссылки «К содержанию». */
export const PLACE_MAIN_ID = 'place-content';
/**
 * Ссылка пропуска: скрыта (sr-only), при фокусе с клавиатуры — плашка слева
 * сверху поверх шапки. Справа сверху SOS шапки, снизу SOS-бар — их не
 * перекрывает.
 */
export const PLACE_SKIP_LINK_CLASS =
  'sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[1001] focus:rounded-lg focus:px-4 focus:flex focus:min-h-[44px] focus:items-center focus:py-2 focus:text-sm focus:font-semibold focus:bg-[var(--bg-card)] focus:text-[var(--text-primary)] focus:shadow-lg focus:outline focus:outline-2 focus:outline-[var(--accent)]';
const OfflineGPSBanner      = dynamic(() => import('@/components/shared/OfflineGPSBanner'),      { ssr: false });
// Статус «сейчас» и код вулкана рендерятся сервером: оба трогают window
// только в useEffect, а с ssr:false они вставлялись после загрузки чанка и
// сдвигали всё ниже — CLS 0,16 на карточке места (аудит 02.10).
const PlaceRealtimeStatus   = dynamic(() => import('@/components/places/PlaceRealtimeStatus'));
const VolcanoAccBadge       = dynamic(() => import('@/components/places/VolcanoAccBadge'));
const PlaceDescription      = dynamic(() => import('@/components/places/PlaceDescription'));
const PlaceNowLine          = dynamic(() => import('@/components/places/PlaceNowLine'));
const PlaceFacts            = dynamic(() => import('@/components/places/PlaceFacts'));
const PlaceSafety           = dynamic(() => import('@/components/places/PlaceSafety'),           { ssr: false });
const PlaceAccess           = dynamic(() => import('@/components/places/PlaceAccess'),           { ssr: false });
const PlaceSeason           = dynamic(() => import('@/components/places/PlaceSeason'),           { ssr: false });
const PlaceRoutes           = dynamic(() => import('@/components/places/PlaceRoutes'));
const PlaceTours            = dynamic(() => import('@/components/places/PlaceTours'));
const PlaceKuzmich          = dynamic(() => import('@/components/places/PlaceKuzmich'),          { ssr: false });
const PlaceReviews          = dynamic(() => import('@/components/places/PlaceReviews'),          { ssr: false });
const PlaceNearby           = dynamic(() => import('@/components/places/PlaceNearby'));
const PlaceEco              = dynamic(() => import('@/components/places/PlaceEco'),              { ssr: false });
const PlaceLNT              = dynamic(() => import('@/components/places/PlaceLNT'),              { ssr: false });
const PlaceIndigenous       = dynamic(() => import('@/components/places/PlaceIndigenous'),       { ssr: false });
// Подвал карточки (источник, дата правки) — в серверном HTML (Сыщик 21.11).
const PlaceFooter           = dynamic(() => import('@/components/places/PlaceFooter'));
const PlaceFieldReports     = dynamic(() => import('@/components/places/PlaceFieldReports'),     { ssr: false });
const PhotoUpload           = dynamic(() => import('@/components/places/PhotoUpload').then(m => ({ default: m.PhotoUpload })), { ssr: false });
const PlaceUserPhotos       = dynamic(() => import('@/components/places/PlaceUserPhotos'),       { ssr: false });
const PlaceActionBar        = dynamic(() => import('@/components/places/PlaceActionBar').then(m => ({ default: m.PlaceActionBar })), { ssr: false });
const PlaceOwnRoute         = dynamic(() => import('@/components/places/PlaceOwnRoute').then(m => ({ default: m.PlaceOwnRoute })), { ssr: false });
// Шапка с меню — в серверном HTML, как на парке и посадочных (Сыщик 21.11, §4.11).
const Header                = dynamic(() => import('@/components/layout/Header').then(m => ({ default: m.Header })));

function Skeleton() {
  return (
    <div className="animate-pulse">
      <div className="w-full bg-[var(--bg-hover)]" style={{ height: 'clamp(320px, 62vh, 560px)' }} />
      <div className="mx-auto w-full max-w-3xl px-4 lg:max-w-6xl lg:px-6 pt-8 space-y-4">
        <div className="h-5 bg-[var(--bg-hover)] rounded-full w-20" />
        <div className="h-9 bg-[var(--bg-hover)] rounded-lg w-3/4" />
        <div className="h-4 bg-[var(--bg-hover)] rounded w-full" />
        <div className="h-4 bg-[var(--bg-hover)] rounded w-5/6" />
        <div className="h-4 bg-[var(--bg-hover)] rounded w-4/6" />
        <div className="flex gap-2 mt-6">
          {[1,2,3,4].map(i => <div key={i} className="h-9 bg-[var(--bg-hover)] rounded-xl w-28" />)}
        </div>
      </div>
    </div>
  );
}

/**
 * ФИКСИРОВАННЫЙ СЛОЙ НА КАРТОЧКЕ ОДИН — SOS, и живёт он в `PlaceSOS`
 * (page.tsx), не здесь.
 *
 * До 24.08 в этом файле был свой `<a href="tel:112">СОС</a>` (кириллица —
 * мимо латинского regex сторожа sos-always-reachable.test.ts), и он рисовался
 * ОДНОВРЕМЕННО с `PlaceSOS`: два `fixed bottom-0` бара поверх друг друга,
 * верхний по z-index прятал нижний. Потом здесь остался бар со скачиванием
 * GPX, разведённый с SOS по высоте вручную.
 *
 * 19.09 (направление D, срез 3) ушёл и он — по двум причинам.
 *
 * Первая: слоёв было ТРИ. Липкая шапка действий, фиксированный бар GPX и
 * фиксированный SOS на экране в 844 пикселя съедали верх и низ, оставляя под
 * чтение середину.
 *
 * Вторая важнее. Бар стоял на `bottom: calc(safe-area + 52px)`, и число 52
 * означало «высота PlaceSOS без safe-area»: два фиксированных бара держались
 * друг от друга КОНСТАНТОЙ, списанной с чужого компонента. Наехать друг на
 * друга они уже успели однажды, и любая правка высоты SOS вернула бы это
 * молча — причём закрыт оказался бы SOS, а закрыл бы его бар со скачиванием
 * файла.
 *
 * Сам файл никуда не делся и не стал дальше: GPX теперь тихой ссылкой рядом с
 * пешим путём — в колонке «как добраться», которая на телефоне идёт сразу под
 * шапкой (порядок DOM выбран ровно для этого, решение владельца 07.09).
 * Действий на первом экране стало меньше, а офлайн-файл остался там, где
 * человек его ищет — рядом с вопросом «как я туда попаду».
 *
 * Прежнее разделение труда при этом сохранено: единственное ДЕЙСТВИЕ-кнопка
 * на карточке — «Проложить путь» в `PlaceActionBar` (07.09, владелец: «почему
 * 2 кнопки навигация?»; 13.09 она же перестала звать чужие навигаторы и будит
 * наш расчёт). Всё остальное — ссылки, а не кнопки.
 */

/**
 * Раздел карточки: надзаголовок и тонкая линейка.
 *
 * Заведён 14.09. До этого карточка была стопкой из двадцати с лишним секций
 * подряд — опасности, описание, эко-правила, отзывы и форма загрузки фото
 * шли одинаковыми карточками с одинаковой рамкой, в том порядке, в котором
 * их когда-то дописывали. Владелец: «это не UX».
 *
 * Заголовок объявляется ТОЛЬКО под содержимое: условия `hasNow`/`hasAbout`/
 * `hasNext` считаются на данных выше. Заголовок над пустотой — то же обещание
 * без источника (правило 10.09), только на экране. «Что знать» условия не
 * имеет: кнопка 112 в нём есть у любого места (15.10).
 */
function Section({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    // С `id` раздел — цель вкладки или ссылки «подробнее»: отступ при прокрутке
    // держит заголовок ниже липкой шапки (сайт + «Маршрут» + вкладки на
    // телефоне). Отступ раздела (pt-14, у первого pt-6) в него уже входит.
    <section
      id={id}
      className={`pt-14 first:pt-6${id ? ' scroll-mt-[calc(var(--header-h)+53px)] first:scroll-mt-[calc(var(--header-h)+85px)] lg:scroll-mt-[calc(var(--header-h)+8px)] lg:first:scroll-mt-[calc(var(--header-h)+33px)]' : ''}`}
    >
      {/*
        Заголовок раздела ВИДЕН.

        Первая редакция (14.09, тем же днём) делала его деликатным: одиннадцать
        пикселей, разрядка, самый тусклый токен `--text-muted`. На тёмном фоне
        он попросту исчез — страница осталась ровным серым полем без единой
        точки опоры, и владелец назвал это одним словом: «муть».

        Голос края — Playfair, крупно (§2 языка Ведара). Рядом короткая черта
        цветом лавы: единственное место, где акцент работает как метка
        структуры, а не как призыв к действию.
      */}
      <h2
        className="mb-3 text-[26px] font-bold leading-[1.2] text-[var(--text-primary)]"
        style={{ fontFamily: 'var(--font-playfair)' }}
      >
        {title}
      </h2>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

/**
 * Плита раздела — содержимое на своей подложке.
 *
 * Убрать рамки было правильно, но само по себе дало ровное поле: текст,
 * таблица и кнопки лежали на одном фоне без планов. Плита возвращает
 * ПЛАН, не возвращая коробочности: подложка `--bg-card`, щедрые поля,
 * НЕТ рамки и нет вложенных плит — карточка в карточке запрещена
 * (vedar-design §3).
 */
function Plate({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-[var(--bg-card)] p-5 sm:p-6">{children}</div>
  );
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
 * `landingHeading` — у места с посадочной (lib/landings, апгрейд) видимый H1 —
 * заголовок посадочной, тот же, что Article.headline; шаблонные «Вопросы и
 * ответы» тогда не рисуются: FAQPage один — из текста посадочной (Сыщик 21.11).
 */
export default function PlaceDetailClient({ id, slug = null, initialPlace = null, landingHeading = null, closure = null, leadAnswer = null, mapNote = null, mapRef = null }: { id: string; slug?: string | null; initialPlace?: PlaceData | null; landingHeading?: string | null; closure?: RouteClosure | null; leadAnswer?: PlaceSearchMeta['leadAnswer'] | null; mapNote?: PlaceSearchMeta['mapNote'] | null; mapRef?: string | null }) {
  // Ссылка «назад» — в тот список, откуда пришли (страница, фильтры), не в голый раздел.
  const backHref = useCatalogReturnHref('/places');
  // `?route=1` — человек уже нажал «Навигация» на листе места (карта) и
  // приехал сюда за путём. Читается из location, а не через useSearchParams:
  // хук заставил бы обернуть страницу в Suspense ради одного булева флага.
  const autoRoute = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('route') === '1';
  const [place, setPlace] = useState<PlaceData | null>(initialPlace);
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

  if (loading) return <><Header /><Skeleton /></>;

  if (error || !place) {
    return (
      <>
        <Header />
        <div className="max-w-3xl mx-auto px-4 py-24 text-center">
          <p className="text-[var(--text-secondary)] mb-4">{error ?? 'Место не найдено'}</p>
          <Link href={backHref} className="ds-btn ds-btn-secondary">← Все места</Link>
        </div>
      </>
    );
  }

  const hasSeason = place.safety.openFromDate || place.safety.openToDate || place.bestSeason || place.seasonalNotes;

  // Факты первого экрана — то, что человек спрашивает раньше всего: далеко ли
  // до помощи, тяжело ли идти, высоко ли. Собираются ЗДЕСЬ, а не в герое:
  // «не знаем» выражается отсутствием строки, а не прочерком (§4.0), и
  // решать, что известно, должна карточка, у которой данные на руках.
  const heroFacts: Array<{ label: string; value: string }> = [];

  // Первым — единственный факт, который производим у ЛЮБОГО места: координаты
  // у `places` NOT NULL, значит расстояние до города есть всегда. У остальных
  // фактов источник может молчать.
  const toCity = distanceToCity(place.lat, place.lng);
  if (toCity) heroFacts.push({ label: 'от Петропавловска', value: toCity.label });

  if (place.safety.altitudeM != null) {
    heroFacts.push({ label: 'высота', value: `${place.safety.altitudeM.toLocaleString('ru-RU')} м` });
  }
  if (place.safety.difficultyLevel != null) {
    heroFacts.push({
      label: 'сложность',
      value: DIFFICULTY_LABELS[place.safety.difficultyLevel] ?? String(place.safety.difficultyLevel),
    });
  }
  if (place.safety.nearestMedicalKm != null) {
    heroFacts.push({ label: 'до медпомощи', value: `${place.safety.nearestMedicalKm} км` });
  }

  // Что в карточке ЕСТЬ. Раздел с заголовком объявляется только под
  // содержимое: заголовок над пустотой — то же обещание без источника
  // (правило 10.09), только на экране.
  const hasNow = Boolean(place.realtime)
    || place.safety.hazardTypes.length > 0
    || place.safety.registrationRequired
    || Boolean(place.volcanoStatus)
    || (place.locationType === 'volcano' && hasVolcanoCamera(place.name));
  // «Связь» места — только записанное (спутниковый мессенджер, проверенный
  // номер МЧС). Раздел «Безопасность и связь» — это бывшее «Сейчас» плюс связь;
  // записано и то и другое — нет, раздела нет и вкладки тоже.
  const contacts = placeContacts(place.safety);
  const hasSafetyBlock = hasNow || Boolean(contacts);
  const hideWithdrawnBanner = Boolean(landingHeading);
  // Описание вынесено под шапку действий (первый экран). «О месте» — только
  // то, что осталось в разделе: иначе заголовок стоял бы над пустотой.
  const hasAbout = Boolean(place.indigenous)
    || place.safety.hazardTypes.length > 0
    || place.safety.altitudeM != null
    || place.safety.difficultyLevel != null
    || Boolean(place.zone)
    || place.chronicle.length > 0;
  // «Что знать» — без условия (15.10): в разделе всегда есть кнопка 112 и
  // инструкции выживания (PlaceSafety), то есть заголовок никогда не стоит
  // над пустотой. Прежнее условие — режим, сезон, опасности, медпомощь или
  // лимит — держало раздел у мест без записанного режима только случайной
  // связью с eco_zone = 'none' 170-й, а у 98 мест с пустым режимом кнопки 112
  // в теле карточки не было вовсе (перепись place-eco-census).
  // Туры: «не загрузились» — тоже повод для раздела (§4.0): строка сбоя
  // стоит там, где были бы туры, а не пропадает вместе с ними.
  const toursState = place.toursState ?? (place.tours.length > 0 ? 'ok' : 'empty');
  const showTours = toursState === 'failed' || place.tours.length > 0;
  const hasNext = place.routes.length > 0 || showTours || place.nearby.length > 0;
  // Вопросы и ответы (слово владельца 17.11 «2 да но аккуратно») — словами
  // разделов этой же карточки, без туров и обстановки дня (lib/places/place-faq).
  const faqItems = landingHeading ? [] : placeFaq({
    ...place,
    mapNote: mapNote
      ? `${mapNote.text} Источник: ${mapNote.source.title}, ${mapNote.source.url}`
      : null,
    officialTerms: officialTermsForPlace(slug),
  });

  const sectionTabs = placeSectionTabs({
    safety: hasSafetyBlock,
    about: hasAbout,
    next: hasNext,
    faq: faqItems.length > 0,
  });

  const heroCredit = creditFor(currentPhoto, place.photoCredits, place.photoRights, place.photoAttribution, isHeroPhoto);

  return (
    <>
      {/* Ссылка «К содержанию» — первая в документе, видна только при фокусе
          с клавиатуры (план Firecrawl 07.12, Эскиз): слева сверху, не над SOS
          (SOS — справа в шапке и нижний бар). H1 не переставляем. */}
      <a href={`#${PLACE_MAIN_ID}`} className={PLACE_SKIP_LINK_CLASS}>К содержанию</a>
      <Header overPhoto />
      <OfflineGPSBanner />

      {/* Ориентир <main> карточки. display: contents — коробки нет, раскладка,
          липкая панель действий и сетка ведут себя ровно как раньше. */}
      <main className="contents">
        {/* Цель ссылки «К содержанию». Не сам <main>: у него display: contents,
            коробки нет, и фокус на нём оставался на body (Эскиз 07.12). Пустой
            блок без высоты прямо перед героем принимает фокус (tabIndex -1) и
            ничего не сдвигает; scroll-mt — запас под липкую шапку. */}
        <div id={PLACE_MAIN_ID} tabIndex={-1} className="scroll-mt-20 outline-none" />

      {/* 1. Hero — full-width photo with name overlay */}
      <PlaceHero
        placeId={place.id}
        name={place.name}
        heading={landingHeading ?? placeHeading(place.name, place.chronicle.some((c) => c.ooptMain))}
        locationType={place.locationType}
        lat={place.lat}
        lng={place.lng}
        photoUrl={place.photoUrl}
        photoCount={place.photoCount}
        images={place.images as string[]}
        facts={heroFacts}
        onCurrentChange={setCurrentPhoto}
        // Подпись автора кадра на экране: на телефоне — под снимком, рядом с
        // родом места; на широком экране она ниже, как и была.
        credit={heroCredit ? <PhotoCredit {...heroCredit} /> : null}
        captionFor={(src) => creditLine(creditFor(src, place.photoCredits, place.photoRights, place.photoAttribution, isHeroPhoto))}
      />

      {/* Прямой ответ на вопрос из выдачи — первым абзацем под героем, с
          источником (lib/seo/place-search-meta, Сыщик 21.11, GSC). */}
      {leadAnswer && (
        <div className={`${pageContainer('reading')} pt-4`}>
          <p className="text-lg leading-relaxed text-[var(--text-primary)]" data-lead-answer>
            {leadAnswer.text}{' '}
            <a
              href={leadAnswer.source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-[var(--text-muted)] underline hover:text-[var(--accent)]"
            >
              Источник: {leadAnswer.source.title}
            </a>
          </p>
        </div>
      )}

      {/* Статус вулкана (lib/routes/closures, Сыщик 21.11) — сразу под героем. */}
      {closure && (
        <div className={`${pageContainer('reading')} pt-4`}>
          <ClosureNotice closure={closure} />
        </div>
      )}

      {/* Атрибуция фото. Автор и лицензия — что записано, без умолчаний.
          До 14.09 здесь стояло `author || 'Wikimedia Commons'`: у снимка без
          автора карточка ПРИПИСЫВАЛА его Wikimedia Commons. Для вики-фото это
          выглядело безобидно, но подпись — утверждение о правах, и под фото,
          взятым у правообладателя (ИВиС ДВО РАН / КВЕРТ), она стала бы ложью
          вдвойне: чужое имя и намёк на свободную лицензию, которой нет.
          Не знаем автора — не называем его (§4.0). */}
      {/* Кадр галереи — подпись его автора и только его (04.10, владелец:
          «если фото Ильи — то и подпись его, если моя — владелец платформы»).
          Автора кадра не знаем — имени нет, имя героя ему не приписываем.
          С 15.10 у кадра галереи и его лицензия со страницей файла: снимку
          Commons одного имени мало (components/places/PhotoCredit). */}
      {heroCredit && (
        <div className="mx-auto hidden w-full max-w-3xl px-4 lg:block lg:max-w-6xl lg:px-6">
          <PhotoCredit {...heroCredit} />
        </div>
      )}

      {/* Action bar: navigate, bookmark, share, weather.
          Полноширинный липкий бар — намеренно вне сетки ниже: он относится ко
          всей странице, а не к колонке текста. */}
      <PlaceActionBar lat={place.lat} lng={place.lng} placeId={place.id} name={place.name} trailHref={trailLinkForPlace(place)}>
        {/* Вкладки разделов: внутри этой же липкой шапки, на телефоне. */}
        <PlaceSectionTabs tabs={sectionTabs} />
      </PlaceActionBar>

      {/* Offline cache notice */}
      {fromCache && (
        <div className="w-full px-4 py-2 bg-[var(--bg-hover)] border-b border-[var(--border)] flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--warning)] flex-shrink-0" />
          Данные из кэша — нет подключения к сети
        </div>
      )}

      {/*
        РАСКЛАДКА КАРТОЧКИ — ОДНА, И ОНА ЗДЕСЬ (14.09).

        До этого дня ширину и поля решал КАЖДЫЙ блок сам: `max-w-3xl mx-auto
        px-4` стояло в девятнадцати компонентах, а родитель половину из них
        оборачивал в такой же контейнер ещё раз. Отсюда разъезд, который на
        широком экране видно сразу: у одних блоков отступ 16 пикселей, у
        других 32, а `PlaceCharacteristics` и `PlaceNearby` контейнера не имели
        вовсе и растягивались во всю ширину монитора, пока соседи стояли
        колонкой посередине. Правило, написанное двадцать раз, — это двадцать
        правил, и они уже разошлись (тот же урок, что со стандартом линии §12).

        Второе: на мониторе 1440+ вся карточка была лентой в 768 пикселей с
        пустыми полями по бокам. Поэтому на широком экране появляется вторая
        колонка — «как добраться»: она прилипает и едет вместе с чтением,
        вместо того чтобы уезжать вверх и теряться.

        Порядок в исходнике — сначала столбец «как добраться» (PlaceOwnRoute
        выше описания, сторож place-own-route-wired), потом текст. На телефоне
        сетка одноколоночная, и порядок на экране другой: сначала вводный
        абзац (владелец 02.12: описание видно на первом экране), потом ссылки
        пути, потом «Сейчас». На широком экране описание и текст — левая
        колонка, «как добраться» — правая. Второй копии действий нет (#887).
      */}
      <div className="mx-auto grid w-full max-w-3xl px-4 lg:max-w-6xl lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-10 lg:items-start lg:px-6">

        {/* Как добраться — правый столбец на широком экране; на телефоне
            ниже вводного абзаца (order-2). */}
        <aside className="order-2 pt-3 space-y-3 lg:order-none lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-[120px]">
          {/* Свой рассчитанный автопуть (владелец 07.09: «добавить свой трек на
              место»): до той правки НИ ОДНА ссылка навигации на карточке не
              вела на платформу, обе уходили во внешние навигаторы.

              13.09 чужие ссылки отсюда УБРАНЫ совсем (владелец: «кнопка
              навигация до сих пор открывает сторонние сервисы»): 07.09 свой
              путь только ДОБАВИЛИ, оставив рядом geo: в шапке и om:// в нижнем
              баре — от этого на одной карточке жили три навигации, две чужие. */}
          <div id={OWN_ROUTE_ANCHOR} style={{ scrollMarginTop: 112 }}>
            <PlaceOwnRoute lat={place.lat} lng={place.lng} name={place.name} autoStart={autoRoute} hideIdleTrigger />
          </div>

          {/* Дорога считается выше своим графом, здесь начинается то, чего у
              дорожного пути нет вовсе — тропа. Ищет путь ТЕМ ЖЕ полем поиска,
              что заполнил бы человек сам — предзаполнен именем места через ?q=.
              auto=1 (владелец 30.08: «сразу на маршруте от места, где находится
              пользователь») доводит цель и старт (живой GPS) до автовыбора.

              14.09 переехало сюда снизу: пеший путь и автопуть — один вопрос
              «как я сюда попаду», и разносить их через всю страницу незачем. */}
          {/* На телефоне — скромная ссылка, на широком экране — карточка в
              столбце. Иначе первый экран телефона занимали ЧЕТЫРЕ кнопки
              навигации подряд («Навигация», автопуть, пеший путь, GPX) и ни
              одного слова о самом месте. Элемент один и тот же — вторая копия
              ради второго вида расходится поведением (#887). */}
          {/* На телефоне эта ссылка — квадрат компаса в PlaceActionBar,
              рядом с «Проложить путь»: два текстовых действия подряд
              читались как дубль (владелец 02.12). Здесь остаётся вид
              широкого экрана, одна ссылка на странице. */}
          <Link
            href={trailLinkForPlace(place)}
            className="hidden items-center gap-2 py-1 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--accent)] lg:flex lg:rounded-lg lg:border lg:border-[var(--border)] lg:bg-[var(--bg-card)] lg:px-4 lg:py-2.5 lg:text-[var(--text-primary)] lg:hover:border-[var(--accent)]"
          >
            <Navigation className="h-4 w-4 text-[var(--accent)]" aria-hidden />
            Пройти сюда с компасом и GPS
          </Link>

          {/* Офлайн-файл трека — тихой ссылкой рядом с пешим путём, а не
              фиксированным баром внизу экрана (срез 3, см. комментарий выше).
              Оба отвечают на один вопрос «как я туда попаду», и разносить их
              по разным краям экрана было нечем оправдать.
              Это ЕДИНСТВЕННАЯ ссылка на GPX места: вторая копия действия
              расходится поведением (#887). */}
          <a
            href={`/api/places/${place.id}/gpx`}
            download
            className="flex items-center gap-2 py-1 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--accent)] lg:rounded-lg lg:border lg:border-[var(--border)] lg:bg-[var(--bg-card)] lg:px-4 lg:py-2.5 lg:text-[var(--text-primary)] lg:hover:border-[var(--accent)]"
          >
            <Download className="h-4 w-4 text-[var(--accent)]" aria-hidden />
            Скачать точку (GPX)
          </a>

          {/* Чему верит тот, кто идёт по файлу: угаданная по названию точка
              и снятая на месте выглядели одинаково (15.10). */}
          <PlaceCoordSource source={place.coordSource} />
        </aside>

        {/* Вводный абзац — на телефоне сразу под шапкой действий, на первом
            экране. В исходнике ниже PlaceOwnRoute (сторож 07.09). */}
        <div className="order-1 min-w-0 pt-3 lg:order-none lg:col-start-1 lg:row-start-1">
          {/* Чипы «Коротко» и строка погоды/предупреждений — на первом
              экране, над вводным абзацем (PR 2). */}
          <div className="flex flex-col gap-3">
            <PlaceShortChips
              zone={place.zone}
              safety={place.safety}
              bestSeason={place.bestSeason}
              shownInHero={heroFacts.slice(0, 3).map((f) => f.label)}
            />
            <PlaceNowLine lat={place.lat} lng={place.lng} realtime={place.realtime} />
            <PlaceDescription
              name={place.name}
              essence={place.essence}
              description={place.description}
              descriptionSource={place.descriptionSource}
              descriptionWithdrawn={place.descriptionWithdrawn}
              hideWithdrawnBanner={hideWithdrawnBanner}
              byModel={place.descriptionByModel}
              impression={place.descriptionImpression}
              placeId={place.id}
            />
          </div>
          {/* Маркер для вкладок: они появляются, когда вводный абзац ушёл под шапку. */}
          <div id={PLACE_TABS_MARKER} aria-hidden />
        </div>

        {/* Основной столбец */}
        <div className="order-3 min-w-0 lg:order-none lg:col-start-1 lg:row-start-2">

          {/* БЕЗОПАСНОСТЬ И СВЯЗЬ (до PR 3 — «Сейчас») — всё, что меняется день
              ото дня и решает, ехать ли сегодня, и как связаться. Сюда ведёт
              строка «⚠ Предупреждение · подробнее» с первого экрана: полный
              текст предупреждений остаётся здесь целиком. На широком экране
              идёт следом за вводным абзацем. */}
          {hasSafetyBlock && (
            <Section title="Безопасность и связь" id={PLACE_SAFETY_ANCHOR}>
              {place.realtime && (
                <PlaceRealtimeStatus
                  realtime={place.realtime}
                  isVolcano={place.locationType === 'volcano'}
                  volcanoColor={place.volcanoStatus?.colorCode ?? null}
                />
              )}

              {(place.safety.hazardTypes.length > 0 || place.safety.registrationRequired) && (
                <HazardPhraseList
                  hazards={place.safety.hazardTypes}
                  mchsRequired={place.safety.registrationRequired}
                />
              )}

              {/* Опасности этого места завела миграция 070 шаблоном по типу и
                  не измерял никто — API их не отдаёт (lib/safety/profile-source).
                  Молчание читалось бы как «опасностей нет», поэтому состояние
                  называется словами: §4.0, третий исход. */}
              {/* 15.10: и для любого источника профиля — пустой список у
                  записи «не установлено» читался бы так же, «опасностей нет». */}
              <PlaceHazardsUnknown hazards={place.safety.hazardTypes} source={place.safety.source} hasEssay={Boolean(place.essence || place.description)} />

              {/* Авиационный цветовой код вулкана (KVERT) */}
              {place.volcanoStatus && <VolcanoAccBadge status={place.volcanoStatus} />}

              {/* Живая камера вулкана — только для вулканов под видеонаблюдением
                  КФ ФИЦ ЕГС РАН (lib/safety/volcano-cameras). Внешний онлайн-
                  ресурс: обычная ссылка, не iframe, с честной пометкой про сеть. */}
              {place.locationType === 'volcano' && hasVolcanoCamera(place.name) && (
                <a
                  href={VOLCANO_CAMERAS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-4 py-3 hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Video className="w-5 h-5 text-[var(--ocean)] shrink-0" strokeWidth={1.8} />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[var(--text-primary)]">Камеры вулкана вживую</span>
                    <span className="block text-xs text-[var(--text-secondary)]">{VOLCANO_CAMERAS_SOURCE} · внешний источник, нужна сеть</span>
                  </span>
                </a>
              )}

              {/* Связь — только записанное у места (PlaceSafetyContacts). */}
              {contacts && <PlaceSafetyContacts contacts={contacts} />}
            </Section>
          )}

          {/* О МЕСТЕ — что это такое: текст, коренной контекст, показатели. */}
          {hasAbout && (
            <Section title="О месте" id={PLACE_ABOUT_ANCHOR}>
              {/* Летопись Камчатки: статья об истории места целиком — своей
                  страницей, как справочник рыб (владелец 03.10). */}
              {place.chronicle.length > 0 && (
                <div className="mt-3 flex flex-col gap-2">
                  {place.chronicle.map((c) => (
                    <Link
                      key={c.slug}
                      href={`/letopis/${c.slug}`}
                      className="inline-flex items-center gap-2 text-sm font-medium text-[var(--ocean)] hover:underline"
                    >
                      <ScrollText className="w-4 h-4" aria-hidden="true" />
                      Летопись Камчатки: {c.title}
                    </Link>
                  ))}
                </div>
              )}

              {place.indigenous && <PlaceIndigenous indigenous={place.indigenous} />}

              <Plate>
                <PlaceFacts
                  locationType={place.locationType}
                  zone={place.zone}
                  safety={place.safety}
                  terrainType={place.safety.terrainType}
                />
              </Plate>
            </Section>
          )}

          {/* ЧТО ЗНАТЬ — безопасность как свойство места (§9, блок 6), сезон,
              эко-режим и след. Это подготовка, а не сводка «сейчас». Раздел
              есть всегда: в нём кнопка 112 (см. выше, у `hasNext`). */}
          <Section title="Что знать" id={PLACE_KNOW_ANCHOR}>
            <Plate>
              <PlaceSafety
                safety={place.safety}
                placeId={place.id}
                ownPermit={ownPermitOf(place.eco)}
                permitFree={permitNotRequired(place.eco)}
                contactsAbove={Boolean(contacts)}
              />
            </Plate>

            {hasSeason && (
              <PlaceSeason
                openFromDate={place.safety.openFromDate}
                openToDate={place.safety.openToDate}
                bestSeason={place.bestSeason}
                seasonalNotes={place.seasonalNotes}
              />
            )}

            {place.eco && <PlaceEco eco={place.eco} placeName={place.name} />}

            <PlaceLNT
              capacityPerDay={place.safety.capacityPerDay}
              capacitySource={place.safety.capacityPerDaySource ?? null}
              ecoZone={place.eco?.zone ?? null}
            />
          </Section>

          {/* КАК ДОБРАТЬСЯ — карта и подъезд. Расчёт дороги и пеший путь
              стоят выше, в правом столбце: до 14.09 они были разнесены по
              разным концам страницы, хотя отвечают на один вопрос.
              Чужих навигаторов здесь нет с 13.09 (решение владельца). */}
          <Section title="Как добраться" id={PLACE_GETTING_ANCHOR}>
            {/* Текст — из данных карточки, собирает lib/places/access-text
                (решение владельца 02.10): расстояние и сторона от города,
                записанный access_info, маршруты с километрами, МЧС,
                территория, туры. Рисуется здесь, а не в PlaceAccess: тот
                грузится без SSR, а текст обязан быть в первом HTML. */}
            <p className="text-[var(--text-secondary)] leading-relaxed" style={{ fontSize: '17px', lineHeight: '1.7', maxWidth: '68ch' }}>
              {composeAccessText({
                name: place.name,
                lat: place.lat,
                lng: place.lng,
                district: place.district,
                zone: place.zone,
                accessInfo: place.accessInfo,
                routes: place.routes,
                registrationRequired: place.safety.registrationRequired,
                eco: place.eco ? { zone: place.eco.zone, permitRequired: place.eco.permitRequired } : null,
                toursCount: place.tours.length,
              }).join(' ')}
            </p>
            {/* Блок «на карте» — только у мест из lib/seo/place-search-meta с
                полем mapNote (Сыщик 28.11, GSC «кроноцкое озеро на карте»). */}
            {mapNote && mapRef && (
              <PlaceMapNote name={place.name} lat={place.lat} lng={place.lng} mapRef={mapRef} note={mapNote} />
            )}
            <PlaceAccess
              placeId={place.id}
              name={place.name}
              lat={place.lat}
              lng={place.lng}
              nearbyMarkers={place.nearby}
            />
          </Section>

          {/* ДАЛЬШЕ — куда идти с этой страницы. Коммерция остаётся на
              странице тура, здесь только переходы (§9, блок 11). */}
          {hasNext && (
            <Section title="Дальше" id={PLACE_NEXT_ANCHOR}>
              {place.routes.length > 0 && <PlaceRoutes routes={place.routes} placeId={place.id} />}
              {showTours && (
                <PlaceTours
                  tours={place.tours}
                  state={toursState}
                  day={place.toursDay ?? offerOrderDay()}
                  placeName={place.name}
                />
              )}
              {place.nearby.length > 0 && <PlaceNearby nearby={place.nearby} placeId={place.id} />}
            </Section>
          )}

          {/* ВОПРОСЫ И ОТВЕТЫ — для ИИ-поиска: те же факты, что выше, ответом на
              вопрос. Рисуется на сервере (не dynamic): блок обязан быть в
              первом HTML вместе с разметкой FAQPage. */}
          {faqItems.length > 0 && (
            <Section title="Вопросы и ответы" id={PLACE_FAQ_ANCHOR}>
              <FaqSection items={faqItems} heading={null} />
            </Section>
          )}

          {/* КУЗЬМИЧ — без обёртки раздела: у блока есть собственный
              заголовок «Кузьмич о месте», и второй над ним был бы тем же
              дублем, что «Как добраться» над «Как добраться». */}
          <div className="pt-10">
            <PlaceKuzmich
              placeId={place.id}
              placeName={place.name}
              kuzmichReview={place.kuzmichReview}
              // Тот же уровень дня, что у полосы «Сейчас» выше: одна оценка на
              // экране, а не две. Сборка общая с «Анализатором безопасности».
              advisory={advisoryForPlace(place)}
            />
          </div>

          {/*
            ОТ ЛЮДЕЙ — под раскрытием.

            Три из этих четырёх блоков рисуются ВСЕГДА, даже когда показывать
            нечего: «Отзывов пока нет», пустая лента фото и форма загрузки. На
            карточке с одним абзацем описания они занимали больше места, чем
            всё содержание вместе, и именно они делали страницу на 3270
            пикселей прокрутки.

            Раскрытие — нативное <details>: без JS, работает офлайн и не
            ломается при отказе гидрации. Ничего не спрятано насовсем —
            перенесено на один тап, который человек делает, когда ему это
            нужно, а не всем подряд.
          */}
          <details className="group mt-8 rounded-lg border border-[var(--border)] bg-[var(--bg-card)]">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-[var(--text-primary)]">
              Отзывы, фото и наблюдения туристов
              <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="space-y-6 border-t border-[var(--border)] px-4 py-5">
              <PlaceReviews placeId={place.id} reviews={place.reviews} summary={place.reviewsSummary} />

              {/* Одобренные фото ПЕРЕД формой загрузки: человек сначала видит,
                  куда попадёт его снимок, и только потом загружает. */}
              <PlaceUserPhotos placeId={place.id} />
              <div id={PLACE_PHOTO_UPLOAD_ANCHOR} className="scroll-mt-24">
                <PhotoUpload placeId={place.id} placeName={place.name} />
              </div>

              <PlaceFieldReports placeId={place.id} />
            </div>
          </details>

          {/* Footer */}
          <div className="pt-4 mb-24 md:mb-12">
            {/* Дата правки — в серверном HTML (аудит 20.11): подвал грузится
                только в браузере (ssr: false), и поисковик даты не видел.
                Подвал её больше не печатает — иначе строка вдвоём. */}
            <RecordModified value={place.updatedAt} className="text-xs text-[var(--text-muted)] mb-2" />
            <PlaceFooter
              sourceUrl={place.sourceUrl}
              sourceName={place.sourceName}
              updatedAt={null}
            />
          </div>

        </div>{/* /основной столбец */}
      </div>{/* /сетка карточки */}
      </main>

    </>
  );
}
