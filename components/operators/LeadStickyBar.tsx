'use client';

/**
 * Нижняя панель заявки на странице компании (часть 2 шаблона лендинга,
 * задание Фло 05.12). Появляется, когда главная кнопка первого экрана ушла с
 * экрана ВВЕРХ — человек пролистал мимо неё. Пока кнопка ниже края экрана
 * (на телефоне первый экран выше 844 px), панели нет: иначе две одинаковые
 * кнопки встретились бы при первой же прокрутке. Прячется и тогда, когда на
 * экране сама форма или подвал сайта (в подвале — своя ссылка SOS и
 * реквизиты, панель их не закрывает).
 *
 * Фон сплошной (`--bg-card`), без стекла и размытия. Над нижним меню, если оно
 * есть на странице (`--bottom-nav-h`), и над полосой жестов iPhone
 * (`safe-area-inset-bottom`, как у панели карточки тура). Кнопка SOS в шапке
 * выше панели по слою (z-50 против z-30).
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
  const [heroPassed, setHeroPassed] = useState(false);
  const [formVisible, setFormVisible] = useState(false);
  const [footerVisible, setFooterVisible] = useState(false);
  // Вернулся наверх страницы — панели нет (редизайн 14.12): наверху главная
  // кнопка рядом, даже если сама она ниже края экрана.
  const [atTop, setAtTop] = useState(true);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const hero = document.getElementById(heroButtonId);
    const form = document.getElementById(formId);
    const footer = document.querySelector('footer');
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === hero) {
          // Ушла вверх: не на экране, и её низ выше верха экрана. Ниже края
          // экрана — ещё не пролистана.
          const top = e.rootBounds?.top ?? 0;
          setHeroPassed(!e.isIntersecting && e.boundingClientRect.bottom <= top);
        }
        if (e.target === form) setFormVisible(e.isIntersecting);
        if (e.target === footer) setFooterVisible(e.isIntersecting);
      }
    });
    if (hero) observer.observe(hero);
    if (form) observer.observe(form);
    if (footer) observer.observe(footer);
    const onScroll = () => setAtTop(window.scrollY <= 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [heroButtonId, formId]);

  if (!heroPassed || formVisible || footerVisible || atTop) return null;
  return (
    <div
      role="region"
      aria-label="Заявка"
      className="fixed inset-x-0 z-30 bg-[var(--bg-card)] border-t border-[var(--border)] px-4 pt-3"
      style={{ bottom: 'var(--bottom-nav-h, 0px)', paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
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
