'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Sun, Moon, UserCircle, Search, SlidersHorizontal, LogIn, Menu } from 'lucide-react';
import EmergencyAction from '@/components/shared/EmergencyAction';
import { useScrollY } from '@/hooks/useScrollY';
import { useTheme } from '@/contexts/ThemeContext';
import { GeoToggle } from '@/components/geo/GeoToggle';
import Logo from '@/components/shared/Logo';
import { sessionState } from '@/lib/auth/session-state';
import { htmlLangForPath } from '@/lib/i18n/root-lang';

const FO = "var(--font-outfit,'Outfit',system-ui,sans-serif)";
const FILTER_DRAWER_ROUTES = new Set(['/catalog', '/places', '/routes', '/fish', '/accommodations']);

// 44px — минимальная тач-цель DS (§10 vedar-design); 32 px в шапке были
// ниже правила и промахивались пальцем в перчатке (#1780).
const iconBtnBase: React.CSSProperties = {
  width: '44px',
  height: '44px',
  borderRadius: '50%',
  border: 'none',
  background: 'transparent',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  textDecoration: 'none',
  transition: 'color 0.2s, background 0.2s',
  flexShrink: 0,
};

interface HeaderProps {
  /**
   * Под непрокрученной шапкой лежит фото (герой во всю ширину от самого
   * верха страницы). Только тогда иконки и ссылки белые, а под ними —
   * затемняющий градиент.
   *
   * До 24.09 белыми они были ВСЕГДА до прокрутки, независимо от того, что
   * под шапкой: на кремовом фоне светлой темы поиск, тема, вход и «Ещё»
   * давали контраст 1.48:1 (аудит П1, #102/#104/#118). По умолчанию шапка
   * теперь красится токенами; белый — объявление страницы, что под ней фото.
   * Сторож: tests/unit/header-over-photo.test.tsx.
   */
  overPhoto?: boolean;
  /**
   * Шапка 50 px вместо 64 на телефоне (≤767 px) — только для страниц, которые
   * об этом просят (сейчас /weather, слово владельца 05.12). На остальных
   * страницах и на ≥768 px шапка прежняя. Правило — `.wx-header-compact` в
   * globals.css; кнопки остаются 44 px, SOS не меняется.
   */
  compact?: boolean;
  /**
   * Чистая шапка карточки тура (макет Эскиза v2, слово владельца 12.12): плоская
   * полоса `--header-bg` 52 px, слово «Ведар» рядом со знаком и
   * светлая «SOS · 112» (белая, красная обводка, 44 px) на том же месте, что и
   * везде. На телефоне остаются поиск, SOS и «Ещё»: тема, гео и вход живут в
   * «Ещё» (/menu) и на ≥768 px возвращаются в шапку. Без пропа шапка прежняя.
   */
  flat?: boolean;
}


/**
 * Центральная навигация — семь пунктов, а не десять (решение владельца
 * 25.09: «да, сократи меню»). Первым — «Туры»: это то, что платформа
 * продаёт. Подборки, Жильё, «Приложения в дорогу» и Операторы ушли в «Ещё» (/menu,
 * реестр lib/navigation/platform-links) — там они и так были.
 */
export const HEADER_NAV = [
  { href: '/catalog',     label: 'Туры' },
  { href: '/hub/fishing', label: 'Рыбалка' },
  { href: '/routes',      label: 'Маршруты' },
  { href: '/places',      label: 'Места' },
  { href: '/map',         label: 'Карта' },
  { href: '/safety',      label: 'Безопасность' },
  // Кузьмич — в шапке с 21.11 (тест планировщика в чате: вход в чат искали
  // через главную). Седьмой пункт — исключение из «шести», последним, чтобы
  // не сдвигать остальные.
  { href: '/kuzmich',     label: 'Кузьмич' },
] as const;

/**
 * Какой пункт центральной навигации — текущий адрес (12.11): «Туры» горит и
 * на карточке тура, «Места» — на карточке места. -1 — адрес не из меню.
 */
