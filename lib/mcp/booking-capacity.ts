/**
 * Заявка на группу больше, чем тур берёт на выезд, — запросом оператору, а не
 * отказом (слово владельца 08.11).
 *
 * Разбор 08.11: план «вулканы, 24 человека» отвечал «свободно 4 из 4, вас 24»,
 * а create_booking_request — «в ближайшие 30 дней подходящих дат нет». Гид
 * Запорожец же для большой группы нанимает ещё машины, и группу на 24
 * человека взял бы и другой оператор. Владелец: «Слать оператору запросом»;
 * если адресат не может — «Да, после „Не могу“» отдавать другим операторам
 * (lib/leads/followup-scope, GROUP_DECLINED_LEAD_SQL).
 *
 * Когда это запрос, а не отказ:
 *   - у тура «группа не ограничена» (1342, 1410) и мест на дату меньше, чем
 *     людей: число на дате — потолок одной заявки платформы, а не гида;
 *   - группа больше потолка тура (`max_participants`): другая дата этого не
 *     изменит, и отказ «мест нет» был бы неправдой о причине.
 * Мест меньше, чем людей, а группа в потолок тура входит, — прежний отказ с
 * ближайшими датами: дата занята, и это правда.
 */
import { pool } from '@/lib/db-pool';
import { isGroupSizeUnlimited } from '@/lib/tours/group-size';
import { SLOTS_ORIGIN_PLATFORM, VEDAR_SEATS_TAG } from '@/lib/tours/seats-origin';

export interface TourGroupFacts {
  /** Потолок тура (`max_participants`); null — не записан. */
  max: number | null;
  unlimited: boolean;
  /** Вид тура — по нему добивка ищет других операторов. */
  activityType: string | null;
}

