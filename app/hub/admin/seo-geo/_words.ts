import type { MeasurementRow } from '@/lib/seo-geo/types';
import { SITE_ORIGIN } from '@/lib/seo-geo/words';

export const num = (n: number): string => n.toLocaleString('ru-RU');
const dec = (n: number): string => n.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
const pct = (share: number): string => `${Math.round(share * 100)}%`;
export const dayRu = (iso: string): string => iso.split('-').reverse().join('.');
export const shortUrl = (url: string): string => (url.startsWith(SITE_ORIGIN) ? url.slice(SITE_ORIGIN.length) || '/' : url);

/** Итог замера словами. Чего рутина не прислала — названо, а не нуль. */
export function resultWords(m: MeasurementRow): string {
  if (m.status === 'not_measured') return `Не измерено: ${m.status_reason ?? 'причина не записана'}`;
  if (m.kind === 'search') {
    if (m.impressions === null) return 'Итог по сайту не передан — записаны только строки';
    return [
      `Показы ${num(m.impressions)}`,
      m.clicks === null ? 'клики не переданы' : `клики ${num(m.clicks)}`,
      m.avg_position === null ? 'средняя позиция не передана' : `средняя позиция ${dec(m.avg_position)}`,
    ].join(', ');
  }
  const total = m.answers_total ?? 0;
  const cited = m.cited_domain ?? 0;
  const ci = m.wilson_low !== null && m.wilson_high !== null ? `, вероятный разброс ${pct(m.wilson_low)}–${pct(m.wilson_high)}` : '';
  const offline = m.web_search === false ? 'ИИ отвечал без поиска в интернете, ссылок на сайты от него не ждут. ' : '';
  return `${offline}vedarai.ru — в ${num(cited)} из ${num(total)} ответов (${total ? pct(cited / total) : '—'}${ci}). `
    + `Кликабельной ссылкой — ${num(m.cited_link ?? 0)}, только имя «Ведар» — ${num(m.brand_name_only ?? 0)}. `
    + `Вопросов с vedarai.ru: ${num(m.questions_any ?? 0)} из ${num(m.questions_total ?? 0)} хотя бы раз, ${num(m.questions_all ?? 0)} — во всех прогонах`;
}

export function protocolWords(m: MeasurementRow): string {
  return [
    m.capture_path,
    m.window_days !== null && `${m.window_days} дн.`,
    m.repeats !== null && `прогонов на вопрос: ${m.repeats}`,
    m.kind === 'ai' && m.status === 'measured' && m.web_search === null && 'искал ли ИИ в интернете, неизвестно',
    m.lang && `язык: ${m.lang}`,
    m.model && `модель: ${m.model}`,
    m.location_note,
    m.question_set_sha256 && `набор вопросов ${m.question_set_sha256.slice(0, 8)}`,
    `записал: ${m.source_routine}`,
  ].filter(Boolean).join(' · ');
}
