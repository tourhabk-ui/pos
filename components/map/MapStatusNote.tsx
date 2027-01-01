'use client';

/**
 * Сообщение карты о себе: слова для человека, техническая причина — под
 * «Подробности». Плашку, цвет и место задаёт вызывающий.
 */
import { mapStatusWords } from '@/lib/map/offline-map-words';

export function MapStatusNote({ diag, isOffline }: { diag: string; isOffline: boolean }) {
  const { words, details } = mapStatusWords(diag, isOffline);
  return (
    <>
      <span>{words}</span>
      {details && (
        <details data-map-status-details>
          <summary className="inline-flex min-h-[44px] cursor-pointer items-center underline">Подробности</summary>
          <span className="block max-h-40 overflow-y-auto break-words text-xs">{details}</span>
        </details>
      )}
    </>
  );
}