/** null — прочитать не удалось (в лог); заявка тогда идёт прежним путём. */
export async function loadTourGroupFacts(tourId: number): Promise<TourGroupFacts | null> {
  try {
    const { rows } = await pool.query<{ max_participants: number | string | null; group_size_unlimited: boolean | null; activity_type: string | null }>(
      'SELECT max_participants, group_size_unlimited, activity_type FROM operator_tours WHERE id = $1',
      [tourId],
    );
    const row = rows[0];
    if (!row) return null;
    const n = Number(row.max_participants);
    return {
      max: Number.isFinite(n) && n > 0 ? Math.floor(n) : null,
      unlimited: isGroupSizeUnlimited(row),
      activityType: row.activity_type ?? null,
    };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    console.error('[mcp] группа тура не прочитана:', typeof code === 'string' ? code : '', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** Заявка на группу сверх мест — полем итога заявки. */
export interface GroupOverSeats {
  code: 'group_over_seats';
  tour_id: number;
  /**
   * Свободно на дату; null — расписания у тура нет или число мест на дате
   * назвал Ведар, а не оператор (тогда стоит `seats_origin`).
   */
  seats_on_date: number | null;
  /** Есть только у даты, где число мест назвал Ведар (метка 1543): агенту числа нет. */
  seats_origin?: typeof SLOTS_ORIGIN_PLATFORM;
  /** Потолок тура; null — не записан или группа тура не ограничена. */
  tour_max: number | null;
  participants: number;
}

/**
 * Запрос ли это на большую группу (а не отказ). `hasSchedule` — у тура есть
 * календарь; без него места уточняет оператор, и запросом идёт только группа
 * сверх потолка тура (запрос мест такую не примет).
 */
export function groupOverSeats(
  facts: TourGroupFacts | null,
  a: { tourId: number; participants: number; remaining: number; hasSchedule: boolean; vedarSeats?: boolean },
): GroupOverSeats | null {
  if (!facts || a.remaining >= a.participants) return null;
  const overCeiling = facts.max !== null && a.participants > facts.max;
  const isRequest = a.hasSchedule ? facts.unlimited || overCeiling : overCeiling;
  if (!isRequest) return null;
  const byVedar = a.hasSchedule && a.vedarSeats === true;
  return {
    code: 'group_over_seats',
    tour_id: a.tourId,
    seats_on_date: a.hasSchedule && !byVedar ? a.remaining : null,
    ...(byVedar ? { seats_origin: SLOTS_ORIGIN_PLATFORM } : {}),
    tour_max: facts.unlimited ? null : facts.max,
    participants: a.participants,
  };
}

/**
 * Отклонит ли гейт create_booking_request заявку из-за мест, когда мест на дате
 * меньше, чем людей (ревью #4193): `request` — из-за мест не отклонит и пошлёт
 * оператору (запросом на всю группу — groupOverSeats; тур без календаря или «в
 * любой день сезона» — запросом мест), `refuse` — отказ с ближайшими датами.
 * Ветви — как в самом гейте (app/api/mcp/route.ts); сверку с ним на настоящем
 * роуте держит tests/unit/mcp-big-group.test.ts. get_tour_availability зовёт
 * это же правило, чтобы не говорить «не отправляй» там, где гейт отправит, и
 * наоборот.
 *
 * Только для `remaining < participants`. Расписание не прочиталось (`null`) —
 * гейт отвечает «не удалось проверить» и заявки не создаёт: `refuse`.
 * `inRequestWindow` — дата внутри окна заявок тура (сезон,
 * lib/tours/request-window: requestWindow и dateInWindow): у тура без
 * календаря гейт сверяет его раньше группы и вне окна заявку отклоняет.
 *
 * Чего правило не видит, и это названо:
 * - ветвь гейта «дату закрыл Ведар» (remaining 0, isClosedByPlatform) — там
 *   гейт шлёт оператору вопрос, а правило говорит `refuse`; такие даты
 *   get_tour_availability называет своей строкой (platformClosedLines);
 * - отказы запроса мест не из-за мест (createSeatRequest: оператору не
 *   дозвониться, цены на такую группу нет, день закрыт). Поэтому `request`
 *   значит «из-за мест не отклонит», а не «заявка уйдёт».
 */
export function shortDateOutcome(
  facts: TourGroupFacts | null,
  a: { participants: number; remaining: number; keepsSchedule: boolean | null; inRequestWindow: boolean },
): 'request' | 'refuse' {
  if (a.keepsSchedule === null) return 'refuse';
  if (!a.keepsSchedule) return a.inRequestWindow ? 'request' : 'refuse';
  return groupOverSeats(facts, { tourId: 0, participants: a.participants, remaining: a.remaining, hasSchedule: true }) ? 'request' : 'refuse';
}

/** Та же запись для публичного ответа агенту — без числа мест и предела группы. */
export function publicGroupOverSeats(g: GroupOverSeats): Omit<GroupOverSeats, 'seats_on_date' | 'tour_max'> {
  const { seats_on_date: _seats, tour_max: _max, ...rest } = g;
  return rest;
}

export function publicGroupOverSeatsLine(g: GroupOverSeats): string {
  const seats = g.seats_origin === SLOTS_ORIGIN_PLATFORM
    ? `на дату ${VEDAR_SEATS_TAG} (дату открыл Ведар)`
    : g.seats_on_date === null ? 'расписания у тура в системе нет' : 'на эту дату по календарю мест на всю группу не хватает';
  return `${seats}, а в группе ${g.participants} чел.`;
}

/** Строка о местах в ответе и в заявке оператору. */
export function groupOverSeatsLine(g: GroupOverSeats): string {
  const seats = g.seats_origin === SLOTS_ORIGIN_PLATFORM
    ? `на дату ${VEDAR_SEATS_TAG} (дату открыл Ведар)`
    : g.seats_on_date === null ? 'расписания у тура в системе нет' : `на дату свободно ${g.seats_on_date} мест`;
  const ceiling = g.tour_max !== null ? `, тур берёт до ${g.tour_max} чел. (так записано у тура)` : '';
  return `${seats}${ceiling}, а в группе ${g.participants} чел.`;
}
