'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { showSiteFooter } from '@/lib/navigation/site-footer-paths';
import { isForeignSurface } from '@/lib/embed/widget-frame';

/**
 * Общий подвал из корневого layout. Клиентский только ради usePathname —
 * Next рендерит его на сервере, и подвал (ссылки, реквизиты) есть в исходном
 * HTML (Сыщик 21.11). Сам <Footer /> приходит серверным children.
 */
export function SiteFooter({ children }: { children: React.ReactNode }) {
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
  return showSiteFooter(pathname) ? <>{children}</> : null;
}
