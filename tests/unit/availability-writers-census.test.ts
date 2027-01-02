/**
 * Кто пишет календарь дат тура (28.12, миграция 1608). Перепись готовности
 * сезона засчитывает дату компании, только если дверь это записала. Дверь,
 * заведённая без записи, снова сделала бы слово компании «кто открыл, не
 * записано» — молча. Поэтому каждый файл, пишущий `tour_availability`, назван
 * здесь со своим родом; новый писатель — красный, пока не назван.
 *
 * Что двери пишут на деле, судят сцены на PostgreSQL:
 * tour-dates-open, tour-availability-batch, stop-sales, partner-readiness.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoCodeFiles } from '../helpers/repo-code';

const WRITERS: Readonly<Record<string, string>> = {
  'lib/tours/availability-open.ts': 'дверь: общая запись, дверь называет вызывающий (companyDoor)',
  'app/api/operator/calendar/route.ts': 'дверь: форма одной даты в кабинете',
  'app/api/operator/calendar/block/route.ts': 'дверь: снятие блокировки в кабинете',
  'lib/operators/stop-sales.ts': 'закрытие стоп-продажей; снятие стопа пишет дверь через openUncovered календаря занятости',
  'lib/tours/closures/service.ts': 'дверь: календарь занятости — «Открыть снова» в /m и в чате',
  'lib/tours/availability-close.ts': 'закрытие: дату не открывает',
  'lib/requests/reschedule/offers.ts': 'закрытие: дата выезда закрывается причиной «Погода», ничего не открывает',
  'app/api/cron/sql-shape-check/route.ts': 'копия запроса календаря для PREPARE: не выполняется',
  'lib/services/operators/operator-tour-scraper.ts': 'импорт с сайта компании: даты положил Ведар, а не компания',
  'lib/payments/slot-counter.ts': 'счётчик оплаченных мест',
  'app/api/hub/operator/payments/webhook/route.ts': 'счётчик оплаченных мест',
  'app/api/payments/tochka/webhook/route.ts': 'счётчик оплаченных мест',
};
const WRITE = /\b(INSERT\s+INTO|UPDATE)\s+(ONLY\s+)?(public\.)?"?tour_availability\b/i;

describe('писатели календаря дат', () => {
  it('каждый назван; дверь компании пишет company_opened_via, остальные её не ставят', () => {
    const found = repoCodeFiles().filter((f) => WRITE.test(readFileSync(f, 'utf-8')));
    expect(found.filter((f) => !(f in WRITERS)), 'новый писатель дат: назовите его род, а если дату открывает компания — запишите дверь').toEqual([]);
    expect(Object.keys(WRITERS).filter((f) => !found.includes(f)), 'писателя больше нет — уберите строку').toEqual([]);
    const silentDoors = Object.entries(WRITERS).filter(([f, kind]) => kind.startsWith('дверь') !== /company_opened_via/.test(readFileSync(f, 'utf-8')));
    expect(silentDoors).toEqual([]);
  });
});
