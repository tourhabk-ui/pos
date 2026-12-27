'use client';

/**
 * Главная v8 «Воронка» — фото-первый герой + честные приборы (мобильная главная).
 * Отличия от v7-прототипа (по договорённости с владельцем):
 *   - Герой на реальном фото Камчатки, не на градиенте-заглушке.
 *   - Блок безопасности — реальные данные: KVERT ACC (volcano_status) +
 *     лента external_alerts. Фейковой сейсмоленты и компаса нет.
 *   - Платы — реальные туры/маршруты с фото и ценой (queryCatalog).
 *   - Лид-форма шлёт реальный POST /api/leads (lead-processor).
 *   - SOS окрашен в --danger, отдельно от коммерческой оранжевой.
 *   - Эко-баллы не показываем: начисление в коде не подключено (нечестно).
 * Данные приходят из серверного data-слоя (app/_home/data.ts).
 */

import { PlanEntryLink } from '@/components/planner/PlanEntryLink';
import { leadPhoneProblem } from '@/lib/leads/lead-phone';
import { useModalDialog } from '@/hooks/use-modal-dialog';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Waves, Droplets, Sun, Moon, Phone, X, ChevronDown, MapPin, User, Mountain, Footprints, CalendarDays, Navigation, Radar, ClipboardCheck, LifeBuoy, Compass, Camera, Fish, Map as MapIcon, CalendarX, CalendarCheck, Clock, Pause, Play, Bus, Ticket, BedDouble, Car, type LucideIcon } from 'lucide-react';
import BottomNav from '@/components/shared/BottomNav';
import { HeroKuzmichChats } from '@/components/homepage/HeroKuzmichChats';
import { HomeWeatherStrip } from '@/components/homepage/HomeWeatherStrip';
import type { HomeWeather } from '@/lib/weather/home-widget-types';

// P0-3b: реализации радара/ленты/пульса переехали в components/safety/LiveStatus.
// Реэкспорт — обратная совместимость импортов (home-alerts-ticker.test.ts и
// любые внешние потребители формул подписи).
export { alertStamp, clip } from '@/components/safety/LiveStatus';
// Те же подписи и та же обрезка, что в ленте на /safety: две поверхности об
// одном предупреждении обязаны говорить одинаково.
import { AlertsTicker, LIVE_STATUS_CSS } from '@/components/safety/LiveStatus';
import { alertsCountLabel } from '@/lib/home/radar-summary';
import type { HomeV8Data, SafetyAlert } from './data';
import { EMERGENCY_NUMBERS } from '@/lib/safety/emergency-numbers';
import { INTENT_CHIPS } from '@/lib/home/intent-chips';
import { safetyPill } from '@/lib/home/safety-pill';
import { photoSrc } from '@/lib/images/variant';
import { PlatePhoto } from '@/components/media/PlatePhoto';
import { BEAR_PHOTOS, type CreditedPhoto } from '@/lib/media/wildlife-photos';
import {
  dataFreshness, freshnessShort,
} from '@/lib/home/data-freshness';
import { plateFacts, HOME_PLATES_ORDER_NOTE, HOME_TOURS_PHOTO_NOTE } from '@/lib/home/plate-facts';
import { OperatorNameLink } from '@/components/operators/OperatorNameLink';
import { AVAILABILITY_LABEL } from '@/lib/tours/catalog-availability';
import { ANY_DATE_LINE } from '@/lib/tours/request-window';
import EmergencyAction from '@/components/shared/EmergencyAction';
import { ShareButton } from '@/components/shared/ShareButton';
import Logo from '@/components/shared/Logo';
import { PdConsentCheckbox } from '@/components/legal/PdConsentCheckbox';
import { THEME_STORAGE_KEY, readDomTheme } from '@/lib/theme';
import { tourPath } from '@/lib/tours/tour-url';
import { usePlateDrift } from '@/hooks/use-plate-drift';
import { withTransferPlate, isTransferPlate } from '@/lib/home/transfer-plate';
import { withStayPlate, isStayPlate } from '@/lib/home/stay-plate';
import { sessionState } from '@/lib/auth/session-state';
import { HeroBackdrop, HERO_PHOTOS } from '@/components/homepage/HeroBackdrop';
import { PlaceSwipeDeck } from '@/components/places/PlaceSwipeDeck';
import { LiveFreshnessDot } from '@/components/ui/LiveFreshnessDot';
import { useNow } from '@/hooks/use-now';
import { geolocationOnce } from '@/lib/geo/current-position';
import { LeadContactVerify, parseLeadVerify } from '@/components/leads/LeadContactVerify';
import type { LeadVerifyLinks } from '@/lib/leads/contact-verify';
import { goToLeadLogin, takeLeadDraft } from '@/lib/leads/lead-draft';
import { LeadLoginHint } from '@/components/leads/LeadLoginHint';


const CHIPS = ['Вулканы', 'Рыбалка', 'Медведи', 'Океан', 'Термы', 'Хели-ски'];

// Иконки чипов быстрого подбора — по стабильному ключу, не по подписи.
const CHIP_ICON: Record<string, LucideIcon> = {
  volcano: Mountain, thermal: Droplets, easy: Footprints, days: CalendarDays, fishing: Fish,
};

