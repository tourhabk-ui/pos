/**
 * Запрос экрана подготовки на создание ссылки-брифинга — одной функцией.
 *
 * Раньше тело запроса собиралось в обработчике кнопки, и что именно уходит на
 * сервер, не исполнял ни один тест: сервер ждёт время возврата моментом, и
 * экран, пославший ввод как есть, получил бы отказ молча для сторожей
 * (находка читателя диффа, 02.12). Теперь экран зовёт эту функцию, а тест
 * отдаёт её результат настоящему роуту.
 *
 * Время возврата: пустое поле — ссылка без времени (страница скажет «уточните
 * у участника»); поле заполнено, но не читается как время — ссылка НЕ
 * создаётся, человеку сказано почему. Молча отправить брифинг без главного
 * числа, когда человек его вводил, нельзя.
 *
 * Прошло ли время и не дальше ли оно срока ссылки, судит СЕРВЕР по своим
 * часам (returnTimeRefusal), а экран показывает его слова. Часы телефона
 * бывают сбиты: спешащий телефон назвал бы прошедшим верное время и не
 * пустил бы его на сервер (находка читателя диффа, 02.12).
 */
import type { PackAssetState } from '@/lib/offline/field-pack';
import { passportGradeLabel, type RoutePassport } from '@/lib/routes/passport';
import { buildBriefingSnapshot, returnInputToIso, type BriefingSnapshot } from './briefing';
import type { PrepAnswers, PrepDomainSummary } from './types';

export const RETURN_TIME_UNREADABLE_TEXT =
  'Время возврата не разобралось — проверьте дату и время в поле и создайте ссылку снова.';

export interface ShareRequestInput {
  routeId: string;
  title: string | null;
  passport: RoutePassport | null;
  /** Значение поля «когда ждать обратно», как его отдал браузер. */
  returnInput: string;
  answers: PrepAnswers;
  packStates: PackAssetState[] | null;
  domains: PrepDomainSummary[];
  openActionTitles: string[];
  now?: number;
}

export interface ShareRequestBody {
  routeId: string;
  routeVersion: number;
  returnBy: string | null;
  answers: PrepAnswers;
  snapshot: BriefingSnapshot;
}

export type ShareRequest = { ok: true; body: ShareRequestBody } | { ok: false; error: string };

export function buildShareRequest(i: ShareRequestInput): ShareRequest {
  const returnBy = returnInputToIso(i.returnInput);
  if (i.returnInput.trim() !== '' && returnBy === null) {
    return { ok: false, error: RETURN_TIME_UNREADABLE_TEXT };
  }
  const routeVersion = i.passport?.version ?? 1;
  const snapshot = buildBriefingSnapshot({
    routeTitle: i.title ?? 'Маршрут',
    routeVersion,
    routeGrade: passportGradeLabel(i.passport?.grade ?? 'unknown'),
    waypointsCount: i.passport?.waypointsCount ?? 0,
    departureAt: null,
    returnBy,
    answers: i.answers,
    packStates: i.packStates,
    domains: i.domains,
    openActionTitles: i.openActionTitles,
    now: i.now,
  });
  return { ok: true, body: { routeId: i.routeId, routeVersion, returnBy, answers: i.answers, snapshot } };
}
