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

/**
 * Падежные окончания, которыми слово названия может кончаться в тексте
 * сводки: «Ключевской» → «Ключевского», «Камень» → «Камня», «Мутновский» →
 * «Мутновского». Слово из сводки совпадает с названием, только если оно —
 * основа плюс одно такое окончание (или основа целиком). Любой другой хвост
 * («ключевой», «каменистый», «камера») — другое слово, не место.
 */
const ENDINGS = [
  'а', 'я', 'у', 'ю', 'е', 'и', 'ы', 'о', 'ь', 'й',
  'ой', 'ей', 'ом', 'ем', 'ам', 'ям', 'ах', 'ях', 'ов', 'ев', 'ою', 'ею',
  'ый', 'ий', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ого', 'его', 'ому', 'ему', 'ую', 'юю',
  'ым', 'им', 'ых', 'их', 'ыми', 'ими', 'ами', 'ями',
];
const ENDING_SET = new Set<string>(['', ...ENDINGS]);
/** Окончания по убыванию длины — срезаем самое длинное. */
const ENDINGS_LONGEST_FIRST = [...ENDINGS].sort((x, y) => y.length - x.length);

function norm(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е');
}

/** Слова текста: только буквы и цифры, без знаков препинания и дефисов. */
function words(s: string): string[] {
  return norm(s).split(/[^a-zа-я0-9]+/).filter(Boolean);
}

/** Основа слова названия без падежного окончания: «мутновский» → «мутновск». */
function stemOf(word: string): string {
  for (const e of ENDINGS_LONGEST_FIRST) {
    if (word.endsWith(e) && word.length - e.length >= 4) return word.slice(0, -e.length);
  }
  return word;
}

/**
 * Основы значимых слов названия: «Вулкан Мутновский» → ['мутновск'].
 * Беглая гласная («Камень» ↔ «Камня») даёт вторую основу.
 */
export function placeNameStems(name: string | null | undefined): string[] {
  if (!name) return [];
  const out = new Set<string>();
  for (const w of words(name)) {
    if (w.length < 4 || TYPE_WORDS.has(w)) continue;
    const s = stemOf(w);
    out.add(s);
    if (/(?:мн|рн|лн|тр|др)$/.test(s)) out.add(s.slice(0, -1) + 'е' + s.slice(-1));
    if (w.endsWith('ень')) out.add(w.slice(0, -3) + 'н');
  }
  return [...out];
}

/** Слово сводки — это слово названия: основа целиком плюс падежное окончание или без него. */
function tokenIsStem(token: string, stem: string): boolean {
  return token.startsWith(stem) && ENDING_SET.has(token.slice(stem.length));
}

/** Названо ли в тексте место: хотя бы одно слово текста — слово названия целиком. */
export function mentionsStem(text: string, stems: readonly string[]): boolean {
  if (stems.length === 0) return false;
  return words(text).some((tok) => stems.some((s) => tokenIsStem(tok, s)));
}

/**
 * Строки предупреждений о самом месте (и о вулкане, к которому оно привязано
 * поимённо), без повторов. Названия не из чего взять — пустой список: краевую
 * строку за «свою» не выдаём. Слово названия ищется целым словом (с падежным
 * окончанием), а не кусочком: «ключевой» — не Ключевской, «камера» — не Камень.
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
    if (mentionsStem(text, stems)) out.push(text);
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
