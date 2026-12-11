'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Map, Compass, Navigation, Ticket, type LucideIcon } from 'lucide-react';
import { HomeVolcanoesIcon } from '@/components/shared/HomeVolcanoesIcon';

// Единая мобильная навигация (решение владельца 2026-07-18): на /map и
// /ai-assistant была другая навигация, чем на главной — набор пунктов,
// подписи и адреса разъезжались. С 31.07 главная тоже рендерит ЭТОТ компонент
// (свой инлайновый таб-бар удалён редизайном), а собственных переменных темы
// у неё больше нет — все страницы на глобальных токенах. ЛК только в шапке.
//
// СОС отсюда ушёл (решение владельца 2026-07-29, отменяет решение от 18.07):
// теперь это фиксированная кнопка в шапке на каждом экране —
// `components/shared/EmergencyAction.tsx`, единственная реализация на всю
// платформу. Не возвращать пункт сюда: две кнопки одного действия расходятся
// поведением, что с этой и уже случилось (одна копия уводила на /emergency,
// другая открывала инлайн-панель).
const FO = "var(--font-outfit,'Outfit',sans-serif)";

interface NavItem {
  /** lucide или своя иконка по той же сетке (size/strokeWidth). */
  icon: LucideIcon | typeof HomeVolcanoesIcon;
  label: string;
  href: string;
  /** Пути, на которых пункт подсвечен (дубль /ai-assistant ↔ /kuzmich — Этап 9) */
  activeOn: string[];
}

// Пять пунктов, Кузьмич строго ПО ЦЕНТРУ (решение владельца 01.08 — как в
// north-star макете). Четвёртый — «Туры» (/catalog, витрина operator_tours):
// раньше был «Поездки», но на телефоне коммерция оказалась спрятана — вход в
// туры вернули в таб-бар (решение владельца). Поездки туриста доступны из ЛК
// в шапке. Профиль и СОС пятыми быть НЕ могут: ЛК только в шапке (§2), СОС
// только в шапке (#887).
const ITEMS: NavItem[] = [
  // Дом — Корякский, домашний вулкан Петропавловска (владелец 04.10).
  { icon: HomeVolcanoesIcon, label: 'Дом',         href: '/',                    activeOn: ['/'] },
  { icon: Map,        label: 'Карта',       href: '/map',                 activeOn: ['/map'] },
  { icon: Compass,    label: 'Кузьмич',     href: '/kuzmich',             activeOn: ['/kuzmich', '/ai-assistant'] },
  { icon: Ticket,     label: 'Туры',        href: '/catalog',             activeOn: ['/catalog'] },
  { icon: Navigation, label: 'На маршруте', href: '/planning?mode=trail', activeOn: ['/planning'] },
];

