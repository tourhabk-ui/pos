'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Siren } from 'lucide-react';
import { isMiniAppPath } from '@/lib/embed/widget-frame';
import { miniAppBridge } from '@/lib/miniapp/bridge';

/**
 * SOS — единственная реализация на всю платформу.
 *
 * Повод: кнопка жила в трёх местах тремя разными кусками разметки — в
 * `BottomNav` (для /map и /ai-assistant), в инлайновом таб-баре главной и
 * отдельной плавающей кнопкой там же. У копий уже разъехалось поведение в
 * офлайне: одна уводила на /emergency, другая открывала инлайн-панель. Пока
 * копий три, четвёртый экран однажды получит кнопку без офлайн-ветки — и
 * узнаем мы об этом от человека, который не смог позвать помощь.
 *
 * Поэтому: одна кнопка, одно поведение, один сторож
 * (`tests/unit/sos-always-reachable.test.ts`).
 *
 * ОФЛАЙН. Обычная навигация на /sos офлайн падает: страница подтягивается
 * RSC-запросом, которого нет. Два честных запасных пути, оба сохранены:
 *   - `onOfflineFallback` — вызвать инлайн-панель прямо на текущем экране.
 *     Самый надёжный: навигации не происходит вовсе. Так делает главная.
 *   - без него — уход на `/emergency`: страница с нулевыми зависимостями,
 *     лежит в precache service worker'а.
 */

type Variant = 'header' | 'tab' | 'field';

interface Props {
  /**
   * `header` — пилюля в шапке (по умолчанию), `tab` — пункт нижней навигации,
   * `field` — крупная плитка в сетке действий полевого режима.
   *
   * `field` заведён вместо того, чтобы полевой экран рисовал свою кнопку:
   * там жил сырой `<a href="tel:112">` — копия без офлайн-ветки, ровно та
   * болезнь, от которой этот компонент и лечит (#887). Вариант дешевле
   * копии: поведение остаётся одно на всю платформу.
   */
  variant?: Variant;
  /**
   * Что делать в офлайне вместо навигации. Если не задано — уходим на
   * `/emergency`. Задавайте там, где на экране есть своя инлайн-панель.
   */
  onOfflineFallback?: () => void;
  /**
   * Свой вид вместо трёх встроенных (24.08: аудит роли туриста нашёл ЕЩЁ
   * семь мест с сырым `<a href="tel:112">` — карточка в сетке парка,
   * баннер геозоны цунами, блок безопасности точки, брифинг для группы,
   * подсказка чата, шторка «Группа» на полевом экране; ни одно не
   * укладывалось в header/tab/field). `className`/`style`/`children`
   * дают месту своё оформление, а href, офлайн-фолбэк и aria-label
   * остаются централизованными — поведение одно, вид какой нужен.
   */
  className?: string;
  style?: React.CSSProperties;
  /** Содержимое кнопки при className — своя иконка/текст вместо Siren+SOS. */
  children?: React.ReactNode;
  /** Видимый текст при className без children (по умолчанию «SOS»). */
  label?: string;
  /**
   * Только для `header`: под кнопкой фото (шапка над героем, `Header overPhoto`
   * до прокрутки). Тогда пилюля — СПЛОШНАЯ `--danger` с белым текстом.
   *
   * Повод (приёмка П6, 24.09): на карточке тура SOS переехала из героя в общую
   * шапку, и сплошная красная кнопка стала красным текстом на 8%-подкраске
   * поверх фото — на светлом небе тура 9 «SOS» терялась. §2: критичные
   * действия (SOS) всегда непрозрачные, максимум тонкая стеклянная кромка.
   * На сплошном фоне шапки прежний тихий вид остаётся — там он читается.
   * Сторож: tests/unit/header-over-photo.test.tsx.
   */
  overPhoto?: boolean;
  /**
   * Только для `header`: светлая кнопка «SOS · 112» для чистой шапки #003580
   * (макет Эскиза v2, карточка тура, слово владельца 12.12): белая, красные
   * только обводка и текст, высота и зона нажатия 44 px, без заливки красным.
   * Поведение то же: ссылка на /sos и офлайн-ветка выше не меняются.
   * Без этого пропа вид кнопки прежний (сплошная `--danger`), на других
   * страницах ничего не сдвигается.
   */
  light?: boolean;
}

