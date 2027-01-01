'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { Copy, Check, MapPin, Calendar, Share2, ExternalLink, ShieldCheck, ShieldAlert, Download, Navigation, LifeBuoy } from 'lucide-react';
import Link from 'next/link';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import type { MapMarker } from '@/components/shared/leaflet-types';
import { MCHS_ONLINE_FORM_URL, MCHS_DEADLINE_SHORT } from '@/lib/safety/mchs-registration';
import { funnelBeacon } from '@/lib/funnel/beacon';
import { useMyReferralCode } from '@/hooks/useMyReferralCode';
import { withReferral } from '@/lib/referral/link';
import { tourPath } from '@/lib/tours/tour-url';
import { dayPriceLine } from '@/lib/planner/day-price';
import { ruCalendarDate } from '@/lib/trips/trip-dates';
import { OfflineSave } from './_OfflineSave';
import { maxShareUrl, telegramShareUrl } from '@/lib/trips/share-links';
import { PlanKindOffers, PlanTourRule } from '@/components/plans/PlanKindOffers';
import { dayAvailabilityLine, type TripDayAvailability } from '@/lib/trips/day-availability';
// Подпись зоны — общим словарём (#3199): свой давал «Мильковская» западной
// зоне и «Тигильская» северной — округа, которые база относит к другим зонам.
import { zoneName } from '@/lib/planner/zone-style';
import { dayCardWarning, runLabel, safetyBlock, shortWeatherLine, tourRuns } from '@/lib/planner/day-card-view';
import { planHeaderStatus } from '@/lib/safety/place-zones';
import { SafetyBlock } from '@/components/planner/SafetyBlock';
import { TripToday } from '@/components/planner/TripToday';
import { BeforeTripBlock } from '@/components/trips/BeforeTripBlock';
import type { BeforeTrip } from '@/lib/trips/trip-now-types';
import { planDayDaylight } from '@/lib/planner/day-daylight';

const LeafletMap = dynamic(() => import('@/components/shared/LeafletMap'), { ssr: false });

interface DayPlan {
  day: number;
  zone: string;
  title: string;
  activityType: string;
  priceFrom: number;
  priceTo: number;
  coords: [number, number];
  /** Точки у тура нет, `coords` — подставленный город (движок плана). */
  pointUnknown?: boolean;
  defaultTransport: string;
  /** Тур дня от движка — цена с единицей (lib/planner/day-price, #2304). */
  realPrice?: number;
  priceMissing?: string;
  realTour?: { tourId?: string; priceUnit?: string; priceLabel?: string };
  /** Самостоятельный день из БД мест — ссылка на карточку места (21.11). */
  placeHref?: string;
  /**
   * Предупреждения дня от движка: закрытие парка, «только с гидом», МЧС,
   * лимит парка. До пруфа с прода 06.11 страница их не показывала вовсе, и
   * то, что агент знал и говорил, человек на странице плана не видел.
   */
  dayWarnings?: string[];
}

/** Тур к дню — прикладывает share-API (top_tours по activityType). */
interface ShareTour {
  id: string;
  slug?: string | null;
  title: string;
  base_price: string;
  operator_name: string;
  /** partners.slug / partners.is_public — страница оператора; закрыта или без адреса — имя текстом (13.10). */
  operator_slug?: string | null;
  operator_public?: boolean | null;
  /** Сколько туров вида всего (подбор по виду, правило 1в); у тура черновика нет. */
  offers_of_kind?: number;
}

