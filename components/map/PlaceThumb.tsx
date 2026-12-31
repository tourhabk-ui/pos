'use client';

/**
 * Снимок места в строке списка, 64×64 (#4938). Снимка нет, он не загрузился или
 * нет сети — значок вида, той же формы и цвета, что метка на карте. Автор снимка
 * назван на карточке места: в строке ему не хватает места.
 */
import { useState } from 'react';
import { PLACE_KIND_COLOR, placeMarkerSvg } from '@/lib/map/place-marker-icons';

export function PlaceThumb({ src, kind }: { src: string | null; kind: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  const photo = src !== null && failed !== src;
  const color = PLACE_KIND_COLOR[kind ?? 'other'] ?? PLACE_KIND_COLOR.other;
  return (
    <span className="shrink-0 w-16 h-16 rounded-lg overflow-hidden bg-[var(--bg-secondary)] flex items-center justify-center">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={64} height={64} loading="lazy" decoding="async" data-thumb="photo" className="w-16 h-16 object-cover" onError={() => setFailed(src)} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`data:image/svg+xml,${encodeURIComponent(placeMarkerSvg(color, kind))}`} alt="" width={30} height={35} data-thumb="kind" />
      )}
    </span>
  );
}
