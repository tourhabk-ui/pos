'use client';

/**
 * OfflineBanner — тонкая полоса вверху экрана, когда пропала сеть. Фидбэк с
 * Халактырского пляжа: в поле важно понимать, что приложение работает из кэша
 * и часть данных не обновляется (а не «висит»).
 *
 * ── Правка 08.09: полоса обещала то, чего не знала ─────────────────────────
 *
 * Прежний текст кончался словами «СОС и карта работают», а шапка уверяла, что
 * компонент «ничего не выдумывает». Между тем он не знает ни того, скачан ли
 * пакет карты, ни того, поднялся ли Service Worker, — а без SW не работает ни
 * офлайн-карта, ни очередь СОС, и полевой экран рядом говорит об этом прямо
 * («карта не сохранится, очередь SOS без связи не сработает»).
 *
 * Замер того же дня: на экране «На маршруте» без сети полоса обещала «карта
 * работает», а под ней стояло «Карта не загрузилась». Два утверждения об
 * одном, в один момент, на одном экране.
 *
 * Теперь полоса говорит ровно о том, что видит: сети нет, данные могут
 * устареть. Когда офлайн-контур ТОЧНО не поднялся (`failed`/`unsupported`),
 * она называет и это — не обещанием наоборот, а предупреждением.
 *
 * ── 28.12: полоса называет время копии ─────────────────────────────────────
 *
 * Без сети теперь открываются и каталог, и сводка, и погода. Копия без даты
 * выдала бы вчерашнее за сегодняшнее, а при живой, но не ответившей сети
 * полосы не было вовсе. Дату знает service worker (lib/offline/page-copy).
 */

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { WifiOff } from 'lucide-react';
import { useSwRegistration } from '@/lib/offline/sw-status';
import { askPageCopy, pageCopyText, type PageCopy } from '@/lib/offline/page-copy';

/** Высота полосы — шапкам, которые вырез экрана не учитывают (кабинеты); без полосы переменной нет. */
const BAR_HEIGHT = '--offline-bar-h';
/** Она же за вычетом выреза — шапке сайта: вырез уже в её отступе. */
const BAR_SHIFT = '--offline-bar-shift';

export function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  const [copy, setCopy] = useState<{ path: string; value: PageCopy } | null>(null);
  const sw = useSwRegistration();
  const pathname = usePathname() ?? '';

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // Копией бывает только документ, с которого открылось окно: переход внутри
  // приложения приносит уже свежий экран. Ответ относится к адресу загрузки.
  useEffect(() => {
    let alive = true;
    const path = window.location.pathname;
    void askPageCopy().then((value) => { if (alive && value) setCopy({ path, value }); });
    return () => { alive = false; };
  }, []);
  // Ушли с адреса — ответ забыт: вернувшись, человек увидит свежий экран.
  useEffect(() => () => setCopy(null), [pathname]);

  const text = pageCopyText(offline, copy && copy.path === pathname ? copy.value : null, pathname);

  // Шапки сайта прибиты к верху экрана — туда же, куда полоса. Высота полосы
  // отдаётся им переменной, иначе она закрывает кнопку SOS.
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement;
    const write = () => {
      root.style.setProperty(BAR_HEIGHT, `${el.offsetHeight}px`);
      root.style.setProperty(BAR_SHIFT, `calc(${el.offsetHeight}px - env(safe-area-inset-top, 0px))`);
    };
    write();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(write);
    observer?.observe(el);
    return () => { observer?.disconnect(); root.style.removeProperty(BAR_HEIGHT); root.style.removeProperty(BAR_SHIFT); };
  }, [text]);

  if (!text) return null;

  // Офлайн-контур точно не поднялся — это важнее общего «данные устареют»:
  // без него не работает ни сохранённая карта, ни очередь СОС.
  const brokenOffline = offline && (sw.state === 'failed' || sw.state === 'unsupported');

  return (
    <div
      ref={bar}
      role="status"
      aria-live="polite"
      style={{
        position: 'sticky',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 120,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px',
        padding: 'calc(4px + env(safe-area-inset-top)) 12px 4px',
        background: 'var(--warning)',
        color: '#1A1714',
        fontSize: '12px',
        fontWeight: 600,
        lineHeight: 1.3,
      }}
    >
      <WifiOff size={14} strokeWidth={2} aria-hidden />
      {brokenOffline
        ? 'Офлайн. Офлайн-режим не поднялся — сохранённая карта и очередь СОС могут не сработать.'
        : text}
    </div>
  );
}

export default OfflineBanner;
