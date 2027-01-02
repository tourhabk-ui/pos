/**
 * Адрес файлов карты для экранов, которые сохраняют её в телефон: «На маршруте»
 * и карточка маршрута. Один на всех — иначе одна клетка ложится в кэш под двумя
 * адресами (01.01.2027).
 *
 * Только для серверных страниц и в момент запроса: в клиентский бандл
 * переменная не доходит (шапка lib/map/pack-source.ts), поэтому отдельный файл.
 * null — хранилище не настроено.
 */
import { MAP_PACK_BASE_URL_ENV, MAP_PACK_PROXY_BASE } from '@/lib/map/pack-source';

export function savedMapPackBase(): string | null {
  return process.env[MAP_PACK_BASE_URL_ENV] ? MAP_PACK_PROXY_BASE : null;
}
