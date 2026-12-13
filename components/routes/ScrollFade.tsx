'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

/*
 * Горизонтальная лента с мягким «затуханием» правого края: человек видит,
 * что ленту можно прокрутить (слово владельца 13.12 через Эскиза — фильтры и
 * чипы «Парки» на телефоне обрывались на полуслове без намёка).
 *
 * Градиент — pointer-events-none, поверх контейнера прокрутки, клики и
 * касания проходят насквозь. Когда лента дотянута до конца (или всё
 * помещается), затухание гаснет. Первый серверный HTML рисует его включённым:
 * лишняя тень на секунду безопаснее, чем обрыв без подсказки.
 * `fadeFrom` — цвет фона под лентой (CSS-переменная темы), от него градиент
 * уходит в прозрачность: в обеих темах край сливается с подложкой.
 */
export default function ScrollFade({
  children, wrapperClassName = '', className = '', fadeFrom = 'var(--bg-primary)', role, ariaLabel,
}: {
  children: ReactNode;
  wrapperClassName?: string;
  className?: string;
  fadeFrom?: string;
  role?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(true);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, children]);

  return (
    <div className={'relative ' + wrapperClassName}>
      <div ref={ref} onScroll={measure} role={role} aria-label={ariaLabel} className={className}>
        {children}
      </div>
      <span
        aria-hidden="true"
        data-testid="scroll-fade"
        data-visible={more ? '1' : '0'}
        className={'pointer-events-none absolute inset-y-0 right-0 w-10 transition-opacity duration-150 ' + (more ? 'opacity-100' : 'opacity-0')}
        style={{ background: `linear-gradient(to right, transparent, ${fadeFrom})` }}
      />
    </div>
  );
}
