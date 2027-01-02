/**
 * Даты своего тура гида — одна функция для раздела «Свои туры» на сайте
 * (`POST /api/guide/own/dates`) и для кнопок «Мои туры» → «Даты» в чате
 * кабинета (lib/guides/tour-edit, 30.10). Правила — общие `openTourDates`
 * (lib/tours/availability-open): места не ниже уже записанных, прошедшие и
 * дальше горизонта не открываются, вне сезона тура — тоже, закрытая дата
 * открывается снова. Цену на дату гид не ставит: цена тура одна, из карточки.
 *
 * Закрывает даты календарь занятости (lib/tours/closures, #5013): он
 * показывает заявки на эти дни и хранит, что закрыл.
 */
import { openTourDates, type CompanyDoor, type OpenDatesResult } from '@/lib/tours/availability-open';

export async function openGuideTourDates(input: {
  /** `partners.id` карточки гида — владелец тура. */
  partnerId: string;
  tourId: string;
  dates: string[];
  slots: number;
  /** Сайт или кнопки чата. */
  door: Extract<CompanyDoor, 'cabinet' | 'chat'>;
  /** Сегодня по Камчатке. */
  today: string;
}): Promise<OpenDatesResult> {
  return openTourDates({
    operatorId: input.partnerId,
    tourId: input.tourId,
    rows: input.dates.map((date) => ({ date, slots: input.slots, price: null })),
    mayPrice: false,
    inactiveTour: 'refuse',
    companyDoor: input.door,
    skipExisting: false,
    closedDates: 'reopen',
    // Прошедшие и дальше горизонта не открываются, вне сезона тура — тоже:
    // заявку вне сезона форма туриста всё равно не примет.
    today: input.today,
    enforceSeason: true,
  });
}
