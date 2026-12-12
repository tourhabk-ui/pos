/**
 * Предупреждения сводок, которые говорят о САМОМ месте (макет Эскиза v2,
 * слово владельца 12.12: на карточке места — только закрытия и предупреждения
 * этого места, без краевых сводок Росгидромета).
 *
 * Пересчёт сводок (safety-ingest) складывает в `activeAlerts` и строки о месте
 * («Вулкан Мутновский: не приближаться»), и общие по краю (шторм, метель по
 * району). Здесь остаются строки, где названо само место или вулкан, к
 * которому оно привязано поимённо. Остальное — обстановка края: карточка не
 * повторяет её текстом, а ведёт ссылкой в сводку (/svodka).
 */
import { decodeAlertText } from '@/lib/safety/alert-text';

/** Родовые слова названия: по ним «своё» предупреждение не узнать. */
const TYPE_WORDS = new Set([
  'вулкан', 'вулканы', 'озеро', 'река', 'гора', 'сопка', 'водопад', 'бухта', 'залив', 'мыс',
  'долина', 'каньон', 'источник', 'источники', 'горячие', 'термальные', 'парк', 'природный',
  'перевал', 'кратер', 'лагуна', 'остров', 'скалы', 'скала', 'пляж', 'ледник', 'плато', 'хребет',
  'кальдера', 'поле', 'урочище', 'место', 'смотровая', 'площадка', 'пещера', 'пещеры', 'малый',
  'большой', 'малая', 'большая', 'верхний', 'нижний', 'южный', 'северный',
]);

function norm(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е');
}

/** Основы значимых слов названия: «Вулкан Мутновский» → ['мутнов']. */
export function placeNameStems(name: string | null | undefined): string[] {
  if (!name) return [];
  return norm(name)
    .replace(/[«»"'()\-–—.,:;]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !TYPE_WORDS.has(w))
    .map((w) => w.slice(0, Math.max(4, Math.min(6, w.length - 2))));
}

/**
 * Строки предупреждений о самом месте (и о вулкане, к которому оно привязано
 * поимённо), без повторов. Названия не из чего взять — пустой список: краевую
 * строку за «свою» не выдаём.
 */
export function placeOwnAlerts(
  alerts: readonly string[] | null | undefined,
  name: string,
  linkedVolcanoes?: string | null,
): string[] {
  const stems = [...placeNameStems(name), ...placeNameStems(linkedVolcanoes)];
  if (stems.length === 0 || !alerts) return [];
  const out: string[] = [];
  for (const raw of alerts) {
    const text = decodeAlertText(raw ?? '').trim();
    if (!text || out.includes(text)) continue;
    const t = norm(text);
    if (stems.some((s) => t.includes(s))) out.push(text);
  }
  return out;
}

/** Есть ли в сводках строки НЕ о месте — тогда карточка ведёт в сводку края. */
export function hasRegionalAlerts(
  alerts: readonly string[] | null | undefined,
  name: string,
  linkedVolcanoes?: string | null,
): boolean {
  const all = [...new Set((alerts ?? []).map((a) => decodeAlertText(a ?? '').trim()).filter(Boolean))];
  return all.length > placeOwnAlerts(alerts, name, linkedVolcanoes).length;
}