interface BottomNavProps {
  activePath: string;
  onNavClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * Высота бара — CSS-переменная `--bottom-nav-h` на <html>.
 *
 * Плавающие элементы над баром ставились по своим отступам и не знали,
 * есть ли под ними бар: на /menu плавающая кнопка легла под пункт
 * «На маршруте», и нажать её было нельзя (аудит П1, #107).
 * Бар сам говорит, сколько места занимает; где его нет или он скрыт (md+),
 * переменная — 0px.
 */
export const BOTTOM_NAV_HEIGHT_VAR = '--bottom-nav-h';

/**
 * Цели таб-бара БЕЗ скелета перехода (`loading.tsx`). Пока такая страница
 * готовится на сервере, App Router держит старый экран, поэтому отклик на
 * нажатие даёт сам бар: пункт подсвечивается сразу, а сверху экрана идёт
 * тонкая полоса прогресса (Эскиз 07.12). /catalog — решение владельца 07.12
 * (путь А плана Firecrawl): первый HTML со списком туров, без скелета.
 * Сторож: tests/unit/navigation-loading.test.ts.
 */
export const NAV_TARGETS_WITHOUT_SKELETON = ['/catalog'] as const;

/** Полоса ждёт новую страницу не дольше этого — отменённый переход её не вешает. */
export const NAV_PROGRESS_MAX_MS = 30_000;

/** Номер пункта, подсвеченного на этом адресе; -1 — ни одного. */
export function activeNavIndex(activePath: string): number {
  return ITEMS.findIndex((it) => it.activeOn.includes(activePath));
}

/**
 * Цвет полосы: #006CE4 на тёмной шапке (#0D1117) читается, а на синей шапке
 * светлой темы (#003580) даёт 2,34:1 — там полоса белая (Эскиз 07.12).
 * Светлая тема — `data-theme="light"` и тема по умолчанию (без атрибута).
 */
export const NAV_PROGRESS_COLOR_DARK = '#006CE4';
export const NAV_PROGRESS_COLOR_LIGHT = '#FFFFFF';

export const NAV_PROGRESS_CSS = `
.nav-progress > span:first-child { background: ${NAV_PROGRESS_COLOR_LIGHT}; }
:root[data-theme="dark"] .nav-progress > span:first-child,
[data-theme="dark"] .nav-progress > span:first-child { background: ${NAV_PROGRESS_COLOR_DARK}; }
@media (prefers-reduced-motion: no-preference) {
  .nav-progress > span { width: 40%; animation: navProgress 1.1s ease-in-out infinite; }
}
@keyframes navProgress { 0% { transform: translateX(-100%); } 100% { transform: translateX(250%); } }
`;

export default function BottomNav({ activePath, onNavClick }: BottomNavProps) {
  const ref = useRef<HTMLElement>(null);
  // Плашка под подписью — одна на весь бар и переезжает к нажатому пункту
  // сразу по нажатию (12.11, «нижнее меню: плашка переезжает»), не дожидаясь,
  // пока откроется страница. Новая страница рисует бар заново — плашка уже
  // на своём месте. Если переход отменили, плашка остаётся, где была.
  const active = activeNavIndex(activePath);
  // Нажатие помнит адрес, на котором случилось: на новом адресе оно уже
  // ничего не значит, и плашка встаёт по самому адресу.
  const [picked, setPicked] = useState<{ on: string; index: number } | null>(null);
  const plaque = picked && picked.on === activePath ? picked.index : active;
  // Полоса прогресса — только если нажат ДРУГОЙ пункт и у его страницы нет
  // скелета: иначе отклик уже даёт loading.tsx. Новая страница рисует бар
  // заново, и полоса исчезает сама; таймер — на отменённый переход.
  const pickedIndex = picked && picked.on === activePath ? picked.index : -1;
  const pickedHref = pickedIndex >= 0 ? ITEMS[pickedIndex]?.href : undefined;
  const [progressOff, setProgressOff] = useState(false);
  const progress = Boolean(
    pickedHref
    && pickedIndex !== active
    && (NAV_TARGETS_WITHOUT_SKELETON as readonly string[]).includes(pickedHref)
    && !progressOff,
  );
  useEffect(() => {
    if (!progress) return;
    const t = setTimeout(() => setProgressOff(true), NAV_PROGRESS_MAX_MS);
    return () => clearTimeout(t);
  }, [progress]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty(BOTTOM_NAV_HEIGHT_VAR, `${el.offsetHeight}px`);
    publish();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(publish) : null;
    ro?.observe(el);
    window.addEventListener('resize', publish);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', publish);
      root.style.removeProperty(BOTTOM_NAV_HEIGHT_VAR);
    };
  }, []);