// Цвет чипа — стихия направления, только токенами (владелец 26.09: «посвети
// кнопки» — серые иконки на плоской карточке терялись под фото тура).
const CHIP_TONE: Record<string, string> = {
  volcano: 'var(--accent)', thermal: 'var(--warning)', easy: 'var(--success)', fishing: 'var(--ocean)',
};

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** «6–9 августа» из ISO-дат поездки. Обе даты обязательны — иначе null и кикер без дат. */
function tripDatesLabel(a: string | null, d: string | null): string | null {
  if (!a || !d) return null;
  const s = new Date(`${a}T00:00:00`);
  const e = new Date(`${d}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
    return `${s.getDate()}–${e.getDate()} ${MONTHS_GEN[e.getMonth()]}`;
  }
  return `${s.getDate()} ${MONTHS_GEN[s.getMonth()]} – ${e.getDate()} ${MONTHS_GEN[e.getMonth()]}`;
}

const ACC_LABEL: Record<string, string> = { red: 'красный', orange: 'оранжевый', yellow: 'жёлтый' };
const ACC_VAR: Record<string, string> = { red: 'var(--danger)', orange: 'var(--level-high)', yellow: 'var(--warning)' };

function fmtPrice(n: number | null): string | null {
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  return new Intl.NumberFormat('ru-RU').format(Math.round(n)) + ' ₽';
}

interface ActiveTrip {
  id: string;
  title: string;
  arrivalDate: string | null;
  departureDate: string | null;
  progress: { day: number | null; total: number | null; phase: 'before' | 'during' | 'after' | 'unknown' };
}

export default function HomeV8Client({ data, weather }: { data: HomeV8Data; weather: HomeWeather }) {
  const { safety, seismic, radar, plates, explore, feed, stats } = data;
  const rentalDoor = data.rentalDoor !== false;
  // Все туры витрины — одной лентой. Крупной карточки первого тура над ней
  // больше нет (владелец 30.09: «Туры сезона … ниже дублируются туры, наверное
  // этот блок лишний»): крупно «Зимняя рыбалка: февраль — апрель», а сразу под
  // ней в ленте — «ноябрь — январь» и «январь — март», три почти одинаковые
  // карточки подряд читались как повтор.
  const tours = plates;
  // Лента «Туров сезона» с карточкой трансфера между турами (решение
  // владельца 09.10): тур — что посмотреть, перевозчик — как туда добраться.
  // Лента: тур, тур, трансфер, тур, тур, жильё (владелец 09.10 и 10.10).
  const cards = withStayPlate(withTransferPlate(tours, data.transfer), data.stay, tours.length > 0);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [chips, setChips] = useState<Record<string, boolean>>({});
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [sending, setSending] = useState(false);
  const [pdConsent, setPdConsent] = useState(false);
  // Вернулись со входа — поля формы на месте (lib/leads/lead-draft).
  useEffect(() => {
    const d = takeLeadDraft('home');
    if (!d) return;
    if (d.name) setName(d.name);
    if (d.phone) setPhone(d.phone);
    const picked = (d.chips ?? '').split(',').filter((c) => CHIPS.includes(c));
    if (picked.length) setChips(Object.fromEntries(picked.map((c) => [c, true])));
  }, []);
  const [sent, setSent] = useState(false);
  // Подтверждение контакта (1551): до него заявка только у менеджера Ведара.
  const [leadVerify, setLeadVerify] = useState<LeadVerifyLinks | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [plateIdx, setPlateIdx] = useState(0);
  const [sosOpen, setSosOpen] = useState(false);
  const leadRef = useRef<HTMLDivElement | null>(null);
  const platesRef = useRef<HTMLDivElement | null>(null);

  // Режим «я в поездке» (коммит 5): единственный источник — auth-scoped
  // GET /api/trips/active (identity из сессии, data:null без режима).
  // Рисуем ТОЛЬКО подтверждённые фазы: during («День N из M» — честная
  // арифметика tripProgress) и before (без выдуманного дня). after и
  // unknown полосы не дают: UI не имеет права подменять unknown числом.
  const [trip, setTrip] = useState<ActiveTrip | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Только вошедшему: у гостя роут отвечал 401 (аудит 01.10).
    sessionState()
      .then((authed) => (authed === true
        ? fetch('/api/trips/active', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null))
        : null))
      .then((j: { data?: ActiveTrip | null } | null) => {
        const d = j?.data;
        if (cancelled || !d || !d.progress) return;
        if (d.progress.phase === 'during' || d.progress.phase === 'before') setTrip(d);
      })
      .catch(() => { /* гость/офлайн — главная без режима поездки */ });
    return () => { cancelled = true; };
  }, []);
  // Свежесть источника — отдельно от состояния. «Спокойно» по позавчерашним
  // данным и «спокойно» по свежим — разные утверждения, и человек должен
  // видеть, какое из них ему показали.
  // «Сейчас» тикает раз в полминуты (12.11): «3 мин назад» на плитке «Радар»
  // идёт само, а данные, состарившиеся при открытой странице, честно желтеют.
  const now = useNow();
  const fresh = dataFreshness({ updatedAt: safety.updatedAt, source: 'safety', now });
  // Состояние обстановки словом. Дроби нет: районного статуса в базе не
  // существует, а знаменатель по 763 точкам читается как шум — см. safety-pill.
  // Свежесть передаётся внутрь (аудит 24.09, #44): «Спокойно» в шапке при
  // «Обстановка недоступна» строкой ниже — это незнание, выданное за покой.
  const pill = safetyPill({ activeCount: safety.activeCount, maxSeverity: safety.maxSeverity, degraded: safety.degraded, freshness: fresh.state });

  // Поиск ведёт в тот же SSR-листинг, который турист увидит по любой ссылке
  // каталога: одна выдача, а не отдельная «поисковая» ветка со своей правдой.
  // Тема — ЕДИНЫЙ механизм платформы (data-theme + класс .dark + kh-theme),
  // никакого параллельного data-v7theme/v8-theme (снят редизайном 31.07:
  // главная жила в собственной теме, и переключатель на ней не влиял на
  // остальные страницы — а глобальный не влиял на главную).
  useEffect(() => {
    setTheme(readDomTheme());
  }, []);

  const chooseTheme = (t: 'light' | 'dark') => {
    setTheme(t);
    const r = document.documentElement;
    r.setAttribute('data-theme', t);
    r.classList.toggle('dark', t === 'dark');
    try { localStorage.setItem(THEME_STORAGE_KEY, t); } catch { /* приватный режим */ }
  };

  // Карусель туров: свайп + точки + медленный дрейф справа налево (решение
  // владельца 04.10, hooks/use-plate-drift). Прыжков каждые 5 с, снятых
  // аудитом 24.09 (#42, WCAG 2.2.2), нет: лента плывёт непрерывно, стоит под
  // пальцем и мышью, и у неё есть кнопка остановки. Смещение считается по offsetLeft
  // карточки, а не `i * ширина`: вместе с scroll-padding-inline это держит
  // текст карточки на отступе страницы, а не у самой кромки экрана (#38).
  const PLATES_GUTTER = 20;
  const plateLeft = (c: HTMLElement, i: number): number => {
    const el = c.children[i] as HTMLElement | undefined;
    return el ? Math.max(0, el.offsetLeft - PLATES_GUTTER) : 0;
  };
  const drift = usePlateDrift(platesRef, cards.length);
  useEffect(() => {
    const c = platesRef.current;
    if (!c || cards.length < 2) return;
    let t: ReturnType<typeof setTimeout>;
    const onScroll = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        // Активная точка — карточка, чей левый край ближе всего к позиции.
        let best = 0;
        for (let i = 0; i < c.children.length; i++) {
          if (Math.abs(plateLeft(c, i) - c.scrollLeft) < Math.abs(plateLeft(c, best) - c.scrollLeft)) best = i;
        }
        // Вторая копия ленты (петля дрейфа) — те же карточки: точка по модулю.
        setPlateIdx(best % cards.length);
      }, 90);
    };
    c.addEventListener('scroll', onScroll, { passive: true });
    return () => { clearTimeout(t); c.removeEventListener('scroll', onScroll); };
  }, [cards.length]);

  const goPlate = (i: number) => {
    const c = platesRef.current;
    if (!c) return;
    drift.holdNow();
    const rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    c.scrollTo({ left: plateLeft(c, i), behavior: rm ? 'auto' : 'smooth' });
    setPlateIdx(i);
  };

  const submitLead = async () => {
    setErr(null);
    // Кнопка не выключается галочкой (аудит 24.09, #3/#5): бледная кнопка
    // без объяснения молчала, а эта ветка была недостижима. Теперь гейт —
    // здесь: запрос без согласия не уходит, человек видит причину рядом с
    // галочкой, и фокус переводится туда, где её исправить.
    const fail = (msg: string, focusId: string) => {
      setErr(msg);
      // focus() не прокручивает, если поле формально в окне — а его может
      // закрывать фиксированный таб-бар. Прокручиваем к ошибке сами, когда
      // она отрисуется.
      document.getElementById(focusId)?.focus({ preventScroll: true });
      requestAnimationFrame(() => {
        const target = document.querySelector('.lead [role=alert]') ?? document.getElementById(focusId);
        target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    };
    if (name.trim().length < 2) { fail('Укажите имя', 'lead-name'); return; }
    if (!phone.trim()) { fail('Укажите телефон или Telegram', 'lead-phone'); return; }
    { const p = leadPhoneProblem(phone, { telegram: true }); if (p) { fail(p, 'lead-phone'); return; } }
    if (!pdConsent) { fail('Необходимо согласие на обработку персональных данных', 'pd-consent-home'); return; }
    setSending(true);
    try {
      const interests = CHIPS.filter((c) => chips[c]);
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          comment: interests.length ? `Интересы: ${interests.join(', ')}` : undefined,
          source_url: typeof window !== 'undefined' ? window.location.pathname : undefined,
          pd_consent: true,
          pd_consent_purpose: 'operators',
        }),
      });
      // Без входа заявку не отправить (слово владельца 14.12): введённое — в
      // черновик вкладки, на экран входа и обратно сюда.
      if (res.status === 401) { goToLeadLogin('home', { name, phone, chips: interests.join(',') }); return; }
      if (!res.ok) throw new Error('fail');
      setLeadVerify(parseLeadVerify(await res.json().catch(() => null)));
      setSent(true);
    } catch {
      setErr('Не удалось отправить. Попробуйте ещё раз или напишите в Telegram.');
    } finally {
      setSending(false);
    }
  };

  const heroPhoto = theme === 'dark' ? HERO_PHOTOS.dark : HERO_PHOTOS.light;

  // Ряд направлений. Стоит внутри «Туров сезона», между первым туром и лентой
  // (владелец 26.09); пустая витрина его не прячет — тогда он на прежнем
  // месте под секцией, иначе вместе с турами пропали бы и входы в места.
  const intentChips = (
    <div className="hero-chips">
      {INTENT_CHIPS.map((c) => {
        const Ic = CHIP_ICON[c.key];
        return (
          <Link key={c.key} href={c.href} className="hchip"
            style={CHIP_TONE[c.key] ? ({ '--hc': CHIP_TONE[c.key] } as React.CSSProperties) : undefined}>
            {Ic && <Ic size={17} strokeWidth={2} aria-hidden />}
            <span className="hc-l">{c.label}</span>
          </Link>
        );
      })}
    </div>
  );

  return (
    <div className="v7 v8" id="v8root">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      {/* шапка — только функциональное: статус, СОС, тема, ЛК. Бренда здесь
          нет вовсе (итерация north-star 31.07): с брендом даже короткое
          состояние пилюли требовало 427px, то есть на всех ходовых ширинах
          он и так был скрыт. Вордмарк живёт в герое, где ширина не
          конкурирует со статусом безопасности. */}
      <div className="topbar"><div className="in">
        <span className="sp" />
        {/* Обстановка одной строкой. Ведёт к радару на этой же странице — не
            кнопка-обещание, а работающий переход. */}
        <a className={`pill pill-${pill.tone}`} href="#radar" suppressHydrationWarning>
          <i />{pill.tone === 'warning'
            ? <><span className="pt-full">{pill.text}</span><span className="pt-short">{pill.text.replace(/предупреждени[йяе]$/, 'предупр.')}</span></>
            : pill.text}
        </a>
        {/* СОС в шапке: одна реализация на всю платформу, офлайн открывает
            инлайн-панель прямо здесь — навигации не происходит вовсе. */}
        <EmergencyAction light onOfflineFallback={() => setSosOpen(true)} />
        {/* Иконки поиска здесь больше нет. Она была кнопкой без обработчика:
            выглядела рабочей и не делала ничего. Настоящий поиск — карточкой
            сразу под героем, и место в узкой шапке освободилось. */}
        <button
          className="icn"
          aria-label={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
          onClick={() => chooseTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark'
            ? <Sun className="li" size={19} strokeWidth={2} />
            : <Moon className="li" size={19} strokeWidth={2} />}
        </button>
        <Link href="/profile" className="icn" aria-label="Личный кабинет">
          <User className="li" size={19} strokeWidth={2} />
        </Link>
        {/* Кнопка «Хочу тур» из шапки убрана. Две причины сошлись.
            Измерение: при 390 px шапка выходила за экран (scrollWidth 417 px),
            и сама кнопка обрезалась на ~27 px — доступное действие выглядело
            сломанным. Прятать overflow нельзя, это спрятало бы действие
            целиком. Смысл: по решению владельца 29.07 тур — не первое
            обещание главной, а следующий шаг после ответа «куда мне можно».
            Действие не потеряно: в герое под «Поделиться» стоят ссылки на
            Telegram и MAX Кузьмича и его чат на сайте (владелец 23.10). */}
      </div></div>

      {/* ГЕРОЙ — фото-первый, композиция north-star макета (31.07): вордмарк
          на фото, display-заголовок слева, фото внизу растворяется в крем.
          Поиск и чипы поэтому живут НИЖЕ героя на сплошном фоне — и по §2 это
          уже не стекло, а карточки на var(--bg-card).
          При активной поездке герой принадлежит поездке: кикер с реальными
          датами, заголовок — название, «День N из M» — только из tripProgress
          (during) и только при непустых day/total. after/unknown сюда не
          попадают — гейт на fetch выше. */}
      {/* Фото героя — элемент LCP главной. Фоном из CSS оно находилось
          только после разбора стилей и шло JPEG-ом целиком (замер 01.10 —
          фото на 3,8 с; прогон 9, 14.10 — LCP 4,5 с). Теперь — картинка из
          нарезанных WebP с предзагрузкой того же srcset (HeroBackdrop). */}
      <header className="hero-photo">
        <HeroBackdrop src={heroPhoto.src} position={heroPhoto.position} />
        <div className="hero-shade" aria-hidden />
        <div className="hero-fade" aria-hidden />
        <div className="hero-in">
          {/* Знак — тот же, что в шапке, футере и на иконке приложения:
              силуэт Камчатки и слово «Ведар» (решение владельца 30.09, «нашу
              иконку — чем не лого»). До 02.10 здесь жил свой знак — два
              вулкана и «Vedarai» (решение 01.08), и владелец увидел на трёх
              экранах три разных логотипа. Поверх фото знак одноцветный (mono).
              Справа — «поделиться». Место выбрано не по вкусу: в шапке при
              360 px уже стоят пилюля статуса, СОС, тема и ЛК — пятая иконка
              переносила бы ряд на две строки (шапка потому и умеет
              flex-wrap, что однажды вылезла за экран). В герое ширина
              свободна, а стекло поверх фото разрешено §2. */}
          <div className="hero-top">
            <div className="hero-brand">
              <Logo size={30} mono />
              <span className="hb-word" aria-hidden>Ведар</span>
            </div>
            {/* Под «Поделиться» — чаты Кузьмича столбиком того же размера
                (владелец 23.10). Столбик не в потоке: герой не растёт, и
                первый экран не теряет места; заголовок слева его не задевает. */}
            <div className="hero-acts">
              <ShareButton
                className="hero-share"
                referral
                size={18}
                title="Ведар — Камчатка"
                text="Маршруты, безопасность и проверенные туры по Камчатке"
                referralText="Приглашаю в Ведар: маршруты и проверенные туры по Камчатке. По моей ссылке — бонус на первую поездку"
              />
              <HeroKuzmichChats />
            </div>
          </div>
          <div className="hero-sp" />
          {trip ? (
            <>
              <div className="hero-kick">
                Ваша поездка
                {tripDatesLabel(trip.arrivalDate, trip.departureDate) && ` · ${tripDatesLabel(trip.arrivalDate, trip.departureDate)}`}
              </div>
              <h1 className="h1-trip">{trip.title}</h1>
              {trip.progress.phase === 'during' && trip.progress.day != null && trip.progress.total != null && (
                <p className="sub">День {trip.progress.day} из {trip.progress.total}</p>
              )}
              {trip.progress.phase === 'before' && trip.progress.total != null && (
                <p className="sub">{trip.progress.total} дн. маршрута впереди</p>
              )}
            </>
          ) : (
            <>
              {/* Заголовок — слово владельца 26.09: «Камчатка по сезону и по
                  силам» (было «Камчатка — без сюрпризов»). Обещает то, что
                  платформа и делает: сезон — из каталога и прогноза, силы —
                  сложность и форма в планировщике. */}
              <h1 className="h1-home">Камчатка<br />по сезону<br />и по силам</h1>
              <p className="sub">Подберём маршрут по вашим датам и реальной обстановке.</p>
            </>
          )}
          {safety.volcanoes[0] && (
            <div className="kvert">
              <i style={{ background: ACC_VAR[safety.volcanoes[0].acc] }} />
              KVERT: {ACC_LABEL[safety.volcanoes[0].acc] ?? safety.volcanoes[0].acc} · {safety.volcanoes[0].name}
            </div>
          )}
        </div>
      </header>

      <div className="wrap">

        {/* ОДИН ПОТОК, А НЕ ДВЕ ДВЕРИ (владелец 25.09). Разделение на блоки
            «Тур с оператором» / «Сам по маршруту» снято тем же вечером:
            «мы нагромождаем — можно же самому подобрать план: сегодня сам,
            завтра с оператором, потом отдых, и так на всё время на Камчатке».
            Поездка — смесь родов дня, а не выбор одной из двух логик; главная
            не заставляет выбирать на входе.

            Строки поиска нет (владелец 25.09: «поиск лишний — всё, что он
            делает, это открывает то, что и так открывается»): она вела в
            выдачу маршрутов по запросу, куда же ведут чипы. */}
        {/* ИНСТРУМЕНТЫ — первыми под героем, над «Турами сезона» (владелец
            26.09: «над туром сезона вставь планировщик и радар»). Ряд встаёт
            на растворяющийся низ фото — место, где раньше стоял первый тур.
            Две плитки-иконки в один ряд (владелец 25.09:
            «планировщик модной иконкой и радар модной иконкой, экономить место
            на мобильной»). Было две полноширинные карточки — плашка
            планировщика и блок обстановки на две строки; стало ~64px на обе.

            Планировщик — по-прежнему дверь с честным именем (владелец 01.08:
            чип «На 3–5 дней» планировщиком не читался). Движок lib/planner.

            Радар несёт свежесть обстановки, не сокращённую до украшения:
            оценкой-точкой на иконке и возрастом словами (три состояния:
            зелёная, жёлтая, у «нет данных» точки нет — только контур). Вторая
            строка «офлайн 74%» (доля маршрутов с линией, #1643) снята
            владельцем 03.10: читалась как «ваш офлайн готов на 74%», а радар —
            про опасность сейчас. Полная строка — в aria-label и title. Ведёт на /safety#radar — туда же, куда вела
            строка «Радар обстановки» в секции ниже; строка снята как дубль. */}
        <nav className="qtools qt-top" aria-label="Инструменты поездки">
          {/* «Своя поездка» (владелец 25.09: «сегодня сам, завтра с оператором,
              потом отдых — на всё время на Камчатке»). Обещание подписи
              держит движок: день плана несёт род (lib/planner/day-mode). */}
          <PlanEntryLink className="qt qt-plan" aria-label="Своя поездка по дням: дни самостоятельно, туры операторов и отдых на всё время на Камчатке">
            <span className="qt-ic"><CalendarDays size={19} strokeWidth={1.8} aria-hidden /></span>
            <span className="qt-tx"><b>Своя поездка</b><span>сам, тур, отдых</span></span>
          </PlanEntryLink>
          {/* Радар — дверь на сам радар (владелец 26.09, вечер: «по кнопке
              радар должен открываться наш радар»). Утром того же дня плитка
              раскрывала сводку, а на радар вела ссылка внутри сводки — лишний
              шаг до того, ради чего жмут. Тот же адрес, что у пилюли шапки. */}
          <Link
            href="/safety#radar"
            className="qt qt-radar"
            aria-label={`Радар обстановки. ${fresh.label}`}
            title={fresh.label}
          >
            <span className="qt-ic">
              <Radar size={19} strokeWidth={1.8} aria-hidden />
              {/* Пульс — только у свежих данных; возраст ниже идёт сам (12.11). */}
              <LiveFreshnessDot className="qt-badge" state={fresh.state} />
            </span>
            <span className="qt-tx">
              <b>Радар</b>
              {/* Возраст данных считается от часов — сервер и браузер расходятся
                  на секунды (#418, 04.10). */}
              <span className="qt-st" suppressHydrationWarning>{freshnessShort(fresh)}</span>
            </span>
          </Link>
          {/* Погода (владелец 23.10: «между кнопками своя поездка и радар ниже
              нужно добавить длинный стильный виджет с погодой, при нажатии
              переход на страницу погоды»). Во всю ширину сетки, между рядом
              инструментов и рядом разделов; та же сцена и тот же прогноз, что у
              /weather — components/homepage/HomeWeatherStrip. */}
          <HomeWeatherStrip initial={weather} />
          {/* Туры (владелец 09.10: «туры тогда тоже сделай кнопкой») — дверь в
              витрину /catalog, как «Туры» нижнего меню. Вторым рядом с
              «Трансфером»: ряд инструментов стал сеткой 2×2 вместо третьей
              плитки на всю ширину — так кнопки не съедают первый экран
              (владелец 25.09: «экономить место на мобильной»). */}
          <Link href="/catalog" className="qt qt-tours" aria-label="Туры операторов Камчатки: цены и даты">
            <span className="qt-ic"><Ticket size={19} strokeWidth={1.8} aria-hidden /></span>
            <span className="qt-tx"><b>Туры</b><span>цены и даты</span></span>
          </Link>
          {/* Трансфер (владелец 09.10: «доп кнопка на главной»): дверь в /transfers —
              машина целиком под заказ с ценой за машину (владелец 13.10:
              «бронируют целую машину а не место в ней» — «места» из подписи
              сняты). Карточка в ленте туров ведёт к одному перевозчику, плитка —
              в раздел. Подпись короткая: в полширины на 360px длинная
              обрезалась бы; полная — в aria-label. */}
          <Link href="/transfers" className="qt qt-transfer" aria-label="Трансфер: машина целиком под заказ, цена за машину">
            <span className="qt-ic"><Bus size={19} strokeWidth={1.8} aria-hidden /></span>
            <span className="qt-tx"><b>Трансфер</b><span>машина под заказ</span></span>
          </Link>
          {/* Жильё (владелец 10.10: «кнопку на главную жильё») — дверь в
              /accommodations. Туры, Трансфер и Жильё — три двери одним рядом
              по трети ширины (значок над подписью): пятая плитка в сетке 2×2
              заняла бы лишний ряд первого экрана (владелец 25.09). */}
          <Link href="/accommodations" className="qt qt-stay" aria-label="Жильё на Камчатке: гостевые дома и базы, цены и заявка хозяину">
            <span className="qt-ic"><BedDouble size={19} strokeWidth={1.8} aria-hidden /></span>
            <span className="qt-tx"><b>Жильё</b><span>дома и базы</span></span>
          </Link>
          {/* Прокат (владелец 23.10: «и кнопку на главную прокат добавляем») —
              дверь в /car-rental: машина без водителя, цена за сутки за машину
              (схема 1317). Четыре двери одним рядом по четверти ширины: пятая
              плитка новым рядом съела бы первый экран (владелец 25.09). Пока
              прокат на сайте на паузе (lib/rental/site-pause), двери нет, а
              три оставшиеся встают по трети ряда (правило :has в стилях). */}
          {rentalDoor && (
            <Link href="/car-rental" className="qt qt-rental" aria-label="Прокат автомобилей: машина без водителя, цена за сутки за машину">
              <span className="qt-ic"><Car size={19} strokeWidth={1.8} aria-hidden /></span>
              <span className="qt-tx"><b>Прокат</b><span>без водителя</span></span>
            </Link>
          )}
        </nav>

        {/* ТУРЫ СЕЗОНА — сразу под рядом «Своя поездка / Радар» (26.09): тур с
            ценой — в первом экране (решение владельца 24.09, П4б). С 30.09 это
            одна лента всех туров витрины, без крупной карточки первого сверху
            (владелец: «ниже дублируются туры, наверное этот блок лишний»).
            Направления — под лентой: делить туры на «первый» и «остальные»
            больше нечем. */}
        {tours.length > 0 ? (
          <section className="fp-sec">
            <div className="shead"><h2>Туры сезона</h2><span className="line" /><Link className="all" href="/catalog">Все туры</Link></div>
            {/* Правило отбора — словами на самой витрине (§0): туры без снимка
                здесь не стоят, в каталоге они есть (lib/home/plate-facts). */}
            <p className="snote">{HOME_TOURS_PHOTO_NOTE}</p>
            <div className="plates more-tours" ref={platesRef}>
              {(drift.looping ? [...cards, ...cards] : cards).map((p, k) => {
                // Вторая половина — копия для бесшовной петли дрейфа: экранному
                // чтению и клавиатуре её нет.
                const i = k % cards.length;
                const clone = k >= cards.length;
                if (isTransferPlate(p)) {
                  // Трансфер: цена за МАШИНУ, «от» наименьшей строки прайса —
                  // на место её не делим (lib/home/transfer-plate.ts).
                  return (
                    <figure className="plate transfer" key={clone ? `${p.id}-loop` : p.id} role={clone ? undefined : 'group'} aria-label={clone ? undefined : `Карточка ${i + 1} из ${cards.length}: трансфер`} aria-hidden={clone || undefined}>
                      <Link href={p.href} tabIndex={-1} aria-hidden><div className="img">
                        {p.imageUrl ? <PlatePhoto src={p.imageUrl} fallback={<span className="noimg" />} /> : <span className="noimg" />}
                      </div></Link>
                      <span className="kind"><Bus aria-hidden size={12} />Трансфер под заказ</span>
                      <div className="row"><b>{p.title}</b></div>
                      {p.destinations.length > 0 && <div className="cap">{p.destinations.join(' · ')}</div>}
                      <div className="facts">
                        {p.price ? <span className="price">{p.price}</span> : <span className="price muted">Цена по запросу</span>}
                        {p.fleet && <span className="meta">{p.fleet}</span>}
                      </div>
                      <div className="buy">
                        <Link className="buy-cta" href={p.href} tabIndex={clone ? -1 : undefined}>Смотреть перевозчика</Link>
                      </div>
                    </figure>
                  );
                }
                if (isStayPlate(p)) {
                  // Жильё (владелец 10.10): цена — «от» нижней за сутки, как
                  // на карточке объекта (lib/home/stay-plate.ts).
                  return (
                    <figure className="plate transfer" key={clone ? `${p.id}-loop` : p.id} role={clone ? undefined : 'group'} aria-label={clone ? undefined : `Карточка ${i + 1} из ${cards.length}: жильё`} aria-hidden={clone || undefined}>
                      <Link href={p.href} tabIndex={-1} aria-hidden><div className="img"><PlatePhoto src={p.imageUrl} fallback={<span className="noimg" />} /></div></Link>
                      <span className="kind"><BedDouble aria-hidden size={12} />Жильё</span>
                      <div className="row"><b>{p.title}</b></div>
                      {p.caption && <div className="cap">{p.caption}</div>}
                      <div className="facts">
                        <span className="price">{p.price}</span>
                        {p.place && <span className="meta">{p.place}</span>}
                      </div>
                      <div className="buy">
                        <Link className="buy-cta" href={p.href} tabIndex={clone ? -1 : undefined}>Смотреть жильё</Link>
                      </div>
                    </figure>
                  );
                }
                const href = p.kind === 'tour' ? tourPath(p) : `/routes/${p.id}`;
                const pf = plateFacts(p);
                return (
                  <figure className="plate" key={clone ? `${p.id}-loop` : p.id} role={clone ? undefined : 'group'} aria-label={clone ? undefined : `Карточка ${i + 1} из ${cards.length}: тур`} aria-hidden={clone || undefined}>
                    <Link href={href} tabIndex={-1} aria-hidden><div className="img">
                      {p.imageUrl ? <PlatePhoto src={p.imageUrl} fallback={<span className="noimg" />} /> : <span className="noimg" />}
                      {/* Длительность — стеклянным чипом на фото (владелец 20.10):
                          видна до чтения текста. Ссылка-обёртка aria-hidden,
                          поэтому та же длительность есть ниже для чтеца. */}
                      {pf.duration && <span className="dur-chip"><Clock aria-hidden size={13} />{pf.duration}</span>}
                    </div></Link>
                    <div className="row"><b>{p.title}</b></div>
                    {p.description && <div className="cap">{p.description}</div>}
                    <div className="facts">
                      {pf.price ? <span className="price">{pf.price}</span> : <span className="price muted">Цена по запросу</span>}
                      {(pf.duration || pf.operator) && (
                        <span className="meta">
                          {pf.duration && <span className="sr-only">{pf.duration}{pf.operator ? ', ' : ''}</span>}
                          {/* Имя — ссылка на страницу оператора (владелец 13.10);
                              тач-зона 44px — отступами без сдвига строки. */}
                          {pf.operator && <OperatorNameLink name={pf.operator} slug={p.operatorSlug} isPublic={p.operatorPublic} className="inline-block py-[15px] -my-[15px]" />}
                        </span>
                      )}
                    </div>
                    {/* Условия отмены — дословно из поля тура (решение владельца
                        24.09 п.3): своей сетки сроков и процентов здесь нет. */}
                    {p.cancellationPolicy && <div className="cancel">{p.cancellationPolicy}</div>}
                    {/* Сезон кончился, а тур без календаря принимает любую дату —
                        его строка, как у карточки каталога (слово владельца 02.12 «1»). */}
                    {p.availability === 'season_over' && (p.acceptsAnyDate
                      ? <div className="avail"><CalendarCheck aria-hidden size={14} />{ANY_DATE_LINE}</div>
                      : <div className="avail"><CalendarX aria-hidden size={14} />{AVAILABILITY_LABEL.season_over}</div>)}
                    <div className="buy">
                      <Link className="buy-cta" href={href} tabIndex={clone ? -1 : undefined}>{p.kind === 'tour' ? 'Смотреть тур' : 'Открыть'}</Link>
                    </div>
                  </figure>
                );
              })}
            </div>
            {cards.length > 1 && (
              <div className="pl-dots">
                {cards.map((_, i) => (
                  <button key={i} className={i === plateIdx ? 'on' : ''} aria-label={`Карточка ${i + 1} из ${cards.length}`} aria-current={i === plateIdx ? 'true' : undefined} onClick={() => goPlate(i)} />
                ))}
                {drift.looping && (
                  <button type="button" className="pl-pause" onClick={drift.toggle} aria-label={drift.drifting ? 'Остановить ленту туров' : 'Запустить ленту туров'}>
                    {drift.drifting ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
                  </button>
                )}
              </div>
            )}
            {/* Правило порядка — словами под лентой (правило 1в, 29.10). */}
            <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">{HOME_PLATES_ORDER_NOTE}</p>
            {intentChips}
            {feed.length > 0 && (
              <div className="arrivals">
                <span className="k">Журнал</span>
                {/* Имя оператора — ссылка на его страницу (владелец 13.10); тач-зона 44px отступами без сдвига строки. */}
                <span className="t">Заявка на «{feed[0].tourTitle}» · <OperatorNameLink name={feed[0].operatorName} slug={feed[0].operatorSlug} isPublic={feed[0].operatorPublic} className="inline-block py-[15px] -my-[15px]" /></span>
              </div>
            )}
          </section>
        ) : intentChips}




        {/* АКТИВНАЯ ПОЕЗДКА — только при подтверждённом режиме (см. выше).
            Заголовок и день живут в герое; здесь — плитки-входы. Только
            работающие: навигатор, радар, офлайн-карта. Никаких «следующая
            точка N» — связи день→точка в данных нет. */}
        {trip && (
          <section className="tripstrip" aria-label="Активная поездка">
            <div className="shead"><h2>Сводка по вашему району</h2><span className="line" /></div>
            <div className="ts-tiles">
              {/* Навигатор — жёсткая ссылка (не Next Link): офлайн должна
                  грузиться закэшированная страница, а не заглушка. */}
              <a href="/planning?mode=trail" className="ts-tile">
                <Navigation size={20} strokeWidth={1.8} aria-hidden />
                <b>Навигатор</b>
                <span>работает без сети</span>
              </a>
              <Link href="/safety#radar" className="ts-tile">
                <Radar size={20} strokeWidth={1.8} aria-hidden />
                <b>Радар</b>
                <span>обстановка вживую</span>
              </Link>
              <Link href="/map" className="ts-tile">
                <MapIcon size={20} strokeWidth={1.8} aria-hidden />
                <b>Офлайн-карта</b>
                <span>скачать область</span>
              </Link>
            </div>
          </section>
        )}


        {/* ПЕРЕД ВЫХОДОМ — вся безопасность одним местом (владелец 25.09:
            «блок „Перед выходом“: вся безопасность в одном месте»). Прежде
            предупреждения стояли под турами отдельной рамкой, а полевые
            инструменты — ниже карусели, без заголовка. Теперь одна секция:
            сначала что случилось, потом что сделать до выхода и в поле.
            Якорь #radar остался — на него ведёт пилюля шапки; сводка радара
            раскрывается плиткой в ряду инструментов наверху. */}
        <section id="radar" className="sub radar-sec">
          <div className="shead"><h2>Перед выходом</h2><span className="line" /><Link className="all" href="/safety">Безопасность</Link></div>
          {/* ЧТО ИМЕННО СЛУЧИЛОСЬ. Пилюля в шапке и строка выше сообщают
              СОСТОЯНИЕ — цветную точку и одно слово. Содержания опасности на
              главной не было вовсе: сама лента предупреждений жила только на
              /safety, за переходом. Владелец открыл сайт при девятнадцати
              действующих предупреждениях, из них одно важности 2, и сказал: «ни
              слова об опасности». Он прочитал ровно то, что было написано.

              Здесь — текст. Не больше двух строк: главная не подменяет /safety,
              но и не молчит о том, что там ждёт. Блока нет, когда предупреждений
              нет: пустая рамка «всё спокойно» — это обещание, которого мы дать
              не можем. */}
          {safety.alerts.length > 0 && (
            <div className="alerts-now" role="region" aria-label="Действующие предупреждения">
              {/* Бегущая лента, окно на две новости целиком (владелец 26.09,
                  вечер: «новость целиком, поднималась наверх, в 2 строчки»).
                  Прежде — 4 строки с обрезкой (владелец 26.09: «блок безопасности
                  был интерактивный, новости снизу вверх писались; уменьши, пусть
                  он будет 4 строчки, но интерактивные — развернуть и свернуть»).
                  Та же лента, что на /safety, а не вторая копия: у копий уже
                  расходились подписи и пороги цвета. Свёрнутая — предупреждение
                  в строку и бег снизу вверх; развёрнутая — весь список с
                  описаниями. Стоит при prefers-reduced-motion. */}
              <div className="kh-live">
                <style dangerouslySetInnerHTML={{ __html: LIVE_STATUS_CSS }} />
                <AlertsTicker alerts={safety.alerts} lines={2} />
              </div>
              <Link className="an-go" href="/safety">
                {safety.alerts.length > 2
                  ? `Все предупреждения (${alertsCountLabel(safety.alerts.length)}) →`
                  : 'Подробности →'}
              </Link>
            </div>
          )}

          {/* Четыре полевых инструмента — сеткой 2×2 тех же плиток, что
              «Планировщик» и «Радар» выше (владелец 25.09: «место жалко на
              главной»). Было четыре полноширинные строки с подписью в две
              строки каждая. Полная фраза каждой — в aria-label и title:
              сокращён вид, а не обещание. МЧС сохраняет свою тёплую
              подложку (.mchsline, --warning, не --danger): это просьба,
              а не тревога. */}
          <nav className="qtools stools" aria-label="Безопасность в поле">
            <Link
              href="/register"
              className="qt mchsline"
              aria-label="Регистрация перед выходом: маршрут в МЧС заранее, бесплатно, и разрешение природного парка — «Зелёная кнопка»"
              title="Маршрут в МЧС заранее — бесплатно; в природный парк — ещё разрешение, «Зелёная кнопка»"
            >
              <span className="qt-ic"><ClipboardCheck size={19} strokeWidth={1.8} aria-hidden /></span>
              <span className="qt-tx"><b>Регистрация</b><span>МЧС и парк</span></span>
            </Link>

            <Link
              href="/safety/offline"
              className="qt"
              aria-label="Что делать при ЧП: медведь, холод, вулкан, потерялся. Работает без сети"
              title="Что делать при ЧП: медведь · холод · вулкан · потерялся"
            >
              <span className="qt-ic"><LifeBuoy size={19} strokeWidth={1.8} aria-hidden /></span>
              <span className="qt-tx"><b>Если ЧП</b><span>памятка без сети</span></span>
            </Link>

            {/* Навигатор — жёсткая ссылка (не Next Link): чтобы офлайн грузилась
                закэшированная страница, а не заглушка «Нет соединения». */}
            <a
              href="/planning?mode=trail"
              className="qt"
              aria-label="Навигатор по маршруту: компас до точки, высота, трек. Работает без сети"
              title="Навигатор по маршруту: компас до точки, высота, трек"
            >
              <span className="qt-ic"><Compass size={19} strokeWidth={1.8} aria-hidden /></span>
              <span className="qt-tx"><b>Навигатор</b><span>компас без сети</span></span>
            </a>

            {/* Кнопки создания наблюдения на главной больше НЕТ (владелец
                27.08): наблюдение создаётся с экрана маршрута, где координаты
                и офлайн-очередь система даёт сама — прежняя форма отсюда без
                сети теряла текст. Жёсткая ссылка по той же причине, что у
                навигатора выше.
                obs=1 (владелец 29.08) — ссылка обещает открыть форму
                наблюдения, а без флага открывался общий экран «Куда хотите
                пойти?»: заголовок звал в форму, а показывалась другая. */}
            <a
              href="/planning?mode=trail&obs=1"
              className="qt"
              aria-label="Сообщить о наблюдении с экрана маршрута: фото, координаты, без сети"
              title="Сообщить о наблюдении с экрана маршрута"
            >
              <span className="qt-ic"><Camera size={19} strokeWidth={1.8} aria-hidden /></span>
              <span className="qt-tx"><b>Наблюдение</b><span>фото без сети</span></span>
            </a>
          </nav>

          {/* Строка «Погода по местам на 7 дней» снята 23.10: вход на /weather —
              виджет погоды в первом ряду инструментов (HomeWeatherStrip). */}

        </section>

        {/* ИССЛЕДОВАТЬ — направление «сам» (владелец 25.09: «это же 2 разных
            направления, и они объединяются в планировщике»). Туры — выше, в
            «Турах сезона»; здесь места: географический факт без цены и брони
            (§9). Та же выдача и тот же порядок, что в каталоге мест
            (/routes?kind=place): со снимком впереди, без снимка — в конце. */}
        {explore.length > 0 && (
          <section className="explore-sec">
            <div className="shead"><h2>Исследовать</h2><span className="line" /><Link className="all" href="/routes?kind=place">Все места</Link></div>
            {/* Колода мест (12.11, «Свайп мест»): листается пальцем и кнопками,
                тап открывает карточку места; цены и брони здесь нет (§9). */}
            <PlaceSwipeDeck places={explore} />
          </section>
        )}

        {/* Блока «Проводник Кузьмич» больше нет (владелец 23.10: «да убери,
            есть в нижней панели мишка»): Кузьмич встречает медальоном
            таб-бара, а его чаты — в герое под «Поделиться». */}

        {/* V. ЦИФРЫ */}
        <section>
          <div className="shead"><h2>В цифрах</h2><span className="line" /></div>
          <div className="dataline">
            {stats.map((s, i) => (
              s.href
                ? <Link className="dl link" href={s.href} key={i}><div className="n">{s.value}</div><div className="t">{s.label} →</div></Link>
                : <div className="dl" key={i}><div className="n">{s.value}</div><div className="t">{s.label}</div></div>
            ))}
          </div>
        </section>

        {/* Сбор поездки — действие Кузьмича, а не отдельная секция-двойник.
            Заголовок «Собрать поездку» снят: он повторял то, что обещал
            блок проводника (снят 23.10), и добавлял главной ещё один вход в
            то же самое. Форма и её POST /api/leads остались нетронутыми, ссылка
            Чаты Кузьмича — в герое, под «Поделиться». */}
        <section ref={leadRef} id="lead" className="sub">
          <div className={`lead${sent ? ' sent' : ''}`}>
            <h3>Не знаете, <em>с чего начать</em>?</h3>
            <p>Опишите поездку — подберём маршруты и передадим операторам. Ответ сегодня.</p>
            <div className="chips">
              {CHIPS.map((c) => (
                <button key={c} className="chip" aria-pressed={!!chips[c]}
                  onClick={() => setChips((s) => ({ ...s, [c]: !s[c] }))}>{c}</button>
              ))}
            </div>
            <div className="field2">
              <div className="lfield">
                <label htmlFor="lead-name">Имя</label>
                <input id="lead-name" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Как вас зовут" aria-label="Имя" />
              </div>
              <div className="lfield">
                <label htmlFor="lead-phone">Телефон или Telegram</label>
                <div className="field">
                  <input id="lead-phone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Телефон или Telegram" aria-label="Контакт" />
                  <button onClick={submitLead} disabled={sending}>{sending ? '…' : 'Отправить'}</button>
                </div>
                <LeadLoginHint />
              </div>
            </div>
            <div className="fine">
              <PdConsentCheckbox checked={pdConsent} onChange={setPdConsent} id="pd-consent-home" purpose="operators" />
            </div>
            {err && <div className="err" role="alert">{err}</div>}
            <div className="fine">Данные уходят только операторам по вашему запросу. Без спама.</div>
            <div className="ok">{leadVerify
              ? <LeadContactVerify verify={leadVerify} to="операторам" />
              : 'Заявка принята. Кузьмич собирает подборку — оператор ответит в течение дня.'}</div>
          </div>
        </section>

        {/* Ряда разделов («Туристам», «Рыбалка», «Операторам», «Гидам»,
            «Жильё», «Снаряжение») внизу больше нет — владелец 26.09: «подвал
            вообще не то и не работает, убрать». Разделы доступны из таб-бара
            (Туры, Карта), из ЛК в шапке и из самих страниц. */}
      </div>

      {/* Шторки наблюдения здесь больше нет: создание переехало на экран
          маршрута (ObservationSheet в полевом контуре, владелец 27.08). */}

      {/* Нижняя навигация — ЕДИНЫЙ BottomNav платформы (решение владельца
          2026-07-18). Собственный инлайновый таб-бар главной удалён редизайном
          31.07: два таб-бара с одинаковыми пунктами неизбежно разъезжаются
          подписями и адресами — это уже случалось (/map и /ai-assistant). */}
      <BottomNav activePath="/" />

      <EmergencyPanel open={sosOpen} onClose={() => setSosOpen(false)} />
    </div>
  );
}

/**
 * Инлайн-панель экстренной помощи — открывается ПОВЕРХ главной, без перехода
 * на другую страницу и без сети. Всё критичное зашито статикой: звонки (tel:),
 * координаты (navigator.geolocation), протоколы (текст). Полевой тест на Трёх
 * братьях показал, что офлайн выживает только контент на уже загруженной
 * главной — навигация на /sos умирает (Next тянет данные экрана по сети).
 * Номера — из единого источника lib/safety/emergency-numbers.ts. Протоколы — из /safety/offline.
 */
// Единый источник номеров (см. lib/safety/emergency-numbers.ts).
// tel: — только цифры и «+»: форматированный «+7 (4152) 30-10-89» с пробелами
// ломает tel-ссылку на части устройств.
const EMG_CALLS: { label: string; num: string; tel: string; primary?: boolean }[] =
  EMERGENCY_NUMBERS.map((c) => ({
    label: c.name,
    num: c.phone,
    tel: c.phone.replace(/[^\d+]/g, ''),
    primary: c.primary,
  }));

const EMG_PROTOCOLS: { id: string; title: string; urgent: string; steps: string[]; photo?: CreditedPhoto }[] = [
  {
    id: 'bear', title: 'Медведь', urgent: 'Никогда не беги — сработает инстинкт преследования',
    // Тактика при нападении выправлена 01.08.2026 по разбору экспертов проекта
    // «Земля медведя» (Фонд защитников природы; охотовед Кроноцкого заповедника):
    // «бей в нос и глаза, не ложись» — миф из доктрины чёрных медведей, которых на
    // Камчатке нет. Для бурого при неизбежном контакте — сгруппироваться, защитить
    // голову/шею/живот и НЕ сопротивляться; активная драка уместна только против
    // явного хищнического нападения (крайне редкий случай — шатун).
    steps: [
      'Не заметил тебя — тихо уйди по большой дуге, не привлекая внимания.',
      'Заметил — остановись. Говори спокойным низким голосом: покажи, что ты человек.',
      'Выгляди крупнее: подними руки или рюкзак над головой. Антизверь наготове.',
      'Медленно отступай боком, не поворачивайся спиной.',
      'Признаки агрессии: мотание головой, фырканье, слюна, ложные выпады. Встал на задние лапы — любопытство, не атака.',
      'Сближается — антизверь навстречу. Контакта не избежать: сгруппируйся, защити голову, шею и живот, не сопротивляйся.',
      'Медвежата — рядом медведица: уходи немедленно, не приближайся.',
    ],
    // Кадр к памятке (09.10): медведь на задних лапах — тот самый шаг про
    // «встал на задние лапы». Подпись нейтральная («стоит на задних лапах»):
    // о намерении зверя кадр ничего не говорит. Текст памятки от кадра не
    // зависит: без сети снимок не придёт, и он исчезает целиком (ProtoPhoto).
    photo: BEAR_PHOTOS.standing,
  },
  {
    id: 'hypothermia', title: 'Гипотермия', urgent: 'Дрожь прекратилась, человек вялый — критическая стадия',
    steps: [
      'Убери от ветра, сними мокрое, укутай в спальник, поделись теплом тела.',
      'Нет дрожи, спутанность: горизонтально, не двигай — может остановить сердце.',
      'Тёплое питьё — только если в сознании и глотает сам. Алкоголь запрещён.',
      'Грей тело (грудь, подмышки, пах), не конечности.',
      'Мокрая одежда крадёт тепло в 25× быстрее. Приоритет — сухость.',
      'Звони 112, передай координаты, не оставляй одного.',
    ],
  },
  {
    id: 'lost', title: 'Потерялся', urgent: 'СТОП — стой где стоишь, не паникуй',
    steps: [
      'S.T.O.P.: стой, думай, осмотрись, планируй.',
      'Не иди наугад — каждый шаг удаляет от зоны поиска.',
      'Нужна вода/люди — иди вниз по склону к реке.',
      'Три костра треугольником — сигнал бедствия.',
      'Ночлег: лапник 15 см — тепло снизу важнее укрытия сверху.',
      'Береги заряд: авиарежим, геолокацию включай только для звонка.',
    ],
  },
  {
    id: 'volcano', title: 'Вулкан', urgent: 'Запах серы + тремор земли = уходи немедленно',
    steps: [
      'Признаки: запах серы, подземный гул, тремор, гибель птиц.',
      'Пепел: закрой рот и нос тканью, двигайся перпендикулярно ветру.',
      'Лавовый поток медленный — уходи вверх по склону, в сторону от потока.',
      'Термальные поля: не ступай на белую/жёлтую землю — под коркой кипяток.',
    ],
  },
];

function EmergencyPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoState, setGeoState] = useState<'idle' | 'ok' | 'deny'>('idle');
  const [copied, setCopied] = useState(false);
  const [openProto, setOpenProto] = useState<string | null>(null);

  useEffect(() => {
    const geo = open ? geolocationOnce() : null;
    if (!geo) { if (open) setGeoState('deny'); return; }
    setGeoState('idle');
    geo.getCurrentPosition(
      (p) => { setCoords({ lat: p.coords.latitude, lng: p.coords.longitude }); setGeoState('ok'); },
      () => setGeoState('deny'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }, [open]);

  // Панель на весь экран — модальная: фокус внутрь (экранный диктор сразу
  // читает «Экстренная помощь»), Tab не уходит на главную под ней, Escape
  // закрывает, фокус возвращается на кнопку SOS (hooks/use-modal-dialog).
  const panelRef = useRef<HTMLDivElement>(null);
  useModalDialog(panelRef, onClose, () => true, open);

  if (!open) return null;

  const coordText = coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : '';
  const copy = () => {
    if (!coordText) return;
    navigator.clipboard?.writeText(coordText)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })
      .catch(() => {});
  };
  const smsBody = coords ? `SOS. Нужна помощь. Мои координаты: ${coordText}` : 'SOS. Нужна помощь.';

  return (
    <div ref={panelRef} className="emg" role="dialog" aria-modal="true" aria-label="Экстренная помощь">
      <div className="emg-top">
        <b>Экстренная помощь</b>
        <button className="emg-x" onClick={onClose} aria-label="Закрыть"><X size={20} strokeWidth={2.2} /></button>
      </div>

      <div className="emg-scroll">
        {/* Координаты — работают без сети */}
        <div className="emg-coord">
          <span className="emg-lbl"><MapPin size={13} strokeWidth={2} /> Твои координаты</span>
          {geoState === 'ok' && coords ? (
            <button className="emg-cval" onClick={copy}>
              {coordText}<span>{copied ? 'скопировано' : 'копировать'}</span>
            </button>
          ) : geoState === 'deny' ? (
            <span className="emg-cwait">Разреши геолокацию и включи GPS</span>
          ) : (
            <span className="emg-cwait">Определяю позицию…</span>
          )}
        </div>

        {/* Звонки — работают без интернета */}
        <div className="emg-calls">
          {EMG_CALLS.map((c) => (
            <a key={c.tel} href={`tel:${c.tel}`} className={`emg-call${c.primary ? ' emg-call-primary' : ''}`}>
              <Phone size={c.primary ? 22 : 17} strokeWidth={2.2} />
              <span className="emg-ct"><b>{c.num}</b><span>{c.label}</span></span>
            </a>
          ))}
          <a href={`sms:112?body=${encodeURIComponent(smsBody)}`} className="emg-sms">
            SMS на 112 с координатами
          </a>
        </div>

        {/* Протоколы — текст зашит, без сети */}
        <div className="emg-protos">
          <span className="emg-lbl">Что делать при ЧП</span>
          {EMG_PROTOCOLS.map((p) => (
            <div key={p.id} className="emg-proto">
              <button className="emg-phead" onClick={() => setOpenProto(openProto === p.id ? null : p.id)} aria-expanded={openProto === p.id}>
                <span className="emg-pt"><b>{p.title}</b><span>{p.urgent}</span></span>
                <ChevronDown size={16} strokeWidth={2} className={openProto === p.id ? 'emg-chev emg-chev-on' : 'emg-chev'} />
              </button>
              {openProto === p.id && (
                <>
                  <ol className="emg-steps">
                    {p.steps.map((s, i) => <li key={i}>{s}</li>)}
                  </ol>
                  {p.photo && <ProtoPhoto photo={p.photo} />}
                </>
              )}
            </div>
          ))}
        </div>

        <p className="emg-note">Работает без интернета. Звонок 112 проходит даже без SIM и с чужой сетью.</p>
      </div>
    </div>
  );
}

/**
 * Кадр к памятке. Памятка живёт без сети, а снимок — нет: не пришёл — фигуры
 * нет вовсе (ни разбитой иконки, ни пустой рамки), текст шагов остаётся. Подпись
 * автора — под кадром, из реестра (lib/media/wildlife-photos).
 */
function ProtoPhoto({ photo }: { photo: CreditedPhoto }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <figure className="emg-photo">
      <Image
        src={photoSrc(photo.src, 640)}
        alt={photo.alt}
        width={640}
        height={427}
        sizes="(max-width: 480px) 90vw, 440px"
        loading="lazy"
        onError={() => setFailed(true)}
      />
      <figcaption>Фото: {photo.credit}</figcaption>
    </figure>
  );
}

const CSS = `
/* Токены — ТОЛЬКО глобальные (globals.css). Собственная палитра v7
   (--shroom/--tide/--fd/--fb, теневой --danger, темы data-v7theme)
   снята редизайном 31.07: главная красилась и переключала тему отдельно
   от платформы. Локальным остаётся один шрифтовой стек моно-тегов. */
.v7{
  --fm:var(--font-jetbrains),ui-monospace,monospace;
}
.v7 *{margin:0;padding:0;box-sizing:border-box}
.v7{font-family:var(--font-outfit),system-ui,sans-serif;background:var(--bg-primary);color:var(--text-primary);min-height:100dvh;padding-bottom:calc(96px + env(safe-area-inset-bottom));-webkit-font-smoothing:antialiased}
@media (prefers-reduced-motion:reduce){.v7 *,.v7 *::before,.v7 *::after{animation:none!important;transition:none!important}}
.v7 .wrap{max-width:480px;margin:0 auto;padding:0 20px}
.v7 .li{width:1em;height:1em;stroke:currentColor;fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;display:block}
.v7 a{color:inherit;text-decoration:none}
.v7 .ptag{font:400 12px/1 var(--fm);letter-spacing:.14em;text-transform:uppercase;color:var(--text-muted)}
.v7 .topbar{position:sticky;top:0;z-index:55;background:var(--bg-primary);border-bottom:1px solid var(--border)}
/* Перенос в шапке ЗАПРЕЩЁН (владелец 02.09, скрин «шапка съехала»).
   Страховка #893 (flex-wrap:wrap) на узком экране уносила ЛК на вторую
   строку — вместо «уехало за край» получилось «шапка съехала». Бюджет
   ширины сходится без переноса и без сжатия: поля 14px, зазор 6px,
   самое длинное состояние пилюли укорочено («Нет данных», safety-pill.ts),
   SOS не сжимается (flexShrink 0). Обрезать пилюлю многоточием по-прежнему
   нельзя (833120d). Замер 02.09 (Inter): худшее состояние 146 + SOS 73 +
   иконки 88 + зазоры 24 = 331 при доступных 332 на 360px. На 320px не
   сходится — там переполнения не избежать без потери элемента; это
   известный долг, а не регрессия. Числа — scripts/measure-header-budget.mjs. */
.v7 .topbar .in{max-width:480px;margin:0 auto;padding:10px 14px;display:flex;align-items:center;gap:6px;flex-wrap:nowrap}
/* Бренда в шапке НЕТ (итерация north-star 31.07). Измерение 31.07 показало:
   с брендом даже худшее короткое состояние пилюли требовало 427px — на всех
   ходовых мобильных ширинах бренд был скрыт media-query, то есть фактически
   его уже не существовало. Вместо мёртвого порога — честное место: serif-
   вордмарк в герое (.hero-brand), где ширина не конкурирует со статусом
   безопасности и SOS. Бюджет шапки: пилюля + SOS + 2 иконки + зазоры. */
.v7 .topbar .sp{flex:1}
/* 44x44 — правило §3 дизайн-языка, а не уступка ревью. Иконка внутри остаётся
   19px: компактность держим внутренним размером глифа, а не урезанием зоны
   нажатия.
   flex:none обязателен. Объявленных 44px недостаточно: у флекс-ребёнка работает
   дефолтный flex-shrink:1, и в тесной шапке зона нажатия сжималась до 19-37px
   (измерено, issue #893) — то есть до размера самого глифа, при формально
   правильном CSS. Сторож на объявленную высоту этого не видел: ломал layout, а
   не декларация. flex:none закрывает слепое пятно по построению — сжиматься
   больше нечему. */
.v7 .icn{width:44px;height:44px;flex:none;display:grid;place-items:center;color:var(--text-secondary);font-size:15px;cursor:pointer;background:none;border:0}
.v7 .icn .li{width:19px;height:19px}
/* Обстановка одной строкой; цвет несёт состояние, а не украшает.
   flex:none и никакого многоточия: на боевом экране 1080px пилюля ужималась
   до «Сегодня: оп» — обрезанная «опасность» выглядит как исправный индикатор
   и не читается. Статус безопасности либо виден целиком, либо это не статус. */
/* Пилюля — единственное, что в шапке умеет ужиматься (02.09, скрин
   владельца: «5+ предупреждений» + SOS + две иконки не влезли, ЛК уехал на
   вторую строку). flex:0 1 auto и min-width:0 — чтобы ужаться могла именно
   она, а не зоны нажатия (те держат flex:none, #893); текст — в .pt с
   многоточием: у анонимного текстового флекс-ребёнка обрезки нет. */
.v7 .pill{display:inline-flex;align-items:center;gap:6px;flex:none;min-height:44px;padding:0 9px;border-radius:999px;text-decoration:none;font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.02em;color:var(--text-primary);border:1px solid var(--border);white-space:nowrap;transition:background .2s}
.v7 .pill i{width:7px;height:7px;border-radius:50%;flex:none}
.v7 .pill-calm i{background:var(--success)}
/* Незнание — не спокойствие: приглушённый серый, а не зелёный. */
.v7 .pill-unknown i{background:var(--text-muted)}
.v7 .pill-warning i{background:var(--warning)}
.v7 .pill-danger{border-color:color-mix(in srgb,var(--danger) 55%,transparent)}
.v7 .pill-danger i{background:var(--danger)}
/* Узкий экран (до 389 px): после «SOS · 112» (#4359) «5+ предупреждений» не
   влезала на 360 px. Там предупреждения пишутся коротко — «5+ предупр.»,
   «2 предупр.» — целым словом без многоточия: обрезка статуса запрещена
   (833120d). Полный текст остаётся с 390 px. SOS не тронута. */
.v7 .pill .pt-short{display:none}
@media (max-width:389px){.v7 .pill .pt-full{display:none}.v7 .pill .pt-short{display:inline}}
/* ГЕРОЙ фото */
/* Высота героя: 76vh + шапка 56px + нижняя навигация съедали ровно весь первый
   экран — под сгибом не оставалось НИЧЕГО, и «Радар» приходилось искать
   прокруткой, не зная, что он там есть. Теперь герой отдаёт полосу следующему
   блоку: видно, что страница продолжается. dvh, а не vh, — чтобы прячущаяся
   панель браузера не дёргала высоту (vh оставлен первой строкой как запасной
   для старых движков). На широком экране места больше, там герой крупнее. */
/* Высота героя: без ограничения он с шапкой и навигацией съедал весь первый
   экран. 62dvh держался с north-star 31.07; 05.09 владелец попросил герой
   короче — 50dvh: заголовок и подзаголовок в две строки помещаются, а строка
   поиска и чипы поднимаются в первый экран без прокрутки. Растворение в крем
   осталось: видно, что страница продолжается, и шов между фото и подложкой
   не режет глаз (dvh — чтобы панель браузера не дёргала высоту; vh —
   запасной для старых движков). */
.v7 .hero-photo{position:relative;min-height:46vh;min-height:46dvh;display:flex;color:#fff}
/* Фото героя — картинкой под слоями тени и текста (HeroBackdrop). */
.v7 .hero-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center}
@media (min-width:768px){.v7 .hero-photo{min-height:70vh;min-height:70dvh}}
/* Тени — отдельными слоями, а не в background-image строки: верхняя вуаль под
   вордмарк, нижняя под заголовок, и поверх обеих — растворение в крем.
   Растворение идёт В ЦВЕТ ТЕМЫ (var(--bg-primary)), поэтому переключение
   светлая/тёмная не оставляет чужого шва под героем. */
.v7 .hero-shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(10,14,12,.44) 0%,rgba(10,14,12,.10) 30%,rgba(10,14,12,.46) 68%,rgba(10,14,12,.30) 100%)}
.v7 .hero-fade{position:absolute;left:0;right:0;bottom:-1px;height:110px;background:linear-gradient(180deg,transparent 0%,var(--bg-primary) 92%)}
.v7 .hero-in{position:relative;max-width:480px;margin:0 auto;padding:16px 20px 80px;width:100%;display:flex;flex-direction:column;align-items:flex-start;text-align:left}
/* Лого — вулканы штрихом + вордмарк. Живёт на фото: в шапке ему не
   хватало бюджета ширины (см. комментарий у .topbar). */