export interface Trip {
  /** trip — опубликованная поездка из /planner; draft — черновик плана Кузьмича или MCP (#2225). */
  source?: 'trip' | 'draft';
  /** Откуда черновик: чат, MCP, группа или личный кабинет (замена дня, #3394). */
  draft_surface?: 'chat' | 'mcp' | 'group' | 'cabinet';
  /** Только у черновика: до какого момента ссылка открывается онлайн (ISO). */
  expires_at?: string;
  id: string;
  title: string;
  arrival_date: string | null;
  departure_date: string | null;
  places: string[];
  activities: string[];
  days: DayPlan[];
  transport_by_day: Record<string, string>;
  top_tours?: Record<string, ShareTour>;
  /** Только у черновика: тур, который поставил в день сам план (номер дня → тур). */
  day_tours?: Record<string, ShareTour>;
  /** Места тура на дату дня: четыре исхода (lib/trips/day-availability, share-API). */
  availability?: Record<string, TripDayAvailability>;
  /** Прогноз на дату дня (Open-Meteo, горизонт 16 суток; B-5). */
  weather?: Record<string, { date: string; tempMin: number; tempMax: number; windKmh: number; precipMm: number; description: string; bad: boolean }>;
  /** Запасные туры дня при непогоде (contingency_rules операторов; B-5). Город — place_href, без тура. */
  plan_b?: Record<string, Array<{ tour_id?: string | null; slug?: string | null; title: string; place_href?: string | null }>>;
  /** Сводка МЧС и прочие строки блока «Безопасность и разрешения», не про форму плана. */
  safety_notes?: Array<{ type: string; severity: string; message: string }>;
  /** Обстановка по дням — только за три дня до начала (lib/trips/before-trip, #5033). */
  before_trip?: BeforeTrip;
}


/** Статус дня из safety-слоя платформы (fail-soft: нет данных — блока нет). */
function useDayStatus(planZones: readonly string[]): { title: string | null; hasAlert: boolean } | null {
  const [status, setStatus] = useState<{ title: string | null; hasAlert: boolean } | null>(null);
  const zonesKey = planZones.join(',');
  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/public/safety-status', { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : null))
      .then((d: unknown) => {
        // Сводка — только о зонах плана (слово владельца 22.11), по районам,
        // которые записала лента; тревога в крае без совпадения остаётся
        // тревогой, а не зелёной галочкой (ревью #3690). Источник
        // недоступен — статуса дня нет (fail-soft), а не «спокойно».
        const next = planHeaderStatus(d, zonesKey ? zonesKey.split(',') : []);
        if (next) setStatus(next);
      })
      .catch(() => { /* нет данных — нет блока */ });
    return () => ctrl.abort();
  }, [zonesKey]);
  return status;
}


const ZONE_COLORS: Record<string, string> = {
  avachinsky: 'var(--accent)',
  eastern: 'var(--ocean)',
  northern: 'var(--success)',
  western: '#8B5CF6',
};

const TRANSPORT_LABELS: Record<string, string> = {
  walking: 'Пешком',
  jeep: 'Джип',
  helicopter: 'Вертолёт',
  boat: 'Катер',
};

