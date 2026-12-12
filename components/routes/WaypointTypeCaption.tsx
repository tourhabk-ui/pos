import { locationTypeCaption } from '@/lib/places/location-types';

/**
 * Подпись типа над именем точки пути. Если имя уже начинается с названия
 * типа («Озеро Икар»), строку не рисуем: иначе ссылка читается как
 * «Озеро Озеро Икар». Класс тот же, что был встроен в карточке маршрута.
 */
export function WaypointTypeCaption({ type, name }: { type?: string | null; name: string }) {
  const caption = locationTypeCaption(type, name);
  if (!caption) return null;
  return (
    <span className="text-[11px] font-bold text-[var(--text-muted)] block">{caption}</span>
  );
}
