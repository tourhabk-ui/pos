'use client';

import { ClosureNotice } from '@/components/routes/ClosureNotice';
import type { RouteClosure } from '@/lib/routes/closures';
import { tourHeadingTail } from '@/lib/seo/h1-templates';
import { RecordModified } from '@/components/seo/RecordModified';
import AskYourAi from '@/components/kuzmich/AskYourAi';
import { CANONICAL_BASE_URL } from '@/lib/config';
import { sellerRequisitesLine } from '@/lib/tours/seller-requisites';
import { seasonLabel as formatSeasonLabel } from '@/lib/tours/season';
import { wishlistFailureText } from '@/lib/wishlist/contract';
import { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { fixTourTypoList } from '@/lib/tours/text-typos';
import { useLiftAboveConsent } from '@/hooks/useLiftAboveConsent';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {
  MapPin, Clock, CheckCircle2, XCircle, ChevronDown,
  ChevronRight, Users, Backpack, Shield, LifeBuoy,
  Calendar, Star, Share2, Heart, MessageSquare, PenLine,
  Phone, Send, AlertTriangle, Check, Video, Globe, MessageCircle, RotateCcw, ArrowUpRight, HelpCircle,
} from 'lucide-react';
import { shareLink, shareOutcomeMessage } from '@/lib/share';
import { pickupForCard, pickupStartLine } from '@/lib/tours/pickup';
import TourReviewForm from '@/components/marketplace/TourReviewForm';
import { isTallPhoto, photoSrc, photoSrcSet } from '@/lib/images/variant';
import BookingFormClient from '@/components/marketplace/BookingFormClient';
import TourDatesCompact, { scrollToDates } from '@/components/tours/TourDatesCompact';
import { TourDateProvider, useTourDate } from '@/components/tours/TourDateContext';
import { chipLabel, type CompactDates } from '@/lib/tours/compact-dates';
import { requestCtaLabel } from '@/lib/tours/multi-dates';
import { tourPath } from '@/lib/tours/tour-url';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { operatorPagePath } from '@/lib/operators/page-link';
// Просмотрщик фото — общий для всех галерей (карточка тура, оператор, перевозчик).
import { PhotoLightbox } from '@/components/shared/PhotoLightbox';
import { HeroPhoto } from '@/components/media/HeroPhoto';
import { tourPhotoCaptions, tourPhotoCreditLine } from '@/lib/tours/photo-credits';
import type { SeasonWindowView } from '@/lib/tours/request-window';
import type { TourClip } from '@/lib/tours/tour-clips';
import { TourClips } from '@/components/tours/TourClips';
import { CompareToggle } from '@/components/tours/CompareToggle';
import { PlaceOffersLine, type PlaceOffersView } from '@/components/tours/PlaceOffersLine';
import MessageOperatorButton from '@/components/marketplace/MessageOperatorButton';
import SafetyWarnings from '@/components/safety/SafetyWarnings';
// SOS здесь не импортируется: её несёт общая шапка (§2, #887). До 24.09
// карточка шапки не имела и ставила EmergencyAction в герой — кнопка уезжала
// при прокрутке вместе с фото (аудит П6, #29/#31).
import { Header } from '@/components/layout/Header';
import { TourKuzmichAsk } from '@/components/tours/TourKuzmichAsk';
import DescriptionWithFishLinks from '@/components/shared/DescriptionWithFishLinks';
import FishSeasonCalendar from '@/components/tours/FishSeasonCalendar';
import { detectFishSpecies, seasonMonthsBetween } from '@/lib/fish/species-index';
import { plural } from '@/lib/home/data-freshness';

/* ─── Labels ─── */

/**
 * Подписи — из единого словаря (lib/tours/labels). Свои копии здесь держать
 * нельзя: именно так один тур получал разные подписи на разных страницах
 * (аудит 03.08 — `boat_trip` был подписан пятью способами, два из них «Сплав»).
 */
import {
  activityLabel, locationLabel, difficultyLabel,
  DIFFICULTY_LABELS as DIFFICULTY_MAP,
} from '@/lib/tours/labels';
import { telegramContactHref } from '@/lib/operators/profile-parse';
import { sessionState } from '@/lib/auth/session-state';
import { platformAcceptsPayments } from '@/lib/payments/accepting';
import { TOUR_REVIEWS_ANCHOR } from '@/lib/tours/tour-anchors';
import type { TourPromotionView } from '@/lib/tours/tour-promotion';
import { TourPromotions } from '@/components/tours/TourPromotions';
// Цена, длительность, сезон, программа и отмена — теми же функциями, что MCP
// и /api/tours (#3487): одно поле — одна строка на всех поверхностях.
import { priceSum, priceUnitWords } from '@/lib/tours/price-label';
import { aboutEmptyText, cardDuration } from '@/lib/tours/card-facts';
import { tourSeasonWords, SEASON_NOT_RECORDED, type CalendarRange } from '@/lib/tours/season-words';
import { programSteps } from '@/lib/tours/describe';
import { tourCancellation } from '@/lib/tours/cancellation-words';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { tourFaq, tourPaymentLine, tourRequestNote, type CuratedTourFaq } from '@/lib/tours/tour-faq';
import FaqSection from '@/components/faq/FaqSection';
import PartnerContactLink from '@/components/operators/PartnerContactLink';
import type { ContactChannel } from '@/lib/funnel/contact-channel';
import RegistryLine from '@/components/guides/RegistryLine';
import type { GuidePerformer } from '@/lib/guides/registry-performer';
import { NEUTRAL_PERFORMER_LINE } from '@/lib/guides/registry-235fz';

/*
 * Шрифты: Playfair — заголовки, остальное — шрифт текста (.claude/rules/typography.md).
 * До 31.12 метки «О туре» и «Кто проводит» стояли моноширинным, а цена — Playfair,
 * у которого знак рубля лежит в отдельном файле: 74 КБ шрифтов на каждой карточке.
 */
const FD = 'var(--font-playfair)';
const FT = 'var(--font-outfit)';
/** Цифры цены — одной ширины и по строке: «13 000» не читается как «13 ooo» (аудит П6, #109). */
const NUMS: React.CSSProperties = { fontVariantNumeric: 'lining-nums tabular-nums' };

/**
 * Крошка под фото на сплошном фоне страницы (макет Эскиза v2): цвет — на каждой
 * ссылке (глобальное a{color} перебивает цвет, заданный на nav), тач-цель 44px.
 */
const CRUMB = 'inline-flex items-center min-h-[44px] px-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:no-underline transition-colors';

/** Высота плоской шапки (52 px) — место под фиксированную шапку, пока она не в потоке. */
const FLAT_HEADER_SPACER = 'calc(env(safe-area-inset-top, 0px) + 52px)';
/**
 * Герой высотой clamp(212px, 40vw, 440px), кадр вписан целиком: кадр стоймя
 * занимает не ширину экрана, а не больше 0,9 высоты. С `100vw` телефон качал
 * его копией 960 вместо 640 — в среднем вдвое тяжелее (31.12).
 */
const TALL_HERO_SIZES = '(max-width: 530px) 191px, 396px';

/* ─── Types ─── */

interface TourFull {
  id: number;
  /** ЧПУ карточки; без адреса tourPath берёт id. */
  slug?: string | null;
  /** Последняя правка записи тура — видимая дата (аудит 20.11). */
  updated_at?: string | Date | null;
  /** Короткие клипы из хранилища (миграция 1194); [] или нет — блока нет. */
  clips?: TourClip[];
  title: string;
  description: string | null;
  short_description: string | null;
  base_price: string;
  price_old: string | null;
  price_unit: string | null;
  /** Вид занятия; у части туров не записан (null) — §4.0. */
  activity_type: string | null;
  location_type: string;
  location_name: string | null;
  latitude: string | null;
  longitude: string | null;
  meeting_point: string | null;
  pickup_type: string | null;
  pickup_details: string | null;
  cancellation_policy: string | null;
  cancellation_free_days?: number | null;
  cancellation_late_refund_percent?: number | null;
  tour_image: string | null;
  photos: string[] | null;
  // Размера группы у клиентской карточки НЕТ (слово владельца 04.12, страница
  // тура; условие Сыщика): max_participants, min_participants и
  // group_size_unlimited страница вырезает на сервере (page.tsx), в браузер —
  // ни в HTML, ни в RSC-пейлоад — они не идут. Предел заявки судит сервер.
  duration_hours: string | null;
  duration_type: string | null;
  multi_day_count: number | null;
  difficulty: string | null;
  included: string[] | null;
  not_included: string[] | null;
  what_to_bring: string[] | null;
  /** DATE из БД приезжает объектом `Date` — тип это признаёт (см. query-модуль). */
  season_start: string | Date | null;
  season_end: string | Date | null;
  seasonal_only: boolean | null;
  weather_dependent: boolean | null;
  rating: string | null;
  review_count: number | null;
  operator_name: string;
  operator_id: string;
  /**
   * Программа дня — [{title,text}] из operator_tours.program (миграция 809).
   * Опционально: если миграция ещё не применилась, запрос отдаёт строку без
   * этих колонок (см. lib/tours/tour-detail-query) — блок просто не рисуется.
   */
  program?: unknown;
  /** Правила безопасности этого тура — operator_tours.safety_notes (809). */
  safety_notes?: string[] | null;
  /**
   * Контакты оператора — partners.contacts (телефон/Telegram/сайт). Форму
   * приводит к объекту серверный запрос (`toContactsRecord`): на проде колонка
   * могла остаться текстовой, и тогда сюда приезжала СТРОКА с JSON — карточка
   * молча теряла все контакты разом (владелец 09.08).
   */
  operator_contacts: Record<string, unknown> | null;
  /** Логотип партнёра — partners.logo_image. Нет логотипа — буквенный кружок. */
  operator_logo?: string | null;
  /** partners.is_verified. Карточка отметки «проверен платформой» больше не рисует (04.12); поле нужно описанию страницы на сервере. */
  operator_verified?: boolean | null;
  /** partners.slug / partners.is_public — адрес страницы оператора; закрыта или без адреса — ссылки нет. */
  operator_slug?: string | null;
  operator_public?: boolean | null;
  /** `partners.gallery_credits`: адрес снимка → автор (lib/tours/photo-credits). */
  operator_photo_credits?: unknown;
  /** operator_tours.route_id: без маршрута нет и «контура безопасности». */
  route_id?: string | null;
  /**
   * Кто продавец по закону — partners.company_name / company_inn /
   * company_ogrn (ЗоЗПП ст. 12 п. 2.1, 02.10). Не записано — так и говорим.
   */
  operator_legal_name?: string | null;
  operator_inn?: string | null;
  operator_ogrn?: string | null;
}

interface TourReview {
  id: number;
  author_name: string;
  author_city: string | null;
  rating: number;
  comment: string;
  trip_date: string | null;
  photos?: string[] | null;
  /** Ответ оператора под отзывом; нет — не отвечал. */
  operator_reply?: string | null;
}

/* ─── Helpers ─── */

interface OperatorContact { label: string; href: string; channel: ContactChannel; icon: 'phone' | 'telegram' | 'video' | 'site' | 'whatsapp' | 'max' }

/**
 * Контакты оператора из partners.contacts. Показываем только то, что реально
 * лежит в БД — телефонов и чатов не выдумываем (§8).
 */
/** +79001234567 → «+7 900 123-45-67» — на кнопке номер должен читаться. */
function formatPhone(digits: string): string {
  const m = digits.match(/^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/);
  return m ? `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}` : digits;
}

function toContacts(v: unknown): OperatorContact[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
  const o = v as Record<string, unknown>;
  const out: OperatorContact[] = [];

  const phone = typeof o.phone === 'string' ? o.phone.replace(/[^\d+]/g, '') : '';
  const phone2 = typeof o.phone2 === 'string' ? o.phone2.replace(/[^\d+]/g, '') : '';

  // Один номер — «Позвонить». Два — на кнопках сами номера: две одинаковые
  // кнопки «Позвонить» не говорят, чем отличаются, а турист в поле может
  // дозвониться только по одному из них.
  if (phone.length >= 11 && phone2.length >= 11) {
    out.push({ label: formatPhone(phone), href: `tel:${phone}`, channel: 'phone', icon: 'phone' });
    out.push({ label: formatPhone(phone2), href: `tel:${phone2}`, channel: 'phone', icon: 'phone' });
  } else if (phone.length >= 11) {
    out.push({ label: 'Позвонить', href: `tel:${phone}`, channel: 'phone', icon: 'phone' });
  }

  // WhatsApp (contacts.whatsapp, 844) — привычный канал туриста; номер в
  // E.164, wa.me принимает цифры без плюса.
  const wa = typeof o.whatsapp === 'string' ? o.whatsapp.replace(/[^\d]/g, '') : '';
  if (/^\d{10,15}$/.test(wa)) {
    out.push({ label: 'WhatsApp', href: `https://wa.me/${wa}`, channel: 'whatsapp', icon: 'whatsapp' });
  }

  // Личный чат менеджера (contacts.telegram_contact, 841) — куда писать;
  // канал (telegram_channel, 834) — что смотреть. Подписи различают их.
  // Личный чат — ник или номер телефона (t.me/+7…): у «Камчатской рыбалки»
  // с 29.09 это номер Анатолия, как на их сайте.
  const tgcHref = telegramContactHref(o.telegram_contact);
  if (tgcHref) {
    out.push({ label: 'Написать в Telegram', href: tgcHref, channel: 'telegram', icon: 'telegram' });
  }

  const tg = typeof o.telegram_channel === 'string' ? o.telegram_channel : '';
  if (tg.startsWith('https://t.me/')) {
    out.push({ label: tgcHref ? 'Telegram-канал' : 'Telegram', href: tg, channel: 'telegram_channel', icon: 'telegram' });
  }

  // Живой канал с уловами и сплавами продаёт лучше любого текста — показываем,
  // если у партнёра он есть (владелец 07.08: TikTok «Камчатской рыбалки»).
  const tiktok = typeof o.tiktok === 'string' ? o.tiktok.trim().replace(/^@/, '') : '';
  if (/^[\w.]{2,24}$/.test(tiktok)) {
    out.push({ label: 'TikTok', href: `https://www.tiktok.com/@${tiktok}`, channel: 'video', icon: 'video' });
  }

  // MAX (contacts.max) — мессенджер, на который переходят в РФ. Ссылки по
  // НОМЕРУ в MAX не существует: адрес всегда ведёт на профиль
  // (max.ru/u/… или max.ru/ник), а профиль знает только его владелец. Поэтому
  // кнопка появляется, лишь когда партнёр дал ссылку, и принимается только
  // адрес max.ru: выдуманный адрес — это мёртвая кнопка на карточке.
  const max = typeof o.max === 'string' ? o.max.trim() : '';
  if (/^https:\/\/max\.ru\/[A-Za-z0-9_@.\-/]{2,64}$/.test(max)) {
    out.push({ label: 'Написать в MAX', href: max, channel: 'max', icon: 'max' });
  }

  // Сайт оператора (contacts.website, 842) — прозрачность партнёрства:
  // турист вправе сверить предложение с первоисточником (аудит 08.08, п.8).
  const site = typeof o.website === 'string' ? o.website.trim() : '';
  if (/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(site)) {
    out.push({ label: 'Сайт оператора', href: site, channel: 'site', icon: 'site' });
  }

  return out;
}

/**
 * Дизайн-аудит 18.10 (вариант А): вместо ряда из 7 одинаковых кнопок —
 * две главные и «Другие контакты». Приоритет: первый телефон, затем первый
 * прямой мессенджер (личный Telegram, MAX, WhatsApp — что реально есть у
 * оператора, каналы и сайт прямыми не считаются). Остальные сохраняют
 * исходный порядок toContacts и никуда не пропадают — они за раскрытием.
 * Нет телефона или мессенджера — добираем по исходному порядку до двух.
 */
function splitOperatorContacts(contacts: OperatorContact[]): { primary: OperatorContact[]; more: OperatorContact[] } {
  const picked: OperatorContact[] = [];
  const add = (c: OperatorContact | undefined) => {
    if (c && !picked.includes(c)) picked.push(c);
  };
  add(contacts.find(c => c.icon === 'phone'));
  add(
    contacts.find(c => c.icon === 'telegram' && c.label === 'Написать в Telegram')
    ?? contacts.find(c => c.icon === 'max')
    ?? contacts.find(c => c.icon === 'whatsapp'),
  );
  for (const c of contacts) {
    if (picked.length >= 2) break;
    add(c);
  }
  const primary = picked.slice(0, 2);
  return { primary, more: contacts.filter(c => !primary.includes(c)) };
}

/** Принимает и строку, и `Date` из БД; на мусоре молча возвращает null. */
function formatPrice(p: number): string {
  return new Intl.NumberFormat('ru-RU').format(p) + ' ₽';
}

/* ─── Stars ─── */

function Stars({ rating }: { rating: number }) {
  return (
    <span className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(i => (
        <Star key={i} className={`w-4 h-4 ${i <= rating ? 'text-[var(--warning)] fill-[var(--warning)]' : 'text-[var(--text-muted)]'}`} />
      ))}
    </span>
  );
}

