'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { showSiteFooter } from '@/lib/navigation/site-footer-paths';
import { Footer } from '@/components/layout/Footer';
import type { NewsChannelLink } from '@/lib/seo/news-channel';
import { isForeignSurface } from '@/lib/embed/widget-frame';

/**
 * Общий подвал из корневого layout. Клиентский только ради usePathname —
 * Next рендерит его на сервере, и подвал (ссылки, реквизиты) есть в исходном
 * HTML (Сыщик 21.11).
 *
 * <Footer /> стоит здесь, а не приходит children из layout (30.12). Главная
 * подключает тот же подвал, и сборщик Next записывал его клиентские части
 * (FooterGroupsSync, Link, иконки) за кодом главной: 366 страниц из 370 грузили
 * чанк главной и framer-motion — около 145 КБ. Отсюда подвал едет в коде каркаса.
 */
export function SiteFooter({ newsChannel }: { newsChannel: NewsChannelLink }) {
  const pathname = usePathname();
  const [trailMode, setTrailMode] = useState(false);
  useEffect(() => {
    if (pathname !== '/planning') { setTrailMode(false); return; }
    const check = () => {
      setTrailMode(new URLSearchParams(window.location.search).get('mode') === 'trail');
    };
    check();
    window.addEventListener('popstate', check);
    window.addEventListener('vedar:planning-tab', check);
    return () => {
      window.removeEventListener('popstate', check);
      window.removeEventListener('vedar:planning-tab', check);
    };
  }, [pathname]);
  // Виджет и сайт партнёра — чужая поверхность: меню Ведара там не ставится.
  if (isForeignSurface(pathname)) return null;
  // В режиме полевого навигатора (/planning?mode=trail) подвал сайта под
  // фиксированной картой мешает и провоцирует скролл за пределы 100dvh.
  if (trailMode) return null;
  return showSiteFooter(pathname) ? <Footer newsChannel={newsChannel} /> : null;
}
