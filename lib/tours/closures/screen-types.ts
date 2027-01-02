/** Что отдаётся экрану календаря занятости (#5013) и что он присылает. Только типы: файл читает клиент. */
import type { ClosureMode, ClosureReason, MonthData } from '@/lib/tours/closures/rules';
import type { RequestLine } from '@/lib/tours/closures/views';

export type CalendarRole = 'operator' | 'guide';
export interface ClosureRow {
  id: string;
  mode: ClosureMode;
  from: string;
  to: string;
  weekdays: number[];
  reason: ClosureReason;
  all: boolean;
  tours: string[];
}
export interface CalendarView {
  outcome: 'ok';
  today: string;
  month: string;
  /** Владелец: может предлагать перенос. Менеджер команды — нет. */
  owner: boolean;
  /** `lastStart` — последний день выезда сезона; null — сезон у тура не записан. */
  tours: Array<{ id: string; title: string; lastStart: string | null }>;
  closed: MonthData['closed'];
  requests: MonthData['requests'];
  /** Выезды гида по турам других компаний. */
  trips: string[];
  closures: ClosureRow[];
}
/** `unchecked` — часть предупреждений прочитать не удалось: «!» нет ещё не значит «спокойно». */
export interface WarningsView { outcome: 'ok'; month: string; warnings: MonthData['warnings']; unchecked: boolean }

export interface SpecInput { tours: 'all' | string[]; mode: ClosureMode; from: string; to: string; weekdays: number[] }
export type CalendarWriteInput = { role: CalendarRole } & (
  | ({ action: 'preview'; page?: number } & SpecInput)
  | ({ action: 'apply'; id: string; reason: ClosureReason; seen: string } & SpecInput)
  | { action: 'reopen'; id: string }
  | { action: 'open_day'; tours: string[]; date: string }
);
export interface PreviewView { outcome: 'preview'; days: number; mark: string; total: number; items: RequestLine[]; more: boolean }
export interface ClosedView { outcome: 'closed'; id: string; reason: ClosureReason; items: RequestLine[]; total: number; left: string; waiting: number; waitingDates: string }
export type CalendarWriteView = PreviewView | ClosedView | (Omit<PreviewView, 'outcome'> & { outcome: 'changed' }) | { outcome: 'opened'; stillClosed: string[] };
