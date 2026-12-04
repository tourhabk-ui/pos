'use client';

/**
 * Локальное хранение плана подготовки (anonymous-first, план FCN этап 4).
 *
 * План живёт на устройстве: подготовка не должна требовать регистрации.
 * Серверное хранение (таблицы миграции 864) подключается на этапе 5 вместе
 * с шарингом группе — там оно впервые получает смысл.
 */

import type { BriefingLink, PrepAnswers, PrepState, PreparationPlan } from './types';

const keyFor = (routeId: string) => `trip_prep_${routeId}`;

const BRIEFING_PATH = /^\/briefing\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ссылка-брифинг той формы, в какой её отдаёт сервер; null — её нет или она
 * не той формы. Адрес на экран идёт только своего вида: путь `/briefing/<номер>`
 * на этом же сайте, без хвостов.
 */
export function parseBriefingLink(value: unknown): BriefingLink | null {
  if (typeof value !== 'object' || value === null) return null;
  const { path, expiresAt } = value as Record<string, unknown>;
  if (typeof path !== 'string' || !BRIEFING_PATH.test(path)) return null;
  if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) return null;
  return { path, expiresAt };
}

/**
 * Записанная на устройстве ссылка-брифинг, пока её срок не вышел; иначе null.
 * Просроченную ссылку экран не показывает: она открыла бы контакту «срок
 * действия истёк». Срок судится по часам устройства — только здесь, при
 * чтении из хранилища. Ответ сервера на создание ссылки по часам устройства
 * не судится (parseBriefingLink): на телефоне со сбитой датой только что
 * созданная ссылка сошла бы за просроченную.
 */
export function readBriefingLink(value: unknown, now: number = Date.now()): BriefingLink | null {
  const link = parseBriefingLink(value);
  return link && Date.parse(link.expiresAt) > now ? link : null;
}

export function loadPreparationPlan(routeId: string): PreparationPlan | null {
  try {
    const raw = localStorage.getItem(keyFor(routeId));
    if (!raw) return null;
    const p = JSON.parse(raw) as PreparationPlan;
    if (!p || typeof p !== 'object' || p.routeId !== routeId) return null;
    return {
      routeId,
      routeVersion: typeof p.routeVersion === 'number' ? p.routeVersion : 1,
      answers: (p.answers ?? {}) as PrepAnswers,
      userStates: (p.userStates ?? {}) as Record<string, PrepState>,
      updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : 0,
      briefing: readBriefingLink(p.briefing),
    };
  } catch {
    return null;
  }
}

/**
 * Записать созданную ссылку в план маршрута, не трогая экран: «брифинг
 * отправлен» отмечается вместе с ней. Нужна, когда ответ сервера пришёл уже
 * после того, как экран ушёл к другому маршруту.
 */
export function keepLinkInPlan(routeId: string, link: BriefingLink): void {
  const stored = loadPreparationPlan(routeId);
  savePreparationPlan({
    routeId,
    routeVersion: stored?.routeVersion ?? 1,
    answers: stored?.answers ?? {},
    userStates: { ...(stored?.userStates ?? {}), return_plan: 'ready' },
    updatedAt: Date.now(),
    briefing: link,
  });
}

export function savePreparationPlan(plan: PreparationPlan): void {
  try {
    localStorage.setItem(keyFor(plan.routeId), JSON.stringify(plan));
  } catch { /* квота/приватный режим — план живёт в памяти сессии */ }
}
