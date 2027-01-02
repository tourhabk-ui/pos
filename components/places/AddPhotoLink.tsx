'use client';

import { Camera } from 'lucide-react';

/** Якорь формы загрузки на карточке места (PhotoUpload в «Отзывы, фото и наблюдения»). */
export const PLACE_PHOTO_UPLOAD_ANCHOR = 'place-photo-upload';

/**
 * «Был тут? Добавь фото» — к форме загрузки на этой же карточке.
 *
 * До 04.10 строка звала «поделиться фото в @kamchatka_real». Это наш канал
 * публикаций: писать туда может только админ, и ничто не возвращает снимок
 * оттуда на карточку места — обещание без механизма (CLAUDE.md, правило
 * 10.09). Рабочий путь был рядом: PhotoUpload с модерацией, свёрнутый в
 * «Отзывы, фото и наблюдения». Решение владельца 04.10: «так и нужно».
 *
 * Без JS ссылка остаётся якорем: браузер сам раскрывает <details>, внутри
 * которого лежит цель перехода. С JS — раскрываем явно (Safari старше 17
 * этого не делает) и прокручиваем.
 *
 * `cover` — та же ссылка на пустой обложке места (31.12): в подвале её никто не
 * видел, а без фото стоит семь мест из десяти.
 */
export default function AddPhotoLink({ cover = false }: { cover?: boolean }) {
  return (
    <a
      href={`#${PLACE_PHOTO_UPLOAD_ANCHOR}`}
      onClick={(e) => {
        const target = document.getElementById(PLACE_PHOTO_UPLOAD_ANCHOR);
        if (!target) return;
        e.preventDefault();
        const details = target.closest('details');
        if (details) details.open = true;
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }}
      className={cover
        ? 'inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/20 bg-[rgba(15,23,42,0.85)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[rgba(15,23,42,0.95)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'
        : 'inline-flex items-center gap-1.5 hover:text-[var(--ocean)] transition-colors'}
    >
      <Camera className={cover ? 'h-4 w-4' : 'w-3 h-3'} aria-hidden />
      Был тут? Добавь фото
    </a>
  );
}
