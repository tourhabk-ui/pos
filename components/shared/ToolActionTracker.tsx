'use client';

/**
 * Полезные действия, которые видны из любой точки сайта (#4946): звонок и SMS
 * на 112, место в погоде, экран SOS, страница без сети. Остальные шаги шлёт
 * сам экран — карта, навигатор, табло, чат, избранное.
 *
 * Ничего не рисует. Слушатель не отменяет нажатие и ответа маяка не ждёт:
 * звонок идёт своим путём, что бы ни случилось со счётом. В окне виджета и на
 * сайте партнёра молчит: там человек не у Ведара.
 */
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { funnelBeacon } from '@/lib/funnel/beacon';
import { toolClickOf } from '@/lib/funnel/tool-click';
import { markOfflineOpen, takeOfflineOpen } from '@/lib/funnel/offline-open';
import { isForeignSurface } from '@/lib/embed/widget-frame';
import { pageBehindSos } from '@/lib/offline/page-behind-sos';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

const SOS_SCREENS = ['/sos', '/m/sos'];

export default function ToolActionTracker() {
  const pathname = usePathname();
  const foreign = isForeignSurface(pathname);

  useEffect(() => {
    if (foreign) return;
    const onClick = (e: MouseEvent) => {
      try {
        const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
        const hit = link ? toolClickOf(link.getAttribute('href'), window.location.pathname) : null;
        if (hit) funnelBeacon(hit.step, hit.entityId);
      } catch (err) {
        logSwallowedFailure('funnel', 'нажатие полезного действия', err);
      }
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [foreign]);

  useEffect(() => {
    if (foreign) return;
    // Вместо страницы, которой без сети нет, открылся экран SOS — это не польза
    // офлайна и не человек, открывший SOS.
    const instead = pageBehindSos(window.location.hash) !== null;
    if (!navigator.onLine) {
      if (!instead) markOfflineOpen();
      return;
    }
    if (takeOfflineOpen()) funnelBeacon('tool_offline_open');
    if (!instead && SOS_SCREENS.includes(pathname)) funnelBeacon('tool_sos_open');
  }, [pathname, foreign]);

  useEffect(() => {
    if (foreign) return;
    const onOnline = () => { if (takeOfflineOpen()) funnelBeacon('tool_offline_open'); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [foreign]);

  return null;
}
