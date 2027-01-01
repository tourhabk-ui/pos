/**
 * Схема сохранённой поездки — одна на создание и правку (/api/trips,
 * /api/trips/[id]). Чистый модуль.
 *
 * ── Что было до 09.10 ─────────────────────────────────────────────────────
 *
 * Две копии схемы дня в двух роутах, и обе пропускали только название, зону,
 * цену-ориентир и координаты. Zod молча отбрасывает незнакомые ключи — тур
 * дня, его цена и род дня до базы не доходили, а состава группы в поездке не
 * было вовсе. Поэтому страница сохранённой поездки не могла посчитать смету
 * и считала свою: ориентир дня плюс выдуманная цена транспорта (#2304, шаг 2).
 *
 * Теперь день хранит то, что нужно смете и заявке (lib/planner/estimate,
 * lib/planner/plan-for-lead), а поездка — состав и уровень, на которые план
 * собран. Лишнего не хранится: рейтинги, погода и прочее — данные момента,
 * а не плана.
 */
import { z } from 'zod';
import { MAX_ADULTS } from '@/lib/planner/party-limits';

const TRANSPORT = z.enum(['walking', 'jeep', 'helicopter', 'boat']);
const ZONE_ENUM = z.enum(['avachinsky', 'western', 'eastern', 'northern', 'southern']);

export const TripRealTourSchema = z.object({
  tourId: z.string().min(1).max(64),
  priceUnit: z.string().max(40).optional(),
  maxParticipants: z.number().int().min(0).max(1000).optional(),
  durationDays: z.number().int().min(1).max(60).optional(),
  lodgingIncluded: z.boolean().nullable(),
  operatorName: z.string().max(200).optional(),
  priceLabel: z.string().max(200).optional(),
});

export const TripDayPlanSchema = z.object({
  day: z.number().int().min(1),
  zone: ZONE_ENUM,
  title: z.string().min(1).max(255),
  activityType: z.string().max(50),
  priceFrom: z.number().min(0),
  priceTo: z.number().min(0),
  coords: z.tuple([z.number(), z.number()]),
  /** Точки у тура нет, `coords` — подставленный город: светлое время дня по ней не считают (#5036). */
  pointUnknown: z.boolean().optional(),
  defaultTransport: TRANSPORT,
  /** Род дня: без него смета не отличит прилёт от тура. Старые поездки — без. */
  type: z.enum(['arrival', 'activity', 'travel', 'rest', 'buffer', 'departure']).optional(),
  realTour: TripRealTourSchema.optional(),
  /** Маршрут самостоятельного дня: по нему перепроверяется закрытие парка (#5033). */
  routeId: z.string().uuid().optional().catch(undefined),
  realPrice: z.number().min(0).max(100_000_000).optional(),
  priceMissing: z.string().max(300).optional(),
  availableDate: z.string().date().optional(),
  /**
   * Дату тура открыл Ведар, а не оператор (метка 1543, пункт 0.8 плана
   * броней). Без поля схема срезала метку, и заявка из сохранённой поездки
   * писала «свободно с …» о дате, мест на которой оператор не подтверждал
   * (ревью #4207). Числа мест поездка не хранит.
   */
  vedarSeats: z.boolean().optional(),
  /**
   * Предупреждения дня — МЧС, безопасность, здоровье, «только с гидом» (аудит
   * 07.11, H7). До этого схема их срезала, и страница сохранённой поездки
   * показывала день без них.
   */
  dayWarnings: z.array(z.string().max(2000)).max(50).optional(),
  /**
   * Режим дня: с оператором, самостоятельный выход или без тура (проход 18.12).
   * Без этого поля схема срезала activityMode='self' при сохранении, и смета
   * в кабинете считала самостоятельные дни как неоценённые туры («2 из 6» вместо «2 из 4»).
   */
  activityMode: z.enum(['operator', 'self', 'open']).optional(),
  /** Самостоятельный день — карточка места /places/… (тест 21.11). Чужие ссылки не храним. */
  placeHref: z.string().max(300).regex(/^(https:\/\/[^/\s]+)?\/places\/[^\s]+$/).optional(),
  /**
   * День дороги к месту далёкого тура или обратно (этап 3 аудита дорог,
   * 22.11): без поля сохранённая поездка искала бы на ночь у места жильё в городе.
   */
  roadLeg: z.object({
    tourId: z.string().max(64),
    direction: z.enum(['to', 'back']),
    km: z.number().min(0).max(5000),
    hours: z.number().min(0).max(200),
    nightOnSite: z.literal('tour'),
  }).optional(),
});

/**
 * Предупреждение плана целиком — снимок на день сохранения (аудит 07.11, H7):
 * разрешения, сезон, недобор дней, безопасность. Страница поездки подписывает
 * их датой сохранения: обстановка после неё могла измениться.
 */
export const TripWarningSchema = z.object({
  type: z.string().min(1).max(40),
  severity: z.enum(['critical', 'important', 'info']),
  message: z.string().min(1).max(2000),
});

/** Состав и уровень, на которые собран план. Нет — поездка сохранена до 09.10. */
export const TripPartySchema = z.object({
  adults: z.number().int().min(1).max(MAX_ADULTS),
  children: z.array(z.number().int().min(0).max(17)).max(10),
  budgetTier: z.enum(['economy', 'comfort', 'premium']),
  tripOrigin: z.enum(['visitor', 'local']).optional(),
});

/**
 * Выбранное в плане жильё (#2304, шаг 3б) — снимок на день сохранения: цена
 * стоянки на группу по правилу брони или «не помещается»; null — цену не
 * посчитали. Форма — lib/planner/plan-choices.
 *
 * Поездок перевозчиков («N мест × цена места») здесь с 13.10 нет: трансфер —
 * машина целиком под заказ (владелец). У поездок, сохранённых раньше, поле
 * `transfers` в базе осталось — схема его не читает и при новом сохранении
 * не пишет.
 */
export const TripChoicesSchema = z.object({
  stays: z.array(z.object({
    zone: ZONE_ENUM,
    checkIn: z.string().date(),
    checkOut: z.string().date(),
    nights: z.number().int().min(1).max(60),
    accommodationId: z.string().min(1).max(64),
    name: z.string().min(1).max(255),
    price: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('priced'), total: z.number().min(0).max(100_000_000),
        rooms: z.number().int().min(1).max(50), roomId: z.string().max(64),
        roomName: z.string().max(255), maxGuests: z.number().int().min(1).max(100),
      }),
      z.object({ kind: z.literal('no_fit'), people: z.number().int().min(1).max(100) }),
    ]).nullable(),
  })).max(8),
});

export type TripDayPlan = z.infer<typeof TripDayPlanSchema>;
export type TripWarning = z.infer<typeof TripWarningSchema>;
export type TripParty = z.infer<typeof TripPartySchema>;
export type TripChoices = z.infer<typeof TripChoicesSchema>;

export const TRANSPORT_SCHEMA = TRANSPORT;
