import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { tourClosure } from '@/lib/routes/closures';
import { closureWithNow } from '@/lib/safety/access-now-load';
import { notFound, permanentRedirect } from 'next/navigation';
import { capitalizeProperNames, tourMetaDescriptionOverride, tourSnippetDescription } from '@/lib/seo/tour-snippet';
import { brandedTitle, fitTitleRequired, TOUR_TITLE_TAILS } from '@/lib/seo/title-fit';
import { tourTitleTails } from '@/lib/seo/h1-templates';
import { cardDuration } from '@/lib/tours/card-facts';
import { loadTourCard, getTourReviews } from '@/lib/tours/tour-detail-query';
import { isServiceTour } from '@/lib/tours/service-tour';
import { tourPath } from '@/lib/tours/tour-url';
import { reachForTour } from '@/lib/partners/reach';
import TourDetailClient from './_TourDetailClient';
import { Footer } from '@/components/layout/Footer';
import TourSafetyToday from '@/components/tours/TourSafetyToday';
import TourParkVisitNote from '@/components/tours/TourParkVisitNote';
import { loadTourSafetyToday, safetyFoldSummary, shouldShowSafetyToday } from '@/lib/tours/tour-safety-today';
import { curatedTourFaq } from '@/lib/tours/tour-faq-curated';
import { withoutGroupSize } from '@/lib/tours/client-tour';
import { buildTourStructuredData } from '@/lib/seo/tour-structured-data';
import { tourHeroImage } from '@/lib/tours/hero-image';
import { tourPhotoCaptions, tourPhotoCreditLine } from '@/lib/tours/photo-credits';
import { countTourDates, offerAvailability } from '@/lib/tours/open-dates';
import { acceptsAnyDate, datesOnRequestLine, formSeasonNote, requestWindow, seasonWindowView } from '@/lib/tours/request-window';
import { tourKeepsSchedule } from '@/lib/seat-requests/service';
import { calendarRangeOf } from '@/lib/tours/season-words';
import { seasonDay } from '@/lib/tours/season';
import { kamchatkaToday } from '@/lib/seat-requests/core';
import { zhTourAlternatePath } from '@/lib/zh/content';
import { loadPlaceOffersForTour } from '@/lib/places/place-tours';
import { prefillQuery, splitPrefillId } from '@/lib/booking/request-prefill';
import { loadActiveTourPromotions, promotionView } from '@/lib/tours/tour-promotion';
import { newsChannelForRequest, type NewsChannelLink } from '@/lib/seo/news-channel';
import { readGuideRegistry } from '@/lib/guides/registry-read';
import { guidePerformerOf } from '@/lib/guides/registry-performer';
import { loadCompactDates } from '@/lib/tours/compact-dates-load';
import { loadRelatedTours } from '@/lib/tours/related-tours';
import { LandingCrossLink } from '@/components/landings/LandingCrossLink';
import { RelatedTours } from '@/components/tours/RelatedTours';
import { CompareSnapshotSave } from '@/components/tours/CompareSnapshotSave';
import { RecentViewRecorder } from '@/components/recent/RecentViewRecorder';
import { priceSum } from '@/lib/tours/price-label';
import { compareRowsOf, loadCompareFacts, loadComparePhotos } from '@/lib/tours/compare-load';
import { compareTable } from '@/lib/tours/compare-page';
import { snapshotsOfTable, type CompareSnapshot } from '@/lib/tours/compare-snapshots';

// Страница рендерится на каждый запрос: заголовки запроса (`headers()` ниже и
// в корневом layout) уже делают её динамической, а ответ уходит с no-store.
// Режим закреплён явно: ближайшие свободные даты (`loadCompactDates`) не должны
// попасть ни в ISR, ни в статический кэш — доступность не кэшируется.
export const dynamic = 'force-dynamic';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

/** Подписи — из единого словаря (lib/tours/labels), своих копий не держим. */
import { activityLabel } from '@/lib/tours/labels';
import { ogPhotoSrc } from '@/lib/images/variant';
import { jsonLdHtml } from '@/lib/seo/json-ld-html';
import { webPageModifiedJsonLd } from '@/lib/seo/record-modified';

interface Props {
  params: Promise<{ id: string }>;
}


