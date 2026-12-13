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

/**
 * Родовые и географические слова названия: по ним «своё» предупреждение не
 * узнать — «вулкан», «сопка», «Камчатский (край)» стоят в десятках сводок.
 * Сравниваются по основе, так что «вулкана», «сопку», «Камчатского» тоже
 * отпадают.
 */
const TYPE_WORDS = [
  'вулкан', 'вулканы', 'озеро', 'река', 'гора', 'сопка', 'водопад', 'бухта', 'залив', 'мыс',
  'долина', 'каньон', 'источник', 'источники', 'горячие', 'термальные', 'парк', 'природный',
  'перевал', 'кратер', 'лагуна', 'остров', 'скалы', 'скала', 'пляж', 'ледник', 'плато', 'хребет',
  'кальдера', 'поле', 'урочище', 'место', 'смотровая', 'площадка', 'пещера', 'пещеры', 'малый',
  'большой', 'малая', 'большая', 'верхний', 'нижний', 'южный', 'северный',
  'лавовые', 'лавовый', 'лавовая', 'камчатка', 'камчатский', 'камчатская', 'камчатское', 'камчатские',
];

/**
 * Окончания прилагательного («Ключевской», «Горелый») и существительного
 * («Паратунка», «Камень»). Название-прилагательное в сводке узнаётся только с
 * прилагательным окончанием: «горелый/горелого», но не глагол «горела».
 */
const ADJ_ENDINGS = [
  'ый', 'ий', 'ой', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ого', 'его', 'ому', 'ему', 'ую', 'юю',
  'ым', 'им', 'ых', 'их', 'ыми', 'ими', 'ом', 'ем',
];
const NOUN_ENDINGS = [
  'а', 'я', 'у', 'ю', 'е', 'и', 'ы', 'о', 'ь', 'й',
  'ой', 'ей', 'ом', 'ем', 'ам', 'ям', 'ах', 'ях', 'ов', 'ев', 'ою', 'ею', 'ами', 'ями',
];
/** Беглая гласная («Камень» → «Камня»): только единственное число, «камни/камней» — это просто камни. */
const FLEETING_ENDINGS = ['я', 'ю', 'е', 'ем'];
const ALL_ENDINGS_LONGEST_FIRST = [...new Set([...ADJ_ENDINGS, ...NOUN_ENDINGS])].sort((x, y) => y.length - x.length);

type Kind = 'adj' | 'noun' | 'fleeting';
export interface NameMatcher {
  stem: string;
  accept: ReadonlySet<string>;
  /**
   * Дефисное название («Петропавловск-Камчатский»): сопоставители частей.
   * Склоняются обе части («Петропавловске-Камчатском»), поэтому сравниваем
   * часть с частью, а не всё слово с одной основой (Bugbot, третий проход).
   */
  parts?: readonly NameMatcher[];
}

const ACCEPT: Record<Kind, ReadonlySet<string>> = {
  // Без пустого окончания: «горел», «мутновск» — не слова названия.
  adj: new Set(ADJ_ENDINGS),
  noun: new Set(['', ...NOUN_ENDINGS]),
  fleeting: new Set(FLEETING_ENDINGS),
};

function norm(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е');
}

/** Слова текста; составное («Южно-Камчатский») остаётся одним словом. */
function words(s: string): string[] {
  return norm(s).split(/[^a-zа-я0-9-]+/).map((w) => w.replace(/^-+|-+$/g, '')).filter(Boolean);
}

/** Основа и род слова: «мутновский» → «мутновск» (прилагательное), «паратунка» → «паратунк». */
function stemOf(word: string): { stem: string; kind: Kind } {
  for (const e of ALL_ENDINGS_LONGEST_FIRST) {
    if (!word.endsWith(e) || word.length - e.length < 4) continue;
    const stem = word.slice(0, -e.length);
    const kind: Kind = ADJ_ENDINGS.includes(e) && e !== 'ом' && e !== 'ем' ? 'adj' : 'noun';
    return { stem, kind };
  }
  return { stem: word, kind: 'noun' };
}

