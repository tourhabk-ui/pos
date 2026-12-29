'use client';

/**
 * Фото на весь экран — один просмотрщик на все галереи платформы: карточка
 * тура, страница оператора, лента перевозчика.
 *
 * До 09.10 он жил внутри карточки тура, а галерея страницы оператора рисовала
 * снимки без нажатия вовсе. Владелец открыл с телефона «Галерею» перевозчика —
 * и фото не открывались («галерея не открывается»). Лента перевозчика на
 * /transfers открывала сырой файл в новой вкладке. Второй просмотрщик рядом с
 * первым разошёлся бы поведением, поэтому он один и живёт здесь.
 *
 * Стекло тёмное поверх фото — допустимо по §2 CLAUDE.md. Закрыть — крестик,
 * клавиша Esc или нажатие мимо снимка; листать — стрелки, клавиши и свайп.
 *
 * Карточка места (новая мобильная карточка, PR 1) включает три необязательные
 * возможности — у остальных галерей поведение прежнее:
 * - `counter` — «2 / 3» сверху;
 * - `thumbnails` — ряд миниатюр под снимком вместо точек, подпись над ним;
 * - `closeOnBack` — кнопка «назад» телефона закрывает просмотрщик, а не уводит
 *   со страницы (запись в истории на время просмотра).
 */
import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { useModalDialog } from '@/hooks/use-modal-dialog';
import { photoSrc } from '@/lib/images/variant';
import { isImeKeyEvent } from '@/lib/ui/ime';
import { PHOTO_LIGHTBOX_OPEN_CLASS } from '@/lib/ui/photo-lightbox-open';

/** Сдвиг пальца, после которого свайп листает, а не случайно дрогнул. */
const SWIPE_PX = 50;