export function headerNavIndex(pathname: string | null | undefined): number {
  if (!pathname) return -1;
  return HEADER_NAV.findIndex((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
}

/**
 * Полоска под пунктом навигации. Своя дорожка у самой навигации остаётся
 * (сторож header-actions-reachable): полоска лежит внутри <nav> высотой 2px
 * и не ловит нажатий, накрыть кнопки она не может.
 */
function NavUnderline({ bar, index, color }: { bar: { left: number; width: number; ready: boolean }; index: number; color: string }) {
  return (
    <span
      aria-hidden
      data-nav-bar={index}
      className={bar.ready ? 'transition-[left,width] duration-300 ease-out motion-reduce:transition-none' : undefined}
      style={{
        position: 'absolute',
        bottom: '0px',
        left: `${bar.left}px`,
        width: `${bar.width}px`,
        height: '2px',
        borderRadius: '1px',
        background: color,
        pointerEvents: 'none',
      }}
    />
  );
}

/**
 * Слово рядом со знаком. Голое «Ведар» / vedarai в поиске сталкивается с
 * чужими сущностями, поэтому бренд — «Ведар Камчатка» (EN Vedar Kamchatka,
 * ZH Vedar 堪察加). Язык — по первому сегменту пути, как у <html lang>.
 */
export function headerBrand(pathname: string | null | undefined): { first: string; second: string; aria: string } {
  const lang = htmlLangForPath(pathname);
  if (lang === 'en') return { first: 'Vedar', second: 'Kamchatka', aria: 'Vedar Kamchatka' };
  if (lang === 'zh-CN') return { first: 'Vedar', second: '堪察加', aria: 'Vedar 堪察加' };
  return { first: 'Ведар', second: 'Камчатка', aria: 'Ведар Камчатка' };
}

export function Header({ overPhoto = false, compact = false, flat = false }: HeaderProps = {}) {
  const scrollY = useScrollY();
  const pathname = usePathname();
  const brand = headerBrand(pathname);

  /**
   * Полоска под пунктом навигации (12.11, десктопная пара плашки нижнего
   * меню): одна на всю навигацию, переезжает к нажатому пункту сразу, не
   * дожидаясь загрузки страницы, и встаёт под пункт текущего адреса.
   * Пункты разной ширины, поэтому место берётся замером, а не долей.
   * Первое появление — без перехода; при «уменьшить движение» — без перехода.
   */
  const activeNav = headerNavIndex(pathname);
  const [pickedNav, setPickedNav] = React.useState<{ on: string | null; index: number } | null>(null);
  const navUnder = pickedNav && pickedNav.on === pathname ? pickedNav.index : activeNav;
  const navLinks = React.useRef<(HTMLAnchorElement | null)[]>([]);
  const [navBar, setNavBar] = React.useState<{ left: number; width: number; ready: boolean } | null>(null);
  React.useLayoutEffect(() => {
    const measure = () => {
      const el = navUnder >= 0 ? navLinks.current[navUnder] : null;
      // Навигация скрыта ниже xl: ширина 0 — полоски нет.
      if (!el || el.offsetWidth === 0) { setNavBar(null); return; }
      setNavBar((prev) => ({ left: el.offsetLeft + 10, width: el.offsetWidth - 20, ready: prev !== null }));
    };
    measure();
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(measure).catch(() => { /* шрифт не загрузился — замер прежний */ });
    return () => window.removeEventListener('resize', measure);
  }, [navUnder]);
  /**
   * Вошёл ли смотрящий. `null` — ещё не спросили или сеть не ответила: это
   * отдельное состояние, а не «гость». Спрашивается один раз за монтирование,
   * ответ дешёвый и не кэшируется прокси (роут force-dynamic).
   */
  const [authed, setAuthed] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    let alive = true;
    // /api/auth/state, а не /api/auth/me: у гостя «me» отвечает 401 и красит
    // консоль на каждом экране (#1780); «state» отдаёт 200 с флагом. Один
    // запрос на экран — его же ждут AuthContext и блоки страницы
    // (lib/auth/session-state). null — связи нет, состояние «не знаю».
    sessionState().then((v) => { if (alive && v !== null) setAuthed(v); });
    return () => { alive = false; };
  }, []);
  const scrolled = scrollY > 60;
  const { isDark, toggleTheme } = useTheme();
  const onPhoto = overPhoto && !scrolled && !flat;
  // Плоская шапка скрывает на телефоне часть иконок (display:none на обёртке
  // `contents`): в разметке они остаются, а на ≥768 px возвращаются. Без
  // `flat` обёртки нет вовсе — разметка прежней шапки не меняется.
  // Функция, а не компонент: компонент, объявленный в теле, пересоздавался бы
  // на каждый показ и сбрасывал состояние вложенных кнопок.
  const flatHide = (node: React.ReactNode): React.ReactNode =>
    <span className="hidden md:contents">{node}</span>;
  const iconColor = onPhoto ? 'rgba(255,255,255,0.85)' : 'var(--on-header)';
  const iconBtn: React.CSSProperties = {
    ...iconBtnBase,
    color: iconColor,
  };

  return (
    <header
      className={`site-header-grid${compact ? ' wx-header-compact' : ''}`}
      data-header-compact={compact ? '' : undefined}
      data-header-flat={flat ? '' : undefined}
      style={{
        position: 'fixed',
        // Под полосой «Офлайн» / «сохранённая копия», а не под нею спрятана:
        // полоса закрывала верх кнопки SOS (28.12). Высоту пишет OfflineBanner.
        top: 'var(--offline-bar-shift, 0px)',
        left: 0,
        right: 0,
        zIndex: 50,
        /**
         * Три дорожки, а не flex с absolute-навигацией посередине.
         *
         * До 12.09 центральная навигация стояла `position:absolute; left:50%`
         * ПОВЕРХ ряда кнопок справа. Позиционированный элемент красится выше
         * статического — значит половина ширины навигации, дотянувшаяся до
         * кнопок, забирала их клики себе. Замер (headless-браузер,
         * elementFromPoint по центру каждой кнопки) на ширине окна:
         *
         *   1024px — перехвачены ВСЕ шесть, включая SOS («Операторы»);
         *   1280px — поиск, гео, тема;
         *   1440px — поиск;
         *   1536px и шире — чисто.
         *
         * То есть на всяком ноутбуке кнопка поиска и переключатель темы не
         * работали, а на 1024-1150 не работал и SOS: человек жал красную
         * кнопку и попадал в «Операторы». §7 и §11 требуют обратного — SOS
         * доступен всегда; кнопка, которую перекрывает меню, этого не даёт.
         *
         * Нашлось не глазами: ночной e2e честно кликал по роли и подписи, и
         * Playwright назвал перехватчика поимённо. Прежний разбор (прогон 7)
         * списал это на «селектор взял перекрытый элемент» — селектор был
         * верен, перекрытие настоящее.
         *
         * Grid снимает причину, а не симптом: у навигации своя дорожка, лечь
         * поверх соседней она не может ни при какой ширине и ни при каком
         * числе пунктов. Цена — на узких окнах навигация не «съезжает», а
         * раздвигает дорожки, поэтому ниже xl она скрыта (см. ниже).
         */
        display: 'grid',
        gridTemplateColumns: '1fr auto 1fr',
        alignItems: 'center',
        gap: '8px',
        padding: flat
          ? 'calc(env(safe-area-inset-top, 0px) + 4px) var(--header-gutter) 4px'
          : 'calc(env(safe-area-inset-top, 0px) + 10px) var(--header-gutter) 10px',
        fontFamily: FO,
        transition: 'background 0.3s, box-shadow 0.3s',
        // Градиент — только вместе с белыми иконками поверх фото; без фото
        // он давал мутную серую полосу на кремовом фоне (#104).
        // Палитра букинга (владелец 22.10): вне фото шапка — сплошная
        // --header-bg (тёмно-синяя в светлой теме) с --on-header.
        background: onPhoto
          ? 'linear-gradient(to bottom, rgba(0,0,0,0.28) 0%, transparent 100%)'
          : 'var(--header-bg)',
        boxShadow: scrolled ? '0 1px 0 var(--border)' : 'none',
      }}
    >
      {/* Logo */}
      <Link
        href="/"
        aria-label={brand.aria}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifySelf: 'start',
          gridColumn: 1,
          minWidth: 0,
          maxWidth: '100%',
          // Дорожка уже ряда кнопок: без обрезки второе слово рисуется поверх
          // поиска и SOS. Знак не сжимается, слова обрезаются внутри ссылки.
          overflow: 'hidden',
          // Поверх фото — белый, как иконки: тёмный знак на тёмном небе героя
          // сливался (приёмка П6, 24.09).
          color: onPhoto ? 'rgba(255,255,255,0.9)' : 'var(--on-header)',
          textDecoration: 'none',
        }}
      >
        <Logo size={28} mono className="shrink-0" />
        {/* Два слова столбиком на узкой шапке: второе мельче, строка не
            выталкивает SOS. С md — в одну строку. На узком экране слова
            скрыты, чтобы не теснить SOS (решение владельца 30.09, порог был
            360px). Порог поднят до 440px 10.11: ряд кнопок справа — шесть
            кнопок по 44px и SOS, около 300px, и при 360-430px на слова
            оставалось 0-40px — «Ведар» обрезался до «В…». Теперь на узком
            экране знак целиком, слова — там, где помещаются. */}
        <span
          className="flex min-w-0 flex-col overflow-hidden leading-none md:flex-row md:items-baseline md:gap-1"
          style={{ marginLeft: 8, fontFamily: 'var(--font-playfair)', fontWeight: 600 }}
        >
          <span className="truncate" style={{ fontSize: 16 }}>{brand.first}</span>
          <span className={`truncate text-[11px] md:text-[16px] hidden min-[440px]:inline md:inline`} style={{ fontWeight: 500 }}>{brand.second}</span>
        </span>
      </Link>

      {/*
        Центральная навигация — только там, где она ПОМЕЩАЕТСЯ.

        Десять пунктов (до 25.09) занимали 896-970px (замер: два разных гротеска, живой
        шрифт между ними), ряд кнопок справа — 274px. На дорожках это значит
        минимум ~1180px на всё вместе; ниже навигация не сжимается, а
        выталкивает кнопки за край экрана — SOS уезжал бы вправо за границу
        окна. Поэтому порог xl (1280px), с запасом в сотню пикселей к худшему
        из замеров, а не lg (1024px), при котором она и налезала на кнопки.

        На окнах уже 1280 платформа достижима через «Ещё» (/menu, реестр
        lib/navigation/platform-links) — ровно так же, как на телефоне;
        сторож mobile-two-taps держит, что оттуда любая публичная страница в
        двух касаниях. Меню, закрывающее собой SOS, хуже меню, убранного в
        «Ещё».
      */}
      {/*
        Дорожки заданы явно (gridColumn), а не авторазмещением: скрытая ниже
        xl навигация (display:none) выпадает из сетки, и ряд кнопок уезжал в
        центральную дорожку — на 1024-1279 поиск, SOS и «Ещё» висели
        посередине шапки (аудит П1, #108/#119).
      */}
      <nav style={{
        alignItems: 'center',
        justifySelf: 'center',
        gridColumn: 2,
        gap: '2px',
        position: 'relative',
      }} className="hidden xl:flex">
        {HEADER_NAV.map(item => (
          <Link
            key={item.href}
            href={item.href}
            ref={(el) => { navLinks.current[HEADER_NAV.indexOf(item)] = el; }}
            aria-current={HEADER_NAV.indexOf(item) === activeNav ? 'page' : undefined}
            onClick={(e) => {
              if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              setPickedNav({ on: pathname, index: HEADER_NAV.indexOf(item) });
            }}
            style={{
              padding: '6px 10px',
              borderRadius: '20px',
              fontFamily: FO,
              fontSize: '14px',
              fontWeight: 500,
              color: iconColor,
              textDecoration: 'none',
              transition: 'color 0.2s, background 0.2s',
            }}
            className="hover:bg-white/10"
          >
            {item.label}
          </Link>
        ))}
        {navBar && <NavUnderline bar={navBar} index={navUnder} color={iconColor} />}
      </nav>

      {/* Right side — icon buttons */}
      <div style={{ display: 'flex', alignItems: 'center', justifySelf: 'end', gridColumn: 3, gap: '2px' }}>
        {/*
          «Туры» на md–xl. Таб-бар скрыт с md, а десять пунктов навигации
          показываются только с xl — между ними (iPad, ноутбук 1024-1279) в
          каркасе не было ни одного пути к турам (аудит П1, #101/#119). Одна
          короткая ссылка помещается там, где ряд из десяти — нет. Вне <nav>:
          навигация с её порогом xl остаётся как есть (header-actions-reachable).
        */}
        <Link
          href="/catalog"
          className="hidden md:inline-flex xl:hidden"
          style={{
            alignItems: 'center',
            minHeight: '44px',
            padding: '0 12px',
            borderRadius: '22px',
            fontFamily: FO,
            fontSize: '14px',
            fontWeight: 600,
            gap: '6px',
            // Текст — --text-primary, акцент — отдельной точкой. Акцентом
            // сам текст 14px/600 не проходит AA в светлой теме: #D44A0C на
            // кремовом 3.88:1, на --bg-card 4.39:1 (нужно 4.5). Сторож:
            // tests/unit/header-over-photo.test.tsx.
            color: onPhoto ? 'rgba(255,255,255,0.95)' : 'var(--on-header)',
            textDecoration: 'none',
          }}
        >
          <span
            aria-hidden
            data-accent-dot
            style={{ width: '6px', height: '6px', borderRadius: '9999px', background: 'var(--badge)', flexShrink: 0 }}
          />
          Туры
        </Link>

        {/* Search */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event('open-search'))}
          aria-label="Поиск (Ctrl+K)"
          style={iconBtn}
          className="hover:bg-white/10"
        >
          <Search size={18} />
        </button>

        {/* Фильтры и подбор (решение владельца 21.12) */}
        {FILTER_DRAWER_ROUTES.has(pathname ?? '') ? (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('open-filters'))}
            aria-label="Фильтры и подбор"
            style={iconBtn}
            className="hover:bg-white/10"
          >
            <SlidersHorizontal size={18} />
          </button>
        ) : (
          <Link
            href="/catalog?open_filters=1"
            aria-label="Фильтры и подбор"
            style={iconBtn}
            className="hover:bg-white/10"
          >
            <SlidersHorizontal size={18} />
          </Link>
        )}

        {/* Я на Камчатке */}
        {flatHide(<GeoToggle />)}

        {/* Theme toggle */}
        {flatHide(
          <button
            onClick={toggleTheme}
            aria-label={isDark ? 'Светлая тема' : 'Тёмная тема'}
            style={iconBtn}
            className="hover:bg-white/10"
          >
            {isDark ? <Sun size={18} /> : <Moon size={18} />}
          </button>,
        )}

        {/*
          SOS — фиксированная кнопка шапки на каждом экране (решение владельца
          29.07, §2). До 10.09 шапка её не несла, и на /routes, /catalog,
          /kuzmich и карточке тура SOS не было вовсе (#1775): страницы,
          которым шапка общая, кнопку получали только там, где автор экрана
          вспомнил положить её рядом с заголовком. Одна кнопка — в одной
          шапке; экран со своей копией рядом с заголовком показывал бы две.
        */}
        {/* Сплошная красная: на синей шапке контурная SOS не читается (22.10). */}
        {/*
          Единая светлая «SOS · 112» во всех шапках, как в чистой шапке тура
          --header-bg (белая, красная обводка, 44 px): и в плоской, и в обычной,
          и поверх фото. Белая непрозрачная заливка читается и на синей шапке,
          и на фото — §2 (непрозрачная SOS) соблюдён. Меняется только вид:
          ссылка /sos и офлайн-ветка EmergencyAction прежние.
        */}
        <EmergencyAction light />

        {/*
          Вход. Значок аккаунта стоял здесь ВСЕГДА — и у вошедшего, и у
          гостя. Сайт из-за этого выглядел залогиненным для всех, и человек
          узнавал правду только упёршись в отказ на действии: владелец 21.08
          на Диких озерках получил «Не авторизован» при отправке фото, будучи
          уверенным, что он в аккаунте, — и был прав в своей уверенности,
          потому что подтверждала её наша же шапка.

          Три исхода, а не два: пока ответ о входе не пришёл, значок остаётся
          прежним и ничего не обещает — путь /profile сам уводит на вход, если
          он нужен. Врать в одну сторону («вы гость») ничем не лучше, чем в
          другую.
        */}
        {flatHide(
          <Link
            href={authed === false ? '/auth/login' : '/profile'}
            aria-label={authed === false ? 'Войти' : 'Личный кабинет'}
            style={iconBtn}
            className="hover:bg-white/10"
          >
            {authed === false ? <LogIn size={18} /> : <UserCircle size={18} />}
          </Link>,
        )}

        {/*
          «Ещё» — вся платформа одним касанием (владелец, 02.09). До этого на
          телефоне половина разделов была достижима только через футер, а он
          вмонтирован не на каждой странице. Список — общий реестр
          lib/navigation/platform-links; сторож mobile-two-taps держит, что
          каждая публичная страница из sitemap в двух касаниях отсюда.
        */}
        <Link
          href="/menu"
          aria-label="Ещё — все разделы"
          style={iconBtn}
          className="hover:bg-white/10"
        >
          <Menu size={18} />
        </Link>
      </div>
    </header>
  );
}
