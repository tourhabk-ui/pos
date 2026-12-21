/**
 * Целевой шаг визита: карточка тура, заявка, Кузьмич или переход в MAX.
 * Сводное ТЗ команды 21.12 (пожелание Гло): по визиту видеть, дошёл ли
 * переход с UTM-входа до целевого шага.
 */

export const TARGET_STEP_KINDS = ['tour', 'request', 'kuzmich', 'max'] as const;
export type TargetStepKind = (typeof TARGET_STEP_KINDS)[number];

export function isTargetStepKind(v: unknown): v is TargetStepKind {
  return typeof v === 'string' && (TARGET_STEP_KINDS as readonly string[]).includes(v);
}

/** Вид целевого шага по пути страницы; не целевой — null. */
export function targetStepForPath(path: string | null | undefined): Exclude<TargetStepKind, 'max'> | null {
  if (!path) return null;
  const p = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  // Заявка тура (/catalog/tours/<id>/request) — раньше карточки: шаблон
  // карточки ниже подошёл бы и к ней, и заявка записалась бы как тур.
  if (
    p === '/request' || p.startsWith('/request/') || p === '/trip-request'
    || /^\/(?:catalog\/)?tours\/[^/]+\/request(?:\/|$)/.test(p)
  ) return 'request';
  if (/^\/(catalog\/)?tours\/[^/]+/.test(p) || /^\/zh\/tours\/[^/]+/.test(p) || /^\/en\/tours\/[^/]+/.test(p)) return 'tour';
  if (p === '/kuzmich' || p.startsWith('/kuzmich/')) return 'kuzmich';
  return null;
}

/** Ссылка ведёт в MAX (канал, бот, шеринг). */
export function isMaxHref(href: string | null | undefined): boolean {
  if (!href) return false;
  try {
    const u = new URL(href, 'https://vedarai.ru');
    const h = u.hostname.toLowerCase();
    return h === 'max.ru' || h.endsWith('.max.ru');
  } catch {
    return false;
  }
}

export const TARGET_STEP_LABEL: Record<TargetStepKind, string> = {
  tour: 'карточка тура',
  request: 'заявка',
  kuzmich: 'Кузьмич',
  max: 'MAX',
};
