'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * На сколько пикселей поднять нижнюю липкую панель, чтобы она не лежала на
 * полосе согласия на cookies (Эскиз 13.12, шаг 5: на 390 px панель «Выбрать
 * дату» наезжала на полосу и закрывала кнопки «Разрешить» / «Только
 * необходимое»).
 *
 * Полоса согласия (components/legal/ThirdPartyScripts, `[data-consent-banner]`)
 * на телефоне стоит в потоке страницы, а на sm и шире — фиксированно снизу;
 * где именно она на экране в этот миг, заранее не знает ни CSS, ни панель.
 * Поэтому считаем по факту: если карточка полосы пересекается с местом панели
 * (нижние `barHeight` px окна), панель встаёт НАД ней — вплотную к верхнему
 * краю карточки. Не пересекаются (полоса ещё не доскроллена, закрыта, не
 * показана) — отступ 0, панель на своём месте. Согласие всегда доступно: панель
 * его не закрывает, а пока человек не ответил, панель идёт над полосой.
 *
 * Пересчёт — на прокрутке, изменении окна и появлении или уходе полосы из
 * разметки (она монтируется после чтения localStorage, а уходит по кнопке).
 */
export interface LiftAboveConsentOptions {
  /**
   * Где на самом деле стоит панель.
   *
   * `viewport-bottom` (по умолчанию) — панель прижата к низу окна (`fixed
   * bottom-0`), её место — нижние `offsetHeight` px окна.
   *
   * `element` — панель `sticky` внутри колонки и на компьютере стоит выше низа
   * окна: на /ai-assistant при 1440×900 панель занимает y 743–812, а карточка
   * согласия — y 766–828, и расчёт по нижним 69 px окна (831–900) пересечения
   * не видел (владелец 25.12). Тогда пересечение считается по настоящему
   * прямоугольнику панели, а уже применённый подъём прибавляется обратно,
   * чтобы подъём не «отпускал» панель и не мигал.
   */
  anchor?: 'viewport-bottom' | 'element';
  /** Зазор между низом поднятой панели и верхом карточки согласия, px. */
  gap?: number;
}

export function useLiftAboveConsent(
  barRef: RefObject<HTMLElement | null>,
  enabled = true,
  options?: LiftAboveConsentOptions,
): number {
  const [lift, setLift] = useState(0);
  const anchor = options?.anchor ?? 'viewport-bottom';
  const gap = options?.gap ?? 0;
  // Подъём, который уже стоит в разметке: прямоугольник панели сдвинут на него вверх.
  const appliedLift = useRef(0);
  useLayoutEffect(() => { appliedLift.current = enabled ? lift : 0; }, [lift, enabled]);

  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const banner = document.querySelector<HTMLElement>('[data-consent-banner]');
      const card = (banner?.firstElementChild as HTMLElement | null) ?? banner;
      const barH = barRef.current?.offsetHeight ?? 0;
      if (!card || barH === 0) { setLift(0); return; }
      const r = card.getBoundingClientRect();
      const vh = window.innerHeight;
      if (r.height === 0 || r.bottom <= 0 || r.top >= vh) { setLift(0); return; }
      if (anchor === 'element') {
        const bar = barRef.current!.getBoundingClientRect();
        if (bar.height === 0) { setLift(0); return; }
        // Место панели без подъёма: текущий прямоугольник плюс уже применённый подъём.
        const applied = appliedLift.current;
        const restTop = bar.top + applied;
        const restBottom = bar.bottom + applied;
        const overlaps = r.bottom > restTop && r.top < restBottom
          && r.right > bar.left && r.left < bar.right;
        setLift(overlaps ? Math.max(0, Math.round(restBottom - r.top + gap)) : 0);
        return;
      }
      // Место панели без подъёма — нижние barH px окна.
      const overlaps = r.bottom > vh - barH && r.top < vh;
      setLift(overlaps ? Math.max(0, Math.round(vh - r.top)) : 0);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(measure); };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
    mo?.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      mo?.disconnect();
    };
  }, [barRef, enabled, anchor, gap]);

  // Панель спрятана — отступ не нужен (лежит она ниже края окна, а не над полосой).
  return enabled ? lift : 0;
}