async function getReviews(tourId: number) {
  return getTourReviews(tourId);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const tour = (await loadTourCard(id))?.tour;
  if (!tour) return { title: 'Тур не найден', robots: { index: false, follow: false } };
  // Служебный тур проверки оплаты открывается по прямой ссылке, но в поиск
  // не идёт (владелец 11.12.2026, «служебный убираем»).
  const serviceRobots = isServiceTour(tour) ? { robots: { index: false, follow: false } } : {};

  const activity = activityLabel(tour.activity_type);
  // Короткое описание у рыболовных туров — 43–83 знака (аудит SEO 29.09, Н11):
  // сниппет из одной фразы. Добираем из полного описания того же тура, режем
  // по предложению, а не посреди слова. Только данные тура, без сочинённого.
  const short = (tour.short_description ?? '').trim();
  // Запас без описаний — только из данных тура: «проверенного» лишь при
  // partners.is_verified = true, как отметка на самой карточке (аудит П6, #138).
  const byOperator = tour.operator_name
    ? `: тур ${tour.operator_verified === true ? 'проверенного оператора' : 'оператора'} ${tour.operator_name}`
    : '';
  // Короче 110 знаков (лид из нескольких предложений резался по первому) —
  // пересобираем из предложений той же карточки (lib/seo/tour-snippet, 12.12).
  const desc = tourSnippetDescription(short.length >= 110 ? short : [short, tour.description ?? ''].filter(Boolean).join(' '))
    || `${activity} на Камчатке${byOperator}. Программа, цена и заявка оператору на Ведаре.`;
  // Точечное описание под ширину сниппета (Сыщик 14.12), только метаданные.
  const descFinal = tourMetaDescriptionOverride((tour as { slug?: string | null }).slug) ?? desc;
  // Имена собственные в записи тура бывают строчными («Мыс маячный и
  // халактырский пляж»): в title и og:title — с заглавной, H1 не трогаем.
  const metaTitle = capitalizeProperNames(tour.title);

  // Кадр для OG — по общему правилу (обложка раньше галереи). До 02.10 это
  // правило стояло только в мёртвой копии страницы под /marketplace, а живая
  // страница брала tour_image напрямую: ровно та болезнь двух карточек (§11).
  const hero = tourHeroImage(tour.photos, tour.tour_image);
  const images = hero ? [{ url: ogPhotoSrc(hero) }] : [];

  // Пара ru ↔ zh-CN есть у каждого живого тура: китайская страница — факты
  // из базы, проза без перевода туда не кладётся (lib/zh/content).
  const zh = await zhTourAlternatePath(tour);

  return {
    // Хвост с полями записи (Сыщик 21.11, T3): срок, цена, оператор — что
    // заполнено и помещается; иначе прежний « — тур на Камчатке».
    title: brandedTitle(fitTitleRequired(metaTitle, [
      ...tourTitleTails({ duration: cardDuration(tour), basePrice: tour.base_price, priceUnit: tour.price_unit, operatorName: tour.operator_name }),
      ...TOUR_TITLE_TAILS,
    ])),
    description: descFinal,
    ...(isServiceTour(tour) ? {} : {
      alternates: {
        canonical: `${SITE}${tourPath(tour)}`,
        ...(zh ? { languages: { ru: `${SITE}${tourPath(tour)}`, 'zh-CN': `${SITE}${zh}`, 'x-default': `${SITE}${tourPath(tour)}` } } : {}),
      },
    }),
    openGraph: {
      title: metaTitle,
      description: descFinal,
      images,
      type: 'website',
      url: `${SITE}${tourPath(tour)}`,
    },
    ...serviceRobots,
  };
}

