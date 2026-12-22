/**
 * Черновик формы заявки на время входа (вход перед заявкой, слово владельца
 * 14.12): форма кладёт введённое в sessionStorage этой вкладки, уходит на
 * /auth/login?next=<страница> и после возврата подставляет поля обратно.
 * Только в браузере; хранилище недоступно — молча без черновика.
 * Галочку согласия на ПД не сохраняем: её человек ставит сам ещё раз.
 */
import { leadLoginHref } from '@/lib/leads/login-gate';
import { logSwallowedFailure } from '@/lib/observability/swallowed';

type DraftFields = Record<string, string | number | null | undefined>;

function draftKey(form: string): string {
  const path = typeof window === 'undefined' ? '' : window.location.pathname;
  return `vedar-lead-draft:${form}:${path}`;
}

export function saveLeadDraft(form: string, fields: DraftFields): void {
  try { window.sessionStorage.setItem(draftKey(form), JSON.stringify(fields)); } catch (err) {
    // Хранилище закрыто (приватный режим) — вход без черновика, поля введут заново.
    logSwallowedFailure('lead-draft', 'запись черновика формы', err);
  }
}

/** Черновик этой формы на этой странице — один раз (после чтения стирается). */
export function takeLeadDraft(form: string): Record<string, string> | null {
  try {
    const key = draftKey(form);
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    window.sessionStorage.removeItem(key);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number') out[k] = String(v);
    }
    return out;
  } catch (err) {
    logSwallowedFailure('lead-draft', 'чтение черновика формы', err);
    return null;
  }
}

/** Есть ли черновик этой формы — не стирая: окно с формой надо сначала открыть. */
export function hasLeadDraft(form: string): boolean {
  try { return window.sessionStorage.getItem(draftKey(form)) !== null; } catch (err) {
    logSwallowedFailure('lead-draft', 'проверка черновика формы', err);
    return false;
  }
}

/** Сохранить введённое и перейти на экран входа с возвратом сюда. */
export function goToLeadLogin(form: string, fields: DraftFields): void {
  saveLeadDraft(form, fields);
  window.location.assign(leadLoginHref(window.location.pathname + window.location.search));
}