// «остров» не режем по «-ов»: иначе его основа «остр» съела бы «Острая».
const TYPE_STEMS = new Set(TYPE_WORDS.map((w) => (/(?:ов|ев)$/.test(w) ? w : stemOf(w).stem)));
const isGeneric = (w: string, stem: string) => TYPE_WORDS.includes(w) || TYPE_STEMS.has(stem);

/**
 * Дефисное название целиком. Часть, которая сама по себе родовое слово
 * («Камчатский»), не отбрасывается — она часть имени, — но обязана совпасть:
 * краевой «Камчатский край» без дефиса им не считается.
 * Нет значимой части длиннее трёх букв — сопоставителя нет.
 */
function hyphenMatcher(word: string): NameMatcher | null {
  const segs = word.split('-').filter(Boolean);
  if (segs.length < 2) return null;
  const parts: NameMatcher[] = [];
  let meaningful = false;
  for (const seg of segs) {
    const base = stemOf(seg);
    if (seg.endsWith('ень') && seg.length >= 5) {
      parts.push({ stem: seg.slice(0, -3) + 'н', accept: ACCEPT.fleeting });
    } else {
      parts.push({ stem: base.stem, accept: ACCEPT[base.kind] });
    }
    if (seg.length >= 4 && !isGeneric(seg, base.stem)) meaningful = true;
  }
  if (!meaningful) return null;
  return { stem: segs.map((seg) => stemOf(seg).stem).join('-'), accept: ACCEPT.noun, parts };
}

/**
 * Сопоставители значимых слов названия: «Вулкан Мутновский» → «мутновск»
 * (только с прилагательным окончанием). Беглая гласная («Камень» ↔ «Камня»)
 * даёт вторую основу, у которой допустимы лишь окончания единственного числа.
 */
export function placeNameMatchers(name: string | null | undefined): NameMatcher[] {
  if (!name) return [];
  const out = new Map<string, NameMatcher>();
  const add = (stem: string, kind: Kind) => {
    if (!out.has(stem)) out.set(stem, { stem, accept: ACCEPT[kind] });
  };
  for (const w of words(name)) {
    if (w.includes('-')) {
      const hyphen = hyphenMatcher(w);
      if (hyphen && !out.has(hyphen.stem)) out.set(hyphen.stem, hyphen);
      continue;
    }
    if (w.length < 4) continue;
    const { stem, kind } = stemOf(w);
    if (isGeneric(w, stem)) continue;
    if (kind === 'noun' && /(?:мн|рн|лн|тр|др)$/.test(stem)) {
      add(stem, 'fleeting');
      add(stem.slice(0, -1) + 'е' + stem.slice(-1), 'noun');
    } else {
      add(stem, kind);
    }
    if (w.endsWith('ень')) {
      add(w.slice(0, -3) + 'н', 'fleeting');
      add(w.slice(0, -1), 'noun');
    }
  }
  return [...out.values()];
}

/** Основы значимых слов названия (для проверок и отладки). */
export function placeNameStems(name: string | null | undefined): string[] {
  return placeNameMatchers(name).map((m) => m.stem);
}

/** Слово сводки — слово названия: основа и допустимое для её рода окончание. */
function tokenIs(token: string, m: NameMatcher): boolean {
  if (m.parts) {
    const segs = token.split('-');
    return segs.length === m.parts.length && segs.every((seg, i) => partIs(seg, m.parts![i]));
  }
  return partIs(token, m);
}

function partIs(token: string, m: NameMatcher): boolean {
  return token.length > 0 && token.startsWith(m.stem) && m.accept.has(token.slice(m.stem.length));
}

/** Названо ли в тексте место: хотя бы одно слово текста — слово названия целиком. */
export function mentionsName(text: string, matchers: readonly NameMatcher[]): boolean {
  if (matchers.length === 0) return false;
  return words(text).some((tok) => matchers.some((m) => tokenIs(tok, m)));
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
  const matchers = [...placeNameMatchers(name), ...placeNameMatchers(linkedVolcanoes)];
  if (matchers.length === 0 || !alerts) return [];
  const out: string[] = [];
  for (const raw of alerts) {
    const text = decodeAlertText(raw ?? '').trim();
    if (!text || out.includes(text)) continue;
    if (mentionsName(text, matchers)) out.push(text);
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
