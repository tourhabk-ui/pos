/**
 * Брифинг похода — что видит контакт вне маршрута (план FCN, этап 5).
 *
 * Договор простой и узкий: ссылка отдаёт ПЛАН и ВРЕМЯ, а не положение.
 * Телефонная PWA не спутниковый маяк; обещать «группа наблюдает» нельзя
 * ни онлайн, ни тем более офлайн. Поэтому в снимке нет и не может быть
 * координат, а страница брифинга говорит о времени возврата — том, по
 * чему человек снаружи поймёт, что пора звонить.
 *
 * Контактных данных получателя мы тоже не собираем: турист отправляет
 * ссылку сам своим мессенджером. Меньше ПД — меньше поводов для утечки
 * и никакой трансграничной передачи ради «поделиться».
 */

import type { PackAssetState } from '@/lib/offline/field-pack';
import { fieldPackReadiness } from '@/lib/offline/field-pack';
import { KAMCHATKA_TIMEZONE_LABEL, KAMCHATKA_UTC_OFFSET_HOURS } from '@/lib/analytics/kamchatka-day';
import type { PrepAnswers, PrepDomainSummary } from './types';

/** Снимок брифинга. Всё, что увидит получатель, — только эти поля. */
export interface BriefingSnapshot {
  routeTitle: string;
  routeVersion: number;
  /** Род данных маршрута словом — получатель тоже вправе знать границу. */
  routeGrade: string;
  waypointsCount: number;
  /** Когда выходят (ISO-дата) — если человек указал. */
  departureAt: string | null;
  /**
   * К какому времени ждать обратно — главное число брифинга. Момент с поясом
   * (ISO, UTC). В снимках до 02.12 — время без пояса, как его ввели на экране
   * подготовки; читается как камчатское (briefingInstant).
   */
  returnBy: string | null;
  duration: PrepAnswers['duration'] | null;
  party: PrepAnswers['party'] | null;
  /** Готовность полевого пакета на момент отправки. */
  packReadiness: 'ready' | 'partial' | 'not_ready' | 'unknown';
  preparedDomains: number;
  totalDomains: number;
  /** Открытые действия — по названиям, без личных заметок. */
  openActions: string[];
  /** Когда снимок сделан (ISO). Возраст обязан быть виден на странице. */
  takenAt: string;
}

/** Время без пояса: «2026-09-14T18:00», как его отдаёт поле ввода даты и времени. */
const NO_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/;
const KAMCHATKA_OFFSET = `+${String(KAMCHATKA_UTC_OFFSET_HOURS).padStart(2, '0')}:00`;

/**
 * Момент из поля времени брифинга; null — времени нет или оно не читается.
 *
 * ── Время возврата — момент, а не цифры без пояса (02.12) ──────────────────
 *
 * Экран подготовки спрашивает «когда ждать обратно» полем без пояса, и снимок
 * хранил ввод как есть. Страница брифинга читала его в поясе ТОГО, КТО
 * СМОТРИТ: человек на Камчатке вводил 18:00, а у контакта в Москве «время
 * возврата прошло» загоралось в 18:00 по Москве — на девять часов позже.
 * Теперь время без пояса читается как камчатское (поход идёт на Камчатке —
 * тем же правилом, что срок задачи в CRM, lib/crm/task-time), а время с
 * поясом — как записано.
 */
export function briefingInstant(value: string | null | undefined): number | null {
  if (!value) return null;
  const ts = Date.parse(NO_ZONE.test(value) ? `${value}${KAMCHATKA_OFFSET}` : value);
  return Number.isFinite(ts) ? ts : null;
}

/**
 * Ввод поля «когда ждать обратно» → момент ISO для сервера. Пусто или не
 * время — null: подставленное время соврало бы о договорённости.
 */
export function returnInputToIso(input: string): string | null {
  const ts = briefingInstant(input.trim() || null);
  return ts === null ? null : new Date(ts).toISOString();
}

/**
 * «14 сентября в 18:00» — момент по времени Камчатки, в каком бы поясе ни
 * стояло устройство того, кто смотрит. Рядом с числом страница пишет пояс
 * словами: число без пояса контакт в другом городе прочтёт по своим часам.
 */
export function formatBriefingMoment(ts: number): string {
  return new Date(ts).toLocaleString('ru-RU', {
    timeZone: KAMCHATKA_TIMEZONE_LABEL, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

export const BRIEFING_MAX_DAYS = 30;
export const BRIEFING_DEFAULT_DAYS = 14;

/**
 * Срок жизни ссылки. Ссылка без срока — это публикация, а не «поделиться».
 * По умолчанию две недели; если известно время возврата — двое суток после
 * него (брифинг нужен, пока человек не вернулся, и ещё немного).
 */
export function briefingExpiry(returnBy: string | null, now: number = Date.now()): Date {
  const dflt = now + BRIEFING_DEFAULT_DAYS * 86_400_000;
  const max = now + BRIEFING_MAX_DAYS * 86_400_000;
  const ts = briefingInstant(returnBy);
  if (ts === null) return new Date(dflt);
  return new Date(Math.min(Math.max(ts + 2 * 86_400_000, now + 86_400_000), max));
}

export interface BuildBriefingInput {
  routeTitle: string;
  routeVersion: number;
  routeGrade: string;
  waypointsCount: number;
  departureAt: string | null;
  returnBy: string | null;
  answers: PrepAnswers;
  packStates: PackAssetState[] | null;
  domains: PrepDomainSummary[];
  openActionTitles: string[];
  now?: number;
}

export function buildBriefingSnapshot(i: BuildBriefingInput): BriefingSnapshot {
  return {
    routeTitle: i.routeTitle,
    routeVersion: i.routeVersion,
    routeGrade: i.routeGrade,
    waypointsCount: i.waypointsCount,
    departureAt: i.departureAt,
    returnBy: i.returnBy,
    duration: i.answers.duration ?? null,
    party: i.answers.party ?? null,
    packReadiness: i.packStates ? fieldPackReadiness(i.packStates) : 'unknown',
    preparedDomains: i.domains.filter(d => d.prepared).length,
    totalDomains: i.domains.length,
    openActions: i.openActionTitles,
    takenAt: new Date(i.now ?? Date.now()).toISOString(),
  };
}

/**
 * Что делать получателю, если время возврата прошло. Это не автоматика и
 * не тревога от платформы: мы не знаем, где человек, и не притворяемся,
 * что знаем. Это инструкция человеку у телефона.
 */
export function overdueGuidance(returnBy: string | null, now: number = Date.now()): string | null {
  const ts = briefingInstant(returnBy);
  if (ts === null || now <= ts) return null;
  return 'Время возврата прошло. Свяжитесь с участником. Если связи нет — звоните 112 '
    + 'и передайте название маршрута, дату выхода и планового возврата с этой страницы.';
}