/** Светлая «SOS · 112» (макет Эскиза v2): цвета макета, обводка 2 px. */
export const SOS_LIGHT_INK = '#C8102E';
export const SOS_LIGHT_RING = '#E11D2E';

export function EmergencyAction({ variant = 'header', onOfflineFallback, className, style, children, label, overPhoto = false, light = false }: Props) {
  const router = useRouter();

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        e.preventDefault();
        if (onOfflineFallback) onOfflineFallback();
        else router.push('/emergency');
        return;
      }
      // Внутри мини-приложения MAX (узкий вход `/map/compact`) — /sos во
      // внешнем браузере: в WebView мессенджера не подтверждены ни
      // геолокация, ни звонок, ни service worker (docs/CHAT_MINIAPPS_PLAN.md
      // §4, п. 9; слово владельца 27.11 «2 да»). Рядом — строка с 112
      // (EmergencyMiniAppLine ниже). Моста нет или он не открыл ссылку —
      // обычный путь на /sos, а не тишина.
      if (typeof window !== 'undefined' && isMiniAppPath(window.location.pathname)) {
        const bridge = miniAppBridge();
        if (bridge && bridge.openLink(new URL('/sos', window.location.origin).href)) e.preventDefault();
      }
    },
    [router, onOfflineFallback],
  );

  if (className || style || children) {
    return (
      <Link
        href="/sos"
        aria-label={label ? `${label} — экстренный вызов` : 'SOS — экстренная помощь'}
        onClick={handleClick}
        data-emergency-action
        className={className}
        style={style}
      >
        {children ?? (label ?? 'SOS')}
      </Link>
    );
  }

  // Тач-цель не меньше 44px в обоих начертаниях: кнопку ищут пальцем, не глядя,
  // в перчатке и на морозе.
  const base: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '44px',
    minHeight: '44px',
    // Во флекс-шапке кнопку сжимали соседи: min-width 44 держал зону нажатия,
    // а надпись «SOS» резалась (замер 02.09, 360px). Сжатие запрещено — как
    // у иконок шапки главной (#893, flex:none).
    flexShrink: 0,
    color: 'var(--danger)',
    textDecoration: 'none',
    fontWeight: 700,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
  };

  // Светлый вид есть только у кнопки шапки: у плитки и таба проп ничего не меняет.
  const lightHeader = light && variant !== 'field' && variant !== 'tab';

  const builtInStyle: React.CSSProperties =
    variant === 'header'
      ? lightHeader
        ? {
            ...base,
            height: '44px',
            padding: '0 14px',
            borderRadius: '10px',
            fontSize: '14px',
            letterSpacing: '0.02em',
            textTransform: 'none',
            whiteSpace: 'nowrap',
            color: SOS_LIGHT_INK,
            background: '#FFFFFF',
            border: `2px solid ${SOS_LIGHT_RING}`,
          }
        : {
          ...base,
          gap: '6px',
          padding: '0 12px',
          borderRadius: '999px',
          fontSize: '12px',
          ...(overPhoto
            ? {
                color: 'var(--on-danger)',
                background: 'var(--danger)',
                border: '1px solid rgba(255,255,255,0.35)',
              }
            : {
                border: '1px solid color-mix(in srgb, var(--danger) 45%, transparent)',
                background: 'color-mix(in srgb, var(--danger) 8%, transparent)',
              }),
        }
      : variant === 'field'
      ? {
          // Плитка полевой сетки: заметная, непрозрачная, палец в перчатке
          // попадает не глядя. Критичное действие стеклом не делаем.
          ...base,
          gap: '8px',
          minHeight: '60px',
          width: '100%',
          borderRadius: '12px',
          fontSize: '14px',
          color: 'var(--on-danger)',
          background: 'var(--danger)',
          border: '1px solid var(--danger)',
        }
      : {
          ...base,
          flexDirection: 'column',
          gap: '4px',
          fontSize: '8px',
        };

  return (
    <Link
      href="/sos"
      aria-label={lightHeader ? 'SOS · 112 — экстренная помощь' : 'SOS — экстренная помощь'}
      onClick={handleClick}
      data-emergency-action
      style={builtInStyle}
    >
      {lightHeader ? (
        <span>SOS · 112</span>
      ) : (
        <>
          <Siren size={variant === 'header' ? 15 : 18} strokeWidth={2.2} aria-hidden />
          <span>SOS</span>
        </>
      )}
    </Link>
  );
}

