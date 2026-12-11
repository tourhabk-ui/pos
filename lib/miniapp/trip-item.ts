/**
 * Типы ответа «Моей поездки» — без серверных импортов, чтобы клиентские
 * экраны `/m` могли их брать, не таща в бандл Node и lookbehind
 * (сторожа client-no-node-builtins и client-regex-no-lookbehind).
 *
 * В типе нет числа участников, сумм, ФИО и телефона туриста: их нет
 * и в JSON API. Телефон оператора — только у подтверждённой брони.
 */
export type MiniappTripState = 'waiting' | 'confirmed' | 'day' | 'closed';

export type MiniappSituation =
  | { kind: 'line'; date: string; text: string; risk: boolean }
  | { kind: 'later'; days: number }
  | { kind: 'unchecked' }
  | { kind: 'none' };

export interface MiniappTripItem {
  /** Номер брони владельца — только для POST ваучера, в адрес не кладётся. */
  ref: string;
  tour: string;
  date: string | null;
  state: MiniappTripState;
  /** Статус словами для человека. */
  human: string;
  situation: MiniappSituation;
  /** Только при state confirmed/day. В остальных состояниях поля нет вовсе. */
  operatorPhone?: string;
  /** Полный PDF доступен владельцу (подтверждённая или завершённая бронь). */
  voucher: boolean;
}

export type MiniappTrip =
  | { outcome: 'none' }
  | { outcome: 'ok'; items: MiniappTripItem[] };