.v7 .hero-top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;width:100%}
.v7 .hero-brand{display:flex;align-items:center;gap:9px;color:rgba(255,255,255,.95);filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 1px 10px rgba(0,0,0,.45))}
/* Круглые кнопки героя: сплошная --header-bg без стекла и blur, белая обводка 2px и лёгкая тень (05.12, после #4144 заливка терялась на тёмном фото). */
/* Владелец 21.12: «убрать подложки у иконок на шапке» — круги --header-bg с белой обводкой сняты, остаются чистые белые значки 40×40 с тенью для читаемости на фото. */
.v7 .hero-share{width:40px;height:40px;flex:none;display:grid;place-items:center;border-radius:999px;background:transparent;border:none;box-shadow:none;color:#fff;cursor:pointer;filter:drop-shadow(0 1px 4px rgba(0,0,0,.65));transition:opacity .2s,background .2s}
.v7 .hero-share:hover,.v7 .hero-share:active{opacity:.85;background:rgba(255,255,255,.12)}
/* Чаты Кузьмича под «Поделиться» (владелец 23.10): тот же круг. После #4144 заливка сплошная --header-bg; 05.12 — белая обводка 2px и лёгкая тень, без стекла и blur.
   Столбик вне потока — высота героя прежняя. Видимый круг 40px, как у
   «Поделиться», а цель пальца — 44px за счёт невидимого поля. */
.v7 .hero-acts{position:relative;flex:none}
/* Шаг 44px — вплотную цели пальца: с табло аэропорта (24.12) кнопок четыре, и при шаге 48 нижняя уходила в растворение фото. */
.v7 .hero-chats{position:absolute;top:44px;right:0;z-index:1;display:flex;flex-direction:column;gap:4px}
.v7 .hero-chat{position:relative;width:40px;height:40px;display:grid;place-items:center;border-radius:999px;background:transparent;border:none;box-shadow:none;color:#fff;filter:drop-shadow(0 1px 4px rgba(0,0,0,.65));transition:opacity .2s,background .2s}
.v7 .hero-chat::before{content:'';position:absolute;inset:-2px;border-radius:999px}
.v7 .hero-chat:focus-visible{outline:2px solid rgba(255,255,255,.9);outline-offset:2px}
.v7 .hero-chat:hover,.v7 .hero-chat:active{opacity:.85;background:rgba(255,255,255,.12)}
.v7 .hb-word{font:700 24px/1 var(--font-playfair),Georgia,serif;color:rgba(255,255,255,.95)}
.v7 .hero-sp{flex:1;min-height:28px}
/* Телефон (владелец 20.10): плитки сразу под строкой KVERT, без пустого фото снизу. */
@media (max-width:767px){.v7 .hero-photo{min-height:38vh;min-height:38dvh}.v7 .hero-in{padding-bottom:34px}.v7 .hero-sp{min-height:14px}.v7 .hero-fade{height:36px}}
/* Телефон: вуаль слева, под буквы (владелец 24.12: «чтоб не сливались») — заголовок
   лежит на снегу и облаках. Справа фото прежнее; шире 768px текст ниже, на тёмном. */
@media (max-width:767px){.v7 .hero-shade{background:linear-gradient(90deg,rgba(10,14,12,.38) 0%,rgba(10,14,12,.26) 55%,rgba(10,14,12,0) 100%),linear-gradient(180deg,rgba(10,14,12,.44) 0%,rgba(10,14,12,.14) 30%,rgba(10,14,12,.46) 68%,rgba(10,14,12,.30) 100%)}}
/* Столбик кнопок вне потока (кончается на 232px от верха героя): высота держит
   нижнюю кнопку выше растворения фото и при коротком названии поездки, а текст
   любой строки героя не заходит под столбик — на любой ширине. */
.v7 .hero-in{min-height:344px}
@media (max-width:767px){.v7 .hero-in{min-height:290px}}
/* Отступ, а не max-width: ограничения строк (34ch, на широком 16ch и 52ch) остаются в силе. */
.v7 .hero-in > *{margin-right:52px}
.v7 .hero-in > .hero-top{margin-right:0}
.v7 .hero-in > h1{overflow-wrap:break-word}
/* Display-типографика — главный визуальный удар макета. clamp: на 320px не
   рвёт слова, на 480px не превращается в плакат. */
.v7 .hero-photo h1{font:600 clamp(38px,11.6vw,48px)/1.06 var(--font-playfair),Georgia,serif;letter-spacing:-.02em;text-shadow:0 1px 2px rgba(0,0,0,.55),0 2px 18px rgba(0,0,0,.55)}
.v7 .hero-photo h1.h1-trip{font-size:clamp(30px,9vw,40px);line-height:1.12}
/* «Камчатка / по сезону / и по силам» (владелец 26.09) — три строки по
   смыслу, а не как ляжет: иначе рвалось «по сезону и по / силам». Кегль чуть
   меньше прежнего, чтобы над «Турами сезона» встал ряд «Своя поездка / Радар»
   и цена первого тура осталась в первом экране над таб-баром (П4б, 24.09). */
.v7 .hero-photo h1.h1-home{font-size:clamp(34px,10.4vw,44px);line-height:1.04}
.v7 .hero-kick{margin-bottom:10px;font:600 12px/1.4 var(--fm);letter-spacing:.18em;text-transform:uppercase;color:rgba(255,255,255,.85)}
.v7 .hero-photo .sub{margin-top:12px;font:500 14px/1.55 var(--font-outfit),system-ui,sans-serif;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.6),0 0 12px rgba(0,0,0,.45);max-width:34ch}
.v7 .hero-photo .kvert{margin-top:14px;display:inline-flex;align-items:center;gap:8px;font:500 12px/1.2 var(--fm);letter-spacing:.04em;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.7),0 0 10px rgba(0,0,0,.5)}
.v7 .hero-photo .kvert i{flex:none;width:7px;height:7px;border-radius:50%;transition:background-color .6s ease}
/* Первый блок встаёт на растворяющийся низ фото — место, где раньше лежала
   строка поиска (снята 25.09). */