/** Подпись к звонку 112 внутри мессенджера (план §4, п. 9). */
export const MINIAPP_SOS_NOTE = 'в мессенджере место может не передаться';

/**
 * Строка с 112 под шапкой мини-приложения — рядом с кнопкой SOS, а не вместо
 * неё (план §4, п. 9). Живёт в этом файле намеренно: ссылка на 112 —
 * действие SOS, и вторая её копия где-то ещё разошлась бы с этой
 * (tests/unit/sos-always-reachable.test.ts). Сплошная, без стекла.
 */
export function EmergencyMiniAppLine() {
  return (
    <p className="flex items-center gap-3 px-4 py-1 text-xs leading-snug text-[var(--text-secondary)] bg-[var(--bg-card)] border-b border-[var(--border)]"
      data-emergency-miniapp-line>
      {/* Цель касания 44 px — своей колонкой: внутри абзаца она раздвигала строки (#4587). */}
      <a href="tel:112" className="inline-flex shrink-0 items-center min-h-[44px] font-bold text-[var(--danger)] underline underline-offset-2">
        Позвонить 112
      </a>
      <span className="first-letter:uppercase">{MINIAPP_SOS_NOTE}. Кнопка SOS откроет страницу помощи в браузере.</span>
    </p>
  );
}

/* ─── Лёгкое мини-приложение туриста (`/m`, набор v2 Эскиза, 06.12) ─────────
 *
 * Здесь же, а не в app/m: звонок на 112 — действие SOS, и его вторая копия
 * где-то ещё разошлась бы с этой (tests/unit/sos-always-reachable.test.ts).
 *
 * Поведение (решение владельца 05.12, светлый набор §5):
 *  - «SOS · 112» в шапке каждого экрана — СРАЗУ `tel:112`; белая, красные
 *    только обводка и текст, ≥ 44 px, на одном месте;
 *  - `tel:` в WebView мессенджера не гарантирован: если через 1,5 с страница
 *    не ушла в фон, под шапкой появляется янтарная строка «наберите 112
 *    вручную» (MiniAppCallFallback); цифра 112 видна на кнопке всегда;
 *  - под шапкой «Звонок не открылся? Мои координаты»: с обычных экранов —
 *    экран SOS приложения (работает без связи), с экрана SOS — /sos во
 *    внешнем браузере через мост (там координаты; MAX и Telegram).
 */

/** Событие «звонок, похоже, не открылся» — общее для всех кнопок 112 на экране. */
const CALL_FALLBACK_EVENT = 'vedar:miniapp-call112-fallback';
/** Через сколько показать подсказку, если страница не ушла в фон. */
export const MINIAPP_CALL_FALLBACK_MS = 1500;

function watchCallFallback(): void {
  if (typeof window === 'undefined') return;
  const t0 = Date.now();
  window.setTimeout(() => {
    if (document.visibilityState === 'visible' && Date.now() - t0 < 3000) {
      window.dispatchEvent(new Event(CALL_FALLBACK_EVENT));
    }
  }, MINIAPP_CALL_FALLBACK_MS);
}

/**
 * Десктопный браузер (в т. ч. web.max.ru во фрейме): переход по `tel:112`
 * сносит iframe на серый экран ошибки (проверено 21.12.2026). На телефоне
 * (iOS / Android) остаётся прямой звонок 112.
 */
export function isDesktopMiniAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (ua.length === 0) return false;
  // iPadOS Safari отдаёт Macintosh UA, а Android-телефоны в «версии для ПК» и Android-планшеты —
  // Linux x86_64 без Android/Mobile; и те и другие с мультитачем. Windows-ноутбуки с тачскрином
  // остаются десктопом: у них основной указатель — мышь (pointer: fine).
  const touch = typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
  if (touch && /Macintosh/i.test(ua)) return false;
  if (touch && /Linux|X11|CrOS/i.test(ua) && !/Windows/i.test(ua)) {
    const finePointer = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(pointer: fine)').matches;
    if (!finePointer) return false;
  }
  return !/Android|iPhone|iPad|iPod|Mobile|iOS|jsdom/i.test(ua);
}