/* ─── Section eyebrow ─── */

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 mb-3">
      <span className="w-4 h-px bg-[var(--accent)]" />
      <span className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]" style={{ fontFamily: FT }}>
        {children}
      </span>
    </div>
  );
}

function SectionTitle({ children, icon: Icon, iconColor }: {
  children: React.ReactNode; icon?: React.ElementType; iconColor?: string;
}) {
  return (
    <h2
      className="mb-4 flex items-center gap-2.5 text-[var(--text-primary)]"
      style={{ fontFamily: FD, fontWeight: 700, fontSize: 'clamp(20px,2.6vw,26px)', letterSpacing: '-0.02em' }}
    >
      {Icon && <Icon className="w-5 h-5 shrink-0" style={{ color: iconColor ?? 'var(--ocean)' }} />}
      {children}
    </h2>
  );
}

/* ─── Main Component ─── */

function TourDetailInner({ guidePerformer = null, compactDates = null, tour, reviews = [], askSeatsFirst = false, seasonWindow = null, seasonNote = null, anyDate = false, datesOnRequest = null, placeOffers = null, calendarRange = null, promotions = [], prefill = {}, closure = null, safetyToday = null, relatedTours = null, crossLink = null, curatedFaq = null, footer = null }: { /** 235-ФЗ: тур продаёт сам гид — запись реестра или нейтральная подпись (lib/guides/registry-performer). */ guidePerformer?: GuidePerformer; /** Ближайшие даты для строки под ценой (SSR): только даты и режим, без чисел мест. */ compactDates?: CompactDates | null; prefill?: { date?: string; guests?: number }; closure?: RouteClosure | null; /** Блок «Безопасность маршрута сегодня» — серверный компонент (SSR), клиент только ставит его на место. */ safetyToday?: ReactNode; /** «Похожие туры» — серверный компонент (SSR), ставится после сетки с формой (Эскиз 07.12). */ relatedTours?: ReactNode; /** Перекрёстная ссылка на посадочный гид (SSR, внутри основного контента). */ crossLink?: ReactNode; /** Подготовленные ответы FAQ этого тура (Связной, 12.12) — читает сервер, вливаются в тот же FAQPage. */ curatedFaq?: CuratedTourFaq | null; /** Подвал — серверный компонент (SSR). Собранный здесь, он приносил в браузер тексты всех посадочных: список ссылок берётся из их реестра. */ footer?: ReactNode; tour: TourFull; reviews?: TourReview[]; askSeatsFirst?: boolean; seasonWindow?: SeasonWindowView | null; seasonNote?: string | null; /** Тур принимает заявку на любую дату (`acceptsAnyDate`). */ anyDate?: boolean; /** У тура нет расписания: слова блока дат вместо «свободных дат нет» (`datesOnRequestLine`). */ datesOnRequest?: string | null; placeOffers?: PlaceOffersView | null; /** Первая и последняя дата календаря — подпись сезона, когда он не записан (#3487). */ calendarRange?: CalendarRange | null; promotions?: TourPromotionView[] }) {
  const router = useRouter();
  const [wishlisted, setWishlisted] = useState(false);
  const [wishlistLoading, setWishlistLoading] = useState(false);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  // Страница оператора (решение владельца 13.10: «отсюда открывать лендинг»):
  // имя и логотип в «Кто проводит» ведут на неё. Закрыта или без адреса —
  // остаются текстом: ссылка на 404 хуже её отсутствия.
  const operatorHref = operatorPagePath({ slug: tour.operator_slug, is_public: tour.operator_public });
  // Логотип партнёра, если он есть в partners.logo_image (804): своё лицо
  // оператора вызывает больше доверия, чем буква в кружке. Нет логотипа —
  // остаётся буква.
  const operatorBadge = tour.operator_logo ? (
    <div className="w-14 h-14 rounded-full overflow-hidden shrink-0 relative bg-[var(--bg-hover)]">
      <Image
        src={photoSrc(tour.operator_logo, 320)}
        alt={`Логотип: ${tour.operator_name}`}
        fill
        className="object-cover"
        sizes="56px"
      />
    </div>
  ) : (
    <div
      className="w-14 h-14 rounded-full flex items-center justify-center shrink-0 text-white"
      style={{ background: 'radial-gradient(120% 120% at 30% 20%, var(--accent), color-mix(in srgb, var(--ocean) 55%, #06131a))', fontFamily: FD, fontWeight: 700, fontSize: 20 }}
    >
      {tour.operator_name.charAt(0).toUpperCase()}
    </div>
  );
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [packed, setPacked] = useState<Set<number>>(new Set());

  /**
   * Нижняя панель цены (телефон) — только когда она нужна (аудит П6, #69/#74/#140).
   * Показывается, когда карточка решения ушла за верх экрана, и прячется, пока
   * форма #booking в зоне видимости: иначе на первом экране цена стояла
   * дважды, а над формой панель продолжала звать «Выбрать дату» и закрывала
   * настоящую кнопку отправки.
   */
  const decisionRef = useRef<HTMLDivElement>(null);
  const bookingRef = useRef<HTMLDivElement>(null);
  const [decisionAbove, setDecisionAbove] = useState(false);
  const [bookingInView, setBookingInView] = useState(false);
  const [datesInView, setDatesInView] = useState(false);
  // Блок «Отзывы» без отзывов не показываем (Эскиз 13.12: пустая плашка «Пока
  // никто не оставил отзыв» — шум). Исключение — гость, пришедший по ссылке из
  // просьбы об отзыве после тура (#reviews): ему нужна форма, иначе первый
  // отзыв оставить было бы негде.
  const [reviewsLinked, setReviewsLinked] = useState(false);
  useEffect(() => {
    const check = () => setReviewsLinked(window.location.hash === `#${TOUR_REVIEWS_ANCHOR}`);
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, []);
  // Прокрутка — отдельным эффектом от reviewsLinked: он срабатывает после
  // коммита, когда секция #reviews уже в DOM (при пустом списке её не было в
  // первом HTML, и браузер на якорь сам не встаёт). Bugbot #4331.
  const noReviews = reviews.length === 0;
  useEffect(() => {
    if (reviewsLinked && noReviews) document.getElementById(TOUR_REVIEWS_ANCHOR)?.scrollIntoView({ block: 'start' });
  }, [reviewsLinked, noReviews]);
  const sharedDate = useTourDate();
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      // Без наблюдателя положения не узнать — панель показывается всегда:
      // лишняя кнопка лучше пропавшего пути к заявке.
      setDecisionAbove(true);
      return;
    }
    const obs: IntersectionObserver[] = [];
    const card = decisionRef.current;
    if (card) {
      const o = new IntersectionObserver(([e]) => {
        setDecisionAbove(!e.isIntersecting && e.boundingClientRect.bottom < 0);
      });
      o.observe(card);
      obs.push(o);
    }
    const form = bookingRef.current;
    if (form) {
      const o = new IntersectionObserver(([e]) => setBookingInView(e.isIntersecting));
      o.observe(form);
      obs.push(o);
    }
    // Блок «Ближайшие даты» на телефоне (id="dates"): пока он на экране, панель
    // внизу его не дублирует.
    const datesEl = document.getElementById('dates');
    if (datesEl) {
      const o = new IntersectionObserver(([e]) => setDatesInView(e.isIntersecting));
      o.observe(datesEl);
      obs.push(o);
    }
    return () => obs.forEach(o => o.disconnect());
  }, []);
  const barShown = decisionAbove && !bookingInView && !datesInView;
  // Панель не лежит на полосе согласия на cookies (13.12, шаг 5): встаёт над ней.
  const barRef = useRef<HTMLDivElement>(null);
  const barLift = useLiftAboveConsent(barRef, barShown);
  const pickedDate = sharedDate?.date ?? '';
  // Гостю дата не нужна (заявка без входа, 30.12): панель ведёт его сразу к форме.
  const auth = useOptionalAuth();
  const askDate = Boolean(compactDates) && !datesOnRequest && !pickedDate && !(auth !== undefined && !auth.user);
  const basePath = tourPath({ id: tour.id, slug: (tour as { slug?: string | null }).slug ?? null });
  const requestLabel = pickedDate ? `Оставить заявку на ${chipLabel(pickedDate).long.replace(/ \d{4}$/, '')}` : 'Оставить заявку';

  // Реальное состояние избранного при загрузке. Раньше wishlisted всегда
  // стартовал false: после перезагрузки тур «выпадал» из избранного, а ошибки
  // глотались молча — снаружи это «кнопка не работает» (владелец 07.08).
  useEffect(() => {
    // Только вошедшему: у гостя роут отвечал 401 (аудит 01.10).
    sessionState()
      .then(authed => (authed === true
        ? fetch('/api/tourist/wishlist?type=tour').then(r => (r.ok ? r.json() : null))
        : null))
      .then((j: unknown) => {
        const rows = (j as { data?: Array<{ item_id: string }> } | null)?.data;
        if (Array.isArray(rows) && rows.some(x => String(x.item_id) === String(tour.id))) {
          setWishlisted(true);
        }
      })
      .catch(() => { /* гость — просто пустое сердце */ });
  }, [tour.id]);

  const handleWishlist = useCallback(async () => {
    if (wishlistLoading) return;
    setWishlistLoading(true);
    setWishlistError(null);
    try {
      const res = await fetch('/api/tourist/wishlist', {
        method: wishlisted ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemType: 'tour', itemId: String(tour.id) }),
      });
      if (res.status === 401) { router.push(`/auth/login?from=/catalog/tours/${tour.id}`); return; }
      // 403 — аккаунт не туриста: Edge отвечает «Forbidden» по-английски, и
      // человеку нужен свой текст (09.10), а не слово из заголовка ответа.
      if (res.status === 403) { setWishlistError(wishlistFailureText(403)); return; }
      const data = await res.json().catch(() => ({})) as { success?: boolean; error?: string };
      if (res.ok && data.success !== false) {
        setWishlisted(w => !w);
      } else {
        // Причина словами, не молчание: «Профиль не найден» и «кнопка не
        // работает» — разные проблемы, и различить их может только текст.
        setWishlistError(data.error ?? 'Не удалось обновить избранное');
      }
    } catch {
      setWishlistError('Нет связи с сервером');
    } finally { setWishlistLoading(false); }
  }, [tour.id, wishlisted, wishlistLoading, router]);

  // Была ветка «есть navigator.share — делимся, иначе НИЧЕГО»: на десктопном
  // Firefox кнопка нажималась и не делала ровно ничего. Теперь исход всегда
  // есть и всегда назван.
  const handleShare = useCallback(async () => {
    const outcome = await shareLink({ title: tour.title, url: window.location.href });
    setShareStatus(shareOutcomeMessage(outcome));
    if (outcome === 'copied' || outcome === 'unavailable') {
      setTimeout(() => setShareStatus(null), 2500);
    }
  }, [tour.title]);

  const togglePacked = useCallback((i: number) => {
    setPacked(prev => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  }, []);

  const price = parseFloat(tour.base_price);
  // Цена одной строкой — та же, что в MCP и /api/tours (priceWithUnitWords):
  // сумма и «за что». Без выдуманного «от» и без «за человека» по умолчанию.
  const priceText = priceSum(tour.base_price) ?? 'Цена по запросу';
  const priceLabel = priceSum(tour.base_price) ? priceUnitWords(tour.price_unit) : '';
  const priceOld = tour.price_old ? parseFloat(tour.price_old) : null;
  const activity = activityLabel(tour.activity_type);
  const location = locationLabel(tour.location_type);
  const durationLabel = cardDuration(tour);
  const diffBadge = tour.difficulty ? DIFFICULTY_MAP[tour.difficulty] : null;
  // Сезон с днями и годом (lib/tours/season, 08.11): «Июл — Сен» без года
  // делал прошедший сезон 2026 неотличимым от будущего.
  const seasonLabel = formatSeasonLabel(tour.season_start, tour.season_end);
  // Полоса фактов: сезон не записан — так и сказано, а если в календаре есть
  // даты — названы они (lib/tours/season-words, #3487). Чип «О туре» — только
  // у записанного сезона.
  const seasonStrip = tourSeasonWords(tour, calendarRange);
  const rating = tour.rating ? Number(tour.rating) : 0;

  const allPhotos = tour.photos?.length ? tour.photos : (tour.tour_image ? [tour.tour_image] : []);
  const heroImg = allPhotos[0] ?? null;
  const stripPhotos = allPhotos.slice(1);
  // «Фото: автор» — из карты подписей партнёра, только у записанных кадров (26.10).
  const photoCaptions = tourPhotoCaptions(allPhotos, tour.operator_photo_credits);
  const photoCreditLine = tourPhotoCreditLine(photoCaptions);

  // Опечатки из базы («Авиабилёты») исправляются при показе — lib/tours/text-typos.
  const included = fixTourTypoList(tour.included);
  const notIncluded = fixTourTypoList(tour.not_included);
  const whatToBring = Array.isArray(tour.what_to_bring) ? tour.what_to_bring : [];
  const safetyNotes = Array.isArray(tour.safety_notes) ? tour.safety_notes : [];

  const program = useMemo(() => programSteps(tour.program), [tour.program]);
  const cancellation = useMemo(() => tourCancellation(tour), [tour]);
  const faqItems = useMemo(
    () => tourFaq(tour, { acceptsPayments: platformAcceptsPayments(), calendar: calendarRange, curated: curatedFaq }),
    [tour, calendarRange, curatedFaq],
  );
  const contacts = useMemo(() => toContacts(tour.operator_contacts), [tour.operator_contacts]);
  const { primary: primaryContacts, more: moreContacts } = useMemo(() => splitOperatorContacts(contacts), [contacts]);
  // Часы звонков (contacts.phone_hours, миграция 840) — строка из БД как есть.
  const phoneHours = useMemo(() => {
    const h = tour.operator_contacts?.phone_hours;
    return typeof h === 'string' ? h.trim().slice(0, 120) : '';
  }, [tour.operator_contacts]);

  // Рыбалка по сезонам (владелец 06.08): виды — те же, что подсвечивает
  // DescriptionWithFishLinks, из единого справочника. Нет упоминаний — нет блока.
  const fishSpecies = useMemo(
    () => detectFishSpecies(
      [tour.title, tour.short_description ?? '', tour.description ?? '',
        ...program.map(s => `${s.title} ${s.text}`)].join(' '),
    ),
    [tour.title, tour.short_description, tour.description, program],
  );

  // Строка фактов под названием (макет Эскиза v2): одна строка, только то, что
  // записано. Пустое поле не выводится совсем — ни «Сезон: —», ни «не указано».
  // Сезон — лишь записанный (по календарю оператора его говорит блок дат ниже).
  // Размера группы здесь нет (правило владельца 07.11 и 04.12: в браузер не идёт).
  const seasonRecorded = seasonStrip !== SEASON_NOT_RECORDED && !seasonStrip.startsWith('не записан');
  const shortText = (tour.short_description ?? '').trim();
  const placeText = (tour.location_name ?? '').trim();
  // Место — если подпись под названием его уже не называет: два раза одно и то же не нужно.
  const placeShown = placeText && !shortText.toLowerCase().includes(placeText.toLowerCase());
  const factsLine = [
    durationLabel,
    tour.difficulty ? difficultyLabel(tour.difficulty, true) : null,
    seasonRecorded ? seasonStrip : null,
    placeShown ? placeText : null,
  ].filter((v): v is string => typeof v === 'string' && v.trim() !== '' && !/не указан|не записан/i.test(v)).join(' · ');
  // Где и когда начало — в первом экране: от рейса в 10:00 зависит день, а сам блок лежит в конце страницы.
  const startLine = pickupStartLine(tour.pickup_type, tour.pickup_details, tour.meeting_point);
  // «Входит: …» под ценой: первые пункты состава, остальное — по ссылке на полный список.
  const INCLUDED_SHOWN = 4;
  const includedShown = included.map(s => String(s).trim()).filter(Boolean).slice(0, INCLUDED_SHOWN);
  const includedMore = Math.max(0, included.length - includedShown.length);

  return (
    // Мобайл-отступ снизу — под контекстную панель цены (64px + safe-area).
    // Нижней навигации на карточке тура НЕТ (решение владельца 24.09,
    // развилка 5: навигацию даёт общая шапка), поэтому и резерва под неё нет —
    // прежние pb-40 и mb-[60px] держали пустую полосу под то, чего нет.
    <div className="pb-24 lg:pb-0" style={{ background: 'var(--bg-primary)' }}>
      {/* Чистая синяя шапка (--header-bg, макет Эскиза v2, слово владельца 12.12): общая
          шапка с «SOS · 112» (белая, красная обводка, 44 px, на своём месте).
          Монтируется здесь, в клиенте, а не в page.tsx: обе страницы карточки
          (§11) получают её сами. SOS несёт Header — своей копии на карточке
          нет (сторож sos-always-reachable); над фото шапки больше нет
          (overPhoto={false}): фото начинается под ней, а не под полупрозрачной
          полосой, поэтому и «Обстановки в крае» поверх фото больше нет. */}
      <Header overPhoto={false} flat />
      {/* Шапка фиксирована, а не липкая: место под неё занимает распорка. */}
      <div aria-hidden style={{ height: FLAT_HEADER_SPACER }} />

      {/* Ориентир <main> карточки тура (Сыщик 14.12). display: contents — коробки нет, вёрстка прежняя. */}
      <main id="tour-main" className="contents">

      {/* ═══ Фото тура — во всю ширину, без наложенного текста ═══
          Нет фото — контейнера нет вовсе (никакой пустой серой полосы). */}
      {heroImg && (
        <div data-testid="tour-hero" className="relative w-full overflow-hidden bg-[var(--bg-hover)]" style={{ height: 'clamp(212px, 40vw, 440px)' }}>
          <button className="absolute inset-0 w-full h-full" onClick={() => setLightbox(0)} aria-label="Открыть фото">
            {/* 1280-вариант: оптимизатор Next выключен (unoptimized), и без
                нарезки герой грузил оригинал — на полевом EDGE десятки секунд.
                objectPosition 50% 30% (23.08, «чтоб голову не обрезал»): фото
                операторов сплошь портретные, и центровка оставляла человека
                без головы. Не шире колонки страницы на мониторе (14.10). */}
            <HeroPhoto src={heroImg} alt={tour.title} objectPosition="50% 30%" filter="saturate(1.1) contrast(1.03)" fitMobile="contain-blur" sizes={isTallPhoto(heroImg) ? TALL_HERO_SIZES : undefined} />
          </button>
          {/* «Фото: автор» — только у записанных кадров (26.10), на кадре в
              углу, как в макете; нет записи об авторе — подписи нет. */}
          {photoCreditLine && (
            <span
              data-testid="tour-photo-credit"
              className="pointer-events-none absolute bottom-2 right-2 z-[2] max-w-[85%] truncate rounded-md px-2 py-0.5 text-xs text-white"
              style={{ background: 'rgba(15,23,42,.72)' }}
            >
              {photoCreditLine}
            </span>
          )}
        </div>
      )}

      <div className="mx-auto w-full max-w-[1920px] px-4 sm:px-6 xl:px-8 2xl:px-10">
        <div data-testid="tour-first-screen" className="pt-1 lg:pt-3">
          {/* Крошки — настоящие ссылки; тур без вида занятия не получает
              пункт со ссылкой на /catalog?activity_type=null (28.11). */}
          <nav aria-label="Хлебные крошки" className="flex flex-wrap items-center gap-x-1 text-xs">
            <Link href="/" className={CRUMB}>Главная</Link>
            <ChevronRight className="w-3 h-3 text-[var(--text-muted)]" aria-hidden />
            <Link href="/catalog" className={CRUMB}>Туры</Link>
            {tour.activity_type && (
              <>
                <ChevronRight className="w-3 h-3 text-[var(--text-muted)]" aria-hidden />
                <Link href={`/catalog?activity_type=${encodeURIComponent(tour.activity_type)}`} className={CRUMB}>{activity}</Link>
              </>
            )}
          </nav>

          <h1 className="text-[var(--text-primary)] max-w-[28ch]" style={{ fontFamily: FD, fontWeight: 700, fontSize: 'clamp(24px,4vw,40px)', lineHeight: 1.15, letterSpacing: '-0.01em', textWrap: 'balance' }}>
            {tour.title}
            {/* Оператор в H1 (Сыщик 21.11, T3): тур с именем места или
                маршрута повторял их H1, поэтому хвост «— тур «Оператор»»
                остаётся в тексте заголовка для поисковиков и скринридеров.
                На экране строки нет (Эскиз 13.12, проверка #4326 на проде в
                390 px: «лишняя мелкая серая строка под заголовком»): оператор
                назван ниже, в блоке оператора. */}
            {tourHeadingTail(tour.operator_name) && (
              <span data-h1-operator="" className="sr-only"> — {tourHeadingTail(tour.operator_name)}</span>
            )}
          </h1>

          {/* Самодостаточный ответ в первом экране (SEO-аудит 06.08): AI-поиск
              берёт ~44% цитат из первых 30% страницы. Текст — подтверждённое
              описание оператора, из «О туре» он ушёл, чтобы не дублироваться.
              Сжат до двух строк (весь текст при этом в HTML). */}
          {tour.short_description && (
            <p className="mt-1.5 max-w-[60ch] text-sm leading-snug text-[var(--text-secondary)] line-clamp-2">
              {tour.short_description}
            </p>
          )}

          {/* Факты — одной строкой, без пустых полей и без размера группы. */}
          {factsLine && (
            <p data-testid="tour-facts" className="mt-1.5 text-sm text-[var(--text-secondary)] tabular-nums" style={NUMS}>{factsLine}</p>
          )}
          {startLine && (
            <a href="#pickup" data-testid="tour-start-line" className="mt-1.5 flex min-h-[44px] max-w-[80ch] items-center gap-2 text-sm leading-snug text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
              <MapPin className="w-4 h-4 shrink-0 text-[var(--ocean)]" aria-hidden />
              <span className="min-w-0 flex-1 line-clamp-3"><span className="text-[var(--text-primary)]">Начало:</span> {startLine}</span>
              <ChevronRight className="w-4 h-4 shrink-0" aria-hidden />
            </a>
          )}
          {rating > 0 && (
            <p className="mt-1.5 flex items-center gap-1.5 text-sm text-[var(--text-secondary)]">
              <Star className="w-4 h-4 text-[var(--warning)] fill-[var(--warning)]" aria-hidden />
              {rating.toFixed(1)}{tour.review_count ? <span className="opacity-70">· {tour.review_count}</span> : null}
            </p>
          )}

          {/* ═══ Решение — только мобайл (аудит мобильной компоновки, этап 1).
              Цена, состав и путь к заявке стоят сразу под названием, а не за
              описанием, программой и отзывами. Это НЕ вторая форма — только
              цена и переход к единственной форме (#booking). Сплошной фон,
              без стекла (§5). На ≥1024 px цену и форму несёт колонка справа. */}
          <div ref={decisionRef} data-testid="tour-decision" className="lg:hidden mt-4">
            <div className="flex items-baseline gap-2">
              {priceOld && priceOld > price && <span className="text-sm text-[var(--text-muted)] line-through tabular-nums">{formatPrice(priceOld)}</span>}
              <span className="text-[var(--text-primary)] tabular-nums" style={{ fontFamily: FT, fontWeight: 700, fontSize: 26, letterSpacing: '-0.02em', ...NUMS }}>{priceText}</span>
              <span className="text-sm text-[var(--text-secondary)]">{priceLabel}</span>
            </div>
            {includedShown.length > 0 && (
              <p data-testid="tour-included-line" className="mt-1 text-sm leading-snug text-[var(--text-secondary)]">
                Входит: {includedShown.join(', ')}
                {includedMore > 0 && <> · <a href="#included" className="underline underline-offset-2">ещё {includedMore}</a></>}
              </p>
            )}
            <a href="#booking" className="ds-btn ds-btn-primary w-full mt-3.5 justify-center text-base" style={{ minHeight: 48 }}>
              {requestLabel}
            </a>
            <p className="mt-2 text-xs leading-snug text-[var(--text-secondary)]">
              {tourRequestNote(platformAcceptsPayments())}
            </p>
            {compactDates && (
              <TourDatesCompact data={compactDates} basePath={basePath} tourId={Number(tour.id)} tourTitle={tour.title} variant="m" priceUnit={tour.price_unit} basePrice={price} onRequest={datesOnRequest} />
            )}
          </div>

          {/* Спокойные ссылки вместо серой плашки без данных: погода и сводка
              читаются на своих страницах с источником и временем. Настоящее
              закрытие или предупреждение по туре по-прежнему красным блоком ниже. */}
          <p data-testid="tour-pre-trip" className="mt-3 text-sm text-[var(--text-secondary)] border-t border-[var(--border)] pt-3">
            Перед выездом: <Link href="/weather" className="inline-flex items-center min-h-[44px] underline underline-offset-2">погода</Link> и <Link href="/svodka" className="inline-flex items-center min-h-[44px] underline underline-offset-2">сводка по Камчатке</Link>
          </p>
        </div>

        {/* ═══ Колонки: контент 8/12 · липкая бронь 4/12 ═══ */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 pt-5">

          {/* min-w-0: колонка сетки по умолчанию не уже своего самого широкого
              содержимого, и таблица клёва (min-w 520 px) раздвигала её шире
              телефона — месяцы после июня обрезались (Эскиз 13.12). */}
          {/* Абзац — не длиннее 80 знаков: колонка широкая, строка — нет (23.12). */}
          <div className="lg:col-span-8 min-w-0 space-y-12 lg:[&_p]:max-w-[80ch]">
            {/* Первый заголовок после H1 страницы — H2 «Безопасность маршрута
                сегодня» (серверный блок; в герое между H1 и колонкой заголовков
                нет). Стоит в левой колонке: липкая бронь справа не сдвигается. */}
            {safetyToday}
            {/* Статус вулкана (lib/routes/closures, Сыщик 21.11) — первым в колонке. */}
            {closure && <ClosureNotice closure={closure} />}
            {/* ═══ Филмстрип остальных фото ═══
                Внутри колонки 8/12, а не над сеткой: колонка брони начинается
                вровень с ним, и цена с кнопкой попадают в первый экран десктопа
                (аудит П6, #18). «Фото: автор» теперь на самом снимке (угол
                героя), отдельной строки под лентой нет. */}
            {stripPhotos.length > 0 && (
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                {stripPhotos.slice(0, 6).map((src, i) => (
                  <button key={i} type="button" aria-label={`Открыть фото ${i + 2} из ${allPhotos.length}`} onClick={() => setLightbox(i + 1)} className="relative aspect-square rounded-lg overflow-hidden bg-[var(--bg-hover)] group">
                    {/* Та же причина, что у героя: центровка режет головы на
                        портретных кадрах, а в филмстрипе плитка ещё уже. */}
                    {/* Плитка 80–100 px: 640-вариант шёл сюда в 7 раз больше нужного
                        (153 КБ на клетку 89×89, аудит 02.10). srcSet из нарезанных
                        ширин — браузер берёт 320 на телефоне. Снимок с S3 без
                        вариантов едет оригиналом. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoSrc(src, 320)} srcSet={photoSrcSet(src)} sizes="(max-width: 640px) 25vw, 15vw" alt={`${tour.title} — фото ${i + 2}`} loading="lazy" decoding="async" style={{ objectPosition: '50% 30%' }} className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                    {i === 5 && stripPhotos.length > 6 && (
                      <span className="absolute inset-0 bg-black/55 flex items-center justify-center text-white text-sm font-semibold">+{stripPhotos.length - 6}</span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* ═══ Клипы тура (решение владельца 09.10) — короткие петли без
                звука из хранилища. LazyClip не качает файл, пока клип не подошёл
                к экрану, и не играет без связи. Нет клипов — нет блока. */}
            {tour.clips && tour.clips.length > 0 && (
              <section aria-label={`Видео: ${tour.title}`}>
                <Eyebrow>Как это выглядит</Eyebrow>
                {/* Лента и подпись автора — components/tours/TourClips (13.10):
                    «Видео: <оператор>», имя ведёт на страницу оператора. */}
                <TourClips
                  clips={tour.clips}
                  operatorName={tour.operator_name}
                  operatorSlug={tour.operator_slug}
                  operatorPublic={tour.operator_public}
                />
              </section>
            )}

            {/* О туре. short_description отсюда переехал в герой (SEO-аудит
                06.08, цитируемость первого экрана) — здесь остаётся полное
                описание: один и тот же абзац дважды на странице — неопрятность,
                за которую мы уже платили (§11, сторож дублирования). */}
            <section>
              <Eyebrow>О туре</Eyebrow>
              {tour.description?.trim() ? (
                <DescriptionWithFishLinks
                  paragraphs={tour.description.split('\n').filter(p => p.trim())}
                  className="text-[var(--text-secondary)] leading-relaxed space-y-3 text-[15.5px]"
                />
              ) : (
                // Пустой «О туре» читался как сбой страницы (ID119, ID121, #3487):
                // описания нет — так и сказано, коротко о туре — в начале страницы.
                <p className="text-[var(--text-secondary)] leading-relaxed text-[15.5px]" data-testid="tour-no-description">
                  {aboutEmptyText(tour.short_description)}
                </p>
              )}
              <div className="flex flex-wrap gap-2 mt-5">
                {diffBadge && (
                  <span className="text-xs font-semibold px-3 py-1 rounded-full" style={{ background: `color-mix(in srgb, ${diffBadge.color} 14%, transparent)`, color: diffBadge.color }}>{diffBadge.label}</span>
                )}
                {seasonLabel && (
                  <span className="text-xs font-medium px-3 py-1 rounded-full border border-[var(--border)] text-[var(--text-secondary)]"><Calendar className="w-3 h-3 inline mr-1 -mt-0.5" />{seasonLabel}</span>
                )}
                {tour.weather_dependent && (
                  <span className="text-xs font-medium px-3 py-1 rounded-full border text-[var(--warning)]" style={{ borderColor: 'color-mix(in srgb, var(--warning) 40%, transparent)' }}><AlertTriangle className="w-3 h-3 inline mr-1 -mt-0.5" />Зависит от погоды</span>
                )}
              </div>
            </section>

            {/* Акция оператора — его слово о своём туре, со сроком и источником
                (слово владельца 17.11 «покажи»). Цену не меняет. */}
            <TourPromotions promotions={promotions} />

            {/* Рыбалка по сезонам — только для туров, где упомянуты виды рыб
                (решение владельца 06.08). Вопросный заголовок — цитируемый
                блок для AI-поиска, продолжение GEO-линии. */}
            {fishSpecies.length > 0 && (
              <section>
                <Eyebrow>Рыбалка по сезонам</Eyebrow>
                <SectionTitle>Когда какая рыба клюёт?</SectionTitle>
                <FishSeasonCalendar
                  species={fishSpecies}
                  tourMonths={seasonMonthsBetween(tour.season_start, tour.season_end)}
                />
              </section>
            )}
            {fishSpecies.length === 0 && tour.activity_type === 'fishing' && (
              <p className="text-sm text-[var(--text-secondary)]">
                <Link href="/fish" className="font-medium text-[var(--ocean)] underline underline-offset-2 hover:no-underline">
                  Все виды рыб, сезоны и правила рыбалки на Камчатке →
                </Link>
              </p>
            )}

            {/* Программа дня — только если оператор её прислал. Текст шага виден
                сразу, без клика (#3487): до 17.11 он прятался в аккордеон, и
                «перелёт (10 минут)» у Узона был в MCP, а на карточке — нет.
                Разбор программы тот же, что у MCP (programSteps). */}
            {program.length > 0 && (
              <section>
                <Eyebrow>Как проходит день</Eyebrow>
                <SectionTitle>Программа</SectionTitle>
                <ol className="ds-card overflow-hidden p-0">
                  {program.map((step, i) => (
                    <li key={`${step.title}-${i}`} className={`flex items-start gap-3 p-4 ${i > 0 ? 'border-t border-[var(--border)]' : ''}`}>
                      <span
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-sm font-bold"
                        style={{ background: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent)', fontFamily: FT }}
                        aria-hidden
                      >
                        {i + 1}
                      </span>
                      <div className="flex-1 min-w-0 pt-1.5">
                        <p className="text-sm font-semibold text-[var(--text-primary)]">{step.title}</p>
                        {step.text && (
                          <p className="mt-1 text-sm leading-relaxed text-[var(--text-secondary)]">{step.text}</p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/* Что входит и что не входит — две секции со своими заголовками
                (#3487): под одним «Что включено» пункт «не входит» читался как
                входящий в цену. */}
            {included.length > 0 && (
              <section id="included" className="scroll-mt-24">
                <Eyebrow>Снаряжение и сборы</Eyebrow>
                <SectionTitle>Входит в стоимость</SectionTitle>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
                  {included.map(item => (
                    <li key={item} className="flex items-start gap-2.5"><CheckCircle2 className="w-5 h-5 text-[var(--success)] shrink-0 mt-0.5" aria-hidden /><span className="text-sm text-[var(--text-primary)]">{item}</span></li>
                  ))}
                </ul>
              </section>
            )}
            {notIncluded.length > 0 && (
              <section>
                {included.length === 0 && <Eyebrow>Снаряжение и сборы</Eyebrow>}
                <SectionTitle>Не входит в стоимость</SectionTitle>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
                  {notIncluded.map(item => (
                    <li key={item} className="flex items-start gap-2.5"><XCircle className="w-5 h-5 text-[var(--text-secondary)] shrink-0 mt-0.5" aria-hidden /><span className="text-sm text-[var(--text-secondary)]">{item}</span></li>
                  ))}
                </ul>
              </section>
            )}

            {/* Что взять — рабочий чек-лист сборов */}
            {whatToBring.length > 0 && (
              <section>
                <SectionTitle icon={Backpack}>Что взять с собой</SectionTitle>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {whatToBring.map((item, i) => {
                    const checked = packed.has(i);
                    return (
                      <button
                        key={item}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => togglePacked(i)}
                        className="flex items-center gap-2.5 rounded-lg border p-3 text-left text-sm transition-all duration-200"
                        style={{
                          minHeight: 44,
                          borderColor: checked ? 'color-mix(in srgb, var(--accent) 55%, transparent)' : 'var(--border)',
                          background: checked ? 'color-mix(in srgb, var(--accent) 8%, transparent)' : 'var(--bg-card)',
                        }}
                      >
                        <span
                          className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md border transition-all duration-200"
                          style={{
                            borderColor: checked ? 'var(--accent)' : 'var(--border-strong, var(--border))',
                            background: checked ? 'var(--accent)' : 'transparent',
                          }}
                        >
                          {checked && <Check className="w-3 h-3 text-[var(--bg-card)]" aria-hidden />}
                        </span>
                        <span className={checked ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}>{item}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Безопасность — правила от оператора + живые предупреждения платформы */}
            <section>
              <SectionTitle icon={Shield} iconColor="var(--success)">Безопасность</SectionTitle>
              <SafetyWarnings tourId={tour.id} />

              {safetyNotes.length > 0 && (
                <div
                  className="mt-4 rounded-lg border overflow-hidden"
                  style={{ borderColor: 'color-mix(in srgb, var(--danger) 30%, transparent)', background: 'color-mix(in srgb, var(--danger) 7%, transparent)' }}
                >
                  <div className="flex items-center gap-3 p-4 border-b" style={{ borderColor: 'color-mix(in srgb, var(--danger) 20%, transparent)' }}>
                    <span className="grid h-9 w-9 place-items-center rounded-lg shrink-0" style={{ background: 'color-mix(in srgb, var(--danger) 15%, transparent)' }}>
                      <LifeBuoy className="w-5 h-5 text-[var(--danger)]" aria-hidden />
                    </span>
                    <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]" style={{ fontFamily: FT }}>
                      Правила на маршруте
                    </h3>
                  </div>
                  <ul className="p-4 space-y-2">
                    {safetyNotes.map(note => (
                      <li key={note} className="flex items-start gap-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--danger)]" />
                        {note}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Только то, чему есть источник (§4.0, аудит П6, #138).
                  Обещание о скорости ответа оператора снято: время
                  ответа никто не измерял. «Контур безопасности» — только при
                  связи тура с маршрутом (operator_tours.route_id). */}
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  'Условия и детали подтверждаются оператором до оплаты',
                  ...(tour.route_id ? ['Маршрут проходит через контур безопасности платформы'] : []),
                  // Строки про размер группы здесь нет (04.12): число людей на
                  // страницу тура не выводится ни словами, ни разметкой.
                ].map(t => (
                  <div key={t} className="flex items-start gap-2.5"><CheckCircle2 className="w-5 h-5 text-[var(--success)] shrink-0 mt-0.5" /><span className="text-sm text-[var(--text-secondary)]">{t}</span></div>
                ))}
              </div>
            </section>

            {/* Как турист попадает на тур (932). Отвечает на вопрос покупателя
                «ждать меня или ехать самому», а не «где точка сбора»: у восьми
                живых туров точки сбора нет и быть не должно — операторы
                забирают сами. Не записано — блока нет. */}
            {(() => {
              const pickup = pickupForCard(tour.pickup_type, tour.pickup_details, tour.meeting_point);
              if (!pickup) return null;
              return (
                <section id="pickup" className="scroll-mt-24">
                  <SectionTitle icon={MapPin}>{pickup.title}</SectionTitle>
                  <div className="ds-card p-5 space-y-2.5">
                    <p className="text-sm text-[var(--text-secondary)]">{pickup.summary}</p>
                    {pickup.lines.map((line: string, i: number) => (
                      <div key={i} className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)]">
                        <MapPin className="w-4 h-4 text-[var(--ocean)] shrink-0 mt-0.5" />{line}
                      </div>
                    ))}
                    <p className="text-xs text-[var(--text-muted)] pt-1">Точное время оператор подтверждает после заявки.</p>
                  </div>
                </section>
              );
            })()}

            {/* Старая точка сбора: показывается только там, где новое поле не
                заполнено, иначе один и тот же ответ звучал бы дважды. */}
            {!tour.pickup_type && tour.meeting_point && (
              <section id="pickup" className="scroll-mt-24">
                <SectionTitle icon={MapPin}>Точка сбора</SectionTitle>
                <div className="ds-card p-5 space-y-2.5">
                  {tour.meeting_point.split('\n').filter(l => l.trim()).map((line, i) => (
                    <div key={i} className="flex items-start gap-2.5 text-sm text-[var(--text-secondary)]">
                      <MapPin className="w-4 h-4 text-[var(--ocean)] shrink-0 mt-0.5" />{line}
                    </div>
                  ))}
                  <p className="text-xs text-[var(--text-muted)] pt-1">Точное время оператор подтверждает после заявки.</p>
                </div>
              </section>
            )}

            {/* Отмена и возврат — только текст поля cancellation_policy, как
                есть, без пересказа числами. Поля нет — блока нет: «уточнит
                оператор» говорит форма заявки, а карточка типовых условий
                за оператора не сочиняет. */}
            {cancellation.kind === 'policy' && (
              <section>
                <SectionTitle icon={RotateCcw}>Отмена и возврат</SectionTitle>
                <div className="ds-card p-5 space-y-2.5" data-tour-cancellation={cancellation.kind}>
                  {cancellation.lines.map((line, i) => (
                    <p key={i} className="text-sm text-[var(--text-secondary)]">{line}</p>
                  ))}
                  <p className="text-xs text-[var(--text-muted)] pt-1">
                    Условия оператора. Спорные случаи решаются с ним напрямую.
                  </p>
                </div>
              </section>
            )}

            {/* Оператор — гибрид: бронь через платформу, прямая связь рядом */}
            <section>
              <Eyebrow>Кто проводит</Eyebrow>
              <div className="ds-card p-5">
                <div className="flex flex-wrap items-center gap-4">
                  {operatorHref ? (
                    <Link href={operatorHref} aria-label={`Страница оператора «${tour.operator_name}»`} className="shrink-0 rounded-full">
                      {operatorBadge}
                    </Link>
                  ) : operatorBadge}
                  <div className="flex-1 min-w-[10rem]">
                    <p className="font-semibold text-[var(--text-primary)]" style={{ fontFamily: FD }}>
                      <OperatorNameLink name={tour.operator_name} slug={tour.operator_slug} isPublic={tour.operator_public} />
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{guidePerformer?.mode === 'neutral' ? NEUTRAL_PERFORMER_LINE : 'Проводит этот тур сам'}</p>
                    {/* 235-ФЗ: гид, который продаёт тур сам, — номер и ссылка на запись реестра (ФИО — имя выше) */}
                    {guidePerformer?.mode === 'registry' && (
                      <div className="mt-1"><RegistryLine v={guidePerformer.view} compact /></div>
                    )}
                    {operatorHref && (
                      <Link href={operatorHref} className="text-[13px] text-[var(--ocean)] inline-flex items-center gap-1 mt-1 hover:underline underline-offset-2">
                        Страница оператора и все его туры
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                      </Link>
                    )}
                    {/* Исполнитель — оператор, платформа — информационная система
                        (решение владельца 05.10); турист видит, с кем договаривается. Реквизиты не записаны — говорим это, не прячем. */}
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                      Исполнитель: {sellerRequisitesLine(tour) ?? 'реквизиты оператора не записаны на платформе'}
                    </p>
                    {/* Надписи «Проверен платформой» здесь больше нет (слово
                        владельца 04.12: проверены все операторы, отметка ничем
                        не раскрыта). Реквизиты исполнителя — строкой выше. */}
                  </div>
                  <MessageOperatorButton operatorPartnerId={tour.operator_id} tourId={tour.id} tourTitle={tour.title} />
                </div>

                {contacts.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-[var(--border)]">
                    <div className="flex flex-wrap gap-2">
                      {primaryContacts.map(c => (
                        <PartnerContactLink
                          key={c.href}
                          href={c.href}
                          channel={c.channel}
                          entityId={String(tour.id)}
                          {...(c.icon !== 'phone' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                          className="ds-btn ds-btn-secondary text-sm inline-flex items-center gap-2"
                        >
                          {c.icon === 'phone' ? <Phone className="w-4 h-4 text-[var(--ocean)]" /> : c.icon === 'video' ? <Video className="w-4 h-4 text-[var(--ocean)]" /> : c.icon === 'site' ? <Globe className="w-4 h-4 text-[var(--ocean)]" /> : c.icon === 'whatsapp' ? <MessageCircle className="w-4 h-4 text-[var(--success)]" /> : c.icon === 'max' ? <MessageSquare className="w-4 h-4 text-[var(--ocean)]" /> : <Send className="w-4 h-4 text-[var(--ocean)]" />}
                          {c.label}
                        </PartnerContactLink>
                      ))}
                      {moreContacts.length > 0 && (
                        <button
                          type="button"
                          aria-expanded={contactsOpen}
                          aria-controls="operator-more-contacts"
                          onClick={() => setContactsOpen(v => !v)}
                          className="ds-btn ds-btn-secondary text-sm inline-flex items-center gap-2 cursor-pointer"
                          style={{ minHeight: 44 }}
                        >
                          Другие контакты
                          <ChevronDown className={`w-4 h-4 text-[var(--ocean)] transition-transform ${contactsOpen ? 'rotate-180' : ''}`} />
                        </button>
                      )}
                    </div>
                    {contactsOpen && moreContacts.length > 0 && (
                      <div id="operator-more-contacts" className="flex flex-wrap gap-2 mt-2">
                        {moreContacts.map(c => (
                          <PartnerContactLink
                            key={c.href}
                            href={c.href}
                            channel={c.channel}
                            entityId={String(tour.id)}
                            {...(c.icon !== 'phone' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                            className="ds-btn ds-btn-secondary text-sm inline-flex items-center gap-2"
                          >
                            {c.icon === 'phone' ? <Phone className="w-4 h-4 text-[var(--ocean)]" /> : c.icon === 'video' ? <Video className="w-4 h-4 text-[var(--ocean)]" /> : c.icon === 'site' ? <Globe className="w-4 h-4 text-[var(--ocean)]" /> : c.icon === 'whatsapp' ? <MessageCircle className="w-4 h-4 text-[var(--success)]" /> : c.icon === 'max' ? <MessageSquare className="w-4 h-4 text-[var(--ocean)]" /> : <Send className="w-4 h-4 text-[var(--ocean)]" />}
                            {c.label}
                          </PartnerContactLink>
                        ))}
                      </div>
                    )}
                    {/* Часы звонков из partners.contacts.phone_hours (840):
                        когда партнёр берёт трубку — факт из БД, не выдумка. */}
                    {phoneHours && (
                      <p className="text-xs text-[var(--text-muted)] mt-2">Звонки: {phoneHours}</p>
                    )}
                  </div>
                )}
              </div>
              {/* Другие предложения к тому же месту (слово владельца 29.10,
                  «3 да»): нейтральная строка, без цен и сравнений. */}
              <div className="mt-3">
                <PlaceOffersLine offers={placeOffers} />
              </div>
            </section>

            {/* Вопросы и ответы (слово владельца 17.11 «2 да но аккуратно»):
                ответы — теми же функциями, что разделы выше (lib/tours/tour-faq),
                без ответа нет и вопроса; разметка FAQPage — из того же массива. */}
            <FaqSection
              collapsible
              items={faqItems}
              heading={<SectionTitle icon={HelpCircle}>Вопросы и ответы</SectionTitle>}
            />

            {/* Отзывы. id — якорь ссылки из просьбы об отзыве после тура
                (lib/tours/tour-anchors): до 13.10 его не было, и ссылка
                открывала карточку с начала. */}
            {(reviews.length > 0 || reviewsLinked) && (
            <section id={TOUR_REVIEWS_ANCHOR} className="scroll-mt-24">
              <SectionTitle icon={Star} iconColor="var(--warning)">
                {reviews.length > 0 ? 'Отзывы' : 'Оставить отзыв'}
                {reviews.length > 0 && <span className="text-sm font-normal text-[var(--text-muted)] ml-1" style={{ fontFamily: FT }}>({reviews.length})</span>}
              </SectionTitle>
              {/* Есть отзывы — есть рейтинг (владелец 07.08): сводка над
                  списком из rating/review_count тура, которые пересчитываются
                  из живых отзывов при каждой публикации. */}
              {reviews.length > 0 && rating > 0 && (
                <div className="flex items-center gap-2.5 mb-5">
                  <span className="text-[var(--text-primary)]" style={{ fontFamily: FD, fontWeight: 700, fontSize: 28, letterSpacing: '-0.02em' }}>{rating.toFixed(1)}</span>
                  <div>
                    <Stars rating={Math.round(rating)} />
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">{tour.review_count ?? reviews.length} {plural(tour.review_count ?? reviews.length, 'отзыв', 'отзыва', 'отзывов')}</p>
                  </div>
                </div>
              )}
              {reviews.length > 0 ? (
                <div className="space-y-5">
                  {reviews.map(r => (
                    <div key={r.id} className="pb-5 border-b border-[var(--border)] last:border-0 last:pb-0">
                      <div className="flex items-start justify-between gap-4 mb-2">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0" style={{ background: 'color-mix(in srgb, var(--accent) 15%, transparent)' }}><span className="text-sm font-bold text-[var(--accent)]">{r.author_name.charAt(0)}</span></div>
                          <div>
                            <p className="text-sm font-medium text-[var(--text-primary)]">{r.author_name}</p>
                            {r.author_city && <p className="text-xs text-[var(--text-muted)]">{r.author_city}</p>}
                          </div>
                        </div>
                        <div className="text-right shrink-0"><Stars rating={r.rating} />{r.trip_date && <p className="text-xs text-[var(--text-muted)] mt-1">{r.trip_date}</p>}</div>
                      </div>
                      <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{r.comment}</p>
                      {r.operator_reply && (
                        <div className="mt-3 border-l-2 border-[var(--ocean)] pl-3">
                          <p className="text-xs text-[var(--text-muted)]">Ответ оператора</p>
                          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{r.operator_reply}</p>
                        </div>
                      )}
                      {(r.photos?.length ?? 0) > 0 && (
                        <div className="flex gap-2 mt-3">
                          {r.photos!.slice(0, 3).map((url) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={url}
                              src={photoSrc(url, 320)}
                              alt={`Фото из отзыва ${r.author_name}`}
                              loading="lazy"
                              className="w-20 h-20 rounded-lg object-cover bg-[var(--bg-hover)]"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {/* Форма доступна и при существующих отзывах — раньше она
                      рендерилась только в пустом состоянии, и второй отзыв
                      оставить было неоткуда. */}
                  <div className="text-center">
                    <TourReviewForm tourId={tour.id} />
                  </div>
                </div>
              ) : (
                /* Отзывов нет, гость пришёл по ссылке #reviews: только форма,
                   без плашки «Пока никто не оставил отзыв». Форма сама
                   говорит, что отзыв оставляют после завершённой поездки. */
                <div className="text-center">
                  <TourReviewForm tourId={tour.id} />
                </div>
              )}
            </section>
            )}

            {/* Кузьмич */}
            {/* Оттенки — через color-mix: классы вида border-[var(--x)]/25
                Tailwind 3 не собирает, и карточка получала белую рамку
                preflight вместо цвета (аудит П6, #139). */}
            <div>
              {/* Чат на сайте — с вопросом об этом туре, Telegram и MAX — с параметром запуска
                  `tour_<номер>`: бот открывается, уже зная тур (05.12, components/tours/TourKuzmichAsk). */}
              <TourKuzmichAsk tourId={tour.id} title={tour.title} />
              {/* Внешние ИИ — второй уровень, вопрос о самой странице (#3468): «стоит ли ехать»
                  ChatGPT понял как «сравни с рынком» и ушёл к другим компаниям. */}
              <AskYourAi
                className="mt-4"
                question={`Что входит в тур «${tour.title}», как проходят дни программы и что взять с собой?`}
                pageUrl={`${CANONICAL_BASE_URL}/catalog/tours/${encodeURIComponent((tour as { slug?: string | null }).slug || tour.id)}`}
              />
            </div>
          </div>

          {/* ─── Липкая бронь ─── */}
          <aside className="lg:col-span-4">
            {/* Липкая колонка не выше окна: прежняя (1700+ px при окне 900)
                прилипала верхом, и кнопка «Оставить заявку» оставалась под
                экраном почти всю прокрутку (аудит П6, #16/#20/#77). Теперь
                колонка прокручивается сама, и низ формы достижим всегда. */}
            {/* Без overscroll-contain: дойдя до конца, колесо над колонкой
                должно листать страницу, а не упираться (приёмка П6, #4). */}
            <div className="lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pb-2 space-y-4">
              <div className="ds-card p-6">
                <div className="flex items-baseline gap-2 mb-1">
                  {priceOld && priceOld > price && <span className="text-base text-[var(--text-muted)] line-through">{formatPrice(priceOld)}</span>}
                  <span className="text-[var(--accent)]" style={{ fontFamily: FT, fontWeight: 700, fontSize: 30, letterSpacing: '-0.02em', ...NUMS }}>{priceText}</span>
                </div>
                <p className="text-sm text-[var(--text-secondary)] mb-4">{priceLabel}</p>

                {/* Ближайшие даты — сразу под ценой в правой колонке (десктоп);
                    на телефоне тот же блок стоит в карточке решения. */}
                {compactDates && (
                  <TourDatesCompact data={compactDates} basePath={basePath} tourId={Number(tour.id)} tourTitle={tour.title} variant="d" priceUnit={tour.price_unit} basePrice={price} onRequest={datesOnRequest} />
                )}

                {/* Действие — сразу под ценой, в первом экране десктопа. Без него
                    на 1440×900 цена стояла на y≈605, а первая кнопка (submit) —
                    на y≈1850: щит, заголовок формы и календарь съедали экран
                    (приёмка П6, «Цена и CTA — в первых 900px»). Это не вторая
                    форма — переход к единственной (#booking). На телефоне ту же
                    роль играет карточка решения (lg:hidden), поэтому здесь —
                    только lg. */}
                <a href="#booking" data-testid="aside-cta" className="hidden lg:flex ds-btn ds-btn-primary w-full mb-4 mt-4 justify-center text-sm" style={{ minHeight: 44 }}>
                  {requestLabel}
                </a>

                {/* Щит — НАД формой: главная гарантия стоит до действия, а не
                    после кнопки (аудит П6, #144). */}
                <div className="mb-5 rounded-lg border border-[var(--border)] bg-[var(--bg-hover)] p-3 flex items-start gap-2">
                  <Shield className="w-4 h-4 text-[var(--success)] shrink-0 mt-0.5" />
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{platformAcceptsPayments()
                    ? 'Оплата — только после того, как оператор подтвердит детали, погоду и даты. Без скрытых комиссий.'
                    : 'Оплата — напрямую оператору, после того как он подтвердит детали, погоду и даты. Ведар платежи не принимает.'}</p>
                </div>

                {/* scroll-mt: на якорь ведут карточка решения и нижняя панель —
                    без отступа форма уходит под фиксированную шапку. */}
                <div id="booking" ref={bookingRef} className="scroll-mt-24" data-tour-id={tour.id} data-tour-slug={(tour as { slug?: string | null }).slug ?? undefined}>
                  {/* Про оплату говорит щит над формой — здесь вторая плашка с тем же
                      («оплата только после подтверждения») была дублем (Эскиз 13.12). */}
                  <p className="mb-2 text-sm text-gray-600" data-testid="request-not-booking">Заявка — не бронь: оператор подтвердит даты и места.</p>
                  <BookingFormClient datesAbove={compactDates !== null} dateOnRequest={datesOnRequest !== null} initialGuests={prefill.guests} initialDate={prefill.date} tourId={tour.id} basePrice={price} tourTitle={tour.title}
                    priceUnit={tour.price_unit}
                    askSeatsFirst={askSeatsFirst}
                    seasonWindow={seasonWindow}
                    seasonNote={seasonNote}
                    anyDate={anyDate}
                    vedarSeats={compactDates?.vedar ? { dateNote: compactDates.vedar.dateNote, dates: compactDates.vedar.dates } : null}
                    cancellationTerms={{
                      freeDays: tour.cancellation_free_days ?? null,
                      lateRefundPercent: tour.cancellation_late_refund_percent ?? null,
                    }}
                    cancellationFacts={{ cancellation_policy: tour.cancellation_policy, safety_notes: tour.safety_notes ?? null }}
                    duration={{ multi_day_count: tour.multi_day_count, duration_hours: tour.duration_hours == null ? null : Number(tour.duration_hours) }} />
                </div>
              </div>

              <div className="flex gap-2">
                <button onClick={handleShare} className="flex-1 ds-card flex items-center justify-center gap-2 py-2.5 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer" style={{ minHeight: 44 }}>
                  <Share2 className="w-4 h-4" /> Поделиться
                </button>
                <button onClick={handleWishlist} disabled={wishlistLoading} className="flex-1 ds-card flex items-center justify-center gap-2 py-2.5 text-sm transition-colors cursor-pointer disabled:opacity-50" style={{ minHeight: 44, ...(wishlisted ? { color: 'var(--danger)' } : { color: 'var(--text-secondary)' }) }}>
                  <Heart className={`w-4 h-4 ${wishlisted ? 'fill-current' : ''}`} />{wishlisted ? 'В избранном' : 'В избранное'}
                </button>
              </div>
              <CompareToggle tourId={Number(tour.id)} className="mt-2" />
              {shareStatus && (
                <p className="mt-2 text-xs text-[var(--text-secondary)] text-center" aria-live="polite">{shareStatus}</p>
              )}
              {wishlistError && (
                <p className="mt-2 text-xs text-[var(--danger)] text-center">{wishlistError}</p>
              )}
            </div>
          </aside>
        </div>

        {/* «Похожие туры» — после всей сетки «рассказ + форма» (спецификация
            Эскиза 07.12): на телефоне ниже «Оставить заявку», на 1440 — с
            отступом сверху, чтобы липкая форма не наезжала при отлипании. */}
        {relatedTours}
        {crossLink}

        {/* Дата правки записи тура (lib/seo/record-modified, аудит 20.11). */}
        <RecordModified value={tour.updated_at} className="mt-8 text-xs text-[var(--text-muted)]" />

        {/* Партнёрских блоков здесь НЕТ (решение владельца 04.08). Агрегаторы
            билетов и отелей выводили под карточкой рекламный дисклеймер с ИНН
            посторонних юрлиц — на странице тура НАШЕГО проверенного оператора
            это выглядит как подмена продавца и бьёт по доверию. Карточка тура
            продаёт тур оператора, а не чужие сервисы. */}
      </div>

      {/* ═══ Контекстная нижняя панель — только мобайл (аудит мобильной
          компоновки, этап 2). Заменяет на карточке тура глобальную кнопку
          «Хочу тур» (плавающей кнопки больше нет, 19.10): безадресная заявка рядом
          с заявкой на конкретный тур — два контура бронирования. Панель —
          ДЕЙСТВИЕ, поэтому непрозрачная (§5), и учитывает safe-area.
          Нижней навигации под ней нет (развилка 5, решение владельца 24.09),
          поэтому и резерва под неё нет. Видна только между карточкой решения
          и формой (barShown, IntersectionObserver выше). */}
      <div
        ref={barRef}
        data-testid="tour-bottom-bar"
        data-lifted={barLift > 0 ? '' : undefined}
        aria-hidden={!barShown}
        className={`lg:hidden fixed inset-x-0 z-40 border-t transition-[transform,bottom] duration-200 ${barShown ? 'translate-y-0' : 'translate-y-full pointer-events-none'}`}
        style={{
          bottom: barLift,
          background: 'var(--bg-card)',
          borderColor: 'var(--border)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div className="flex items-center gap-3 px-4 py-2.5">
          {/* Цена и подпись колонкой: в одной строке подпись «за чел./день»
              съедалась до «з…», а на 360 пропадала вовсе (аудит бронирования
              05.12). Ширину колонке задаёт сама цена, подпись может перенестись. */}
          <div className="shrink-0 max-w-[45%]" data-testid="tour-bottom-bar-price">
            <span className="block text-[var(--accent)] whitespace-nowrap" style={{ fontFamily: FT, fontWeight: 700, fontSize: 19, lineHeight: 1.15, letterSpacing: '-0.02em', ...NUMS }}>{priceText}</span>
            <span className="block text-xs leading-tight text-[var(--text-secondary)]">{priceLabel}</span>
          </div>
          {/* Вошедшему без даты — к датам (#dates); с датой и гостю — к форме. */}
          <a
            href={askDate ? '#dates' : '#booking'}
            onClick={askDate ? (e) => { e.preventDefault(); scrollToDates(); } : undefined}
            tabIndex={barShown ? undefined : -1}
            className="ds-btn ds-btn-primary text-sm flex-1 min-w-0 !whitespace-normal text-center leading-tight"
            style={{ minHeight: 44 }}
          >
            {askDate ? 'Выбрать дату' : requestLabel}
          </a>
        </div>
      </div>

      </main>

      {/* Футер — только desktop (§2): юрлицо, ИНН, оферта и контакты на
          странице, где продаём (аудит П6, #30). */}
      <div className="hidden md:block">{footer}</div>

      {lightbox !== null && allPhotos.length > 0 && (
        <PhotoLightbox images={allPhotos} alt={tour.title} startIdx={lightbox} onClose={() => setLightbox(null)} captions={photoCaptions} />
      )}
    </div>
  );
}

/** Страница тура: выбранная дата общая для блока «Ближайшие даты» (два экземпляра) и формы заявки. */
export default function TourDetailClient(props: Parameters<typeof TourDetailInner>[0]) {
  return (
    <TourDateProvider>
      <TourDetailInner {...props} />
    </TourDateProvider>
  );
}