export function PhotoLightbox({ images, alt, startIdx, onClose, captions, counter = false, thumbnails, closeOnBack = false, onIndexChange, bottomInset }: {
  images: string[];
  alt: string;
  startIdx: number;
  onClose: () => void;
  /** Подпись под снимком по индексу (например, автор фото); нет — без подписи. */
  captions?: ReadonlyArray<string | null | undefined>;
  /** Счётчик «2 / 3» сверху (только при нескольких снимках). */
  counter?: boolean;
  /** Адреса миниатюр в порядке `images`: ряд под снимком вместо точек. */
  thumbnails?: ReadonlyArray<string>;
  /** «Назад» на телефоне закрывает просмотрщик (запись истории на время просмотра). */
  closeOnBack?: boolean;
  /** Какой кадр на экране — страница под просмотрщиком встаёт на него при закрытии. */
  onIndexChange?: (idx: number) => void;
  /** Отступ снизу под фиксированную панель страницы (SOS): CSS-длина. */
  bottomInset?: string;
}) {
  const [idx, setIdx] = useState(startIdx);
  const touchX = useRef<number | null>(null);
  const many = images.length > 1;
  const prev = () => setIdx((i) => (i - 1 + images.length) % images.length);
  const next = () => setIdx((i) => (i + 1) % images.length);

  // Escape, фокус внутри и обратно на снимок, прокрутка под просмотрщиком
  // стоит (на телефоне свайп иначе листал бы и фото, и страницу) — общим
  // правилом слоёв (hooks/use-modal-dialog): поверх окна заявки Escape
  // закрывает только просмотрщик.
  const rootRef = useRef<HTMLDivElement>(null);
  useModalDialog(rootRef, onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isImeKeyEvent(e)) return;
      if (many && e.key === 'ArrowLeft') setIdx((i) => (i - 1 + images.length) % images.length);
      else if (many && e.key === 'ArrowRight') setIdx((i) => (i + 1) % images.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [images.length, many]);

  const caption = captions?.[idx] ?? null;
  const thumbRow = many && thumbnails && thumbnails.length === images.length ? thumbnails : null;

  const onIndexChangeRef = useRef(onIndexChange);
  useEffect(() => { onIndexChangeRef.current = onIndexChange; });
  useEffect(() => { onIndexChangeRef.current?.(idx); }, [idx]);

  // «Назад» закрывает просмотрщик. Запись истории ставится на следующем такте:
  // в dev React монтирует эффект дважды, и без отсрочки в истории оказались бы
  // две записи, а лишний `back()` закрыл бы окно сам. Закрыли крестиком или
  // Esc — запись снимается, чтобы «назад» потом не стоял на месте.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; });
  useEffect(() => {
    if (!closeOnBack) return;
    let pushed = false;
    let popped = false;
    const onPop = () => { popped = true; onCloseRef.current(); };
    const timer = setTimeout(() => {
      // Состояние роутера Next копируется: чужая запись без его пометок
      // заставила бы страницу перезагрузиться при «назад».
      window.history.pushState({ ...(window.history.state ?? {}), photoLightbox: true }, '');
      pushed = true;
      window.addEventListener('popstate', onPop);
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', onPop);
      if (pushed && !popped && window.history.state?.photoLightbox) window.history.back();
    };
  }, [closeOnBack]);

  // Галерея выше SOS (z-100) и плашки согласия (z-60). Класс на body скрывает
  // их, пока окно открыто, и снимается при закрытии — панель возвращается.
  useLayoutEffect(() => {
    document.body.classList.add(PHOTO_LIGHTBOX_OPEN_CLASS);
    return () => { document.body.classList.remove(PHOTO_LIGHTBOX_OPEN_CLASS); };
  }, []);

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[200] bg-black/95 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${alt}: фото ${idx + 1} из ${images.length}`}
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute top-4 right-4 w-11 h-11 rounded-full bg-black/40 flex items-center justify-center text-white hover:bg-black/60 transition-colors z-20"
        aria-label="Закрыть"
      >
        <X className="w-5 h-5" />
      </button>
      <div
        className="relative w-full h-full flex items-center justify-center p-4 sm:p-12"
        style={thumbRow ? { paddingBottom: `calc(${bottomInset ?? '0px'} + 11.5rem)` } : undefined}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => { touchX.current = e.touches[0]?.clientX ?? null; }}
        onTouchEnd={(e) => {
          const start = touchX.current;
          touchX.current = null;
          const end = e.changedTouches[0]?.clientX;
          if (!many || start === null || end === undefined) return;
          if (end - start > SWIPE_PX) prev();
          else if (start - end > SWIPE_PX) next();
        }}
      >
        {/* Не больше своего размера (владелец 14.10: «на десктопе фото
            растягиваются»): `fill` вписывал снимок в экран целиком, и кадр
            1156 px на мониторе 1920 рисовался в 1,66 раза крупнее файла.
            Теперь снимок меньше экрана — как есть, больше — вписан.
            Копия 1280 px, а не оригинал (владелец 30.12: «фото все должны быть
            адаптированы»): оригиналы бывали по 4,6 МБ. */}
        <Image src={photoSrc(images[idx]!, 1280)} alt={`${alt} — фото ${idx + 1}`} width={0} height={0} sizes="100vw"
          className="w-auto h-auto max-w-full max-h-full object-contain" />
      </div>
      {caption && !thumbRow && (
        <p className="absolute bottom-14 left-1/2 -translate-x-1/2 max-w-[90vw] text-center text-xs text-white/80 whitespace-pre-line">{caption}</p>
      )}
      {thumbRow && (
        <div
          className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 px-4 pt-3"
          style={{ paddingBottom: `calc(${bottomInset ?? '0px'} + 0.75rem)` }}
          onClick={(e) => e.stopPropagation()}
        >
          {caption && <p className="max-w-[90vw] text-center text-sm text-white/85 whitespace-pre-line">{caption}</p>}
          <div className="flex max-w-full gap-2 overflow-x-auto" role="group" aria-label="Миниатюры">
            {thumbRow.map((t, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setIdx(i)}
                aria-label={`Фото ${i + 1}`}
                aria-current={i === idx ? 'true' : undefined}
                ref={(el) => { if (i === idx) el?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); }}
                className={`h-14 w-[4.5rem] flex-none overflow-hidden rounded-lg border-2 ${i === idx ? 'border-[var(--accent)]' : 'border-transparent opacity-70'}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- миниатюра 320 px из нарезанных вариантов */}
                <img src={t} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}
      {counter && many && (
        <p
          className="absolute top-6 left-1/2 -translate-x-1/2 text-sm font-semibold text-white pointer-events-none"
          aria-hidden="true"
        >
          {idx + 1} / {images.length}
        </p>
      )}
      {many && (
        <>
          <button
            onClick={(e) => { e.stopPropagation(); prev(); }}
            className="absolute left-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-black/40 flex items-center justify-center text-white hover:bg-black/60 transition-colors"
            aria-label="Назад"
          >
            <ChevronRight className="w-6 h-6 rotate-180" />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); next(); }}
            className="absolute right-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-black/40 flex items-center justify-center text-white hover:bg-black/60 transition-colors"
            aria-label="Далее"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
          {!thumbRow && <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-1.5">
            {images.map((_, i) => (
              <button
                key={i}
                onClick={(e) => { e.stopPropagation(); setIdx(i); }}
                className={`h-2 rounded-full transition-all ${i === idx ? 'bg-white w-5' : 'bg-white/40 w-2'}`}
                aria-label={`Фото ${i + 1}`}
              />
            ))}
          </div>}
        </>
      )}
    </div>
  );
}