/** «SOS · 112» шапки мини-приложения: на телефоне — сразу звонок, в десктопном web-MAX — экран /m/sos без падения фрейма. */
export function MiniAppSosButton() {
  const router = useRouter();
  const handleClick = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isDesktopMiniAppBrowser()) {
      e.preventDefault();
      router.push('/m/sos');
      return;
    }
    watchCallFallback();
  }, [router]);
  return (
    <a
      href="tel:112"
      aria-label="SOS · 112 — позвонить 112"
      onClick={handleClick}
      data-emergency-action
      data-miniapp-sos
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        minWidth: '44px',
        minHeight: '44px',
        flexShrink: 0,
        padding: '0 12px',
        borderRadius: '8px',
        // Белая в обеих темах: на синей шапке иначе не читается (светлый набор §3).
        background: 'var(--vm-sos-bg, #FFFFFF)',
        border: '2px solid var(--vm-sos, var(--danger))',
        color: 'var(--vm-sos, var(--danger))',
        fontWeight: 700,
        fontSize: '17px',
        whiteSpace: 'nowrap',
        textDecoration: 'none',
      }}
    >
      <Siren size={20} strokeWidth={2.2} aria-hidden />
      <span>SOS · 112</span>
    </a>
  );
}

/**
 * Крупная «Позвонить 112» (экраны 05b, 07, 08). Сплошная красная — только у
 * неё: это и есть звонок SOS (правило красного, светлый набор §4).
 */
export function MiniAppCall112({ compact = false }: { compact?: boolean }) {
  const handleClick = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isDesktopMiniAppBrowser()) {
      e.preventDefault();
      window.dispatchEvent(new Event(CALL_FALLBACK_EVENT));
      return;
    }
    watchCallFallback();
  }, []);
  return (
    <a
      href="tel:112"
      aria-label="Позвонить 112 — работает без интернета и SIM"
      onClick={handleClick}
      data-emergency-action
      data-miniapp-call112
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '2px',
        minWidth: '44px',
        minHeight: compact ? '64px' : '96px',
        borderRadius: '8px',
        background: 'var(--vm-sos, var(--danger))',
        color: 'var(--vm-on-sos, var(--on-danger))',
        margin: '0 0 12px',
        textAlign: 'center',
        textDecoration: 'none',
      }}
    >
      <b style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: compact ? '24px' : '30px', lineHeight: 1.1 }}>
        <Siren size={compact ? 26 : 30} strokeWidth={2.2} aria-hidden />
        Позвонить 112
      </b>
      <span style={{ fontSize: '15px', fontWeight: 500 }}>работает без интернета и SIM</span>
    </a>
  );
}

/** Янтарная строка «наберите 112 вручную» — появляется, если звонок не открылся. */
export function MiniAppCallFallback() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const on = () => setShown(true);
    window.addEventListener(CALL_FALLBACK_EVENT, on);
    return () => window.removeEventListener(CALL_FALLBACK_EVENT, on);
  }, []);
  if (!shown) return null;
  return (
    <p role="status" data-miniapp-call-fallback className="vm-cf">
      Наберите <b>112</b> на телефоне вручную: интернет и SIM не нужны.
    </p>
  );
}

/**
 * «Звонок не открылся? Мои координаты» под шапкой каждого экрана. С экрана
 * SOS — /sos во внешнем браузере (мост MAX или Telegram); моста нет или он не
 * открыл ссылку — обычный переход на /sos, а не тишина.
 */
export function MiniAppCoordsLine({ onSosScreen = false }: { onSosScreen?: boolean }) {
  const openOutside = useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    const bridge = miniAppBridge();
    if (bridge && bridge.openLink(new URL('/sos', window.location.origin).href)) e.preventDefault();
  }, []);
  return (
    <p className="vm-co" data-miniapp-coords>
      {onSosScreen ? (
        <a href="/sos" onClick={openOutside}>Звонок не открылся? Мои координаты ↗</a>
      ) : (
        <Link href="/m/sos">Звонок не открылся? Мои координаты</Link>
      )}
    </p>
  );
}

export default EmergencyAction;
