/**
 * Что отдаётся экранам переноса (#5013) и что они присылают. Отдельным файлом:
 * экраны — клиентский код, и правила с SQL и подписью кнопок в их цепочку
 * импортов попадать не должны (сторож client-no-node-builtins).
 */
import { z } from 'zod';
import { isRealDate } from '@/lib/analytics/kamchatka-day';
import type { DayBlock } from '@/lib/requests/reschedule/rules';

export interface PickDay {
  date: string;
  block: DayBlock | null;
  warning: boolean;
  /** Обстановку на этот день прочитать не удалось или прогноза ещё нет. */
  unchecked: boolean;
  requests: boolean;
}

export interface RequestCard {
  title: string;
  /** «выбирает 6 января» / «не сможет в предложенные даты — нужен ваш ответ». */
  answer: string;
  tour: string;
  was: string;
  answeredAt: string;
  note: string;
  /** Обстановка на новую дату сейчас. */
  warnings: string[];
}

export interface ReviewView {
  happens: Array<{ label: string; text: string }>;
  previewTitle: string;
  preview: string[];
  previewButtons: string[];
  /** Кто не получит сообщение в MAX — словами; пусто — все получат. */
  withoutMax: string[];
  kept: string;
}

export interface SentView {
  ok: boolean;
  title: string;
  text: string;
  undelivered: string[];
  closed: string | null;
}

/** Вопрос перед подтверждением даты под предупреждением. */
export interface WarnedView { title: string; lines: string[]; note: string; confirm: string }

export interface TodayDepartureView {
  key: string;
  title: string;
  state: 'есть заявки' | 'выезд есть';
  warned: boolean;
  /** Строка под названием: территория предупреждения или обстановка по факту проверки. */
  line: string;
  offerId: string | null;
}

/** `own` — отвечать на заявку может смотрящий; менеджеру команды она только показана. */
export interface RequestView extends RequestCard { id: string; own: boolean; name: string | null; confirm: string | null }

export interface TodayView {
  outcome: 'ok';
  owner: boolean;
  days: Array<{ title: string; today: boolean; departures: TodayDepartureView[] }>;
  warnings: Array<{ level: 'red' | 'yellow'; title: string; text: string; source: string; url: string | null }>;
  requests: RequestView[];
  /** Заявки «перенос» не прочитались: так и сказано. */
  requestsFailed: boolean;
}

export interface OfferHead { id: string; title: string; head: string; date: string; only: boolean }

export type MoveView =
  | { outcome: 'ok'; step: 'dates'; offer: OfferHead; today: string; month: string; days: PickDay[]; chosen: string[]; choice: string; notice?: string }
  | { outcome: 'ok'; step: 'review'; offer: OfferHead; review: ReviewView; names: boolean }
  | {
    outcome: 'ok'; step: 'sent'; offer: OfferHead; sent: SentView;
    recipients: Array<{ name: string; was: string; state: string; requestId: string | null; confirm: string | null }>;
  };

export type ConfirmView =
  | { outcome: 'confirmed'; text: string }
  | { outcome: 'warned'; warned: WarnedView };

export const Id = z.string().uuid();
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDate);
export const MoveWrite = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), tour: z.string().regex(/^\d{1,18}$/), date: Day }).strict(),
  z.object({ action: z.literal('dates'), offer: Id, dates: z.array(Day).min(2).max(3) }).strict(),
  z.object({ action: z.literal('cancel'), offer: Id }).strict(),
  z.object({ action: z.literal('send'), offer: Id }).strict(),
  z.object({ action: z.literal('confirm'), request: Id, despite: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('other'), request: Id }).strict(),
]);
export type MoveWriteInput = z.infer<typeof MoveWrite>;
