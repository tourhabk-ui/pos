'use client';

import { useEffect } from 'react';

const HASH = '#gde-lovit';

/**
 * Раздел «Где ловить на Камчатке?» свёрнут в <details>. По ссылке
 * «Подробнее о местах ловли» и при прямом заходе на /fish#gde-lovit
 * открываем только его; остальные разделы не трогаем (27.12.2026).
 * Текст раздела остаётся в HTML сервера: меняется только атрибут open.
 */
function openTarget(): HTMLElement | null {
  if (window.location.hash !== HASH) return null;
  const section = document.getElementById('gde-lovit');
  const details = section?.querySelector('details');
  if (details && !details.open) details.open = true;
  return section;
}

export function FishOpenGdeLovit() {
  useEffect(() => {
    let frame = 0;
    const openAndAlign = () => {
      const section = openTarget();
      if (!section) return;
      // После раскрытия ещё раз выравниваем раздел с учётом scroll-margin,
      // чтобы заголовок остался ниже шапки.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        section.scrollIntoView({ block: 'start' });
      });
    };
    openAndAlign();
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target.closest('a[href="#gde-lovit"]') : null;
      if (!target) return;
      // Повторный клик при уже стоящем #gde-lovit не даёт hashchange.
      openAndAlign();
    };
    window.addEventListener('hashchange', openAndAlign);
    document.addEventListener('click', onClick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', openAndAlign);
      document.removeEventListener('click', onClick);
    };
  }, []);
  return null;
}
