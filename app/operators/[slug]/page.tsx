import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { ChevronRight, MapPin, BadgeCheck, MessageCircle, Fish, Home, Calendar, Users, Star, Shield, Phone, Send } from 'lucide-react';
import { Header } from '@/components/layout/Header';
import { OperatorRating } from '@/components/operator/OperatorRating';
import { query } from '@/lib/database';
import type { OperatorProfileRow, OperatorPageTourRow } from '@/lib/types/db-rows';
import { ACTIVE_CONSENT_JSON_SQL, parseActiveConsent } from '@/lib/partners/material-consent';
import { tourOpenByLinkSql } from '@/lib/tours/public-visibility';
import { priceUnitLabel } from '@/lib/tours/labels';
import { cardDuration } from '@/lib/tours/card-facts';
import { plural } from '@/lib/home/data-freshness';
import {
  extractServices, extractFeatures, extractContacts, extractFaq,
  extractGallery, extractLegalInfo,
} from '@/lib/operators/profile-parse';
import { tourPhotoPosition } from '@/lib/tours/photo-focus';
import { tourPath } from '@/lib/tours/tour-url';
import { defaultOgImages } from '@/lib/seo/og-image';
import { operatorMetaDescription } from '@/lib/seo/operator-meta';
import { brandedTitle, fitTitleRequired, OPERATOR_TITLE_TAILS } from '@/lib/seo/title-fit';
import { metaDescription } from '@/lib/seo/meta-description';
import { operatorOrgId } from '@/lib/seo/tour-structured-data';
import { JsonLd } from '@/components/seo/JsonLd';
import { OperatorGallery } from '@/components/operator/OperatorGallery';
import { OperatorLegalInfo } from '@/components/operator/OperatorLegalInfo';
import { OperatorLeadForm } from '@/components/operators/OperatorLeadForm';
import { carrierPagePath } from '@/lib/transfers/charter-format';
import { rentalPagePath } from '@/lib/rental/rental-format';
import { publicPartnerSql } from '@/lib/partners/test-profile';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { tourPhotoCaptions } from '@/lib/tours/photo-credits';
import { landingHeroTiles, landingHeroLine, landingWho, landingText, kamchatkaDayKey, dropPeopleCount } from '@/lib/operators/landing-hero';
import { landingServices, landingFeatures, landingFaq } from '@/lib/operators/landing-operator-text';
import { landingTourGroups } from '@/lib/operators/landing-tours';
import { LeadStickyBar } from '@/components/operators/LeadStickyBar';
import { loadLandingPlaces, operatorReviewCountSql } from '@/lib/operators/landing-places';
import { LandingPlaces, LandingMchs } from '@/components/operators/LandingPlaces';
import PartnerContactLink from '@/components/operators/PartnerContactLink';
import { kuzmichTelegramHref, kuzmichMaxHref } from '@/lib/kuzmich/start-context';
import { splitAboutLegal, splitFeaturesLegal, legalPaymentLine, stripSmallGroups } from '@/lib/operators/landing-legal-text';
import { ogPhotoSrc, photoSrc, photoSrcSet } from '@/lib/images/variant';

export const dynamic = 'force-dynamic';

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://vedarai.ru';

type Params = { slug: string };