.v7 nav.qt-top{position:relative;z-index:2;margin:-16px 0 0}
.v7 section.fp-sec{margin-top:12px}
.v7 .fp-sec .shead{margin-bottom:8px}
.v7 .fp-sec .snote{margin:-2px 0 10px;font:400 12px/1.4 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
/* Чипы — ОДИН ряд плиток (владелец 25.09: «занимают 2 строчки, не
   экономно»). Иконка над подписью: в ширину телефона 360px пилюли в строку не
   входят, а столбиком входят — 56px вместо двух рядов по 44. Колонок столько,
   сколько чипов: grid-auto-flow:column, числа в CSS нет. */
.v7 .hero-chips{margin-top:10px;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:6px}
.v7 .hchip{min-height:56px;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:6px 2px;border-radius:14px;text-decoration:none;color:var(--text-primary);font:600 12px/1.15 var(--font-outfit),system-ui,sans-serif;text-align:center;background:var(--bg-card);border:1px solid var(--border);transition:transform .13s ease,background .2s ease}
.v7 .hchip .hc-l{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v7 .hchip{background:color-mix(in srgb,var(--hc,var(--text-secondary)) 14%,var(--bg-card));border-color:color-mix(in srgb,var(--hc,var(--text-secondary)) 45%,transparent)}
.v7 .hchip svg{color:var(--hc,var(--text-secondary))}
/* Сетка 12 колонок: «Своя поездка» и «Радар» — по половине, четыре двери (Туры, Трансфер, Жильё, Прокат — 23.10) — по четверти ряда. */
.v7 .qtools{margin:10px 0 26px;display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:8px}
.v7 .qtools > .qt{grid-column:span 6}
.v7 .qtools > .qt-tours,.v7 .qtools > .qt-transfer,.v7 .qtools > .qt-stay,.v7 .qtools > .qt-rental{grid-column:span 3;flex-direction:column;justify-content:center;text-align:center;gap:5px;padding:9px 6px}
.v7 .qt-tours .qt-tx,.v7 .qt-transfer .qt-tx,.v7 .qt-stay .qt-tx,.v7 .qt-rental .qt-tx{align-items:center;max-width:100%}
/* Прокат на паузе (lib/rental/site-pause): двери «Прокат» нет — три оставшиеся по трети ряда, без дыры на месте четвёртой. Браузер без :has оставит четверти — дыра, но не поломка. */
.v7 .qtools:not(:has(> .qt-rental)) > .qt-tours,.v7 .qtools:not(:has(> .qt-rental)) > .qt-transfer,.v7 .qtools:not(:has(> .qt-rental)) > .qt-stay{grid-column:span 4}
.v7 .qt{min-height:64px;min-width:0;display:flex;align-items:center;gap:8px;padding:8px;border-radius:16px;text-decoration:none;background:var(--bg-card);border:1px solid var(--border);transition:transform .13s ease,background .2s ease}
.v7 .qt:hover{background:var(--bg-hover)}
.v7 .qt:active{transform:scale(.98)}
.v7 .qt-ic{position:relative;flex:none;width:38px;height:38px;border-radius:12px;display:grid;place-items:center;color:var(--ocean);background:color-mix(in srgb,var(--ocean) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ocean) 18%,transparent)}
.v7 button.qt{font:inherit;color:inherit;text-align:left;width:100%;cursor:pointer;-webkit-tap-highlight-color:transparent}
.v7 .qt-radar{position:relative}
/* Трансфер — третья плитка ряда, на обе колонки; ниже прежних 64px: это дверь, а не прибор. */

/* Сводка радара — непрозрачная карточка под рядом: это прибор, не стекло (§2). */
/* Радар — зелёный (владелец 26.09: «радар сделай зелёным»). Зелёный здесь —
   цвет прибора, как тёплая подложка у МЧС, а НЕ состояние: свежесть и доля
   линий по-прежнему говорят свои точки (жёлтая — устарело, без точки — нет
   данных). Иначе зелёная плитка при устаревшей сводке читалась бы «всё
   спокойно» (§4.0). */
.v7 .qt-radar{background:color-mix(in srgb,var(--success) 10%,var(--bg-card));border-color:color-mix(in srgb,var(--success) 32%,transparent)}
.v7 .qt-radar .qt-ic{color:color-mix(in srgb,var(--success) 78%,var(--text-primary));background:color-mix(in srgb,var(--success) 16%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--success) 30%,transparent)}
/* Владелец 21.12: «иконки можно чуть подсветить» — только светлая тема и только верхний ряд инструментов
   («Своя поездка», «Радар», «Туры», «Трансфер», «Жильё», «Прокат»). Акцент — --accent, у «Радара» хвойный #1E4D45;
   значок на своём тинте ≥4,5:1 (5,5:1 и 7,8:1). Тёмная тема, нижний блок «Безопасность в поле» и МЧС не тронуты. */
