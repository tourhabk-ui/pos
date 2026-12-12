'use client';

import { useEffect } from 'react';

/**
 * Группы подвала — <details> без `open` в серверном HTML: на телефоне (до 767 px
 * включительно) свёрнуты, с 768 px колонки как раньше. Современные браузеры
 * показывают закрытое содержимое CSS-ом (`::details-content`, globals.css).
 * Старым — без этого селектора — этот хук открывает группы с 768 px и закрывает
 * обратно на узком экране. Телефон сам ничего не раскрывает.
 */
const WIDE = '(min-width: 768px)';

export function FooterGroupsSync() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const css = (window as unknown as { CSS?: { supports?: (q: string) => boolean } }).CSS;
    if (css?.supports?.('selector(::details-content)')) return;
    const mq = window.matchMedia(WIDE);
    const apply = () => {
      document.querySelectorAll<HTMLDetailsElement>('footer details[data-footer-group]').forEach((d) => {
        d.open = mq.matches;
      });
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  return null;
}
