'use client';

/**
 * Липкие вкладки разделов карточки места (PR 3, телефон).
 *
 * Живут ВНУТРИ липкой шапки действий (PlaceActionBar): отдельного липкого слоя
 * со своей константой высоты нет — вкладки висят прямо под строкой «Маршрут»
 * (position: absolute; top: 100% от неё), и высота шапки ни на что не
 * влияет. Когда они появляются, страница не прыгает.
 *
 * Появляются, когда вводный абзац ушёл под шапку: на первом экране остаются
 * название, «Маршрут» и описание (решение владельца 02.12).
 *
 * Фон — сплошной токен `--bg-card`, без прозрачности, blur и стекла.
 * На широком экране (lg) вкладок нет: там раздел «как добраться» — отдельный
 * липкий столбец.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { PLACE_TABS_MARKER, type PlaceSectionTab } from './place-section-tabs';

export default function PlaceSectionTabs({ tabs }: { tabs: PlaceSectionTab[] }) {
  const rootRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  const measure = useCallback(() => {
    const root = rootRef.current;
    const marker = document.getElementById(PLACE_TABS_MARKER);
    const bar = root?.parentElement;
    if (!root || !marker || !bar) return;
    const barBottom = bar.getBoundingClientRect().bottom;
    const visible = marker.getBoundingClientRect().top <= barBottom;
    setShown(visible);
    if (!visible) { setActive(null); return; }
    // Раздел считается текущим, когда его верх дошёл до нижнего края вкладок.
    const line = barBottom + root.getBoundingClientRect().height + 8;
    let current: string | null = null;
    for (const t of tabs) {
      const el = document.getElementById(t.id);
      if (el && el.getBoundingClientRect().top <= line) current = t.id;
    }
    setActive(current);
  }, [tabs]);

  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; measure(); });
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [measure]);

  // Прыжок по якорю с первого экрана (ссылка «подробнее») открывает вкладки
  // уже после замера: высота скрытых вкладок была нулём. Меряем ещё раз.
  useEffect(() => {
    if (shown) measure();
  }, [shown, measure]);

  // Текущая вкладка видна в ленте: двигаем ленту, а не страницу.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !active) return;
    const el = list.querySelector<HTMLElement>(`[data-tab="${active}"]`);
    if (!el) return;
    const left = el.offsetLeft - (list.clientWidth - el.offsetWidth) / 2;
    list.scrollLeft = Math.max(0, left);
  }, [active]);

  return (
    <nav
      ref={rootRef}
      aria-label="Разделы карточки"
      data-place-tabs
      hidden={!shown}
      className="absolute inset-x-0 top-full border-b border-[var(--border)] bg-[var(--bg-card)] lg:hidden"
    >
      <div ref={listRef} className="mx-auto flex max-w-3xl gap-1.5 overflow-x-auto px-4 py-1" style={{ scrollbarWidth: 'none' }}>
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <a
              key={t.id}
              href={`#${t.id}`}
              data-tab={t.id}
              aria-current={on ? 'true' : undefined}
              className={`flex h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold transition-colors ${
                on
                  ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-card)]'
                  : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
              }`}
            >
              {t.label}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