:root[data-theme="light"] .v7 nav.qt-top .qt-ic,:root:not([data-theme]) .v7 nav.qt-top .qt-ic{color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 22%,transparent)}
:root[data-theme="light"] .v7 nav.qt-top .qt-radar .qt-ic,:root:not([data-theme]) .v7 nav.qt-top .qt-radar .qt-ic{color:#1E4D45;background:rgba(30,77,69,.12);box-shadow:inset 0 0 0 1px rgba(30,77,69,.22)}
.v7 .qt-badge{position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:50%;box-sizing:border-box;outline:2px solid var(--bg-card)}
.v7 .qt-tx{display:flex;flex-direction:column;gap:2px;min-width:0}
.v7 .qt-tx b{font:700 13px/1.2 var(--font-outfit),system-ui,sans-serif;color:var(--text-primary)}
.v7 .qt-tx > span{font:500 12px/1.3 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* Верхний ряд компактный (владелец 20.10: «тут тоже можно покомпактней»): две тонкие строки стеклянных пилюль, подписи туров/трансфера/жилья скрыты (смысл — в aria-label), у радара остаётся свежесть. */
.v7 nav.qt-top{gap:6px;margin-bottom:18px}
.v7 nav.qt-top > .qt{min-height:44px;gap:7px;padding:5px 10px 5px 6px;border-radius:14px;background:var(--bg-card)}
.v7 nav.qt-top > .qt-radar{background:color-mix(in srgb,var(--success) 10%,var(--bg-card))}
/* Четыре двери в четверть ширины: значок над подписью — в строку «Трансфер» на 360px не помещается. */
.v7 nav.qt-top > .qt-tours,.v7 nav.qt-top > .qt-transfer,.v7 nav.qt-top > .qt-stay,.v7 nav.qt-top > .qt-rental{flex-direction:column;justify-content:center;min-height:50px;padding:5px 2px 4px;gap:2px}
.v7 nav.qt-top .qt-ic{width:28px;height:28px;border-radius:9px}
.v7 nav.qt-top .qt-ic svg{width:16px;height:16px}
.v7 nav.qt-top .qt-tx{gap:1px}
.v7 nav.qt-top .qt-tx b{font-size:12.5px}
.v7 nav.qt-top .qt-tx > span{font-size:11px}
.v7 nav.qt-top .qt-plan .qt-tx > span,.v7 nav.qt-top .qt-tours .qt-tx > span,.v7 nav.qt-top .qt-transfer .qt-tx > span,.v7 nav.qt-top .qt-stay .qt-tx > span,.v7 nav.qt-top .qt-rental .qt-tx > span{display:none}
.v7 nav.qt-top .qt-badge{width:9px;height:9px}
/* Погода (23.10): длинная плитка во всю ширину сетки, ведёт на /weather.
   С вечера 23.10 — стекло, как у соседних плиток («из-за виджета погоды
   теряется всё остальное»): прежняя сцена неба в 98 px была самым ярким
   пятном экрана и перекрикивала двери ниже. Колодец знака — как у плиток
   ряда, температура — крупной лёгкой цифрой, место и ветер — строкой под
   небом, дни — колонками справа; на узкой плитке остаются два дня, а не
   половина третьего. Предупреждение — полосой снизу с кромкой --warning,
   текст переносится, а не обрезается. */
.v7 nav.qt-top > .hw{grid-column:1 / -1;container-type:inline-size;display:flex;flex-direction:column;justify-content:center;gap:6px;min-height:52px;margin:0;padding:6px 10px 6px 6px;border-radius:14px;border:1px solid var(--border);background:var(--bg-card);color:var(--text-primary);text-decoration:none;overflow:hidden;transition:transform .13s ease}
.v7 nav.qt-top > .hw:active{transform:scale(.985)}
.v7 nav.qt-top > .hw:focus-visible{outline:2px solid var(--ocean);outline-offset:2px}
.v7 .hw-row{display:flex;align-items:center;gap:8px;min-width:0}
.v7 .hw-ic{flex:none;width:28px;height:28px;border-radius:9px;display:grid;place-items:center;color:var(--ocean);background:color-mix(in srgb,var(--ocean) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ocean) 18%,transparent)}
.v7 .hw-temp{flex:none;font:400 24px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.v7 .hw-mid{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.v7 .hw-mid b{font-size:13px;font-weight:600;line-height:1.25}
.v7 .hw-mid > span{font-size:11.5px;line-height:1.3;color:var(--text-secondary)}
.v7 .hw-nw{white-space:nowrap}
.v7 .hw-days{display:flex;gap:2px;flex:none}
.v7 .hw-day{display:flex;flex-direction:column;align-items:center;gap:1px;min-width:30px}
.v7 .hw-day i{font-style:normal;font-size:11px;line-height:1.2;color:var(--text-secondary)}
.v7 .hw-day b{font-size:12px;font-weight:600;line-height:1.2;font-variant-numeric:tabular-nums}
.v7 .hw-warn{display:flex;flex-wrap:wrap;align-items:center;column-gap:6px;row-gap:1px;margin:0 -10px -6px -6px;padding:5px 10px 6px 12px;border-top:1px solid var(--border);background:color-mix(in srgb,var(--warning) 9%,transparent);box-shadow:inset 3px 0 0 var(--warning);font-size:12px;font-weight:600;line-height:1.3}
.v7 .hw-warn svg{flex:none;color:var(--warning)}
.v7 .hw-warn-n{font-weight:500;color:var(--text-secondary)}
@container (max-width:330px){.v7 .hw-day:nth-child(3){display:none}}
@media (prefers-reduced-motion:reduce){.v7 nav.qt-top > .hw{transition:none}.v7 nav.qt-top > .hw:active{transform:none}}
@media (prefers-reduced-motion: reduce){.v7 .qt:active{transform:none}}
/* Самые узкие телефоны (320px): подписи чипов и плиток не входят — чуть мельче, а не многоточие. Стоит ПОСЛЕ правил .qt, иначе те перекрывают. */
@media (max-width:340px){.v7 .hero-chips{gap:4px}.v7 .hchip{font-size:9.5px}.v7 .qtools{gap:6px}.v7 .qt{gap:6px;padding:8px 6px}.v7 .qt-ic{width:32px;height:32px;border-radius:10px}.v7 .qt-tx b{font-size:11.5px}.v7 .qt-tx > span{font-size:9.5px}}
.v7 .hchip:active{transform:scale(.96)}
.v7 .hchip:hover{background:color-mix(in srgb,var(--hc,var(--text-secondary)) 24%,var(--bg-card))}
/* секции */
.v7 section{margin-top:40px}
/* ЧТО именно случилось — текстом, не только цветом. Полоса появляется только
   при действующих предупреждениях; пустой рамки «всё спокойно» здесь быть не
   должно. Левая линия цветом опасности: она же отличает эту карточку от
   соседних, когда цвет точки в глаза не бросается. */
.v7 .alerts-now{margin:-14px 0 26px;padding:12px 14px;background:var(--bg-card);border:1px solid var(--border);border-left:3px solid var(--danger);border-radius:16px}
.v7 .alerts-now .an-go{display:inline-flex;align-items:center;min-height:44px;font:600 9.5px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--ocean);text-decoration:none}
/* Единый видимый фокус. Тонкий браузерный auto-контур на тёмном фото героя
   теряется, а без него человек с клавиатурой или switch-control не понимает,
   где находится. Не снимаем outline без замены. */
.v7 a:focus-visible,.v7 button:focus-visible,.v7 input:focus-visible{outline:2px solid var(--ocean);outline-offset:2px;border-radius:6px}
/* Подчинённая секция: продолжение предыдущей двери, а не новая — без
   заголовка и с меньшим отступом. Отступ ПОЛОЖИТЕЛЬНЫЙ: отрицательные -14px
   физически наезжали плитками на последний ряд предыдущей секции
   (полевой скриншот 01.08 — «Стихии» накрыли действия Кузьмича). */
.v7 section.sub{margin-top:14px}
.v7 .shead{display:flex;align-items:baseline;gap:14px;margin-bottom:16px}
.v7 .shead h2{font:600 16px/1.2 var(--font-playfair),Georgia,serif;letter-spacing:-.02em}
.v7 .shead .line{flex:1;height:1px;background:color-mix(in srgb,var(--border) 55%,transparent)}
/* Ссылка заголовка — полноценная цель 44px (аудит 24.09, #127: была 10px в
   высоту шрифтом 9.5px). Видимая строка та же, зона нажатия — по высоте. */
.v7 .shead .all{display:inline-flex;align-items:center;min-height:44px;margin:-14px 0;font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--ocean);white-space:nowrap}
/* радар безопасности */
/* безопасность */
.v7 .volc{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.v7 .vchip{display:inline-flex;align-items:center;gap:6px;font:600 12px/1 var(--font-outfit),system-ui,sans-serif;border:1px solid var(--border);padding:7px 10px;border-radius:999px}
.v7 .vchip i{width:7px;height:7px;border-radius:50%}
.v7 .vchip small{font:400 9px/1 var(--fm);color:var(--text-muted);text-transform:uppercase;letter-spacing:.08em}
/* Живая лента предупреждений — компактное окно ~4 строки с вертикальной прокруткой */
/* Курсор мыши на десктопе ставит бегущую строку на паузу, чтобы успеть прочитать.
   На тач-устройствах :hover не используем — там открытие/закрытие делает тап (см. .ticker-toggle). */
@media (hover:hover){.v7 .ticker.scroll:not(.open):hover .ticker-track{animation-play-state:paused}}
/* Развёрнутое состояние: полный читаемый список, без маски и без бегущей анимации,
   с обычной вертикальной прокруткой если не влезает. */
/* Сводка активной поездки: заголовок и день живут в герое, здесь — три
   плитки-входа. Плитка — работающая дверь, а не обещание. */
.v7 .tripstrip{margin-top:32px}
.v7 .tripstrip .ts-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.v7 .ts-tile{display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-height:96px;padding:12px;border-radius:16px;background:var(--bg-card);border:1px solid var(--border);text-decoration:none;color:var(--text-primary);transition:transform .13s ease}
.v7 .ts-tile:active{transform:scale(.97)}
.v7 .ts-tile svg{color:var(--ocean)}
.v7 .ts-tile b{font:700 12px/1.2 var(--font-outfit),system-ui,sans-serif;margin-top:auto}
.v7 .ts-tile span{font:500 12px/1.35 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
/* Действия безопасности — карточки, а не «поля формы»: заливка --plate +
   семантическая левая грань (МЧС=warning, офлайн-инструменты=tide, наблюдение=
   amber) + мягкая тень + подъём. Пунктир убран (читался как поле ввода).
   МЧС-строка была --danger намеренно («МЧС=danger»), но красный в дизайн-
   системе закреплён за SOS и ошибками: карточка-совет в красной рамке спорила
   с кнопкой СОС в шапке. Решение владельца 24.09 (развилка 2): --warning —
   это предупреждение «сделай заранее», а не авария. */
/* Секция #radar (якорь пилюли шапки): с 25.09 — полевые инструменты сеткой 2×2
   тех же плиток .qt, что ряд «Планировщик / Радар» выше. */
.v7 .radar-sec{margin-top:28px}
.v7 .radar-sec .alerts-now{margin:0 0 12px}
.v7 .fp-sec .more-tours{margin-top:14px}
.v7 .explore-sec{margin-top:32px}
.v7 .plates.explore .plate{width:62%;max-width:240px;padding-bottom:12px;color:inherit;text-decoration:none}
.v7 .plate.transfer .kind{display:flex;align-items:center;gap:5px;padding:10px 12px 0;font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--text-muted)}
.v7 .plate.transfer .row{padding-top:5px}
.v7 .plate.place .kind{display:block;padding:10px 12px 0;font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--text-muted)}
.v7 .plate.place .row{padding-top:5px}
.v7 .plate.place .cap{display:-webkit-box;-webkit-line-clamp:3;line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.v7 .stools{margin:0}
/* Регистрация в МЧС — тёплая подложка (--warning): просьба, не тревога (--danger только SOS). */
.v7 .mchsline{background:color-mix(in srgb,var(--warning) 10%,var(--bg-card));border-color:color-mix(in srgb,var(--warning) 30%,transparent)}
.v7 .mchsline .qt-ic{color:color-mix(in srgb,var(--warning) 80%,var(--text-primary));background:color-mix(in srgb,var(--warning) 16%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--warning) 28%,transparent)}
/* «Пульс полуострова» — реальные сейсмособытия ритмом */
/* платы */
.v7 .plate .avail svg{flex:none;color:var(--warning)}
/* scroll-padding-inline = отступ страницы (аудит 24.09, #38): без него точка
   привязки прижимала карточку к x=0, и текст начинался в 2px от кромки.
   position:relative — чтобы offsetLeft карточек считался от ленты (goPlate). */
.v7 .plates{position:relative;display:flex;align-items:flex-start;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding-inline:20px;scrollbar-width:none;margin:0 -20px;padding:0 20px}
.v7 .plates::-webkit-scrollbar{display:none}
.v7 .plate{flex:none;width:86%;max-width:360px;scroll-snap-align:start;display:flex;flex-direction:column;background:var(--bg-card);border:1px solid var(--border);border-radius:8px;box-shadow:var(--shadow-md);overflow:hidden}
/* Точка остаётся 6px, а нажимается зона 26x44: сама точка рисуется вложенным
   ::after, кнопка вокруг неё прозрачная. Иначе переключатель плат — цель
   размером с крупинку, и в перчатке в него не попасть вовсе.
   Почему 26 по ширине, а не 44: соседние точки стоят в ряд, и зоны шириной
   44px либо налезли бы друг на друга (нажатие достаётся случайной), либо
   разнесли бы точки через весь экран. Ширина здесь ограничена шагом ряда, а
   высота — нет, и именно вертикального допуска пальцу не хватало. */
.v7 .pl-dots{display:flex;gap:0;justify-content:center;margin-top:0}
.v7 .pl-dots button{width:26px;height:44px;padding:0;border:0;background:none;display:grid;place-items:center;cursor:pointer}
.v7 .pl-dots button::after{content:"";width:6px;height:6px;border-radius:50%;background:var(--border);transition:background .2s,transform .2s}
.v7 .pl-dots button.on::after{background:var(--accent);transform:scale(1.25)}
.v7 .pl-dots button.pl-pause{width:44px;color:var(--text-secondary)}
.v7 .pl-dots button.pl-pause::after{content:none}
/* Кроп прижат к ВЕРХУ, а не по центру. Рамка здесь горизонтальная (4:3), а
   фотографии туров сплошь вертикальные: рыбак во весь рост с лососем. При
   центрировании кадр отрезал голову сверху и ноги снизу — на витрине оставалось
   безголовое туловище с рыбой (замечено владельцем 14.08 на «Летней рыбалке
   на чавычу»). Верхняя привязка режет только низ, а голова — то, по чему
   человека узнают. На горизонтальных фото вертикального запаса почти нет,
   поэтому им эта привязка ничего не меняет. */
.v7 .plate .img{position:relative;aspect-ratio:4/3;overflow:hidden;background:var(--bg-hover) center top/cover no-repeat}
.v7 .plate .img::after{content:"";position:absolute;inset:7px;border:1px solid rgba(244,244,240,.35);pointer-events:none}
.v7 .plate .plate-photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.v7 .plate .noimg{position:absolute;inset:0;background:linear-gradient(180deg,#7C9E88,#2E5140)}
.v7 .plate .row{display:flex;align-items:baseline;gap:10px;padding:11px 12px 0}
.v7 .plate .row b{font:600 13px/1.25 var(--font-playfair),Georgia,serif;letter-spacing:-.015em}
.v7 .plate .cap{padding:4px 12px 0;font:400 11px/1.45 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary);display:-webkit-box;-webkit-line-clamp:2;line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:calc(11px*1.45*2)}
/* Факты карточки: цена с единицей, длительность и оператор (#39/#122). */
.v7 .plate .facts{margin-top:8px;padding:8px 12px 0;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent);display:flex;flex-direction:column;gap:4px}
.v7 .plate .facts .price{font:800 22px/1.15 var(--font-outfit),system-ui,sans-serif;font-variant-numeric:tabular-nums lining-nums;letter-spacing:-.02em;color:var(--text-primary)}
.v7 .plate .dur-chip{position:absolute;left:14px;bottom:14px;z-index:1;display:inline-flex;align-items:center;gap:5px;padding:6px 10px;border-radius:4px;background:var(--badge);border:0;color:var(--on-badge);font:800 14px/1 var(--font-outfit),system-ui,sans-serif;font-variant-numeric:tabular-nums lining-nums;letter-spacing:.01em}
.v7 .plate .facts .price.muted{color:var(--text-secondary);font:500 12px/1.2 var(--font-outfit),system-ui,sans-serif}
.v7 .plate .facts .meta{font:500 11px/1.35 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.v7 .plate .cancel,.v7 .plate .avail{padding:4px 12px 0;font:400 11px/1.4 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
/* Текст «сезон кончился» — --text-secondary: --warning (#D29922) на белой
   карточке даёт ~2.5:1 при 12px, ниже AA. Предупреждение несёт иконка. */
.v7 .plate .avail{display:flex;align-items:center;gap:6px}
.v7 .plate .buy{padding:10px 12px 12px}
/* CTA — кнопка 44px, 13px (была текст-ссылка 9.5px, 91×14px, #38/#127). */
.v7 .plate .buy-cta{display:flex;align-items:center;justify-content:center;min-height:44px;border-radius:10px;background:var(--accent);color:var(--on-accent);font:700 13px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.02em}
.v7 .arrivals{margin-top:18px;border-top:1px solid color-mix(in srgb,var(--border) 55%,transparent);padding-top:11px;display:flex;gap:10px;align-items:baseline}
.v7 .arrivals .k{font:600 8.5px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.2em;text-transform:uppercase;color:var(--text-muted);flex:none}
.v7 .arrivals .t{font:500 11.5px/1.5 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
/* цифры */
.v7 .dataline{display:flex;overflow-x:auto;scrollbar-width:none}
.v7 .dataline::-webkit-scrollbar{display:none}
.v7 .dl{flex:none;padding:2px 20px 2px 0;margin-right:20px;border-right:1px solid color-mix(in srgb,var(--border) 55%,transparent)}
.v7 .dl:last-child{border-right:0;margin-right:0}
.v7 .dl .n{font:600 23px/1 var(--font-playfair),Georgia,serif;letter-spacing:-.02em}
.v7 .dl .t{margin-top:6px;font:600 8.5px/1.4 var(--font-outfit),system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--text-secondary);white-space:nowrap}
.v7 .dl.link .t{color:var(--ocean)}
/* На телефоне ряд цифр переносится (#128): скрытый горизонтальный скролл
   обрезал третью подпись («МАРШРУТОВ С РЕГИСТ…») без признака прокрутки. */
@media (max-width:480px){
  .v7 .dataline{flex-wrap:wrap;overflow:visible;row-gap:16px}
  .v7 .dl{flex:1 1 40%;border-right:0;margin-right:0;padding-right:12px}
  .v7 .dl .t{white-space:normal}
}
/* лид */
.v7 .lead{border:1px solid var(--border);padding:20px 18px}
.v7 .lead h3{font:600 20px/1.22 var(--font-playfair),Georgia,serif;letter-spacing:-.02em}
.v7 .lead h3 em{font-style:normal;font-weight:800;color:var(--accent)}
.v7 .lead p{margin-top:9px;font:400 15px/1.6 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.v7 .lead .chips{margin-top:14px;display:flex;flex-wrap:wrap;gap:7px}
.v7 .lead .chip{display:inline-flex;align-items:center;min-height:44px;font:600 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--text-secondary);border:1px solid var(--border);background:none;padding:0 13px;cursor:pointer;transition:.15s}
.v7 .lead .chip[aria-pressed="true"]{background:var(--text-primary);color:var(--bg-primary);border-color:var(--text-primary)}
.v7 .lead .field2{margin-top:14px;display:flex;flex-direction:column;gap:10px}
.v7 .lead .lfield{display:flex;flex-direction:column;gap:6px;min-width:0}
.v7 .lead .lfield>label{font:600 12px/1.3 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.v7 .lead .lfield>input{border:1px solid var(--border);background:var(--bg-card);padding:14px 13px;font:500 16px/1 var(--font-outfit),system-ui,sans-serif;color:var(--text-primary);outline:none}
.v7 .lead .field{display:flex;border:1px solid var(--border);background:var(--bg-card)}
/* min-width:0 (аудит 24.09, #3/#35): без него поле не ужималось ниже своей
   встроенной ширины, и «Отправить» выезжала за рамку (на 360px — за экран,
   scrollWidth 367). */
.v7 .lead .field input{flex:1;min-width:0;border:0;background:none;padding:14px 13px;font:500 16px/1 var(--font-outfit),system-ui,sans-serif;color:var(--text-primary);outline:none}
.v7 .lead .field input::placeholder,.v7 .lead .lfield>input::placeholder{color:var(--text-muted)}
.v7 .lead .field button{flex:none;min-height:44px;border:0;background:var(--accent);color:var(--on-accent);font:700 12px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;padding:0 16px;cursor:pointer}
.v7 .lead .field button:disabled{opacity:.6}
.v7 .lead .err{margin-top:6px;font:500 13px/1.4 var(--font-outfit),system-ui,sans-serif;color:var(--danger)}
/* Сноски формы — Outfit 12px --text-secondary (было JetBrains Mono 8.5px
   --text-muted, ~2.3:1). Ссылка на политику — --ocean с подчёркиванием:
   общее .v7 a{color:inherit} перебивало её до цвета текста. */
.v7 .lead .fine{margin-top:9px;font:400 12px/1.5 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.v7 .lead .fine a{color:var(--ocean);text-decoration:underline;text-underline-offset:2px}
.v7 .lead .ok{margin-top:14px;padding:12px;border:1px solid color-mix(in srgb,var(--success) 40%,transparent);font:500 12px/1.5 var(--font-outfit),system-ui,sans-serif;color:var(--success);display:none}
.v7 .lead.sent .ok{display:block}
.v7 .lead.sent .field2,.v7 .lead.sent .chips,.v7 .lead.sent .fine,.v7 .lead.sent .err{display:none}
/* хабы */
.v7 .note{margin:40px 0 8px;padding-top:12px;border-top:1px solid var(--border);font:400 9px/1.7 var(--fm);color:var(--text-muted)}
/* навигация */
   padding кнопок: тач-зона заезжала в полосу системного жеста, и вкладка
   конкурировала со свайпом «домой». Держать в одном месте — иначе двойной
   запас: панель отодвигается, и кнопки внутри неё ещё раз. */
/* SOS — красный */
/* Инлайн-панель экстренной помощи (офлайн-стойкая, поверх главной) */
.v7 .emg{position:fixed;inset:0;z-index:100;background:var(--bg-primary);display:flex;flex-direction:column;animation:emgin .18s ease}
@keyframes emgin{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.v7 .emg-top{display:flex;align-items:center;justify-content:space-between;padding:16px 18px calc(14px);border-bottom:1px solid var(--border);padding-top:calc(16px + env(safe-area-inset-top))}
.v7 .emg-top b{font:700 17px/1 var(--font-playfair),Georgia,serif;color:var(--text-primary)}
/* Закрыть экстренную панель — 44px. Это тот экран, где человеку хуже всего
   попадать в мелкое. */
.v7 .emg-x{width:44px;height:44px;display:grid;place-items:center;background:none;border:0;color:var(--text-secondary);cursor:pointer}
.v7 .emg-scroll{flex:1;overflow-y:auto;padding:16px 18px calc(24px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:18px}
.v7 .emg-lbl{display:flex;align-items:center;gap:6px;font:600 9px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--text-secondary)}
.v7 .emg-coord{display:flex;flex-direction:column;gap:8px}
.v7 .emg-cval{align-self:flex-start;display:inline-flex;align-items:center;gap:10px;font:600 20px/1 var(--fm);color:var(--text-primary);background:none;border:0;padding:0;cursor:pointer;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.v7 .emg-cval span{font:600 8.5px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--ocean)}
.v7 .emg-cwait{font:500 13px/1.3 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.v7 .emg-calls{display:flex;flex-direction:column;gap:9px}
.v7 .emg-call{display:flex;align-items:center;gap:12px;padding:13px 15px;border-radius:14px;border:1px solid var(--border);background:var(--bg-hover);color:var(--text-primary);text-decoration:none}
.v7 .emg-call .emg-ct{display:flex;flex-direction:column;gap:2px}
.v7 .emg-call .emg-ct b{font:600 15px/1 var(--font-outfit),system-ui,sans-serif}
.v7 .emg-call .emg-ct span{font:400 10px/1.2 var(--font-outfit),system-ui,sans-serif;color:var(--text-secondary)}
.v7 .emg-call-primary{background:var(--danger);border-color:transparent;color:#fff;padding:17px 18px}
.v7 .emg-call-primary .emg-ct b{font:800 26px/1 var(--font-playfair),Georgia,serif;letter-spacing:.02em}
.v7 .emg-call-primary .emg-ct span{color:rgba(255,255,255,.85)}
.v7 .emg-sms{display:block;text-align:center;padding:12px;border-radius:12px;border:1px dashed var(--border);color:var(--ocean);font:600 11px/1 var(--font-outfit),system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;text-decoration:none}
.v7 .emg-protos{display:flex;flex-direction:column;gap:8px}
.v7 .emg-proto{border:1px solid var(--border);border-radius:12px;overflow:hidden}
.v7 .emg-phead{width:100%;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;background:var(--bg-hover);border:0;cursor:pointer;text-align:left;font-family:var(--font-outfit),system-ui,sans-serif}
.v7 .emg-pt{display:flex;flex-direction:column;gap:3px}
.v7 .emg-pt b{font:600 13px/1 var(--font-outfit),system-ui,sans-serif;color:var(--text-primary)}
.v7 .emg-pt span{font:400 10px/1.3 var(--font-outfit),system-ui,sans-serif;color:var(--danger)}
.v7 .emg-chev{color:var(--text-secondary);flex:none;transition:transform .2s ease}
.v7 .emg-chev-on{transform:rotate(180deg)}
.v7 .emg-steps{margin:0;padding:6px 16px 14px 30px;display:flex;flex-direction:column;gap:7px;list-style:decimal}
.v7 .emg-steps li{font:400 12px/1.45 var(--font-outfit),system-ui,sans-serif;color:var(--text-primary)}
.v7 .emg-photo{margin:0 14px 14px}
.v7 .emg-photo img{display:block;width:100%;height:auto;border-radius:12px;background:var(--bg-hover)}
.v7 .emg-photo figcaption{margin-top:5px;font:400 10px/1.3 var(--font-outfit),system-ui,sans-serif;color:var(--text-muted)}
.v7 .emg-note{font:400 10.5px/1.4 var(--fm);color:var(--text-muted);text-align:center;margin:2px 0 0}
.v7 .sos:active{transform:scale(.94)}
/* ── ДЕСКТОП (перенос одобренного макета vedar-desktop-home, 02.08). ──────────
   Мобильную вёрстку НЕ трогаем: всё строго внутри брейкпоинтов. Проблема была
   в 480px-полоске посреди пустого экрана на компе (отзыв Ярослава). Лечение:
   широкий каркас + герой во весь размах + сетки используют ширину; а узкие по
   СМЫСЛУ блоки (поиск, планировщик, форма лида, карточка «подходит») держим в
   читаемой ширине по центру, а не растягиваем на 1080px. Визуальную приёмку
   на реальном десктопе делает владелец — из песочницы рендер не виден. */
@media (min-width:1024px){
  .v7{padding-bottom:0}
  .v7 .topbar .in{max-width:1080px;padding-left:32px;padding-right:32px}
  .v7 .wrap{max-width:1080px;padding:0 32px}
  .v7 .hero-in{max-width:1080px;padding:28px 32px 116px}
  .v7 .hero-photo{min-height:78vh;min-height:78dvh}
  .v7 .hero-photo h1{font-size:clamp(56px,5vw,78px);max-width:16ch}
  .v7 .hero-photo .sub{font-size:18px;max-width:52ch}
  .v7 section{margin-top:52px}
  /* Узкие по смыслу блоки — комфортная центрированная ширина, не весь экран */
  .v7 .hero-chips{max-width:760px;margin-left:auto;margin-right:auto}
  .v7 .qtools,.v7 .alerts-now{max-width:640px;margin-left:auto;margin-right:auto}
  .v7 .lead{max-width:680px;margin-left:auto;margin-right:auto}
  .v7 .lead .field2{flex-direction:row;flex-wrap:wrap}
  .v7 .lead .lfield{flex:1;min-width:200px}
  .v7 .lead .lfield:has(>.field){flex:2;min-width:260px}
    /* Сетки используют ширину: стихии в 3 колонки (5 плиток ложатся без дыры —
     последняя span 2), платы показывают по три, цифры по центру */
  .v7 .plate{width:320px}
  .v7 .dataline{justify-content:center;gap:8px}
  .v7 .shead h2{font-size:22px}
}
@media (min-width:1280px){
  .v7 .topbar .in,.v7 .wrap,.v7 .hero-in{max-width:1160px}
}
`;