function parseScore(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Целое число не меньше нуля из строки или числа базы; иначе null («не знаем»). */
function countOrNull(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function parseCount(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Подпись категории на карточке: сырое `transfer` человеку ничего не говорит. Прочие — как в базе. */
// prod-check 117 (13.10): бейдж в герое печатал сырое «operator» — ключ категории
// вместо слова. Неизвестный ключ по-прежнему печатается как есть, не прячется.
const CATEGORY_LABEL: Record<string, string> = {
  operator: 'Туроператор', transfer: 'Перевозчик', guide: 'Гид', stay: 'Жильё', gear: 'Прокат', agent: 'Агент',
  cars: 'Прокат автомобилей',
};

const ICON_MAP: Record<string, React.ElementType> = {
  Shield, Fish, Home, Calendar, Users, Star, MapPin, Phone,
};

// ─────────────────────────────────────────────────────────────────────────────

async function getOperatorProfile(slug: string): Promise<OperatorProfileRow | null> {
  const aliases = slug === 'fishingkam'
    ? ['fishingkam', 'kamchatskaya-rybalka']
    : slug === 'kamchatskaya-rybalka'
      ? ['kamchatskaya-rybalka', 'fishingkam']
      : [slug];

  const result = await query<OperatorProfileRow>(
    `SELECT id, slug, name, category, description, short_description,
            hero_image, logo_image, gallery, gallery_credits, services, features, faq, season_info,
            reviews_data, contacts, location, legal_info, contact,
            rating::text, review_count::text, is_verified, experience_years, photo_url,
            -- Живые отзывы о турах компании (часть 4 шаблона): счёт partners.review_count
            -- с миграции 1101 никто не пересчитывает, и «отзывов нет» по нему было бы неправдой.
            ${operatorReviewCountSql('partners')} AS tour_review_count,
            registry_status, registry_number,
            to_char(registry_checked_at AT TIME ZONE 'Asia/Kamchatka', 'DD.MM.YYYY') AS registry_checked_at,
            created_at::text,
            ${ACTIVE_CONSENT_JSON_SQL('partners')} AS materials_consent
     FROM partners
     WHERE slug = ANY($1) AND ${publicPartnerSql('')}
     ORDER BY CASE
       WHEN slug = $2 THEN 0
       WHEN slug = 'kamchatskaya-rybalka' THEN 1
       WHEN slug = 'fishingkam' THEN 2
       ELSE 3
     END
     LIMIT 1`,
    [aliases, slug]
  );

  return result.rows[0] ?? null;
}

/**
 * Туры оператора на витрине. До 29.09 страница оператора не показывала его
 * туров вовсе: турист видел описание базы и цены «от», но дойти отсюда до
 * брони было нельзя. Шлюз — прямой ссылки (`tourOpenByLinkSql`): черновик и
 * снятый с витрины тур здесь не появляются. Компания на паузе (23.11,
 * lib/operators/site-pause) из списка /operators убрана, но её страница по
 * ссылке открывается со своими турами: это её витрина, не общая.
 */
async function getOperatorTours(operatorId: string): Promise<OperatorPageTourRow[]> {
  const result = await query<OperatorPageTourRow>(
    `SELECT ot.id::text AS id, ot.slug, ot.title, ot.short_description,
            ot.base_price::text AS base_price, ot.price_unit,
            ot.duration_type, ot.multi_day_count, ot.duration_hours::text AS duration_hours,
            to_char(ot.season_start, 'DD.MM.YYYY') AS season_start,
            to_char(ot.season_end, 'DD.MM.YYYY') AS season_end,
            ot.photos, ot.tour_image
       FROM operator_tours ot
      WHERE ot.operator_id::text = $1::text AND ${tourOpenByLinkSql('ot')}
      ORDER BY (ot.pinned_at IS NULL), ot.pinned_at, ot.season_start NULLS LAST, ot.id`,
    [operatorId]
  );
  return result.rows;
}

/** +79001234567 → «+7 900 123-45-67»; незнакомая форма — как записана. */
function formatPhone(raw: string): string {
  const d = raw.replace(/[^\d+]/g, '');
  const m = d.match(/^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/);
  return m ? `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}` : raw;
}

function tourPriceText(t: OperatorPageTourRow): string {
  const price = t.base_price === null ? NaN : Number.parseFloat(t.base_price);
  if (!Number.isFinite(price) || price <= 0) return 'Цена по запросу';
  return `${Math.round(price).toLocaleString('ru-RU')} ₽ ${priceUnitLabel(t.price_unit)}`;
}

function tourImage(t: OperatorPageTourRow): string | null {
  return t.photos?.[0] ?? t.tour_image ?? null;
}

/**
 * Срок тура одной строкой: «01.07.2026 — 30.09.2026 · 3 дня». Длительность —
 * та же подпись, что на карточке тура (`cardDuration`): записанные часы и дни
 * правила брони, а не один `duration_type` (ревью #4182).
 */
function tourWhen(t: OperatorPageTourRow): string | null {
  const season = t.season_start && t.season_end ? `${t.season_start} — ${t.season_end}` : null;
  return [season, cardDuration(t)].filter(Boolean).join(' · ') || null;
}

/**
 * Подписи галереи и главного снимка — только записанный автор из
 * partners.gallery_credits (lib/tours/photo-credits). Исключения: снимки
 * «Камчатской рыбалки» без подписей, пока владелец не скажет иначе (05.12:
 * «это фото камчатской рыбалки оставляем как есть»); снимок самого владельца
 * (подпись «владелец…») — без подписи и с пустым alt.
 */
const NO_GALLERY_CREDITS_SLUGS = new Set(['fishingkam', 'kamchatskaya-rybalka']);
function galleryCaptions(slug: string, images: readonly string[], credits: unknown): (string | null)[] {
  if (NO_GALLERY_CREDITS_SLUGS.has(slug)) return images.map(() => null);
  return tourPhotoCaptions(images, credits).map((c) => (c && /владел/i.test(c) ? null : c));
}
function isOwnerPhotoCredit(credits: unknown, image: string | null): boolean {
  if (!image || !credits || typeof credits !== 'object') return false;
  const c = (credits as Record<string, unknown>)[image];
  return typeof c === 'string' && /владел/i.test(c);
}

/** Главная карточка тура: снимок с подписью автора, название, срок, короткое описание без размера группы, цена. */
function MainTourCard({ tour: t, credits }: { tour: OperatorPageTourRow; credits: unknown }) {
  const img = tourImage(t);
  // Подпись — только записанная (partners.gallery_credits); нет записи — нет подписи.
  const credit = img ? tourPhotoCaptions([img], credits)[0] : null;
  const when = tourWhen(t);
  const blurb = dropPeopleCount((t.short_description ?? '').trim()).text;
  return (
    <Link href={tourPath(t)} className={`group block bg-[var(--bg-hover)] rounded-lg overflow-hidden hover:ring-1 hover:ring-[var(--accent)] transition-all duration-200${img ? ' lg:grid lg:grid-cols-2' : ''}`}>
      {img && (
        <div className="relative h-48 sm:h-64 lg:row-span-2 lg:h-72">
          {/* alt пустой: название тура — текст этой же ссылки, диктор не читает его дважды. */}
          <Image src={photoSrc(img, 640)} alt="" fill className="object-cover" style={{ objectPosition: tourPhotoPosition(img) }} sizes="(max-width: 1024px) 100vw, 1100px" />
        </div>
      )}
      {credit && <p className="text-xs text-[var(--text-muted)] px-4 pt-2">{credit}</p>}
      <div className="p-4 space-y-1.5 lg:p-6">
        <p className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] text-balance">{t.title}</p>
        {when && <p className="text-xs text-[var(--text-muted)]">{when}</p>}
        {blurb && <p className="text-sm text-[var(--text-secondary)] line-clamp-3">{blurb}</p>}
        <p className="text-sm font-medium text-[var(--accent)]">{tourPriceText(t)}</p>
      </div>
    </Link>
  );
}

/** Компактная строка тура: миниатюра, название, срок, цена. Вся строка — ссылка на тур. */
function TourRow({ tour: t }: { tour: OperatorPageTourRow }) {
  const img = tourImage(t);
  const when = tourWhen(t);
  return (
    <Link href={tourPath(t)} className="group flex items-center gap-3 py-3" style={{ minHeight: 44 }}>
      <div className="relative w-16 h-16 shrink-0 rounded-lg overflow-hidden bg-[var(--bg-hover)]">
        {img
          ? <Image src={photoSrc(img, 320)} alt="" fill className="object-cover" style={{ objectPosition: tourPhotoPosition(img) }} sizes="64px" />
          : <MapPin className="w-5 h-5 m-auto mt-5 text-[var(--text-muted)]" aria-hidden />}
      </div>
      {/* Цена — в столбце текста, под названием: справа от него на 390 px она
          оставляла названию меньше 100 px. */}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] line-clamp-2">{t.title}</p>
        {when && <p className="text-xs text-[var(--text-muted)]">{when}</p>}
        <p className="text-sm font-medium text-[var(--accent)]">{tourPriceText(t)}</p>
      </div>
    </Link>
  );
}

/**
 * Эскиз 14.12 (PASS #4350): у «Местечка» главное фото — тот же вертолёт, что на
 * первой карточке тура. Пока в базе стоит этот снимок, показываем другой кадр
 * этой же компании без людей (цветы и вулкан, облёт Вилючинского, Мутновского и Горелого, из её галереи).
 * Кадр самой компании сменился — показываем его. «Камчатской рыбалки» не касается.
 */
function displayHero(slug: string, stored: string | null): string | null {
  return slug === 'mestechko' && stored?.includes('/mestechko/kurilskoe-ozero-01.')
    ? stored.replace('/mestechko/kurilskoe-ozero-01.', '/mestechko/oblet-vilyuchinskiy-mutnovskiy-gorelyy-02.')
    : stored;
}

export async function generateMetadata(
  { params }: { params: Promise<Params> }
): Promise<Metadata> {
  const { slug } = await params;
  const profile = await getOperatorProfile(slug);

  if (!profile) {
    return {
      title: 'Оператор не найден',
      robots: { index: false, follow: true },
    };
  }

  const title = fitTitleRequired(profile.name, OPERATOR_TITLE_TAILS);
  // Описание для поисковиков — тоже без размера группы: оно уходит в браузер (задание Фло 05.12).
  const description = operatorMetaDescription({
    name: profile.name,
    short_description: landingText(profile.short_description),
    description: landingText(profile.description),
  });

  return {
    title: brandedTitle(title),
    description,
    alternates: { canonical: `${SITE}/operators/${profile.slug}` },
    openGraph: {
      title,
      description,
      url: `${SITE}/operators/${profile.slug}`,
      siteName: 'Ведар',
      locale: 'ru_RU',
      type: 'website',
      // Нет своего снимка — картинка сайта: `undefined` снимал og:image вовсе
      // (аудит 01.10, /operators/kamchatka-rafting).
      images: profile.hero_image ? [{ url: ogPhotoSrc(displayHero(profile.slug, profile.hero_image) as string) }] : defaultOgImages(),
    },
  };
}

export default async function OperatorProfilePage(
  { params }: { params: Promise<Params> }
) {
  const { slug } = await params;

  if (!slug || slug.length > 100) notFound();

  const profile = await getOperatorProfile(slug);
  if (!profile) notFound();
  // Перевозчик — не туроператор: у него своя страница по стандарту карточки
  // трансфера (13.10). Здесь он открывался шаблоном туроператора — с подписью
  // «Проверенный оператор», FAQ про туры и без формы заказа машины. Старые
  // ссылки и короткий адрес vedarai.ru/<slug> (rewrite сюда) ведут туда.
  if (profile.category === 'transfer') permanentRedirect(carrierPagePath(profile.slug));
  // Прокат автомобилей — тоже не туроператор (23.10): машина без водителя за
  // сутки, своя страница с прайсом и заявкой.
  if (profile.category === 'cars') permanentRedirect(rentalPagePath(profile.slug));

  // Тексты оператора — без размера группы (часть 4 шаблона, lib/operators/landing-operator-text).
  // «для небольших групп» снимается во всех текстах оператора на странице (ревью Bugbot #4350).
  const services  = landingServices(extractServices(profile.services)).map((x) => ({
    ...x,
    title: stripSmallGroups(x.title),
    ...(x.desc ? { desc: stripSmallGroups(x.desc) } : {}),
    ...(x.includes ? { includes: x.includes.map(stripSmallGroups) } : {}),
  }));
  const features  = landingFeatures(extractFeatures(profile.features));
  const contacts  = extractContacts(profile.contacts);
  const legalInfo = extractLegalInfo(profile.legal_info);
  const rating     = parseScore(profile.rating);
  const reviewCount = parseCount(profile.review_count);
  // Не прочиталось — null: «отзывов нет» тогда не утверждается.
  const experienceYears = profile.category === 'guide' ? countOrNull(profile.experience_years) : null;
  // Все снимки: сетка показывает шесть, просмотрщик листает все (OperatorGallery).
  const gallery   = extractGallery(profile.gallery);
  const faq       = landingFaq(extractFaq(profile.faq)).map((x) => ({ q: stripSmallGroups(x.q), a: stripSmallGroups(x.a) }));

  const storedHero = displayHero(profile.slug, profile.hero_image ?? gallery[0] ?? null);
  // Места туров и их статусы читаются вместе с турами; отказ мест страницу не роняет (третий исход).
  const [tours, landingPlaces] = await Promise.all([getOperatorTours(profile.id), loadLandingPlaces(profile.id)]);
  // Ни обложки, ни снимков галереи у компании нет — на первом экране стоял
  // пустой серый прямоугольник со значком метки (Андрей Запорожец, проверка
  // 390×844 19.12). Тогда обложкой служит снимок первого её тура, у которого
  // снимок есть: это её собственный кадр, уже показанный ниже в «Турах».
  const tourHero = storedHero ? null : tours.map(tourImage).find((u): u is string => Boolean(u && u.trim())) ?? null;
  const heroImage = storedHero ?? tourHero;
  // Подпись автора обложки из снимка тура — та же записанная, что у главной
  // карточки тура; у снимков «Камчатской рыбалки» подписей нет (05.12).
  const heroCredit = !heroImage ? null
    : tourHero ? (NO_GALLERY_CREDITS_SLUGS.has(profile.slug) ? null : tourPhotoCaptions([heroImage], profile.gallery_credits)[0] ?? null)
    : galleryCaptions(profile.slug, [heroImage], profile.gallery_credits)[0];
  const galleryCaptionList = galleryCaptions(profile.slug, gallery, profile.gallery_credits);
  const heroTiles = landingHeroTiles(tours, kamchatkaDayKey(new Date()));
  const { line: heroLineRaw, about: aboutRaw } = landingHeroLine(profile.short_description, profile.description);
  // «для небольших групп» — тоже о размере группы, хотя числа нет (редизайн 14.12).
  const heroLine = heroLineRaw ? stripSmallGroups(heroLineRaw) || null : null;
  // Договор и оплата — один раз, в «Юридической информации» (редизайн 14.12).
  const aboutSplit = splitAboutLegal(aboutRaw);
  const aboutText = aboutSplit.about;
  const featuresSplit = splitFeaturesLegal(features);
  const featureItems = featuresSplit.features;
  const legalPayment = legalPaymentLine([...aboutSplit.moved, ...featuresSplit.moved]);
  const who = landingWho(profile.category);
  const tourGroups = landingTourGroups(tours);

  // Организация оператора — тот же @id, на который ссылаются provider и
  // seller в разметке его туров (lib/seo/tour-structured-data, аудит 01.10).
  const pageUrl = `${SITE}/operators/${profile.slug}`;
  // Первое НЕПУСТОЕ: `??` пропускал '' и оставлял организацию без описания (Н14).
  // Без размера группы — как на самой странице (задание Фло 05.12).
  const orgDescription = [profile.short_description, profile.description].map(landingText).find(Boolean) ?? null;
  const orgJsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': operatorOrgId(SITE, profile.slug),
    name: profile.name,
    url: pageUrl,
    ...(orgDescription ? { description: metaDescription(orgDescription, 500) } : {}),
    ...(profile.logo_image
      ? { logo: profile.logo_image.startsWith('http') ? profile.logo_image : `${SITE}${profile.logo_image.startsWith('/') ? '' : '/'}${profile.logo_image}` }
      : {}),
  };

  return (
    <div className="bg-[var(--bg-primary)] text-[var(--text-primary)] min-h-[100dvh]">
      <JsonLd data={orgJsonLd} />
      {/* Телефон заранее качает лёгкую .320.webp главного снимка (LCP). */}
      {heroImage && photoSrcSet(heroImage) && photoSrc(heroImage, 320) !== heroImage && (
        <link rel="preload" as="image" href={photoSrc(heroImage, 320)} media="(max-width: 640px)" fetchPriority="high" />
      )}
      <Header />
      <main className="pt-16">
        <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10 py-8 space-y-6">

          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
            <Link href="/" className="hover:text-[var(--accent)]">Главная</Link>
            <ChevronRight className="w-3.5 h-3.5" />
            <Link href="/operators" className="hover:text-[var(--accent)]">Операторы</Link>
            <ChevronRight className="w-3.5 h-3.5" />
            <span>{profile.name}</span>
          </div>

          {/* Первый экран (задание Фло 05.12, шаблон лендинга компании): снимок
              с подписью автора, имя, категория, одна строка о том, что водит,
              три плитки из туров, одна кнопка заявки и оговорка «не бронь».
              Длинное описание — ниже. Значка «Проверенный оператор» нет: его
              ставили всем проверенным, а что проверено, страница не раскрывала
              (то же правило, что сняло «Проверен платформой» с карточки тура,
              #4132). Отметка реестра остаётся — она называет реестр и номер. */}
          {/* Мобильный первый экран (редизайн 14.12, одобрен Андреем): снимок
              ~180 px, логотип рядом с названием, кнопка заявки и «Туры ↓» — в
              первых 844 px. Главный снимок — из нарезанных WebP, на телефоне
              берётся .320.webp (тот же приём, что у туров). */}
          <section className="ds-card p-4 sm:p-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
              <div className="lg:order-2">
                <figure>
                  <div className="relative w-full h-[180px] sm:h-80 rounded-lg overflow-hidden bg-[var(--bg-hover)] border border-[var(--border)]">
                    {heroImage ? (
                      <picture>
                        {/* Телефон берёт лёгкую .320.webp (плитка ~340 px), планшет — .640.webp;
                            нет нарезанных копий — остаётся src ниже. */}
                        {photoSrcSet(heroImage) && photoSrc(heroImage, 320) !== heroImage && (
                          <source media="(max-width: 640px)" srcSet={photoSrc(heroImage, 320)} type="image/webp" />
                        )}
                        {photoSrcSet(heroImage) && (
                          <source media="(max-width: 1024px)" srcSet={photoSrc(heroImage, 640)} type="image/webp" />
                        )}
                      <img
                        src={photoSrcSet(heroImage) ? photoSrc(heroImage, 640) : heroImage}
                        srcSet={photoSrcSet(heroImage)}
                        sizes="(max-width: 640px) 92vw, (max-width: 1024px) 100vw, 50vw"
                        alt={isOwnerPhotoCredit(profile.gallery_credits, heroImage) ? '' : profile.name}
                        fetchPriority="high"
                        className="absolute inset-0 w-full h-full object-cover"
                        style={{ objectPosition: tourPhotoPosition(heroImage) }}
                      />
                      </picture>
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[var(--text-muted)]">
                        <MapPin className="w-10 h-10" />
                      </div>
                    )}
                  </div>
                  {heroCredit && <figcaption className="text-xs text-[var(--text-muted)] mt-1.5">{heroCredit}</figcaption>}
                </figure>
              </div>
              <div className="lg:order-1">
                <div className="flex items-center gap-3 mb-3">
                  {profile.logo_image && (
                    <div className="relative w-14 h-14 sm:w-20 sm:h-20 shrink-0 rounded-xl overflow-hidden bg-black border border-[var(--border)]">
                      <Image src={photoSrc(profile.logo_image, 320)} alt={`Логотип ${profile.name}`} fill className="object-contain" sizes="80px" />
                    </div>
                  )}
                  <h1 className="ds-h1 min-w-0">{profile.name}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-3 mb-3">
                  {profile.category && <span className="ds-badge">{CATEGORY_LABEL[profile.category] ?? profile.category}</span>}
                  {profile.registry_status === 'verified' && (
                    <span
                      className="inline-flex items-center gap-1 text-sm text-[var(--ocean)]"
                      title={
                        profile.registry_number
                          ? `Реестровый номер: ${profile.registry_number}`
                          : 'Найден в официальном реестре туроператоров visitkamchatka.ru'
                      }
                    >
                      <BadgeCheck className="w-4 h-4" /> В официальном реестре
                    </span>
                  )}
                </div>
                {heroLine && (
                  <p className="text-[var(--text-secondary)] mb-3">{heroLine}</p>
                )}
                {heroTiles.length > 0 && (
                  <dl className="flex flex-wrap gap-2 mb-3">
                    {heroTiles.map((tile) => (
                      // Число сверху, подпись под ним: «14 / туров», а не «туров / 14».
                      <div key={tile.caption} className="flex flex-col-reverse flex-auto bg-[var(--bg-hover)] rounded-lg p-3">
                        <dt className="text-xs text-[var(--text-muted)]">{tile.caption}</dt>
                        <dd className="text-sm font-semibold text-[var(--text-primary)] mb-0.5">{tile.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {/* Отзывов нет — пустой строки «— нет отзывов» нет (редизайн 14.12). */}
                {reviewCount > 0 && (
                  <div className="mb-3">
                    <OperatorRating rating={rating} reviewCount={reviewCount} size="lg" trend={null} />
                  </div>
                )}
                {/* Заявка-разговор, не бронь: бронь живёт на карточке тура (владелец 02.10). */}
                <div className="flex flex-wrap items-center gap-2">
                  <a id="hero-lead-button" href="#lead-form" className="ds-btn ds-btn-primary inline-flex items-center gap-2" style={{ minHeight: 48 }}>
                    <Send className="w-4 h-4" /> Оставить заявку
                  </a>
                  {tourGroups.main && (
                    <a href="#tours" className="ds-btn ds-btn-secondary inline-flex items-center gap-1" style={{ minHeight: 48 }}>
                      Туры <span aria-hidden>↓</span>
                    </a>
                  )}
                </div>
                <p className="text-sm text-[var(--text-secondary)] mt-3">
                  Заявка — не бронь: {who.nom} свяжется и подтвердит дату и цену.
                  {platformAcceptsPayments() ? '' : ` Оплата — напрямую ${who.dat}.`}
                </p>
                {/* Мессенджеры — вторым рядом (вариант 1 владельца 05.12: форма
                    главная, мессенджеры вторыми кнопками). Кузьмич открывается с
                    турами этой компании (start-параметр, #4154); данных человека в
                    ссылке нет. Сплошные кнопки, без стекла. */}
                <div className="flex flex-wrap gap-2 mt-3">
                  <a href={kuzmichTelegramHref({ kind: 'partner', slug: profile.slug })} target="_blank" rel="noopener noreferrer" className="ds-btn ds-btn-secondary inline-flex items-center gap-2 text-sm" style={{ minHeight: 44 }}>
                    <MessageCircle className="w-4 h-4" aria-hidden /> Спросить в Telegram
                  </a>
                  <a href={kuzmichMaxHref({ kind: 'partner', slug: profile.slug })} target="_blank" rel="noopener noreferrer" className="ds-btn ds-btn-secondary inline-flex items-center gap-2 text-sm" style={{ minHeight: 44 }}>
                    <MessageCircle className="w-4 h-4" aria-hidden /> Спросить в MAX
                  </a>
                </div>
              </div>
            </div>
          </section>

          {/* Туры (часть 2 шаблона лендинга, задание Фло 05.12): одна главная
              карточка — закреплённый компанией тур, иначе первый по сезону, — и
              компактные строки в группах. Кнопки заявки у каждого тура больше нет
              (была по слову владельца 02.10): макет без неё одобрен владельцем
              04.12 («Да, передавай Фло»). Заявка — одна, в первом экране и в
              нижней панели; бронь даты — на карточке тура, куда ведёт строка.
              Размер группы не выводится: ни полей, ни фраз в описании. */}
          {tourGroups.main && (
            <section id="tours" className="ds-card p-5 scroll-mt-24">
              <h2 className="ds-h2 mb-4">Туры</h2>
              <MainTourCard tour={tourGroups.main} credits={profile.gallery_credits} />
              {([['Однодневные', tourGroups.oneDay], ['Несколько дней', tourGroups.multiDay], ['Длительность уточняется', tourGroups.unknown]] as const).map(([label, list]) => (
                list.length > 0 && (
                  <div key={label} className="mt-6">
                    <h3 className="text-sm font-semibold text-[var(--text-secondary)] mb-2 text-balance">{label}</h3>
                    <ul className="grid grid-cols-1 gap-x-8 lg:grid-cols-2 2xl:grid-cols-3 [&>li]:border-b [&>li]:border-[var(--border)]">
                      {list.map((t) => <li key={t.id} className="min-w-0"><TourRow tour={t} /></li>)}
                    </ul>
                  </div>
                )
              ))}
            </section>
          )}

          {/* Длинное описание — под первым экраном, не в герое. */}
          {(aboutText || experienceYears !== null) && (
            <section className="ds-card p-5">
              <h2 className="ds-h2 mb-3">{who.aboutTitle}</h2>
              {aboutText && <p className="text-[var(--text-secondary)] leading-relaxed whitespace-pre-line max-w-[80ch]">{aboutText}</p>}
              {/* Стаж гид пишет в кабинете или в мессенджере (lib/guides/profile-write). */}
              {experienceYears !== null && (
                <p className="text-sm text-[var(--text-secondary)] mt-2">
                  Стаж — {experienceYears} {plural(experienceYears, 'год', 'года', 'лет')}, по сведениям {who.gen}.
                </p>
              )}
            </section>
          )}

          {/* Gallery */}
          {gallery.length > 1 && (
            <section className="ds-card p-5">
              <h2 className="font-playfair text-2xl font-bold mb-4">Галерея</h2>
              {/* Снимки открываются (владелец 09.10: «галерея не открывается»). */}
              <OperatorGallery images={gallery} name={profile.name} captions={galleryCaptionList.some(Boolean) ? galleryCaptionList : undefined} emptyAlt={gallery.map((u) => isOwnerPhotoCredit(profile.gallery_credits, u))} />
            </section>
          )}

          {/* Куда водит и регистрация в МЧС — часть 3 шаблона (задание Фло 05.12):
              места из туров компании со статусом на сегодня, словами карточки места. */}
          {tours.length > 0 && <LandingPlaces result={landingPlaces} />}
          {tours.length > 0 && <LandingMchs who={who.nom} />}

          {/* Services */}
          {services.length > 0 && (
            <section className="ds-card p-5">
              <h2 className="ds-h2 mb-1">Услуги</h2>
              <p className="text-xs text-[var(--text-muted)] mb-4">По сведениям {who.gen}. Ведар их не проверял.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4">
                {services.map((s, i) => (
                  <div key={i} className="bg-[var(--bg-hover)] rounded-lg p-4 space-y-2">
                    <p className="font-semibold text-[var(--text-primary)]">{s.title}</p>
                    {s.desc && <p className="text-sm text-[var(--text-secondary)]">{s.desc}</p>}
                    {s.prices && (
                      <div className="space-y-0.5">
                        {Object.entries(s.prices).map(([k, v]) => (
                          <p key={k} className="text-xs text-[var(--text-muted)]">
                            <span className="capitalize">{k === 'summer' ? 'Лето' : k === 'winter' ? 'Зима' : k}:</span>{' '}
                            <span className="font-medium text-[var(--accent)]">{v}</span>
                          </p>
                        ))}
                      </div>
                    )}
                    {s.includes && s.includes.length > 0 && (
                      <ul className="space-y-0.5">
                        {s.includes.map((inc, j) => (
                          <li key={j} className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                            <span className="w-1 h-1 rounded-full bg-[var(--accent)] flex-shrink-0" />
                            {inc}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Features */}
          {featureItems.length > 0 && (
            <section className="ds-card p-5">
              <h2 className="ds-h2 mb-1">Особенности</h2>
              <p className="text-xs text-[var(--text-muted)] mb-4">По сведениям {who.gen}. Ведар их не проверял.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {featureItems.map((f, i) => {
                  const Icon = (f.icon && ICON_MAP[f.icon]) ? ICON_MAP[f.icon] : Shield;
                  return (
                    <div key={i} className="flex gap-3 items-start">
                      <div className="w-9 h-9 rounded-lg bg-[var(--accent)]/10 flex items-center justify-center flex-shrink-0">
                        <Icon className="w-4 h-4 text-[var(--accent)]" />
                      </div>
                      <div>
                        <p className="font-semibold text-[var(--text-primary)]">{f.title}</p>
                        {f.desc && <p className="text-sm text-[var(--text-secondary)] mt-0.5">{f.desc}</p>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* FAQ */}
          {faq.length > 0 && (
            <section className="ds-card p-5">
              <h2 className="ds-h2 mb-1">Частые вопросы</h2>
              <p className="text-xs text-[var(--text-muted)] mb-4">Ответы по сведениям {who.gen}. Ведар их не проверял.</p>
              {/* Свёрнуто в нативный <details>, как на карточках туров: ответы в серверном HTML, без JS. */}
              <div className="divide-y divide-[var(--border)]" data-faq-collapsible>
                {faq.map((item, i) => (
                  <details key={i} className="group">
                    <summary className="flex min-h-[46px] cursor-pointer list-none items-center justify-between gap-3 py-2 font-semibold text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
                      <span>{item.q}</span>
                      <span aria-hidden className="shrink-0 text-xl text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                    </summary>
                    <p className="pb-3 text-sm text-[var(--text-secondary)] leading-relaxed">{item.a}</p>
                  </details>
                ))}
              </div>
            </section>
          )}

          {/* Блок «Что дополнит …» с публичной страницы убран (редизайн 14.12, одобрен Андреем). */}

          {profile.slug === 'fishingkam' && (
            <p className="text-sm text-[var(--text-secondary)]">
              Сезоны рыбалки, 15 видов рыб и правила путёвок на Камчатке — в справочнике{' '}
              <Link href="/fish" className="text-[var(--ocean)] underline underline-offset-2 hover:no-underline">
                «Рыбалка на Камчатке»
              </Link>
              .
            </p>
          )}

          {/* Lead form — заявка уходит в ящик этого оператора (владелец 13.10: «форму можно») */}
          <section id="lead-form" className="ds-card p-5 scroll-mt-24">
            <h2 className="font-playfair text-2xl font-bold mb-1">Написать {who.dat}</h2>
            <p className="text-sm text-[var(--text-secondary)] mb-4">
              Заявка попадёт в кабинет «{profile.name}» на Ведаре. Ответит {who.nom} сам — по телефону или в мессенджере.
            </p>
            <OperatorLeadForm partnerSlug={profile.slug} partnerName={profile.name} recipientDat={who.dat} recipientNom={who.nom} />
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Contacts */}
            {contacts.length > 0 && (
              <section className="ds-card p-5">
                <h2 className="font-playfair text-2xl font-bold mb-4">Контакты</h2>
                <div className="space-y-3">
                  {contacts.map((c, i) => (
                    <div key={i} className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-[var(--ocean)]/10 flex items-center justify-center flex-shrink-0">
                        <Phone className="w-3.5 h-3.5 text-[var(--ocean)]" />
                      </div>
                      <div>
                        {(c.name || c.role) && (
                          <p className="font-semibold text-sm text-[var(--text-primary)]">
                            {c.name}{c.name && c.role ? ' · ' : ''}{c.role}
                          </p>
                        )}
                        {c.phone && (
                          <PartnerContactLink href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} channel="phone" entityId={String(profile.id)} className="inline-flex items-center min-h-[44px] min-w-[44px] text-sm text-[var(--ocean)] hover:underline">
                            {formatPhone(c.phone)}
                          </PartnerContactLink>
                        )}
                        {c.href && c.channel && (
                          <PartnerContactLink
                            href={c.href}
                            channel={c.channel}
                            entityId={String(profile.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center min-h-[44px] min-w-[44px] text-sm text-[var(--ocean)] hover:underline"
                          >
                            {c.label ?? c.href}
                          </PartnerContactLink>
                        )}
                        {c.address && <p className="text-xs text-[var(--text-muted)] mt-0.5">{c.address}</p>}
                        {c.note && <p className="text-xs text-[var(--text-muted)] mt-0.5">{c.note}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Legal: реквизиты и номер в реестре туроператоров с тем, сверен ли он */}
            <OperatorLegalInfo
              legal={legalInfo}
              registryNumber={profile.registry_number}
              registryStatus={profile.registry_status}
              registryCheckedAt={profile.registry_checked_at}
              materialsConsent={parseActiveConsent(profile.materials_consent)}
              paymentNote={legalPayment}
            />
          </div>

        </div>
      </main>
      <LeadStickyBar
        heroButtonId="hero-lead-button"
        formId="lead-form"
        note={`Заявка — не бронь${platformAcceptsPayments() ? '' : ` · оплата напрямую ${who.dat}`}`}
      />
    </div>
  );
}
