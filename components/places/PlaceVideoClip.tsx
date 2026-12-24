import type { PlaceVideo } from '@/lib/media/place-videos';

/**
 * Ролик места. Сам не играет и не качается, пока человек не нажал: preload
 * "none", на экране только кадр-обложка. Звук бывает (прибой, чайки), поэтому
 * плеер с кнопками, а не немая петля LazyClip, — один на все места. Ширину задаёт раскладка карточки.
 */
export function PlaceVideoClip({ video, name }: { video: PlaceVideo; name: string }) {
  return (
    <figure className="w-full" data-place-video>
      <video
        controls
        playsInline
        preload="none"
        poster={video.poster}
        className={`block w-full rounded-lg bg-[var(--bg-hover)] object-contain ${video.wide ? 'aspect-video' : 'aspect-[9/16]'}`}
        aria-label={`Видео: ${name}. ${video.label}`}
      >
        <source src={video.url} type="video/mp4" />
      </video>
      <figcaption className="mt-2 text-xs text-[var(--text-secondary)]">
        {video.label}. Видео: {video.author}
      </figcaption>
    </figure>
  );
}
