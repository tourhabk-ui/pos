/**
 * lib/places/place-clips.ts — короткие клипы места (миграция 1570, владелец
 * 23.12: «халатырские скалы мое видео первые 6 секунд можно оставить»).
 *
 * Форма и проверка ключей — те же, что у клипов тура (lib/tours/tour-clips):
 * в базе ключи хранилища, адрес собирает сервер, чужой ключ отбрасывается.
 *
 * Сторож: tests/unit/place-clips.test.tsx.
 */
import { isS3Configured, s3PublicBase } from '@/lib/storage/s3';
import { parseTourClips, type TourClip } from '@/lib/tours/tour-clips';

export type PlaceClip = TourClip;

/** Клипы для карточки места. Хранилище не настроено — клипов нет. */
export function placeClips(raw: unknown, base: string | null = isS3Configured ? s3PublicBase() : null): PlaceClip[] {
  return parseTourClips(raw, base, 'Видео места');
}
