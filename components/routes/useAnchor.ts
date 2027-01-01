'use client';

/**
 * Якорь прибора карточки места: откуда меряем пеленг и дистанцию.
 * По умолчанию — Петропавловск-Камчатский с честной подписью; геолокация
 * ТОЛЬКО по явному тапу по прибору (requestGeo) — браузерный промпт без
 * контекста запрещён владельцем. Отказ/ошибка — молча остаёмся на ПК.
 */

import { useCallback, useRef, useState } from 'react';
import type { GeoPoint } from './place-horizons';
import { PKC } from '@/lib/places/distance-to-city';
import { geolocationOnce } from '@/lib/geo/current-position';

/** Та же точка, что на странице места: иначе плитка пишет 29 км, а страница — 30 (01.01). */
export const PK: GeoPoint = PKC;
const PK_LABEL = 'от Петропавловска';

export function useAnchor(): { anchor: GeoPoint; label: string; requestGeo: () => void } {
  const [anchor, setAnchor] = useState<GeoPoint>(PK);
  const [label, setLabel] = useState(PK_LABEL);
  const requested = useRef(false);

  const requestGeo = useCallback(() => {
    if (requested.current) return;
    const geo = geolocationOnce();
    if (!geo) return;
    requested.current = true;
    geo.getCurrentPosition(
      (pos) => {
        setAnchor({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLabel('от вас');
      },
      () => { /* отказ — остаёмся на ПК молча */ },
      { maximumAge: 60_000, timeout: 10_000 },
    );
  }, []);

  return { anchor, label, requestGeo };
}
