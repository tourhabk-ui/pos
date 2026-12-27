/** PR-студия: слова и числа реестра и аналитики — одни на оба экрана. */
import { KAMCHATKA_TIMEZONE_LABEL } from '@/lib/analytics/kamchatka-day';
import { analyticsPlatformLabel } from '@/lib/pr-studio/platforms';
import { OTHER_SERIES, SHARED_SERIES, UNLINKED_SERIES } from '@/lib/pr-studio/series';

export const STATUS_WORDS: Record<string, string> = {
  idea: 'Идея', draft: 'Черновик', pending_approval: 'Ждёт одобрения', approved: 'Одобрено', scheduled: 'Запланировано',
  moderation: 'На модерации', published: 'Опубликовано', archived: 'В архиве',
};
export const statusWord = (s: string) => STATUS_WORDS[s] ?? s;

export const day = (iso: string | null) => (iso ? iso.split('-').reverse().join('.') : 'дата не записана');
export const shortDay = (iso: string) => iso.slice(5).split('-').reverse().join('.');

/** Дата записи: у неопубликованной сказано, что это за день. */
export function dateWords(status: string, iso: string | null): string {
  if (!iso) return 'дата не записана';
  if (status === 'scheduled') return `план ${day(iso)}`;
  if (status === 'moderation') return `подано ${day(iso)}`;
  return day(iso);
}

export const num = (n: number, digits = 0) => n.toLocaleString('ru-RU', { maximumFractionDigits: digits });
export const percent = (part: number, whole: number) => (whole === 0 ? '—' : `${num((part / whole) * 100, 1)} %`);

export function plural(n: number, one: string, few: string, many: string): string {
  const t = Math.abs(n) % 100;
  const d = t % 10;
  if (t > 10 && t < 20) return many;
  if (d === 1) return one;
  return d > 1 && d < 5 ? few : many;
}
export const publicationsWord = (n: number) => `${num(n)} ${plural(n, 'публикация', 'публикации', 'публикаций')}`;
export const visitsWord = (n: number) => `${num(n)} ${plural(n, 'переход', 'перехода', 'переходов')}`;

/** Адрес без протокола — вместо заголовка, которого нет. */
export const linkText = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '');

export function seriesLabel(code: string): string {
  if (code === OTHER_SERIES) return 'Остальные площадки';
  if (code === UNLINKED_SERIES) return 'Не связаны с публикацией';
  if (code === SHARED_SERIES) return 'Метки, общие для нескольких площадок';
  return analyticsPlatformLabel(code);
}

export const DAY_NOTE = `Сутки — по Камчатке (${KAMCHATKA_TIMEZONE_LABEL}, UTC+12).`;