export function TripShareClient({ trip, token }: { trip: Trip; token: string }) {
  const [copied, setCopied] = useState(false);
  const dayStatus = useDayStatus([...new Set(trip.days.map((d) => d.zone).filter((z): z is string => typeof z === 'string' && z.length > 0))].sort());

  // Регистрация МЧС из плана (C-7): маршрут и даты уже в плане — несём их в
  // /register предзаполнением. В query только название, дни и даты; ПД (имена,
  // телефоны группы) человек вводит сам на форме. Регистрацию подтверждает
  // сам турист — автоотправки от его имени нет.
  const mchsQuery = (() => {
    const q = new URLSearchParams();
    q.set('name', trip.title.slice(0, 200));
    const desc = trip.days.map((d) => `День ${d.day}: ${d.title}`).join('\n').slice(0, 2000);
    if (desc) q.set('desc', desc);
    if (trip.arrival_date && /^\d{4}-\d{2}-\d{2}$/.test(trip.arrival_date)) q.set('start', trip.arrival_date);
    if (trip.departure_date && /^\d{4}-\d{2}-\d{2}$/.test(trip.departure_date)) q.set('end', trip.departure_date);
    return q.toString();
  })();

  // Карта плана: нумерованные точки дней (координаты уже в данных дня).
  const mapMarkers: MapMarker[] = trip.days
    .filter((d) => Array.isArray(d.coords) && d.coords.length === 2)
    .map((d) => ({
      id: String(d.day),
      coords: d.coords,
      title: `День ${d.day}: ${d.title}`,
      color: d.zone === 'avachinsky' ? 'orange' : d.zone === 'eastern' ? 'blue' : d.zone === 'northern' ? 'green' : 'purple',
    }));
  const rawShareUrl = typeof window !== 'undefined' ? window.location.href : `https://vedarai.ru/trip/${token}`;
  // Главный реферальный сценарий — «отправь группе свой план» (стратегия
  // 14.08): если смотрящий вошёл и у него есть код, ссылка несёт его метку —
  // каждый в группе открывает тот же план, а рекомендация засчитывается.
  // Гость шлёт обычную ссылку; ничего из безопасности меткой не гейтится.
  const myCode = useMyReferralCode();
  const shareUrl = withReferral(rawShareUrl, myCode);
  const shareText = `${trip.title} — маршрут по Камчатке на ${trip.days.length} дней`;
  const runs = tourRuns(trip.days);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const tgUrl = telegramShareUrl(shareUrl, shareText);
  const maxUrl = maxShareUrl(shareUrl, shareText);
  // Календарные дни без перевода в пояс браузера (lib/trips/trip-dates, 07.11).
  const dateRange = trip.arrival_date && trip.departure_date
    ? `${ruCalendarDate(trip.arrival_date)} – ${ruCalendarDate(trip.departure_date)}` : null;
  const isDraft = trip.source === 'draft';
  const expiresLabel = (() => {
    if (!trip.expires_at) return null;
    const d = new Date(trip.expires_at);
    return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  })();

  return (
    <div className="min-h-screen" style={{ background: 'var(--bg-primary)' }}>
      <div className="border-b" style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}>
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link href="/" className="font-bold text-lg" style={{ color: 'var(--accent)' }}>KH</Link>
          <Link href="/planner" className="ds-btn ds-btn-primary text-sm px-4 py-2">
            Создать свой маршрут
          </Link>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="font-playfair text-3xl font-bold mb-2" style={{ color: 'var(--text-primary)' }}>
            {trip.title}
          </h1>
          <div className="flex flex-wrap gap-3 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {dateRange && (
              <span className="flex items-center gap-1">
                <Calendar className="w-4 h-4" />{dateRange}
              </span>
            )}
            <span className="flex items-center gap-1">
              <MapPin className="w-4 h-4" />
              {trip.days.length} {trip.days.length === 1 ? 'день' : trip.days.length < 5 ? 'дня' : 'дней'}
            </span>
          </div>
          {/* Черновик из чата (#2225): откуда план, сколько живёт ссылка и где
              его менять — словами, чтобы ссылка через неделю не стала сюрпризом. */}
          {isDraft && (
            <p className="mt-3 text-sm" style={{ color: 'var(--text-secondary)' }} data-testid="draft-origin">
              {trip.draft_surface === 'cabinet'
                // Замена дня из личного кабинета (#3394): про чат здесь неправда —
                // черновик собран кнопкой на странице сохранённой поездки.
                ? 'Черновик собран из вашей сохранённой поездки: один день заменён. Сама поездка в «Моих маршрутах» не изменилась.'
                : 'План собран в чате с Кузьмичом или ассистентом.'}
              {expiresLabel ? ` Ссылка открывается до ${expiresLabel}.` : ' Ссылка открывается 7 дней.'}
              {trip.draft_surface === 'cabinet'
                ? ' Это не бронь: места в турах подтверждает оператор.'
                : ' Изменить план — попросите в том же чате; страница покажет свежую версию.'}
            </p>
          )}
          {dayStatus && (
            <div className="flex items-center gap-2 mt-3 text-sm"
              style={{ color: dayStatus.hasAlert ? 'var(--warning)' : 'var(--success)' }}>
              {dayStatus.hasAlert
                ? <ShieldAlert className="w-4 h-4 flex-none" />
                : <ShieldCheck className="w-4 h-4 flex-none" />}
              <span>{dayStatus.title ?? 'На Камчатке спокойно — данные safety-мониторинга платформы'}</span>
            </div>
          )}
        </div>

        {trip.before_trip && <BeforeTripBlock data={trip.before_trip} />}

        {/* В поездке (фича 4): сегодня/завтра — прогноз и запасные туры из share-API, предупреждения дня. */}
        <TripToday arrival={trip.arrival_date} zoneLabel={zoneName} days={trip.days.map((d) => {
          const w = trip.weather?.[String(d.day)];
          return {
            day: d.day, title: d.title, zone: d.zone, dayWarnings: d.dayWarnings,
            weather: w ? { tempMin: w.tempMin, tempMax: w.tempMax, description: w.description, windKmh: w.windKmh, precipMm: w.precipMm, bad: w.bad } : null,
            planB: (trip.plan_b?.[String(d.day)] ?? []).map((t) => t.title),
          };
        })} />

        {mapMarkers.length > 0 && (
          <div id="trip-map" className="rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)', scrollMarginTop: 72 }}>
            <LeafletMap markers={mapMarkers} height="260px" />
          </div>
        )}

        {/* Офлайн-план (C-6, #2225): за городом на Камчатке связи нет, а план —
            это координаты. GPX открывается в Organic Maps / Garmin без сети;
            страницу человек сохраняет на телефон сам, и состояние названо
            словами. Прежняя надпись «страница сохраняется на телефоне»
            обещала то, что держал LRU на десять страниц, — то есть не всегда. */}
        {trip.days.length > 0 && (
          <div className="rounded-lg p-4 space-y-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="flex items-center gap-2 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              <Navigation className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              В поход без связи
            </div>
            {mapMarkers.length > 0 && (
              <>
                <a href={`/api/trips/share/${token}/gpx`} download
                  className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium w-fit"
                  style={{ background: 'color-mix(in srgb, var(--accent) 12%, transparent)', color: 'var(--accent)', border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)' }}
                  /* Офлайн-пакет — действие исполнения (словарь lib/funnel/steps). */
                  onClick={() => funnelBeacon('offline_bundle_download', token)}>
                  <Download className="w-4 h-4" />Скачать GPX для навигатора
                </a>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Точки всех дней с датами — откроется в Organic Maps, Garmin и любом GPS-навигаторе.
                </p>
              </>
            )}
            <OfflineSave token={token} isDraft={isDraft} />
          </div>
        )}

        {/* Перед выходом (C-7): регистрация группы в МЧС. Кнопка несёт маршрут
            и даты плана в /register — там форма группы, PDF-заявление и ссылка
            на официальную регистрацию. Альтернатива — форма МЧС напрямую. */}
        {trip.days.length > 0 && (
          <div className="rounded-lg p-4 space-y-3"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderLeft: '4px solid var(--warning)' }}>
            <div className="flex items-center gap-2 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              <LifeBuoy className="w-4 h-4" style={{ color: 'var(--warning)' }} />
              Перед выходом — регистрация в МЧС
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Уведомите спасателей о выходе на маршрут: бесплатно, 5 минут.
              Маршрут и даты из плана подставятся сами — останется вписать состав группы.
            </p>
            {/* План — то место, где до выхода ещё есть время. Именно здесь срок
                меняет поведение, а не на карточке маршрута накануне выезда. */}
            <p className="text-xs font-semibold" style={{ color: 'var(--warning)' }}>
              {MCHS_DEADLINE_SHORT}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link href={`/register?${mchsQuery}`}
                className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium"
                style={{ background: 'color-mix(in srgb, var(--warning) 14%, transparent)', color: 'var(--warning)', border: '1px solid color-mix(in srgb, var(--warning) 30%, transparent)' }}
                /* Переход к регистрации МЧС из плана — действие исполнения.
                   Сама безопасность ничем не гейтится: это счёт, не барьер. */
                onClick={() => funnelBeacon('mchs_registration_start', token)}>
                <ShieldCheck className="w-4 h-4" />Зарегистрировать маршрут
              </Link>
              <a href={MCHS_ONLINE_FORM_URL} target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium"
                style={{ background: 'var(--bg-hover)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}>
                <ExternalLink className="w-4 h-4" />Форма МЧС напрямую
              </a>
            </div>
          </div>
        )}

        <div className="rounded-lg p-4 space-y-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <div className="flex items-center gap-2 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            <Share2 className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            Поделиться маршрутом
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={handleCopy}
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-all"
              style={{ background: 'var(--bg-hover)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}>
              {copied ? <Check className="w-4 h-4" style={{ color: 'var(--success)' }} /> : <Copy className="w-4 h-4" />}
              {copied ? 'Скопировано' : 'Копировать ссылку'}
            </button>
            <a href={tgUrl} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium"
              style={{ background: 'color-mix(in srgb, var(--ocean) 15%, transparent)', color: 'var(--ocean)', border: '1px solid color-mix(in srgb, var(--ocean) 30%, transparent)' }}
              /* Отправка плана группе — действие исполнения (словарь steps). */
              onClick={() => funnelBeacon('plan_sent_to_telegram', token)}>
              <ExternalLink className="w-4 h-4" />Telegram
            </a>
            <a href={maxUrl} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium"
              style={{ background: 'color-mix(in srgb, var(--accent) 12%, transparent)', color: 'var(--accent)', border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)' }}>
              <ExternalLink className="w-4 h-4" />MAX
            </a>
          </div>
        </div>

        <div className="space-y-3">
          {/* Туры, подобранные по виду, выбраны правилом 1в — оно названо (§0). */}
          {Object.keys(trip.top_tours ?? {}).length > 0 && <PlanTourRule />}
          {trip.days.map((day) => {
            // Многодневный тур — одним блоком «Дни 1–5» (21.11).
            const run = runs.get(day.day);
            if (run && run.first !== day.day) return null;
            const cardWarning = dayCardWarning(day);
            const transport = trip.transport_by_day?.[String(day.day)] || day.defaultTransport;
            const zoneColor = ZONE_COLORS[day.zone] || 'var(--text-secondary)';
            // Цена — с единицей, как в каталоге: тур «за группу» не читается
            // как цена с человека (#2304).
            const price = dayPriceLine(day);
            // У черновика тур дня — тот, что назван в чате; подбор по типу —
            // только у опубликованной поездки (#2225).
            const tour = trip.day_tours?.[String(day.day)] ?? trip.top_tours?.[day.activityType];
            return (
              <div key={day.day} className="rounded-lg p-4"
                style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex-none w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold text-white"
                      style={{ background: zoneColor }}>
                      {day.day}
                    </div>
                    <div>
                      <div className="font-medium text-sm mb-1" style={{ color: 'var(--text-primary)' }}>
                        {run && <span className="mr-1.5 text-xs font-semibold" style={{ color: 'var(--accent)' }}>{runLabel(run)}:</span>}
                        {day.placeHref && /^(https:\/\/[^/]+)?\/places\//.test(day.placeHref)
                          ? <a href={day.placeHref} className="underline" style={{ color: 'var(--ocean)' }} data-trip-place-link>{day.title}</a>
                          : day.title}
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                        <span className="px-2 py-0.5 rounded-full"
                          style={{ background: `${zoneColor}20`, color: zoneColor }}>
                          {zoneName(day.zone)}
                        </span>
                        {transport && (
                          <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-hover)' }}>
                            {TRANSPORT_LABELS[transport] || transport}
                          </span>
                        )}
                        {/* Точка дня — на карте ЭТОЙ страницы (владелец 13.09:
                            «кнопка навигация до сих пор открывает сторонние
                            сервисы»). Здесь стоял `geo:` — даже не навигатор, а
                            системный выбор приложения, и подпись «Навигатор»
                            обещала чужую программу, которой у получателя ссылки
                            может не быть вовсе.
                            Карта дней уже нарисована выше, все точки на ней —
                            значит показывать надо её, а не уводить с плана.
                            Уносимый офлайн-файл дня — GPX ниже. */}
                        {Array.isArray(day.coords) && day.coords.length === 2 && (
                          <a href="#trip-map"
                            className="px-2 py-0.5 rounded-full flex items-center gap-1"
                            style={{ background: 'color-mix(in srgb, var(--success) 12%, transparent)', color: 'var(--success)' }}>
                            <Navigation className="w-3 h-3" />На карте
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                  {price && (
                    <div className="text-xs font-medium flex-none" style={{ color: 'var(--text-secondary)' }}>
                      {price}
                    </div>
                  )}
                </div>
                {/* Реальный тур к этому дню: план ведёт к брони, а не только
                    показывает цены «от-до» — отличие от планировщиков,
                    которые «plan brilliantly; do not book». Дата дня уходит
                    в ?date= — форма брони подхватит её сама (B-3), а строка
                    мест — честная занятость на эту дату (B-4). */}
                {/* Предупреждения дня — первыми под заголовком: закрытие парка,
                    «только с гидом», МЧС (пруф с прода 06.11). */}
                {/* С 21.11: на дне — одна строка и только о месте его программы;
                    всё остальное — в блоке «Безопасность и разрешения» ниже. */}
                {cardWarning && (
                  <p className="mt-3 flex items-start gap-1.5 text-xs" style={{ color: 'var(--text-primary)' }} aria-label={`Важно в день ${day.day}`}>
                    <ShieldAlert className="w-3.5 h-3.5 flex-none mt-0.5" style={{ color: 'var(--warning)' }} aria-hidden="true" />
                    <span>{cardWarning}</span>
                  </p>
                )}
                {tour && (() => {
                  const avail = trip.availability?.[String(day.day)];
                  const view = avail ? dayAvailabilityLine(avail) : null;
                  const href = view?.ctaDate
                    ? `${tourPath(tour)}?date=${view.ctaDate}`
                    : tourPath(tour);
                  const toneColor = view?.tone === 'ok' ? 'var(--success)' : view?.tone === 'warn' ? 'var(--warning)' : 'var(--text-muted)';
                  return (
                    <div className="relative mt-3 flex items-center justify-between gap-2 px-3 py-2 rounded-md transition-colors"
                      style={{ background: 'var(--bg-hover)', border: '1px solid var(--border)' }}>
                      {/* Ссылка на тур — слоем, имя оператора — своей ссылкой поверх (13.10). */}
                      <Link href={href} className="absolute inset-0 z-[1] rounded-md" aria-label={`${tour.title}: ${view?.cta ?? 'оставить заявку'}`} />
                      <div className="relative z-[2] pointer-events-none min-w-0">
                        <div className="text-xs font-medium truncate" style={{ color: 'var(--text-primary)' }}>{tour.title}</div>
                        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          <OperatorNameLink name={tour.operator_name} slug={tour.operator_slug} isPublic={tour.operator_public} className="pointer-events-auto" />
                          {view && (
                            <span style={{ color: toneColor }}>
                              {' '}· {view.text}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="relative z-[2] pointer-events-none text-xs font-semibold whitespace-nowrap flex-none" style={{ color: 'var(--accent)' }}>
                        от {Number(tour.base_price).toLocaleString('ru-RU')} ₽ · {view?.cta ?? 'оставить заявку'}
                      </span>
                    </div>
                  );
                })()}
                {/* Тур по виду выбран правилом 1в из нескольких продавцов —
                    строка «ещё N» ведёт в каталог (ревью 29.10). */}
                {tour && !trip.day_tours?.[String(day.day)] && (
                  <div className="mt-2">
                    <PlanKindOffers activityType={day.activityType} offers={tour.offers_of_kind} />
                  </div>
                )}
                {/* Светлое время дня (#5036): по точке дня, без сети. */}
                {(() => {
                  const light = planDayDaylight(day, trip.arrival_date);
                  return light && <p className="mt-2 text-xs text-[var(--text-secondary)] tabular-nums" data-day-daylight>{light}</p>;
                })()}
                {/* Погода на дату дня (B-5): прогноз Open-Meteo по координатам
                    дня; плохая (ветер/осадки) подсвечивается warning-цветом. */}
                {(() => {
                  const w = trip.weather?.[String(day.day)];
                  if (!w) return null;
                  const alts = trip.plan_b?.[String(day.day)];
                  return (
                    <div className="mt-2 space-y-1.5">
                      <div className="text-xs" style={{ color: w.bad ? 'var(--warning)' : 'var(--text-muted)' }}>
                        {/* Коротко, как в тексте плана (слово владельца 22.11). */}
                        {shortWeatherLine(w.tempMin, w.tempMax, w.description) ?? ''}
                      </div>
                      {alts && alts.length > 0 && (
                        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          План Б при непогоде:{' '}
                          {alts.map((a, i) => (
                            <span key={a.place_href ?? a.tour_id ?? String(i)}>
                              {i > 0 && ' · '}
                              <Link
                                href={a.place_href || (a.tour_id ? tourPath({ id: a.tour_id, slug: a.slug }) : '/places')}
                                style={{ color: 'var(--ocean)' }}
                              >
                                {a.title}
                              </Link>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })}
          <SafetyBlock items={safetyBlock(trip.days, trip.safety_notes ?? [])} />
        </div>

        <div className="rounded-lg p-6 text-center space-y-3"
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
          <h2 className="font-playfair text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Хочешь свой маршрут?
          </h2>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            AI-планировщик подберёт маршрут по Камчатке под твои даты и интересы
          </p>
          <Link href="/planner" className="ds-btn ds-btn-primary inline-flex px-6 py-3">
            Создать бесплатно
          </Link>
        </div>
      </div>
    </div>
  );
}