  return (
    <nav
      ref={ref}
      className="flex md:hidden"
      aria-label="Основная навигация"
      style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 100,
        alignItems: 'center',
        background: 'color-mix(in srgb, var(--bg-card) 88%, transparent)',
        backdropFilter: 'blur(18px) saturate(1.2)',
        WebkitBackdropFilter: 'blur(18px) saturate(1.2)',
        borderTop: '1px solid var(--border)',
        padding: '0 4px',
      }}
    >
      {progress && typeof document !== 'undefined' && createPortal(
        // 2 px, без текста и без blur (Эскиз 07.12); цвет — в NAV_PROGRESS_CSS. В портал: у бара
        // backdrop-filter, и fixed-потомок внутри него встал бы к низу бара,
        // а не к верху экрана. Неопределённая полоса: движение — только при
        // prefers-reduced-motion: no-preference, иначе статичная полоса.
        <span
          aria-hidden
          data-nav-progress=""
          className="nav-progress md:hidden"
          style={{ position: 'fixed', top: 0, left: 0, right: 0, height: '2px', zIndex: 1000, overflow: 'hidden', pointerEvents: 'none' }}
        >
          <span style={{ display: 'block', height: '100%' }} />
          <style>{NAV_PROGRESS_CSS}</style>
        </span>,
        document.body,
      )}
      {ITEMS.map(({ icon: Icon, label, href, activeOn }, index) => {
        // Пункт страницы без скелета (/catalog) подсвечивается сразу по
        // нажатию, пока идёт полоса (Эскиз 07.12). Остальное — как раньше.
        const isActive = progress ? index === pickedIndex : activeOn.includes(activePath);
        return (
          <Link
            key={href}
            href={href}
            aria-label={label}
            onClick={(e) => {
              onNavClick?.(e);
              if (!e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
                setProgressOff(false);
                setPicked({ on: activePath, index: ITEMS.findIndex((it) => it.href === href) });
              }
            }}
            // Типографика north-star (полевой скриншот 01.08): капс 8px читался
            // мелкой технической подписью. Обычный регистр + активная точка под
            // подписью вместо пилюли-подложки.
            //
            // Неактивный пункт — --text-secondary, не --text-muted, и 12px в одну строку, не
            // 10.5: muted давал 1.84:1 в тёмной теме и 2.97:1 в светлой, и
            // «Туры» — единственный постоянный вход в коммерцию на телефоне —
            // почти не читался (аудит П1, #41/#110/#117). Сторож:
            // tests/unit/kuzmich-contacts.test.tsx.
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '4px',
              padding: '9px 0 calc(8px + env(safe-area-inset-bottom))',
              color: isActive ? 'var(--accent)' : 'var(--text-secondary)',
              textDecoration: 'none',
              fontFamily: FO,
              fontSize: '12px',
              whiteSpace: 'nowrap',
              fontWeight: 600,
              letterSpacing: '0.01em',
              transition: 'color 220ms ease',
            }}
          >
            {href === '/kuzmich' ? (
              /* Кузьмич — медальон-гравюра, приподнятый над панелью (north-star
                 макет 31.07). Марка вместо абстрактного компаса: проводник —
                 лицо платформы, и это его вход. Зона нажатия — весь Link.
                 С 05.09 в медальоне медведь из брендового набора, а не портрет:
                 медведь раньше стоял в строке поиска над таб-баром, и на одном
                 экране Кузьмич встречался дважды (решение владельца 05.09).
                 С 23.10 это и единственный Кузьмич на главной: блок «Проводник
                 Кузьмич» снят (владелец: «есть в нижней панели мишка»). */
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '48px',
                  height: '48px',
                  marginTop: '-18px',
                  borderRadius: '50%',
                  overflow: 'hidden',
                  flex: 'none',
                  background: 'var(--bg-card)',
                  border: isActive ? '2px solid var(--accent)' : '2px solid var(--border)',
                  boxShadow: '0 4px 14px rgba(0,0,0,.18)',
                  transition: 'border-color 280ms ease',
                }}
              >
                <img
                  src="/images/brand/bear-64.webp"
                  srcSet="/images/brand/bear-64.webp 64w, /images/brand/bear-128.webp 128w, /images/brand/bear-192.webp 192w"
                  sizes="48px"
                  width={48}
                  height={48}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </span>
            ) : href === '/planning?mode=trail' ? (
              /* «На маршруте» — фирменная иконка из пака владельца (31.07):
                 пин с пунктирным следом. Активное состояние — полноцветный
                 PNG (коралл пака), неактивное — маска в currentColor ниже. */
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '46px',
                  height: '26px',
                }}
              >
                {isActive ? (
                  <img
                    src="/images/nav/route-48.webp"
                    srcSet="/images/nav/route-48.webp 48w, /images/nav/route-96.webp 96w"
                    sizes="22px"
                    width={22}
                    height={22}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    style={{ width: '22px', height: '22px' }}
                  />
                ) : (
                  /* Неактивное состояние — МАСКА в currentColor, а не фильтр:
                     обесцвеченный коралловый PNG на тёмной теме превращался в
                     невидимое пятно (полевой скриншот 01.08, 17:08). Маска
                     красится в цвет подписи пункта и живёт в обеих темах.
                     Светлый контр-круг пина в маске заливается — для
                     приглушённого силуэта это норма, полноцветная гравюра
                     остаётся в активном состоянии. */
                  <span
                    aria-hidden
                    style={{
                      width: '22px',
                      height: '22px',
                      background: 'currentColor',
                      WebkitMaskImage: 'url(/images/nav/route-96.webp)',
                      maskImage: 'url(/images/nav/route-96.webp)',
                      WebkitMaskSize: 'contain',
                      maskSize: 'contain',
                      WebkitMaskRepeat: 'no-repeat',
                      maskRepeat: 'no-repeat',
                      WebkitMaskPosition: 'center',
                      maskPosition: 'center',
                    }}
                  />
                )}
              </span>
            ) : (
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '46px',
                  height: '26px',
                }}
              >
                <Icon size={20} strokeWidth={isActive ? 2.2 : 1.9} />
              </span>
            )}
            <span>{label}</span>
            {/* Место под плашку: сама плашка одна, ниже, поверх ряда. */}
            <span aria-hidden style={{ width: '4px', height: '4px' }} />
          </Link>
        );
      })}

      {plaque >= 0 && (
        <span
          aria-hidden
          data-nav-plaque={plaque}
          className="transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{
            position: 'absolute',
            left: '4px',
            bottom: 'calc(8px + env(safe-area-inset-bottom))',
            width: `calc((100% - 8px) / ${ITEMS.length})`,
            height: '4px',
            display: 'flex',
            justifyContent: 'center',
            pointerEvents: 'none',
            transform: `translateX(${plaque * 100}%)`,
          }}
        >
          <span style={{ width: '16px', height: '4px', borderRadius: '2px', background: 'var(--accent)' }} />
        </span>
      )}
    </nav>
  );
}
