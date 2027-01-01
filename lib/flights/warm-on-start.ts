import { loadPkcBoard } from '@/lib/flights/pkc-board';
import { loadAirportMetar } from '@/lib/flights/metar';

/**
 * Прочитать табло и погоду аэродрома один раз при запуске сервера: после
 * выкладки память пуста, и первый гость /flights ждал оба сайта до 8 с.
 * Дальше читают только заходы. Отказ пишут в лог сами загрузчики.
 */
export async function warmFlightsOnStart(): Promise<void> {
  await Promise.all([loadPkcBoard(), loadAirportMetar()]);
}
