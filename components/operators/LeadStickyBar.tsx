'use client';

/**
 * Нижняя панель заявки на странице компании (часть 2 шаблона лендинга,
 * задание Фло 05.12). Появляется, когда главная кнопка первого экрана ушла с
 * экрана, и прячется, когда на экране сама форма: двух кнопок одной заявки
 * рядом не бывает.
 *
 * Фон сплошной (`--bg-card`), без стекла и размытия. Над нижним меню, если оно
 * есть на странице (`--bottom-nav-h`). Кнопка SOS живёт в шапке — панель
 * снизу её не закрывает.
 *
 * Пока браузер не сказал, где кнопка (нет IntersectionObserver — старый
 * встроенный браузер), панели нет: кнопка первого экрана и форма на месте.
 */
import { useEffect, useState } from 'react';
import { Send } from 'lucide-react';

interface Props {
  /** id главной кнопки первого экрана. */
  heroButtonId: string;
  /** id секции формы заявки (куда ведёт кнопка). */
  formId: string;
  /** Оговорка под кнопкой: «Заявка — не бронь · оплата напрямую гиду». */
  note: string;
}

export function LeadStickyBar({ heroButtonId, formId, note }: Props) {
  const [heroVisible, setHeroVisible] = useState(true);
  const [formVisible, setFormVisible] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const hero = document.getElementById(heroButtonId);
    const form = document.getElementById(formId);
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === hero) setHeroVisible(e.isIntersecting);
        if (e.target === form) setFormVisible(e.isIntersecting);
      }
    });
    if (hero) observer.observe(hero);
    if (form) observer.observe(form);
    return () => observer.disconnect();
  }, [heroButtonId, formId]);

  if (heroVisible || formVisible) return null;
  return (
    <div
      role="region"
      aria-label="Заявка"
      className="fixed inset-x-0 z-30 bg-[var(--bg-card)] border-t border-[var(--border)] px-4 py-3"
      style={{ bottom: 'var(--bottom-nav-h, 0px)' }}
    >
      <div className="max-w-6xl mx-auto flex items-center gap-3">
        <p className="text-xs text-[var(--text-secondary)] flex-1">{note}</p>
        <a href={`#${formId}`} className="ds-btn ds-btn-primary inline-flex items-center gap-2" style={{ minHeight: 44 }}>
          <Send className="w-4 h-4" /> Оставить заявку
        </a>
      </div>
    </div>
  );
}
