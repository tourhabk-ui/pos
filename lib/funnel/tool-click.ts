/**
 * Нажатие на ссылку — какое это полезное действие (#4946).
 *
 * Звонок и SMS на 112 узнаются по самой ссылке, поэтому ни экран SOS, ни
 * кнопка «SOS · 112» в шапке не правятся: счёт живёт отдельно от них и помешать
 * звонку не может. Координаты из SMS сюда не попадают — только вид кнопки.
 */
import type { ToolStep } from '@/lib/funnel/steps';

/** Место по умолчанию живёт на `/weather` без имени в адресе. Справочник мест сюда не тянем: модуль стоит на каждой странице. */
export const WEATHER_HOME = 'home';

export interface ToolClick { step: ToolStep; entityId: string }

export function toolClickOf(href: string | null, currentPath: string): ToolClick | null {
  if (!href) return null;
  if (/^tel:112$/.test(href)) return { step: 'tool_sos_call', entityId: 'call_112' };
  if (/^sms:112(?![0-9])/.test(href)) return { step: 'tool_sos_call', entityId: 'sms_112' };
  const weather = /^\/weather(?:\/([a-z0-9-]{1,60}))?$/.exec(href);
  if (!weather) return null;
  if (weather[1]) return { step: 'tool_weather', entityId: weather[1] };
  // Ссылка на общий прогноз — выбор места, только если человек уже в погоде.
  return /^\/weather\/./.test(currentPath) ? { step: 'tool_weather', entityId: WEATHER_HOME } : null;
}
