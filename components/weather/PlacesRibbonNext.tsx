'use client';

import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';

/**
 * Стрелка ленты мест на телефоне: листает ленту на одну карточку. Лента сама
 * прокручивается пальцем и без скриптов; стрелка — только помощь, поэтому до
 * подключения скрипта её нет (мёртвой кнопки в HTML не остаётся) и у конца
 * ленты она пропадает. Размер 44×44, подпись для читалок.
 */
export function PlacesRibbonNext({ targetId }: { targetId: string }) {
  const [state, setState] = useState<'hidden' | 'more'>('hidden');

  useEffect(() => {
    const el = document.getElementById(targetId);
    if (!el) return;
    const sync = () => setState(el.scrollLeft + el.clientWidth < el.scrollWidth - 8 ? 'more' : 'hidden');
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => {
      el.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, [targetId]);

  if (state === 'hidden') return null;
  return (
    <button
      type="button"
      className="wx6-rib-next"
      aria-label="Показать следующие места"
      onClick={() => {
        const el = document.getElementById(targetId);
        if (!el) return;
        const card = el.querySelector('a');
        const step = (card ? card.getBoundingClientRect().width : 120) + 5;
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollBy({ left: step, behavior: calm ? 'auto' : 'smooth' });
      }}
    >
      <ChevronRight size={22} aria-hidden />
    </button>
  );
}