export default async function CatalogTourDetailPage({ params }: Props) {
  const { id: rawId } = await params;
  // Предзаполнение формы из ?date=/?guests= приходит только от динамического
  // двойника request/page.tsx (rewrite в next.config.js) как «<id>~<query>»:
  // сам ISR-маршрут адрес не читает и из кэша не выпадает.
  const { id, prefill } = splitPrefillId(rawId);
  const loaded = await loadTourCard(id);
  if (!loaded) notFound();
  const { tour } = loaded;
  // Пришли по числу, а у тура есть адрес — 308 на адрес: в выдаче и у
  // людей должен жить один адрес карточки (ЧПУ туров, 30.09).
  // Дата и число людей из ссылки идут следом, иначе форма открылась бы пустой.
  if (loaded.byId && tour.slug) permanentRedirect(`${tourPath(tour)}${prefillQuery(prefill)}`);
  // «К месту ещё N предложений» (слово владельца 29.10, «3 да») — по записанной
  // связи тура с местом; отказ загрузчик пишет в лог, строки тогда нет.
  // Акция оператора (слово владельца 17.11 «покажи») — пока идёт срок
  // бронирования по Камчатке; не прочиталась — блока нет, отказ в логе.
  const [reviews, dates, reach, placeOffers, promoRead, keepsSchedule, safetyToday, compactDates, related] = await Promise.all([
    getReviews(tour.id), countTourDates(tour.id), reachForTour(tour.id),
    loadPlaceOffersForTour({ id: tour.id, main_place_id: tour.main_place_id }),
    loadActiveTourPromotions(tour.id),
    // Ведёт ли тур календарь — для строки «Любая дата» тем же правилом, что
    // каталог и перепись сезонов (слово владельца 02.12 «1»). null — не смог
    // проверить: строки нет.
    tourKeepsSchedule(Number(tour.id)),
    // «Безопасность маршрута сегодня» — читается на каждый показ страницы,
    // не кэшируется (закрытия, тревоги, коды вулканов, погода). Отказ одного
    // чтения — строка «нет данных» именно про него, страница не падает.
    loadTourSafetyToday(tour),
    // Ближайшие даты под ценой: только даты и режим, без чисел мест; не кэшируется.
    loadCompactDates(tour.id),
    // «Похожие туры» (слово владельца 07.12, спецификация Эскиза): туры
    // витрины по месту, маршруту, виду; без цен. Отказ — блока нет, лог.
    loadRelatedTours({
      id: String(tour.id),
      activityType: tour.activity_type ?? null,
      mainPlaceId: tour.main_place_id == null ? null : String(tour.main_place_id),
      routeId: tour.route_id == null ? null : String(tour.route_id),
      seasonStart: tour.season_start ?? null,
      seasonEnd: tour.season_end ?? null,
    }),
  ]);
  // «Безопасность маршрута сегодня» — только когда за ней есть что сказать:
  // закрытие, предупреждение (в том числе без слов о закрытии — шторм, лавины,
  // пепел), записанный код KVERT или спокойный прочитанный статус. Серую
  // плашку без данных вместо неё не рисуем (макет Эскиза v2, слово владельца
  // 12.12): человека ведут спокойные ссылки на /weather и /svodka, а настоящее
  // закрытие по-прежнему красное и на виду. Правило — `shouldShowSafetyToday`
  // (ревью Эскиза #4319: при «парк не привязан» предупреждение не теряется).
  const safetyFold = safetyFoldSummary(safetyToday);
  const showSafetyToday = shouldShowSafetyToday(safetyToday, safetyFold);
  const promotions = promoRead.state === 'ok' ? promoRead.items.map(promotionView) : [];
  // Расписания нет, а оператору есть куда написать — первым путём на карточке
  // идёт запрос мест (04.10). «Не смог прочитать» (null) — не повод менять
  // путь: остаётся обычная заявка.
  const askSeatsFirst = dates?.recorded === 0 && reach?.reachable === true;
  // Даты без календаря — только по сезону (#2244, #2245): та же граница, что
  // у брони и запроса мест на сервере, — форма не даёт выбрать то, что
  // сервер отвергнет.
  const seasonInput = {
    season_start: tour.season_start, season_end: tour.season_end,
    duration_type: tour.duration_type, multi_day_count: tour.multi_day_count,
    duration_hours: tour.duration_hours == null ? null : Number(tour.duration_hours),
  };
  const seasonWindow = seasonWindowView(requestWindow(seasonInput, kamchatkaToday()));
  // Записанный сезон кончился, календаря нет (#3347): дата принимается любая,
  // и форма говорит, что о следующем сезоне в данных нет ни слова.
  const seasonNote = formSeasonNote(seasonInput, dates === null ? null : dates.recorded, kamchatkaToday());
  // Календаря и окна сезона нет — заявка на любую дату, места подтвердит
  // оператор: та же строка, что на карточке каталога.
  const anyDate = acceptsAnyDate({ ...seasonInput, keeps_schedule: keepsSchedule }, kamchatkaToday());
  // Расписания нет — блок дат говорит, как назвать дату, а не «свободных дат нет».
  const datesOnRequest = compactDates.mode === 'none'
    ? datesOnRequestLine({ ...seasonInput, keeps_schedule: keepsSchedule }, kamchatkaToday())
    : null;

  const structuredData = buildTourStructuredData(tour, reviews, {
    canonicalUrl: `${SITE}${tourPath(tour)}`,
    siteUrl: SITE,
    activityLabel: activityLabel(tour.activity_type),
    availability: offerAvailability(dates, requestWindow(seasonInput, kamchatkaToday())),
  });
  // Заявка как действие для агентов (schema.org ReserveAction): запрос
  // оператору, не мгновенная бронь.
  (structuredData as Record<string, unknown>).potentialAction = {
    '@type': 'ReserveAction',
    name: 'Оставить заявку на тур (оператор подтвердит)',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: `${SITE}${tourPath(tour)}?date={date}&guests={guests}#booking`,
      actionPlatform: ['https://schema.org/DesktopWebPlatform', 'https://schema.org/MobileWebPlatform'],
    },
  };

  // Дата правки — узлом WebPage в том же @graph: у TouristTrip и Product
  // нет dateModified (lib/seo/record-modified, аудит 20.11). Поля нет — узла нет.
  const pageLd = webPageModifiedJsonLd({
    url: `${SITE}${tourPath(tour)}`,
    name: tour.title,
    dateModified: tour.updated_at,
    mainEntityId: `${SITE}${tourPath(tour)}#trip`,
  });
  const graph = (structuredData as { '@graph'?: unknown[] })['@graph'];
  if (pageLd && Array.isArray(graph)) {
    const { '@context': _ctx, ...node } = pageLd;
    void _ctx;
    graph.push(node);
  }

  // Новостной канал подвала: канал MAX для всех. Считается здесь, на
  // сервере: клиентская карточка заголовков не читает. HTML карточки отдаётся
  // с no-store, а заголовки в корневом layout делают маршрут рендером на
  // запрос — один снимок со ссылкой канала на час для всех стран не кэшируется.
  const newsChannel: NewsChannelLink = newsChannelForRequest(await headers());

  // Размер группы в браузер не идёт вовсе — ни в HTML, ни в RSC-пейлоад
  // (слово владельца 04.12, страница тура; условие Сыщика; #3954). Поля
  // читает только сервер: предел заявки судит бронь (lib/bookings/reserve) и
  // запрос мест (lib/seat-requests/service), а не клиентская форма.
  // Даты сезона уходят в браузер днями-строками, а не Date: иначе пояс посетителя
  // сдвигал день на единицу (см. seasonDay).
  // 235-ФЗ: тур продаёт сам гид — строка реестра или (после 01.03.2027 без
  // сверенной записи) нейтральная подпись. Не гид / не прочиталось — null:
  // блок «Кто проводит» прежний.
  const guideReg = await readGuideRegistry([String(tour.operator_id)]);
  const guidePerformer = guidePerformerOf(guideReg, String(tour.operator_id));
  // Снимок тура для сравнения без сети: те же клетки, что на /catalog/compare,
  // без чисел людей и размера группы. Отказ базы снимок не делает и страницу не ломает.
  const compareSnapshot: CompareSnapshot | null = await (async () => {
    const id = Number(tour.id);
    if (!Number.isInteger(id) || id <= 0) return null;
    try {
      const [facts, photos] = await Promise.all([
        loadCompareFacts([id]),
        loadComparePhotos([id]).catch(() => new Map<number, string>()),
      ]);
      const f = facts.get(id);
      if (!f) return null;
      const today = kamchatkaToday();
      const rows = await compareRowsOf([f], { people: null, today, price: false, slot: false });
      return snapshotsOfTable(compareTable(rows, { today, photos }), new Date().toISOString())[0] ?? null;
    } catch {
      return null;
    }
  })();

  const recentPhoto = tourHeroImage(tour.photos, tour.tour_image) ?? null;
  const recentCaption = recentPhoto ? tourPhotoCreditLine(tourPhotoCaptions([recentPhoto], tour.operator_photo_credits)) : null;
  const recentPhotoAuthor = recentCaption ? recentCaption.slice('Фото: '.length) : null;

  const clientTour = {
    ...withoutGroupSize(tour),
    season_start: seasonDay(tour.season_start),
    season_end: seasonDay(tour.season_end),
  };

  return (
    <>
      {!isServiceTour(tour) && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(structuredData) }}
        />
      )}
      <CompareSnapshotSave snapshot={compareSnapshot} />
      <RecentViewRecorder view={Number(tour.id) > 0 ? {
        kind: 'tour',
        id: String(tour.id),
        tourId: Number(tour.id),
        href: tourPath({ id: Number(tour.id), slug: (tour as { slug?: string | null }).slug ?? null }),
        title: tour.title,
        photo: recentPhoto,
        photoAuthor: recentPhotoAuthor,
        meta: [cardDuration(tour as Parameters<typeof cardDuration>[0]), priceSum(tour.base_price)].filter(Boolean).join(' · ') || null,
      } : null} />
      <TourDetailClient guidePerformer={guidePerformer} compactDates={compactDates} footer={<Footer newsChannel={newsChannel} />} prefill={prefill} tour={clientTour} safetyToday={<><TourParkVisitNote parks={safetyToday.federalParks} />{showSafetyToday && <TourSafetyToday data={safetyToday} />}</>} curatedFaq={curatedTourFaq({ id: tour.id, slug: (tour as { slug?: string | null }).slug ?? null })} reviews={reviews} askSeatsFirst={askSeatsFirst} seasonWindow={seasonWindow} seasonNote={seasonNote} anyDate={anyDate} datesOnRequest={datesOnRequest} placeOffers={placeOffers} calendarRange={calendarRangeOf(dates?.first, dates?.last)} promotions={promotions} closure={await closureWithNow(tourClosure((tour as { slug?: string | null }).slug))} relatedTours={<RelatedTours items={related} />} crossLink={(tour as { slug?: string | null }).slug ? <LandingCrossLink path={`/catalog/tours/${(tour as { slug?: string | null }).slug}`} /> : null} />
    </>
  );
}
