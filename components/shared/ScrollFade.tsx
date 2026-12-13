'use client';

import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from 'react';

/**
 * Горизонтальная лента с мягким затуханием правого края (Эскиз 13.12: лента
 * фильтров «резала» последнюю кнопку на «Об», а у таблицы клёва на 390 px было
 * не видно, что справа есть ещё месяцы).
 *
 * Затухание — маска самой ленты, а не наложенный слой: она не зависит от цвета
 * фона и темы, не ловит нажатий и ничего не перекрывает. Маска стоит, пока
 * справа есть что докрутить, и снимается на самом краю — последний элемент
 * ленты не остаётся бледным. До замера (первый HTML) край считается
 * «непрочитанным»: затухание есть, потому что на узком экране лента чаще всего
 * шире окна; на широком оно исчезает при монтировании.
 */
const FADE_PX = 36;
const MASK = 'linear-gradient(to right, #000 calc(100% - ' + FADE_PX + 'px), transparent)';

export function ScrollFade({ className = '', style, children, onScroll, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(true);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (ro && ref.current) ro.observe(ref.current);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [measure]);

  return (
    <div
      {...rest}
      ref={ref}
      data-scroll-fade={more ? 'right' : 'end'}
      className={className}
      style={more ? { ...style, WebkitMaskImage: MASK, maskImage: MASK } : style}
      onScroll={(e) => { measure(); onScroll?.(e); }}
    >
      {children}
    </div>
  );
}
