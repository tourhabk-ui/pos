'use client';

/**
 * Обёртка таблицы статьи. Подсказка «Таблица прокручивается вправо» и
 * затемнение справа показываются только тогда, когда таблица действительно
 * шире контейнера (замечание Эскиза к таблице температур /articles/zima).
 * До измерения на клиенте подсказка скрыта атрибутом hidden, но остаётся в
 * разметке.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';

const FADE = '[mask-image:linear-gradient(to_right,black_calc(100%-1.25rem),transparent)] sm:[mask-image:none]';

export function ArticleTableScroll({ children, fit = false }: { children: ReactNode; fit?: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setOverflows(el.scrollWidth - el.clientWidth > 1);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return (
    <div className="relative" data-table-scroll="" data-table-overflow={overflows ? 'yes' : 'no'}>
      <p className="sm:hidden text-xs mb-1" hidden={!overflows} style={{ color: 'var(--text-muted)' }}>Таблица прокручивается вправо</p>
      <div ref={scrollRef} className={`overflow-x-auto${overflows ? ' ' + FADE : ''}`}>
        <table className={`${fit ? 'article-table-fit ' : ''}w-max min-w-full text-sm border-collapse`}>
          {children}
        </table>
      </div>
    </div>
  );
}
